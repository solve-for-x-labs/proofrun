import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { generateBadgeFromFile, renderProofBadgeSvg, resolveBadgeMetrics } from "../bin/badge.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

test("renderProofBadgeSvg generates accessible, XML-safe badges for site audits and visual compares", () => {
  const passSvg = renderProofBadgeSvg({
    kind: "proofrun-site-audit",
    verdict: "PASS",
    healthScore: 100,
    grade: "A"
  });
  assert.match(passSvg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(passSvg, /100\/100 A/);
  assert.match(passSvg, /#047857/);
  assert.match(passSvg, /rx="4"/);

  const brandedSvg = renderProofBadgeSvg({
    kind: "proofrun-site-audit",
    verdict: "PASS",
    healthScore: 98,
    grade: "A",
    branding: { brand: "Soluni", client: "Acme" }
  });
  assert.match(brandedSvg, />Soluni</);
  assert.doesNotMatch(brandedSvg, />ProofRun</);
  const overrideSvg = renderProofBadgeSvg(
    { kind: "proofrun-site-audit", verdict: "PASS", healthScore: 98, grade: "A", branding: { brand: "Soluni" } },
    { label: "CustomQA" }
  );
  assert.match(overrideSvg, />CustomQA</);

  const warnSvg = renderProofBadgeSvg(
    { kind: "proofrun-site-audit", verdict: "FAIL", healthScore: 74, grade: "C" },
    { label: 'UI <QA> & "Check"', style: "flat-square" }
  );
  assert.match(warnSvg, /#b45309/);
  assert.match(warnSvg, /UI &lt;QA&gt; &amp; &quot;Check&quot;/);
  assert.doesNotMatch(warnSvg, /clip-path/);

  const cmpMetrics = resolveBadgeMetrics({
    kind: "proofrun-visual-compare",
    verdict: "PASS",
    surfaces: [{ id: "desktop", diffPercent: 0.12 }]
  });
  assert.equal(cmpMetrics.value, "PASS · 0.12% diff");
  assert.equal(cmpMetrics.color, "#047857");

  assert.throws(() => renderProofBadgeSvg({ healthScore: 90 }, { style: "pill" }), /flat.*flat-square/);
});

test("CLI `proofrun badge` writes badge.svg from audit.json and supports stdout mode", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-badge-cli-"));
  try {
    const auditPath = join(dir, "audit.json");
    const outSvg = join(dir, "badges", "health.svg");
    await writeFile(auditPath, JSON.stringify({
      kind: "proofrun-site-audit",
      verdict: "FAIL",
      healthScore: 58,
      grade: "F"
    }), "utf8");

    const fileRes = await generateBadgeFromFile(auditPath, { outPath: outSvg, style: "flat-square" });
    assert.equal(fileRes.metrics.color, "#c62828");
    const written = await readFile(outSvg, "utf8");
    assert.match(written, /58\/100 F/);

    const cliRes = await exec("node", [CLI, "badge", auditPath, "--label", "QA Score"]);
    assert.match(cliRes.stdout, /<svg /);
    assert.match(cliRes.stdout, /QA Score/);
    assert.match(cliRes.stdout, /58\/100 F/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveBadgeMetrics and renderProofBadgeSvg support proofrun-portfolio-rollup manifests", () => {
  const portfolioManifest = {
    kind: "proofrun-portfolio-rollup",
    brand: "Soluni",
    verdict: "PASS",
    averageScore: 94,
    overallGrade: "A",
    projectCount: 2,
    passCount: 2
  };
  const metrics = resolveBadgeMetrics(portfolioManifest);
  assert.equal(metrics.value, "94/100 A");
  assert.equal(metrics.color, "#047857");
  assert.equal(metrics.verdict, "PASS");

  const svg = renderProofBadgeSvg(portfolioManifest);
  assert.match(svg, /Soluni/);
  assert.match(svg, /94\/100 A/);
});

test("resolveBadgeMetrics and renderProofBadgeSvg support proofrun-monitor-ledger manifests", () => {
  const monitorManifest = {
    kind: "proofrun-monitor-ledger",
    target: "https://app.example.com",
    branding: { brand: "Soluni" },
    sla: { totalChecks: 20, passCount: 19, failCount: 1, slaPercent: 95, averageScore: 93, currentStreak: 4 },
    latest: { verdict: "PASS", healthScore: 96, grade: "A", checkedAt: "2026-12-24T10:00:00.000Z" }
  };
  const metrics = resolveBadgeMetrics(monitorManifest);
  assert.equal(metrics.value, "95% SLA · 96/100 A");
  assert.equal(metrics.color, "#047857");
  assert.equal(metrics.verdict, "PASS");

  const svg = renderProofBadgeSvg(monitorManifest);
  assert.match(svg, />Soluni</);
  assert.match(svg, /95% SLA · 96\/100 A/);

  const failingMonitor = {
    kind: "proofrun-monitor-ledger",
    sla: { totalChecks: 10, passCount: 8, failCount: 2, slaPercent: 80 },
    latest: { verdict: "FAIL", healthScore: 62, grade: "D" }
  };
  const failMetrics = resolveBadgeMetrics(failingMonitor);
  assert.equal(failMetrics.verdict, "FAIL");
  assert.equal(failMetrics.color, "#c62828");
  assert.equal(failMetrics.value, "80% SLA · 62/100 D");
});

test("CLI `proofrun badge` falls back to .proofrun/monitor/monitor.json when no file is passed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-badge-monitor-fallback-"));
  try {
    const monitorDir = join(dir, ".proofrun", "monitor");
    await exec("mkdir", ["-p", monitorDir]);
    await writeFile(join(monitorDir, "monitor.json"), JSON.stringify({
      kind: "proofrun-monitor-ledger",
      sla: { totalChecks: 4, passCount: 4, failCount: 0, slaPercent: 100 },
      latest: { verdict: "PASS", healthScore: 99, grade: "A" }
    }), "utf8");
    const cliRes = await exec("node", [CLI, "badge"], { cwd: dir });
    assert.match(cliRes.stdout, /100% SLA · 99\/100 A/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveBadgeMetrics surfaces scoreComparison delta and prevents green badge when gate/verdict failed", () => {
  const regressed = resolveBadgeMetrics({
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    gatePassed: false,
    healthScore: 89,
    grade: "B",
    scoreComparison: { baselineScore: 95, overallDelta: -6 }
  });
  assert.equal(regressed.verdict, "FAIL");
  assert.equal(regressed.color, "#c62828");
  assert.equal(regressed.value, "89/100 B (-6)");

  const improved = resolveBadgeMetrics({
    kind: "proofrun-site-audit",
    verdict: "PASS",
    healthScore: 96,
    grade: "A",
    scoreComparison: { baselineScore: 92, overallDelta: 4 }
  });
  assert.equal(improved.color, "#047857");
  assert.equal(improved.value, "96/100 A (+4)");
});

test("resolveBadgeMetrics and renderProofBadgeSvg support proofrun-url-check (evidence.json) manifests", () => {
  const passManifest = {
    kind: "proofrun-url-check",
    url: "https://vibe.example.com/",
    status: "PASSED",
    steps: [
      { id: "01-desktop", status: "PASSED", overflowPx: 0, brokenImages: 0 },
      { id: "02-mobile", status: "PASSED", overflowPx: 0, brokenImages: 0 }
    ]
  };
  const passMetrics = resolveBadgeMetrics(passManifest);
  assert.equal(passMetrics.verdict, "PASS");
  assert.equal(passMetrics.color, "#047857");
  assert.equal(passMetrics.value, "100/100 A");

  const failManifest = {
    kind: "proofrun-url-check",
    url: "https://vibe.example.com/checkout",
    status: "FAILED",
    steps: [
      {
        id: "01-desktop",
        status: "FAILED",
        leakedSecretCount: 1,
        insecureFormCount: 1
      }
    ]
  };
  const failMetrics = resolveBadgeMetrics(failManifest);
  assert.equal(failMetrics.verdict, "FAIL");
  assert.equal(failMetrics.color, "#c62828");
  assert.match(failMetrics.value, /^\d+\/100 [A-F]$/);
  const svg = renderProofBadgeSvg(failManifest);
  assert.match(svg, /#c62828/);
});

test("resolveBadgeMetrics and renderProofBadgeSvg support proofrun-ship-check (ship.json) manifests", () => {
  const shipReady = resolveBadgeMetrics({
    kind: "proofrun-ship-check",
    verdict: "PASS",
    shipDecision: "SHIP_READY",
    healthScore: 96,
    grade: "A",
    targetUrl: "https://ship.example.com/"
  });
  assert.equal(shipReady.verdict, "PASS");
  assert.equal(shipReady.color, "#047857");
  assert.equal(shipReady.value, "SHIP READY · 96/100 A");

  const doNotShip = resolveBadgeMetrics({
    kind: "proofrun-ship-check",
    verdict: "FAIL",
    shipDecision: "DO_NOT_SHIP",
    healthScore: 78,
    grade: "B",
    targetUrl: "https://ship.example.com/"
  });
  assert.equal(doNotShip.verdict, "FAIL");
  assert.equal(doNotShip.color, "#c62828", "DO_NOT_SHIP must render red badge even when score is 78");
  assert.equal(doNotShip.value, "DO NOT SHIP · 78/100 B");
  assert.match(renderProofBadgeSvg({
    kind: "proofrun-ship-check",
    verdict: "FAIL",
    shipDecision: "DO_NOT_SHIP",
    healthScore: 78,
    grade: "B"
  }), /DO NOT SHIP · 78\/100 B/);
});
