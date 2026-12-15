import test from "node:test";
import assert from "node:assert/strict";
import { appendSample, extractChatGptAccountId, findOrganizationId, findOrganizationIds, hasLiveUsage, hasReading, isClaudeLimitReached, migrateCodexWindows, parseClaudeCredits, parseClaudeUsage, parseCodexUsage, projectUsage, removeMeasurement } from "../lib/usage.js";

test("parses Claude session and weekly utilization", () => {
  const result = parseClaudeUsage({
    five_hour: { utilization: 42, resets_at: "2026-07-15T16:00:00Z" },
    seven_day: { utilization: 0.73 },
    seven_day_fable: { utilization: 0, resets_at: "2026-07-24T06:00:00Z" }
  });
  assert.equal(result.session.used, 42); assert.equal(result.weekly.used, 73); assert.equal(result.fable.used, 0);
  assert.equal(result.fable.resetsAt, Date.parse("2026-07-24T06:00:00Z"));
});

test("reads an integer 1 as 1%, not a full fraction", () => {
  const result = parseClaudeUsage({ five_hour: { utilization: 1 }, seven_day: { utilization: 2 } });
  assert.equal(result.session.used, 1);
  assert.equal(result.weekly.used, 2);
});

test("still rescales a genuine sub-1 fraction", () => {
  const result = parseClaudeUsage({ five_hour: { utilization: 0.42 } });
  assert.equal(result.session.used, 42);
});

test("finds a nested Claude Fable limit", () => {
  const result = parseClaudeUsage({ five_hour: { utilization: 12 }, model_limits: [{ name: "Fable", utilization: 0.25 }] });
  assert.equal(result.fable.used, 25);
});

test("finds the Fable limit inside the scoped limits array", () => {
  const result = parseClaudeUsage({
    five_hour: { utilization: 18, resets_at: "2026-07-20T12:20:00Z" },
    seven_day: { utilization: 27, resets_at: "2026-07-24T04:00:00Z" },
    seven_day_fable: null,
    limits: [
      { kind: "session", group: "session", percent: 18, resets_at: "2026-07-20T12:20:00Z" },
      { kind: "weekly_all", group: "weekly", percent: 27, resets_at: "2026-07-24T04:00:00Z" },
      { kind: "weekly_scoped", group: "weekly", percent: 2, resets_at: "2026-07-24T04:00:00Z", scope: { model: { id: null, display_name: "Fable" } } }
    ]
  });
  assert.equal(result.session.used, 18);
  assert.equal(result.weekly.used, 27);
  assert.equal(result.fable.used, 2);
  assert.equal(result.fable.resetsAt, Date.parse("2026-07-24T04:00:00Z"));
});

test("parses Codex rate-limit windows", () => {
  const result = parseCodexUsage({ rate_limit: { primary_window: { used_percent: 18 }, secondary_window: { used_percent: 64 } } });
  assert.equal(result.session.used, 18); assert.equal(result.weekly.used, 64);
});

test("names ChatGPT when its usage response is unrecognisable", () => {
  assert.throws(() => parseCodexUsage({ rate_limit: {} }), /The ChatGPT usage format is not recognized/);
});

test("keeps a missing Codex weekly limit empty", () => {
  const result = parseCodexUsage({ rate_limit: { primary_window: { used_percent: 18 } } });
  assert.equal(result.session.used, 18); assert.equal(result.weekly.used, null);
});

test("parses Codex multi-limit payloads", () => {
  const result = parseCodexUsage({ rate_limits: [{ limit_id: "other" }, { limit_id: "codex", primary: { used_percent: 21 }, secondary: { used_percent: 47 } }] });
  assert.equal(result.session.used, 21); assert.equal(result.weekly.used, 47);
});

test("reads a weekly-only Codex payload as weekly, not as a 5-hour window", () => {
  const result = parseCodexUsage({
    rate_limit: {
      primary_window: { used_percent: 2, limit_window_seconds: 604800, reset_at: 1785936346 },
      secondary_window: null
    }
  });
  assert.equal(result.session.used, null);
  assert.equal(result.weekly.used, 2);
  assert.equal(result.weekly.resetsAt, 1785936346 * 1000);
});

test("classifies Codex windows by declared length regardless of position", () => {
  const result = parseCodexUsage({
    rate_limit: {
      primary_window: { used_percent: 55, limit_window_seconds: 604800 },
      secondary_window: { used_percent: 9, limit_window_seconds: 18000 }
    }
  });
  assert.equal(result.session.used, 9); assert.equal(result.weekly.used, 55);
});

test("moves stored Codex weekly readings out of the 5-hour metric", () => {
  const timestamp = Date.parse("2026-07-30T12:00:00Z");
  const weeklyReset = timestamp + 5 * 24 * 60 * 60 * 1000;
  const sessionReset = timestamp + 3 * 60 * 60 * 1000;
  const history = [
    { timestamp, codex: { session: { used: 40, resetsAt: weeklyReset } } },
    { timestamp, codex: { session: { used: 12, resetsAt: sessionReset } } }
  ];
  const result = migrateCodexWindows(history);
  assert.equal(result[0].codex.weekly.used, 40);
  assert.equal(result[0].codex.weekly.resetsAt, weeklyReset);
  assert.equal(result[0].codex.session.used, null);
  assert.deepEqual(result[1], history[1]);
});

test("migrates weekly samples taken in the final hours before their reset", () => {
  const weeklyReset = Date.parse("2026-08-05T13:25:00Z");
  const history = [
    { timestamp: weeklyReset - 5 * 24 * 60 * 60 * 1000, codex: { session: { used: 10, resetsAt: weeklyReset } } },
    { timestamp: weeklyReset - 3 * 60 * 60 * 1000, codex: { session: { used: 44, resetsAt: weeklyReset } } }
  ];
  const result = migrateCodexWindows(history);
  assert.equal(result[0].codex.weekly.used, 10);
  assert.equal(result[1].codex.weekly.used, 44, "the sample three hours before reset belongs to the same weekly window");
  assert.equal(result[1].codex.session.used, null);
});

test("uses an already-correct weekly sample to place legacy ones from the same window", () => {
  const weeklyReset = Date.parse("2026-08-05T13:25:00Z");
  const history = [
    { timestamp: weeklyReset - 6 * 60 * 60 * 1000, codex: { session: { used: 51, resetsAt: weeklyReset } } },
    { timestamp: weeklyReset - 1 * 60 * 60 * 1000, codex: { weekly: { used: 53, resetsAt: weeklyReset } } }
  ];
  const result = migrateCodexWindows(history);
  assert.equal(result[0].codex.weekly.used, 51, "no legacy sample is far enough from the reset to self-identify");
  assert.equal(result[0].codex.session.used, null);
});

test("swaps stored Codex metrics when both contradict their labels", () => {
  const timestamp = Date.parse("2026-07-30T12:00:00Z");
  const history = [{
    timestamp,
    codex: {
      session: { used: 60, resetsAt: timestamp + 5 * 24 * 60 * 60 * 1000 },
      weekly: { used: 15, resetsAt: timestamp + 2 * 60 * 60 * 1000 }
    }
  }];
  const result = migrateCodexWindows(history);
  assert.equal(result[0].codex.session.used, 15);
  assert.equal(result[0].codex.weekly.used, 60);
});

test("leaves a plausible two-window sample alone", () => {
  const timestamp = Date.parse("2026-07-30T12:00:00Z");
  const history = [{
    timestamp,
    codex: {
      session: { used: 15, resetsAt: timestamp + 2 * 60 * 60 * 1000 },
      weekly: { used: 60, resetsAt: timestamp + 5 * 24 * 60 * 60 * 1000 }
    }
  }];
  assert.equal(migrateCodexWindows(history), history);
});

test("leaves history untouched when no Codex reading needs relabelling", () => {
  const history = [{ timestamp: 1, codex: { session: { used: 12, resetsAt: 2 } } }, { timestamp: 3, claude: null }];
  assert.equal(migrateCodexWindows(history), history);
});

test("extracts the ChatGPT account ID from a session JWT", () => {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const accessToken = `${encode({ alg: "none" })}.${encode({ "https://api.openai.com/auth": { chatgpt_account_id: "account-123" } })}.signature`;
  assert.equal(extractChatGptAccountId({ accessToken }), "account-123");
});

test("finds an organization uuid in nested bootstrap data", () => {
  assert.equal(findOrganizationId({ account: { memberships: [{ organization: { uuid: "org-123" } }] } }), "org-123");
});

test("lists every candidate organization, chat-capable ones ahead of bare uuids", () => {
  const organizations = [
    { uuid: "org-personal", capabilities: ["chat", "claude_max"] },
    { uuid: "org-api-only", capabilities: ["api"] },
    { uuid: "org-team", capabilities: ["chat", "claude_team"] }
  ];
  assert.deepEqual(findOrganizationIds(organizations), ["org-personal", "org-team", "org-api-only"]);
});

test("caps the organization candidate list", () => {
  const organizations = Array.from({ length: 9 }, (_, index) => ({ uuid: `org-${index}` }));
  assert.equal(findOrganizationIds(organizations).length, 5);
});

test("treats all-zero limits without resets as no live usage", () => {
  const empty = parseClaudeUsage({ five_hour: { utilization: 0 }, seven_day: { utilization: 0 } });
  assert.equal(hasLiveUsage(empty), false);
  const used = parseClaudeUsage({ five_hour: { utilization: 0, resets_at: "2026-07-31T18:00:00Z" }, seven_day: { utilization: 0 } });
  assert.equal(hasLiveUsage(used), true);
  assert.equal(hasLiveUsage(parseClaudeUsage({ five_hour: { utilization: 12 } })), true);
});

test("counts a provider as read when any metric carries a number", () => {
  assert.equal(hasReading({ session: { used: 0, resetsAt: null }, weekly: { used: null } }), true);
  assert.equal(hasReading({ session: { used: null }, weekly: { used: null } }), false);
  assert.equal(hasReading(null), false);
});

test("retains ordered recent samples", () => {
  const now = Date.now(); const result = appendSample([{ timestamp: now - 1000 }], { timestamp: now }, now);
  assert.deepEqual(result.map((item) => item.timestamp), [now - 1000, now]);
});

test("removes only the selected measurement", () => {
  const history = [{
    timestamp: 123,
    claude: { session: { used: 20 }, weekly: { used: 40 } },
    codex: { session: { used: 60 } }
  }];
  const result = removeMeasurement(history, 123, "claude", "session");
  assert.equal(result[0].claude.session, undefined);
  assert.equal(result[0].claude.weekly.used, 40);
  assert.equal(result[0].codex.session.used, 60);
});

test("removes an empty sample after its last measurement is deleted", () => {
  const history = [{ timestamp: 123, claude: { session: { used: 20 } }, codex: null }];
  assert.deepEqual(removeMeasurement(history, 123, "claude", "session"), []);
});

test("projects an increasing trend to 100% when it happens before reset", () => {
  const hour = 60 * 60 * 1000;
  const now = Date.now();
  const resetsAt = now + 4 * hour;
  const history = [
    { timestamp: now - 2 * hour, claude: { session: { used: 20, resetsAt } } },
    { timestamp: now - hour, claude: { session: { used: 40, resetsAt } } },
    { timestamp: now, claude: { session: { used: 60, resetsAt } } }
  ];
  const projection = projectUsage(history, "claude", "session", now);
  assert.equal(Math.round((projection.targetTimestamp - now) / hour), 2);
  assert.equal(projection.targetValue, 100);
  assert.equal(projection.targetReason, "limit");
});

test("stops a forecast at the next reset when exhaustion comes later", () => {
  const hour = 60 * 60 * 1000;
  const now = Date.now();
  const resetsAt = now + hour;
  const history = [20, 40, 60].map((used, index) => ({
    timestamp: now - (2 - index) * hour,
    claude: { session: { used, resetsAt } }
  }));
  const projection = projectUsage(history, "claude", "session", now);
  assert.equal(projection.targetTimestamp, resetsAt);
  assert.equal(Math.round(projection.targetValue), 80);
  assert.equal(projection.targetReason, "reset");
});

test("requires at least three samples for a forecast", () => {
  const now = Date.now();
  const history = [
    { timestamp: now - 1000, claude: { session: { used: 20 } } },
    { timestamp: now, claude: { session: { used: 40 } } }
  ];
  assert.equal(projectUsage(history, "claude", "session", now), null);
});

test("continues a flat series until its reset", () => {
  const hour = 60 * 60 * 1000;
  const now = Date.now();
  const resetsAt = now + 2 * hour;
  const history = [40, 40, 40].map((used, index) => ({
    timestamp: now - (2 - index) * hour,
    claude: { weekly: { used, resetsAt } }
  }));
  const projection = projectUsage(history, "claude", "weekly", now);
  assert.equal(projection.targetTimestamp, resetsAt);
  assert.equal(projection.targetValue, 40);
});

// Shape observed live on 2026-10-01 from /api/organizations/{org}/prepaid/credits.
const prepaid = {
  amount: 2890, currency: "EUR",
  balance: { money: { amount_minor: 2890, currency: "EUR", exponent: 2 }, credits: null },
  tranches: [{ remaining_amount_minor_units: 2889, granted_amount_minor_units: 21250 }]
};

test("parses the prepaid credit balance as money plus the spent share", () => {
  const credits = parseClaudeCredits(prepaid);
  assert.equal(credits.remaining, 28.9); assert.equal(credits.currency, "EUR");
  assert.equal(Math.round(credits.used), 86); assert.equal(credits.resetsAt, null);
  // A tiny spend is a tiny percentage, not a fraction to be scaled up.
  assert.equal(parseClaudeCredits({ ...prepaid, balance: { money: { amount_minor: 21150, exponent: 2 } } }).used.toFixed(2), "0.47");
  // An explicit null balance falls back to the tranches, and the currency can come from the balance.
  const fallback = parseClaudeCredits({ balance: { money: { amount_minor: null, currency: "USD", exponent: 2 } }, tranches: prepaid.tranches });
  assert.equal(fallback.remaining, 28.89); assert.equal(fallback.currency, "USD");
  assert.equal(parseClaudeCredits({ amount: 500, currency: "EUR" }).used, null);
  assert.equal(parseClaudeCredits(null), null);
  assert.equal(parseClaudeCredits({}), null);
});

test("detects an exhausted Claude limit in every shape the parser accepts", () => {
  assert.equal(isClaudeLimitReached({ five_hour: { utilization: 0 }, seven_day: { utilization: 100 } }), true);
  assert.equal(isClaudeLimitReached({ current_session: { used_percent: 100 } }), true);
  assert.equal(isClaudeLimitReached({ session: { utilization: 5 }, weekly: { utilization: 100 } }), true);
  assert.equal(isClaudeLimitReached({ five_hour: { utilization: 0 }, limits: [{ percent: 100, scope: { model: { display_name: "Fable" } } }] }), true);
  assert.equal(isClaudeLimitReached({ five_hour: { utilization: 99 }, seven_day: { utilization: 20 } }), false);
  assert.equal(isClaudeLimitReached(null), false);
});

test("Claude usage carries credits only when the prepaid response was attached", () => {
  const base = { five_hour: { utilization: 0 }, seven_day: { utilization: 100 } };
  assert.equal(parseClaudeUsage(base).credits, undefined);
  assert.equal(parseClaudeUsage({ ...base, prepaid_credits: prepaid }).credits.remaining, 28.9);
  // Below the limit the balance is not being spent, so a response that includes it is ignored.
  assert.equal(parseClaudeUsage({ five_hour: { utilization: 10 }, prepaid_credits: prepaid }).credits, undefined);
});
