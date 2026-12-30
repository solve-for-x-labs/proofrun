#!/usr/bin/env node
/**
 * Zero-dependency Chrome Web Store promotional tile generator (440x280 Small Promo + 1400x560 Marquee).
 * Renders crisp editorial PNG graphics via ProofRun's built-in Chrome CDP launcher.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBrowserLauncher } from "../bin/cdp.mjs";
import { decodePng } from "../bin/png-pixel.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const ASSETS_DIR = join(ROOT, "docs", "assets");

function promoHtml({ width, height, marquee = false }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: linear-gradient(135deg, #0b1120 0%, #111c36 55%, #064e3b 100%);
    color: #f8fafc;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: ${marquee ? "48px 72px" : "24px 26px"};
    position: relative;
  }
  .glow {
    position: absolute;
    right: ${marquee ? "120px" : "-24px"};
    top: ${marquee ? "-80px" : "-30px"};
    width: ${marquee ? "520px" : "220px"};
    height: ${marquee ? "520px" : "220px"};
    border-radius: 50%;
    background: radial-gradient(circle, rgba(16,185,129,0.28) 0%, rgba(16,185,129,0) 70%);
  }
  .left {
    position: relative;
    z-index: 2;
    max-width: ${marquee ? "760px" : "255px"};
    display: flex;
    flex-direction: column;
    gap: ${marquee ? "18px" : "10px"};
  }
  .badge-row {
    display: inline-flex;
    align-items: center;
    gap: ${marquee ? "10px" : "7px"};
  }
  .shield {
    width: ${marquee ? "46px" : "28px"};
    height: ${marquee ? "46px" : "28px"};
    border-radius: ${marquee ? "12px" : "8px"};
    background: #0f172a;
    border: 2px solid #10b981;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .brand {
    font-size: ${marquee ? "30px" : "17px"};
    font-weight: 800;
    letter-spacing: -0.02em;
  }
  .ver {
    font-size: ${marquee ? "15px" : "10.5px"};
    font-weight: 800;
    color: #34d399;
    background: rgba(16,185,129,0.18);
    border: 1px solid rgba(52,211,153,0.4);
    padding: ${marquee ? "4px 12px" : "2px 7px"};
    border-radius: 999px;
  }
  h1 {
    font-size: ${marquee ? "54px" : "24px"};
    line-height: 1.12;
    font-weight: 800;
    letter-spacing: -0.03em;
  }
  h1 span { color: #34d399; }
  p {
    font-size: ${marquee ? "21px" : "12px"};
    line-height: 1.45;
    color: #cbd5e1;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: ${marquee ? "10px" : "5px"};
    margin-top: ${marquee ? "6px" : "2px"};
  }
  .chip {
    font-size: ${marquee ? "15px" : "10px"};
    font-weight: 700;
    padding: ${marquee ? "6px 14px" : "3px 8px"};
    border-radius: 999px;
    background: rgba(255,255,255,0.08);
    border: 1px solid rgba(255,255,255,0.16);
    color: #e2e8f0;
  }
  .card {
    position: relative;
    z-index: 2;
    width: ${marquee ? "430px" : "130px"};
    background: rgba(15,23,42,0.88);
    border: 1px solid rgba(148,163,184,0.28);
    border-radius: ${marquee ? "22px" : "14px"};
    padding: ${marquee ? "28px" : "14px 10px"};
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: ${marquee ? "18px" : "8px"};
    box-shadow: 0 18px 40px rgba(0,0,0,0.4);
  }
  .pins {
    display: flex;
    gap: ${marquee ? "10px" : "5px"};
    flex-wrap: wrap;
    justify-content: center;
  }
  .pin {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: ${marquee ? "14px" : "9.5px"};
    font-weight: 800;
    padding: ${marquee ? "5px 12px" : "2px 6px"};
    border-radius: 999px;
    color: #ffffff;
  }
  .p1 { background: #dc2626; }
  .p2 { background: #d97706; }
  .p3 { background: #047857; }
</style>
</head>
<body>
  <div class="glow"></div>
  <div class="left">
    <div class="badge-row">
      <div class="shield">
        <svg width="${marquee ? 26 : 16}" height="${marquee ? 26 : 16}" viewBox="0 0 24 24" fill="none">
          <path d="M5 12.5 10 17.5 19 8" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <span class="brand">ProofRun</span>
      <span class="ver">100% Local · MIT</span>
    </div>
    <h1>1-Click <span>QA &amp; Security</span><br>for Any Live Tab</h1>
    <p>${marquee
      ? "Numbered defect pins, no-code Vibe Flow recording, opt-in Supabase RLS checks, Playwright export & copy-paste AI fix prompts."
      : "Defect pins, no-code flow replay, Supabase RLS checks & AI fix prompts."}</p>
    <div class="chips">
      <span class="chip">#1–#N Pins</span>
      <span class="chip">Supabase RLS</span>
      <span class="chip">Vibe Flows</span>
      ${marquee ? '<span class="chip">Playwright Export</span><span class="chip">SHA-256 Receipt</span>' : ""}
    </div>
  </div>
  <div class="card">
    <svg width="${marquee ? 180 : 88}" height="${marquee ? 180 : 88}" viewBox="0 0 120 120">
      <circle cx="60" cy="60" r="48" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="11"/>
      <circle cx="60" cy="60" r="48" fill="none" stroke="#10b981" stroke-width="11" stroke-linecap="round" stroke-dasharray="301.59" stroke-dashoffset="0" transform="rotate(-90 60 60)"/>
      <text x="60" y="66" text-anchor="middle" fill="#ffffff" font-size="32" font-weight="800">100</text>
      <text x="60" y="84" text-anchor="middle" fill="#34d399" font-size="11" font-weight="800">GRADE A</text>
    </svg>
    <div class="pins">
      <span class="pin p1">#1 RLS</span>
      <span class="pin p2">#2 WCAG</span>
      <span class="pin p3">✓ PASS</span>
    </div>
  </div>
</body>
</html>`;
}

export async function generateCwsPromoTiles(outDir = ASSETS_DIR) {
  await mkdir(outDir, { recursive: true });
  const resolved = await resolveBrowserLauncher();
  const chromium = await resolved.launcher();
  const browser = await chromium.launch({ headless: true });

  const specs = [
    { filename: "cws-promo-440x280.png", width: 440, height: 280, marquee: false },
    { filename: "cws-marquee-1400x560.png", width: 1400, height: 560, marquee: true }
  ];
  const outputs = [];
  try {
    for (const s of specs) {
      const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height } });
      const page = await ctx.newPage();
      await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(promoHtml(s))}`);
      await page.waitForTimeout(150);
      const outPath = join(outDir, s.filename);
      await page.screenshot({ path: outPath, fullPage: false });
      await ctx.close();
      const bytes = await readFile(outPath);
      const decoded = decodePng(bytes);
      if (decoded.width !== s.width || decoded.height !== s.height) {
        throw new Error(`Expected ${s.width}x${s.height}, got ${decoded.width}x${decoded.height}`);
      }
      outputs.push({ path: outPath, width: decoded.width, height: decoded.height, bytes: bytes.length });
    }
  } finally {
    await browser.close();
  }
  return outputs;
}

function framedScreenshotHtml({ badge, title, subtitle, imageDataUri }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1280px;
    height: 800px;
    overflow: hidden;
    background: linear-gradient(135deg, #0b1120 0%, #111c36 60%, #064e3b 100%);
    color: #f8fafc;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    padding: 34px 44px 30px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .hdr {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
  }
  .hdr-left { display: flex; flex-direction: column; gap: 6px; }
  .pill {
    display: inline-flex;
    align-items: center;
    width: fit-content;
    font-size: 13px;
    font-weight: 800;
    letter-spacing: 0.03em;
    color: #34d399;
    background: rgba(16, 185, 129, 0.18);
    border: 1px solid rgba(52, 211, 153, 0.42);
    padding: 4px 12px;
    border-radius: 999px;
  }
  h1 { font-size: 28px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.2; }
  .sub { font-size: 15px; color: #cbd5e1; }
  .brand-tag {
    font-size: 14px;
    font-weight: 700;
    color: #e2e8f0;
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.16);
    padding: 8px 14px;
    border-radius: 10px;
    white-space: nowrap;
  }
  .frame {
    flex: 1 1 auto;
    min-height: 0;
    background: #ffffff;
    border-radius: 16px;
    border: 1px solid rgba(148, 163, 184, 0.35);
    box-shadow: 0 22px 48px rgba(0, 0, 0, 0.45);
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 10px;
  }
  .frame img {
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    object-fit: contain;
    border-radius: 8px;
  }
</style>
</head>
<body>
  <header class="hdr">
    <div class="hdr-left">
      <span class="pill">${badge}</span>
      <h1>${title}</h1>
      <p class="sub">${subtitle}</p>
    </div>
    <div class="brand-tag">ProofRun · 100% Local · MIT</div>
  </header>
  <div class="frame">
    <img src="${imageDataUri}" alt="${title}">
  </div>
</body>
</html>`;
}

export async function generateCwsScreenshots(outDir = ASSETS_DIR) {
  await mkdir(outDir, { recursive: true });
  const resolved = await resolveBrowserLauncher();
  const chromium = await resolved.launcher();
  const browser = await chromium.launch({ headless: true });

  const shots = [
    {
      source: join(ASSETS_DIR, "ship-gate-report.png"),
      filename: "cws-shot-ship-gate-1280x800.png",
      badge: "PRE-LAUNCH SHIP GATE",
      title: "1-Command SHIP_READY / DO_NOT_SHIP Verdict",
      subtitle: "Visual & Mobile · WCAG & CWV · Security · Broken Links & robots.txt · Social OG Cards + Unified AI Fix Prompt"
    },
    {
      source: join(ASSETS_DIR, "audit-scorecard.png"),
      filename: "cws-shot-scorecard-1280x800.png",
      badge: "0–100 SITE HEALTH SCORECARD",
      title: "Multi-Route Health Score & Copy-Paste AI Fix Prompts",
      subtitle: "Catches occluded CTAs, leaked $NaN copy, WCAG contrast gaps & open Supabase RLS with $0 LLM token cost"
    },
    {
      source: join(ASSETS_DIR, "studio-slider.png"),
      filename: "cws-shot-studio-1280x800.png",
      badge: "LOCAL & WEB DIFF STUDIO",
      title: "Before / After Visual Diff Slider & SHA-256 Sign-Off",
      subtitle: "YIQ anti-aliasing filter, 16x16 diff region clustering & tamper-evident PDF client certificates"
    }
  ];

  const outputs = [];
  try {
    for (const s of shots) {
      const srcBytes = await readFile(s.source);
      const imageDataUri = `data:image/png;base64,${srcBytes.toString("base64")}`;
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(`data:text/html;charset=utf-8,${encodeURIComponent(framedScreenshotHtml({ ...s, imageDataUri }))}`);
      await page.waitForTimeout(150);
      const outPath = join(outDir, s.filename);
      await page.screenshot({ path: outPath, fullPage: false });
      await ctx.close();
      const bytes = await readFile(outPath);
      const decoded = decodePng(bytes);
      if (decoded.width !== 1280 || decoded.height !== 800) {
        throw new Error(`Expected 1280x800 for ${s.filename}, got ${decoded.width}x${decoded.height}`);
      }
      outputs.push({ path: outPath, width: decoded.width, height: decoded.height, bytes: bytes.length });
    }
  } finally {
    await browser.close();
  }
  return outputs;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const results = [
    ...(await generateCwsPromoTiles()),
    ...(await generateCwsScreenshots())
  ];
  for (const r of results) {
    process.stdout.write(`Generated ${r.path} (${r.width}x${r.height}, ${r.bytes} bytes)\n`);
  }
}
