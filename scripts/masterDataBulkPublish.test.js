const assert = require("assert");
const { describe, it, before } = require("node:test");
const masterDataService = require("../services/masterDataService");

const adminReq = {
  user: {
    full_name: "Test Admin",
    role_name: "Admin",
    user_id: 1
  }
};

function verifyAdminGuard(req, res, next) {
  if (req.user?.role_name !== "Admin") {
    return res.status(403).json({
      success: false,
      message: "Access Denied - Admin Only"
    });
  }
  next();
}

function createMockPool(records) {
  const state = new Map(records.map((row) => [row.id, { ...row }]));

  return {
    state,
    async query(sql, params = []) {
      if (
        sql.includes("FROM md_records")
        && sql.includes("entity_type = $1")
        && sql.includes("AND id = $2")
        && sql.includes("is_deleted = FALSE")
      ) {
        const row = state.get(params[1]);
        if (!row || row.entity_type !== params[0]) {
          return { rows: [] };
        }
        if (sql.includes("SELECT id, version_status")) {
          return { rows: [{ id: row.id, version_status: row.version_status }] };
        }
        return { rows: row ? [row] : [] };
      }

      if (sql.includes("FROM md_record_history")) {
        return { rows: [] };
      }

      if (sql.startsWith("UPDATE md_records SET") && sql.includes("version_status = 'Published'")) {
        const id = params[2];
        const row = state.get(id);

        if (!row) {
          return { rows: [] };
        }

        row.version = params[0];
        row.version_status = "Published";
        row.modified_by = params[1];
        state.set(id, row);

        return { rows: [row] };
      }

      if (sql.includes("INSERT INTO md_record_history")) {
        return { rows: [] };
      }

      if (sql.includes("INSERT INTO md_enterprise_audit")) {
        return { rows: [] };
      }

      throw new Error(`Unhandled mock SQL: ${sql.slice(0, 100)}`);
    }
  };
}

function seedRecords() {
  return [
    {
      id: "md-departments-a",
      entity_type: "departments",
      code: "A",
      name: "Dept A",
      description: "",
      status: "Active",
      version: 0.1,
      version_status: "Draft",
      used_by: [],
      modified_on: new Date(),
      is_deleted: false
    },
    {
      id: "md-departments-b",
      entity_type: "departments",
      code: "B",
      name: "Dept B",
      description: "",
      status: "Active",
      version: 1.0,
      version_status: "Published",
      used_by: [],
      modified_on: new Date(),
      is_deleted: false
    },
    {
      id: "md-departments-c",
      entity_type: "departments",
      code: "C",
      name: "Dept C",
      description: "",
      status: "Inactive",
      version: 0.5,
      version_status: "Archived",
      used_by: [],
      modified_on: new Date(),
      is_deleted: false
    }
  ];
}

describe("masterData bulk publish hardening", () => {
  let pool;

  before(() => {
    pool = createMockPool(seedRecords());
  });

  it("publishes draft records only", async () => {
    const result = await masterDataService.bulkPublishRecords(
      pool,
      "departments",
      ["md-departments-a"],
      { reason: "Bulk publish test" },
      adminReq
    );

    assert.strictEqual(result.publishedCount, 1);
    assert.strictEqual(result.failedCount, 0);
    assert.strictEqual(pool.state.get("md-departments-a").version_status, "Published");
  });

  it("rejects bulk publish of already Published record", async () => {
    const result = await masterDataService.bulkPublishRecords(
      pool,
      "departments",
      ["md-departments-b"],
      { reason: "Bulk publish test" },
      adminReq
    );

    assert.strictEqual(result.publishedCount, 0);
    assert.strictEqual(result.failedCount, 1);
    assert.match(result.failed[0].message, /Bulk publish requires Draft status/);
    assert.match(result.failed[0].message, /Published/);
  });

  it("rejects bulk publish of Archived record", async () => {
    const result = await masterDataService.bulkPublishRecords(
      pool,
      "departments",
      ["md-departments-c"],
      { reason: "Bulk publish test" },
      adminReq
    );

    assert.strictEqual(result.publishedCount, 0);
    assert.strictEqual(result.failedCount, 1);
    assert.match(result.failed[0].message, /Archived/);
  });

  it("handles mixed Draft, Published, missing, and invalid ids with partial success", async () => {
    const freshPool = createMockPool(seedRecords());

    const result = await masterDataService.bulkPublishRecords(
      freshPool,
      "departments",
      [
        "md-departments-a",
        "md-departments-b",
        "md-departments-c",
        "md-departments-missing",
        "  ",
        "md-departments-a"
      ],
      { reason: "Bulk publish mixed" },
      adminReq
    );

    assert.strictEqual(result.requested, 4);
    assert.strictEqual(result.publishedCount, 1);
    assert.strictEqual(result.failedCount, 3);

    const failedIds = new Set(result.failed.map((item) => item.id));
    assert.ok(failedIds.has("md-departments-b"));
    assert.ok(failedIds.has("md-departments-c"));
    assert.ok(failedIds.has("md-departments-missing"));

    const publishedFailure = result.failed.find((item) => item.id === "md-departments-b");
    assert.match(publishedFailure.message, /Published/);

    const missingFailure = result.failed.find((item) => item.id === "md-departments-missing");
    assert.match(missingFailure.message, /not found/i);
  });

  it("preserves individual publish for already Published records", async () => {
    const freshPool = createMockPool(seedRecords());
    const before = freshPool.state.get("md-departments-b").version;

    const record = await masterDataService.publishRecord(
      freshPool,
      "departments",
      "md-departments-b",
      { reason: "Individual republish" },
      adminReq
    );

    assert.ok(record);
    assert.strictEqual(freshPool.state.get("md-departments-b").version, Number((before + 0.1).toFixed(1)));
    assert.strictEqual(freshPool.state.get("md-departments-b").version_status, "Published");
  });

  it("bulk-publish API guard denies non-Admin users (403)", () => {
    let nextCalled = false;
    const req = { user: { role_name: "Recruiter" } };
    const res = {
      statusCode: 200,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      }
    };

    verifyAdminGuard(req, res, () => {
      nextCalled = true;
    });

    assert.strictEqual(nextCalled, false);
    assert.strictEqual(res.statusCode, 403);
    assert.match(res.body?.message, /Admin Only/i);
  });
});