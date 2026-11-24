"use strict";

const legalEntityAssetStorageService = require("./legalEntityAssetStorageService");

const LEGAL_ENTITIES = "legal_entities";

const LEGACY_ORGANIZATION_CONTEXT = {
  organization_name: "Optalynx India Pvt Ltd",
  logo_object_key: null,
  signature_object_key: null,
  source: "legacy-default"
};

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function mapLegalEntityRow(row) {
  if (!row) {
    return null;
  }

  return {
    recordId: row.id,
    code: row.code,
    registeredLegalName: row.registered_legal_name || row.name,
    status: row.status,
    versionStatus: row.version_status,
    address_line_1: row.address_line_1,
    address_line_2: row.address_line_2,
    address_line_3: row.address_line_3,
    address_city: row.address_city,
    address_state: row.address_state,
    address_postal_code: row.address_postal_code,
    address_country: row.address_country,
    signatory_full_name: row.signatory_full_name,
    signatory_designation: row.signatory_designation,
    logo_object_key: row.logo_object_key,
    signature_object_key: row.signature_object_key
  };
}

async function loadLegalEntityByRecordId(pool, recordId) {
  const result = await pool.query(
    `SELECT
       m.id,
       m.code,
       m.name AS registered_legal_name,
       m.name,
       m.status,
       m.version_status,
       p.address_line_1,
       p.address_line_2,
       p.address_line_3,
       p.address_city,
       p.address_state,
       p.address_postal_code,
       p.address_country,
       p.signatory_full_name,
       p.signatory_designation,
       p.logo_object_key,
       p.signature_object_key
     FROM md_records m
     LEFT JOIN md_legal_entity_profiles p ON p.record_id = m.id
     WHERE m.entity_type = $1
       AND m.is_deleted = FALSE
       AND m.id = $2
     LIMIT 1`,
    [LEGAL_ENTITIES, recordId]
  );

  return mapLegalEntityRow(result.rows[0]);
}

function isEligibleLegalEntity(masterRow) {
  if (!masterRow) {
    return false;
  }

  return (
    masterRow.versionStatus === "Published" && String(masterRow.status).trim() === "Active"
  );
}

function toOrganizationMergeRow(entityRow) {
  return {
    organization_name: entityRow.registeredLegalName,
    address_line_1: entityRow.address_line_1,
    address_line_2: entityRow.address_line_2,
    address_line_3: entityRow.address_line_3,
    address_city: entityRow.address_city,
    address_state: entityRow.address_state,
    address_postal_code: entityRow.address_postal_code,
    address_country: entityRow.address_country,
    signatory_full_name: entityRow.signatory_full_name,
    signatory_designation: entityRow.signatory_designation,
    logo_object_key: entityRow.logo_object_key,
    signature_object_key: entityRow.signature_object_key,
    legal_entity_record_id: entityRow.recordId,
    source: "offer-legal-entity"
  };
}

async function listEligibleLegalEntitiesForOffers(pool) {
  const result = await pool.query(
    `SELECT
       m.id,
       m.code,
       m.name AS registered_legal_name,
       m.status,
       m.version_status,
       p.logo_object_key,
       p.signatory_full_name,
       p.signatory_designation
     FROM md_records m
     LEFT JOIN md_legal_entity_profiles p ON p.record_id = m.id
     WHERE m.entity_type = $1
       AND m.is_deleted = FALSE
       AND m.version_status = 'Published'
       AND m.status = 'Active'
     ORDER BY LOWER(m.name), LOWER(m.code)`,
    [LEGAL_ENTITIES]
  );

  return result.rows.map((row) => ({
    recordId: row.id,
    code: row.code,
    registeredLegalName: row.registered_legal_name,
    status: row.status,
    versionStatus: row.version_status,
    hasLogo: Boolean(row.logo_object_key),
    signatoryFullName: row.signatory_full_name || "",
    signatoryDesignation: row.signatory_designation || ""
  }));
}

async function assertLegalEntityEligibleForNewOffer(pool, recordId) {
  const normalized = String(recordId || "").trim();

  if (!normalized) {
    throw httpError("Legal Entity is required when creating a new offer.", 400);
  }

  const entity = await loadLegalEntityByRecordId(pool, normalized);

  if (!entity) {
    throw httpError("Selected Legal Entity was not found.", 404);
  }

  if (!isEligibleLegalEntity(entity)) {
    throw httpError(
      "Selected Legal Entity must be Published and Active.",
      422
    );
  }

  return entity;
}

async function assertOfferReferencesEligibleEntity(pool, recordId) {
  const entity = await assertLegalEntityEligibleForNewOffer(pool, recordId);

  if (!String(entity.logo_object_key || "").trim()) {
    throw httpError(
      "Selected Legal Entity must have a logo before offer letter generation.",
      422
    );
  }

  if (!String(entity.signatory_full_name || "").trim()) {
    throw httpError(
      "Selected Legal Entity must have an authorised signatory name before offer letter generation.",
      422
    );
  }

  if (!String(entity.signatory_designation || "").trim()) {
    throw httpError(
      "Selected Legal Entity must have an authorised signatory designation before offer letter generation.",
      422
    );
  }

  return entity;
}

async function resolveOrganizationContextForOfferGeneration(pool, offerRow) {
  const recordId = String(offerRow?.legal_entity_record_id || "").trim();

  if (!recordId) {
    return { ...LEGACY_ORGANIZATION_CONTEXT };
  }

  await assertOfferReferencesEligibleEntity(pool, recordId);
  const entity = await loadLegalEntityByRecordId(pool, recordId);

  return toOrganizationMergeRow(entity);
}

async function downloadEntityLogoBuffer(organizationRow) {
  const objectKey = organizationRow?.logo_object_key;

  if (!objectKey) {
    return null;
  }

  const asset = await legalEntityAssetStorageService.downloadLegalEntityAsset(
    objectKey
  );

  return asset?.buffer || null;
}

function legacyOrganizationContext() {
  return { ...LEGACY_ORGANIZATION_CONTEXT };
}

module.exports = {
  LEGAL_ENTITIES,
  LEGACY_ORGANIZATION_CONTEXT,
  listEligibleLegalEntitiesForOffers,
  assertLegalEntityEligibleForNewOffer,
  assertOfferReferencesEligibleEntity,
  resolveOrganizationContextForOfferGeneration,
  loadLegalEntityByRecordId,
  isEligibleLegalEntity,
  downloadEntityLogoBuffer,
  legacyOrganizationContext
};