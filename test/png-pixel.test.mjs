import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { analyzePngPixels, decodePng, diffPngBuffers, encodePngRgba } from "../bin/png-pixel.mjs";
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
