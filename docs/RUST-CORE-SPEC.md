# ProofRun Phase 2 — Rust/WASM Core Specification (`crates/proofrun-core`)

> **Status**: Contract Locked (ready to compile once `rustc`/`cargo`/`wasm-pack` toolchain is mounted)
> **Goal**: Single deterministic Rust visual-diff core shared across:
> 1. **Native Cargo Crate** (`crates/proofrun-core`) for **Solve for X / Soluni** backend QA services and high-throughput CLI execution.
> 2. **WebAssembly Module** (`crates/proofrun-wasm`) for the Zero-Install Web Studio (`docs/index.html`) and `@solve-for-x-labs/proofrun/sdk` browser consumers — zero engine drift against Node 22 (`bin/png-pixel.mjs`).

---

## 1. Workspace Layout

```text
Cargo.toml                          # Workspace root (resolver = "2")
crates/
  proofrun-core/
    Cargo.toml                      # Zero-std-network pure compute crate (no_std-friendly core)
    src/
      lib.rs                        # Public Rust API: inspect_png, diff_rgba, ssim_map, cluster_regions
      yiq.rs                        # Anti-aliasing YIQ perceptual filter (parity with bin/png-pixel.mjs)
      ssim.rs                       # 8x8 windowed structural similarity (SSIM) perceptual score
      regions.rs                    # 16x16 grid BFS connected-component diffRegions clustering
      annotate.rs                   # Pure-Rust RGBA defect pin renderer (#1-#10)
  proofrun-wasm/
    Cargo.toml                      # cdylib + wasm-bindgen target (wasm32-unknown-unknown)
    src/
      lib.rs                        # Thin wasm_bindgen exports calling proofrun-core
```

---

## 2. Deterministic ABI Contract (Byte-for-Byte Parity with `bin/png-pixel.mjs`)

Every output field matches the existing Open Proof Bundle Protocol (`schemas/pbp-v1.schema.json`) so Node 22 pure-JS (`bin/png-pixel.mjs`) remains the automatic zero-install fallback whenever WASM/native binaries are unavailable.

### Input (`DiffOptions`)
| Field | Rust Type | JS Equivalent | Default |
| --- | --- | --- | --- |
| `width` / `height` | `u32` | `image.width` / `image.height` | required |
| `channel_tolerance` | `u8` | `channelTolerance` | `12` |
| `ignore_antialiasing` | `bool` | `ignoreAntialiasing` | `false` |
| `compute_ssim` | `bool` | `computeSsim` | `true` |
| `max_regions` | `usize` | `maxRegions` | `5` |

### Output (`DiffMetrics`)
```rust
#[derive(Debug, Clone, PartialEq)]
pub struct DiffBounds {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct DiffRegion {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    pub diff_pixels: u64,
    pub share: f64,
    pub band: RegionBand, // Top | Middle | Bottom
}

#[derive(Debug, Clone, PartialEq)]
pub struct DiffMetrics {
    pub width: u32,
    pub height: u32,
    pub total_pixels: u64,
    pub diff_pixels: u64,
    pub aa_pixels: u64,
    pub diff_ratio: f64,
    pub diff_percent: f64,
    pub ssim: Option<f64>, // 0.0..=1.0 (1.0 = identical)
    pub diff_bounds: Option<DiffBounds>,
    pub diff_regions: Vec<DiffRegion>,
    pub region_summary: RegionSummary,
}
```

---

## 3. Performance Targets (vs Pure-Node Baseline)

Measure the current Node 22 baseline anytime with zero dependencies:

```bash
node scripts/bench-pixel.mjs --json
```

| Viewport | Pixels | Node 22 Pure-JS Baseline Target | Rust Native (`proofrun-core`) Target | WASM (`proofrun-wasm`) Target |
| --- | --- | --- | --- | --- |
| Mobile (`390×844`) | `329,160` | ~20–45 ms | **< 2 ms** | **< 6 ms** |
| Desktop (`1280×800`) | `1,024,000` | ~55–120 ms | **< 5 ms** | **< 15 ms** |
| Full HD (`1920×1080`) | `2,073,600` | ~110–250 ms | **< 10 ms** | **< 30 ms** |

---

## 4. Soluni Native Integration Example

```rust
use proofrun_core::{diff_rgba, DiffOptions};

let metrics = diff_rgba(&before_rgba, &after_rgba, 1280, 800, DiffOptions {
    ignore_antialiasing: true,
    compute_ssim: true,
    ..Default::default()
})?;
assert!(metrics.diff_ratio <= 0.01 && metrics.ssim.unwrap_or(1.0) >= 0.99);
```

---

## 5. Graceful Runtime Fallback Rule
- `bin/png-pixel.mjs` MUST stay 100% functional with zero runtime dependencies.
- When `proofrun-wasm` is compiled in Phase 2, `bin/png-pixel.mjs` and `docs/index.html` feature-detect WASM loading and fall back seamlessly to pure-JS if restricted by strict CSP (`wasm-unsafe-eval` absent) or unsupported runtimes.
