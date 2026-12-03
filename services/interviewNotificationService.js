/**
 * Phase 6C-5 — interview schedule candidate email notifications.
 */

const notificationService = require("./notificationService");

const { NOTIFICATION_CHANNELS, config: notificationConfigResolver } =
  notificationService;

const INTERVIEW_NOTIFICATION_EVENTS = {
  INTERVIEW_SCHEDULED: "interview_scheduled",
  INTERVIEW_CANCELLED_OFFER_HOLD: "interview_cancelled_offer_hold"
};

const INTERVIEW_NOTIFICATION_TEMPLATES = {
  INTERVIEW_SCHEDULED: "INTERVIEW-SCHEDULED",
  INTERVIEW_CANCELLED_OFFER_HOLD: "INTERVIEW-CANCELLED-OFFER-HOLD"
};

let interviewEmailDelivererOverride = null;
let interviewCancelledEmailDelivererOverride = null;

function setInterviewEmailDeliverer(deliverer) {
  interviewEmailDelivererOverride = deliverer;
}

function clearInterviewEmailDeliverer() {
  interviewEmailDelivererOverride = null;
}

function setInterviewCancelledEmailDeliverer(deliverer) {
  interviewCancelledEmailDelivererOverride = deliverer;
}

function clearInterviewCancelledEmailDeliverer() {
  interviewCancelledEmailDelivererOverride = null;
}

function buildInterviewScheduledCorrelationId(interviewId, invitationVersion) {
  const base = `interview-scheduled-${String(interviewId || "").trim()}`;
  const version = Number(invitationVersion);

  if (Number.isFinite(version) && version > 0) {
    return `${base}-v${version}`;
  }

  return base;
}

function buildOfferHoldCancelCorrelationId(holdId, interviewId, recipientEmail) {
  const hold = String(holdId || "").trim();
  const interview = String(interviewId || "").trim();
  const recipient = String(recipientEmail || "")
    .trim()
    .toLowerCase();

  return `offer-hold-cancel-${hold}-${interview}-${recipient}`;
}

async function shouldAttemptEmailDelivery(pool) {
  const config = await notificationConfigResolver.loadNotificationConfig(pool);
  return notificationConfigResolver.isDeliverableChannel(
    config,
    NOTIFICATION_CHANNELS.EMAIL
  );
}

async function executeInterviewEmail(deliverInterviewEmail, ...args) {
  if (interviewEmailDelivererOverride) {
    return interviewEmailDelivererOverride(...args);
  }

  return deliverInterviewEmail(...args);
}

async function executeInterviewCancelledEmail(deliverFn, ...args) {
  if (interviewCancelledEmailDelivererOverride) {
    return interviewCancelledEmailDelivererOverride(...args);
  }

  return deliverFn(...args);
}

function formatInterviewDateLabel(interviewDate) {
  const parsed = new Date(interviewDate);
  if (Number.isNaN(parsed.getTime())) {
    return String(interviewDate || "");
  }

  return parsed
    .toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    })
    .replace(/ /g, "-");
}

function formatInterviewTimeLabel(interviewTime) {
  const raw = String(interviewTime || "").trim();
  if (!raw) {
    return "";
  }

  const parsed = new Date(`2000-01-01T${raw}`);
  if (Number.isNaN(parsed.getTime())) {
    return raw;
  }

  return parsed.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  });
}

function buildOfferHoldCancellationHtml({
  recipientName,
  roundType,
  interviewDate,
  interviewTime
}) {
  const dateLabel = formatInterviewDateLabel(interviewDate);
  const timeLabel = formatInterviewTimeLabel(interviewTime);
  const slot =
    dateLabel && timeLabel ? `${dateLabel} at ${timeLabel}` : dateLabel || timeLabel;

  return `
    <p>Dear ${recipientName || "Participant"},</p>
    <p>
      The ${roundType || "interview"} session scheduled${slot ? ` for ${slot}` : ""}
      has been cancelled due to an update in the candidate's recruitment workflow.
    </p>
    <p>No further action is required on this session.</p>
    <p>Thank you,<br/>OPTALYNX Recruitment</p>
  `;
}

async function defaultDeliverOfferHoldCancellationEmail({
  recipientEmail,
  recipientName,
  roundType,
  interviewDate,
  interviewTime
}) {
  const { sendTransactionalEmail } = require("./graphEmailAdapter");
  await sendTransactionalEmail({
    to: recipientEmail,
    subject: `Interview cancelled — ${roundType || "session"}`,
    html: buildOfferHoldCancellationHtml({
      recipientName,
      roundType,
      interviewDate,
      interviewTime
    })
  });
}

/**
 * Post-schedule interview_scheduled notification for candidate email.
 */
async function notifyInterviewScheduled(
  pool,
  {
    interviewId,
    candidateEmail,
    candidateName,
    roundType,
    interviewDate,
    interviewTime,
    teamsLink,
    recruiterEmail,
    mapId,
    reqId,
    invitationVersion,
    emailHtml,
    emailSubject
  },
  { deliverInterviewEmail } = {}
) {
  const normalizedInterviewId = String(interviewId || "").trim();
  const recipientEmail = String(candidateEmail || "").trim();
  const normalizedRecruiterEmail = String(recruiterEmail || "").trim();
  const normalizedCandidateName = String(candidateName || "").trim();

  const hasBrandedHtml = Boolean(String(emailHtml || "").trim());

  if (
    !normalizedInterviewId
    || !recipientEmail
    || !normalizedCandidateName
    || (!hasBrandedHtml && typeof deliverInterviewEmail !== "function")
    || (!hasBrandedHtml && !normalizedRecruiterEmail)
    || (hasBrandedHtml && !normalizedRecruiterEmail)
  ) {
    return { skipped: true, reason: "missing_required_fields" };
  }

  if (!(await shouldAttemptEmailDelivery(pool))) {
    return { skipped: true, reason: "email_channel_disabled" };
  }

  const correlationId = buildInterviewScheduledCorrelationId(
    normalizedInterviewId,
    invitationVersion
  );

  const result = await notificationService.send(pool, {
    event: INTERVIEW_NOTIFICATION_EVENTS.INTERVIEW_SCHEDULED,
    recipient: recipientEmail,
    channel: NOTIFICATION_CHANNELS.EMAIL,
    templateKey: INTERVIEW_NOTIFICATION_TEMPLATES.INTERVIEW_SCHEDULED,
    correlationId,
    payload: {
      interview_id: normalizedInterviewId,
      map_id: mapId != null ? Number(mapId) : null,
      req_id: reqId != null ? Number(reqId) : null,
      round_type: roundType,
      interview_date: interviewDate,
      interview_time: interviewTime,
      invitation_version: invitationVersion || null
    },
    deliver: async () => {
      if (emailHtml) {
        const { sendTransactionalEmail } = require("./graphEmailAdapter");
        await sendTransactionalEmail({
          to: recipientEmail,
          subject: emailSubject || `Interview Scheduled - ${roundType || "Interview"}`,
          html: emailHtml,
          senderMailbox: normalizedRecruiterEmail
        });
        return;
      }

      await executeInterviewEmail(
        deliverInterviewEmail,
        recipientEmail,
        normalizedCandidateName,
        roundType,
        interviewDate,
        interviewTime,
        teamsLink,
        normalizedRecruiterEmail
      );
    }
  });

  if (result.error) {
    console.error(
      "[interviewNotificationService] interview_scheduled delivery failed:",
      result.error.message
    );
  }

  return result;
}

/**
 * Notify candidate and panel participants after offer-hold cancellation (post-commit).
 */
async function notifyInterviewCancelledOfferHold(
  pool,
  { interviewId, holdId, offerId },
  req,
  options = {}
) {
  const normalizedInterviewId = String(interviewId || "").trim();
  const normalizedHoldId = String(holdId || "").trim();

  if (!normalizedInterviewId || !normalizedHoldId) {
    return { skipped: true, reason: "missing_ids", deliveries: [] };
  }

  if (!(await shouldAttemptEmailDelivery(pool))) {
    return { skipped: true, reason: "email_channel_disabled", deliveries: [] };
  }

  const interviewResult = await pool.query(
    `SELECT interview_id, round_type, interview_date, interview_time, interview_status, candidate_id
     FROM im_interviews
     WHERE interview_id = $1`,
    [normalizedInterviewId]
  );

  const interviewRow = interviewResult.rows[0];
  if (!interviewRow || interviewRow.interview_status !== "Cancelled") {
    return { skipped: true, reason: "interview_not_cancelled", deliveries: [] };
  }

  const panelResult = await pool.query(
    `SELECT interviewer_name, interviewer_email
     FROM im_panel_assignments
     WHERE interview_id = $1`,
    [normalizedInterviewId]
  );

  let candidateName = "Candidate";
  let candidateEmail = null;

  if (interviewRow.candidate_id) {
    const candidateResult = await pool.query(
      `SELECT first_name, last_name, email_id
       FROM cand_mstr
       WHERE candidate_id = $1`,
      [interviewRow.candidate_id]
    );
    const candidate = candidateResult.rows[0];
    if (candidate) {
      candidateName = `${candidate.first_name || ""} ${candidate.last_name || ""}`.trim()
        || candidateName;
      candidateEmail = String(candidate.email_id || "").trim() || null;
    }
  }

  const recipients = [];
  const seen = new Set();

  const addRecipient = (email, name) => {
    const normalizedEmail = String(email || "").trim();
    if (!normalizedEmail) {
      return;
    }

    const key = normalizedEmail.toLowerCase();
    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    recipients.push({
      email: normalizedEmail,
      name: String(name || "").trim() || normalizedEmail
    });
  };

  addRecipient(candidateEmail, candidateName);

  for (const panelRow of panelResult.rows || []) {
    addRecipient(panelRow.interviewer_email, panelRow.interviewer_name);
  }

  if (!recipients.length) {
    return { skipped: true, reason: "no_recipients", deliveries: [] };
  }

  const deliverFn =
    typeof options.deliverInterviewCancelledEmail === "function"
      ? options.deliverInterviewCancelledEmail
      : defaultDeliverOfferHoldCancellationEmail;

  const deliveries = [];

  for (const recipient of recipients) {
    const correlationId = buildOfferHoldCancelCorrelationId(
      normalizedHoldId,
      normalizedInterviewId,
      recipient.email
    );

    const result = await notificationService.send(pool, {
      event: INTERVIEW_NOTIFICATION_EVENTS.INTERVIEW_CANCELLED_OFFER_HOLD,
      recipient: recipient.email,
      channel: NOTIFICATION_CHANNELS.EMAIL,
      templateKey: INTERVIEW_NOTIFICATION_TEMPLATES.INTERVIEW_CANCELLED_OFFER_HOLD,
      correlationId,
      payload: {
        interview_id: normalizedInterviewId,
        hold_id: normalizedHoldId,
        offer_id: offerId ? String(offerId) : null,
        round_type: interviewRow.round_type,
        interview_date: interviewRow.interview_date,
        interview_time: interviewRow.interview_time
      },
      deliver: async () => {
        await executeInterviewCancelledEmail(deliverFn, {
          recipientEmail: recipient.email,
          recipientName: recipient.name,
          roundType: interviewRow.round_type,
          interviewDate: interviewRow.interview_date,
          interviewTime: interviewRow.interview_time
        });
      }
    });

    deliveries.push({
      recipient: recipient.email,
      correlationId,
      idempotentReplay: Boolean(result.idempotentReplay),
      status: result.delivery?.status || null,
      error: result.error ? result.error.message : null
    });
  }

  return {
    skipped: false,
    interview_id: normalizedInterviewId,
    hold_id: normalizedHoldId,
    deliveries
  };
}

function formatInterviewSlot(row) {
  const dateLabel = row?.interview_date ? formatInterviewDateLabel(row.interview_date) : "";
  const timeLabel = row?.interview_time ? String(row.interview_time) : "";
  return [dateLabel, timeLabel].filter(Boolean).join(" ");
}

async function listInterviewBellRecipientCodes(pool, interviewId, actorEmployeeCode) {
  const codes = new Set();

  for (const code of await listInterviewEmployeeRecipients(pool, interviewId, null)) {
    codes.add(code);
  }

  try {
    const createdByResult = await pool.query(
      `SELECT created_by FROM im_interviews WHERE interview_id = $1`,
      [String(interviewId || "").trim()]
    );
    const bellNotificationService = require("./bellNotificationService");
    const creatorCode = await bellNotificationService.resolveActiveEmployeeCode(
      pool,
      createdByResult.rows[0]?.created_by
    );

    if (creatorCode) {
      codes.add(creatorCode);
    }
  } catch (error) {
    console.error(
      "[interviewNotificationService] creator recipient lookup failed:",
      error.message
    );
  }

  const actor = String(actorEmployeeCode || "").trim();
  if (actor) {
    codes.delete(actor);
  }

  return [...codes];
}

function buildInterviewBellCorrelationId(outcomeKey, interviewId, recipientCode, context = {}) {
  const base = `${outcomeKey}-bell-${interviewId}-${recipientCode}`;

  if (outcomeKey === "interview_rescheduled") {
    const slot = String(context.slot || "").replace(/\s+/g, "-");
    return slot ? `${base}-${slot}` : base;
  }

  if (outcomeKey === "interview_calendar_sync_failed") {
    const trigger = String(context.syncTrigger || "sync").trim();
    const slot = String(context.slot || "").replace(/\s+/g, "-");
    const syncReason = String(context.syncReason || "").trim();
    return syncReason
      ? `${base}-${trigger}-${syncReason}${slot ? `-${slot}` : ""}`
      : `${base}-${trigger}${slot ? `-${slot}` : ""}`;
  }

  return base;
}

const CALENDAR_SYNC_BELL_SKIP_REASONS = new Set([
  "missing_organizer_mailbox",
  "organizer_column_missing"
]);

function shouldNotifyCalendarSyncBell(calendarSync) {
  if (!calendarSync || calendarSync.ok) {
    return false;
  }

  if (calendarSync.skipped) {
    return CALENDAR_SYNC_BELL_SKIP_REASONS.has(String(calendarSync.reason || ""));
  }

  return true;
}

function buildInterviewBellMessage(outcomeKey, context) {
  const candidateName = context.candidateName || "the candidate";
  const roundType = context.roundType || "Interview";
  const slotSuffix = context.slot ? ` for ${context.slot}` : "";
  const slotReschedule = context.slot ? ` to ${context.slot}` : "";

  switch (outcomeKey) {
    case "interview_scheduled":
      return `${roundType} with ${candidateName} was scheduled${slotSuffix}.`;
    case "interview_rescheduled":
      return `${roundType} with ${candidateName} was rescheduled${slotReschedule}.`;
    case "interview_cancelled":
      return context.slot
        ? `${roundType} with ${candidateName} was cancelled (scheduled ${context.slot}).`
        : `${roundType} with ${candidateName} was cancelled.`;
    case "interview_calendar_sync_failed":
      return (
        context.detail
        || "Microsoft calendar could not be updated for this interview."
      );
    default:
      return `${roundType} with ${candidateName} was updated.`;
  }
}

function resolveInterviewBellRoute(recipientCode, creatorEmployeeCode, defaultRoute) {
  if (
    creatorEmployeeCode
    && recipientCode === creatorEmployeeCode
    && defaultRoute === "/interviewer"
  ) {
    return "/interview-schedule";
  }

  return defaultRoute;
}

async function listInterviewEmployeeRecipients(pool, interviewId, actorEmployeeCode) {
  const codes = new Set();
  const normalizedInterviewId = String(interviewId || "").trim();

  if (!normalizedInterviewId) {
    return [];
  }

  try {
    const byEmail = await pool.query(
      `SELECT DISTINCT u.employee_code
       FROM im_panel_assignments p
       INNER JOIN user_mstr u
         ON LOWER(BTRIM(u.email_id)) = LOWER(BTRIM(p.interviewer_email))
       WHERE p.interview_id = $1
         AND COALESCE(u.is_active, TRUE) = TRUE
         AND BTRIM(COALESCE(u.employee_code, '')) <> ''`,
      [normalizedInterviewId]
    );

    for (const row of byEmail.rows) {
      codes.add(String(row.employee_code).trim());
    }
  } catch (error) {
    console.error(
      "[interviewNotificationService] panel email recipient lookup failed:",
      error.message
    );
  }

  try {
    const byPanel = await pool.query(
      `SELECT DISTINCT ip.employee_code
       FROM im_panel_assignments p
       INNER JOIN interview_panel_mstr ip
         ON ip.panel_id = p.panel_id
       WHERE p.interview_id = $1
         AND BTRIM(COALESCE(ip.employee_code, '')) <> ''`,
      [normalizedInterviewId]
    );

    for (const row of byPanel.rows) {
      codes.add(String(row.employee_code).trim());
    }
  } catch (error) {
    console.error(
      "[interviewNotificationService] panel employee recipient lookup failed:",
      error.message
    );
  }

  const actor = String(actorEmployeeCode || "").trim();
  if (actor) {
    codes.delete(actor);
  }

  return [...codes];
}

async function loadInterviewBellContext(pool, interviewId) {
  const result = await pool.query(
    `SELECT i.interview_id, i.round_type, i.interview_date, i.interview_time,
            i.schedule_id, i.created_by,
            c.first_name, c.last_name
     FROM im_interviews i
     LEFT JOIN cand_mstr c ON c.candidate_id = i.candidate_id
     WHERE i.interview_id = $1`,
    [String(interviewId)]
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  const candidateName = `${row.first_name || ""} ${row.last_name || ""}`.trim() || "the candidate";

  return {
    interviewId: row.interview_id,
    roundType: row.round_type || "Interview",
    scheduleId: row.schedule_id || null,
    createdBy: row.created_by || null,
    candidateName,
    interviewDate: row.interview_date,
    interviewTime: row.interview_time,
    slot: formatInterviewSlot(row)
  };
}

/**
 * In-app Bell for panel employees already recorded on the interview.
 * Does not send email and does not change interview_scheduled email correlation ids.
 */
async function notifyInterviewParticipants(pool, {
  interviewId,
  outcomeKey
}) {
  const bellNotificationService = require("./bellNotificationService");
  const context = await loadInterviewBellContext(pool, interviewId);

  if (!context) {
    return { skipped: true, reason: "interview_not_found" };
  }

  const recipients = await listInterviewBellRecipientCodes(pool, interviewId, null);

  if (!recipients.length) {
    return { skipped: true, reason: "no_employee_recipients", deliveries: [] };
  }

  const creatorCode = await bellNotificationService.resolveActiveEmployeeCode(
    pool,
    context.createdBy
  );
  const spec = bellNotificationService.BELL_OUTCOMES?.[outcomeKey] || {};
  const message = buildInterviewBellMessage(outcomeKey, context);
  const deliveries = [];

  for (const recipient of recipients) {
    deliveries.push(
      await bellNotificationService.notifyOutcome(pool, outcomeKey, {
        recipientEmployeeCode: recipient,
        correlationId: buildInterviewBellCorrelationId(
          outcomeKey,
          context.interviewId,
          recipient,
          context
        ),
        message,
        route: resolveInterviewBellRoute(
          recipient,
          creatorCode,
          spec.route || "/interviewer"
        ),
        routeState: { interviewId: context.interviewId },
        context: {
          interview_id: context.interviewId,
          document_number: context.interviewId,
          candidate_name: context.candidateName,
          round_type: context.roundType,
          interview_date: context.interviewDate || null,
          interview_time: context.interviewTime || null
        }
      })
    );
  }

  return { skipped: false, deliveries };
}

async function notifyInterviewCalendarSyncFailed(
  pool,
  interviewId,
  calendarSync,
  triggerAction
) {
  const bellNotificationService = require("./bellNotificationService");
  const context = await loadInterviewBellContext(pool, interviewId);

  if (!context || !shouldNotifyCalendarSyncBell(calendarSync)) {
    return { skipped: true, reason: "nothing_to_notify" };
  }

  const recipients = await listInterviewBellRecipientCodes(pool, interviewId, null);

  if (!recipients.length) {
    return { skipped: true, reason: "no_employee_recipients", deliveries: [] };
  }

  const creatorCode = await bellNotificationService.resolveActiveEmployeeCode(
    pool,
    context.createdBy
  );
  const spec = bellNotificationService.BELL_OUTCOMES?.interview_calendar_sync_failed || {};
  const detail = String(calendarSync.userMessage || calendarSync.error || "").trim();
  const syncLead = calendarSync.skipped
    ? `Microsoft calendar synchronisation was not completed after ${triggerAction}.`
    : `Microsoft calendar could not be updated after ${triggerAction}.`;
  const message = buildInterviewBellMessage("interview_calendar_sync_failed", {
    ...context,
    detail: detail ? `${syncLead} ${detail}` : syncLead
  });
  const deliveries = [];

  for (const recipient of recipients) {
    deliveries.push(
      await bellNotificationService.notifyOutcome(pool, "interview_calendar_sync_failed", {
        recipientEmployeeCode: recipient,
        correlationId: buildInterviewBellCorrelationId(
          "interview_calendar_sync_failed",
          context.interviewId,
          recipient,
          {
            ...context,
            syncTrigger: triggerAction,
            syncReason: calendarSync.reason || calendarSync.action || "sync"
          }
        ),
        message,
        route: resolveInterviewBellRoute(
          recipient,
          creatorCode,
          spec.route || "/interview-schedule"
        ),
        routeState: { interviewId: context.interviewId },
        context: {
          interview_id: context.interviewId,
          document_number: context.interviewId,
          calendar_sync: calendarSync
        }
      })
    );
  }

  return { skipped: false, deliveries };
}

async function notifyCandidateInterviewResponse(pool, interviewId, outcomeKey, verbPhrase) {
  const bellNotificationService = require("./bellNotificationService");
  const context = await loadInterviewBellContext(pool, interviewId);

  if (!context) {
    return { skipped: true, reason: "interview_not_found" };
  }

  const recipients = await listInterviewBellRecipientCodes(pool, interviewId, null);

  if (!recipients.length) {
    return { skipped: true, reason: "no_employee_recipients", deliveries: [] };
  }

  const creatorCode = await bellNotificationService.resolveActiveEmployeeCode(
    pool,
    context.createdBy
  );
  const spec = bellNotificationService.BELL_OUTCOMES?.[outcomeKey] || {};
  const slotLabel = context.slot ? ` (${context.slot})` : "";
  const message = `${context.candidateName} ${verbPhrase} for ${context.roundType}${slotLabel}.`;
  const deliveries = [];

  for (const recipient of recipients) {
    deliveries.push(
      await bellNotificationService.notifyOutcome(pool, outcomeKey, {
        recipientEmployeeCode: recipient,
        correlationId: `${outcomeKey}-bell-${context.interviewId}-${recipient}`,
        message,
        route: resolveInterviewBellRoute(
          recipient,
          creatorCode,
          spec.route || "/interview-schedule"
        ),
        routeState: { interviewId: context.interviewId },
        context: {
          interview_id: context.interviewId,
          document_number: context.interviewId,
          candidate_name: context.candidateName,
          round_type: context.roundType
        }
      })
    );
  }

  return { skipped: false, deliveries };
}

/**
 * Notify the interview creator when someone else submits feedback.
 * No reminder is generated here; reminder scheduling is not implemented.
 */
async function notifyFeedbackSubmitted(pool, {
  interviewId,
  scheduleId,
  actorEmployeeCode
}) {
  const bellNotificationService = require("./bellNotificationService");
  const context = await loadInterviewBellContext(pool, interviewId);

  if (!context) {
    return { skipped: true, reason: "interview_not_found" };
  }

  const creator = await bellNotificationService.resolveActiveEmployeeCode(
    pool,
    context.createdBy
  );
  const actor = String(actorEmployeeCode || "").trim();

  if (!creator || (actor && creator === actor)) {
    return { skipped: true, reason: "no_distinct_recipient" };
  }

  const resolvedScheduleId = scheduleId || context.scheduleId;
  const route = resolvedScheduleId
    ? `/view-feedback/${resolvedScheduleId}`
    : undefined;

  return bellNotificationService.notifyOutcome(pool, "feedback_submitted", {
    recipientEmployeeCode: creator,
    correlationId: `feedback-submitted-${context.interviewId}`,
    message: `Feedback was submitted for ${context.roundType} with ${context.candidateName}.`,
    route,
    routeState: resolvedScheduleId ? { scheduleId: resolvedScheduleId } : null,
    context: {
      interview_id: context.interviewId,
      document_number: context.interviewId,
      schedule_id: resolvedScheduleId || null,
      candidate_name: context.candidateName
    }
  });
}

module.exports = {
  INTERVIEW_NOTIFICATION_EVENTS,
  INTERVIEW_NOTIFICATION_TEMPLATES,
  formatInterviewDateLabel,
  formatInterviewTimeLabel,
  buildInterviewScheduledCorrelationId,
  buildOfferHoldCancelCorrelationId,
  setInterviewEmailDeliverer,
  clearInterviewEmailDeliverer,
  setInterviewCancelledEmailDeliverer,
  clearInterviewCancelledEmailDeliverer,
  notifyInterviewScheduled,
  notifyInterviewCancelledOfferHold,
  notifyInterviewParticipants,
  notifyInterviewCalendarSyncFailed,
  notifyCandidateInterviewResponse,
  notifyFeedbackSubmitted,
  listInterviewEmployeeRecipients,
  listInterviewBellRecipientCodes,
  buildInterviewBellCorrelationId,
  buildInterviewBellMessage,
  shouldNotifyCalendarSyncBell,
  CALENDAR_SYNC_BELL_SKIP_REASONS,
  shouldAttemptEmailDelivery
};
