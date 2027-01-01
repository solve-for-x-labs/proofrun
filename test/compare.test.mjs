import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { encodePngRgba, renderDiffHeatmapPng } from "../bin/png-pixel.mjs";
import { findSystemBrowser } from "../bin/cdp.mjs";
import {
  buildPrCommentMarkdown,
  captureVisualBaseline,
  classifyDeadLinkHref,
  collectSurfaceIssues,
  normalizeViewportSurfaces,
  computeClsFromEntries,
  computeWcagContrast,
  compositeRgba,
  findBrokenCopyTokens,
  isHydrationMismatchMessage,
  normalizeColorScheme,
  normalizeCookies,
  normalizeExtraHeaders,
  normalizeFlowSteps,
  runKeyboardFocusAudit,
  normalizeMaskSelectors,
  parseCssRgba,
  postPrComment,
  runVisualCompare,
  uploadPrVisualAssets
} from "../bin/compare.mjs";
import { translateDiagnostic } from "../bin/explain.mjs";
import { validateProofBundle } from "../bin/sdk.mjs";
import { runSiteAudit } from "../bin/audit.mjs";

const exec = promisify(execFile);

function makeUiPng(w, h, [r1, g1, b1], [r2, g2, b2]) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const inButton = x >= Math.floor(w * 0.2) && x < Math.floor(w * 0.8) && y >= Math.floor(h * 0.4) && y < Math.floor(h * 0.7);
      rgba[i] = inButton ? r1 : r2;
      rgba[i + 1] = inButton ? g1 : g2;
      rgba[i + 2] = inButton ? b1 : b2;
      rgba[i + 3] = 255;
    }
  }
  return encodePngRgba(w, h, rgba);
}

function makeFakeLauncher({ afterVariant = "changed", mobileOverflow = 0, blankAfter = false } = {}) {
  return async () => ({
    launch: async () => ({
      newContext: async ({ viewport }) => ({
        newPage: async () => {
          let currentUrl = "";
          return {
            on() {},
            async goto(url) { currentUrl = url; return { status: () => 200 }; },
            async waitForTimeout() {},
            async title() { return "Test Page"; },
            url() { return currentUrl; },
            async evaluate() {
              const isMobile = viewport.width <= 500;
              const isAfter = currentUrl.includes("after") || afterVariant === "after-only";
              return { broken: 0, overflow: isMobile && isAfter ? mobileOverflow : 0 };
            },
            async screenshot({ path }) {
              const isAfter = currentUrl.includes("after") || afterVariant === "after-only";
              const w = viewport.width <= 500 ? 40 : 64;
              const h = viewport.width <= 500 ? 60 : 40;
              let png;
              if (isAfter && blankAfter) {
                png = encodePngRgba(w, h, Buffer.alloc(w * h * 4, 255));
              } else if (isAfter && afterVariant !== "same") {
                png = makeUiPng(w, h, [49, 130, 246], [255, 255, 255]);
              } else {
                png = makeUiPng(w, h, [75, 85, 99], [255, 255, 255]);
              }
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
}

test("renderDiffHeatmapPng highlights changed pixels and handles differing heights safely", () => {
  const before = makeUiPng(32, 24, [75, 85, 99], [255, 255, 255]);
  const after = makeUiPng(32, 30, [49, 130, 246], [255, 255, 255]);
  const diff = renderDiffHeatmapPng(before, after);
  assert.equal(diff.width, 32);
  assert.equal(diff.height, 30);
  assert.equal(diff.sameDimensions, false);
  assert.ok(diff.diffPixels > 0);
  assert.ok(diff.pngBuffer.length > 50);
  assert.ok(diff.diffBounds);
  assert.equal(diff.diffBounds.width, 32);
  assert.equal(diff.diffBounds.y + diff.diffBounds.height, 30);
  assert.ok(diff.regionSummary.bottom > 0);
});

test("runVisualCompare compares URL vs URL and generates slider HTML + PR markdown + Git-bound evidence", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-cmp-"));
  try {
    await exec("git", ["-C", repoDir, "init"]);
    await exec("git", ["-C", repoDir, "config", "user.name", "Test"]);
    await exec("git", ["-C", repoDir, "config", "user.email", "test@example.com"]);
    await writeFile(join(repoDir, "app.js"), "console.log(1);\n");
    await exec("git", ["-C", repoDir, "add", "app.js"]);
    await exec("git", ["-C", repoDir, "commit", "-m", "init"]);

    const res = await runVisualCompare({
      beforeUrl: "https://before.local/",
      afterUrl: "https://after.local/",
      repo: repoDir,
      mobile: true,
      waitMs: 0,
      launcher: makeFakeLauncher({ afterVariant: "changed" })
    });

    assert.equal(res.verdict, "PASS");
    assert.equal(res.manifest.surfaces.length, 2);
    assert.ok(res.manifest.surfaces[0].diffPercent > 0);
    assert.deepEqual(res.manifest.surfaces[0].diffBounds, { x: 12, y: 16, width: 39, height: 12 });
    assert.deepEqual(res.manifest.surfaces[0].regionSummary, { top: 0, middle: 0.9167, bottom: 0.0833 });

    const compareJson = JSON.parse(await readFile(res.comparePath, "utf8"));
    assert.deepEqual(compareJson.surfaces[0].diffBounds, { x: 12, y: 16, width: 39, height: 12 });
    assert.deepEqual(compareJson.surfaces[0].regionSummary, { top: 0, middle: 0.9167, bottom: 0.0833 });

    const html = await readFile(res.reportPath, "utf8");
    assert.match(html, /<meta name="color-scheme" content="light">/);
    assert.match(html, /compare-frame/);
    assert.match(html, /data-mode="slider"/);
    assert.match(html, /data-mode="diff"/);

    const prMd = buildPrCommentMarkdown(res.manifest, { lang: "ko" });
    assert.match(prMd, /ProofRun Visual Diff — `PASS`/);
    assert.match(prMd, /데스크톱/);
    assert.match(prMd, /모바일/);
    assert.match(prMd, /변경 영역/);
    assert.match(prMd, /12,16 39×12/);
    assert.match(prMd, /중단 92%/);

    const prMdEn = buildPrCommentMarkdown(res.manifest, { lang: "en" });
    assert.match(prMdEn, /Diff Area/);
    assert.match(prMdEn, /12,16 39×12/);
    assert.match(prMdEn, /middle 92%/);

    const repoEvidence = JSON.parse(await readFile(join(repoDir, ".proofrun", "evidence.json"), "utf8"));
    assert.equal(repoEvidence.status, "PASSED");
    assert.deepEqual(repoEvidence.steps[0].diffBounds, { x: 12, y: 16, width: 39, height: 12 });
    assert.deepEqual(repoEvidence.steps[0].regionSummary, { top: 0, middle: 0.9167, bottom: 0.0833 });
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("buildPrCommentMarkdown renders Before / After / Diff image table only when imageUrls are provided", () => {
  const manifest = {
    verdict: "PASS",
    beforeLabel: "https://before.local/",
    afterLabel: "https://after.local/",
    fingerprint: { gitHead: "abcdef1234567890" },
    surfaces: [
      { id: "desktop", labelKo: "데스크톱", labelEn: "Desktop", ok: true, diffPercent: 1.25, overflowPx: 0, issues: [] }
    ]
  };

  const textOnly = buildPrCommentMarkdown(manifest, { lang: "en" });
  assert.doesNotMatch(textOnly, /Visual Comparison/);
  assert.doesNotMatch(textOnly, /!\[Before\]/);

  const withImages = buildPrCommentMarkdown(manifest, {
    lang: "en",
    imageUrls: {
      desktop: {
        beforeUrl: "https://github.com/org/repo/releases/download/proofrun-assets/before.png",
        afterUrl: "https://github.com/org/repo/releases/download/proofrun-assets/after.png",
        diffUrl: "https://github.com/org/repo/releases/download/proofrun-assets/diff.png"
      }
    }
  });
  assert.match(withImages, /#### Visual Comparison/);
  assert.match(withImages, /\| Surface \| Before \| After \| Diff \|/);
  assert.match(withImages, /!\[Before\]\(https:\/\/github\.com\/org\/repo\/releases\/download\/proofrun-assets\/before\.png\)/);
  assert.match(withImages, /!\[Diff\]\(https:\/\/github\.com\/org\/repo\/releases\/download\/proofrun-assets\/diff\.png\)/);
});

test("uploadPrVisualAssets and postPrComment attach screenshots via gh release only when attach is enabled", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-attach-"));
  try {
    const res = await runVisualCompare({
      beforeUrl: "https://before.local/",
      afterUrl: "https://after.local/",
      repo: repoDir,
      mobile: false,
      waitMs: 0,
      launcher: makeFakeLauncher({ afterVariant: "changed" })
    });

    const callsWithoutAttach = [];
    const fakeGhNoAttach = async (args) => {
      callsWithoutAttach.push(args);
      return { stdout: "https://github.com/org/repo/pull/42#issuecomment-1\n" };
    };
    const postedText = await postPrComment({
      repo: repoDir,
      pr: 42,
      markdown: res.prMarkdownEn,
      attach: false,
      sticky: false,
      runGh: fakeGhNoAttach
    });
    assert.equal(postedText.attached, false);
    assert.equal(callsWithoutAttach.length, 1);
    assert.equal(callsWithoutAttach[0][0], "pr");

    const callsWithAttach = [];
    let releaseExists = false;
    const fakeGhAttach = async (args) => {
      callsWithAttach.push(args);
      if (args[0] === "repo" && args[1] === "view") return { stdout: "solve-for-x-labs/proofrun\n" };
      if (args[0] === "release" && args[1] === "view") {
        if (!releaseExists) throw new Error("release not found");
        return { stdout: "{}\n" };
      }
      if (args[0] === "release" && args[1] === "create") {
        releaseExists = true;
        return { stdout: "https://github.com/solve-for-x-labs/proofrun/releases/tag/proofrun-assets\n" };
      }
      if (args[0] === "release" && args[1] === "upload") {
        assert.equal(args[2], "proofrun-assets");
        assert.ok(args.includes("--clobber"));
        return { stdout: "" };
      }
      if (args[0] === "pr" && args[1] === "comment") {
        const body = args[args.indexOf("--body") + 1];
        assert.match(body, /!\[Before\]\(https:\/\/github\.com\/solve-for-x-labs\/proofrun\/releases\/download\/proofrun-assets\/pr-42-/);
        assert.match(body, /!\[After\]\(/);
        assert.match(body, /!\[Diff\]\(/);
        return { stdout: "https://github.com/solve-for-x-labs/proofrun/pull/42#issuecomment-2\n" };
      }
      throw new Error(`Unexpected gh args: ${args.join(" ")}`);
    };

    const postedWithImages = await postPrComment({
      repo: repoDir,
      pr: 42,
      attach: true,
      manifest: res.manifest,
      comparePath: res.comparePath,
      lang: "en",
      runGh: fakeGhAttach
    });
    assert.equal(postedWithImages.attached, true);
    assert.ok(postedWithImages.imageUrls.desktop.beforeUrl.includes("proofrun-assets"));
    assert.ok(callsWithAttach.some((a) => a[0] === "release" && a[1] === "create"));
    assert.ok(callsWithAttach.some((a) => a[0] === "release" && a[1] === "upload"));

    // Second run reuses existing release without calling `gh release create`
    const callsReuse = [];
    await uploadPrVisualAssets({
      manifest: res.manifest,
      comparePath: res.comparePath,
      repo: repoDir,
      pr: 42,
      runGh: async (args) => {
        callsReuse.push(args);
        return fakeGhAttach(args);
      }
    });
    assert.equal(callsReuse.some((a) => a[0] === "release" && a[1] === "create"), false);

    await assert.rejects(
      () => uploadPrVisualAssets({ manifest: res.manifest, comparePath: res.comparePath, repo: repoDir, assetTag: "bad tag!" }),
      /Invalid asset tag/
    );
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("baseline -> compare workflow blocks mobile horizontal overflow and blank screens as FAIL", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-base-"));
  try {
    const saved = await captureVisualBaseline("http://localhost:3000/", {
      repo: repoDir,
      mobile: true,
      waitMs: 0,
      launcher: makeFakeLauncher({ afterVariant: "same" })
    });
    assert.equal(saved.manifest.kind, "proofrun-visual-baseline");
    assert.equal(saved.manifest.surfaces.length, 2);

    const overflowRes = await runVisualCompare({
      afterUrl: "http://localhost:3000/after",
      repo: repoDir,
      mobile: true,
      waitMs: 0,
      launcher: makeFakeLauncher({ afterVariant: "changed", mobileOverflow: 48 })
    });
    assert.equal(overflowRes.verdict, "FAIL");
    const mobileSurf = overflowRes.manifest.surfaces.find((s) => s.id === "mobile");
    assert.equal(mobileSurf.ok, false);
    assert.equal(mobileSurf.overflowPx, 48);
    assert.ok(mobileSurf.issues.some((i) => i.kind === "overflow"));

    const blankRes = await runVisualCompare({
      afterUrl: "http://localhost:3000/after",
      repo: repoDir,
      mobile: false,
      waitMs: 0,
      launcher: makeFakeLauncher({ blankAfter: true })
    });
    assert.equal(blankRes.verdict, "FAIL");
    assert.equal(blankRes.manifest.surfaces[0].afterBlank, true);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("deterministic capture options normalize inputs, emulate colorScheme, wait for fonts, freeze animations, and apply masks", async () => {
  assert.equal(normalizeColorScheme(null), null);
  assert.equal(normalizeColorScheme("DARK"), "dark");
  assert.equal(normalizeColorScheme(" light "), "light");
  assert.throws(() => normalizeColorScheme("sepia"), /Invalid colorScheme/);
  assert.deepEqual(normalizeMaskSelectors([".clock", " ", ".avatar"]), [".clock", ".avatar"]);

  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-det-"));
  const recordedContexts = [];
  const emulatedMediaCalls = [];
  const evalLog = [];

  const tracingLauncher = async () => ({
    launch: async () => ({
      newContext: async (opts) => {
        recordedContexts.push(opts);
        return {
          newPage: async () => {
            let currentUrl = "";
            return {
              on() {},
              async emulateMedia(opts) { emulatedMediaCalls.push(opts); },
              async goto(url) { currentUrl = url; return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "Det Page"; },
              url() { return currentUrl; },
              async evaluate(fn, arg) {
                const src = String(fn);
                evalLog.push({ src, arg });
                if (src.includes("querySelectorAll(\"img\")")) {
                  return { broken: 0, overflow: 0 };
                }
                return undefined;
              },
              async screenshot({ path }) {
                const png = makeUiPng(48, 32, [49, 130, 246], [255, 255, 255]);
                await writeFile(path, png);
                return png;
              }
            };
          },
          async close() {}
        };
      },
      async close() {}
    })
  });

  try {
    const res = await runVisualCompare({
      beforeUrl: "https://before.local/",
      afterUrl: "https://after.local/",
      repo: repoDir,
      mobile: false,
      waitMs: 0,
      freezeAnimations: true,
      maskSelectors: [".live-clock", "[data-dynamic]"],
      colorScheme: "dark",
      launcher: tracingLauncher
    });

    assert.equal(res.verdict, "PASS");
    assert.deepEqual(res.manifest.captureOptions, {
      freezeAnimations: true,
      maskSelectors: [".live-clock", "[data-dynamic]"],
      colorScheme: "dark"
    });
    assert.equal(recordedContexts.length, 2);
    assert.equal(recordedContexts[0].colorScheme, "dark");
    assert.deepEqual(emulatedMediaCalls, [{ colorScheme: "dark" }, { colorScheme: "dark" }]);
    assert.ok(evalLog.some((e) => e.src.includes("document.fonts.ready")));
    assert.ok(evalLog.some((e) => e.arg && e.arg.freeze === true && e.arg.selectors.length === 2));

    await assert.rejects(
      () => captureVisualBaseline("https://before.local/", { repo: repoDir, colorScheme: "invalid", launcher: tracingLauncher }),
      /Invalid colorScheme/
    );
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("live Chrome CDP deterministic capture: --mask hides dynamic timestamps, --freeze-animations stops motion, and --color-scheme switches theme", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  let tick = 0;
  const server = createServer((req, res) => {
    tick += 1;
    const isAfter = req.url.includes("after");
    const clockText = isAfter ? "14:59:59" : "09:00:01";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html><head><style>
        body { margin: 0; padding: 24px; background: #ffffff; color: #191f28; font: 20px sans-serif; }
        @media (prefers-color-scheme: dark) {
          body { background: #111827; color: #f9fafb; }
        }
        .clock { display: inline-block; width: 160px; text-align: center; padding: 12px 20px; background: ${isAfter ? "#ef4444" : "#22c55e"}; color: #fff; font-weight: 700; font-variant-numeric: tabular-nums; }
        .pulse { margin-top: 16px; width: 40px; height: 40px; background: #3182f6; animation: move 1s infinite alternate; }
        @keyframes move { from { transform: translateX(0); } to { transform: translateX(120px); } }
      </style></head>
      <body>
        <h1>Deterministic ProofRun</h1>
        <div class="clock" data-tick="${tick}">${clockText}</div>
        <div class="pulse"></div>
      </body></html>`);
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-cdp-det-"));
  try {
    const unmasked = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/before`,
      afterUrl: `http://127.0.0.1:${port}/after`,
      repo: repoDir,
      outDir: join(repoDir, "unmasked"),
      mobile: false,
      waitMs: 50,
      freezeAnimations: true,
      colorScheme: "light"
    });
    assert.ok(unmasked.manifest.surfaces[0].diffPixels > 0, "unmasked dynamic clock should produce pixel diff");

    const masked = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/before`,
      afterUrl: `http://127.0.0.1:${port}/after`,
      repo: repoDir,
      outDir: join(repoDir, "masked"),
      mobile: false,
      waitMs: 50,
      freezeAnimations: true,
      maskSelectors: [".clock"],
      colorScheme: "light"
    });
    assert.equal(masked.manifest.surfaces[0].diffPixels, 0, "masking .clock and freezing animations should produce 0 pixel diff");

    const dark = await captureVisualBaseline(`http://127.0.0.1:${port}/before`, {
      repo: repoDir,
      outDir: join(repoDir, "dark"),
      mobile: false,
      waitMs: 50,
      colorScheme: "dark"
    });
    const light = await captureVisualBaseline(`http://127.0.0.1:${port}/before`, {
      repo: repoDir,
      outDir: join(repoDir, "light"),
      mobile: false,
      waitMs: 50,
      colorScheme: "light"
    });
    assert.notEqual(
      dark.manifest.surfaces[0].pixelCheck.dominantColorHex,
      light.manifest.surfaces[0].pixelCheck.dominantColorHex,
      "dark vs light color-scheme emulation should render different dominant background colors"
    );
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("DOM geometry audit catches occluded CTAs and clipped text, embedding AI fix prompt in HTML and PR markdown", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const server = createServer((req, res) => {
    const isAfter = req.url.includes("after");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html><head><style>
        body { margin: 0; padding: 24px; background: #fff; color: #111; font: 18px sans-serif; }
        .clipped-head {
          width: ${isAfter ? "60px" : "420px"};
          overflow: hidden;
          white-space: nowrap;
        }
        .cta-wrap { position: relative; margin-top: 24px; width: 220px; height: 52px; }
        #checkout-btn { width: 200px; height: 48px; background: #3182f6; color: #fff; border: 0; font-size: 16px; }
        .blocker {
          position: absolute; inset: 0; background: rgba(0, 0, 0, .5);
          display: ${isAfter ? "block" : "none"};
        }
      </style></head>
      <body>
        <h1 class="clipped-head">Subscription Checkout Summary</h1>
        <div class="cta-wrap">
          <button id="checkout-btn" type="button">Complete Payment</button>
          <div class="blocker"></div>
        </div>
      </body></html>`);
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-dom-audit-"));
  try {
    const res = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/before`,
      afterUrl: `http://127.0.0.1:${port}/after`,
      repo: repoDir,
      mobile: false,
      waitMs: 50
    });

    assert.equal(res.verdict, "FAIL");
    assert.equal(res.manifest.protocol, "pbp/1.0");
    const surf = res.manifest.surfaces[0];
    assert.ok(surf.domAudit.occludedCount >= 1, "must detect occluded CTA button");
    assert.ok(surf.domAudit.clippedCount >= 1, "must detect clipped heading text");
    assert.ok(surf.issues.some((i) => i.kind === "cta-occluded"));
    assert.ok(surf.issues.some((i) => i.kind === "text-clipped"));
    assert.ok(res.manifest.fixPrompt?.ko && res.manifest.fixPrompt?.en);
    assert.match(res.manifest.fixPrompt.en, /#checkout-btn/);
    assert.match(res.manifest.fixPrompt.en, /\.clipped-head/);

    const prMdEn = buildPrCommentMarkdown(res.manifest, { lang: "en" });
    assert.match(prMdEn, /<details>/);
    assert.match(prMdEn, /AI Fix Prompt/);
    assert.match(prMdEn, /#checkout-btn/);

    const html = await readFile(res.reportPath, "utf8");
    assert.match(html, /copyFixPromptBtn/);
    assert.match(html, /role="status"/);
    assert.match(html, /#checkout-btn/);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("WCAG sRGB contrast helpers and broken-copy token scanner evaluate alpha compositing and template leaks accurately", () => {
  assert.deepEqual(parseCssRgba("rgb(255, 255, 255)"), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseCssRgba("rgba(17, 24, 39, 0.5)"), { r: 17, g: 24, b: 39, a: 0.5 });
  assert.deepEqual(parseCssRgba("rgb(49 130 246 / 0.8)"), { r: 49, g: 130, b: 246, a: 0.8 });
  assert.equal(parseCssRgba("transparent"), null);

  const halfBlackOnWhite = compositeRgba({ r: 0, g: 0, b: 0, a: 0.5 }, { r: 255, g: 255, b: 255, a: 1 });
  assert.equal(halfBlackOnWhite.r, 128);
  assert.equal(halfBlackOnWhite.g, 128);
  assert.equal(halfBlackOnWhite.b, 128);

  const blackOnWhite = computeWcagContrast({ r: 0, g: 0, b: 0, a: 1 }, { r: 255, g: 255, b: 255, a: 1 });
  assert.equal(Number(blackOnWhite.toFixed(1)), 21.0);

  const grayOnWhite = computeWcagContrast({ r: 161, g: 161, b: 170, a: 1 }, { r: 255, g: 255, b: 255, a: 1 });
  assert.ok(grayOnWhite < 3.0, `Expected #a1a1aa on #fff < 3.0, got ${grayOnWhite}`);

  const aaNormal = computeWcagContrast({ r: 118, g: 118, b: 118, a: 1 }, { r: 255, g: 255, b: 255, a: 1 });
  assert.ok(aaNormal >= 4.5, `Expected #767676 on #fff >= 4.5, got ${aaNormal}`);

  assert.deepEqual(findBrokenCopyTokens("Welcome, undefined!"), ["undefined"]);
  assert.deepEqual(findBrokenCopyTokens("Value: $undefined"), ["$undefined"]);
  assert.deepEqual(findBrokenCopyTokens("Total: $NaN (NaN%)"), ["NaN"]);
  assert.deepEqual(findBrokenCopyTokens("User: [object Object]"), ["[object Object]"]);
  assert.deepEqual(findBrokenCopyTokens("Banana smoothies are redefined today"), []);
});

test("live Chrome CDP DOM audit detects low-contrast text (with ancestor alpha) and broken copy leaks while ignoring code blocks", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const server = createServer((req, res) => {
    const isAfter = req.url.includes("after");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html><head><style>
        body { margin: 0; padding: 24px; background: #ffffff; color: #191f28; font: 16px/1.5 sans-serif; }
        .good-large { font-size: 24px; color: #888888; background: #ffffff; }
        .muted-copy { color: ${isAfter ? "#c7c7cc" : "#4e5968"}; font-size: 14px; }
        .dark-shell { background: #111827; padding: 16px; margin-top: 12px; }
        .translucent-card { background: rgba(255, 255, 255, 0.9); padding: 12px; }
        .card-sub { color: ${isAfter ? "#b8b8c2" : "#1f2937"}; font-size: 14px; }
        .dark-good { color: #f9fafb; font-size: 15px; margin-top: 8px; }
        .price { color: #191f28; font-size: 16px; margin-top: 12px; }
      </style></head>
      <body>
        <h1 class="good-large">Readable Large Heading</h1>
        <p class="muted-copy">Faint secondary description</p>
        <div class="dark-shell">
          <div class="translucent-card">
            <span class="card-sub">Blended low contrast text</span>
          </div>
          <p class="dark-good">Readable dark mode paragraph</p>
        </div>
        <p class="price">${isAfter ? "Total: $NaN for undefined ([object Object])" : "Total: $49 / mo"}</p>
        <pre><code>const x = undefined; // NaN [object Object]</code></pre>
      </body></html>`);
  });

  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-wcag-audit-"));
  try {
    const clean = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/before`,
      afterUrl: `http://127.0.0.1:${port}/before`,
      repo: repoDir,
      outDir: join(repoDir, "clean"),
      mobile: false,
      waitMs: 50
    });
    assert.equal(clean.verdict, "PASS", JSON.stringify(clean.manifest.surfaces[0].issues));
    assert.equal(clean.manifest.surfaces[0].domAudit.lowContrastCount, 0);
    assert.equal(clean.manifest.surfaces[0].domAudit.brokenCopyCount, 0);

    const broken = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/before`,
      afterUrl: `http://127.0.0.1:${port}/after`,
      repo: repoDir,
      outDir: join(repoDir, "broken"),
      mobile: false,
      waitMs: 50
    });
    assert.equal(broken.verdict, "FAIL");
    const surf = broken.manifest.surfaces[0];
    assert.ok(surf.domAudit.lowContrastCount >= 2, `Expected >=2 low-contrast elements, got ${JSON.stringify(surf.domAudit)}`);
    assert.ok(surf.domAudit.lowContrastElements.some((el) => el.selector.includes("muted-copy")));
    assert.ok(surf.domAudit.lowContrastElements.some((el) => el.selector.includes("card-sub")));
    assert.equal(surf.domAudit.lowContrastElements.some((el) => el.selector.includes("good-large")), false);
    assert.equal(surf.domAudit.lowContrastElements.some((el) => el.selector.includes("dark-good")), false);

    assert.ok(surf.domAudit.brokenCopyCount >= 1, `Expected broken-copy leaks, got ${JSON.stringify(surf.domAudit)}`);
    assert.ok(surf.domAudit.brokenCopyElements.some((el) => el.selector.includes("price")));
    assert.equal(surf.domAudit.brokenCopyElements.some((el) => el.tag === "code" || el.tag === "pre"), false);

    assert.ok(surf.issues.some((i) => i.kind === "low-contrast"));
    assert.ok(surf.issues.some((i) => i.kind === "broken-copy"));
    assert.match(broken.manifest.fixPrompt.ko, /p\.muted-copy/);
    assert.match(broken.manifest.fixPrompt.ko, /4\.5:1/);
    assert.match(broken.manifest.fixPrompt.en, /p\.price/);
    assert.equal(validateProofBundle(broken.manifest).valid, true);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("normalizeFlowSteps parses shorthand and structured steps and rejects invalid specs", () => {
  assert.deepEqual(
    normalizeFlowSteps([
      "fill:#email=user@example.com",
      "click:#submit",
      "wait:150",
      "assert-text:#status=Saved",
      "assert-text:Welcome",
      { action: "fill", selector: "input[name=code]", value: "42" }
    ]),
    [
      { action: "fill", selector: "#email", value: "user@example.com" },
      { action: "click", selector: "#submit" },
      { action: "wait", ms: 150 },
      { action: "assert-text", selector: "#status", text: "Saved" },
      { action: "assert-text", selector: "body", text: "Welcome" },
      { action: "fill", selector: "input[name=code]", value: "42" }
    ]
  );
  assert.throws(() => normalizeFlowSteps(["hover:#btn"]), /Unsupported flow step action/i);
  assert.throws(() => normalizeFlowSteps([{ action: "click" }]), /requires a CSS selector/i);
  assert.throws(() => normalizeFlowSteps(["wait:-5"]), /non-negative/i);
});

test("live Chrome CDP executes declarative E2E flowSteps and detects small touch targets and unlabeled controls", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const server = createServer((req, res) => {
    const isBroken = req.url.includes("broken");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html><head><style>
        body { margin: 0; padding: 24px; background: #ffffff; color: #191f28; font: 16px/1.5 sans-serif; }
        input { padding: 8px 12px; font-size: 15px; border: 1px solid #9ca3af; color: #191f28; background: #fff; min-height: 36px; }
        #submit-btn { padding: 10px 18px; min-height: 40px; background: #191f28; color: #ffffff; border: 0; border-radius: 8px; }
        #good-menu { width: 36px; height: 36px; background: #191f28; color: #ffffff; border: 0; border-radius: 8px; }
        #tiny-close { width: 14px; height: 14px; padding: 0; background: #191f28; color: #ffffff; border: 0; display: ${isBroken ? "inline-block" : "none"}; }
      </style></head>
      <body>
        <label for="email">Email</label>
        <input id="email" type="email" value="" />
        <button id="submit-btn" type="button" onclick="document.getElementById('result').textContent = 'Subscribed: ' + document.getElementById('email').value">Subscribe</button>
        <button id="good-menu" type="button" aria-label="Open menu"><svg width="16" height="16"></svg></button>
        <button id="tiny-close" type="button"><svg width="10" height="10"></svg></button>
        <p id="result">Waiting</p>
      </body></html>`);
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-flow-a11y-"));
  try {
    const steps = [
      "fill:#email=founder@soluni.io",
      "click:#submit-btn",
      "wait:30",
      "assert-text:#result=Subscribed: founder@soluni.io"
    ];
    const clean = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/clean`,
      repo: repoDir,
      outDir: join(repoDir, "clean"),
      mobile: false,
      waitMs: 50,
      flowSteps: steps
    });
    assert.equal(clean.verdict, "PASS", JSON.stringify(clean.manifest.surfaces[0].issues));
    assert.equal(clean.manifest.captureOptions.flowSteps.length, 4);
    assert.equal(clean.manifest.surfaces[0].domAudit.smallTargetCount, 0);
    assert.equal(clean.manifest.surfaces[0].domAudit.unlabeledControlCount, 0);

    const broken = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/broken`,
      repo: repoDir,
      outDir: join(repoDir, "broken"),
      mobile: false,
      waitMs: 50,
      flowSteps: steps
    });
    assert.equal(broken.verdict, "FAIL");
    const surf = broken.manifest.surfaces[0];
    assert.ok(surf.domAudit.smallTargetCount >= 1, JSON.stringify(surf.domAudit));
    assert.ok(surf.domAudit.smallTargets.some((el) => el.selector.includes("tiny-close")));
    assert.equal(surf.domAudit.smallTargets.some((el) => el.selector.includes("good-menu")), false);
    assert.ok(surf.domAudit.unlabeledControlCount >= 1, JSON.stringify(surf.domAudit));
    assert.ok(surf.domAudit.unlabeledControls.some((el) => el.selector.includes("tiny-close")));
    assert.equal(surf.domAudit.unlabeledControls.some((el) => el.selector.includes("good-menu")), false);
    assert.ok(surf.issues.some((i) => i.kind === "small-target"));
    assert.ok(surf.issues.some((i) => i.kind === "unlabeled-control"));
    assert.match(broken.manifest.fixPrompt.ko, /button#tiny-close/);
    assert.match(broken.manifest.fixPrompt.en, /aria-label/);
    assert.equal(validateProofBundle(broken.manifest).valid, true);

    const badAssert = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/clean`,
      repo: repoDir,
      outDir: join(repoDir, "bad-assert"),
      mobile: false,
      waitMs: 50,
      flowSteps: ["assert-text:#result=NeverAppears"]
    });
    assert.equal(badAssert.verdict, "FAIL");
    assert.ok(badAssert.manifest.surfaces[0].issues.some((i) => i.kind === "step-error" && i.raw.includes("NeverAppears")));
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("CLS session-window calculator and SSR hydration mismatch classifier handle edge cases", () => {
  assert.equal(computeClsFromEntries([]), 0);
  // Ignores hadRecentInput shifts and picks max 1s/5s session window
  assert.equal(
    computeClsFromEntries([
      { startTime: 100, value: 0.08, hadRecentInput: false },
      { startTime: 500, value: 0.07, hadRecentInput: false },
      { startTime: 600, value: 0.5, hadRecentInput: true },
      { startTime: 2500, value: 0.05, hadRecentInput: false }
    ]),
    0.15
  );

  assert.equal(isHydrationMismatchMessage("Hydration failed because the server rendered HTML didn't match the client."), true);
  assert.equal(isHydrationMismatchMessage("Warning: Text content did not match. Server: \"A\" Client: \"B\""), true);
  assert.equal(isHydrationMismatchMessage("Uncaught Error: Minified React error #418"), true);
  assert.equal(isHydrationMismatchMessage("[Vue warn]: Hydration node mismatch"), true);
  assert.equal(isHydrationMismatchMessage("TypeError: Cannot read properties of undefined"), false);

  const issues = collectSurfaceIssues({
    viewport: { width: 1280, height: 800 },
    overflowPx: 0,
    brokenImages: 0,
    cls: 0.245,
    clsSources: ["main#content"],
    consoleErrors: [
      { type: "error", text: "Hydration failed because the initial UI does not match what was rendered on the server." },
      { type: "error", text: "Ordinary JS error" }
    ],
    networkFailures: []
  });
  assert.equal(issues.some((i) => i.kind === "cls-shift" && i.raw.includes("0.245") && i.raw.includes("main#content")), true);
  assert.equal(issues.some((i) => i.kind === "hydration-mismatch"), true);
  assert.equal(issues.some((i) => i.kind === "console" && i.raw === "Ordinary JS error"), true);

  assert.equal(translateDiagnostic("cls-shift: CLS 0.245 > 0.1").id, "cls-shift");
  assert.equal(translateDiagnostic("hydration-mismatch: Minified React error #418").id, "hydration");
});

test("live Chrome CDP detects real Cumulative Layout Shift (CLS > 0.1) and SSR hydration mismatch", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const stableHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Stable</title>
    <style>body{margin:0;background:#fff;color:#191f28;font:16px/1.5 sans-serif;padding:24px}</style></head>
    <body><main id="content"><h1>Stable Page</h1><p>Zero layout shifts and clean hydration.</p></main></body></html>`;

  const jankyHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Janky SSR</title>
    <style>body{margin:0;background:#fff;color:#191f28;font:16px/1.5 sans-serif}#content{padding:24px;height:420px;background:#f7f8fa}</style></head>
    <body>
      <div id="banner-slot"></div>
      <main id="content"><h1>Checkout</h1><p>This whole block jumps down when the late ad banner injects.</p></main>
      <script>
        console.error("Hydration failed because the server rendered HTML didn't match the client.");
        requestAnimationFrame(() => {
          setTimeout(() => {
            const slot = document.getElementById("banner-slot");
            slot.style.height = "320px";
            slot.style.background = "#e5e8eb";
            slot.textContent = "Late promo banner";
          }, 60);
        });
      </script>
    </body></html>`;

  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/janky" ? jankyHtml : stableHtml);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-cls-"));

  try {
    const clean = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/stable`,
      afterUrl: `http://127.0.0.1:${port}/stable`,
      repo: repoDir,
      outDir: join(repoDir, "clean"),
      mobile: false,
      waitMs: 120
    });
    assert.equal(clean.verdict, "PASS", JSON.stringify(clean.manifest.surfaces[0].issues));
    assert.equal(clean.manifest.surfaces[0].cls, 0);

    const broken = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/stable`,
      afterUrl: `http://127.0.0.1:${port}/janky`,
      repo: repoDir,
      outDir: join(repoDir, "broken"),
      mobile: false,
      waitMs: 260
    });
    assert.equal(broken.verdict, "FAIL");
    const surf = broken.manifest.surfaces[0];
    assert.ok(surf.cls > 0.1, `Expected real CLS > 0.1, got ${surf.cls}`);
    assert.ok(surf.issues.some((i) => i.kind === "cls-shift"), JSON.stringify(surf.issues));
    assert.ok(surf.issues.some((i) => i.kind === "hydration-mismatch"), JSON.stringify(surf.issues));
    assert.match(broken.manifest.fixPrompt.en, /CLS|aspect-ratio|min-height/i);
    assert.match(broken.manifest.fixPrompt.en, /hydration|useEffect/i);
    assert.equal(validateProofBundle(broken.manifest).valid, true);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("dead-link classifier catches placeholder hrefs while ignoring real routes and anchors", () => {
  assert.equal(classifyDeadLinkHref("#"), "hash-placeholder");
  assert.equal(classifyDeadLinkHref("  "), "empty-href");
  assert.equal(classifyDeadLinkHref(""), "empty-href");
  assert.equal(classifyDeadLinkHref("javascript:void(0)"), "javascript-void");
  assert.equal(classifyDeadLinkHref("javascript:;"), "javascript-void");
  assert.equal(classifyDeadLinkHref("JAVASCRIPT: return false;"), "javascript-void");
  assert.equal(classifyDeadLinkHref("/pricing"), null);
  assert.equal(classifyDeadLinkHref("#features"), null);
  assert.equal(classifyDeadLinkHref("https://example.com"), null);
  assert.equal(classifyDeadLinkHref(null), null);

  assert.equal(translateDiagnostic('dead-link: a#cta ("Pricing") has placeholder href="#" (hash-placeholder)').id, "dead-link");
});

test("live Chrome CDP detects visible dead placeholder links while ignoring interactive tab/widget links", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const cleanHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Clean Links</title>
    <style>body{margin:0;padding:24px;background:#fff;color:#191f28;font:16px/1.5 sans-serif}a{display:inline-flex;align-items:center;min-height:32px;padding:4px 10px;color:#1b64da}</style></head>
    <body>
      <nav>
        <a id="real-route" href="/pricing">Pricing</a>
        <a id="real-anchor" href="#features">Features</a>
        <a id="tab-widget" href="#" role="tab" aria-controls="panel-1">Tab</a>
        <a id="dl-widget" href="" download="report.html">Download</a>
      </nav>
      <section id="features"><h1>Clean Navigation</h1></section>
    </body></html>`;

  const brokenHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Dead Links</title>
    <style>body{margin:0;padding:24px;background:#fff;color:#191f28;font:16px/1.5 sans-serif}a{display:inline-flex;align-items:center;min-height:32px;padding:4px 10px;color:#1b64da}</style></head>
    <body>
      <nav>
        <a id="dead-hash" href="#">Pricing</a>
        <a id="dead-js" href="javascript:void(0)">Start Free Trial</a>
        <a id="dead-empty" href="">Docs</a>
        <a id="tab-ok" href="#" role="tab" aria-controls="panel-1">Valid Tab</a>
      </nav>
      <h1>Vibe-Coded Landing</h1>
    </body></html>`;

  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/broken" ? brokenHtml : cleanHtml);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-deadlink-"));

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
    assert.equal(clean.manifest.surfaces[0].domAudit.deadLinkCount, 0);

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
    assert.equal(surf.domAudit.deadLinkCount, 3, JSON.stringify(surf.domAudit.deadLinks));
    assert.ok(surf.domAudit.deadLinks.some((d) => d.selector.includes("dead-hash") && d.reason === "hash-placeholder"));
    assert.ok(surf.domAudit.deadLinks.some((d) => d.selector.includes("dead-js") && d.reason === "javascript-void"));
    assert.ok(surf.domAudit.deadLinks.some((d) => d.selector.includes("dead-empty") && d.reason === "empty-href"));
    assert.equal(surf.domAudit.deadLinks.some((d) => d.selector.includes("tab-ok")), false);
    assert.ok(surf.issues.some((i) => i.kind === "dead-link"));
    assert.match(broken.manifest.fixPrompt.en, /a#dead-hash/);
    assert.match(broken.manifest.fixPrompt.ko, /죽은 링크 복구/);
    assert.equal(validateProofBundle(broken.manifest).valid, true);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("normalizeExtraHeaders and normalizeCookies validate inputs and block CRLF injection", () => {
  assert.deepEqual(normalizeExtraHeaders(["Authorization: Bearer tok123", "X-Tenant: acme"]), {
    Authorization: "Bearer tok123",
    "X-Tenant": "acme"
  });
  assert.deepEqual(normalizeExtraHeaders({ "X-Api-Key": "secret" }), { "X-Api-Key": "secret" });
  assert.throws(() => normalizeExtraHeaders(["BadHeaderWithoutColon"]), /Invalid HTTP header/);
  assert.throws(() => normalizeExtraHeaders(["X-Test: val\r\nInjected: yes"]), /CR\/LF/);
  assert.throws(() => normalizeExtraHeaders({ "Bad Name": "val" }), /Invalid HTTP header name/);

  assert.deepEqual(normalizeCookies(["session=abc=123", { name: "theme", value: "dark", secure: true }]), [
    { name: "session", value: "abc=123" },
    { name: "theme", value: "dark", secure: true }
  ]);
  assert.throws(() => normalizeCookies(["noequals"]), /Invalid cookie/);
  assert.throws(() => normalizeCookies(["bad;name=1"]), /Invalid cookie name/);
  assert.throws(() => normalizeCookies(["session=ok\nEvil: 1"]), /CR\/LF/);
});

test("live Chrome CDP injects extraHeaders and cookies for authenticated routes while redacting all secret values from artifacts", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const secretToken = "super-secret-bearer-token-999";
  const secretCookie = "secret-session-cookie-777";

  const server = createServer((req, res) => {
    const auth = req.headers.authorization || "";
    const cookie = req.headers.cookie || "";
    const authed = auth === `Bearer ${secretToken}` && cookie.includes(`session_id=${secretCookie}`);
    if (!authed) {
      res.writeHead(401, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><body><h1>Unauthorized</h1></body></html>");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    if (req.url === "/settings") {
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Settings</title>
        <style>body{margin:0;padding:24px;background:#fff;color:#191f28;font:16px/1.5 sans-serif}</style></head>
        <body><main><h1>Account Settings</h1><p>Authenticated settings dashboard.</p></main></body></html>`);
      return;
    }
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Dashboard</title>
      <style>body{margin:0;padding:24px;background:#fff;color:#191f28;font:16px/1.5 sans-serif}a{display:inline-flex;align-items:center;min-height:32px;padding:4px 10px;color:#1b64da}</style></head>
      <body><nav><a href="/settings">Settings</a></nav><main><h1>Authenticated Dashboard</h1><p>Welcome back.</p></main></body></html>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-auth-"));

  try {
    // 1) Without auth -> fails with HTTP 401
    const unauth = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/`,
      afterUrl: `http://127.0.0.1:${port}/`,
      repo: repoDir,
      outDir: join(repoDir, "unauth"),
      mobile: false,
      waitMs: 50
    });
    assert.equal(unauth.verdict, "FAIL");

    // 2) With CDP extraHeaders + cookies -> passes compare & redacts secret values from ALL written files
    const authedCmp = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/`,
      afterUrl: `http://127.0.0.1:${port}/`,
      repo: repoDir,
      outDir: join(repoDir, "authed-cmp"),
      mobile: false,
      waitMs: 50,
      extraHeaders: [`Authorization: Bearer ${secretToken}`],
      cookies: [`session_id=${secretCookie}`]
    });
    assert.equal(authedCmp.verdict, "PASS", JSON.stringify(authedCmp.manifest.surfaces[0].issues));
    assert.deepEqual(authedCmp.manifest.captureOptions.extraHeaderNames, ["Authorization"]);
    assert.deepEqual(authedCmp.manifest.captureOptions.cookieNames, ["session_id"]);
    assert.equal(validateProofBundle(authedCmp.manifest).valid, true);

    for (const filePath of [authedCmp.comparePath, authedCmp.reportPath, authedCmp.prPath, authedCmp.evidencePath]) {
      const content = await readFile(filePath, "utf8");
      assert.equal(content.includes(secretToken), false, `Secret header leaked into ${filePath}`);
      assert.equal(content.includes(secretCookie), false, `Secret cookie leaked into ${filePath}`);
    }

    // 3) Authenticated site audit with auto-discovery sees behind-login /settings route and redacts secrets
    const authedAudit = await runSiteAudit({
      afterUrl: `http://127.0.0.1:${port}/`,
      discover: true,
      maxRoutes: 4,
      repo: repoDir,
      outDir: join(repoDir, "authed-audit"),
      mobile: false,
      waitMs: 50,
      extraHeaders: { Authorization: `Bearer ${secretToken}` },
      cookies: [`session_id=${secretCookie}`]
    });
    assert.equal(authedAudit.verdict, "PASS", JSON.stringify(authedAudit.manifest.routes));
    assert.equal(authedAudit.healthScore, 100);
    assert.deepEqual(authedAudit.manifest.routes.map((r) => r.route), ["/", "/settings"]);
    assert.deepEqual(authedAudit.manifest.captureOptions.extraHeaderNames, ["Authorization"]);
    assert.deepEqual(authedAudit.manifest.captureOptions.cookieNames, ["session_id"]);

    for (const filePath of [authedAudit.auditPath, authedAudit.scorecardPath, authedAudit.prPath]) {
      const content = await readFile(filePath, "utf8");
      assert.equal(content.includes(secretToken), false, `Secret header leaked into ${filePath}`);
      assert.equal(content.includes(secretCookie), false, `Secret cookie leaked into ${filePath}`);
    }
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("postPrComment upserts existing <!-- proofrun-pr-comment --> in-place and respects sticky: false", async () => {
  const compareMd = buildPrCommentMarkdown({
    verdict: "PASS",
    beforeLabel: "https://prod.example.com",
    afterLabel: "https://pr-48.example.com",
    surfaces: [{ id: "desktop", labelEn: "Desktop", ok: true, diffPercent: 0, overflowPx: 0, issues: [] }]
  }, { lang: "en" });
  assert.match(compareMd, /^<!-- proofrun-pr-comment -->/);

  const calls = [];
  let existingComments = [{ id: 901, body: "unrelated comment" }, { id: 902, body: "<!-- proofrun-pr-comment -->\nold body" }];
  const fakeGh = async (args) => {
    calls.push(args);
    if (args[0] === "repo" && args[1] === "view") return { stdout: "solve-for-x-labs/proofrun\n" };
    if (args[0] === "api" && args[1] === "repos/solve-for-x-labs/proofrun/issues/48/comments") {
      return { stdout: JSON.stringify(existingComments) };
    }
    if (args[0] === "api" && args[1] === "-X" && args[2] === "PATCH") {
      assert.equal(args[3], "repos/solve-for-x-labs/proofrun/issues/comments/902");
      return { stdout: JSON.stringify({ html_url: "https://github.com/solve-for-x-labs/proofrun/pull/48#issuecomment-902" }) };
    }
    if (args[0] === "pr" && args[1] === "comment") {
      return { stdout: "https://github.com/solve-for-x-labs/proofrun/pull/48#issuecomment-903\n" };
    }
    throw new Error(`Unexpected gh args: ${args.join(" ")}`);
  };

  // 1) Sticky upsert updates comment 902 via PATCH without calling `gh pr comment`
  const updatedRes = await postPrComment({ pr: 48, markdown: compareMd, runGh: fakeGh });
  assert.equal(updatedRes.posted, true);
  assert.equal(updatedRes.updated, true);
  assert.equal(updatedRes.commentId, 902);
  assert.equal(calls.some((a) => a[0] === "pr" && a[1] === "comment"), false);

  // 2) When no sticky comment exists, falls back to `gh pr comment`
  existingComments = [{ id: 901, body: "unrelated comment" }];
  const createdRes = await postPrComment({ pr: 48, markdown: compareMd, runGh: fakeGh });
  assert.equal(createdRes.posted, true);
  assert.equal(createdRes.updated, false);

  // 3) sticky: false bypasses lookup and posts a new comment directly
  calls.length = 0;
  existingComments = [{ id: 902, body: "<!-- proofrun-pr-comment -->\nold body" }];
  const noStickyRes = await postPrComment({ pr: 48, markdown: compareMd, sticky: false, runGh: fakeGh });
  assert.equal(noStickyRes.updated, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "pr");
});

test("postPrComment renders monitor and portfolio manifests cleanly even with attach: true and omitted markdown", async () => {
  const postedBodies = [];
  const fakeGh = async (args) => {
    if (args[0] === "pr" && args[1] === "comment") {
      const idx = args.indexOf("--body");
      postedBodies.push(args[idx + 1]);
      return { stdout: "https://github.com/org/repo/pull/50#issuecomment-1\n", stderr: "" };
    }
    throw new Error(`Unexpected gh args: ${args.join(" ")}`);
  };

  const monitorLedger = {
    kind: "proofrun-monitor-ledger",
    target: "https://prod.example.com",
    branding: { brand: "Soluni" },
    sla: { totalRuns: 4, passRuns: 4, failRuns: 0, slaPercent: 100, meanHealthScore: 98, consecutiveFailures: 0, latestVerdict: "PASS", transition: "STEADY_PASS" },
    latest: { checkedAt: "2026-12-24T15:00:00.000Z", verdict: "PASS", healthScore: 98, grade: "A" },
    recentEntries: [{ checkedAt: "2026-12-24T15:00:00.000Z", verdict: "PASS", healthScore: 98, grade: "A" }]
  };
  await postPrComment({ pr: 50, manifest: monitorLedger, attach: true, sticky: false, lang: "en", runGh: fakeGh });
  assert.match(postedBodies[0], /<!-- proofrun-pr-comment -->/);
  assert.match(postedBodies[0], /Soluni Production SLA Monitor/);
  assert.match(postedBodies[0], /100%/);

  const portfolioReport = {
    kind: "proofrun-portfolio-rollup",
    brand: "Soluni",
    title: "Soluni Q4 Portfolio",
    verdict: "PASS",
    averageScore: 95,
    overallGrade: "A",
    projectCount: 1,
    passCount: 1,
    failCount: 0,
    passRate: 100,
    verifiedReceiptsCount: 1,
    invalidReceiptsCount: 0,
    projects: [
      { client: "Acme", target: "https://acme.example.com", verdict: "PASS", healthScore: 95, grade: "A", surfaceCount: 2, totalIssues: 0, receiptStatus: "VERIFIED" }
    ]
  };
  await postPrComment({ pr: 50, manifest: portfolioReport, attach: false, sticky: false, lang: "en", runGh: fakeGh });
  assert.match(postedBodies[1], /Soluni Q4 Portfolio/);
  assert.match(postedBodies[1], /Acme/);
});

test("normalizeViewportSurfaces parses custom breakpoint matrices and rejects out-of-bounds dimensions", () => {
  const defaultTwo = normalizeViewportSurfaces(null, { mobile: true });
  assert.deepEqual(defaultTwo.map((s) => s.id), ["desktop", "mobile"]);

  const desktopOnly = normalizeViewportSurfaces(null, { mobile: false });
  assert.deepEqual(desktopOnly.map((s) => s.id), ["desktop"]);

  const matrix = normalizeViewportSurfaces("mobile:375x812,tablet:768x1024,1440x900");
  assert.deepEqual(matrix.map((s) => [s.id, s.viewport.width, s.viewport.height]), [
    ["mobile", 375, 812],
    ["tablet", 768, 1024],
    ["1440x900", 1440, 900]
  ]);

  assert.throws(() => normalizeViewportSurfaces("100x800"), /width/i);
  assert.throws(() => normalizeViewportSurfaces("bad-spec"), /Invalid viewport/i);
});

test("storageState hydrates cookies and localStorage origins while redacting secrets from artifacts", async () => {
  const { loadStorageState } = await import("../bin/compare.mjs");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-storage-state-"));
  try {
    const stateFile = join(dir, "auth.json");
    await writeFile(stateFile, JSON.stringify({
      cookies: [
        { name: "sb_session", value: "SECRET_COOKIE_TOKEN_123", domain: "app.local", path: "/" }
      ],
      origins: [
        {
          origin: "https://app.local",
          localStorage: [
            { name: "supabase.auth.token", value: "SECRET_LS_JWT_456" }
          ]
        }
      ]
    }), "utf8");

    const loaded = await loadStorageState(stateFile, { repo: dir });
    assert.equal(loaded.cookies.length, 1);
    assert.equal(loaded.origins.length, 1);
    assert.equal(loaded.redactedSummary.cookieCount, 1);
    assert.equal(loaded.redactedSummary.originCount, 1);

    const addedCookies = [];
    const initScripts = [];
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          async addCookies(cookies) { addedCookies.push(...cookies); },
          async addInitScript(script) { initScripts.push(String(script)); },
          async newPage() {
            return {
              on() {},
              async goto() { return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "Authed App"; },
              url() { return "https://app.local/dashboard"; },
              async evaluate() { return { broken: 0, overflow: 0, clippedElements: [], occludedCtas: [] }; },
              async screenshot({ path }) {
                const png = makeUiPng(24, 16, [25, 118, 210], [240, 245, 255]);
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

    const cmp = await runVisualCompare({
      beforeUrl: "https://app.local/dashboard",
      afterUrl: "https://app.local/dashboard",
      storageState: stateFile,
      repo: dir,
      outDir: join(dir, "out"),
      mobile: false,
      launcher: fakeLauncher
    });
    assert.equal(cmp.verdict, "PASS");
    assert.ok(addedCookies.some((c) => c.name === "sb_session" && c.value === "SECRET_COOKIE_TOKEN_123"));
    assert.ok(initScripts.some((s) => s.includes("supabase.auth.token") && s.includes("localStorage")));
    const rawCompareJson = await readFile(cmp.comparePath, "utf8");
    assert.doesNotMatch(rawCompareJson, /SECRET_COOKIE_TOKEN_123/);
    assert.doesNotMatch(rawCompareJson, /SECRET_LS_JWT_456/);
    assert.equal(cmp.manifest.auth?.storageState, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("live Chrome CDP --check-keyboard detects Tab focus traps and emits keyboard-trap issue", async (t) => {
  const browserPath = await findSystemBrowser();
  if (!browserPath) {
    t.skip("No Chrome/Chromium available for live CDP keyboard test");
    return;
  }
  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    if (req.url === "/clean") {
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Clean Keyboard</title></head><body><main><h1>Clean</h1><button type="button" class="seg-btn">Slider</button><button type="button" class="seg-btn">Side</button><button type="button" class="seg-btn">Diff</button><a href="/next">Next</a></main></body></html>`);
      return;
    }
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Trap Keyboard</title></head><body><main><h1>Trap</h1><button id="trap-btn">Stuck</button><button id="unreachable-btn">Unreachable</button></main><script>document.getElementById('trap-btn').addEventListener('keydown', (e) => { if (e.key === 'Tab') e.preventDefault(); });</script></body></html>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const dir = await mkdtemp(join(tmpdir(), "proofrun-keyboard-"));
  try {
    // 1. Consecutive sibling buttons sharing identical class name without IDs must NOT false-positive as focus-stuck
    const cleanCmp = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/clean`,
      repo: dir,
      outDir: join(dir, "out-clean"),
      mobile: false,
      checkKeyboard: true,
      lang: "en"
    });
    const cleanDesktop = cleanCmp.manifest.surfaces.find((s) => s.id === "desktop");
    assert.equal(cleanDesktop?.domAudit?.keyboardTrapCount ?? 0, 0, "sibling buttons sharing class name must not trigger focus-stuck");
    assert.ok(!cleanDesktop?.issues?.some((i) => i.kind === "keyboard-trap"), "clean sibling buttons must have zero keyboard-trap issues");

    // 2. Real Tab keydown preventDefault() trap must still be caught
    const cmp = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/trap`,
      repo: dir,
      outDir: join(dir, "out"),
      mobile: false,
      checkKeyboard: true,
      lang: "en"
    });
    assert.equal(cmp.verdict, "FAIL");
    const desktop = cmp.manifest.surfaces.find((s) => s.id === "desktop");
    assert.ok((desktop?.domAudit?.keyboardTrapCount ?? 0) >= 1, "expected keyboardTrapCount >= 1");
    assert.ok(desktop?.issues?.some((i) => i.kind === "keyboard-trap"), "expected keyboard-trap issue");
    const { validateProofBundle } = await import("../bin/sdk.mjs");
    assert.equal(validateProofBundle(cmp.manifest).valid, true);
    const { buildFixPrompt } = await import("../bin/fix-prompt.mjs");
    const fp = buildFixPrompt(cmp.manifest, { lang: "en", targetTool: "cursor" });
    assert.match(fp.prompt, /focus|Tab|trap-btn/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
});

test("isBenignNetworkNoise and captureSurface filter ERR_BLOCKED_BY_CLIENT and third-party tracker noise without hiding real failures", async () => {
  const { isBenignNetworkNoise } = await import("../bin/compare.mjs");
  assert.equal(isBenignNetworkNoise({ pageUrl: "https://app.example.com/", requestUrl: "https://www.google-analytics.com/g/collect", errorText: "net::ERR_BLOCKED_BY_CLIENT" }), true);
  assert.equal(isBenignNetworkNoise({ pageUrl: "https://app.example.com/", requestUrl: "https://www.googletagmanager.com/gtag/js?id=G-1", errorText: "net::ERR_ABORTED" }), true);
  assert.equal(isBenignNetworkNoise({ pageUrl: "https://app.example.com/", requestUrl: "https://app.example.com/api/orders", errorText: "net::ERR_ABORTED" }), false);
  assert.equal(isBenignNetworkNoise({ pageUrl: "https://app.example.com/", requestUrl: "https://api.example.com/v1/user", errorText: "net::ERR_CONNECTION_REFUSED" }), false);

  const dir = await mkdtemp(join(tmpdir(), "proofrun-tracker-noise-"));
  try {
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
              async title() { return "Demo"; },
              async goto() {
                for (const fn of listeners.get("requestfailed") ?? []) {
                  fn({ url: () => "https://www.google-analytics.com/g/collect", failure: () => ({ errorText: "net::ERR_BLOCKED_BY_CLIENT" }) });
                  fn({ url: () => "https://www.googletagmanager.com/gtag/js?id=G-123", failure: () => ({ errorText: "net::ERR_ABORTED" }) });
                  fn({ url: () => "https://app.example.com/api/checkout", failure: () => ({ errorText: "net::ERR_FAILED" }) });
                }
                for (const fn of listeners.get("console") ?? []) {
                  fn({ type: () => "error", text: () => "Failed to load resource: net::ERR_BLOCKED_BY_CLIENT" });
                }
                return { status: () => 200, headers: () => ({ "content-type": "text/html" }) };
              },
              async waitForLoadState() {},
              async waitForTimeout() {},
              async evaluate() {
                return { title: "Demo", lang: "en", overflowX: 0, scrollWidth: 1280, innerWidth: 1280, consoleErrors: [], pageErrors: [], failedRequests: [], emptyControls: [], brokenImages: [], leakedTokens: [], occludedElements: [], textLength: 4, hasH1: true, h1Count: 1, headingOrderIssues: [], landmarkIssues: [], unlabeledInputs: [], focusableCount: 0, links: [], forms: [] };
              },
              async screenshot({ path }) {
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

    const cmp = await runVisualCompare({
      beforeUrl: "https://app.example.com/",
      afterUrl: "https://app.example.com/",
      repo: dir,
      outDir: join(dir, "out"),
      mobile: false,
      launcher
    });
    const desktop = cmp.manifest.surfaces.find((s) => s.id === "desktop");
    assert.deepEqual(desktop?.consoleErrors ?? [], []);
    assert.deepEqual(desktop?.networkFailures ?? [], [
      { url: "https://app.example.com/api/checkout", error: "net::ERR_FAILED" }
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("runVisualCompare passes strictSecurityProbes to classifyInsecureForms on HTTP URLs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-strict-form-compare-"));
  try {
    const png = encodePngRgba(24, 16, Buffer.alloc(24 * 16 * 4, 255));
    const launcher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            url() { return "http://127.0.0.1:3000/"; },
            async title() { return "Demo"; },
            async goto() { return { status: () => 200, headers: () => ({ "content-type": "text/html" }) }; },
            async waitForLoadState() {},
            async waitForTimeout() {},
            async evaluate() {
              return {
                title: "Demo",
                lang: "en",
                overflowX: 0,
                scrollWidth: 1280,
                innerWidth: 1280,
                consoleErrors: [],
                pageErrors: [],
                failedRequests: [],
                emptyControls: [],
                brokenImages: [],
                leakedTokens: [],
                occludedElements: [],
                textLength: 4,
                hasH1: true,
                h1Count: 1,
                headingOrderIssues: [],
                landmarkIssues: [],
                unlabeledInputs: [],
                focusableCount: 0,
                links: [],
                insecureFormCandidates: [{ selector: "form#pay", action: "http://legacy.example.com/pay", hasSensitiveField: true }]
              };
            },
            async screenshot({ path }) {
              await writeFile(path, png);
              return png;
            }
          }),
          async close() {}
        }),
        async close() {}
      })
    });

    const cmp = await runVisualCompare({
      beforeUrl: "http://127.0.0.1:3000/",
      afterUrl: "http://127.0.0.1:3000/",
      repo: dir,
      outDir: join(dir, "out"),
      mobile: false,
      strictSecurityProbes: true,
      launcher
    });
    const desktop = cmp.manifest.surfaces.find((s) => s.id === "desktop");
    assert.equal(desktop?.domAudit?.insecureForms?.length, 1);
    assert.equal(desktop?.domAudit?.insecureForms?.[0]?.reason, "insecure-http-form-action");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
