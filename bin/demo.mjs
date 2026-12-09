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

function makeSampleDesktopPng() {
  const w = 320;
  const h = 200;
  const rgba = Buffer.alloc(w * h * 4);
  // Soft light canvas
  paintRect(rgba, w, h, 0, 0, w, h, [244, 247, 252]);
  // Top nav bar
  paintRect(rgba, w, h, 0, 0, w, 34, [16, 32, 56]);
  paintRect(rgba, w, h, 14, 11, 56, 12, [108, 182, 255]);
  paintRect(rgba, w, h, 248, 9, 58, 16, [24, 152, 108]);
  // Hero banner card
  paintRect(rgba, w, h, 16, 48, 288, 66, [255, 255, 255]);
  paintRect(rgba, w, h, 28, 60, 140, 14, [16, 32, 56]);
  paintRect(rgba, w, h, 28, 82, 190, 8, [120, 140, 166]);
  paintRect(rgba, w, h, 236, 68, 56, 26, [15, 98, 254]);
  // 3 metric cards
  paintRect(rgba, w, h, 16, 126, 88, 56, [230, 247, 239]);
  paintRect(rgba, w, h, 116, 126, 88, 56, [235, 242, 255]);
  paintRect(rgba, w, h, 216, 126, 88, 56, [255, 246, 224]);
  paintRect(rgba, w, h, 26, 140, 44, 12, [13, 104, 71]);
  paintRect(rgba, w, h, 126, 140, 44, 12, [15, 98, 254]);
  paintRect(rgba, w, h, 226, 140, 44, 12, [143, 91, 0]);
  return encodePngRgba(w, h, rgba);
}

function makeSampleMobilePng() {
  const w = 180;
  const h = 280;
  const rgba = Buffer.alloc(w * h * 4);
  paintRect(rgba, w, h, 0, 0, w, h, [246, 248, 251]);
  paintRect(rgba, w, h, 0, 0, w, 36, [16, 32, 56]);
  paintRect(rgba, w, h, 14, 12, 60, 12, [108, 182, 255]);
  paintRect(rgba, w, h, 14, 50, 152, 84, [255, 255, 255]);
  paintRect(rgba, w, h, 24, 62, 102, 14, [16, 32, 56]);
  paintRect(rgba, w, h, 24, 86, 132, 8, [130, 148, 172]);
  paintRect(rgba, w, h, 24, 104, 90, 20, [24, 152, 108]);
  paintRect(rgba, w, h, 14, 148, 152, 52, [230, 247, 239]);
  paintRect(rgba, w, h, 14, 212, 152, 52, [235, 242, 255]);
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
    name: lang === "en" ? "ProofRun Interactive Demo (Sample UI)" : "ProofRun 체험 샘플 보고서 (비개발자 공유용)",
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
        label: lang === "en" ? "Desktop Home Screen (1280×800 sample)" : "데스크톱 첫 화면 (샘플 캡처)",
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
        label: lang === "en" ? "Mobile View (390×844 sample)" : "모바일 화면 (샘플 캡처)",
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
