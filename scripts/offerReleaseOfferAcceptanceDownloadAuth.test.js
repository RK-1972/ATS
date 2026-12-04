const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

const {
  RELEASE_OFFER_CODE,
  assertReleaseOfferHolderCanAccessPortalAcceptanceRecord
} = require("../services/offerCandidatePortalReleaseAuth");
const {
  assertCanDownloadCandidateAcceptanceAcknowledgement,
  downloadCandidateAcceptanceAcknowledgement
} = require("../services/offerManagementService");
const { GENERATED_LETTER_STATUS } = require("../repositories/offerLetterRepository");

const releaseAssignment = {
  is_active: true,
  master_is_active: true,
  assignment_code: RELEASE_OFFER_CODE
};

function poolWithReleaseAssignment(queryHandler) {
  return {
    query: async (sql, params) => {
      if (String(sql).includes("employee_work_assignment")) {
        return { rows: [releaseAssignment] };
      }
      if (queryHandler) {
        return queryHandler(sql, params);
      }
      return { rows: [] };
    }
  };
}

describe("RELEASE_OFFER acceptance acknowledgement access", () => {
  it("allows release holder when portal acceptance PDF exists", async () => {
    const pool = poolWithReleaseAssignment((sql, params) => {
      if (String(sql).includes("acceptance_pdf_object_key")) {
        assert.equal(params[0], "OFF-PORTAL-1");
        assert.equal(params[1], GENERATED_LETTER_STATUS);
        return { rows: [{ offer_id: "OFF-PORTAL-1" }] };
      }
      return { rows: [] };
    });

    await assertReleaseOfferHolderCanAccessPortalAcceptanceRecord(pool, {
      user: { employee_code: "REL1" }
    }, "OFF-PORTAL-1");
  });

  it("denies release holder when no portal acceptance PDF", async () => {
    const pool = poolWithReleaseAssignment(() => ({ rows: [] }));

    await assert.rejects(
      () =>
        assertReleaseOfferHolderCanAccessPortalAcceptanceRecord(
          pool,
          { user: { employee_code: "REL1" } },
          "OFF-NO-PDF"
        ),
      (error) => error.status === 403
    );
  });

  it("assertCanDownload falls through to RELEASE_OFFER when recruiter scope denies", async () => {
    const pool = poolWithReleaseAssignment((sql, params) => {
      if (String(sql).includes("FROM om_offers o") && String(sql).includes("rm_recruiter_assignments")) {
        return { rows: [] };
      }
      if (String(sql).includes("acceptance_pdf_object_key")) {
        return { rows: [{ offer_id: params[0] }] };
      }
      return { rows: [] };
    });

    await assertCanDownloadCandidateAcceptanceAcknowledgement(
      pool,
      { user: { employee_code: "REL1", role_name: "Recruiter" } },
      "OFF-PORTAL-2"
    );
  });

  it("download returns 404 when PDF key missing after authorized read access", async () => {
    const pool = {
      query: async (sql) => {
        if (String(sql).includes("SELECT * FROM om_offers ORDER BY")) {
          return { rows: [{ offer_id: "OFF-STAFF-1" }] };
        }
        if (
          String(sql).includes("FROM om_offer_acceptance")
          && String(sql).includes("acceptance_pdf_object_key")
        ) {
          return { rows: [{ acceptance_pdf_object_key: null }] };
        }
        return { rows: [] };
      }
    };

    await assert.rejects(
      () =>
        downloadCandidateAcceptanceAcknowledgement(pool, "OFF-STAFF-1", {
          user: { role_name: "Admin" }
        }),
      (error) => error.status === 404
    );
  });

  it("denies users without scope or RELEASE_OFFER", async () => {
    const pool = {
      query: async (sql) => {
        if (String(sql).includes("employee_work_assignment")) {
          return { rows: [] };
        }
        if (String(sql).includes("rm_recruiter_assignments")) {
          return { rows: [] };
        }
        return { rows: [] };
      }
    };

    await assert.rejects(
      () =>
        assertCanDownloadCandidateAcceptanceAcknowledgement(pool, {
          user: { employee_code: "OUT1", role_name: "Recruiter" }
        }, "OFF-SECRET"),
      (error) => error.status === 403
    );
  });
});