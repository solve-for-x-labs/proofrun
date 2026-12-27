import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { extractCardMetrics, generateCardFromFile, renderShareableQaCardSvg } from "../bin/card.mjs";
import { encodePngRgba } from "../bin/png-pixel.mjs";
import { createUiServer } from "../bin/ui.mjs";

const exec = promisify(execFile);

test("extractCardMetrics and renderShareableQaCardSvg generate XML-safe 1200x630 cards for light/dark and audit/compare bundles", () => {
  const auditManifest = {
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    healthScore: 72,
    grade: "C",
    minScore: 85,
    afterOrigin: "https://app.example.com/?q=<script>&x=1",
    capturedAt: "2026-12-22T02:00:00.000Z",
    fingerprint: { gitHead: "f05f6d39793fb6a9" },
    routes: [
      {
        route: "/",
        surfaces: [{ id: "desktop", ok: true, issues: [] }]
      },
      {
        route: "/checkout",
        surfaces: [
          {
            id: "mobile",
            ok: false,
            issues: [
              { kind: "cta-occluded", titleKo: "결제 버튼 가려짐", titleEn: "Checkout CTA occluded by <banner>" },
              { kind: "low-contrast", titleKo: "대비 부족", titleEn: "Low text contrast" },
              { kind: "missing-alt", titleKo: "alt 누락", titleEn: "Missing image alt" }
            ]
          }
        ]
      }
    ]
  };

  const metrics = extractCardMetrics(auditManifest, { lang: "en" });
  assert.equal(metrics.healthScore, 72);
  assert.equal(metrics.grade, "C");
  assert.equal(metrics.routeCount, 2);
  assert.equal(metrics.surfaceCount, 2);
  assert.deepEqual(metrics.counts, { blocker: 1, major: 1, minor: 1 });
  assert.equal(metrics.topIssues[0].severity, "blocker");

  const svgEn = renderShareableQaCardSvg(auditManifest, { lang: "en", theme: "dark", brand: "Soluni <QA>" });
  assert.match(svgEn, /width="1200" height="630"/);
  assert.match(svgEn, /GRADE C/);
  assert.match(svgEn, /gate &gt;= 85/);
  assert.match(svgEn, /Soluni &lt;QA&gt;/);
  assert.ok(!svgEn.includes("<script>"), "untrusted XML characters must be escaped");
  assert.ok(!svgEn.includes("<banner>"), "issue titles must be XML-escaped");

  const cleanCompare = {
    kind: "proofrun-visual-compare",
    verdict: "PASS",
    afterUrl: "https://clean.example.com",
    surfaces: [{ id: "desktop", ok: true, issues: [] }]
  };
  const svgClean = renderShareableQaCardSvg(cleanCompare, { lang: "ko", theme: "light" });
  assert.match(svgClean, /GRADE A/);
  assert.match(svgClean, /총 감지 이슈 0건/);
  assert.doesNotMatch(svgClean, /pts vs/);

  const improvedAudit = {
    kind: "proofrun-site-audit",
    verdict: "PASS",
    healthScore: 100,
    grade: "A",
    afterOrigin: "https://improved.example.com",
    scoreComparison: { baselineScore: 86, currentScore: 100, overallDelta: 14, maxDropObserved: 0 },
    routes: [{ route: "/", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
  };
  const improvedMetrics = extractCardMetrics(improvedAudit, { lang: "en" });
  assert.equal(improvedMetrics.scoreDelta, 14);
  assert.equal(improvedMetrics.baselineScore, 86);
  const svgImproved = renderShareableQaCardSvg(improvedAudit, { lang: "en", theme: "light" });
  assert.match(svgImproved, /\+14 pts vs 86/);

  const regressedAudit = {
    ...improvedAudit,
    verdict: "FAIL",
    healthScore: 86,
    grade: "B",
    scoreComparison: { baselineScore: 92, currentScore: 86, overallDelta: -6, maxDropObserved: 6 }
  };
  const svgRegressed = renderShareableQaCardSvg(regressedAudit, { lang: "en", theme: "dark" });
  assert.match(svgRegressed, /-6 pts vs 92/);
});

test("CLI `proofrun card` writes qa-card.svg and Studio `/runs/:id/export.svg` serves token-free SVG card", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-card-cli-"));
  const fakeLauncher = async () => ({
    launch: async () => ({
      newContext: async () => ({
        newPage: async () => ({
          on() {},
          async goto(url) { this._url = url; return { status: () => 200 }; },
          async waitForTimeout() {},
          async title() { return "Card App"; },
          url() { return this._url; },
          async evaluate() { return 0; },
          async content() { return "<html><body><h1>Clean</h1></body></html>"; },
          async screenshot({ path }) {
            const w = 40; const h = 30;
            const rgba = Buffer.alloc(w * h * 4, 240);
            for (let x = 0; x < w; x += 1) {
              rgba[x * 4] = 27; rgba[x * 4 + 1] = 100; rgba[x * 4 + 2] = 218; rgba[x * 4 + 3] = 255;
            }
            await writeFile(path, encodePngRgba(w, h, rgba));
          }
        }),
        async close() {}
      }),
      async close() {}
    })
  });

  const studio = await createUiServer({ repo: dir, port: 0, launcher: fakeLauncher, playwrightProbe: async () => true });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const auditRes = await (await fetch(`${base}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ afterUrl: "https://example.local", routes: ["/"], mobile: false, lang: "en" })
    })).json();
    assert.equal(auditRes.verdict, "PASS");

    const svgRes = await fetch(`${base}/runs/${auditRes.runId}/export.svg?lang=en&theme=dark`);
    assert.equal(svgRes.status, 200);
    assert.match(svgRes.headers.get("content-type") || "", /image\/svg\+xml/);
    const svgBody = await svgRes.text();
    assert.match(svgBody, /width="1200" height="630"/);
    assert.ok(!svgBody.includes(studio.token), "exported SVG card must NEVER leak local CSRF token");

    const outSvg = join(dir, "custom-card.svg");
    const cliOut = await exec(process.execPath, [
      join(process.cwd(), "bin/proofrun.mjs"),
      "card",
      auditRes.auditPath,
      "--out",
      outSvg,
      "--lang",
      "en",
      "--theme",
      "dark"
    ]);
    assert.match(cliOut.stdout, /100\/100 A/);
    const written = await readFile(outSvg, "utf8");
    assert.match(written, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);

    const built = await generateCardFromFile(auditRes.auditPath, { lang: "ko" });
    assert.equal(built.metrics.healthScore, 100);

    const docsHtml = await readFile(join(process.cwd(), "docs/index.html"), "utf8");
    assert.match(docsHtml, /id="bundleShareCardBtn"/);
    assert.equal((docsHtml.match(/getElementById\("bundleShareCardBtn"\)/g) || []).length, 1);

    // Branded client handoff card falls back to manifest.branding and accepts --client override
    const brandedAudit = {
      ...JSON.parse(await readFile(auditRes.auditPath, "utf8")),
      branding: { brand: "Soluni", client: "Acme Corp" }
    };
    const brandedSvg = renderShareableQaCardSvg(brandedAudit, { lang: "en" });
    assert.match(brandedSvg, /Soluni · Acme Corp/);
    const cliBrandedOut = join(dir, "branded-card.svg");
    await exec(process.execPath, [
      join(process.cwd(), "bin/proofrun.mjs"),
      "card",
      auditRes.auditPath,
      "--out",
      cliBrandedOut,
      "--brand",
      "Soluni",
      "--client",
      "Beta LLC"
    ]);
    assert.match(await readFile(cliBrandedOut, "utf8"), /Soluni · Beta LLC/);
  } finally {
    await studio.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("extractCardMetrics and renderShareableQaCardSvg support proofrun-portfolio-rollup bundles", () => {
  const portfolioManifest = {
    kind: "proofrun-portfolio-rollup",
    brand: "Soluni",
    title: "Soluni Q4 Client QA",
    verdict: "FAIL",
    projectCount: 2,
    passCount: 1,
    failCount: 1,
    passRate: 50,
    averageScore: 84,
    overallGrade: "B",
    verifiedReceiptsCount: 1,
    invalidReceiptsCount: 0,
    generatedAt: "2026-12-23T06:00:00.000Z",
    projects: [
      { client: "Client A", target: "https://a.example.com", verdict: "PASS", healthScore: 98, grade: "A", surfaceCount: 2, totalIssues: 0, counts: { blocker: 0, major: 0, minor: 0 }, receiptStatus: "VERIFIED" },
      { client: "Client B", target: "https://b.example.com", verdict: "FAIL", healthScore: 70, grade: "C", surfaceCount: 2, totalIssues: 3, counts: { blocker: 1, major: 2, minor: 0 }, receiptStatus: "NONE" }
    ]
  };

  const metrics = extractCardMetrics(portfolioManifest, { lang: "en" });
  assert.equal(metrics.kind, "proofrun-portfolio-rollup");
  assert.equal(metrics.healthScore, 84);
  assert.equal(metrics.grade, "B");
  assert.equal(metrics.verdict, "FAIL");
  assert.equal(metrics.totalIssues, 3);
  assert.equal(metrics.routeCount, 2);
  assert.equal(metrics.surfaceCount, 4);
  assert.match(metrics.topIssues[0].text, /Client B/);

  const svg = renderShareableQaCardSvg(portfolioManifest, { lang: "en" });
  assert.match(svg, /Soluni/);
  assert.match(svg, /Soluni Q4 Client QA/);
  assert.match(svg, /84/);
  assert.match(svg, /Client B/);
});

test("extractCardMetrics and renderShareableQaCardSvg support proofrun-monitor-ledger bundles", () => {
  const monitorManifest = {
    kind: "proofrun-monitor-ledger",
    target: "https://app.example.com",
    branding: { brand: "Soluni", client: "Acme" },
    sla: { totalChecks: 10, passCount: 9, failCount: 1, slaPercent: 90, averageScore: 91, currentStreak: 3 },
    latest: { verdict: "PASS", healthScore: 95, grade: "A", checkedAt: "2026-12-24T11:00:00.000Z" },
    recentEntries: [
      { checkedAt: "2026-12-24T09:00:00.000Z", verdict: "FAIL", healthScore: 68, grade: "D" },
      { checkedAt: "2026-12-24T11:00:00.000Z", verdict: "PASS", healthScore: 95, grade: "A" }
    ]
  };

  const metrics = extractCardMetrics(monitorManifest, { lang: "en" });
  assert.equal(metrics.kind, "proofrun-monitor-ledger");
  assert.equal(metrics.healthScore, 95);
  assert.equal(metrics.grade, "A");
  assert.equal(metrics.verdict, "PASS");
  assert.equal(metrics.routeCount, 10);
  assert.equal(metrics.surfaceCount, 9);
  assert.equal(metrics.totalIssues, 1);
  assert.match(metrics.target, /90% SLA \(9\/10\)/);
  assert.match(metrics.topIssues[0].text, /68\/100 \(D\) FAIL/);

  const svg = renderShareableQaCardSvg(monitorManifest, { lang: "en" });
  assert.match(svg, /Soluni/);
  assert.match(svg, /90% SLA/);
  assert.match(svg, /95/);
});

test("CLI `proofrun card` falls back to .proofrun/monitor/monitor.json when no file is passed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-card-monitor-fallback-"));
  try {
    const monitorDir = join(dir, ".proofrun", "monitor");
    await exec("mkdir", ["-p", monitorDir]);
    await writeFile(join(monitorDir, "monitor.json"), JSON.stringify({
      kind: "proofrun-monitor-ledger",
      target: "https://app.example.com",
      sla: { totalChecks: 5, passCount: 5, failCount: 0, slaPercent: 100 },
      latest: { verdict: "PASS", healthScore: 97, grade: "A" },
      recentEntries: []
    }), "utf8");
    const outSvg = join(dir, "card.svg");
    await exec("node", [resolve("bin/proofrun.mjs"), "card", "--out", outSvg, "--lang", "en"], { cwd: dir });
    const written = await readFile(outSvg, "utf8");
    assert.match(written, /100% SLA/);
    assert.match(written, /97/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("extractCardMetrics classifies keyboard-trap and noindex-block as major severity", () => {
  const metrics = extractCardMetrics({
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    healthScore: 80,
    grade: "B",
    afterOrigin: "https://example.com",
    routes: [{
      route: "/",
      surfaces: [{
        id: "desktop",
        ok: false,
        issues: [
          { kind: "keyboard-trap", titleEn: "Keyboard trap at #modal" },
          { kind: "noindex-block", titleEn: "Search indexing blocked by noindex" },
          { kind: "missing-canonical", titleEn: "Missing canonical link" }
        ]
      }]
    }]
  }, { lang: "en" });
  assert.equal(metrics.counts.major, 2);
  assert.equal(metrics.counts.minor, 1);
  assert.ok(metrics.topIssues.some((i) => i.kind === "keyboard-trap" && i.severity === "major"));
  assert.ok(metrics.topIssues.some((i) => i.kind === "noindex-block" && i.severity === "major"));
});

test("extractCardMetrics and renderShareableQaCardSvg support proofrun-url-check (evidence.json) manifests", () => {
  const failingCheck = {
    kind: "proofrun-url-check",
    url: "https://vibe.example.com/checkout",
    status: "FAILED",
    capturedAt: "2026-12-27T02:10:00Z",
    fingerprint: { gitHead: "abc12345def" },
    steps: [
      {
        id: "01-desktop",
        status: "FAILED",
        url: "https://vibe.example.com/checkout",
        overflowPx: 0,
        brokenImages: 0,
        leakedSecretCount: 1,
        leakedSecrets: [{ provider: "Stripe Live Secret Key", source: "inline-script[0]" }],
        insecureFormCount: 1,
        insecureForms: [{ selector: "form#pay", action: "http://pay.example.com/submit" }]
      },
      {
        id: "02-mobile",
        status: "FAILED",
        url: "https://vibe.example.com/checkout",
        overflowPx: 32,
        brokenImages: 1,
        keyboardTrapCount: 1,
        keyboardTraps: [{ selector: "button#trap", reason: "focus-stuck" }]
      }
    ]
  };
  const metrics = extractCardMetrics(failingCheck, { lang: "en" });
  assert.equal(metrics.kind, "proofrun-url-check");
  assert.equal(metrics.verdict, "FAIL");
  assert.equal(metrics.surfaceCount, 2);
  assert.equal(metrics.counts.blocker, 3);
  assert.equal(metrics.counts.major, 2);
  assert.ok(metrics.healthScore < 50, `expected healthScore < 50, got ${metrics.healthScore}`);
  assert.equal(metrics.gitSha, "abc12345");
  assert.ok(metrics.topIssues.some((i) => i.kind === "leaked-secret"));
  assert.ok(metrics.topIssues.some((i) => i.kind === "insecure-form"));
  const svg = renderShareableQaCardSvg(failingCheck, { lang: "en" });
  assert.match(svg, /vibe\.example\.com\/checkout/);
  assert.match(svg, /FAIL/);

  const passingCheck = {
    kind: "proofrun-url-check",
    url: "https://vibe.example.com/",
    status: "PASSED",
    steps: [
      { id: "01-desktop", status: "PASSED", url: "https://vibe.example.com/", overflowPx: 0, brokenImages: 0 },
      { id: "02-mobile", status: "PASSED", url: "https://vibe.example.com/", overflowPx: 0, brokenImages: 0 }
    ]
  };
  const passMetrics = extractCardMetrics(passingCheck, { lang: "ko" });
  assert.equal(passMetrics.verdict, "PASS");
  assert.equal(passMetrics.healthScore, 100);
  assert.equal(passMetrics.grade, "A");
  assert.equal(passMetrics.surfaceCount, 2);
});

test("extractCardMetrics and renderShareableQaCardSvg support proofrun-link-audit (links.json) manifests", () => {
  const failingLinks = {
    kind: "proofrun-link-audit",
    entryUrl: "https://agency.example.com/",
    entryOrigin: "https://agency.example.com",
    verdict: "FAIL",
    status: "FAILED",
    healthScore: 62,
    grade: "D",
    pagesCrawled: 4,
    linksChecked: 28,
    brokenCount: 3,
    warningCount: 1,
    capturedAt: "2026-12-27T05:10:00Z",
    fingerprint: { gitHead: "deadbeef123" },
    brokenLinks: [
      { url: "https://agency.example.com/pricing", kind: "link", status: 404, isExternal: false, foundOn: ["https://agency.example.com/"] },
      { url: "https://agency.example.com/hero.webp", kind: "asset", status: 500, isExternal: false, foundOn: ["https://agency.example.com/"] },
      { url: "https://ext.example.org/docs", kind: "link", status: 404, isExternal: true, foundOn: ["https://agency.example.com/about"] }
    ],
    warnings: [
      { url: "https://ext.example.org/slow", kind: "link", status: 429, foundOn: ["https://agency.example.com/"] }
    ]
  };
  const metrics = extractCardMetrics(failingLinks, { lang: "en" });
  assert.equal(metrics.kind, "proofrun-link-audit");
  assert.equal(metrics.verdict, "FAIL");
  assert.equal(metrics.healthScore, 62);
  assert.equal(metrics.grade, "D");
  assert.equal(metrics.routeCount, 4);
  assert.equal(metrics.surfaceCount, 28);
  assert.equal(metrics.counts.blocker, 2);
  assert.equal(metrics.counts.major, 1);
  assert.equal(metrics.counts.minor, 1);
  assert.equal(metrics.gitSha, "deadbeef");
  assert.ok(metrics.topIssues.some((i) => /404|pricing/.test(i.text)));

  const svg = renderShareableQaCardSvg(failingLinks, { lang: "en", brand: "Soluni" });
  assert.match(svg, /agency\.example\.com/);
  assert.match(svg, /62/);
  assert.match(svg, /Soluni/);
});

test("extractCardMetrics and renderShareableQaCardSvg support proofrun-ship-check (ship.json) manifests", () => {
  const failingShip = {
    kind: "proofrun-ship-check",
    targetUrl: "https://launch.example.com/",
    verdict: "FAIL",
    healthScore: 68,
    grade: "D",
    totalIssues: 2,
    capturedAt: "2026-12-27T10:00:00.000Z",
    fingerprint: { gitHead: "cafe1234abcd" },
    pillars: [
      { id: "site-audit", labelEn: "Site Audit", ok: false, summaryEn: "Mobile overflow +20px" },
      { id: "launch-readiness", labelEn: "Launch Readiness", ok: false, summaryEn: "robots.txt Disallow: /" },
      { id: "links", labelEn: "Broken Links", ok: true, summaryEn: "0 broken" }
    ]
  };
  const metrics = extractCardMetrics(failingShip, { lang: "en" });
  assert.equal(metrics.kind, "proofrun-ship-check");
  assert.equal(metrics.verdict, "FAIL");
  assert.equal(metrics.healthScore, 68);
  assert.equal(metrics.grade, "D");
  assert.equal(metrics.counts.blocker, 1);
  assert.equal(metrics.counts.major, 1);
  assert.equal(metrics.gitSha, "cafe1234");
  assert.ok(metrics.topIssues.some((i) => /Launch Readiness|robots\.txt/.test(i.text)));

  const svg = renderShareableQaCardSvg(failingShip, { lang: "en", brand: "Soluni" });
  assert.match(svg, /launch\.example\.com/);
  assert.match(svg, /68/);
  assert.match(svg, /Soluni/);
});
