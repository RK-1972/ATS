/**
 * Authorization for Release Offer → Candidate Portal (RELEASE_OFFER assignment).
 */

const workAssignmentService = require("./workAssignmentService");

const RELEASE_OFFER_CODE = "RELEASE_OFFER";
const DENIED_MESSAGE =
  "Enterprise Access Denied. You are not authorized to release offers to the candidate portal.";

function authError(message, status = 403) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function normalizeCode(value) {
  return String(value || "").trim().toUpperCase();
}

async function hasReleaseOfferAssignment(pool, req) {
  const employeeCode = req.user?.employee_code
    ? String(req.user.employee_code).trim()
    : "";

  if (!employeeCode) {
    return false;
  }

  const assignments = await workAssignmentService.getEmployeeWorkAssignments(
    pool,
    employeeCode
  );

  return (assignments || []).some((row) => {
    if (row.is_active !== true || row.master_is_active === false) {
      return false;
    }

    return normalizeCode(row.assignment_code) === RELEASE_OFFER_CODE;
  });
}

async function assertCanReleaseOfferToCandidatePortal(pool, req) {
  const allowed = await hasReleaseOfferAssignment(pool, req);

  if (!allowed) {
    throw authError(DENIED_MESSAGE);
  }
}

const ACCEPTANCE_ACCESS_DENIED_MESSAGE =
  "Enterprise Access Denied. You are not authorized to access this offer.";

/**
 * RELEASE_OFFER holders may access portal-signed acceptance records for offers
 * that have a stored acknowledgement PDF (same letter-generation pipeline as portal release).
 */
async function assertReleaseOfferHolderCanAccessPortalAcceptanceRecord(
  pool,
  req,
  offerId
) {
  const allowed = await hasReleaseOfferAssignment(pool, req);

  if (!allowed) {
    throw authError(ACCEPTANCE_ACCESS_DENIED_MESSAGE);
  }

  const { GENERATED_LETTER_STATUS } = require("../repositories/offerLetterRepository");
  const result = await pool.query(
    `SELECT o.offer_id
     FROM om_offers o
     INNER JOIN om_offer_letters ol
       ON ol.offer_id = o.offer_id
      AND ol.status = $2
     INNER JOIN om_offer_acceptance a ON a.offer_id = o.offer_id
     WHERE o.offer_id = $1
       AND a.acceptance_pdf_object_key IS NOT NULL
       AND TRIM(a.acceptance_pdf_object_key) <> ''
     LIMIT 1`,
    [offerId, GENERATED_LETTER_STATUS]
  );

  if (!result.rows[0]) {
    throw authError(ACCEPTANCE_ACCESS_DENIED_MESSAGE);
  }
}

function requireReleaseOfferToCandidatePortal(pool) {
  return async function releaseOfferPortalMiddleware(req, res, next) {
    try {
      await assertCanReleaseOfferToCandidatePortal(pool, req);
      next();
    } catch (error) {
      res.status(error.status || 403).json({
        success: false,
        message: error.message || DENIED_MESSAGE
      });
    }
  };
}

module.exports = {
  RELEASE_OFFER_CODE,
  hasReleaseOfferAssignment,
  assertCanReleaseOfferToCandidatePortal,
  assertReleaseOfferHolderCanAccessPortalAcceptanceRecord,
  requireReleaseOfferToCandidatePortal
};
