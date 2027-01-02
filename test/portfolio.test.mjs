import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { buildSignOffReceipt, verifySignOffReceipt } from "../bin/receipt.mjs";
import { buildPortfolioReport, generatePortfolioFromPaths, renderPortfolioHtml } from "../bin/portfolio.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

test("buildPortfolioReport aggregates multi-client audits, verifies SHA-256 receipts, and renders safe HTML", () => {
  const auditA = {
    kind: "proofrun-site-audit",
    verdict: "PASS",
    healthScore: 100,
    grade: "A",
    afterOrigin: "https://acme.example.com",
    branding: { brand: "Soluni", client: "Acme Corp" },
    scoreComparison: { baselineScore: 88, currentScore: 100, overallDelta: 12 },
    routes: [{ route: "/", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
  };
  const receiptA = buildSignOffReceipt({ ...auditA, runId: "acme-1" });

  const auditB = {
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    healthScore: 76,
    grade: "C",
    afterOrigin: "https://beta.example.com",
    branding: { brand: "Soluni", client: "Beta <Labs>" },
    routes: [{
      route: "/checkout",
      surfaces: [{ id: "mobile", ok: false, issues: [{ kind: "overflow" }] }]
    }]
  };
  const tamperedReceiptB = { ...buildSignOffReceipt({ ...auditB, runId: "beta-1" }), healthScore: 100 };

  const report = buildPortfolioReport(
    [
      { audit: auditA, receipt: receiptA, sourcePath: "acme/audit.json" },
      { audit: auditB, receipt: tamperedReceiptB, sourcePath: "beta/audit.json" }
    ],
    { brand: "Soluni", lang: "en" }
  );

  assert.equal(report.brand, "Soluni");
  assert.equal(report.verdict, "FAIL");
  assert.equal(report.projectCount, 2);
  assert.equal(report.passCount, 1);
  assert.equal(report.failCount, 1);
  assert.equal(report.averageScore, 88);
  assert.equal(report.verifiedReceiptsCount, 1);
  assert.equal(report.invalidReceiptsCount, 1);
  assert.equal(report.projects[0].receiptStatus, "VERIFIED");
  assert.equal(report.projects[1].receiptStatus, "INVALID");

  const html = renderPortfolioHtml(report, { lang: "en" });
  assert.match(html, /Soluni/);
  assert.match(html, /Acme Corp/);
  assert.match(html, /Beta &lt;Labs&gt;/);
  assert.ok(!html.includes("<Labs>"), "HTML must escape client names");
  assert.match(html, /VERIFIED/);
  assert.match(html, /INVALID/);
});

test("CLI `proofrun portfolio` rolls up audit directories and writes portfolio.html and portfolio.json", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-portfolio-cli-"));
  try {
    const dirA = join(dir, "client-a");
    const dirB = join(dir, "client-b");
    const outDir = join(dir, "rollup");
    await mkdir(dirA, { recursive: true });
    await mkdir(dirB, { recursive: true });

    const auditA = {
      kind: "proofrun-site-audit",
      verdict: "PASS",
      healthScore: 96,
      grade: "A",
      afterOrigin: "https://a.example.com",
      branding: { brand: "Soluni", client: "Client A" },
      routes: [{ route: "/", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    };
    const auditB = {
      kind: "proofrun-site-audit",
      verdict: "PASS",
      healthScore: 92,
      grade: "A",
      afterOrigin: "https://b.example.com",
      branding: { brand: "Soluni", client: "Client B" },
      routes: [{ route: "/", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    };
    await writeFile(join(dirA, "audit.json"), JSON.stringify(auditA), "utf8");
    await writeFile(join(dirA, "signoff.json"), JSON.stringify(buildSignOffReceipt({ ...auditA, runId: "a1" })), "utf8");
    await writeFile(join(dirB, "audit.json"), JSON.stringify(auditB), "utf8");

    const cliRes = await exec("node", [CLI, "portfolio", dirA, dirB, "--out", outDir, "--brand", "Soluni", "--sarif", "--json"]);
    const parsed = JSON.parse(cliRes.stdout);
    assert.equal(parsed.verdict, "PASS");
    assert.equal(parsed.projectCount, 2);
    assert.equal(parsed.averageScore, 94);
    assert.equal(parsed.verifiedReceiptsCount, 1);

    const html = await readFile(join(outDir, "portfolio.html"), "utf8");
    const md = await readFile(join(outDir, "portfolio.md"), "utf8");
    const cardSvg = await readFile(join(outDir, "portfolio-card.svg"), "utf8");
    const badgeSvg = await readFile(join(outDir, "portfolio-badge.svg"), "utf8");
    const sarifOut = JSON.parse(await readFile(join(outDir, "portfolio.sarif"), "utf8"));
    const jsonOut = JSON.parse(await readFile(join(outDir, "portfolio.json"), "utf8"));
    assert.equal(sarifOut.version, "2.1.0");
    assert.equal(sarifOut.runs[0].results.length, 0);
    assert.match(html, /Client A/);
    assert.match(html, /Client B/);
    assert.match(cardSvg, /<svg[^>]*viewBox="0 0 1200 630"/);
    assert.match(cardSvg, /Soluni/);
    assert.match(badgeSvg, /94\/100 A/);
    assert.match(badgeSvg, /Soluni/);
    assert.match(md, /\| Client \/ Target \| Verdict \| Health Score \| Issues \| Receipt \|/);
    assert.match(md, /Client A/);
    assert.match(md, /VERIFIED/);
    assert.equal(jsonOut.projectCount, 2);

    const prKo = await exec("node", [CLI, "pr", join(outDir, "portfolio.json"), "--lang", "ko"]);
    assert.match(prKo.stdout, /\| 클라이언트 \/ 대상 \| 판정 \| 건강 점수 \| 이슈 \| 승인 영수증 \|/);

    const prRes = await exec("node", [CLI, "pr", join(outDir, "portfolio.json"), "--lang", "en"]);
    assert.match(prRes.stdout, /<!-- proofrun-pr-comment -->/);
    assert.match(prRes.stdout, /### Soluni QA Portfolio/);
    assert.match(prRes.stdout, /\| Client \/ Target \| Verdict \| Health Score \| Issues \| Receipt \|/);

    const gatedFail = await generatePortfolioFromPaths([dirA, dirB], {
      outDir: join(dir, "gated-fail"),
      brand: "Soluni",
      minScore: 95,
      receipt: true
    });
    assert.equal(gatedFail.report.averageScore, 94);
    assert.equal(gatedFail.report.minScore, 95);
    assert.equal(gatedFail.report.gatePassed, false);
    assert.equal(gatedFail.report.verdict, "FAIL");
    assert.match(gatedFail.receiptPath ?? "", /portfolio-signoff\.json$/);
    const receiptJson = JSON.parse(await readFile(gatedFail.receiptPath, "utf8"));
    const verified = verifySignOffReceipt(receiptJson);
    assert.equal(verified.ok, true);
    assert.equal(verified.verdict, "FAIL");
    assert.equal(verified.healthScore, 94);
    assert.deepEqual(verified.branding, { brand: "Soluni" });

    // Zero-positional-arg fallback to .proofrun/portfolio/portfolio.json
    const fallbackRepo = join(dir, "fallback-repo");
    await generatePortfolioFromPaths([dirA, dirB], {
      outDir: join(fallbackRepo, ".proofrun", "portfolio"),
      brand: "Soluni",
      lang: "en"
    });
    const [badgeCli, cardCli, sarifCli, prCli] = await Promise.all([
      exec("node", [CLI, "badge", "--repo", fallbackRepo]),
      exec("node", [CLI, "card", "--repo", fallbackRepo, "--lang", "en"]),
      exec("node", [CLI, "sarif", "--repo", fallbackRepo, "--json"]),
      exec("node", [CLI, "pr", "--repo", fallbackRepo, "--lang", "en"])
    ]);
    assert.match(badgeCli.stdout, /94\/100 A/);
    assert.match(cardCli.stdout, /Soluni/);
    assert.equal(JSON.parse(sarifCli.stdout).version, "2.1.0");
    assert.match(prCli.stdout, /### Soluni QA Portfolio/);

    const posted = [];
    const notified = await generatePortfolioFromPaths([dirA, dirB], {
      brand: "Soluni",
      webhookUrl: "https://hooks.slack.com/services/T000/B000/TEST",
      notifyOn: "always",
      fetchImpl: async (url, init) => {
        posted.push({ url, body: JSON.parse(init.body) });
        return { ok: true, status: 200 };
      }
    });
    assert.equal(notified.notification?.sent, true);
    assert.equal(notified.notification?.format, "slack");
    assert.equal(posted.length, 1);
    assert.match(JSON.stringify(posted[0].body), /Soluni QA Portfolio/);

    // CLI `proofrun portfolio` inherits proofrun.config.json defaults (brand, minScore, receipt, sarif, lang)
    const cfgRepo = join(dir, "cfg-repo");
    await mkdir(cfgRepo, { recursive: true });
    await writeFile(join(cfgRepo, "proofrun.config.json"), JSON.stringify({
      brand: "SoluniCfg",
      minScore: 90,
      receipt: true,
      sarif: true,
      lang: "en"
    }), "utf8");
    const cfgCli = await exec("node", [CLI, "portfolio", dirA, "--repo", cfgRepo, "--json"]);
    const cfgReport = JSON.parse(cfgCli.stdout);
    assert.equal(cfgReport.brand, "SoluniCfg");
    assert.equal(cfgReport.minScore, 90);
    assert.equal(cfgReport.gatePassed, true);
    const cfgReceipt = JSON.parse(await readFile(join(cfgRepo, ".proofrun", "portfolio", "portfolio-signoff.json"), "utf8"));
    assert.equal(verifySignOffReceipt(cfgReceipt).ok, true);
    const cfgSarif = JSON.parse(await readFile(join(cfgRepo, ".proofrun", "portfolio", "portfolio.sarif"), "utf8"));
    assert.equal(cfgSarif.version, "2.1.0");
    const cfgPortHtml = await readFile(join(cfgRepo, ".proofrun", "portfolio", "portfolio.html"), "utf8");
    assert.match(cfgPortHtml, /@media print/);
    const cfgCertHtml = await readFile(join(cfgRepo, ".proofrun", "portfolio", "portfolio-signoff.html"), "utf8");
    assert.match(cfgCertHtml, /SoluniCfg/);
    assert.match(cfgCertHtml, /sha256-[a-f0-9]{64}/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("generatePortfolioFromPaths resolves monitor directories and monitor.json with latest.receiptPath", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-portfolio-monitor-"));
  try {
    const monDir = join(dir, "client-monitor");
    const runDir = join(monDir, "runs", "run-1");
    await mkdir(runDir, { recursive: true });
    const receiptPath = join(runDir, "signoff.json");
    const receiptObj = buildSignOffReceipt({
      kind: "proofrun-site-audit",
      runId: "mon-1",
      verdict: "PASS",
      healthScore: 96,
      grade: "A",
      afterOrigin: "https://prod.client.com",
      branding: { brand: "Soluni", client: "ProdCo" },
      routes: [{ route: "/", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    });
    await writeFile(receiptPath, JSON.stringify(receiptObj, null, 2), "utf8");
    await writeFile(join(monDir, "monitor.json"), JSON.stringify({
      kind: "proofrun-monitor-ledger",
      target: "https://prod.client.com",
      branding: { brand: "Soluni", client: "ProdCo" },
      sla: { totalRuns: 3, passRuns: 3, failRuns: 0, slaPercent: 100, latestVerdict: "PASS" },
      latest: { verdict: "PASS", healthScore: 96, grade: "A", receiptPath },
      recentEntries: []
    }, null, 2), "utf8");

    const res = await generatePortfolioFromPaths([monDir], { brand: "Soluni", lang: "en" });
    assert.equal(res.report.projectCount, 1);
    assert.equal(res.report.projects[0].client, "ProdCo");
    assert.equal(res.report.projects[0].healthScore, 96);
    assert.equal(res.report.projects[0].receiptStatus, "VERIFIED");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("generatePortfolioFromPaths resolves links.json (proofrun-link-audit) and evidence.json (proofrun-url-check) directories", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-portfolio-links-"));
  try {
    const linksDir = join(dir, "client-links");
    const checkDir = join(dir, "client-check");
    await mkdir(linksDir, { recursive: true });
    await mkdir(checkDir, { recursive: true });

    await writeFile(join(linksDir, "links.json"), JSON.stringify({
      kind: "proofrun-link-audit",
      entryUrl: "https://links.client.com/",
      branding: { brand: "Soluni", client: "LinksCo" },
      verdict: "FAIL",
      healthScore: 85,
      grade: "B",
      pagesCrawled: 3,
      linksChecked: 14,
      brokenCount: 1,
      brokenLinks: [{ url: "https://links.client.com/404", kind: "link", status: 404, isExternal: false }]
    }, null, 2), "utf8");

    await writeFile(join(checkDir, "evidence.json"), JSON.stringify({
      kind: "proofrun-url-check",
      url: "https://check.client.com/",
      status: "PASSED",
      steps: [
        { id: "01-desktop", status: "PASSED", overflowPx: 0, brokenImages: 0 }
      ]
    }, null, 2), "utf8");

    const res = await generatePortfolioFromPaths([linksDir, checkDir], { brand: "Soluni", lang: "en" });
    assert.equal(res.report.projectCount, 2);
    assert.equal(res.report.projects[0].client, "LinksCo");
    assert.equal(res.report.projects[0].healthScore, 85);
    assert.equal(res.report.projects[0].verdict, "FAIL");
    assert.equal(res.report.projects[1].target, "https://check.client.com/");
    assert.equal(res.report.projects[1].healthScore, 100);
    assert.equal(res.report.projects[1].verdict, "PASS");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("discoverPortfolioManifestPaths and generatePortfolioFromPaths support .proofrun/ship/ship.json and ship-signoff.json", async () => {
  const { discoverPortfolioManifestPaths } = await import("../bin/portfolio.mjs");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-portfolio-ship-"));
  try {
    const shipDir = join(dir, ".proofrun", "ship");
    await mkdir(shipDir, { recursive: true });
    const shipManifest = {
      kind: "proofrun-ship-check",
      targetUrl: "https://ship.client.com/",
      branding: { brand: "Soluni", client: "ShipCo" },
      verdict: "PASS",
      shipDecision: "SHIP_READY",
      healthScore: 98,
      grade: "A",
      totalIssues: 0,
      pillars: [
        { id: "visual", labelEn: "Visual", status: "PASS", issueCount: 0, detailEn: "OK" }
      ]
    };
    await writeFile(join(shipDir, "ship.json"), JSON.stringify(shipManifest, null, 2), "utf8");
    await writeFile(join(shipDir, "ship-signoff.json"), JSON.stringify(buildSignOffReceipt(shipManifest), null, 2), "utf8");

    const discovered = await discoverPortfolioManifestPaths(dir);
    assert.ok(discovered.some((p) => p.endsWith("ship.json")), `Expected ship.json in ${JSON.stringify(discovered)}`);

    const rolled = await generatePortfolioFromPaths([shipDir], { brand: "Soluni", lang: "en" });
    assert.equal(rolled.report.projectCount, 1);
    assert.equal(rolled.report.projects[0].client, "ShipCo");
    assert.equal(rolled.report.projects[0].healthScore, 98);
    assert.equal(rolled.report.projects[0].receiptStatus, "VERIFIED");
    assert.equal(rolled.report.verifiedReceiptsCount, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
