const assert = require("node:assert/strict");
const { describe, it, before, after } = require("node:test");

const fulfillmentPath = require.resolve("../services/requisitionFulfillmentService");
const acknowledgementPath = require.resolve(
  "../services/offerAcceptanceAcknowledgementService"
);
const offerManagementPath = require.resolve("../services/offerManagementService");

const PNG_FILE_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
]);

function createInkSignaturePngBuffer() {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
    "base64"
  );
}

function createUniformBlankPngBuffer() {
  const buffer = Buffer.alloc(80, 0xff);
  PNG_FILE_SIGNATURE.copy(buffer, 0);
  return buffer;
}

function toPngDataUrl(buffer) {
  return `data:image/png;base64,${buffer.toString("base64")}`;
}

describe("acceptOfferFromCandidatePortal safety corrections", () => {
  let originalFulfillment;
  let originalAcknowledgement;
  let originalOfferManagement;

  before(() => {
    originalFulfillment = require.cache[fulfillmentPath];
    originalAcknowledgement = require.cache[acknowledgementPath];
    originalOfferManagement = require.cache[offerManagementPath];

    require.cache[fulfillmentPath] = {
      id: fulfillmentPath,
      filename: fulfillmentPath,
      loaded: true,
      exports: {
        lockRequisitionForUpdate: async () => ({
          requisition_code: "REQ-1",
          recruiting_status: "Open"
        }),
        assertRequisitionOpenForRecruiting: () => {},
        assertNoDuplicateAcceptedOffer: async () => {},
        assertReservedCapacityAvailable: async () => {}
      }
    };

    const realAcknowledgement = require("../services/offerAcceptanceAcknowledgementService");

    require.cache[acknowledgementPath] = {
      id: acknowledgementPath,
      filename: acknowledgementPath,
      loaded: true,
      exports: {
        ...realAcknowledgement,
        buildAcceptanceAcknowledgementPdf: async () => Buffer.from("%PDF-test"),
        persistAcceptanceArtifacts: async () => ({
          signatureObjectKey: "offer-acceptances/OFF-1/signature.png",
          acceptancePdfObjectKey: "offer-acceptances/OFF-1/ack.pdf"
        })
      }
    };

    delete require.cache[offerManagementPath];
  });

  after(() => {
    if (originalFulfillment) {
      require.cache[fulfillmentPath] = originalFulfillment;
    } else {
      delete require.cache[fulfillmentPath];
    }

    if (originalAcknowledgement) {
      require.cache[acknowledgementPath] = originalAcknowledgement;
    } else {
      delete require.cache[acknowledgementPath];
    }

    if (originalOfferManagement) {
      require.cache[offerManagementPath] = originalOfferManagement;
    } else {
      delete require.cache[offerManagementPath];
    }
  });

  it("rejects blank PNG signatures with HTTP 400 before opening a transaction", async () => {
    delete require.cache[offerManagementPath];
    const offerManagementService = require("../services/offerManagementService");

    let connectCalled = false;
    const pool = {
      connect: async () => {
        connectCalled = true;
        throw new Error("pool.connect should not run for blank signatures");
      }
    };

    await assert.rejects(
      () =>
        offerManagementService.acceptOfferFromCandidatePortal(
          pool,
          "OFF-BLANK-1",
          {
            candidate_id: 42,
            email_id: "candidate@example.com",
            full_name: "Candidate Name"
          },
          { signatureImage: toPngDataUrl(createUniformBlankPngBuffer()) }
        ),
      (error) =>
        error.status === 400 &&
        error.message === "Please sign in the signature area."
    );

    assert.equal(connectCalled, false);
  });

  it("rolls back when om_offer_acceptance UPDATE affects no row", async () => {
    delete require.cache[offerManagementPath];
    const offerManagementService = require("../services/offerManagementService");

    const clientQueries = [];
    let committed = false;

    const client = {
      query: async (sql, params) => {
        clientQueries.push(String(sql).trim());

        if (sql === "BEGIN") {
          return { rows: [] };
        }

        if (sql === "ROLLBACK") {
          return { rows: [] };
        }

        if (sql === "COMMIT") {
          committed = true;
          return { rows: [] };
        }

        if (String(sql).includes("FOR UPDATE OF o")) {
          return {
            rows: [
              {
                offer_id: "OFF-ACCEPT-1",
                candidate_id: 99,
                offer_status: "Released",
                response_status: "Pending",
                requisition_code: "REQ-1",
                position_title: "Engineer",
                expected_joining_date: null,
                first_name: "Asha",
                last_name: "Kumar",
                candidate_name: null
              }
            ]
          };
        }

        if (String(sql).includes("FROM om_offer_letters")) {
          return { rows: [{ status: "Letter Generated" }] };
        }

        if (String(sql).includes("UPDATE om_offers")) {
          return { rowCount: 1, rows: [] };
        }

        if (String(sql).includes("UPDATE om_offer_acceptance")) {
          return { rowCount: 0, rows: [] };
        }

        return { rows: [] };
      },
      release: () => {}
    };

    const pool = {
      connect: async () => client
    };

    await assert.rejects(
      () =>
        offerManagementService.acceptOfferFromCandidatePortal(
          pool,
          "OFF-ACCEPT-1",
          {
            candidate_id: 99,
            email_id: "asha@example.com",
            full_name: "Asha Kumar"
          },
          { signatureImage: toPngDataUrl(createInkSignaturePngBuffer()) }
        ),
      (error) =>
        error.status === 500 &&
        error.message ===
          "Offer acceptance record could not be updated. Please contact support."
    );

    assert.equal(committed, false);
    assert.ok(clientQueries.includes("ROLLBACK"));
    assert.ok(
      clientQueries.some((entry) => entry.includes("UPDATE om_offer_acceptance"))
    );
  });
});