"use strict";

const {
  formatInterviewDateLabel,
  formatInterviewTimeLabel
} = require("./interviewNotificationService");

function buildInvitationActionUrl(rawToken) {
  const base = String(process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/$/, "");
  return `${base}/interview-invitation/${encodeURIComponent(rawToken)}`;
}

function buildCandidateInvitationEmailHtml({
  candidateName,
  organizationName,
  roundType,
  interviewDate,
  interviewTime,
  teamsLink,
  acceptUrl,
  rescheduleUrl
}) {
  const dateLabel = formatInterviewDateLabel(interviewDate);
  const timeLabel = formatInterviewTimeLabel(interviewTime);
  const org = organizationName || "OPTALYNX";

  const teamsSection = teamsLink
    ? `
      <h3>Join Interview</h3>
      <p>Please use the following link to join at the scheduled time:</p>
      <p><a href="${teamsLink}">Click Here to Join the Interview</a></p>
      <p>We recommend joining at least <b>10 minutes before</b> the scheduled time.</p>
    `
    : "";

  return `
    <p>Dear ${candidateName || "Candidate"},</p>
    <p>Greetings from ${org}.</p>
    <p>
      Thank you for your interest in the opportunity with us.
      Your interview has been scheduled as per the details below.
    </p>
    <h3>Interview Details</h3>
    <table border="1" cellpadding="8" cellspacing="0" style="border-collapse: collapse;">
      <tr><td><b>Interview Round</b></td><td>${roundType || ""}</td></tr>
      <tr><td><b>Date</b></td><td>${dateLabel}</td></tr>
      <tr><td><b>Time</b></td><td>${timeLabel}</td></tr>
    </table>
  ${teamsSection}
    <h3>Please confirm your availability</h3>
    <p>
      <a href="${acceptUrl}" style="display:inline-block;padding:10px 16px;margin-right:8px;background:#1f3b63;color:#fff;text-decoration:none;border-radius:6px;">
        Accept Interview
      </a>
      <a href="${rescheduleUrl}" style="display:inline-block;padding:10px 16px;background:#f39c12;color:#fff;text-decoration:none;border-radius:6px;">
        Request Reschedule
      </a>
    </p>
    <p>If you are unable to use the buttons, copy these links into your browser:</p>
    <p>Accept: ${acceptUrl}</p>
    <p>Request reschedule: ${rescheduleUrl}</p>
    <p>We wish you all the very best for your interview.</p>
    <p>Regards,<br/>Talent Acquisition Team<br/>${org}</p>
  `;
}

module.exports = {
  buildInvitationActionUrl,
  buildCandidateInvitationEmailHtml
};