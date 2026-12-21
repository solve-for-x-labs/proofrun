---
name: proofrun-verify
description: Record fresh, Git-bound verification evidence before concluding work or pushing changes.
---

# ProofRun Verification Workflow

Before finishing a task or running `git push` / `gh pr create`:

1. Run your real test or verification suite through ProofRun so the result is bound to the exact current Git HEAD, tracked diff, and untracked files:

   ```bash
   proofrun record -- npm test
   ```

   Replace `npm test` with the repository's real check command (`pytest`, `npx playwright test`, etc.). This writes `.proofrun/evidence.json`.

2. If you edit any file after running `proofrun record`, the recorded evidence immediately becomes `STALE_REVERIFY_REQUIRED`. Re-run `proofrun record -- <cmd>` after your final edit.

3. Check freshness manually at any time:

   ```bash
   proofrun verify .proofrun/evidence.json --repo .
   ```

Do not claim verification passed unless the latest `.proofrun/evidence.json` has `status: "PASSED"` and `proofrun verify` reports `FRESH`.
