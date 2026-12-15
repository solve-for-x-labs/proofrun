# ProofRun

**Zero-install Before/After visual diff and PR proof verifier for AI coding agents and developers.**

[한국어](README.ko.md) · [Live Slider Preview](https://solve-for-x-labs.github.io/proofrun/)

ProofRun drives the **Chrome, Brave, Edge, or Arc already installed on your machine** over pure Node 22 WebSocket + Chrome DevTools Protocol — **no `npm install playwright`, no 400MB browser download, zero runtime dependencies**.

Compare two URLs or snapshot a local baseline before an AI agent edits your UI, inspect changes with a clean **Before / After slider and pixel-diff heatmap**, automatically block **blank screens, mobile horizontal overflow, broken images, HTTP 5xx, and console errors**, and paste or post proof straight into GitHub PRs.

---

## Quickstart

### 1. Visual Studio in your browser
```bash
node bin/proofrun.mjs ui
```
Opens a clean white single-canvas Before / After comparator at `http://127.0.0.1:4318`. Paste any two URLs (or save a local baseline first) and drag the slider.

### 2. Compare two live URLs (e.g. production vs localhost)
```bash
node bin/proofrun.mjs compare https://your-prod.app http://localhost:3000
```

### 3. Snapshot before edits, verify after edits
```bash
# Before you or an AI agent touches UI code
node bin/proofrun.mjs baseline http://localhost:3000

# After editing — diffs desktop & mobile, blocks broken layouts
node bin/proofrun.mjs compare http://localhost:3000

# Print or post clean Markdown summary to your GitHub PR
node bin/proofrun.mjs pr
node bin/proofrun.mjs pr --post --attach
```

### 4. GitHub Actions (Zero-Install CI)
Uses `ubuntu-latest`'s pre-installed Chrome — no Playwright download, no S3 bucket, no SaaS keys. See [examples/ci/visual-diff-pr.yml](examples/ci/visual-diff-pr.yml) for a full workflow.

```yaml
- uses: solve-for-x-labs/proofrun@v1
  env:
    GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
  with:
    before-url: https://your-prod.example.com
    after-url: https://your-preview.example.com
    post-comment: "true"
    attach: "true"
```

---

## Why ProofRun

- **Zero Browser Setup**: Automatically finds Chrome, Brave, Edge, or Arc on macOS, Windows, and Linux using built-in Node 22+ `WebSocket` + CDP (falls back to Playwright if installed in CI).
- **Real Visual Truth, Not Mocked Unit Tests**:
  - Interactive **Slider / Side-by-Side / Pixel Diff Heatmap** HTML report (`report.html`, self-contained with embedded PNGs)
  - Pure-Node PNG **blank-screen detection** (catches white/black crash screens even on HTTP 200)
  - **Mobile horizontal overflow & DOM geometry audit** (`scrollWidth > innerWidth`, occluded CTA buttons via hit-testing, and clipped headings/labels)
  - **1-Click AI Fix Prompt Compiler** (`proofrun fix-prompt`) turning failures + spatial `diffBounds` into copy-pasteable prompts for Lovable, v0, Cursor, or Claude Code
  - **Serverless Browser Studio** (`viewer/index.html` & live GitHub Pages preview): drag & drop 2 screenshots for instant client-side Canvas diff, slider/heatmap, AI fix prompt copy, and PBP v1 Sign-Off Receipt
  - **Open Proof Bundle Protocol v1** (`schemas/pbp-v1.schema.json`, Draft 2020-12 JSON Schema)
  - Broken `<img>`, HTTP 4xx/5xx, and JS console/page error capture
- **Git-Freshness & AI Agent Guard**:
  - Binds every comparison to your exact Git `HEAD` + working-tree + untracked-file SHA-256 hash — editing a file after verification automatically invalidates stale proof.
  - Built-in stdio **MCP server** (`proofrun mcp`) exposing `proofrun_baseline`, `proofrun_compare`, `proofrun_record`, `proofrun_status`, `proofrun_gate`, `proofrun_pixel_check`, and `proofrun_pixel_diff`.
  - Built-in **Claude Code Stop / PreToolUse hook** (`proofrun hook claude`) to block finishing or pushing broken/unverified UI.

---

## CLI Reference

| Command | Purpose |
| --- | --- |
| `proofrun ui` | Launch clean local Before / After visual comparator (`127.0.0.1` only) |
| `proofrun compare <before> <after>` | Capture desktop + mobile diff, heatmap PNG, `report.html`, and `pr-comment.md` (supports `--click <selector>`) |
| `proofrun audit <url> [--routes /,/pricing]` | Multi-route full-site QA audit with 0-100 Health Score, `scorecard.html`, and Master AI Fix Prompt |
| `proofrun baseline <url>` | Save a Before visual snapshot to `.proofrun/baseline/` |
| `proofrun compare <after>` | Diff `<after>` against the saved baseline |
| `proofrun pr [--post]` | Output or post Before / After Markdown table to the current GitHub PR |
| `proofrun fix-prompt [compare.json]` | Compile a copy-pasteable AI fix prompt (`--tool universal\|cursor\|lovable\|v0\|claude-code`) |
| `proofrun check <url>` | Single-URL desktop + mobile visual verification |
| `proofrun doctor` | Verify Node 22+, Git, and detected local Chrome/Edge/Brave |
| `proofrun mcp` | Start zero-dependency stdio MCP server for AI coding agents |
| `proofrun hook claude` | Claude Code `Stop` / `PreToolUse` freshness & visual proof gate |
| `proofrun record -- <cmd>` | Bind any test/build command to live Git working-tree fingerprint |

---

## Programmatic TypeScript SDK

```ts
import { auditSite, compareUrls, compileFixPrompt, validateProofBundle } from "proofrun/sdk";
```

Ships strict TypeScript definitions (`types/index.d.ts`) and a zero-dependency PBP v1 bundle validator (`validateProofBundle`).

## Development

```bash
npm test
```

MIT License.
