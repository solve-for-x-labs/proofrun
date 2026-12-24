import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { encodePngRgba } from "../bin/png-pixel.mjs";
import { shouldNotifyVerdict } from "../bin/notify.mjs";
import { computeSlaSummary, runMonitorCheck } from "../bin/monitor.mjs";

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
