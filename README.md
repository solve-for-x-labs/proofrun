<p align="center">
  <img src="docs/assets/hero.svg" alt="ProofRun — Zero-config visual proof in 1 command" width="100%">
</p>

<h1 align="center">ProofRun</h1>

<p align="center">
  <strong>Don't trust "it works" — share real screenshots, pixel-verified checks, and Git-bound visual proof in 1 command.</strong>
</p>

<p align="center">
  <a href="README.md"><strong>English</strong></a> · <a href="README.ko.md">한국어 (비개발자 가이드 포함)</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/node-%3E%3D22-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node >= 22">
  <img src="https://img.shields.io/badge/core-zero%20dependencies-0f62fe?style=flat-square" alt="Zero Dependencies Core">
  <img src="https://img.shields.io/badge/MCP-stdio%20JSON--RPC%202.0-6d28d9?style=flat-square" alt="MCP Server">
  <img src="https://img.shields.io/badge/license-MIT-10b981?style=flat-square" alt="MIT License">
</p>

---

## Why ProofRun?

Coding agents, contractors, and fast-moving teams love saying *"all done, tests pass"* — while a blank white page, broken mobile layout, 500 error, or stale screenshot slips through.

**ProofRun** turns any check into a **single, self-contained HTML report (`report.html`)** that **non-developers (PMs, founders, clients, QA)** can open in 30 seconds — while giving engineers **SHA-256 Git freshness**, **pure-Node blank-screen pixel detection**, **Playwright integration**, **MCP tools**, and **CI merge gates**.

| Audience | What You Get |
| --- | --- |
| **PMs · Founders · Clients (Zero-Config)** | Local 1-click Web Studio (`proofrun ui`), single-file `report.html` (embedded screenshots, 🟢/🟡/🔴 verdict, **Plain-Language ↔ Raw Tech 2-layer translator**, **1-click Approve / Request Changes Sign-off Card**, Korean/English toggle, PDF print) + drag-and-drop `viewer/index.html` |
| **Engineers · QA · CI** | `proofrun check <url>`, `proofrun journey`, `proofrun diff` (before/after visual regression), `proofrun gate` (exit codes `0/1/2/3`), Playwright Reporter (`proofrun/playwright`) |
| **Coding Agents & MCP Clients** | Zero-dependency stdio MCP server (`proofrun mcp`) + pure-Node PNG blank-screen & pixel-diff verification (`pixel-check`, `pixel-diff`) |

---

## 30-Second Quickstart (Zero Config)

### 1. Launch the 1-Click Local Web Studio (or 1-second CLI demo)

```bash
# Opens local browser studio at http://127.0.0.1:4318 (zero CLI flags needed)
node bin/proofrun.mjs ui

# Or generate an offline 1-second sample report directly
node bin/proofrun.mjs demo
open proofrun-demo/report.html
```

Or open [`viewer/index.html`](viewer/index.html) directly in any browser and click **Load Interactive Sample** (or drag and drop any `evidence.json` folder — 100% local, zero uploads).

### 2. Visually verify ANY website or localhost URL in 1 command

No JSON spec required. Captures Desktop (`1280×800`) + Mobile (`390×844`) screenshots, video, HTTP status, broken images, console/network failures, and runs pure-Node blank-screen detection:

```bash
npm install --include=optional
npx playwright install chromium

node bin/proofrun.mjs check https://example.com --out my-proof --lang en
open my-proof/report.html
```

### 3. Turn any existing evidence bundle into a shareable stakeholder report

```bash
node bin/proofrun.mjs report .proofrun/evidence.json --lang en
# Writes self-contained report.html (inlined PNGs) + copy-ready summary.md
```

---

## Core Engineering Workflows

### Record & verify Git-bound test runs

```bash
node bin/proofrun.mjs record -- npm test
node bin/proofrun.mjs status --json
# FRESH until ANY tracked or untracked file in the repository changes -> STALE
```

### Multi-step browser journeys & regression diff

Define real actions (`goto`, `fill`, `click`, `press`) and assertions (`visible`, `text`, `url`), then compare before/after commits side by side:

```bash
node examples/journey-app/server.mjs
# in another terminal
node bin/proofrun.mjs journey schemas/journey-spec.example.json --repo . --out proofrun-journey
node bin/proofrun.mjs diff baseline/evidence.json head/evidence.json --repo . --out evidence/diff
open evidence/diff/diff.html
```

### CI merge gate (`ALLOW` / `BLOCK`)

```bash
node bin/proofrun.mjs gate evidence/head/evidence.json --repo . --max-network-failures 0
```

Exit codes are deterministic for CI branching: `0` pass/allow, `1` input/execution error, `2` stale evidence, `3` blocked, failed, or regressed. See [docs/REGRESSION-GATE.md](docs/REGRESSION-GATE.md) and [examples/ci/evidence-gate.yml](examples/ci/evidence-gate.yml).

### Playwright Reporter (1-line drop-in)

```js
// playwright.config.js
export default {
  reporter: [["proofrun/playwright", { repo: ".", name: "e2e" }]]
};
```

Every Playwright run persists Git-bound evidence with SHA-256 media integrity and automatic blank-screen pixel checks into `.proofrun/evidence.json`.

### Zero-dependency MCP server

```bash
node bin/proofrun.mjs mcp --repo .
```

Exposes `proofrun_record`, `proofrun_status`, `proofrun_gate`, `proofrun_pixel_check`, and `proofrun_pixel_diff` over stdio JSON-RPC 2.0 (supporting both newline-delimited and `Content-Length` framing).

---

## Commands Reference

| Command | Purpose | Deps | Exit Codes |
| --- | --- | --- | --- |
| `ui` | Local 1-click Web Studio (`127.0.0.1`, Fail-Closed CSRF/Host/Origin guards, decision log) | None | `0 / 1` |
| `demo` | Instant zero-dep preview report (`DEMO_SAMPLE`) | None | `0 / 1` |
| `explain [file]` | Translate raw HTTP/network/JS/pixel/Git diagnostics into plain KO/EN + raw detail | None | `0 / 1 / 3` |
| `doctor` | Friendly environment self-check (Node, Git, optional Playwright) | None | `0 / 1` |
| `check <url>` | Zero-config Desktop + Mobile visual proof + `report.html` + `summary.md` | Optional Playwright | `0 / 1 / 3` |
| `report [file]` | Convert any `evidence.json` into a self-contained shareable `report.html` + `summary.md` | None | `0 / 1 / 3` |
| `record -- <cmd>` | Run any command and bind exit code + Git working-tree hash into `.proofrun/evidence.json` | None | `0 / cmd` |
| `status` | Check `FRESH`, `STALE`, `FAILED`, or `MISSING` (`--json` supported) | None | `0 / 2 / 3` |
| `mcp` | Zero-dependency stdio JSON-RPC 2.0 MCP server | None | `0 / 1` |
| `pixel-check` | Pure-Node PNG blank/single-color screen detector (`--json`) | None | `0 / 1 / 3` |
| `pixel-diff` | Pure-Node PNG pixel-level comparison (`--json`) | None | `0 / 1 / 3` |
| `journey` | Multi-step browser replay with screenshots, WebM video, assertions | Optional Playwright | `0 / 1` |
| `verify` | Re-check Git freshness of a recorded bundle | None | `0 / 1 / 2` |
| `diff` | Side-by-side before/after step verdict, commit range, and pixel diff | None | `0 / 1 / 3` |
| `gate` | `ALLOW` / `BLOCK` policy check (never merges code) | None | `0 / 1 / 3` |
| `merge` | Combine web/mobile manifests into one viewer | None | `0 / 1` |
| `baseline` | Source-linked static map across JS/TS, Python, Go, Rust, JVM, Swift, Vue, Svelte, PHP, Ruby | None | `0 / 1` |

---

## Where ProofRun Sits Next to Execution Tools

ProofRun includes an optional Playwright/Chromium runner and a neutral evidence manifest contract. It does not include a native mobile device driver (mobile frameworks feed compatible manifests via adapters).

| Tool | Documented scope |
| --- | --- |
| [Google ARTEMIS](https://github.com/google/artemis#readme) | Natural-language Android automation, accessibility/visual grounding, execution replay, and verification (iOS on roadmap). |
| [Current Maestro](https://github.com/mobile-dev-inc/maestro#readme) | Android, iOS, and web UI testing, YAML flows, assertions, automatic waiting, and `maestro mcp`. |
| **ProofRun (`0.9.0`)** | 1-click local Web Studio (`proofrun ui`), offline Plain-Language ↔ Technical translator (`explain`), interactive Sign-off Card in `report.html`, zero-config URL checks (`check`), Git freshness binding, pure-Node PNG pixel verification, Playwright reporter, stdio MCP server, and CI policy gate. |

---

## Local Package Inspection (v0.9.0)

Requires **Node 22 or newer**. Core commands require zero third-party runtime dependencies.

```bash
npm test
npm pack --dry-run
npm pack
npm install -g ./proofrun-0.9.0.tgz
proofrun --version
```

---

## Design Rules

- **No synthetic proof disguised as live runtime**: `demo` explicitly labels sample reports as `DEMO_SAMPLE`.
- **Visual truth first**: Real pixels and recorded artifacts come before text claims.
- **Fail-closed freshness**: Any tracked or untracked edit invalidates prior `FRESH` proof.
- **Humans decide at irreversible boundaries**: `gate` reports `ALLOW`/`BLOCK`; it never silently merges code.

See [CONTRIBUTING.md](CONTRIBUTING.md), [docs/SCHEMA.md](docs/SCHEMA.md), [docs/ADAPTERS.md](docs/ADAPTERS.md), and [docs/REGRESSION-GATE.md](docs/REGRESSION-GATE.md).
