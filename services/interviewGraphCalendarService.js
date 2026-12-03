/**
 * Microsoft Graph calendar sync for interview reschedule and cancellation.
 * Option A: recruiter-owned calendar event; interviewer remains a required attendee
 * on the original event (propagation handled by Exchange when organizer event changes).
 */

const axios = require("axios");

const TIME_ZONE = "India Standard Time";
const ORGANIZER_COLUMN = "teams_calendar_organizer_email";

let httpClient = axios;
let organizerColumnCache = null;

function setHttpClientForTests(client) {
  httpClient = client || axios;
}

function resetHttpClientForTests() {
  httpClient = axios;
  organizerColumnCache = null;
}

function normalizeTimeForEvent(interviewTime) {
  const raw = String(interviewTime || "").trim();
  if (!raw) {
    return "00:00:00";
  }
  if (raw.length === 5) {
    return `${raw}:00`;
  }
  return raw.length >= 8 ? raw.slice(0, 8) : raw;
}

function normalizeDateForEvent(interviewDate) {
  if (interviewDate instanceof Date) {
    return interviewDate.toISOString().slice(0, 10);
  }
  return String(interviewDate || "").slice(0, 10);
}

function buildInterviewEventWindow(interviewDate, interviewTime) {
  const datePart = normalizeDateForEvent(interviewDate);
  const timePart = normalizeTimeForEvent(interviewTime);
  const startDateTime = `${datePart}T${timePart}`;

  const start = new Date(startDateTime);
  const end = new Date(start);
  end.setHours(end.getHours() + 1);

  const endDateTime =
    `${end.getFullYear()}-`
    + `${String(end.getMonth() + 1).padStart(2, "0")}-`
    + `${String(end.getDate()).padStart(2, "0")}T`
    + `${String(end.getHours()).padStart(2, "0")}:`
    + `${String(end.getMinutes()).padStart(2, "0")}:`
    + `${String(end.getSeconds()).padStart(2, "0")}`;

  return { startDateTime, endDateTime };
}

function buildCalendarSyncUserMessage(syncResult = {}) {
  if (syncResult.ok) {
    if (syncResult.action === "already_deleted") {
      return "The Microsoft Teams calendar event was already removed.";
    }
    return "The Microsoft Teams calendar event was updated for the organizer and interview attendees.";
  }

  if (syncResult.skipped) {
    if (syncResult.reason === "no_teams_event_id") {
      return "No Teams calendar event is on file for this interview, so calendar was not changed.";
    }
    if (syncResult.reason === "organizer_column_missing") {
      return "Calendar was not updated because organizer tracking is not enabled yet (database migration pending).";
    }
    if (syncResult.reason === "missing_organizer_mailbox") {
      return "Calendar was not updated because the original organizer mailbox is not recorded for this interview.";
    }
    return syncResult.userMessage || "Calendar synchronisation was skipped.";
  }

  return (
    syncResult.userMessage
    || "OPTALYNX was updated, but Microsoft calendar synchronisation failed. Retry this action or update the calendar manually."
  );
}

function finalizeCalendarSyncResult(partial = {}) {
  const result = {
    ok: Boolean(partial.ok),
    skipped: Boolean(partial.skipped),
    retryable: Boolean(partial.retryable),
    action: partial.action || null,
    eventId: partial.eventId || null,
    organizerMailbox: partial.organizerMailbox || null,
    reason: partial.reason || null,
    error: partial.error || null,
    httpStatus: partial.httpStatus || null,
    idempotent: Boolean(partial.idempotent),
    diagnostic: partial.diagnostic || null
  };
  result.userMessage = buildCalendarSyncUserMessage(result);
  return result;
}

async function isOrganizerColumnSupported(pool) {
  if (organizerColumnCache !== null) {
    return organizerColumnCache;
  }

  if (!pool?.query) {
    organizerColumnCache = false;
    return false;
  }

  const result = await pool.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'im_interviews'
       AND column_name = $1`,
    [ORGANIZER_COLUMN]
  );

  organizerColumnCache = result.rows.length > 0;
  return organizerColumnCache;
}

async function persistCalendarOrganizerMailbox(pool, interviewId, organizerEmail) {
  const mailbox = String(organizerEmail || "").trim();
  const interviewKey = String(interviewId || "").trim();

  if (!mailbox || !interviewKey) {
    return { persisted: false, reason: "missing_inputs" };
  }

  if (!(await isOrganizerColumnSupported(pool))) {
    return { persisted: false, reason: "organizer_column_missing" };
  }

  await pool.query(
    `UPDATE im_interviews
     SET teams_calendar_organizer_email = $1,
         modified_on = NOW()
     WHERE interview_id = $2`,
    [mailbox, interviewKey]
  );

  return { persisted: true, organizerMailbox: mailbox };
}

function resolveAuthoritativeOrganizerMailbox(context) {
  return String(context?.teamsCalendarOrganizer || "").trim();
}

async function acquireGraphToken() {
  const { getGraphToken } = require("./graphEmailAdapter");
  if (typeof getGraphToken !== "function") {
    throw new Error("Graph token helper is not available.");
  }
  return getGraphToken();
}

async function patchEventOnMailbox(mailbox, eventId, body, token) {
  const url =
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}`
    + `/events/${encodeURIComponent(eventId)}`;

  await httpClient.patch(url, body, {
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    }
  });

  return mailbox;
}

async function deleteEventOnMailbox(mailbox, eventId, token) {
  const url =
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(mailbox)}`
    + `/events/${encodeURIComponent(eventId)}`;

  await httpClient.delete(url, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  return mailbox;
}

async function patchInterviewCalendarEvent(context) {
  const teamsEventId = String(context?.teamsEventId || "").trim();
  if (!teamsEventId) {
    return finalizeCalendarSyncResult({
      skipped: true,
      reason: "no_teams_event_id",
      retryable: false
    });
  }

  const organizerMailbox = resolveAuthoritativeOrganizerMailbox(context);
  if (!organizerMailbox) {
    const columnSupported = context?.organizerColumnSupported;
    return finalizeCalendarSyncResult({
      skipped: true,
      reason: columnSupported === false
        ? "organizer_column_missing"
        : "missing_organizer_mailbox",
      retryable: true,
      eventId: teamsEventId,
      diagnostic: { interviewId: context.interviewId }
    });
  }

  const { startDateTime, endDateTime } = buildInterviewEventWindow(
    context.interviewDate,
    context.interviewTime
  );

  const body = {
    start: {
      dateTime: startDateTime,
      timeZone: TIME_ZONE
    },
    end: {
      dateTime: endDateTime,
      timeZone: TIME_ZONE
    }
  };

  try {
    const token = await acquireGraphToken();
    await patchEventOnMailbox(organizerMailbox, teamsEventId, body, token);
    return finalizeCalendarSyncResult({
      ok: true,
      action: "patched",
      eventId: teamsEventId,
      organizerMailbox,
      retryable: false,
      diagnostic: {
        interviewId: context.interviewId,
        patchFields: ["start", "end"]
      }
    });
  } catch (error) {
    const httpStatus = error?.response?.status;
    if (httpStatus === 404) {
      return finalizeCalendarSyncResult({
        ok: false,
        action: "patch_not_found",
        eventId: teamsEventId,
        organizerMailbox,
        retryable: true,
        error: error.message,
        httpStatus,
        diagnostic: {
          interviewId: context.interviewId,
          organizerMailbox
        }
      });
    }

    return finalizeCalendarSyncResult({
      ok: false,
      action: "patch_error",
      eventId: teamsEventId,
      organizerMailbox,
      retryable: true,
      error: error.message,
      httpStatus: httpStatus || null,
      diagnostic: {
        interviewId: context.interviewId,
        graphResponse: error?.response?.data || null
      }
    });
  }
}

async function cancelInterviewCalendarEvent(context) {
  const teamsEventId = String(context?.teamsEventId || "").trim();
  if (!teamsEventId) {
    return finalizeCalendarSyncResult({
      skipped: true,
      reason: "no_teams_event_id",
      retryable: false
    });
  }

  const organizerMailbox = resolveAuthoritativeOrganizerMailbox(context);
  if (!organizerMailbox) {
    const columnSupported = context?.organizerColumnSupported;
    return finalizeCalendarSyncResult({
      skipped: true,
      reason: columnSupported === false
        ? "organizer_column_missing"
        : "missing_organizer_mailbox",
      retryable: true,
      eventId: teamsEventId,
      diagnostic: { interviewId: context.interviewId }
    });
  }

  try {
    const token = await acquireGraphToken();
    await deleteEventOnMailbox(organizerMailbox, teamsEventId, token);
    return finalizeCalendarSyncResult({
      ok: true,
      action: "deleted",
      eventId: teamsEventId,
      organizerMailbox,
      retryable: false
    });
  } catch (error) {
    const httpStatus = error?.response?.status;
    if (httpStatus === 404) {
      return finalizeCalendarSyncResult({
        ok: true,
        action: "already_deleted",
        idempotent: true,
        eventId: teamsEventId,
        organizerMailbox,
        retryable: false
      });
    }

    return finalizeCalendarSyncResult({
      ok: false,
      action: "delete_error",
      eventId: teamsEventId,
      organizerMailbox,
      retryable: true,
      error: error.message,
      httpStatus: httpStatus || null,
      diagnostic: {
        interviewId: context.interviewId,
        graphResponse: error?.response?.data || null
      }
    });
  }
}

async function syncCalendarAfterReschedule(pool, context) {
  const organizerColumnSupported = await isOrganizerColumnSupported(pool);
  return patchInterviewCalendarEvent({
    ...context,
    organizerColumnSupported
  });
}

async function syncCalendarAfterCancel(pool, context) {
  const organizerColumnSupported = await isOrganizerColumnSupported(pool);
  return cancelInterviewCalendarEvent({
    ...context,
    organizerColumnSupported
  });
}

module.exports = {
  TIME_ZONE,
  ORGANIZER_COLUMN,
  buildInterviewEventWindow,
  buildCalendarSyncUserMessage,
  finalizeCalendarSyncResult,
  isOrganizerColumnSupported,
  persistCalendarOrganizerMailbox,
  patchInterviewCalendarEvent,
  cancelInterviewCalendarEvent,
  syncCalendarAfterReschedule,
  syncCalendarAfterCancel,
  setHttpClientForTests,
  resetHttpClientForTests
};