-- Offer Management — optional Legal Entity association on offers (nullable for legacy rows)
-- Run: npm run migrate:up

BEGIN;

ALTER TABLE om_offers
  ADD COLUMN IF NOT EXISTS legal_entity_record_id VARCHAR(120);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_om_offers_legal_entity_record'
  ) THEN
    ALTER TABLE om_offers
      ADD CONSTRAINT fk_om_offers_legal_entity_record
      FOREIGN KEY (legal_entity_record_id)
      REFERENCES md_records (id)
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_om_offers_legal_entity_record_id
  ON om_offers (legal_entity_record_id)
  WHERE legal_entity_record_id IS NOT NULL;

COMMIT;