# Contributing to ProofRun

Thank you for helping make **ProofRun** (*"Less clutter. Zero broken launches."*) the fastest zero-install visual QA, vibe-security, and AI slop detection tool for everyone.

> Working with an AI coding agent? Start by reading [AGENTS.md](AGENTS.md) for architecture invariants and verification commands.

---

## Architecture Principles

1. **Zero Runtime Dependencies**: ProofRun runs directly on **Node.js 22+** using native `WebSocket`, `node:crypto`, `node:zlib`, `node:http`, and `node:test`. Do not add runtime packages to `dependencies` in `package.json`.
2. **Fail-Closed Privacy & Security**: Never persist raw API keys, auth headers, session cookie values, `.env` contents, or Supabase table row data into artifacts, HTML reports, SARIF files, or fix prompts.
3. **Deterministic & Verifiable**: Every new check or feature should include focused unit and/or live Chrome CDP tests (`test/*.test.mjs`) and preserve `100/100 Grade A` and `100/100 Focus` self-dogfooding (`test/docs-site.test.mjs`, `test/ui-simplicity.test.mjs`, `test/oss-completeness.test.mjs`).
4. **Non-Developer First UX**: Keep interfaces minimal with zero fake SVG wireframes and zero parenthetical UI labels `(...)`. Findings should translate into plain English/Korean explanations (`bin/explain.mjs`) and copy-paste AI Fix Prompts (`bin/fix-prompt.mjs`).

---

## Repository Map

| Path | Purpose |
| --- | --- |
| `bin/` | Core zero-dependency CLI, Chrome CDP engine, visual diff, site audit, Vibe Flow replay, broken link crawler, security probes/headers, launch readiness, Local Studio (`bin/ui.mjs`), stdio MCP server (`bin/mcp.mjs`), and SDK (`bin/sdk.mjs`). |
| `extension/` | Manifest V3 Chrome Extension (Side Panel, Shadow-DOM `#1–#N` defect pins, No-Code Flow Recorder, opt-in read-only security probes). |
| `docs/` | Zero-install serverless Web Studio (`docs/index.html`), live Privacy Policy (`docs/privacy.html`), guides, and visual assets. |
| `schemas/` | Open Proof Bundle Protocol v1 (`pbp-v1.schema.json`) and example manifests. |
| `types/` | Public TypeScript declarations (`types/index.d.ts`). |
| `test/` | Node built-in test runner (`node --test`) unit and live Chrome CDP tests. |

---

## Local Development Setup

**Requirements**: Node.js `>= 22`, Git, and a local Chromium-based browser (Chrome, Brave, Edge, or Arc) for live CDP tests.

```bash
git clone https://github.com/solve-for-x-labs/proofrun.git
cd proofrun

# Run targeted tests (fast)
node --test test/links.test.mjs test/security-headers.test.mjs

# Run browser-heavy suites cleanly
node --test --test-concurrency=2 test/docs-site.test.mjs test/extension.test.mjs

# Run the full test suite
npm test

# Launch Local Studio
npm run ui

# Package the Chrome Extension (MV3) zip
npm run build:extension
```

### Testing the Chrome Extension Locally
1. Open `chrome://extensions` in Chrome/Brave/Edge.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder.
4. Click the ProofRun toolbar icon on any `http://` or `https://` tab to inspect the Side Panel and live pins.

---

## Pull Request Checklist

- [ ] Focused scope solving one clear user-visible problem or enhancement.
- [ ] Zero new runtime dependencies in `package.json`.
- [ ] Added or updated tests in `test/*.test.mjs` and verified `npm test` passes locally.
- [ ] `git diff --check` is clean with no stray temporary files or secrets.
- [ ] If touching UI (`bin/ui.mjs`, `docs/index.html`, `bin/ship.mjs`, `extension/`), verified zero parenthetical labels, zero fake wireframes, and Light/Dark + Desktop/Mobile (`test/ui-simplicity.test.mjs`, `test/docs-site.test.mjs`, `test/extension.test.mjs`).

Looking for a place to start? Check issues labeled [`good first issue`](https://github.com/solve-for-x-labs/proofrun/labels/good%20first%20issue) or start a thread in [GitHub Discussions](https://github.com/solve-for-x-labs/proofrun/discussions)!
