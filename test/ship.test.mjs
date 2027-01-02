import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { buildShipPillars, renderShipReportHtml, runShipCheck } from "../bin/ship.mjs";
import { buildShipPillars as sdkBuildShipPillars, runShipCheck as sdkRunShipCheck } from "../bin/sdk.mjs";
import { findSystemBrowser, resolveBrowserLauncher } from "../bin/cdp.mjs";
import { MCP_TOOLS, callMcpTool } from "../bin/mcp.mjs";
import { verifySignOffReceipt } from "../bin/receipt.mjs";

const execFileAsync = promisify(execFile);

test("buildShipPillars classifies 5 pre-launch pillars and renders print-ready ship.html", () => {
  assert.equal(sdkBuildShipPillars, buildShipPillars);
  assert.equal(sdkRunShipCheck, runShipCheck);

  const built = buildShipPillars({
    targetUrl: "https://acme.example.com/",
    auditManifest: {
      routes: [{
        route: "/",
        surfaces: [{
          id: "desktop",
          domAudit: {
            socialPreview: { title: "Acme", description: "Fast app", image: "/rel.png", resolvedImage: null, imageStatus: "relative", host: "acme.example.com", ready: false },
            launchReadiness: { inspected: true, hasRobotsTxt: true, blocksAllCrawlers: true, hasSitemapDirective: false, hasLlmsTxt: true },
            securityHeaders: { inspected: true, grade: "B" }
          },
          issues: [
            { kind: "low-contrast", raw: "low-contrast" },
            { kind: "leaked-secret", raw: "leaked-secret" },
            { kind: "robots-disallow-all", raw: "robots-disallow-all" }
          ]
        }]
      }]
    },
    linksManifest: { pagesCrawled: 3, linksChecked: 12, brokenCount: 2, brokenLinks: [{ url: "https://acme.example.com/404", status: 404 }] }
  });

  assert.equal(built.pillars.length, 6);
  assert.equal(built.pillars.find((p) => p.id === "visual").status, "PASS");
  assert.equal(built.pillars.find((p) => p.id === "wcag").status, "FAIL");
  assert.equal(built.pillars.find((p) => p.id === "security").status, "FAIL");
  assert.equal(built.pillars.find((p) => p.id === "links").status, "FAIL");
  assert.equal(built.pillars.find((p) => p.id === "social").status, "WARN");
  assert.equal(built.pillars.find((p) => p.id === "focus").status, "PASS");

  const html = renderShipReportHtml({
    targetUrl: "https://acme.example.com/",
    shipDecision: "DO_NOT_SHIP",
    healthScore: 54,
    grade: "D",
    auditScore: 58,
    brokenLinksCount: 2,
    pillarsPassed: 1,
    pillars: built.pillars,
    socialPreview: built.socialPreview,
    fixPrompt: { ko: "수정 프롬프트", en: "Fix prompt" },
    capturedAt: "2026-12-27T11:00:00.000Z"
  }, { lang: "en" });
  assert.match(html, /DO NOT SHIP/);
  assert.match(html, /og:image/);
  assert.match(html, /Fix prompt/);
});

test("live Chrome CDP runShipCheck, CLI proofrun ship, MCP proofrun_ship, action.yml, and Web Studio viewer work end-to-end", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  let brokenMode = false;
  const secureHtmlHeaders = {
    "Content-Type": "text/html; charset=utf-8",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": "default-src 'self' 'unsafe-inline'"
  };
  const server = createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(brokenMode ? "User-agent: *\nDisallow: /\n" : "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n");
      return;
    }
    if (req.url === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("# Ship Gate Fixture\n> Ready for AI agents and search engines.\n");
      return;
    }
    if (req.url === "/missing-page") {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }
    if (req.url === "/about") {
      res.writeHead(200, secureHtmlHeaders);
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>About</title><meta name="description" content="About page."></head><body style="margin:0;background:#fff;color:#111"><main style="padding:40px;background:#f8fafc;min-height:360px"><h1>About</h1><p>Clean linked page.</p></main></body></html>`);
      return;
    }
    res.writeHead(200, secureHtmlHeaders);
    res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Ship Gate App</title>
  <meta name="description" content="Production ready app for ProofRun Ship Gate.">
  <meta property="og:title" content="Ship Gate App">
  <meta property="og:description" content="Production ready app for ProofRun Ship Gate.">
  <meta property="og:image" content="https://example.com/og.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="canonical" href="https://example.com/">
</head>
<body style="margin:0;background:#ffffff;color:#111827;font-family:sans-serif">
  <main style="padding:48px;background:#ecfdf5;min-height:420px">
    <h1>Ship Gate App</h1>
    <p>All 5 pre-launch pillars verified cleanly.</p>
    <a href="/about" style="display:inline-block;padding:8px 14px;color:#1d4ed8">About</a>
    ${brokenMode ? '<a href="/missing-page" style="display:inline-block;padding:8px 14px;color:#1d4ed8">Broken Route</a><span>Total: $NaN</span>' : ""}
  </main>
</body>
</html>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const targetUrl = `http://127.0.0.1:${port}/`;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ship-e2e-"));

  try {
    // 1) Clean site -> SHIP_READY (100/100 A, 5/5 pillars, verified SHA-256 receipt)
    const passRes = await runShipCheck(targetUrl, {
      repo: repoDir,
      outDir: join(repoDir, "ship-pass"),
      mobile: false,
      strictSecurityProbes: true,
      receipt: true,
      sarif: true,
      lang: "en",
      waitMs: 50
    });
    assert.equal(passRes.verdict, "PASS");
    assert.equal(passRes.shipDecision, "SHIP_READY");
    assert.equal(passRes.healthScore, 100);
    assert.equal(passRes.grade, "A");
    assert.equal(passRes.manifest.pillarsPassed, 6);
    assert.equal(passRes.manifest.brokenLinksCount, 0);
    assert.equal(passRes.manifest.launchReadiness?.hasLlmsTxt, true);
    assert.equal(passRes.manifest.socialPreview?.ready, true);
    assert.ok(passRes.receiptPath);
    assert.ok(passRes.signoffHtmlPath);
    assert.ok(passRes.sarifPath);
    const receipt = JSON.parse(await readFile(passRes.receiptPath, "utf8"));
    assert.equal(verifySignOffReceipt(receipt).ok, true);

    // 2) Broken site -> DO_NOT_SHIP (404 link + $NaN + robots.txt Disallow: /)
    brokenMode = true;
    const failRes = await runShipCheck(targetUrl, {
      repo: repoDir,
      outDir: join(repoDir, "ship-fail"),
      mobile: false,
      strictSecurityProbes: true,
      receipt: true,
      sarif: true,
      lang: "en",
      waitMs: 50
    });
    assert.equal(failRes.verdict, "FAIL");
    assert.equal(failRes.shipDecision, "DO_NOT_SHIP");
    assert.equal(failRes.manifest.brokenLinksCount, 1);
    assert.equal(failRes.manifest.pillars.find((p) => p.id === "links").status, "FAIL");
    assert.equal(failRes.manifest.pillars.find((p) => p.id === "visual").status, "FAIL");

    // 2b) Webhook delivery on DO_NOT_SHIP + skip on SHIP_READY when notifyOn="fail"
    const webhookCalls = [];
    const notifiedFail = await runShipCheck(targetUrl, {
      repo: repoDir,
      outDir: join(repoDir, "ship-webhook-fail"),
      mobile: false,
      receipt: true,
      webhookUrl: "https://hooks.slack.com/services/T000/B000/SHIP",
      notifyOn: "fail",
      lang: "en",
      waitMs: 50,
      fetchImpl: async (url, init) => {
        if (String(url).startsWith("https://hooks.slack.com/")) {
          webhookCalls.push({ url, body: JSON.parse(init.body) });
          return { ok: true, status: 200, text: async () => "ok" };
        }
        return globalThis.fetch(url, init);
      }
    });
    assert.equal(notifiedFail.notification?.sent, true);
    assert.equal(notifiedFail.notification?.format, "slack");
    assert.equal(webhookCalls.length, 1);
    assert.match(JSON.stringify(webhookCalls[0].body), /DO_NOT_SHIP/);

    // 3) 23rd MCP tool `proofrun_ship`
    assert.ok(MCP_TOOLS.some((tool) => tool.name === "proofrun_ship"));
    brokenMode = false;
    const mcpRes = await callMcpTool("proofrun_ship", {
      url: targetUrl,
      mobile: false,
      outDir: "mcp-ship"
    }, { repo: repoDir });
    assert.equal(mcpRes.shipDecision, "SHIP_READY");
    assert.equal(mcpRes.healthScore, 100);

    // 4) CLI `proofrun ship` exit 0 on SHIP_READY, exit 3 on DO_NOT_SHIP
    const cliPass = await execFileAsync(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "ship",
      targetUrl,
      "--no-mobile",
      "--out",
      join(repoDir, "cli-pass"),
      "--json"
    ], { encoding: "utf8" });
    const cliJson = JSON.parse(cliPass.stdout);
    assert.equal(cliJson.kind, "proofrun-ship-check");
    assert.equal(cliJson.shipDecision, "SHIP_READY");

    brokenMode = true;
    let failCode = 0;
    try {
      await execFileAsync(process.execPath, [
        resolve("bin/proofrun.mjs"),
        "ship",
        targetUrl,
        "--no-mobile",
        "--strict",
        "--out",
        join(repoDir, "cli-fail"),
        "--json"
      ], { encoding: "utf8" });
    } catch (err) {
      failCode = err.code;
    }
    assert.equal(failCode, 3);

    // 5) action.yml declares mode='ship' & ship-path output & webhook forwarding
    const actionYml = await readFile(resolve("action.yml"), "utf8");
    assert.match(actionYml, /'ship'/);
    assert.match(actionYml, /ship-path:/);
    const shipBlockMatch = actionYml.match(/elif \[\[ "\$mode" == "ship" \]\]; then([\s\S]*?)elif \[\[ "\$mode" == "batch" \]\]; then/);
    assert.ok(shipBlockMatch, "Expected mode == ship block in action.yml");
    assert.match(shipBlockMatch[1], /--webhook "\$INPUT_WEBHOOK_URL" --notify-on "\$\{INPUT_NOTIFY_ON:-fail\}"/);

    // 6) Web Studio docs/index.html renders dropped proofrun-ship-check JSON cleanly
    const docsHtml = await readFile(resolve("docs/index.html"), "utf8");
    const docsServer = createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(docsHtml);
    });
    await new Promise((r) => docsServer.listen(0, "127.0.0.1", r));
    const docsPort = docsServer.address().port;
    const resolvedBrowser = await resolveBrowserLauncher();
    const chromium = await resolvedBrowser.launcher();
    const browser = await chromium.launch({ headless: true });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const errs = [];
      page.on("pageerror", (e) => errs.push(e?.message || String(e)));
      await page.goto(`http://127.0.0.1:${docsPort}/`, { waitUntil: "networkidle" });
      const view = await page.evaluate(async (payload) => {
        const file = new File([JSON.stringify(payload)], "ship.json", { type: "application/json" });
        const dt = new DataTransfer();
        dt.items.add(file);
        const input = document.getElementById("bundleFileInput");
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 120));
        return document.getElementById("bundlePanel")?.innerText || "";
      }, failRes.manifest);
      assert.deepEqual(errs, []);
      assert.match(view, /DO NOT SHIP/);
      assert.match(view, /깨진 링크|broken links/i);
      await ctx.close();
    } finally {
      await browser.close();
      await new Promise((r) => docsServer.close(r));
    }
  } finally {
    await new Promise((r) => server.close(r));
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("runShipCheck, CLI proofrun ship --retries, and action.yml mode=ship forward retries", async (t) => {
  if (!(await findSystemBrowser())) {
    t.skip("No system Chrome/Edge found for live CDP ship retries test");
    return;
  }

  let browserRootHits = 0;
  const secureHtmlHeaders = {
    "Content-Type": "text/html; charset=utf-8",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": "default-src 'self' 'unsafe-inline'"
  };
  const server = createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n");
      return;
    }
    if (urlPath === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("# App\n> Summary\n");
      return;
    }
    if (urlPath === "/") {
      const ua = String(req.headers["user-agent"] || "");
      if (/Chrome|Chromium/i.test(ua)) {
        browserRootHits += 1;
        if (browserRootHits === 1) {
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end("transient upstream error");
          return;
        }
      }
      res.writeHead(200, secureHtmlHeaders);
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Retry Ready App</title><meta name="description" content="Clean app"><meta property="og:title" content="Retry Ready"><meta property="og:description" content="Clean app"><meta property="og:image" content="https://example.com/og.png"><meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="https://example.com/"></head><body style="margin:0;background:#ffffff;color:#111827;font-family:sans-serif"><main style="padding:48px;background:#ecfdf5;min-height:420px"><h1>Retry Ready</h1><p>Recovered cleanly.</p><a href="/about" style="display:inline-block;padding:8px 14px;color:#1d4ed8">About</a></main></body></html>`);
      return;
    }
    res.writeHead(200, secureHtmlHeaders);
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>About</title><meta name="description" content="About page."></head><body style="margin:0;background:#fff;color:#111"><main style="padding:40px;background:#f8fafc;min-height:360px"><h1>About</h1></main></body></html>`);
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const targetUrl = `http://127.0.0.1:${port}/`;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-ship-retries-"));

  try {
    const res = await runShipCheck(targetUrl, {
      repo: repoDir,
      outDir: join(repoDir, ".proofrun", "ship"),
      routes: ["/"],
      retries: 1,
      minScore: 80,
      mobile: false,
      receipt: false,
      lang: "en"
    });
    assert.equal(res.shipDecision, "SHIP_READY");
    const auditManifest = JSON.parse(await readFile(join(repoDir, ".proofrun", "ship", "audit", "audit.json"), "utf8"));
    assert.equal(auditManifest.flakyRecovered, true);
    assert.ok(auditManifest.attempts >= 2);

    browserRootHits = 0;
    const cliOutDir = join(repoDir, ".proofrun", "ship-cli");
    await execFileAsync(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "ship",
      targetUrl,
      "--repo",
      repoDir,
      "--out",
      cliOutDir,
      "--routes",
      "/",
      "--retries",
      "2",
      "--no-mobile",
      "--no-receipt",
      "--lang",
      "en",
      "--json"
    ]);
    const cliAuditManifest = JSON.parse(await readFile(join(cliOutDir, "audit", "audit.json"), "utf8"));
    assert.equal(cliAuditManifest.flakyRecovered, true);
    assert.ok(cliAuditManifest.attempts >= 2);

    const actionYml = await readFile(resolve("action.yml"), "utf8");
    const shipBlockMatch = actionYml.match(/elif \[\[ "\$mode" == "ship" \]\]; then([\s\S]*?)elif \[\[ "\$mode" == "batch" \]\]; then/);
    assert.ok(shipBlockMatch, "Expected mode == ship block in action.yml");
    assert.match(shipBlockMatch[1], /--retries "\$INPUT_RETRIES"/);
  } finally {
    await new Promise((r) => server.close(r));
    await rm(repoDir, { recursive: true, force: true });
  }
});
