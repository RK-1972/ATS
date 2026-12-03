const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const graphPath = require.resolve("../services/graphEmailAdapter");

function loadCalendarService() {
  return require("../services/interviewGraphCalendarService");
}

function organizerColumnPool({ supported = true } = {}) {
  return {
    query: async (sql, params) => {
      if (String(sql).includes("information_schema.columns")) {
        return {
          rows: supported ? [{ column_name: params[0] }] : []
        };
      }
      if (String(sql).includes("teams_calendar_organizer_email")) {
        return { rows: [] };
      }
      return { rows: [] };
    }
  };
}

describe("interview Graph calendar service", () => {
  const priorGraphCache = require.cache[graphPath];

  afterEach(() => {
    const calendarPath = require.resolve("../services/interviewGraphCalendarService");
    const svc = require.cache[calendarPath]?.exports;
    if (svc?.resetHttpClientForTests) {
      svc.resetHttpClientForTests();
    }
    delete require.cache[calendarPath];
    if (priorGraphCache) {
      require.cache[graphPath] = priorGraphCache;
    } else {
      delete require.cache[graphPath];
    }
  });

  function stubGraphToken() {
    require.cache[graphPath] = {
      id: graphPath,
      filename: graphPath,
      loaded: true,
      exports: {
        getGraphToken: async () => "test-token",
        sendTransactionalEmail: async () => {}
      }
    };
  }

  it("persists organizer mailbox when migration column is present", async () => {
    stubGraphToken();
    const { persistCalendarOrganizerMailbox } = loadCalendarService();
    let updateSql;
    let updateParams;

    const pool = {
      query: async (sql, params) => {
        if (String(sql).includes("information_schema.columns")) {
          return { rows: [{ column_name: "teams_calendar_organizer_email" }] };
        }
        if (String(sql).includes("UPDATE im_interviews")) {
          updateSql = sql;
          updateParams = params;
        }
        return { rows: [] };
      }
    };

    const result = await persistCalendarOrganizerMailbox(
      pool,
      "INT-ORG",
      "scheduler@example.com"
    );

    assert.equal(result.persisted, true);
    assert.match(String(updateSql), /teams_calendar_organizer_email/);
    assert.deepEqual(updateParams, ["scheduler@example.com", "INT-ORG"]);
  });

  it("PATCHes only the persisted organizer mailbox and event id", async () => {
    stubGraphToken();
    const {
      patchInterviewCalendarEvent,
      setHttpClientForTests
    } = loadCalendarService();
    const calls = [];

    setHttpClientForTests({
      patch: async (url, body) => {
        calls.push({ url, body });
        return { data: { id: "evt-1" } };
      }
    });

    const result = await patchInterviewCalendarEvent({
      interviewId: "INT-1",
      interviewDate: "2026-12-11",
      interviewTime: "09:00:00",
      teamsEventId: "evt-1",
      teamsCalendarOrganizer: "original-organizer@example.com",
      organizerColumnSupported: true
    });

    assert.equal(result.ok, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /users\/original-organizer%40example\.com\/events\/evt-1/);
    assert.deepEqual(Object.keys(calls[0].body).sort(), ["end", "start"]);
    assert.equal(result.organizerMailbox, "original-organizer@example.com");
  });

  it("does not PATCH using the acting recruiter when only organizer differs", async () => {
    stubGraphToken();
    const {
      patchInterviewCalendarEvent,
      setHttpClientForTests
    } = loadCalendarService();
    const mailboxes = [];

    setHttpClientForTests({
      patch: async (url) => {
        const match = url.match(/users\/([^/]+)\/events\//);
        mailboxes.push(decodeURIComponent(match[1]));
        return { data: { id: "evt-2" } };
      }
    });

    await patchInterviewCalendarEvent({
      interviewId: "INT-2",
      interviewDate: "2026-12-12",
      interviewTime: "10:00:00",
      teamsEventId: "evt-2",
      teamsCalendarOrganizer: "first-scheduler@example.com",
      organizerColumnSupported: true
    });

    assert.deepEqual(mailboxes, ["first-scheduler@example.com"]);
  });

  it("skips PATCH when organizer mailbox is not recorded", async () => {
    stubGraphToken();
    const { patchInterviewCalendarEvent } = loadCalendarService();

    const result = await patchInterviewCalendarEvent({
      interviewId: "INT-3",
      interviewDate: "2026-12-13",
      interviewTime: "11:00:00",
      teamsEventId: "evt-3",
      teamsCalendarOrganizer: "",
      organizerColumnSupported: true
    });

    assert.equal(result.skipped, true);
    assert.equal(result.reason, "missing_organizer_mailbox");
    assert.equal(result.retryable, true);
  });

  it("DELETE targets only the persisted organizer mailbox", async () => {
    stubGraphToken();
    const {
      cancelInterviewCalendarEvent,
      setHttpClientForTests
    } = loadCalendarService();
    const deletes = [];

    setHttpClientForTests({
      delete: async (url) => {
        deletes.push(url);
        return { status: 204 };
      }
    });

    const result = await cancelInterviewCalendarEvent({
      interviewId: "INT-4",
      teamsEventId: "evt-4",
      teamsCalendarOrganizer: "owner@example.com",
      organizerColumnSupported: true
    });

    assert.equal(result.ok, true);
    assert.match(deletes[0], /users\/owner%40example\.com\/events\/evt-4/);
  });

  it("returns structured Graph failure for reschedule without throwing", async () => {
    stubGraphToken();
    const {
      syncCalendarAfterReschedule,
      setHttpClientForTests
    } = loadCalendarService();

    setHttpClientForTests({
      patch: async () => {
        throw Object.assign(new Error("Graph unavailable"), { response: { status: 503 } });
      }
    });

    const result = await syncCalendarAfterReschedule(organizerColumnPool(), {
      interviewId: "INT-5",
      interviewDate: "2026-12-14",
      interviewTime: "12:00:00",
      teamsEventId: "evt-5",
      teamsCalendarOrganizer: "owner@example.com"
    });

    assert.equal(result.ok, false);
    assert.equal(result.action, "patch_error");
    assert.equal(result.retryable, true);
    assert.match(result.userMessage, /calendar synchronisation failed/i);
  });

  it("returns structured Graph failure for cancellation without throwing", async () => {
    stubGraphToken();
    const {
      syncCalendarAfterCancel,
      setHttpClientForTests
    } = loadCalendarService();

    setHttpClientForTests({
      delete: async () => {
        throw Object.assign(new Error("Graph unavailable"), { response: { status: 503 } });
      }
    });

    const result = await syncCalendarAfterCancel(organizerColumnPool(), {
      interviewId: "INT-6",
      teamsEventId: "evt-6",
      teamsCalendarOrganizer: "owner@example.com"
    });

    assert.equal(result.ok, false);
    assert.equal(result.action, "delete_error");
    assert.equal(result.retryable, true);
  });

  it("treats repeat cancel as idempotent when Graph returns 404", async () => {
    stubGraphToken();
    const {
      cancelInterviewCalendarEvent,
      setHttpClientForTests
    } = loadCalendarService();

    setHttpClientForTests({
      delete: async () => {
        const error = new Error("Not found");
        error.response = { status: 404 };
        throw error;
      }
    });

    const result = await cancelInterviewCalendarEvent({
      interviewId: "INT-7",
      teamsEventId: "evt-gone",
      teamsCalendarOrganizer: "owner@example.com",
      organizerColumnSupported: true
    });

    assert.equal(result.ok, true);
    assert.equal(result.idempotent, true);
  });

  it("documents Teams continuity: PATCH body excludes onlineMeeting fields", async () => {
    stubGraphToken();
    const {
      patchInterviewCalendarEvent,
      setHttpClientForTests
    } = loadCalendarService();
    let body;

    setHttpClientForTests({
      patch: async (_url, patchBody) => {
        body = patchBody;
        return { data: { id: "evt-8" } };
      }
    });

    await patchInterviewCalendarEvent({
      interviewId: "INT-8",
      interviewDate: "2026-12-15",
      interviewTime: "15:00:00",
      teamsEventId: "evt-8",
      teamsCalendarOrganizer: "owner@example.com",
      organizerColumnSupported: true
    });

    assert.deepEqual(Object.keys(body).sort(), ["end", "start"]);
    assert.equal(Object.hasOwn(body, "isOnlineMeeting"), false);
    assert.equal(Object.hasOwn(body, "attendees"), false);
  });
});