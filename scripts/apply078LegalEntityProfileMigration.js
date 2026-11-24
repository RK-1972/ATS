#!/usr/bin/env node
/**
 * Applies only 078_md_legal_entity_profiles.sql when migrate:up is blocked upstream.
 * Idempotent: skips if ledger row exists or table already present.
 */
require("dotenv").config();

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

const FILENAME = "078_md_legal_entity_profiles.sql";

function checksum(content) {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

async function main() {
  const pool = new Pool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
  });

  const client = await pool.connect();

  try {
    const ledger = await client.query(
      `SELECT filename FROM schema_migrations WHERE filename = $1`,
      [FILENAME]
    );

    if (ledger.rows.length) {
      console.log(`${FILENAME} already recorded in schema_migrations.`);
      return;
    }

    const table = await client.query(
      `SELECT to_regclass('public.md_legal_entity_profiles') AS present`
    );

    if (table.rows[0]?.present) {
      console.log("md_legal_entity_profiles already exists — recording ledger only.");
      const sql = fs.readFileSync(
        path.join(__dirname, "..", "migrations", FILENAME),
        "utf8"
      );
      await client.query(
        `INSERT INTO schema_migrations (filename, checksum_sha256, applied_by)
         VALUES ($1,$2,$3)`,
        [FILENAME, checksum(sql), "apply078LegalEntityProfileMigration"]
      );
      return;
    }

    const sql = fs.readFileSync(
      path.join(__dirname, "..", "migrations", FILENAME),
      "utf8"
    );

    await client.query(sql);
    await client.query(
      `INSERT INTO schema_migrations (filename, checksum_sha256, applied_by)
       VALUES ($1,$2,$3)`,
      [FILENAME, checksum(sql), "apply078LegalEntityProfileMigration"]
    );

    console.log(`Applied ${FILENAME} and updated schema_migrations.`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});