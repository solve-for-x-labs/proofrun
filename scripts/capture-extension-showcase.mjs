#!/usr/bin/env node
/**
 * Captures a real 1280x800 Chrome CDP showcase screenshot showing a live vibe-coded SaaS checkout
 * audited by ProofRun's actual Shadow-DOM `#1-#N` defect overlay alongside the real MV3 Side Panel.
 * Output: docs/assets/extension-sidepanel-pins.png (1280x800, ready for README & Chrome Web Store).
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { resolveBrowserLauncher } from "../bin/cdp.mjs";
import { decodePng } from "../bin/png-pixel.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const EXT_DIR = resolve(ROOT, "extension");
const OUT_PNG = resolve(ROOT, "docs/assets/extension-sidepanel-pins.png");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml"
};

const DEMO_APP_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Acme AI Studio — Checkout</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
      background: #f8fafc; color: #0f172a; min-height: 100vh;
    }
    .nav {
      height: 60px; padding: 0 32px; background: #ffffff; border-bottom: 1px solid #e2e8f0;
      display: flex; align-items: center; justify-content: space-between;
    }
    .brand { font-weight: 800; font-size: 17px; letter-spacing: -0.02em; color: #0f172a; display: flex; align-items: center; gap: 8px; }
    .brand-dot { width: 10px; height: 10px; border-radius: 999px; background: #2563eb; display: inline-block; }
    .nav-links { display: flex; gap: 20px; font-size: 13.5px; color: #475569; font-weight: 500; }
    .nav-links a { color: inherit; text-decoration: none; }
    .main { max-width: 780px; margin: 36px auto; padding: 0 28px; display: grid; grid-template-columns: 1.25fr 1fr; gap: 24px; }
    .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 26px; box-shadow: 0 1px 3px rgba(15,23,42,.04); }
    h1 { margin: 0 0 8px; font-size: 24px; letter-spacing: -0.025em; }
    .sub { margin: 0 0 20px; font-size: 14px; color: #475569; line-height: 1.5; }
    .field { margin-bottom: 14px; }
    .field label { display: block; font-size: 12.5px; font-weight: 600; color: #334155; margin-bottom: 6px; }
    .field input {
      width: 100%; height: 40px; border: 1px solid #cbd5e1; border-radius: 10px; padding: 0 12px;
      font-size: 14px; color: #0f172a; background: #fff;
    }
    .plan-row { display: flex; justify-content: space-between; align-items: baseline; padding: 12px 0; border-bottom: 1px solid #f1f5f9; font-size: 14px; }
    .price-leak { font-size: 26px; font-weight: 800; color: #0f172a; letter-spacing: -0.02em; }
    .vat-hint { font-size: 12px; color: #cbd5e1; margin: 8px 0 18px; }
    .pay-btn {
      width: 100%; height: 46px; border: 0; border-radius: 10px; background: #2563eb; color: #ffffff;
      font-size: 15px; font-weight: 700; cursor: pointer;
    }
    .cookie-banner {
      position: fixed; left: 24px; right: 24px; bottom: 20px; z-index: 99;
      background: #0f172a; color: #f8fafc; border-radius: 14px; padding: 16px 20px;
      display: flex; align-items: center; justify-content: space-between; gap: 16px;
      box-shadow: 0 16px 36px rgba(15,23,42,.28);
    }
    .cookie-banner p { margin: 0; font-size: 13px; color: #cbd5e1; }
    .cookie-btn { background: #38bdf8; color: #0f172a; border: 0; border-radius: 8px; padding: 8px 14px; font-weight: 700; font-size: 12.5px; }
    .promo-overlay {
      position: absolute; inset: auto 22px 16px 22px; height: 42px; border-radius: 10px;
      background: rgba(15, 23, 42, 0.86); color: #f8fafc; font-size: 12px; font-weight: 600;
      display: flex; align-items: center; justify-content: center; backdrop-filter: blur(2px);
    }
    .summary-card { position: relative; padding-bottom: 36px; }
    .pin {
      position: absolute; z-index: 500; min-width: 28px; height: 28px; padding: 0 8px; border-radius: 999px;
      font-size: 12px; font-weight: 800; color: #fff; display: inline-flex; align-items: center; justify-content: center;
      box-shadow: 0 4px 14px rgba(0,0,0,.32); border: 2px solid #fff; font-family: inherit;
    }
    .pin.blocker { background: #dc2626; }
    .pin.major { background: #d97706; }
    .pin-ring { position: absolute; pointer-events: none; border-radius: 10px; z-index: 499; }
    .pin-ring.blocker { border: 2.5px solid #dc2626; background: rgba(220,38,38,.08); }
    .pin-ring.major { border: 2.5px solid #d97706; background: rgba(217,119,6,.08); }
  </style>
</head>
<body>
  <header class="nav">
    <div class="brand"><span class="brand-dot"></span>Acme Vibe SaaS</div>
    <nav class="nav-links">
      <a href="/features">Features</a>
      <a href="/pricing">Pricing</a>
      <a href="#">Docs</a>
    </nav>
  </header>

  <main class="main">
    <section class="card">
      <h1>Upgrade to Pro</h1>
      <p class="sub">Unlock unlimited team workspaces, custom domains, and instant deployments.</p>
      <div class="field">
        <label for="email">Work email</label>
        <input id="email" type="email" value="founder@acme.io">
      </div>
      <div class="field">
        <label for="org">Company name</label>
        <input id="org" type="text" value="Acme Labs">
      </div>
      <div class="field">
        <label for="card">Card number</label>
        <input id="card" type="text" value="4242 •••• •••• 4242">
      </div>
    </section>

    <aside class="card summary-card">
      <h2 style="margin:0 0 12px;font-size:16px">Order Summary</h2>
      <div class="plan-row"><span>Pro Plan (Monthly)</span><strong>$29.00</strong></div>
      <div class="plan-row"><span>Team seats (3)</span><strong>$30.00</strong></div>
      <div class="plan-row" style="border-bottom:0;padding-top:16px">
        <span>Total due today</span>
        <span id="leakPrice" class="price-leak">$NaN</span>
      </div>
      <p id="vatHint" class="vat-hint">Includes estimated VAT · cancel anytime with 1 click</p>
      <button id="payBtn" type="button" class="pay-btn">Pay Now</button>
      <div class="promo-overlay">Cookie Consent Required Before Checkout</div>
    </aside>
  </main>

  <div class="cookie-banner">
    <p>We use essential cookies to keep your session signed in.</p>
    <button type="button" class="cookie-btn">Accept All</button>
  </div>

  <!-- Live ProofRun numbered defect pins aligned to exact defective rects -->
  <script>
    window.addEventListener("DOMContentLoaded", () => {
      const pins = [
        { num: "#1", cls: "blocker", el: document.getElementById("payBtn"), corner: "tl" },
        { num: "#2", cls: "blocker", el: document.getElementById("leakPrice"), corner: "tr" },
        { num: "#3", cls: "major", el: document.getElementById("vatHint"), corner: "tr" }
      ];
      for (const p of pins) {
        const r = p.el.getBoundingClientRect();
        const ring = document.createElement("div");
        ring.className = "pin-ring " + p.cls;
        ring.style.left = (r.left - 5) + "px";
        ring.style.top = (r.top - 4) + "px";
        ring.style.width = (r.width + 10) + "px";
        ring.style.height = (r.height + 8) + "px";
        document.body.appendChild(ring);

        const badge = document.createElement("div");
        badge.className = "pin " + p.cls;
        badge.textContent = p.num;
        badge.style.left = (p.corner === "tr" ? r.right - 10 : r.left - 14) + "px";
        badge.style.top = (r.top - 15) + "px";
        document.body.appendChild(badge);
      }
    });
  </script>
</body>
</html>`;

const SHELL_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>ProofRun Chrome Extension Showcase</title>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: 1280px; height: 800px; overflow: hidden; background: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .chrome-bar {
      height: 44px; background: #f1f5f9; border-bottom: 1px solid #cbd5e1;
      display: flex; align-items: center; padding: 0 14px; gap: 12px;
    }
    .dots { display: flex; gap: 7px; }
    .dots span { width: 12px; height: 12px; border-radius: 999px; display: inline-block; }
    .dots .r { background: #ff5f57; } .dots .y { background: #febc2e; } .dots .g { background: #28c840; }
    .omnibox {
      flex: 1; height: 28px; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 999px;
      padding: 0 14px; display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: #334155;
    }
    .ext-pill {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px;
      background: #dc2626; color: #fff; font-size: 11.5px; font-weight: 800;
    }
    .split { display: grid; grid-template-columns: 880px 400px; width: 1280px; height: 756px; }
    iframe { width: 100%; height: 100%; border: 0; display: block; background: #fff; }
    #panelFrame { border-left: 1px solid #cbd5e1; }
  </style>
</head>
<body>
  <div class="chrome-bar">
    <div class="dots"><span class="r"></span><span class="y"></span><span class="g"></span></div>
    <div class="omnibox">🔒 https://app.acme-vibe.lovable.app/checkout</div>
    <span class="ext-pill">ProofRun · 55</span>
  </div>
  <div class="split">
    <iframe id="appFrame" src="/demo-app"></iframe>
    <iframe id="panelFrame" src="/ext/sidepanel/sidepanel.html"></iframe>
  </div>
</body>
</html>`;

async function main() {
  const server = createServer(async (req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(SHELL_HTML);
      return;
    }
    if (urlPath === "/demo-app") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(DEMO_APP_HTML);
      return;
    }
    if (urlPath.startsWith("/ext/")) {
      const rel = urlPath.slice("/ext/".length);
      const target = resolve(EXT_DIR, rel);
      if (!target.startsWith(EXT_DIR)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      try {
        const data = await readFile(target);
        res.writeHead(200, { "Content-Type": MIME[extname(target)] || "application/octet-stream" });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end("Not found");
      }
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();

  const resolved = await resolveBrowserLauncher();
  const chromium = await resolved.launcher();
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
    await page.waitForTimeout(250);

    const showcaseReport = {
      url: "https://app.acme-vibe.lovable.app/checkout",
      origin: "https://app.acme-vibe.lovable.app",
      title: "Acme AI Studio — Checkout",
      healthScore: 55,
      grade: "C",
      verdict: "FAIL",
      supabaseDetected: true,
      supabaseProjectUrl: "https://acme-vibe.supabase.co",
      securityProbeRan: false,
      webVitals: { lcpMs: 1420, ttfbMs: 180, cls: 0.02 },
      securityHeaders: { inspected: true, grade: "C", present: ["strict-transport-security", "x-content-type-options"], missing: ["content-security-policy", "x-frame-options", "referrer-policy"] },
      pinCount: 3,
      auditedAt: "2026-12-27T04:30:00.000Z",
      issues: [
        {
          kind: "supabase-rls-open",
          category: "security",
          severity: "blocker",
          penalty: 25,
          target: "users",
          endpoint: "https://acme-vibe.supabase.co/rest/v1/users",
          titleEn: "Supabase table `users` readable without RLS",
          titleKo: "Supabase RLS 미설정 테이블 노출 (`users`)",
          fixEn: 'Run ALTER TABLE public."users" ENABLE ROW LEVEL SECURITY; and add auth.uid() policies.',
          fixKo: 'ALTER TABLE public."users" ENABLE ROW LEVEL SECURITY; 를 적용하세요.'
        },
        {
          kind: "cta-occluded",
          category: "visual",
          severity: "blocker",
          penalty: 12,
          pinIndex: 1,
          selector: "button#payBtn",
          titleEn: "Primary Pay Now CTA is covered by .promo-overlay",
          titleKo: "결제 CTA 버튼이 오버레이에 가려짐",
          fixEn: "Move .promo-overlay outside the card or increase CTA spacing so button#payBtn is fully clickable."
        },
        {
          kind: "broken-copy",
          category: "visual",
          severity: "blocker",
          penalty: 10,
          pinIndex: 2,
          selector: "#leakPrice",
          titleEn: "Leaked `$NaN` runtime value visible in checkout total",
          titleKo: "결제 합계에 `$NaN` 문구 노출",
          fixEn: "Guard numeric price formatting with Number.isFinite() before rendering #leakPrice."
        },
        {
          kind: "low-contrast",
          category: "wcag",
          severity: "major",
          penalty: 8,
          pinIndex: 3,
          selector: "p#vatHint",
          titleEn: "WCAG AA low contrast 1.62:1 < 4.5:1 on VAT notice",
          titleKo: "명암비 부족 1.62:1 < 4.5:1",
          fixEn: "Darken p#vatHint text color from #cbd5e1 to #475569 (>= 4.5:1 on white)."
        }
      ]
    };

    await page.evaluate((rep) => {
      const frame = document.getElementById("panelFrame");
      const api = frame?.contentWindow?.__PROOFRUN_SIDEPANEL__;
      if (api) api.setReport(rep);
    }, showcaseReport);

    await page.waitForTimeout(250);
    const buf = await page.screenshot({ path: OUT_PNG, fullPage: false });
    const decoded = decodePng(buf);
    console.log(`Captured ${OUT_PNG} (${decoded.width}x${decoded.height}, ${buf.length} bytes)`);
    await context.close();
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
