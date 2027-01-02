<p align="center">
  <strong>English</strong> &middot;
  <a href="README.ko.md">한국어</a> &middot;
  <a href="README.ja.md">日本語</a> &middot;
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://solve-for-x-labs.github.io/proofrun/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.png">
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/banner-light.png">
      <img alt="ProofRun — Less clutter. Zero broken launches." src="./docs/assets/banner-light.png" width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb"><img alt="Chrome Web Store" src="https://img.shields.io/badge/Chrome%20Web%20Store-Install%20Free-1d4ed8?style=flat-square&logo=googlechrome&logoColor=white"></a>
  <a href="https://github.com/solve-for-x-labs/proofrun/actions/workflows/test.yml"><img alt="CI" src="https://github.com/solve-for-x-labs/proofrun/actions/workflows/test.yml/badge.svg"></a>
  <a href="https://www.npmjs.com/package/@solve-for-x-labs/proofrun"><img alt="npm version" src="https://img.shields.io/npm/v/%40solve-for-x-labs%2Fproofrun?style=flat-square&color=047857"></a>
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/dependencies-0-047857?style=flat-square">
  <a href="https://github.com/marketplace/actions/proofrun-visual-diff"><img alt="GitHub Marketplace" src="https://img.shields.io/badge/GitHub%20Marketplace-Action-0f172a?style=flat-square&logo=github"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-475569?style=flat-square"></a>
</p>

<p align="center">
  <strong>Less clutter. Zero broken launches.</strong><br>
  Deterministic visual QA, WCAG 2.1 AA, vibe security, and UI focus checks on your live page — <code>0</code> dependencies, <code>0</code> browser download, <code>$0</code> LLM cost, 100% local.
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb"><strong>Chrome Extension</strong></a> &middot;
  <a href="https://solve-for-x-labs.github.io/proofrun/">Live Web Studio</a> &middot;
  <a href="https://github.com/marketplace/actions/proofrun-visual-diff">GitHub Action</a> &middot;
  <a href="docs/NON-DEV-GUIDE.md">Non-Dev Guide</a> &middot;
  <a href="https://github.com/solve-for-x-labs/proofrun/discussions">Discussions</a>
</p>

---

## Quick Start

<p align="center">
  <img src="./docs/assets/demo-loop.gif" alt="ProofRun 12-second loop: catch broken layouts and UI clutter with numbered pins, copy 1-click AI fix request, and ship 100/100" width="100%">
</p>

### 1. Non-Developers — 1 Click in Chrome or 0-Install Web Studio
Install the free [**ProofRun Chrome Extension**](https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb) or open the [**0-Install Web Studio**](https://solve-for-x-labs.github.io/proofrun/) (includes a browser-local Focus & HTML clutter checker). Click the toolbar icon on any Lovable, v0, Bolt, localhost, or live tab to pin visual breaks, WCAG contrast gaps, exposed keys, and UI clutter — or use **Pick Element** to click any component and copy a targeted AI fix prompt with live console/HTTP errors.

### 2. Developers — 1-Command Pre-Launch Ship Gate
```bash
# Auto-detects running localhost:3000 / 5173 / 4321 / 8080, or pass any URL
npx @solve-for-x-labs/proofrun ship --strict-slop
npx @solve-for-x-labs/proofrun ship https://your-app.example.com --strict-slop
```
Exits `0` (`SHIP_READY`) when all 6 pillars pass, or `3` (`DO_NOT_SHIP`) with a self-contained HTML report, SHA-256 PBP v1 receipt, SARIF 2.1.0, and a 1-click AI fix prompt.

### 3. Coding Agents — Token-Efficient `SKILL.md`, Plugin Marketplace & 1-Click MCP
Modern coding agents (Claude Code, Cursor, OpenCode, Cline, Windsurf, GitHub Copilot) run faster with a concise CLI skill than loading dozens of always-on MCP schemas into every turn:

```bash
npx skills add solve-for-x-labs/proofrun                     # Universal skills.sh CLI
npx @solve-for-x-labs/proofrun install --skills              # .agents/skills/proofrun/SKILL.md (OpenCode / Cline / Copilot)
npx @solve-for-x-labs/proofrun install --skills=claude       # Claude Code (.claude/skills)
npx @solve-for-x-labs/proofrun install --skills=cursor       # Cursor (.cursor/skills)
claude plugin marketplace add solve-for-x-labs/proofrun      # Claude Code Plugin Marketplace
```

Prefer MCP? Install ProofRun's 23-tool local MCP server ([Official MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=solve-for-x-labs)) in 1 click:

<p>
  <a href="https://vscode.dev/redirect/mcp/install?name=proofrun&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40solve-for-x-labs%2Fproofrun%22%2C%22mcp%22%5D%7D"><img alt="Install in VS Code" src="https://img.shields.io/badge/VS%20Code-Install%20MCP-007ACC?style=flat-square&logo=visualstudiocode&logoColor=white"></a>
  <a href="https://cursor.com/en/install-mcp?name=proofrun&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBzb2x2ZS1mb3IteC1sYWJzL3Byb29mcnVuIiwibWNwIl19"><img alt="Add to Cursor" src="https://img.shields.io/badge/Cursor-Add%20MCP-0f172a?style=flat-square"></a>
</p>

---

## How ProofRun Compares

Measured locally on Node 22+ (`0` runtime dependencies, `~600KB` npm package, `45ms` mobile 390×844 / `137ms` desktop 1280×800 pure-Node YIQ pixel diff):

| Capability | ProofRun | Playwright VRT | Percy / Chromatic | Marker.io / Jam | Vibe Security SaaS |
| --- | --- | --- | --- | --- | --- |
| **Price** | **$0 (MIT)** | $0 | $149–$199/mo | $39–$149/mo | $24–$49/mo |
| **Install & Deps** | **0 deps · ~600KB** | ~400MB browsers | SDK + Cloud | Widget / Cloud | Cloud Scanner |
| **Visual Diff & Mobile** | **Yes (45ms YIQ)** | Yes (manual baselines) | Yes | Manual capture | Limited |
| **WCAG 2.1 AA (EU EAA / ADA)** | **Yes + Receipt** | Separate `axe` | Partial | No | Limited |
| **Vibe Security (RLS / Keys)** | **Yes (100% local)** | No | No | No | Yes (remote scan) |
| **Objective UI Focus Checks** | **Yes (5 rules)** | No | No | No | No |
| **Non-Dev Pins & Pick Element** | **Yes (Chrome Ext)** | No | No | Yes (cloud) | No |
| **100% Local / GDPR-Safe** | **Yes (0 uploads)** | Yes | No | No | No |

---

## 6 Pre-Launch Pillars in One Deterministic Pass

Every check is **100% deterministic (zero LLM hallucination, `$0` vision token cost)** and flags objective shipping defects rather than subjective design taste:

| Pillar | What ProofRun Catches Locally |
| --- | --- |
| **1. Visual & Mobile Layout** | Blank screens, horizontal overflow, occluded CTA buttons, clipped text, broken images, leaked `$NaN` / `undefined` |
| **2. Accessibility & Speed** | WCAG 2.1 AA contrast (EU EAA / ADA shift-left), undersized tap targets, keyboard Tab traps, `<main>` landmark, autocomplete, LCP / TTFB / CLS |
| **3. Security & Secrets** | Leaked Stripe/GitHub/AWS/Supabase `service_role` & `sb_secret_` keys, open Supabase RLS tables (`--probe-security`), `/.env`, `/.git/HEAD`, missing HSTS/CSP headers, insecure cookies |
| **4. Links & Crawlability** | Broken internal/external links & assets, accidental `robots.txt Disallow: /`, `llms.txt` check (including subpath sites like GitHub Pages) |
| **5. Social Cards & Meta** | Live X / Slack / LinkedIn / KakaoTalk Open Graph preview + copy-paste `<meta>` fix tags |
| **6. Focus & Clean UI** | Objective clutter checks: `Lorem ipsum` / `Acme` / `TODO:` placeholders, unrendered `**markdown**` / `{{var}}`, parenthetical UI button clutter, hero badge soup (`>= 7`), duplicate copy-paste cards (`>= 3`) |

---

## Chrome Extension: Auto Pins + Pick & Fix Element

Click any element on your live page with **Pick Element** to capture its exact CSS selector, dimensions, computed styles, React component name, and recent console/HTTP errors — then copy a targeted fix prompt that stops AI infinite bug-fix loops.

<p align="center">
  <img src="./docs/assets/extension-sidepanel-pins.png" alt="ProofRun v4.1 Chrome Extension Side Panel with numbered defect pins, Focus tab, and Pick & Fix Element card" width="100%">
</p>

Launch the Local Visual Studio anytime:
```bash
npx @solve-for-x-labs/proofrun ui
```

---

## GitHub Actions CI (`0` Playwright Download)

Drop ProofRun into any pull request via the [GitHub Marketplace Action](https://github.com/marketplace/actions/proofrun-visual-diff) to post a sticky visual Ship Gate report directly on the PR:

<p align="center">
  <img src="./docs/assets/pr-comment-preview.png" alt="ProofRun sticky GitHub Pull Request comment showing 6-pillar SHIP READY 100/100 Grade A scorecard and SHA-256 receipt" width="100%">
</p>

```yaml
- uses: solve-for-x-labs/proofrun@v4
  with:
    mode: ship
    after-url: http://127.0.0.1:3000
    min-score: "90"
    strict-slop: "true"
    post-comment: "true"
```

Ready-to-use starters: [Next.js](examples/starters/nextjs-app-router/), [Lovable / Vite](examples/starters/lovable-vite/), [Vercel Preview](examples/starters/vercel-preview/).

---

## Common Commands

| Command | Purpose |
| --- | --- |
| `proofrun ship [<url>] [--strict-slop]` | Unified 6-pillar `SHIP_READY` / `DO_NOT_SHIP` gate (auto-detects local dev server), HTML report, SHA-256 receipt & AI fix prompt |
| `proofrun install --skills` | Install token-efficient `SKILL.md` for Claude Code, Cursor, OpenCode, Cline, Windsurf, or GitHub Copilot |
| `proofrun ui` | Open Local Visual Studio (slider diff, site audit, ship gate, flow replay, portfolio) |
| `proofrun audit <url> --watch` | Live QA loop updating `.proofrun/fix-prompt.txt` on every file save |
| `proofrun compare <before> <after>` | YIQ pixel diff (`45ms` mobile / `137ms` desktop) + bounding boxes + heatmap |
| `proofrun record -- npm test` | Bind real test exit code & Git diff hash into `.proofrun/evidence.json` |
| `proofrun doctor` | Check Chrome CDP, Node 22+, and `proofrun.config.json` readiness |

---

## Documentation & Privacy

- **100% Local & GDPR-Safe by Architecture**: ProofRun talks directly to your installed Chrome/Brave/Edge/Arc via CDP. Zero screenshots, HTML, cookies, network traces, or telemetry are ever uploaded ([Privacy Policy](https://solve-for-x-labs.github.io/proofrun/privacy.html)).
- **Guides**: [Non-Dev Guide](docs/NON-DEV-GUIDE.md) · [Agency QA Playbook](docs/AGENCY-QA-PLAYBOOK.md) · [Engineering Guide (`AGENTS.md`)](AGENTS.md) · [`llms.txt`](llms.txt) · [Changelog](CHANGELOG.md)
- **License**: [MIT](LICENSE)
