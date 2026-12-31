import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { initProofRunConfig } from "../bin/config.mjs";
import { formatDoctorReport, runDoctor } from "../bin/doctor.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

test("runDoctor passes on Node 22+ and gives friendly Playwright guidance when absent", async () => {
  const report = await runDoctor({
    repo: resolve("."),
    lang: "ko",
    nodeVersion: "22.14.0",
    browserProbe: async () => ({ name: "Google Chrome", path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" }),
    playwrightProbe: async () => false
  });
  assert.equal(report.status, "PASS");
  assert.equal(report.checks.find((c) => c.id === "node")?.status, "PASS");
  const coreDetail = report.checks.find((c) => c.id === "core-zero-dep")?.detail ?? "";
  assert.match(coreDetail, /\bship\b/);
  assert.match(coreDetail, /\bbatch\b/);
  assert.match(coreDetail, /\bflow\b/);
  assert.match(coreDetail, /\blinks\b/);
  assert.match(coreDetail, /\blaunch-readiness\b/);
  assert.equal(report.checks.find((c) => c.id === "config")?.status, "INFO");
  const pwCheck = report.checks.find((c) => c.id === "playwright");
  assert.equal(pwCheck?.status, "INFO");
  assert.match(pwCheck?.detail ?? "", /ship\/audit\/compare\/check/);
  const text = formatDoctorReport(report);
  assert.match(text, /ProofRun 환경 점검 \(PASS\)/);
  assert.match(text, /npx playwright install chromium/);
});

test("runDoctor validates proofrun.config.json, detects framework defaults, and probes --check-url reachability", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-doctor-cfg-"));
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<html><body>OK</body></html>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  try {
    // 1. Missing config detects Vite defaults and suggests `proofrun init`
    await writeFile(join(dir, "package.json"), JSON.stringify({ name: "demo-vite", devDependencies: { vite: "^6.0.0" } }), "utf8");
    const missingReport = await runDoctor({ repo: dir, lang: "en", playwrightProbe: async () => false });
    const missingCfg = missingReport.checks.find((c) => c.id === "config");
    assert.equal(missingCfg?.status, "INFO");
    assert.equal(missingCfg?.framework, "vite");
    assert.match(missingCfg?.remedy ?? "", /npx @solve-for-x-labs\/proofrun init --url http:\/\/localhost:5173/);

    // 2. Valid config + live reachable URL via --check-url -> PASS
    await initProofRunConfig({
      repo: dir,
      url: `http://127.0.0.1:${port}/`,
      routes: ["/", "/pricing"],
      targetTool: "lovable",
      brand: "Soluni",
      client: "Acme Corp",
      minScore: 90
    });
    const validReport = await runDoctor({ repo: dir, lang: "en", checkUrl: true, playwrightProbe: async () => false });
    const cfgCheck = validReport.checks.find((c) => c.id === "config");
    assert.equal(cfgCheck?.status, "PASS");
    assert.match(cfgCheck?.detail ?? "", /Soluni · Acme Corp/);
    assert.match(cfgCheck?.detail ?? "", /minScore 90/);
    assert.deepEqual(cfgCheck?.branding, { brand: "Soluni", client: "Acme Corp" });
    assert.equal(cfgCheck?.gates?.minScore, 90);
    const urlCheck = validReport.checks.find((c) => c.id === "target-url");
    assert.equal(urlCheck?.status, "PASS");
    assert.equal(urlCheck?.httpStatus, 200);

    // 3. Unreachable URL reports WARN with dev-server guidance
    const downReport = await runDoctor({
      repo: dir,
      lang: "ko",
      checkUrl: true,
      urlProbe: async () => ({ ok: false, status: null, error: "ECONNREFUSED" }),
      playwrightProbe: async () => false
    });
    assert.equal(downReport.status, "WARN");
    assert.equal(downReport.checks.find((c) => c.id === "target-url")?.status, "WARN");
    assert.match(downReport.checks.find((c) => c.id === "target-url")?.remedy ?? "", /npm run dev/);

    // 4. Corrupt proofrun.config.json fails doctor check cleanly
    await writeFile(join(dir, "proofrun.config.json"), "{ invalid json", "utf8");
    const invalidReport = await runDoctor({ repo: dir, lang: "en", playwrightProbe: async () => false });
    assert.equal(invalidReport.status, "FAIL");
    assert.equal(invalidReport.checks.find((c) => c.id === "config")?.status, "FAIL");
    assert.match(invalidReport.checks.find((c) => c.id === "config")?.remedy ?? "", /proofrun init --force/);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("runDoctor fails when Node major version is below 22", async () => {
  const report = await runDoctor({
    repo: resolve("."),
    lang: "en",
    nodeVersion: "20.11.0",
    playwrightProbe: async () => true
  });
  assert.equal(report.status, "FAIL");
  assert.equal(report.checks.find((c) => c.id === "node")?.status, "FAIL");
});

test("CLI `proofrun doctor --json` outputs valid JSON", async () => {
  const { stdout } = await exec("node", [CLI, "doctor", "--json"]);
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.kind, "proofrun-doctor");
  assert.ok(Array.isArray(parsed.checks));
  assert.ok(parsed.checks.some((c) => c.id === "config"));
});

test("runDoctor surfaces configured viewports and redacted webhook provider without leaking secret URLs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-doctor-vw-"));
  try {
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({
      url: "http://127.0.0.1:3000",
      viewports: ["mobile:375x812", "tablet:768x1024", "desktop:1440x900"],
      webhookUrl: "https://hooks.slack.com/services/T000/B000/SECRET_TOKEN"
    }), "utf8");
    const report = await runDoctor({ repo: dir, lang: "en", playwrightProbe: async () => false });
    const cfg = report.checks.find((c) => c.id === "config");
    assert.equal(cfg?.status, "PASS");
    assert.match(cfg?.detail ?? "", /3 viewports/);
    assert.match(cfg?.detail ?? "", /webhook:slack/);
    assert.doesNotMatch(cfg?.detail ?? "", /SECRET_TOKEN/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runDoctor validates configured storageState without leaking secrets and warns when missing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-doctor-ss-"));
  try {
    await writeFile(join(dir, "auth.json"), JSON.stringify({
      cookies: [{ name: "sid", value: "SECRET_DOCTOR_COOKIE", domain: "app.local", path: "/" }],
      origins: [{ origin: "https://app.local", localStorage: [{ name: "jwt", value: "SECRET_DOCTOR_JWT" }] }]
    }), "utf8");
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({
      url: "https://app.local",
      storageState: "auth.json",
      retries: 2
    }), "utf8");

    const okReport = await runDoctor({ repo: dir, lang: "en", playwrightProbe: async () => false });
    const cfgOk = okReport.checks.find((c) => c.id === "config");
    assert.equal(cfgOk?.status, "PASS");
    assert.equal(cfgOk?.gates?.retries, 2);
    assert.match(cfgOk?.detail ?? "", /retries:2/);
    assert.match(cfgOk?.detail ?? "", /storageState:1c\/1o/);
    assert.doesNotMatch(cfgOk?.detail ?? "", /SECRET_DOCTOR_COOKIE/);
    assert.doesNotMatch(cfgOk?.detail ?? "", /SECRET_DOCTOR_JWT/);
    const core = okReport.checks.find((c) => c.id === "core-zero-dep");
    assert.match(core?.detail ?? "", /\bmonitor\b/);
    assert.match(core?.detail ?? "", /\bcheck\b/);
    assert.match(core?.detail ?? "", /\bissue\b/);
    assert.match(core?.detail ?? "", /\bauth\b/);

    await rm(join(dir, "auth.json"));
    const missingReport = await runDoctor({ repo: dir, lang: "en", playwrightProbe: async () => false });
    const cfgWarn = missingReport.checks.find((c) => c.id === "config");
    assert.equal(cfgWarn?.status, "WARN");
    assert.match(cfgWarn?.detail ?? "", /storageState/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("initProofRunConfig and runDoctor support checkKeyboard and baselineTag gates", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-doctor-kb-"));
  try {
    const { initProofRunConfig } = await import("../bin/config.mjs");
    const created = await initProofRunConfig({
      repo: dir,
      url: "https://agency.example.com/",
      checkKeyboard: true,
      baselineTag: "proofrun-baseline"
    });
    assert.equal(created.config.checkKeyboard, true);
    assert.equal(created.config.baselineTag, "proofrun-baseline");

    const report = await runDoctor({ repo: dir, lang: "en", playwrightProbe: async () => false });
    const cfg = report.checks.find((c) => c.id === "config");
    assert.equal(cfg?.status, "PASS");
    assert.equal(cfg?.gates?.checkKeyboard, true);
    assert.equal(cfg?.gates?.baselineTag, "proofrun-baseline");
    assert.match(cfg?.detail ?? "", /checkKeyboard/);
    assert.match(cfg?.detail ?? "", /baselineTag:proofrun-baseline/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runDoctor surfaces probeSecurity, throttle, and notifyOn in gates and detail", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-doctor-gates-"));
  try {
    const { initProofRunConfig } = await import("../bin/config.mjs");
    await initProofRunConfig({
      repo: dir,
      url: "https://agency.example.com/",
      probeSecurity: true,
      throttle: "4g",
      notifyOn: "change"
    });
    const report = await runDoctor({ repo: dir, lang: "en", playwrightProbe: async () => false });
    const cfg = report.checks.find((c) => c.id === "config");
    assert.equal(cfg?.status, "PASS");
    assert.equal(cfg?.gates?.probeSecurity, true);
    assert.equal(cfg?.gates?.throttle, "4g");
    assert.equal(cfg?.gates?.notifyOn, "change");
    assert.match(cfg?.detail ?? "", /probeSecurity/);
    assert.match(cfg?.detail ?? "", /throttle:4g/);
    assert.match(cfg?.detail ?? "", /notifyOn:change/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runDoctor and setupAiIntegrations detect framework dev-port and surface ship/ui next steps", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-onboard-"));
  try {
    await writeFile(join(dir, "package.json"), JSON.stringify({
      name: "vite-app",
      dependencies: { vite: "^6.0.0" }
    }), "utf8");

    const doctorReport = await runDoctor({ repo: dir, lang: "en", playwrightProbe: async () => false });
    assert.equal(doctorReport.detected?.framework, "vite");
    assert.equal(doctorReport.detected?.url, "http://localhost:5173");
    assert.ok(Array.isArray(doctorReport.nextSteps) && doctorReport.nextSteps.some((s) => /proofrun ship http:\/\/localhost:5173/.test(s)));
    assert.ok(doctorReport.nextSteps.some((s) => /proofrun ui/.test(s)));
    const formatted = formatDoctorReport(doctorReport);
    assert.match(formatted, /proofrun ship http:\/\/localhost:5173/);
    assert.match(formatted, /proofrun ui/);

    const { setupAiIntegrations } = await import("../bin/setup-ai.mjs");
    const setupReport = await setupAiIntegrations({ repo: dir, target: "cursor", dryRun: true });
    assert.equal(setupReport.detected?.framework, "vite");
    assert.equal(setupReport.detected?.url, "http://localhost:5173");
    assert.ok(Array.isArray(setupReport.nextSteps) && setupReport.nextSteps.some((s) => /proofrun ship http:\/\/localhost:5173/.test(s)));
    assert.ok(setupReport.nextSteps.some((s) => /proofrun ui/.test(s)));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runDoctor surfaces maskSelectors, ignoreSelectors, and strictSecurityProbes in gates and detail", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-doctor-noise-gates-"));
  try {
    await initProofRunConfig({
      repo: dir,
      url: "https://agency.example.com/",
      maskSelectors: [".timestamp", "[data-live-clock]"],
      ignoreSelectors: [".cookie-banner"],
      strictSecurityProbes: true
    });
    const report = await runDoctor({ repo: dir, lang: "en", playwrightProbe: async () => false });
    const cfg = report.checks.find((c) => c.id === "config");
    assert.equal(cfg?.status, "PASS");
    assert.deepEqual(cfg?.gates?.maskSelectors, [".timestamp", "[data-live-clock]", ".cookie-banner"]);
    assert.equal(cfg?.gates?.strictSecurityProbes, true);
    assert.match(cfg?.detail ?? "", /mask:3/);
    assert.match(cfg?.detail ?? "", /strictSecurityProbes/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
