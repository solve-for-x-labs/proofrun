import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectDefectAnnotations, renderAnnotatedDefectPng } from "../bin/annotate.mjs";
import { runSiteAudit } from "../bin/audit.mjs";
import { findSystemBrowser } from "../bin/cdp.mjs";
import { decodePng, encodePngRgba } from "../bin/png-pixel.mjs";
import { validateProofBundle } from "../bin/sdk.mjs";

test("collectDefectAnnotations prioritizes blocker -> major -> minor, deduplicates, and caps at maxAnnotations", () => {
  const annotations = collectDefectAnnotations({
    smallTargets: [{ selector: "button.tiny", width: 14, height: 14, rect: { x: 10, y: 10, width: 14, height: 14 } }],
    lowContrastElements: [{ selector: "p.muted", contrastRatio: 2.1, requiredRatio: 4.5, rect: { x: 20, y: 40, width: 120, height: 20 } }],
    occludedCtas: [
      { selector: "button#pay", text: "Pay Now", occludedBy: "div.banner", rect: { x: 50, y: 80, width: 140, height: 44 } },
      { selector: "button#pay", text: "Pay Now", occludedBy: "div.banner", rect: { x: 50, y: 80, width: 140, height: 44 } }
    ],
    brokenCopyElements: [{ selector: "span.price", token: "NaN", rect: { x: 50, y: 20, width: 80, height: 24 } }]
  });

  assert.equal(annotations.length, 4);
  assert.deepEqual(
    annotations.map((a) => [a.index, a.severity, a.kind, a.selector]),
    [
      [1, "blocker", "cta-occluded", "button#pay"],
      [2, "blocker", "broken-copy", "span.price"],
      [3, "major", "low-contrast", "p.muted"],
      [4, "minor", "small-target", "button.tiny"]
    ]
  );
});

test("renderAnnotatedDefectPng paints severity boxes and #N pin badges and handles 2x Retina scaling", () => {
  const w = 200;
  const h = 200;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 255;
    rgba[i + 1] = 255;
    rgba[i + 2] = 255;
    rgba[i + 3] = 255;
  }
  const basePng = encodePngRgba(w, h, rgba);
  const annotations = [
    {
      index: 1,
      kind: "cta-occluded",
      severity: "blocker",
      selector: "button#pay",
      labelKo: "가려진 버튼",
      labelEn: "Blocked button",
      rect: { x: 20, y: 30, width: 40, height: 20 }
    }
  ];

  // Viewport 100x100 on 200x200 PNG -> 2x scale -> box at x=40..120, y=60..100
  const rendered = renderAnnotatedDefectPng(basePng, annotations, { viewport: { width: 100, height: 100 } });
  assert.equal(rendered.annotationCount, 1);
  assert.equal(rendered.width, 200);
  assert.equal(rendered.height, 200);

  const out = decodePng(rendered.pngBuffer);
  // Top border of scaled box at (50, 60) should be solid red (#dc2626)
  const borderIdx = (60 * 200 + 50) * 4;
  assert.equal(out.rgba[borderIdx], 220);
  assert.equal(out.rgba[borderIdx + 1], 38);
  assert.equal(out.rgba[borderIdx + 2], 38);

  // Far away pixel (195, 195) should remain pure white
  const cornerIdx = (195 * 200 + 195) * 4;
  assert.equal(out.rgba[cornerIdx], 255);
  assert.equal(out.rgba[cornerIdx + 1], 255);
  assert.equal(out.rgba[cornerIdx + 2], 255);
});

test("live Chrome CDP runSiteAudit writes annotated defect PNGs and populates surface.annotations", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const brokenHtml = `<!doctype html>
    <html lang="en"><head>
      <meta charset="utf-8">
      <title>Checkout Demo</title>
      <style>
        body { font-family: system-ui, sans-serif; margin: 0; padding: 32px; background: #fff; color: #111827; }
        .price { font-size: 24px; font-weight: 700; margin: 16px 0; }
        .muted { color: #d1d5db; font-size: 14px; }
        #payNow { padding: 14px 28px; background: #1d4ed8; color: #fff; border: 0; border-radius: 8px; font-size: 16px; }
        .cookie-banner { position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(15,23,42,0.4); z-index: 999; }
      </style>
    </head><body>
      <h1>Checkout</h1>
      <div class="price">Total: $NaN</div>
      <p class="muted">VAT excluded</p>
      <button id="payNow">Pay Now</button>
      <div class="cookie-banner"></div>
    </body></html>`;

  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(brokenHtml);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-annotate-"));
  const outDir = join(repoDir, "audit");

  try {
    const res = await runSiteAudit({
      afterUrl: `http://127.0.0.1:${port}/`,
      routes: ["/"],
      repo: repoDir,
      outDir,
      mobile: false,
      waitMs: 50
    });
    assert.equal(res.verdict, "FAIL");
    const surf = res.manifest.routes[0].surfaces[0];
    assert.ok(Array.isArray(surf.annotations) && surf.annotations.length >= 2, JSON.stringify(surf.annotations));
    assert.equal(surf.annotations[0].index, 1);
    assert.equal(surf.annotations[0].severity, "blocker");
    assert.ok(typeof surf.annotatedScreenshot === "string" && surf.annotatedScreenshot.endsWith("-annotated.png"));
    await access(join(outDir, surf.annotatedScreenshot));
    const pngBytes = await readFile(join(outDir, surf.annotatedScreenshot));
    const decoded = decodePng(pngBytes);
    assert.ok(decoded.width > 0 && decoded.height > 0);
    assert.equal(validateProofBundle(res.manifest).valid, true);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("collectDefectAnnotations pins insecureForms with blocker severity and classifyInsecureForms preserves rect", async () => {
  const { classifyInsecureForms } = await import("../bin/compare.mjs");
  const forms = classifyInsecureForms({
    pageUrl: "https://app.example.com/login",
    forms: [{
      selector: "form#login",
      action: "http://api.example.com/auth",
      hasSensitiveField: true,
      rect: { x: 40, y: 120, width: 320, height: 180 }
    }]
  });
  assert.equal(forms.length, 1);
  assert.deepEqual(forms[0].rect, { x: 40, y: 120, width: 320, height: 180 });

  const pins = collectDefectAnnotations({
    insecureForms: forms,
    clippedElements: [],
    occludedCtas: []
  });
  assert.equal(pins.length, 1);
  assert.equal(pins[0].kind, "insecure-form");
  assert.equal(pins[0].severity, "blocker");
  assert.equal(pins[0].selector, "form#login");
});
