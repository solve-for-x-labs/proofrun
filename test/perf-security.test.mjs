import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findSystemBrowser } from "../bin/cdp.mjs";
import {
  HEAVY_ASSET_BYTES,
  classifyHeavyAssets,
  classifyMixedContent,
  collectSurfaceIssues,
  isCspViolationMessage,
  isMixedContentConsoleMessage,
  runVisualCompare
} from "../bin/compare.mjs";
import { translateDiagnostic } from "../bin/explain.mjs";
import { buildFixPrompt } from "../bin/fix-prompt.mjs";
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
