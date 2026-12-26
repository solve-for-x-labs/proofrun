import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { detectSupabaseClientConfig, runActiveSecurityProbes } from "../bin/security-probes.mjs";
import { runSiteAudit } from "../bin/audit.mjs";
import { buildFixPrompt } from "../bin/fix-prompt.mjs";
import { buildSarifReport } from "../bin/sarif.mjs";
import { explainEvidenceModel } from "../bin/explain.mjs";
import { renderShareableQaCardSvg } from "../bin/card.mjs";
import { validateProofBundle } from "../bin/sdk.mjs";

const exec = promisify(execFile);

function makeSyntheticJwt(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const sig = Buffer.from("synthetic-signature-for-unit-test").toString("base64url");
  return [header, payload, sig].join(".");
}

function mockResponse({ status = 200, contentType = "application/json", body = "", headers = {} } = {}) {
  const hdrs = new Map();
  hdrs.set("content-type", contentType);
  for (const [k, v] of Object.entries(headers)) {
    hdrs.set(k.toLowerCase(), String(v));
  }
  const textBody = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => hdrs.get(String(name).toLowerCase()) ?? null },
    async text() { return textBody; },
    async json() { return JSON.parse(textBody); }
  };
}

async function makeTempRepo() {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-secprobe-"));
  await exec("git", ["init", "-q"], { cwd: dir });
  await exec("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  await exec("git", ["config", "user.name", "Test"], { cwd: dir });
  await writeFile(join(dir, "index.html"), "<h1>ok</h1>\n");
  await exec("git", ["add", "."], { cwd: dir });
  await exec("git", ["commit", "-qm", "init"], { cwd: dir });
  return dir;
}

test("detectSupabaseClientConfig passively identifies projectUrl and anon/publishable keys with zero network", () => {
  const anonJwt = makeSyntheticJwt({ iss: "supabase", ref: "demovibe", role: "anon", iat: 1700000000 });
  const serviceJwt = makeSyntheticJwt({ iss: "supabase", ref: "demovibe", role: "service_role", iat: 1700000000 });

  const detected = detectSupabaseClientConfig([
    { source: "script:/assets/app.js", text: `const u = "https://demovibe.supabase.co/"; const k = "${anonJwt}";` }
  ]);
  assert.equal(detected.detected, true);
  assert.equal(detected.projectUrl, "https://demovibe.supabase.co");
  assert.equal(detected.anonKey, anonJwt);
  assert.ok(detected.maskedKey && detected.maskedKey.includes("****"));

  const pubKey = ["sb", "publishable", "AbCdEfGhIjKlMnOpQrStUvWx"].join("_");
  const detectedPub = detectSupabaseClientConfig([
    { source: "inline-script[0]", text: `window.SB_URL="https://demo-pub.supabase.co"; window.SB_KEY="${pubKey}";` }
  ]);
  assert.equal(detectedPub.detected, true);
  assert.equal(detectedPub.projectUrl, "https://demo-pub.supabase.co");
  assert.equal(detectedPub.anonKey, pubKey);

  // Must not treat service_role JWT as anon key
  const serviceOnly = detectSupabaseClientConfig([
    { source: "inline-script[0]", text: `const u="https://demovibe.supabase.co"; const s="${serviceJwt}";` }
  ]);
  assert.equal(serviceOnly.detected, true);
  assert.equal(serviceOnly.anonKey, null);

  const empty = detectSupabaseClientConfig([{ source: "inline-script[0]", text: "console.log('hello')" }]);
  assert.equal(empty.detected, false);
  assert.equal(empty.projectUrl, null);
});

test("runActiveSecurityProbes flags open RLS tables (max 3, 0 PII persisted), /.env, /.git/HEAD, *.js.map and avoids SPA false positives", async () => {
  const anonJwt = makeSyntheticJwt({ iss: "supabase", ref: "vibeapp", role: "anon" });
  const seenRequests = [];
  const secretPiiEmail = "alice-private-pii@example.test";
  const secretEnvValue = ["SUPER", "SECRET", "DB", "PASS", "998877"].join("_");

  const mockFetch = async (url, opts = {}) => {
    seenRequests.push({ url, method: opts.method || "GET" });
    if (url === "https://vibeapp.supabase.co/rest/v1/") {
      return mockResponse({
        body: {
          paths: {
            "/articles": {},
            "/logs": {},
            "/users": {},
            "/orders": {},
            "/profiles": {},
            "/rpc/health": {}
          }
        }
      });
    }
    if (url.startsWith("https://vibeapp.supabase.co/rest/v1/users?")) {
      return mockResponse({
        headers: { "content-range": "0-0/42" },
        body: [{ id: 1, email: secretPiiEmail, plan: "pro" }]
      });
    }
    if (url.startsWith("https://vibeapp.supabase.co/rest/v1/profiles?")) {
      // RLS enabled -> empty array
      return mockResponse({ body: [] });
    }
    if (url.startsWith("https://vibeapp.supabase.co/rest/v1/orders?")) {
      // RLS denied
      return mockResponse({ status: 401, body: { message: "JWT rejected" } });
    }
    if (url === "https://app.example.test/.env") {
      return mockResponse({
        contentType: "text/plain",
        body: `DATABASE_URL=postgres://admin:${secretEnvValue}@db.internal/prod\nSUPABASE_SERVICE_ROLE_KEY=${secretEnvValue}\n`
      });
    }
    if (url === "https://app.example.test/.git/HEAD") {
      return mockResponse({
        contentType: "text/plain",
        body: "ref: refs/heads/main\n"
      });
    }
    if (url === "https://app.example.test/assets/app.js.map") {
      return mockResponse({
        contentType: "application/json",
        body: JSON.stringify({ version: 3, sources: ["src/App.tsx"], mappings: "AAAA" })
      });
    }
    return mockResponse({ status: 404, body: "not found" });
  };

  const res = await runActiveSecurityProbes({
    pageUrl: "https://app.example.test/",
    supabaseConfig: { detected: true, projectUrl: "https://vibeapp.supabase.co", anonKey: anonJwt },
    sameOriginScriptUrls: ["https://app.example.test/assets/app.js"],
    fetchImpl: mockFetch
  });

  // Strictly GET only and max 3 Supabase tables prioritized (users, profiles, orders — NOT articles/logs)
  assert.ok(seenRequests.every((r) => r.method === "GET"));
  const tableProbes = seenRequests.filter((r) => r.url.includes("/rest/v1/") && !r.url.endsWith("/rest/v1/"));
  assert.equal(tableProbes.length, 3);
  assert.ok(tableProbes.some((r) => r.url.includes("/users?select=*&limit=1")));
  assert.ok(tableProbes.some((r) => r.url.includes("/profiles?select=*&limit=1")));
  assert.ok(tableProbes.some((r) => r.url.includes("/orders?select=*&limit=1")));

  const kinds = res.findings.map((f) => f.kind).sort();
  assert.deepEqual(kinds, ["exposed-env", "exposed-git", "exposed-sourcemap", "supabase-rls-open"]);

  const rlsFinding = res.findings.find((f) => f.kind === "supabase-rls-open");
  assert.equal(rlsFinding.target, "users");
  assert.equal(rlsFinding.columnsCount, 3);
  assert.equal(rlsFinding.approxCount, 42);

  // Zero PII or .env contents persisted
  const serialized = JSON.stringify(res);
  assert.equal(serialized.includes(secretPiiEmail), false);
  assert.equal(serialized.includes(secretEnvValue), false);
  assert.equal(serialized.includes(anonJwt), false);

  // SPA HTML 200 fallbacks must produce zero false positives
  const spaRes = await runActiveSecurityProbes({
    pageUrl: "https://spa.example.test/",
    supabaseConfig: { detected: false, projectUrl: null, anonKey: null },
    sameOriginScriptUrls: ["https://spa.example.test/assets/main.js"],
    fetchImpl: async () => mockResponse({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: "<!doctype html><html><body><div id='root'>SPA</div></body></html>"
    })
  });
  assert.equal(spaRes.findings.length, 0);
});

test("runSiteAudit live CDP: passive mode makes 0 probes; --probe-security detects RLS/env/git/sourcemap with SQL fix + SARIF 9.8", async () => {
  const repo = await makeTempRepo();
  const anonJwt = makeSyntheticJwt({ iss: "supabase", ref: "livevibe", role: "anon" });
  const secretPii = "bob-secret-customer@example.test";
  const secretDb = ["DB", "LIVE", "SECRET", "12345"].join("_");
  let probeHits = 0;

  const server = createServer((req, res) => {
    const url = (req.url || "/").split("?")[0];
    if (url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Vibe Demo App</title>
  <meta name="description" content="Live demo for security probe verification">
  <link rel="canonical" href="http://127.0.0.1/">
  <link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>">
</head>
<body style="margin:0;padding:32px;background:#ffffff;color:#111111;font-family:sans-serif">
  <main><h1>Vibe App</h1><p>Welcome to our verified application.</p></main>
  <script>
    window.__SB_URL__ = "https://livevibe.supabase.co";
    window.__SB_KEY__ = "${anonJwt}";
  </script>
  <script src="/assets/app.js"></script>
</body>
</html>`);
      return;
    }
    if (url === "/assets/app.js") {
      res.writeHead(200, { "Content-Type": "application/javascript" });
      res.end("console.log('app loaded');\n");
      return;
    }
    if (url === "/assets/app.js.map") {
      probeHits += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ version: 3, sources: ["src/index.ts"], mappings: "AAAA" }));
      return;
    }
    if (url === "/.env") {
      probeHits += 1;
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(`DATABASE_URL=postgres://user:${secretDb}@localhost/app\nOPENAI_API_KEY=${secretDb}\n`);
      return;
    }
    if (url === "/.git/HEAD") {
      probeHits += 1;
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("ref: refs/heads/main\n");
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const routedFetch = async (url, opts) => {
    if (String(url).startsWith("https://livevibe.supabase.co/rest/v1/")) {
      probeHits += 1;
      if (String(url).endsWith("/rest/v1/")) {
        return mockResponse({ body: { paths: { "/users": {} } } });
      }
      if (String(url).includes("/users?")) {
        return mockResponse({
          headers: { "content-range": "0-0/17" },
          body: [{ id: 1, email: secretPii }]
        });
      }
      return mockResponse({ status: 404, body: {} });
    }
    return globalThis.fetch(url, opts);
  };

  try {
    // 1. Default passive mode: detects Supabase passively with ZERO active probe requests
    const passive = await runSiteAudit({
      afterUrl: baseUrl,
      routes: ["/"],
      mobile: false,
      repo,
      outDir: join(repo, ".proofrun", "passive"),
      fetchImpl: routedFetch
    });
    assert.equal(probeHits, 0, "Passive audit must make ZERO active probe requests");
    const passiveAudit = passive.manifest.routes[0].surfaces[0].domAudit;
    assert.equal(passiveAudit.supabaseDetected, true);
    assert.equal(passiveAudit.supabaseProjectUrl, "https://livevibe.supabase.co");
    assert.equal(passiveAudit.securityProbeCount, 0);

    // 2. Opt-in active probe mode
    const active = await runSiteAudit({
      afterUrl: baseUrl,
      routes: ["/"],
      mobile: false,
      probeSecurity: true,
      strictSecurityProbes: true,
      sarif: true,
      repo,
      outDir: join(repo, ".proofrun", "active"),
      fetchImpl: routedFetch
    });
    assert.ok(probeHits >= 4, `Expected active probe requests, got ${probeHits}`);
    assert.equal(active.verdict, "FAIL");

    const surface = active.manifest.routes[0].surfaces[0];
    assert.equal(surface.domAudit.securityProbeCount, 4);
    const issueKinds = new Set(surface.issues.map((i) => i.kind));
    assert.ok(issueKinds.has("supabase-rls-open"));
    assert.ok(issueKinds.has("exposed-env"));
    assert.ok(issueKinds.has("exposed-git"));
    assert.ok(issueKinds.has("exposed-sourcemap"));

    // PBP v1 bundle validation passes and contains ZERO PII / .env / raw anon JWT
    const bundleCheck = validateProofBundle(active.manifest);
    assert.equal(bundleCheck.valid, true, JSON.stringify(bundleCheck.errors));
    const rawAuditJson = await readFile(active.auditPath, "utf8");
    assert.equal(rawAuditJson.includes(secretPii), false, "Audit bundle must not contain Supabase row PII");
    assert.equal(rawAuditJson.includes(secretDb), false, "Audit bundle must not contain .env contents");
    assert.equal(rawAuditJson.includes(anonJwt), false, "Audit bundle must not persist raw anon JWT");

    // Fix prompt includes exact SQL fix for Lovable/Cursor/Claude
    const promptEn = buildFixPrompt(active.manifest, { lang: "en", targetTool: "lovable" });
    const promptKo = buildFixPrompt(active.manifest, { lang: "ko", targetTool: "cursor" });
    assert.ok(promptEn.prompt.includes('ALTER TABLE public."users" ENABLE ROW LEVEL SECURITY;'));
    assert.ok(promptKo.prompt.includes('ALTER TABLE public."users" ENABLE ROW LEVEL SECURITY;'));
    assert.ok(promptEn.prompt.includes("/.env"));
    assert.ok(promptEn.prompt.includes("/.git"));

    // SARIF 2.1.0 includes critical 9.8/9.1 security alerts
    const sarif = buildSarifReport(active.manifest);
    const ruleIds = new Set(sarif.runs[0].results.map((r) => r.ruleId));
    assert.ok(ruleIds.has("proofrun/supabase-rls-open"));
    assert.ok(ruleIds.has("proofrun/exposed-env"));
    assert.ok(ruleIds.has("proofrun/exposed-git"));
    assert.ok(ruleIds.has("proofrun/exposed-sourcemap"));
    const rlsRule = sarif.runs[0].tool.driver.rules.find((r) => r.id === "proofrun/supabase-rls-open");
    assert.equal(rlsRule.properties["security-severity"], "9.8");

    // Plain-language explain + QA card SVG render cleanly
    const explained = explainEvidenceModel({ steps: [{ label: "/", url: baseUrl, domAudit: surface.domAudit }] });
    assert.ok(explained.some((f) => f.id === "supabase-rls-open"));
    const cardSvg = renderShareableQaCardSvg(active.manifest, { lang: "en" });
    assert.ok(cardSvg.startsWith("<svg"));
  } finally {
    await new Promise((r) => server.close(r));
    await rm(repo, { recursive: true, force: true });
  }
});
