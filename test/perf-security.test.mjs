import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSiteAudit } from "../bin/audit.mjs";
import { extractCardMetrics } from "../bin/card.mjs";
import { findSystemBrowser } from "../bin/cdp.mjs";
import {
  HEAVY_ASSET_BYTES,
  classifyClientSecrets,
  classifyHeavyAssets,
  classifyInsecureForms,
  classifyMixedContent,
  collectSurfaceIssues,
  isCspViolationMessage,
  isMixedContentConsoleMessage,
  maskLeakedSecret,
  runVisualCompare
} from "../bin/compare.mjs";
import { translateDiagnostic } from "../bin/explain.mjs";
import { buildFixPrompt } from "../bin/fix-prompt.mjs";
import { buildSarifReport } from "../bin/sarif.mjs";
import { validateProofBundle } from "../bin/sdk.mjs";

test("classifyHeavyAssets ranks oversized images and scripts using transfer or decoded fallback", () => {
  const result = classifyHeavyAssets([
    { name: "https://example.com/small.js", initiatorType: "script", transferSize: 40_000, decodedBodySize: 120_000 },
    { name: "https://example.com/hero.png", initiatorType: "img", transferSize: 720_000, decodedBodySize: 720_000 },
    { name: "https://example.com/vendor.js", initiatorType: "script", transferSize: 0, decodedBodySize: 910_000 },
    { name: "https://example.com/api/data.json", initiatorType: "fetch", transferSize: 999_000, decodedBodySize: 999_000 }
  ]);
  assert.equal(result.length, 2);
  assert.deepEqual(result[0], {
    url: "https://example.com/vendor.js",
    resourceType: "script",
    bytes: 910_000,
    thresholdBytes: HEAVY_ASSET_BYTES,
    basis: "decoded"
  });
  assert.deepEqual(result[1], {
    url: "https://example.com/hero.png",
    resourceType: "image",
    bytes: 720_000,
    thresholdBytes: HEAVY_ASSET_BYTES,
    basis: "transfer"
  });
});

test("mixed-content and CSP classifiers flag HTTPS downgrades and CSP blocks without localhost false positives", () => {
  assert.deepEqual(
    classifyMixedContent({
      pageUrl: "http://localhost:3000",
      resourceUrls: ["http://localhost:8000/api"],
      domSubresourceUrls: ["http://cdn.example.com/a.js"]
    }),
    []
  );
  const mixed = classifyMixedContent({
    pageUrl: "https://app.example.com",
    resourceUrls: ["http://cdn.example.com/a.png", "https://cdn.example.com/ok.png"],
    domSubresourceUrls: ["http://cdn.example.com/a.png", "http://legacy.example.com/sdk.js"]
  });
  assert.deepEqual(mixed, [
    { url: "http://cdn.example.com/a.png", source: "resource" },
    { url: "http://legacy.example.com/sdk.js", source: "dom" }
  ]);

  assert.equal(isMixedContentConsoleMessage("Mixed Content: The page at 'https://a.com' requested an insecure image 'http://b.com/x.png'."), true);
  assert.equal(isCspViolationMessage("Refused to execute inline script because it violates the following Content Security Policy directive"), true);

  const issues = collectSurfaceIssues({
    url: "https://app.example.com",
    viewport: { width: 1280, height: 800 },
    domAudit: {
      heavyAssets: [{ url: "https://app.example.com/bundle.js", resourceType: "script", bytes: 614_400, thresholdBytes: HEAVY_ASSET_BYTES, basis: "transfer" }],
      mixedContentItems: mixed
    },
    consoleErrors: [
      { type: "error", text: "Mixed Content: blocked insecure script http://legacy.example.com/sdk.js" },
      { type: "error", text: "Refused to load the script because it violates the following Content Security Policy directive: \"script-src 'self'\"" }
    ]
  });
  assert.ok(issues.some((i) => i.kind === "heavy-asset"));
  assert.ok(issues.some((i) => i.kind === "mixed-content"));
  assert.ok(issues.some((i) => i.kind === "csp-violation"));

  assert.equal(translateDiagnostic("heavy-asset: script https://a.com/app.js is 600000 bytes").id, "heavy-asset");
  assert.equal(translateDiagnostic("mixed-content: http://cdn.example.com/a.png (dom)").id, "mixed-content");
  assert.equal(translateDiagnostic("csp-violation: Refused to load script").id, "csp-violation");

  const prompt = buildFixPrompt({
    verdict: "FAIL",
    afterLabel: "https://app.example.com",
    surfaces: [
      {
        id: "desktop",
        labelKo: "데스크톱",
        labelEn: "Desktop",
        viewport: { width: 1280, height: 800 },
        ok: false,
        domAudit: {
          clippedCount: 0,
          occludedCount: 0,
          heavyAssets: [{ url: "https://app.example.com/bundle.js", resourceType: "script", bytes: 614_400, thresholdBytes: HEAVY_ASSET_BYTES, basis: "transfer" }],
          mixedContentItems: [{ url: "http://cdn.example.com/a.png", source: "dom" }]
        },
        issues
      }
    ]
  }, { lang: "en" }).prompt;
  assert.match(prompt, /Shrink oversized asset/);
  assert.match(prompt, /Upgrade insecure HTTP subresource/);
  assert.match(prompt, /Fix CSP violation/);
});

test("live Chrome CDP detects >500KB JS bundle bloat and classifies CSP console errors", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const bloatedJs = "/* " + "x".repeat(540_000) + " */\nwindow.__loadedHeavy = true;";
  const cleanHtml = `<!doctype html>
    <html lang="en"><head>
      <meta charset="utf-8">
      <title>Lean Verified App</title>
      <style>
        body { font-family: system-ui, sans-serif; margin: 0; padding: 32px; background: #f3f4f6; color: #111827; }
        .card { background: #1d4ed8; color: #ffffff; padding: 32px; border-radius: 12px; max-width: 640px; }
      </style>
    </head><body>
      <div class="card">
        <h1>Lean Page</h1>
        <p>Fast, clean, zero oversized bundles.</p>
      </div>
    </body></html>`;

  const heavyHtml = `<!doctype html>
    <html lang="en"><head>
      <meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'">
      <title>Heavy CSP App</title>
      <style>
        body { font-family: system-ui, sans-serif; margin: 0; padding: 32px; background: #f3f4f6; color: #111827; }
        .card { background: #1d4ed8; color: #ffffff; padding: 32px; border-radius: 12px; max-width: 640px; }
      </style>
    </head><body>
      <div class="card">
        <h1>Heavy Page</h1>
        <p>Testing >500KB script and inline CSP block.</p>
      </div>
      <script src="/vendor-heavy.js"></script>
      <script>window.__blockedInline = true;</script>
    </body></html>`;

  const server = createServer((req, res) => {
    if (req.url === "/vendor-heavy.js") {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      res.end(bloatedJs);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/heavy" ? heavyHtml : cleanHtml);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-perf-sec-"));

  try {
    const clean = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/clean`,
      repo: repoDir,
      outDir: join(repoDir, "clean"),
      mobile: false,
      waitMs: 50
    });
    assert.equal(clean.verdict, "PASS", JSON.stringify(clean.manifest.surfaces[0].issues));
    assert.equal(clean.manifest.surfaces[0].domAudit.heavyAssetCount, 0);
    assert.equal(clean.manifest.surfaces[0].domAudit.mixedContentCount, 0);

    const heavy = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/heavy`,
      repo: repoDir,
      outDir: join(repoDir, "heavy"),
      mobile: false,
      waitMs: 100
    });
    assert.equal(heavy.verdict, "FAIL");
    const surf = heavy.manifest.surfaces[0];
    assert.equal(surf.domAudit.heavyAssetCount, 1, JSON.stringify(surf.domAudit.heavyAssets));
    assert.match(surf.domAudit.heavyAssets[0].url, /vendor-heavy\.js$/);
    assert.ok(surf.domAudit.heavyAssets[0].bytes > HEAVY_ASSET_BYTES);
    assert.ok(surf.issues.some((i) => i.kind === "heavy-asset"));
    assert.ok(surf.issues.some((i) => i.kind === "csp-violation"), JSON.stringify(surf.issues));
    assert.equal(validateProofBundle(heavy.manifest).valid, true);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

function makeSyntheticJwt(payloadObj) {
  const b64url = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return [b64url({ alg: "HS256", typ: "JWT" }), b64url(payloadObj), "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"].join(".");
}

test("classifyClientSecrets catches live keys and Supabase service_role JWTs with strict masking and zero false positives", () => {
  const synthStripeLive = ["sk", "live", "9xK2mP7qR4vT8wZ1nB5cD3fG6hJ"].join("_");
  const synthStripePub = ["pk", "live", "9xK2mP7qR4vT8wZ1nB5cD3fG6hJ"].join("_");
  const synthAwsKey = ["AKIA", "9X7M", "2P4Q", "8R5T", "6W1Z"].join("");
  const synthAwsDocExample = ["AKIA", "IOSFODNN7", "EXAMPLE"].join("");
  const synthServiceRoleJwt = makeSyntheticJwt({ iss: "supabase", role: "service_role", iat: 1700000000 });
  const synthAnonJwt = makeSyntheticJwt({ iss: "supabase", role: "anon", iat: 1700000000 });
  const synthDummyStripe = ["sk", "live", "00000000000000000000"].join("_");

  // Safe public tokens and documentation examples produce 0 findings
  const safeFindings = classifyClientSecrets([
    { source: "inline-script[0]", text: `window.CFG = { pk: "${synthStripePub}", anon: "${synthAnonJwt}", doc: "${synthAwsDocExample}", dummy: "${synthDummyStripe}" };` }
  ]);
  assert.deepEqual(safeFindings, []);

  // Exposed live credentials and service_role JWT are caught and strictly masked
  const leaked = classifyClientSecrets([
    { source: "inline-script[0]", text: `const a="${synthStripeLive}"; const b="${synthAwsKey}"; const c="${synthServiceRoleJwt}";` }
  ]);
  assert.equal(leaked.length, 3);
  assert.deepEqual(leaked.map((f) => f.provider), ["stripe-live-secret", "aws-access-key", "supabase-service-role-jwt"]);
  const serialized = JSON.stringify(leaked);
  assert.ok(!serialized.includes(synthStripeLive), "raw Stripe secret must never appear in findings");
  assert.ok(!serialized.includes(synthAwsKey), "raw AWS key must never appear in findings");
  assert.ok(!serialized.includes(synthServiceRoleJwt), "raw service_role JWT must never appear in findings");
  assert.match(leaked[0].masked, /^sk_live_\*\*\*\*G6hJ$/i);
  assert.equal(maskLeakedSecret(["-----BEGIN", "PRIVATE KEY-----"].join(" ")), "[PEM-PRIVATE-KEY]");

  // Insecure HTTP form detection on HTTPS pages vs localhost
  const insecureForms = classifyInsecureForms({
    pageUrl: "https://app.example.com/login",
    forms: [
      { selector: "form#login", action: "http://api.example.com/login", hasSensitiveField: true },
      { selector: "form#ok", action: "https://api.example.com/login", hasSensitiveField: true },
      { selector: "form#local", action: "http://localhost:3000/login", hasSensitiveField: true }
    ]
  });
  assert.equal(insecureForms.length, 1);
  assert.equal(insecureForms[0].selector, "form#login");
  assert.equal(translateDiagnostic("leaked-secret: stripe-live-secret in inline-script[0] (sk_live_****6hJ)").id, "leaked-secret");
  assert.equal(translateDiagnostic("insecure-form: form#login posts over plaintext http://api.example.com/login").id, "insecure-form");
});

test("live Chrome CDP runSiteAudit flags client leaked secrets with fail-closed redaction across audit.json, scorecard, SARIF, card, and fix-prompt", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const synthStripeLive = ["sk", "live", "8mN3qW9rY2vX7kL4pJ6hT5cV9zB"].join("_");
  const synthStripePub = ["pk", "live", "8mN3qW9rY2vX7kL4pJ6hT5cV9zB"].join("_");
  const synthServiceRoleJwt = makeSyntheticJwt({ iss: "supabase", role: "service_role", iat: 1700000100 });
  const synthAnonJwt = makeSyntheticJwt({ iss: "supabase", role: "anon", iat: 1700000100 });
  const leakyHtml = `<!doctype html>
  <html lang="en">
  <head><meta charset="utf-8"><title>Checkout Preview</title><meta name="description" content="Demo checkout"><link rel="canonical" href="https://shop.example.com/"></head>
  <body>
    <main><h1>Checkout</h1><p>Pay safely.</p></main>
    <script src="/assets/public-config.js"></script>
    <script src="/assets/app-bundle.js"></script>
  </body>
  </html>`;
  const publicBundleJs = `window.__PUBLIC__ = { pk: "${synthStripePub}", anon: "${synthAnonJwt}" };`;
  const leakyBundleJs = `window.__APP_CONFIG__ = { stripeKey: "${synthStripeLive}", supabaseKey: "${synthServiceRoleJwt}" };`;

  const server = createServer((req, res) => {
    if (req.url === "/assets/public-config.js") {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      res.end(publicBundleJs);
      return;
    }
    if (req.url === "/assets/app-bundle.js") {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      res.end(leakyBundleJs);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(leakyHtml);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-secret-e2e-"));

  try {
    const audit = await runSiteAudit({
      afterUrl: `http://127.0.0.1:${port}/`,
      routes: ["/"],
      repo: repoDir,
      outDir: join(repoDir, "out"),
      mobile: false,
      sarif: true,
      lang: "en"
    });
    assert.equal(audit.verdict, "FAIL");
    const surf = audit.manifest.routes[0].surfaces[0];
    assert.equal(surf.domAudit.leakedSecretCount, 2);
    assert.equal(surf.domAudit.leakedSecrets[0].source, "script:/assets/app-bundle.js");
    assert.ok(surf.domAudit.leakedSecrets.every((s) => s.source === "script:/assets/app-bundle.js"), "safe public-config.js must have zero findings");
    assert.ok(surf.issues.some((i) => i.kind === "leaked-secret"));
    assert.equal(validateProofBundle(audit.manifest).valid, true);

    const sarif = buildSarifReport(audit.manifest);
    const secRule = sarif.runs[0].tool.driver.rules.find((r) => r.id === "proofrun/leaked-secret");
    assert.ok(secRule, "SARIF must include proofrun/leaked-secret rule");
    assert.equal(secRule.properties?.["security-severity"], "9.8");

    const cardMetrics = extractCardMetrics(audit.manifest, { lang: "en" });
    assert.ok(cardMetrics.counts.blocker >= 1, "QA card must count leaked-secret as blocker");

    const fixPrompt = buildFixPrompt(audit.manifest, { lang: "en", targetTool: "lovable" });
    assert.match(fixPrompt.prompt, /CRITICAL SECURITY/i);
    assert.match(fixPrompt.prompt, /stripe-live-secret/);

    // Fail-closed redaction verification across every generated artifact
    const [auditJsonText, scorecardText, sarifText] = await Promise.all([
      readFile(audit.auditPath, "utf8"),
      readFile(audit.scorecardPath, "utf8"),
      readFile(audit.sarifPath, "utf8")
    ]);
    for (const [label, content] of [
      ["audit.json", auditJsonText],
      ["scorecard.html", scorecardText],
      ["results.sarif", sarifText],
      ["fixPrompt", fixPrompt.prompt]
    ]) {
      assert.ok(!content.includes(synthStripeLive), `${label} must never contain raw Stripe secret`);
      assert.ok(!content.includes(synthServiceRoleJwt), `${label} must never contain raw service_role JWT`);
    }
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});
