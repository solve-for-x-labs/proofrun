import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { exportFlowToPlaywright, isSensitiveFieldHints, runFlowReplay, validateProofRunFlow } from "../bin/flow.mjs";
import { buildFixPrompt } from "../bin/fix-prompt.mjs";
import { buildSarifReport } from "../bin/sarif.mjs";
import { renderShareableQaCardSvg } from "../bin/card.mjs";
import { verifySignOffReceipt } from "../bin/receipt.mjs";
import { callMcpTool } from "../bin/mcp.mjs";

const exec = promisify(execFile);

async function makeTempRepo() {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-flow-"));
  await exec("git", ["init", "-q"], { cwd: dir });
  await exec("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  await exec("git", ["config", "user.name", "Test"], { cwd: dir });
  await writeFile(join(dir, "index.html"), "<h1>ok</h1>\n");
  await exec("git", ["add", "."], { cwd: dir });
  await exec("git", ["commit", "-qm", "init"], { cwd: dir });
  return dir;
}

test("validateProofRunFlow and exportFlowToPlaywright enforce sensitive field redaction and semantic locators", () => {
  assert.equal(isSensitiveFieldHints({ type: "password" }), true);
  assert.equal(isSensitiveFieldHints({ name: "credit_card_cvv" }), true);
  assert.equal(isSensitiveFieldHints({ name: "email", label: "Work Email" }), false);

  const flow = validateProofRunFlow({
    name: "Signup & Checkout",
    startUrl: "https://app.example.com/",
    steps: [
      { action: "click", locator: { role: "button", name: "Get Started", cssFallback: "button.bg-blue-600" } },
      { action: "fill", locator: { label: "Work Email", role: "textbox", name: "Work Email" }, value: "founder@example.com" },
      { action: "fill", locator: { label: "Password", placeholder: "Enter password" }, value: "$DEMO_PASS", envVar: "DEMO_PASS", redacted: true },
      { action: "select", locator: { label: "Plan" }, value: "pro" },
      { action: "click", locator: { testId: "submit-checkout" } },
      { action: "assert-text", text: "Welcome aboard" },
      { action: "audit-checkpoint", label: "Post-signup screen" }
    ]
  });

  assert.equal(flow.kind, "proofrun-flow");
  assert.equal(flow.steps[2].redacted, true);

  const pw = exportFlowToPlaywright(flow);
  assert.ok(pw.includes('import { test, expect } from "@playwright/test";'));
  assert.ok(pw.includes('page.getByRole("button", { name: "Get Started" }).click()'));
  assert.ok(pw.includes('page.getByRole("textbox", { name: "Work Email" }).fill("founder@example.com")'));
  assert.ok(pw.includes('page.getByLabel("Password").fill(process.env.DEMO_PASS ?? "")'));
  assert.ok(pw.includes('page.getByTestId("submit-checkout").click()'));
  assert.ok(pw.includes('await expect(page.getByText("Welcome aboard")).toBeVisible();'));
});

test("live Chrome CDP replays resilient semantic flow even after full Tailwind/DOM rewrite, redacts passwords, and fails cleanly when broken", async () => {
  const repo = await makeTempRepo();
  let mode = "rewritten-healthy";
  const secretPass = ["My", "Super", "Flow", "Pass", "99"].join("-");

  const server = createServer((req, res) => {
    const url = (req.url || "/").split("?")[0];
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    if (url === "/") {
      // Notice completely different Tailwind classes & nested wrappers than cssFallback ("button.old-btn-123")!
      res.end(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Vibe Checkout Demo</title></head>
<body style="margin:0;padding:32px;background:${mode === "visual-drift" ? "#fee2e2" : "#ffffff"};color:#0f172a;font-family:sans-serif">
  <main>
    <h1>Acme Vibe SaaS</h1>
    ${mode === "visual-drift" ? '<div style="height:180px;background:#dc2626;color:#fff;padding:16px;font-weight:800">UNEXPECTED VISUAL REGRESSION BANNER</div>' : ""}
    <div class="new-wrapper-v2">
      <button type="button" class="completely-new-tailwind-btn" onclick="document.getElementById('formWrap').hidden = false">Start Free Trial</button>
    </div>
    <section id="formWrap" hidden style="margin-top:20px">
      <label for="u-email">Work Email</label>
      <input id="u-email" type="email" placeholder="you@company.com">
      <label for="u-pass">Password</label>
      <input id="u-pass" type="password">
      <label for="u-plan">Billing Plan</label>
      <select id="u-plan"><option value="starter">Starter</option><option value="pro">Pro</option></select>
      <button type="button" data-testid="complete-signup" onclick="
        const email = document.getElementById('u-email').value;
        const pass = document.getElementById('u-pass').value;
        const plan = document.getElementById('u-plan').value;
        const msg = document.getElementById('resultMsg');
        msg.textContent = ${mode === "broken" ? "'Total: $NaN (error)'" : "(email && pass.length > 5 && plan === 'pro') ? 'Order Confirmed for ' + email : 'Missing input'"};
      ">Complete Order</button>
      <p id="resultMsg" style="margin-top:14px;font-weight:700"></p>
    </section>
  </main>
</body>
</html>`);
      return;
    }
    res.end("Not found");
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/`;

  const flow = {
    name: "Trial Checkout Flow",
    startUrl: baseUrl,
    steps: [
      { action: "click", label: "Open trial form", locator: { role: "button", name: "Start Free Trial", cssFallback: "button.old-btn-123" } },
      { action: "fill", label: "Enter email", locator: { label: "Work Email", cssFallback: "#old-email" }, value: "pm@soluni.io" },
      { action: "fill", label: "Enter password", locator: { label: "Password" }, value: "$FLOW_TEST_PW", envVar: "FLOW_TEST_PW", redacted: true },
      { action: "select", label: "Select Pro plan", locator: { label: "Billing Plan" }, value: "Pro" },
      { action: "click", label: "Submit signup", locator: { testId: "complete-signup", cssFallback: "#old-submit" } },
      { action: "assert-text", label: "Confirm order banner", text: "Order Confirmed for pm@soluni.io" },
      { action: "audit-checkpoint", label: "Verify confirmed checkout state" }
    ]
  };

  try {
    // 1. Healthy replay succeeds even though every cssFallback is obsolete!
    const okRes = await runFlowReplay(flow, {
      repo,
      outDir: join(repo, ".proofrun", "flow-pass"),
      mobile: false,
      receipt: true,
      brand: "Soluni",
      client: "Acme",
      lang: "en",
      env: { FLOW_TEST_PW: secretPass }
    });
    assert.equal(okRes.verdict, "PASS");
    assert.equal(okRes.healthScore, 100);
    assert.equal(okRes.grade, "A");
    assert.equal(okRes.manifest.surfaces[0].steps[0].matchedBy, "role-name");
    assert.equal(okRes.manifest.surfaces[0].steps[1].matchedBy, "label");
    assert.equal(okRes.manifest.surfaces[0].steps[4].matchedBy, "testid");

    // Verify receipt passes PBP v1 SHA-256 verification and ZERO password leaked into artifacts!
    const receiptObj = JSON.parse(await readFile(okRes.receiptPath, "utf8"));
    assert.equal(verifySignOffReceipt(receiptObj).ok, true);
    const rawResult = await readFile(okRes.resultPath, "utf8");
    const rawHtml = await readFile(okRes.reportPath, "utf8");
    assert.equal(rawResult.includes(secretPass), false, "Secret password must never leak into flow-result.json");
    assert.equal(rawHtml.includes(secretPass), false, "Secret password must never leak into flow-report.html");

    // 2. Broken state fails cleanly with step error, AI Fix Prompt, SARIF, and QA Card!
    mode = "broken";
    const failRes = await runFlowReplay(flow, {
      repo,
      outDir: join(repo, ".proofrun", "flow-fail"),
      mobile: false,
      lang: "en",
      stepTimeoutMs: 1200,
      env: { FLOW_TEST_PW: secretPass }
    });
    assert.equal(failRes.verdict, "FAIL");
    assert.ok(failRes.healthScore < 100);

    const prompt = buildFixPrompt(failRes.manifest, { lang: "en", targetTool: "lovable" });
    assert.equal(prompt.verdict, "FAIL");
    assert.ok(prompt.prompt.includes("Flow Step #6 FAILED"));

    const sarif = buildSarifReport(failRes.manifest);
    assert.ok(sarif.runs[0].results.length >= 1);

    const cardSvg = renderShareableQaCardSvg(failRes.manifest, { lang: "en" });
    assert.ok(cardSvg.startsWith("<svg"));

    // 3. Visual regression diff inside multi-step Vibe Flow (--baseline-flow)
    mode = "rewritten-healthy";
    const baseDir = join(repo, ".proofrun", "flow-pass");
    const sameDiffRes = await runFlowReplay(flow, {
      repo,
      outDir: join(repo, ".proofrun", "flow-same"),
      mobile: false,
      baselineFlow: baseDir,
      maxDiffRatio: 0.01,
      ignoreAntialiasing: true,
      lang: "en",
      env: { FLOW_TEST_PW: secretPass }
    });
    assert.equal(sameDiffRes.verdict, "PASS", JSON.stringify(sameDiffRes.manifest.surfaces[0].issues));
    const sameCheckpoint = sameDiffRes.manifest.surfaces[0].steps.find((st) => st.visualDiff);
    assert.ok(sameCheckpoint, "Checkpoint must attach visualDiff when baselineFlow matches");
    assert.equal(sameCheckpoint.visualDiff.exceededThreshold, false);

    mode = "visual-drift";
    const driftRes = await runFlowReplay(flow, {
      repo,
      outDir: join(repo, ".proofrun", "flow-drift"),
      mobile: false,
      baselineFlow: baseDir,
      maxDiffRatio: 0.01,
      lang: "en",
      env: { FLOW_TEST_PW: secretPass }
    });
    assert.equal(driftRes.verdict, "FAIL", "Visual drift on inner flow step must fail diff-threshold");
    const driftStep = driftRes.manifest.surfaces[0].steps.find((st) => st.visualDiff?.exceededThreshold);
    assert.ok(driftStep, "Expected exceeded visualDiff on inner flow step");
    assert.ok(driftStep.visualDiff.diffHeatmap, "Expected diff heatmap PNG path");
    assert.ok(driftRes.manifest.surfaces[0].issues.some((iss) => iss.kind === "diff-threshold"));
    const driftHtml = await readFile(driftRes.reportPath, "utf8");
    assert.match(driftHtml, /Diff \d+(\.\d+)?%/, "flow-report.html must display Diff badge");
    assert.match(driftHtml, /visual diff heatmap/, "flow-report.html must embed visual diff heatmap");

    // 4. MCP proofrun_flow works cleanly with inline flow
    mode = "rewritten-healthy";
    const mcpRes = await callMcpTool("proofrun_flow", {
      flow: {
        name: "Quick Click Flow",
        startUrl: baseUrl,
        steps: [
          { action: "click", locator: { role: "button", name: "Start Free Trial" } },
          { action: "assert-visible", locator: { testId: "complete-signup" } }
        ]
      },
      mobile: false,
      repo
    });
    assert.equal(mcpRes.verdict, "PASS");
    assert.ok(mcpRes.playwrightCode.includes('page.getByRole("button", { name: "Start Free Trial" }).click()'));
  } finally {
    await new Promise((r) => server.close(r));
    await rm(repo, { recursive: true, force: true });
  }
});

test("proofrun_flow MCP schema, runFlowReplay, and CLI proofrun flow support maskSelectors/ignoreSelectors", async () => {
  const { MCP_TOOLS } = await import("../bin/mcp.mjs");
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const flowTool = MCP_TOOLS.find((t) => t.name === "proofrun_flow");
  assert.ok(flowTool.inputSchema.properties.maskSelectors, "proofrun_flow schema missing maskSelectors");
  assert.ok(flowTool.inputSchema.properties.ignoreSelectors, "proofrun_flow schema missing ignoreSelectors");

  const repo = await mkdtemp(join(tmpdir(), "proofrun-flow-mask-"));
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
              async title() { return "Flow Mask"; },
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

    await callMcpTool("proofrun_flow", {
      repo,
      mobile: false,
      ignoreSelectors: [".flow-clock"],
      flow: {
        name: "Mask Flow",
        startUrl: "https://flow.example.local",
        steps: [{ action: "audit-checkpoint", label: "Check" }]
      }
    }, { launcher });
    assert.ok(seenMaskCalls.some((s) => s.includes(".flow-clock")), "expected ignoreSelectors in proofrun_flow");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("runFlowReplay resolves relative flowInput, outDir, and exportPlaywrightPath against repo", async () => {
  const { mkdir } = await import("node:fs/promises");
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const repo = await mkdtemp(join(tmpdir(), "proofrun-flow-rel-"));
  try {
    await mkdir(join(repo, "flows"), { recursive: true });
    await writeFile(join(repo, "flows", "check.json"), JSON.stringify({
      name: "Repo Relative Flow",
      startUrl: "https://flow.example.local",
      steps: [{ action: "audit-checkpoint", label: "Check" }]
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
              async title() { return "Rel Flow"; },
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

    const res = await runFlowReplay("flows/check.json", {
      repo,
      outDir: "rel-flow-out",
      exportPlaywrightPath: "rel-flow.spec.ts",
      mobile: false,
      launcher
    });
    assert.equal(res.resultPath, join(repo, "rel-flow-out", "flow-result.json"));
    assert.equal(res.playwrightPath, join(repo, "rel-flow.spec.ts"));
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("runFlowReplay filters ERR_BLOCKED_BY_CLIENT and third-party tracker noise while keeping real failures", async () => {
  const repo = await mkdtemp(join(tmpdir(), "proofrun-flow-noise-"));
  try {
    const { encodePngRgba } = await import("../bin/png-pixel.mjs");
    const png = encodePngRgba(24, 16, Buffer.alloc(24 * 16 * 4, 255));
    const launcher = async () => ({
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
              async evaluate() { return { broken: 0, overflow: 0 }; },
              async screenshot({ path }) { await writeFile(path, png); return png; }
            };
          },
          async close() {}
        }),
        async close() {}
      })
    });

    const res = await runFlowReplay({
      name: "noise-check",
      startUrl: "https://app.example.com/",
      steps: [{ id: "open", action: "navigate", url: "/" }]
    }, {
      repo,
      mobile: false,
      launcher
    });
    const surface = res.manifest.surfaces[0];
    const netAndConsole = (surface.issues ?? []).filter((i) => i.kind === "network" || i.kind === "console");
    assert.ok(netAndConsole.length >= 1);
    assert.ok(netAndConsole.every((i) => i.kind === "network" && i.raw === "net::ERR_FAILED https://app.example.com/api/checkout"));
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("runFlowReplay passes strictSecurityProbes to classifyInsecureForms on HTTP URLs", async () => {
  const repo = await mkdtemp(join(tmpdir(), "proofrun-strict-form-flow-"));
  try {
    const { encodePngRgba } = await import("../bin/png-pixel.mjs");
    const png = encodePngRgba(24, 16, Buffer.alloc(24 * 16 * 4, 255));
    const launcher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            url() { return "http://127.0.0.1:3000/"; },
            async title() { return "Flow"; },
            async goto() { return { status: () => 200 }; },
            async waitForTimeout() {},
            async evaluate(fn) {
              if (String(fn).trim() === "() => window.location.href") return "http://127.0.0.1:3000/";
              return {
                broken: 0,
                overflow: 0,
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

    const res = await runFlowReplay({
      name: "strict-form-flow",
      startUrl: "http://127.0.0.1:3000/",
      steps: [
        { id: "open", action: "navigate", url: "/" },
        { id: "audit", action: "audit-checkpoint" }
      ]
    }, {
      repo,
      mobile: false,
      strictSecurityProbes: true,
      launcher
    });
    const auditStep = res.manifest.surfaces[0].steps[1];
    assert.ok((auditStep.issues ?? []).some((i) => i.kind === "insecure-form"));
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
