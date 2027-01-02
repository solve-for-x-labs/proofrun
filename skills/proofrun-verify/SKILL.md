---
name: proofrun-verify
description: Verify live UI changes (layout, security, AI slop) and record fresh Git-bound proof before concluding work or pushing changes.
---

# ProofRun Verification Workflow

Before finishing a task or running `git push` / `gh pr create`:

1. For frontend or web app changes, run the 6-pillar pre-launch check against the running URL (add `--strict-slop` to block UI clutter and placeholder copy):

   ```bash
   npx @solve-for-x-labs/proofrun ship http://localhost:3000 --strict-slop --json
   ```

   Fix every issue listed in `.proofrun/ship/fix-prompt.txt` until `shipDecision` is `SHIP_READY`.

2. Record your real test or verification suite bound to the exact current Git HEAD, tracked diff, and untracked files:

   ```bash
   npx @solve-for-x-labs/proofrun record -- npm test
   ```

   Replace `npm test` with the repository's real check command (`pytest`, `cargo test`, etc.). This writes `.proofrun/evidence.json`.

3. If you edit any file after running `proofrun record`, the recorded evidence immediately becomes `STALE_REVERIFY_REQUIRED`. Re-run after your final edit and check freshness via:

   ```bash
   npx @solve-for-x-labs/proofrun verify .proofrun/evidence.json --repo .
   ```
