-- REQ-02: Candidate portal offer acceptance acknowledgement (separate from offer letter).
-- Manual apply on customer DB; not executed by release automation.

BEGIN;

ALTER TABLE om_offer_acceptance
  ADD COLUMN IF NOT EXISTS acceptance_statement TEXT,
  ADD COLUMN IF NOT EXISTS signature_object_key TEXT,
  ADD COLUMN IF NOT EXISTS acceptance_pdf_object_key TEXT,
  ADD COLUMN IF NOT EXISTS response_channel VARCHAR(50);

COMMIT;