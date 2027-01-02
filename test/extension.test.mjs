import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBrowserLauncher } from "../bin/cdp.mjs";
import { decodePng } from "../bin/png-pixel.mjs";
import { verifySignOffReceipt } from "../bin/receipt.mjs";
import { validateProofRunFlow } from "../bin/flow.mjs";
import { buildExtensionZip } from "../scripts/build-extension.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const EXT_DIR = join(ROOT, "extension");

function makeSyntheticJwt(payloadObj) {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
  const s = Buffer.from("synthetic-extension-test-sig").toString("base64url");
  return [h, p, s].join(".");
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8"
};

test("Chrome Extension manifest.json, icons, and MV3 CSP/permission rules are strictly compliant", async () => {
  const manifest = JSON.parse(await readFile(join(EXT_DIR, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.name.length > 0 && manifest.name.length <= 75);
  assert.ok(manifest.description.length > 0 && manifest.description.length <= 132);
  assert.ok(manifest.action && typeof manifest.action === "object");
  assert.equal(manifest.action.default_popup, undefined, "Must omit default_popup so action.onClicked opens sidePanel");
  assert.equal(manifest.side_panel?.default_path, "sidepanel/sidepanel.html");
  assert.equal(manifest.background?.service_worker, "background/service-worker.js");
  assert.equal(manifest.background?.type, "module");

  // Zero scary install-time warnings: no <all_urls> in host_permissions, no tabs permission
  assert.deepEqual([...manifest.permissions].sort(), ["activeTab", "scripting", "sidePanel", "storage"]);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.optional_host_permissions, ["http://*/*", "https://*/*"]);

  // Every declared icon exists and has exact pixel dimensions
  for (const [sizeStr, relPath] of Object.entries(manifest.icons)) {
    const expected = Number(sizeStr);
    const pngBytes = await readFile(join(EXT_DIR, relPath));
    const decoded = decodePng(pngBytes);
    assert.equal(decoded.width, expected, `${relPath} width must be ${expected}`);
    assert.equal(decoded.height, expected, `${relPath} height must be ${expected}`);
  }

  // Strict MV3 CSP: zero inline <script> and zero inline on*= handlers in HTML
  const sidepanelHtml = await readFile(join(EXT_DIR, "sidepanel", "sidepanel.html"), "utf8");
  const scriptTags = [...sidepanelHtml.matchAll(/<script\b([^>]*)>/gi)];
  assert.ok(scriptTags.length >= 2);
  for (const m of scriptTags) {
    assert.ok(/\bsrc\s*=/.test(m[1]), `Found inline <script> tag violating MV3 CSP: ${m[0]}`);
  }
  assert.equal(/\bon(?:click|change|input|submit|load|keydown)\s*=/i.test(sidepanelHtml), false, "Inline event handlers violate MV3 CSP");

  // Service worker checks: no openPanelOnActionIconClick typo, async/await without .then() chains
  const swCode = await readFile(join(EXT_DIR, "background", "service-worker.js"), "utf8");
  assert.equal(swCode.includes("openPanelOnActionIconClick"), false);
  assert.ok(swCode.includes("chrome.sidePanel.open"));
  assert.ok(swCode.includes("return true;"));
});

test("live Chrome CDP verifies audit-overlay.js passive audit, secret masking, and Shadow-DOM #1-#N pins", async () => {
  const overlaySrc = await readFile(join(EXT_DIR, "content", "audit-overlay.js"), "utf8");
  const syntheticStripeKey = ["sk", "live", "AbCdEfGhIjKlMnOpQrStUvWxYz1234"].join("_");
  const anonJwt = makeSyntheticJwt({ iss: "supabase", ref: "extdemo", role: "anon" });

  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Vite + React</title>
</head>
<body style="margin:0;padding:32px;background:#ffffff;color:#111111;font-family:sans-serif">
  <main>
    <h1>Demo Vibe App</h1>
    <p id="price">$NaN per month</p>
    <p id="faint" style="color:#d4d4d4;background:#ffffff">Barely readable helper text</p>
    <a id="deadLink" href="#">Broken CTA link</a>
    <button id="tinyBtn" type="button" style="width:14px;height:14px;padding:0;border:1px solid #000"></button>
    <form action="/signup" method="post">
      <label for="extEmail">Email</label>
      <input id="extEmail" name="email" type="email">
    </form>
  </main>
  <main><p>Duplicate landmark</p></main>
  <script>
    window.__DEMO_STRIPE__ = "${syntheticStripeKey}";
    window.__DEMO_SB_URL__ = "https://extdemo.supabase.co";
    window.__DEMO_SB_KEY__ = "${anonJwt}";
  </script>
</body>
</html>`);
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;

  const resolved = await resolveBrowserLauncher();
  const chromium = await resolved.launcher();
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

    await page.goto(url, { waitUntil: "networkidle" });
    await page.evaluate((code) => {
      const s = document.createElement("script");
      s.textContent = code;
      document.head.appendChild(s);
    }, overlaySrc);

    const report = await page.evaluate(async () => globalThis.__PROOFRUN_AUDIT__.runPassiveAudit({ showPins: true }));
    assert.equal(report.verdict, "FAIL");
    assert.ok(report.healthScore < 60, `Expected low health score, got ${report.healthScore}`);
    assert.equal(report.supabaseDetected, true);
    assert.equal(report.supabaseProjectUrl, "https://extdemo.supabase.co");
    assert.equal(report.hasSupabaseAnonKey, true);

    const kinds = new Set(report.issues.map((i) => i.kind));
    assert.ok(kinds.has("leaked-secret"));
    assert.ok(kinds.has("broken-copy"));
    assert.ok(kinds.has("low-contrast"));
    assert.ok(kinds.has("dead-link"));
    assert.ok(kinds.has("small-target"));
    assert.ok(kinds.has("unlabeled-control"));
    assert.ok(kinds.has("template-title"));
    assert.ok(kinds.has("missing-html-lang"));
    assert.ok(kinds.has("missing-main-landmark"));
    assert.ok(kinds.has("form-missing-autocomplete"));
    assert.ok(report.webVitals && typeof report.webVitals.ttfbMs === "number", JSON.stringify(report.webVitals));
    assert.ok(typeof report.webVitals.cls === "number", JSON.stringify(report.webVitals));

    // Fail-closed: raw secret and raw anon JWT must NEVER appear in the returned report
    const serialized = JSON.stringify(report);
    assert.equal(serialized.includes(syntheticStripeKey), false, "Raw Stripe key leaked into report");
    assert.equal(serialized.includes(anonJwt), false, "Raw Supabase anon JWT leaked into report");

    // Verify Shadow DOM #1-#N pins rendered & interactive highlight/toggle/clear work cleanly
    const pinCheck = await page.evaluate(async () => {
      const host = document.getElementById("proofrun-ext-overlay-host");
      const pins = host?.shadowRoot?.querySelectorAll("button.pin") || [];
      const highlighted = globalThis.__PROOFRUN_AUDIT__.highlightPin(1);
      await new Promise((r) => setTimeout(r, 240));
      const rings = host?.shadowRoot?.querySelectorAll(".ring.pulse")?.length || 0;
      const hiddenState = globalThis.__PROOFRUN_AUDIT__.setPinsVisible(false);
      const isHiddenClass = host?.shadowRoot?.getElementById("pr-layer")?.classList.contains("hidden") || false;
      globalThis.__PROOFRUN_AUDIT__.clearPins();
      const hostAfterClear = document.getElementById("proofrun-ext-overlay-host");
      return { pinCount: pins.length, highlighted, rings, hiddenState, isHiddenClass, cleared: !hostAfterClear };
    });

    assert.ok(pinCheck.pinCount >= 4, `Expected >= 4 shadow pins, got ${pinCheck.pinCount}`);
    assert.equal(pinCheck.highlighted, true);
    assert.equal(pinCheck.rings, 1);
    assert.equal(pinCheck.hiddenState, false);
    assert.equal(pinCheck.isHiddenClass, true);
    assert.equal(pinCheck.cleared, true);
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
});

test("live Chrome CDP verifies sidepanel.html UI, keyboard tabs, RLS SQL prompt, PBP v1 SHA-256 receipt parity, and 1200x630 QA Card PNG", async () => {
  const server = createServer(async (req, res) => {
    const cleanPath = (req.url || "/").split("?")[0].replace(/^\/+/, "");
    const target = resolve(EXT_DIR, cleanPath);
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
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const panelUrl = `http://127.0.0.1:${port}/sidepanel/sidepanel.html`;

  const resolved = await resolveBrowserLauncher();
  const chromium = await resolved.launcher();
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 380, height: 760 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

    await page.goto(panelUrl, { waitUntil: "networkidle" });

    const sampleReport = {
      url: "https://vibe-saas.example.com/checkout",
      origin: "https://vibe-saas.example.com",
      title: "Checkout",
      healthScore: 55,
      grade: "C",
      verdict: "FAIL",
      supabaseDetected: true,
      supabaseProjectUrl: "https://vibe-saas.supabase.co",
      webVitals: { lcpMs: 1420, ttfbMs: 120, cls: 0.02 },
      securityHeaders: { inspected: true, grade: "C", present: ["strict-transport-security", "x-content-type-options"], missing: ["content-security-policy", "x-frame-options", "referrer-policy"] },
      launchReadiness: { inspected: true, hasRobotsTxt: true, blocksAllCrawlers: true, hasSitemapDirective: false, hasLlmsTxt: true },
      linkProbeSummary: { checkedCount: 5, brokenCount: 1 },
      socialPreview: {
        title: "Vibe SaaS Checkout",
        description: "Fast one-page billing.",
        image: "/og-checkout.png",
        resolvedImage: null,
        twitterCard: null,
        siteName: "Vibe SaaS",
        canonical: "https://vibe-saas.example.com/checkout",
        host: "vibe-saas.example.com",
        imageStatus: "relative",
        ready: false
      },
      pinCount: 1,
      auditedAt: "2026-12-26T16:00:00.000Z",
      issues: [
        {
          kind: "supabase-rls-open",
          category: "security",
          severity: "blocker",
          penalty: 25,
          target: "users",
          endpoint: "https://vibe-saas.supabase.co/rest/v1/users",
          titleKo: "Supabase RLS 미설정 테이블 노출 (`users`)",
          titleEn: "Supabase table `users` readable without RLS",
          fixKo: 'ALTER TABLE public."users" ENABLE ROW LEVEL SECURITY; 를 적용하세요.',
          fixEn: 'Run ALTER TABLE public."users" ENABLE ROW LEVEL SECURITY; and add owner policies.'
        },
        {
          kind: "low-contrast",
          category: "wcag",
          severity: "major",
          penalty: 8,
          pinIndex: 1,
          selector: "button.pay-btn",
          titleKo: "명암비 부족 2.10:1 < 4.5:1 (button.pay-btn)",
          titleEn: "Low contrast 2.10:1 < 4.5:1 (button.pay-btn)",
          fixKo: "버튼 명암비를 4.5:1 이상으로 높이세요.",
          fixEn: "Increase button contrast to >= 4.5:1."
        }
      ]
    };

    const result = await page.evaluate(async (rep) => {
      globalThis.__PROOFRUN_SIDEPANEL__.setReport(rep);
      const sbVisible = !document.getElementById("supabaseBanner").hidden;
      const vitalsVisible = !document.getElementById("vitalsRow").hidden;
      const lcpText = document.getElementById("lcpChip").textContent;
      const ttfbText = document.getElementById("ttfbChip").textContent;
      const clsText = document.getElementById("clsChip").textContent;
      const headersChip = document.getElementById("headersChip");
      const headersText = headersChip && !headersChip.hidden ? headersChip.textContent : "";
      const robotsChip = document.getElementById("robotsChip");
      const robotsText = robotsChip && !robotsChip.hidden ? robotsChip.textContent : "";
      const llmsChip = document.getElementById("llmsChip");
      const llmsText = llmsChip && !llmsChip.hidden ? llmsChip.textContent : "";
      const linksChip = document.getElementById("linksChip");
      const linksText = linksChip && !linksChip.hidden ? linksChip.textContent : "";
      const socialCard = document.getElementById("socialPreviewCard");
      const socialVisible = Boolean(socialCard && !socialCard.hidden);
      const socialOpen = Boolean(socialCard && socialCard.open);
      const socialText = socialCard ? socialCard.innerText : "";
      document.getElementById("social-tab-kakao")?.click();
      const socialKakaoPlatform = socialCard?.querySelector(".social-mock")?.dataset.platform || "";
      const hasCopyOgTagsBtn = Boolean(document.getElementById("copyOgTagsBtn"));
      const totalCards = document.querySelectorAll(".finding-card").length;

      // Filter to Security tab via click
      document.getElementById("tab-security").click();
      const securityCards = document.querySelectorAll(".finding-card").length;
      const securitySelected = document.getElementById("tab-security").getAttribute("aria-selected");

      // Toggle language and verify both English and Korean headings work cleanly
      const firstHeading = document.querySelector('[data-i18n="aiFixTitle"]').textContent;
      document.getElementById("langBtn").click();
      const secondHeading = document.querySelector('[data-i18n="aiFixTitle"]').textContent;
      const headings = [firstHeading, secondHeading];
      const koHeading = headings.find((h) => h.includes("프롬프트")) || "";
      const enHeading = headings.find((h) => h.includes("Prompt")) || "";

      // Verify Focus tab & Pick & Fix Element UI + prompt builder
      const focusTabExists = Boolean(document.getElementById("tab-focus"));
      globalThis.__PROOFRUN_SIDEPANEL__.setPickedElement({
        selector: "button.pay-cta",
        tag: "button",
        role: "button",
        text: "Pay Now",
        reactComponent: "CheckoutSubmitButton",
        rect: { x: 420, y: 520, width: 240, height: 44 },
        styles: { display: "inline-flex", fontSize: "14px", fontWeight: "700", color: "rgb(255,255,255)", backgroundColor: "rgb(37,99,235)", padding: "10px 16px", borderRadius: "8px" },
        htmlSnippet: '<button class="pay-cta">Pay Now</button>',
        runtimeErrors: [{ kind: "http-error", status: 500, message: "HTTP 500 fetch /api/checkout" }],
        pageUrl: "https://vibe.example.com/checkout",
        viewport: { width: 1280, height: 800 }
      });
      const pickedCardVisible = !document.getElementById("pickedElementCard").hidden;
      const pickedCompText = document.getElementById("pickedCompBadge").textContent;
      const pickedPrompt = globalThis.__PROOFRUN_SIDEPANEL__.buildPickedElementPrompt(
        {
          selector: "button.pay-cta",
          tag: "button",
          reactComponent: "CheckoutSubmitButton",
          rect: { x: 420, y: 520, width: 240, height: 44 },
          styles: { display: "inline-flex", fontSize: "14px", fontWeight: "700", color: "#fff", backgroundColor: "#2563eb", padding: "10px", borderRadius: "8px" },
          htmlSnippet: '<button class="pay-cta">Pay Now</button>',
          runtimeErrors: [{ kind: "http-error", status: 500, message: "HTTP 500 fetch /api/checkout" }],
          pageUrl: "https://vibe.example.com/checkout",
          viewport: { width: 1280, height: 800 }
        },
        "Increase tap height to 48px on mobile",
        { tool: "cursor", lang: "en" }
      );

      const promptEn = globalThis.__PROOFRUN_SIDEPANEL__.buildFixPromptText(rep, { tool: "lovable", lang: "en" });
      const receipt = await globalThis.__PROOFRUN_SIDEPANEL__.buildCanonicalReceipt(rep);
      const cardDataUrl = globalThis.__PROOFRUN_SIDEPANEL__.renderQaCardDataUrl(rep);

      return { sbVisible, vitalsVisible, lcpText, ttfbText, clsText, headersText, robotsText, llmsText, linksText, socialVisible, socialOpen, socialText, socialKakaoPlatform, hasCopyOgTagsBtn, totalCards, securityCards, securitySelected, koHeading, enHeading, focusTabExists, pickedCardVisible, pickedCompText, pickedPrompt, promptEn, receipt, cardDataUrl };
    }, sampleReport);

    assert.equal(result.sbVisible, true);
    assert.equal(result.vitalsVisible, true);
    assert.equal(result.lcpText, "LCP 1420ms");
    assert.equal(result.ttfbText, "TTFB 120ms");
    assert.equal(result.clsText, "CLS 0.02");
    assert.equal(result.headersText, "Headers C");
    assert.equal(result.robotsText, "robots.txt BLOCKED");
    assert.equal(result.llmsText, "llms.txt OK");
    assert.equal(result.linksText, "Links 1 broken");
    assert.equal(result.socialVisible, true, "Side Panel must display Social Share Preview card");
    assert.equal(result.socialOpen, true, "Side Panel must auto-expand Social Share Preview when og:image needs fix");
    assert.match(result.socialText, /Vibe SaaS Checkout/);
    assert.match(result.socialText, /og-checkout\.png/);
    assert.equal(result.socialKakaoPlatform, "kakao", "Side Panel must switch social card preview to KakaoTalk layout");
    assert.equal(result.hasCopyOgTagsBtn, true, "Side Panel must expose Copy <meta> OG Tags button");
    assert.equal(result.totalCards, 2);
    assert.equal(result.securityCards, 1);
    assert.equal(result.securitySelected, "true");
    assert.ok(result.koHeading.includes("프롬프트"));
    assert.ok(result.enHeading.includes("Prompt"));
    assert.equal(result.focusTabExists, true, "Side Panel must expose v4 Focus tab");
    assert.equal(result.pickedCardVisible, true, "Side Panel must render Pick & Fix Element card");
    assert.equal(result.pickedCompText, "<CheckoutSubmitButton>");
    assert.match(result.pickedPrompt, /CheckoutSubmitButton/);
    assert.match(result.pickedPrompt, /Increase tap height to 48px on mobile/);
    assert.match(result.pickedPrompt, /HTTP 500 fetch \/api\/checkout/);
    assert.ok(result.promptEn.includes('ALTER TABLE public."users" ENABLE ROW LEVEL SECURITY;'));

    // Cross-surface PBP v1 cryptographic verification parity!
    const verified = verifySignOffReceipt(result.receipt);
    assert.equal(verified.ok, true, `Extension receipt must pass ProofRun CLI verifySignOffReceipt: ${verified.reason}`);
    assert.equal(verified.verdict, "FAIL");
    assert.equal(verified.healthScore, 55);

    // 1200x630 Shareable QA Card PNG verification
    assert.ok(result.cardDataUrl.startsWith("data:image/png;base64,"));
    const pngBuf = Buffer.from(result.cardDataUrl.slice("data:image/png;base64,".length), "base64");
    const decodedCard = decodePng(pngBuf);
    assert.equal(decodedCard.width, 1200);
    assert.equal(decodedCard.height, 630);
    assert.deepEqual(errors, []);

    await context.close();
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
});

test("buildExtensionZip creates a valid CWS PKZIP archive and CHROMEWEBSTORE.md + docs/privacy.html stay synced", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "proofrun-cws-zip-"));
  try {
    const built = await buildExtensionZip({ extensionDir: EXT_DIR, outDir });
    const manifest = JSON.parse(await readFile(join(EXT_DIR, "manifest.json"), "utf8"));
    assert.equal(built.filename, `proofrun-extension-v${manifest.version}.zip`);
    assert.ok(built.fileCount >= 10);
    assert.ok(built.files.includes("manifest.json"));
    assert.ok(built.files.includes("background/service-worker.js"));
    assert.ok(built.files.includes("content/audit-overlay.js"));
    assert.ok(built.files.includes("sidepanel/sidepanel.html"));
    assert.ok(built.files.includes("icons/icon-128.png"));
    assert.equal(built.files.some((f) => f.includes("CHROMEWEBSTORE.md") || f.includes(".git") || f.endsWith(".map")), false);

    // Verify valid PKZIP local file header (PK\x03\x04) and EOCD signature (PK\x05\x06)
    const zipBytes = await readFile(built.zipPath);
    assert.equal(zipBytes.readUInt32LE(0), 0x04034b50);
    assert.equal(zipBytes.readUInt32LE(zipBytes.length - 22), 0x06054b50);

    // Verify CHROMEWEBSTORE.md matches manifest name/version and live privacy policy URL
    const cwsMd = await readFile(join(ROOT, "CHROMEWEBSTORE.md"), "utf8");
    assert.ok(cwsMd.includes(manifest.name));
    assert.ok(cwsMd.includes(manifest.version));
    assert.ok(cwsMd.includes("https://solve-for-x-labs.github.io/proofrun/privacy.html"));

    // Verify docs/privacy.html exists with canonical & zero-telemetry disclosure
    const privacyHtml = await readFile(join(ROOT, "docs", "privacy.html"), "utf8");
    assert.ok(privacyHtml.includes('<html lang="en">'));
    assert.ok(privacyHtml.includes('rel="canonical" href="https://solve-for-x-labs.github.io/proofrun/privacy.html"'));
    assert.ok(privacyHtml.includes("Zero Data Collection"));

    // Verify exact Chrome Web Store asset dimensions (icon 128x128, 5 screenshots 1280x800, promo 440x280, marquee 1400x560)
    const { decodePng } = await import("../bin/png-pixel.mjs");
    const expectedAssets = [
      ["extension/icons/icon-128.png", 128, 128],
      ["docs/assets/extension-sidepanel-pins.png", 1280, 800],
      ["docs/assets/annotated-defects.png", 1280, 800],
      ["docs/assets/cws-shot-ship-gate-1280x800.png", 1280, 800],
      ["docs/assets/cws-shot-scorecard-1280x800.png", 1280, 800],
      ["docs/assets/cws-shot-studio-1280x800.png", 1280, 800],
      ["docs/assets/cws-promo-440x280.png", 440, 280],
      ["docs/assets/cws-marquee-1400x560.png", 1400, 560]
    ];
    for (const [relPath, w, h] of expectedAssets) {
      const decoded = decodePng(await readFile(join(ROOT, relPath)));
      assert.equal(decoded.width, w, `${relPath} width must be ${w} for CWS`);
      assert.equal(decoded.height, h, `${relPath} height must be ${h} for CWS`);
      assert.ok(cwsMd.includes(relPath), `CHROMEWEBSTORE.md must reference ${relPath}`);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});

test("live Chrome CDP verifies Extension No-Code Flow Recorder, password redaction, resilient replay, and Side Panel Playwright export", async () => {
  const overlaySrc = await readFile(join(EXT_DIR, "content", "audit-overlay.js"), "utf8");
  const secretPw = ["Ext", "Secret", "Pw", "42"].join("-");

  const appServer = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Recorder Demo</title></head>
<body style="margin:0;padding:32px;background:#ffffff;color:#0f172a;font-family:sans-serif">
  <h1>Demo Signup</h1>
  <button id="openBtn" class="old-tw-btn" type="button" onclick="document.getElementById('box').hidden = false">Open Signup</button>
  <div id="box" hidden>
    <label for="emailField">Work Email</label>
    <input id="emailField" type="email" placeholder="you@acme.com">
    <label for="passField">Password</label>
    <input id="passField" type="password">
    <button id="goBtn" data-testid="finish-btn" type="button" onclick="document.getElementById('done').textContent = 'Ready: ' + document.getElementById('emailField').value">Create Account</button>
    <p id="done"></p>
  </div>
</body>
</html>`);
  });

  const extServer = createServer(async (req, res) => {
    const cleanPath = (req.url || "/").split("?")[0].replace(/^\/+/, "");
    const target = resolve(EXT_DIR, cleanPath);
    if (!target.startsWith(EXT_DIR)) { res.writeHead(403); res.end(); return; }
    try {
      const data = await readFile(target);
      res.writeHead(200, { "Content-Type": MIME[extname(target)] || "application/octet-stream" });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end();
    }
  });

  await new Promise((r) => appServer.listen(0, "127.0.0.1", r));
  await new Promise((r) => extServer.listen(0, "127.0.0.1", r));
  const appUrl = `http://127.0.0.1:${appServer.address().port}/`;
  const panelUrl = `http://127.0.0.1:${extServer.address().port}/sidepanel/sidepanel.html`;

  const resolved = await resolveBrowserLauncher();
  const chromium = await resolved.launcher();
  const browser = await chromium.launch({ headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
    const page = await context.newPage();
    await page.goto(appUrl, { waitUntil: "networkidle" });
    await page.evaluate((code) => {
      const s = document.createElement("script");
      s.textContent = code;
      document.head.appendChild(s);
    }, overlaySrc);

    const recorded = await page.evaluate((pw) => {
      globalThis.__PROOFRUN_AUDIT__.startRecording();
      const recPillShown = Boolean(document.getElementById("proofrun-ext-overlay-host")?.shadowRoot?.getElementById("pr-rec-pill"));
      document.getElementById("openBtn").click();
      const emailEl = document.getElementById("emailField");
      emailEl.value = "founder@acme.com";
      emailEl.dispatchEvent(new Event("change", { bubbles: true }));
      const passEl = document.getElementById("passField");
      passEl.value = pw;
      passEl.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("goBtn").click();
      const stopped = globalThis.__PROOFRUN_AUDIT__.stopRecording();
      const recPillGone = !document.getElementById("proofrun-ext-overlay-host")?.shadowRoot?.getElementById("pr-rec-pill");
      return { recPillShown, recPillGone, stopped };
    }, secretPw);

    assert.equal(recorded.recPillShown, true);
    assert.equal(recorded.recPillGone, true);
    assert.equal(recorded.stopped.steps.length, 4);
    assert.equal(recorded.stopped.steps[2].redacted, true);
    assert.equal(JSON.stringify(recorded.stopped).includes(secretPw), false, "Recorded steps must NEVER store raw password");

    // Cross-surface PBP v1 validation against bin/flow.mjs!
    const flowPayload = validateProofRunFlow({
      name: "Recorded Signup",
      startUrl: recorded.stopped.startUrl,
      steps: [
        ...recorded.stopped.steps,
        { action: "assert-text", label: "Confirm account banner", text: "Ready: founder@acme.com" }
      ]
    });

    // Reset page AND mutate button id & classes to simulate an AI Tailwind rewrite -> replay must still pass!
    const replayRes = await page.evaluate(async (flow) => {
      document.getElementById("box").hidden = true;
      document.getElementById("emailField").value = "";
      document.getElementById("done").textContent = "";
      const btn = document.getElementById("openBtn");
      btn.id = "brandNewId999";
      btn.className = "rewritten-tailwind-v4-btn";
      return globalThis.__PROOFRUN_AUDIT__.replayRecordedFlow(flow, { stepDelayMs: 40 });
    }, flowPayload);

    assert.equal(replayRes.ok, true, JSON.stringify(replayRes));
    assert.equal(replayRes.stepsPassed, 5);
    assert.equal(replayRes.stepResults[0].matchedBy, "role-name");

    // Verify Side Panel Record Flow tab renders steps and compiles Playwright .spec.ts
    const panelPage = await context.newPage();
    await panelPage.goto(panelUrl, { waitUntil: "networkidle" });
    const panelOut = await panelPage.evaluate((flow) => {
      globalThis.__PROOFRUN_SIDEPANEL__.selectWorkspaceMode("flow");
      globalThis.__PROOFRUN_SIDEPANEL__.setFlowState({ name: flow.name, startUrl: flow.startUrl, steps: flow.steps, recording: false });
      const cardCount = document.querySelectorAll("#flowStepsList .finding-card").length;
      const exportedJson = globalThis.__PROOFRUN_SIDEPANEL__.buildExportFlowJson();
      const pwSpec = globalThis.__PROOFRUN_SIDEPANEL__.buildPlaywrightSpecFromFlow(exportedJson);
      return { cardCount, pwSpec };
    }, flowPayload);

    assert.equal(panelOut.cardCount, 5);
    assert.ok(panelOut.pwSpec.includes('page.getByRole("button", { name: "Open Signup" }).click()'));
    assert.ok(panelOut.pwSpec.includes('process.env.PROOFRUN_SECRET_1 ?? ""'));
    assert.ok(panelOut.pwSpec.includes('page.getByTestId("finish-btn").click()'));

    await context.close();
  } finally {
    await browser.close();
    await new Promise((r) => appServer.close(r));
    await new Promise((r) => extServer.close(r));
  }
});

test("service-worker runReadOnlySecurityProbes detects robots.txt Disallow: /, /llms.txt, and same-origin 404 broken links", async () => {
  const { parseRobotsTxtExt, runReadOnlySecurityProbes } = await import("../extension/background/service-worker.js");
  assert.equal(parseRobotsTxtExt("User-agent: *\nDisallow: /\n").blocksAllCrawlers, true);
  assert.equal(parseRobotsTxtExt("<!doctype html><html><body>SPA</body></html>").isHtmlFallback, true);

  const server = createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("User-agent: *\nDisallow: /\n");
      return;
    }
    if (req.url === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("# Acme Docs\n> AI agent guide for Acme product.\n");
      return;
    }
    if (req.url === "/broken-page") {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }
    if (req.url === "/ok-page") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><body>OK</body></html>");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end("<html><body>Home</body></html>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  try {
    const res = await runReadOnlySecurityProbes({
      pageUrl: `${origin}/`,
      sameOriginLinks: [
        { url: `${origin}/ok-page`, kind: "link" },
        { url: `${origin}/broken-page`, kind: "link" },
        { url: "https://external.example.com/ignored", kind: "link" }
      ],
      strict: true
    });
    assert.equal(res.launchReadiness.inspected, true);
    assert.equal(res.launchReadiness.blocksAllCrawlers, true);
    assert.equal(res.launchReadiness.hasLlmsTxt, true);
    assert.equal(res.linkProbeSummary.checkedCount, 2, "external links must be skipped");
    assert.equal(res.linkProbeSummary.brokenCount, 1);
    assert.ok(res.findings.some((f) => f.kind === "robots-disallow-all"));
    assert.ok(res.findings.some((f) => f.kind === "broken-link" && f.target === "/broken-page" && f.status === 404));
  } finally {
    await new Promise((r) => server.close(r));
  }
});
