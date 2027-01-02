import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { callMcpTool, startMcpServer } from "../bin/mcp.mjs";
import { encodePngRgba } from "../bin/png-pixel.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

async function makeTempRepo() {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-mcp-"));
  await exec("git", ["-C", dir, "init"]);
  await exec("git", ["-C", dir, "config", "user.name", "Test"]);
  await exec("git", ["-C", dir, "config", "user.email", "test@example.com"]);
  await writeFile(join(dir, "index.js"), "export const v = 1;\n");
  await exec("git", ["-C", dir, "add", "index.js"]);
  await exec("git", ["-C", dir, "commit", "-m", "init"]);
  return dir;
}

function makeUiPng() {
  const rgba = new Uint8Array(24 * 16 * 4);
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 24; x += 1) {
      const i = (y * 24 + x) * 4;
      rgba[i] = y < 8 ? 30 : 230;
      rgba[i + 1] = x < 12 ? 90 : 200;
      rgba[i + 2] = 160;
      rgba[i + 3] = 255;
    }
  }
  return encodePngRgba(24, 16, rgba);
}

function runMcpSession(repo, messages) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("node", [CLI, "mcp", "--repo", repo], { stdio: ["pipe", "pipe", "pipe"] });
    const stdoutChunks = [];
    const stderrChunks = [];
    child.stdout.on("data", (c) => stdoutChunks.push(c));
    child.stderr.on("data", (c) => stderrChunks.push(c));
    child.on("error", rejectPromise);
    child.on("close", (code) => {
      const out = Buffer.concat(stdoutChunks).toString("utf8").trim();
      const err = Buffer.concat(stderrChunks).toString("utf8");
      const responses = out ? out.split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
      resolvePromise({ code, responses, stderr: err });
    });

    for (const msg of messages) {
      child.stdin.write(typeof msg === "string" ? `${msg}\n` : `${JSON.stringify(msg)}\n`);
    }
    child.stdin.end();
  });
}

test("stdio MCP server handles initialize, tools/list, record -> status -> gate -> stale, pixel tools, and errors", async () => {
  const repo = await makeTempRepo();
  try {
    const uiPng = join(repo, ".proofrun-ui.png");
    const blankPng = join(repo, ".proofrun-blank.png");
    const solidWhite = new Uint8Array(24 * 16 * 4);
    solidWhite.fill(255);
    await writeFile(uiPng, makeUiPng());
    await writeFile(blankPng, encodePngRgba(24, 16, solidWhite));

    const firstPass = await runMcpSession(repo, [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "ping" },
      { jsonrpc: "2.0", id: 3, method: "tools/list" },
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "proofrun_status", arguments: {} } },
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "proofrun_gate", arguments: {} } },
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "proofrun_record", arguments: { command: ["node", "-e", "console.log('ok')"], name: "unit" } }
      },
      { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "proofrun_status", arguments: {} } },
      { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "proofrun_gate", arguments: {} } },
      { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "proofrun_pixel_check", arguments: { path: uiPng } } },
      { jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "proofrun_pixel_diff", arguments: { beforePath: uiPng, afterPath: blankPng } } },
      { jsonrpc: "2.0", id: 11, method: "unknown/method" },
      { jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "no_such_tool", arguments: {} } },
      "{not-valid-json"
    ]);

    assert.equal(firstPass.code, 0, firstPass.stderr);
    const byId = new Map(firstPass.responses.map((r) => [r.id, r]));

    assert.equal(byId.get(1).result.serverInfo.name, "proofrun");
    assert.deepEqual(byId.get(2).result, {});
    assert.deepEqual(
      byId.get(3).result.tools.map((t) => t.name),
      ["proofrun_record", "proofrun_status", "proofrun_gate", "proofrun_pixel_check", "proofrun_pixel_diff", "proofrun_baseline", "proofrun_compare", "proofrun_audit", "proofrun_verify_receipt", "proofrun_portfolio", "proofrun_doctor", "proofrun_check", "proofrun_fix_prompt", "proofrun_monitor", "proofrun_issue", "proofrun_flow", "proofrun_links", "proofrun_launch_readiness", "proofrun_card", "proofrun_sarif", "proofrun_batch", "proofrun_badge", "proofrun_ship"]
    );
    assert.equal(byId.get(4).result.structuredContent.status, "MISSING");
    assert.equal(byId.get(5).result.structuredContent.allow, false);
    assert.equal(byId.get(6).result.structuredContent.status, "PASSED");
    assert.equal(byId.get(7).result.structuredContent.status, "FRESH");
    assert.equal(byId.get(8).result.structuredContent.allow, true);
    assert.equal(byId.get(9).result.structuredContent.verdict, "NON_BLANK");
    assert.equal(byId.get(10).result.structuredContent.verdict, "VISUAL_DIFF_EXCEEDED");
    assert.deepEqual(byId.get(10).result.structuredContent.diffBounds, { x: 0, y: 0, width: 24, height: 16 });
    assert.ok(byId.get(10).result.structuredContent.regionSummary.top > 0);
    assert.ok(byId.get(10).result.structuredContent.regionSummary.bottom > 0);
    assert.equal(byId.get(11).error.code, -32601);
    assert.equal(byId.get(12).error.code, -32602);
    assert.equal(byId.get(null).error.code, -32700);

    // Edit repo after record -> status becomes STALE and gate blocks
    await writeFile(join(repo, "index.js"), "export const v = 2;\n");
    const secondPass = await runMcpSession(repo, [
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "proofrun_status", arguments: {} } },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "proofrun_gate", arguments: {} } }
    ]);
    assert.equal(secondPass.responses[0].result.structuredContent.status, "STALE");
    assert.ok(secondPass.responses[0].result.structuredContent.changedFiles.includes("index.js"));
    assert.equal(secondPass.responses[1].result.structuredContent.allow, false);
    assert.equal(secondPass.responses[1].result.structuredContent.decision, "BLOCK");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("MCP server also supports Content-Length header framing and CLI status exit codes", async () => {
  const repo = await makeTempRepo();
  try {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks = [];
    output.on("data", (c) => chunks.push(c));

    const serverDone = startMcpServer({ input, output, repo });
    const req = JSON.stringify({ jsonrpc: "2.0", id: 99, method: "ping" });
    input.end(`Content-Length: ${Buffer.byteLength(req, "utf8")}\r\n\r\n${req}`);
    await serverDone;

    const rawOut = Buffer.concat(chunks).toString("utf8");
    assert.match(rawOut, /^Content-Length: \d+\r\n\r\n/);
    const body = JSON.parse(rawOut.split("\r\n\r\n")[1]);
    assert.equal(body.id, 99);
    assert.deepEqual(body.result, {});

    // CLI status: missing -> 3, record -> fresh (0), edit -> stale (2)
    let missingCode = 0;
    try {
      await exec("node", [CLI, "status", "--repo", repo, "--json"]);
    } catch (err) {
      missingCode = err.code;
      assert.equal(JSON.parse(err.stdout).status, "MISSING");
    }
    assert.equal(missingCode, 3);

    await exec("node", [CLI, "record", "--repo", repo, "--", "node", "-e", "process.exit(0)"]);
    const freshOut = await exec("node", [CLI, "status", "--repo", repo, "--json"]);
    assert.equal(JSON.parse(freshOut.stdout).status, "FRESH");

    await writeFile(join(repo, "index.js"), "export const v = 99;\n");
    let staleCode = 0;
    try {
      await exec("node", [CLI, "status", "--repo", repo, "--json"]);
    } catch (err) {
      staleCode = err.code;
      assert.equal(JSON.parse(err.stdout).status, "STALE");
    }
    assert.equal(staleCode, 2);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_compare exposes diffBounds and regionSummary per surface", async () => {
  const repo = await makeTempRepo();
  try {
    const makeFrame = (isAfter) => {
      const w = 30;
      const h = 30;
      const rgba = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const i = (y * w + x) * 4;
          const isHeader = y < 5;
          const isCta = x >= 6 && x <= 15 && y >= 12 && y <= 17;
          if (isHeader) {
            rgba[i] = 20; rgba[i + 1] = 30; rgba[i + 2] = 50; rgba[i + 3] = 255;
          } else if (isCta) {
            rgba[i] = isAfter ? 239 : 49;
            rgba[i + 1] = isAfter ? 68 : 130;
            rgba[i + 2] = isAfter ? 68 : 246;
            rgba[i + 3] = 255;
          } else {
            rgba[i] = 250; rgba[i + 1] = 250; rgba[i + 2] = 250; rgba[i + 3] = 255;
          }
        }
      }
      return encodePngRgba(w, h, rgba);
    };

    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => {
            let currentUrl = "";
            return {
              on() {},
              async goto(url) { currentUrl = url; return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "MCP Spatial"; },
              url() { return currentUrl; },
              async evaluate() { return { broken: 0, overflow: 0 }; },
              async screenshot({ path }) {
                const png = makeFrame(currentUrl.includes("after"));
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

    const result = await callMcpTool(
      "proofrun_compare",
      { beforeUrl: "https://before.local/", afterUrl: "https://after.local/", mobile: false },
      { repo, launcher: fakeLauncher }
    );

    assert.equal(result.verdict, "PASS");
    assert.equal(result.surfaces.length, 1);
    assert.deepEqual(result.surfaces[0].diffBounds, { x: 6, y: 12, width: 10, height: 6 });
    assert.equal(result.surfaces[0].diffRegions.length, 1);
    assert.deepEqual(result.surfaces[0].diffRegions[0], {
      x: 6, y: 12, width: 10, height: 6, diffPixels: 60, share: 1, band: "middle"
    });
    assert.equal(result.surfaces[0].aaPixels, 0);
    assert.deepEqual(result.surfaces[0].regionSummary, { top: 0, middle: 1, bottom: 0 });
    assert.deepEqual(result.surfaces[0].domAudit, {
      clippedCount: 0,
      occludedCount: 0,
      lowContrastCount: 0,
      brokenCopyCount: 0,
      smallTargetCount: 0,
      unlabeledControlCount: 0,
      deadLinkCount: 0,
      launchMetaIssueCount: 0,
      seoStructureCount: 0,
      missingAltCount: 0,
      missingFocusOutlineCount: 0,
      keyboardTrapCount: 0,
      heavyAssetCount: 0,
      mixedContentCount: 0,
      leakedSecretCount: 0,
      insecureFormCount: 0,
      supabaseDetected: false,
      supabaseProjectUrl: null,
      securityProbeCount: 0,
      missingSecurityHeaderCount: 0,
      insecureCookieCount: 0,
      robotsDisallowAll: false,
      missingAutocompleteCount: 0,
      slopCount: 0,
      focusScore: 100,
      webVitals: {
        lcpMs: null,
        lcpElement: null,
        lcpTag: null,
        lcpLazyLoaded: false,
        lcpFetchPriority: null,
        ttfbMs: null
      },
      securityHeaders: {
        inspected: false,
        grade: null,
        present: [],
        missing: [],
        hasHsts: false,
        hasCsp: false,
        hasClickjackingDefense: false,
        hasNosniff: false,
        hasReferrerPolicy: false
      },
      launchReadiness: {
        inspected: false,
        hasRobotsTxt: false,
        blocksAllCrawlers: false,
        hasSitemapDirective: false,
        hasLlmsTxt: false
      },
      socialPreview: null,
      clippedElements: [],
      occludedCtas: [],
      lowContrastElements: [],
      brokenCopyElements: [],
      smallTargets: [],
      unlabeledControls: [],
      deadLinks: [],
      launchMetaIssues: [],
      seoStructureIssues: [],
      missingAltImages: [],
      missingFocusOutlines: [],
      keyboardTraps: [],
      heavyAssets: [],
      mixedContentItems: [],
      leakedSecrets: [],
      insecureForms: [],
      securityProbes: [],
      missingSecurityHeaders: [],
      insecureCookies: [],
      missingAutocompleteInputs: [],
      slopFindings: []
    });
    assert.equal(result.fixPrompt, null);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_compare surfaces domAudit failures and compiled fixPrompt", async () => {
  const repo = await makeTempRepo();
  try {
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => {
            let currentUrl = "";
            return {
              on() {},
              async goto(url) { currentUrl = url; return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "DOM Fail"; },
              url() { return currentUrl; },
              async evaluate() {
                const isAfter = currentUrl.includes("after");
                return {
                  broken: 0,
                  overflow: 0,
                  clippedElements: isAfter ? [{ tag: "h1", selector: "h1.hero", text: "Headline", axis: "x", overflowPx: 22, rect: { x: 8, y: 12, width: 100, height: 28 } }] : [],
                  occludedCtas: isAfter ? [{ tag: "button", selector: "button#buy", text: "Buy", occludedBy: "div.banner", rect: { x: 10, y: 200, width: 120, height: 40 } }] : []
                };
              },
              async screenshot({ path }) {
                const png = makeUiPng();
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

    const result = await callMcpTool(
      "proofrun_compare",
      { beforeUrl: "https://before.local/", afterUrl: "https://after.local/", mobile: false },
      { repo, launcher: fakeLauncher }
    );
    assert.equal(result.verdict, "FAIL");
    assert.equal(result.surfaces[0].domAudit.occludedCount, 1);
    assert.equal(result.surfaces[0].domAudit.clippedCount, 1);
    assert.equal(typeof result.fixPrompt, "string");
    assert.match(result.fixPrompt, /button#buy/);
    assert.match(result.fixPrompt, /h1\.hero/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_audit runs multi-route audit and returns healthScore and master fixPrompt", async () => {
  const repo = await makeTempRepo();
  try {
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => {
            let currentUrl = "";
            return {
              on() {},
              async goto(url) { currentUrl = url; return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "Audit MCP"; },
              url() { return currentUrl; },
              async evaluate() {
                const isPricing = currentUrl.includes("/pricing");
                return { broken: 0, overflow: isPricing ? 28 : 0, clippedElements: [], occludedCtas: [] };
              },
              async screenshot({ path }) {
                const png = makeUiPng();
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

    const baselinePath = join(repo, "baseline-audit.json");
    await writeFile(baselinePath, JSON.stringify({ kind: "proofrun-site-audit", healthScore: 100, grade: "A", routes: [] }), "utf8");

    const result = await callMcpTool(
      "proofrun_audit",
      {
        afterUrl: "https://after.local",
        routes: ["/", "/pricing"],
        mobile: false,
        brand: "Soluni",
        client: "Acme Corp",
        sarif: true,
        receipt: true,
        baselineAudit: baselinePath,
        maxScoreDrop: 0
      },
      { repo, launcher: fakeLauncher }
    );
    assert.equal(result.verdict, "FAIL");
    assert.equal(result.routes.length, 2);
    assert.ok(typeof result.healthScore === "number" && result.healthScore < 100);
    assert.match(result.fixPrompt, /\/pricing/);
    assert.deepEqual(result.branding, { brand: "Soluni", client: "Acme Corp" });
    assert.match(result.cardPath ?? "", /qa-card\.svg$/);
    assert.match(result.sarifPath ?? "", /results\.sarif$/);
    assert.match(result.receiptPath ?? "", /signoff\.json$/);
    assert.match(result.signoffHtmlPath ?? "", /signoff\.html$/);
    const verifiedMcp = await callMcpTool("proofrun_verify_receipt", { receiptPath: result.receiptPath }, { repo });
    assert.equal(verifiedMcp.ok, true);
    assert.deepEqual(verifiedMcp.branding, { brand: "Soluni", client: "Acme Corp" });
    const parsedReceipt = JSON.parse(await readFile(result.receiptPath, "utf8"));
    const tamperedMcp = await callMcpTool("proofrun_verify_receipt", { receipt: { ...parsedReceipt, verdict: "PASS" } }, { repo });
    assert.equal(tamperedMcp.ok, false);
    assert.match(tamperedMcp.reason, /digest mismatch/i);
    assert.equal(result.scoreComparison?.gatePassed, false);
    assert.equal(result.scoreComparison?.baselineScore, 100);
    const auditManifest = JSON.parse(await readFile(result.auditPath, "utf8"));
    assert.deepEqual(auditManifest.branding, { brand: "Soluni", client: "Acme Corp" });
    assert.match(result.badgePath ?? "", /badge\.svg$/);
    assert.match(result.cardPath ?? "", /qa-card\.svg$/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("root server.json satisfies MCP Registry manifest contract and stays synced with package.json", async () => {
  const [serverRaw, pkgRaw] = await Promise.all([
    readFile("server.json", "utf8"),
    readFile("package.json", "utf8")
  ]);
  const manifest = JSON.parse(serverRaw);
  const pkg = JSON.parse(pkgRaw);

  assert.match(manifest.$schema, /static\.modelcontextprotocol\.io\/schemas\/.*\/server\.schema\.json/);
  assert.equal(manifest.name, "io.github.solve-for-x-labs/proofrun");
  assert.equal(pkg.mcpName, manifest.name, "package.json mcpName must match server.json name for Official MCP Registry verification");
  assert.ok(typeof manifest.description === "string" && manifest.description.length > 0 && manifest.description.length <= 100, "server.json description must be <= 100 chars for Official MCP Registry");
  assert.equal(manifest.version, pkg.version, "server.json version must stay synced with package.json");
  assert.ok(pkg.files.includes("server.json"), "package.json files must include server.json");
  assert.equal(manifest.repository?.source, "github");
  assert.match(manifest.repository?.url ?? "", /github\.com\/solve-for-x-labs\/proofrun/);
  assert.ok(Array.isArray(manifest.packages) && manifest.packages.length >= 1);

  const npmPkg = manifest.packages.find((p) => p.registryType === "npm");
  assert.ok(npmPkg, "server.json must declare an npm package entry");
  assert.equal(npmPkg.identifier, pkg.name);
  assert.equal(npmPkg.version, pkg.version);
  assert.equal(npmPkg.transport?.type, "stdio");
  assert.deepEqual(npmPkg.packageArguments, [{ type: "positional", value: "mcp" }]);
});

test("callMcpTool proofrun_portfolio aggregates client audit bundles into portfolio.html and portfolio.json", async () => {
  const repo = await makeTempRepo();
  try {
    const clientDir = join(repo, "clients", "acme");
    await mkdir(clientDir, { recursive: true });
    await writeFile(
      join(clientDir, "audit.json"),
      JSON.stringify({
        kind: "proofrun-site-audit",
        verdict: "PASS",
        healthScore: 96,
        grade: "A",
        afterOrigin: "https://acme.example.com",
        branding: { brand: "Soluni", client: "Acme" },
        routes: [
          {
            route: "/",
            verdict: "PASS",
            surfaces: [{ id: "desktop", ok: true, issues: [] }]
          }
        ]
      })
    );

    const toolRes = await callMcpTool(
      "proofrun_portfolio",
      {
        paths: ["clients/acme/audit.json"],
        brand: "Soluni",
        title: "Soluni Client QA",
        lang: "en",
        receipt: true,
        outDir: ".proofrun/portfolio-out"
      },
      { repo }
    );
    assert.equal(toolRes.verdict, "PASS");
    assert.equal(toolRes.averageScore, 96);
    assert.equal(toolRes.overallGrade, "A");
    assert.equal(toolRes.projectCount, 1);
    assert.match(toolRes.htmlPath, /portfolio\.html$/);
    assert.match(toolRes.jsonPath, /portfolio\.json$/);
    assert.match(toolRes.receiptPath ?? "", /portfolio-signoff\.json$/);
    assert.match(toolRes.receiptHtmlPath ?? "", /portfolio-signoff\.html$/);
    const html = await readFile(toolRes.htmlPath, "utf8");
    assert.match(html, /Soluni Client QA/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_doctor inspects environment, proofrun.config.json, and optional target URL", async () => {
  const repo = await makeTempRepo();
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      url: "http://127.0.0.1:3000",
      brand: "Soluni",
      minScore: 90,
      viewports: ["mobile:375x812", "desktop:1440x900"]
    }), "utf8");

    const res = await callMcpTool(
      "proofrun_doctor",
      { lang: "en" },
      { repo }
    );
    assert.equal(res.kind, "proofrun-doctor");
    assert.ok(Array.isArray(res.checks));
    const cfg = res.checks.find((c) => c.id === "config");
    assert.equal(cfg?.status, "PASS");
    assert.match(cfg?.detail ?? "", /2 viewports/);
    assert.equal(typeof res.summary, "string");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_check verifies a URL with viewports and proofrun.config.json fallback", async () => {
  const repo = await makeTempRepo();
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      url: "https://check.local/",
      viewports: ["mobile:375x812", "tablet:768x1024"],
      lang: "en"
    }), "utf8");

    const visitedViewports = [];
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async (opts) => {
          visitedViewports.push(opts?.viewport);
          return {
            newPage: async () => ({
              on() {},
              async goto() { return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "Check MCP"; },
              url() { return "https://check.local/"; },
              async evaluate() { return { broken: 0, overflow: 0 }; },
              async screenshot({ path }) {
                const png = makeUiPng();
                await writeFile(path, png);
                return png;
              }
            }),
            async close() {}
          };
        },
        async close() {}
      })
    });

    const res = await callMcpTool(
      "proofrun_check",
      {},
      { repo, launcher: fakeLauncher }
    );
    assert.equal(res.verdict, "PASS");
    assert.equal(res.url, "https://check.local/");
    assert.deepEqual(visitedViewports, [
      { width: 375, height: 812 },
      { width: 768, height: 1024 }
    ]);
    assert.match(res.evidencePath, /evidence\.json$/);
    assert.match(res.reportPath, /report\.html$/);
    assert.equal(res.steps.length, 2);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_fix_prompt compiles tool-specific prompt with default manifest fallback", async () => {
  const repo = await makeTempRepo();
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      targetTool: "cursor",
      lang: "en"
    }), "utf8");
    const auditDir = join(repo, ".proofrun", "audit");
    await mkdir(auditDir, { recursive: true });
    await writeFile(join(auditDir, "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      verdict: "FAIL",
      afterOrigin: "https://app.local",
      routes: [
        {
          route: "/pricing",
          verdict: "FAIL",
          surfaces: [
            {
              id: "mobile",
              labelEn: "Mobile",
              ok: false,
              viewport: { width: 390, height: 844 },
              overflowPx: 24,
              issues: ["Horizontal overflow (24px)"],
              domAudit: {
                clippedCount: 0,
                occludedCount: 1,
                clippedElements: [],
                occludedCtas: [{ tag: "button", selector: "button#cta", text: "Upgrade", occludedBy: "div.sticky-bar" }]
              }
            }
          ]
        }
      ]
    }), "utf8");

    const res = await callMcpTool("proofrun_fix_prompt", {}, { repo });
    assert.equal(res.verdict, "FAIL");
    assert.equal(res.targetTool, "cursor");
    assert.equal(res.lang, "en");
    assert.match(res.manifestPath, /\.proofrun\/audit\/audit\.json$/);
    assert.match(res.prompt, /In Cursor/);
    assert.match(res.prompt, /button#cta/);
    assert.match(res.prompt, /\/pricing/);

    await rm(auditDir, { recursive: true, force: true });
    const monitorDir = join(repo, ".proofrun", "monitor");
    await mkdir(monitorDir, { recursive: true });
    await writeFile(join(monitorDir, "monitor.json"), JSON.stringify({
      kind: "proofrun-monitor-ledger",
      target: "https://prod.local",
      sla: { totalRuns: 3, passRuns: 2, failRuns: 1, slaPercent: 66.7, consecutiveFailures: 1, latestVerdict: "FAIL" },
      latest: { verdict: "FAIL", healthScore: 61, grade: "D", auditPath: ".proofrun/monitor/runs/run-3/audit.json" },
      recentEntries: [{ checkedAt: "2026-12-24T14:00:00.000Z", verdict: "FAIL", healthScore: 61, grade: "D" }]
    }), "utf8");
    const monitorRes = await callMcpTool("proofrun_fix_prompt", {}, { repo });
    assert.equal(monitorRes.verdict, "FAIL");
    assert.match(monitorRes.manifestPath, /\.proofrun\/monitor\/monitor\.json$/);
    assert.match(monitorRes.prompt, /66\.7%/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_monitor tracks SLA history and transition state", async () => {
  const repo = await makeTempRepo();
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      url: "https://prod.local/",
      routes: ["/"],
      minScore: 80
    }), "utf8");

    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            async goto() { return { status: () => 200 }; },
            async waitForTimeout() {},
            async title() { return "Prod Monitor"; },
            url() { return "https://prod.local/"; },
            async evaluate() { return { broken: 0, overflow: 0, clippedElements: [], occludedCtas: [] }; },
            async screenshot({ path }) {
              const png = makeUiPng();
              await writeFile(path, png);
              return png;
            }
          }),
          async close() {}
        }),
        async close() {}
      })
    });

    const r1 = await callMcpTool("proofrun_monitor", { mobile: false, lang: "en" }, { repo, launcher: fakeLauncher });
    assert.equal(r1.verdict, "PASS");
    assert.equal(r1.sla.totalRuns, 1);
    assert.equal(r1.sla.slaPercent, 100);
    assert.equal(r1.sla.transition, "INITIAL_PASS");
    assert.match(r1.monitorPath, /monitor\.json$/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_launch_readiness inspects robots.txt and llms.txt", async () => {
  const { createServer } = await import("node:http");
  const srv = createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("User-agent: *\nDisallow: /\n");
      return;
    }
    if (req.url === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("# My App\n> Complete production summary for AI agents.\n");
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();
  const repo = await makeTempRepo();
  try {
    const res = await callMcpTool(
      "proofrun_launch_readiness",
      { url: `http://127.0.0.1:${port}/`, strict: true },
      { repo }
    );
    assert.equal(res.inspected, true);
    assert.equal(res.hasRobotsTxt, true);
    assert.equal(res.blocksAllCrawlers, true);
    assert.equal(res.hasLlmsTxt, true);
    assert.ok(Array.isArray(res.findings) && res.findings.length >= 1);
  } finally {
    await rm(repo, { recursive: true, force: true });
    await new Promise((resolve) => srv.close(resolve));
  }
});

test("callMcpTool proofrun_fix_prompt and proofrun_issue fall back to portfolio, links, and evidence manifests", async () => {
  const repo = await makeTempRepo();
  try {
    const portfolioDir = join(repo, ".proofrun", "portfolio");
    await mkdir(portfolioDir, { recursive: true });
    await writeFile(join(portfolioDir, "portfolio.json"), JSON.stringify({
      kind: "proofrun-portfolio",
      verdict: "FAIL",
      projects: [{ name: "Client A", verdict: "FAIL", healthScore: 62, grade: "D", issues: ["Header overflow"] }]
    }), "utf8");

    const portfolioFix = await callMcpTool("proofrun_fix_prompt", {}, { repo });
    assert.match(portfolioFix.manifestPath, /\.proofrun\/portfolio\/portfolio\.json$/);
    const portfolioIssue = await callMcpTool("proofrun_issue", { dryRun: true }, { repo });
    assert.equal(portfolioIssue.dryRun, true);
    assert.ok(portfolioIssue.title);

    await rm(portfolioDir, { recursive: true, force: true });
    const linksDir = join(repo, ".proofrun", "links");
    await mkdir(linksDir, { recursive: true });
    await writeFile(join(linksDir, "links.json"), JSON.stringify({
      kind: "proofrun-links",
      verdict: "FAIL",
      target: "https://app.local/",
      brokenCount: 1,
      broken: [{ url: "https://app.local/missing", status: 404, sourcePage: "https://app.local/", text: "Missing" }]
    }), "utf8");

    const linksFix = await callMcpTool("proofrun_fix_prompt", {}, { repo });
    assert.match(linksFix.manifestPath, /\.proofrun\/links\/links\.json$/);
    const linksIssue = await callMcpTool("proofrun_issue", { dryRun: true }, { repo });
    assert.equal(linksIssue.dryRun, true);
    assert.ok(linksIssue.title);

    await rm(linksDir, { recursive: true, force: true });
    await writeFile(join(repo, ".proofrun", "evidence.json"), JSON.stringify({
      kind: "proofrun-evidence",
      verdict: "FAIL",
      command: ["npm", "test"],
      exitCode: 1,
      repo: "."
    }), "utf8");

    const evidenceFix = await callMcpTool("proofrun_fix_prompt", {}, { repo });
    assert.match(evidenceFix.manifestPath, /\.proofrun\/evidence\.json$/);
    const evidenceIssue = await callMcpTool("proofrun_issue", { dryRun: true }, { repo });
    assert.equal(evidenceIssue.dryRun, true);
    assert.ok(evidenceIssue.title);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_card and proofrun_sarif generate branded SVG cards and SARIF 2.1.0 with fallback", async () => {
  const repo = await makeTempRepo();
  try {
    const linksDir = join(repo, ".proofrun", "links");
    await mkdir(linksDir, { recursive: true });
    await writeFile(join(linksDir, "links.json"), JSON.stringify({
      kind: "proofrun-link-audit",
      entryUrl: "https://client.local/",
      verdict: "FAIL",
      healthScore: 72,
      grade: "C",
      pagesCrawled: 3,
      linksChecked: 12,
      brokenCount: 1,
      brokenLinks: [
        { url: "https://client.local/broken", kind: "link", status: 404, isExternal: false, foundOn: ["https://client.local/"] }
      ]
    }), "utf8");

    const cardRes = await callMcpTool("proofrun_card", { brand: "Soluni", client: "Acme", theme: "dark", lang: "en" }, { repo });
    assert.match(cardRes.manifestPath, /\.proofrun\/links\/links\.json$/);
    assert.match(cardRes.outPath, /qa-card\.svg$/);
    assert.equal(cardRes.metrics.healthScore, 72);
    const svg = await readFile(cardRes.outPath, "utf8");
    assert.match(svg, /<svg\b/);
    assert.match(svg, /Soluni/);

    const sarifRes = await callMcpTool("proofrun_sarif", {}, { repo });
    assert.match(sarifRes.manifestPath, /\.proofrun\/links\/links\.json$/);
    assert.match(sarifRes.outPath, /results\.sarif$/);
    assert.equal(sarifRes.resultCount, 1);
    const sarif = JSON.parse(await readFile(sarifRes.outPath, "utf8"));
    assert.equal(sarif.version, "2.1.0");
    assert.equal(sarif.runs[0].results[0].ruleId, "proofrun/broken-link");

    const badgeRes = await callMcpTool("proofrun_badge", { style: "flat-square", label: "QA" }, { repo });
    assert.match(badgeRes.manifestPath, /\.proofrun\/links\/links\.json$/);
    assert.match(badgeRes.outPath, /badge\.svg$/);
    const badgeSvg = await readFile(badgeRes.outPath, "utf8");
    assert.match(badgeSvg, /<svg\b/);
    assert.match(badgeSvg, /QA/);

    await rm(linksDir, { recursive: true, force: true });
    const batchDir = join(repo, ".proofrun", "batch");
    await mkdir(batchDir, { recursive: true });
    await writeFile(join(batchDir, "portfolio.json"), JSON.stringify({
      kind: "proofrun-portfolio-rollup",
      branding: { brand: "Soluni" },
      verdict: "FAIL",
      averageScore: 78,
      overallGrade: "C",
      projects: [{ client: "BatchClient", verdict: "FAIL", healthScore: 78, grade: "C", auditPath: "a.json", issues: ["CTA occluded"] }]
    }), "utf8");
    const batchCard = await callMcpTool("proofrun_card", { lang: "en" }, { repo });
    assert.match(batchCard.manifestPath, /\.proofrun\/batch\/portfolio\.json$/);
    const batchBadge = await callMcpTool("proofrun_badge", {}, { repo });
    assert.match(batchBadge.manifestPath, /\.proofrun\/batch\/portfolio\.json$/);
    const batchSarif = await callMcpTool("proofrun_sarif", {}, { repo });
    assert.match(batchSarif.manifestPath, /\.proofrun\/batch\/portfolio\.json$/);

    await rm(batchDir, { recursive: true, force: true });
    const shipAuditDir = join(repo, ".proofrun", "ship", "audit");
    await mkdir(shipAuditDir, { recursive: true });
    await writeFile(join(shipAuditDir, "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://ship.local",
      verdict: "FAIL",
      healthScore: 82,
      grade: "B",
      routes: [{ route: "/", verdict: "FAIL", surfaces: [{ id: "mobile", ok: false, issues: ["Overflow"] }] }]
    }), "utf8");
    const shipCard = await callMcpTool("proofrun_card", { lang: "en" }, { repo });
    assert.match(shipCard.manifestPath, /\.proofrun\/ship\/audit\/audit\.json$/);
    const shipBadge = await callMcpTool("proofrun_badge", {}, { repo });
    assert.match(shipBadge.manifestPath, /\.proofrun\/ship\/audit\/audit\.json$/);
    const shipSarif = await callMcpTool("proofrun_sarif", {}, { repo });
    assert.match(shipSarif.manifestPath, /\.proofrun\/ship\/audit\/audit\.json$/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_verify_receipt resolves default signoff.json when receiptPath is omitted", async () => {
  const { buildSignOffReceipt } = await import("../bin/receipt.mjs");
  const repo = await makeTempRepo();
  try {
    const auditDir = join(repo, ".proofrun", "audit");
    await mkdir(auditDir, { recursive: true });
    const receipt = buildSignOffReceipt({
      kind: "proofrun-site-audit",
      afterOrigin: "https://audit.local",
      verdict: "PASS",
      healthScore: 100,
      grade: "A",
      branding: { brand: "Soluni" }
    });
    await writeFile(join(auditDir, "signoff.json"), JSON.stringify(receipt, null, 2), "utf8");

    const res = await callMcpTool("proofrun_verify_receipt", {}, { repo });
    assert.equal(res.ok, true);
    assert.match(res.receiptPath, /\.proofrun\/audit\/signoff\.json$/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_portfolio auto-discovers .proofrun manifests when paths is omitted", async () => {
  const repo = await makeTempRepo();
  try {
    await mkdir(join(repo, ".proofrun", "audit"), { recursive: true });
    await mkdir(join(repo, ".proofrun", "compare"), { recursive: true });
    await writeFile(join(repo, ".proofrun", "audit", "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://site-a.local",
      verdict: "PASS",
      healthScore: 98,
      grade: "A",
      routes: [{ route: "/", verdict: "PASS", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    }), "utf8");
    await writeFile(join(repo, ".proofrun", "compare", "compare.json"), JSON.stringify({
      kind: "proofrun-visual-compare",
      afterUrl: "https://site-b.local/",
      verdict: "PASS",
      surfaces: [{ id: "desktop", ok: true, diffPercent: 0, issues: [] }]
    }), "utf8");

    const res = await callMcpTool("proofrun_portfolio", { brand: "Soluni" }, { repo });
    assert.equal(res.verdict, "PASS");
    assert.equal(res.projectCount, 2);
    assert.match(res.jsonPath, /portfolio\.json$/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_fix_prompt and proofrun_card prefer .proofrun/ship/ship.json over .proofrun/ship/audit/audit.json", async () => {
  const repo = await makeTempRepo();
  try {
    await mkdir(join(repo, ".proofrun", "ship", "audit"), { recursive: true });
    await writeFile(join(repo, ".proofrun", "ship", "audit", "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://ship.local",
      verdict: "PASS",
      healthScore: 100,
      grade: "A",
      routes: [{ route: "/", verdict: "PASS", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    }), "utf8");
    await writeFile(join(repo, ".proofrun", "ship", "ship.json"), JSON.stringify({
      kind: "proofrun-ship-check",
      targetUrl: "https://ship.local/",
      verdict: "FAIL",
      shipDecision: "DO_NOT_SHIP",
      healthScore: 72,
      grade: "C",
      totalIssues: 1,
      pillars: [
        { id: "links", labelEn: "Broken Links", status: "FAIL", issueCount: 1, detailEn: "1 broken link" }
      ]
    }), "utf8");

    const fix = await callMcpTool("proofrun_fix_prompt", { lang: "en" }, { repo });
    assert.equal(fix.verdict, "FAIL");
    assert.match(fix.prompt, /1 broken link/);
    const card = await callMcpTool("proofrun_card", { lang: "en" }, { repo });
    assert.match(card.manifestPath, /\.proofrun[\/\\]ship[\/\\]ship\.json$/);
    const badge = await callMcpTool("proofrun_badge", {}, { repo });
    assert.match(badge.manifestPath, /\.proofrun[\/\\]ship[\/\\]ship\.json$/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("proofrun_batch and proofrun_ship MCP schemas declare viewports, webhookUrl, notifyOn, and storageState", async () => {
  const { MCP_TOOLS } = await import("../bin/mcp.mjs");
  const batchTool = MCP_TOOLS.find((t) => t.name === "proofrun_batch");
  const shipTool = MCP_TOOLS.find((t) => t.name === "proofrun_ship");
  assert.ok(batchTool && shipTool);
  for (const key of ["viewports", "webhookUrl", "notifyOn"]) {
    assert.ok(batchTool.inputSchema.properties[key], `proofrun_batch schema missing ${key}`);
    assert.ok(shipTool.inputSchema.properties[key], `proofrun_ship schema missing ${key}`);
  }
  assert.ok(shipTool.inputSchema.properties.storageState, "proofrun_ship schema missing storageState");
});

test("callMcpTool proofrun_portfolio reads brand, minScore, receipt, sarif, and lang from proofrun.config.json", async () => {
  const repo = await makeTempRepo();
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      brand: "Soluni",
      minScore: 95,
      receipt: true,
      sarif: true,
      lang: "ko"
    }), "utf8");
    await mkdir(join(repo, ".proofrun", "audit"), { recursive: true });
    await writeFile(join(repo, ".proofrun", "audit", "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://client.example.com",
      verdict: "PASS",
      healthScore: 92,
      grade: "A",
      routes: [{ route: "/", verdict: "PASS", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    }), "utf8");

    const res = await callMcpTool("proofrun_portfolio", {}, { repo });
    assert.equal(res.minScore, 95);
    assert.equal(res.gatePassed, false);
    assert.equal(res.verdict, "FAIL");
    assert.ok(res.receiptPath, "expected receiptPath from config.receipt");
    assert.ok(res.sarifPath, "expected sarifPath from config.sarif");
    const reportJson = JSON.parse(await readFile(res.jsonPath, "utf8"));
    assert.equal(reportJson.brand, "Soluni");
    const md = await readFile(res.markdownPath, "utf8");
    assert.match(md, /브랜드|통과율/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_ship declares maxRoutes, reads afterUrl from proofrun.config.json, and returns notification", async () => {
  const { MCP_TOOLS } = await import("../bin/mcp.mjs");
  const shipTool = MCP_TOOLS.find((t) => t.name === "proofrun_ship");
  assert.ok(shipTool.inputSchema.properties.maxRoutes, "proofrun_ship schema missing maxRoutes");

  const repo = await makeTempRepo();
  const { createServer } = await import("node:http");
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html><head><title>Ship OK</title><meta name=\"description\" content=\"Clean ship page\"></head><body><main><h1>Ship OK</h1><p>Clean layout</p></main></body></html>");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      afterUrl: `http://127.0.0.1:${port}/`,
      webhookUrl: "https://example.com/webhook",
      notifyOn: "never"
    }), "utf8");

    const res = await callMcpTool("proofrun_ship", { maxRoutes: 2 }, { repo });
    assert.ok(res.shipPath, "expected shipPath");
    assert.ok(res.notification, "expected notification field in proofrun_ship result");
    assert.equal(res.notification.skipped, true);
  } finally {
    server.close();
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_flow and proofrun_launch_readiness read defaults from proofrun.config.json", async () => {
  const repo = await makeTempRepo();
  const { createServer } = await import("node:http");
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html><head><title>Flow OK</title><meta name=\"description\" content=\"Clean flow page\"></head><body><main><h1>Flow OK</h1></main></body></html>");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      afterUrl: `http://127.0.0.1:${port}/`,
      mobile: false,
      brand: "Soluni",
      receipt: true
    }), "utf8");

    const lr = await callMcpTool("proofrun_launch_readiness", {}, { repo });
    assert.equal(lr.origin, `http://127.0.0.1:${port}`);

    const flowRes = await callMcpTool("proofrun_flow", {
      flow: { name: "Cfg Flow", steps: [{ action: "audit-checkpoint", label: "Check" }] }
    }, { repo });
    assert.ok(flowRes.receiptPath, "expected receiptPath from config.receipt");
    assert.equal(flowRes.surfaces.length, 1);
    const resultJson = JSON.parse(await readFile(flowRes.resultPath, "utf8"));
    assert.equal(resultJson.branding?.brand, "Soluni");
  } finally {
    server.close();
    await rm(repo, { recursive: true, force: true });
  }
});

test("callMcpTool proofrun_compare and proofrun_audit read storageState and legacy webhook from proofrun.config.json", async () => {
  const repo = await makeTempRepo();
  try {
    await mkdir(join(repo, ".proofrun"), { recursive: true });
    await writeFile(join(repo, ".proofrun", "auth.json"), JSON.stringify({
      cookies: [{ name: "sid", value: "tok123", url: "https://auth.example.local" }],
      origins: []
    }), "utf8");
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      afterUrl: "https://auth.example.local",
      mobile: false,
      storageState: ".proofrun/auth.json",
      webhookUrl: "https://example.com/webhook",
      notifyOn: "never"
    }), "utf8");

    const cookieCalls = [];
    const spyingLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          async addCookies(cookies) { cookieCalls.push(...cookies); },
          newPage: async () => {
            let currentUrl = "";
            return {
              on() {},
              async goto(url) { currentUrl = url; return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "Auth OK"; },
              url() { return currentUrl; },
              async evaluate() { return { broken: 0, overflow: 0 }; },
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

    await callMcpTool("proofrun_compare", { beforeUrl: "https://before.example.local" }, { repo, launcher: spyingLauncher });
    assert.equal(cookieCalls.filter((c) => c.name === "sid").length, 2, "proofrun_compare must apply config.storageState");

    const auditRes = await callMcpTool("proofrun_audit", {}, { repo, launcher: spyingLauncher });
    assert.equal(cookieCalls.filter((c) => c.name === "sid").length, 3, "proofrun_audit must apply config.storageState");
    assert.ok(auditRes.notification, "proofrun_audit must read legacy config.webhook");
    assert.equal(auditRes.notification.skipped, true);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("proofrun_audit and proofrun_doctor honor lang from args and proofrun.config.json", async () => {
  const { MCP_TOOLS } = await import("../bin/mcp.mjs");
  const auditTool = MCP_TOOLS.find((t) => t.name === "proofrun_audit");
  assert.ok(auditTool.inputSchema.properties.lang, "proofrun_audit schema missing lang");

  const repo = await makeTempRepo();
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      afterUrl: "https://lang.example.local",
      mobile: false,
      lang: "ko"
    }), "utf8");

    const docRes = await callMcpTool("proofrun_doctor", {}, { repo });
    assert.match(docRes.summary, /확인/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("proofrun_badge reads brand as default label from proofrun.config.json", async () => {
  const repo = await makeTempRepo();
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      brand: "Soluni"
    }), "utf8");
    await mkdir(join(repo, ".proofrun", "audit"), { recursive: true });
    await writeFile(join(repo, ".proofrun", "audit", "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://badge.local",
      verdict: "PASS",
      healthScore: 100,
      grade: "A",
      routes: [{ route: "/", verdict: "PASS", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    }), "utf8");

    const badgeRes = await callMcpTool("proofrun_badge", {}, { repo });
    const svg = await readFile(badgeRes.outPath, "utf8");
    assert.match(svg, /Soluni/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("proofrun_ship MCP schema declares strictSecurityProbes", async () => {
  const { MCP_TOOLS } = await import("../bin/mcp.mjs");
  const shipTool = MCP_TOOLS.find((t) => t.name === "proofrun_ship");
  assert.ok(shipTool.inputSchema.properties.strictSecurityProbes, "proofrun_ship schema missing strictSecurityProbes");
});

test("proofrun_compare declares fullPage, lang, and outDir and honors config.lang/outDir", async () => {
  const { MCP_TOOLS } = await import("../bin/mcp.mjs");
  const cmpTool = MCP_TOOLS.find((t) => t.name === "proofrun_compare");
  assert.ok(cmpTool.inputSchema.properties.fullPage, "proofrun_compare schema missing fullPage");
  assert.ok(cmpTool.inputSchema.properties.lang, "proofrun_compare schema missing lang");
  assert.ok(cmpTool.inputSchema.properties.outDir, "proofrun_compare schema missing outDir");

  const repo = await makeTempRepo();
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      beforeUrl: "https://before.example.local",
      afterUrl: "https://after.example.local",
      mobile: false,
      lang: "ko"
    }), "utf8");

    const launcher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => {
            let currentUrl = "";
            return {
              on() {},
              async goto(url) { currentUrl = url; return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "Compare KO"; },
              url() { return currentUrl; },
              async evaluate() { return { broken: 0, overflow: 0 }; },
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

    const res = await callMcpTool("proofrun_compare", { outDir: "custom-cmp" }, { repo, launcher });
    assert.match(res.reportPath, /custom-cmp/);
    assert.match(res.prMarkdown, /시각|리포트|판정|비교/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("MCP tools resolve relative out, evidence, and baselineAudit paths against args.repo", async () => {
  const repo = await makeTempRepo();
  try {
    await writeFile(join(repo, ".gitignore"), "rel-evidence/\n");
    await exec("git", ["-C", repo, "add", ".gitignore"]);
    await exec("git", ["-C", repo, "commit", "-m", "ignore rel-evidence"]);

    const rec = await callMcpTool("proofrun_record", {
      repo,
      out: "rel-evidence",
      command: ["node", "-e", "console.log('ok')"]
    });
    assert.equal(rec.evidencePath, join(repo, "rel-evidence", "evidence.json"));

    const st = await callMcpTool("proofrun_status", {
      repo,
      evidence: "rel-evidence/evidence.json"
    });
    assert.equal(st.evidencePath, join(repo, "rel-evidence", "evidence.json"));
    assert.equal(st.status, "FRESH");

    const gate = await callMcpTool("proofrun_gate", {
      repo,
      evidence: "rel-evidence/evidence.json"
    });
    assert.equal(gate.evidencePath, join(repo, "rel-evidence", "evidence.json"));

    await mkdir(join(repo, "baselines"), { recursive: true });
    await writeFile(join(repo, "baselines", "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      healthScore: 95,
      grade: "A",
      verdict: "PASS",
      routes: []
    }), "utf8");

    const launcher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => {
            let currentUrl = "";
            return {
              on() {},
              async goto(url) { currentUrl = url; return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "Audit Repo Rel"; },
              url() { return currentUrl; },
              async evaluate() { return { broken: 0, overflow: 0 }; },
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

    const auditRes = await callMcpTool("proofrun_audit", {
      repo,
      afterUrl: "https://example.local",
      mobile: false,
      baselineAudit: "baselines/audit.json"
    }, { launcher });
    assert.equal(typeof auditRes.healthScore, "number");
    assert.ok(auditRes.auditPath.startsWith(repo));
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("MCP tools and config propagate ignoreSelectors across compare, audit, and ship", async () => {
  const { MCP_TOOLS } = await import("../bin/mcp.mjs");
  for (const toolName of ["proofrun_compare", "proofrun_audit", "proofrun_ship"]) {
    const tool = MCP_TOOLS.find((t) => t.name === toolName);
    assert.ok(tool.inputSchema.properties.ignoreSelectors, `${toolName} schema missing ignoreSelectors`);
  }

  const repo = await makeTempRepo();
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      beforeUrl: "https://before.example.local",
      afterUrl: "https://after.example.local",
      mobile: false,
      ignoreSelectors: [".live-clock", "#cookie-banner"]
    }), "utf8");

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
              async title() { return "Masking Test"; },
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

    const cmpRes = await callMcpTool("proofrun_compare", {}, { repo, launcher });
    assert.ok(cmpRes.reportPath);
    assert.ok(seenMaskCalls.some((s) => s.includes(".live-clock") && s.includes("#cookie-banner")));

    seenMaskCalls.length = 0;
    const auditRes = await callMcpTool("proofrun_audit", {}, { repo, launcher });
    assert.ok(auditRes.auditPath);
    assert.ok(seenMaskCalls.some((s) => s.includes(".live-clock") && s.includes("#cookie-banner")));

    seenMaskCalls.length = 0;
    const shipRes = await callMcpTool("proofrun_ship", {
      ignoreSelectors: [".override-banner"]
    }, {
      repo,
      launcher
    });
    assert.ok(shipRes.shipPath);
    assert.ok(seenMaskCalls.some((s) => s.includes(".override-banner")));
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("MCP tools propagate strictSecurityProbes from proofrun.config.json", async () => {
  const { createServer } = await import("node:http");
  const repo = await mkdtemp(join(tmpdir(), "proofrun-mcp-strict-"));
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<!doctype html><html><head><title>Strict</title></head><body><main><h1>OK</h1></main></body></html>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      version: 1,
      url: `http://127.0.0.1:${port}/`,
      routes: ["/"],
      strictSecurityProbes: true
    }), "utf8");

    const { encodePngRgba } = await import("../bin/png-pixel.mjs");
    const launcher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            url() { return `http://127.0.0.1:${port}/`; },
            async title() { return "Strict"; },
            async goto() { return { status: () => 200, headers: () => ({ "content-type": "text/html" }) }; },
            async waitForLoadState() {},
            async waitForTimeout() {},
            async evaluate() {
              return { title: "Strict", lang: "en", overflowX: 0, scrollWidth: 1280, innerWidth: 1280, consoleErrors: [], pageErrors: [], failedRequests: [], emptyControls: [], brokenImages: [], leakedTokens: [], occludedElements: [], textLength: 2, hasH1: true, h1Count: 1, headingOrderIssues: [], landmarkIssues: [], unlabeledInputs: [], focusableCount: 0, links: [], forms: [{ selector: "form#pay", action: "http://legacy.example.com/pay", hasSensitiveField: true }] };
            },
            async screenshot({ path }) {
              const png = encodePngRgba(24, 16, Buffer.alloc(24 * 16 * 4, 255));
              await writeFile(path, png);
              return png;
            }
          }),
          async close() {}
        }),
        async close() {}
      })
    });

    const shipRes = await callMcpTool("proofrun_ship", {}, { repo, launcher });
    const auditJson = JSON.parse(await readFile(join(repo, ".proofrun", "ship", "audit", "audit.json"), "utf8"));
    assert.equal(auditJson.routes[0].surfaces[0].domAudit.launchReadiness.inspected, true);
    assert.ok(shipRes.shipPath);

    const directAuditRes = await callMcpTool("proofrun_audit", {}, { repo, launcher });
    const directAuditJson = JSON.parse(await readFile(directAuditRes.auditPath, "utf8"));
    assert.equal(directAuditJson.routes[0].surfaces[0].domAudit.launchReadiness.inspected, true);

    const { handleJsonRpcMessage } = await import("../bin/mcp.mjs");
    const listResp = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 91, method: "tools/list" });
    for (const toolName of ["proofrun_compare", "proofrun_audit", "proofrun_flow"]) {
      const tool = listResp.result.tools.find((t) => t.name === toolName);
      assert.ok(tool?.inputSchema?.properties?.strictSecurityProbes, `${toolName} should declare strictSecurityProbes`);
    }
  } finally {
    server.close();
    await rm(repo, { recursive: true, force: true });
  }
});

test("proofrun_ship MCP schema declares retries and inherits retries from proofrun.config.json", async () => {
  const { handleJsonRpcMessage } = await import("../bin/mcp.mjs");
  const { createServer } = await import("node:http");
  const listResp = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 92, method: "tools/list" });
  const shipTool = listResp.result.tools.find((t) => t.name === "proofrun_ship");
  assert.ok(shipTool?.inputSchema?.properties?.retries, "proofrun_ship schema missing retries");
  assert.equal(shipTool.inputSchema.properties.retries.type, "integer");

  const repo = await mkdtemp(join(tmpdir(), "proofrun-mcp-ship-retries-"));
  const server = createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath === "/robots.txt" || urlPath === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("Allow: /\n");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html lang='en'><head><title>App</title></head><body><main><h1>App</h1></main></body></html>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      url: `http://127.0.0.1:${port}/`,
      retries: 2,
      mobile: false,
      receipt: false
    }), "utf8");
    let launchCalls = 0;
    const launcher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            async goto() {
              launchCalls += 1;
              if (launchCalls === 1) throw new Error("transient network reset");
              return { status: () => 200, headers: () => ({ "content-type": "text/html" }) };
            },
            async waitForLoadState() {},
            async waitForTimeout() {},
            async title() { return "App"; },
            url() { return `http://127.0.0.1:${port}/`; },
            async evaluate() {
              return { broken: 0, overflow: 0, clippedElements: [], occludedCtas: [] };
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
    await callMcpTool("proofrun_ship", {}, { repo, launcher });
    const auditJson = JSON.parse(await readFile(join(repo, ".proofrun", "ship", "audit", "audit.json"), "utf8"));
    assert.equal(auditJson.flakyRecovered, true);
    assert.equal(auditJson.attempts, 2);
  } finally {
    server.close();
    await rm(repo, { recursive: true, force: true });
  }
});

test("proofrun_launch_readiness inherits strictSecurityProbes from proofrun.config.json", async () => {
  const { handleJsonRpcMessage } = await import("../bin/mcp.mjs");
  const { createServer } = await import("node:http");
  const listResp = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 93, method: "tools/list" });
  const lrTool = listResp.result.tools.find((t) => t.name === "proofrun_launch_readiness");
  assert.ok(lrTool?.inputSchema?.properties?.strictSecurityProbes, "proofrun_launch_readiness missing strictSecurityProbes");

  const repo = await mkdtemp(join(tmpdir(), "proofrun-mcp-lr-strict-"));
  const server = createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("User-agent: *\nDisallow: /\n");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("# App\n");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      url: `http://127.0.0.1:${port}/`,
      strictSecurityProbes: true
    }), "utf8");
    const res = await callMcpTool("proofrun_launch_readiness", {}, { repo });
    assert.equal(res.inspected, true);
    assert.equal(res.blocksAllCrawlers, true);
  } finally {
    server.close();
    await rm(repo, { recursive: true, force: true });
  }
});

test("proofrun_baseline inherits beforeUrl, storageState, checkKeyboard, and outDir from proofrun.config.json and args", async () => {
  const { handleJsonRpcMessage } = await import("../bin/mcp.mjs");
  const listResp = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 94, method: "tools/list" });
  const baseTool = listResp.result.tools.find((t) => t.name === "proofrun_baseline");
  assert.ok(baseTool?.inputSchema?.properties?.outDir, "proofrun_baseline missing outDir");
  assert.ok(baseTool?.inputSchema?.properties?.checkKeyboard, "proofrun_baseline missing checkKeyboard");

  const repo = await mkdtemp(join(tmpdir(), "proofrun-mcp-baseline-cfg-"));
  const seenCookies = [];
  const launcher = async () => ({
    launch: async () => ({
      newContext: async () => ({
        async addCookies(cookies) { seenCookies.push(...cookies); },
        async addInitScript() {},
        newPage: async () => ({
          on() {},
          async goto() { return { status: () => 200, headers: () => ({ "content-type": "text/html" }) }; },
          async waitForTimeout() {},
          async title() { return "Baseline MCP"; },
          url() { return "https://before-cfg.example.local/"; },
          async evaluate() { return { broken: 0, overflow: 0 }; },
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

  try {
    await writeFile(join(repo, "auth.json"), JSON.stringify({
      cookies: [{ name: "session", value: "mcp-baseline-secret", domain: "before-cfg.example.local", path: "/" }],
      origins: []
    }), "utf8");
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      beforeUrl: "https://before-cfg.example.local/",
      storageState: "auth.json",
      mobile: false
    }), "utf8");

    const res = await callMcpTool("proofrun_baseline", { outDir: "custom-baseline" }, { repo, launcher });
    assert.equal(res.ok, true);
    assert.equal(res.url, "https://before-cfg.example.local/");
    assert.ok(seenCookies.some((c) => c.name === "session"), "Expected addCookies from config.storageState");
    assert.match(res.baselinePath, /custom-baseline\/baseline\.json$/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("proofrun_check and proofrun_flow MCP schemas declare retries/storageState/colorScheme and inherit colorScheme", async () => {
  const { handleJsonRpcMessage } = await import("../bin/mcp.mjs");
  const listResp = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 95, method: "tools/list" });
  const checkTool = listResp.result.tools.find((t) => t.name === "proofrun_check");
  const flowTool = listResp.result.tools.find((t) => t.name === "proofrun_flow");

  assert.ok(checkTool?.inputSchema?.properties?.retries, "proofrun_check schema missing retries");
  assert.equal(checkTool.inputSchema.properties.retries.type, "integer");

  assert.ok(flowTool?.inputSchema?.properties?.retries, "proofrun_flow schema missing retries");
  assert.equal(flowTool.inputSchema.properties.retries.type, "integer");
  assert.ok(flowTool?.inputSchema?.properties?.storageState, "proofrun_flow schema missing storageState");
  assert.ok(flowTool?.inputSchema?.properties?.colorScheme, "proofrun_flow schema missing colorScheme");
  assert.deepEqual(flowTool.inputSchema.properties.colorScheme.enum, ["light", "dark"]);

  const repo = await mkdtemp(join(tmpdir(), "proofrun-mcp-flow-schema-"));
  const emulatedSchemes = [];
  const launcher = async () => ({
    launch: async () => ({
      newContext: async () => ({
        newPage: async () => ({
          on() {},
          async emulateMedia({ colorScheme }) { emulatedSchemes.push(colorScheme); },
          async goto() { return { status: () => 200, headers: () => ({ "content-type": "text/html" }) }; },
          async waitForTimeout() {},
          async title() { return "Flow Dark"; },
          url() { return "https://flow-cfg.example.local/"; },
          async evaluate() { return { broken: 0, overflow: 0, title: "Flow Dark", lang: "en", overflowX: 0, scrollWidth: 1280, innerWidth: 1280, consoleErrors: [], pageErrors: [], failedRequests: [], emptyControls: [], brokenImages: [], leakedTokens: [], occludedElements: [], textLength: 10, hasH1: true, h1Count: 1, headingOrderIssues: [], landmarkIssues: [], unlabeledInputs: [], focusableCount: 0, links: [], forms: [] }; },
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

  try {
    await writeFile(join(repo, "proofrun.config.json"), JSON.stringify({
      url: "https://flow-cfg.example.local/",
      colorScheme: "dark",
      mobile: false,
      receipt: false
    }), "utf8");
    const flowRes = await callMcpTool("proofrun_flow", {
      flow: {
        name: "cfg-color-scheme",
        startUrl: "https://flow-cfg.example.local/",
        steps: [{ action: "audit-checkpoint", label: "Home" }]
      }
    }, { repo, launcher });
    assert.equal(flowRes.verdict, "PASS");
    assert.deepEqual(emulatedSchemes, ["dark"]);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("proofrun_batch and proofrun_ship MCP schemas declare colorScheme", async () => {
  const { handleJsonRpcMessage } = await import("../bin/mcp.mjs");
  const listResp = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 96, method: "tools/list" });
  const batchTool = listResp.result.tools.find((t) => t.name === "proofrun_batch");
  const shipTool = listResp.result.tools.find((t) => t.name === "proofrun_ship");

  assert.ok(batchTool?.inputSchema?.properties?.colorScheme, "proofrun_batch schema missing colorScheme");
  assert.deepEqual(batchTool.inputSchema.properties.colorScheme.enum, ["light", "dark"]);
  assert.ok(shipTool?.inputSchema?.properties?.colorScheme, "proofrun_ship schema missing colorScheme");
  assert.deepEqual(shipTool.inputSchema.properties.colorScheme.enum, ["light", "dark"]);
});

test("proofrun_check MCP schema declares colorScheme and strictSlop", async () => {
  const { handleJsonRpcMessage } = await import("../bin/mcp.mjs");
  const listResp = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 97, method: "tools/list" });
  const checkTool = listResp.result.tools.find((t) => t.name === "proofrun_check");

  assert.ok(checkTool?.inputSchema?.properties?.colorScheme, "proofrun_check schema missing colorScheme");
  assert.deepEqual(checkTool.inputSchema.properties.colorScheme.enum, ["light", "dark"]);
  assert.ok(checkTool?.inputSchema?.properties?.strictSlop, "proofrun_check schema missing strictSlop");
  assert.equal(checkTool.inputSchema.properties.strictSlop.type, "boolean");
});
