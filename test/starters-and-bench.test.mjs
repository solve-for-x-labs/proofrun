import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { validateProofRunConfig } from "../bin/config.mjs";
import { runPixelBenchmark } from "../scripts/bench-pixel.mjs";

test("starter proofrun.config.json templates pass strict validateProofRunConfig", async () => {
  for (const rel of [
    "examples/starters/nextjs-vercel-proofrun.config.json",
    "examples/starters/lovable-v0-proofrun.config.json"
  ]) {
    const raw = JSON.parse(await readFile(resolve(rel), "utf8"));
    const validated = validateProofRunConfig(raw);
    assert.equal(validated.url, raw.url);
    assert.equal(validated.probeSecurity, true);
    assert.equal(validated.receipt, true);
  }
});

test("examples/ci/ship-gate.yml uses ProofRun @v3 ship mode with SARIF and artifact upload", async () => {
  const yml = await readFile(resolve("examples/ci/ship-gate.yml"), "utf8");
  assert.match(yml, /uses:\s*solve-for-x-labs\/proofrun@v3/);
  assert.match(yml, /mode:\s*ship/);
  assert.match(yml, /probe-security:\s*"true"/);
  assert.match(yml, /upload-sarif@v3/);
  assert.match(yml, /ship-signoff\.html/);
});

test("docs/assets/ship-gate-demo.svg is self-contained, accessible, and honors prefers-reduced-motion", async () => {
  const svg = await readFile(resolve("docs/assets/ship-gate-demo.svg"), "utf8");
  assert.match(svg, /role="img"/);
  assert.match(svg, /prefers-reduced-motion:\s*reduce/);
  assert.match(svg, /DO NOT SHIP/);
  assert.match(svg, /SHIP READY/);
  assert.ok(!svg.includes("<script"), "Animated demo SVG must not embed scripts");
});

test("docs/RUST-CORE-SPEC.md locks Phase 2 ABI and scripts/bench-pixel.mjs runs deterministically", async () => {
  const spec = await readFile(resolve("docs/RUST-CORE-SPEC.md"), "utf8");
  assert.match(spec, /crates\/proofrun-core/);
  assert.match(spec, /crates\/proofrun-wasm/);
  assert.match(spec, /pub struct DiffMetrics/);

  const bench = runPixelBenchmark({
    iterations: 2,
    viewports: [{ name: "smoke", width: 200, height: 120 }]
  });
  assert.equal(bench.engine, "node-pure-js");
  assert.equal(bench.results.length, 1);
  assert.ok(bench.results[0].medianMs >= 0);
  assert.ok(bench.results[0].diffPixels > 0);
  assert.equal(bench.results[0].regionsDetected, 2);
});
