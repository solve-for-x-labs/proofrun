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

### Option B: One-Command CLI for Branded Client Handoff
```bash
npx --yes @solve-for-x-labs/proofrun audit https://staging.your-client-app.com \
  --sitemap \
  --explore \
  --themes light,dark \
  --viewports 375x812,768x1024,1440x900 \
  --brand Soluni \
  --client Acme \
  --min-score 90 \
  --receipt \
  --sarif \
  --lang ko
```

ProofRun writes a complete self-contained handoff folder in `.proofrun/audit/`:
- `qa-card.svg` — **1200×630 Shareable QA Verification Card** (white-labeled with `--brand`/`--client`, drop straight into Slack, Notion, client decks, or PRs)
- `scorecard.html` — **Single-file interactive report** (clickable `#1`–`#10` defect pins, Desktop/Tablet/Mobile screenshots, 1-click AI Fix Prompt, zero external assets)
- `audit.json` — **PBP v1 verifiable proof bundle** (SHA-256 digest + Git freshness fingerprint)
- `signoff.json` — **Tamper-evident SHA-256 Sign-Off Receipt** (verify anytime via `proofrun verify-receipt .proofrun/audit/signoff.json` or MCP `proofrun_verify_receipt`)
- `results.sarif` — **OASIS SARIF 2.1.0** security & accessibility report for GitHub Code Scanning
- `badge.svg` — **Health Score README/dashboard badge**

> **Multi-Client Portfolio Rollup**: Aggregate multiple client `.proofrun/audit/` folders into one executive `portfolio.html` + `portfolio-signoff.json` with `npx --yes @solve-for-x-labs/proofrun portfolio ./clients/* --brand Soluni --min-score 90 --receipt --sarif`.

### Option C: Authenticated Staging QA Without Playwright (`proofrun auth`)
For login-gated staging apps or client portals, capture cookies and `localStorage` into a `0o600` session file using your local Chrome window:
```bash
npx --yes @solve-for-x-labs/proofrun auth https://staging.your-client-app.com --out .proofrun/auth.json
npx --yes @solve-for-x-labs/proofrun audit https://staging.your-client-app.com --storage-state .proofrun/auth.json --brand Soluni
```

---

## Step 2 — Fix Remaining Issues in 1 Click (AI Builder & Ticket Loop)

1. Open `scorecard.html` (or stay in `proofrun ui`).
2. Click any numbered defect pin (`#1`–`#10`) or click **Copy AI Fix Prompt** (tailored for **Lovable**, **v0**, **Cursor**, or **Claude Code**), or click **Copy Issue Draft** in Local Studio.
3. For direct Linear or GitHub issue handoffs with the AI Fix Prompt pre-attached:
   ```bash
   npx --yes @solve-for-x-labs/proofrun issue .proofrun/audit/audit.json --target linear --dry-run
   ```
4. Paste into your AI coding tool → re-run `proofrun audit` until the Health Score reaches your target (`90+ Grade A`).

---

## Step 3 — Deliver Shareable Proof, SLA Monitoring & Client Sign-Off Receipt

1. Send **`scorecard.html`** and **`qa-card.png`** (downloaded with 1 click in Local Studio or https://solve-for-x-labs.github.io/proofrun/) to your client or PM.
2. Reviewers inspect Desktop + Mobile Light/Dark views offline in their browser and export a **SHA-256 Sign-Off Receipt** (`proofrun-signoff.json`) bound to the exact bundle digest.
3. Run flake-tolerant scheduled SLA checks with automatic retries (recording `flakyRecovered` without spamming Slack/Discord on transient glitches):
   ```bash
   npx --yes @solve-for-x-labs/proofrun monitor https://your-client-app.com --retries 2 --notify-on change --webhook https://hooks.slack.com/services/...
   ```
4. For GitHub-hosted client repos, drop [examples/ci/site-audit-pr.yml](../examples/ci/site-audit-pr.yml) into `.github/workflows/` so every pull request automatically posts annotated defect PNGs, enforces `min-score: 85`+ and `max-score-drop: 5` via zero-SaaS `auto-baseline: "true"` (`proofrun-baseline` release tag), and runs `--check-keyboard` + pre-launch SEO/structure checks (`noindex-block`, `missing-canonical`, `heading-hierarchy`, `missing-html-lang`).
