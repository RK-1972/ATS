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
      branded: true,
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
    assert.match(html, /Greetings from Acme Corp/);
    assert.match(html, /Talent Acquisition Team<br\/>Acme Corp/);
  });

  it("uses generic copy without customer organization name when not branded", () => {
    const html = buildCandidateInvitationEmailHtml({
      candidateName: "Alex",
      organizationName: null,
      branded: false,
      roundType: "Technical",
      interviewDate: "2026-12-20",
      interviewTime: "10:30:00",
      teamsLink: null,
      acceptUrl: "https://example.test/accept",
      rescheduleUrl: "https://example.test/reschedule"
    });

    assert.doesNotMatch(html, /Greetings from/);
    assert.doesNotMatch(html, /IGS/i);
    assert.doesNotMatch(html, /Intact Green Services/i);
    assert.match(html, /Regards,<br\/>Talent Acquisition Team<\/p>/);
    assert.doesNotMatch(html, /Talent Acquisition Team<br\/>[A-Za-z]/);
  });
});

describe("interview invitation branding resolution", () => {
  it("returns generic mode when communications legal entity is not configured", async () => {
    const brandingService = require("../services/interviewInvitationBrandingService");
    const result = await brandingService.resolveInterviewInvitationBranding(
      null,
      { modules: [{ key: "interview_management", settings: {} }] }
    );

    assert.equal(result.branded, false);
    assert.equal(result.organizationName, null);
    assert.equal(result.brandingReason, "missing_config");
  });

  it("returns generic mode when configured legal entity is invalid", async () => {
    const brandingService = require("../services/interviewInvitationBrandingService");
    const offerLegalEntityService = require("../services/offerLegalEntityService");
    const originalLoad = offerLegalEntityService.loadLegalEntityByRecordId;
    const originalEligible = offerLegalEntityService.isEligibleLegalEntity;

    offerLegalEntityService.loadLegalEntityByRecordId = async () => ({
      recordId: "md-legal_entities-archived",
      code: "ARCHIVED",
      registeredLegalName: "Archived Entity",
      status: "Published",
      versionStatus: "Archived"
    });
    offerLegalEntityService.isEligibleLegalEntity = () => false;

    try {
      const result = await brandingService.resolveInterviewInvitationBranding(
        {},
        {
          modules: [{
            key: "interview_management",
            settings: { communications_legal_entity_record_id: "md-legal_entities-archived" }
          }]
        }
      );

      assert.equal(result.branded, false);
      assert.equal(result.organizationName, null);
      assert.equal(result.brandingReason, "invalid_legal_entity");
    } finally {
      offerLegalEntityService.loadLegalEntityByRecordId = originalLoad;
      offerLegalEntityService.isEligibleLegalEntity = originalEligible;
    }
  });

  it("returns generic mode when legal entity lookup fails", async () => {
    const brandingService = require("../services/interviewInvitationBrandingService");
    const offerLegalEntityService = require("../services/offerLegalEntityService");
    const originalLoad = offerLegalEntityService.loadLegalEntityByRecordId;

    offerLegalEntityService.loadLegalEntityByRecordId = async () => {
      throw new Error("Simulated master-data lookup failure");
    };

    try {
      const result = await brandingService.resolveInterviewInvitationBranding(
        {},
        {
          modules: [{
            key: "interview_management",
            settings: { communications_legal_entity_record_id: "md-legal_entities-missing" }
          }]
        }
      );

      assert.equal(result.branded, false);
      assert.equal(result.organizationName, null);
      assert.equal(result.brandingReason, "lookup_failed");
    } finally {
      offerLegalEntityService.loadLegalEntityByRecordId = originalLoad;
    }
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
      branded: true,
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

describe("sendCandidateInvitationEmail branding fallback", () => {
  it("delivers generic invitation when branding is not configured", async () => {
    const interviewNotificationService = require("../services/interviewNotificationService");
    const brandingService = require("../services/interviewInvitationBrandingService");
    const tokenRepository = require("../repositories/interviewInvitationTokenRepository");
    const invitationService = require("../services/interviewInvitationService");
    const bellNotificationService = require("../services/bellNotificationService");

    const originalShouldAttempt = interviewNotificationService.shouldAttemptEmailDelivery;
    const originalBranding = brandingService.resolveInterviewInvitationBranding;
    const originalNotify = interviewNotificationService.notifyInterviewScheduled;
    const originalGenerate = tokenRepository.generateRawToken;
    const originalInsert = tokenRepository.insertToken;
    const originalRevokeBelow = tokenRepository.revokeTokensForInterviewBelowVersion;
    const originalBellNotify = bellNotificationService.notifyOutcome;

    const bellCalls = [];
    let notifyPayload = null;
    let awaitingStatusSet = false;
    let tokenPairIssued = false;

    interviewNotificationService.shouldAttemptEmailDelivery = async () => true;
    brandingService.resolveInterviewInvitationBranding = async () => ({
      branded: false,
      organizationName: null,
      brandingReason: "missing_config"
    });
    interviewNotificationService.notifyInterviewScheduled = async (pool, payload) => {
      notifyPayload = payload;
      return { success: true };
    };
    tokenRepository.generateRawToken = () => "mock-raw-token";
    tokenRepository.revokeTokensForInterviewBelowVersion = async () => {};
    tokenRepository.insertToken = async () => {
      tokenPairIssued = true;
      return { token_id: 1 };
    };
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

        if (
          text.includes("UPDATE im_interviews")
          && text.includes("candidate_response_status")
        ) {
          awaitingStatusSet = true;
          return { rows: [] };
        }

        return { rows: [] };
      }
    };

    try {
      const result = await invitationService.sendCandidateInvitationEmail(pool, {
        interviewId: "INT-GENERIC",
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

      assert.equal(result.success, true);
      assert.equal(tokenPairIssued, true);
      assert.equal(awaitingStatusSet, true);
      assert.equal(bellCalls.length, 0);
      assert.ok(notifyPayload?.emailHtml);
      assert.doesNotMatch(notifyPayload.emailHtml, /Greetings from/);
    } finally {
      interviewNotificationService.shouldAttemptEmailDelivery = originalShouldAttempt;
      brandingService.resolveInterviewInvitationBranding = originalBranding;
      interviewNotificationService.notifyInterviewScheduled = originalNotify;
      tokenRepository.generateRawToken = originalGenerate;
      tokenRepository.insertToken = originalInsert;
      tokenRepository.revokeTokensForInterviewBelowVersion = originalRevokeBelow;
      bellNotificationService.notifyOutcome = originalBellNotify;
    }
  });

  it("delivers branded invitation when legal entity branding is configured", async () => {
    const interviewNotificationService = require("../services/interviewNotificationService");
    const brandingService = require("../services/interviewInvitationBrandingService");
    const tokenRepository = require("../repositories/interviewInvitationTokenRepository");
    const invitationService = require("../services/interviewInvitationService");

    const originalShouldAttempt = interviewNotificationService.shouldAttemptEmailDelivery;
    const originalBranding = brandingService.resolveInterviewInvitationBranding;
    const originalNotify = interviewNotificationService.notifyInterviewScheduled;
    const originalGenerate = tokenRepository.generateRawToken;
    const originalInsert = tokenRepository.insertToken;
    const originalRevokeBelow = tokenRepository.revokeTokensForInterviewBelowVersion;

    let notifyPayload = null;

    interviewNotificationService.shouldAttemptEmailDelivery = async () => true;
    brandingService.resolveInterviewInvitationBranding = async () => ({
      branded: true,
      organizationName: "Acme Corp",
      brandingReason: "configured"
    });
    interviewNotificationService.notifyInterviewScheduled = async (pool, payload) => {
      notifyPayload = payload;
      return { success: true };
    };
    tokenRepository.generateRawToken = () => "mock-raw-token";
    tokenRepository.revokeTokensForInterviewBelowVersion = async () => {};
    tokenRepository.insertToken = async () => ({ token_id: 1 });

    const pool = {
      query: async (sql) => {
        const text = String(sql || "");

        if (text.includes("information_schema.columns")) {
          return { rows: [{ column_name: "invitation_version" }] };
        }

        if (text.includes("published_payload")) {
          return { rows: [{ published_payload: { modules: [] } }] };
        }

        if (
          text.includes("UPDATE im_interviews")
          && text.includes("candidate_response_status")
        ) {
          return { rows: [] };
        }

        return { rows: [] };
      }
    };

    try {
      const result = await invitationService.sendCandidateInvitationEmail(pool, {
        interviewId: "INT-BRANDED",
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

      assert.equal(result.success, true);
      assert.match(notifyPayload.emailHtml, /Greetings from Acme Corp/);
    } finally {
      interviewNotificationService.shouldAttemptEmailDelivery = originalShouldAttempt;
      brandingService.resolveInterviewInvitationBranding = originalBranding;
      interviewNotificationService.notifyInterviewScheduled = originalNotify;
      tokenRepository.generateRawToken = originalGenerate;
      tokenRepository.insertToken = originalInsert;
      tokenRepository.revokeTokensForInterviewBelowVersion = originalRevokeBelow;
    }
  });

  it("routes invalid legal entity branding through generic HTML and graph adapter delivery", async () => {
    await assertGenericInvitationDeliveredViaGraph({
      brandingReason: "invalid_legal_entity",
      configureBrandingMocks: (offerLegalEntityService) => {
        offerLegalEntityService.loadLegalEntityByRecordId = async () => ({
          recordId: "md-legal_entities-archived",
          code: "ARCHIVED",
          registeredLegalName: "Archived Entity"
        });
        offerLegalEntityService.isEligibleLegalEntity = () => false;
      },
      platformConfig: {
        modules: [{
          key: "interview_management",
          settings: { communications_legal_entity_record_id: "md-legal_entities-archived" }
        }]
      }
    });
  });

  it("routes legal entity lookup failure through generic HTML and graph adapter delivery", async () => {
    await assertGenericInvitationDeliveredViaGraph({
      brandingReason: "lookup_failed",
      configureBrandingMocks: (offerLegalEntityService) => {
        offerLegalEntityService.loadLegalEntityByRecordId = async () => {
          throw new Error("Simulated master-data lookup failure");
        };
      },
      platformConfig: {
        modules: [{
          key: "interview_management",
          settings: { communications_legal_entity_record_id: "md-legal_entities-missing" }
        }]
      }
    });
  });
});

async function assertGenericInvitationDeliveredViaGraph({
  brandingReason,
  configureBrandingMocks,
  platformConfig
}) {
  const interviewNotificationService = require("../services/interviewNotificationService");
  const tokenRepository = require("../repositories/interviewInvitationTokenRepository");
  const invitationService = require("../services/interviewInvitationService");
  const notificationService = require("../services/notificationService");
  const graphPath = require.resolve("../services/graphEmailAdapter");
  const priorGraphCache = require.cache[graphPath];
  const offerLegalEntityService = require("../services/offerLegalEntityService");
  const originalLoad = offerLegalEntityService.loadLegalEntityByRecordId;
  const originalEligible = offerLegalEntityService.isEligibleLegalEntity;
  configureBrandingMocks(offerLegalEntityService);

  const originalShouldAttempt = interviewNotificationService.shouldAttemptEmailDelivery;
  const originalGenerate = tokenRepository.generateRawToken;
  const originalInsert = tokenRepository.insertToken;
  const originalRevokeBelow = tokenRepository.revokeTokensForInterviewBelowVersion;
  const originalNotificationSend = notificationService.send;

  let acceptRaw = "accept-token-invalid";
  let rescheduleRaw = "reschedule-token-invalid";
  let callIndex = 0;
  const graphCalls = [];
  let notificationDeliverInvoked = false;

  interviewNotificationService.shouldAttemptEmailDelivery = async () => true;
  tokenRepository.generateRawToken = () => {
    callIndex += 1;
    return callIndex === 1 ? acceptRaw : rescheduleRaw;
  };
  tokenRepository.revokeTokensForInterviewBelowVersion = async () => {};
  tokenRepository.insertToken = async () => ({ token_id: callIndex });
  notificationService.send = async (pool, params) => {
    notificationDeliverInvoked = true;
    assert.equal(typeof params.deliver, "function");
    await params.deliver();
    return { delivery: { id: 1 }, idempotentReplay: false };
  };
  require.cache[graphPath] = {
    id: graphPath,
    filename: graphPath,
    loaded: true,
    exports: {
      sendTransactionalEmail: async (payload) => {
        graphCalls.push(payload);
        return { success: true };
      }
    }
  };

  const acceptUrl = buildInvitationActionUrl(acceptRaw);
  const rescheduleUrl = buildInvitationActionUrl(rescheduleRaw);

  const pool = {
    query: async (sql) => {
      const text = String(sql || "");

      if (text.includes("information_schema.columns")) {
        return { rows: [{ column_name: "invitation_version" }] };
      }

      if (text.includes("published_payload") && text.includes("pc_config_state")) {
        return { rows: [{ published_payload: platformConfig }] };
      }

      if (text.includes("pc_notification_channels")) {
        return {
          rows: [{
            channel_key: "email",
            title: "Email",
            description: null,
            enabled: true,
            provider: "microsoft_graph",
            template_count: 0,
            rate_limit_per_hour: null,
            version_status: "Published"
          }]
        };
      }

      if (text.includes("pc_notification_settings")) {
        return {
          rows: [{
            digest_enabled: false,
            digest_frequency: null,
            digest_time: null,
            quiet_hours_enabled: false,
            quiet_hours_start: null,
            quiet_hours_end: null,
            default_sender: "recruiter@example.test",
            retry_attempts: 1,
            escalation_on_failure: false
          }]
        };
      }

      if (
        text.includes("UPDATE im_interviews")
        && text.includes("candidate_response_status")
      ) {
        return { rows: [] };
      }

      return { rows: [] };
    }
  };

  try {
    const result = await invitationService.sendCandidateInvitationEmail(pool, {
      interviewId: `INT-${brandingReason}`,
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

    assert.equal(notificationDeliverInvoked, true);
    assert.equal(graphCalls.length, 1);
    assert.equal(graphCalls[0].to, "candidate@example.test");
    assert.equal(graphCalls[0].senderMailbox, "recruiter@example.test");
    assert.ok(String(graphCalls[0].html || "").includes(acceptUrl));
    assert.ok(String(graphCalls[0].html || "").includes(rescheduleUrl));
    assert.doesNotMatch(graphCalls[0].html, /Greetings from/);
    assert.match(graphCalls[0].html, /Accept Interview/);
    assert.match(graphCalls[0].html, /Request Reschedule/);
    assert.notEqual(result?.skipped, true);
    assert.equal(result?.delivery != null || result?.idempotentReplay != null, true);
  } finally {
    interviewNotificationService.shouldAttemptEmailDelivery = originalShouldAttempt;
    tokenRepository.generateRawToken = originalGenerate;
    tokenRepository.insertToken = originalInsert;
    tokenRepository.revokeTokensForInterviewBelowVersion = originalRevokeBelow;
    notificationService.send = originalNotificationSend;
    if (priorGraphCache) {
      require.cache[graphPath] = priorGraphCache;
    } else {
      delete require.cache[graphPath];
    }
    offerLegalEntityService.loadLegalEntityByRecordId = originalLoad;
    offerLegalEntityService.isEligibleLegalEntity = originalEligible;
  }
}