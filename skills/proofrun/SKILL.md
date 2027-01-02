---
name: proofrun
description: Proof, not vibes. Run zero-dep local Chrome QA, WCAG 2.1 AA, RLS security, UI focus checks, and Git-bound proof gates before claiming done or deploying web apps.
---

# ProofRun — Proof, not vibes. Don't let AI ship blind.

Use the ProofRun CLI directly instead of loading bulky MCP schemas when you want fast, token-efficient visual and pre-launch verification using the user's installed Chrome (zero Playwright download, zero LLM cost).

## 1. Pre-Launch 6-Pillar Ship Check

Run against a local dev server or production URL before concluding any frontend change:

```bash
npx @solve-for-x-labs/proofrun ship http://localhost:3000 --json
```

This checks 6 pillars in one pass:
1. **Visual & Mobile Layout** — blank screen, horizontal overflow, occluded buttons, clipped text, broken images, leaked `$NaN` / `undefined`
2. **Accessibility & Speed** — WCAG 2.1 contrast, tap target size, keyboard traps, Core Web Vitals
3. **Security & Secrets** — leaked API keys, insecure forms/cookies, HTTP headers, optional `--probe-security` for Supabase RLS / `/.env` / `/.git/HEAD`
4. **Links & Crawlability** — broken internal links and `robots.txt` blocks
5. **Social Cards & Meta** — Open Graph / Twitter share card readiness and canonical metadata
6. **Focus & Clean UI** — placeholder copy (`Lorem ipsum`, `Acme Corp`, `TODO:`), leaked markdown/template syntax (`**bold**`, `{{var}}`), parenthetical UI label clutter, badge/chip soup, and repeated boilerplate cards

Add `--strict-slop` to fail (`DO_NOT_SHIP`, exit `3`) whenever UI clutter or placeholder slop is detected:

```bash
npx @solve-for-x-labs/proofrun ship http://localhost:3000 --strict-slop --json
```

## 2. Fix Loop (Zero Vision Tokens)

When `shipDecision` is `DO_NOT_SHIP` or any pillar warns/fails:
1. Read `.proofrun/ship/fix-prompt.txt` for selector-grounded remediation steps.
2. Fix the root causes in code — keep the UI focused by removing redundant chips, parenthetical labels, and placeholder copy.
3. Re-run `proofrun ship` until `shipDecision` is `SHIP_READY`, `healthScore` is `100`, and `focusScore` is `100`.

## 3. Live Iteration & Git-Bound Proof

- Live fix loop while editing UI:
  ```bash
  npx @solve-for-x-labs/proofrun audit http://localhost:3000 --watch
  ```
- Arm the Git-bound Browser Truth Gate (blocks blind `git push` / `vercel --prod` / `Stop` until live Chrome passes for your exact Git diff):
  ```bash
  npx @solve-for-x-labs/proofrun guard --git-hook
  ```
- Bind test results to the exact current Git working tree before push or PR:
  ```bash
  npx @solve-for-x-labs/proofrun record -- npm test
  ```
