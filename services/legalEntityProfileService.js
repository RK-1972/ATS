"use strict";

const legalEntityProfileRepository = require("../repositories/legalEntityProfileRepository");
const legalEntityProfileValidation = require("./legalEntityProfileValidation");
const legalEntityImageValidation = require("./legalEntityImageValidation");
const legalEntityAssetStorageService = require("./legalEntityAssetStorageService");
const {
  assertProfileWriteAllowed,
  demotePublishedMasterToDraft
} = require("./legalEntityProfileGovernance");

const LEGAL_ENTITIES = "legal_entities";

function httpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function userContext(req) {
  return {
    name: req.user?.full_name || req.user?.email_id || "System User",
    role: req.user?.role_name || "Admin"
  };
}

function emptyProfile(recordId) {
  return {
    profileId: null,
    recordId,
    countryCode: "",
    companyRegistrationNumber: "",
    cin: "",
    pan: "",
    tan: "",
    gstin: "",
    placeOfRegistration: "",
    dateOfIncorporation: "",
    registrationJurisdiction: "",
    addressLine1: "",
    addressLine2: "",
    addressLine3: "",
    addressCity: "",
    addressState: "",
    addressPostalCode: "",
    addressCountry: "",
    officialEmail: "",
    officialPhone: "",
    websiteUrl: "",
    logo: {
      objectKey: null,
      mimeType: null,
      fileName: null,
      fileSizeBytes: null,
      widthPx: null,
      heightPx: null,
      uploadedOn: null,
      uploadedBy: null
    },
    signatoryFullName: "",
    signatoryDesignation: "",
    signature: {
      objectKey: null,
      mimeType: null,
      fileName: null,
      fileSizeBytes: null,
      uploadedOn: null,
      uploadedBy: null
    },
    hasProfile: false
  };
}

async function assertLegalEntityRecord(pool, recordId) {
  const record = await legalEntityProfileRepository.findMasterLegalEntity(
    pool,
    recordId
  );

  if (!record) {
    throw httpError("Legal entity master record not found.", 404);
  }

  return record;
}

async function getProfile(pool, recordId) {
  await assertLegalEntityRecord(pool, recordId);

  const profile = await legalEntityProfileRepository.findProfileByRecordId(
    pool,
    recordId
  );

  return profile || emptyProfile(recordId);
}

async function upsertProfile(pool, recordId, payload, req) {
  const user = userContext(req);
  const validated = legalEntityProfileValidation.validateProfilePayload(payload);

  const masterRecord = await assertLegalEntityRecord(pool, recordId);
  assertProfileWriteAllowed(masterRecord);

  const existing = await legalEntityProfileRepository.findProfileByRecordId(
    pool,
    recordId
  );

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await demotePublishedMasterToDraft(
      pool,
      recordId,
      user.name,
      client,
      "Legal entity profile updated"
    );

    const saved = existing?.hasProfile
      ? await legalEntityProfileRepository.updateProfile(
        pool,
        recordId,
        validated,
        user.name,
        client
      )
      : await legalEntityProfileRepository.insertProfile(
        pool,
        recordId,
        validated,
        user.name,
        client
      );

    await client.query("COMMIT");

    await writeProfileAudit(pool, req, recordId, "Legal entity profile saved");

    return saved;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function writeProfileAudit(pool, req, recordId, action) {
  const user = userContext(req);

  await pool.query(
    `INSERT INTO md_enterprise_audit (
      audit_id, event_type, module, entity, entity_id,
      action, user_name, user_role, metadata
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      `audit-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      "LegalEntityProfileAsset",
      "Enterprise Master Data",
      LEGAL_ENTITIES,
      recordId,
      action,
      user.name,
      user.role,
      JSON.stringify({ recordId })
    ]
  );
}

async function uploadLogo(pool, recordId, file, req) {
  const user = userContext(req);

  const masterRecord = await assertLegalEntityRecord(pool, recordId);
  assertProfileWriteAllowed(masterRecord);

  const imageMeta = legalEntityImageValidation.validateLogoUpload(file);
  const existing = await legalEntityProfileRepository.findProfileByRecordId(
    pool,
    recordId
  );

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await demotePublishedMasterToDraft(
      pool,
      recordId,
      user.name,
      client,
      "Legal entity logo updated"
    );

    if (!existing?.hasProfile) {
      await legalEntityProfileRepository.insertProfile(
        pool,
        recordId,
        legalEntityProfileValidation.validateProfilePayload({}),
        user.name,
        client
      );
    }

    const objectKey = await legalEntityAssetStorageService.uploadLegalEntityAsset({
      recordId,
      assetKind: "logo",
      buffer: file.buffer,
      mimeType: imageMeta.mimeType,
      fileName: imageMeta.fileName
    });

    const previousKey = existing?.logo?.objectKey;

    const result = await client.query(
    `UPDATE md_legal_entity_profiles SET
      logo_object_key = $2,
      logo_mime_type = $3,
      logo_file_name = $4,
      logo_file_size_bytes = $5,
      logo_width_px = $6,
      logo_height_px = $7,
      logo_uploaded_on = NOW(),
      logo_uploaded_by = $8,
      modified_by = $8,
      modified_on = NOW()
    WHERE record_id = $1
    RETURNING record_id`,
    [
      recordId,
      objectKey,
      imageMeta.mimeType,
      imageMeta.fileName,
      imageMeta.fileSizeBytes,
      imageMeta.width,
      imageMeta.height,
      user.name
    ]
  );

    if (!result.rows.length) {
      throw httpError("Legal entity profile is not available.", 404);
    }

    await client.query("COMMIT");

    if (previousKey && previousKey !== objectKey) {
      await legalEntityAssetStorageService
        .deleteLegalEntityAsset(previousKey)
        .catch(() => {});
    }

    await writeProfileAudit(pool, req, recordId, "Legal entity logo uploaded");

    return getProfile(pool, recordId);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function removeLogo(pool, recordId, req) {
  const user = userContext(req);
  const masterRecord = await assertLegalEntityRecord(pool, recordId);
  assertProfileWriteAllowed(masterRecord);

  const existing = await legalEntityProfileRepository.findProfileByRecordId(
    pool,
    recordId
  );

  if (!existing?.logo?.objectKey) {
    return getProfile(pool, recordId);
  }

  const previousKey = existing.logo.objectKey;

  await demotePublishedMasterToDraft(
    pool,
    recordId,
    user.name,
    null,
    "Legal entity logo removed"
  );

  await pool.query(
    `UPDATE md_legal_entity_profiles SET
      logo_object_key = NULL,
      logo_mime_type = NULL,
      logo_file_name = NULL,
      logo_file_size_bytes = NULL,
      logo_width_px = NULL,
      logo_height_px = NULL,
      logo_uploaded_on = NULL,
      logo_uploaded_by = NULL,
      modified_on = NOW()
    WHERE record_id = $1`,
    [recordId]
  );

  await legalEntityAssetStorageService
    .deleteLegalEntityAsset(previousKey)
    .catch(() => {});

  await writeProfileAudit(pool, req, recordId, "Legal entity logo removed");

  return getProfile(pool, recordId);
}

async function uploadSignature(pool, recordId, file, req) {
  const user = userContext(req);

  const masterRecord = await assertLegalEntityRecord(pool, recordId);
  assertProfileWriteAllowed(masterRecord);

  const imageMeta = legalEntityImageValidation.validateSignatureUpload(file);
  const existing = await legalEntityProfileRepository.findProfileByRecordId(
    pool,
    recordId
  );

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await demotePublishedMasterToDraft(
      pool,
      recordId,
      user.name,
      client,
      "Legal entity signature updated"
    );

    if (!existing?.hasProfile) {
      await legalEntityProfileRepository.insertProfile(
        pool,
        recordId,
        legalEntityProfileValidation.validateProfilePayload({}),
        user.name,
        client
      );
    }

    const objectKey = await legalEntityAssetStorageService.uploadLegalEntityAsset({
      recordId,
      assetKind: "signature",
      buffer: file.buffer,
      mimeType: imageMeta.mimeType,
      fileName: imageMeta.fileName
    });

    const previousKey = existing?.signature?.objectKey;

    const updateResult = await client.query(
      `UPDATE md_legal_entity_profiles SET
        signature_object_key = $2,
        signature_mime_type = $3,
        signature_file_name = $4,
        signature_file_size_bytes = $5,
        signature_uploaded_on = NOW(),
        signature_uploaded_by = $6,
        modified_by = $6,
        modified_on = NOW()
      WHERE record_id = $1`,
      [
        recordId,
        objectKey,
        imageMeta.mimeType,
        imageMeta.fileName,
        imageMeta.fileSizeBytes,
        user.name
      ]
    );

    if (!updateResult.rowCount) {
      throw httpError("Legal entity profile is not available.", 404);
    }

    await client.query("COMMIT");

    if (previousKey && previousKey !== objectKey) {
      await legalEntityAssetStorageService
        .deleteLegalEntityAsset(previousKey)
        .catch(() => {});
    }

    await writeProfileAudit(pool, req, recordId, "Legal entity signature uploaded");

    return getProfile(pool, recordId);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function removeSignature(pool, recordId, req) {
  const user = userContext(req);
  const masterRecord = await assertLegalEntityRecord(pool, recordId);
  assertProfileWriteAllowed(masterRecord);

  const existing = await legalEntityProfileRepository.findProfileByRecordId(
    pool,
    recordId
  );

  if (!existing?.signature?.objectKey) {
    return getProfile(pool, recordId);
  }

  const previousKey = existing.signature.objectKey;

  await demotePublishedMasterToDraft(
    pool,
    recordId,
    user.name,
    null,
    "Legal entity signature removed"
  );

  await pool.query(
    `UPDATE md_legal_entity_profiles SET
      signature_object_key = NULL,
      signature_mime_type = NULL,
      signature_file_name = NULL,
      signature_file_size_bytes = NULL,
      signature_uploaded_on = NULL,
      signature_uploaded_by = NULL,
      modified_on = NOW()
    WHERE record_id = $1`,
    [recordId]
  );

  await legalEntityAssetStorageService
    .deleteLegalEntityAsset(previousKey)
    .catch(() => {});

  await writeProfileAudit(pool, req, recordId, "Legal entity signature removed");

  return getProfile(pool, recordId);
}

async function downloadLogo(pool, recordId) {
  await assertLegalEntityRecord(pool, recordId);

  const profile = await legalEntityProfileRepository.findProfileByRecordId(
    pool,
    recordId
  );

  if (!profile?.logo?.objectKey) {
    throw httpError("Legal entity logo is not available.", 404);
  }

  const asset = await legalEntityAssetStorageService.downloadLegalEntityAsset(
    profile.logo.objectKey
  );

  return {
    buffer: asset.buffer,
    contentType: profile.logo.mimeType || asset.contentType,
    fileName: profile.logo.fileName || "logo"
  };
}

async function downloadSignature(pool, recordId) {
  await assertLegalEntityRecord(pool, recordId);

  const profile = await legalEntityProfileRepository.findProfileByRecordId(
    pool,
    recordId
  );

  if (!profile?.signature?.objectKey) {
    throw httpError("Legal entity signature image is not available.", 404);
  }

  const asset = await legalEntityAssetStorageService.downloadLegalEntityAsset(
    profile.signature.objectKey
  );

  return {
    buffer: asset.buffer,
    contentType: profile.signature.mimeType || asset.contentType,
    fileName: profile.signature.fileName || "signature"
  };
}

function buildFutureOfferMergeContext(profile, masterRecord) {
  const flat = legalEntityProfileValidation.buildOfferLetterOrganizationContext(
    {
      ...profile,
      logoObjectKey: profile.logo?.objectKey,
      signatureObjectKey: profile.signature?.objectKey
    },
    masterRecord
  );

  return flat;
}

module.exports = {
  emptyProfile,
  getProfile,
  upsertProfile,
  uploadLogo,
  removeLogo,
  uploadSignature,
  removeSignature,
  downloadLogo,
  downloadSignature,
  buildFutureOfferMergeContext
};