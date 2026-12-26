import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findSystemBrowser } from "../bin/cdp.mjs";
import { classifyLaunchMeta, classifySeoStructure, isLocalhostUrl, runVisualCompare } from "../bin/compare.mjs";
import { translateDiagnostic } from "../bin/explain.mjs";
import { buildFixPrompt } from "../bin/fix-prompt.mjs";
import { validateProofBundle } from "../bin/sdk.mjs";

test("isLocalhostUrl and classifyLaunchMeta distinguish localhost defaults from public launch issues", () => {
  assert.equal(isLocalhostUrl("http://localhost:3000"), true);
  assert.equal(isLocalhostUrl("http://127.0.0.1:5173/app"), true);
  assert.equal(isLocalhostUrl("http://[::1]:8080"), true);
  assert.equal(isLocalhostUrl("https://myapp.vercel.app"), false);

  // Localhost without optional tags stays clean (no false positives)
  assert.deepEqual(
    classifyLaunchMeta({ pageUrl: "http://127.0.0.1:3000/" }),
    []
  );

  // Public HTTPS URL missing all three flags all three
  const missingProd = classifyLaunchMeta({ pageUrl: "https://example.com/" });
  assert.deepEqual(
    missingProd.map((i) => i.reason),
    ["missing-og-image", "missing-description", "missing-favicon"]
  );

  // Explicit strict mode on localhost also flags missing tags
  const strictLocal = classifyLaunchMeta({ pageUrl: "http://127.0.0.1:3000/", strict: true });
  assert.equal(strictLocal.length, 3);

  // Explicit defects are flagged even on localhost
  const defective = classifyLaunchMeta({
    pageUrl: "http://127.0.0.1:3000/",
    hasOgImageMeta: true,
    ogImage: "http://localhost:5173/og.png",
    hasDescriptionMeta: true,
    description: "   ",
    hasFaviconLink: true,
    faviconHref: "/vite.svg"
  });
  assert.deepEqual(
    defective.map((i) => i.reason),
    ["localhost-og-image", "empty-description", "default-favicon"]
  );

  // Relative og:image flagged
  const relOg = classifyLaunchMeta({
    pageUrl: "https://example.com/",
    hasOgImageMeta: true,
    ogImage: "/assets/og.png",
    hasDescriptionMeta: true,
    description: "Launch-ready app",
    hasFaviconLink: true,
    faviconHref: "/favicon.svg"
  });
  assert.deepEqual(relOg.map((i) => i.reason), ["relative-og-image"]);

  // Valid public production metadata passes cleanly
  assert.deepEqual(
    classifyLaunchMeta({
      pageUrl: "https://example.com/",
      hasOgImageMeta: true,
      ogImage: "https://example.com/og.png",
      hasDescriptionMeta: true,
      description: "Verified product",
      hasFaviconLink: true,
      faviconHref: "/favicon.svg"
    }),
    []
  );
});

test("explain and fix-prompt cover launch-meta, missing-alt, and focus-outline", () => {
  assert.equal(translateDiagnostic('launch-meta: link[rel*="icon"] (default-favicon)').id, "launch-meta");
  assert.equal(translateDiagnostic('missing-alt: img.hero src="/hero.png" missing alt attribute').id, "missing-alt");
  assert.equal(translateDiagnostic('focus-outline: button.cta ("Save") (css-focus-outline-none)').id, "focus-outline");

  const manifest = {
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
          launchMetaIssueCount: 1,
          missingAltCount: 1,
          missingFocusOutlineCount: 1,
          clippedElements: [],
          occludedCtas: [],
          launchMetaIssues: [{ check: "favicon", selector: 'link[rel*="icon"]', value: "/vite.svg", reason: "default-favicon" }],
          missingAltImages: [{ tag: "img", selector: "img.hero", src: "/hero.png", rect: { x: 0, y: 0, width: 120, height: 80 } }],
          missingFocusOutlines: [{ tag: "button", selector: "button.cta", text: "Buy", reason: "css-focus-outline-none", rect: { x: 0, y: 0, width: 100, height: 40 } }]
        },
        issues: [
          { kind: "launch-meta", titleKo: "배포 메타/공유 카드 설정 누락 1개", titleEn: "1 launch metadata issue", raw: 'launch-meta: link[rel*="icon"] (default-favicon)' },
          { kind: "missing-alt", titleKo: "대체 텍스트(alt) 누락 이미지 1개", titleEn: "1 image missing alt", raw: "missing-alt: img.hero missing alt attribute" },
          { kind: "focus-outline", titleKo: "키보드 포커스 테두리 제거됨 1개", titleEn: "1 control missing focus outline", raw: "focus-outline: button.cta (css-focus-outline-none)" }
        ]
      }
    ]
  };
  const koPrompt = buildFixPrompt(manifest, { lang: "ko" }).prompt;
  const enPrompt = buildFixPrompt(manifest, { lang: "en" }).prompt;
  assert.match(koPrompt, /vite\.svg/);
  assert.match(koPrompt, /alt/);
  assert.match(koPrompt, /포커스/);
  assert.match(enPrompt, /Fix launch metadata/);
  assert.match(enPrompt, /img\.hero/);
  assert.match(enPrompt, /button\.cta/);
});

test("live Chrome CDP detects launch-meta, missing-alt, and focus-outline while allowing valid replacements", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const tinyPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );

  const cleanHtml = `<!doctype html>
    <html lang="en"><head>
      <meta charset="utf-8">
      <title>Launch Ready Product</title>
      <meta name="description" content="Production launch-ready app">
      <meta property="og:image" content="https://example.com/og.png">
      <link rel="icon" href="/favicon.svg">
      <style>
        body { font-family: system-ui, sans-serif; margin: 0; padding: 32px; background: #fff; color: #111827; }
        .ring-btn { padding: 12px 20px; border-radius: 8px; background: #1d4ed8; color: #fff; border: 0; }
        .ring-btn:focus { outline: none; box-shadow: 0 0 0 3px #93c5fd; }
        .split-ring:focus { outline: none; }
        .split-ring:focus-visible { outline: 2px solid #1d4ed8; }
      </style>
    </head><body>
      <h1>Welcome Home</h1>
      <p>Clean landing page with accessible media and focus rings.</p>
      <img src="/dot.png" alt="Brand badge" width="64" height="64">
      <img src="/dot.png" alt="" width="24" height="24">
      <button class="ring-btn">Get Started</button>
      <button class="split-ring" style="padding:12px 20px;min-height:40px;">Learn More</button>
      <button style="outline: none; box-shadow: 0 0 0 2px #1d4ed8; padding: 12px 20px;">Inline Ring</button>
    </body></html>`;

  const brokenHtml = `<!doctype html>
    <html lang="en"><head>
      <meta charset="utf-8">
      <title>Product Draft</title>
      <meta name="description" content="   ">
      <meta property="og:image" content="http://localhost:5173/og.png">
      <link rel="icon" href="/vite.svg">
      <style>
        body { font-family: system-ui, sans-serif; margin: 0; padding: 32px; background: #fff; color: #111827; }
        a.no-ring:focus { outline: none; }
      </style>
    </head><body>
      <h1>Welcome Home</h1>
      <img id="hero-img" src="/dot.png" width="64" height="64">
      <img id="deco-img" src="/dot.png" role="presentation" width="24" height="24">
      <button id="inline-kill" style="outline: none; padding: 12px 20px;">Submit</button>
      <a id="css-kill" class="no-ring" href="/pricing" style="display:inline-block;padding:12px 20px;">Pricing</a>
    </body></html>`;

  const server = createServer((req, res) => {
    if (req.url === "/dot.png") {
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(tinyPng);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/broken" ? brokenHtml : cleanHtml);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-launch-meta-"));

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
    assert.equal(clean.manifest.surfaces[0].domAudit.launchMetaIssueCount, 0);
    assert.equal(clean.manifest.surfaces[0].domAudit.missingAltCount, 0);
    assert.equal(clean.manifest.surfaces[0].domAudit.missingFocusOutlineCount, 0);

    const broken = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/broken`,
      repo: repoDir,
      outDir: join(repoDir, "broken"),
      mobile: false,
      waitMs: 50
    });
    assert.equal(broken.verdict, "FAIL");
    const surf = broken.manifest.surfaces[0];
    assert.equal(surf.domAudit.launchMetaIssueCount, 3, JSON.stringify(surf.domAudit.launchMetaIssues));
    assert.equal(surf.domAudit.missingAltCount, 1, JSON.stringify(surf.domAudit.missingAltImages));
    assert.equal(surf.domAudit.missingAltImages[0].selector, "img#hero-img");
    assert.equal(surf.domAudit.missingFocusOutlineCount, 2, JSON.stringify(surf.domAudit.missingFocusOutlines));
    assert.ok(surf.domAudit.missingFocusOutlines.some((f) => f.selector === "button#inline-kill" && f.reason === "inline-outline-none"));
    assert.ok(surf.domAudit.missingFocusOutlines.some((f) => f.selector === "a#css-kill" && f.reason === "css-focus-outline-none"));
    assert.ok(surf.issues.some((i) => i.kind === "launch-meta"));
    assert.ok(surf.issues.some((i) => i.kind === "missing-alt"));
    assert.ok(surf.issues.some((i) => i.kind === "focus-outline"));
    assert.equal(validateProofBundle(broken.manifest).valid, true);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("classifySeoStructure and live Chrome CDP detect noindex-block, missing-canonical, heading-hierarchy, and missing-html-lang", async (t) => {
  const pubIssues = classifySeoStructure({
    pageUrl: "https://example.com/",
    robotsContent: "noindex, nofollow",
    hasCanonicalLink: false,
    canonicalHref: null,
    htmlLang: "",
    visibleH1Count: 2,
    headingJump: { from: "h1", to: "h3" }
  });
  assert.deepEqual(
    pubIssues.map((i) => i.kind),
    ["noindex-block", "missing-canonical", "missing-html-lang", "heading-hierarchy"]
  );
  assert.deepEqual(
    classifySeoStructure({
      pageUrl: "https://example.com/",
      robotsContent: "index, follow",
      hasCanonicalLink: true,
      canonicalHref: "https://example.com/",
      htmlLang: "en",
      visibleH1Count: 1,
      headingJump: null
    }),
    []
  );

  assert.equal(translateDiagnostic("noindex-block: meta[name=\"robots\"] (noindex, nofollow)").id, "noindex-block");
  assert.equal(translateDiagnostic("missing-canonical: link[rel=\"canonical\"] (missing-canonical)").id, "missing-canonical");
  assert.equal(translateDiagnostic("heading-hierarchy: h3 (h1 -> h3 skipped heading level)").id, "heading-hierarchy");
  assert.equal(translateDiagnostic("missing-html-lang: html (missing-html-lang)").id, "missing-html-lang");

  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    if (req.url === "/clean") {
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Clean SEO</title><link rel="canonical" href="https://example.com/"></head><body><h1>Main Title</h1><h2>Section</h2><p>Healthy structure.</p></body></html>`);
      return;
    }
    res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Broken SEO</title><meta name="robots" content="noindex, nofollow"></head><body><h1>Title 1</h1><h3>Skipped H2</h3><p>Blocked by noindex.</p></body></html>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-seo-audit-"));
  try {
    const cmp = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/broken`,
      repo: repoDir,
      outDir: join(repoDir, "out"),
      mobile: false,
      waitMs: 50,
      lang: "en"
    });
    assert.equal(cmp.verdict, "FAIL");
    const surf = cmp.manifest.surfaces[0];
    assert.ok((surf.domAudit.seoStructureCount ?? 0) >= 2, JSON.stringify(surf.domAudit.seoStructureIssues));
    assert.ok(surf.issues.some((i) => i.kind === "noindex-block"));
    assert.ok(surf.issues.some((i) => i.kind === "heading-hierarchy"));
    assert.equal(validateProofBundle(cmp.manifest).valid, true);
    const fp = buildFixPrompt(cmp.manifest, { lang: "en", targetTool: "cursor" });
    assert.match(fp.prompt, /noindex|heading/i);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});
