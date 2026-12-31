import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { analyzePngPixels, decodePng, diffPngBuffers, encodePngRgba, renderDiffHeatmapPng } from "../bin/png-pixel.mjs";
import { assessEvidenceFile } from "../bin/readiness.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

function solidRgba(width, height, [r, g, b, a = 255]) {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = a;
  }
  return out;
}

function uiMockRgba(width, height) {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (y < Math.floor(height * 0.2)) {
        // Dark header bar
        out[i] = 16; out[i + 1] = 28; out[i + 2] = 48; out[i + 3] = 255;
      } else if (x > Math.floor(width * 0.1) && x < Math.floor(width * 0.45) && y > Math.floor(height * 0.35) && y < Math.floor(height * 0.75)) {
        // Accent card
        out[i] = 52; out[i + 1] = 152; out[i + 2] = 219; out[i + 3] = 255;
      } else if (x > Math.floor(width * 0.55) && x < Math.floor(width * 0.9) && y > Math.floor(height * 0.35) && y < Math.floor(height * 0.75)) {
        // Secondary panel
        out[i] = 46; out[i + 1] = 204; out[i + 2] = 113; out[i + 3] = 255;
      } else {
        // Light canvas background
        out[i] = 244; out[i + 1] = 247; out[i + 2] = 250; out[i + 3] = 255;
      }
    }
  }
  return out;
}

test("PNG codec round-trips RGBA buffers across all 5 PNG scanline filters", () => {
  const width = 24;
  const height = 18;
  const pixels = uiMockRgba(width, height);
  for (const filterType of [0, 1, 2, 3, 4]) {
    const encoded = encodePngRgba(width, height, pixels, { filterType });
    const decoded = decodePng(encoded);
    assert.equal(decoded.width, width);
    assert.equal(decoded.height, height);
    assert.equal(decoded.colorType, "rgba");
    assert.deepEqual(decoded.rgba, pixels, `mismatch on PNG filter type ${filterType}`);
  }
});

test("analyzePngPixels flags blank white/black screens and passes non-blank UI frames", () => {
  const whitePng = encodePngRgba(32, 24, solidRgba(32, 24, [255, 255, 255]), { filterType: 4 });
  const darkPng = encodePngRgba(32, 24, solidRgba(32, 24, [12, 12, 14]), { filterType: 1 });
  const uiPng = encodePngRgba(40, 30, uiMockRgba(40, 30), { filterType: 4 });

  const whiteResult = analyzePngPixels(whitePng);
  assert.equal(whiteResult.isBlank, true);
  assert.equal(whiteResult.verdict, "BLANK_SCREEN");
  assert.equal(whiteResult.dominantColorHex, "#ffffff");

  const darkResult = analyzePngPixels(darkPng);
  assert.equal(darkResult.isBlank, true);
  assert.equal(darkResult.verdict, "BLANK_SCREEN");

  const uiResult = analyzePngPixels(uiPng);
  assert.equal(uiResult.isBlank, false);
  assert.equal(uiResult.verdict, "NON_BLANK");
  assert.ok(uiResult.luminanceStdDev > 20);
});

test("diffPngBuffers distinguishes identical, within-threshold, exceeded, and dimension mismatch", () => {
  const basePixels = uiMockRgba(20, 20);
  const basePng = encodePngRgba(20, 20, basePixels);

  const same = diffPngBuffers(basePng, basePng);
  assert.equal(same.verdict, "IDENTICAL");
  assert.equal(same.diffPixels, 0);
  assert.equal(same.diffRatio, 0);

  // Change 1 pixel out of 400 (0.25% <= 1%)
  const minorPixels = new Uint8Array(basePixels);
  minorPixels[0] = 250; minorPixels[1] = 10; minorPixels[2] = 10;
  const minor = diffPngBuffers(basePng, encodePngRgba(20, 20, minorPixels), { maxDiffRatio: 0.01 });
  assert.equal(minor.verdict, "WITHIN_THRESHOLD");
  assert.equal(minor.diffPixels, 1);

  // Replace entire image with solid white -> 100% diff
  const whitePng = encodePngRgba(20, 20, solidRgba(20, 20, [255, 255, 255]));
  const major = diffPngBuffers(basePng, whitePng, { maxDiffRatio: 0.01 });
  assert.equal(major.verdict, "VISUAL_DIFF_EXCEEDED");
  assert.equal(major.after.isBlank, true);
  assert.ok(major.diffRatio > 0.5);

  const differentSize = encodePngRgba(10, 10, uiMockRgba(10, 10));
  const mismatch = diffPngBuffers(basePng, differentSize);
  assert.equal(mismatch.sameDimensions, false);
  assert.equal(mismatch.verdict, "DIMENSION_MISMATCH");
  assert.deepEqual(mismatch.diffBounds, { x: 0, y: 0, width: 20, height: 20 });
  assert.ok(Math.abs((mismatch.regionSummary.top + mismatch.regionSummary.middle + mismatch.regionSummary.bottom) - 1) < 0.002);
});

test("diffPngBuffers and renderDiffHeatmapPng compute exact diffBounds and 3-band regionSummary", () => {
  const width = 30;
  const height = 30;
  const basePixels = solidRgba(width, height, [240, 240, 240]);
  const basePng = encodePngRgba(width, height, basePixels);

  // Identical images -> diffBounds is null and all region ratios are 0
  const identical = diffPngBuffers(basePng, basePng);
  assert.equal(identical.diffBounds, null);
  assert.deepEqual(identical.regionSummary, { top: 0, middle: 0, bottom: 0 });

  const identicalHeat = renderDiffHeatmapPng(basePng, basePng);
  assert.equal(identicalHeat.diffBounds, null);
  assert.deepEqual(identicalHeat.regionSummary, { top: 0, middle: 0, bottom: 0 });

  // Mutate a 5x4 rectangle strictly in the top band: x in [4..8], y in [2..5]
  const topPixels = new Uint8Array(basePixels);
  for (let y = 2; y <= 5; y += 1) {
    for (let x = 4; x <= 8; x += 1) {
      const i = (y * width + x) * 4;
      topPixels[i] = 20; topPixels[i + 1] = 40; topPixels[i + 2] = 220;
    }
  }
  const topPng = encodePngRgba(width, height, topPixels);
  const topDiff = diffPngBuffers(basePng, topPng);
  assert.deepEqual(topDiff.diffBounds, { x: 4, y: 2, width: 5, height: 4 });
  assert.deepEqual(topDiff.regionSummary, { top: 1, middle: 0, bottom: 0 });

  const topHeat = renderDiffHeatmapPng(basePng, topPng);
  assert.deepEqual(topHeat.diffBounds, { x: 4, y: 2, width: 5, height: 4 });
  assert.deepEqual(topHeat.regionSummary, { top: 1, middle: 0, bottom: 0 });

  // Mutate 10 pixels in middle (y=12, x=5..14) and 10 pixels in bottom (y=24, x=10..19)
  const splitPixels = new Uint8Array(basePixels);
  for (let x = 5; x <= 14; x += 1) {
    const i = (12 * width + x) * 4;
    splitPixels[i] = 10; splitPixels[i + 1] = 10; splitPixels[i + 2] = 10;
  }
  for (let x = 10; x <= 19; x += 1) {
    const i = (24 * width + x) * 4;
    splitPixels[i] = 10; splitPixels[i + 1] = 10; splitPixels[i + 2] = 10;
  }
  const splitPng = encodePngRgba(width, height, splitPixels);
  const splitDiff = diffPngBuffers(basePng, splitPng);
  assert.deepEqual(splitDiff.diffBounds, { x: 5, y: 12, width: 15, height: 13 });
  assert.deepEqual(splitDiff.regionSummary, { top: 0, middle: 0.5, bottom: 0.5 });

  const splitHeat = renderDiffHeatmapPng(basePng, splitPng);
  assert.deepEqual(splitHeat.diffBounds, { x: 5, y: 12, width: 15, height: 13 });
  assert.deepEqual(splitHeat.regionSummary, { top: 0, middle: 0.5, bottom: 0.5 });

  // Edge case: 1px tall image never divides by zero
  const tinyA = encodePngRgba(4, 1, solidRgba(4, 1, [0, 0, 0]));
  const tinyB = encodePngRgba(4, 1, solidRgba(4, 1, [255, 255, 255]));
  const tinyDiff = diffPngBuffers(tinyA, tinyB);
  assert.deepEqual(tinyDiff.diffBounds, { x: 0, y: 0, width: 4, height: 1 });
  assert.deepEqual(tinyDiff.regionSummary, { top: 1, middle: 0, bottom: 0 });
  assert.equal(tinyDiff.diffRegions.length, 1);
});

test("diffPngBuffers and renderDiffHeatmapPng separate distant changes into multi-region diffRegions clusters", () => {
  const width = 96;
  const height = 96;
  const base = solidRgba(width, height, [250, 250, 250]);
  const changed = new Uint8Array(base);

  // Cluster 1 (top header): x=6..25 (20px), y=4..9 (6px) => 120 pixels
  for (let y = 4; y <= 9; y += 1) {
    for (let x = 6; x <= 25; x += 1) {
      const i = (y * width + x) * 4;
      changed[i] = 49; changed[i + 1] = 130; changed[i + 2] = 246;
    }
  }
  // Cluster 2 (bottom footer): x=50..69 (20px), y=82..85 (4px) => 80 pixels
  for (let y = 82; y <= 85; y += 1) {
    for (let x = 50; x <= 69; x += 1) {
      const i = (y * width + x) * 4;
      changed[i] = 239; changed[i + 1] = 68; changed[i + 2] = 68;
    }
  }

  const beforePng = encodePngRgba(width, height, base);
  const afterPng = encodePngRgba(width, height, changed);

  for (const res of [diffPngBuffers(beforePng, afterPng), renderDiffHeatmapPng(beforePng, afterPng)]) {
    assert.equal(res.diffPixels, 200);
    assert.deepEqual(res.diffBounds, { x: 6, y: 4, width: 64, height: 82 });
    assert.equal(res.diffRegions.length, 2);
    assert.deepEqual(res.diffRegions[0], {
      x: 6, y: 4, width: 20, height: 6, diffPixels: 120, share: 0.6, band: "top"
    });
    assert.deepEqual(res.diffRegions[1], {
      x: 50, y: 82, width: 20, height: 4, diffPixels: 80, share: 0.4, band: "bottom"
    });
  }
});

test("ignoreAntialiasing filters 1px subpixel edge smoothing while still catching real solid regressions", () => {
  const width = 32;
  const height = 24;
  const makeEdgeImage = (edgeGray, solidBlockColor) => {
    const px = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        if (x < 10) {
          px[i] = 255; px[i + 1] = 255; px[i + 2] = 255; px[i + 3] = 255;
        } else if (x === 10) {
          // 1px anti-aliased edge transition between white and dark slate
          px[i] = edgeGray; px[i + 1] = edgeGray; px[i + 2] = edgeGray; px[i + 3] = 255;
        } else {
          px[i] = 24; px[i + 1] = 30; px[i + 2] = 40; px[i + 3] = 255;
        }
        if (solidBlockColor && x >= 18 && x <= 25 && y >= 6 && y <= 15) {
          px[i] = solidBlockColor[0];
          px[i + 1] = solidBlockColor[1];
          px[i + 2] = solidBlockColor[2];
          px[i + 3] = 255;
        }
      }
    }
    return encodePngRgba(width, height, px);
  };

  // Pure AA edge shift (140 -> 185 along 1px boundary)
  const beforeAa = makeEdgeImage(140, null);
  const afterAa = makeEdgeImage(185, null);

  const strictDiff = diffPngBuffers(beforeAa, afterAa, { channelTolerance: 8, ignoreAntialiasing: false });
  assert.equal(strictDiff.diffPixels, height);
  assert.equal(strictDiff.aaPixels, 0);

  const aaFiltered = diffPngBuffers(beforeAa, afterAa, { channelTolerance: 8, ignoreAntialiasing: true });
  assert.equal(aaFiltered.diffPixels, 0);
  assert.equal(aaFiltered.aaPixels, height);
  assert.equal(aaFiltered.verdict, "IDENTICAL");
  assert.deepEqual(aaFiltered.diffRegions, []);

  const aaHeat = renderDiffHeatmapPng(beforeAa, afterAa, { channelTolerance: 8, ignoreAntialiasing: true });
  assert.equal(aaHeat.diffPixels, 0);
  assert.equal(aaHeat.aaPixels, height);

  // Real solid button color change + AA shift -> AA ignored, solid block caught!
  const beforeBtn = makeEdgeImage(140, [49, 130, 246]);
  const afterBtn = makeEdgeImage(185, [239, 68, 68]);
  const realDiff = diffPngBuffers(beforeBtn, afterBtn, { channelTolerance: 8, ignoreAntialiasing: true });
  assert.ok(realDiff.diffPixels >= 60, `expected solid button regression to be caught, got ${realDiff.diffPixels}`);
  assert.equal(realDiff.aaPixels, height);
  assert.equal(realDiff.diffRegions.length, 1);
  assert.equal(realDiff.diffRegions[0].x >= 18, true);
});

test("readiness assessEvidenceFile overrides verified-real when local PNG is actually blank", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-pixel-readiness-"));
  try {
    await writeFile(join(dir, "blank.png"), encodePngRgba(32, 24, solidRgba(32, 24, [255, 255, 255])));
    await writeFile(join(dir, "real.png"), encodePngRgba(40, 30, uiMockRgba(40, 30)));
    const evidencePath = join(dir, "evidence.json");
    await writeFile(evidencePath, JSON.stringify({
      steps: [
        { id: "real-page", capture: "verified-real", screenshot: "real.png" },
        { id: "white-crash", capture: "verified-real", screenshot: "blank.png" }
      ]
    }));

    const report = await assessEvidenceFile(evidencePath, dir);
    assert.equal(report.approval, "REVIEW_REQUIRED");
    assert.equal(report.steps[0].state, "LIVE_VERIFIED");
    assert.equal(report.steps[0].pixelCheck.isBlank, false);
    assert.equal(report.steps[1].state, "LIVE_BLANK");
    assert.equal(report.steps[1].approval, "BLOCK");
    assert.equal(report.steps[1].pixelCheck.isBlank, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("assessEvidenceFile resolves relative inputPath and outDir against options.repo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-readiness-rel-"));
  try {
    await writeFile(join(dir, "real.png"), encodePngRgba(40, 30, uiMockRgba(40, 30)));
    await writeFile(join(dir, "evidence.json"), JSON.stringify({
      steps: [{ id: "real-page", capture: "verified-real", screenshot: "real.png" }]
    }));

    const report = await assessEvidenceFile("evidence.json", "out-readiness", { repo: dir });
    assert.equal(report.approval, "APPROVABLE");
    const saved = JSON.parse(await readFile(join(dir, "out-readiness", "readiness.json"), "utf8"));
    assert.equal(saved.approval, "APPROVABLE");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI pixel-check and pixel-diff return deterministic JSON and exit codes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-pixel-cli-"));
  try {
    const uiPath = join(dir, "ui.png");
    const blankPath = join(dir, "blank.png");
    await writeFile(uiPath, encodePngRgba(40, 30, uiMockRgba(40, 30)));
    await writeFile(blankPath, encodePngRgba(40, 30, solidRgba(40, 30, [255, 255, 255])));

    const okCheck = await exec("node", [CLI, "pixel-check", uiPath, "--json"]);
    assert.equal(JSON.parse(okCheck.stdout).verdict, "NON_BLANK");

    let blankExit = 0;
    try {
      await exec("node", [CLI, "pixel-check", blankPath, "--json"]);
    } catch (err) {
      blankExit = err.code;
      assert.equal(JSON.parse(err.stdout).verdict, "BLANK_SCREEN");
    }
    assert.equal(blankExit, 3);

    const sameDiff = await exec("node", [CLI, "pixel-diff", uiPath, uiPath, "--json"]);
    assert.equal(JSON.parse(sameDiff.stdout).verdict, "IDENTICAL");

    let diffExit = 0;
    try {
      await exec("node", [CLI, "pixel-diff", uiPath, blankPath, "--json"]);
    } catch (err) {
      diffExit = err.code;
      assert.equal(JSON.parse(err.stdout).verdict, "VISUAL_DIFF_EXCEEDED");
    }
    assert.equal(diffExit, 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
