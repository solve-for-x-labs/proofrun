import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { encodePngRgba } from "../bin/png-pixel.mjs";
import { runUrlCheck, validateCheckUrl } from "../bin/check.mjs";
import { verifyRecordedEvidence } from "../bin/record.mjs";

const exec = promisify(execFile);

function makePatternPng(w, h, [r1, g1, b1], [r2, g2, b2]) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * 4;
      const dark = y < Math.floor(h / 3) || ((x + y) % 12 < 4);
      rgba[idx] = dark ? r1 : r2;
      rgba[idx + 1] = dark ? g1 : g2;
      rgba[idx + 2] = dark ? b1 : b2;
      rgba[idx + 3] = 255;
    }
  }
  return encodePngRgba(w, h, rgba);
}

function makeFakeLauncher({ status = 200, blankOnMobile = false, brokenImages = 0 } = {}) {
  return async () => ({
    launch: async () => ({
      newContext: async ({ viewport }) => ({
        newPage: async () => {
          const handlers = {};
          let currentUrl = "";
          return {
            on(event, fn) { handlers[event] = fn; },
            async goto(url) {
              currentUrl = url;
              if (status >= 400 && handlers.response) {
                handlers.response({ status: () => status, url: () => url });
              }
              return { status: () => status };
            },
            async waitForTimeout() {},
            async title() { return "Mock App"; },
            url() { return currentUrl; },
            async evaluate() { return brokenImages; },
            async content() { return "<html><body><h1>Mock App</h1></body></html>"; },
            async screenshot({ path }) {
              const isMobile = viewport.width < 500;
              const png = isMobile && blankOnMobile
                ? encodePngRgba(64, 64, Buffer.alloc(64 * 64 * 4, 255))
                : makePatternPng(80, 50, [16, 32, 56], [240, 246, 255]);
              await writeFile(path, png);
            },
            video() { return null; }
          };
        },
        async close() {}
      }),
      async close() {}
    })
  });
}

test("validateCheckUrl allows http/https and rejects unsafe protocols", () => {
  assert.equal(validateCheckUrl("https://example.com/app"), "https://example.com/app");
  assert.equal(validateCheckUrl("http://localhost:3000"), "http://localhost:3000/");
  assert.throws(() => validateCheckUrl("file:///etc/passwd"), /Unsupported URL protocol/);
  assert.throws(() => validateCheckUrl("javascript:alert(1)"), /Unsupported URL protocol/);
  assert.throws(() => validateCheckUrl("not a url"), /Invalid URL/);
});

test("runUrlCheck captures desktop + mobile screens, builds report, and binds Git freshness", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-check-repo-"));
  const outDir = join(repoDir, ".proofrun-check-out");
  try {
    await exec("git", ["-C", repoDir, "init"]);
    await exec("git", ["-C", repoDir, "config", "user.name", "Test User"]);
    await exec("git", ["-C", repoDir, "config", "user.email", "test@example.com"]);
    await writeFile(join(repoDir, "index.html"), "<h1>Hello</h1>\n");
    await exec("git", ["-C", repoDir, "add", "index.html"]);
    await exec("git", ["-C", repoDir, "commit", "-m", "init"]);

    const res = await runUrlCheck("https://example.local/", {
      outDir,
      repo: repoDir,
      mobile: true,
      lang: "ko",
      waitMs: 0,
      launcher: makeFakeLauncher()
    });

    assert.equal(res.verdict, "PASS");
    assert.equal(res.manifest.kind, "proofrun-url-check");
    assert.equal(res.manifest.steps.length, 2);
    const html = await readFile(res.reportPath, "utf8");
    assert.match(html, /데스크톱/);
    assert.match(html, /모바일/);
    assert.match(html, /data:image\/png;base64,/);

    // Move evidence outside untracked scan interference by committing nothing — wait: outDir is inside repoDir!
    // Check freshness inside a separate output directory outside repoDir:
    const externalOut = await mkdtemp(join(tmpdir(), "proofrun-check-out-"));
    try {
      const freshRun = await runUrlCheck("https://example.local/", {
        outDir: externalOut,
        repo: repoDir,
        mobile: false,
        waitMs: 0,
        launcher: makeFakeLauncher()
      });
      const v1 = await verifyRecordedEvidence(freshRun.evidencePath, repoDir);
      assert.equal(v1.status, "FRESH");

      await writeFile(join(repoDir, "index.html"), "<h1>Changed</h1>\n");
      const v2 = await verifyRecordedEvidence(freshRun.evidencePath, repoDir);
      assert.equal(v2.status, "STALE_REVERIFY_REQUIRED");
    } finally {
      await rm(externalOut, { recursive: true, force: true });
    }
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("runUrlCheck catches blank mobile screen and HTTP 500 errors as FAIL", async () => {
  const outBlank = await mkdtemp(join(tmpdir(), "proofrun-check-blank-"));
  const outHttp = await mkdtemp(join(tmpdir(), "proofrun-check-http-"));
  try {
    const blankRes = await runUrlCheck("https://example.local/", {
      outDir: outBlank,
      repo: resolve("."),
      mobile: true,
      lang: "en",
      waitMs: 0,
      launcher: makeFakeLauncher({ blankOnMobile: true })
    });
    assert.equal(blankRes.verdict, "FAIL");
    assert.equal(blankRes.manifest.steps[1].status, "FAILED");
    assert.equal(blankRes.manifest.steps[1].capture, "blank-capture");

    const httpRes = await runUrlCheck("https://example.local/broken", {
      outDir: outHttp,
      repo: resolve("."),
      mobile: false,
      lang: "en",
      waitMs: 0,
      launcher: makeFakeLauncher({ status: 500, brokenImages: 2 })
    });
    assert.equal(httpRes.verdict, "FAIL");
    assert.equal(httpRes.counts.brokenImages, 2);
    assert.match(httpRes.manifest.steps[0].error, /HTTP 500/);
  } finally {
    await rm(outBlank, { recursive: true, force: true });
    await rm(outHttp, { recursive: true, force: true });
  }
});

test("runUrlCheck supports custom --viewports breakpoint matrix", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-check-vp-"));
  try {
    const res = await runUrlCheck("https://example.local/", {
      outDir: join(dir, "out"),
      repo: resolve("."),
      viewports: "mobile:375x812,tablet:768x1024,desktop:1440x900",
      lang: "en",
      waitMs: 0,
      launcher: makeFakeLauncher()
    });
    assert.equal(res.verdict, "PASS");
    assert.equal(res.manifest.steps.length, 3);
    assert.deepEqual(
      res.manifest.runtime.viewports,
      [
        { width: 375, height: 812 },
        { width: 768, height: 1024 },
        { width: 1440, height: 900 }
      ]
    );
    assert.deepEqual(
      res.manifest.steps.map((s) => s.id),
      ["01-mobile", "02-tablet", "03-desktop"]
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI `proofrun check` falls back to proofrun.config.json url when omitted", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const exec = promisify(execFile);
  const CLI = resolve("bin/proofrun.mjs");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-check-cfg-"));
  try {
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({
      url: "ftp://from-config.local/"
    }), "utf8");
    await assert.rejects(
      () => exec("node", [CLI, "check", "--repo", dir]),
      (err) => /Unsupported URL protocol/.test(err.stderr || err.message)
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runUrlCheck hydrates storageState cookies and localStorage origins without leaking secrets", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-check-auth-"));
  try {
    const authPath = join(dir, "auth.json");
    await writeFile(authPath, JSON.stringify({
      cookies: [{ name: "sid", value: "SECRET_CHECK_COOKIE", domain: "app.local", path: "/" }],
      origins: [{ origin: "https://app.local", localStorage: [{ name: "token", value: "SECRET_CHECK_LS" }] }]
    }), "utf8");

    const addedCookies = [];
    const initScripts = [];
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          async addCookies(cookies) { addedCookies.push(...cookies); },
          async addInitScript(script) { initScripts.push(String(script)); },
          async newPage() {
            return {
              on() {},
              async goto() { return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "Authed Check"; },
              url() { return "https://app.local/home"; },
              async evaluate() { return { broken: 0, overflow: 0 }; },
              async screenshot({ path }) {
                const { encodePngRgba } = await import("../bin/png-pixel.mjs");
                const rgba = new Uint8Array(24 * 16 * 4);
                for (let i = 0; i < rgba.length; i += 4) {
                  rgba[i] = (i / 4) % 2 === 0 ? 40 : 210;
                  rgba[i + 1] = 110;
                  rgba[i + 2] = 180;
                  rgba[i + 3] = 255;
                }
                const png = encodePngRgba(24, 16, rgba);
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

    const res = await runUrlCheck("https://app.local/home", {
      repo: dir,
      outDir: join(dir, "out"),
      mobile: false,
      storageState: authPath,
      waitMs: 0,
      launcher: fakeLauncher
    });
    assert.equal(res.verdict, "PASS");
    assert.ok(addedCookies.some((c) => c.name === "sid" && c.value === "SECRET_CHECK_COOKIE"));
    assert.ok(initScripts.some((s) => s.includes("token") && s.includes("localStorage")));
    const rawEv = await readFile(res.evidencePath, "utf8");
    assert.doesNotMatch(rawEv, /SECRET_CHECK_COOKIE/);
    assert.doesNotMatch(rawEv, /SECRET_CHECK_LS/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runUrlCheck supports checkKeyboard to catch Tab focus traps via live Chrome CDP", async (t) => {
  const { findSystemBrowser } = await import("../bin/cdp.mjs");
  const browserPath = await findSystemBrowser();
  if (!browserPath) {
    t.skip("No Chrome/Chromium available for live CDP check keyboard test");
    return;
  }
  const { createServer } = await import("node:http");
  const srv = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Check Keyboard</title></head><body><main><h1>Check</h1><button id="trap-btn">Stuck</button><button id="next-btn">Next</button></main><script>document.getElementById('trap-btn').addEventListener('keydown', (e) => { if (e.key === 'Tab') e.preventDefault(); });</script></body></html>`);
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();
  const dir = await mkdtemp(join(tmpdir(), "proofrun-check-kb-"));
  try {
    const res = await runUrlCheck(`http://127.0.0.1:${port}/`, {
      repo: dir,
      outDir: join(dir, "out"),
      mobile: false,
      checkKeyboard: true,
      waitMs: 50,
      lang: "en"
    });
    assert.equal(res.verdict, "FAIL");
    const desktop = res.manifest.steps?.[0];
    assert.ok((desktop?.keyboardTrapCount ?? 0) >= 1, "expected keyboardTrapCount >= 1");
    assert.match(desktop?.error ?? "", /focus trap/i);
    assert.ok((res.counts?.keyboardTraps ?? 0) >= 1, "expected counts.keyboardTraps >= 1");
    const summaryMd = await readFile(res.summaryPath, "utf8");
    assert.match(summaryMd, /keyboard focus trap/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await new Promise((resolve) => srv.close(resolve));
  }
});

test("runUrlCheck fails closed on leaked client secrets via live Chrome CDP", async (t) => {
  const { findSystemBrowser } = await import("../bin/cdp.mjs");
  const browserPath = await findSystemBrowser();
  if (!browserPath) {
    t.skip("No Chrome/Chromium available for live CDP check security test");
    return;
  }
  const { createServer } = await import("node:http");
  const fakeStripeKey = ["sk", "live", "51AbCdEfGhIjKlMnOpQrStUvWxYz123456"].join("_");
  const srv = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Security Check</title></head><body><main><h1>Checkout</h1><p>Ready</p></main><script>window.__TEST_CFG__ = { stripeKey: "${fakeStripeKey}" };</script></body></html>`);
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();
  const dir = await mkdtemp(join(tmpdir(), "proofrun-check-sec-"));
  try {
    const res = await runUrlCheck(`http://127.0.0.1:${port}/`, {
      repo: dir,
      outDir: join(dir, "out"),
      mobile: false,
      waitMs: 50,
      lang: "en"
    });
    assert.equal(res.verdict, "FAIL");
    const desktop = res.manifest.steps?.[0];
    assert.ok((desktop?.leakedSecretCount ?? 0) >= 1, "expected leakedSecretCount >= 1");
    assert.ok((res.counts?.leakedSecrets ?? 0) >= 1, "expected counts.leakedSecrets >= 1");
    const summaryMd = await readFile(res.summaryPath, "utf8");
    assert.match(summaryMd, /client secret|API key/i);
    const reportHtml = await readFile(res.reportPath, "utf8");
    assert.match(reportHtml, /leaked-secret/);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await new Promise((resolve) => srv.close(resolve));
  }
});

test("runUrlCheck fails closed on insecure HTTP forms on HTTPS pages", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-check-form-"));
  try {
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          async newPage() {
            return {
              on() {},
              async goto() { return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "HTTPS Checkout"; },
              url() { return "https://app.local/checkout"; },
              async evaluate() {
                return {
                  broken: 0,
                  overflow: 0,
                  clientSecretInputs: [],
                  insecureFormCandidates: [
                    { selector: "form#pay-form", action: "http://insecure-gateway.example.com/charge", hasSensitiveField: true }
                  ]
                };
              },
              async screenshot({ path }) {
                const { encodePngRgba } = await import("../bin/png-pixel.mjs");
                const rgba = new Uint8Array(24 * 16 * 4);
                for (let i = 0; i < rgba.length; i += 4) {
                  rgba[i] = (i / 4) % 2 === 0 ? 40 : 210;
                  rgba[i + 1] = 110;
                  rgba[i + 2] = 180;
                  rgba[i + 3] = 255;
                }
                const png = encodePngRgba(24, 16, rgba);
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

    const res = await runUrlCheck("https://app.local/checkout", {
      repo: dir,
      outDir: join(dir, "out"),
      mobile: false,
      waitMs: 0,
      lang: "en",
      launcher: fakeLauncher
    });
    assert.equal(res.verdict, "FAIL");
    const desktop = res.manifest.steps?.[0];
    assert.equal(desktop?.insecureFormCount, 1);
    assert.equal(res.counts?.insecureForms, 1);
    const summaryMd = await readFile(res.summaryPath, "utf8");
    assert.match(summaryMd, /insecure HTTP form/i);
    const reportHtml = await readFile(res.reportPath, "utf8");
    assert.match(reportHtml, /insecure-form/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runUrlCheck filters ERR_BLOCKED_BY_CLIENT and third-party tracker noise while keeping real failures", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-check-noise-"));
  try {
    const { encodePngRgba } = await import("../bin/png-pixel.mjs");
    const png = encodePngRgba(24, 16, Buffer.alloc(24 * 16 * 4, 255));
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => {
            const listeners = new Map();
            return {
              on(event, fn) {
                if (!listeners.has(event)) listeners.set(event, []);
                listeners.get(event).push(fn);
              },
              url() { return "https://app.example.com/"; },
              async title() { return "App"; },
              async goto() {
                for (const fn of listeners.get("requestfailed") ?? []) {
                  fn({ url: () => "https://www.google-analytics.com/g/collect", failure: () => ({ errorText: "net::ERR_BLOCKED_BY_CLIENT" }) });
                  fn({ url: () => "https://www.googletagmanager.com/gtag/js?id=G-1", failure: () => ({ errorText: "net::ERR_ABORTED" }) });
                  fn({ url: () => "https://app.example.com/api/checkout", failure: () => ({ errorText: "net::ERR_FAILED" }) });
                }
                for (const fn of listeners.get("console") ?? []) {
                  fn({ type: () => "error", text: () => "Failed to load resource: net::ERR_BLOCKED_BY_CLIENT" });
                }
                return { status: () => 200 };
              },
              async waitForTimeout() {},
              async evaluate() { return { broken: 0, overflow: 0, clientSecretInputs: [], insecureFormCandidates: [] }; },
              async screenshot({ path }) { await writeFile(path, png); return png; }
            };
          },
          async close() {}
        }),
        async close() {}
      })
    });

    const res = await runUrlCheck("https://app.example.com/", {
      repo: dir,
      outDir: join(dir, "out"),
      mobile: false,
      waitMs: 0,
      launcher: fakeLauncher
    });
    assert.deepEqual(res.manifest.console ?? [], []);
    assert.deepEqual(res.manifest.networkFailures ?? [], [
      { url: "https://app.example.com/api/checkout", error: "net::ERR_FAILED" }
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runUrlCheck and proofrun_check inherit throttle from proofrun.config.json and declare it in types/MCP", async () => {
  const { callMcpTool, handleJsonRpcMessage } = await import("../bin/mcp.mjs");
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-check-throttle-"));
  const seenThrottles = [];
  try {
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({
      version: 1,
      url: "https://app.example.com/",
      throttle: "slow-3g"
    }), "utf8");

    const png = encodePngRgba(24, 16, Buffer.alloc(24 * 16 * 4, 255));
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            async setNetworkThrottle(preset) { seenThrottles.push(preset); },
            url() { return "https://app.example.com/"; },
            async title() { return "App"; },
            async goto() { return { status: () => 200 }; },
            async waitForTimeout() {},
            async evaluate() { return { broken: 0, overflow: 0, clientSecretInputs: [], insecureFormCandidates: [] }; },
            async screenshot({ path }) { await writeFile(path, png); return png; }
          }),
          async close() {}
        }),
        async close() {}
      })
    });

    await callMcpTool("proofrun_check", { repo: dir, mobile: false, waitMs: 0 }, { launcher: fakeLauncher });
    assert.deepEqual(seenThrottles, ["slow-3g"]);

    const listResp = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 93, method: "tools/list" });
    const checkTool = listResp.result.tools.find((t) => t.name === "proofrun_check");
    assert.ok(checkTool?.inputSchema?.properties?.throttle);

    const dts = await readFile(new URL("../types/index.d.ts", import.meta.url), "utf8");
    const checkSig = dts.slice(dts.indexOf("export function checkUrl"), dts.indexOf("export function checkUrl") + 450);
    assert.match(checkSig, /throttle\?: ThrottlePreset \| null/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runUrlCheck and proofrun_check propagate maskSelectors and ignoreSelectors from config and options", async () => {
  const { callMcpTool, handleJsonRpcMessage } = await import("../bin/mcp.mjs");
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-check-mask-"));
  const seenMaskCalls = [];
  try {
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({
      version: 1,
      url: "https://app.example.com/",
      ignoreSelectors: [".live-clock", "#cookie-banner"]
    }), "utf8");

    const png = encodePngRgba(24, 16, Buffer.alloc(24 * 16 * 4, 255));
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            url() { return "https://app.example.com/"; },
            async title() { return "App"; },
            async goto() { return { status: () => 200 }; },
            async waitForTimeout() {},
            async evaluate(_fn, arg) {
              if (arg && Array.isArray(arg.selectors)) {
                seenMaskCalls.push(arg.selectors);
              }
              return { broken: 0, overflow: 0, clientSecretInputs: [], insecureFormCandidates: [] };
            },
            async screenshot({ path }) { await writeFile(path, png); return png; }
          }),
          async close() {}
        }),
        async close() {}
      })
    });

    await callMcpTool("proofrun_check", { repo: dir, mobile: false, waitMs: 0 }, { launcher: fakeLauncher });
    assert.ok(seenMaskCalls.some((s) => s.includes(".live-clock") && s.includes("#cookie-banner")));

    const listResp = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 94, method: "tools/list" });
    const checkTool = listResp.result.tools.find((t) => t.name === "proofrun_check");
    assert.ok(checkTool?.inputSchema?.properties?.maskSelectors);
    assert.ok(checkTool?.inputSchema?.properties?.ignoreSelectors);

    const dts = await readFile(new URL("../types/index.d.ts", import.meta.url), "utf8");
    const checkSig = dts.slice(dts.indexOf("export function checkUrl"), dts.indexOf("export function checkUrl") + 550);
    assert.match(checkSig, /maskSelectors\?: string\[\]/);
    assert.match(checkSig, /ignoreSelectors\?: string\[\]/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runUrlCheck and proofrun_check inherit strictSecurityProbes for HTTP insecure forms", async () => {
  const { callMcpTool, handleJsonRpcMessage } = await import("../bin/mcp.mjs");
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-check-strict-"));
  try {
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({
      version: 1,
      url: "http://127.0.0.1:3000/",
      strictSecurityProbes: true
    }), "utf8");

    const png = encodePngRgba(24, 16, Buffer.alloc(24 * 16 * 4, 255));
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            url() { return "http://127.0.0.1:3000/"; },
            async title() { return "App"; },
            async goto() { return { status: () => 200 }; },
            async waitForTimeout() {},
            async evaluate() {
              return {
                broken: 0,
                overflow: 0,
                clientSecretInputs: [],
                insecureFormCandidates: [{ selector: "form#pay", action: "http://legacy.example.com/pay", hasSensitiveField: true }]
              };
            },
            async screenshot({ path }) { await writeFile(path, png); return png; }
          }),
          async close() {}
        }),
        async close() {}
      })
    });

    const res = await callMcpTool("proofrun_check", { repo: dir, mobile: false, waitMs: 0 }, { launcher: fakeLauncher });
    assert.equal(res.verdict, "FAIL");
    assert.equal(res.counts.insecureForms, 1);

    const listResp = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 95, method: "tools/list" });
    const checkTool = listResp.result.tools.find((t) => t.name === "proofrun_check");
    assert.ok(checkTool?.inputSchema?.properties?.strictSecurityProbes);

    const dts = await readFile(new URL("../types/index.d.ts", import.meta.url), "utf8");
    const checkSig = dts.slice(dts.indexOf("export function checkUrl"), dts.indexOf("export function checkUrl") + 600);
    assert.match(checkSig, /strictSecurityProbes\?: boolean/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
