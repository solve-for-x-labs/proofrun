# ProofRun Starter Configs (Next.js / Vercel · Lovable / v0 / Bolt)

Copy the matching JSON file to `proofrun.config.json` at the root of your project, then run:

```bash
npx @solve-for-x-labs/proofrun ship
```

| Template | Best For | Key Pre-Configured Checks |
| --- | --- | --- |
| [`nextjs-vercel-proofrun.config.json`](nextjs-vercel-proofrun.config.json) | Next.js / Vercel staging & preview deployments | Multi-route sitemap audit, Light/Dark themes, Desktop+Mobile, keyboard Tab focus check, opt-in security probes, `minScore: 90`, SARIF 2.1.0, Cursor AI fix prompts |
| [`lovable-v0-proofrun.config.json`](lovable-v0-proofrun.config.json) | Lovable / v0 / Bolt vibe-coded apps | 1-command `proofrun ship`, opt-in read-only Supabase RLS + `/.env` probes, WCAG/Mobile checks, Lovable-tailored AI fix prompts, tamper-evident SHA-256 receipt |

For automated PR gating on GitHub, copy [`../ci/ship-gate.yml`](../ci/ship-gate.yml) to `.github/workflows/ship-gate.yml`.
