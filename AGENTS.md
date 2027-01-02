# AGENTS.md — ProofRun Engineering Guide

> **"Proof, not vibes. — Don't let AI ship blind."**

This file defines architecture boundaries, verification commands, and UI simplicity rules for anyone working inside `solve-for-x-labs/proofrun`.

## Core Invariants

1. **Zero Runtime Dependencies**: ProofRun runs directly on **Node.js 22+** using native `WebSocket`, `node:crypto`, `node:zlib`, `node:http`, and `node:test`. Never add entries to `dependencies` in `package.json`.
2. **100% Local & Fail-Closed Privacy**: Never send telemetry, screenshots, HTML, cookies, or tokens to external servers. Always mask detected secrets and redact auth header/cookie values before writing manifests, HTML reports, SARIF files, or fix prompts.
3. **Radical UI Simplicity (CI-Enforced)**:
   - Zero fake SVG wireframes (`makeProductSvg`, `PayFlow`) — use real Chrome-rendered screenshots.
   - Zero parenthetical UI labels `(...)` inside buttons, headings, tabs, summaries, labels, or footers across `docs/index.html`, `viewer/index.html`, `bin/ui.mjs`, `bin/ship.mjs`, and `extension/sidepanel/sidepanel.html`.
   - Hide technical metrics and secondary exports behind `<details>` disclosures by default.
   - Keep `test/ui-simplicity.test.mjs` (`100/100 Focus`) and `test/docs-site.test.mjs` (`100/100 Grade A` Desktop/Mobile Light/Dark) passing.
4. **Public Contract Sync**:
   - Keep `package.json`, `server.json`, `extension/manifest.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `CHROMEWEBSTORE.md` versions synced on release.
   - Keep `server.json` description `<= 100` chars (Official MCP Registry limit) and `extension/manifest.json` description `<= 132` chars (Chrome Web Store limit).
   - Keep CLI flags, `bin/mcp.mjs` (`additionalProperties: false` schemas), `action.yml`, `bin/sdk.mjs`, and `types/index.d.ts` in parity.

## Repository Map

- `bin/proofrun.mjs` — CLI entrypoint (`guard`, `ship`, `install --skills`, `ui`, `audit`, `compare`, `links`, `flow`, `batch`, `monitor`, `portfolio`, `mcp`, `record`, `doctor`).
- `bin/guard.mjs` & `bin/hook.mjs` — Git-bound Browser Truth Gate (`proofrun guard [--git-hook]`, Claude Code `Stop` / `PreToolUse` hooks validating fresh `.proofrun/ship/ship.json` or `.proofrun/evidence.json` before `git push` / `vercel --prod` / `wrangler deploy`).
- `bin/ship.mjs` — 6-pillar Pre-Launch Ship Gate (`visual`, `wcag`, `security`, `links`, `social`, `focus`) and adaptive `light-dark()` `ship.html`.
- `bin/slop-audit.mjs` — Deterministic `$0` AI Slop / UI Focus detector (`classifySlopFindings`, `buildSlopFixInstructions`, `lintStaticHtmlSimplicity`).
- `bin/install-skills.mjs` & `skills/proofrun/SKILL.md` — Token-efficient skill installer (`proofrun install --skills` and `npx skills add solve-for-x-labs/proofrun`).
- `bin/compare.mjs`, `bin/audit.mjs`, `bin/cdp.mjs`, `bin/png-pixel.mjs` — Native Chrome CDP capture, YIQ pixel diff, DOM/WCAG/CWV/security checks.
- `bin/ui.mjs` — Local Visual Studio HTTP server and UI.
- `bin/mcp.mjs` — 23-tool stdio JSON-RPC 2.0 MCP server.
- `extension/` — Manifest V3 Chrome Extension (strict CSP, zero inline scripts/handlers, Shadow DOM `#1–#N` pins).
- `docs/` — Self-contained serverless Web Studio (`docs/index.html`), `privacy.html`, `llms.txt`, `robots.txt`, `sitemap.xml`, guides, and assets.
- `test/` — `node --test` unit and live Chrome CDP suites.

## Verification Commands

```bash
# Fast unit & contract checks
node --test test/slop-audit.test.mjs test/install-skills.test.mjs test/oss-completeness.test.mjs

# UI simplicity & self-dogfooding gates (run sequentially to avoid Chrome CDP contention)
node --test --test-concurrency=1 test/ui-simplicity.test.mjs test/docs-site.test.mjs test/extension.test.mjs

# Full test suite
npm test

# Whitespace & diff hygiene
git diff --check
```
