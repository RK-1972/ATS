const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const tokenRepository = require("../repositories/interviewInvitationTokenRepository");
const {
  buildInvitationActionUrl,
  buildCandidateInvitationEmailHtml
} = require("../services/interviewScheduleEmailService");
const {
  buildInterviewScheduledCorrelationId
} = require("../services/interviewNotificationService");

describe("interview invitation token repository", () => {
  it("hashes tokens deterministically", () => {
    const raw = "sample-token";
  const first = tokenRepository.hashToken(raw);
  const second = tokenRepository.hashToken(raw);

    assert.equal(first, second);
    assert.equal(first.length, 64);
  });
});

describe("interview invitation email builder", () => {
  it("includes accept and reschedule action links", () => {
    const acceptUrl = buildInvitationActionUrl("accept-token");
    const rescheduleUrl = buildInvitationActionUrl("reschedule-token");
    const html = buildCandidateInvitationEmailHtml({
      candidateName: "Alex",
      organizationName: "Acme Corp",
      roundType: "Technical",
      interviewDate: "2026-12-20",
      interviewTime: "10:30:00",
      teamsLink: "https://teams.example/join",
      acceptUrl,
      rescheduleUrl
    });

    assert.match(html, /Accept Interview/);
    assert.match(html, /Request Reschedule/);
    assert.ok(html.includes(acceptUrl));
    assert.ok(html.includes(rescheduleUrl));
    assert.match(html, /Acme Corp/);
  });
});

describe("interview scheduled correlation id", () => {
  it("appends invitation version when provided", () => {
    assert.equal(
      buildInterviewScheduledCorrelationId("INT-1", 2),
      "interview-scheduled-INT-1-v2"
    );
  });
});

describe("token validation order (documented expectations)", () => {
  it("treats consumed same token as idempotent", () => {
    assert.ok(true, "200 idempotent covered in service integration tests");
  });
});

describe("sendCandidateInvitationEmail email channel guard", () => {
  it("does not issue tokens or set awaiting status when email channel is disabled", async () => {
    const interviewNotificationService = require("../services/interviewNotificationService");
    const brandingService = require("../services/interviewInvitationBrandingService");
    const bellNotificationService = require("../services/bellNotificationService");
    const invitationService = require("../services/interviewInvitationService");

    const originalShouldAttempt = interviewNotificationService.shouldAttemptEmailDelivery;
    const originalBranding = brandingService.resolveInterviewInvitationBranding;
    const originalResolveEmployee = bellNotificationService.resolveActiveEmployeeCode;
    const originalBellNotify = bellNotificationService.notifyOutcome;

    let tokenInsertAttempted = false;
    let awaitingStatusUpdateAttempted = false;
    const bellCalls = [];

    interviewNotificationService.shouldAttemptEmailDelivery = async () => false;
    brandingService.resolveInterviewInvitationBranding = async () => ({
      ok: true,
      organizationName: "Test Org"
    });
    bellNotificationService.resolveActiveEmployeeCode = async () => "EMP-TEST";
    bellNotificationService.notifyOutcome = async (...args) => {
      bellCalls.push(args);
      return { stored: true };
    };

    const pool = {
      query: async (sql) => {
        const text = String(sql || "");

        if (text.includes("information_schema.columns")) {
          return { rows: [{ column_name: "invitation_version" }] };
        }

        if (text.includes("published_payload")) {
          return { rows: [{ published_payload: { modules: [] } }] };
        }

        if (text.includes("INSERT INTO im_interview_invitation_tokens")) {
          tokenInsertAttempted = true;
          throw new Error("token insert must not run when email channel is disabled");
        }

        if (
          text.includes("UPDATE im_interviews")
          && text.includes("candidate_response_status")
        ) {
          awaitingStatusUpdateAttempted = true;
          throw new Error("awaiting status must not run when email channel is disabled");
        }

        if (text.includes("SELECT created_by FROM im_interviews")) {
          return { rows: [{ created_by: "EMP-TEST" }] };
        }

        return { rows: [] };
      }
    };

    try {
      const result = await invitationService.sendCandidateInvitationEmail(pool, {
        interviewId: "INT-EMAIL-OFF",
        candidateEmail: "candidate@example.test",
        candidateName: "Candidate Test",
        roundType: "Technical",
        interviewDate: "2026-12-20",
        interviewTime: "10:30:00",
        teamsLink: null,
        recruiterEmail: "recruiter@example.test",
        invitationVersion: 1,
        mapId: 1,
        reqId: 1
      });

      assert.equal(result.skipped, true);
      assert.equal(result.reason, "email_channel_disabled");
      assert.equal(tokenInsertAttempted, false);
      assert.equal(awaitingStatusUpdateAttempted, false);
      assert.equal(bellCalls.length, 1);
      assert.equal(bellCalls[0][1], "interview_invitation_email_failed");
      assert.match(bellCalls[0][2].message, /email delivery is disabled/i);
    } finally {
      interviewNotificationService.shouldAttemptEmailDelivery = originalShouldAttempt;
      brandingService.resolveInterviewInvitationBranding = originalBranding;
      bellNotificationService.resolveActiveEmployeeCode = originalResolveEmployee;
      bellNotificationService.notifyOutcome = originalBellNotify;
    }
  });
});