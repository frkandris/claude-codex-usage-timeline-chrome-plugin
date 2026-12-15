---
type: Decision
title: Show the OpenAI limits as "ChatGPT", keep "Codex" in the store name
description: Why the UI label moved from Codex to ChatGPT while the internal codex keys and the store keyword stayed.
timestamp: 2026-12-13
---

# 2026-12-13 — "ChatGPT" label for the OpenAI limits

## Context

OpenAI's help page (read 2026-12-13, page dated "Updated: 11 days ago") announces that, "starting in
December", Plus, Pro and Business usage is shared across ChatGPT and Codex, with Instant chat exempt:
<https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-usage-limits>.

Checked live the same day on a Business account (`plan_type: "team"`): `/backend-api/wham/usage` and
ChatGPT's own Settings → Usage page show the same numbers (20% / 10% used vs. 80% / 90% left). That
page still describes the allowance as shared by Codex, Work, Workspace Agents and ChatGPT for Excel,
and says Chat-mode conversations do **not** count. So the announced merge was not live there yet. Only this Business account was checked: Free, Plus
and Pro were not, neither the numbers nor the `chatgpt.com/settings/usage` page.

## Options considered

1. "ChatGPT" in the UI, "Claude, ChatGPT & Codex" in the store name.
2. "ChatGPT & Codex" everywhere — most explicit, too long for the legend and badge picker.
3. Keep "Codex".

## Decision

Option 1 (chosen by Andris). Internal names — `codex` sample key, `codexEnabled`, `codex-session` /
`codex-weekly` badge targets, `parseCodexUsage`, CSS classes — are unchanged.

## Why

The allowance already covers more than Codex, and ChatGPT's own settings are where users see it.
"Codex" stays in the store name because people search for it
([[2026-07-27-store-listing-positioning]]). Renaming stored keys would need a history migration for
no user benefit.

## Consequences

- UI and store copy must not claim that chatting consumes the limit until that is seen live.
- In code and in older wiki pages, "Codex" means the provider the UI labels "ChatGPT".
- Left on purpose: the CSV export columns stay `codex_5h_percent` / `codex_weekly_percent` (people's
  spreadsheets read them), and the sign-in pill and the background-tab fallback still open
  `chatgpt.com/codex`, which signs in fine and redirects to the home page. Code-only names
  (`parseCodexUsage`, `collectCodexDirect`) can move to "ChatGPT" whenever those files are next edited.
- The short description says "Claude and ChatGPT (incl. Codex)", not "Claude, ChatGPT and Codex":
  three names read as three separate limits, and Chat does not count on the plan checked.
- Guarded by `npm test` (heading names and links, the parser's error text) and by the browser test
  `npm run test:e2e` ([[development-and-testing]]).
- The store screenshots still show "Codex" until they are re-shot (`store/README.md`).

## Related
[[chatgpt-codex-usage-api]] · [[glossary]] · [[dashboard]]
