const assert = require("assert");
const { describe, it } = require("node:test");

const {
  assertProfileWriteAllowed
} = require("../services/legalEntityProfileGovernance");
const {
  demotePublishedMasterToDraft
} = require("../services/legalEntityProfileGovernance");

describe("legalEntityProfileGovernance", () => {
  it("blocks profile writes for Archived master records", () => {
    assert.throws(
      () =>
        assertProfileWriteAllowed({
          id: "md-legal_entities-test",
          version_status: "Archived"
        }),
      /Archived/i
    );
  });

  it("allows profile writes for Draft and Published master records", () => {
    assert.doesNotThrow(() =>
      assertProfileWriteAllowed({ version_status: "Draft" })
    );
    assert.doesNotThrow(() =>
      assertProfileWriteAllowed({ version_status: "Published" })
    );
  });

  it("demotes Published legal entity to Draft with history", async () => {
    const state = {
      version_status: "Published",
      version: 1.2,
      entity_type: "legal_entities"
    };

    const pool = {
      async query(sql, params) {
        if (sql.includes("SELECT id, entity_type, version, version_status")) {
          return { rows: [state] };
        }

        if (sql.startsWith("UPDATE md_records SET")) {
          state.version_status = "Draft";
          return { rowCount: 1 };
        }

        if (sql.includes("INSERT INTO md_record_history")) {
          assert.strictEqual(params[3], "Draft");
          return { rowCount: 1 };
        }

        throw new Error(`Unhandled SQL: ${sql.slice(0, 60)}`);
      }
    };

    const demoted = await demotePublishedMasterToDraft(
      pool,
      "md-legal_entities-test",
      "Test Admin",
      pool,
      "Profile updated"
    );

    assert.strictEqual(demoted, true);
    assert.strictEqual(state.version_status, "Draft");
  });
});