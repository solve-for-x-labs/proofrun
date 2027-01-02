import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { findSystemBrowser } from "../bin/cdp.mjs";
import { callMcpTool } from "../bin/mcp.mjs";
import { encodePngRgba } from "../bin/png-pixel.mjs";
import {
  DEFAULT_CONFIG_FILENAME,
  detectProjectDefaults,
  initProofRunConfig,
  loadProofRunConfig,
  validateProofRunConfig
} from "../bin/config.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

test("detectProjectDefaults identifies framework ports from package.json", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cfg-detect-"));
  try {
    assert.deepEqual(await detectProjectDefaults(dir), { framework: "web", url: "http://localhost:3000", projectName: null });

    await writeFile(join(dir, "package.json"), JSON.stringify({ name: "my-vite-app", devDependencies: { vite: "^6.0.0" } }), "utf8");
    assert.deepEqual(await detectProjectDefaults(dir), { framework: "vite", url: "http://localhost:5173", projectName: "my-vite-app" });

    await writeFile(join(dir, "package.json"), JSON.stringify({ name: "my-astro", dependencies: { astro: "^5.0.0" } }), "utf8");
    assert.deepEqual(await detectProjectDefaults(dir), { framework: "astro", url: "http://localhost:4321", projectName: "my-astro" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("validateProofRunConfig enforces schema bounds and loadProofRunConfig handles missing files cleanly", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cfg-val-"));
  try {
    const empty = await loadProofRunConfig({ repo: dir });
    assert.equal(empty.exists, false);
    assert.deepEqual(empty.config, {});

    await assert.rejects(() => loadProofRunConfig({ repo: dir, configPath: join(dir, "missing.json") }), /Config file not found/);

    const valid = validateProofRunConfig({
      url: "http://localhost:5173",
      routes: "/, /pricing",
      mobile: true,
      ignoreAntialiasing: true,
      freezeAnimations: true,
      maxDiffRatio: 0.05,
      colorScheme: "dark",
      lang: "ko",
      targetTool: "lovable",
      maskSelectors: [".clock"],
      brand: "Soluni",
      client: "Acme Corp",
      baselineAudit: ".proofrun/baseline/audit.json",
      maxScoreDrop: 5,
      sarif: true,
      receipt: true
    });
    assert.deepEqual(valid.routes, ["/", "/pricing"]);
    assert.equal(valid.targetTool, "lovable");
    assert.equal(valid.colorScheme, "dark");
    assert.equal(valid.brand, "Soluni");
    assert.equal(valid.client, "Acme Corp");
    assert.equal(valid.baselineAudit, ".proofrun/baseline/audit.json");
    assert.equal(valid.maxScoreDrop, 5);
    assert.equal(valid.sarif, true);
    assert.equal(valid.receipt, true);

    const legacyWebhook = validateProofRunConfig({ webhook: "https://example.com/hook" });
    assert.equal(legacyWebhook.webhookUrl, "https://example.com/hook");
    assert.throws(() => validateProofRunConfig({ webhook: "ftp://example.com/hook" }), /http|https/i);

    assert.throws(() => validateProofRunConfig([]), /JSON object/);
    assert.throws(() => validateProofRunConfig({ maxRoutes: 99 }), /between 1 and 20/);
    assert.throws(() => validateProofRunConfig({ maxScoreDrop: 150 }), /between 0 and 100/);
    assert.throws(() => validateProofRunConfig({ maxDiffRatio: 2 }), /between 0 and 1/);
    assert.throws(() => validateProofRunConfig({ colorScheme: "sepia" }), /light.*dark/);
    assert.throws(() => validateProofRunConfig({ targetTool: "unknown-tool" }), /targetTool/);

    await mkdir(join(dir, "custom"), { recursive: true });
    await writeFile(join(dir, "custom", "my.config.json"), JSON.stringify({ url: "https://cfg-rel.example.com" }), "utf8");
    const relLoaded = await loadProofRunConfig({ repo: dir, configPath: "custom/my.config.json" });
    assert.equal(relLoaded.exists, true);
    assert.equal(relLoaded.config.url, "https://cfg-rel.example.com");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI `proofrun init` scaffolds proofrun.config.json and prevents accidental overwrite unless --force", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-init-cli-"));
  try {
    await writeFile(join(dir, "package.json"), JSON.stringify({ name: "vibe-app", dependencies: { next: "^15.0.0" } }), "utf8");

    const first = await exec("node", [CLI, "init", "--repo", dir, "--routes", "/,/pricing", "--tool", "lovable", "--lang", "ko"]);
    assert.match(first.stdout, /ProofRun config initialized \(nextjs\)/);

    const written = JSON.parse(await readFile(join(dir, DEFAULT_CONFIG_FILENAME), "utf8"));
    assert.equal(written.url, "http://localhost:3000");
    assert.deepEqual(written.routes, ["/", "/pricing"]);
    assert.equal(written.targetTool, "lovable");
    assert.equal(written.lang, "ko");
    assert.equal(written.ignoreAntialiasing, true);

    await assert.rejects(
      () => initProofRunConfig({ repo: dir }),
      /Config already exists/
    );

    const second = await exec("node", [CLI, "init", "--repo", dir, "--url", "http://localhost:4000", "--brand", "Soluni", "--client", "Acme Corp", "--min-score", "90", "--viewports", "mobile:375x812,tablet:768x1024", "--receipt", "--force"]);
    assert.match(second.stdout, /http:\/\/localhost:4000/);
    const overwritten = JSON.parse(await readFile(join(dir, DEFAULT_CONFIG_FILENAME), "utf8"));
    assert.equal(overwritten.url, "http://localhost:4000");
    assert.equal(overwritten.brand, "Soluni");
    assert.equal(overwritten.client, "Acme Corp");
    assert.equal(overwritten.minScore, 90);
    assert.deepEqual(overwritten.viewports, ["mobile:375x812", "tablet:768x1024"]);
    assert.equal(overwritten.receipt, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI `proofrun audit` and `fix-prompt` honor proofrun.config.json defaults with zero URL flags and allow CLI overrides", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const pageHtml = (title) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
    <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' fill='%232563eb'/%3E%3C/svg%3E">
    <style>body{margin:0;background:#f4f7fb;color:#191f28;font:16px/1.5 sans-serif}
    header{background:#111827;color:#fff;padding:24px 32px}
    main{padding:32px;display:grid;gap:20px;grid-template-columns:repeat(2,minmax(0,1fr))}
    .card{background:#fff;border:2px solid #cbd5e1;border-radius:12px;padding:24px;min-height:180px}
    .cta{display:inline-block;margin-top:12px;padding:12px 20px;background:#2563eb;color:#fff;border-radius:8px;text-decoration:none}</style></head>
    <body><header><h1>${title}</h1></header><main><section class="card"><h2>Overview</h2><p>Clean config-driven audit page with rich visual contrast.</p><a class="cta" href="/pricing">View plans</a></section><section class="card"><h2>Status</h2><p>All visual sections rendered cleanly.</p></section></main></body></html>`;

  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(pageHtml(req.url === "/pricing" ? "Pricing" : "Home"));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cfg-e2e-"));

  try {
    await exec("node", [
      CLI, "init",
      "--repo", dir,
      "--url", `http://127.0.0.1:${port}/`,
      "--routes", "/,/pricing",
      "--tool", "lovable",
      "--lang", "en"
    ]);

    // Zero URL or --routes flags: read directly from proofrun.config.json
    const res = await exec("node", [CLI, "audit", "--repo", dir, "--no-mobile"]);
    assert.match(res.stdout, /ProofRun audit PASS \(100\/100 A\): 2 routes/);

    const auditJsonPath = join(dir, ".proofrun", "audit", "audit.json");
    const auditManifest = JSON.parse(await readFile(auditJsonPath, "utf8"));
    assert.deepEqual(auditManifest.routes.map((r) => r.route), ["/", "/pricing"]);
    assert.equal(auditManifest.captureOptions.freezeAnimations, true);

    // fix-prompt reads targetTool=lovable from config, and CLI --tool cursor overrides it
    const fpConfig = await exec("node", [CLI, "fix-prompt", auditJsonPath, "--repo", dir, "--json"]);
    assert.equal(JSON.parse(fpConfig.stdout).targetTool, "lovable");

    const fpOverride = await exec("node", [CLI, "fix-prompt", auditJsonPath, "--repo", dir, "--tool", "cursor", "--json"]);
    assert.equal(JSON.parse(fpOverride.stdout).targetTool, "cursor");
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("MCP proofrun_audit honors proofrun.config.json defaults with empty arguments and allows explicit overrides", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cfg-mcp-"));
  const rgba = new Uint8Array(24 * 16 * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = (i / 4) % 2 === 0 ? 40 : 210;
    rgba[i + 1] = 110;
    rgba[i + 2] = 180;
    rgba[i + 3] = 255;
  }
  const png = encodePngRgba(24, 16, rgba);
  const visited = [];
  const fakeLauncher = async () => ({
    launch: async () => ({
      newContext: async () => ({
        newPage: async () => {
          let currentUrl = "";
          return {
            on() {},
            async goto(url) { currentUrl = url; visited.push(url); return { status: () => 200 }; },
            async waitForTimeout() {},
            async title() { return "MCP Config"; },
            url() { return currentUrl; },
            async evaluate() { return { broken: 0, overflow: 0, clippedElements: [], occludedCtas: [] }; },
            async screenshot({ path }) { await writeFile(path, png); return png; }
          };
        },
        async close() {}
      }),
      async close() {}
    })
  });

  try {
    await initProofRunConfig({
      repo: dir,
      url: "https://config-app.local",
      routes: ["/", "/billing"],
      brand: "Soluni",
      client: "Acme Corp",
      minScore: 90
    });

    const fromConfig = await callMcpTool("proofrun_audit", { mobile: false }, { repo: dir, launcher: fakeLauncher });
    assert.equal(fromConfig.verdict, "PASS");
    assert.deepEqual(fromConfig.routes.map((r) => r.route), ["/", "/billing"]);
    assert.deepEqual(fromConfig.branding, { brand: "Soluni", client: "Acme Corp" });
    assert.equal(fromConfig.minScore, 90);
    assert.ok(visited.includes("https://config-app.local/billing"));

    const overridden = await callMcpTool(
      "proofrun_audit",
      { afterUrl: "https://override-app.local", routes: ["/settings"], mobile: false },
      { repo: dir, launcher: fakeLauncher }
    );
    assert.deepEqual(overridden.routes.map((r) => r.route), ["/settings"]);
    assert.ok(visited.includes("https://override-app.local/settings"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("initProofRunConfig and CLI `proofrun init` persist --sarif, --webhook, and --notify-on", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-init-sarif-"));
  try {
    await exec("node", [
      CLI,
      "init",
      "--repo",
      dir,
      "--url",
      "https://client.local",
      "--brand",
      "Soluni",
      "--sarif",
      "--webhook",
      "https://hooks.slack.com/services/T000/B000/TEST",
      "--notify-on",
      "always"
    ]);
    const loaded = await loadProofRunConfig({ repo: dir });
    assert.equal(loaded.exists, true);
    assert.equal(loaded.config.sarif, true);
    assert.equal(loaded.config.webhookUrl, "https://hooks.slack.com/services/T000/B000/TEST");
    assert.equal(loaded.config.notifyOn, "always");
    assert.equal(loaded.config.brand, "Soluni");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("initProofRunConfig and CLI `proofrun init` persist --storage-state", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-init-storage-state-"));
  try {
    const viaApi = await initProofRunConfig({
      repo: dir,
      url: "https://app.local",
      storageState: ".auth/state.json"
    });
    assert.equal(viaApi.config.storageState, ".auth/state.json");

    await exec("node", [
      CLI,
      "init",
      "--repo",
      dir,
      "--url",
      "https://app.local",
      "--storage-state",
      "./fixtures/session.json",
      "--force"
    ]);
    const loaded = await loadProofRunConfig({ repo: dir });
    assert.equal(loaded.exists, true);
    assert.equal(loaded.config.storageState, "./fixtures/session.json");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI `proofrun pr`, `badge`, and `card` honor proofrun.config.json brand, client, and lang defaults", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-config-outputs-"));
  try {
    await initProofRunConfig({
      repo: dir,
      url: "https://client.local",
      brand: "Soluni",
      client: "Acme Corp",
      lang: "en"
    });
    const auditDir = join(dir, ".proofrun", "audit");
    await mkdir(auditDir, { recursive: true });
    await writeFile(join(auditDir, "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      verdict: "PASS",
      healthScore: 97,
      grade: "A",
      afterOrigin: "https://client.local",
      routes: [{ route: "/", verdict: "PASS", healthScore: 97, surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    }), "utf8");

    const badgeRes = await exec("node", [CLI, "badge", "--repo", dir]);
    assert.match(badgeRes.stdout, />Soluni</);

    const cardRes = await exec("node", [CLI, "card", "--repo", dir]);
    assert.match(cardRes.stdout, /Soluni/);
    assert.match(cardRes.stdout, /Acme Corp/);
    assert.match(cardRes.stdout, /Verification Summary/);

    const prRes = await exec("node", [CLI, "pr", "--repo", dir]);
    assert.match(prRes.stdout, /ProofRun Site Audit/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("initProofRunConfig and CLI `proofrun init` persist --retries", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-init-retries-"));
  try {
    await exec("node", [CLI, "init", "--repo", dir, "--url", "https://retries.local", "--retries", "3"]);
    const saved = JSON.parse(await readFile(join(dir, "proofrun.config.json"), "utf8"));
    assert.equal(saved.retries, 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("initProofRunConfig and CLI `proofrun init` persist --mask/--ignore and resolve relative --config against --repo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-init-mask-"));
  try {
    await exec("node", [
      CLI,
      "init",
      "--repo",
      dir,
      "--config",
      "custom/proofrun.config.json",
      "--url",
      "https://mask.local",
      "--mask",
      ".live-clock",
      "--ignore",
      "#cookie-banner"
    ]);
    const saved = JSON.parse(await readFile(join(dir, "custom", "proofrun.config.json"), "utf8"));
    assert.deepEqual(saved.maskSelectors, [".live-clock", "#cookie-banner"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("generateCiWorkflowYaml and initProofRunConfig --ci-mode ship emit ship mode and agency/reliability inputs", async () => {
  const { generateCiWorkflowYaml } = await import("../bin/config.mjs");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-init-ci-ship-"));
  try {
    const yaml = generateCiWorkflowYaml({
      url: "https://app.soluni.dev",
      routes: ["/", "/pricing"],
      minScore: 92,
      brand: "Soluni",
      client: "Acme Corp",
      viewports: "desktop:1280x800,mobile:390x844",
      retries: 2,
      storageState: ".auth/staging.json",
      maskSelectors: [".live-clock", "#cookie-banner"],
      checkKeyboard: true,
      probeSecurity: true,
      strictSecurityProbes: true,
      sarif: true,
      receipt: true,
      throttle: "fast-3g"
    }, { mode: "ship" });

    assert.match(yaml, /mode: ship/);
    assert.match(yaml, /routes: '\/,\/pricing'/);
    assert.match(yaml, /min-score: '92'/);
    assert.match(yaml, /brand: 'Soluni'/);
    assert.match(yaml, /client: 'Acme Corp'/);
    assert.match(yaml, /viewports: 'desktop:1280x800,mobile:390x844'/);
    assert.match(yaml, /retries: '2'/);
    assert.match(yaml, /storage-state: '\.auth\/staging\.json'/);
    assert.match(yaml, /mask: '\.live-clock,#cookie-banner'/);
    assert.match(yaml, /sarif: 'true'/);
    assert.match(yaml, /receipt: 'true'/);
    assert.match(yaml, /strict-security-probes: 'true'/);
    assert.match(yaml, /throttle: 'fast-3g'/);

    const created = await initProofRunConfig({
      repo: dir,
      url: "https://app.soluni.dev",
      brand: "Soluni",
      retries: 2,
      ci: true,
      ciMode: "ship"
    });
    const ciContent = await readFile(created.workflowPath, "utf8");
    assert.match(ciContent, /mode: ship/);
    assert.match(ciContent, /brand: 'Soluni'/);
    assert.match(ciContent, /retries: '2'/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI init --strict-slop --ci persists strictSlop and emits strict-slop in workflow YAML", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-init-strict-slop-"));
  try {
    await exec(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "init",
      "--repo",
      dir,
      "--url",
      "https://example.com",
      "--strict-slop",
      "--ci"
    ]);
    const cfg = JSON.parse(await readFile(join(dir, "proofrun.config.json"), "utf8"));
    assert.equal(cfg.strictSlop, true);
    const wf = await readFile(join(dir, ".github/workflows/proofrun.yml"), "utf8");
    assert.match(wf, /strict-slop: 'true'/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
