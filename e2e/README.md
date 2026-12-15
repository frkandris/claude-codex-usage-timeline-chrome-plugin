# End-to-end test

`extension.e2e.mjs` loads the real, unpacked extension into Playwright's Chromium (headless, a
throwaway profile) and checks what a user sees: the dashboard card, legend and sign-in pill, the
settings labels, and one real collection cycle.

- **No real accounts or network to the providers.** `claude.ai` and `chatgpt.com` are mapped to a
  closed local port (`--host-resolver-rules`), so collection always fails there by design.
- **Real data shape.** The ChatGPT numbers come from a live `/backend-api/wham/usage` response
  captured on 2026-12-13, parsed by the extension's own `parseCodexUsage` and written to its storage.

## Run

```bash
npm install
npx playwright install chromium
npm run test:e2e
```

It is not part of `npm test`, so the release workflow does not need a browser. Run it before a
release and after any UI or label change.
