# ProofRun for Non-Developers, Vibe-Coders & Teams

> **비개발자 · 바이브 코더(Lovable / v0 / Bolt / Cursor) · PM · 디자이너 · 에이전시 실무 가이드**

You do **not** need to know Playwright, Docker, or terminal scripting to catch broken layouts, invisible text, or leaked `$NaN` / `undefined` bugs before your users or clients see them.

---

## 1. Zero-Install Path (Browser Only — 10 Seconds)

Open the live Serverless Studio in any browser:
**https://solve-for-x-labs.github.io/proofrun/**

1. **Drop 2 screenshots** (Before & After — from Lovable, v0, Bolt, Figma, or your live site) directly onto the stage. Nothing is uploaded to any server; everything runs inside your browser.
2. Drag the **Before / After Slider**, switch to **Diff** to see numbered red change regions, and toggle **Ignore anti-aliasing** to filter out font rendering noise.
3. Want to see what a full QA bug report looks like first? Click **Try Bug Audit Demo (깨진 UI 진단 체험)** to inspect a live `62/100 (Grade C)` audit with WCAG low-contrast swatches, leaked `$NaN`, tiny touch targets, and blocked checkout buttons.
4. Pick your AI builder (**Lovable**, **v0**, **Cursor**, or **Claude Code**) and click **Copy AI Fix Prompt (AI 수정 프롬프트 복사)**.
5. Paste the copied prompt straight into your AI builder chat — it gives exact pixel regions, selectors, and pass criteria instead of vague descriptions like *"the button looks weird"*.

---

## 2. One-Command Local Studio (`proofrun ui`)

If you have Node.js 22+ installed and want ProofRun to open your live site or `localhost` automatically in your own Chrome / Brave / Edge / Arc:

```bash
npx @solve-for-x-labs/proofrun ui
```

Your browser opens `http://127.0.0.1:4318` with three tabs:

- **Before / After Diff**: Paste your live URL and preview URL (or save a baseline before asking your AI tool to make changes) to verify Desktop (`1280×800`) and Mobile (`390×844`) side by side.
- **Site Audit (0–100)**: Paste any single URL (and optional routes like `/, /pricing, /checkout`) to get an instant **0–100 Health Score**, downloadable single-file `scorecard.html`, **Copy Issue Draft** for GitHub/Linear, **PDF Certificate** (`signoff.html`), **SARIF**, **Badge SVG**, and a master AI Fix Prompt tailored to Lovable, v0, Cursor, or Claude Code.
- **SLA Monitor**: Run scheduled-style uptime and regression checks with `--retries` flake tolerance, track pass rates over time, and export print-ready SLA certificates.

---

## 3. Vibe-Coding Loop (Lovable / v0 / Bolt / Cursor / Claude Code)

Repeat this 30-second loop after every AI UI generation:

1. **Initialize once (optional — saves your URL, routes & AI IDE rules in 3 seconds)**:
   ```bash
   npx @solve-for-x-labs/proofrun init --routes /,/pricing,/checkout --tool lovable
   npx @solve-for-x-labs/proofrun setup-ai --tool all
   npx @solve-for-x-labs/proofrun doctor --check-url
   ```
   After `proofrun init` + `proofrun setup-ai`, run `npx @solve-for-x-labs/proofrun audit --watch` (auto re-audits on save and updates `.proofrun/fix-prompt.txt`) or open `npx @solve-for-x-labs/proofrun ui` — Local Studio pre-fills your settings, lets you switch past audit history, and exports CSV/JSON/HTML reports in one click.
2. **Audit your preview URL**:
   ```bash
   npx @solve-for-x-labs/proofrun audit
   # or pass any preview URL directly:
   npx @solve-for-x-labs/proofrun audit https://your-preview.lovable.app --discover
   ```
   *(Or run **Site Audit** in `npx @solve-for-x-labs/proofrun ui`.)*
3. **Copy the tailored fix prompt**:
   ```bash
   npx @solve-for-x-labs/proofrun fix-prompt .proofrun/audit/audit.json
   ```
   *(Override `--tool` with `lovable`, `v0`, `cursor`, `claude-code`, or `universal`.)*
4. **Paste into your AI builder**, regenerate, and re-run until ProofRun reports **100/100 · Grade A · PASS**.

### Checking Logged-In Pages & Interactive Flows Without Writing Tests

For login-gated staging apps, run `npx @solve-for-x-labs/proofrun auth https://staging.your-app.com --out .proofrun/auth.json` to sign in inside Chrome and save cookies + `localStorage` securely (`0o600`), or pass `--header` / `--cookie` (secret values are redacted and never saved into reports) and declarative `--step` instructions:

```bash
npx @solve-for-x-labs/proofrun audit http://localhost:3000/checkout \
  --header "Authorization: Bearer $PREVIEW_TOKEN" \
  --step "fill:#email=demo@example.com" \
  --step "click:button[type=submit]" \
  --step "wait:400" \
  --step "assert-text:h1=Order Summary"
```

---

## 4. Client & PM Sign-Off (Single-File Reports, Zero SaaS Accounts)

Every run produces self-contained evidence you can drop into Slack, Notion, email, or a GitHub PR:

- **`report.html` / `scorecard.html`**: All screenshots are embedded inside a single HTML file — clients double-click it offline with zero login.
- **`proofrun-signoff.json` (PBP v1)**: Click **Save Sign-Off Receipt (승인 영수증 저장)** to export a SHA-256 tamper-evident receipt binding the reviewer decision to the exact verified bundle, and use **Verify Receipt** in Local Studio or the Serverless Browser Studio (`https://solve-for-x-labs.github.io/proofrun/`) to verify any receipt or export a printable **PDF Certificate**.

---

## 5. What ProofRun Automatically Catches for You

| Check | Plain-Language Meaning (쉬운 설명) |
| --- | --- |
| **Blank Screen** | Page returned HTTP 200 but rendered a white/black empty screen (React/Next crash) |
| **Mobile Horizontal Overflow** | Content spills off the right side on phones (`390×844`), causing awkward horizontal scrolling |
| **WCAG 2.1 Low Contrast** | Gray-on-white or muted button text fails readability (`< 4.5:1` normal / `< 3:1` large) |
| **Broken Copy Leak** | Raw `undefined`, `$undefined`, `NaN`, or `[object Object]` leaked into visible UI text |
| **Dead Placeholder Links** | Visible links left as `href="#"`, empty `href=""`, or `javascript:void(0)` that go nowhere |
| **Launch Metadata & Social Cards** | Default `vite.svg`/`react.svg`/`next.svg` favicons, `localhost`/relative `og:image`, or missing meta descriptions |
| **Missing `alt` & Focus Rings** | Visible images missing `alt` attributes and controls suppressing `:focus-visible` outlines without a replacement ring |
| **Oversized Images & JS Bundles** | Zero-Lighthouse `PerformanceResourceTiming` gate catching single images or JS bundles over `500KB` |
| **Mixed Content & CSP Violations** | HTTPS pages referencing insecure `http://` subresources or triggering Content Security Policy blocks |
| **Cumulative Layout Shift (CLS)** | Elements jump around while loading (`CLS > 0.1`), making buttons shift under users' thumbs |
| **SSR Hydration Mismatch** | React/Next/Nuxt server HTML disagrees with client render, causing flicker or broken UI |
| **Undersized Touch Targets** | Tiny buttons/icons `< 24×24px` (WCAG 2.5.8) that mobile users mis-tap |
| **Unlabeled Controls** | Icon-only buttons or inputs missing accessible names for screen readers & voice control |
| **Occluded CTA Buttons** | A sticky cookie banner, modal backdrop, or floating header covers a clickable CTA |
| **Clipped Text** | Headings or buttons cut off inside narrow containers |
| **Broken Images & Runtime Errors** | Missing `<img>` assets, HTTP 4xx/5xx API failures, and JavaScript console errors |
| **YIQ Anti-Aliasing Diff + Regions** | Separates real layout shifts (`diffRegions`) from harmless 1px font smoothing fringes |
| **Keyboard Tab Audit (`--check-keyboard`)** | Live Chrome CDP `Tab` traversal catches WCAG 2.1.2 keyboard focus traps & unreachable buttons (also available as a 1-click toggle in Local Studio) |
| **Pre-Launch SEO & Structure** | Zero-overhead detection of `noindex` blocks, missing `canonical`, missing `<html lang>`, and broken H1-H6 heading hierarchies |
| **Zero-SaaS CI Auto-Baseline** | Automatically compares PRs against the latest `main` baseline via GitHub Releases (`--baseline-tag`, `auto-baseline: "true"`) |
| **Client Secret & Insecure Form Guards** | Always-on fail-closed detector flags leaked Stripe/AWS/GitHub/OpenAI/Anthropic/Slack/Supabase `service_role` keys (masked) and plaintext `http://` forms on HTTPS pages |
| **Opt-In Vibe-Coding Security Probes (`--probe-security`)** | Strictly read-only `GET` probes check open Supabase tables without RLS (emitting copy-paste `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` SQL), exposed `/.env`, `/.git/HEAD`, and production `*.js.map` source maps with 0 PII persisted |
| **Chrome Extension (MV3) Side Panel & `#1–#N` Pins** | 1-click live tab QA on Lovable, v0, Bolt, `localhost`, or authenticated apps with numbered on-page pins, 1200×630 QA Card PNGs, and SHA-256 Sign-Off Certificates — 100% local, zero telemetry |
| **No-Code Vibe Flow Recorder, Visual Flow Diff & Playwright Export (`proofrun flow`)** | Record click/input journeys in Chrome Extension with auto-redacted passwords and resilient role/label locators (survives AI Tailwind rewrites), diff checkpoint pixels against `--baseline-flow`, replay in Local Studio or CI (`mode: flow`), and copy clean Playwright `.spec.ts` code in 1 click |
| **Core Web Vitals & WCAG Form/Landmark Guard** | Measures live `LCP`, `TTFB`, `CLS`, catches above-the-fold `loading="lazy"` hero images, missing `<main>` landmarks (WCAG 1.3.1), and missing form `autocomplete` attributes (WCAG 1.3.5) with instant AI fix prompts |
| **Mobile Network Throttling & 1-Click CI (`--throttle`, `init --ci`)** | Test real `4g`, `fast-3g`, and `slow-3g` mobile network speeds via native Chrome CDP, and run `proofrun init --ci` to auto-generate `.github/workflows/proofrun.yml` for PR quality gates in 1 command |
| **HTTP Security Headers & Session Cookie Hygiene** | Inspects `HSTS`, `CSP`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy` (`A`–`F` grade) and `HttpOnly`/`Secure`/`SameSite` on session cookies with zero extra requests and 0 cookie values persisted, emitting ready-to-paste `vercel.json`/`next.config.mjs` fixes |
| **Zero-Dep Broken Link & Asset Crawler (`proofrun links` & Studio Tab)** | Crawls same-origin pages (`--max-pages`, optional `--external`) from CLI, Local Studio's 6th tab, or Web Studio viewer to catch real `404`/`500` links, scripts, stylesheets, and images with SSRF protection, `links.html`, SARIF, SHA-256 Sign-Off Certificate, and AI Fix Prompt |
| **Production Launch Readiness (`proofrun launch-readiness`, `robots.txt` & `llms.txt`)** | Automatically catches accidental staging `User-agent: *` + `Disallow: /` de-indexing disasters in `/robots.txt` (with exact `public/robots.txt` / `app/robots.ts` AI Fix Prompts) and detects `Sitemap:` & `/llms.txt` AI-agent discoverability via CLI, MCP, GitHub Action (`mode: launch-readiness`), or Web Studio |
| **Live Social Share Simulator (`X / Slack / LinkedIn / KakaoTalk` + Copy `<meta>` OG Tags)** | Switch between real X, Slack, LinkedIn, and KakaoTalk link-card previews inside HTML Scorecards, the Chrome Extension Side Panel, Local Studio, and Web Studio with zero extra requests, warning immediately on missing/relative/localhost `og:image` and copying fixed `<meta>` tags in 1 click |
| **1-Click Multi-URL Batch QA & Agency Portfolio (`proofrun batch` & Local Studio)** | Paste up to 20 client/product URLs (one per line or `Client \| https://...`) into `proofrun ui`'s Portfolio tab, `proofrun batch`, MCP `proofrun_batch`, or GitHub Action `mode: batch` to generate one executive `portfolio.html`, 1200×630 QA Card, SHA-256 PDF Certificate, and cross-site AI Fix Prompt |
| **1-Command Pre-Launch Ship Gate (`proofrun ship <url>`)** | Run `npx @solve-for-x-labs/proofrun ship https://your-app.com` (or MCP `proofrun_ship` / Action `mode: ship`) before launching to combine Visual/Mobile, WCAG/CWV, Security/Secrets/Headers, Broken Links/`robots.txt`/`llms.txt`, and Social OG Cards into one executive **`SHIP_READY` / `DO_NOT_SHIP`** verdict, SHA-256 PDF Sign-Off Certificate, and unified AI Fix Prompt |
