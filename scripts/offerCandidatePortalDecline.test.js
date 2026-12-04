const assert = require("node:assert/strict");
const { describe, it, before, after } = require("node:test");

const offerManagementPath = require.resolve("../services/offerManagementService");

const GENERATED_STATUS = "Letter Generated";
const candidateContext = {
  candidate_id: 99,
  email_id: "asha@example.com",
  full_name: "Asha Kumar",
  portal_account_id: 12
};

function createDeclineMockClient({
  acceptanceRowCount = 1,
  responseStatus = "Pending",
  offerStatus = "Released",
  candidateId = 99,
  workflowInstanceId = null
} = {}) {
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
        if (Number(params[1]) !== candidateId) {
          return { rows: [] };
        }

        return {
          rows: [
            {
              offer_id: params[0],
              candidate_id: candidateId,
              offer_status: offerStatus,
              response_status: responseStatus,
              workflow_instance_id: workflowInstanceId
            }
          ]
        };
      }

      if (String(sql).includes("FROM om_offer_letters")) {
        return { rows: [{ status: GENERATED_STATUS }] };
      }

      if (String(sql).includes("UPDATE om_offers")) {
        return { rowCount: 1, rows: [] };
      }

      if (String(sql).includes("UPDATE om_offer_acceptance")) {
        return { rowCount: acceptanceRowCount, rows: [] };
      }

      return { rows: [] };
    },
    release: () => {}
  };

  return {
    client,
    getState: () => ({ clientQueries, committed })
  };
}

describe("declineOfferFromCandidatePortal", () => {
  let originalOfferManagement;

  before(() => {
    originalOfferManagement = require.cache[offerManagementPath];
    delete require.cache[offerManagementPath];
  });

  after(() => {
    if (originalOfferManagement) {
      require.cache[offerManagementPath] = originalOfferManagement;
    } else {
      delete require.cache[offerManagementPath];
    }
  });

  it("records Declined for the owning candidate", async () => {
    delete require.cache[offerManagementPath];
    const offerManagementService = require("../services/offerManagementService");
    const { client, getState } = createDeclineMockClient();
    const pool = {
      connect: async () => client,
      query: async () => ({ rows: [] })
    };

    const result = await offerManagementService.declineOfferFromCandidatePortal(
      pool,
      "OFF-DECLINE-1",
      candidateContext
    );

    assert.equal(result.offer_status, "Declined");
    assert.equal(result.toastMessage, "Offer declined.");
    assert.equal(getState().committed, true);
    assert.ok(
      getState().clientQueries.some((entry) => entry.includes("UPDATE om_offer_acceptance"))
    );
  });

  it("returns 404 when another candidate does not own the offer", async () => {
    delete require.cache[offerManagementPath];
    const offerManagementService = require("../services/offerManagementService");
    const { client } = createDeclineMockClient({ candidateId: 99 });
    const pool = { connect: async () => client };

    await assert.rejects(
      () =>
        offerManagementService.declineOfferFromCandidatePortal(
          pool,
          "OFF-DECLINE-1",
          { ...candidateContext, candidate_id: 1001 }
        ),
      (error) => error.status === 404
    );
  });

  it("rejects duplicate decline with 409", async () => {
    delete require.cache[offerManagementPath];
    const offerManagementService = require("../services/offerManagementService");
    const { client, getState } = createDeclineMockClient({ responseStatus: "Declined" });
    const pool = { connect: async () => client };

    await assert.rejects(
      () =>
        offerManagementService.declineOfferFromCandidatePortal(
          pool,
          "OFF-DECLINE-1",
          candidateContext
        ),
      (error) => error.status === 409 && /already been declined/i.test(error.message)
    );

    assert.equal(getState().committed, false);
  });

  it("rejects declining an already accepted offer with 409", async () => {
    delete require.cache[offerManagementPath];
    const offerManagementService = require("../services/offerManagementService");
    const { client } = createDeclineMockClient({ responseStatus: "Accepted" });
    const pool = { connect: async () => client };

    await assert.rejects(
      () =>
        offerManagementService.declineOfferFromCandidatePortal(
          pool,
          "OFF-DECLINE-1",
          candidateContext
        ),
      (error) => error.status === 409 && /already been accepted/i.test(error.message)
    );
  });
});

describe("staff rejectOffer workflow preserved", () => {
  it("still exports rejectOffer for staff decline", () => {
    const offerManagementService = require("../services/offerManagementService");
    assert.equal(typeof offerManagementService.rejectOffer, "function");
    assert.equal(typeof offerManagementService.acceptOffer, "function");
  });
});

describe("candidatePortalOfferService decline flags", () => {
  const {
    listReleasedOffersForCandidate
  } = require("../services/candidatePortalOfferService");

  it("exposes can_decline for pending released offers", async () => {
    const pool = {
      query: async (sql, params) => {
        if (String(sql).includes("FROM om_offers o")) {
          assert.equal(Number(params[0]), 5001);
          return {
            rows: [
              {
                offer_id: "OFF-1",
                requisition_code: "REQ-A",
                position_title: "Engineer",
                offered_ctc: 1000000,
                currency: "INR",
                offer_status: "Released",
                expected_joining_date: "2026-11-01",
                candidate_name: "Alex Example",
                first_name: "Alex",
                last_name: "Example",
                offer_date: "2026-10-05",
                response_status: "Pending",
                accepted_on: null,
                declined_on: null,
                acceptance_statement: null,
                acceptance_pdf_object_key: null
              }
            ]
          };
        }

        return { rows: [] };
      }
    };

    const rows = await listReleasedOffersForCandidate(pool, 5001, "Alex Example");
    assert.equal(rows[0].can_decline, true);
    assert.equal(rows[0].can_accept, true);
  });
});