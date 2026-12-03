"use strict";

const tokenRepository = require("../repositories/interviewInvitationTokenRepository");
const brandingService = require("./interviewInvitationBrandingService");
const interviewScheduleEmailService = require("./interviewScheduleEmailService");

const RESPONSE = {
  AWAITING: "AWAITING_CANDIDATE_RESPONSE",
  ACCEPTED: "CANDIDATE_ACCEPTED",
  RESCHEDULE_REQUESTED: "RESCHEDULE_REQUESTED"
};

const ACTION_TO_STATUS = {
  accept: RESPONSE.ACCEPTED,
  request_reschedule: RESPONSE.RESCHEDULE_REQUESTED
};

function httpError(message, status = 400, code = null) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

async function loadPlatformConfig(pool) {
  const result = await pool.query(
    "SELECT published_payload FROM pc_config_state WHERE id = 1"
  );
  return result.rows[0]?.published_payload || null;
}

function computeTokenExpiry(interviewDate, interviewTime) {
  const fourteenDays = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  const datePart = String(interviewDate || "").trim();
  const timePart = String(interviewTime || "00:00:00").trim();
  const interviewStart = new Date(`${datePart}T${timePart}`);

  if (!Number.isNaN(interviewStart.getTime()) && interviewStart < fourteenDays) {
    return interviewStart;
  }

  return fourteenDays;
}

async function ensureInvitationColumns(pool) {
  const result = await pool.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'im_interviews'
       AND column_name = 'invitation_version'`
  );

  return result.rows.length > 0;
}

async function issueTokenPair(pool, interviewId, invitationVersion, interviewDate, interviewTime) {
  const expiresAt = computeTokenExpiry(interviewDate, interviewTime);

  await tokenRepository.revokeTokensForInterviewBelowVersion(
    pool,
    interviewId,
    invitationVersion + 1
  );

  const acceptRaw = tokenRepository.generateRawToken();
  const rescheduleRaw = tokenRepository.generateRawToken();

  const acceptToken = await tokenRepository.insertToken(pool, {
    interviewId,
    invitationVersion,
    action: "accept",
    rawToken: acceptRaw,
    expiresAt
  });

  const rescheduleToken = await tokenRepository.insertToken(pool, {
    interviewId,
    invitationVersion,
    action: "request_reschedule",
    rawToken: rescheduleRaw,
    expiresAt
  });

  return {
    acceptUrl: interviewScheduleEmailService.buildInvitationActionUrl(acceptRaw),
    rescheduleUrl: interviewScheduleEmailService.buildInvitationActionUrl(rescheduleRaw),
    acceptToken,
    rescheduleToken
  };
}

async function notifyRecruiterInvitationFailure(pool, interviewId, reason) {
  try {
    const bellNotificationService = require("./bellNotificationService");
    const row = await pool.query(
      `SELECT created_by FROM im_interviews WHERE interview_id = $1`,
      [interviewId]
    );
    const creator = row.rows[0]?.created_by;
    const recipient = await bellNotificationService.resolveActiveEmployeeCode(pool, creator);

    if (!recipient) {
      return;
    }

    await bellNotificationService.notifyOutcome(pool, "interview_invitation_email_failed", {
      recipientEmployeeCode: recipient,
      correlationId: `interview-invitation-email-failed-${interviewId}`,
      message: `Candidate invitation email could not be sent (${reason}). The interview remains scheduled.`,
      context: { interview_id: interviewId }
    });
  } catch (error) {
    console.error("[interviewInvitation] recruiter notify failed:", error.message);
  }
}

async function notifyRecruiterCandidateResponse(pool, interviewId, outcomeKey, message) {
  try {
    const bellNotificationService = require("./bellNotificationService");
    const row = await pool.query(
      `SELECT created_by, round_type FROM im_interviews WHERE interview_id = $1`,
      [interviewId]
    );
    const creator = row.rows[0]?.created_by;
    const recipient = await bellNotificationService.resolveActiveEmployeeCode(pool, creator);

    if (!recipient) {
      return;
    }

    await bellNotificationService.notifyOutcome(pool, outcomeKey, {
      recipientEmployeeCode: recipient,
      correlationId: `${outcomeKey}-${interviewId}`,
      message,
      context: { interview_id: interviewId, round_type: row.rows[0]?.round_type }
    });
  } catch (error) {
    console.error("[interviewInvitation] candidate response bell failed:", error.message);
  }
}

async function sendCandidateInvitationEmail(pool, context) {
  const {
    interviewId,
    candidateEmail,
    candidateName,
    roundType,
    interviewDate,
    interviewTime,
    teamsLink,
    recruiterEmail,
    invitationVersion,
    mapId,
    reqId
  } = context;

  if (!(await ensureInvitationColumns(pool))) {
    return { skipped: true, reason: "migration_not_applied" };
  }

  const normalizedEmail = String(candidateEmail || "").trim();
  if (!normalizedEmail || !candidateName) {
    return { skipped: true, reason: "missing_candidate_contact" };
  }

  const platformConfig = await loadPlatformConfig(pool);
  const branding = await brandingService.resolveInterviewInvitationBranding(pool, platformConfig);

  if (!branding.ok) {
    await notifyRecruiterInvitationFailure(
      pool,
      interviewId,
      branding.reason === "missing_config" ? "branding not configured" : "invalid legal entity"
    );

    return { skipped: true, reason: branding.reason };
  }

  const interviewNotificationService = require("./interviewNotificationService");
  if (!(await interviewNotificationService.shouldAttemptEmailDelivery(pool))) {
    await notifyRecruiterInvitationFailure(
      pool,
      interviewId,
      "email delivery is disabled"
    );

    return { skipped: true, reason: "email_channel_disabled" };
  }

  let links;
  try {
    links = await issueTokenPair(
      pool,
      interviewId,
      invitationVersion,
      interviewDate,
      interviewTime
    );
  } catch (tokenError) {
    console.error("[interviewInvitation] token issue failed:", tokenError.message);
    await notifyRecruiterInvitationFailure(pool, interviewId, "token generation failed");
    return { skipped: true, reason: "token_generation_failed" };
  }

  await pool.query(
    `UPDATE im_interviews
     SET candidate_response_status = $1,
         candidate_response_at = NULL
     WHERE interview_id = $2`,
    [RESPONSE.AWAITING, interviewId]
  );

  const html = interviewScheduleEmailService.buildCandidateInvitationEmailHtml({
    candidateName,
    organizationName: branding.organizationName,
    roundType,
    interviewDate,
    interviewTime,
    teamsLink,
    acceptUrl: links.acceptUrl,
    rescheduleUrl: links.rescheduleUrl
  });

  const sender = String(recruiterEmail || process.env.EMAIL_USER || "").trim();

  try {
    const result = await interviewNotificationService.notifyInterviewScheduled(
      pool,
      {
        interviewId,
        candidateEmail: normalizedEmail,
        candidateName,
        roundType,
        interviewDate,
        interviewTime,
        teamsLink,
        recruiterEmail: sender,
        mapId,
        reqId,
        invitationVersion,
        emailHtml: html,
        emailSubject: `Interview Scheduled - ${roundType}`
      },
      {}
    );

    if (result.error) {
      await notifyRecruiterInvitationFailure(pool, interviewId, "email delivery failed");
    }

    return result;
  } catch (deliverError) {
    console.error("[interviewInvitation] email failed:", deliverError.message);
    await notifyRecruiterInvitationFailure(pool, interviewId, "email delivery failed");
    return { skipped: true, reason: "email_failed" };
  }
}

async function afterInterviewScheduled(pool, {
  interviewId,
  mapId,
  reqId,
  roundType,
  interviewDate,
  interviewTime,
  teamsLink,
  recruiterEmail
}) {
  if (!(await ensureInvitationColumns(pool))) {
    return { skipped: true, reason: "migration_not_applied" };
  }

  const candidateContact = await loadCandidateContact(pool, mapId, interviewId);
  if (!candidateContact.candidate_email) {
    return { skipped: true, reason: "missing_candidate_email" };
  }

  const versionRow = await pool.query(
    `SELECT invitation_version, meeting_link FROM im_interviews WHERE interview_id = $1`,
    [interviewId]
  );
  const invitationVersion = versionRow.rows[0]?.invitation_version || 1;
  const meetingLink = teamsLink || versionRow.rows[0]?.meeting_link || null;

  return sendCandidateInvitationEmail(pool, {
    interviewId,
    candidateEmail: candidateContact.candidate_email,
    candidateName: candidateContact.candidate_name,
    roundType,
    interviewDate,
    interviewTime,
    teamsLink: meetingLink,
    recruiterEmail,
    invitationVersion,
    mapId,
    reqId
  });
}

async function afterInterviewRescheduled(pool, interviewId, recruiterEmail) {
  if (!(await ensureInvitationColumns(pool))) {
    return { skipped: true, reason: "migration_not_applied" };
  }

  const row = await pool.query(
    `SELECT map_id, req_id, round_type, interview_date, interview_time,
            meeting_link, invitation_version
     FROM im_interviews
     WHERE interview_id = $1`,
    [interviewId]
  );

  const interview = row.rows[0];
  if (!interview) {
    return { skipped: true, reason: "interview_not_found" };
  }

  const nextVersion = Number(interview.invitation_version || 1) + 1;

  await pool.query(
    `UPDATE im_interviews
     SET invitation_version = $1,
         candidate_response_status = $2,
         candidate_response_at = NULL,
         modified_on = NOW()
     WHERE interview_id = $3`,
    [nextVersion, RESPONSE.AWAITING, interviewId]
  );

  const candidateContact = await loadCandidateContact(pool, interview.map_id, interviewId);

  return sendCandidateInvitationEmail(pool, {
    interviewId,
    candidateEmail: candidateContact.candidate_email,
    candidateName: candidateContact.candidate_name,
    roundType: interview.round_type,
    interviewDate: interview.interview_date,
    interviewTime: interview.interview_time,
    teamsLink: interview.meeting_link,
    recruiterEmail,
    invitationVersion: nextVersion,
    mapId: interview.map_id,
    reqId: interview.req_id
  });
}

async function loadCandidateContact(pool, mapId, interviewId) {
  if (mapId) {
    const mapResult = await pool.query(
      `SELECT CONCAT(cm.first_name, ' ', cm.last_name) AS candidate_name,
              cm.email_id AS candidate_email
       FROM cand_mstr cm
       INNER JOIN rm_candidate_mappings rcm ON rcm.candidate_id = cm.candidate_id
       WHERE rcm.map_id = $1 AND rcm.is_active = true
       LIMIT 1`,
      [mapId]
    );

    if (mapResult.rows[0]?.candidate_email) {
      return mapResult.rows[0];
    }
  }

  const byInterview = await pool.query(
    `SELECT CONCAT(cm.first_name, ' ', cm.last_name) AS candidate_name,
            cm.email_id AS candidate_email
     FROM im_interviews i
     INNER JOIN cand_mstr cm ON cm.candidate_id = i.candidate_id
     WHERE i.interview_id = $1
     LIMIT 1`,
    [interviewId]
  );

  return byInterview.rows[0] || {};
}

function resolveOppositeStatus(row) {
  if (row.candidate_response_status === RESPONSE.ACCEPTED) {
    return "accept";
  }

  if (row.candidate_response_status === RESPONSE.RESCHEDULE_REQUESTED) {
    return "request_reschedule";
  }

  return null;
}

async function validateTokenForPreviewOrConfirm(pool, rawToken) {
  const normalized = String(rawToken || "").trim();
  if (!normalized) {
    throw httpError("Invalid invitation token.", 400, "INVALID_TOKEN");
  }

  const tokenHash = tokenRepository.hashToken(normalized);
  const row = await tokenRepository.findByTokenHash(pool, tokenHash);

  if (!row) {
    throw httpError("Invitation not found.", 404, "INVITATION_NOT_FOUND");
  }

  if (Number(row.invitation_version) !== Number(row.current_invitation_version)) {
    throw httpError("This invitation is no longer valid.", 410, "INVITATION_SUPERSEDED");
  }

  if (new Date(row.expires_at).getTime() < Date.now()) {
    throw httpError("This invitation has expired.", 410, "INVITATION_EXPIRED");
  }

  if (row.consumed_at) {
    return { row, idempotent: true };
  }

  const confirmedAction = resolveOppositeStatus(row);
  if (confirmedAction && confirmedAction !== row.action) {
    throw httpError("An action has already been taken for this invitation.", 409, "ACTION_ALREADY_TAKEN");
  }

  return { row, idempotent: false };
}

async function previewInvitation(pool, rawToken) {
  try {
    const { row, idempotent } = await validateTokenForPreviewOrConfirm(pool, rawToken);
    const candidate = await loadCandidateContact(pool, row.map_id, row.interview_id);

    return {
      success: true,
      data: {
        interview_id: row.interview_id,
        round_type: row.round_type,
        interview_date: row.interview_date,
        interview_time: row.interview_time,
        action: row.action,
        organization_preview: true,
        candidate_name: candidate.candidate_name || null,
        already_confirmed: idempotent,
        confirm_label: row.action === "accept" ? "Accept Interview" : "Request Reschedule"
      }
    };
  } catch (error) {
    throw error;
  }
}

async function confirmInvitation(pool, rawToken, confirm) {
  if (confirm !== true) {
    throw httpError("Confirmation is required.", 400, "CONFIRMATION_REQUIRED");
  }

  const { row, idempotent } = await validateTokenForPreviewOrConfirm(pool, rawToken);

  if (idempotent) {
    return {
      success: true,
      message: "Your response was already recorded.",
      data: {
        interview_id: row.interview_id,
        action: row.action,
        candidate_response_status: row.candidate_response_status
      }
    };
  }

  if (row.revoked_at) {
    throw httpError("This invitation is no longer valid.", 410, "INVITATION_SUPERSEDED");
  }

  if (row.interview_status !== "Scheduled") {
    throw httpError("This interview is no longer scheduled.", 410, "INVITATION_SUPERSEDED");
  }

  const nextStatus = ACTION_TO_STATUS[row.action];
  if (!nextStatus) {
    throw httpError("Invalid invitation action.", 400, "INVALID_TOKEN");
  }

  await pool.query("BEGIN");

  try {
    await tokenRepository.markConsumed(pool, row.token_id);
    await tokenRepository.revokeSiblingTokens(
      pool,
      row.interview_id,
      row.invitation_version,
      row.token_id
    );

    await pool.query(
      `UPDATE im_interviews
       SET candidate_response_status = $1,
           candidate_response_at = NOW(),
           modified_on = NOW()
       WHERE interview_id = $2`,
      [nextStatus, row.interview_id]
    );

    await pool.query("COMMIT");
  } catch (error) {
    await pool.query("ROLLBACK");
    throw error;
  }

  const verb =
    row.action === "accept"
      ? "accepted the interview invitation"
      : "requested to reschedule the interview";

  const outcomeKey =
    row.action === "accept"
      ? "candidate_interview_accepted"
      : "candidate_reschedule_requested";

  await notifyRecruiterCandidateResponse(
    pool,
    row.interview_id,
    outcomeKey,
    `The candidate ${verb}.`
  );

  return {
    success: true,
    message:
      row.action === "accept"
        ? "Thank you. Your acceptance has been recorded."
        : "Thank you. Your reschedule request has been sent to the recruiter.",
    data: {
      interview_id: row.interview_id,
      action: row.action,
      candidate_response_status: nextStatus
    }
  };
}

module.exports = {
  RESPONSE,
  afterInterviewScheduled,
  afterInterviewRescheduled,
  previewInvitation,
  confirmInvitation,
  sendCandidateInvitationEmail,
  ensureInvitationColumns
};