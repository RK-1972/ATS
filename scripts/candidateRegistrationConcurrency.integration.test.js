/**
 * REGISTERED candidate duplicate prevention — PostgreSQL concurrency integration.
 *
 * Uses DB_* from .env when present (local dev). Skips when PostgreSQL is unreachable.
 * Creates disposable REGISTERED rows and deletes them after each scenario.
 */
require("dotenv").config();

const assert = require("node:assert/strict");
const { describe, it, before, after } = require("node:test");
const { Pool } = require("pg");

const candidateRegistrationValidation = require("../services/candidateRegistrationValidation");
const { allocateNextCandidateCode } = require("../utils/candidateCodeGenerator");

function createPoolFromEnv() {
  const host = process.env.DB_HOST;
  const database = process.env.DB_NAME;

  if (!host || !database) {
    return null;
  }

  return new Pool({
    host,
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database
  });
}

async function probePool(pool) {
  try {
    await pool.query("SELECT 1");
    return { ok: true };
  } catch (error) {
    return { ok: false, message: error.message };
  }
}

async function assertIndex059(pool) {
  const result = await pool.query(
    `
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'uq_cand_mstr_registered_pan_upper'
    LIMIT 1
    `
  );

  assert.equal(result.rows.length, 1);
  const def = String(result.rows[0].indexdef || "");

  assert.match(def, /uq_cand_mstr_registered_pan_upper/i);
  assert.match(def, /upper\(.*pan_number\)/i);
  assert.match(def, /REGISTERED/i);
  assert.match(def, /pan_number IS NOT NULL/i);
  assert.match(def, /TRIM\(.*pan_number\).*<> ''/i);
}

async function attemptRegisteredInsert(client, payload) {
  const {
    first_name,
    last_name,
    email_id,
    mobile_number,
    pan_number,
    created_by = "CONCURRENCY_TEST"
  } = payload;

  await client.query("BEGIN");

  try {
    const normalizedPan =
      candidateRegistrationValidation.normalizePan(pan_number);
    const registrationLockKeys = [];

    const emailLockKey =
      candidateRegistrationValidation.normalizeEmail(email_id);

    if (emailLockKey) {
      registrationLockKeys.push(`reg-email:${emailLockKey}`);
    }

    const mobileLockKey =
      candidateRegistrationValidation.normalizeMobileDigits(mobile_number);

    if (mobileLockKey) {
      registrationLockKeys.push(`reg-mobile:${mobileLockKey}`);
    }

    if (normalizedPan) {
      registrationLockKeys.push(`reg-pan:${normalizedPan}`);
    }

    for (const lockKey of registrationLockKeys) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
        lockKey
      ]);
    }

    await candidateRegistrationValidation.assertNoDuplicateRegisteredContact(
      client,
      { email_id, mobile_number }
    );

    if (normalizedPan) {
      await candidateRegistrationValidation.assertNoDuplicateRegisteredPan(
        client,
        normalizedPan
      );
    }

    const candidateCode = await allocateNextCandidateCode(client);

    const insertResult = await client.query(
      `
      INSERT INTO cand_mstr (
        candidate_code,
        first_name,
        last_name,
        email_id,
        pan_number,
        mobile_number,
        candidate_status,
        created_by
      )
      VALUES ($1, $2, $3, $4, $5, $6, 'REGISTERED', $7)
      RETURNING candidate_id
      `,
      [
        candidateCode,
        first_name,
        last_name,
        email_id,
        normalizedPan,
        mobile_number,
        created_by
      ]
    );

    await client.query("COMMIT");

    return {
      ok: true,
      candidate_id: insertResult.rows[0].candidate_id
    };
  } catch (error) {
    await client.query("ROLLBACK");

    return {
      ok: false,
      status: error.status,
      code: error.code,
      pgCode: error.code,
      message: error.message
    };
  }
}

async function runPairRace(pool, leftPayload, rightPayload) {
  const clientA = await pool.connect();
  const clientB = await pool.connect();
  const createdIds = [];

  try {
    const [outcomeA, outcomeB] = await Promise.all([
      attemptRegisteredInsert(clientA, leftPayload),
      attemptRegisteredInsert(clientB, rightPayload)
    ]);

    if (outcomeA.ok) {
      createdIds.push(outcomeA.candidate_id);
    }

    if (outcomeB.ok) {
      createdIds.push(outcomeB.candidate_id);
    }

    const successes = [outcomeA, outcomeB].filter((item) => item.ok);

    assert.equal(
      successes.length,
      1,
      `expected exactly one success; got ${successes.length} (a=${outcomeA.ok}, b=${outcomeB.ok})`
    );

    const failure = outcomeA.ok ? outcomeB : outcomeA;

    assert.ok(
      failure.status === 409 ||
        failure.code === "23505" ||
        failure.pgCode === "23505",
      `expected 409 or unique violation, got status=${failure.status} code=${failure.code} message=${failure.message}`
    );

    return { createdIds, outcomeA, outcomeB };
  } finally {
    clientA.release();
    clientB.release();

    if (createdIds.length > 0) {
      await pool.query(
        `DELETE FROM cand_mstr WHERE candidate_id = ANY($1::int[])`,
        [createdIds]
      );
    }
  }
}

function uniqueSuffix() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

describe("candidate REGISTERED duplicate concurrency (PostgreSQL)", {
  concurrency: 1
}, () => {
  let pool;
  let enabled = false;
  let skipReason = null;

  before(async () => {
    pool = createPoolFromEnv();

    if (!pool) {
      skipReason = "DB_HOST / DB_NAME not configured in environment";
      return;
    }

    const probe = await probePool(pool);

    if (!probe.ok) {
      skipReason = probe.message;
      await pool.end().catch(() => {});
      pool = null;
      return;
    }

    enabled = true;
  });

  after(async () => {
    if (pool) {
      await pool.end().catch(() => {});
    }
  });

  it("index 059 partial unique PAN index is present and unchanged", async () => {
    if (!enabled) {
      console.log(`SKIP: ${skipReason}`);
      return;
    }

    await assertIndex059(pool);
  });

  it("concurrent same email, different mobile — only one succeeds", async () => {
    if (!enabled) {
      console.log(`SKIP: ${skipReason}`);
      return;
    }

    const suffix = uniqueSuffix();
    const email = `conc-email-${suffix}@example.test`;

    await runPairRace(
      pool,
      {
        first_name: "Con",
        last_name: "TestA",
        email_id: email,
        mobile_number: "9100000001",
        pan_number: ""
      },
      {
        first_name: "Con",
        last_name: "TestB",
        email_id: email,
        mobile_number: "9100000002",
        pan_number: ""
      }
    );
  });

  it("concurrent same mobile, different email — only one succeeds", async () => {
    if (!enabled) {
      console.log(`SKIP: ${skipReason}`);
      return;
    }

    const suffix = uniqueSuffix();
    const mobile = "98765" + String(suffix).replace(/\D/g, "").slice(-5).padStart(5, "0");

    await runPairRace(
      pool,
      {
        first_name: "Con",
        last_name: "MobileA",
        email_id: `conc-mobile-a-${suffix}@example.test`,
        mobile_number: mobile,
        pan_number: ""
      },
      {
        first_name: "Con",
        last_name: "MobileB",
        email_id: `conc-mobile-b-${suffix}@example.test`,
        mobile_number: mobile,
        pan_number: ""
      }
    );
  });

  it("concurrent same PAN, different contact — only one succeeds", async () => {
    if (!enabled) {
      console.log(`SKIP: ${skipReason}`);
      return;
    }

    const suffix = uniqueSuffix();
    const panDigits = String(suffix).replace(/\D/g, "").slice(-4).padStart(4, "0");
    const pan = `ABCDE${panDigits}Z`;

    await runPairRace(
      pool,
      {
        first_name: "Con",
        last_name: "PanA",
        email_id: `conc-pan-a-${suffix}@example.test`,
        mobile_number: "9200000001",
        pan_number: pan
      },
      {
        first_name: "Con",
        last_name: "PanB",
        email_id: `conc-pan-b-${suffix}@example.test`,
        mobile_number: "9200000002",
        pan_number: pan
      }
    );
  });
});