const assert = require("assert");
const { describe, it } = require("node:test");

const legalEntityProfileValidation = require("../services/legalEntityProfileValidation");
const legalEntityImageValidation = require("../services/legalEntityImageValidation");
const legalEntityProfileService = require("../services/legalEntityProfileService");

describe("legalEntityProfileValidation", () => {
  it("accepts empty optional registration fields", () => {
    const result = legalEntityProfileValidation.validateProfilePayload({});

    assert.strictEqual(result.cin, null);
    assert.strictEqual(result.pan, null);
    assert.strictEqual(result.gstin, null);
  });

  it("validates Indian identifier formats when provided", () => {
    const result = legalEntityProfileValidation.validateProfilePayload({
      pan: "ABCDE1234F",
      gstin: "29ABCDE1234F1Z5",
      cin: "U12345KA2010PTC012345"
    });

    assert.strictEqual(result.pan, "ABCDE1234F");
    assert.strictEqual(result.gstin, "29ABCDE1234F1Z5");
    assert.strictEqual(result.cin, "U12345KA2010PTC012345");
  });

  it("rejects invalid email", () => {
    assert.throws(
      () =>
        legalEntityProfileValidation.validateProfilePayload({
          officialEmail: "not-an-email"
        }),
      /email/i
    );
  });

  it("builds registered address and future merge tokens", () => {
    const profile = legalEntityProfileValidation.validateProfilePayload({
      addressLine1: "Line 1",
      addressCity: "Bengaluru",
      addressCountry: "India",
      cin: "U12345KA2010PTC012345",
      signatoryFullName: "Alex Signer",
      signatoryDesignation: "Director"
    });

    const address =
      legalEntityProfileValidation.buildRegisteredAddressLine(profile);
    assert.ok(address.includes("Line 1"));
    assert.ok(address.includes("Bengaluru"));

    const tokens = legalEntityProfileValidation.buildOfferLetterOrganizationContext(
      {
        ...profile,
        logoObjectKey: "master-data/legal-entities/x/logo.png",
        signatureObjectKey: null
      },
      { name: "Optalynx India Pvt Ltd" }
    );

    assert.strictEqual(tokens["ORGANIZATION.NAME"], "Optalynx India Pvt Ltd");
    assert.strictEqual(tokens["ORGANIZATION.SIGNATORY_NAME"], "Alex Signer");
    assert.ok(tokens["ORGANIZATION.REGISTERED_ADDRESS"].includes("Bengaluru"));
  });
});

describe("legalEntityImageValidation", () => {
  it("detects PNG magic bytes", () => {
    const buffer = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0, 0, 0, 0,
      0, 0, 0, 0,
      0, 0, 0x00, 0x64,
      0, 0, 0, 0x32
    ]);

    const mime = legalEntityImageValidation.detectImageMime(buffer);
    assert.strictEqual(mime, "image/png");

    const validated = legalEntityImageValidation.validateLogoUpload({
      buffer,
      size: buffer.length,
      mimetype: "image/png",
      originalname: "logo.png"
    });

    assert.strictEqual(validated.mimeType, "image/png");
    assert.strictEqual(validated.width, 100);
    assert.strictEqual(validated.height, 50);
  });
});

describe("legalEntityProfile governance integration", () => {
  it("archived master records cannot be saved via service", async () => {
    const pool = {
      async query(sql) {
        if (sql.includes("FROM md_records")) {
          return {
            rows: [
              {
                id: "md-legal_entities-archived",
                entity_type: "legal_entities",
                version_status: "Archived"
              }
            ]
          };
        }
        return { rows: [] };
      }
    };

    await assert.rejects(
      () =>
        legalEntityProfileService.upsertProfile(
          pool,
          "md-legal_entities-archived",
          {},
          { user: { role_name: "Admin", full_name: "Admin" } }
        ),
      /Archived/i
    );
  });
});

describe("legalEntityProfileService", () => {
  it("returns empty profile when extension row is missing", async () => {
    const pool = {
      async query(sql, params) {
        if (sql.includes("FROM md_records")) {
          return {
            rows: [
              {
                id: params[0],
                entity_type: "legal_entities",
                name: "Test Legal",
                is_deleted: false
              }
            ]
          };
        }

        if (sql.includes("FROM md_legal_entity_profiles")) {
          return { rows: [] };
        }

        throw new Error(`Unexpected SQL: ${sql.slice(0, 80)}`);
      }
    };

    const profile = await legalEntityProfileService.getProfile(
      pool,
      "md-legal_entities-test"
    );

    assert.strictEqual(profile.hasProfile, false);
    assert.strictEqual(profile.recordId, "md-legal_entities-test");
    assert.strictEqual(profile.signatoryFullName, "");
  });
});