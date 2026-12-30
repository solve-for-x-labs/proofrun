<div align="center">

# ProofRun

**Don't ship broken AI apps.**<br>
1-click visual QA, vibe-coding security &amp; deterministic AI fix prompts — **0 install, 0 dependencies, `$0` LLM cost.**

[![npm version](https://img.shields.io/npm/v/%40solve-for-x-labs%2Fproofrun?style=flat-square&color=1b64da)](https://www.npmjs.com/package/@solve-for-x-labs/proofrun)
[![npm downloads](https://img.shields.io/npm/dm/%40solve-for-x-labs%2Fproofrun?style=flat-square&color=047857)](https://www.npmjs.com/package/@solve-for-x-labs/proofrun)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-active-5319e7?style=flat-square)](https://registry.modelcontextprotocol.io/v0/servers?search=solve-for-x-labs)
[![GitHub Marketplace](https://img.shields.io/badge/GitHub%20Marketplace-ProofRun%20Action-1b64da?style=flat-square&logo=github)](https://github.com/marketplace/actions/proofrun-visual-diff)
[![Zero Runtime Dependencies](https://img.shields.io/badge/dependencies-0-047857?style=flat-square)](package.json)
[![Node 22+](https://img.shields.io/badge/node-%3E%3D22-1b64da?style=flat-square)](https://nodejs.org)
[![License MIT](https://img.shields.io/badge/license-MIT-596574?style=flat-square)](LICENSE)

[**Try Live in Browser (0 Install)**](https://solve-for-x-labs.github.io/proofrun/) · [**GitHub Marketplace Action**](https://github.com/marketplace/actions/proofrun-visual-diff) · [**Chrome Extension (MV3)**](extension/) · [**v3.10.0 Release**](https://github.com/solve-for-x-labs/proofrun/releases/tag/v3.10.0) · [**한국어 문서**](README.ko.md) · [**Non-Dev Guide**](docs/NON-DEV-GUIDE.md) · [**Discussions**](https://github.com/solve-for-x-labs/proofrun/discussions)

</div>

---

### 30-Second Quickstart

```bash
npx @solve-for-x-labs/proofrun ship https://your-app.example.com
```

One command checks **layout & mobile · accessibility & Web Vitals · security & secrets · broken links & `robots.txt` · social share cards** and answers a single question: **`SHIP_READY` or `DO_NOT_SHIP`?** You also get a copy-paste AI fix prompt and a tamper-evident SHA-256 sign-off. Needs only Node 22+ and the Chrome you already have — nothing is uploaded anywhere.

<p align="center">
  <img src="docs/assets/ship-gate-report.png" alt="ProofRun ship report: DO NOT SHIP 42/100 with 5 pillars (Visual, WCAG, Security, Broken Links, Social Cards) and a unified AI fix prompt" width="80%">
</p>

> Prefer clicking over typing? Use the [0-install Web Studio](https://solve-for-x-labs.github.io/proofrun/) or the [Chrome Extension](extension/).

---

<p align="center">
  <img src="docs/assets/extension-sidepanel-pins.png" alt="ProofRun Chrome Extension Side Panel catching occluded Pay Now CTA (#1), leaked $NaN price (#2), low contrast text (#3), and unprotected Supabase RLS users table with 1-click AI fix prompt" width="100%">
</p>

<p align="center">
  <img src="docs/assets/vibe-qa-loop.svg" alt="ProofRun 4-step Vibe-QA loop: Build with AI -> 1-Click Live Audit -> Copy AI Fix Prompt ($0 LLM cost) -> Ship 100/100 Grade A with SHA-256 Sign-Off" width="100%">
</p>

<details>
<summary>See Local Studio Before / After Visual Diff Slider Preview</summary>
<p align="center">
  <img src="docs/assets/studio-slider.png" alt="ProofRun live Before / After visual diff slider studio" width="100%">
</p>
</details>

### The Problem ProofRun Solves

> **AI says *"Fixed!"* — but your live page still has a blocked checkout button, `$NaN` text, unreadable contrast, or an open Supabase database table.**

**ProofRun** connects directly to the **Chrome, Brave, Edge, or Arc** already on your machine via native Node 22 WebSocket + Chrome DevTools Protocol — **no 400MB Playwright download, no LLM API keys, no SaaS login, and 0 bytes uploaded to external servers**.

| Metric | **ProofRun (`v3.10`)** | Playwright / Lighthouse | Midscene / Browser Use / DevTools MCP | Percy / Chromatic |
| --- | --- | --- | --- | --- |
| **Install & Runtime Deps** | **`0` deps · `0MB` browser install** | ~400MB browser + config | Python/SDK + API keys | Paid SaaS + CI setup |
| **Cost per QA Run** | **`$0` (`0` LLM tokens · 100% local)** | `$0` (manual code only) | Paid LLM/vision tokens every turn | `$199–$999+/mo` |
| **Non-Dev 1-Click UX** | **Chrome Side Panel + `#1–#N` live pins + 0-install Web Studio** | Developer CLI/code only | Developer scripts/prompts | PR review UI only |
| **Full-Stack Launch Proof** | **Visual Diff + WCAG + CWV + Live Social Share Preview + Supabase RLS SQL + Secrets/Headers/Cookies + `robots.txt` + Broken Links + No-Code Flow + SHA-256 PDF Cert** | Split tools, no security or fix loop | Actions only, no security or sign-off | Pixel diff only |

---

## Choose Your Path (10 Seconds to Value)

### Track A — Non-Developers, Vibe-Coders & PMs (Zero Terminal Setup)

1. **Chrome Extension (MV3) — 1-Click Live QA on Any Tab** (`extension/`):
   - Load `extension/` unpacked in `chrome://extensions` (or run `npm run build:extension` for the Chrome Web Store `.zip`).
   - Click the ProofRun toolbar icon on any **Lovable, v0, Bolt, localhost, or logged-in SaaS** tab to open the persistent Side Panel, drop live numbered `#1–#N` defect pins directly on the page, switch to **Record Flow** for point-and-click no-code user journey recording (auto-redacting passwords, surviving Tailwind rewrites, and exporting clean **Playwright `.spec.ts`** in 1 click), run opt-in read-only **Supabase RLS / `/.env` / `/.git` / source-map security probes**, copy a 1-click AI Fix Prompt (with exact `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` SQL), and export a **1200×630 QA Card PNG** or **SHA-256 Sign-Off Certificate** — 100% local, zero install warnings, zero telemetry ([Privacy Policy](https://solve-for-x-labs.github.io/proofrun/privacy.html)).
2. **Browser-only Web Studio (0 install)**: Open **[solve-for-x-labs.github.io/proofrun](https://solve-for-x-labs.github.io/proofrun/)**.
   - Drop any 2 screenshots (**Before / After**) or any PBP v1 manifest (`compare.json`, `audit.json`, `portfolio.json`, `monitor.json`, or `signoff.json`) — computed 100% locally in Canvas & Web Crypto, zero server uploads.
   - Click **Try Bug Audit Demo** (`62/100 Grade C`, including `LCP`/`TTFB` Web Vitals, `Headers C`, and Supabase RLS SQL), **Try Vibe Flow** (recorded multi-step checkout replay + 1-click Playwright `.spec.ts`), **Try Broken Links** (404/500 link & asset crawler inspection), **Try Agency Portfolio** (`96/100 Grade A` 3-client rollup), or **Try SHA-256 Verify** (sign + simulate 1-point tampering in real time with Web Crypto) and download a **Print/PDF Sign-Off Certificate** with a 5-domain Coverage Matrix.
   - Select your AI builder (**Lovable**, **v0**, **Cursor**, **Claude Code**) and click **Copy AI Fix Prompt**.
   - Export a canonical SHA-256 **Sign-Off Receipt** (`proofrun-signoff.json`) verifiable offline by both Web Studio and `proofrun verify-receipt`.
3. **One-command Local Studio** (live URL diff + 0–100 Site Audit + Continuous SLA Monitor + Agency Portfolio in your own Chrome):
   ```bash
   npx @solve-for-x-labs/proofrun ui
   ```
   Opens `http://127.0.0.1:4318` with **Before / After Diff**, **Site Audit (0–100)**, **Vibe Flow**, **SLA Monitor**, **Portfolio**, and **Broken Links** tabs, network throttling presets (`4G` / `Fast 3G` / `Slow 3G`), keyboard focus-trap toggle (`--check-keyboard`), opt-in read-only security probe toggle (`--probe-security`), 1-click **PDF Certificate**, **Verify Receipt**, **Copy Issue Draft**, **SARIF / Badge / CSV / JSON / HTML** exports, and 1-click AI Fix Prompts.

👉 Full step-by-step workflows for Lovable, v0, Bolt, Cursor, and client reviews: **[docs/NON-DEV-GUIDE.md](docs/NON-DEV-GUIDE.md)**

---

### Track B — Developers, CI & AI Coding Agents

#### 1. Zero-Config Project Setup & Multi-Route 0–100 Site Audit
```bash
# Detect your framework port (Next.js/Vite/Astro/Nuxt/Remix/SvelteKit), create proofrun.config.json, and optionally scaffold .github/workflows/proofrun.yml
npx @solve-for-x-labs/proofrun init --routes /,/pricing,/checkout --tool cursor --ci

# Run with zero repeated flags (plus Light+Dark matrix, mobile network throttling & Vibe-Coding security probes)
npx @solve-for-x-labs/proofrun audit
npx @solve-for-x-labs/proofrun audit http://localhost:3000 --discover --explore --themes light,dark --throttle 4g --probe-security

# Crawl same-origin pages & assets for broken 404/500 links (zero dependencies, SSRF-safe)
npx @solve-for-x-labs/proofrun links https://your-site.example.com --max-pages 20 --sarif --receipt

# Audit behind-login dashboards with fail-closed secret redaction (values never written to disk)
npx @solve-for-x-labs/proofrun audit http://localhost:3000/dashboard \
  --header "Authorization: Bearer $PREVIEW_TOKEN" \
  --cookie "session=$SESSION_ID"

# Compile a tailored AI fix prompt from any audit.json or compare.json
npx @solve-for-x-labs/proofrun fix-prompt .proofrun/audit/audit.json --tool cursor
```

<p align="center">
  <img src="docs/assets/audit-scorecard.png" alt="ProofRun Site Audit 0-100 Scorecard catching WCAG low contrast, leaked NaN copy, small touch targets, and occluded CTAs" width="100%">
</p>

#### 2. Before / After Visual Diff with YIQ Anti-Aliasing & Multi-Region Clustering
```bash
# Compare production vs local preview, filtering 1px font smoothing noise
npx @solve-for-x-labs/proofrun compare https://your-prod.app http://localhost:3000 --ignore-aa --freeze-animations

# Or save a baseline before editing, then compare after changes
npx @solve-for-x-labs/proofrun baseline http://localhost:3000
npx @solve-for-x-labs/proofrun compare http://localhost:3000 --ignore-aa

# Run declarative E2E steps before capturing & auditing
npx @solve-for-x-labs/proofrun compare http://localhost:3000 \
  --step "fill:#email=demo@example.com" \
  --step "click:button[type=submit]" \
  --step "wait:300" \
  --step "assert-text:h1=Order Summary"
```

<p align="center">
  <img src="docs/assets/diff-regions.png" alt="ProofRun Diff Regions heatmap with YIQ anti-aliasing filter enabled" width="100%">
</p>

#### 3. Zero-Install GitHub Actions PR Visual Proof ([GitHub Marketplace](https://github.com/marketplace/actions/proofrun-visual-diff))
Uses `ubuntu-latest`'s pre-installed Chrome — no Playwright install, no external S3 or SaaS keys. Supports Pre-Launch Ship Gate ([examples/ci/ship-gate.yml](examples/ci/ship-gate.yml)), Before/After visual diff ([examples/ci/visual-diff-pr.yml](examples/ci/visual-diff-pr.yml)), full-site Health Score + Annotated Defect PNG audits ([examples/ci/site-audit-pr.yml](examples/ci/site-audit-pr.yml)), and framework starter configs ([examples/starters/](examples/starters/README.md)):

```yaml
- uses: solve-for-x-labs/proofrun@v3
  env:
    GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
  with:
    mode: audit # or "compare" (default) with before-url
    after-url: https://your-preview.example.com
    sitemap: "true"
    explore: "true"
    themes: "light,dark"
    probe-security: "true" # opt-in read-only Supabase RLS, /.env, /.git, *.js.map checks
    min-score: "85"
    receipt: "true"
    post-comment: "true"
    attach: "true"
```

#### 3b. Agency Delivery, Continuous SLA Monitor & Issue Handoff (v2.0–v2.2)
Ship white-labeled client scorecards, print/PDF SHA-256 certificates, multi-client portfolio rollups, continuous SLA monitoring with flake-tolerant retries, interactive auth capture, and Linear/GitHub issue tickets with zero external services:

```bash
# 1. Capture authenticated cookies + localStorage interactively (saved 0600, fail-closed redaction)
npx @solve-for-x-labs/proofrun auth https://app.example.com/login --out .proofrun/auth.json

# 2. White-label audit with SHA-256 sign-off receipt + score-delta gate + SARIF 2.1.0
npx @solve-for-x-labs/proofrun audit https://client.example.com \
  --storage-state .proofrun/auth.json \
  --brand "Your Agency" --client "Acme Corp" \
  --min-score 85 --max-score-drop 5 --baseline-audit ./prev/audit.json \
  --receipt --sarif --viewports 390x844,768x1024,1440x900

# 3. Continuous production SLA monitor with auto-retries + state-transition webhook alerts
npx @solve-for-x-labs/proofrun monitor https://client.example.com \
  --retries 2 --notify-on change --webhook "$SLACK_WEBHOOK_URL" --receipt

# 4. File Linear or GitHub Issues directly from audit/monitor/portfolio findings + AI Fix Prompt
npx @solve-for-x-labs/proofrun issue .proofrun/audit/audit.json --target linear --tool cursor --dry-run

# 5. 1-command Pre-Launch Ship Gate (5-pillar SHIP_READY / DO_NOT_SHIP verdict + receipt)
npx @solve-for-x-labs/proofrun ship https://your-app.example.com --probe-security --sarif

# 6. Audit multiple client URLs in 1 click OR roll up existing audits & verify receipts offline
npx @solve-for-x-labs/proofrun batch "Acme | https://acme.example.com" "Nova | https://nova.example.com" --brand "Your Agency" --receipt --sarif
npx @solve-for-x-labs/proofrun verify-receipt .proofrun/audit/signoff.json
npx @solve-for-x-labs/proofrun portfolio ./clients/* --brand "Your Agency" --out ./portfolio-out
```

#### 4. One-Command AI IDE & MCP Setup (`proofrun setup-ai`)
Wire ProofRun into **Cursor, Claude Code, Windsurf, and VS Code** in one non-destructive command (merges into existing MCP configs without overwriting other servers):

```bash
npx @solve-for-x-labs/proofrun setup-ai --tool all
# or pick specific IDEs: npx @solve-for-x-labs/proofrun setup-ai --tool cursor,claude --dry-run
```

Or add manually to your MCP config:

```json
{
  "mcpServers": {
    "proofrun": {
      "command": "npx",
      "args": ["-y", "@solve-for-x-labs/proofrun", "mcp"]
    }
  }
}
```
Exposes 23 MCP tools (`proofrun_ship`, `proofrun_doctor`, `proofrun_check`, `proofrun_baseline`, `proofrun_compare`, `proofrun_audit`, `proofrun_batch`, `proofrun_monitor`, `proofrun_flow`, `proofrun_links`, `proofrun_launch_readiness`, `proofrun_card`, `proofrun_badge`, `proofrun_sarif`, `proofrun_issue`, `proofrun_fix_prompt`, `proofrun_portfolio`, `proofrun_verify_receipt`, `proofrun_record`, `proofrun_status`, `proofrun_gate`, `proofrun_pixel_check`, `proofrun_pixel_diff`), all honoring `proofrun.config.json` defaults. Includes a root [`server.json`](server.json) manifest for Official MCP Registry discovery.

#### 5. Programmatic TypeScript / ESM SDK
```ts
import { auditSite, compareUrls, compileFixPrompt } from "@solve-for-x-labs/proofrun/sdk";

const audit = await auditSite({
  afterUrl: "http://localhost:3000",
  routes: ["/", "/pricing"],
  ignoreAntialiasing: true,
  flowSteps: [{ action: "click", selector: "button[data-plan=pro]" }]
});

console.log(audit.healthScore, audit.grade, audit.verdict);
const { prompt } = compileFixPrompt(audit.manifest, { targetTool: "lovable", lang: "en" });
```

---

## What ProofRun Verifies Automatically

| Category | Checks Included |
| --- | --- |
| **Visual Diff Engine** | Before/After Slider · Side-by-side · Heatmap, **pure-Node severity-colored defect pin PNGs (`#1`–`#10`)**, **YIQ perceptual anti-aliasing filter** (`--ignore-aa`, `aaPixels`), **16×16 multi-region clustering** (`diffRegions`), deterministic `--freeze-animations`, `--mask`, `--themes light,dark` |
| **Safe Auto-Explore** | Non-destructive interactive state discovery (`--explore`: tabs, accordions, disclosures, menus, modals) with **Fail-Closed destructive guard** blocking delete/pay/checkout/logout/form submits |
| **Accessibility (WCAG 2.1 & 2.5.8)** | **Live CDP keyboard `Tab` focus-order & focus-trap audit** (`--check-keyboard`, WCAG 2.1.1/2.1.2), **low-contrast text** (`< 4.5:1` normal / `< 3:1` large with ancestor alpha compositing), **undersized touch targets** (`< 24×24px`), **unlabeled interactive controls**, **missing `img[alt]`**, **suppressed focus outlines** (`outline: none` without replacement ring) |
| **Broken UI, SEO & Layout Geometry** | **Live Social Share Preview (`X / Slack / LinkedIn / KakaoTalk` link card simulator across CLI, Scorecard, Extension & Web Studio)**, **Pre-launch SEO & document structure** (`noindex-block`, `robots-disallow-all`, `missing-canonical`, `heading-hierarchy`, `missing-html-lang`), **leaked runtime copy** (`undefined`, `$undefined`, `NaN`, `[object Object]`), **dead placeholder links** (`href="#"`, empty `href`, `javascript:void(0)`), **launch metadata** (default `vite.svg` favicon, localhost/relative `og:image`, missing description), **Cumulative Layout Shift** (`CLS > 0.1` via native `PerformanceObserver`), **SSR hydration mismatches**, **blank screen** pixel detector (even on HTTP 200), **mobile horizontal overflow** (`390×844`), **occluded CTA buttons**, **clipped text** |
| **Runtime, Performance & Security** | **Core Web Vitals (`LCP`, `TTFB`, `lcp-lazy-loaded`) & CDP network throttling (`--throttle 4g\|fast-3g\|slow-3g`)**, **HTTP Security Headers (`HSTS`/`CSP`/`X-Frame-Options`/`nosniff` A–F grade) & fail-closed session cookie hygiene (`HttpOnly`/`Secure`/`SameSite`, 0 values persisted)**, **multi-page broken link & asset crawler (`proofrun links`)**, **client-side leaked secret & `service_role` JWT guard** (`leaked-secret`, masked, SARIF `9.8`) + **opt-in Supabase RLS / `/.env` / `/.git` / `*.js.map` probes (`--probe-security`)**, **insecure HTTP form detector**, heavy-asset gate (`> 500KB`), HTTPS Mixed Content & CSP violation classifiers, authenticated `--header` / `--cookie` / `--storage-state`, broken `<img>`, HTTP 4xx/5xx, JS console & page errors |
| **Trust & Provenance** | **Git Freshness Binding** (HEAD + uncommitted/untracked SHA-256 fingerprint), **Open Proof Bundle Protocol v1** ([`schemas/pbp-v1.schema.json`](schemas/pbp-v1.schema.json)), tamper-evident Sign-Off Receipts |

---

## Why ProofRun vs Google Lighthouse & Chrome DevTools MCP

| Capability | ProofRun | Google Lighthouse | Chrome DevTools MCP |
| --- | --- | --- | --- |
| **Annotated Defect Screenshots (`#1`–`#10` pins)** | Built-in pure-Node PNG + interactive HTML pins | None (text selectors only) | Manual raw screenshots |
| **Safe Interactive Auto-Explore (`--explore`)** | Built-in (tabs/modals/accordions, Fail-Closed guard) | Static initial load only | Requires multi-turn LLM scripting |
| **Light + Dark + Mobile Matrix** | 1 command (`--themes light,dark`) | Single viewport/theme per run | Manual per-step orchestration |
| **1-Click AI Fix Prompt (Lovable/v0/Cursor/Claude)** | Deterministic, zero LLM token cost | None | Consumes LLM/vision tokens every turn |
| **Before / After Visual Diff + Git Freshness** | YIQ AA + `diffRegions` + Git SHA binding | None | None |
| **Offline Client Sign-Off (`scorecard.html` + PBP v1)** | Single-file HTML + SHA-256 receipt | Dev-only JSON/HTML | None |

<p align="center">
  <img src="docs/assets/annotated-defects.png" alt="ProofRun pure-Node annotated defect screenshot pinning #1 blocked Pay CTA, #2 leaked $NaN price, and #3 low-contrast VAT hint" width="100%">
</p>

---

## CLI Reference

| Command | Description |
| --- | --- |
| `proofrun init [--ci]` | Auto-detect framework port, create `proofrun.config.json`, and optionally scaffold `.github/workflows/proofrun.yml` |
| `proofrun setup-ai` | Non-destructively wire ProofRun MCP & QA rules into Cursor, Claude Code, Windsurf, and VS Code |
| `proofrun ui` | Launch Local Studio (`http://127.0.0.1:4318`: Compare, Site Audit, SLA Monitor, Portfolio & Vibe Flow tabs, network throttling, keyboard/security toggles, PDF Certificate, Verify Receipt, Issue Draft, SARIF/Badge/CSV/JSON exports) |
| `proofrun ship [url]` | **1-Command Pre-Launch Ship Gate**: combines Site Audit + Broken Links + `robots.txt`/`llms.txt` + Social OG into one 5-pillar `SHIP_READY`/`DO_NOT_SHIP` verdict (`ship.html`, SHA-256 `ship-signoff.json` + PDF cert, `ship-card.svg`, `ship.sarif`, unified `fix-prompt.txt`) |
| `proofrun audit [url] [--watch]` | Multi-route Site QA Audit (`--sitemap`, `--explore`, `--check-keyboard`, `--probe-security`, `--throttle`, `--themes`, `--viewports`, `--storage-state`, `--retries`, `--min-score`, `--baseline-audit`, `--baseline-tag`, `--max-score-drop`, `--brand`, `--client`, `--receipt`, `--sarif`, `--webhook`) |
| `proofrun batch <urls...> [--file]` | Audit up to 20 URLs (`"Client \| https://..."`) in 1 run and generate an executive Agency Portfolio (`portfolio.html`, `qa-card.svg`, SHA-256 `portfolio-signoff.json` + PDF cert, SARIF & cross-site `fix-prompt.txt`) |
| `proofrun flow <flow.json>` | Replay a recorded PBP v1 Vibe Flow across Desktop & Mobile (`--baseline-flow` pixel diff, `--throttle`, Playwright `.spec.ts` export) |
| `proofrun links <url>` | Zero-dep multi-page broken link & asset crawler (`--max-pages`, `--external`, `--sarif`, `--receipt`, SSRF-safe) |
| `proofrun launch-readiness <url>` | Check `/robots.txt` (`Disallow: /` guard), `Sitemap:`, and `/llms.txt` AI-agent discoverability (`--strict`, `--json`) |
| `proofrun monitor [url]` | Continuous production SLA monitor (`monitor.html`, rolling uptime %, `--retries` flake recovery, `--notify-on change` alerts) |
| `proofrun auth <url> --out <file>` | Zero-config interactive Chrome login capture saving `cookies` + `localStorage` (`0600` Playwright-compatible `storageState`) |
| `proofrun issue [manifest]` | File Linear or GitHub Issues directly from `audit.json` / `monitor.json` / `portfolio.json` with AI Fix Prompts |
| `proofrun portfolio <audit-or-dir...>` | Roll up multiple client/project audits or monitors into `portfolio.html`, `portfolio.md`, `portfolio-signoff.json`, and 1200×630 `qa-card.svg` |
| `proofrun verify-receipt <signoff.json>` | Offline SHA-256 integrity verification for tamper-evident client sign-off receipts |
| `proofrun sarif [audit.json\|compare.json]` | Export OASIS SARIF 2.1.0 (`results.sarif`) for GitHub Code Scanning / CI security tabs |
| `proofrun compare <before> <after>` | Desktop + Mobile visual diff, DOM/WCAG/CLS/dead-link audit, `report.html`, `pr-comment.md` |
| `proofrun baseline [url]` | Save a local Before baseline before editing UI |
| `proofrun compare [after]` | Compare current URL against the saved baseline |
| `proofrun fix-prompt [file]` | Compile 1-click AI fix prompt (`--tool universal\|lovable\|v0\|cursor\|claude-code`) |
| `proofrun card [file]` | Generate 1200×630 shareable QA Verification Card SVG (`--theme light\|dark`, `--lang ko\|en`, auto-saved as `qa-card.svg`) |
| `proofrun pr [--post --attach]` | Output or post GitHub PR visual proof comment with attached screenshots (`compare.json` & `audit.json`) |
| `proofrun doctor [--check-url]` | Check Node 22+, Git, `proofrun.config.json`, system Chrome/Brave/Edge/Arc, and optional dev-server reachability |
| `proofrun mcp` | Start stdio JSON-RPC 2.0 MCP server for AI coding agents |
| `proofrun hook claude` | Fail-closed Stop / PreToolUse guard blocking unverified or stale commits/pushes |

---

## Community & Contributing

- **Questions & Show-and-Tell**: Join [GitHub Discussions](https://github.com/solve-for-x-labs/proofrun/discussions)
- **Contribute**: Read [CONTRIBUTING.md](CONTRIBUTING.md) and explore [`good first issue`](https://github.com/solve-for-x-labs/proofrun/labels/good%20first%20issue) tickets (zero runtime dependencies, pure Node 22+ & Vanilla Web APIs)
- **Security**: See [SECURITY.md](SECURITY.md) for our fail-closed zero-telemetry architecture and private vulnerability reporting
- **Verified with ProofRun Badge**: Run `npx @solve-for-x-labs/proofrun badge` to generate your live `badge.svg`, or paste this into your project README:
  ```markdown
  [![Verified with ProofRun](https://img.shields.io/badge/verified%20with-ProofRun-047857?style=flat-square)](https://github.com/solve-for-x-labs/proofrun)
  ```
- If ProofRun saves you from shipping a broken layout or open database table, consider giving the repo a **Star** so more vibe-coders and teams can discover it.

## Requirements & License

- **Node.js 22+** (uses built-in WebSocket, `node:test`, `node:zlib`, `node:crypto` — 0 runtime dependencies)
- **Chrome, Brave, Edge, or Arc** installed locally (or optional Playwright fallback in CI)
- **MIT License** · [CHANGELOG](CHANGELOG.md) · [Agency & Client QA Playbook](docs/AGENCY-QA-PLAYBOOK.md) · [Open Proof Bundle Protocol v1](schemas/pbp-v1.schema.json)
