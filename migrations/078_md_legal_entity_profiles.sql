-- OPTALYNX Enterprise Master Data — Legal Entity extended profiles
-- Run: npm run migrate:up

BEGIN;

CREATE TABLE IF NOT EXISTS md_legal_entity_profiles (
  profile_id SERIAL PRIMARY KEY,
  record_id VARCHAR(120) NOT NULL UNIQUE
    REFERENCES md_records(id) ON DELETE CASCADE,

  country_code VARCHAR(100),

  company_registration_number VARCHAR(100),
  cin VARCHAR(30),
  pan VARCHAR(20),
  tan VARCHAR(20),
  gstin VARCHAR(20),
  place_of_registration VARCHAR(255),
  date_of_incorporation DATE,
  registration_jurisdiction VARCHAR(255),

  address_line_1 VARCHAR(255),
  address_line_2 VARCHAR(255),
  address_line_3 VARCHAR(255),
  address_city VARCHAR(100),
  address_state VARCHAR(100),
  address_postal_code VARCHAR(30),
  address_country VARCHAR(100),

  official_email VARCHAR(255),
  official_phone VARCHAR(50),
  website_url VARCHAR(500),

  logo_object_key TEXT,
  logo_mime_type VARCHAR(100),
  logo_file_name VARCHAR(255),
  logo_file_size_bytes INT,
  logo_width_px INT,
  logo_height_px INT,
  logo_uploaded_on TIMESTAMPTZ,
  logo_uploaded_by VARCHAR(255),

  signatory_full_name VARCHAR(255),
  signatory_designation VARCHAR(255),
  signature_object_key TEXT,
  signature_mime_type VARCHAR(100),
  signature_file_name VARCHAR(255),
  signature_file_size_bytes INT,
  signature_uploaded_on TIMESTAMPTZ,
  signature_uploaded_by VARCHAR(255),

  created_by VARCHAR(255),
  created_on TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  modified_by VARCHAR(255),
  modified_on TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_md_legal_entity_profiles_record
  ON md_legal_entity_profiles(record_id);

CREATE OR REPLACE VIEW md_legal_entities AS
SELECT
  r.id,
  r.entity_type,
  r.code,
  r.name,
  r.description,
  r.status,
  r.version,
  r.version_status,
  r.used_by,
  r.effective_from,
  r.effective_to,
  r.created_by,
  r.created_on,
  r.modified_by,
  r.modified_on,
  r.is_deleted,
  p.profile_id,
  p.country_code,
  p.company_registration_number,
  p.cin,
  p.pan,
  p.tan,
  p.gstin,
  p.place_of_registration,
  p.date_of_incorporation,
  p.registration_jurisdiction,
  p.address_line_1,
  p.address_line_2,
  p.address_line_3,
  p.address_city,
  p.address_state,
  p.address_postal_code,
  p.address_country,
  p.official_email,
  p.official_phone,
  p.website_url,
  p.logo_object_key,
  p.logo_mime_type,
  p.logo_file_name,
  p.signatory_full_name,
  p.signatory_designation,
  p.signature_object_key,
  p.signature_mime_type,
  p.signature_file_name
FROM md_records r
LEFT JOIN md_legal_entity_profiles p ON p.record_id = r.id
WHERE r.entity_type = 'legal_entities'
  AND r.is_deleted = FALSE;

COMMIT;