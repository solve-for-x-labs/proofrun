import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runSiteAudit } from "../bin/audit.mjs";
import { findSystemBrowser, resolveBrowserLauncher } from "../bin/cdp.mjs";
import { buildSignOffReceipt, renderSignOffCertificateHtml } from "../bin/receipt.mjs";
import { createUiServer } from "../bin/ui.mjs";

test("docs/index.html and viewer/index.html are self-contained OSS pages without internal URLs", async () => {
  for (const rel of ["docs/index.html", "viewer/index.html"]) {
    const html = await readFile(resolve(rel), "utf8");
    assert.match(html, /<meta name="color-scheme" content="light">/);
    assert.match(html, /meta\[name="color-scheme"\]\[content="dark"\]/);
    assert.match(html, /id="themeBtn"/);
    assert.match(html, /<dialog id="lightbox" class="lightbox" closedby="any"/);
    assert.ok(!html.includes("solve-for-x.net"), `${rel} must not contain private company URLs`);
    assert.ok(!html.includes("../viewer/"), `${rel} must not rely on broken parent paths for GitHub Pages`);
    assert.match(html, /id="beforeFileInput"/, `${rel} must expose serverless Before image upload`);
    assert.match(html, /id="afterFileInput"/, `${rel} must expose serverless After image upload`);
    assert.match(html, /id="copyFixPromptBtn"/, `${rel} must expose 1-click Copy AI Fix Prompt button`);
    assert.match(html, /id="downloadReceiptBtn"/, `${rel} must expose Human Sign-Off Receipt download`);
    assert.match(html, /role="status"/, `${rel} must include an accessible status live region for clipboard feedback`);
    assert.match(html, /computeCanvasDiff/, `${rel} must compute pixel diff strictly client-side via Canvas`);
    assert.match(html, /id="ignoreAaToggle"[^>]*type="checkbox"[^>]*switch/, `${rel} must provide accessible switch toggle for YIQ anti-aliasing filter`);
    assert.match(html, /"switch" in HTMLInputElement\.prototype|'switch' in HTMLInputElement\.prototype/, `${rel} must feature-detect native switch support with fallback`);
    assert.match(html, /diffRegions/, `${rel} must compute and render multi-region diffRegions clusters`);
    assert.match(html, /aaPixels/, `${rel} must track filtered anti-aliasing pixels`);
    assert.match(html, /proofrun-site-audit/, `${rel} must support inspecting PBP v1 site-audit bundles`);
    assert.match(html, /proofrun-visual-compare/, `${rel} must support inspecting PBP v1 visual-compare bundles`);
    assert.match(html, /proofrun-signoff-receipt/, `${rel} must export PBP v1 signoff receipts`);
    assert.match(html, /proofrun-portfolio-rollup/, `${rel} must support inspecting PBP v1 portfolio rollups`);
    assert.match(html, /proofrun-monitor-ledger/, `${rel} must support inspecting PBP v1 monitor ledgers`);
    assert.match(html, /verifySignOffReceiptBrowser/, `${rel} must cryptographically verify SHA-256 sign-off receipts in the browser`);
  }
  const docsHtml = await readFile(resolve("docs/index.html"), "utf8");
  assert.match(docsHtml, /data-copy="npx @solve-for-x-labs\/proofrun ui"/, "docs/index.html hero copy button must use scoped npx command");
  assert.match(docsHtml, /id="bundlePrintCertBtn"/, "docs/index.html must expose printable PDF certificate download");
  assert.match(docsHtml, /id="tryPortfolioDemoBtn"/, "docs/index.html must expose 1-click Agency Portfolio Demo");
  assert.match(docsHtml, /id="tryShipDemoBtn"/, "docs/index.html must expose 1-click Ship Gate Demo");
  assert.match(docsHtml, /id="tryReceiptDemoBtn"/, "docs/index.html must expose 1-click SHA-256 Receipt Verifier Demo");
  assert.match(docsHtml, /"keyboard-trap":\s*"blocker"/, "docs/index.html must classify keyboard-trap as blocker");
  assert.match(docsHtml, /"noindex-block":\s*"blocker"/, "docs/index.html must classify noindex-block as blocker");
  assert.match(docsHtml, /"leaked-secret":\s*"blocker"/, "docs/index.html must classify leaked-secret as blocker");
  assert.match(docsHtml, /"insecure-form":\s*"blocker"/, "docs/index.html must classify insecure-form as blocker");
  assert.match(docsHtml, /"missing-canonical":\s*"minor"/, "docs/index.html must classify missing-canonical as minor");
  assert.match(docsHtml, /"heading-hierarchy":\s*"minor"/, "docs/index.html must classify heading-hierarchy as minor");
  assert.match(docsHtml, /"missing-html-lang":\s*"minor"/, "docs/index.html must classify missing-html-lang as minor");
});

test("live Chrome CDP verifies viewer/index.html and docs/index.html run YIQ AA diff, diffRegions, and PBP v1 bundle inspection with zero errors", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const viewerHtml = await readFile(resolve("viewer/index.html"), "utf8");
  const docsHtml = await readFile(resolve("docs/index.html"), "utf8");

  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/docs" ? docsHtml : viewerHtml);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  const resolvedBrowser = await resolveBrowserLauncher();
  const chromium = await resolvedBrowser.launcher();
  const browser = await chromium.launch({ headless: true });

  const sampleAuditBundle = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    status: "FAILED",
    healthScore: 62,
    grade: "C",
    afterOrigin: "http://localhost:3000",
    capturedAt: "2026-12-17T03:00:00.000Z",
    fingerprint: { gitHead: "47224afa6569", dirty: false },
    fixPrompt: {
      ko: "저대비 텍스트와 깨진 문구를 수정하세요.",
      en: "Fix low-contrast text and leaked NaN tokens."
    },
    routes: [
      {
        route: "/pricing",
        verdict: "FAIL",
        surfaces: [
          {
            id: "desktop",
            labelKo: "데스크톱",
            labelEn: "Desktop",
            viewport: { width: 1280, height: 800 },
            ok: false,
            diffPixels: 240,
            aaPixels: 18,
            totalPixels: 10000,
            diffRatio: 0.024,
            diffPercent: 2.4,
            diffBounds: { x: 20, y: 40, width: 200, height: 60 },
            diffRegions: [{ x: 20, y: 40, width: 200, height: 60, diffPixels: 240, share: 1, band: "top" }],
            domAudit: {
              clippedCount: 0,
              occludedCount: 0,
              lowContrastCount: 1,
              brokenCopyCount: 1,
              clippedElements: [],
              occludedCtas: [],
              lowContrastElements: [
                {
                  tag: "p",
                  selector: "p.muted-hint",
                  text: "VAT excluded",
                  contrastRatio: 2.1,
                  requiredRatio: 4.5,
                  isLargeText: false,
                  fontSizePx: 14,
                  foreground: "#c0c4cc",
                  background: "#ffffff"
                }
              ],
              brokenCopyElements: [
                {
                  tag: "span",
                  selector: "span.price",
                  token: "NaN",
                  text: "Total: $NaN"
                }
              ]
            },
            issues: [
              { kind: "low-contrast", titleKo: "텍스트 대비 부족 1개", titleEn: "1 low-contrast text element", raw: "low-contrast: p.muted-hint ratio 2.1:1 < 4.5:1 (#c0c4cc on #ffffff)" },
              { kind: "broken-copy", titleKo: "깨진 텍스트 토큰 노출 1개", titleEn: "1 broken text token leak", raw: "broken-copy: span.price leaked \"NaN\" in \"Total: $NaN\"" }
            ]
          }
        ]
      }
    ],
    artifactSha256: "a".repeat(64)
  };

  try {
    // 1) Verify viewer/index.html
    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page1 = await ctx1.newPage();
    const errs1 = [];
    page1.on("console", (m) => { if (String(m.type?.()).toLowerCase() === "error") errs1.push(m.text?.()); });
    page1.on("pageerror", (e) => errs1.push(e?.message || String(e)));

    await page1.goto(`http://127.0.0.1:${port}/viewer`, { waitUntil: "networkidle" });
    await page1.evaluate(() => {
      document.getElementById("sampleBtn").click();
    });
    await page1.waitForTimeout(250);

    const studioCheck = await page1.evaluate(async () => {
      const toggle = document.getElementById("ignoreAaToggle");
      const beforeStat = document.getElementById("studioStat")?.textContent || "";
      const beforeRegion = document.getElementById("studioRegion")?.textContent || "";
      toggle.checked = true;
      toggle.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));
      const afterStat = document.getElementById("studioStat")?.textContent || "";
      const afterRegion = document.getElementById("studioRegion")?.textContent || "";
      return {
        beforeStat,
        beforeRegion,
        afterStat,
        afterRegion,
        hasSwitchRole: toggle.hasAttribute("switch") || toggle.getAttribute("role") === "switch"
      };
    });
    assert.ok(studioCheck.beforeStat.length > 0, "sample comparison should render diff stat");
    assert.ok(studioCheck.beforeRegion.length > 0, "sample comparison should render diffRegions telemetry");
    assert.equal(studioCheck.hasSwitchRole, true);

    const bundleCheck = await page1.evaluate(async (payload) => {
      const file = new File([JSON.stringify(payload)], "audit.json", { type: "application/json" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.getElementById("fileInput");
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));
      return {
        visible: !document.getElementById("result").hidden,
        text: document.getElementById("result").innerText,
        hasBundleCopyBtn: Boolean(document.getElementById("bundleCopyFixBtn")),
        hasBundleSignBtn: Boolean(document.getElementById("bundleSignApproveBtn"))
      };
    }, sampleAuditBundle);

    assert.equal(bundleCheck.visible, true);
    assert.match(bundleCheck.text, /62\/100/);
    assert.match(bundleCheck.text, /p\.muted-hint/);
    assert.match(bundleCheck.text, /NaN/);
    assert.equal(bundleCheck.hasBundleCopyBtn, true);
    assert.equal(bundleCheck.hasBundleSignBtn, true);
    assert.deepEqual(errs1, [], `viewer/index.html must have 0 console/page errors: ${errs1.join("; ")}`);
    await ctx1.close();

    // 2) Verify docs/index.html
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page2 = await ctx2.newPage();
    const errs2 = [];
    page2.on("console", (m) => { if (String(m.type?.()).toLowerCase() === "error") errs2.push(m.text?.()); });
    page2.on("pageerror", (e) => errs2.push(e?.message || String(e)));

    await page2.goto(`http://127.0.0.1:${port}/docs`, { waitUntil: "networkidle" });
    const demoClick = await page2.evaluate(async () => {
      document.getElementById("tryAuditDemoBtn").click();
      await new Promise((r) => setTimeout(r, 80));
      document.getElementById("ws-social-tab-kakao")?.click();
      const panel = document.getElementById("bundlePanel");
      return {
        panelVisible: panel ? !panel.hidden : false,
        panelText: panel ? panel.innerText : "",
        kakaoPlatform: document.querySelector("#bundleSocialPreview .social-card-box")?.dataset.platform || "",
        hasCopyOgBtn: Boolean(document.getElementById("bundleCopyOgTagsBtn"))
      };
    });
    assert.equal(demoClick.panelVisible, true, "1-click Try Bug Audit Demo must open bundle panel");
    assert.equal(demoClick.kakaoPlatform, "kakao", "Web Studio must switch Social Share Preview to KakaoTalk layout");
    assert.equal(demoClick.hasCopyOgBtn, true, "Web Studio must expose Copy <meta> OG Tags button");
    assert.match(demoClick.panelText, /62\/100/);
    assert.match(demoClick.panelText, /NaN/);
    assert.match(demoClick.panelText, /LCP 3120ms/, "Web Studio bundle inspector must display LCP badge");
    assert.match(demoClick.panelText, /TTFB 920ms/, "Web Studio bundle inspector must display TTFB badge");
    assert.match(demoClick.panelText, /Headers C/, "Web Studio bundle inspector must display HTTP Security Headers grade badge");
    assert.match(demoClick.panelText, /Acme Checkout — Pro Plan/, "Web Studio demo audit must render Social Share Preview card");
    assert.match(demoClick.panelText, /og-checkout\.png/, "Web Studio Social Share Preview must surface relative og:image warning");
    assert.match(demoClick.panelText, /ENABLE ROW LEVEL SECURITY/, "Demo audit must highlight Supabase RLS SQL remediation");

    const docsCheck = await page2.evaluate(async (payload) => {
      const toggle = document.getElementById("ignoreAaToggle");
      toggle.checked = true;
      toggle.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));

      const file = new File([JSON.stringify(payload)], "audit.json", { type: "application/json" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.getElementById("bundleFileInput");
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));

      const panel = document.getElementById("bundlePanel");
      return {
        panelVisible: panel ? !panel.hidden : false,
        panelText: panel ? panel.innerText : ""
      };
    }, sampleAuditBundle);

    assert.equal(docsCheck.panelVisible, true);
    assert.match(docsCheck.panelText, /62\/100/);
    assert.match(docsCheck.panelText, /p\.muted-hint/);
    assert.match(docsCheck.panelText, /NaN/);

    // 2b) Verify cryptographic SHA-256 Sign-Off Receipt (valid vs tampered), Portfolio rollup, and Monitor ledger
    const validReceipt = buildSignOffReceipt({
      verdict: "PASS",
      runId: "run-receipt-01",
      afterOrigin: "https://client.example.com",
      healthScore: 98,
      grade: "A",
      branding: { brand: "Solve for X", client: "Acme Corp" }
    }, { signedAt: "2026-12-25T05:00:00.000Z" });
    const tamperedReceipt = { ...validReceipt, healthScore: 100 };

    const samplePortfolio = {
      schemaVersion: "1.0",
      protocol: "pbp/1.0",
      kind: "proofrun-portfolio-rollup",
      brand: "Solve for X",
      title: "Solve for X QA Portfolio",
      verdict: "PASS",
      projectCount: 2,
      passCount: 2,
      failCount: 0,
      passRate: 100,
      averageScore: 97,
      overallGrade: "A",
      verifiedReceiptsCount: 2,
      invalidReceiptsCount: 0,
      projects: [
        { client: "Acme Web", target: "https://acme.example.com", verdict: "PASS", healthScore: 98, grade: "A", totalIssues: 0, receiptStatus: "VERIFIED" },
        { client: "Beta Shop", target: "https://beta.example.com", verdict: "PASS", healthScore: 96, grade: "A", totalIssues: 1, receiptStatus: "VERIFIED" }
      ]
    };

    const sampleMonitor = {
      schemaVersion: "1.0",
      protocol: "pbp/1.0",
      kind: "proofrun-monitor-ledger",
      target: "https://prod.example.com",
      sla: {
        totalRuns: 5,
        passRuns: 5,
        failRuns: 0,
        flakyRecoveredRuns: 1,
        slaPercent: 100,
        meanHealthScore: 96,
        latestVerdict: "PASS",
        transition: "STEADY_PASS"
      },
      recentEntries: [
        { checkedAt: "2026-12-25T05:00:00.000Z", verdict: "PASS", healthScore: 96, grade: "A", flakyRecovered: true }
      ]
    };

    const sampleLaunchReadiness = {
      inspected: true,
      origin: "https://staging.example.com",
      hasRobotsTxt: true,
      blocksAllCrawlers: true,
      hasSitemapDirective: false,
      sitemapUrls: [],
      hasLlmsTxt: false,
      findings: [{ kind: "robots-disallow-all", endpoint: "https://staging.example.com/robots.txt", reason: "robots-txt-disallow-all" }]
    };

    const v2BundleChecks = await page2.evaluate(async ({ validReceipt, tamperedReceipt, samplePortfolio, sampleMonitor, sampleLaunchReadiness }) => {
      async function loadJson(name, obj) {
        const file = new File([JSON.stringify(obj)], name, { type: "application/json" });
        const dt = new DataTransfer();
        dt.items.add(file);
        const input = document.getElementById("bundleFileInput");
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 150));
        return {
          text: document.getElementById("bundlePanel").innerText,
          badgeClass: document.getElementById("receiptVerifyBadge")?.className || ""
        };
      }
      const validRes = await loadJson("signoff.json", validReceipt);
      const tamperedRes = await loadJson("tampered-signoff.json", tamperedReceipt);
      const portfolioRes = await loadJson("portfolio.json", samplePortfolio);
      const monitorRes = await loadJson("monitor.json", sampleMonitor);
      const lrRes = await loadJson("launch-readiness.json", sampleLaunchReadiness);
      return { validRes, tamperedRes, portfolioRes, monitorRes, lrRes };
    }, { validReceipt, tamperedReceipt, samplePortfolio, sampleMonitor, sampleLaunchReadiness });

    assert.match(v2BundleChecks.validRes.badgeClass, /\bpass\b/, "valid CLI receipt must verify cleanly in browser");
    assert.match(v2BundleChecks.validRes.text, /Acme Corp/);
    const certEn = renderSignOffCertificateHtml(validReceipt, { lang: "en" });
    const certKo = renderSignOffCertificateHtml(validReceipt, { lang: "ko" });
    assert.match(certEn, /Verification Coverage Matrix/);
    assert.match(certEn, /Core Web Vitals/);
    assert.match(certEn, /Security &amp; Cookie Hygiene/);
    assert.match(certKo, /자동 검수 검증 매트릭스/);
    assert.match(v2BundleChecks.tamperedRes.badgeClass, /\bblocker\b/, "tampered receipt must fail SHA-256 verification in browser");
    assert.match(v2BundleChecks.portfolioRes.text, /Acme Web/);
    assert.match(v2BundleChecks.portfolioRes.text, /100%/);
    assert.match(v2BundleChecks.monitorRes.text, /SLA 100%/);
    assert.match(v2BundleChecks.monitorRes.text, /FLAKY RECOVERED/);
    assert.match(v2BundleChecks.lrRes.text, /robots\.txt Disallow: \//);
    assert.match(v2BundleChecks.lrRes.text, /staging\.example\.com/);

    // 2c) Verify 1-click Agency Portfolio Demo & live interactive SHA-256 Tamper Simulation
    const interactiveDemos = await page2.evaluate(async () => {
      document.getElementById("tryPortfolioDemoBtn").click();
      await new Promise((r) => setTimeout(r, 120));
      const portfolioText = document.getElementById("bundlePanel").innerText;

      document.getElementById("tryReceiptDemoBtn").click();
      await new Promise((r) => setTimeout(r, 150));
      const beforeBadge = document.getElementById("receiptVerifyBadge")?.className || "";
      document.getElementById("simulateTamperBtn").click();
      await new Promise((r) => setTimeout(r, 150));
      const tamperedBadge = document.getElementById("receiptVerifyBadge")?.className || "";
      document.getElementById("restoreAuthenticBtn").click();
      await new Promise((r) => setTimeout(r, 150));
      const restoredBadge = document.getElementById("receiptVerifyBadge")?.className || "";

      document.getElementById("tryFlowDemoBtn").click();
      await new Promise((r) => setTimeout(r, 120));
      const flowText = document.getElementById("bundlePanel").innerText;
      const hasCopyPlaywrightBtn = Boolean(document.getElementById("bundleCopyPlaywrightBtn"));

      document.getElementById("tryLinksDemoBtn").click();
      await new Promise((r) => setTimeout(r, 120));
      const linksText = document.getElementById("bundlePanel").innerText;
      return { portfolioText, beforeBadge, tamperedBadge, restoredBadge, flowText, hasCopyPlaywrightBtn, linksText };
    });
    assert.match(interactiveDemos.portfolioText, /Acme Checkout/);
    assert.match(interactiveDemos.portfolioText, /96\/100/);
    assert.match(interactiveDemos.beforeBadge, /\bpass\b/, "live Web Crypto demo receipt must start verified");
    assert.match(interactiveDemos.tamperedBadge, /\bblocker\b/, "1-click tamper simulation must immediately fail SHA-256 verification");
    assert.match(interactiveDemos.restoredBadge, /\bpass\b/, "restore button must recover authentic verified receipt");
    assert.match(interactiveDemos.flowText, /Order Confirmed/, "1-click Vibe Flow demo must render step timeline");
    assert.match(interactiveDemos.flowText, /role-name/, "1-click Vibe Flow demo must surface resilient semantic locator matches");
    assert.equal(interactiveDemos.hasCopyPlaywrightBtn, true, "1-click Vibe Flow demo must expose Copy Playwright .spec.ts button");
    assert.match(interactiveDemos.linksText, /pricing-old/, "1-click Broken Links demo must list broken URL");
    assert.match(interactiveDemos.linksText, /hero-v2\.png/, "1-click Broken Links demo must list broken image asset");
    assert.match(interactiveDemos.linksText, /HTTP 404/, "1-click Broken Links demo must display HTTP status badge");

    assert.deepEqual(errs2, [], `docs/index.html must have 0 console/page errors: ${errs2.join("; ")}`);
    await ctx2.close();
  } finally {
    await browser.close();
    server.close();
  }
});

test("ProofRun self-dogfooding: docs, viewer, and local Studio score 100/100 Grade A on Desktop and Mobile", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const [viewerHtml, docsHtml, privacyHtml] = await Promise.all([
    readFile(resolve("viewer/index.html"), "utf8"),
    readFile(resolve("docs/index.html"), "utf8"),
    readFile(resolve("docs/privacy.html"), "utf8")
  ]);

  const staticServer = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    if (req.url === "/viewer") res.end(viewerHtml);
    else if (req.url === "/privacy.html") res.end(privacyHtml);
    else res.end(docsHtml);
  });
  await new Promise((r) => staticServer.listen(0, "127.0.0.1", r));
  const staticPort = staticServer.address().port;

  const tmpDir = await mkdtemp(join(tmpdir(), "proofrun-dogfood-"));
  const studio = await createUiServer({ repo: tmpDir, port: 0, lang: "ko" });

  try {
    // 1) Dogfood docs/index.html + viewer/index.html + docs/privacy.html (with --check-keyboard) on Desktop & Mobile
    const pagesAudit = await runSiteAudit({
      afterUrl: `http://127.0.0.1:${staticPort}/`,
      routes: ["/", "/viewer", "/privacy.html"],
      repo: tmpDir,
      outDir: join(tmpDir, "audit-pages"),
      mobile: true,
      checkKeyboard: true,
      lang: "en"
    });
    const pageIssues = pagesAudit.manifest.routes.flatMap((r) =>
      r.surfaces.flatMap((s) => s.issues.map((i) => `[${r.route} ${s.id}] ${i.kind}: ${i.raw}`))
    );
    assert.deepEqual(pageIssues, [], `docs/index.html & viewer/index.html dogfood issues:\n${pageIssues.join("\n")}`);
    assert.equal(pagesAudit.healthScore, 100);
    assert.equal(pagesAudit.grade, "A");

    // 1b) Also dogfood docs/index.html + viewer/index.html in Dark mode (via #themeBtn click)
    const pagesDarkAudit = await runSiteAudit({
      afterUrl: `http://127.0.0.1:${staticPort}/`,
      routes: ["/", "/viewer"],
      repo: tmpDir,
      outDir: join(tmpDir, "audit-pages-dark"),
      mobile: true,
      clickSelectors: ["#themeBtn"],
      lang: "en"
    });
    const pageDarkIssues = pagesDarkAudit.manifest.routes.flatMap((r) =>
      r.surfaces.flatMap((s) => s.issues.map((i) => `[${r.route} dark ${s.id}] ${i.kind}: ${i.raw}`))
    );
    assert.deepEqual(pageDarkIssues, [], `docs/index.html & viewer/index.html dark mode dogfood issues:\n${pageDarkIssues.join("\n")}`);
    assert.equal(pagesDarkAudit.healthScore, 100);
    assert.equal(pagesDarkAudit.grade, "A");

    // 2) Dogfood Local Studio (bin/ui.mjs) in Light mode and Dark mode (via theme toggle click)
    const studioLight = await runSiteAudit({
      afterUrl: studio.url,
      routes: ["/"],
      repo: tmpDir,
      outDir: join(tmpDir, "audit-studio-light"),
      mobile: true,
      lang: "en"
    });
    const studioLightIssues = studioLight.manifest.routes.flatMap((r) =>
      r.surfaces.flatMap((s) => s.issues.map((i) => `[studio-light ${s.id}] ${i.kind}: ${i.raw}`))
    );
    assert.deepEqual(studioLightIssues, [], `Local Studio light mode dogfood issues:\n${studioLightIssues.join("\n")}`);
    assert.equal(studioLight.healthScore, 100);

    const studioDark = await runSiteAudit({
      afterUrl: studio.url,
      routes: ["/"],
      repo: tmpDir,
      outDir: join(tmpDir, "audit-studio-dark"),
      mobile: true,
      clickSelectors: ["#themeBtn"],
      lang: "en"
    });
    const studioDarkIssues = studioDark.manifest.routes.flatMap((r) =>
      r.surfaces.flatMap((s) => s.issues.map((i) => `[studio-dark ${s.id}] ${i.kind}: ${i.raw}`))
    );
    assert.deepEqual(studioDarkIssues, [], `Local Studio dark mode dogfood issues:\n${studioDarkIssues.join("\n")}`);
    assert.equal(studioDark.healthScore, 100);
  } finally {
    await studio.close();
    staticServer.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
