-- OPTALYNX Interview Management — candidate invitation response (additive only)
-- Run via migrate:up on development/test only.

BEGIN;

ALTER TABLE im_interviews
  ADD COLUMN IF NOT EXISTS invitation_version INT NOT NULL DEFAULT 1;

ALTER TABLE im_interviews
  ADD COLUMN IF NOT EXISTS candidate_response_status VARCHAR(50);

ALTER TABLE im_interviews
  ADD COLUMN IF NOT EXISTS candidate_response_at TIMESTAMPTZ;

COMMENT ON COLUMN im_interviews.invitation_version IS
  'Increments when recruiter reschedules and a new candidate invitation is issued';

COMMENT ON COLUMN im_interviews.candidate_response_status IS
  'AWAITING_CANDIDATE_RESPONSE | CANDIDATE_ACCEPTED | RESCHEDULE_REQUESTED';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_im_interviews_candidate_response_status'
  ) THEN
    ALTER TABLE im_interviews
      ADD CONSTRAINT chk_im_interviews_candidate_response_status
      CHECK (
        candidate_response_status IS NULL
        OR candidate_response_status IN (
          'AWAITING_CANDIDATE_RESPONSE',
          'CANDIDATE_ACCEPTED',
          'RESCHEDULE_REQUESTED'
        )
      );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS im_interview_invitation_tokens (
  token_id BIGSERIAL PRIMARY KEY,
  interview_id VARCHAR(50) NOT NULL
    REFERENCES im_interviews (interview_id) ON DELETE CASCADE,
  invitation_version INT NOT NULL,
  action VARCHAR(30) NOT NULL,
  token_hash CHAR(64) NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  consumed_at TIMESTAMPTZ,
  created_on TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_im_interview_invitation_tokens_action
    CHECK (action IN ('accept', 'request_reschedule')),
  CONSTRAINT uq_im_interview_invitation_tokens_hash
    UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS idx_im_interview_invitation_tokens_interview_version
  ON im_interview_invitation_tokens (interview_id, invitation_version);

CREATE INDEX IF NOT EXISTS idx_im_interview_invitation_tokens_active_hash
  ON im_interview_invitation_tokens (token_hash)
  WHERE revoked_at IS NULL AND consumed_at IS NULL;

COMMIT;