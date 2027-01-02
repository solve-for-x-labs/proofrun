# ProofRun Benchmarks — Reproducible Real-Chrome & Pixel Numbers

> **Proof, not vibes.** Every number on this page comes from deterministic scripts you can run locally on your own machine in under 15 seconds — zero cloud accounts, zero LLM tokens, zero mock data.

## 1. 5-Archetype Live Chrome Ship Gate Benchmark

Runs `runShipCheck(url, { strictSlop: true })` against 5 local HTTP fixtures in real headless Chrome (Desktop `1280×800` + Mobile `390×844` + WCAG 2.1 AA + Vibe Security + Links/Crawlability + Social Meta + UI Focus).

Measured on **Node `v26.9.0` · Apple Silicon (`darwin/arm64`)**:

| Archetype | Expected | Verdict | Health Score | Focus Score | Issues | Failed Pillars | Wall Time |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **1. Vibe SaaS Checkout** (`$NaN`, occluded CTA, `sb_secret_` key, low contrast, parenthetical button) | `FAIL` | **DO_NOT_SHIP** | `0/100` | `96/100` | `11` | `visual`, `wcag`, `security`, `focus` | `2.32s` |
| **2. AI-Generated Landing** (`Lorem ipsum`, `Acme Corp`, `**markdown**`, `{{var}}`, 8-badge soup, 3× duplicate cards) | `FAIL` | **DO_NOT_SHIP** | `32/100` | `72/100` | `11` | `visual`, `focus` | `2.16s` |
| **3. Mobile Pricing Break** (`+130px` overflow at `390px`, `16×16` tap target, broken image) | `FAIL` | **DO_NOT_SHIP** | `36/100` | `100/100` | `8` | `visual`, `wcag`, `links` | `2.25s` |
| **4. Staging Crawl Trap** (`robots.txt Disallow: /`, `noindex`, dead link, `Vite + React + TS` title) | `FAIL` | **DO_NOT_SHIP** | `46/100` | `100/100` | `8` | `visual`, `wcag`, `links`, `social` | `2.58s` |
| **5. Clean Production Control** (semantic HTML, favicon, contrast, metadata, `robots.txt` + `llms.txt`) | `PASS` | **SHIP_READY** | `100/100` | `100/100` | `0` | `none` | `2.23s` |

- **Detection accuracy:** **5 / 5 (100%)**
- **False positives on clean production control:** **0 (0.0%)**
- **Median full 6-pillar real-Chrome check time:** **`2.25s`**
- **LLM API cost:** **`$0.00`**

Reproduce locally:
```bash
node scripts/bench-templates.mjs
node scripts/bench-templates.mjs --json
```

---

## 2. Zero-Dependency YIQ Pixel Diff Engine Benchmark

Pure Node.js `node:zlib` + YIQ perceptual diff + connected-component bounding-box extraction (`bin/png-pixel.mjs`, zero native C++ addons, zero `sharp` / `canvas` / `pixelmatch` dependencies).

Measured on **Node `v26.9.0` · Apple Silicon (`darwin/arm64`)**:

| Viewport | Resolution | Median Diff Time | Throughput | Diff Regions |
| --- | --- | --- | --- | --- |
| **Mobile** | `390×844` | **`50.82ms`** | `6.48 MP/s` | `2` |
| **Desktop** | `1280×800` | **`135.21ms`** | `7.57 MP/s` | `2` |
| **Full HD** | `1920×1080` | **`263.85ms`** | `7.86 MP/s` | `2` |

Reproduce locally:
```bash
node scripts/bench-pixel.mjs
```

---

## 3. Package & Cold-Start Footprint

| Metric | ProofRun (`@solve-for-x-labs/proofrun`) | Typical Playwright / Browser QA Setup |
| --- | --- | --- |
| **Runtime `dependencies`** | **`0`** | `10–80+` packages |
| **Optional `dependencies`** | **`0`** | Browser binary installers |
| **npm tarball size** | **`~611 KB`** | `~10 MB` + `~400 MB` browser downloads |
| **Browser requirement** | Uses existing Chrome / Brave / Edge / Arc via CDP | Downloads bundled Chromium |
| **External cloud uploads** | **`0 bytes`** (100% local) | Screenshots / traces uploaded on SaaS plans |
| **Per-run vision LLM cost** | **`$0.00`** (100% deterministic) | `$0.02–$0.30+` per screenshot loop |

---

## 4. Verification Methodology

1. **No synthetic shortcuts**: `scripts/bench-templates.mjs` boots a real local HTTP server per archetype and runs the exact production `runShipCheck()` pipeline via Chrome DevTools Protocol (`bin/cdp.mjs`).
2. **Real browser network stack**: Even missing `/favicon.ico` 404 responses are caught by Chrome's network listener, which is why the clean control declares a valid inline icon and realistic semantic sections.
3. **Strict focus enforcement**: Every archetype runs with `--strict-slop` enabled so AI placeholder copy, syntax leaks, badge soup, and parenthetical UI clutter are tested alongside layout, WCAG, security, and crawlability.
