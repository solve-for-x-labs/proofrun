#!/usr/bin/env node
/**
 * Zero-dependency deterministic pixel-diff baseline benchmark for ProofRun.
 * Measures pure-Node 22 throughput (YIQ anti-aliasing + 16x16 diffRegions)
 * across Mobile (390x844), Desktop (1280x800), and Full HD (1920x1080) to establish
 * an exact reference baseline for Phase 2 Rust/WASM (`crates/proofrun-core`).
 */
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { diffPngBuffers, encodePngRgba } from "../bin/png-pixel.mjs";

function makeSyntheticPair(width, height) {
  const before = Buffer.alloc(width * height * 4);
  const after = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const bg = y < 64 ? 24 : 248;
      before[i] = bg;
      before[i + 1] = bg;
      before[i + 2] = bg;
      before[i + 3] = 255;

      // Introduce two distinct layout shift clusters (top nav CTA + lower pricing card)
      const inTopChange = y >= 18 && y < 44 && x >= width - 160 && x < width - 24;
      const inCardChange = y >= Math.floor(height * 0.55) && y < Math.floor(height * 0.65) && x >= 40 && x < Math.min(width - 40, 320);
      if (inTopChange) {
        after[i] = 220;
        after[i + 1] = 38;
        after[i + 2] = 38;
        after[i + 3] = 255;
      } else if (inCardChange) {
        after[i] = 27;
        after[i + 1] = 100;
        after[i + 2] = 218;
        after[i + 3] = 255;
      } else {
        after[i] = bg;
        after[i + 1] = bg;
        after[i + 2] = bg;
        after[i + 3] = 255;
      }
    }
  }
  return {
    beforePng: encodePngRgba(width, height, before),
    afterPng: encodePngRgba(width, height, after)
  };
}

export function runPixelBenchmark({
  iterations = 3,
  viewports = [
    { name: "mobile", width: 390, height: 844 },
    { name: "desktop", width: 1280, height: 800 },
    { name: "full-hd", width: 1920, height: 1080 }
  ]
} = {}) {
  const results = [];
  for (const vp of viewports) {
    const { beforePng, afterPng } = makeSyntheticPair(vp.width, vp.height);
    // Warmup
    const sample = diffPngBuffers(beforePng, afterPng, { ignoreAntialiasing: true });
    const timings = [];
    for (let i = 0; i < iterations; i += 1) {
      const t0 = performance.now();
      diffPngBuffers(beforePng, afterPng, { ignoreAntialiasing: true });
      timings.push(performance.now() - t0);
    }
    timings.sort((a, b) => a - b);
    const medianMs = Number(timings[Math.floor(timings.length / 2)].toFixed(2));
    const mpixPerSec = Number((((vp.width * vp.height) / 1_000_000) / (medianMs / 1000)).toFixed(2));
    results.push({
      viewport: vp.name,
      width: vp.width,
      height: vp.height,
      totalPixels: vp.width * vp.height,
      iterations,
      medianMs,
      mpixPerSec,
      diffPixels: sample.diffPixels,
      regionsDetected: sample.diffRegions.length
    });
  }
  return {
    engine: "node-pure-js",
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    capturedAt: new Date().toISOString(),
    results
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const isJson = process.argv.includes("--json");
  const report = runPixelBenchmark();
  if (isJson) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    process.stdout.write(`ProofRun Pixel Benchmark (${report.engine} · ${report.nodeVersion} · ${report.platform}/${report.arch})\n`);
    for (const r of report.results) {
      process.stdout.write(`  ${r.viewport.padEnd(8)} ${r.width}x${r.height}  median=${r.medianMs}ms  throughput=${r.mpixPerSec} MP/s  regions=${r.regionsDetected}\n`);
    }
  }
}
