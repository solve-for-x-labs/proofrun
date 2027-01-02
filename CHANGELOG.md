# Changelog

## 4.2.0

**"Proof, not vibes. — Don't let AI ship blind."**

- **Git-Bound Browser Truth Gate (`proofrun guard`, `PR #331`)**:
  - Adds 1-command `npx @solve-for-x-labs/proofrun guard [--git-hook]` (`bin/guard.mjs`) to non-destructively wire Claude Code `Stop` + `PreToolUse(Bash)` guard hooks, install concise `SKILL.md`, and optionally install an idempotent `.git/hooks/pre-push` hook.
  - Wires live Chrome `.proofrun/ship/ship.json` (plus `audit.json` / `compare.json` / `evidence.json`, most recently modified wins) with `.proofrun/`-ignored Git diff fingerprints into `bin/hook.mjs` (`evaluateClaudeHook`) and `bin/mcp.mjs` (`inspectEvidenceStatus`).
  - Extends `isGatedBashCommand` to gate cloud deploy commands (`vercel --prod`, `vercel deploy`, `wrangler deploy`, `netlify deploy`, `fly deploy`) alongside `git push`, `gh pr create/merge`, and `npm/pnpm publish`.
- **Reproducible Real-Chrome & Pixel Benchmarks (`scripts/bench-templates.mjs`, `docs/BENCHMARKS.md`)**:
  - Adds 1-command 5-archetype real-Chrome Ship Gate benchmark proving **5/5 accuracy (0% false positives on clean control)** at **`2.25s` median** wall time and **`50.82ms` mobile / `135.21ms` desktop** pure-Node YIQ pixel diff (`$0` LLM cost, `0` runtime deps).
- **Full-Surface `"Proof, not vibes."` Brand & Visual Overhaul**:
  - Refreshes real-Chrome `banner-light.png`, `banner-dark.png`, `social-og-1280x640.png`, and `187KB` 12-second `demo-loop.gif`.
  - Unifies `"Proof, not vibes. — Don't let AI ship blind."` across EN / KO / JA / ZH-CN READMEs, Web Studio (`docs/index.html`), Chrome Extension Side Panel & manifest, Local Studio (`bin/ui.mjs`), Ship HTML report (`bin/ship.mjs`), CLI, `SKILL.md`, `AGENTS.md`, and `llms.txt`.

## 4.1.0

**"Global Launch Edition — English-First, True 0-Deps, Pick & Fix Element."**

- **Global English-First + Browser Auto-Detect (`PR #329`)**:
  - Switches default CLI, report, and PR comment language across all modules to `en` (preserving `--lang ko` and `proofrun.config.json`).
  - Adds `navigator.language` auto-detection (`ko` for Korean browsers, `en` globally) across `docs/index.html`, `viewer/index.html`, `bin/ui.mjs`, and `extension/sidepanel/sidepanel.js`.
- **True Zero Dependencies & 5.2× Slimmer npm Package**:
  - Removes `optionalDependencies.playwright` from `package.json` and excludes `docs/` marketing assets from the published CLI tarball (`3,197KB -> 611KB`).
- **Chrome Extension v4.1 — Focus Tab, Pick & Fix Element & Error Capture**:
  - Ports all 5 deterministic AI Slop / UI Focus rules, `Focus Score`, `sb_secret_` secret detection, and plain-language titles into `extension/content/audit-overlay.js` and `extension/sidepanel/`.
  - Adds interactive **Pick Element** mode capturing CSS selector, bounding box, computed styles, React component hint, and passive JS/HTTP 4xx–5xx errors into a 1-click AI fix prompt.
- **3-Second CLI, Agent Ecosystem & Global 4-Language READMEs**:
  - `proofrun ship` auto-detects running local dev servers (`3000/5173/4321/8080/4173/8000`); zero-arg `proofrun` prints a concise quickstart card.
  - Adds `.claude-plugin/marketplace.json`, subpath `llms.txt`/`robots.txt` fallback in `bin/launch-readiness.mjs`, `sb_secret_` detection across CLI/extension, and `opencode`/`cline`/`copilot` aliases in `bin/install-skills.mjs`.
  - Adds browser-local **Instant Focus Check** in `docs/index.html`, refreshes `docs/assets/extension-sidepanel-pins.png` (`1280x800`) and `docs/assets/pr-comment-preview.png`, and adds `README.ja.md` and `README.zh-CN.md` alongside VS Code/Cursor 1-click MCP install buttons and competitive benchmarks.

## 4.0.1

- **Agent-Native & Self-Dogfooding Completeness (`PR #319`)**:
  - Adds root `AGENTS.md`, root `llms.txt`, and live GitHub Pages `docs/llms.txt`, `docs/robots.txt`, and `docs/sitemap.xml`.
  - Updates `docs/index.html` Open Graph metadata to the `v4` slogan and `social-og-1280x640.png` card.
  - Embeds a 12-second real-Chrome animated demo (`docs/assets/demo-loop.gif`), CI status badge, and `npx skills add solve-for-x-labs/proofrun` across `README.md` and `README.ko.md`.
- **GitHub Action `strict-slop` Input & Repo Governance (`PR #318`, `#319`)**:
  - Adds `strict-slop` input (`INPUT_STRICT_SLOP`) to `action.yml` forwarding `--strict-slop` across `ship`, `audit`, `batch`, and `compare`.
  - Adds `.github/dependabot.yml` and `.github/release.yml`, refreshes `docs/NON-DEV-GUIDE.md`, `CONTRIBUTING.md`, and CLI `--help` to `v4`, removes obsolete prototype `docs/WAVE-0.md` / `WAVE-1.md`, and completes `/api/audit` + `/api/compare` config inheritance in `bin/ui.mjs`.

## 4.0.0

**"Less clutter. Zero broken launches."**

- **Deterministic AI Slop & UI Focus Auditor (`bin/slop-audit.mjs`, `PR #313`)**:
  - Adds 5 zero-LLM-cost, high-precision clutter detectors (`slop-placeholder-copy`, `slop-raw-syntax-leak`, `slop-parenthetical-ui`, `slop-pill-clutter`, `slop-duplicate-cards`) plus `lintStaticHtmlSimplicity()`.
  - Promotes `proofrun ship` to **6 pre-launch pillars** with the new **Focus & Clean UI** pillar (advisory `WARN` + AI fix prompt by default; hard `DO_NOT_SHIP` exit `3` under `--strict-slop` / `strictSlop: true`).
  - Wires `strictSlop` across CLI, MCP (`proofrun_ship`, `proofrun_audit`, `proofrun_compare`, `proofrun_batch`), SDK (`@solve-for-x-labs/proofrun/slop-audit`), and TypeScript declarations.
- **Token-Efficient Agent Skill Installer (`bin/install-skills.mjs`, `skills/proofrun/SKILL.md`, `PR #314`)**:
  - Adds `proofrun install --skills[=agents|claude|cursor|windsurf|all] [--global] [--dry-run] [--json]` for non-destructive installation of ProofRun's concise `SKILL.md` workflow (`ship --strict-slop`, `audit --watch`, `record`).
- **4-Surface Non-Developer UX Overhaul & Zero-Parenthesis CI Gate (`PR #315`)**:
  - Replaces fake `PayFlow` SVG wireframes in `docs/index.html` and `viewer/index.html` with real Chrome-rendered screenshots (`docs/assets/demo-before.png`, `demo-after.png`, `demo-diff.png`), links directly to the live Chrome Web Store listing, and collapses secondary demos and CLI blocks behind `<details>` disclosures.
  - Simplifies Local Studio (`bin/ui.mjs`), adaptive `light-dark()` `ship.html` (`bin/ship.mjs`), and the Chrome Extension MV3 Side Panel (`extension/sidepanel/`) to remove parenthetical UI clutter and technical chip walls by default, plus adds live AI slop detection to `extension/content/audit-overlay.js`.
  - Locks simplicity permanently via `test/ui-simplicity.test.mjs` (`100/100 Grade A` & `100/100 Focus`).
- **Streamlined 124-Line README & Visual Rebrand (`PR #316`)**:
  - Ships light/dark `<picture>` README banners, visual stack comparison graphic, `1280×640` GitHub Social Preview OG card, and concise bilingual docs linking the live Chrome Web Store extension, npm package, GitHub Marketplace Action, and `SKILL.md` installer.
- **Config, CLI, Studio & MCP Parity Hardening (`PR #251`–`#312`)**:
  - Honors static-host `<meta http-equiv="Content-Security-Policy">` & `<meta name="referrer">` tags, unifies `retries`, `strictSecurityProbes`, `colorScheme`, `throttle`, `storageState`, `viewports`, and `maskSelectors` inheritance across CLI, MCP schemas, GitHub Action, and Local Studio APIs.

## 3.10.0

- **Local Studio 1-Click Pre-Launch Ship Gate UI, API & History Hydration (`bin/ui.mjs`, `PR #241`–`#244`)**:
  - Adds a 1-click **Run Ship Gate** trigger (`#shipGateBtn`) inside Local Studio (`proofrun ui`) calling `POST /api/ship` and rendering an interactive 5-pillar `SHIP_READY` / `DO_NOT_SHIP` table, collapsible Unified AI Fix Prompt, live SHA-256 Receipt Verification, PDF Certificate, Share Card SVG, and SARIF/CSV/JSON exports.
  - Exposes `GET /api/ships/:runId` and `/runs/:runId/ship.{html,json,sarif}` artifact routes, surfaces `ship.json` and `links.json` runs in `GET /api/runs` & the Run History dropdown, and auto-hydrates the latest Ship Gate run on reload.
- **Full `proofrun-ship-check` Ecosystem Parity Across Every Surface (`PR #220`–`#236`, `#238`–`#240`)**:
  - Adds `proofrun-ship-check` and `proofrun-link-audit` to `schemas/pbp-v1.schema.json` and `validateProofBundle()` in `@solve-for-x-labs/proofrun/sdk`.
  - Adds webhook notification alerts (`--webhook` / canonical `webhookUrl` in `proofrun.config.json`) and authenticated `--storage-state` support across `runShipCheck`, CLI `proofrun ship`, MCP `proofrun_ship`, GitHub Action `mode: ship`, and Local Studio `/api/ship`.
  - Completes `proofrun-ship-check` support and unified default manifest / receipt auto-discovery across `explain`, `report`, `card`, `badge`, `notify`, `sarif`, `issue`, `pr`, `receipt`, `verify-receipt`, `portfolio`, `fix-prompt`, and Studio CSV/Markdown exports.
- **30-Second Quickstart & Real `DO_NOT_SHIP` Report Showcase (`README.md`, `README.ko.md`, `PR #237`)**:
  - Places a single-command `npx @solve-for-x-labs/proofrun ship <url>` quickstart and real `docs/assets/ship-gate-report.png` screenshot right below the README header badges.

## 3.9.0

- **1-Command Pre-Launch Ship Gate (`bin/ship.mjs`, `proofrun ship <url>`, `proofrun_ship` MCP, `action.yml` `mode: ship`, Web Studio viewer, `PR #218`)**:
  - Combines Site Audit (Visual/Mobile Layout, WCAG/Core Web Vitals, Security/Secrets/Headers, Social Share Preview), Multi-Page Broken Link Crawler, and Production Launch Readiness (`robots.txt` / Sitemap / `/llms.txt`) into one executive **`SHIP_READY` / `DO_NOT_SHIP`** 5-pillar verdict (`ship.html`, PBP v1 `ship.json`, tamper-evident SHA-256 `ship-signoff.json` + printable PDF `ship-signoff.html`, branded `ship-card.svg`, `ship-badge.svg`, merged `ship.sarif`, copy-paste `<meta>` OG tags, and unified `fix-prompt.txt`).
  - Exposes CLI `proofrun ship [<url>]` (exit `0` on `SHIP_READY`, exit `3` on `DO_NOT_SHIP`), GitHub Action `mode: ship` (`ship-path` output + Step Summary), TypeScript/ESM SDK exports (`runShipCheck`, `buildShipPillars`, `renderShipReportHtml`), and drag-and-drop `proofrun-ship-check` rendering in the Zero-Install Web Studio (`docs/index.html`).
- **Chrome Extension (MV3) Launch Readiness & Same-Origin Broken Link Probes (`extension/`, `PR #217`)**:
  - Extends the strictly opt-in single-origin Security Probe with `/robots.txt` (`Disallow: /` staging disaster guard), `/llms.txt` detection, and passive same-origin broken link/image (`404`/`500`) verification plus live Side Panel KPI chips (`Robots`, `llms.txt`, `Links`) with zero new manifest permissions.
- **23 Stdio MCP Tools & Batch Portfolio Fallbacks (`bin/mcp.mjs`, `bin/setup-ai.mjs`, `PR #215`, `#216`, `#218`)**:
  - Exposes `proofrun_badge` (tool #22) and `proofrun_ship` (tool #23) via the Official MCP Registry (`io.github.solve-for-x-labs/proofrun`), adds `.proofrun/batch/portfolio.json` default manifest fallback across CLI & MCP, and updates `proofrun setup-ai` rules for Cursor, Claude Code, Windsurf, and VS Code.

## 3.8.0

- **Zero-Dependency Multi-URL Batch QA Auditor & Agency Portfolio Generator (`bin/batch.mjs`, `proofrun batch`, `proofrun_batch` MCP, Local Studio `/api/batch`, `action.yml` `mode: batch`, `PR #213`)**:
  - Audits up to 20 URLs (with optional `Client Name | https://...` labels or `--file urls.txt`) in one command with per-site fail-closed isolation, automatically rolling every site into a branded executive portfolio (`portfolio.html`, `portfolio.json`, `portfolio.md`, `portfolio-card.svg`, `portfolio-badge.svg`, tamper-evident SHA-256 `portfolio-signoff.json` + printable PDF `portfolio-signoff.html`, `portfolio.sarif`), `batch.json`, and a unified cross-site `fix-prompt.txt`.
  - Adds a multi-URL batch input directly inside Local Studio's Portfolio tab (`POST /api/batch`), registers the 21st MCP tool `proofrun_batch`, and wires GitHub Action `mode: batch` (`urls` input + `portfolio-path` output).
- **Interactive 4-Platform Social Share Card Simulator (`X / Slack / LinkedIn / KakaoTalk`) + 1-Click Copy `<meta>` OG Tags (`PR #212`)**:
  - Adds an accessible, single-row keyboard-navigable platform switcher (`X` / `Slack` / `LinkedIn` / `KakaoTalk`) and 1-click **Copy `<meta>` OG Tags** (`buildOgFixMetaTags()` in `bin/compare.mjs` & `bin/sdk.mjs`) across the Chrome Extension MV3 Side Panel, HTML Site Audit Scorecard, Zero-Install Web Studio, and Local Studio (`bin/ui.mjs`, now surfacing both `socialPreview` and `launchReadiness` telemetry).
- **21 Stdio MCP Tools (`proofrun_card`, `proofrun_sarif`, `proofrun_batch`, `PR #211`, `#213`)**:
  - Exposes `proofrun_card` (1200×630 shareable QA card SVG), `proofrun_sarif` (OASIS SARIF 2.1.0), and `proofrun_batch` (multi-site agency batch QA) directly to Cursor, Claude Code, Windsurf, and VS Code via the Official MCP Registry (`io.github.solve-for-x-labs/proofrun`).

## 3.7.0

- **Live Social Share Preview (`X / Slack / LinkedIn / KakaoTalk`) Across CLI, Scorecard, Chrome Extension & Web Studio (`bin/compare.mjs`, `bin/audit.mjs`, `extension/`, `docs/index.html`, `PR #209`)**:
  - Added zero-extra-request `buildSocialPreview()` extraction (`domAudit.socialPreview`, exported from `@solve-for-x-labs/proofrun/sdk` and typed in `types/index.d.ts` + `schemas/pbp-v1.schema.json`) classifying `og:title`, `og:description`, `og:image`, `twitter:card`, `og:site_name`, and `canonical` into `ready | missing | localhost | relative` while stripping unsafe URL schemes.
  - Renders collapsible live link-preview cards (`referrerPolicy="no-referrer"`, broken-image fallback, auto-expanded when OG metadata needs polish) in HTML Scorecards (`scorecard.html`, with `robots.txt` & `llms.txt` badges), Chrome Extension Side Panel (zero new permissions), and the Zero-Install Web Studio (`docs/index.html`, plus `proofrun-launch-readiness` drag-and-drop support).
- **Standalone Launch Readiness CLI, 18th MCP Tool & GitHub Action Mode (`bin/proofrun.mjs`, `bin/mcp.mjs`, `action.yml`, `PR #202`, `#203`, `#207`, `#210`)**:
  - Added `proofrun launch-readiness <url>` CLI command, 18th MCP tool `proofrun_launch_readiness`, and GitHub Action `mode: launch-readiness` (`launch-readiness-path` output) to catch accidental staging `robots.txt` `Disallow: /` disasters and inspect `Sitemap:` / `/llms.txt` discoverability in seconds.
- **Full `proofrun-link-audit` & `proofrun-url-check` Ecosystem Parity & Unified Manifest Fallbacks (`PR #196`–`#201`, `#204`–`#206`, `#208`)**:
  - Extended `card`, `fix-prompt`, `issue`, `pr`, `receipt`, `portfolio`, `sarif`, `notify`, and Local Studio CSV/Markdown exports to support `proofrun-link-audit` and `proofrun-url-check` bundles with unified default manifest fallbacks across CLI and MCP, and declared all remaining SDK exports in `types/index.d.ts`.
- **Positioning & Zero-Install Onboarding Upgrade (`README.md`, `README.ko.md`, `docs/index.html`, `PR #195`)**:
  - Added animated 4-step Vibe-QA loop (`docs/assets/vibe-qa-loop.svg`), above-the-fold competitive matrix, unified Web Studio trust strip, and complete Open Graph / Twitter Card metadata.

## 3.6.0

- **Official MCP Registry (`registry.modelcontextprotocol.io`) Automated OIDC Publishing (`server.json`, `package.json`, `.github/workflows/publish-npm.yml`)**:
  - Added `mcpName: "io.github.solve-for-x-labs/proofrun"` to `package.json`, upgraded `server.json` to the `2025-12-11` schema with strict `<= 100`-character validation, and wired Cosign-verified `mcp-publisher` (`github-oidc`) into GitHub Releases so every release automatically publishes to both **npm (with Sigstore Provenance)** and the **Official MCP Registry** with zero stored secrets.
- **Open-Source Community Governance & 1280×800 Live Extension Hero Showcase (`PR #189`)**:
  - Upgraded `CONTRIBUTING.md`, `SECURITY.md`, added `CODE_OF_CONDUCT.md` (Contributor Covenant v2.1), YAML GitHub Issue Forms (`.github/ISSUE_TEMPLATE/`), enabled GitHub Discussions, opened `good first issue` onboarding tickets, and added a real 1280×800 Chrome CDP Side Panel + `#1–#3` Defect Pins showcase screenshot (`docs/assets/extension-sidepanel-pins.png`) for both README and Chrome Web Store.

## 3.5.1

- **AI Fix Prompt Support for `proofrun-url-check` Manifests (`bin/fix-prompt.mjs`, `PR #186`)**: Compiles actionable bilingual AI fix prompts directly from single-URL `evidence.json` check runs.
- **Automated Tokenless npm OIDC Trusted Publishing with Provenance (`.github/workflows/publish-npm.yml`, `PR #187`)**: Publishes new releases straight from GitHub Releases via OpenID Connect provenance attestation with zero long-lived secrets.

## 3.5.0

- **Local Studio 6th Launch Tab (`Broken Links`) & Zero-Install Web Studio `proofrun-link-audit` Viewer (`bin/ui.mjs`, `docs/index.html`, `PR #184`)**:
  - Adds a 6th horizontal-scrolling keyboard-accessible **Broken Links** tab (`POST /api/links`) inside `proofrun ui` with responsive semantic broken-link tables (`links.html`, `links.json`, `links.sarif`, `signoff.html`, `receipt.json`, and 1-click AI Fix Prompt).
  - Adds native drag-and-drop `proofrun-link-audit` inspection and a 1-click **Try Broken Links** (`#tryLinksDemoBtn`) demo inside the serverless Web Studio (`docs/index.html`).
- **Production Launch Readiness Auditor — `robots.txt` Disallow-All Disaster Guard & `/llms.txt` Telemetry (`bin/launch-readiness.mjs`, `PR #185`)**:
  - Inspects `/robots.txt` once per origin (skipping localhost unless `--strict`) to block the #1 post-launch SEO disaster — staging `User-agent: *` + `Disallow: /` accidentally shipped to production (`robots-disallow-all`, SARIF error, plain-language KO/EN `explain`, and exact `public/robots.txt` / Next.js `app/robots.ts` AI Fix Prompt) while rejecting SPA HTML 200 fallbacks.
  - Passively reports `hasSitemapDirective` and `/llms.txt` AI-agent discoverability (`domAudit.launchReadiness`) with zero false positives.
- **Chrome Extension Live HTTP Security Headers Grade Chip & Audit (`extension/`, `PR #185`)**:
  - Inspects main-document HTTP security headers (`HSTS`, `CSP`, `X-Frame-Options`/`frame-ancestors`, `X-Content-Type-Options`, `Referrer-Policy`) during opt-in single-origin Security Probes with zero new permissions, surfacing a live `Headers A/B/C/F` chip alongside `LCP`, `TTFB`, and `CLS` in the Side Panel and emitting `missing-security-headers` findings with copy-paste `vercel.json`/`next.config.mjs` fixes.

## 3.4.1

- **Fix Chrome CDP Disk-Cache Security Header Stripping (`bin/cdp.mjs`)**: Preserves live network `Strict-Transport-Security` and other OWASP security headers across multi-surface (`desktop` + `mobile`) navigations when Chromium serves subsequent surfaces from its HTTP disk cache (`fromDiskCache` / `304`), merges raw wire headers from `Network.responseReceivedExtraInfo`, and disables disk cache while active `--throttle` emulation is enabled so mobile throttling never bypasses simulated bandwidth/latency.
- **Web Studio Privacy Policy Footer Link (`docs/index.html`)**: Links directly to `./privacy.html` in the footer so users, Chrome Web Store reviewers, and `proofrun links` automatically discover and verify both pages.

## 3.4.0

- **Zero-Dependency Multi-Page Broken Link & Asset Crawler (`bin/links.mjs`, `proofrun links`, `proofrun_links` MCP, `action.yml` `mode: links`)**:
  - Crawls same-origin HTML pages via breadth-first search (`--max-pages`, `--max-links`, optional `--external`), verifying every `<a href>`, `<img src>`, `<script src>`, and `<link rel="stylesheet" href>` with SSRF private/metadata IP protection (`isSafeCrawlTarget`), automatic `405`/`501` `HEAD`→`GET` fallback, external `403`/`429` rate-limit warning classification, self-contained `links.html`, PBP v1 `links.json`, optional OASIS SARIF 2.1.0 (`--sarif`), tamper-evident SHA-256 Sign-Off Certificate (`--receipt`), and copy-paste bilingual AI Fix Prompt.
- **Zero-Extra-Request HTTP Security Headers & Fail-Closed Session Cookie Hygiene (`bin/security-headers.mjs`, `PR #179`)**:
  - Inspects main-document response headers and `Set-Cookie` attributes straight from the existing Chrome CDP navigation (`resp.headers()`) with zero extra requests, scoring `A`/`B`/`C`/`F` (`Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`) and flagging `missing-security-headers` (public HTTPS missing HSTS, or clickjacking/`nosniff` missing on auth/checkout pages — zero false positives on localhost & static pages) and `insecure-cookie` (auth/session cookies missing `HttpOnly`, `Secure`, or `SameSite` — 0 cookie values ever persisted), complete with SARIF (`CWE-693` / `CWE-614`) and exact `vercel.json`/`next.config.mjs` AI fix prompts.
- **Web Studio CWV & Security Header Inspector + Executive PDF Certificate Coverage Matrix (`docs/index.html`, `bin/receipt.mjs`, `PR #180`)**:
  - Displays live `LCP`, `TTFB`, and `Headers A/B/C/F` pills inside the zero-install Web Studio bundle inspector, upgrades the 1-click Bug Audit Demo with live CWV + Security Headers + Supabase RLS SQL findings, and adds a 5-domain bilingual Verification Coverage Matrix (Visual & Responsive, WCAG 2.1 & Keyboard, Core Web Vitals, Security & Privacy, SEO & Launch Metadata) to printable A4 PDF Sign-Off Certificates.
- **SVG Health Badges for `proofrun-url-check` Manifests (`bin/badge.mjs`, `PR #181`)**: Extends `proofrun badge` to render SVG status badges directly from single-URL `evidence.json` check runs.

## 3.3.0

- **Zero-Dependency Native Chrome CDP Network Throttling Presets (`--throttle 4g|fast-3g|slow-3g|offline`, `bin/cdp.mjs`)**:
  - Emulates real cellular latency and bandwidth directly via Chrome DevTools Protocol `Network.emulateNetworkConditions` across `proofrun compare`, `proofrun audit`, `proofrun flow`, `proofrun.config.json`, Local Studio (`#throttleSelect`), MCP tools (`proofrun_compare`, `proofrun_audit`, `proofrun_flow`), and GitHub Action (`throttle` input) — catching mobile Core Web Vitals (`LCP`/`TTFB`) bottlenecks before launch.
- **1-Click GitHub Actions CI Workflow Generator (`proofrun init --ci`, `generateCiWorkflowYaml`)**:
  - `npx @solve-for-x-labs/proofrun init --ci` auto-detects project frameworks (Next.js, Vite, Astro, Nuxt, SvelteKit, CRA), scaffolds `proofrun.config.json`, and writes a ready-to-commit `.github/workflows/proofrun.yml` pinned to `solve-for-x-labs/proofrun@v3` with PR comments, SARIF Code Scanning, keyboard/security probes, and optional network throttling.

## 3.2.0

- **Core Web Vitals (`LCP`, `TTFB`, `lcp-lazy-loaded`) & WCAG 1.3.1 / 1.3.5 Auditing (`bin/compare.mjs`, `extension/`, `PR #176`, `#177`)**:
  - Measures real browser **Largest Contentful Paint (`LCP`)**, **Time to First Byte (`TTFB`)**, and **Cumulative Layout Shift (`CLS`)** with zero runtime dependencies via native `PerformanceObserver` and Navigation Timing APIs.
  - Detects `lcp-slow` (`> 2500ms`), `ttfb-slow` (`> 800ms`), `lcp-lazy-loaded` (above-the-fold hero `<img>` erroneously using `loading="lazy"` instead of `fetchpriority="high"`), `missing-main-landmark` (WCAG 1.3.1), and `form-missing-autocomplete` (WCAG 1.3.5 on personal-data inputs with exact recommended `autocomplete` tokens), wired end-to-end across scoring, defect PNG pins, SARIF, QA cards, plain-language `explain`, AI fix prompts, and live Chrome Extension Web Vitals KPI chips.
- **Multi-Step Vibe Flow Visual Regression Diff (`bin/flow.mjs`, `--baseline-flow`, `proofrun_flow`, `action.yml`)**:
  - Compare checkpoint and final screenshots from any multi-step user journey (`Login → Dashboard → Checkout`) against a baseline flow directory (`--baseline-flow <dir> --max-diff-ratio 0.01 --ignore-antialiasing`), generating per-step red diff heatmaps and `diff-threshold` verdicts inside `flow-result.json` and `flow-report.html`.
- **Local Studio 5th Launch Tab — Interactive `Vibe Flow` Runner (`bin/ui.mjs`)**:
  - Paste or drop recorded `proofrun-flow.json` bundles (or launch the 1-click Sample Flow), navigate launch tabs via keyboard arrow keys, replay live in Chrome CDP, inspect `matchedBy` semantic locator pills, open HTML reports (`/runs/:id/flow-report.html`), and copy Playwright `.spec.ts` or AI fix prompts in one click.
- **Shareable QA Cards for `proofrun-url-check` Bundles (`bin/card.mjs`, `PR #175`)**: Extended `proofrun card` to render editorial 1200×630 cards directly from single-URL `evidence.json` check runs.

## 3.1.0

- **Point-and-Click No-Code Vibe Flow Recorder & Resilient Replay (`bin/flow.mjs`, `extension/`, `PR #172`, `#173`)**:
  - **Chrome Extension `Record Flow` Tab**: Click through any user journey (Login, Pricing, Checkout) to capture clicks, inputs, selects, and assertions using 6-tier resilient semantic locators (`data-testid` → ARIA `role`+`name` → `<label>` → `placeholder` → visible text → `cssFallback`) that survive Tailwind and DOM rewrites from Lovable, v0, Bolt, Cursor, and Claude Code. Passwords, card numbers, OTPs, and tokens are auto-redacted (`$PROOFRUN_SECRET_N`) and never persisted.
  - **Live Semantic Replay & 1-Click Playwright `.spec.ts` Graduation**: Replay recorded flows visibly on the active tab, run them headless across Desktop & Mobile via `proofrun flow <flow.json>`, `proofrun_flow` MCP (16th stdio tool), Local Studio `POST /api/flow`, or GitHub Action `mode: flow` (`flow-file`), and export clean idiomatic Playwright TypeScript (`getByRole` / `getByLabel` / `getByTestId`) in one click.
  - **Web Studio Vibe Flow Viewer & Chrome Web Store Promo Kit (`docs/index.html`, `scripts/generate-cws-promo.mjs`)**: Drop any `proofrun-flow` or `proofrun-flow-result` JSON into the browser Web Studio (or click **Try Vibe Flow**) to inspect step timelines and copy Playwright `.spec.ts` with zero install; includes ready-to-upload `440×280` and `1400×560` Chrome Web Store promo tiles.

## 3.0.1

- **Fix Keyboard Audit Scroll Restoration (`bin/compare.mjs`)**: `runKeyboardFocusAudit()` now captures `window.scrollX`/`scrollY` before Tab traversal and restores scroll position, blurs focus, and awaits animation-frame paint in `finally`, preventing false blank mobile screenshots when `--check-keyboard` tabs down to below-the-fold footer links.
- **Privacy Policy WCAG 2.5.8 & OG Meta Polish (`docs/privacy.html`)**: Adds `og:image` metadata and `28px` minimum link target height so both the live Web Studio and Privacy Policy pages pass `--check-keyboard --probe-security` at `100/100 Grade A`.

## 3.0.0

- **Zero-Dependency Chrome Extension (Manifest V3) — 1-Click Live Page QA (`extension/`, `PR #169`)**:
  - **Chrome Side Panel + Live Shadow-DOM `#1–#N` Defect Pin Overlay**: Click the ProofRun toolbar icon on any live tab (Lovable, v0, Bolt, `localhost`, or logged-in production SaaS) to audit visual layout, WCAG 2.1 AA contrast, `<24x24px` touch targets, unlabeled controls, dead links, occluded CTAs, broken copy (`$NaN`/`undefined`), SEO/meta, fail-closed masked client secrets, and insecure HTTP forms with zero CLI setup and zero server cost.
  - **Zero Scary Install Warnings**: Requests only `activeTab`, `scripting`, `sidePanel`, `storage` at install time, with single-origin `optional_host_permissions` requested synchronously on-demand for re-audits or opt-in read-only security probes.
  - **1-Click Share & Sign-Off**: Generates Lovable/v0/Cursor/Claude Code AI Fix Prompts (including exact Supabase RLS SQL), 1200×630 Shareable QA Card PNGs via Canvas, canonical PBP v1 SHA-256 Sign-Off Receipts (cryptographically verified by `proofrun verify-receipt`), printable PDF Sign-Off Certificates, KO/EN + Light/Dark/System themes, and optional White-Label Brand/Client settings stored strictly on-device.
- **Passive Supabase Detection & Opt-In Read-Only Vibe-Coding Security Probes (`bin/security-probes.mjs`, `--probe-security`, `PR #168`)**:
  - Passively detects Supabase project URLs across inline & cached same-origin JS bundles with zero extra network requests (`domAudit.supabaseDetected` / sanitized `supabaseProjectUrl`).
  - Opt-in `--probe-security` (CLI, `proofrun.config.json`, Local Studio, MCP, GitHub Action, and 1-click Side Panel banner) runs strictly read-only `GET` probes for `supabase-rls-open` (max 3 high-risk prioritized tables, `limit=1`, 0 row PII persisted, exact `ALTER TABLE public."<table>" ENABLE ROW LEVEL SECURITY;` SQL in AI fix prompts, SARIF `9.8` `CWE-284`), `exposed-env` (`/.env`, rejects SPA HTML 200 fallbacks, 0 file contents persisted, SARIF `9.8`), `exposed-git` (`/.git/HEAD`, SARIF `9.1`), and `exposed-sourcemap` (`*.js.map`, SARIF `5.3`).
- **Pure-Node Chrome Web Store Packager & Compliance Kit (`scripts/build-extension.mjs`, `CHROMEWEBSTORE.md`, `docs/privacy.html`)**:
  - `npm run build:extension` validates MV3 manifest, real PNG icon dimensions (`16×16`, `48×48`, `128×128`), and strict CSP before writing a reproducible PKZIP archive (`dist/proofrun-extension-v3.0.0.zip`) with zero external binaries.
  - Publishes live zero-telemetry Privacy Policy (`https://solve-for-x-labs.github.io/proofrun/privacy.html`) and complete CWS store listing & permission justifications in `CHROMEWEBSTORE.md`.

## 2.4.0

- **Fail-Closed Client Secret & Same-Origin JS Bundle Leak Guard (`leaked-secret`, `PR #157`, `#161`)**: Scans rendered HTML, inline scripts, meta tags, and cached same-origin external JS bundles (`/assets/*.js`, `/_next/static/chunks/*.js`) for live secrets (Stripe `sk_live_`/`rk_live_`, AWS `AKIA`, GitHub PATs, LLM API keys, Slack tokens, PEM private keys, and decoded Supabase `service_role` JWTs) while ignoring publishable keys (`pk_live_`), Supabase `anon` JWTs, and doc placeholders. Strictly masks every match (`prefix****last4`) so raw secrets never enter `audit.json`, `scorecard.html`, `results.sarif`, `pr-comment.md`, or AI fix prompts, and emits GitHub Code Scanning **SARIF 2.1.0 security alerts (`security-severity: 9.8`, `cwe-798`)**.
- **Insecure HTTP Form Detector (`insecure-form`, `PR #157`)**: Flags `<form action="http://...">` on HTTPS pages (excluding localhost) with SARIF `security-severity: 7.5` (`cwe-319`) and bilingual `explain` / `fix-prompt` guidance.
- **Full Monitor, Check, Report, Badge & AI IDE Parity (`PR #154`–`#156`, `#158`–`#161`)**: Forwards `--check-keyboard` across `monitor`, `check`, and `report` with bilingual verdict reasons, updates `badge.svg` to surface score delta and prevent green badges when audit gates fail, aligns QA card severities, and documents security + keyboard + SEO + baseline-tag checks in `proofrun setup-ai` IDE rules.

## 2.3.1

- **Fix Keyboard Focus-Trap False Positive (`bin/compare.mjs`)**: Tracks exact DOM element identity via an ephemeral page `WeakMap` (`nodeId`, cleaned up in `finally`) instead of comparing non-unique CSS selector strings, eliminating false-positive `focus-stuck` blockers when Tabbing across 3+ sibling buttons or links sharing identical class names without `id` attributes.
- **Canonical URL on Web Studio (`docs/index.html`)**: Adds `<link rel="canonical" href="https://solve-for-x-labs.github.io/proofrun/">` so live GitHub Pages self-audits pass `v2.3` SEO + `--check-keyboard` checks at `100/100 Grade A`.

## 2.3.0

- **Live CDP Keyboard Tab Focus-Order & Focus-Trap Audit (`--check-keyboard`, `PR #145`, `#148`–`#151`)**: Dispatches real CDP `Input.dispatchKeyEvent` Tab traversal to detect WCAG 2.1.1/2.1.2 keyboard focus traps and unreachable interactive controls across CLI, `init`, `doctor`, `config`, Local Studio, MCP, SARIF 2.1.0, Web Studio severity map, and GitHub Composite Action (`check-keyboard`).
- **Zero-SaaS CI Auto-Baseline via GitHub Release Tags (`--baseline-tag`, `auto-baseline: true`, `PR #146`, `#148`–`#150`)**: Automatically looks up and publishes `audit.json` baselines on a dedicated GitHub Release tag so `maxScoreDrop` regression gates work out of the box with zero third-party SaaS storage.
- **Pre-Launch SEO & Document Structure Audit (`noindex-block`, `missing-canonical`, `heading-hierarchy`, `missing-html-lang`, `PR #147`, `#151`)**: Blocks accidental staging `robots noindex` leaks and flags missing canonical links, broken `<h1>`–`<h6>` hierarchy, and missing `<html lang>` inside the existing single DOM evaluation pass with zero extra latency across `compare`, `audit`, `explain`, `fix-prompt`, `card`, `sarif`, and Web Studio.
- **Interactive Web Studio Demos & Full 4-Tab Local Studio Parity (`PR #128`–`#144`, `#151`)**: Adds 1-click Agency Portfolio & live Web Crypto SHA-256 tamper simulation demos in `docs/index.html`, adds the 4th `Portfolio` launch tab in Local Studio (`bin/ui.mjs`) with live HTML/SVG/PDF/CSV/JSON/SARIF/Badge/Verify-Receipt/Copy-Issue-Draft parity across Audit, SLA Monitor, and Agency Portfolio, adds `--retries` auto-retry + `flakyRecovered` tracking across `audit`, `init`, `doctor`, `config`, Studio, and MCP, exposes `signoff-cert-path` / `receiptHtmlPath` across Action/CLI/SDK/MCP, and hardens live CDP Studio E2E polling.

## 2.2.0

- **Zero-Install Web Studio Cryptographic Receipt Verifier & v2 Bundle Viewers (`docs/index.html`, `viewer/index.html`, `PR #124`)**: Adds in-browser Web Crypto `SHA-256` Sign-Off Receipt verification (`SHA-256 VERIFIED` vs `SHA-256 MISMATCH (TAMPERED)`), 1-click printable PDF Sign-Off Certificate download (`#bundlePrintCertBtn`), canonical `integrity.digest` receipt export interoperable with `proofrun verify-receipt`, native `proofrun-portfolio-rollup` and `proofrun-monitor-ledger` inspection with zero server uploads, and updates the Web Studio hero quickstart copy command to `npx @solve-for-x-labs/proofrun ui`.
- **Local Studio SLA Monitor Tab, Agency Action Bar & Issue Draft Bug Fix (`bin/ui.mjs`, `PR #122`, `#125`)**: Promotes `POST /api/monitor` into a first-class 3rd Launch Tab (`SLA Monitor`, horizontal-scroll tablist with `0px` mobile overflow) with retry tolerance (`0–2`), surfaces 1-click `PDF Certificate`, `Verify Receipt`, `Copy Issue Draft`, `SARIF`, and `Badge` controls on every run, fixes `#copyIssueBtn` response unwrapping when `POST /api/issue` returns top-level `{ title, body }`, and verifies all interactions end-to-end in live Chrome CDP (`100/100 Grade A` Light/Dark Desktop/Mobile self-dogfooded).
- **TypeScript Declarations, Agency Playbook & Bilingual README Parity (`types/index.d.ts`, `docs/AGENCY-QA-PLAYBOOK.md`, `README.md`, `README.ko.md`, `PR #123`, `#126`)**: Syncs SDK types, agency playbook, English & Korean READMEs, npm badge, `@v2` Action examples, and all 15 MCP tools to `v2.2.0`.

## 2.1.0

- **Continuous Production Monitor & SLA Ledger (`bin/monitor.mjs`, `proofrun monitor`, `proofrun_monitor` MCP, `POST /api/monitor`)**: Tracks rolling SLA history, generates print-ready `monitor.html` dashboards, supports `--retries` auto-retry with `flakyRecovered` tracking, fires `--notify-on change` state-transition alerts (`PASS→FAIL` / `FAIL→PASS`), emits `monitor.latest` outputs in GitHub Composite Action `mode=monitor`, and feeds into `badge`, `card`, `fix-prompt`, `sarif`, `pr`, `portfolio`, and Studio CSV/MD exports (`PR #93`, `#96`, `#99`, `#102`, `#104`–`#108`, `#110`, `#112`–`#115`, `#118`, `#119`).
- **Interactive & Playwright-Compatible Session Auth (`bin/auth.mjs`, `proofrun auth`, `--storage-state`)**: Adds zero-config interactive `storageState` capture plus cookies + `localStorage` CDP hydration with fail-closed secret redaction across CLI, `init`, `check`, `doctor`, `monitor`, Local Studio, and GitHub Composite Action (`PR #95`, `#97`, `#98`, `#100`, `#103`, `#117`, `#120`).
- **Linear & GitHub Issue Handoff (`bin/issue.mjs`, `proofrun issue`, `proofrun_issue` MCP, `POST /api/issue`)**: Files verified UI/WCAG/regression defects straight into Linear or GitHub Issues with exact coordinates and AI fix prompts (`PR #116`, `#119`, `#120`).
- **Print/PDF-Ready SHA-256 Sign-Off Certificate (`GET /runs/:id/signoff.html`, `@media print`)**: Adds printable client handoff certificates and print stylesheets across `scorecard.html` and `portfolio.html` (`PR #94`, `#98`, `#111`).
- **Full Portfolio & Local Studio Parity (`PR #74`–`#92`, `#101`, `#109`, `#111`)**: Adds `portfolio` 1200×630 `qa-card.svg`, `portfolio-badge.svg`, `portfolio-signoff.json` + `--min-score`, `SARIF 2.1.0` for portfolio rollups, Studio `/api/verify-receipt`, `/api/portfolio`, `/api/fix-prompt`, `/runs/:id/export.sarif`, `/runs/:id/badge.svg`, `proofrun_doctor`/`proofrun_check`/`proofrun_fix_prompt` MCP tools, README v2.0 positioning, and Studio dark-mode button transition fix.

## 2.0.0

- **Multi-Client Agency Portfolio Rollup (`bin/portfolio.mjs`, `proofrun portfolio`, `proofrun_portfolio` MCP)**: Aggregates multiple client `audit.json` + `signoff.json` bundles into a single self-contained `portfolio.html`, `portfolio.md`, and `portfolio.json` with SHA-256 receipt integrity badges, white-label branding, and optional Slack/Discord/signed webhook alerts (`PR #68`, `#70`, `#71`, `#72`).
- **Zero-Dependency Slack, Discord & Signed Webhook Notifier (`bin/notify.mjs`, `--webhook`, `--notify-on`)**: Sends single-audit, visual-compare, and multi-client portfolio QA/regression alerts with HMAC-SHA256 signatures and redacted config reporting (`PR #67`, `#71`, `#72`).
- **Custom Responsive Breakpoint Matrix (`--viewports`)**: Tests arbitrary viewport lists (e.g. `375x812,768x1024,1440x900`) across `compare`, `audit`, `config`, `init`, `doctor`, Local Studio, MCP, PR markdown/attachments, and GitHub Composite Action (`PR #69`, `#70`, `#71`).
- **Tamper-Evident SHA-256 PBP v1 Sign-Off Receipts (`bin/receipt.mjs`, `--receipt`, `proofrun verify-receipt`, `proofrun_verify_receipt` MCP)**: Generates and verifies cryptographic client handoff receipts across CLI, Local Studio (`/runs/:id/receipt.json`), GitHub Action, MCP, and TypeScript SDK (`PR #54`, `#56`, `#57`, `#60`, `#61`, `#63`).
- **Relative Score Delta Gates (`--baseline-audit`, `--max-score-drop`) & OASIS SARIF 2.1.0 Exporter (`bin/sarif.mjs`)**: Catches per-route score regressions, surfaces `+N pts` trend sparklines/pills in Local Studio and `qa-card.svg`, and exports UI/WCAG/security defects directly to GitHub Code Scanning (`PR #48`, `#51`, `#58`, `#59`, `#62`).
- **White-Label Branding (`--brand`, `--client`) & Sticky PR Comment Upsert (`<!-- proofrun-pr-comment -->`)**: End-to-end agency/Soluni branding across scorecards, QA cards, SVG badges, Markdown exports, `doctor`, and `init`, plus idempotent zero-spam PR comment updates and full GitHub Composite Action parity (`PR #49`, `#50`, `#52`, `#53`, `#55`, `#64`, `#65`, `#66`).

## 1.2.0

- **Local Studio Interactive Annotated Defect Pin Gallery & Per-Pin AI Fix Prompts (`bin/ui.mjs`)**: Upgrades `proofrun ui` Site Audit view with inline Desktop & Mobile screenshots (`POST /api/audit` & `GET /api/audits/:runId`), severity-colored clickable `#1`–`#N` pins (`blocker`/`major`/`minor`), `Defect pins / Raw image` toggle, `<dialog>` zoom lightbox, and 1-click single-defect AI Fix Prompt copy per pin.
- **1-Second Zero-Browser Instant Audit Demo (`POST /api/audit-demo`, `Try 1s Audit Demo`)**: Pure-Node checkout demo with painted `#1`–`#3` annotated defect PNGs (occluded CTA, `$NaN` leak, low-contrast VAT note, `+42px` mobile overflow) so non-developers can experience full ProofRun Studio workflows immediately without a running dev server.
- **1200×630 Shareable QA Verification Cards (`bin/card.mjs`, `proofrun card`) & Agency QA Playbook (`docs/AGENCY-QA-PLAYBOOK.md`)**: Auto-generates `qa-card.svg` and 1-click Canvas PNG downloads in both Web Studio and Local Studio.

## 1.1.1

- **1200×630 Shareable QA Verification Cards (`bin/card.mjs`, `proofrun card`, `./card`, `./sdk`)**: Generates XML-safe, editorial Light/Dark bilingual SVG summary cards (0–100 ring gauge, route/surface/severity KPI strip, top findings, Git SHA) and auto-writes `.proofrun/audit/qa-card.svg` on every site audit.
- **1-Click Share Card PNG Export in Web Studio & Local Studio (`docs/index.html`, `bin/ui.mjs`)**: Adds token-free `GET /runs/:runId/export.svg` and 1-click Canvas PNG downloads in both the browser Web Studio and Local Studio.
- **Agency & Team Client QA Playbook (`docs/AGENCY-QA-PLAYBOOK.md`)**: Step-by-step non-developer and agency handoff workflow combining `proofrun ui`, `qa-card.png`, `scorecard.html`, and SHA-256 Sign-Off Receipts.

## 1.1.0

- **Zero-Dependency Sitemap Auto-Discovery (`--sitemap`)**: Added `parseSitemapXml()` and `discoverSitemapRoutes()` across CLI (`proofrun audit --sitemap [path]`), `proofrun.config.json`, Local Studio (`proofrun ui`), MCP (`proofrun_audit`), SDK, and GitHub Action (`action.yml`) with CDATA/XML entity decoding, same-origin SSRF enforcement, static asset skipping, and graceful 404 fallback.
- **Progressive CI Quality Gate (`--min-score <0-100>` / `--fail-under`)**: Lets teams enforce a minimum 0–100 Health Score gate (recording `minScore` and `gatePassed` in PBP v1 `audit.json`) while keeping strict zero-issue mode as the default when omitted.
- **Native `audit.json` Support & Annotated Defect PNG Attachment in `proofrun pr`**: `proofrun pr` now auto-falls back to `.proofrun/audit/audit.json` when `compare.json` is absent and uploads severity-colored `#1`–`#10` annotated defect PNGs (`uploadAuditPrVisualAssets`) inline into GitHub PR comments when `--attach` is enabled.
- **GitHub Composite Action `mode: audit` (`action.yml`, `examples/ci/site-audit-pr.yml`)**: Extends `uses: solve-for-x-labs/proofrun@v1` with `mode: audit` (`compare` remains default), `routes`, `discover`, `sitemap`, `max-routes`, `min-score`, `explore`, `max-explore`, `themes` inputs and `health-score`, `grade`, `audit-path`, `scorecard-path` outputs.
- **Local Studio 1-Click AI IDE Setup & Web Studio SVG Health Gauge (`bin/ui.mjs`, `docs/index.html`)**: Added Sitemap toggle, Min-Score selector, and CSRF-protected 1-click AI IDE MCP/rules setup (`POST /api/setup-ai`) in `proofrun ui`, plus inline 0–100 SVG ring gauges and severity badges in the zero-install Web Studio.
- **Scoped Package Docs & Config Completeness**: Synced all CLI/MCP/SDK snippets to `@solve-for-x-labs/proofrun`, preserved `sitemap`/`minScore`/`explore`/`maxExploreStates`/`themes` in `validateProofRunConfig()`, and cleaned up duplicate `publishConfig` metadata.

## 1.0.0

- **Pure-Node Annotated Defect PNG Engine (`bin/annotate.mjs`) & Interactive Pin Viewer**: Automatically draws severity-colored (`blocker` red, `major` amber, `minor` blue) bounding boxes and `#1`–`#10` pin badges directly onto `*-annotated.png` screenshots (Retina DPR-aware) and overlays clickable pins in `scorecard.html` with per-pin 1-click AI Fix Prompt copy.
- **Safe Whitelist Auto-Explore & Multi-Theme Matrix (`bin/explore.mjs`, `--explore`, `--themes light,dark`)**: Discovers non-destructive interactive UI states (`role="tab"`, `<summary>`, `aria-expanded`, `aria-controls`, menus/modals, theme toggles) across CLI, Local Studio, and MCP `proofrun_audit` while Fail-Closed blocking destructive/transactional buttons (`delete`, `pay`, `checkout`, `logout`, `삭제`, `결제`, `로그아웃`) and form submissions.
- **Zero-Install Local Chrome CDP Engine (`bin/cdp.mjs`)**: Connects directly to system-installed Chrome, Brave, Edge, or Arc over native Node 22 WebSocket + Chrome DevTools Protocol (including `Log.enable` / `Log.entryAdded` security/CSP/Mixed Content forwarding) with zero runtime dependencies and automatic Playwright fallback in CI.
- **Perceptual Anti-Aliasing Diff & Multi-Region Clustering (`bin/png-pixel.mjs`)**: Added YIQ perceptual color distance with 3×3 neighborhood anti-aliasing detection (`--ignore-aa`, `aaPixels`) and 16×16 connected-component `diffRegions` bounding boxes with numbered heatmap overlays.
- **Zero-Dependency Accessibility, Stability, Launch, Performance & Security Audit (`bin/compare.mjs`)**: Automatically detects WCAG 2.1 AA text contrast failures with ancestor alpha compositing (`low-contrast`), leaked runtime placeholder tokens (`broken-copy`: `undefined`, `$undefined`, `NaN`, `[object Object]`), visible dead placeholder links (`dead-link`: `href="#"`, empty `href`, `javascript:void(0)`), launch readiness metadata (`launch-meta`: starter `vite.svg`/`react.svg`/`next.svg` favicons, localhost/relative `og:image`, empty/missing `meta[name="description"]`), missing non-decorative `img[alt]` (`missing-alt`), suppressed focus outlines (`focus-outline`), zero-Lighthouse `PerformanceResourceTiming` oversized images/JS bundles `> 500KB` (`heavy-asset`), HTTPS Mixed Content (`mixed-content`) and Content Security Policy violations (`csp-violation`), native `PerformanceObserver` Cumulative Layout Shift `CLS > 0.1` (`cls-shift`), SSR hydration mismatches (`hydration-mismatch`), WCAG 2.5.8 undersized touch targets `< 24×24px` (`small-target`), unlabeled interactive controls (`unlabeled-control`), occluded CTAs (`cta-occluded`), clipped text (`text-clipped`), mobile horizontal overflow, blank screens, broken images, and console/HTTP errors.
- **Zero-Config Project Setup (`proofrun init`, `proofrun.config.json`, `proofrun doctor --check-url`) & One-Command IDE/MCP Wiring (`proofrun setup-ai`)**: Auto-detects framework dev ports (`next`, `nuxt`, `astro`, `remix`, `sveltekit`, `vite`, `react-scripts`), validates `proofrun.config.json`, wires config defaults across CLI (`audit`, `compare`, `baseline`, `fix-prompt`), Local Studio (`GET`/`POST /api/config`, 1-click Save Config, Run History switcher, formula-safe CSV/MD/JSON exports), and MCP tools, non-destructively merges ProofRun MCP & QA rules into Cursor/Claude Code/Windsurf/VS Code (`proofrun setup-ai`), adds continuous `--watch` mode (`bin/watch.mjs`, `.proofrun/fix-prompt.txt` live sync) + starter `template-title` detection, and emits self-contained SVG Health Score badges (`proofrun badge`, `.proofrun/audit/badge.svg`).
- **Authenticated Session Injection with Fail-Closed Secret Redaction (`--header`, `--cookie`)**: Injects CDP `Network.setExtraHTTPHeaders` / `Network.setCookie` (and Playwright equivalents) across `baseline`, `compare`, `audit`, `--discover`, MCP, SDK, and GitHub Action while recording only header/cookie names so credential values never leak into reports or manifests.
- **Declarative E2E Interaction Steps (`--step` / `flowSteps`)**: Supports `fill:<sel>=<val>`, `click:<sel>`, `wait:<ms>`, and `assert-text:<sel>=<text>` across CLI (`compare`, `audit`), MCP (`proofrun_compare`, `proofrun_audit`), TypeScript SDK (`types/index.d.ts`), and GitHub Composite Action (`action.yml`).
- **Multi-Route Site Audit & 0–100 Health Scorecard (`proofrun audit`)**: Audits multiple routes or auto-discovers same-origin links, computes a deterministic 0–100 Health Score (`A`–`F`), generates single-file `scorecard.html` + `audit.json` (PBP v1), and compiles a master AI fix prompt.
- **1-Click AI Fix Prompt Compiler (`proofrun fix-prompt`)**: Deterministic, zero-LLM prompt compiler targeting `universal`, `lovable`, `v0`, `cursor`, and `claude-code`.
- **Serverless Web Studio 2.0 (`docs/index.html`, `viewer/index.html`) & Upgraded Local Studio (`proofrun ui`)**:
  - Client-side Canvas YIQ AA toggle (`<input type="checkbox" switch>`), multi-region heatmap boxes, 1-click Broken-UI Audit Demo, AI Builder selector, PBP v1 `compare.json`/`audit.json` inspector, and SHA-256 Sign-Off Receipt export.
  - Local Studio (`proofrun ui`) adds integrated Site Audit (0–100 Health Score) mode, YIQ AA toggle, per-tool AI Fix Prompt copy, `proofrun.config.json` auto-prefill, and WCAG AA 100/100 verified light/dark UI.
- **GitHub Composite Action (`action.yml`), Official MCP Registry (`server.json`) & TypeScript SDK (`proofrun/sdk`)**: Zero-install PR visual proof action supporting `ignore-aa`, `click`, `steps`, `headers`, `cookies`, `mask`, `freeze-animations`, `color-scheme`, `step-summary` (`$GITHUB_STEP_SUMMARY`), and Release asset attachment, plus Official MCP Registry root `server.json`, strict TypeScript definitions (`types/index.d.ts`), and Open Proof Bundle Protocol v1 (`schemas/pbp-v1.schema.json`).

## 0.9.0

- Added `proofrun ui` (`bin/ui.mjs`, `proofrun/ui`): zero-dependency local one-click web studio
  bound strictly to `127.0.0.1` with Fail-Closed `Host`, `Origin`, and per-session CSRF token
  validation. Lets non-developers verify URLs, run 1-second demos, inspect past runs, download
  token-free shareable `report.html` files, and auto-save decisions to `.proofrun/decisions.json`.
- Added offline Plain-Language Translator (`bin/explain.mjs`, `proofrun explain`, `proofrun/explain`):
  deterministically translates HTTP 4xx/5xx, CORS, DNS, SSL, timeouts, JS `TypeError`/hydration,
  blank-screen pixels, broken images, and Git `STALE` diagnostics into plain Korean & English
  (meaning, user impact, recommended action) while keeping 100% of raw technical details expandable.
- Added One-Click Human Sign-Off Card inside `report.html`: reviewers select Approve or Request
  Changes, attach optional per-screen notes, copy ready-to-send Slack/chat/PR replies, or download
  a `proofrun-decision.json` audit record.

## 0.8.0

- Added `proofrun report [evidence.json] [--out <dir>] [--lang ko|en]`: turns any ProofRun evidence
  bundle into a self-contained single-file `report.html` (base64-inlined PNG screenshots, traffic-light
  PASS/WARN/FAIL verdict card, live Korean/English toggle, accessible `<dialog>` lightbox zoom,
  one-click Slack/PR summary copy, and expandable Git provenance) plus `summary.md`.
- Added `proofrun check <url> [--out <dir>] [--no-mobile] [--lang ko|en]`: zero-config single-command
  website/app visual verification capturing Desktop + Mobile screens, video, HTTP status, broken images,
  console/network errors, pure-Node blank-screen pixel checks, Git freshness binding, and shareable reports.
- Added `proofrun demo [--out <dir>] [--lang ko|en]`: zero-dependency 1-second interactive report preview
  explicitly labeled `DEMO_SAMPLE`.
- Upgraded `viewer/index.html` into a universal, zero-server drag-and-drop Evidence Viewer (removing
  hardcoded internal URLs) with local folder loading, Korean/English toggle, and built-in sample preview.
- Added `proofrun doctor [--lang ko|en] [--json]`: plain-language environment readiness check for Node 22+, Git, and optional Playwright.
- Added self-contained GitHub Pages landing & interactive showcase (`docs/index.html`) featuring PASS / Blank-Screen FAIL / STALE verdict demos plus zero-upload drag-and-drop evidence loading.
- Added bilingual flagship documentation (`README.md` + `README.ko.md`) and `docs/assets/hero.svg`.

## 0.7.0

- Added `proofrun record -- <cmd...>`: runs any verification command and binds its exit code,
  output digests, and Git working-tree fingerprint (including untracked file contents) into
  `.proofrun/evidence.json`.
- Added `proofrun status [--json]`: inspects `.proofrun/evidence.json` against live Git state
  and returns `FRESH`, `STALE`, `FAILED`, or `MISSING` with deterministic exit codes.
- Added `proofrun hook claude`: evaluates Stop and PreToolUse hook payloads and blocks completion
  or push/PR/publish commands when verification evidence is missing, failing, or stale.
- Added `proofrun mcp`: zero-dependency stdio JSON-RPC 2.0 MCP server (newline and
  `Content-Length` framing) exposing `proofrun_record`, `proofrun_status`, `proofrun_gate`,
  `proofrun_pixel_check`, and `proofrun_pixel_diff`.
- Added Playwright Test Reporter adapter (`proofrun/playwright`): one-line integration that writes
  Git-bound evidence with SHA-256 media integrity and automatic PNG blank-screen checks.
- Added pure-Node PNG pixel & blank-screen verification (`proofrun/pixel`, `proofrun pixel-check`,
  `proofrun pixel-diff`), wired into `readiness` (overrides blank captures to `LIVE_BLANK`) and
  `diff` (`pixelDiff` per step).

## 0.6.0

- Added `proofrun diff`: aligns the same journey recorded at two commits by step id and reports a
  run verdict (`REGRESSION`, `FIX`, `STILL_FAILING`, `STABLE`, `ADDED`, `REMOVED`) and an
  independent visual verdict (`VISUAL_CHANGED`, `VISUAL_IDENTICAL`, `DOM_CHANGED`,
  `DOM_IDENTICAL`, `NO_HASH_BASELINE`) for every step.
- `diff` resolves the commits between the two recorded heads and lists a changed file as a suspect
  for a step only when that step's `sourceRefs` reference it. An unresolvable range is reported as
  `UNAVAILABLE` or `SAME_COMMIT` rather than guessed.
- Added a side-by-side `diff.html` reviewer surface that shows the real before and after captures,
  the exact failed assertion, and the code evidence in one screen.
- Added `proofrun gate`: a merge decision over a recorded bundle with `run-status`, `freshness`,
  `git-binding`, `clean-tree`, `runtime-media`, `network-failures`, and optional `console-events`
  checks, written to `gate.json`.
- `git-binding` now requires a commit that actually resolves in the target repository, so a
  placeholder or foreign sha blocks instead of passing.
- `--no-fresh` is recorded as a `WARN`, never as a `PASS`.
- Exit codes are now stable across commands: `0` pass, `1` error, `2` stale evidence, `3` gate
  blocked or regression found.
- Added a pull-request CI workflow example at `examples/ci/evidence-gate.yml` and
  `docs/REGRESSION-GATE.md`.

## 0.5.0

- Added `proofrun merge`: combines web and mobile runtime manifests into one cross-surface admin
  viewer and `evidence-bundle.json`.
- Added an adapter-neutral mobile evidence schema so Maestro, ARTEMIS, Appium, and native test
  runners can emit the same manifest without ProofRun reimplementing device control.
- Steps without captured media render as `NO_RUNTIME_MEDIA` instead of being presented as a pass.
- Journey capture now uses the viewport by default; `fullPage` must be requested in the spec.

## 0.4.2

- The CLI reads its version from the installed package metadata, so the release version and the
  reported version cannot drift.

## 0.4.0

- Added real Playwright-backed user journey capture and visual replay.
- Recorded per-step screenshots, assertions, console/network failures, DOM/screenshot hashes, and
  Git freshness.
- Added `proofrun journey` and `proofrun verify` with explicit `STALE_REVERIFY_REQUIRED` handling.
- Added a runnable journey fixture and schema examples.

## 0.3.0

- Added broad source-extension discovery for common JS/TS, Python, Go, Rust, JVM, Swift, Vue,
  Svelte, PHP, and Ruby repositories.
- Added `--format`, `--include`, `--exclude`, `--help`, and `--version` CLI options.
- Added stable `schemaVersion` and relative provenance paths.
- Added OSS repository metadata, contributing guidance, and security policy.

## 0.2.0

- First installable GitHub Release CLI.
