/**
 * REGISTERED candidate integrity rules.
 * Contact requirements, optional PAN format, email/mobile duplicate checks, PAN immutability.
 */

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MOBILE_REGEX = /^\+?[0-9][0-9\s-]{8,18}[0-9]$/;

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;

const DUPLICATE_REGISTERED_PAN_MESSAGE =
  "A candidate profile already exists for this PAN. Sign in to the candidate portal to update your existing profile.";

const DUPLICATE_REGISTERED_EMAIL_MESSAGE =
  "This email address is already registered. Please use your existing candidate profile or contact the recruitment team for assistance.";

const DUPLICATE_REGISTERED_MOBILE_MESSAGE =
  "This mobile number is already registered. Please use your existing candidate profile or contact the recruitment team for assistance.";

function createValidationError(message, status = 400, code = null) {
  const error = new Error(message);
  error.status = status;
  if (code) {
    error.code = code;
  }
  return error;
}

function normalizePan(value) {
  const pan = String(value || "").trim().toUpperCase();
  return pan || null;
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeMobile(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function normalizeMobileDigits(value) {
  const digits = String(value || "").replace(/\D/g, "");

  if (!digits) {
    return null;
  }

  if (digits.length >= 10) {
    return digits.slice(-10);
  }

  return digits;
}

function buildMobileComparisonKeys(value) {
  const canonical = normalizeMobileDigits(value);

  if (!canonical) {
    return [];
  }

  const keys = new Set([canonical]);

  if (canonical.length === 10) {
    keys.add(`91${canonical}`);
    keys.add(`0${canonical}`);
  }

  return [...keys];
}

function validatePanFormat(pan) {
  const normalized = normalizePan(pan);

  if (!normalized) {
    return { valid: true, pan: null };
  }

  if (!PAN_REGEX.test(normalized)) {
    return {
      valid: false,
      message: "Invalid PAN format. Example: ABCDE1234F"
    };
  }

  return { valid: true, pan: normalized };
}

function validateRegisteredContactFields({ email_id, mobile_number }) {
  const errors = [];
  const email = normalizeEmail(email_id);
  const mobile = normalizeMobile(mobile_number);

  if (!email) {
    errors.push("email_id is required.");
  } else if (!EMAIL_REGEX.test(email)) {
    errors.push("A valid email_id is required.");
  }

  if (!mobile) {
    errors.push("mobile_number is required.");
  } else if (!MOBILE_REGEX.test(mobile)) {
    errors.push("Enter a valid mobile number.");
  }

  return errors;
}

function validateForRegisteredStatus({ email_id, mobile_number, pan_number }) {
  const errors = validateRegisteredContactFields({
    email_id,
    mobile_number
  });

  const normalizedPan = normalizePan(pan_number);

  if (normalizedPan) {
    const panCheck = validatePanFormat(normalizedPan);

    if (!panCheck.valid) {
      errors.push(panCheck.message);
    }
  }

  return errors;
}

function assertPanImmutable(existingPan, incomingPan) {
  const existing = normalizePan(existingPan);
  const incoming = normalizePan(incomingPan);

  if (!existing) {
    return incoming;
  }

  if (incoming && incoming !== existing) {
    throw createValidationError(
      "PAN cannot be changed after candidate registration.",
      400
    );
  }

  return existing;
}

async function findRegisteredCandidateByEmail(
  queryable,
  email,
  excludeCandidateId = null
) {
  const normalized = normalizeEmail(email);

  if (!normalized) {
    return null;
  }

  const params = [normalized];
  let excludeClause = "";

  if (
    excludeCandidateId !== null &&
    excludeCandidateId !== undefined &&
    String(excludeCandidateId).trim() !== ""
  ) {
    params.push(Number(excludeCandidateId));
    excludeClause = "AND candidate_id <> $2";
  }

  const result = await queryable.query(
    `
    SELECT candidate_id, candidate_code, candidate_status, email_id
    FROM cand_mstr
    WHERE LOWER(TRIM(email_id)) = $1
      AND UPPER(TRIM(candidate_status)) = 'REGISTERED'
      ${excludeClause}
    LIMIT 1
    `,
    params
  );

  return result.rows[0] || null;
}

async function findRegisteredCandidateByMobile(
  queryable,
  mobile,
  excludeCandidateId = null
) {
  const canonical = normalizeMobileDigits(mobile);

  if (!canonical) {
    return null;
  }

  const params = [canonical];
  let excludeClause = "";

  if (
    excludeCandidateId !== null &&
    excludeCandidateId !== undefined &&
    String(excludeCandidateId).trim() !== ""
  ) {
    params.push(Number(excludeCandidateId));
    excludeClause = "AND candidate_id <> $2";
  }

  const result = await queryable.query(
    `
    SELECT candidate_id, candidate_code, candidate_status, mobile_number
    FROM cand_mstr
    WHERE UPPER(TRIM(candidate_status)) = 'REGISTERED'
      AND LENGTH(regexp_replace(COALESCE(mobile_number, ''), '[^0-9]', '', 'g')) >= 10
      AND RIGHT(regexp_replace(COALESCE(mobile_number, ''), '[^0-9]', '', 'g'), 10) = $1
      ${excludeClause}
    LIMIT 1
    `,
    params
  );

  return result.rows[0] || null;
}

async function findRegisteredCandidateByPan(
  queryable,
  pan,
  excludeCandidateId = null
) {
  const normalized = normalizePan(pan);

  if (!normalized) {
    return null;
  }

  const params = [normalized];
  let excludeClause = "";

  if (
    excludeCandidateId !== null &&
    excludeCandidateId !== undefined &&
    String(excludeCandidateId).trim() !== ""
  ) {
    params.push(Number(excludeCandidateId));
    excludeClause = "AND candidate_id <> $2";
  }

  const result = await queryable.query(
    `
    SELECT candidate_id, candidate_code, candidate_status, pan_number
    FROM cand_mstr
    WHERE UPPER(TRIM(pan_number)) = $1
      AND UPPER(TRIM(candidate_status)) = 'REGISTERED'
      ${excludeClause}
    LIMIT 1
    `,
    params
  );

  return result.rows[0] || null;
}

async function assertNoDuplicateRegisteredPan(
  queryable,
  pan,
  excludeCandidateId = null
) {
  const duplicate = await findRegisteredCandidateByPan(
    queryable,
    pan,
    excludeCandidateId
  );

  if (duplicate) {
    throw createValidationError(
      DUPLICATE_REGISTERED_PAN_MESSAGE,
      409,
      "DUPLICATE_REGISTERED_PAN"
    );
  }
}

async function assertNoDuplicateRegisteredContact(
  queryable,
  { email_id, mobile_number },
  excludeCandidateId = null
) {
  const emailDuplicate = await findRegisteredCandidateByEmail(
    queryable,
    email_id,
    excludeCandidateId
  );

  if (emailDuplicate) {
    throw createValidationError(
      DUPLICATE_REGISTERED_EMAIL_MESSAGE,
      409,
      "DUPLICATE_REGISTERED_EMAIL"
    );
  }

  const mobileDuplicate = await findRegisteredCandidateByMobile(
    queryable,
    mobile_number,
    excludeCandidateId
  );

  if (mobileDuplicate) {
    throw createValidationError(
      DUPLICATE_REGISTERED_MOBILE_MESSAGE,
      409,
      "DUPLICATE_REGISTERED_MOBILE"
    );
  }
}

function isRegisteredStatus(status) {
  return String(status || "").trim().toUpperCase() === "REGISTERED";
}

module.exports = {
  EMAIL_REGEX,
  MOBILE_REGEX,
  PAN_REGEX,
  DUPLICATE_REGISTERED_PAN_MESSAGE,
  DUPLICATE_REGISTERED_EMAIL_MESSAGE,
  DUPLICATE_REGISTERED_MOBILE_MESSAGE,
  normalizePan,
  normalizeEmail,
  normalizeMobile,
  normalizeMobileDigits,
  buildMobileComparisonKeys,
  validatePanFormat,
  validateRegisteredContactFields,
  validateForRegisteredStatus,
  assertPanImmutable,
  findRegisteredCandidateByEmail,
  findRegisteredCandidateByMobile,
  findRegisteredCandidateByPan,
  assertNoDuplicateRegisteredPan,
  assertNoDuplicateRegisteredContact,
  isRegisteredStatus,
  createValidationError
};