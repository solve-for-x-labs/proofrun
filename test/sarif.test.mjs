import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { encodePngRgba } from "../bin/png-pixel.mjs";
import {
  buildAuditPrMarkdown,
  computeAuditScoreDelta,
  normalizeMaxScoreDrop,
  runSiteAudit
} from "../bin/audit.mjs";
import {
  PROOFRUN_SARIF_RULES,
  buildSarifReport,
  generateSarifFromFile
} from "../bin/sarif.mjs";

const exec = promisify(execFile);

function makeUiPng(w, h, [r1, g1, b1], [r2, g2, b2]) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const inBox = x >= 8 && x < w - 8 && y >= 8 && y < h - 8;
      rgba[i] = inBox ? r1 : r2;
      rgba[i + 1] = inBox ? g1 : g2;
      rgba[i + 2] = inBox ? b1 : b2;
      rgba[i + 3] = 255;
    }
  }
  return encodePngRgba(w, h, rgba);
}

function makeAuditLauncher({ overflowOnPricing = 0, brokenImagesOnRoot = 0 } = {}) {
  return async () => ({
    launch: async () => ({
      newContext: async ({ viewport }) => ({
        newPage: async () => {
          let currentUrl = "";
          return {
            on() {},
            async goto(url) {
              currentUrl = url;
              return { status: () => 200 };
            },
            async waitForTimeout() {},
            async title() { return "App Page"; },
            url() { return currentUrl; },
            async evaluate() {
              const isMobile = viewport.width <= 500;
              const isPricing = currentUrl.includes("/pricing");
              return {
                broken: !isPricing ? brokenImagesOnRoot : 0,
                overflow: isMobile && isPricing ? overflowOnPricing : 0
              };
            },
            async screenshot({ path }) {
              const png = makeUiPng(viewport.width <= 500 ? 40 : 64, 48, [37, 99, 235], [255, 255, 255]);
              await writeFile(path, png);
              return png;
            }
          };
        },
        async close() {}
      }),
      async close() {}
    })
  });
}

test("buildSarifReport maps site-audit and compare manifests into valid OASIS SARIF 2.1.0", () => {
  const auditManifest = {
    kind: "proofrun-site-audit",
    afterOrigin: "https://app.example.com",
    routes: [
      {
        route: "/",
        afterUrl: "https://app.example.com/",
        surfaces: [
          {
            id: "desktop",
            issues: [
              { kind: "low-contrast", titleEn: "Low text contrast", raw: "2.1:1 on .muted" },
              { kind: "mixed-content", titleEn: "Mixed content", raw: "http://cdn.example.com/a.js" }
            ]
          }
        ]
      },
      {
        route: "/pricing",
        afterUrl: "https://app.example.com/pricing",
        surfaces: [
          {
            id: "mobile",
            issues: [{ kind: "cta-occluded", titleEn: "Primary CTA occluded", raw: "#buy-btn" }]
          }
        ]
      }
    ]
  };

  const sarif = buildSarifReport(auditManifest, { toolVersion: "1.2.0" });
  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.$schema, "https://json.schemastore.org/sarif-2.1.0.json");
  assert.equal(sarif.runs[0].tool.driver.name, "ProofRun");
  assert.equal(sarif.runs[0].tool.driver.version, "1.2.0");
  assert.equal(sarif.runs[0].tool.driver.rules.length, 3);
  assert.equal(sarif.runs[0].results.length, 3);
  assert.equal(sarif.runs[0].results[0].ruleId, PROOFRUN_SARIF_RULES["low-contrast"].id);
  assert.equal(sarif.runs[0].results[0].level, "warning");
  assert.equal(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri, "index.html");
  assert.equal(sarif.runs[0].results[2].level, "error");
  assert.equal(sarif.runs[0].results[2].locations[0].physicalLocation.artifactLocation.uri, "pricing");

  const cleanCompare = {
    kind: "proofrun-visual-compare",
    afterUrl: "https://app.example.com/",
    surfaces: [{ id: "desktop", issues: [] }]
  };
  const cleanSarif = buildSarifReport(cleanCompare);
  assert.equal(cleanSarif.runs[0].results.length, 0);
  assert.equal(cleanSarif.runs[0].tool.driver.rules.length, 0);
});

test("generateSarifFromFile and CLI `proofrun sarif` produce valid SARIF output", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-sarif-"));
  try {
    const auditPath = join(dir, "audit.json");
    const outPath = join(dir, "out.sarif");
    await writeFile(auditPath, JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://example.com",
      routes: [
        {
          route: "/docs",
          surfaces: [{ id: "desktop", issues: [{ kind: "dead-link", titleEn: "Dead placeholder link", raw: "a[href='#']" }] }]
        }
      ]
    }), "utf8");

    const built = await generateSarifFromFile(auditPath, { outPath });
    assert.equal(built.resultCount, 1);
    const parsed = JSON.parse(await readFile(outPath, "utf8"));
    assert.equal(parsed.runs[0].results[0].ruleId, "proofrun/dead-link");

    const cliJson = await exec(process.execPath, ["bin/proofrun.mjs", "sarif", auditPath, "--json"]);
    const jsonParsed = JSON.parse(cliJson.stdout);
    assert.equal(jsonParsed.runs[0].results.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("computeAuditScoreDelta and runSiteAudit enforce --max-score-drop and write results.sarif", async () => {
  assert.equal(normalizeMaxScoreDrop(null), null);
  assert.equal(normalizeMaxScoreDrop("10"), 10);
  assert.throws(() => normalizeMaxScoreDrop(150), /Invalid maxScoreDrop/);

  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-delta-"));
  try {
    await exec("git", ["-C", repoDir, "init"]);
    await exec("git", ["-C", repoDir, "config", "user.name", "Test"]);
    await exec("git", ["-C", repoDir, "config", "user.email", "test@example.com"]);
    await writeFile(join(repoDir, "index.html"), "<h1>Hi</h1>\n");
    await exec("git", ["-C", repoDir, "add", "index.html"]);
    await exec("git", ["-C", repoDir, "commit", "-m", "init"]);

    const baselineRes = await runSiteAudit({
      afterUrl: "https://example.com/",
      routes: ["/", "/pricing"],
      repo: repoDir,
      outDir: join(repoDir, "baseline-audit"),
      waitMs: 0,
      launcher: makeAuditLauncher({ overflowOnPricing: 0, brokenImagesOnRoot: 0 })
    });
    assert.equal(baselineRes.healthScore, 100);

    const regressedRes = await runSiteAudit({
      afterUrl: "https://example.com/",
      routes: ["/", "/pricing"],
      repo: repoDir,
      outDir: join(repoDir, "head-audit"),
      baselineAudit: baselineRes.auditPath,
      maxScoreDrop: 5,
      sarif: true,
      waitMs: 0,
      launcher: makeAuditLauncher({ overflowOnPricing: 42, brokenImagesOnRoot: 1 })
    });

    assert.equal(regressedRes.verdict, "FAIL");
    assert.equal(regressedRes.manifest.scoreComparison.baselineScore, 100);
    assert.ok(regressedRes.manifest.scoreComparison.overallDelta < 0);
    assert.equal(regressedRes.manifest.scoreComparison.gatePassed, false);
    assert.ok(regressedRes.sarifPath);

    const sarifDisk = JSON.parse(await readFile(regressedRes.sarifPath, "utf8"));
    assert.ok(sarifDisk.runs[0].results.length >= 2);

    const mdEn = buildAuditPrMarkdown(regressedRes.manifest, { lang: "en" });
    assert.match(mdEn, /\| Route \| Status \| Delta \| Desktop \| Mobile \| Issues \|/);
    assert.match(mdEn, /100→/);

    const deltaCalc = computeAuditScoreDelta(regressedRes.manifest.routes, baselineRes.manifest);
    assert.equal(deltaCalc.routeDeltas.length, 2);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("buildSarifReport maps proofrun-portfolio-rollup failing projects and invalid receipts into SARIF 2.1.0", () => {
  const portfolioManifest = {
    kind: "proofrun-portfolio-rollup",
    brand: "Soluni",
    verdict: "FAIL",
    projects: [
      { client: "Client A", target: "https://a.example.com", verdict: "PASS", healthScore: 98, grade: "A", totalIssues: 0, receiptStatus: "VERIFIED" },
      { client: "Client B", target: "https://b.example.com", verdict: "FAIL", healthScore: 72, grade: "C", totalIssues: 3, receiptStatus: "INVALID" }
    ]
  };
  const sarif = buildSarifReport(portfolioManifest, { toolVersion: "2.0.0" });
  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.runs[0].results.length, 2);
  assert.equal(sarif.runs[0].results[0].ruleId, "proofrun/portfolio-project-fail");
  assert.equal(sarif.runs[0].results[1].ruleId, "proofrun/invalid-receipt");
  assert.equal(sarif.runs[0].results[1].level, "error");
});

test("buildSarifReport maps proofrun-monitor-ledger failing checks into SARIF 2.1.0", () => {
  const failingMonitor = {
    kind: "proofrun-monitor-ledger",
    target: "https://prod.example.com",
    sla: { totalRuns: 4, passRuns: 3, failRuns: 1, slaPercent: 75, consecutiveFailures: 1, latestVerdict: "FAIL", transition: "REGRESSION" },
    latest: { checkedAt: "2026-12-25T03:00:00.000Z", verdict: "FAIL", healthScore: 68, grade: "D", auditPath: ".proofrun/monitor/runs/run-4/audit.json" },
    recentEntries: [
      { checkedAt: "2026-12-25T02:00:00.000Z", verdict: "PASS", healthScore: 98, grade: "A" },
      { checkedAt: "2026-12-25T03:00:00.000Z", verdict: "FAIL", healthScore: 68, grade: "D", auditPath: ".proofrun/monitor/runs/run-4/audit.json" }
    ]
  };
  const sarif = buildSarifReport(failingMonitor, { toolVersion: "2.0.0" });
  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.runs[0].results.length, 1);
  assert.equal(sarif.runs[0].results[0].level, "error");
  assert.match(sarif.runs[0].results[0].message.text, /68\/100 D/);

  const passingMonitor = {
    kind: "proofrun-monitor-ledger",
    target: "https://prod.example.com",
    sla: { totalRuns: 4, passRuns: 4, failRuns: 0, slaPercent: 100, consecutiveFailures: 0, latestVerdict: "PASS" },
    latest: { verdict: "PASS", healthScore: 99, grade: "A" },
    recentEntries: []
  };
  const passSarif = buildSarifReport(passingMonitor, { toolVersion: "2.0.0" });
  assert.equal(passSarif.runs[0].results.length, 0);
});

test("buildSarifReport maps proofrun-url-check (evidence.json) steps into SARIF 2.1.0", () => {
  const sarif = buildSarifReport({
    kind: "proofrun-url-check",
    url: "https://app.example.com",
    status: "FAILED",
    steps: [
      {
        id: "01-desktop",
        status: "FAILED",
        url: "https://app.example.com/",
        overflowPx: 24,
        brokenImages: 1,
        keyboardTrapCount: 1,
        keyboardTraps: [{ selector: "button#trap", reason: "focus-stuck" }]
      },
      {
        id: "02-mobile",
        status: "PASSED",
        url: "https://app.example.com/",
        overflowPx: 0,
        brokenImages: 0,
        keyboardTrapCount: 0
      }
    ]
  }, { toolVersion: "2.3.1" });
  assert.equal(sarif.version, "2.1.0");
  const ruleIds = sarif.runs[0].results.map((r) => r.ruleId);
  assert.ok(ruleIds.includes("proofrun/keyboard-trap"));
  assert.ok(ruleIds.includes("proofrun/overflow"));
  assert.ok(ruleIds.includes("proofrun/broken-image"));
});

test("buildSarifReport emits CVSS 9.8/8.0 alerts for proofrun-url-check leakedSecretCount and insecureFormCount", () => {
  const sarif = buildSarifReport({
    kind: "proofrun-url-check",
    url: "https://app.example.com",
    status: "FAILED",
    steps: [
      {
        id: "01-desktop",
        status: "FAILED",
        url: "https://app.example.com/checkout",
        leakedSecretCount: 1,
        leakedSecrets: [{ provider: "Stripe Live Secret Key", source: "inline-script[0]", masked: "sk_live_...5678" }],
        insecureFormCount: 1,
        insecureForms: [{ selector: "form#pay", action: "http://pay.example.com/submit", hasSensitiveField: true }]
      }
    ]
  }, { toolVersion: "2.4.0" });
  const ruleIds = sarif.runs[0].results.map((r) => r.ruleId);
  assert.ok(ruleIds.includes("proofrun/leaked-secret"), JSON.stringify(ruleIds));
  assert.ok(ruleIds.includes("proofrun/insecure-form"), JSON.stringify(ruleIds));
  const secretResult = sarif.runs[0].results.find((r) => r.ruleId === "proofrun/leaked-secret");
  assert.equal(secretResult.level, "error");
  assert.match(secretResult.message.text, /Stripe Live Secret Key/);
  const formResult = sarif.runs[0].results.find((r) => r.ruleId === "proofrun/insecure-form");
  assert.equal(formResult.level, "error");
  assert.match(formResult.message.text, /http:\/\/pay\.example\.com\/submit/);
});

test("buildSarifReport maps proofrun-link-audit (links.json) broken links and assets into SARIF 2.1.0", () => {
  const sarif = buildSarifReport({
    kind: "proofrun-link-audit",
    entryUrl: "https://agency.example.com/",
    verdict: "FAIL",
    brokenLinks: [
      { url: "https://agency.example.com/pricing", kind: "link", status: 404, isExternal: false, foundOn: ["https://agency.example.com/"] },
      { url: "https://agency.example.com/hero.webp", kind: "asset", status: 500, isExternal: false, foundOn: ["https://agency.example.com/about"] },
      { url: "https://ext.example.org/docs", kind: "link", status: 404, isExternal: true, foundOn: ["https://agency.example.com/"] }
    ]
  }, { toolVersion: "3.6.0" });
  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.runs[0].results.length, 3);
  const ruleIds = sarif.runs[0].results.map((r) => r.ruleId);
  assert.ok(ruleIds.includes("proofrun/broken-link"));
  assert.ok(ruleIds.includes("proofrun/broken-asset"));
  assert.equal(sarif.runs[0].results[0].level, "error");
  assert.equal(sarif.runs[0].results[2].level, "warning");
  assert.equal(sarif.runs[0].results[1].locations[0].physicalLocation.artifactLocation.uri, "about");

  const cleanSarif = buildSarifReport({
    kind: "proofrun-link-audit",
    entryUrl: "https://agency.example.com/",
    verdict: "PASS",
    brokenLinks: []
  });
  assert.equal(cleanSarif.runs[0].results.length, 0);
});

test("buildSarifReport supports proofrun-ship-check (ship.json) manifests", () => {
  const sarif = buildSarifReport({
    kind: "proofrun-ship-check",
    targetUrl: "https://launch.example.com/",
    verdict: "FAIL",
    healthScore: 68,
    grade: "D",
    pillars: [
      { id: "launch-readiness", labelEn: "Launch Readiness", ok: false, summaryEn: "robots.txt Disallow: /" },
      { id: "security-headers", labelEn: "Security Headers", ok: false, summaryEn: "Missing CSP header" },
      { id: "links", labelEn: "Broken Links", ok: true, summaryEn: "0 broken" }
    ]
  });
  assert.equal(sarif.version, "2.1.0");
  assert.equal(sarif.runs[0].results.length, 2);
  const ruleIds = sarif.runs[0].results.map((r) => r.ruleId);
  assert.ok(ruleIds.includes("proofrun/noindex-block"));
  assert.ok(ruleIds.includes("proofrun/missing-security-headers"));
});

test("buildSarifReport emits results for proofrun-ship-check pillars using status FAIL and detailEn", () => {
  const sarif = buildSarifReport({
    kind: "proofrun-ship-check",
    targetUrl: "https://ship.example.com/",
    verdict: "FAIL",
    healthScore: 70,
    grade: "C",
    pillars: [
      { id: "visual", labelEn: "Visual & Mobile Layout", status: "PASS", issueCount: 0, detailEn: "Zero defects" },
      { id: "links", labelEn: "Broken Links", status: "FAIL", issueCount: 2, detailEn: "2 broken links found" }
    ]
  });
  assert.equal(sarif.runs[0].results.length, 1);
  assert.equal(sarif.runs[0].results[0].ruleId, "proofrun/broken-link");
  assert.match(sarif.runs[0].results[0].message.text, /2 broken links found/);
});
