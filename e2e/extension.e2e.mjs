// End-to-end check of the real, unpacked extension in Playwright's Chromium.
// Run: npm run test:e2e   (see e2e/README.md)
//
// claude.ai and chatgpt.com are mapped to a closed local port, so the run never touches the real
// services or anyone's account. The ChatGPT data is a live /wham/usage response captured on
// 2026-12-13, parsed by the extension's own parser and written into its storage.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { parseCodexUsage } from "../lib/usage.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOUR = 60 * 60 * 1000;

// Live capture, 2026-12-13, Business plan (identifiers removed): a 5-hour and a weekly window.
const liveChatGptUsage = {
  plan_type: "team",
  rate_limit: {
    allowed: true,
    limit_reached: false,
    primary_window: { used_percent: 20, limit_window_seconds: 18000, reset_after_seconds: 14328 },
    secondary_window: { used_percent: 10, limit_window_seconds: 604800, reset_after_seconds: 508212 }
  },
  code_review_rate_limit: null,
  additional_rate_limits: null,
  model_usage: { "gpt-6-astra": { available: true, available_at: null, credits_would_enable: false } }
};

let context;
let profile;
let worker;
let extensionUrl;

before(async () => {
  profile = await mkdtemp(path.join(tmpdir(), "ai-usage-e2e-"));
  context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${root}`,
      `--load-extension=${root}`,
      "--host-resolver-rules=MAP claude.ai 127.0.0.1:9, MAP chatgpt.com 127.0.0.1:9"
    ]
  });
  worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  extensionUrl = `chrome-extension://${new URL(worker.url()).host}`;
  // Stop the scheduled first collection so it cannot overwrite the seeded state mid-test.
  await worker.evaluate(() => chrome.alarms.clearAll());
});

after(async () => {
  await context?.close();
  if (profile) await rm(profile, { recursive: true, force: true });
});

async function seed(extra = {}) {
  const now = Date.now();
  const codex = parseCodexUsage(liveChatGptUsage);
  const history = [
    { timestamp: now - 2 * HOUR, claude: { session: { used: 30, resetsAt: now + 3 * HOUR }, weekly: { used: 40, resetsAt: now + 90 * HOUR } }, codex: { ...codex, session: { ...codex.session, used: 12 } } },
    { timestamp: now - HOUR, claude: { session: { used: 35, resetsAt: now + 3 * HOUR }, weekly: { used: 42, resetsAt: now + 90 * HOUR } }, codex }
  ];
  await worker.evaluate(async (state) => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set(state);
  }, {
    history,
    providersInitialized: true,
    claudeEnabled: true,
    codexEnabled: true,
    badgeTarget: "codex-session",
    status: { lastAttempt: now, claude: { ok: true }, codex: { ok: true } },
    ...extra
  });
}

async function openPage(file) {
  const page = await context.newPage();
  await page.goto(`${extensionUrl}/${file}`);
  return page;
}

test("the dashboard shows the OpenAI provider as ChatGPT, with the live numbers", async () => {
  await seed();
  const page = await openPage("dashboard/index.html");
  const card = page.locator(".codex-provider");
  const heading = card.locator("h2 a");
  assert.equal(await heading.textContent(), "ChatGPT");
  assert.equal(await heading.getAttribute("href"), "https://chatgpt.com/settings/usage");
  await page.waitForFunction(() => document.getElementById("codexSession").textContent === "20%");
  assert.equal(await page.locator("#codexWeekly").textContent(), "10%");
  assert.equal(await page.locator("#codexSessionLegend").innerText(), "ChatGPT · 5h");
  assert.equal(await page.locator("#codexWeeklyLegend").innerText(), "ChatGPT · week");
  assert.equal(await page.locator("#usageChart").getAttribute("aria-label"), "Claude and ChatGPT usage over time");
  // "Codex" may remain only in the store-listing link in the footer.
  const mainText = await page.locator("main").innerText();
  assert.doesNotMatch(mainText, /codex/i);
  await page.close();
});

test("a signed-out ChatGPT card offers sign-in under the ChatGPT name", async () => {
  await seed({ status: { lastAttempt: Date.now(), claude: { ok: true }, codex: { ok: false, error: "The ChatGPT session has no access token." } } });
  const page = await openPage("dashboard/index.html");
  const status = page.locator("#codexStatus");
  await page.waitForFunction(() => document.getElementById("codexStatus").textContent === "Sign in");
  assert.equal(await status.getAttribute("aria-label"), "Open ChatGPT to sign in");
  await page.close();
});

test("settings name the ChatGPT toggle and badge targets", async () => {
  await seed();
  const page = await openPage("settings/index.html");
  assert.equal(await page.locator('label[for="codexEnabled"] span').textContent(), "ChatGPT");
  assert.equal(await page.locator('#badgeTarget option[value="codex-session"]').textContent(), "ChatGPT · 5h");
  assert.equal(await page.locator('#badgeTarget option[value="codex-weekly"]').textContent(), "ChatGPT · week");
  await page.close();
});

test("a real collection cycle against unreachable hosts flags ChatGPT and keeps its last reading", async () => {
  await seed();
  const page = await openPage("dashboard/index.html");
  const response = await page.evaluate(() => chrome.runtime.sendMessage({ type: "collect-now" }));
  assert.equal(response.ok, true);
  const { status, history } = await worker.evaluate(() => chrome.storage.local.get(["status", "history"]));
  assert.equal(status.codex.ok, false, "chatgpt.com is unreachable in this test");
  // A failed cycle still appends a sample, with no provider data in it.
  assert.equal(history.length, 3);
  assert.equal(history.at(-1).codex, null);
  await page.waitForFunction(() => !document.getElementById("codexStatus").hidden);
  assert.equal(await page.locator("#codexSession").textContent(), "20%", "the card keeps the last good reading");
  await page.close();
});
