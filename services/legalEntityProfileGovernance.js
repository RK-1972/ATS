"use strict";

const LEGAL_ENTITIES = "legal_entities";

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function assertProfileWriteAllowed(masterRecord) {
  if (!masterRecord) {
    throw httpError("Legal entity master record not found.", 404);
  }

  if (masterRecord.version_status === "Archived") {
    throw httpError(
      "Legal entity profile cannot be changed while the master record is Archived. Roll back or republish the master record first.",
      422
    );
  }
}

async function demotePublishedMasterToDraft(pool, recordId, userName, client, reason) {
  const db = client || pool;

  const existing = await db.query(
    `SELECT id, entity_type, version, version_status
     FROM md_records
     WHERE id = $1 AND entity_type = $2 AND is_deleted = FALSE`,
    [recordId, LEGAL_ENTITIES]
  );

  const row = existing.rows[0];

  if (!row || row.version_status !== "Published") {
    return false;
  }

  await db.query(
    `UPDATE md_records SET
      version_status = 'Draft',
      modified_by = $2,
      modified_on = NOW()
     WHERE id = $1`,
    [recordId, userName]
  );

  await db.query(
    `INSERT INTO md_record_history (
      record_id, entity_type, version, status, changed_by, reason
    ) VALUES ($1,$2,$3,$4,$5,$6)`,
    [
      recordId,
      LEGAL_ENTITIES,
      row.version,
      "Draft",
      userName,
      reason || "Legal entity profile changed — master returned to Draft for publish"
    ]
  );

  return true;
}

module.exports = {
  assertProfileWriteAllowed,
  demotePublishedMasterToDraft
};