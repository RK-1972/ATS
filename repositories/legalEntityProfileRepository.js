"use strict";

const PROFILE_COLUMNS = `
  profile_id,
  record_id,
  country_code,
  company_registration_number,
  cin,
  pan,
  tan,
  gstin,
  place_of_registration,
  date_of_incorporation,
  registration_jurisdiction,
  address_line_1,
  address_line_2,
  address_line_3,
  address_city,
  address_state,
  address_postal_code,
  address_country,
  official_email,
  official_phone,
  website_url,
  logo_object_key,
  logo_mime_type,
  logo_file_name,
  logo_file_size_bytes,
  logo_width_px,
  logo_height_px,
  logo_uploaded_on,
  logo_uploaded_by,
  signatory_full_name,
  signatory_designation,
  signature_object_key,
  signature_mime_type,
  signature_file_name,
  signature_file_size_bytes,
  signature_uploaded_on,
  signature_uploaded_by,
  created_by,
  created_on,
  modified_by,
  modified_on
`;

function mapProfileRow(row) {
  if (!row) {
    return null;
  }

  const hasProfile = Boolean(row.profile_id);

  return {
    profileId: row.profile_id || null,
    recordId: row.record_id,
    countryCode: row.country_code || "",
    companyRegistrationNumber: row.company_registration_number || "",
    cin: row.cin || "",
    pan: row.pan || "",
    tan: row.tan || "",
    gstin: row.gstin || "",
    placeOfRegistration: row.place_of_registration || "",
    dateOfIncorporation: row.date_of_incorporation
      ? String(row.date_of_incorporation).slice(0, 10)
      : "",
    registrationJurisdiction: row.registration_jurisdiction || "",
    addressLine1: row.address_line_1 || "",
    addressLine2: row.address_line_2 || "",
    addressLine3: row.address_line_3 || "",
    addressCity: row.address_city || "",
    addressState: row.address_state || "",
    addressPostalCode: row.address_postal_code || "",
    addressCountry: row.address_country || "",
    officialEmail: row.official_email || "",
    officialPhone: row.official_phone || "",
    websiteUrl: row.website_url || "",
    logo: {
      objectKey: row.logo_object_key || null,
      mimeType: row.logo_mime_type || null,
      fileName: row.logo_file_name || null,
      fileSizeBytes: row.logo_file_size_bytes || null,
      widthPx: row.logo_width_px || null,
      heightPx: row.logo_height_px || null,
      uploadedOn: row.logo_uploaded_on?.toISOString?.() || null,
      uploadedBy: row.logo_uploaded_by || null
    },
    signatoryFullName: row.signatory_full_name || "",
    signatoryDesignation: row.signatory_designation || "",
    signature: {
      objectKey: row.signature_object_key || null,
      mimeType: row.signature_mime_type || null,
      fileName: row.signature_file_name || null,
      fileSizeBytes: row.signature_file_size_bytes || null,
      uploadedOn: row.signature_uploaded_on?.toISOString?.() || null,
      uploadedBy: row.signature_uploaded_by || null
    },
    createdBy: row.created_by || null,
    createdOn: row.created_on?.toISOString?.() || null,
    modifiedBy: row.modified_by || null,
    modifiedOn: row.modified_on?.toISOString?.() || null,
    hasProfile
  };
}

async function findMasterLegalEntity(pool, recordId) {
  const result = await pool.query(
    `SELECT id, entity_type, code, name, status, version_status, is_deleted
     FROM md_records
     WHERE id = $1 AND entity_type = 'legal_entities' AND is_deleted = FALSE`,
    [recordId]
  );

  return result.rows[0] || null;
}

async function findProfileByRecordId(pool, recordId, dbClient = pool) {
  const result = await dbClient.query(
    `SELECT ${PROFILE_COLUMNS}
     FROM md_legal_entity_profiles
     WHERE record_id = $1`,
    [recordId]
  );

  return mapProfileRow(result.rows[0] || null);
}

async function insertProfile(pool, recordId, validated, userName, dbClient = pool) {
  const result = await dbClient.query(
    `INSERT INTO md_legal_entity_profiles (
      record_id,
      country_code,
      company_registration_number,
      cin,
      pan,
      tan,
      gstin,
      place_of_registration,
      date_of_incorporation,
      registration_jurisdiction,
      address_line_1,
      address_line_2,
      address_line_3,
      address_city,
      address_state,
      address_postal_code,
      address_country,
      official_email,
      official_phone,
      website_url,
      signatory_full_name,
      signatory_designation,
      created_by,
      modified_by
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
      $11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
      $21,$22,$23,$23
    )
    RETURNING ${PROFILE_COLUMNS}`,
    [
      recordId,
      validated.countryCode,
      validated.companyRegistrationNumber,
      validated.cin,
      validated.pan,
      validated.tan,
      validated.gstin,
      validated.placeOfRegistration,
      validated.dateOfIncorporation,
      validated.registrationJurisdiction,
      validated.addressLine1,
      validated.addressLine2,
      validated.addressLine3,
      validated.addressCity,
      validated.addressState,
      validated.addressPostalCode,
      validated.addressCountry,
      validated.officialEmail,
      validated.officialPhone,
      validated.websiteUrl,
      validated.signatoryFullName,
      validated.signatoryDesignation,
      userName
    ]
  );

  return mapProfileRow(result.rows[0]);
}

async function updateProfile(pool, recordId, validated, userName, dbClient = pool) {
  const result = await dbClient.query(
    `UPDATE md_legal_entity_profiles SET
      country_code = $2,
      company_registration_number = $3,
      cin = $4,
      pan = $5,
      tan = $6,
      gstin = $7,
      place_of_registration = $8,
      date_of_incorporation = $9,
      registration_jurisdiction = $10,
      address_line_1 = $11,
      address_line_2 = $12,
      address_line_3 = $13,
      address_city = $14,
      address_state = $15,
      address_postal_code = $16,
      address_country = $17,
      official_email = $18,
      official_phone = $19,
      website_url = $20,
      signatory_full_name = $21,
      signatory_designation = $22,
      modified_by = $23,
      modified_on = NOW()
    WHERE record_id = $1
    RETURNING ${PROFILE_COLUMNS}`,
    [
      recordId,
      validated.countryCode,
      validated.companyRegistrationNumber,
      validated.cin,
      validated.pan,
      validated.tan,
      validated.gstin,
      validated.placeOfRegistration,
      validated.dateOfIncorporation,
      validated.registrationJurisdiction,
      validated.addressLine1,
      validated.addressLine2,
      validated.addressLine3,
      validated.addressCity,
      validated.addressState,
      validated.addressPostalCode,
      validated.addressCountry,
      validated.officialEmail,
      validated.officialPhone,
      validated.websiteUrl,
      validated.signatoryFullName,
      validated.signatoryDesignation,
      userName
    ]
  );

  return mapProfileRow(result.rows[0]);
}

module.exports = {
  mapProfileRow,
  findMasterLegalEntity,
  findProfileByRecordId,
  insertProfile,
  updateProfile
};