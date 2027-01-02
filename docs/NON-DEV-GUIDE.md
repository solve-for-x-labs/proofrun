# ProofRun for Non-Developers, Vibe-Coders & Teams

> **Proof, not vibes. — Don't let AI ship blind.** / **감이 아니라 증거로 배포하세요. — AI가 눈 감고 배포하게 두지 마세요.**

You do **not** need Playwright, Docker, or terminal scripting to catch broken buttons, unreadable text, leaked keys, or AI UI clutter before shipping.

---

## 1. Fastest Start — 1-Click Chrome Extension (Free)

Install [**ProofRun on the Chrome Web Store**](https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb):

1. Open any page you built in **Lovable, v0, Bolt, Cursor, Claude Code**, `localhost`, or production.
2. Click the **ProofRun** icon in your Chrome toolbar.
3. ProofRun pins visual breaks, contrast problems, leaked keys, and AI clutter (`#1–#N`) directly on the live page without uploading a single byte.
4. Pick your AI builder and click **Copy AI Fix Prompt**, then paste it straight into chat.

---

## 2. 0-Install Web Studio (No Extension Required)

Open **https://solve-for-x-labs.github.io/proofrun/** in any browser:

1. Drop **Before** and **After** screenshots onto the stage — pixel diffing runs 100% inside your browser.
2. Slide between Before and After or click **Ship Check Example** / **Broken UI Example** to explore a live scorecard.
3. Click **Copy AI Fix Request** or **Save Sign-Off Receipt** to share a tamper-evident SHA-256 verification record with clients or teammates.

---

## 3. 1-Command Pre-Launch Check & Calm Local Studio

With Node.js 22+ installed, ProofRun connects directly to your existing Chrome, Brave, Edge, or Arc (zero 400MB browser download, `$0` LLM cost):

```bash
# Run all 6 pre-launch checks in one pass (add --strict-slop to block AI clutter)
npx @solve-for-x-labs/proofrun ship https://your-app.example.com --strict-slop

# Open the visual Local Studio in your browser
npx @solve-for-x-labs/proofrun ui
```

### Connect Your AI Coding Agent in 1 Line

```bash
npx skills add solve-for-x-labs/proofrun
# or via ProofRun directly:
npx @solve-for-x-labs/proofrun install --skills=claude
npx @solve-for-x-labs/proofrun install --skills=cursor
```

---

## 4. What the 6 Pre-Launch Pillars Catch Automatically

| Pillar | Plain-Language Meaning |
| --- | --- |
| **1. Visual & Mobile Layout** | Blank screens, mobile horizontal overflow, cookie banners blocking CTA buttons, clipped headings, broken images, and leaked `$NaN` or `undefined` copy |
| **2. Accessibility & Speed** | Low-contrast text that users struggle to read, tiny mobile buttons, keyboard Tab traps, and slow Core Web Vitals |
| **3. Security & Secrets** | Exposed live API keys in page bundles, plaintext HTTP login forms, missing security headers, and opt-in read-only checks for open Supabase RLS tables (`--probe-security`) |
| **4. Links & Crawlability** | Broken internal/external links and images, plus accidental staging `robots.txt Disallow: /` blocks that hide your site from search engines |
| **5. Social Cards & Meta** | Live previews for X, Slack, LinkedIn, and KakaoTalk share cards with 1-click copyable `<meta>` fixes |
| **6. Focus & Clean UI** | Deterministic AI slop checks: `Lorem ipsum` / `Acme` / `TODO:` placeholders, unrendered `**markdown**` or `{{template}}` tokens, parenthetical UI button clutter, hero badge soup, and copy-pasted duplicate cards |

---

## 5. Client & Team Sign-Off (Zero SaaS Accounts)

Every run writes standalone offline files you can drop into Slack, Notion, or email:

- **`ship.html` / `scorecard.html`**: Single-file executive summary with a 1-click **Copy AI Fix Request** and **Copy Issue Draft** workflow for GitHub or Linear.
- **`signoff.json` + `signoff.html`**: Tamper-evident SHA-256 receipt and print-ready PDF certificate — click **Verify Receipt** anytime at https://solve-for-x-labs.github.io/proofrun/ or inside Local Studio.
- **Logged-In Staging & Continuous Checks**: Use `npx @solve-for-x-labs/proofrun auth https://staging.your-app.com` to sign in once inside Chrome for authenticated audits, and use **SLA Monitor** in Local Studio to track pass rates over time.

For agencies delivering to multiple clients, see [docs/AGENCY-QA-PLAYBOOK.md](AGENCY-QA-PLAYBOOK.md).
