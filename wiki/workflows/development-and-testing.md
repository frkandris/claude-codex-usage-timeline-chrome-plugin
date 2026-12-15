---
type: Workflow
title: Development & testing
description: How to run tests and iterate on the extension locally.
timestamp: 2026-12-15
---

# Development & testing

## Tests
```bash
npm test        # == node --test  (package.json "scripts.test")
```
Node's built-in runner executes `test/usage.test.js` and `test/settings.test.js`. Only the pure
`lib/` layer is unit-tested (no Chrome/DOM mocks needed) — this is deliberate; see [[architecture]].
21 tests at the initial commit, 46 on 2026-09-05.

Two of them are **drift guards** rather than unit tests: they read `dashboard/index.html` and
`settings/index.html` and assert that the `<option>` values of the range and badge dropdowns are
exactly the vocabularies in `lib/settings.js`. Nothing else ties the markup to the code — there is no
build step — so a hand-edited dropdown could otherwise offer a value the code silently replaces with
a default, or hide one the code still supports.

## End-to-end test (since 2026-12-15)
```bash
npm run test:e2e   # e2e/extension.e2e.mjs, Playwright Chromium, see e2e/README.md
```
Loads the unpacked extension into a throwaway headless profile, seeds `chrome.storage.local` from the
service worker, and checks the dashboard and settings pages plus one real collection cycle.
`claude.ai` and `chatgpt.com` resolve to a closed local port, so no account is touched and
collection always fails there. Not in `npm test`, so the release workflow needs no browser.

Gotchas: `new URL("chrome-extension://…").origin` is `"null"` in Node, so the test builds the page
URL from the host; and the first alarm-driven collection is cleared at startup so it cannot
overwrite the seeded state. A failed collection still appends a sample with `null` provider data —
the card keeps showing the last good reading.

## No build
Vanilla ES modules, loaded directly by Chrome — there is **no bundler/transpiler/formatter/linter**.
Editing a file is enough; then reload the extension to load the new code. See
[[loading-and-reloading-the-extension]].

## Iterating on the UI without Chrome
`dashboard/index.html` runs standalone (outside the extension) using synthetic preview data
(`previewData`, `dashboard/dashboard.js:37`) — handy for styling. Real data requires the extension
context (`chrome.storage.local`).

## Adding a metric/provider parse (the common change)
Edit `lib/usage.js`, add a failing test in `test/usage.test.js` first, make it pass, then verify
against a **live** provider response (see [[claude-ai-usage-api]] / [[chatgpt-codex-usage-api]] for
how to capture it). This is exactly the loop used for the Fable fix
([[2026-07-21-fable-no-data-limits-array]]).

## Committing
Wiki updates land in the **same commit** as the code change that triggered them (schema rule). Remote:
GitHub `frkandris/claude-codex-usage-timeline-chrome-plugin` (`gh` available).

## Related
[[loading-and-reloading-the-extension]] · [[architecture]]
