import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import {
  extractHtmlReferences,
  isPrivateHostname,
  isSafeCrawlTarget,
  renderLinkAuditHtml,
  runLinkAudit
} from "../bin/links.mjs";
import { callMcpTool } from "../bin/mcp.mjs";
import { verifySignOffReceipt } from "../bin/receipt.mjs";
import { createUiServer } from "../bin/ui.mjs";

const exec = promisify(execFile);

test("extractHtmlReferences & SSRF guards extract real refs, strip comments/inline scripts, and block metadata IPs", () => {
  const html = `<!doctype html><html><head>
    <link rel="stylesheet" href="/styles/app.css">
    <link rel="icon" href="/favicon.ico">
    <script src="/assets/bundle.js"></script>
    <script>const fake = '<a href="/not-a-real-link">fake</a>';</script>
    <!-- <a href="/commented-out-404">ignored</a> -->
  </head><body>
    <a href="/pricing">Pricing</a>
    <a href="#features">Jump</a>
    <a href="mailto:hi@example.com">Email</a>
    <img src="/images/hero.png" alt="Hero">
    <a href="https://docs.example.org/guide">Docs</a>
  </body></html>`;

  const refs = extractHtmlReferences(html, "https://app.example.com/");
  const urls = refs.map((r) => `${r.kind}:${r.url}`);
  assert.ok(urls.includes("asset:https://app.example.com/styles/app.css"));
  assert.ok(urls.includes("asset:https://app.example.com/favicon.ico"));
  assert.ok(urls.includes("script:https://app.example.com/assets/bundle.js"));
  assert.ok(urls.includes("link:https://app.example.com/pricing"));
  assert.ok(urls.includes("image:https://app.example.com/images/hero.png"));
  assert.ok(urls.includes("link:https://docs.example.org/guide"));
  assert.equal(urls.some((u) => u.includes("not-a-real-link")), false);
  assert.equal(urls.some((u) => u.includes("commented-out-404")), false);

  assert.equal(isPrivateHostname("169.254.169.254"), true);
  assert.equal(isPrivateHostname("127.0.0.1"), true);
  assert.equal(isPrivateHostname("10.0.0.5"), true);
  assert.equal(isPrivateHostname("example.com"), false);

  // SSRF protection: public origin must never crawl metadata or private IPs
  assert.equal(isSafeCrawlTarget("http://169.254.169.254/latest/meta-data", "https://app.example.com"), false);
  assert.equal(isSafeCrawlTarget("http://127.0.0.1:8080/admin", "https://app.example.com"), false);
  assert.equal(isSafeCrawlTarget("https://docs.example.org/guide", "https://app.example.com"), true);
  // Localhost origin allows same-origin localhost while blocking other private hosts
  assert.equal(isSafeCrawlTarget("http://127.0.0.1:3000/pricing", "http://127.0.0.1:3000"), true);
  assert.equal(isSafeCrawlTarget("http://169.254.169.254/latest", "http://127.0.0.1:3000"), false);
});

test("runLinkAudit crawls multi-page site, handles 405 HEAD->GET fallback, flags 404 link & asset, and integrates with CLI & MCP proofrun_links", async () => {
  let brokenMode = false;
  const server = createServer((req, res) => {
    const path = (req.url || "/").split("?")[0];
    if (path === "/styles.css") {
      // Simulate server rejecting HEAD with 405 -> must fallback to GET 200 cleanly!
      if (req.method === "HEAD") {
        res.writeHead(405);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/css" });
      res.end("body{margin:0}");
      return;
    }
    if (path === "/hero.png") {
      if (brokenMode) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(Buffer.from([137, 80, 78, 71]));
      return;
    }
    if (path === "/pricing") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="en"><body><h1>Pricing</h1><a href="/">Home</a>${brokenMode ? '<a href="/missing-checkout">Broken Checkout</a>' : ""}</body></html>`);
      return;
    }
    if (path === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="en"><head><link rel="stylesheet" href="/styles.css"></head><body><h1>Home</h1><img src="/hero.png" alt="Hero"><a href="/pricing">Pricing</a></body></html>`);
      return;
    }
    res.writeHead(404);
    res.end("Not Found");
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/`;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-links-"));

  try {
    // 1) Clean site -> PASS 100/100 A + verified SHA-256 receipt
    const clean = await runLinkAudit(baseUrl, {
      repo: repoDir,
      outDir: join(repoDir, "clean"),
      sarif: true,
      receipt: true,
      brand: "Soluni",
      client: "Acme",
      lang: "en"
    });
    assert.equal(clean.verdict, "PASS");
    assert.equal(clean.healthScore, 100);
    assert.equal(clean.grade, "A");
    assert.equal(clean.pagesCrawled, 2);
    assert.equal(clean.brokenCount, 0);
    const rec = JSON.parse(await readFile(clean.receiptPath, "utf8"));
    assert.equal(verifySignOffReceipt(rec).ok, true);

    // 2) Broken site -> catches both 404 /hero.png and 404 /missing-checkout, emits SARIF + HTML + Fix Prompt
    brokenMode = true;
    const broken = await runLinkAudit(baseUrl, {
      repo: repoDir,
      outDir: join(repoDir, "broken"),
      sarif: true,
      lang: "ko"
    });
    assert.equal(broken.verdict, "FAIL");
    assert.equal(broken.brokenCount, 2, JSON.stringify(broken.manifest.brokenLinks));
    assert.ok(broken.manifest.brokenLinks.some((b) => b.url.endsWith("/hero.png") && b.status === 404));
    assert.ok(broken.manifest.brokenLinks.some((b) => b.url.endsWith("/missing-checkout") && b.status === 404));
    assert.match(broken.manifest.fixPrompt.ko, /missing-checkout/);

    const sarif = JSON.parse(await readFile(broken.sarifPath, "utf8"));
    assert.equal(sarif.runs[0].results.length, 2);
    const html = renderLinkAuditHtml(broken.manifest, { lang: "en" });
    assert.match(html, /missing-checkout/);
    assert.match(html, /hero\.png/);

    // 3) MCP proofrun_links tool works cleanly
    brokenMode = false;
    const mcpRes = await callMcpTool("proofrun_links", { url: baseUrl, repo: repoDir, outDir: "mcp-links" });
    assert.equal(mcpRes.verdict, "PASS");
    assert.equal(mcpRes.pagesCrawled, 2);
    assert.equal(mcpRes.brokenCount, 0);

    // 4) CLI `proofrun links` exits 0 on clean site
    const cli = resolve("bin/proofrun.mjs");
    const { stdout } = await exec(process.execPath, [cli, "links", baseUrl, "--repo", repoDir, "--out", join(repoDir, "cli-links")]);
    assert.match(stdout, /ProofRun links PASS \(100\/100 A\)/);

    // 5) Local Studio POST /api/links + /runs/:id/links.html|links.json|links.sarif|signoff.html
    const studio = await createUiServer({ repo: repoDir, port: 0 });
    try {
      brokenMode = true;
      const apiRes = await fetch(new URL("/api/links", studio.url), {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
        body: JSON.stringify({ url: baseUrl, maxPages: 5, lang: "en" })
      });
      assert.equal(apiRes.status, 200);
      const data = await apiRes.json();
      assert.equal(data.verdict, "FAIL");
      assert.equal(data.brokenCount, 2);
      assert.ok(data.runId);

      const htmlRes = await fetch(new URL(`/runs/${data.runId}/links.html`, studio.url));
      assert.equal(htmlRes.status, 200);
      assert.match(await htmlRes.text(), /missing-checkout/);

      const sarifRes = await fetch(new URL(`/runs/${data.runId}/links.sarif`, studio.url));
      assert.equal(sarifRes.status, 200);
      const sarifJson = await sarifRes.json();
      assert.equal(sarifJson.runs[0].results.length, 2);

      const certRes = await fetch(new URL(`/runs/${data.runId}/signoff.html?lang=en`, studio.url));
      assert.equal(certRes.status, 200);
      assert.match(await certRes.text(), /Verification Coverage Matrix/);

      const receiptRes = await fetch(new URL(`/runs/${data.runId}/receipt.json`, studio.url));
      assert.equal(receiptRes.status, 200);
      assert.equal(verifySignOffReceipt(await receiptRes.json()).ok, true);
    } finally {
      await studio.close();
    }
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});
