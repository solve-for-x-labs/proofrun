# Chrome Web Store Listing — ProofRun — 1-Click QA & Vibe Security

> Last Updated: 2027-01-02 · **Status**: Live on Chrome Web Store (`ID: hlcchbamhicjceialigcnmacgehdgjnb`, Live URL: `https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb`) · **Package**: `v4.1.0` (`dist/proofrun-extension-v4.1.0.zip`)

## Store Listing

**Extension Name** [REQUIRED]
ProofRun — 1-Click QA & Vibe Security

**Short Description** [REQUIRED]
Proof, not vibes. Don't let AI ship blind. 1-click local visual, WCAG, RLS security & focus QA with numbered pins & AI fixes.

**Detailed Description** [REQUIRED]
Catch broken layouts, unreadable text, missing accessibility labels, leaked keys, and open database tables on any live webpage in one click — then copy a ready-to-paste fix prompt for Lovable, v0, Cursor, or Claude Code.

Key Features
1-Click Live Page Audit: Click the toolbar icon on any webpage — including Lovable previews, v0 deployments, Bolt apps, localhost builds, or logged-in dashboards — to score page health from 0 to 100.
Numbered On-Page Defect Pins: Pinpoints every visual, accessibility, and broken-link defect directly on the live page without disturbing your site design. Click any finding in the side panel to scroll directly to that element and highlight it.
Copy-Paste AI Fix Prompts: Generates clear, specific fix instructions tailored to Lovable, v0, Cursor, or Claude Code so you can paste the exact fix instead of guessing how to describe UI bugs.
Opt-In Read-Only Security Checks: Automatically detects accidentally exposed live API keys or insecure login forms, previews how your link will look when shared on X, Slack, LinkedIn, or KakaoTalk (catching missing, relative, or localhost og:image tags), measures Core Web Vitals (LCP, TTFB, CLS) and WCAG form/landmark hygiene, and offers an explicit one-click, read-only security probe for unprotected Supabase tables (including the exact SQL fix), exposed .env files, exposed .git metadata, and public production source maps.
Shareable QA Cards & Client Sign-Off Receipts: Export a 1200x630 QA summary card image, a tamper-evident SHA-256 verification receipt, or a print-ready PDF QA certificate with optional custom agency and client branding.
No-Code Vibe Flow Recorder & Playwright Export: Record any login, pricing, or checkout journey by clicking through the page — ProofRun remembers buttons and inputs by their visible roles and labels (never fragile CSS classes), automatically masks passwords, replays journeys live, and lets you export a portable flow file or copy a clean Playwright test in one click.
Bilingual & Theme-Ready: Switch instantly between English and Korean and between System, Light, and Dark themes.

How to Use
1. Open any webpage you want to check before publishing or handing off to a client.
2. Click the ProofRun icon in your browser toolbar to open the side panel and highlight numbered defects on the page.
3. Filter by Security, Visual, WCAG, or SEO, click any finding to jump right to it, or run the optional read-only Security Probe when Supabase is detected.
4. Choose your AI builder and click Copy AI Fix Prompt, or download a QA Card image and Sign-Off Certificate for your team.

Privacy & Minimal Permissions
ProofRun runs completely on your device with zero tracking, zero analytics, and zero external servers. It only inspects a page when you click the toolbar icon, and only asks for single-site access if you explicitly choose to re-audit or run a read-only security probe on that site.

Support & Feedback
Report issues or request features at https://github.com/solve-for-x-labs/proofrun/issues

**Category** [REQUIRED]
Developer Tools

**Single Purpose** [REQUIRED]
Audits the active webpage for layout, accessibility, SEO, and security misconfigurations and compiles a copy-paste fix prompt with numbered defect pins.

**Primary Language** [REQUIRED]
English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `extension/icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 PNG | ✅ Ready | `docs/assets/extension-sidepanel-pins.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 PNG | ✅ Ready | `docs/assets/annotated-defects.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 PNG | ✅ Ready | `docs/assets/cws-shot-ship-gate-1280x800.png` |
| Screenshot 4 | 1280×800 PNG | ✅ Ready | `docs/assets/cws-shot-scorecard-1280x800.png` |
| Screenshot 5 | 1280×800 PNG | ✅ Ready | `docs/assets/cws-shot-studio-1280x800.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG | ✅ Ready | `docs/assets/cws-promo-440x280.png` |
| Marquee Promo Tile | 1400×560 PNG | ✅ Ready | `docs/assets/cws-marquee-1400x560.png` |

### Screenshot Notes
- Screenshot 1 (`extension-sidepanel-pins.png`): Live Side Panel open next to a webpage showing the 0–100 Health Ring, numbered `#1–#3` defect pins on the page, and categorized findings.
- Screenshot 2 (`annotated-defects.png`): Annotated defect pins highlighting occluded CTA, low contrast text, and broken `$NaN` copy with the 1-click AI Fix Prompt ready to copy.
- Screenshot 3 (`cws-shot-ship-gate-1280x800.png`): 5-pillar Pre-Launch Ship Gate (`SHIP_READY / DO_NOT_SHIP`) verdict card with broken links, `robots.txt`, social OG card check, and unified AI Fix Prompt.
- Screenshot 4 (`cws-shot-scorecard-1280x800.png`): Multi-route 0–100 Site Health Scorecard with Supabase RLS SQL remediation and copy-paste fix prompts.
- Screenshot 5 (`cws-shot-studio-1280x800.png`): Before/After visual diff slider studio and tamper-evident SHA-256 Sign-Off Certificate workflow.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `activeTab` | permissions | Grants temporary, one-time access strictly to the current active tab when the user clicks the ProofRun toolbar icon so the extension can audit layout, accessibility, SEO, and visible defects on that page without requesting broad access to all websites. |
| `scripting` | permissions | Injects the on-demand page audit and numbered defect pin overlay into the active tab only after the user clicks the toolbar icon or triggers a re-audit. |
| `sidePanel` | permissions | Displays the persistent ProofRun QA workspace alongside the audited webpage so users can filter findings, highlight numbered pins, and copy AI fix prompts without losing context. |
| `storage` | permissions | Saves the current tab's latest audit summary in ephemeral session memory and stores user preferences (language, color theme, preferred AI tool, and optional white-label brand/client text) strictly on-device. |
| `http://*/*`, `https://*/*` | optional_host_permissions | Not requested at install time. Requested dynamically for a single specific origin only when the user explicitly clicks "Re-Audit" or "Run Read-Only Security Probe" inside the side panel so ProofRun can re-inspect that origin or perform opt-in read-only checks for exposed `.env`, `.git/HEAD`, source maps, or unprotected Supabase tables. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | N/A | No |
| Health info | No | No | N/A | No |
| Financial info | No | No | N/A | No |
| Authentication info | No | No | N/A | No |
| Personal communications | No | No | N/A | No |
| Location | No | No | N/A | No |
| Web history | No | No | N/A | No |
| User activity | No | No | N/A | No |
| Website content | No | No | Audited locally in-memory on-device only when user clicks the icon; never transmitted to ProofRun or third parties. | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
https://solve-for-x-labs.github.io/proofrun/privacy.html

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
Solve for X Labs

**Contact Email** [REQUIRED]
dlwlgnsrhy@gmail.com

**Support URL / Email** [RECOMMENDED]
https://github.com/solve-for-x-labs/proofrun/issues

**Homepage URL** [RECOMMENDED]
https://solve-for-x-labs.github.io/proofrun/

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 3.10.0 | 2026-12-30 | Synced with ProofRun v3.10.0 (Local Studio 1-Click Pre-Launch Ship Gate UI + 5-pillar view + history hydration, full `proofrun-ship-check` parity across PBP v1 schema, CLI, MCP, Action, webhooks, `storageState`, receipts, portfolio rollups, and README 30-second Quickstart). | Ready |
| 3.9.0 | 2026-12-27 | Extended the opt-in read-only Security Probe with `/robots.txt` (`Disallow: /` guard), `/llms.txt` AI-agent discoverability, and same-origin broken link/image (`404`/`500`) verification plus Side Panel KPI chips (`Robots`, `llms.txt`, `Links`) with zero new permissions, and synced with ProofRun v3.9.0 (`proofrun ship` 1-Command Pre-Launch Ship Gate and 23 MCP tools). | Ready |
| 3.8.0 | 2026-12-27 | Upgraded the Side Panel Social Share Preview with an interactive 4-platform simulator (X / Slack / LinkedIn / KakaoTalk) and 1-click Copy `<meta>` OG Tags (zero new permissions), and synced with ProofRun v3.8.0 (Multi-URL Batch QA Auditor `proofrun batch`, Local Studio batch runner, Action `mode: batch`, and 21 MCP tools). | Ready |
| 3.7.0 | 2026-12-27 | Added live Social Share Preview (X / Slack / LinkedIn / KakaoTalk) card inside the Side Panel with zero new permissions (highlighting missing, relative, or localhost `og:image` tags), and synced with ProofRun v3.7.0 (`proofrun launch-readiness`, 18th MCP tool, Action `mode: launch-readiness`, and full link-audit ecosystem parity). | Ready |
| 3.6.0 | 2026-12-27 | Synced with ProofRun v3.6.0 (Official MCP Registry OIDC publishing, upgraded OSS community governance, and new 1280×800 live Side Panel + `#1–#3` Defect Pins hero screenshot). | Ready |
| 3.5.1 | 2026-12-27 | Patch release synced with ProofRun v3.5.1 (`proofrun-url-check` AI fix prompt support & automated OIDC npm provenance publishing). | Ready |
| 3.5.0 | 2026-12-27 | Added live HTTP Security Headers grade badge (`Headers A/B/C/F`) and missing-HSTS guidance to the opt-in read-only Security Probe with zero new permissions, plus synced with ProofRun v3.5.0 (Local/Web Studio Broken Links experience & `robots.txt`/`llms.txt` launch readiness auditor). | Ready |
| 3.4.1 | 2026-12-27 | Patch release synced with ProofRun v3.4.1 (fixes multi-surface CDP cached HSTS header retention and links `./privacy.html` directly from the Web Studio footer). | Ready |
| 3.4.0 | 2026-12-27 | Synced with ProofRun v3.4.0 (zero-dep multi-page broken link & asset crawler `proofrun links`, zero-extra-request HTTP security headers & fail-closed session cookie hygiene, Web Studio CWV/Header inspector & PDF Certificate 5-domain coverage matrix). | Ready |
| 3.3.0 | 2026-12-27 | Synced with ProofRun v3.3.0 (native CDP network throttling presets & 1-click `proofrun init --ci` workflow generator). | Ready |
| 3.2.0 | 2026-12-27 | Added Core Web Vitals (LCP, TTFB, CLS) KPI chips, LCP `loading="lazy"` detection, WCAG `<main>` landmark & form `autocomplete` auditing, and multi-step Vibe Flow visual regression diff parity. | Ready |
| 3.1.0 | 2026-12-26 | Added Point-and-Click No-Code Vibe Flow Recorder with auto-masked passwords, live resilient replay, 1-click Flow JSON export, 1-click Playwright test copy, and Chrome Web Store 440×280 & 1400×560 promo tiles. | Ready |
| 3.0.1 | 2026-12-26 | Accessibility & OG metadata polish on live privacy policy page; restore page scroll position after keyboard focus-trap audits. | Draft |
| 3.0.0 | 2026-12-26 | Initial Manifest V3 release: 1-click Side Panel QA, numbered on-page defect pins, Lovable/v0/Cursor/Claude AI fix prompts, opt-in read-only Supabase RLS & security probes, 1200×630 QA Card PNG export, SHA-256 Sign-Off Receipt & printable PDF certificate, optional white-label settings. | Draft |

## Review Notes

### Known Issues / Limitations
- Chrome internal pages (`chrome://`, `chrome-extension://`, Chrome Web Store pages) cannot be inspected per Chrome security policy; the side panel displays a clear explanation rather than failing silently.
- Active security probes are strictly opt-in, issue read-only `GET` requests only, check at most 3 Supabase tables with `limit=1`, and never store table row values, `.env` file contents, or raw API keys.
- Run `npm run build:extension` to produce a clean `dist/proofrun-extension-v3.10.0.zip` excluding `.git/`, `node_modules/`, `.env`, tests, and `CHROMEWEBSTORE.md`.

### Rejection History
None.

## 3-Minute Developer Dashboard Submission Checklist
1. Open https://chrome.google.com/webstore/devconsole and upload `dist/proofrun-extension-v3.10.0.zip` (generated via `npm run build:extension`).
2. Paste **Store Listing** fields (Name, Short Description, Detailed Description, Category = `Developer Tools`, Primary Language = `English`) verbatim from the top of this file.
3. Upload the exact-dimension assets listed in **Graphics & Assets** (all 5 screenshots are verified `1280×800` PNGs; icon `128×128`; promo `440×280`; marquee `1400×560`).
4. Under **Privacy practices**:
   - Paste **Single Purpose** and all 5 rows from **Permissions Justification** (`activeTab`, `scripting`, `sidePanel`, `storage`, `optional_host_permissions`).
   - Confirm **Does the extension collect user data? → No**, check all 3 **Data Use Certification** boxes, and enter Privacy Policy URL `https://solve-for-x-labs.github.io/proofrun/privacy.html`.
   - Confirm **Remote code → No, I am not using Remote code** (100% bundled local MV3 JS, zero remote eval/CDN scripts).
5. Submit for review (typically 24–72 hours) and copy the approved Chrome Web Store listing URL into `README.md`, `README.ko.md`, and `proofrun_launch_kit.md` before posting to GeekNews and Show HN.
