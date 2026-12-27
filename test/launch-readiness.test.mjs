import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { runSiteAudit } from "../bin/audit.mjs";
import { findSystemBrowser } from "../bin/cdp.mjs";
import { translateDiagnostic } from "../bin/explain.mjs";
import { buildFixPrompt } from "../bin/fix-prompt.mjs";
import { inspectLaunchReadiness, parseRobotsTxt } from "../bin/launch-readiness.mjs";
import { buildSarifReport } from "../bin/sarif.mjs";

test("parseRobotsTxt catches User-agent: * Disallow: / disasters while ignoring SPA HTML fallbacks and scoped disallows", () => {
  const blocked = parseRobotsTxt(`
    # Staging lockout accidentally deployed to production
    User-agent: *
    Disallow: /
  `);
  assert.equal(blocked.blocksAllCrawlers, true);
  assert.equal(blocked.hasUserAgentWildcard, true);
  assert.equal(blocked.isHtmlFallback, false);

  const healthy = parseRobotsTxt(`
    User-agent: *
    Allow: /
    Disallow: /admin
    Sitemap: https://acme.example/sitemap.xml
  `);
  assert.equal(healthy.blocksAllCrawlers, false);
  assert.equal(healthy.hasSitemapDirective, true);
  assert.deepEqual(healthy.sitemapUrls, ["https://acme.example/sitemap.xml"]);

  const scopedBotBlock = parseRobotsTxt(`
    User-agent: BadBot
    Disallow: /

    User-agent: *
    Disallow: /private/
  `);
  assert.equal(scopedBotBlock.blocksAllCrawlers, false);

  const spaHtmlFallback = parseRobotsTxt("<!doctype html><html><body><h1>SPA</h1></body></html>");
  assert.equal(spaHtmlFallback.isHtmlFallback, true);
  assert.equal(spaHtmlFallback.blocksAllCrawlers, false);
});

test("inspectLaunchReadiness skips localhost unless strict, detects /robots.txt Disallow: / and /llms.txt", async () => {
  const mockFetch = async (url) => {
    if (String(url).endsWith("/robots.txt")) {
      return {
        status: 200,
        headers: new Headers({ "content-type": "text/plain; charset=utf-8" }),
        text: async () => "User-agent: *\nDisallow: /\n"
      };
    }
    if (String(url).endsWith("/llms.txt")) {
      return {
        status: 200,
        headers: new Headers({ "content-type": "text/markdown; charset=utf-8" }),
        text: async () => "# Acme Docs\n> Documentation for AI agents and developers.\n"
      };
    }
    return { status: 404, headers: new Headers(), text: async () => "" };
  };

  const localSkipped = await inspectLaunchReadiness({
    pageUrl: "http://127.0.0.1:3000/",
    fetchImpl: mockFetch,
    strict: false
  });
  assert.equal(localSkipped.inspected, false);
  assert.equal(localSkipped.blocksAllCrawlers, false);

  const prodBlocked = await inspectLaunchReadiness({
    pageUrl: "https://acme.example/pricing",
    fetchImpl: mockFetch
  });
  assert.equal(prodBlocked.inspected, true);
  assert.equal(prodBlocked.hasRobotsTxt, true);
  assert.equal(prodBlocked.blocksAllCrawlers, true);
  assert.equal(prodBlocked.hasLlmsTxt, true);
  assert.equal(prodBlocked.findings.length, 1);
  assert.equal(prodBlocked.findings[0].kind, "robots-disallow-all");
});

test("live Chrome CDP runSiteAudit flags robots-disallow-all across scoring, SARIF, explain, and AI fix prompt", async (t) => {
  const sys = await findSystemBrowser();
  if (!sys) {
    t.skip("No system browser available");
    return;
  }

  let blockRobots = true;
  const server = createServer((req, res) => {
    const path = (req.url || "/").split("?")[0];
    if (path === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(blockRobots
        ? "User-agent: *\nDisallow: /\n"
        : "User-agent: *\nAllow: /\nSitemap: https://acme.example/sitemap.xml\n");
      return;
    }
    if (path === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8" });
      res.end("# Acme SaaS\n> Product overview, pricing, and API docs for LLMs.\n");
      return;
    }
    if (path === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; style-src 'unsafe-inline'; img-src 'self' data:",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin"
    });
    res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Acme Launch Page</title>
  <meta name="description" content="Launch ready product page">
  <link rel="canonical" href="https://acme.example/">
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>">
</head>
<body style="margin:0;padding:32px;background:#f8fafc;color:#111;font-family:sans-serif">
  <main style="max-width:720px;margin:0 auto;padding:48px;background:#1b64da;color:#ffffff;border-radius:16px">
    <h1 style="font-size:36px;margin:0 0 12px">Acme Product Launch</h1>
    <p style="font-size:18px;margin:0">Ready for public production launch with healthy robots.txt and llms.txt.</p>
  </main>
</body>
</html>`);
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-launch-ready-"));

  try {
    const blocked = await runSiteAudit({
      afterUrl: `http://127.0.0.1:${port}/`,
      repo: repoDir,
      outDir: join(repoDir, "blocked"),
      mobile: false,
      strictSecurityProbes: true,
      waitMs: 50
    });
    assert.equal(blocked.verdict, "FAIL");
    assert.ok(blocked.healthScore <= 85, `Expected penalty for robots-disallow-all, got ${blocked.healthScore}`);
    const surface = blocked.manifest.routes[0].surfaces[0];
    assert.ok(surface.issues.some((i) => i.kind === "robots-disallow-all"), JSON.stringify(surface.issues));
    assert.equal(surface.domAudit.launchReadiness.hasLlmsTxt, true);

    const sarif = buildSarifReport(blocked.manifest);
    assert.ok(sarif.runs[0].results.some((r) => r.ruleId === "proofrun/robots-disallow-all"));

    const explained = translateDiagnostic("robots-disallow-all: /robots.txt contains User-agent: * with Disallow: /");
    assert.equal(explained.id, "robots-disallow-all");

    const promptKo = buildFixPrompt(blocked.manifest, { lang: "ko", targetTool: "lovable" }).prompt;
    assert.match(promptKo, /robots\.txt/);
    assert.match(promptKo, /Allow: \//);

    // Fix robots.txt -> 100/100 Grade A PASS with hasSitemapDirective & hasLlmsTxt telemetry!
    blockRobots = false;
    const clean = await runSiteAudit({
      afterUrl: `http://127.0.0.1:${port}/`,
      repo: repoDir,
      outDir: join(repoDir, "clean"),
      mobile: false,
      strictSecurityProbes: true,
      waitMs: 50
    });
    assert.equal(clean.verdict, "PASS", JSON.stringify(clean.manifest.routes[0].surfaces[0].issues));
    assert.equal(clean.healthScore, 100);
    assert.equal(clean.manifest.routes[0].surfaces[0].domAudit.launchReadiness.hasSitemapDirective, true);
    assert.equal(clean.manifest.routes[0].surfaces[0].domAudit.launchReadiness.hasLlmsTxt, true);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("action.yml supports mode=launch-readiness and exposes launch-readiness-path output", async () => {
  const { readFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const yml = await readFile(resolve("action.yml"), "utf8");
  assert.match(yml, /'launch-readiness'/);
  assert.match(yml, /launch-readiness-path:/);
  assert.match(yml, /launch-readiness\.json/);
});
