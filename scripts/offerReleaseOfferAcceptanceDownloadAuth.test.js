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
const { listScopedOfferRows } = require("../services/offerManagementService");
const { PORTAL_ACCEPTANCE_CHANNEL } = require("../services/offerCandidatePortalReleaseAuth");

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
      if (String(sql).includes("FROM om_offer_acceptance")) {
        assert.equal(params[0], "OFF-PORTAL-1");
        return {
          rows: [
            {
              acceptance_pdf_object_key: "offer-acceptances/OFF-PORTAL-1/file.pdf",
              response_channel: "Candidate Portal"
            }
          ]
        };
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
      if (String(sql).includes("FROM om_offer_acceptance") && String(sql).includes("response_channel")) {
        return {
          rows: [
            {
              acceptance_pdf_object_key: "offer-acceptances/OFF-PORTAL-2/file.pdf",
              response_channel: "Candidate Portal"
            }
          ]
        };
      }
      if (String(sql).includes("LOWER(TRIM(COALESCE(a.response_channel")) {
        return {
          rows: [{ offer_id: "OFF-PORTAL-2", created_on: new Date("2026-12-01") }]
        };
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

  it("listScopedOfferRows merges portal-accepted offer OFF-2026-10254 for release holder", async () => {
    const targetOffer = {
      offer_id: "OFF-2026-10254",
      created_on: new Date("2026-12-05T06:00:00Z"),
      offer_status: "Accepted",
      candidate_id: 1103
    };

    const pool = poolWithReleaseAssignment((sql, params) => {
      if (String(sql).includes("rm_recruiter_assignments")) {
        return { rows: [] };
      }
      if (String(sql).includes("LOWER(TRIM(COALESCE(a.response_channel")) {
        assert.equal(params[0], PORTAL_ACCEPTANCE_CHANNEL);
        return { rows: [targetOffer] };
      }
      return { rows: [] };
    });

    const rows = await listScopedOfferRows(pool, {
      user: { employee_code: "SURESH01", role_name: "Recruiter", full_name: "Suresh Nayak" }
    });

    assert.ok(rows.some((row) => String(row.offer_id) === "OFF-2026-10254"));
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