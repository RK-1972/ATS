-- PROPOSED — do not apply until explicitly approved for Neon / production.
-- Persists the recruiter mailbox that owns the Microsoft Graph calendar event at schedule time.
-- Required for reliable PATCH/DELETE on reschedule and cancel (Option A: recruiter-owned event).

BEGIN;

ALTER TABLE im_interviews
  ADD COLUMN IF NOT EXISTS teams_calendar_organizer_email VARCHAR(255);

COMMENT ON COLUMN im_interviews.teams_calendar_organizer_email IS
  'Graph calendar organizer mailbox (recruiter email_id at interview schedule).';

COMMIT;