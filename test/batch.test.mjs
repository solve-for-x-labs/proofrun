import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);
import { parseBatchTargets, parseBatchTargetsFile, runBatchAudit } from "../bin/batch.mjs";
import { parseBatchTargets as sdkParseBatchTargets, runBatchAudit as sdkRunBatchAudit } from "../bin/sdk.mjs";
import { findSystemBrowser } from "../bin/cdp.mjs";
import { MCP_TOOLS, callMcpTool } from "../bin/mcp.mjs";
import { verifySignOffReceipt } from "../bin/receipt.mjs";
import { createUiServer } from "../bin/ui.mjs";

test("parseBatchTargets parses labeled URLs, comments, dedupes, caps, and rejects unsafe schemes", async () => {
  assert.equal(sdkParseBatchTargets, parseBatchTargets);
  assert.equal(sdkRunBatchAudit, runBatchAudit);

  const parsed = parseBatchTargets([
    "# Client rollout list",
    "Acme Corp | https://acme.example.com",
    "https://beta.example.com/pricing",
    "Duplicate Acme | https://acme.example.com"
  ].join("\n"));

  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], { client: "Acme Corp", url: "https://acme.example.com/" });
  assert.deepEqual(parsed[1], { client: null, url: "https://beta.example.com/pricing" });

  assert.throws(() => parseBatchTargets("javascript:alert(1)"), /http|Invalid|URL/i);
  assert.throws(() => parseBatchTargets("# only comments\n\n"), /at least one valid/i);

  const tmp = await mkdtemp(join(tmpdir(), "proofrun-batch-file-"));
  try {
    const file = join(tmp, "sites.txt");
    await writeFile(file, "Alpha | https://alpha.example.com\nhttps://omega.example.com\n", "utf8");
    const fromFile = await parseBatchTargetsFile(file);
    assert.equal(fromFile.length, 2);
    assert.equal(fromFile[0].client, "Alpha");
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test("live Chrome CDP runBatchAudit, CLI proofrun batch, MCP proofrun_batch, and Local Studio /api/batch work end-to-end", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    if (req.url === "/broken") {
      res.end(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Broken Client</title><meta name="description" content="Broken client demo"></head>
<body style="margin:0;background:#ffffff;color:#191f28;font-family:sans-serif">
  <main style="padding:48px;background:#f8fafc;min-height:420px">
    <h1>Acme Checkout</h1>
    <p style="color:#d4d8df;background:#ffffff">VAT excluded</p>
    <span>Total: $NaN</span>
  </main>
</body>
</html>`);
      return;
    }
    res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Clean Client</title>
  <meta name="description" content="Production clean page.">
  <meta property="og:title" content="Clean Client">
  <meta property="og:description" content="Production clean page.">
  <meta property="og:image" content="https://example.com/og.png">
  <link rel="canonical" href="https://example.com/">
</head>
<body style="margin:0;background:#ffffff;color:#111827;font-family:sans-serif">
  <main style="padding:48px;background:#ecfdf5;min-height:420px">
    <h1>Clean Client App</h1>
    <p>Everything renders cleanly with high contrast.</p>
  </main>
</body>
</html>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-batch-e2e-"));
  const studio = await createUiServer({ repo: repoDir, port: 0, lang: "en" });

  try {
    const cleanUrl = `http://127.0.0.1:${port}/clean`;
    const brokenUrl = `http://127.0.0.1:${port}/broken`;

    // 1) Programmatic runBatchAudit across 1 clean + 1 broken site
    const batch = await runBatchAudit([
      `Clean App | ${cleanUrl}`,
      `Broken App | ${brokenUrl}`
    ], {
      repo: repoDir,
      outDir: join(repoDir, "batch-out"),
      brand: "Solve for X",
      mobile: false,
      receipt: true,
      sarif: true,
      lang: "en",
      waitMs: 50
    });

    assert.equal(batch.siteCount, 2);
    assert.equal(batch.passCount, 1);
    assert.equal(batch.failCount, 1);
    assert.equal(batch.verdict, "FAIL");
    assert.equal(batch.passRate, 50);
    assert.ok(batch.fixPrompt.includes("Broken App"));
    assert.ok(batch.receiptPath);
    assert.ok(batch.signoffHtmlPath);
    const receiptObj = JSON.parse(await readFile(batch.receiptPath, "utf8"));
    assert.equal(verifySignOffReceipt(receiptObj).ok, true);
    const html = await readFile(batch.htmlPath, "utf8");
    assert.match(html, /Clean App/);
    assert.match(html, /Broken App/);

    // 2) MCP tool proofrun_batch (21st tool)
    assert.ok(MCP_TOOLS.some((tool) => tool.name === "proofrun_batch"), "MCP_TOOLS must register proofrun_batch");
    const mcpRes = await callMcpTool("proofrun_batch", {
      urls: [`Clean MCP | ${cleanUrl}`],
      brand: "Solve for X",
      mobile: false,
      receipt: true,
      webhookUrl: "https://example.com/webhook",
      notifyOn: "never",
      outDir: "mcp-batch-out"
    }, { repo: repoDir });
    assert.equal(mcpRes.verdict, "PASS");
    assert.equal(mcpRes.averageScore, 100);
    assert.equal(mcpRes.siteCount, 1);
    assert.ok(mcpRes.receiptPath);
    assert.equal(mcpRes.notification?.skipped, true);

    // 3) Local Studio POST /api/batch + GET /api/portfolio/latest/signoff.json
    const batchResp = await fetch(new URL("/api/batch", studio.url), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
      body: JSON.stringify({
        urls: `Clean Studio | ${cleanUrl}`,
        brand: "Solve for X",
        mobile: false,
        receipt: true,
        lang: "en"
      })
    });
    assert.equal(batchResp.status, 200);
    const batchData = await batchResp.json();
    assert.equal(batchData.verdict, "PASS");
    assert.equal(batchData.averageScore, 100);
    assert.equal(batchData.projectCount, 1);

    const latestReceiptRes = await fetch(new URL("/api/portfolio/latest/signoff.json", studio.url));
    assert.equal(latestReceiptRes.status, 200);
    const latestReceipt = await latestReceiptRes.json();
    assert.equal(verifySignOffReceipt(latestReceipt).ok, true);

    // 4) CLI `proofrun batch` exit 0 on PASS, exit 3 on FAIL
    const cliPass = await execFileAsync(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "batch",
      `Clean CLI | ${cleanUrl}`,
      "--no-mobile",
      "--out",
      join(repoDir, "cli-pass"),
      "--json"
    ], { encoding: "utf8" });
    const cliPassJson = JSON.parse(cliPass.stdout);
    assert.equal(cliPassJson.kind, "proofrun-batch-audit");
    assert.equal(cliPassJson.verdict, "PASS");

    let cliFailCode = 0;
    try {
      await execFileAsync(process.execPath, [
        resolve("bin/proofrun.mjs"),
        "batch",
        `Broken CLI | ${brokenUrl}`,
        "--no-mobile",
        "--out",
        join(repoDir, "cli-fail"),
        "--json"
      ], { encoding: "utf8" });
    } catch (err) {
      cliFailCode = err.code;
    }
    assert.equal(cliFailCode, 3);

    // 5) action.yml declares mode='batch', urls input, and portfolio-path output
    const actionYml = await readFile(resolve("action.yml"), "utf8");
    assert.match(actionYml, /'batch'/);
    assert.match(actionYml, /^\s+urls:/m);
    assert.match(actionYml, /portfolio-path:/);
  } finally {
    await studio.close();
    await new Promise((r) => server.close(r));
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("runBatchAudit and proofrun_batch MCP propagate maskSelectors and ignoreSelectors", async () => {
  const { MCP_TOOLS, callMcpTool } = await import("../bin/mcp.mjs");
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const batchTool = MCP_TOOLS.find((t) => t.name === "proofrun_batch");
  assert.ok(batchTool.inputSchema.properties.maskSelectors, "proofrun_batch schema missing maskSelectors");
  assert.ok(batchTool.inputSchema.properties.ignoreSelectors, "proofrun_batch schema missing ignoreSelectors");

  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-batch-mask-"));
  try {
    const seenMaskCalls = [];
    const launcher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => {
            let currentUrl = "";
            return {
              on() {},
              async goto(url) { currentUrl = url; return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "Batch Mask"; },
              url() { return currentUrl; },
              async evaluate(_fn, arg) {
                if (arg && Array.isArray(arg.selectors)) {
                  seenMaskCalls.push(arg.selectors);
                }
                return { broken: 0, overflow: 0 };
              },
              async screenshot({ path }) {
                const png = encodePngRgba(24, 16, Buffer.alloc(24 * 16 * 4, 255));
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

    await callMcpTool("proofrun_batch", {
      repo: repoDir,
      urls: ["https://site-a.example.local"],
      mobile: false,
      ignoreSelectors: [".intercom-launcher", ".live-ticker"]
    }, { launcher });
    assert.ok(seenMaskCalls.some((s) => s.includes(".intercom-launcher") && s.includes(".live-ticker")));
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("runBatchAudit, proofrun_batch MCP, CLI proofrun batch --retries, and action.yml mode=batch forward retries", async () => {
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-batch-retries-"));
  const makeRetryLauncher = () => {
    let calls = 0;
    return async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            async goto() {
              calls += 1;
              if (calls === 1) throw new Error("transient network reset");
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
            async title() { return "Batch Retry"; },
            url() { return "https://retry-batch.local/"; },
            async evaluate() { return { broken: 0, overflow: 0, clippedElements: [], occludedCtas: [] }; },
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
  };

  const okFetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({
      "content-type": "text/html; charset=utf-8",
      "strict-transport-security": "max-age=63072000",
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "content-security-policy": "default-src 'self'"
    }),
    text: async () => "User-agent: *\nAllow: /\n"
  });

  try {
    const directRes = await runBatchAudit(["https://retry-batch.local/"], {
      repo: repoDir,
      outDir: join(repoDir, "direct"),
      mobile: false,
      retries: 1,
      lang: "en",
      launcher: makeRetryLauncher(),
      fetchImpl: okFetch
    });
    assert.equal(directRes.verdict, "PASS");
    const directSiteAudit = JSON.parse(await readFile(directRes.sites[0].auditPath, "utf8"));
    assert.equal(directSiteAudit.flakyRecovered, true);
    assert.equal(directSiteAudit.attempts, 2);

    await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
      retries: 2,
      mobile: false
    }), "utf8");
    const mcpRes = await callMcpTool("proofrun_batch", {
      repo: repoDir,
      outDir: "mcp-out",
      urls: ["https://retry-batch.local/"]
    }, { launcher: makeRetryLauncher(), fetchImpl: okFetch });
    assert.equal(mcpRes.verdict, "PASS");
    const mcpSiteAudit = JSON.parse(await readFile(mcpRes.sites[0].auditPath, "utf8"));
    assert.equal(mcpSiteAudit.flakyRecovered, true);
    assert.equal(mcpSiteAudit.attempts, 2);

    if (await findSystemBrowser()) {
      let hits = 0;
      const server = createServer((_req, res) => {
        hits += 1;
        if (hits === 1) {
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end("transient error");
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html lang='en'><head><title>Batch CLI Retry</title></head><body style='margin:0;background:#fff;color:#111'><main style='padding:40px;background:#ecfdf5;min-height:360px'><h1>Batch CLI Retry</h1></main></body></html>");
      });
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      const { port } = server.address();
      try {
        const cliOut = join(repoDir, "cli-out");
        const { stdout } = await execFileAsync(process.execPath, [
          resolve("bin/proofrun.mjs"),
          "batch",
          "--retries",
          "1",
          "--no-mobile",
          "--repo",
          repoDir,
          "--out",
          cliOut,
          "--json",
          `http://127.0.0.1:${port}/`
        ]);
        const cliManifest = JSON.parse(stdout);
        assert.equal(cliManifest.siteCount, 1);
        assert.equal(cliManifest.verdict, "PASS");
        const cliSiteAudit = JSON.parse(await readFile(cliManifest.sites[0].auditPath, "utf8"));
        assert.equal(cliSiteAudit.flakyRecovered, true);
        assert.equal(cliSiteAudit.attempts, 2);
      } finally {
        await new Promise((r) => server.close(r));
      }
    }

    const actionYml = await readFile(resolve("action.yml"), "utf8");
    const batchBlockMatch = actionYml.match(/elif \[\[ "\$mode" == "batch" \]\]; then([\s\S]*?)elif \[\[ "\$mode" == "launch-readiness" \]\]; then/);
    assert.ok(batchBlockMatch, "Expected mode == batch block in action.yml");
    assert.match(batchBlockMatch[1], /--retries "\$INPUT_RETRIES"/);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("runBatchAudit, proofrun_batch MCP, CLI proofrun batch --storage-state, Studio /api/batch, and action.yml forward storageState", async () => {
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const batchTool = MCP_TOOLS.find((t) => t.name === "proofrun_batch");
  assert.ok(batchTool?.inputSchema?.properties?.storageState, "proofrun_batch schema missing storageState");

  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-batch-storage-state-"));
  const stateFile = join(repoDir, "auth.json");
  await writeFile(stateFile, JSON.stringify({
    cookies: [{ name: "session", value: "top-secret-token-value", domain: "auth.example.local", path: "/" }],
    origins: [{ origin: "https://auth.example.local", localStorage: [{ name: "jwt", value: "jwt-secret-value" }] }]
  }), "utf8");

  const seenCookies = [];
  const makeAuthLauncher = () => async () => ({
    launch: async () => ({
      newContext: async () => ({
        async addCookies(cookies) {
          seenCookies.push(...cookies);
        },
        async addInitScript() {},
        newPage: async () => ({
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
          async title() { return "Auth Batch"; },
          url() { return "https://auth.example.local/"; },
          async evaluate() { return { broken: 0, overflow: 0, clippedElements: [], occludedCtas: [] }; },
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

  try {
    const directRes = await runBatchAudit(["https://auth.example.local/"], {
      repo: repoDir,
      outDir: join(repoDir, "direct"),
      mobile: false,
      storageState: "auth.json",
      launcher: makeAuthLauncher(),
      fetchImpl: okFetch
    });
    assert.equal(directRes.verdict, "PASS");
    assert.ok(seenCookies.some((c) => c.name === "session"), "Expected addCookies from storageState in runBatchAudit");
    const directAuditRaw = await readFile(directRes.sites[0].auditPath, "utf8");
    assert.ok(!directAuditRaw.includes("top-secret-token-value"), "storageState cookie secret leaked in audit.json");

    seenCookies.length = 0;
    await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
      storageState: "auth.json",
      mobile: false
    }), "utf8");
    const mcpRes = await callMcpTool("proofrun_batch", {
      repo: repoDir,
      outDir: "mcp-out",
      urls: ["https://auth.example.local/"]
    }, { launcher: makeAuthLauncher(), fetchImpl: okFetch });
    assert.equal(mcpRes.verdict, "PASS");
    assert.ok(seenCookies.some((c) => c.name === "session"), "Expected addCookies from config.storageState in proofrun_batch");

    seenCookies.length = 0;
    const studio = await createUiServer({
      repo: repoDir,
      port: 0,
      launcher: makeAuthLauncher(),
      playwrightProbe: async () => true,
      fetchImpl: okFetch
    });
    try {
      const uiRes = await (await fetch(`http://127.0.0.1:${studio.port}/api/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ProofRun-Token": studio.token },
        body: JSON.stringify({ urls: ["https://auth.example.local/"], outDir: "ui-out" })
      })).json();
      assert.equal(uiRes.verdict, "PASS");
      assert.ok(seenCookies.some((c) => c.name === "session"), "Expected addCookies from config.storageState in POST /api/batch");
    } finally {
      await studio.close();
    }

    const actionYml = await readFile(resolve("action.yml"), "utf8");
    const batchBlockMatch = actionYml.match(/elif \[\[ "\$mode" == "batch" \]\]; then([\s\S]*?)elif \[\[ "\$mode" == "launch-readiness" \]\]; then/);
    assert.ok(batchBlockMatch, "Expected mode == batch block in action.yml");
    assert.match(batchBlockMatch[1], /--storage-state "\$INPUT_STORAGE_STATE"/);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});
