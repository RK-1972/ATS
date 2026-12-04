/**
 * Candidate portal — released offer summaries and acceptance acknowledgement (REQ-02).
 */

const { GENERATED_LETTER_STATUS } = require("../repositories/offerLetterRepository");
const {
  buildAcceptanceStatement
} = require("./offerAcceptanceAcknowledgementService");
const offerManagementService = require("./offerManagementService");

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function formatOfferDate(value) {
  if (!value) {
    return null;
  }

  const parsed = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString().slice(0, 10);
}

function formatJoiningDate(value) {
  if (!value) {
    return null;
  }

  const parsed = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return parsed.toISOString().slice(0, 10);
}

function resolveCandidateDisplayName(row, portalFullName) {
  const portalName = String(portalFullName || "").trim();

  if (portalName) {
    return portalName;
  }

  const masterName = [row.first_name, row.last_name].filter(Boolean).join(" ").trim();

  if (masterName) {
    return masterName;
  }

  return String(row.candidate_name || "").trim() || "Candidate";
}

function mapPortalOfferSummary(row, portalFullName) {
  const candidateName = resolveCandidateDisplayName(row, portalFullName);
  const offerStatus = String(row.offer_status || "").trim();
  const responseStatus = String(row.response_status || "").trim();
  const canRespond =
    offerStatus === "Released"
    && responseStatus !== "Accepted"
    && responseStatus !== "Declined";

  return {
    offer_id: row.offer_id,
    requisition_code: row.requisition_code,
    position_title: row.position_title,
    offered_ctc: row.offered_ctc != null ? Number(row.offered_ctc) : null,
    currency: row.currency || "INR",
    offer_date: formatOfferDate(row.offer_date),
    offer_status: offerStatus || null,
    response_status: responseStatus || "Pending",
    expected_joining_date: formatJoiningDate(row.expected_joining_date),
    candidate_name: candidateName,
    acceptance_statement_preview: canRespond
      ? buildAcceptanceStatement(candidateName, row.position_title)
      : row.acceptance_statement || null,
    can_accept: canRespond,
    can_decline: canRespond,
    accepted_on: row.accepted_on || null,
    declined_on: row.declined_on || null,
    has_acceptance_record: Boolean(row.acceptance_pdf_object_key)
  };
}

const PORTAL_OFFER_SELECT = `
  SELECT
    o.offer_id,
    o.requisition_code,
    o.position_title,
    o.offered_ctc,
    o.currency,
    o.offer_status,
    o.expected_joining_date,
    o.candidate_name,
    c.first_name,
    c.last_name,
    ol.generated_on AS offer_date,
    a.response_status,
    a.accepted_on,
    a.declined_on,
    a.acceptance_statement,
    a.acceptance_pdf_object_key
  FROM om_offers o
  INNER JOIN om_offer_letters ol
    ON ol.offer_id = o.offer_id
   AND ol.status = $2
  LEFT JOIN cand_mstr c
    ON c.candidate_id = o.candidate_id
  LEFT JOIN om_offer_acceptance a
    ON a.offer_id = o.offer_id
`;

async function listReleasedOffersForCandidate(pool, candidateId, portalFullName) {
  const normalizedCandidateId = Number(candidateId);

  if (!Number.isFinite(normalizedCandidateId)) {
    throw httpError("candidate_id is required.", 400);
  }

  const result = await pool.query(
    `${PORTAL_OFFER_SELECT}
     WHERE o.candidate_id = $1
       AND o.offer_status IN ('Released', 'Accepted', 'Declined')
     ORDER BY ol.generated_on DESC NULLS LAST, o.offer_id ASC`,
    [normalizedCandidateId, GENERATED_LETTER_STATUS]
  );

  return (result.rows || []).map((row) =>
    mapPortalOfferSummary(row, portalFullName)
  );
}

async function getReleasedOfferForCandidate(
  pool,
  candidateId,
  offerId,
  portalFullName
) {
  const normalizedCandidateId = Number(candidateId);
  const normalizedOfferId = String(offerId || "").trim();

  if (!Number.isFinite(normalizedCandidateId) || !normalizedOfferId) {
    throw httpError("Offer not found.", 404);
  }

  const result = await pool.query(
    `${PORTAL_OFFER_SELECT}
     WHERE o.candidate_id = $1
       AND o.offer_id = $3
       AND o.offer_status IN ('Released', 'Accepted', 'Declined')
     LIMIT 1`,
    [normalizedCandidateId, GENERATED_LETTER_STATUS, normalizedOfferId]
  );

  if (!result.rows[0]) {
    throw httpError("Offer not found.", 404);
  }

  return mapPortalOfferSummary(result.rows[0], portalFullName);
}

async function acceptReleasedOfferForCandidate(
  pool,
  candidateContext,
  offerId,
  { signature_image }
) {
  return offerManagementService.acceptOfferFromCandidatePortal(
    pool,
    offerId,
    candidateContext,
    { signatureImage: signature_image }
  );
}

async function declineReleasedOfferForCandidate(pool, candidateContext, offerId) {
  return offerManagementService.declineOfferFromCandidatePortal(
    pool,
    offerId,
    candidateContext
  );
}

module.exports = {
  listReleasedOffersForCandidate,
  getReleasedOfferForCandidate,
  acceptReleasedOfferForCandidate,
  declineReleasedOfferForCandidate
};