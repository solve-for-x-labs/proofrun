# Changelog

## 0.9.0

- Added `proofrun ui` (`bin/ui.mjs`, `proofrun/ui`): zero-dependency local one-click web studio
  bound strictly to `127.0.0.1` with Fail-Closed `Host`, `Origin`, and per-session CSRF token
  validation. Lets non-developers verify URLs, run 1-second demos, inspect past runs, download
  token-free shareable `report.html` files, and auto-save decisions to `.proofrun/decisions.json`.
- Added offline Plain-Language Translator (`bin/explain.mjs`, `proofrun explain`, `proofrun/explain`):
  deterministically translates HTTP 4xx/5xx, CORS, DNS, SSL, timeouts, JS `TypeError`/hydration,
  blank-screen pixels, broken images, and Git `STALE` diagnostics into plain Korean & English
  (meaning, user impact, recommended action) while keeping 100% of raw technical details expandable.
- Added One-Click Human Sign-Off Card inside `report.html`: reviewers select Approve or Request
  Changes, attach optional per-screen notes, copy ready-to-send Slack/chat/PR replies, or download
  a `proofrun-decision.json` audit record.

## 0.8.0

- Added `proofrun report [evidence.json] [--out <dir>] [--lang ko|en]`: turns any ProofRun evidence
  bundle into a self-contained single-file `report.html` (base64-inlined PNG screenshots, traffic-light
  PASS/WARN/FAIL verdict card, live Korean/English toggle, accessible `<dialog>` lightbox zoom,
  one-click Slack/PR summary copy, and expandable Git provenance) plus `summary.md`.
- Added `proofrun check <url> [--out <dir>] [--no-mobile] [--lang ko|en]`: zero-config single-command
  website/app visual verification capturing Desktop + Mobile screens, video, HTTP status, broken images,
  console/network errors, pure-Node blank-screen pixel checks, Git freshness binding, and shareable reports.
- Added `proofrun demo [--out <dir>] [--lang ko|en]`: zero-dependency 1-second interactive report preview
  explicitly labeled `DEMO_SAMPLE`.
- Upgraded `viewer/index.html` into a universal, zero-server drag-and-drop Evidence Viewer (removing
  hardcoded internal URLs) with local folder loading, Korean/English toggle, and built-in sample preview.
- Added `proofrun doctor [--lang ko|en] [--json]`: plain-language environment readiness check for Node 22+, Git, and optional Playwright.
- Added self-contained GitHub Pages landing & interactive showcase (`docs/index.html`) featuring PASS / Blank-Screen FAIL / STALE verdict demos plus zero-upload drag-and-drop evidence loading.
- Added bilingual flagship documentation (`README.md` + `README.ko.md`) and `docs/assets/hero.svg`.

## 0.7.0

- Added `proofrun record -- <cmd...>`: runs any verification command and binds its exit code,
  output digests, and Git working-tree fingerprint (including untracked file contents) into
  `.proofrun/evidence.json`.
- Added `proofrun status [--json]`: inspects `.proofrun/evidence.json` against live Git state
  and returns `FRESH`, `STALE`, `FAILED`, or `MISSING` with deterministic exit codes.
- Added `proofrun hook claude`: evaluates Stop and PreToolUse hook payloads and blocks completion
  or push/PR/publish commands when verification evidence is missing, failing, or stale.
- Added `proofrun mcp`: zero-dependency stdio JSON-RPC 2.0 MCP server (newline and
  `Content-Length` framing) exposing `proofrun_record`, `proofrun_status`, `proofrun_gate`,
  `proofrun_pixel_check`, and `proofrun_pixel_diff`.
- Added Playwright Test Reporter adapter (`proofrun/playwright`): one-line integration that writes
  Git-bound evidence with SHA-256 media integrity and automatic PNG blank-screen checks.
- Added pure-Node PNG pixel & blank-screen verification (`proofrun/pixel`, `proofrun pixel-check`,
  `proofrun pixel-diff`), wired into `readiness` (overrides blank captures to `LIVE_BLANK`) and
  `diff` (`pixelDiff` per step).

## 0.6.0

- Added `proofrun diff`: aligns the same journey recorded at two commits by step id and reports a
  run verdict (`REGRESSION`, `FIX`, `STILL_FAILING`, `STABLE`, `ADDED`, `REMOVED`) and an
  independent visual verdict (`VISUAL_CHANGED`, `VISUAL_IDENTICAL`, `DOM_CHANGED`,
  `DOM_IDENTICAL`, `NO_HASH_BASELINE`) for every step.
- `diff` resolves the commits between the two recorded heads and lists a changed file as a suspect
  for a step only when that step's `sourceRefs` reference it. An unresolvable range is reported as
  `UNAVAILABLE` or `SAME_COMMIT` rather than guessed.
- Added a side-by-side `diff.html` reviewer surface that shows the real before and after captures,
  the exact failed assertion, and the code evidence in one screen.
- Added `proofrun gate`: a merge decision over a recorded bundle with `run-status`, `freshness`,
  `git-binding`, `clean-tree`, `runtime-media`, `network-failures`, and optional `console-events`
  checks, written to `gate.json`.
- `git-binding` now requires a commit that actually resolves in the target repository, so a
  placeholder or foreign sha blocks instead of passing.
- `--no-fresh` is recorded as a `WARN`, never as a `PASS`.
- Exit codes are now stable across commands: `0` pass, `1` error, `2` stale evidence, `3` gate
  blocked or regression found.
- Added a pull-request CI workflow example at `examples/ci/evidence-gate.yml` and
  `docs/REGRESSION-GATE.md`.

## 0.5.0

- Added `proofrun merge`: combines web and mobile runtime manifests into one cross-surface admin
  viewer and `evidence-bundle.json`.
- Added an adapter-neutral mobile evidence schema so Maestro, ARTEMIS, Appium, and native test
  runners can emit the same manifest without ProofRun reimplementing device control.
- Steps without captured media render as `NO_RUNTIME_MEDIA` instead of being presented as a pass.
- Journey capture now uses the viewport by default; `fullPage` must be requested in the spec.

## 0.4.2

- The CLI reads its version from the installed package metadata, so the release version and the
  reported version cannot drift.

## 0.4.0

- Added real Playwright-backed user journey capture and visual replay.
- Recorded per-step screenshots, assertions, console/network failures, DOM/screenshot hashes, and
  Git freshness.
- Added `proofrun journey` and `proofrun verify` with explicit `STALE_REVERIFY_REQUIRED` handling.
- Added a runnable journey fixture and schema examples.

## 0.3.0

- Added broad source-extension discovery for common JS/TS, Python, Go, Rust, JVM, Swift, Vue,
  Svelte, PHP, and Ruby repositories.
- Added `--format`, `--include`, `--exclude`, `--help`, and `--version` CLI options.
- Added stable `schemaVersion` and relative provenance paths.
- Added OSS repository metadata, contributing guidance, and security policy.

## 0.2.0

- First installable GitHub Release CLI.
