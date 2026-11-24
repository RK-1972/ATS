"use strict";

const INDIAN_COUNTRY_CODES = new Set(["IN", "IND", "INDIA"]);

function normalizeString(value, maxLength) {
  if (value === undefined || value === null) {
    return null;
  }

  const trimmed = String(value).trim();

  if (!trimmed) {
    return null;
  }

  if (maxLength && trimmed.length > maxLength) {
    const error = new Error(`Value exceeds maximum length of ${maxLength}.`);
    error.status = 400;
    throw error;
  }

  return trimmed;
}

function isIndianContext(countryCode, addressCountry) {
  const tokens = [countryCode, addressCountry]
    .filter(Boolean)
    .map((item) => String(item).trim().toUpperCase());

  return tokens.some((item) => INDIAN_COUNTRY_CODES.has(item));
}

function validateEmail(value) {
  const email = normalizeString(value, 255);

  if (!email) {
    return null;
  }

  const pattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!pattern.test(email)) {
    const error = new Error("Official email address format is invalid.");
    error.status = 400;
    throw error;
  }

  return email.toLowerCase();
}

function validatePhone(value) {
  const phone = normalizeString(value, 50);

  if (!phone) {
    return null;
  }

  const digits = phone.replace(/[\s().+-]/g, "");

  if (digits.length < 7 || digits.length > 20 || !/^\d+$/.test(digits)) {
    const error = new Error("Official contact number format is invalid.");
    error.status = 400;
    throw error;
  }

  return phone;
}

function validateWebsite(value) {
  const url = normalizeString(value, 500);

  if (!url) {
    return null;
  }

  let parsed;

  try {
    parsed = new URL(url.includes("://") ? url : `https://${url}`);
  } catch (_error) {
    const error = new Error("Website URL format is invalid.");
    error.status = 400;
    throw error;
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    const error = new Error("Website URL must use http or https.");
    error.status = 400;
    throw error;
  }

  return parsed.toString();
}

function validatePan(value) {
  const pan = normalizeString(value, 20);

  if (!pan) {
    return null;
  }

  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/i.test(pan)) {
    const error = new Error("PAN format is invalid.");
    error.status = 400;
    throw error;
  }

  return pan.toUpperCase();
}

function validateCin(value) {
  const cin = normalizeString(value, 30);

  if (!cin) {
    return null;
  }

  if (!/^[UL][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/i.test(cin)) {
    const error = new Error("CIN format is invalid.");
    error.status = 400;
    throw error;
  }

  return cin.toUpperCase();
}

function validateGstin(value) {
  const gstin = normalizeString(value, 20);

  if (!gstin) {
    return null;
  }

  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i.test(gstin)) {
    const error = new Error("GSTIN format is invalid.");
    error.status = 400;
    throw error;
  }

  return gstin.toUpperCase();
}

function validateTan(value) {
  const tan = normalizeString(value, 20);

  if (!tan) {
    return null;
  }

  if (!/^[A-Z]{4}[0-9]{5}[A-Z]$/i.test(tan)) {
    const error = new Error("TAN format is invalid.");
    error.status = 400;
    throw error;
  }

  return tan.toUpperCase();
}

function parseDateOnly(value) {
  const normalized = normalizeString(value, 32);

  if (!normalized) {
    return null;
  }

  const date = new Date(`${normalized}T00:00:00Z`);

  if (Number.isNaN(date.getTime())) {
    const error = new Error("Date of incorporation is invalid.");
    error.status = 400;
    throw error;
  }

  return normalized;
}

function validateProfilePayload(raw = {}) {
  const countryCode = normalizeString(
    raw.countryCode ?? raw.country_code,
    100
  );
  const addressCountry = normalizeString(
    raw.addressCountry ?? raw.address_country,
    100
  );

  const indian = isIndianContext(countryCode, addressCountry);

  const validated = {
    countryCode,
    companyRegistrationNumber: normalizeString(
      raw.companyRegistrationNumber ?? raw.company_registration_number,
      100
    ),
    cin: validateCin(raw.cin),
    pan: validatePan(raw.pan),
    tan: validateTan(raw.tan),
    gstin: validateGstin(raw.gstin),
    placeOfRegistration: normalizeString(
      raw.placeOfRegistration ?? raw.place_of_registration,
      255
    ),
    dateOfIncorporation: parseDateOnly(
      raw.dateOfIncorporation ?? raw.date_of_incorporation
    ),
    registrationJurisdiction: normalizeString(
      raw.registrationJurisdiction ?? raw.registration_jurisdiction,
      255
    ),
    addressLine1: normalizeString(raw.addressLine1 ?? raw.address_line_1, 255),
    addressLine2: normalizeString(raw.addressLine2 ?? raw.address_line_2, 255),
    addressLine3: normalizeString(raw.addressLine3 ?? raw.address_line_3, 255),
    addressCity: normalizeString(raw.addressCity ?? raw.address_city, 100),
    addressState: normalizeString(raw.addressState ?? raw.address_state, 100),
    addressPostalCode: normalizeString(
      raw.addressPostalCode ?? raw.address_postal_code,
      30
    ),
    addressCountry,
    officialEmail: validateEmail(raw.officialEmail ?? raw.official_email),
    officialPhone: validatePhone(raw.officialPhone ?? raw.official_phone),
    websiteUrl: validateWebsite(raw.websiteUrl ?? raw.website_url),
    signatoryFullName: normalizeString(
      raw.signatoryFullName ?? raw.signatory_full_name,
      255
    ),
    signatoryDesignation: normalizeString(
      raw.signatoryDesignation ?? raw.signatory_designation,
      255
    )
  };

  if (indian) {
    // Indian identifiers remain optional; only format-check when provided.
    return validated;
  }

  return validated;
}

function buildRegisteredAddressLine(profile) {
  const parts = [
    profile.addressLine1,
    profile.addressLine2,
    profile.addressLine3,
    profile.addressCity,
    profile.addressState,
    profile.addressPostalCode,
    profile.addressCountry
  ].filter(Boolean);

  return parts.join(", ");
}

function buildOfferLetterOrganizationContext(profile, masterRecord) {
  const legalName = masterRecord?.name || "";

  return {
    "ORGANIZATION.NAME": legalName,
    "ORGANIZATION.REGISTERED_ADDRESS": buildRegisteredAddressLine(profile),
    "ORGANIZATION.CIN": profile.cin || "",
    "ORGANIZATION.PAN": profile.pan || "",
    "ORGANIZATION.TAN": profile.tan || "",
    "ORGANIZATION.GSTIN": profile.gstin || "",
    "ORGANIZATION.LOGO": profile.logoObjectKey || "",
    "ORGANIZATION.SIGNATORY_NAME": profile.signatoryFullName || "",
    "ORGANIZATION.SIGNATORY_DESIGNATION": profile.signatoryDesignation || "",
    "ORGANIZATION.SIGNATURE_IMAGE": profile.signatureObjectKey || ""
  };
}

module.exports = {
  validateProfilePayload,
  buildRegisteredAddressLine,
  buildOfferLetterOrganizationContext,
  normalizeString
};