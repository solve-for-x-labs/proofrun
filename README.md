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
  <a href="https://www.npmjs.com/package/@solve-for-x-labs/proofrun"><img alt="npm downloads" src="https://img.shields.io/npm/dm/%40solve-for-x-labs%2Fproofrun?style=flat-square&color=0f172a"></a>
  <a href="https://github.com/marketplace/actions/proofrun-visual-diff"><img alt="GitHub Marketplace" src="https://img.shields.io/badge/GitHub%20Marketplace-Action-0f172a?style=flat-square&logo=github"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-475569?style=flat-square"></a>
</p>

<p align="center">
  <strong>Less clutter. Zero broken launches.</strong><br>
  1-click visual QA, vibe security, and AI slop detection on your live page — 0 dependencies, 0 browser download, <code>$0</code> LLM cost.
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb"><strong>Chrome Extension</strong></a> &middot;
  <a href="https://solve-for-x-labs.github.io/proofrun/">Live Web Studio</a> &middot;
  <a href="https://github.com/marketplace/actions/proofrun-visual-diff">GitHub Action</a> &middot;
  <a href="docs/NON-DEV-GUIDE.md">Non-Dev Guide</a> &middot;
  <a href="README.ko.md">한국어</a>
</p>

---

## Quick Start

<p align="center">
  <img src="./docs/assets/demo-loop.gif" alt="ProofRun v4 12-second loop: spot broken layouts and AI slop with numbered pins, copy 1-click AI fix request, and ship 100/100" width="100%">
</p>

### 1. Non-Developers — 1 Click in Chrome
Install the free [**ProofRun Chrome Extension**](https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb) or open the [**0-Install Web Studio**](https://solve-for-x-labs.github.io/proofrun/). Click the toolbar icon on any Lovable, v0, Bolt, localhost, or production tab to pin broken layouts, contrast issues, leaked keys, and AI clutter — then copy a 1-click AI fix prompt.

### 2. Developers — 1 Command Pre-Launch Check
```bash
npx @solve-for-x-labs/proofrun ship https://your-app.example.com
```
Add `--strict-slop` to fail (`DO_NOT_SHIP`, exit `3`) whenever placeholder copy, raw markdown/template leaks, badge clutter, or parenthetical UI labels appear.

### 3. Coding Agents — Token-Efficient `SKILL.md` (Recommended over Heavy MCP)
Modern coding agents work faster with a concise CLI skill than loading dozens of MCP tool schemas into every turn:
```bash
npx skills add solve-for-x-labs/proofrun                   # Install via skills.sh CLI
npx @solve-for-x-labs/proofrun install --skills            # .agents/skills/proofrun/SKILL.md
npx @solve-for-x-labs/proofrun install --skills=claude     # Claude Code (.claude/skills)
npx @solve-for-x-labs/proofrun install --skills=cursor     # Cursor (.cursor/skills)
npx @solve-for-x-labs/proofrun install --skills --global   # Install globally in home dir
```
Prefer MCP? ProofRun is also live on the [Official MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=solve-for-x-labs) (`npx @solve-for-x-labs/proofrun setup-ai`).

---

## Why ProofRun

<p align="center">
  <img src="./docs/assets/before-after-compare.png" alt="Fragmented QA stack vs ProofRun v4.0: 0 deps, $0 LLM cost, 6 pre-launch pillars, CLI SKILL.md" width="100%">
</p>

## 6 Pre-Launch Pillars in One Local Pass

| Pillar | What ProofRun Catches Locally (`$0` LLM tokens) |
| --- | --- |
| **1. Visual & Mobile Layout** | Blank screens, horizontal overflow, occluded CTA buttons, clipped text, broken images, leaked `$NaN` / `undefined` |
| **2. Accessibility & Speed** | WCAG 2.1 color contrast, undersized tap targets, keyboard Tab traps, LCP / TTFB / CLS Web Vitals |
| **3. Security & Secrets** | Leaked Stripe/GitHub/Supabase keys, open Supabase RLS tables (`--probe-security`), `/.env`, `/.git/HEAD`, missing security headers, insecure cookies |
| **4. Links & Crawlability** | Broken internal/external links & assets, accidental `robots.txt Disallow: /`, `llms.txt` check |
| **5. Social Cards & Meta** | Live X / Slack / LinkedIn / KakaoTalk Open Graph preview + copy-paste `<meta>` fix tags |
| **6. Focus & Clean UI** | Deterministic AI slop detector: `Lorem ipsum` / `Acme` / `TODO:` placeholders, unrendered `**markdown**` / `{{var}}`, parenthetical UI button clutter, hero badge soup, duplicate copy-paste cards |

---

## Interactive Visual Studio & Chrome Pins

<p align="center">
  <img src="./docs/assets/extension-sidepanel-pins.png" alt="ProofRun Chrome Extension Side Panel highlighting live defects with numbered pins and 1-click AI fix prompt" width="100%">
</p>

Launch the calm Local Visual Studio on your machine anytime:
```bash
npx @solve-for-x-labs/proofrun ui
```

---

## GitHub Actions CI (`0` Playwright Install)

Add ProofRun to any pull request via the [GitHub Marketplace Action](https://github.com/marketplace/actions/proofrun-visual-diff):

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
| `proofrun ship <url> [--strict-slop]` | Unified 6-pillar `SHIP_READY` / `DO_NOT_SHIP` check, HTML report, SHA-256 receipt, and AI fix prompt |
| `proofrun install --skills` | Install token-efficient `SKILL.md` for Claude Code, Cursor, Windsurf, or `.agents/skills` |
| `proofrun ui` | Open Local Visual Studio (slider diff, site audit, flow replay, portfolio) |
| `proofrun audit <url> --watch` | Live QA loop updating `.proofrun/fix-prompt.txt` on every file save |
| `proofrun compare <before> <after>` | YIQ pixel diff + bounding boxes + heatmap between production and localhost |
| `proofrun record -- npm test` | Bind real test exit code & Git diff hash into `.proofrun/evidence.json` |
| `proofrun doctor` | Check Chrome CDP, Node 22+, and `proofrun.config.json` readiness |

---

## Documentation & Privacy

- **100% Local & Private**: ProofRun talks directly to your installed Chrome/Brave/Edge/Arc via CDP. Zero screenshots, HTML, cookies, or telemetry are ever uploaded ([Privacy Policy](https://solve-for-x-labs.github.io/proofrun/privacy.html)).
- **Guides**: [Non-Dev Guide](docs/NON-DEV-GUIDE.md) · [Agency QA Playbook](docs/AGENCY-QA-PLAYBOOK.md) · [Engineering Guide (`AGENTS.md`)](AGENTS.md) · [`llms.txt`](llms.txt) · [Changelog](CHANGELOG.md)
- **License**: [MIT](LICENSE)
