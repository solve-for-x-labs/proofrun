import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { encodePngRgba } from "../bin/png-pixel.mjs";
import { generateShareableReport } from "../bin/report.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

function makeUiPng() {
  const w = 64;
  const h = 48;
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * 4;
      if (y < 12) {
        rgba[idx] = 16; rgba[idx + 1] = 32; rgba[idx + 2] = 56; rgba[idx + 3] = 255;
      } else if (x > 8 && x < 56 && y > 18 && y < 40) {
        rgba[idx] = 15; rgba[idx + 1] = 98; rgba[idx + 2] = 254; rgba[idx + 3] = 255;
      } else {
        rgba[idx] = 246; rgba[idx + 1] = 248; rgba[idx + 2] = 251; rgba[idx + 3] = 255;
      }
    }
  }
  return encodePngRgba(w, h, rgba);
}

function makeBlankPng() {
  const w = 64;
  const h = 48;
  const rgba = Buffer.alloc(w * h * 4, 255);
  return encodePngRgba(w, h, rgba);
}

test("generateShareableReport builds self-contained bilingual HTML and Markdown summary", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-report-"));
  try {
    await mkdir(join(dir, "screens"), { recursive: true });
    await writeFile(join(dir, "screens/01-home.png"), makeUiPng());
    const evidencePath = join(dir, "evidence.json");
    await writeFile(evidencePath, JSON.stringify({
      schemaVersion: "0.2",
      kind: "proofrun-journey",
      name: "Checkout Flow </script><img src=x onerror=alert(1)>",
      status: "PASSED",
      fingerprint: { capturedAt: "2026-12-09T04:00:00Z" },
      steps: [{
        id: "home",
        label: "Landing Page",
        status: "PASSED",
        url: "https://example.local/",
        screenshot: "screens/01-home.png",
        durationMs: 120
      }],
      console: [],
      networkFailures: []
    }, null, 2));

    const result = await generateShareableReport(evidencePath, { outDir: dir, lang: "ko" });
    assert.equal(result.verdict, "PASS");
    const html = await readFile(result.htmlPath, "utf8");
    const md = await readFile(result.summaryPath, "utf8");

    assert.match(html, /data:image\/png;base64,/);
    assert.match(html, /<meta name="color-scheme" content="light">/);
    assert.match(html, /meta\[name="color-scheme"\]\[content="dark"\]/);
    assert.match(html, /id="themeBtn"/);
    assert.match(html, /<dialog id="lightbox" class="lightbox" closedby="any"/);
    assert.match(html, /id="signoffCard"/);
    assert.match(html, /id="explainGrid"/);
    assert.match(html, /id="techToggleBtn"/);
    assert.ok(!html.includes("</script><img src=x onerror=alert(1)>"));
    assert.match(md, /🟢 PASS/);
    assert.match(md, /Landing Page/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("report blocks blank screens and escaping media paths with exit code 3", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-report-fail-"));
  try {
    await mkdir(join(dir, "screens"), { recursive: true });
    await writeFile(join(dir, "screens/01-blank.png"), makeBlankPng());
    const evidencePath = join(dir, "evidence.json");
    await writeFile(evidencePath, JSON.stringify({
      schemaVersion: "0.2",
      kind: "proofrun-journey",
      name: "Blank & Escape Test",
      status: "PASSED",
      fingerprint: { capturedAt: "2026-12-09T04:00:00Z" },
      steps: [
        { id: "blank", label: "White Screen", status: "PASSED", screenshot: "screens/01-blank.png", durationMs: 50 },
        { id: "escape", label: "Escape Attempt", status: "PASSED", screenshot: "../../etc/passwd", durationMs: 10 }
      ],
      console: [],
      networkFailures: []
    }, null, 2));

    let exitCode = 0;
    let stdout = "";
    try {
      const out = await exec("node", [CLI, "report", evidencePath, "--lang", "en"]);
      stdout = out.stdout;
    } catch (err) {
      exitCode = err.code;
      stdout = err.stdout;
    }

    assert.equal(exitCode, 3);
    assert.match(stdout, /ProofRun report FAIL/);
    const md = await readFile(join(dir, "summary.md"), "utf8");
    assert.match(md, /🔴 FAIL/);
    assert.match(md, /blank or single-color screen/i);
    assert.match(md, /MISSING/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("proofrun report summarizes proofrun-ship-check (ship.json) pillars and fails on DO_NOT_SHIP", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-report-ship-"));
  try {
    const shipPath = join(dir, "ship.json");
    await writeFile(shipPath, JSON.stringify({
      schemaVersion: "1.0",
      protocol: "pbp/1.0",
      kind: "proofrun-ship-check",
      verdict: "FAIL",
      status: "FAILED",
      shipDecision: "DO_NOT_SHIP",
      healthScore: 68,
      grade: "D",
      targetUrl: "https://ship.example.com/",
      pillarsPassed: 3,
      pillarsFailed: 1,
      pillars: [
        { id: "visual", labelKo: "시각 · 모바일 레이아웃", labelEn: "Visual & Mobile Layout", status: "PASS", issueCount: 0, detailKo: "정상", detailEn: "Zero defects" },
        { id: "security", labelKo: "바이브 보안 · 시크릿 · 헤더", labelEn: "Security, Secrets & Headers", status: "FAIL", issueCount: 1, detailKo: "노출 시크릿 1건", detailEn: "1 leaked client secret" }
      ],
      fingerprint: { gitHead: "abc123456789", capturedAt: new Date().toISOString() }
    }, null, 2));

    let exitCode = 0;
    let stdout = "";
    try {
      const out = await exec("node", [CLI, "report", shipPath, "--lang", "en"]);
      stdout = out.stdout;
    } catch (err) {
      exitCode = err.code;
      stdout = err.stdout;
    }

    assert.equal(exitCode, 3);
    assert.match(stdout, /ProofRun report FAIL/);
    const md = await readFile(join(dir, "summary.md"), "utf8");
    assert.match(md, /🔴 FAIL/);
    assert.match(md, /Security, Secrets & Headers/);
    assert.match(md, /1 leaked client secret/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
