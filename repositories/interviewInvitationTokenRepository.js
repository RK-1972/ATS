"use strict";

const crypto = require("crypto");

function hashToken(rawToken) {
  return crypto.createHash("sha256").update(String(rawToken || "")).digest("hex");
}

function generateRawToken() {
  return crypto.randomBytes(32).toString("hex");
}

async function revokeTokensForInterviewBelowVersion(pool, interviewId, invitationVersion) {
  await pool.query(
    `UPDATE im_interview_invitation_tokens
     SET revoked_at = COALESCE(revoked_at, NOW())
     WHERE interview_id = $1
       AND invitation_version < $2
       AND revoked_at IS NULL`,
    [interviewId, invitationVersion]
  );
}

async function revokeSiblingTokens(pool, interviewId, invitationVersion, exceptTokenId) {
  await pool.query(
    `UPDATE im_interview_invitation_tokens
     SET revoked_at = NOW()
     WHERE interview_id = $1
       AND invitation_version = $2
       AND token_id <> $3
       AND revoked_at IS NULL
       AND consumed_at IS NULL`,
    [interviewId, invitationVersion, exceptTokenId]
  );
}

async function insertToken(pool, {
  interviewId,
  invitationVersion,
  action,
  rawToken,
  expiresAt
}) {
  const tokenHash = hashToken(rawToken);
  const result = await pool.query(
    `INSERT INTO im_interview_invitation_tokens (
      interview_id, invitation_version, action, token_hash, expires_at
    ) VALUES ($1, $2, $3, $4, $5)
    RETURNING token_id, token_hash, action, invitation_version, expires_at`,
    [interviewId, invitationVersion, action, tokenHash, expiresAt]
  );

  return {
    ...result.rows[0],
    rawToken
  };
}

async function findByTokenHash(pool, tokenHash) {
  const result = await pool.query(
    `SELECT t.*, i.interview_status, i.interview_date, i.interview_time,
            i.round_type, i.invitation_version AS current_invitation_version,
            i.candidate_response_status, i.candidate_response_at, i.meeting_link,
            i.map_id, i.req_id, i.created_by
     FROM im_interview_invitation_tokens t
     INNER JOIN im_interviews i ON i.interview_id = t.interview_id
     WHERE t.token_hash = $1
     LIMIT 1`,
    [tokenHash]
  );

  return result.rows[0] || null;
}

async function markConsumed(pool, tokenId) {
  await pool.query(
    `UPDATE im_interview_invitation_tokens
     SET consumed_at = NOW()
     WHERE token_id = $1 AND consumed_at IS NULL`,
    [tokenId]
  );
}

module.exports = {
  hashToken,
  generateRawToken,
  revokeTokensForInterviewBelowVersion,
  revokeSiblingTokens,
  insertToken,
  findByTokenHash,
  markConsumed
};