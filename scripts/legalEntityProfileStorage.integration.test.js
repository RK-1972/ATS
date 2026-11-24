/**
 * Object storage integration for legal entity logos/signatures.
 * Requires DB_* and working object storage (R2 or ON_PREMISES).
 *
 * node --test scripts/legalEntityProfileStorage.integration.test.js
 */
require("dotenv").config();

const assert = require("assert");
const { describe, it, before, after } = require("node:test");
const { Pool } = require("pg");

const legalEntityProfileService = require("../services/legalEntityProfileService");
const legalEntityAssetStorageService = require("../services/legalEntityAssetStorageService");

const RECORD_ID = "__integration-legal-entity-profile__";
const adminReq = {
  user: {
    full_name: "Integration Admin",
    role_name: "Admin",
    email_id: "integration-admin@test"
  }
};

function tinyPngBuffer() {
  return Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x20, 0x00, 0x00, 0x00, 0x20,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x73, 0x7a, 0xf4,
    0xbd, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
    0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
    0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
    0x42, 0x60, 0x82
  ]);
}

function storageConfigured() {
  try {
    const {
      getObjectStorageBucket
    } = require("../services/objectStorageClient");
    return Boolean(getObjectStorageBucket());
  } catch (_error) {
    return false;
  }
}

describe("legal entity profile storage integration", { skip: !storageConfigured() }, () => {
  let pool;
  let logoKey;
  let signatureKey;

  before(async () => {
    pool = new Pool({
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 5432),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME
    });

    await pool.query(
      `INSERT INTO md_records (
        id, entity_type, code, name, description, status, version, version_status, created_by, modified_by
      ) VALUES ($1,'legal_entities','LE-INT-TEST','Integration Legal Entity','integration',$2,1.0,'Draft',$3,$3)
      ON CONFLICT (id) DO UPDATE SET
        code = EXCLUDED.code,
        name = EXCLUDED.name,
        version_status = 'Draft',
        status = 'Active',
        is_deleted = FALSE,
        modified_on = NOW()`,
      [RECORD_ID, "Active", adminReq.user.full_name]
    );
  });

  after(async () => {
    if (logoKey) {
      await legalEntityAssetStorageService.deleteLegalEntityAsset(logoKey).catch(() => {});
    }
    if (signatureKey) {
      await legalEntityAssetStorageService
        .deleteLegalEntityAsset(signatureKey)
        .catch(() => {});
    }

    await pool.query(`DELETE FROM md_legal_entity_profiles WHERE record_id = $1`, [
      RECORD_ID
    ]);
    await pool.query(`DELETE FROM md_records WHERE id = $1`, [RECORD_ID]);
    await pool.end();
  });

  it("uploads, downloads, replaces and deletes logo", async () => {
    const file = {
      buffer: tinyPngBuffer(),
      size: 67,
      mimetype: "image/png",
      originalname: "integration-logo.png"
    };

    const first = await legalEntityProfileService.uploadLogo(
      pool,
      RECORD_ID,
      file,
      adminReq
    );
    logoKey = first.logo.objectKey;
    assert.ok(logoKey);

    const row = await pool.query(
      `SELECT logo_object_key FROM md_legal_entity_profiles WHERE record_id = $1`,
      [RECORD_ID]
    );
    assert.strictEqual(row.rows[0].logo_object_key, logoKey);

    const downloaded = await legalEntityProfileService.downloadLogo(
      pool,
      RECORD_ID
    );
    assert.ok(downloaded.buffer.length > 0);

    const replaced = await legalEntityProfileService.uploadLogo(
      pool,
      RECORD_ID,
      file,
      adminReq
    );
    assert.notStrictEqual(replaced.logo.objectKey, logoKey);
    logoKey = replaced.logo.objectKey;

    const removed = await legalEntityProfileService.removeLogo(
      pool,
      RECORD_ID,
      adminReq
    );
    assert.strictEqual(removed.logo.objectKey, null);
    logoKey = null;
  });

  it("uploads and deletes optional signature image", async () => {
    const file = {
      buffer: tinyPngBuffer(),
      size: 67,
      mimetype: "image/png",
      originalname: "integration-signature.png"
    };

    const uploaded = await legalEntityProfileService.uploadSignature(
      pool,
      RECORD_ID,
      file,
      adminReq
    );
    signatureKey = uploaded.signature.objectKey;
    assert.ok(signatureKey);

    const downloaded = await legalEntityProfileService.downloadSignature(
      pool,
      RECORD_ID
    );
    assert.ok(downloaded.buffer.length > 0);

    const removed = await legalEntityProfileService.removeSignature(
      pool,
      RECORD_ID,
      adminReq
    );
    assert.strictEqual(removed.signature.objectKey, null);
    signatureKey = null;
  });
});