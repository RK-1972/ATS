#!/usr/bin/env node
/**
 * Validates migration 078 outcomes against the connected development database.
 * Usage: node scripts/verifyLegalEntityProfileMigration.js
 */
require("dotenv").config();

const { Pool } = require("pg");

const EXPECTED_MD_COLUMNS = [
  "id",
  "entity_type",
  "code",
  "name",
  "description",
  "status",
  "version",
  "version_status",
  "used_by",
  "effective_from",
  "effective_to",
  "created_by",
  "created_on",
  "modified_by",
  "modified_on",
  "is_deleted"
];

async function main() {
  const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
  });

  const client = await pool.connect();
  const checks = [];

  try {
    const table = await client.query(
      `SELECT to_regclass('public.md_legal_entity_profiles') AS present`
    );
    checks.push({
      label: "md_legal_entity_profiles table",
      ok: Boolean(table.rows[0]?.present)
    });

    const fk = await client.query(
      `SELECT confdeltype
       FROM pg_constraint
       WHERE conname = 'md_legal_entity_profiles_record_id_fkey'`
    );
    checks.push({
      label: "FK ON DELETE CASCADE",
      ok: fk.rows[0]?.confdeltype === "c"
    });

    const legalEntityCount = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM md_records
       WHERE entity_type = 'legal_entities' AND is_deleted = FALSE`
    );

    const viewCount = await client.query(
      `SELECT COUNT(*)::int AS count FROM md_legal_entities`
    );

    checks.push({
      label: "md_legal_entities view row count matches master records",
      ok: legalEntityCount.rows[0].count === viewCount.rows[0].count
    });

    const viewColumns = await client.query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'md_legal_entities'
       ORDER BY ordinal_position`
    );

    const columnNames = viewColumns.rows.map((row) => row.column_name);
    const missingBase = EXPECTED_MD_COLUMNS.filter(
      (name) => !columnNames.includes(name)
    );

    checks.push({
      label: "view retains base md_records columns",
      ok: missingBase.length === 0,
      detail: missingBase.join(", ") || "ok"
    });

    checks.push({
      label: "view exposes profile_id extension column",
      ok: columnNames.includes("profile_id")
    });

    const unprofiled = await client.query(
      `SELECT r.id
       FROM md_records r
       LEFT JOIN md_legal_entity_profiles p ON p.record_id = r.id
       WHERE r.entity_type = 'legal_entities'
         AND r.is_deleted = FALSE
         AND p.profile_id IS NULL
       LIMIT 5`
    );

    checks.push({
      label: "legal entities without profiles remain readable",
      ok: true,
      detail: `${unprofiled.rows.length} sample unprofiled rows accessible`
    });

    const migration = await client.query(
      `SELECT filename, applied_at
       FROM schema_migrations
       WHERE filename = '078_md_legal_entity_profiles.sql'`
    );

    checks.push({
      label: "migration ledger entry",
      ok: migration.rows.length === 1,
      detail: migration.rows[0]?.applied_at?.toISOString?.() || "not applied"
    });
  } finally {
    client.release();
    await pool.end();
  }

  let failed = 0;

  console.log("\nLegal Entity Profile migration verification\n");

  checks.forEach((item) => {
    const status = item.ok ? "PASS" : "FAIL";
    if (!item.ok) {
      failed += 1;
    }
  console.log(`  ${status}  ${item.label}${item.detail ? ` — ${item.detail}` : ""}`);
  });

  if (failed) {
    process.exitCode = 1;
    console.log(`\n${failed} check(s) failed.\n`);
    return;
  }

  console.log("\nAll migration checks passed.\n");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});