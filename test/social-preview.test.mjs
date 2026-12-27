import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildOgFixMetaTags, buildSocialPreview } from "../bin/compare.mjs";
import { buildOgFixMetaTags as sdkBuildOgFixMetaTags, buildSocialPreview as sdkBuildSocialPreview } from "../bin/sdk.mjs";
import { runSiteAudit } from "../bin/audit.mjs";
import { findSystemBrowser, resolveBrowserLauncher } from "../bin/cdp.mjs";

test("buildSocialPreview classifies ready, relative, localhost, missing, and unsafe URLs deterministically", () => {
  assert.equal(sdkBuildSocialPreview, buildSocialPreview);

  const ready = buildSocialPreview({
    pageUrl: "https://solve-for-x-labs.github.io/proofrun/",
    docTitle: "Fallback Title",
    ogTitle: "ProofRun — 1-Click Visual QA",
    ogDescription: "Zero-install visual diff, WCAG, security & AI fix prompts.",
    ogImage: "https://solve-for-x-labs.github.io/proofrun/assets/og.png",
    ogSiteName: "ProofRun",
    twitterCard: "SUMMARY_LARGE_IMAGE",
    canonicalHref: "https://solve-for-x-labs.github.io/proofrun/"
  });
  assert.equal(ready.ready, true);
  assert.equal(ready.imageStatus, "ready");
  assert.equal(ready.resolvedImage, "https://solve-for-x-labs.github.io/proofrun/assets/og.png");
  assert.equal(ready.twitterCard, "summary_large_image");
  assert.equal(ready.host, "solve-for-x-labs.github.io");
  assert.equal(ready.siteName, "ProofRun");

  const relative = buildSocialPreview({
    pageUrl: "https://app.example.com/pricing",
    twitterTitle: "Acme Pricing",
    description: "Simple monthly plans.",
    ogImage: "/assets/og-pricing.png"
  });
  assert.equal(relative.ready, false);
  assert.equal(relative.imageStatus, "relative");
  assert.equal(relative.image, "/assets/og-pricing.png");
  assert.equal(relative.resolvedImage, null);
  assert.equal(relative.title, "Acme Pricing");
  assert.equal(relative.description, "Simple monthly plans.");

  const localImg = buildSocialPreview({
    pageUrl: "https://app.example.com/",
    docTitle: "Acme App",
    description: "Ship fast.",
    ogImage: "http://127.0.0.1:3000/og.png"
  });
  assert.equal(localImg.ready, false);
  assert.equal(localImg.imageStatus, "localhost");
  assert.equal(localImg.resolvedImage, null);

  const unsafe = buildSocialPreview({
    pageUrl: "https://app.example.com/",
    docTitle: "XSS Attempt",
    description: "Test description",
    ogImage: "javascript:alert(1)",
    canonicalHref: "javascript:void(0)"
  });
  assert.equal(unsafe.ready, false);
  assert.equal(unsafe.imageStatus, "missing");
  assert.equal(unsafe.image, null);
  assert.equal(unsafe.resolvedImage, null);
  assert.equal(unsafe.canonical, null);

  assert.equal(sdkBuildOgFixMetaTags, buildOgFixMetaTags);
  const snippet = buildOgFixMetaTags({
    title: 'Acme "Pro" <App>',
    description: "Ship cleanly & fast.",
    image: "/relative.png",
    imageStatus: "relative",
    host: "acme.example.com"
  }, { pageUrl: "https://acme.example.com/pricing" });
  assert.match(snippet, /property="og:title" content="Acme &quot;Pro&quot; &lt;App&gt;"/);
  assert.match(snippet, /property="og:image" content="https:\/\/acme\.example\.com\/og-image\.png"/);
  assert.match(snippet, /name="twitter:card" content="summary_large_image"/);
  assert.match(snippet, /rel="canonical" href="https:\/\/acme\.example\.com\/pricing"/);
});

test("live Chrome CDP runSiteAudit extracts domAudit.socialPreview and renders interactive Social Share Preview in scorecard.html", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    if (req.url === "/broken-og") {
      res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Broken OG Demo</title>
  <meta property="og:image" content="/relative-og.png">
</head>
<body style="margin:0;background:#fff;color:#111;font-family:sans-serif">
  <main style="padding:48px;background:#eef2ff;min-height:420px">
    <h1>Broken OG Card</h1>
    <p>Relative og:image and missing meta description.</p>
  </main>
</body>
</html>`);
      return;
    }
    res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Ready OG Demo</title>
  <meta name="description" content="Production ready Open Graph metadata for X, Slack, and KakaoTalk.">
  <meta property="og:title" content="ProofRun Ready Card">
  <meta property="og:description" content="Production ready Open Graph metadata for X, Slack, and KakaoTalk.">
  <meta property="og:image" content="https://example.com/og-card.png">
  <meta property="og:site_name" content="ProofRun">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="canonical" href="https://example.com/">
</head>
<body style="margin:0;background:#fff;color:#111;font-family:sans-serif">
  <main style="padding:48px;background:#ecfdf5;min-height:420px">
    <h1>Ready OG Card</h1>
    <p>All Open Graph and Twitter Card tags configured cleanly.</p>
  </main>
</body>
</html>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const outDir = await mkdtemp(join(tmpdir(), "proofrun-social-preview-"));

  try {
    const audit = await runSiteAudit({
      afterUrl: `http://127.0.0.1:${port}/`,
      routes: ["/", "/broken-og"],
      mobile: false,
      outDir,
      lang: "en"
    });

    const readySp = audit.manifest.routes[0].surfaces[0].domAudit.socialPreview;
    assert.equal(readySp.ready, true);
    assert.equal(readySp.imageStatus, "ready");
    assert.equal(readySp.title, "ProofRun Ready Card");
    assert.equal(readySp.twitterCard, "summary_large_image");
    assert.equal(readySp.resolvedImage, "https://example.com/og-card.png");

    const brokenSp = audit.manifest.routes[1].surfaces[0].domAudit.socialPreview;
    assert.equal(brokenSp.ready, false);
    assert.equal(brokenSp.imageStatus, "relative");
    assert.equal(brokenSp.image, "/relative-og.png");
    assert.equal(brokenSp.resolvedImage, null);

    // Open rendered scorecard.html in live Chrome CDP and verify #socialPanel toggles between routes with 0 errors
    const scorecardHtml = await readFile(audit.scorecardPath, "utf8");
    const scServer = createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(scorecardHtml);
    });
    await new Promise((r) => scServer.listen(0, "127.0.0.1", r));
    const scPort = scServer.address().port;

    const resolvedBrowser = await resolveBrowserLauncher();
    const chromium = await resolvedBrowser.launcher();
    const browser = await chromium.launch({ headless: true });
    try {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e?.message || String(e)));

      await page.goto(`http://127.0.0.1:${scPort}/`, { waitUntil: "networkidle" });
      const check = await page.evaluate(() => {
        const panel1Visible = !document.getElementById("socialPanel").hidden;
        const panel1Text = document.getElementById("socialPanel").innerText;
        const details1Open = Boolean(document.querySelector("#socialPanel details")?.open);

        // Switch to /broken-og route tab and cycle social platform tabs (X -> KakaoTalk)
        const tabs = [...document.querySelectorAll('#routeTabs [role="tab"]')];
        tabs[1]?.click();
        const panel2Visible = !document.getElementById("socialPanel").hidden;
        const panel2Text = document.getElementById("socialPanel").innerText;
        const details2Open = Boolean(document.querySelector("#socialPanel details")?.open);
        document.getElementById("sc-social-tab-kakao")?.click();
        const kakaoPlatform = document.querySelector("#socialPanel .social-card-mock")?.dataset.platform || "";
        const kakaoCtaText = document.querySelector("#socialPanel .social-kakao-cta")?.textContent || "";
        const hasCopyOgBtn = Boolean(document.getElementById("copyOgTagsBtn"));
        return { panel1Visible, panel1Text, details1Open, panel2Visible, panel2Text, details2Open, kakaoPlatform, kakaoCtaText, hasCopyOgBtn };
      });

      assert.deepEqual(errors, [], `scorecard.html must have 0 page errors: ${errors.join("; ")}`);
      assert.equal(check.panel1Visible, true);
      assert.equal(check.details1Open, false, "ready social card starts collapsed to keep scorecard compact");
      assert.match(check.panel1Text, /Share Card Ready/);
      assert.equal(check.panel2Visible, true);
      assert.equal(check.details2Open, true, "broken social card auto-opens to alert non-devs");
      assert.match(check.panel2Text, /relative-og\.png/);
      assert.match(check.panel2Text, /Needs OG Polish/);
      assert.equal(check.kakaoPlatform, "kakao");
      assert.equal(check.kakaoCtaText, "Open Link");
      assert.equal(check.hasCopyOgBtn, true);
      assert.deepEqual(errors, []);
      await ctx.close();
    } finally {
      await browser.close();
      await new Promise((r) => scServer.close(r));
    }
  } finally {
    await new Promise((r) => server.close(r));
    await rm(outDir, { recursive: true, force: true });
  }
});

test("live Chrome CDP verifies Extension content script extracts sanitized socialPreview", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }
  const overlaySrc = await readFile(resolve("extension/content/audit-overlay.js"), "utf8");
  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Ext OG Check</title>
  <meta property="og:title" content="Ext Live Preview">
  <meta property="og:description" content="Verifies OG card directly in Chrome Side Panel.">
  <meta property="og:image" content="https://cdn.example.com/share.png">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="canonical" href="https://example.com/ext">
</head>
<body><main><h1>Hello</h1></main></body>
</html>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  const resolvedBrowser = await resolveBrowserLauncher();
  const chromium = await resolvedBrowser.launcher();
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
    const report = await page.evaluate(async (src) => {
      const fn = new Function(src);
      fn();
      return globalThis.__PROOFRUN_AUDIT__.runPassiveAudit({ showPins: false });
    }, overlaySrc);
    assert.equal(report.socialPreview.ready, true);
    assert.equal(report.socialPreview.imageStatus, "ready");
    assert.equal(report.socialPreview.title, "Ext Live Preview");
    assert.equal(report.socialPreview.twitterCard, "summary_large_image");
    assert.equal(report.socialPreview.resolvedImage, "https://cdn.example.com/share.png");
    await ctx.close();
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
});
