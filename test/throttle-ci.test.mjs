import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import {
  NETWORK_THROTTLE_PRESETS,
  findSystemBrowser,
  normalizeThrottlePreset
} from "../bin/cdp.mjs";
import { runVisualCompare } from "../bin/compare.mjs";
import { generateCiWorkflowYaml, initProofRunConfig, validateProofRunConfig } from "../bin/config.mjs";

const exec = promisify(execFile);

test("normalizeThrottlePreset validates presets and validateProofRunConfig accepts throttle", () => {
  assert.equal(normalizeThrottlePreset(null), "none");
  assert.equal(normalizeThrottlePreset(""), "none");
  assert.equal(normalizeThrottlePreset("4G"), "4g");
  assert.equal(normalizeThrottlePreset("fast-3g"), "fast-3g");
  assert.equal(normalizeThrottlePreset("slow 3g"), "slow-3g");
  assert.equal(normalizeThrottlePreset("offline"), "offline");
  assert.throws(() => normalizeThrottlePreset("5g-turbo"), /Invalid network throttle preset/);

  assert.equal(NETWORK_THROTTLE_PRESETS["slow-3g"].latency, 400);
  assert.equal(NETWORK_THROTTLE_PRESETS["fast-3g"].latency, 150);

  const cfg = validateProofRunConfig({
    url: "http://localhost:3000",
    throttle: "fast-3g"
  });
  assert.equal(cfg.throttle, "fast-3g");
});

test("generateCiWorkflowYaml and `proofrun init --ci` scaffold proofrun.config.json and .github/workflows/proofrun.yml", async () => {
  const yaml = generateCiWorkflowYaml(
    {
      url: "http://localhost:3000",
      routes: ["/", "/pricing"],
      minScore: 90,
      checkKeyboard: true,
      probeSecurity: true,
      receipt: true,
      throttle: "fast-3g"
    },
    { framework: "nextjs", mode: "audit" }
  );
  assert.match(yaml, /uses: solve-for-x-labs\/proofrun@v3/);
  assert.match(yaml, /mode: audit/);
  assert.match(yaml, /routes: '\/,\/pricing'/);
  assert.match(yaml, /min-score: '90'/);
  assert.match(yaml, /check-keyboard: 'true'/);
  assert.match(yaml, /probe-security: 'true'/);
  assert.match(yaml, /receipt: 'true'/);
  assert.match(yaml, /throttle: 'fast-3g'/);
  assert.match(yaml, /npm run build && npm run start/);

  const flowYaml = generateCiWorkflowYaml(
    { url: "https://staging.example.com" },
    { mode: "flow", flowFile: "./flows/checkout.flow.json" }
  );
  assert.match(flowYaml, /mode: flow/);
  assert.match(flowYaml, /flow-file: \.\/flows\/checkout\.flow\.json/);

  // Test end-to-end CLI `proofrun init --ci` inside an isolated temp Next.js project dir
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-init-ci-"));
  try {
    await writeFile(
      join(repoDir, "package.json"),
      JSON.stringify({ name: "vibe-next-app", dependencies: { next: "15.0.0" } }, null, 2),
      "utf8"
    );
    const cli = resolve("bin/proofrun.mjs");
    const { stdout } = await exec(process.execPath, [
      cli,
      "init",
      "--repo",
      repoDir,
      "--routes",
      "/,/pricing",
      "--min-score",
      "90",
      "--check-keyboard",
      "--probe-security",
      "--throttle",
      "fast-3g",
      "--ci"
    ]);
    assert.match(stdout, /ProofRun config initialized \(nextjs\)/);
    assert.match(stdout, /GitHub Actions workflow written:/);

    const cfgRaw = JSON.parse(await readFile(join(repoDir, "proofrun.config.json"), "utf8"));
    assert.equal(cfgRaw.throttle, "fast-3g");
    assert.equal(cfgRaw.minScore, 90);
    assert.equal(cfgRaw.checkKeyboard, true);
    assert.equal(cfgRaw.probeSecurity, true);

    const wfRaw = await readFile(join(repoDir, ".github", "workflows", "proofrun.yml"), "utf8");
    assert.match(wfRaw, /uses: solve-for-x-labs\/proofrun@v3/);
    assert.match(wfRaw, /throttle: 'fast-3g'/);
    assert.match(wfRaw, /probe-security: 'true'/);

    // Refuses overwrite without --force
    await assert.rejects(
      () => initProofRunConfig({ repo: repoDir, ci: true }),
      /already exists/
    );
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("live Chrome CDP --throttle slow-3g applies real Network.emulateNetworkConditions latency and bandwidth", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const bigPayload = "/* pad */".repeat(7000); // ~63 KB JS payload
  const server = createServer((req, res) => {
    if (req.url === "/app.js") {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      res.end(`${bigPayload}\ndocument.getElementById('status').textContent = 'Loaded';`);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Throttle Test</title></head>
<body style="margin:0;padding:24px;background:#fff;color:#0f172a;font:16px/1.5 sans-serif">
  <main>
    <h1>Mobile Network Test</h1>
    <p id="status">Booting...</p>
  </main>
  <script src="/app.js"></script>
</body>
</html>`);
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-throttle-cdp-"));

  try {
    const fastStart = Date.now();
    const fast = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/`,
      afterUrl: `http://127.0.0.1:${port}/`,
      repo: repoDir,
      outDir: join(repoDir, "fast"),
      mobile: false,
      waitMs: 50,
      throttle: "none"
    });
    const fastMs = Date.now() - fastStart;
    assert.equal(fast.verdict, "PASS");

    const slowStart = Date.now();
    const slow = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/`,
      afterUrl: `http://127.0.0.1:${port}/`,
      repo: repoDir,
      outDir: join(repoDir, "slow"),
      mobile: false,
      waitMs: 50,
      throttle: "slow-3g"
    });
    const slowMs = Date.now() - slowStart;
    const slowTtfb = slow.manifest.surfaces[0].domAudit?.webVitals?.ttfbMs ?? 0;
    const fastTtfb = fast.manifest.surfaces[0].domAudit?.webVitals?.ttfbMs ?? 0;
    assert.ok(
      slowTtfb > fastTtfb + 200 || slowMs > fastMs + 500,
      `Expected slow-3g to increase latency/load time (fastTtfb=${fastTtfb}ms, slowTtfb=${slowTtfb}ms, fastMs=${fastMs}ms, slowMs=${slowMs}ms)`
    );
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});
