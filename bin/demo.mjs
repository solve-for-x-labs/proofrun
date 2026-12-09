import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { analyzePngPixels, encodePngRgba } from "./png-pixel.mjs";
import { generateShareableReport } from "./report.mjs";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const json = (value) => JSON.stringify(value, null, 2) + "\n";

function paintRect(rgba, width, height, x0, y0, w, h, [r, g, b, a = 255]) {
  const xEnd = Math.min(width, x0 + w);
  const yEnd = Math.min(height, y0 + h);
  for (let y = Math.max(0, y0); y < yEnd; y += 1) {
    for (let x = Math.max(0, x0); x < xEnd; x += 1) {
      const idx = (y * width + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = a;
    }
  }
}

function paintBorder(rgba, width, height, x0, y0, w, h, color) {
  paintRect(rgba, width, height, x0, y0, w, 1, color);
  paintRect(rgba, width, height, x0, y0 + h - 1, w, 1, color);
  paintRect(rgba, width, height, x0, y0, 1, h, color);
  paintRect(rgba, width, height, x0 + w - 1, y0, 1, h, color);
}

function makeSampleDesktopPng() {
  const w = 640;
  const h = 400;
  const rgba = Buffer.alloc(w * h * 4);
  // Crisp white web app surface
  paintRect(rgba, w, h, 0, 0, w, h, [255, 255, 255]);
  // Minimal browser/app header with 1px hairline
  paintRect(rgba, w, h, 0, 0, w, 52, [255, 255, 255]);
  paintRect(rgba, w, h, 0, 52, w, 1, [232, 236, 241]);
  // Brand mark + nav items + CTA button
  paintRect(rgba, w, h, 36, 20, 76, 12, [25, 31, 40]);
  paintRect(rgba, w, h, 148, 22, 42, 8, [139, 149, 161]);
  paintRect(rgba, w, h, 206, 22, 42, 8, [139, 149, 161]);
  paintRect(rgba, w, h, 264, 22, 42, 8, [139, 149, 161]);
  paintRect(rgba, w, h, 520, 13, 84, 26, [49, 130, 246]);
  paintRect(rgba, w, h, 540, 22, 44, 7, [255, 255, 255]);
  // Hero block (clean white with soft product card on right)
  paintRect(rgba, w, h, 36, 86, 220, 22, [25, 31, 40]);
  paintRect(rgba, w, h, 36, 118, 180, 18, [25, 31, 40]);
  paintRect(rgba, w, h, 36, 150, 250, 10, [107, 118, 132]);
  paintRect(rgba, w, h, 36, 168, 210, 10, [107, 118, 132]);
  paintRect(rgba, w, h, 36, 198, 112, 34, [49, 130, 246]);
  paintRect(rgba, w, h, 56, 211, 72, 8, [255, 255, 255]);
  paintRect(rgba, w, h, 158, 198, 96, 34, [242, 244, 246]);
  paintRect(rgba, w, h, 178, 211, 56, 8, [78, 89, 104]);
  // Right visual preview card
  paintRect(rgba, w, h, 336, 82, 268, 156, [247, 248, 250]);
  paintBorder(rgba, w, h, 336, 82, 268, 156, [229, 232, 235]);
  paintRect(rgba, w, h, 356, 104, 84, 10, [0, 168, 107]);
  paintRect(rgba, w, h, 356, 126, 196, 14, [25, 31, 40]);
  // Simple bar chart inside preview card
  paintRect(rgba, w, h, 356, 196, 36, 24, [219, 234, 254]);
  paintRect(rgba, w, h, 404, 178, 36, 42, [147, 197, 253]);
  paintRect(rgba, w, h, 452, 160, 36, 60, [49, 130, 246]);
  paintRect(rgba, w, h, 500, 170, 36, 50, [96, 165, 250]);
  paintRect(rgba, w, h, 548, 152, 36, 68, [27, 100, 218]);
  // Bottom 3 clean feature cards
  for (let i = 0; i < 3; i += 1) {
    const cx = 36 + i * 194;
    paintRect(rgba, w, h, cx, 266, 180, 100, [247, 248, 250]);
    paintBorder(rgba, w, h, cx, 266, 180, 100, [229, 232, 235]);
    paintRect(rgba, w, h, cx + 18, 286, 28, 28, i === 0 ? [232, 243, 255] : i === 1 ? [230, 247, 239] : [242, 244, 246]);
    paintRect(rgba, w, h, cx + 18, 326, 98, 10, [25, 31, 40]);
    paintRect(rgba, w, h, cx + 18, 344, 136, 8, [139, 149, 161]);
  }
  return encodePngRgba(w, h, rgba);
}

function makeSampleMobilePng() {
  const w = 320;
  const h = 520;
  const rgba = Buffer.alloc(w * h * 4);
  paintRect(rgba, w, h, 0, 0, w, h, [255, 255, 255]);
  // Mobile top bar
  paintRect(rgba, w, h, 0, 0, w, 52, [255, 255, 255]);
  paintRect(rgba, w, h, 0, 52, w, 1, [232, 236, 241]);
  paintRect(rgba, w, h, 24, 20, 74, 12, [25, 31, 40]);
  paintRect(rgba, w, h, 272, 18, 24, 3, [78, 89, 104]);
  paintRect(rgba, w, h, 272, 25, 24, 3, [78, 89, 104]);
  paintRect(rgba, w, h, 272, 32, 24, 3, [78, 89, 104]);
  // Mobile hero copy
  paintRect(rgba, w, h, 24, 78, 210, 20, [25, 31, 40]);
  paintRect(rgba, w, h, 24, 106, 165, 20, [25, 31, 40]);
  paintRect(rgba, w, h, 24, 140, 260, 10, [107, 118, 132]);
  paintRect(rgba, w, h, 24, 158, 220, 10, [107, 118, 132]);
  // Full-width primary button
  paintRect(rgba, w, h, 24, 188, 272, 42, [49, 130, 246]);
  paintRect(rgba, w, h, 118, 205, 84, 8, [255, 255, 255]);
  // Stacked mobile cards
  paintRect(rgba, w, h, 24, 252, 272, 112, [247, 248, 250]);
  paintBorder(rgba, w, h, 24, 252, 272, 112, [229, 232, 235]);
  paintRect(rgba, w, h, 42, 272, 76, 10, [0, 168, 107]);
  paintRect(rgba, w, h, 42, 294, 188, 14, [25, 31, 40]);
  paintRect(rgba, w, h, 42, 320, 220, 10, [139, 149, 161]);
  paintRect(rgba, w, h, 42, 338, 160, 10, [139, 149, 161]);

  paintRect(rgba, w, h, 24, 380, 272, 112, [247, 248, 250]);
  paintBorder(rgba, w, h, 24, 380, 272, 112, [229, 232, 235]);
  paintRect(rgba, w, h, 42, 400, 88, 10, [49, 130, 246]);
  paintRect(rgba, w, h, 42, 422, 174, 14, [25, 31, 40]);
  paintRect(rgba, w, h, 42, 448, 210, 10, [139, 149, 161]);
  return encodePngRgba(w, h, rgba);
}

export async function runDemo({ outDir = "proofrun-demo", lang = "ko" } = {}) {
  const absOut = resolve(outDir);
  const screensDir = join(absOut, "screens");
  await mkdir(screensDir, { recursive: true });

  const desktopPng = makeSampleDesktopPng();
  const mobilePng = makeSampleMobilePng();
  await writeFile(join(screensDir, "01-desktop-sample.png"), desktopPng);
  await writeFile(join(screensDir, "02-mobile-sample.png"), mobilePng);

  const desktopPixels = analyzePngPixels(desktopPng);
  const mobilePixels = analyzePngPixels(mobilePng);

  const evidenceBody = {
    schemaVersion: "0.2",
    kind: "proofrun-demo-sample",
    demoSample: true,
    name: lang === "en" ? "Checkout Landing · Sample" : "결제 랜딩 화면 · 샘플",
    status: "PASSED",
    fingerprint: {
      repo: null,
      gitHead: null,
      uncommittedDiffSha256: null,
      capturedAt: new Date().toISOString()
    },
    runtime: {
      adapter: "proofrun-demo-generator",
      browser: "none (zero-dependency showcase)",
      video: null
    },
    steps: [
      {
        id: "desktop-landing",
        label: lang === "en" ? "Desktop" : "데스크톱",
        action: "demo-capture",
        status: "PASSED",
        url: "https://example.local/",
        title: "Sample Landing Page",
        screenshot: "screens/01-desktop-sample.png",
        screenshotSha256: sha(desktopPng),
        capture: "verified-real",
        pixelCheck: desktopPixels,
        durationMs: 142,
        brokenImages: 0
      },
      {
        id: "mobile-checkout",
        label: lang === "en" ? "Mobile" : "모바일",
        action: "demo-capture",
        status: "PASSED",
        url: "https://example.local/mobile",
        title: "Sample Mobile View",
        screenshot: "screens/02-mobile-sample.png",
        screenshotSha256: sha(mobilePng),
        capture: "verified-real",
        pixelCheck: mobilePixels,
        durationMs: 98,
        brokenImages: 0
      }
    ],
    console: [],
    networkFailures: [],
    visualEvidence: {
      screenshots: ["screens/01-desktop-sample.png", "screens/02-mobile-sample.png"],
      video: null,
      replayMode: "demo-sample"
    },
    limitations: [
      "DEMO_SAMPLE: Generated offline to preview the shareable ProofRun report format without installing a browser.",
      "Run `proofrun check <https://your-site>` for real Chromium captures of your own site."
    ]
  };

  const manifest = { ...evidenceBody, artifactSha256: sha(json(evidenceBody)) };
  const evidencePath = join(absOut, "evidence.json");
  await writeFile(evidencePath, json(manifest), "utf8");

  const report = await generateShareableReport(evidencePath, {
    outDir: absOut,
    lang,
    embedImages: true
  });

  return {
    manifest,
    evidencePath,
    reportPath: report.htmlPath,
    summaryPath: report.summaryPath,
    verdict: report.verdict
  };
}
