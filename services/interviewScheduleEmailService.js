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
  branded,
  roundType,
  interviewDate,
  interviewTime,
  teamsLink,
  acceptUrl,
  rescheduleUrl
}) {
  const dateLabel = formatInterviewDateLabel(interviewDate);
  const timeLabel = formatInterviewTimeLabel(interviewTime);
  const useBranded =
    branded === true
    && String(organizationName || "").trim().length > 0;
  const org = String(organizationName || "").trim();
  const greeting = useBranded
    ? `<p>Greetings from ${org}.</p>`
    : "";
  const intro = useBranded
    ? `
    <p>
      Thank you for your interest in the opportunity with us.
      Your interview has been scheduled as per the details below.
    </p>`
    : `
    <p>
      Thank you for your interest in this opportunity.
      Your interview has been scheduled as detailed below.
    </p>`;
  const signature = useBranded
    ? `<p>Regards,<br/>Talent Acquisition Team<br/>${org}</p>`
    : `<p>Regards,<br/>Talent Acquisition Team</p>`;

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
    ${greeting}
    ${intro}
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
    ${signature}
  `;
}

module.exports = {
  buildInvitationActionUrl,
  buildCandidateInvitationEmailHtml
};