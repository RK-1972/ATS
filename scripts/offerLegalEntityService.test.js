const assert = require("assert");
const { describe, it } = require("node:test");

const offerLegalEntityService = require("../services/offerLegalEntityService");

describe("offerLegalEntityService", () => {
  it("rejects empty legal entity on create", async () => {
    const pool = {};

    await assert.rejects(
      () =>
        offerLegalEntityService.assertLegalEntityEligibleForNewOffer(pool, ""),
      /required/i
    );
  });

  it("detects ineligible version/status", () => {
    assert.strictEqual(
      offerLegalEntityService.isEligibleLegalEntity({
        versionStatus: "Draft",
        status: "Active"
      }),
      false
    );

    assert.strictEqual(
      offerLegalEntityService.isEligibleLegalEntity({
        versionStatus: "Published",
        status: "Active"
      }),
      true
    );
  });

  it("returns legacy organization context when offer has no association", async () => {
    const context =
      await offerLegalEntityService.resolveOrganizationContextForOfferGeneration(
        null,
        { legal_entity_record_id: null }
      );

    assert.strictEqual(context.source, "legacy-default");
    assert.strictEqual(
      context.organization_name,
      offerLegalEntityService.LEGACY_ORGANIZATION_CONTEXT.organization_name
    );
  });
});