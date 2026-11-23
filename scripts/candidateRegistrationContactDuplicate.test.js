const assert = require("assert");
const { describe, it, beforeEach } = require("node:test");
const candidateRegistrationValidation = require("../services/candidateRegistrationValidation");

const state = {
  candidates: []
};

function createMockPool() {
  return {
    async query(sql, params = []) {
      if (
        sql.includes("FROM cand_mstr") &&
        sql.includes("LOWER(TRIM(email_id))")
      ) {
        const email = params[0];
        const excludeId = params[1];
        const row = state.candidates.find(
          (item) =>
            item.status === "REGISTERED" &&
            String(item.email).toLowerCase().trim() === email &&
            (excludeId === undefined || item.id !== excludeId)
        );
        return { rows: row ? [row] : [] };
      }

      if (
        sql.includes("FROM cand_mstr") &&
        sql.includes("RIGHT(regexp_replace")
      ) {
        const canonical = params[0];
        const excludeId = params[1];
        const row = state.candidates.find((item) => {
          if (item.status !== "REGISTERED") {
            return false;
          }
          if (excludeId !== undefined && item.id === excludeId) {
            return false;
          }
          const digits = String(item.mobile).replace(/\D/g, "");
          const itemCanonical =
            digits.length >= 10 ? digits.slice(-10) : digits;
          return itemCanonical === canonical;
        });
        return { rows: row ? [row] : [] };
      }

      if (
        sql.includes("FROM cand_mstr") &&
        sql.includes("UPPER(TRIM(pan_number))")
      ) {
        const pan = params[0];
        const excludeId = params[1];
        const row = state.candidates.find(
          (item) =>
            item.status === "REGISTERED" &&
            String(item.pan || "")
              .toUpperCase()
              .trim() === pan &&
            (excludeId === undefined || item.id !== excludeId)
        );
        return { rows: row ? [row] : [] };
      }

      if (sql.includes("pg_advisory_xact_lock")) {
        return { rows: [] };
      }

      throw new Error(`Unhandled mock SQL: ${sql.slice(0, 120)}`);
    }
  };
}

describe("candidate registration contact duplicate rules", () => {
  beforeEach(() => {
    state.candidates = [
      {
        id: 1,
        status: "REGISTERED",
        email: "Existing.User@Example.com",
        mobile: "+91 98765-43210",
        pan: "ABCDE1234F"
      }
    ];
  });

  it("1/2 — allows REGISTERED validation with blank or valid PAN", () => {
    const blankPanErrors =
      candidateRegistrationValidation.validateForRegisteredStatus({
        email_id: "new@example.com",
        mobile_number: "9123456780",
        pan_number: ""
      });
    assert.strictEqual(blankPanErrors.length, 0);

    const withPanErrors =
      candidateRegistrationValidation.validateForRegisteredStatus({
        email_id: "new@example.com",
        mobile_number: "9123456780",
        pan_number: "ABCDE1234F"
      });
    assert.strictEqual(withPanErrors.length, 0);
  });

  it("3 — blocks duplicate email with new mobile", async () => {
    const pool = createMockPool();
    await assert.rejects(
      () =>
        candidateRegistrationValidation.assertNoDuplicateRegisteredContact(
          pool,
          {
            email_id: "  EXISTING.USER@example.com ",
            mobile_number: "8000000000"
          }
        ),
      (error) => {
        assert.strictEqual(error.status, 409);
        assert.strictEqual(error.code, "DUPLICATE_REGISTERED_EMAIL");
        return true;
      }
    );
  });

  it("4 — blocks new email with duplicate mobile formatting", async () => {
    const pool = createMockPool();
    await assert.rejects(
      () =>
        candidateRegistrationValidation.assertNoDuplicateRegisteredContact(
          pool,
          {
            email_id: "fresh@example.com",
            mobile_number: "0091-98765 43210"
          }
        ),
      (error) => {
        assert.strictEqual(error.code, "DUPLICATE_REGISTERED_MOBILE");
        return true;
      }
    );
  });

  it("5 — blocks when both email and mobile exist (email checked first)", async () => {
    const pool = createMockPool();
    await assert.rejects(
      () =>
        candidateRegistrationValidation.assertNoDuplicateRegisteredContact(
          pool,
          {
            email_id: "existing.user@example.com",
            mobile_number: "9876543210"
          }
        ),
      (error) => error.code === "DUPLICATE_REGISTERED_EMAIL"
    );
  });

  it("6 — email casing and trimming normalizes to duplicate", async () => {
    const pool = createMockPool();
    const found = await candidateRegistrationValidation.findRegisteredCandidateByEmail(
      pool,
      " EXISTING.USER@EXAMPLE.COM "
    );
    assert.ok(found);
  });

  it("7 — mobile country code and punctuation normalizes to duplicate", () => {
    const keys =
      candidateRegistrationValidation.buildMobileComparisonKeys(
        "91 98765-43210"
      );
    assert.ok(keys.includes("9876543210"));
  });

  it("8 — allows same name with unique email/mobile", () => {
    const errors = candidateRegistrationValidation.validateForRegisteredStatus({
      email_id: "unique@example.com",
      mobile_number: "7000000001",
      pan_number: ""
    });
    assert.strictEqual(errors.length, 0);
  });

  it("9 — duplicate API guard throws for direct registration attempts", async () => {
    const pool = createMockPool();
    await assert.rejects(
      () =>
        candidateRegistrationValidation.assertNoDuplicateRegisteredContact(
          pool,
          {
            email_id: "existing.user@example.com",
            mobile_number: "9999999999"
          }
        ),
      (error) => error.status === 409
    );
  });

  it("10 — excludes current draft candidate id from duplicate checks", async () => {
    const pool = createMockPool();
    await candidateRegistrationValidation.assertNoDuplicateRegisteredContact(
      pool,
      {
        email_id: "existing.user@example.com",
        mobile_number: "9876543210"
      },
      1
    );
  });

  it("11 — PAN immutability after registration remains enforced", () => {
    assert.throws(
      () =>
        candidateRegistrationValidation.assertPanImmutable(
          "ABCDE1234F",
          "FGHIJ5678K"
        ),
      (error) => error.message.includes("cannot be changed")
    );
  });

  it("rejects invalid PAN format when PAN is supplied", () => {
    const panBad = candidateRegistrationValidation.validatePanFormat("BADPAN");
    assert.strictEqual(panBad.valid, false);
    const panEmpty = candidateRegistrationValidation.validatePanFormat("");
    assert.strictEqual(panEmpty.valid, true);
  });

  it("allows blank PAN in duplicate PAN guard", async () => {
    const pool = createMockPool();
    await candidateRegistrationValidation.assertNoDuplicateRegisteredPan(
      pool,
      ""
    );
  });

  it("allows unique PAN when provided", async () => {
    const pool = createMockPool();
    await candidateRegistrationValidation.assertNoDuplicateRegisteredPan(
      pool,
      "FGHIJ5678K"
    );
  });

  it("blocks duplicate REGISTERED PAN when PAN is supplied", async () => {
    const pool = createMockPool();
    await assert.rejects(
      () =>
        candidateRegistrationValidation.assertNoDuplicateRegisteredPan(
          pool,
          "abcde1234f"
        ),
      (error) => {
        assert.strictEqual(error.status, 409);
        assert.strictEqual(error.code, "DUPLICATE_REGISTERED_PAN");
        return true;
      }
    );
  });

  it("excludes current candidate id from PAN duplicate checks", async () => {
    const pool = createMockPool();
    await candidateRegistrationValidation.assertNoDuplicateRegisteredPan(
      pool,
      "ABCDE1234F",
      1
    );
  });
});