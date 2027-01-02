import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { encodePngRgba } from "../bin/png-pixel.mjs";
import { shouldNotifyVerdict } from "../bin/notify.mjs";
import { computeSlaSummary, renderMonitorMarkdown, runMonitorCheck } from "../bin/monitor.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

function makeTestPng() {
  const rgba = new Uint8Array(24 * 16 * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = (i / 4) % 2 === 0 ? 40 : 210;
    rgba[i + 1] = 110;
    rgba[i + 2] = 180;
    rgba[i + 3] = 255;
  }
  return encodePngRgba(24, 16, rgba);
}

function makeFakeLauncher({ failPricing = false } = {}) {
  const png = makeTestPng();
  return async () => ({
    launch: async () => ({
      newContext: async () => ({
        newPage: async () => {
          let currentUrl = "";
          return {
            on() {},
            async goto(url) {
              currentUrl = url;
              return { status: () => 200 };
            },
            async waitForTimeout() {},
            async title() { return "Monitor Target"; },
            url() { return currentUrl; },
            async evaluate() {
              const broken = failPricing && currentUrl.includes("/pricing");
              return {
                broken: 0,
                overflow: broken ? 42 : 0,
                clippedElements: [],
                occludedCtas: broken
                  ? [{ tag: "button", selector: "button#buy", text: "Buy", occludedBy: "div.modal" }]
                  : []
              };
            },
            async screenshot({ path }) {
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

test("shouldNotifyVerdict supports change transition mode (PASS->FAIL and FAIL->PASS)", () => {
  assert.equal(shouldNotifyVerdict("PASS", "change", null), false);
  assert.equal(shouldNotifyVerdict("FAIL", "change", null), true);
  assert.equal(shouldNotifyVerdict("PASS", "change", "PASS"), false);
  assert.equal(shouldNotifyVerdict("FAIL", "change", "PASS"), true);
  assert.equal(shouldNotifyVerdict("FAIL", "change", "FAIL"), false);
  assert.equal(shouldNotifyVerdict("PASS", "change", "FAIL"), true);
});

test("computeSlaSummary calculates pass rate, mean score, consecutive failures, and transitions", () => {
  const sla = computeSlaSummary([
    { verdict: "PASS", healthScore: 100 },
    { verdict: "FAIL", healthScore: 70 },
    { verdict: "FAIL", healthScore: 64 }
  ]);
  assert.equal(sla.totalRuns, 3);
  assert.equal(sla.passRuns, 1);
  assert.equal(sla.failRuns, 2);
  assert.equal(sla.slaPercent, 33.3);
  assert.equal(sla.meanHealthScore, 78);
  assert.equal(sla.consecutiveFailures, 2);
  assert.equal(sla.latestVerdict, "FAIL");
  assert.equal(sla.previousVerdict, "FAIL");
  assert.equal(sla.transition, "STEADY_FAIL");
});

test("runMonitorCheck persists SLA ledger, auto-chains baselineAudit, and fires change-only webhooks", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-monitor-"));
  try {
    await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
      url: "https://prod.example.local",
      routes: ["/", "/pricing"],
      brand: "Soluni",
      client: "Acme",
      minScore: 85,
      receipt: true,
      webhookUrl: "https://hooks.slack.com/services/T000/B000/TEST",
      notifyOn: "change"
    }), "utf8");

    const sentPayloads = [];
    const fetchImpl = async (_url, init) => {
      sentPayloads.push(JSON.parse(init.body));
      return { ok: true, status: 200 };
    };

    // Run 1: healthy PASS -> no webhook on initial PASS with notifyOn=change
    const run1 = await runMonitorCheck({
      repo: repoDir,
      mobile: false,
      lang: "en",
      launcher: makeFakeLauncher({ failPricing: false }),
      fetchImpl
    });
    assert.equal(run1.verdict, "PASS");
    assert.equal(run1.sla.totalRuns, 1);
    assert.equal(run1.sla.slaPercent, 100);
    assert.equal(run1.sla.transition, "INITIAL_PASS");
    assert.equal(sentPayloads.length, 0);

    // Run 2: regression FAIL -> fires Slack webhook, auto-chains run1 as baselineAudit
    const run2 = await runMonitorCheck({
      repo: repoDir,
      mobile: false,
      lang: "en",
      launcher: makeFakeLauncher({ failPricing: true }),
      fetchImpl
    });
    assert.equal(run2.verdict, "FAIL");
    assert.equal(run2.sla.totalRuns, 2);
    assert.equal(run2.sla.slaPercent, 50);
    assert.equal(run2.sla.transition, "REGRESSION");
    assert.equal(sentPayloads.length, 1);
    assert.match(sentPayloads[0].text, /FAIL/);

    // Run 3: steady FAIL -> suppresses duplicate webhook under notifyOn=change
    const run3 = await runMonitorCheck({
      repo: repoDir,
      mobile: false,
      lang: "en",
      launcher: makeFakeLauncher({ failPricing: true }),
      fetchImpl
    });
    assert.equal(run3.sla.transition, "STEADY_FAIL");
    assert.equal(run3.sla.consecutiveFailures, 2);
    assert.equal(sentPayloads.length, 1);

    // Run 4: recovery PASS -> fires recovery webhook under notifyOn=change
    const run4 = await runMonitorCheck({
      repo: repoDir,
      mobile: false,
      lang: "en",
      launcher: makeFakeLauncher({ failPricing: false }),
      fetchImpl
    });
    assert.equal(run4.verdict, "PASS");
    assert.equal(run4.sla.totalRuns, 4);
    assert.equal(run4.sla.slaPercent, 50);
    assert.equal(run4.sla.transition, "RECOVERY");
    assert.equal(sentPayloads.length, 2);
    assert.match(sentPayloads[1].text, /PASS/);

    const ledger = JSON.parse(await readFile(run4.monitorPath, "utf8"));
    assert.equal(ledger.kind, "proofrun-monitor-ledger");
    assert.equal(ledger.protocol, "pbp/1.0");
    assert.equal(ledger.sla.totalRuns, 4);
    const history = JSON.parse(await readFile(run4.historyPath, "utf8"));
    assert.equal(history.entries.length, 4);
    assert.match(run4.htmlPath ?? "", /monitor\.html$/);
    const monitorHtml = await readFile(run4.htmlPath, "utf8");
    assert.match(monitorHtml, /@media print/);
    assert.match(monitorHtml, /Soluni/);
    assert.match(monitorHtml, /50%/);
    assert.match(monitorHtml, /RECOVERY/);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("CLI `proofrun --help` documents proofrun monitor", async () => {
  const { stdout } = await exec("node", [CLI, "--help"]);
  assert.match(stdout, /proofrun monitor/);
  assert.match(stdout, /change/);
});

test("renderMonitorHtml escapes XSS and runMonitorCheck forwards storageState without leaking secrets", async () => {
  const { renderMonitorHtml } = await import("../bin/monitor.mjs");
  const html = renderMonitorHtml({
    target: "https://app.local",
    branding: { brand: "Soluni<script>", client: "Acme" },
    sla: { totalRuns: 2, passRuns: 2, failRuns: 0, slaPercent: 100, meanHealthScore: 98, consecutiveFailures: 0, latestVerdict: "PASS", transition: "STEADY_PASS" },
    recentEntries: []
  }, { lang: "en" });
  assert.match(html, /Soluni&lt;script&gt;/);
  assert.doesNotMatch(html, /Soluni<script>/);

  const dir = await mkdtemp(join(tmpdir(), "proofrun-monitor-auth-"));
  try {
    const authPath = join(dir, "auth.json");
    await writeFile(authPath, JSON.stringify({
      cookies: [{ name: "sid", value: "SECRET_MONITOR_COOKIE", domain: "prod.local", path: "/" }]
    }), "utf8");
    const res = await runMonitorCheck({
      afterUrl: "https://prod.local/",
      routes: ["/"],
      repo: dir,
      mobile: false,
      storageState: authPath,
      lang: "en",
      launcher: makeFakeLauncher()
    });
    assert.equal(res.verdict, "PASS");
    const rawMonitor = await readFile(res.monitorPath, "utf8");
    assert.doesNotMatch(rawMonitor, /SECRET_MONITOR_COOKIE/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("renderMonitorMarkdown and CLI `proofrun pr monitor.json` render SLA ledger PR comment", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-monitor-pr-"));
  try {
    const monitorPath = join(dir, "monitor.json");
    const ledger = {
      schemaVersion: "1.0",
      protocol: "pbp/1.0",
      kind: "proofrun-monitor-ledger",
      target: "https://app.example.com",
      branding: { brand: "Soluni", client: "Acme" },
      sla: {
        totalRuns: 5,
        passRuns: 4,
        failRuns: 1,
        slaPercent: 80,
        meanHealthScore: 91,
        consecutiveFailures: 0,
        latestVerdict: "PASS",
        previousVerdict: "FAIL",
        transition: "RECOVERY"
      },
      latest: {
        checkedAt: "2026-12-24T12:00:00.000Z",
        verdict: "PASS",
        healthScore: 96,
        grade: "A"
      },
      recentEntries: [
        { checkedAt: "2026-12-24T11:00:00.000Z", verdict: "FAIL", healthScore: 68, grade: "D" },
        { checkedAt: "2026-12-24T12:00:00.000Z", verdict: "PASS", healthScore: 96, grade: "A" }
      ]
    };
    await writeFile(monitorPath, JSON.stringify(ledger, null, 2), "utf8");

    const mdEn = renderMonitorMarkdown(ledger, { lang: "en" });
    assert.match(mdEn, /Soluni · Acme/);
    assert.match(mdEn, /80%/);
    assert.match(mdEn, /96\/100 \(A\)/);
    assert.match(mdEn, /RECOVERY/);
    assert.match(mdEn, /4\/5/);

    const mdKo = renderMonitorMarkdown(ledger, { lang: "ko" });
    assert.match(mdKo, /SLA 통과율/);

    const cliRes = await exec("node", [CLI, "pr", monitorPath, "--lang", "en"]);
    assert.match(cliRes.stdout, /^<!-- proofrun-pr-comment -->/);
    assert.match(cliRes.stdout, /Soluni · Acme/);
    assert.match(cliRes.stdout, /80%/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runMonitorCheck surfaces top-level receiptPath and sarifPath when enabled", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-monitor-paths-"));
  try {
    const res = await runMonitorCheck({
      afterUrl: "https://app.example.com",
      routes: ["/"],
      repo: dir,
      mobile: false,
      receipt: true,
      sarif: true,
      lang: "en",
      launcher: makeFakeLauncher()
    });
    assert.equal(res.verdict, "PASS");
    assert.match(res.receiptPath ?? "", /signoff\.json$/);
    assert.match(res.sarifPath ?? "", /results\.sarif$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runMonitorCheck retries transient failures with --retries and suppresses false-positive change webhooks", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-monitor-retry-"));
  try {
    let launchCount = 0;
    const flakyLauncher = async () => {
      launchCount += 1;
      return makeFakeLauncher({ failPricing: launchCount === 1 })();
    };
    const webhooks = [];
    const fetchImpl = async (url, init) => {
      webhooks.push(JSON.parse(init.body));
      return { ok: true, status: 200 };
    };

    const res = await runMonitorCheck({
      afterUrl: "https://prod.example.com",
      routes: ["/pricing"],
      repo: dir,
      mobile: false,
      retries: 1,
      retryDelayMs: 0,
      receipt: true,
      webhookUrl: "https://hooks.slack.com/services/T/B/X",
      notifyOn: "change",
      lang: "en",
      launcher: flakyLauncher,
      fetchImpl
    });

    assert.equal(launchCount, 2);
    assert.equal(res.verdict, "PASS");
    assert.equal(res.attempts, 2);
    assert.equal(res.flakyRecovered, true);
    assert.equal(res.sla.flakyRecoveredRuns, 1);
    assert.equal(webhooks.length, 0);
    assert.match(res.signoffHtmlPath ?? "", /signoff\.html$/);
    assert.match(res.latest.signoffHtmlPath ?? "", /signoff\.html$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runMonitorCheck forwards checkKeyboard and catches Tab focus traps in SLA monitor", async (t) => {
  const { findSystemBrowser } = await import("../bin/cdp.mjs");
  const browserPath = await findSystemBrowser();
  if (!browserPath) {
    t.skip("No Chrome/Chromium available for live CDP monitor keyboard test");
    return;
  }
  const srv = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Monitor Keyboard</title></head><body><main><h1>Monitor</h1><button id="trap-btn">Stuck</button><button id="next-btn">Next</button></main><script>document.getElementById('trap-btn').addEventListener('keydown', (e) => { if (e.key === 'Tab') e.preventDefault(); });</script></body></html>`);
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();
  const dir = await mkdtemp(join(tmpdir(), "proofrun-monitor-kb-"));
  try {
    const res = await runMonitorCheck({
      afterUrl: `http://127.0.0.1:${port}/`,
      routes: ["/"],
      repo: dir,
      mobile: false,
      checkKeyboard: true,
      lang: "en"
    });
    assert.equal(res.verdict, "FAIL");
    const audit = JSON.parse(await readFile(res.latest.auditPath, "utf8"));
    const desktop = audit.routes?.[0]?.surfaces?.find((s) => s.id === "desktop");
    assert.ok((desktop?.domAudit?.keyboardTrapCount ?? 0) >= 1, "expected keyboardTrapCount >= 1");
    assert.ok(desktop?.issues?.some((i) => i.kind === "keyboard-trap"), "expected keyboard-trap issue");
  } finally {
    await rm(dir, { recursive: true, force: true });
    await new Promise((resolve) => srv.close(resolve));
  }
});

test("runMonitorCheck propagates ignoreSelectors from config and options", async () => {
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-monitor-mask-"));
  try {
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({
      url: "https://monitor.example.local",
      mobile: false,
      ignoreSelectors: [".clock-widget"]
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
              async title() { return "Monitor Mask"; },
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

    await runMonitorCheck({ repo: dir, launcher });
    assert.ok(seenMaskCalls.some((s) => s.includes(".clock-widget")), "expected config ignoreSelectors in monitor");

    seenMaskCalls.length = 0;
    await runMonitorCheck({ repo: dir, ignoreSelectors: [".banner-override"], launcher });
    assert.ok(seenMaskCalls.some((s) => s.includes(".banner-override")), "expected explicit ignoreSelectors in monitor");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("proofrun_monitor MCP schema and handler forward maskSelectors and ignoreSelectors", async () => {
  const { MCP_TOOLS, callMcpTool } = await import("../bin/mcp.mjs");
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const monitorTool = MCP_TOOLS.find((t) => t.name === "proofrun_monitor");
  assert.ok(monitorTool.inputSchema.properties.maskSelectors, "proofrun_monitor schema missing maskSelectors");
  assert.ok(monitorTool.inputSchema.properties.ignoreSelectors, "proofrun_monitor schema missing ignoreSelectors");

  const dir = await mkdtemp(join(tmpdir(), "proofrun-mcp-monitor-mask-"));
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
              async title() { return "MCP Monitor Mask"; },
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

    await callMcpTool("proofrun_monitor", {
      repo: dir,
      afterUrl: "https://monitor.example.local",
      mobile: false,
      ignoreSelectors: [".sla-clock"]
    }, { launcher });
    assert.ok(seenMaskCalls.some((s) => s.includes(".sla-clock")));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runMonitorCheck and proofrun_monitor inherit strictSecurityProbes and throttle from proofrun.config.json", async () => {
  const { createServer } = await import("node:http");
  const { callMcpTool, handleJsonRpcMessage } = await import("../bin/mcp.mjs");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-monitor-strict-"));
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<!doctype html><html><head><title>Monitor</title></head><body><main><h1>OK</h1></main></body></html>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const seenThrottles = [];
  try {
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({
      version: 1,
      url: `http://127.0.0.1:${port}/`,
      routes: ["/"],
      strictSecurityProbes: true,
      throttle: "4g"
    }), "utf8");

    const launcher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            async setNetworkThrottle(preset) { seenThrottles.push(preset); },
            async goto() { return { status: () => 200, headers: () => ({ "content-type": "text/html" }) }; },
            async waitForLoadState() {},
            async waitForTimeout() {},
            async title() { return "Monitor"; },
            url() { return `http://127.0.0.1:${port}/`; },
            async evaluate() {
              return { title: "Monitor", lang: "en", overflowX: 0, scrollWidth: 1280, innerWidth: 1280, consoleErrors: [], pageErrors: [], failedRequests: [], emptyControls: [], brokenImages: [], leakedTokens: [], occludedElements: [], textLength: 2, hasH1: true, h1Count: 1, headingOrderIssues: [], landmarkIssues: [], unlabeledInputs: [], focusableCount: 0, links: [], forms: [] };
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

    const monRes = await callMcpTool("proofrun_monitor", { repo: dir, mobile: false }, { launcher });
    assert.ok(seenThrottles.includes("4g"), "expected 4g throttle from config");
    const auditJson = JSON.parse(await readFile(monRes.latest.auditPath, "utf8"));
    assert.equal(auditJson.routes[0].surfaces[0].domAudit.launchReadiness.inspected, true);

    const listResp = await handleJsonRpcMessage({ jsonrpc: "2.0", id: 92, method: "tools/list" });
    const monTool = listResp.result.tools.find((t) => t.name === "proofrun_monitor");
    assert.ok(monTool?.inputSchema?.properties?.strictSecurityProbes);
    assert.ok(monTool?.inputSchema?.properties?.throttle);

    const dts = await readFile(new URL("../types/index.d.ts", import.meta.url), "utf8");
    const monSig = dts.slice(dts.indexOf("export function runMonitorCheck"), dts.indexOf("export function runMonitorCheck") + 800);
    assert.match(monSig, /strictSecurityProbes\?: boolean/);
    assert.match(monSig, /throttle\?: ThrottlePreset \| null/);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("runMonitorCheck, proofrun_monitor MCP, and types/index.d.ts support strictSlop from args and proofrun.config.json", async () => {
  const { createServer } = await import("node:http");
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const { callMcpTool } = await import("../bin/mcp.mjs");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-mon-strict-slop-"));
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html lang='en'><head><title>Mon Slop</title></head><body><main><h1>Mon Slop</h1><button>Export (Beta)</button></main></body></html>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();

  try {
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({
      url: `http://127.0.0.1:${port}/`,
      strictSlop: true,
      mobile: false,
      receipt: false
    }), "utf8");

    const launcher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            url() { return `http://127.0.0.1:${port}/`; },
            async title() { return "Mon Slop"; },
            async goto() { return { status: () => 200, headers: () => ({ "content-type": "text/html" }) }; },
            async waitForLoadState() {},
            async waitForTimeout() {},
            async evaluate() {
              return {
                title: "Mon Slop", lang: "en", overflowX: 0, scrollWidth: 1280, innerWidth: 1280,
                consoleErrors: [], pageErrors: [], failedRequests: [], emptyControls: [],
                brokenImages: [], leakedTokens: [], occludedElements: [], textLength: 20,
                hasH1: true, h1Count: 1, headingOrderIssues: [], landmarkIssues: [],
                unlabeledInputs: [], focusableCount: 1, links: [], forms: [],
                slopSignals: { uiLabels: [{ selector: "button", text: "Export (Beta)" }] }
              };
            },
            async screenshot({ path }) {
              const raw = Buffer.alloc(24 * 16 * 4, 240);
              for (let i = 0; i < 24 * 4 * 4; i += 4) {
                raw[i] = 30; raw[i + 1] = 60; raw[i + 2] = 120; raw[i + 3] = 255;
              }
              const png = encodePngRgba(24, 16, raw);
              await writeFile(path, png);
              return png;
            }
          }),
          async close() {}
        }),
        async close() {}
      })
    });

    const monRes = await callMcpTool("proofrun_monitor", { repo: dir, mobile: false }, { launcher });
    assert.equal(monRes.latest.verdict, "FAIL", "Expected strictSlop=true in config to fail monitor run on slop findings");

    const dts = await readFile(new URL("../types/index.d.ts", import.meta.url), "utf8");
    const monSig = dts.slice(dts.indexOf("export function runMonitorCheck"), dts.indexOf("export function runMonitorCheck") + 900);
    assert.match(monSig, /strictSlop\?: boolean/);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
