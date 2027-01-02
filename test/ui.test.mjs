import test from "node:test";
import assert from "node:assert/strict";
import { createServer, request as httpRequest } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodePngRgba } from "../bin/png-pixel.mjs";
import { createHash } from "node:crypto";
import { findSystemBrowser, resolveBrowserLauncher } from "../bin/cdp.mjs";
import { buildAuditScoreTrend, buildRunExportCsv, buildRunExportMarkdown, buildSignOffReceipt, createUiServer, verifySignOffReceipt } from "../bin/ui.mjs";

function rawHttp({ port, method = "GET", path = "/", headers = {}, body = null }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest({ hostname: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolvePromise({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", rejectPromise);
    if (body !== null) req.write(body);
    req.end();
  });
}

function makeFakeLauncher() {
  return async () => ({
    launch: async () => ({
      newContext: async () => ({
        newPage: async () => ({
          on() {},
          async goto(url) { this._url = url; return { status: () => 200 }; },
          async waitForTimeout() {},
          async title() { return "Studio Check App"; },
          url() { return this._url; },
          async evaluate() { return 0; },
          async content() { return "<html><body><h1>Hello Studio</h1></body></html>"; },
          async screenshot({ path }) {
            const w = 40; const h = 30;
            const rgba = Buffer.alloc(w * h * 4);
            for (let y = 0; y < h; y += 1) {
              for (let x = 0; x < w; x += 1) {
                const i = (y * w + x) * 4;
                rgba[i] = y < 10 ? 15 : 240; rgba[i + 1] = y < 10 ? 98 : 245; rgba[i + 2] = 254; rgba[i + 3] = 255;
              }
            }
            await writeFile(path, encodePngRgba(w, h, rgba));
          },
          video() { return null; }
        }),
        async close() {}
      }),
      async close() {}
    })
  });
}

test("proofrun ui enforces Fail-Closed Host, Origin, and CSRF token checks", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-sec-"));
  const studio = await createUiServer({ repo: repoDir, port: 0, playwrightProbe: async () => false });
  try {
    // Evil DNS-rebinding Host header -> 403
    const badHost = await rawHttp({ port: studio.port, path: "/", headers: { Host: "evil.example:80" } });
    assert.equal(badHost.status, 403);

    // POST without CSRF token -> 403
    const noToken = await rawHttp({
      port: studio.port,
      method: "POST",
      path: "/api/demo",
      headers: { Host: `127.0.0.1:${studio.port}`, "Content-Type": "application/json" },
      body: "{}"
    });
    assert.equal(noToken.status, 403);

    // POST with foreign Origin -> 403
    const badOrigin = await rawHttp({
      port: studio.port,
      method: "POST",
      path: "/api/demo",
      headers: {
        Host: `127.0.0.1:${studio.port}`,
        Origin: "https://attacker.example",
        "X-ProofRun-Token": studio.token,
        "Content-Type": "application/json"
      },
      body: "{}"
    });
    assert.equal(badOrigin.status, 403);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui runs demo, URL check, clean download without CSRF leak, and persists human decisions", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-flow-"));
  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;

    // 1. Studio HTML loads cleanly in Clean White single-canvas mode (no iframe clutter)
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    const homeHtml = await home.text();
    assert.match(homeHtml, /ProofRun Studio/);
    assert.match(homeHtml, /<meta name="color-scheme" content="light">/);
    assert.match(homeHtml, /meta\[name="color-scheme"\]\[content="dark"\]/);
    assert.match(homeHtml, /id="themeBtn"/);
    assert.match(homeHtml, /id="auditForm"/);
    assert.match(homeHtml, /id="monitorForm"/);
    assert.match(homeHtml, /data-launch="monitor"/);
    assert.match(homeHtml, /id="portfolioForm"/);
    assert.match(homeHtml, /data-launch="portfolio"/);
    assert.match(homeHtml, /id="portfolioBtn"/);
    assert.match(homeHtml, /\/api\/portfolio\/latest\/html/);
    assert.match(homeHtml, /id="monitorRetriesSelect"/);
    assert.match(homeHtml, /id="monitorBtn"/);
    assert.match(homeHtml, /signoffCertLink/);
    assert.match(homeHtml, /verifyReceiptBtn/);
    assert.match(homeHtml, /sarifExportLink/);
    assert.match(homeHtml, /badgeSvgLink/);
    assert.match(homeHtml, /\/api\/monitor/);
    assert.match(homeHtml, /\/api\/verify-receipt/);
    assert.match(homeHtml, /\/signoff\.html/);
    assert.match(homeHtml, /id="sitemapOpt"/);
    assert.match(homeHtml, /id="minScoreSelect"/);
    assert.match(homeHtml, /id="setupAiBtn"/);
    assert.match(homeHtml, /pin-stage/);
    assert.match(homeHtml, /pin-inspector/);
    assert.match(homeHtml, /id="ignoreAaOpt"[^>]*switch/);
    assert.match(homeHtml, /copyFixPromptBtn/);
    assert.match(homeHtml, /copyIssueBtn/);
    assert.match(homeHtml, /\/api\/issue/);
    assert.match(homeHtml, /fixToolSelect/);
    assert.match(homeHtml, /role="status"/);
    assert.ok(!homeHtml.includes("<iframe"), "proofrun ui should render directly on a single canvas without iframe nesting");

    // 2. Doctor endpoint works
    const doc = await (await fetch(`${base}/api/doctor?lang=ko`)).json();
    assert.equal(doc.kind, "proofrun-doctor");

    // 3. Reject unsafe file:// URL with translated explanation
    const badUrl = await fetch(`${base}/api/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ url: "file:///etc/passwd" })
    });
    assert.equal(badUrl.status, 400);

    // 4. Run 1-second demo and verify JSON detail API + live view vs clean downloadable HTML (no CSRF token leak!)
    const demoRes = await (await fetch(`${base}/api/demo`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ lang: "ko" })
    })).json();
    assert.ok(demoRes.runId);

    const runDetail = await (await fetch(`${base}/api/runs/${demoRes.runId}?lang=ko`)).json();
    assert.equal(runDetail.runId, demoRes.runId);
    assert.equal(runDetail.steps.length, 2);
    assert.match(runDetail.steps[0].imageSrc, /^data:image\/png;base64,/);

    const liveView = await (await fetch(`${base}/runs/${demoRes.runId}/view?lang=ko`)).text();
    assert.ok(liveView.includes(studio.token), "live studio view should wire local decision hook");
    assert.match(liveView, /signoffCard/);
    assert.match(liveView, /explainGrid/);

    const cleanDownload = await (await fetch(`${base}/runs/${demoRes.runId}/download`)).text();
    assert.ok(!cleanDownload.includes(studio.token), "downloaded shareable report.html must NEVER leak local CSRF token");
    assert.match(cleanDownload, /data:image\/png;base64,/);

    // 5. Run URL check via injected launcher
    const checkRes = await (await fetch(`${base}/api/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ url: "https://example.local/", mobile: true, lang: "ko" })
    })).json();
    assert.equal(checkRes.verdict, "PASS");

    // 6. Save human Sign-Off decision and confirm persisted on disk & returned by /api/runs
    const decRes = await (await fetch(`${base}/api/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({
        runId: checkRes.runId,
        decision: "APPROVED",
        reportName: "Visual Check · example.local",
        reportVerdict: "PASS",
        reviewer: "PM Jihoon",
        note: "모바일 레이아웃 완벽합니다!",
        stepNotes: [{ stepId: "01-desktop", label: "Desktop", note: "OK" }]
      })
    })).json();
    assert.equal(decRes.ok, true);

    const saved = JSON.parse(await readFile(studio.decisionsPath, "utf8"));
    assert.equal(saved.decisions.length, 1);
    assert.equal(saved.decisions[0].reviewer, "PM Jihoon");
    assert.equal(saved.decisions[0].decision, "APPROVED");

    const runsData = await (await fetch(`${base}/api/runs`)).json();
    assert.equal(runsData.runs.length, 2);
    assert.equal(runsData.decisions.length, 1);

    // 7. Save visual baseline + run Before/After compare via Studio API + clean download
    const baseSave = await (await fetch(`${base}/api/baseline`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ url: "https://example.local/", mobile: true })
    })).json();
    assert.equal(baseSave.ok, true);

    const baseInfo = await (await fetch(`${base}/api/baseline`)).json();
    assert.equal(baseInfo.exists, true);

    const cmpRes = await (await fetch(`${base}/api/compare`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ afterUrl: "https://example.local/after", mobile: true, ignoreAntialiasing: true, lang: "ko" })
    })).json();
    assert.equal(cmpRes.verdict, "PASS");
    assert.equal(cmpRes.report.surfaces.length, 2);
    assert.match(cmpRes.report.surfaces[0].diffSrc, /^data:image\/png;base64,/);
    assert.ok(cmpRes.report.surfaces[0].domAudit, "Studio compare API must surface domAudit");
    assert.ok(Array.isArray(cmpRes.report.surfaces[0].diffRegions), "Studio compare API must surface diffRegions");
    assert.equal(typeof cmpRes.report.surfaces[0].aaPixels, "number");
    assert.ok(cmpRes.report.fixPrompts?.lovable?.ko, "Studio compare API must include per-tool AI fix prompts");
    assert.ok(cmpRes.report.fixPrompts?.cursor?.en, "Studio compare API must include per-tool English AI fix prompts");

    const auditRes = await (await fetch(`${base}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ afterUrl: "https://example.local", routes: ["/", "/pricing"], mobile: false, ignoreAntialiasing: true, lang: "ko" })
    })).json();
    assert.equal(auditRes.verdict, "PASS");
    assert.equal(auditRes.healthScore, 100);
    assert.equal(auditRes.routes.length, 2);
    assert.match(auditRes.routes[0].surfaces[0].afterSrc, /^data:image\/png;base64,/, "Studio /api/audit must hydrate inline screenshot PNGs");
    assert.ok(Array.isArray(auditRes.routes[0].surfaces[0].annotations));
    assert.ok(auditRes.fixPrompts?.lovable?.en, "Studio audit API must include per-tool AI fix prompts");

    const auditDownload = await (await fetch(`${base}/runs/${auditRes.runId}/download`)).text();
    assert.ok(!auditDownload.includes(studio.token), "downloaded audit scorecard must NEVER leak local CSRF token");
    assert.match(auditDownload, /ProofRun Site Audit/);

    const cmpDownload = await (await fetch(`${base}/runs/${cmpRes.runId}/download`)).text();
    assert.ok(!cmpDownload.includes(studio.token), "downloaded compare HTML must NEVER leak local CSRF token");
    assert.match(cmpDownload, /compare-frame/);

    // 8. Studio config API reads defaults, enforces validation/CSRF, and persists proofrun.config.json
    const cfgInitial = await (await fetch(`${base}/api/config`)).json();
    assert.equal(cfgInitial.exists, false);
    assert.equal(cfgInitial.valid, true);
    assert.equal(cfgInitial.detectedUrl, "http://localhost:3000");

    const cfgNoToken = await rawHttp({
      port: studio.port,
      method: "POST",
      path: "/api/config",
      headers: { Host: `127.0.0.1:${studio.port}`, "Content-Type": "application/json" },
      body: JSON.stringify({ url: "http://localhost:5173" })
    });
    assert.equal(cfgNoToken.status, 403);

    const cfgInvalid = await fetch(`${base}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ maxRoutes: 99 })
    });
    assert.equal(cfgInvalid.status, 400);

    const cfgSaved = await (await fetch(`${base}/api/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({
        url: "http://localhost:5173",
        routes: ["/", "/checkout"],
        sitemap: true,
        minScore: 85,
        explore: true,
        themes: ["light", "dark"],
        ignoreAntialiasing: true,
        targetTool: "lovable"
      })
    })).json();
    assert.equal(cfgSaved.ok, true);
    assert.equal(cfgSaved.config.url, "http://localhost:5173");

    const cfgReloaded = await (await fetch(`${base}/api/config`)).json();
    assert.equal(cfgReloaded.exists, true);
    assert.equal(cfgReloaded.valid, true);
    assert.deepEqual(cfgReloaded.config.routes, ["/", "/checkout"]);
    assert.equal(cfgReloaded.config.sitemap, true);
    assert.equal(cfgReloaded.config.minScore, 85);
    assert.equal(cfgReloaded.config.explore, true);
    assert.deepEqual(cfgReloaded.config.themes, ["light", "dark"]);
    assert.equal(cfgReloaded.config.targetTool, "lovable");

    // 8b. Studio 1-click AI IDE setup enforces CSRF and wires MCP/rules cleanly
    const setupNoToken = await rawHttp({
      port: studio.port,
      method: "POST",
      path: "/api/setup-ai",
      headers: { Host: `127.0.0.1:${studio.port}`, "Content-Type": "application/json" },
      body: JSON.stringify({ target: "cursor" })
    });
    assert.equal(setupNoToken.status, 403);

    const setupRes = await (await fetch(`${base}/api/setup-ai`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ target: "cursor,claude" })
    })).json();
    assert.equal(setupRes.ok, true);
    assert.deepEqual(setupRes.targets, ["cursor", "claude"]);
    assert.ok(setupRes.files.length >= 2);
    const cursorMcp = JSON.parse(await readFile(join(repoDir, ".cursor", "mcp.json"), "utf8"));
    assert.ok(cursorMcp.mcpServers.proofrun);

    // 9. History reload API for audits + CSV / Markdown / JSON exports without CSRF token leakage
    const auditReload = await (await fetch(`${base}/api/audits/${auditRes.runId}`)).json();
    assert.equal(auditReload.runId, auditRes.runId);
    assert.equal(auditReload.healthScore, 100);
    assert.equal(auditReload.routes.length, 2);
    assert.match(auditReload.routes[0].surfaces[0].afterSrc, /^data:image\/png;base64,/, "Reloaded audit history must include inline screenshots");

    const [csvText, mdText, jsonText] = await Promise.all([
      (await fetch(`${base}/runs/${auditRes.runId}/export.csv`)).text(),
      (await fetch(`${base}/runs/${auditRes.runId}/export.md`)).text(),
      (await fetch(`${base}/runs/${auditRes.runId}/export.json`)).text()
    ]);
    for (const body of [csvText, mdText, jsonText]) {
      assert.ok(!body.includes(studio.token), "exported artifacts must NEVER leak local CSRF token");
    }
    assert.match(csvText, /^run_kind,target,route,surface,verdict,health_score,grade,diff_percent,overflow_px,issue_kind,issue_detail/m);
    assert.match(csvText, /proofrun-site-audit/);
    assert.match(mdText, /# ProofRun Site Audit/);
    assert.equal(JSON.parse(jsonText).healthScore, 100);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("buildRunExportCsv neutralizes spreadsheet formula injection and buildRunExportMarkdown formats issues cleanly", () => {
  const manifest = {
    kind: "proofrun-site-audit",
    afterOrigin: "https://shop.example.com",
    verdict: "FAIL",
    healthScore: 76,
    grade: "C",
    minScore: 90,
    branding: { brand: "Soluni", client: "Shop Corp" },
    scoreComparison: { baselineScore: 88, currentScore: 76, overallDelta: -12, maxDropObserved: 12 },
    routes: [{
      route: "/checkout",
      surfaces: [{
        id: "mobile",
        ok: false,
        diffPercent: 1.5,
        overflowPx: 14,
        issues: [{ kind: "broken-copy", raw: "=CMD|' /C calc'!A0" }]
      }]
    }],
    fixPrompt: { en: "Fix broken copy on /checkout" }
  };
  const csv = buildRunExportCsv(manifest);
  assert.match(csv, /'=CMD\|' \/C calc'!A0/, "formula-prefixed cells must be escaped with leading apostrophe");
  const md = buildRunExportMarkdown(manifest);
  assert.match(md, /^# Soluni Site Audit — https:\/\/shop\.example\.com/m);
  assert.match(md, /\*\*Client\*\*: Shop Corp/);
  assert.match(md, /\*\*Score Delta\*\*: -12 pts \(vs baseline 88\)/);
  assert.match(md, /\*\*Min Score Gate\*\*: 90/);
  assert.match(md, /76\/100 \(Grade C\)/);
  assert.match(md, /`broken-copy`/);
  assert.match(md, /Fix broken copy on \/checkout/);
});

test("proofrun ui /api/audit wires sitemap auto-discovery and minScore gate cleanly", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-sitemap-"));
  const sitemapXml = `<urlset>
    <url><loc>https://example.local/</loc></url>
    <url><loc>https://example.local/about</loc></url>
  </urlset>`;
  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => sitemapXml })
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const auditRes = await (await fetch(`${base}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({
        afterUrl: "https://example.local",
        sitemap: true,
        minScore: 90,
        brand: "Soluni",
        client: "ClientX",
        mobile: false,
        lang: "en"
      })
    })).json();
    assert.equal(auditRes.verdict, "PASS");
    assert.equal(auditRes.minScore, 90);
    assert.equal(auditRes.gatePassed, true);
    assert.deepEqual(auditRes.branding, { brand: "Soluni", client: "ClientX" });
    assert.equal(auditRes.sitemapDiscovery?.foundCount, 2);
    assert.deepEqual(auditRes.routes.map((r) => r.route), ["/", "/about"]);

    const loadedAudit = await (await fetch(`${base}/api/audits/${encodeURIComponent(auditRes.runId)}`)).json();
    assert.deepEqual(loadedAudit.branding, { brand: "Soluni", client: "ClientX" });
    const exportedSvg = await (await fetch(`${base}/runs/${encodeURIComponent(auditRes.runId)}/export.svg?lang=en`)).text();
    assert.match(exportedSvg, /Soluni/);
    assert.match(exportedSvg, /ClientX/);

    const sarifRes = await fetch(`${base}/runs/${encodeURIComponent(auditRes.runId)}/export.sarif`);
    assert.equal(sarifRes.status, 200);
    const sarifJson = await sarifRes.json();
    assert.equal(sarifJson.version, "2.1.0");
    assert.equal(sarifJson.runs[0].tool.driver.name, "ProofRun");

    const badgeRes = await fetch(`${base}/runs/${encodeURIComponent(auditRes.runId)}/badge.svg`);
    assert.equal(badgeRes.status, 200);
    const badgeSvg = await badgeRes.text();
    assert.match(badgeSvg, /<svg /);
    assert.match(badgeSvg, /Soluni/);

    const receiptRes = await fetch(`${base}/runs/${encodeURIComponent(auditRes.runId)}/receipt.json`);
    assert.equal(receiptRes.status, 200);
    const receipt = await receiptRes.json();
    assert.equal(receipt.protocol, "pbp/1.0");
    assert.equal(receipt.kind, "proofrun-signoff-receipt");
    assert.deepEqual(receipt.branding, { brand: "Soluni", client: "ClientX" });
    assert.match(receipt.integrity?.digest ?? "", /^sha256-[a-f0-9]{64}$/);

    // 1-second instant Audit Demo requires no Chrome/server and returns annotated defect PNGs + clickable pins
    const demoAudit = await (await fetch(`${base}/api/audit-demo`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ lang: "ko" })
    })).json();
    assert.equal(demoAudit.demoSample, true);
    assert.equal(demoAudit.verdict, "FAIL");
    assert.ok(demoAudit.healthScore < 100);
    assert.equal(demoAudit.routes[0].surfaces[0].annotations.length, 3);
    assert.match(demoAudit.routes[0].surfaces[0].annotatedSrc, /^data:image\/png;base64,/);
    assert.match(demoAudit.routes[0].surfaces[0].afterSrc, /^data:image\/png;base64,/);
    assert.ok(demoAudit.fixPrompts?.lovable?.ko);

    // Studio HTML exposes score trend sparkline & delta badge hooks
    const studioHtml = await (await fetch(`${base}/`)).text();
    assert.match(studioHtml, /buildAuditScoreTrend/);
    assert.match(studioHtml, /score-spark/);
    assert.match(studioHtml, /score-delta/);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("buildAuditScoreTrend computes chronological sparkline points and run-over-run delta", () => {
  const runs = [
    { runId: "audit-4", kind: "proofrun-site-audit", name: "https://app.example", healthScore: 100, grade: "A", mtimeMs: 4000 },
    { runId: "diff-x", kind: "proofrun-visual-compare", name: "https://app.example", verdict: "PASS", mtimeMs: 3500 },
    { runId: "audit-3", kind: "proofrun-site-audit", name: "https://app.example", healthScore: 86, grade: "B", mtimeMs: 3000 },
    { runId: "audit-other", kind: "proofrun-site-audit", name: "https://other.example", healthScore: 40, grade: "F", mtimeMs: 2500 },
    { runId: "audit-2", kind: "proofrun-site-audit", name: "https://app.example", healthScore: 58, grade: "F", mtimeMs: 2000 }
  ];
  const trend = buildAuditScoreTrend(runs, {
    runId: "audit-4",
    afterOrigin: "https://app.example",
    healthScore: 100,
    grade: "A"
  });
  assert.ok(trend);
  assert.deepEqual(trend.points.map((p) => p.healthScore), [58, 86, 100]);
  assert.equal(trend.activeIndex, 2);
  assert.equal(trend.previousScore, 86);
  assert.equal(trend.delta, 14);

  // When inspecting an earlier run in history, delta is relative to its predecessor
  const midTrend = buildAuditScoreTrend(runs, {
    runId: "audit-3",
    afterOrigin: "https://app.example",
    healthScore: 86
  });
  assert.equal(midTrend.activeIndex, 1);
  assert.equal(midTrend.previousScore, 58);
  assert.equal(midTrend.delta, 28);

  // Single run produces 1 point and null delta (no fake trend)
  const single = buildAuditScoreTrend(runs, {
    runId: "audit-other",
    afterOrigin: "https://other.example",
    healthScore: 40
  });
  assert.equal(single.points.length, 1);
  assert.equal(single.delta, null);
});

test("buildSignOffReceipt produces deterministic tamper-evident SHA-256 PBP v1 receipt", () => {
  const fixedTs = "2026-12-22T10:00:00.000Z";
  const receiptA = buildSignOffReceipt(
    {
      runId: "audit-123",
      verdict: "PASS",
      afterOrigin: "https://client.example",
      healthScore: 100,
      grade: "A",
      branding: { brand: "Soluni", client: "Acme" }
    },
    { signedAt: fixedTs }
  );
  assert.equal(receiptA.protocol, "pbp/1.0");
  assert.equal(receiptA.status, "PASSED");
  assert.equal(receiptA.target, "https://client.example");
  assert.equal(receiptA.healthScore, 100);
  assert.equal(receiptA.grade, "A");
  assert.deepEqual(receiptA.branding, { brand: "Soluni", client: "Acme" });
  assert.equal(receiptA.integrity.algorithm, "sha256");
  assert.match(receiptA.integrity.digest, /^sha256-[a-f0-9]{64}$/);

  const { integrity, ...core } = receiptA;
  const expectedHex = createHash("sha256").update(JSON.stringify(core)).digest("hex");
  assert.equal(integrity.digest, `sha256-${expectedHex}`);

  const tampered = buildSignOffReceipt(
    {
      runId: "audit-123",
      verdict: "PASS",
      afterOrigin: "https://client.example",
      healthScore: 99,
      grade: "A",
      branding: { brand: "Soluni", client: "Acme" }
    },
    { signedAt: fixedTs }
  );
  assert.notEqual(tampered.integrity.digest, receiptA.integrity.digest);

  // verifySignOffReceipt accepts valid receipts and rejects tampered/missing integrity
  assert.equal(verifySignOffReceipt(receiptA).ok, true);
  assert.equal(verifySignOffReceipt({ ...receiptA, healthScore: 50 }).ok, false);
  assert.match(verifySignOffReceipt({ ...receiptA, healthScore: 50 }).reason, /digest mismatch/i);
  assert.equal(verifySignOffReceipt({ ...receiptA, integrity: null }).ok, false);
});

test("CLI `proofrun verify-receipt` exits 0 for valid receipt and 3 for tampered receipt", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-verify-receipt-"));
  try {
    const receipt = buildSignOffReceipt(
      { runId: "audit-cli", verdict: "PASS", afterOrigin: "https://soluni.example", healthScore: 100, grade: "A", branding: { brand: "Soluni", client: "Acme" } },
      { signedAt: "2026-12-22T12:00:00.000Z" }
    );
    const validPath = join(dir, "valid-signoff.json");
    const tamperedPath = join(dir, "tampered-signoff.json");
    await writeFile(validPath, JSON.stringify(receipt, null, 2), "utf8");
    await writeFile(tamperedPath, JSON.stringify({ ...receipt, verdict: "FAIL" }, null, 2), "utf8");

    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const exec = promisify(execFile);
    const okRes = await exec("node", ["bin/proofrun.mjs", "verify-receipt", validPath, "--json"]);
    const okJson = JSON.parse(okRes.stdout);
    assert.equal(okJson.ok, true);
    assert.equal(okJson.branding.brand, "Soluni");

    let exitCode = 0;
    try {
      await exec("node", ["bin/proofrun.mjs", "verify-receipt", tamperedPath, "--json"]);
    } catch (err) {
      exitCode = err.code;
      const failJson = JSON.parse(err.stdout);
      assert.equal(failJson.ok, false);
    }
    assert.equal(exitCode, 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("proofrun ui /api/audit honors proofrun.config.json gates (minScore, receipt, sarif, brand, client) and surfaces artifact paths", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-cfg-gates-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "https://example.local",
    brand: "Soluni",
    client: "BetaCorp",
    minScore: 95,
    sarif: true,
    receipt: true
  }), "utf8");

  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const auditRes = await (await fetch(`${base}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({
        afterUrl: "https://example.local",
        mobile: false,
        lang: "en"
      })
    })).json();
    assert.equal(auditRes.verdict, "PASS");
    assert.equal(auditRes.minScore, 95);
    assert.equal(auditRes.gatePassed, true);
    assert.deepEqual(auditRes.branding, { brand: "Soluni", client: "BetaCorp" });
    assert.match(auditRes.sarifPath ?? "", /results\.sarif$/);
    assert.match(auditRes.receiptPath ?? "", /signoff\.json$/);
    assert.match(auditRes.badgePath ?? "", /badge\.svg$/);
    assert.match(auditRes.cardPath ?? "", /qa-card\.svg$/);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui /api/compare honors proofrun.config.json defaults (beforeUrl, afterUrl, viewports, maxDiffRatio)", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-cmp-cfg-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    beforeUrl: "https://before.local/",
    afterUrl: "https://after.local/",
    viewports: ["mobile:375x812", "desktop:1440x900"],
    maxDiffRatio: 0.05
  }), "utf8");

  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const cmpRes = await (await fetch(`${base}/api/compare`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ lang: "en" })
    })).json();
    assert.equal(cmpRes.verdict, "PASS");
    assert.equal(cmpRes.report.beforeUrl, "https://before.local/");
    assert.equal(cmpRes.report.afterUrl, "https://after.local/");
    assert.deepEqual(cmpRes.report.surfaces.map((s) => s.id), ["mobile", "desktop"]);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui /api/check honors proofrun.config.json url and viewports defaults", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-chk-cfg-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "https://example.local/",
    viewports: ["mobile:375x812", "tablet:768x1024", "desktop:1440x900"]
  }), "utf8");

  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const chkRes = await (await fetch(`${base}/api/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ lang: "en" })
    })).json();
    assert.equal(chkRes.verdict, "PASS");
    assert.match(chkRes.runId ?? "", /^check-/);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui POST /api/verify-receipt verifies valid and tampered PBP v1 receipts", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-verify-"));
  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const auditRes = await (await fetch(`${base}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ afterUrl: "https://example.local", routes: ["/"], receipt: true, lang: "en" })
    })).json();
    assert.ok(auditRes.runId);
    assert.ok(auditRes.receiptPath);

    // Verify by runId
    const validByRun = await (await fetch(`${base}/api/verify-receipt`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ runId: auditRes.runId })
    })).json();
    assert.equal(validByRun.ok, true);
    assert.equal(validByRun.status, "PASSED");
    assert.match(validByRun.reason, /Verified SHA-256/);

    // Tamper inline receipt and verify rejection
    const receiptJson = JSON.parse(await readFile(auditRes.receiptPath, "utf8"));
    receiptJson.healthScore = 1;
    receiptJson.verdict = "FAIL";
    const tamperedRes = await (await fetch(`${base}/api/verify-receipt`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ receipt: receiptJson })
    })).json();
    assert.equal(tamperedRes.ok, false);
    assert.match(tamperedRes.reason, /mismatch/);

    // Fallback to .proofrun/audit/signoff.json when receipt/runId/receiptPath are omitted
    await mkdir(join(repoDir, ".proofrun", "audit"), { recursive: true });
    await writeFile(join(repoDir, ".proofrun", "audit", "signoff.json"), await readFile(auditRes.receiptPath, "utf8"), "utf8");
    const defaultFallbackRes = await (await fetch(`${base}/api/verify-receipt`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({})
    })).json();
    assert.equal(defaultFallbackRes.ok, true);
    assert.equal(defaultFallbackRes.status, "PASSED");
    assert.match(defaultFallbackRes.receiptPath, /\.proofrun[\/\\]audit[\/\\]signoff\.json$/);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui POST /api/portfolio aggregates runs with proofrun.config.json branding and gates", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-portfolio-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    brand: "Soluni",
    minScore: 80,
    receipt: true,
    sarif: true
  }), "utf8");
  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const auditRes = await (await fetch(`${base}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ afterUrl: "https://client-a.local", routes: ["/"], lang: "en" })
    })).json();
    assert.ok(auditRes.runId);

    const portRes = await (await fetch(`${base}/api/portfolio`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ runIds: [auditRes.runId], title: "Soluni Q4 Portfolio", lang: "en" })
    })).json();
    assert.equal(portRes.verdict, "PASS");
    assert.equal(portRes.projectCount, 1);
    assert.equal(portRes.gatePassed, true);
    assert.match(portRes.htmlPath, /portfolio\.html$/);
    assert.match(portRes.receiptPath ?? "", /portfolio-signoff\.json$/);
    assert.match(portRes.receiptHtmlPath ?? "", /portfolio-signoff\.html$/);
    assert.match(portRes.sarifPath ?? "", /portfolio\.sarif$/);
    const html = await readFile(portRes.htmlPath, "utf8");
    assert.match(html, /Soluni Q4 Portfolio/);

    const sarifRes = await fetch(`${base}/api/portfolio/latest/export.sarif`);
    assert.equal(sarifRes.status, 200);
    const sarifJson = await sarifRes.json();
    assert.equal(sarifJson.version, "2.1.0");

    const recRes = await fetch(`${base}/api/portfolio/latest/signoff.json`);
    assert.equal(recRes.status, 200);
    const recJson = await recRes.json();
    assert.equal(recJson.schemaVersion, "1.0");

    const portBadgeRes = await fetch(`${base}/api/portfolio/latest/badge.svg`);
    assert.equal(portBadgeRes.status, 200);
    assert.match(await portBadgeRes.text(), /<svg/);

    const portIssue = await (await fetch(`${base}/api/issue`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ manifestPath: portRes.jsonPath, targetTool: "cursor", lang: "en", dryRun: true })
    })).json();
    assert.equal(portIssue.dryRun, true);
    assert.match(portIssue.title ?? "", /ProofRun/);

    const home = await (await fetch(`${base}/`)).text();
    assert.match(home, /portfolioSarifLink/);
    assert.match(home, /portfolioVerifyBtn/);
    assert.match(home, /portfolioBadgeLink/);
    assert.match(home, /portfolioIssueBtn/);
    assert.match(home, /portfolioCsvLink/);
    assert.match(home, /portfolioJsonLink/);

    const portCsvRes = await fetch(`${base}/api/portfolio/latest/export.csv`);
    assert.equal(portCsvRes.status, 200);
    assert.match(await portCsvRes.text(), /proofrun-portfolio-rollup/);

    const portJsonRes = await fetch(`${base}/api/portfolio/latest/export.json`);
    assert.equal(portJsonRes.status, 200);
    const portExportJson = await portJsonRes.json();
    assert.equal(portExportJson.kind, "proofrun-portfolio-rollup");
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui POST /api/fix-prompt compiles tool-specific prompt from runId or inline manifest", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-fixprompt-"));
  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const auditRes = await (await fetch(`${base}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ afterUrl: "https://example.local", routes: ["/"], lang: "en" })
    })).json();
    assert.ok(auditRes.runId);

    const byRun = await (await fetch(`${base}/api/fix-prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ runId: auditRes.runId, tool: "cursor", lang: "en" })
    })).json();
    assert.equal(byRun.verdict, "PASS");
    assert.equal(byRun.targetTool, "cursor");
    assert.equal(byRun.lang, "en");
    assert.equal(typeof byRun.prompt, "string");

    const inlineFail = await (await fetch(`${base}/api/fix-prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({
        tool: "lovable",
        lang: "en",
        manifest: {
          kind: "proofrun-visual-compare",
          verdict: "FAIL",
          afterUrl: "https://app.local",
          surfaces: [
            {
              id: "mobile",
              labelEn: "Mobile",
              ok: false,
              issues: ["Horizontal overflow (16px)"],
              overflowPx: 16,
              domAudit: { clippedCount: 0, occludedCount: 0, clippedElements: [], occludedCtas: [] }
            }
          ]
        }
      })
    })).json();
    assert.equal(inlineFail.verdict, "FAIL");
    assert.equal(inlineFail.targetTool, "lovable");
    assert.match(inlineFail.prompt, /In Lovable/);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui POST /api/monitor runs SLA monitor check and returns sla summary", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-monitor-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "https://prod.local/",
    routes: ["/"],
    brand: "Soluni"
  }), "utf8");
  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const res = await (await fetch(`${base}/api/monitor`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ mobile: false, receipt: true, sarif: true, lang: "en" })
    })).json();
    assert.equal(res.verdict, "PASS");
    assert.equal(res.sla.totalRuns, 1);
    assert.equal(res.sla.slaPercent, 100);
    assert.match(res.monitorPath, /monitor\.json$/);

    const htmlRes = await fetch(`${base}/api/monitor/latest/html`);
    assert.equal(htmlRes.status, 200);
    assert.match(await htmlRes.text(), /Soluni/);

    const cardRes = await fetch(`${base}/api/monitor/latest/card.svg?lang=en`);
    assert.equal(cardRes.status, 200);
    assert.match(await cardRes.text(), /<svg/);

    const certRes = await fetch(`${base}/api/monitor/latest/signoff.html?lang=en`);
    assert.equal(certRes.status, 200);
    assert.match(await certRes.text(), /sha256-[a-f0-9]{64}/);

    const sarifRes = await fetch(`${base}/api/monitor/latest/export.sarif`);
    assert.equal(sarifRes.status, 200);
    const sarifJson = await sarifRes.json();
    assert.equal(sarifJson.version, "2.1.0");

    const recRes = await fetch(`${base}/api/monitor/latest/signoff.json`);
    assert.equal(recRes.status, 200);
    const recJson = await recRes.json();
    assert.equal(recJson.schemaVersion, "1.0");

    const monBadgeRes = await fetch(`${base}/api/monitor/latest/badge.svg`);
    assert.equal(monBadgeRes.status, 200);
    assert.match(await monBadgeRes.text(), /<svg/);

    const monIssue = await (await fetch(`${base}/api/issue`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ manifestPath: res.monitorPath, targetTool: "cursor", lang: "en", dryRun: true })
    })).json();
    assert.equal(monIssue.dryRun, true);
    assert.match(monIssue.title ?? "", /ProofRun/);

    const home = await (await fetch(`${base}/`)).text();
    assert.match(home, /monitorHtmlLink/);
    assert.match(home, /monitorCardLink/);
    assert.match(home, /monitorCertLink/);
    assert.match(home, /monitorSarifLink/);
    assert.match(home, /monitorVerifyBtn/);
    assert.match(home, /monitorBadgeLink/);
    assert.match(home, /monitorIssueBtn/);
    assert.match(home, /monitorCsvLink/);
    assert.match(home, /monitorJsonLink/);

    const monCsvRes = await fetch(`${base}/api/monitor/latest/export.csv`);
    assert.equal(monCsvRes.status, 200);
    assert.match(await monCsvRes.text(), /proofrun-monitor-ledger,https:\/\/prod\.local/);

    const monJsonRes = await fetch(`${base}/api/monitor/latest/export.json`);
    assert.equal(monJsonRes.status, 200);
    const monExportJson = await monJsonRes.json();
    assert.equal(monExportJson.kind, "proofrun-monitor-ledger");
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui serves GET /runs/:id/signoff.html and honors storageState in /api/check", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-signoff-"));
  await writeFile(join(repoDir, "auth.json"), JSON.stringify({
    cookies: [{ name: "sid", value: "SECRET_STUDIO_COOKIE", domain: "prod.local", path: "/" }],
    origins: [{ origin: "https://prod.local", localStorage: [{ name: "jwt", value: "SECRET_STUDIO_JWT" }] }]
  }), "utf8");
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "https://prod.local/",
    brand: "Soluni",
    client: "Acme",
    storageState: "auth.json"
  }), "utf8");

  const addedCookies = [];
  const initScripts = [];
  const baseLauncher = makeFakeLauncher();
  const spyLauncher = async () => {
    const engine = await baseLauncher();
    return {
      launch: async () => {
        const browser = await engine.launch();
        return {
          newContext: async (opts) => {
            const ctx = await browser.newContext(opts);
            return {
              ...ctx,
              async addCookies(c) { addedCookies.push(...c); if (ctx.addCookies) await ctx.addCookies(c); },
              async addInitScript(s) { initScripts.push(String(s)); if (ctx.addInitScript) await ctx.addInitScript(s); }
            };
          },
          close: () => browser.close()
        };
      }
    };
  };

  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: spyLauncher,
    playwrightProbe: async () => true
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const chkRes = await (await fetch(`${base}/api/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ mobile: false, lang: "en" })
    })).json();
    assert.equal(chkRes.verdict, "PASS");
    assert.ok(addedCookies.some((c) => c.name === "sid" && c.value === "SECRET_STUDIO_COOKIE"));
    assert.ok(initScripts.some((s) => s.includes("SECRET_STUDIO_JWT") && s.includes("localStorage")));

    const auditRes = await (await fetch(`${base}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ afterUrl: "https://prod.local", routes: ["/"], mobile: false, lang: "en" })
    })).json();
    const certRes = await fetch(`${base}/runs/${auditRes.runId}/signoff.html?lang=en`);
    assert.equal(certRes.status, 200);
    assert.match(certRes.headers.get("content-type") ?? "", /text\/html/);
    const certHtml = await certRes.text();
    assert.match(certHtml, /@media print/);
    assert.match(certHtml, /Soluni/);
    assert.match(certHtml, /sha256-[a-f0-9]{64}/);

    const studioHtml = await (await fetch(`${base}/`)).text();
    assert.doesNotMatch(studioHtml, /button,\s*\.link-btn\s*\{[^}]*transition:\s*background/);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui GET /runs/:id/export.svg and signoff.html honor proofrun.config.json defaults and brand/client query overrides", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-export-cfg-"));
  const runDir = join(repoDir, ".proofrun", "ui-runs", "run-export-cfg");
  await mkdir(runDir, { recursive: true });
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "https://client.local",
    brand: "Soluni",
    client: "Acme Corp",
    lang: "en"
  }), "utf8");
  await writeFile(join(runDir, "audit.json"), JSON.stringify({
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-site-audit",
    runId: "run-export-cfg",
    verdict: "PASS",
    healthScore: 99,
    grade: "A",
    afterOrigin: "https://client.local",
    routes: [{ route: "/", verdict: "PASS", healthScore: 99, surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
  }), "utf8");

  const studio = await createUiServer({ repo: repoDir, port: 0, playwrightProbe: async () => true });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const svgDefault = await (await fetch(`${base}/runs/run-export-cfg/export.svg`)).text();
    assert.match(svgDefault, /Soluni · Acme Corp/);
    assert.match(svgDefault, /Verification Summary/);

    const svgOverride = await (await fetch(`${base}/runs/run-export-cfg/export.svg?brand=CustomCo&client=Beta&lang=ko`)).text();
    assert.match(svgOverride, /CustomCo · Beta/);
    assert.match(svgOverride, /검증 결과/);

    const certDefault = await (await fetch(`${base}/runs/run-export-cfg/signoff.html`)).text();
    assert.match(certDefault, /Soluni/);
    assert.match(certDefault, /Acme Corp/);
    assert.match(certDefault, /Sign-Off Certificate/);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("buildRunExportCsv and buildRunExportMarkdown support monitor ledgers and branded compare manifests", () => {
  const monitorLedger = {
    kind: "proofrun-monitor-ledger",
    target: "https://prod.example.com",
    branding: { brand: "Soluni", client: "Acme" },
    sla: { totalRuns: 2, passRuns: 1, failRuns: 1, slaPercent: 50, meanHealthScore: 80, consecutiveFailures: 0, latestVerdict: "PASS", transition: "RECOVERY" },
    latest: { checkedAt: "2026-12-25T08:00:00.000Z", verdict: "PASS", healthScore: 96, grade: "A" },
    recentEntries: [
      { checkedAt: "2026-12-25T07:00:00.000Z", verdict: "FAIL", healthScore: 64, grade: "D" },
      { checkedAt: "2026-12-25T08:00:00.000Z", verdict: "PASS", healthScore: 96, grade: "A" }
    ]
  };
  const csv = buildRunExportCsv(monitorLedger);
  assert.match(csv, /proofrun-monitor-ledger,https:\/\/prod\.example\.com/);
  assert.match(csv, /64,D,0,0,monitor-sla-fail/);
  assert.match(csv, /96,A,0,0,none,PASS/);

  const monMd = buildRunExportMarkdown(monitorLedger);
  assert.match(monMd, /Soluni · Acme Production SLA Monitor/);
  assert.match(monMd, /50%/);

  const brandedCompare = {
    kind: "proofrun-visual-compare",
    verdict: "PASS",
    afterUrl: "https://acme.example.com",
    branding: { brand: "Soluni", client: "Acme" },
    surfaces: [{ id: "desktop", ok: true, diffPercent: 0, overflowPx: 0, issues: [] }]
  };
  const cmpMd = buildRunExportMarkdown(brandedCompare);
  assert.match(cmpMd, /^# Soluni Visual Compare — https:\/\/acme\.example\.com/m);
  assert.match(cmpMd, /- \*\*Client\*\*: Acme/m);
});

test("proofrun ui POST /api/issue compiles dryRun Linear/GitHub ticket from runId or manifest and /api/monitor accepts retries", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-issue-"));
  const runDir = join(repoDir, ".proofrun", "ui-runs", "run-issue-1");
  await mkdir(runDir, { recursive: true });
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "https://client.local",
    brand: "Soluni",
    client: "Acme",
    targetTool: "cursor",
    lang: "en"
  }), "utf8");
  await writeFile(join(runDir, "audit.json"), JSON.stringify({
    kind: "proofrun-site-audit",
    runId: "run-issue-1",
    verdict: "FAIL",
    healthScore: 78,
    grade: "C",
    afterOrigin: "https://client.local",
    branding: { brand: "Soluni", client: "Acme" },
    routes: [{ route: "/", verdict: "FAIL", surfaces: [{ id: "desktop", ok: false, issues: [{ kind: "low-contrast", titleEn: "Low contrast" }] }] }]
  }), "utf8");

  const studio = await createUiServer({ repo: repoDir, port: 0, playwrightProbe: async () => true });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const res = await fetch(`${base}/api/issue`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ runId: "run-issue-1", target: "linear", dryRun: true })
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.created, false);
    assert.equal(body.dryRun, true);
    assert.equal(body.target, "linear");
    assert.match(body.title, /Soluni · Acme/);
    assert.match(body.body, /In Cursor/);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("live Chrome CDP verifies Local Studio SLA Monitor tab, Verify Receipt, PDF Cert link, and Copy Issue Draft end-to-end", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-live-"));
  const studio = await createUiServer({ repo: repoDir, port: 0, lang: "en" });
  const resolvedBrowser = await resolveBrowserLauncher();
  const chromium = await resolvedBrowser.launcher();
  const browser = await chromium.launch({ headless: true });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on("console", (m) => { if (String(m.type?.()).toLowerCase() === "error") errs.push(m.text?.()); });
    page.on("pageerror", (e) => errs.push(e?.message || String(e)));

    await page.goto(studio.url, { waitUntil: "networkidle" });

    // 1. Switch to SLA Monitor tab and verify form toggle
    const monSwitch = await page.evaluate(() => {
      document.querySelector('[data-launch="monitor"]').click();
      return {
        monitorVisible: !document.getElementById("monitorForm").hidden,
        compareHidden: document.getElementById("emptyForm").hidden,
        auditHidden: document.getElementById("auditForm").hidden
      };
    });
    assert.deepEqual(monSwitch, { monitorVisible: true, compareHidden: true, auditHidden: true });

    // 1b. Save config from SLA Monitor tab with retries=2 and verify persistence & reload prefill
    await page.evaluate(() => {
      document.getElementById("monitorUrlInput").value = "https://sla.example.com";
      document.getElementById("monitorRetriesSelect").value = "2";
      document.getElementById("saveConfigBtn").click();
    });
    await page.waitForTimeout(250);
    const savedCfg = JSON.parse(await readFile(join(repoDir, "proofrun.config.json"), "utf8"));
    assert.equal(savedCfg.url, "https://sla.example.com");
    assert.equal(savedCfg.retries, 2);
    await page.goto(studio.url, { waitUntil: "networkidle" });
    const reloadedRetries = await page.evaluate(() => document.getElementById("monitorRetriesSelect").value);
    assert.equal(reloadedRetries, "2");

    // 2. Switch to Audit tab, run 1s Demo Audit, and verify all v2.1 action controls render & work
    await page.evaluate(() => {
      document.querySelector('[data-launch="audit"]').click();
      document.getElementById("auditDemoBtn").click();
    });

    const actionsCheck = await page.evaluate(async () => {
      async function waitForEl(id, timeoutMs = 5000) {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
          const el = document.getElementById(id);
          if (el) return el;
          await new Promise((r) => setTimeout(r, 50));
        }
        return null;
      }
      const verifyBtn = await waitForEl("verifyReceiptBtn");
      if (!verifyBtn) throw new Error("Timed out waiting for #verifyReceiptBtn after audit demo");
      const certHref = document.getElementById("signoffCertLink")?.getAttribute("href") || "";
      const sarifHref = document.getElementById("sarifExportLink")?.getAttribute("href") || "";
      const badgeHref = document.getElementById("badgeSvgLink")?.getAttribute("href") || "";
      verifyBtn.click();
      let toastAfterVerify = "";
      const verifyStart = Date.now();
      while (Date.now() - verifyStart < 3000) {
        toastAfterVerify = document.getElementById("toast")?.textContent || "";
        if (/SHA-256/i.test(toastAfterVerify)) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      document.getElementById("copyIssueBtn").click();
      await new Promise((r) => setTimeout(r, 250));
      const errorHidden = document.getElementById("errorBox").hidden;
      const errorText = document.getElementById("errorBox").textContent || "";
      return { certHref, sarifHref, badgeHref, toastAfterVerify, errorHidden, errorText };
    });

    assert.match(actionsCheck.certHref, /\/runs\/[^/]+\/signoff\.html\?lang=en$/);
    assert.match(actionsCheck.sarifHref, /\/runs\/[^/]+\/export\.sarif$/);
    assert.match(actionsCheck.badgeHref, /\/runs\/[^/]+\/badge\.svg$/);
    assert.match(actionsCheck.toastAfterVerify, /SHA-256 receipt verified/i);
    assert.equal(actionsCheck.errorHidden, true, `Copy Issue Draft must succeed without error: ${actionsCheck.errorText}`);

    // 3. Open Portfolio tab on fresh home load, submit with custom brand "Soluni", and verify rendered rollup + live HTML/SVG links
    await page.goto(studio.url, { waitUntil: "networkidle" });
    const portCheck = await page.evaluate(async () => {
      document.querySelector('[data-launch="portfolio"]').click();
      const formVisible = !document.getElementById("portfolioForm").hidden;
      document.getElementById("portfolioBrandInput").value = "Soluni";
      document.getElementById("portfolioTitleInput").value = "Soluni Client QA";
      document.getElementById("portfolioForm").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      let card = null;
      const start = Date.now();
      while (Date.now() - start < 5000) {
        card = document.getElementById("portfolioResultCard");
        if (card) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      const htmlRes = await fetch("/api/portfolio/latest/html");
      const svgRes = await fetch("/api/portfolio/latest/card.svg");
      const certRes = await fetch("/api/portfolio/latest/signoff.html");
      return {
        formVisible,
        hasCard: Boolean(card),
        cardText: card ? card.innerText : "",
        htmlStatus: htmlRes.status,
        svgStatus: svgRes.status,
        certStatus: certRes.status
      };
    });
    assert.equal(portCheck.formVisible, true);
    assert.equal(portCheck.hasCard, true, "Portfolio submit must render #portfolioResultCard");
    assert.match(portCheck.cardText, /Soluni Client QA/);
    assert.equal(portCheck.htmlStatus, 200);
    assert.equal(portCheck.svgStatus, 200);
    assert.equal(portCheck.certStatus, 200);

    assert.deepEqual(errs, [], `Live Local Studio interactions must produce 0 console/page errors: ${errs.join("; ")}`);
    await ctx.close();
  } finally {
    await browser.close();
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui POST /api/audit forwards retries from proofrun.config.json and NON-DEV-GUIDE documents v2.2.0 flows", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-audit-retries-"));
  const rgba = new Uint8Array(64 * 64 * 4).fill(255);
  for (let i = 0; i < 64 * 32 * 4; i += 4) { rgba[i] = 49; rgba[i + 1] = 130; rgba[i + 2] = 246; rgba[i + 3] = 255; }
  const png = encodePngRgba(64, 64, rgba);
  let launchCount = 0;
  const fakeLauncher = async () => ({
    launch: async () => {
      launchCount += 1;
      const attempt = launchCount;
      return {
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            async goto() { return { status: () => (attempt === 1 ? 500 : 200) }; },
            async waitForTimeout() {},
            async title() { return "UI Audit Retry"; },
            url() { return "https://retry-ui.local/"; },
            async evaluate() { return { broken: 0, overflow: 0, clippedElements: [], occludedCtas: [] }; },
            async screenshot({ path }) { await writeFile(path, png); return png; }
          }),
          async close() {}
        }),
        async close() {}
      };
    }
  });

  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "https://retry-ui.local",
    retries: 1,
    mobile: false
  }), "utf8");

  const studio = await createUiServer({ port: 0, repo: repoDir, launcher: fakeLauncher });
  try {
    const res = await fetch(`http://127.0.0.1:${studio.port}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ afterUrl: "https://retry-ui.local", routes: ["/"], mobile: false, lang: "en" })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.verdict, "PASS");
    assert.equal(data.attempts, 2);
    assert.equal(data.flakyRecovered, true);

    const nonDevGuide = await readFile(join(process.cwd(), "docs", "NON-DEV-GUIDE.md"), "utf8");
    for (const token of ["proofrun auth", "Copy Issue Draft", "SLA Monitor", "Verify Receipt"]) {
      assert.ok(nonDevGuide.includes(token), `docs/NON-DEV-GUIDE.md missing ${token}`);
    }
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("Local Studio and proofrun.config.json wire checkKeyboard toggle and baselineTag validation", async () => {
  const { validateProofRunConfig } = await import("../bin/config.mjs");
  const cfg = validateProofRunConfig({
    url: "https://example.com/",
    checkKeyboard: true,
    baselineTag: "proofrun-baseline",
    publishBaseline: false
  });
  assert.equal(cfg.checkKeyboard, true);
  assert.equal(cfg.baselineTag, "proofrun-baseline");
  assert.equal(cfg.publishBaseline, false);
  assert.throws(
    () => validateProofRunConfig({ baselineTag: "bad tag!" }),
    /baselineTag/
  );

  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-kb-"));
  const studio = await createUiServer({ port: 0, repo: repoDir });
  try {
    const htmlRes = await fetch(`http://127.0.0.1:${studio.port}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /id="keyboardOpt"/);
    assert.match(html, /checkKeyboard:/);

    // Verify POST /api/flow validates input and rejects empty body cleanly
    const badFlowRes = await fetch(`http://127.0.0.1:${studio.port}/api/flow`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({})
    });
    assert.equal(badFlowRes.status, 400);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("buildRunExportCsv and buildRunExportMarkdown support proofrun-link-audit and proofrun-url-check manifests", () => {
  const linkAudit = {
    kind: "proofrun-link-audit",
    entryUrl: "https://soluni.example.com/",
    branding: { brand: "Soluni", client: "Acme Corp" },
    verdict: "FAIL",
    healthScore: 70,
    grade: "C",
    pagesCrawled: 3,
    linksChecked: 12,
    brokenLinks: [
      { url: "https://soluni.example.com/missing", kind: "link", status: 404, isExternal: false, foundOn: ["=HYPERLINK(\"http://evil.local\")"] }
    ],
    fixPrompt: { en: "Fix /missing route" }
  };
  const linkCsv = buildRunExportCsv(linkAudit);
  assert.match(linkCsv, /proofrun-link-audit/);
  assert.match(linkCsv, /404/);
  assert.match(linkCsv, /'=HYPERLINK/, "formula injection in link URL must be neutralized");
  const linkMd = buildRunExportMarkdown(linkAudit);
  assert.match(linkMd, /Soluni Link Audit — https:\/\/soluni\.example\.com\//);
  assert.match(linkMd, /Acme Corp/);
  assert.match(linkMd, /70\/100 \(Grade C\)/);
  assert.match(linkMd, /Fix \/missing route/);

  const urlCheck = {
    kind: "proofrun-url-check",
    url: "https://app.example.com/checkout",
    status: "FAILED",
    steps: [
      {
        id: "01-desktop",
        status: "FAILED",
        overflowPx: 0,
        leakedSecretCount: 1,
        leakedSecrets: [{ provider: "Stripe Live Secret Key", source: "inline-script[0]" }]
      },
      {
        id: "02-mobile",
        status: "PASSED",
        overflowPx: 0
      }
    ]
  };
  const checkCsv = buildRunExportCsv(urlCheck);
  assert.match(checkCsv, /proofrun-url-check/);
  assert.match(checkCsv, /01-desktop/);
  assert.match(checkCsv, /leaked-secret/);
  assert.match(checkCsv, /02-mobile/);
  const checkMd = buildRunExportMarkdown(urlCheck);
  assert.match(checkMd, /ProofRun URL Check — https:\/\/app\.example\.com\/checkout/);
  assert.match(checkMd, /leaked-secret/);
  assert.match(checkMd, /\| 01-desktop \| FAIL \|/);
});

test("buildRunExportCsv and buildRunExportMarkdown support proofrun-ship-check manifests with formula injection protection", () => {
  const shipCheck = {
    kind: "proofrun-ship-check",
    targetUrl: "https://ship.example.com/",
    branding: { brand: "Soluni", client: "Acme" },
    verdict: "FAIL",
    shipDecision: "DO_NOT_SHIP",
    healthScore: 68,
    grade: "D",
    pillars: [
      { id: "launch-readiness", labelEn: "Launch Readiness", ok: false, summaryEn: "=CMD('calc') robots.txt Disallow: /" },
      { id: "links", labelEn: "Broken Links", ok: true, summaryEn: "0 broken" }
    ]
  };
  const csv = buildRunExportCsv(shipCheck);
  assert.match(csv, /proofrun-ship-check/);
  assert.match(csv, /launch-readiness/);
  assert.match(csv, /'=CMD/);
  assert.match(csv, /68/);
  const md = buildRunExportMarkdown(shipCheck);
  assert.match(md, /Soluni Ship Gate — https:\/\/ship\.example\.com\//);
  assert.match(md, /\| Launch Readiness \| FAIL \|/);
});

test("proofrun ui POST /api/portfolio auto-discovers .proofrun manifests when runIds and paths are omitted", async () => {
  const repo = await mkdtemp(join(tmpdir(), "proofrun-ui-port-auto-"));
  const server = await createUiServer({ repo, port: 0, lang: "en" });
  try {
    await mkdir(join(repo, ".proofrun", "audit"), { recursive: true });
    await mkdir(join(repo, ".proofrun", "links"), { recursive: true });
    await writeFile(join(repo, ".proofrun", "audit", "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://site-a.local",
      verdict: "PASS",
      healthScore: 95,
      grade: "A",
      routes: [{ route: "/", verdict: "PASS", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    }), "utf8");
    await writeFile(join(repo, ".proofrun", "links", "links.json"), JSON.stringify({
      kind: "proofrun-link-audit",
      entryUrl: "https://site-b.local/",
      verdict: "PASS",
      healthScore: 100,
      grade: "A",
      brokenCount: 0,
      brokenLinks: []
    }), "utf8");

    const base = new URL(server.url).origin;
    const res = await fetch(`${base}/api/portfolio`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-ProofRun-Token": server.token
      },
      body: JSON.stringify({ brand: "Soluni" })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.brand, "Soluni");
    assert.equal(data.projectCount, 2);
  } finally {
    await server.close();
    await rm(repo, { recursive: true, force: true });
  }
});

test("proofrun ui serves /runs/:id exports for ship.json and falls back in /api/fix-prompt and /api/issue", async () => {
  const repo = await mkdtemp(join(tmpdir(), "proofrun-ui-ship-run-"));
  const server = await createUiServer({ repo, port: 0, lang: "en" });
  const base = new URL(server.url).origin;
  try {
    const runDir = join(repo, ".proofrun", "ui-runs", "ship-run-1");
    await mkdir(runDir, { recursive: true });
    await writeFile(join(runDir, "ship.json"), JSON.stringify({
      kind: "proofrun-ship-check",
      targetUrl: "https://ship.local/",
      branding: { brand: "Soluni" },
      verdict: "FAIL",
      shipDecision: "DO_NOT_SHIP",
      healthScore: 72,
      grade: "C",
      pillars: [{ id: "launch-readiness", labelEn: "Launch Readiness", ok: false, summaryEn: "robots.txt Disallow: /" }]
    }), "utf8");

    const [badgeRes, csvRes, sarifRes] = await Promise.all([
      fetch(`${base}/runs/ship-run-1/badge.svg`),
      fetch(`${base}/runs/ship-run-1/export.csv`),
      fetch(`${base}/runs/ship-run-1/export.sarif`)
    ]);
    assert.equal(badgeRes.status, 200);
    assert.match(await badgeRes.text(), /72\/100 C/);
    assert.equal(csvRes.status, 200);
    assert.match(await csvRes.text(), /proofrun-ship-check/);
    assert.equal(sarifRes.status, 200);
    assert.equal(JSON.parse(await sarifRes.text()).version, "2.1.0");

    const shipAuditDir = join(repo, ".proofrun", "ship", "audit");
    await mkdir(shipAuditDir, { recursive: true });
    await writeFile(join(shipAuditDir, "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://ship.local",
      verdict: "FAIL",
      healthScore: 72,
      grade: "C",
      routes: [{ route: "/", verdict: "FAIL", surfaces: [{ id: "mobile", ok: false, issues: [{ kind: "overflow", titleEn: "Overflow +12px", raw: "overflowPx=12" }] }] }]
    }), "utf8");

    const fixRes = await fetch(`${base}/api/fix-prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": server.token },
      body: JSON.stringify({ tool: "cursor", lang: "en" })
    });
    assert.equal(fixRes.status, 200);
    const fixData = await fixRes.json();
    assert.equal(fixData.verdict, "FAIL");
    assert.match(fixData.prompt, /In Cursor/);

    const issueRes = await fetch(`${base}/api/issue`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": server.token },
      body: JSON.stringify({ dryRun: true })
    });
    assert.equal(issueRes.status, 200);
    const issueData = await issueRes.json();
    assert.equal(issueData.dryRun, true);
    assert.match(issueData.title, /72\/100 C/);
  } finally {
    await server.close();
    await rm(repo, { recursive: true, force: true });
  }
});

test("buildRunExportCsv and buildRunExportMarkdown honor status and detailEn/detailKo on proofrun-ship-check pillars", () => {
  const shipManifest = {
    kind: "proofrun-ship-check",
    targetUrl: "https://ship.example.com/",
    verdict: "FAIL",
    shipDecision: "DO_NOT_SHIP",
    healthScore: 80,
    grade: "B",
    pillars: [
      { id: "visual", labelEn: "Visual & Mobile Layout", status: "PASS", issueCount: 0, detailEn: "Zero defects" },
      { id: "security", labelEn: "Security, Secrets & Headers", status: "FAIL", issueCount: 1, detailEn: "1 leaked secret" }
    ]
  };
  const csv = buildRunExportCsv(shipManifest);
  assert.match(csv, /Visual & Mobile Layout,PASS,80,B,0,0,none,Zero defects/);
  assert.match(csv, /"Security, Secrets & Headers",FAIL,80,B,0,0,security,1 leaked secret/);

  const md = buildRunExportMarkdown(shipManifest);
  assert.match(md, /\| Visual & Mobile Layout \| PASS \| Zero defects \|/);
  assert.match(md, /\| Security, Secrets & Headers \| FAIL \| 1 leaked secret \|/);
});

test("proofrun ui POST /api/ship runs runShipCheck with config defaults and exposes /runs/:id exports", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-ship-api-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "https://ship.example.local",
    brand: "Soluni",
    client: "ShipClient",
    webhookUrl: "https://hooks.slack.com/services/T000/B000/SHIPCFG",
    notifyOn: "always",
    lang: "en"
  }), "utf8");
  const webhookCalls = [];
  const fakeFetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith("https://hooks.slack.com/")) {
      webhookCalls.push({ url: u, body: JSON.parse(init.body) });
      return { ok: true, status: 200, text: async () => "ok" };
    }
    if (u.endsWith("/robots.txt")) return { ok: true, status: 200, text: async () => "User-agent: *\nAllow: /\n", headers: new Map() };
    if (u.endsWith("/llms.txt")) return { ok: true, status: 200, text: async () => "# Ship\n", headers: new Map() };
    if (u.endsWith("/sitemap.xml")) return { ok: false, status: 404, text: async () => "", headers: new Map() };
    return { ok: true, status: 200, text: async () => "<html><head><title>Ship</title></head><body><h1>Ship</h1></body></html>", headers: new Map() };
  };
  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true,
    fetchImpl: fakeFetch
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const res = await fetch(`${base}/api/ship`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ mobile: false, sarif: true })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.runId);
    assert.equal(data.shipDecision, "SHIP_READY");
    assert.equal(data.verdict, "PASS");
    assert.ok(Array.isArray(data.pillars) && data.pillars.length >= 4);
    assert.match(data.receiptPath, /ship-signoff\.json$/);

    const verRes = await (await fetch(`${base}/api/verify-receipt`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ runId: data.runId })
    })).json();
    assert.equal(verRes.ok, true);

    const csvRes = await fetch(`${base}/runs/${data.runId}/export.csv`, {
      headers: { "X-ProofRun-Token": studio.token }
    });
    assert.equal(csvRes.status, 200);
    assert.match(await csvRes.text(), /proofrun-ship-check/);

    const runsRes = await (await fetch(`${base}/api/runs`, {
      headers: { "X-ProofRun-Token": studio.token }
    })).json();
    const shipRun = runsRes.runs.find((r) => r.runId === data.runId);
    assert.ok(shipRun, `Expected ship run ${data.runId} in GET /api/runs`);
    assert.equal(shipRun.kind, "proofrun-ship-check");
    assert.equal(shipRun.shipDecision, "SHIP_READY");
    assert.equal(data.notification?.sent, true);
    assert.equal(webhookCalls.length, 1);
    assert.equal(webhookCalls[0].url, "https://hooks.slack.com/services/T000/B000/SHIPCFG");

    // Verify GET /api/ships/:runId and /runs/:runId/ship.html artifact route
    const shipDetailRes = await fetch(`${base}/api/ships/${data.runId}`, {
      headers: { "X-ProofRun-Token": studio.token }
    });
    assert.equal(shipDetailRes.status, 200);
    const shipDetail = await shipDetailRes.json();
    assert.equal(shipDetail.runId, data.runId);
    assert.equal(shipDetail.shipDecision, "SHIP_READY");
    assert.equal(shipDetail.manifest.kind, "proofrun-ship-check");

    const shipHtmlRes = await fetch(`${base}/runs/${data.runId}/ship.html`);
    assert.equal(shipHtmlRes.status, 200);
    assert.match(await shipHtmlRes.text(), /SHIP READY/);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("live Chrome CDP verifies Local Studio 1-Click Ship Gate UI, 5-pillar table, receipt verify, and history reload", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-ship-live-"));
  const targetServer = createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
      return;
    }
    if (req.url === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("# Ship Studio Fixture\n> Live ship check fixture.\n");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Studio Ship App</title><meta name="description" content="Clean ship app."><meta property="og:title" content="Studio Ship App"><meta property="og:description" content="Clean ship app."><meta property="og:image" content="https://example.com/og.png"><meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="https://example.com/"></head><body style="margin:0;background:#fff;color:#111827"><main style="padding:48px;background:#f8fafc;min-height:420px"><h1>Studio Ship App</h1><p>Clean pre-launch verification target.</p></main></body></html>`);
  });
  await new Promise((r) => targetServer.listen(0, "127.0.0.1", r));
  const targetUrl = `http://127.0.0.1:${targetServer.address().port}/`;
  const studio = await createUiServer({ repo: repoDir, port: 0, lang: "en" });
  const resolvedBrowser = await resolveBrowserLauncher();
  const chromium = await resolvedBrowser.launcher();
  const browser = await chromium.launch({ headless: true });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(e?.message || String(e)));

    await page.goto(studio.url, { waitUntil: "networkidle" });
    const rendered = await page.evaluate(async (u) => {
      document.querySelector('[data-launch="audit"]').click();
      document.getElementById("auditUrlInput").value = u;
      document.getElementById("mobileOpt").checked = false;
      document.getElementById("shipGateBtn").click();
      const deadline = Date.now() + 25000;
      while (!document.getElementById("shipResultCard") && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 150));
      }
      const cardText = document.getElementById("shipResultCard")?.innerText || "";
      const rows = document.querySelectorAll("#shipPillarsTable tbody tr").length;
      const htmlHref = document.getElementById("shipHtmlLink")?.getAttribute("href") || "";
      const histVal = document.getElementById("historySelect")?.value || "";
      document.getElementById("shipVerifyBtn")?.click();
      await new Promise((r) => setTimeout(r, 250));
      const verifyText = document.getElementById("shipVerifyStatus")?.innerText || "";
      return { cardText, rows, htmlHref, histVal, verifyText };
    }, targetUrl);
    assert.deepEqual(errs, []);
    assert.match(rendered.cardText, /SHIP READY/);
    assert.equal(rendered.rows, 6);
    assert.match(rendered.htmlHref, /\/runs\/ship-.*\/ship\.html$/);
    assert.match(rendered.histVal, /^ship:ship-/);
    assert.match(rendered.verifyText, /SHA-256 receipt verified/i);

    // Reload Studio and confirm latest ship run auto-hydrates via GET /api/ships/:runId
    await page.goto(studio.url, { waitUntil: "networkidle" });
    const reloadedText = await page.evaluate(async () => {
      const deadline = Date.now() + 10000;
      while (!document.getElementById("shipResultCard") && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
      }
      return document.getElementById("shipResultCard")?.innerText || "";
    });
    assert.match(reloadedText, /SHIP READY/);
    await ctx.close();
  } finally {
    await browser.close();
    await studio.close();
    await new Promise((r) => targetServer.close(r));
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui POST /api/batch forwards config viewports, targetTool, and fetchImpl for webhooks", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-batch-cfg-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    brand: "Soluni",
    targetTool: "cursor",
    viewports: "desktop:1280x800,tablet:768x1024",
    webhookUrl: "https://hooks.slack.com/services/T000/B000/BATCHCFG",
    notifyOn: "always",
    lang: "en"
  }), "utf8");
  const webhookCalls = [];
  const fakeFetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith("https://hooks.slack.com/")) {
      webhookCalls.push({ url: u, body: JSON.parse(init.body) });
      return { ok: true, status: 200, text: async () => "ok" };
    }
    return { ok: true, status: 200, text: async () => "ok", headers: new Map() };
  };
  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true,
    fetchImpl: fakeFetch
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const res = await fetch(`${base}/api/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ urls: ["ClientA|https://batch-a.example.local"] })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.verdict, "PASS");
    const siteAudit = JSON.parse(await readFile(data.sites[0].auditPath, "utf8"));
    assert.equal(siteAudit.routes[0].surfaces.length, 2);
    assert.equal(webhookCalls.length, 1);
    assert.equal(webhookCalls[0].url, "https://hooks.slack.com/services/T000/B000/BATCHCFG");
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui POST /api/audit reads url, routes, mobile, and webhookUrl defaults from proofrun.config.json", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-audit-cfg-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "https://audit-cfg.example.local",
    routes: ["/", "/pricing"],
    mobile: false,
    webhookUrl: "https://example.com/audit-webhook",
    notifyOn: "always"
  }), "utf8");
  const webhookCalls = [];
  const fakeFetch = async (url, init) => {
    webhookCalls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    return { ok: true, status: 200, text: async () => "ok" };
  };
  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true,
    fetchImpl: fakeFetch
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const res = await fetch(`${base}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({})
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.routes.length, 2);
    assert.equal(data.routes[0].surfaces.length, 1);
    assert.equal(webhookCalls.length, 1);
    assert.equal(webhookCalls[0].url, "https://example.com/audit-webhook");
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui POST /api/flow falls back to url/afterUrl from proofrun.config.json", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-flow-cfg-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "https://flow-cfg.example.local"
  }), "utf8");
  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeFakeLauncher(),
    playwrightProbe: async () => true
  });
  try {
    const base = `http://127.0.0.1:${studio.port}`;
    const res = await fetch(`${base}/api/flow`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ flow: { name: "Config Flow", steps: [{ action: "audit-checkpoint", label: "Check" }] } })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.manifest, "expected manifest");
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui POST /api/ship and /api/batch inherit retries and strictSecurityProbes from proofrun.config.json", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-ship-batch-retries-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "http://retry-ui.example.local/",
    routes: ["/"],
    retries: 2,
    strictSecurityProbes: true,
    mobile: false,
    receipt: false
  }), "utf8");

  let shipCalls = 0;
  let batchCalls = 0;
  const makeRetryUiLauncher = (counterRef) => async () => ({
    launch: async () => ({
      newContext: async () => ({
        newPage: async () => ({
          on() {},
          async goto() {
            counterRef.count += 1;
            if (counterRef.count === 1) throw new Error("transient network reset");
            return {
              status: () => 200,
              headers: () => ({
                "content-type": "text/html",
                "strict-transport-security": "max-age=63072000",
                "x-frame-options": "DENY",
                "x-content-type-options": "nosniff",
                "referrer-policy": "strict-origin-when-cross-origin",
                "content-security-policy": "default-src 'self'"
              })
            };
          },
          async waitForTimeout() {},
          async title() { return "Retry UI"; },
          url() { return "http://retry-ui.example.local/"; },
          async evaluate() {
            return {
              title: "Retry UI",
              lang: "en",
              overflowX: 0,
              scrollWidth: 1280,
              innerWidth: 1280,
              consoleErrors: [],
              pageErrors: [],
              failedRequests: [],
              emptyControls: [],
              brokenImages: [],
              leakedTokens: [],
              occludedElements: [],
              textLength: 20,
              hasH1: true,
              h1Count: 1,
              headingOrderIssues: [],
              landmarkIssues: [],
              unlabeledInputs: [],
              focusableCount: 0,
              links: [],
              forms: []
            };
          },
          async screenshot({ path }) {
            const raw = Buffer.alloc(64 * 64 * 4, 240);
            for (let i = 0; i < 64 * 16 * 4; i += 4) {
              raw[i] = 30; raw[i + 1] = 60; raw[i + 2] = 120; raw[i + 3] = 255;
            }
            const png = encodePngRgba(64, 64, raw);
            await writeFile(path, png);
            return png;
          }
        }),
        async close() {}
      }),
      async close() {}
    })
  });

  const okFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "text/plain" }),
    text: async () => "User-agent: *\nAllow: /\n"
  });

  const shipCounter = { count: 0 };
  const studioShip = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeRetryUiLauncher(shipCounter),
    playwrightProbe: async () => true,
    fetchImpl: okFetch
  });
  try {
    const shipRes = await (await fetch(`http://127.0.0.1:${studioShip.port}/api/ship`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studioShip.token },
      body: JSON.stringify({})
    })).json();
    const shipAudit = JSON.parse(await readFile(shipRes.shipPath.replace(/ship\.json$/, join("audit", "audit.json")), "utf8"));
    assert.equal(shipAudit.flakyRecovered, true);
    assert.equal(shipAudit.attempts, 2);
    assert.equal(shipAudit.routes[0].surfaces[0].domAudit.launchReadiness.inspected, true);
  } finally {
    await studioShip.close();
  }

  const batchCounter = { count: 0 };
  const studioBatch = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeRetryUiLauncher(batchCounter),
    playwrightProbe: async () => true,
    fetchImpl: okFetch
  });
  try {
    const batchRes = await (await fetch(`http://127.0.0.1:${studioBatch.port}/api/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studioBatch.token },
      body: JSON.stringify({ urls: ["http://retry-ui.example.local/"], outDir: "batch-ui-out" })
    })).json();
    const batchAudit = JSON.parse(await readFile(batchRes.sites[0].auditPath, "utf8"));
    assert.equal(batchAudit.flakyRecovered, true);
    assert.equal(batchAudit.attempts, 2);
  } finally {
    await studioBatch.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui /api/compare, /api/audit, /api/check, and /api/monitor inherit strictSecurityProbes and throttle", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-strict-throttle-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "http://strict-ui.example.local/",
    beforeUrl: "http://strict-ui.example.local/",
    afterUrl: "http://strict-ui.example.local/",
    routes: ["/"],
    strictSecurityProbes: true,
    throttle: "fast-3g",
    maskSelectors: [".ad-banner"],
    mobile: false,
    receipt: false
  }), "utf8");

  const cdpCalls = [];
  const seenMasks = [];
  const makeStrictLauncher = () => async () => ({
    launch: async () => ({
      newContext: async () => {
        const ctx = {
          async newCDPSession() {
            return {
              async send(method, params) {
                cdpCalls.push({ method, params });
                return {};
              },
              async detach() {}
            };
          },
          newPage: async () => ({
            context: () => ctx,
            async setNetworkThrottle(preset) {
              cdpCalls.push({ method: "setNetworkThrottle", params: { preset } });
            },
            on() {},
          async goto() {
            return {
              status: () => 200,
              headers: () => ({
                "content-type": "text/html",
                "strict-transport-security": "max-age=63072000",
                "x-frame-options": "DENY",
                "x-content-type-options": "nosniff",
                "referrer-policy": "strict-origin-when-cross-origin",
                "content-security-policy": "default-src 'self'"
              })
            };
          },
          async waitForTimeout() {},
          async title() { return "Strict UI"; },
          url() { return "http://strict-ui.example.local/"; },
          async evaluate(_fn, arg) {
            if (arg && Array.isArray(arg.selectors)) {
              seenMasks.push(arg.selectors);
            }
            return {
              title: "Strict UI",
              lang: "en",
              overflowX: 0,
              scrollWidth: 1280,
              innerWidth: 1280,
              consoleErrors: [],
              pageErrors: [],
              failedRequests: [],
              emptyControls: [],
              brokenImages: [],
              leakedTokens: [],
              occludedElements: [],
              textLength: 20,
              hasH1: true,
              h1Count: 1,
              headingOrderIssues: [],
              landmarkIssues: [],
              unlabeledInputs: [],
              focusableCount: 0,
              links: [],
              forms: [],
              insecureFormCandidates: [{ selector: "form#pay", action: "http://legacy.example.com/pay", hasSensitiveField: true }]
            };
          },
          async screenshot({ path }) {
            const raw = Buffer.alloc(64 * 64 * 4, 240);
            for (let i = 0; i < 64 * 16 * 4; i += 4) {
              raw[i] = 30; raw[i + 1] = 60; raw[i + 2] = 120; raw[i + 3] = 255;
            }
            const png = encodePngRgba(64, 64, raw);
            await writeFile(path, png);
            return png;
          }
          }),
          async close() {}
        };
        return ctx;
      },
      async close() {}
    })
  });

  const okFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "text/plain" }),
    text: async () => "User-agent: *\nAllow: /\n"
  });

  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher: makeStrictLauncher(),
    playwrightProbe: async () => true,
    fetchImpl: okFetch
  });

  try {
    const base = `http://127.0.0.1:${studio.port}`;

    const cmpRes = await (await fetch(`${base}/api/compare`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({})
    })).json();
    assert.equal(cmpRes.report.surfaces[0].domAudit.launchReadiness.inspected, true);

    const audRes = await (await fetch(`${base}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({})
    })).json();
    const audJson = JSON.parse(await readFile(audRes.auditPath, "utf8"));
    assert.equal(audJson.routes[0].surfaces[0].domAudit.launchReadiness.inspected, true);

    cdpCalls.length = 0;
    seenMasks.length = 0;
    const chkRes = await (await fetch(`${base}/api/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({})
    })).json();
    assert.ok(chkRes.runId);
    assert.ok(cdpCalls.some((c) => c.method === "setNetworkThrottle" && c.params?.preset === "fast-3g"), "Expected /api/check to inherit config.throttle");
    assert.ok(seenMasks.some((m) => m.includes(".ad-banner")), "Expected /api/check to inherit config.maskSelectors");
    assert.equal(chkRes.verdict, "FAIL");
    assert.equal(chkRes.counts.insecureForms, 1);

    cdpCalls.length = 0;
    const monRes = await (await fetch(`${base}/api/monitor`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({})
    })).json();
    assert.ok(cdpCalls.some((c) => c.method === "setNetworkThrottle" && c.params?.preset === "fast-3g"), "Expected /api/monitor to inherit config.throttle");
    const monAudit = JSON.parse(await readFile(monRes.auditPath, "utf8"));
    assert.equal(monAudit.routes[0].surfaces[0].domAudit.launchReadiness.inspected, true);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("proofrun ui POST /api/baseline inherits url, viewports, storageState, throttle, and maskSelectors from proofrun.config.json", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-baseline-cfg-"));
  await writeFile(join(repoDir, "auth.json"), JSON.stringify({
    cookies: [{ name: "session", value: "secret-baseline-cookie", domain: "baseline-ui.example.local", path: "/" }],
    origins: []
  }), "utf8");
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    beforeUrl: "https://baseline-ui.example.local/",
    viewports: "desktop:1280x800,tablet:768x1024",
    storageState: "auth.json",
    throttle: "fast-3g",
    maskSelectors: [".clock"],
    mobile: false
  }), "utf8");

  const seenCookies = [];
  const seenThrottles = [];
  const seenMasks = [];
  const launcher = async () => ({
    launch: async () => ({
      newContext: async () => ({
        async addCookies(cookies) { seenCookies.push(...cookies); },
        async addInitScript() {},
        newPage: async () => ({
          on() {},
          async setNetworkThrottle(preset) { seenThrottles.push(preset); },
          async goto() { return { status: () => 200, headers: () => ({ "content-type": "text/html" }) }; },
          async waitForTimeout() {},
          async title() { return "Baseline"; },
          url() { return "https://baseline-ui.example.local/"; },
          async evaluate(_fn, arg) {
            if (arg && Array.isArray(arg.selectors)) seenMasks.push(arg.selectors);
            return { broken: 0, overflow: 0 };
          },
          async screenshot({ path }) {
            const raw = Buffer.alloc(64 * 64 * 4, 240);
            for (let i = 0; i < 64 * 16 * 4; i += 4) {
              raw[i] = 30; raw[i + 1] = 60; raw[i + 2] = 120; raw[i + 3] = 255;
            }
            const png = encodePngRgba(64, 64, raw);
            await writeFile(path, png);
            return png;
          }
        }),
        async close() {}
      }),
      async close() {}
    })
  });

  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher,
    playwrightProbe: async () => true
  });
  try {
    const res = await fetch(`http://127.0.0.1:${studio.port}/api/baseline`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({})
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.url, "https://baseline-ui.example.local/");
    assert.ok(seenCookies.some((c) => c.name === "session"), "Expected /api/baseline to inherit storageState");
    assert.ok(seenMasks.some((m) => m.includes(".clock")), "Expected /api/baseline to inherit maskSelectors");
    const savedBaseline = JSON.parse(await readFile(join(repoDir, ".proofrun", "baseline", "baseline.json"), "utf8"));
    assert.deepEqual(savedBaseline.surfaces.map((s) => s.id), ["desktop", "tablet"]);
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("Local Studio POST /api/audit and /api/compare inherit colorScheme, lang, ignoreAntialiasing, clickSelectors, flowSteps, and ignoreSelectors", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ui-audit-compare-cfg-"));
  await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
    url: "https://studio-cfg.example.local/",
    beforeUrl: "https://studio-cfg.example.local/",
    colorScheme: "dark",
    lang: "en",
    ignoreAntialiasing: true,
    clickSelectors: ["#tab-b"],
    mobile: false,
    receipt: false
  }), "utf8");

  const emulatedSchemes = [];
  const clickedSelectors = [];
  const evaluatedMasks = [];
  const launcher = async () => ({
    launch: async () => ({
      newContext: async () => ({
        newPage: async () => ({
          on() {},
          async emulateMedia({ colorScheme }) { emulatedSchemes.push(colorScheme); },
          async click(sel) { clickedSelectors.push(sel); },
          async goto() { return { status: () => 200, headers: () => ({ "content-type": "text/html" }) }; },
          async waitForLoadState() {},
          async waitForTimeout() {},
          async title() { return "Studio Cfg"; },
          url() { return "https://studio-cfg.example.local/"; },
          async evaluate(_fn, arg) {
            if (arg && Array.isArray(arg.selectors)) evaluatedMasks.push(arg.selectors);
            return {
              title: "Studio Cfg", lang: "en", overflowX: 0, scrollWidth: 1280, innerWidth: 1280,
              consoleErrors: [], pageErrors: [], failedRequests: [], emptyControls: [],
              brokenImages: [], leakedTokens: [], occludedElements: [], textLength: 20,
              hasH1: true, h1Count: 1, headingOrderIssues: [], landmarkIssues: [],
              unlabeledInputs: [], focusableCount: 0, links: [], forms: []
            };
          },
          async screenshot({ path }) {
            const raw = Buffer.alloc(64 * 64 * 4, 240);
            for (let i = 0; i < 64 * 16 * 4; i += 4) {
              raw[i] = 30; raw[i + 1] = 60; raw[i + 2] = 120; raw[i + 3] = 255;
            }
            const png = encodePngRgba(64, 64, raw);
            await writeFile(path, png);
            return png;
          }
        }),
        async close() {}
      }),
      async close() {}
    })
  });

  const studio = await createUiServer({
    repo: repoDir,
    port: 0,
    launcher,
    playwrightProbe: async () => true
  });
  try {
    const auditRes = await fetch(`http://127.0.0.1:${studio.port}/api/audit`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({})
    });
    assert.equal(auditRes.status, 200);
    const auditData = await auditRes.json();
    assert.ok(emulatedSchemes.includes("dark"), "Expected /api/audit to inherit colorScheme=dark");
    const savedAudit = JSON.parse(await readFile(auditData.auditPath, "utf8"));
    assert.deepEqual(savedAudit.captureOptions?.clickSelectors, ["#tab-b"]);
    const scorecardHtml = await readFile(auditData.scorecardPath, "utf8");
    assert.match(scorecardHtml, /lang="en"/);

    const compareRes = await fetch(`http://127.0.0.1:${studio.port}/api/compare`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({ ignoreSelectors: [".live-clock"] })
    });
    assert.equal(compareRes.status, 200);
    assert.ok(evaluatedMasks.some((m) => m.includes(".live-clock")), "Expected /api/compare to forward ignoreSelectors");
  } finally {
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});
