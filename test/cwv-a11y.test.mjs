import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { collectDefectAnnotations } from "../bin/annotate.mjs";
import { computeHealthScore } from "../bin/audit.mjs";
import { extractCardMetrics } from "../bin/card.mjs";
import { findSystemBrowser, resolveBrowserLauncher } from "../bin/cdp.mjs";
import {
  LCP_THRESHOLD_MS,
  TTFB_THRESHOLD_MS,
  classifySeoStructure,
  collectSurfaceIssues,
  runVisualCompare
} from "../bin/compare.mjs";
import { translateDiagnostic } from "../bin/explain.mjs";
import { buildFixPrompt } from "../bin/fix-prompt.mjs";
import { encodePngRgba } from "../bin/png-pixel.mjs";
import { buildSarifReport } from "../bin/sarif.mjs";
import { validateProofBundle } from "../bin/sdk.mjs";
import { createUiServer } from "../bin/ui.mjs";

test("CWV (LCP, TTFB, lcp-lazy-loaded) and WCAG (main landmark, form autocomplete) integrate across scoring, SARIF, explain, card, annotate, and fix-prompt", () => {
  assert.equal(LCP_THRESHOLD_MS, 2500);
  assert.equal(TTFB_THRESHOLD_MS, 800);

  const missingMain = classifySeoStructure({
    pageUrl: "https://app.example.com/",
    hasCanonicalLink: true,
    canonicalHref: "https://app.example.com/",
    htmlLang: "en",
    visibleH1Count: 1,
    hasMainLandmark: false,
    mainLandmarkCount: 0
  });
  assert.ok(missingMain.some((i) => i.kind === "missing-main-landmark" && i.reason === "missing-main-landmark"));

  const multiMain = classifySeoStructure({
    pageUrl: "http://127.0.0.1:3000/",
    htmlLang: "en",
    visibleH1Count: 1,
    hasMainLandmark: true,
    mainLandmarkCount: 2
  });
  assert.ok(multiMain.some((i) => i.kind === "missing-main-landmark" && i.reason === "multiple-main-landmarks"));

  const domAudit = {
    clippedCount: 0,
    occludedCount: 0,
    clippedElements: [],
    occludedCtas: [],
    seoStructureIssues: missingMain,
    seoStructureCount: missingMain.length,
    missingAutocompleteCount: 2,
    missingAutocompleteInputs: [
      {
        selector: "input#email",
        inputType: "email",
        currentAutocomplete: null,
        suggestedAutocomplete: "email",
        reason: "missing-autocomplete",
        rect: { x: 24, y: 120, width: 280, height: 40 }
      },
      {
        selector: "input#pw",
        inputType: "password",
        currentAutocomplete: "off",
        suggestedAutocomplete: "current-password",
        reason: "autocomplete-disabled-on-auth",
        rect: { x: 24, y: 180, width: 280, height: 40 }
      }
    ],
    webVitals: {
      lcpMs: 3420,
      lcpElement: "img#hero",
      lcpTag: "img",
      lcpLazyLoaded: true,
      lcpFetchPriority: null,
      lcpRect: { x: 0, y: 0, width: 1200, height: 500 },
      ttfbMs: 1120
    }
  };

  const issues = collectSurfaceIssues(
    { title: "Acme App", domAudit, networkFailures: [], consoleErrors: [] },
    null
  );
  const kinds = issues.map((i) => i.kind);
  assert.ok(kinds.includes("lcp-slow"), JSON.stringify(kinds));
  assert.ok(kinds.includes("lcp-lazy-loaded"), JSON.stringify(kinds));
  assert.ok(kinds.includes("ttfb-slow"), JSON.stringify(kinds));
  assert.ok(kinds.includes("missing-main-landmark"), JSON.stringify(kinds));
  assert.ok(kinds.includes("form-missing-autocomplete"), JSON.stringify(kinds));

  const score = computeHealthScore([{ route: "/", surfaces: [{ id: "desktop", issues }] }]);
  assert.equal(score.score, 66); // 100 - (10 + 6 + 8 + 5 + 5)
  assert.equal(score.grade, "C");

  const surface = {
    id: "desktop",
    labelKo: "데스크톱",
    labelEn: "Desktop",
    ok: false,
    diffPixels: 0,
    totalPixels: 1000,
    diffRatio: 0,
    diffPercent: 0,
    domAudit,
    issues
  };
  const auditManifest = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    status: "FAILED",
    healthScore: score.score,
    grade: score.grade,
    afterOrigin: "https://app.example.com",
    capturedAt: "2026-12-27T00:00:00.000Z",
    fingerprint: { gitHead: "abc1234", dirty: false },
    artifactSha256: "a".repeat(64),
    routes: [{ route: "/", url: "https://app.example.com/", verdict: "FAIL", ok: false, healthScore: score.score, grade: score.grade, surfaces: [surface] }]
  };

  const validation = validateProofBundle(auditManifest);
  assert.equal(validation.valid, true, JSON.stringify(validation.errors));

  const sarif = buildSarifReport(auditManifest);
  const ruleIds = sarif.runs[0].tool.driver.rules.map((r) => r.id);
  for (const expectedId of [
    "proofrun/lcp-slow",
    "proofrun/lcp-lazy-loaded",
    "proofrun/ttfb-slow",
    "proofrun/missing-main-landmark",
    "proofrun/form-missing-autocomplete"
  ]) {
    assert.ok(ruleIds.includes(expectedId), `Missing SARIF rule ${expectedId}: ${JSON.stringify(ruleIds)}`);
  }

  for (const issue of issues) {
    const tr = translateDiagnostic(issue.raw);
    assert.equal(tr.id, issue.kind, `translateDiagnostic mismatch for ${issue.kind}: got ${tr.id}`);
  }

  const promptRes = buildFixPrompt({ verdict: "FAIL", afterUrl: "https://app.example.com", surfaces: [surface] }, { lang: "en" });
  const promptEn = promptRes.prompt;
  assert.match(promptEn, /fetchpriority="high"/);
  assert.match(promptEn, /loading="lazy"/);
  assert.match(promptEn, /TTFB/i);
  assert.match(promptEn, /<main>/);
  assert.match(promptEn, /autocomplete="email"/);
  assert.match(promptEn, /autocomplete="current-password"/);

  const card = extractCardMetrics(auditManifest, { lang: "en" });
  assert.equal(card.counts.major, 2); // lcp-slow + ttfb-slow
  assert.equal(card.counts.minor, 3); // lcp-lazy-loaded + missing-main-landmark + form-missing-autocomplete

  const annotations = collectDefectAnnotations(domAudit);
  assert.ok(annotations.some((a) => a.kind === "form-missing-autocomplete" && a.selector === "input#email"));
  assert.ok(annotations.some((a) => a.kind === "lcp-lazy-loaded" && a.selector === "img#hero"));
});

test("live Chrome CDP measures Web Vitals (TTFB, LCP, lcp-lazy-loaded) and detects duplicate <main> and missing form autocomplete", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const heroW = 640;
  const heroH = 320;
  const rgba = new Uint8Array(heroW * heroH * 4);
  for (let i = 0; i < heroW * heroH; i += 1) {
    rgba[i * 4] = 15;
    rgba[i * 4 + 1] = 23;
    rgba[i * 4 + 2] = 42;
    rgba[i * 4 + 3] = 255;
  }
  const heroPng = encodePngRgba(heroW, heroH, rgba);

  const cleanHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Clean CWV &amp; A11y</title>
<style>
  body{margin:0;padding:24px;background:#fff;color:#0f172a;font:16px/1.5 sans-serif}
  input{min-height:40px;padding:8px 12px;border:1px solid #475569;color:#0f172a;background:#fff}
  button{min-height:40px;padding:8px 16px;background:#0f172a;color:#fff;border:0;border-radius:8px}
</style>
</head>
<body>
  <main>
    <h1>Clean Verified App</h1>
    <img id="hero" src="/hero.png" alt="Hero banner" width="${heroW}" height="${heroH}" fetchpriority="high">
    <form action="/login" method="post">
      <label for="c-email">Email</label>
      <input id="c-email" name="email" type="email" autocomplete="email">
      <label for="c-pass">Password</label>
      <input id="c-pass" name="password" type="password" autocomplete="current-password">
      <button type="submit">Sign In</button>
    </form>
  </main>
</body>
</html>`;

  const brokenHtml = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Slow &amp; Missing A11y</title>
<style>
  body{margin:0;padding:24px;background:#fff;color:#0f172a;font:16px/1.5 sans-serif}
  input{min-height:40px;padding:8px 12px;border:1px solid #475569;color:#0f172a;background:#fff}
  button{min-height:40px;padding:8px 16px;background:#0f172a;color:#fff;border:0;border-radius:8px}
</style>
</head>
<body>
  <main>
    <h1>Slow App</h1>
    <img id="lazy-hero" src="/hero.png" alt="Hero banner" width="${heroW}" height="${heroH}" loading="lazy">
    <form action="/login" method="post">
      <label for="b-email">Email</label>
      <input id="b-email" name="email" type="email">
      <label for="b-pass">Password</label>
      <input id="b-pass" name="password" type="password" autocomplete="off">
      <button type="submit">Sign In</button>
    </form>
  </main>
  <main><p>Duplicate main landmark</p></main>
</body>
</html>`;

  const server = createServer((req, res) => {
    if (req.url === "/hero.png") {
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(heroPng);
      return;
    }
    if (req.url === "/broken") {
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(brokenHtml);
      }, 920);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(cleanHtml);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-cwv-a11y-"));

  try {
    const clean = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/clean`,
      repo: repoDir,
      outDir: join(repoDir, "clean"),
      mobile: false,
      waitMs: 80
    });
    assert.equal(clean.verdict, "PASS", JSON.stringify(clean.manifest.surfaces[0].issues));
    const cleanAudit = clean.manifest.surfaces[0].domAudit;
    assert.equal(cleanAudit.missingAutocompleteCount, 0);
    assert.equal(cleanAudit.webVitals.lcpLazyLoaded, false);
    assert.ok(typeof cleanAudit.webVitals.ttfbMs === "number" && cleanAudit.webVitals.ttfbMs < 800, JSON.stringify(cleanAudit.webVitals));
    assert.ok(typeof cleanAudit.webVitals.lcpMs === "number" && cleanAudit.webVitals.lcpMs > 0, JSON.stringify(cleanAudit.webVitals));

    const broken = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/broken`,
      repo: repoDir,
      outDir: join(repoDir, "broken"),
      mobile: false,
      waitMs: 80
    });
    assert.equal(broken.verdict, "FAIL");
    const surf = broken.manifest.surfaces[0];
    const brokenKinds = surf.issues.map((i) => i.kind);
    assert.ok(brokenKinds.includes("ttfb-slow"), `Expected ttfb-slow, got ${JSON.stringify(surf.domAudit.webVitals)} / ${JSON.stringify(brokenKinds)}`);
    assert.ok(brokenKinds.includes("lcp-lazy-loaded"), `Expected lcp-lazy-loaded, got ${JSON.stringify(surf.domAudit.webVitals)} / ${JSON.stringify(brokenKinds)}`);
    assert.ok(brokenKinds.includes("missing-main-landmark"), `Expected missing-main-landmark, got ${JSON.stringify(brokenKinds)}`);
    assert.ok(brokenKinds.includes("form-missing-autocomplete"), `Expected form-missing-autocomplete, got ${JSON.stringify(brokenKinds)}`);
    assert.equal(surf.domAudit.missingAutocompleteCount, 2);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("live Chrome CDP verifies Local Studio 5th Vibe Flow launch tab, keyboard tab arrows, sample flow replay, and report route", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-studio-flow-tab-"));
  const studio = await createUiServer({ repo: repoDir, port: 0, lang: "en" });
  let browser = null;
  try {
    const resolvedBrowser = await resolveBrowserLauncher();
    const chromium = await resolvedBrowser.launcher();
    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(String(e)));

    await page.goto(studio.url, { waitUntil: "networkidle" });

    // Verify ArrowRight keyboard navigation on role="tablist" moves focus & selection across launch tabs
    const flowTabActive = await page.evaluate(() => {
      const compareTab = document.querySelector('[data-launch="compare"]');
      compareTab.focus();
      compareTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      const auditTab = document.querySelector('[data-launch="audit"]');
      auditTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      const flowTab = document.querySelector('[data-launch="flow"]');
      return {
        selected: flowTab.getAttribute("aria-selected"),
        formHidden: document.getElementById("flowForm").hidden
      };
    });
    assert.equal(flowTabActive.selected, "true");
    assert.equal(flowTabActive.formHidden, false);

    // Click Sample Flow and Replay Flow
    await page.evaluate(() => {
      document.getElementById("flowSampleBtn").click();
      document.getElementById("flowRunBtn").click();
    });

    // Wait for #flowStepTimeline to render
    let rendered = null;
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      rendered = await page.evaluate(() => {
        const timeline = document.getElementById("flowStepTimeline");
        if (!timeline) return null;
        return {
          text: timeline.innerText,
          htmlHref: document.getElementById("flowHtmlLink")?.getAttribute("href") || "",
          jsonHref: document.getElementById("flowJsonLink")?.getAttribute("href") || "",
          hasCopyPlaywright: Boolean(document.getElementById("flowCopyPlaywrightBtn"))
        };
      });
      if (rendered) break;
      await new Promise((r) => setTimeout(r, 250));
    }

    assert.ok(rendered, "Vibe Flow timeline must render after submitting #flowForm");
    assert.match(rendered.text, /PASSED/);
    assert.equal(rendered.hasCopyPlaywright, true);
    assert.match(rendered.htmlHref, /^\/runs\/flow-.*\/flow-report\.html$/);
    assert.match(rendered.jsonHref, /^\/runs\/flow-.*\/flow-result\.json$/);

    const reportRes = await fetch(new URL(rendered.htmlHref, studio.url));
    assert.equal(reportRes.status, 200);
    const reportBody = await reportRes.text();
    assert.match(reportBody, /Local Studio Smoke Flow/);

    const jsonRes = await fetch(new URL(rendered.jsonHref, studio.url));
    assert.equal(jsonRes.status, 200);
    const jsonBody = await jsonRes.json();
    assert.equal(jsonBody.kind, "proofrun-flow-result");
    assert.equal(jsonBody.verdict, "PASS", JSON.stringify(jsonBody.surfaces, null, 2));

    assert.deepEqual(errs, [], `Studio Vibe Flow tab had page errors: ${errs.join("; ")}`);
    await ctx.close();
  } finally {
    if (browser) await browser.close();
    await studio.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});
