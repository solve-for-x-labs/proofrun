# Agency & Team Client QA Playbook (비개발자·에이전시 검수 가이드)

> **For PMs, agencies, vibe-coding teams, and companies (e.g. Solve for X / Soluni) delivering web apps to clients without installing Playwright or paying for a visual QA SaaS.**

---

## Why This Workflow Exists

When teams build fast with Lovable, v0, Bolt, Cursor, or Claude Code, three problems slow down client handoffs:
1. **"It looked fine on my laptop"** — mobile horizontal overflow (`390×844`), occluded CTAs, leaked `undefined`/`NaN` copy, and low-contrast text slip into staging.
2. **Endless Slack screenshot ping-pong** — clients paste cropped screenshots without selectors, viewports, or reproducible proof.
3. **No sign-off audit trail** — nobody has a tamper-evident record of what was verified at handoff time.

ProofRun turns this into a **3-minute repeatable client QA protocol**.

---

## Step 1 — Run Full-Site Visual & WCAG Audit (Zero Install)

### Option A: Non-Developer Local Studio (No Terminal Flags)
```bash
npx --yes @solve-for-x-labs/proofrun ui
```
1. Open the **Site Audit (0–100)** tab and paste your staging or production URL.
2. Enable **Sitemap Auto-Discover**, **Safe Auto-Explore**, and **Light + Dark** as needed.
3. Click **Run Audit** → click **Connect AI IDEs** once if you use Cursor / Claude Code / Windsurf / VS Code.

### Option B: One-Command CLI for Client Handoff
```bash
npx --yes @solve-for-x-labs/proofrun audit https://staging.your-client-app.com \
  --sitemap \
  --explore \
  --themes light,dark \
  --min-score 90 \
  --lang ko
```

ProofRun writes a complete self-contained handoff folder in `.proofrun/audit/`:
- `qa-card.svg` — **1200×630 Shareable QA Verification Card** (drop straight into Slack, Notion, client decks, or PRs)
- `scorecard.html` — **Single-file interactive report** (clickable `#1`–`#10` defect pins, Desktop/Mobile screenshots, 1-click AI Fix Prompt, zero external assets)
- `audit.json` — **PBP v1 verifiable proof bundle** (SHA-256 digest + Git freshness fingerprint)
- `badge.svg` — **Health Score README/dashboard badge**

---

## Step 2 — Fix Remaining Issues in 1 Click (AI Builder Loop)

1. Open `scorecard.html` (or stay in `proofrun ui`).
2. Click any numbered defect pin (`#1`–`#10`) or click **Copy AI Fix Prompt** (tailored for **Lovable**, **v0**, **Cursor**, or **Claude Code**).
3. Paste into your AI coding tool → re-run `proofrun audit` until the Health Score reaches your target (`90+ Grade A`).

---

## Step 3 — Deliver Shareable Proof & Client Sign-Off Receipt

1. Send **`scorecard.html`** and **`qa-card.png`** (downloaded with 1 click in Local Studio or https://solve-for-x-labs.github.io/proofrun/) to your client or PM.
2. Reviewers inspect Desktop + Mobile Light/Dark views offline in their browser and export a **SHA-256 Sign-Off Receipt** (`proofrun-signoff.json`) bound to the exact bundle digest.
3. For GitHub-hosted client repos, drop [examples/ci/site-audit-pr.yml](../examples/ci/site-audit-pr.yml) into `.github/workflows/` so every pull request automatically posts annotated defect PNGs and enforces `min-score: 85`+.
