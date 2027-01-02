import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { renderAnnotatedDefectPng } from "./annotate.mjs";
import { computeHealthScore, runSiteAudit } from "./audit.mjs";
import { runBatchAudit } from "./batch.mjs";
import { renderProofBadgeSvg } from "./badge.mjs";
import { renderShareableQaCardSvg } from "./card.mjs";
import { runUrlCheck, validateCheckUrl } from "./check.mjs";
import { captureVisualBaseline, runVisualCompare } from "./compare.mjs";
import { DEFAULT_CONFIG_FILENAME, detectProjectDefaults, loadProofRunConfig, validateProofRunConfig } from "./config.mjs";
import { runDemo } from "./demo.mjs";
import { runDoctor } from "./doctor.mjs";
import { translateDiagnostic } from "./explain.mjs";
import { buildFixPrompt } from "./fix-prompt.mjs";
import { exportFlowToPlaywright, runFlowReplay } from "./flow.mjs";
import { createIssueFromManifest } from "./issue.mjs";
import { runLinkAudit } from "./links.mjs";
import { buildSignOffReceipt, discoverSignoffReceiptPath, renderSignOffCertificateHtml, verifySignOffReceipt } from "./receipt.mjs";
import { encodePngRgba } from "./png-pixel.mjs";
import { renderMonitorMarkdown, runMonitorCheck } from "./monitor.mjs";
import { discoverPortfolioManifestPaths, generatePortfolioFromPaths } from "./portfolio.mjs";
import { buildMarkdownSummary, generateShareableReport, renderShareableHtml } from "./report.mjs";
import { buildSarifReport } from "./sarif.mjs";
import { setupAiIntegrations } from "./setup-ai.mjs";
import { runShipCheck } from "./ship.mjs";

const FIX_PROMPT_TOOLS = ["universal", "lovable", "v0", "cursor", "claude-code"];

function buildToolPrompts(manifest) {
  const out = {};
  for (const tool of FIX_PROMPT_TOOLS) {
    out[tool] = {
      ko: buildFixPrompt(manifest, { lang: "ko", targetTool: tool }).prompt,
      en: buildFixPrompt(manifest, { lang: "en", targetTool: tool }).prompt
    };
  }
  return out;
}

function defaultDomAudit(raw) {
  const d = raw && typeof raw === "object" ? raw : {};
  return {
    clippedCount: d.clippedCount ?? 0,
    occludedCount: d.occludedCount ?? 0,
    lowContrastCount: d.lowContrastCount ?? 0,
    brokenCopyCount: d.brokenCopyCount ?? 0,
    smallTargetCount: d.smallTargetCount ?? 0,
    unlabeledControlCount: d.unlabeledControlCount ?? 0,
    deadLinkCount: d.deadLinkCount ?? 0,
    launchMetaIssueCount: d.launchMetaIssueCount ?? 0,
    seoStructureCount: d.seoStructureCount ?? 0,
    missingAltCount: d.missingAltCount ?? 0,
    missingFocusOutlineCount: d.missingFocusOutlineCount ?? 0,
    keyboardTrapCount: d.keyboardTrapCount ?? 0,
    heavyAssetCount: d.heavyAssetCount ?? 0,
    mixedContentCount: d.mixedContentCount ?? 0,
    leakedSecretCount: d.leakedSecretCount ?? 0,
    insecureFormCount: d.insecureFormCount ?? 0,
    supabaseDetected: Boolean(d.supabaseDetected),
    supabaseProjectUrl: d.supabaseProjectUrl ?? null,
    securityProbeCount: d.securityProbeCount ?? 0,
    missingSecurityHeaderCount: d.missingSecurityHeaderCount ?? 0,
    insecureCookieCount: d.insecureCookieCount ?? 0,
    missingAutocompleteCount: d.missingAutocompleteCount ?? 0,
    webVitals: d.webVitals && typeof d.webVitals === "object"
      ? d.webVitals
      : { lcpMs: null, lcpElement: null, lcpTag: null, lcpLazyLoaded: false, lcpFetchPriority: null, ttfbMs: null },
    securityHeaders: d.securityHeaders && typeof d.securityHeaders === "object"
      ? d.securityHeaders
      : { inspected: false, grade: null, present: [], missing: [], hasHsts: false, hasCsp: false, hasClickjackingDefense: false, hasNosniff: false, hasReferrerPolicy: false },
    robotsDisallowAll: Boolean(d.robotsDisallowAll),
    launchReadiness: d.launchReadiness && typeof d.launchReadiness === "object"
      ? d.launchReadiness
      : { inspected: false, hasRobotsTxt: false, blocksAllCrawlers: false, hasSitemapDirective: false, hasLlmsTxt: false },
    socialPreview: d.socialPreview && typeof d.socialPreview === "object"
      ? d.socialPreview
      : null,
    clippedElements: Array.isArray(d.clippedElements) ? d.clippedElements : [],
    occludedCtas: Array.isArray(d.occludedCtas) ? d.occludedCtas : [],
    lowContrastElements: Array.isArray(d.lowContrastElements) ? d.lowContrastElements : [],
    brokenCopyElements: Array.isArray(d.brokenCopyElements) ? d.brokenCopyElements : [],
    smallTargets: Array.isArray(d.smallTargets) ? d.smallTargets : [],
    unlabeledControls: Array.isArray(d.unlabeledControls) ? d.unlabeledControls : [],
    deadLinks: Array.isArray(d.deadLinks) ? d.deadLinks : [],
    launchMetaIssues: Array.isArray(d.launchMetaIssues) ? d.launchMetaIssues : [],
    seoStructureIssues: Array.isArray(d.seoStructureIssues) ? d.seoStructureIssues : [],
    missingAltImages: Array.isArray(d.missingAltImages) ? d.missingAltImages : [],
    missingFocusOutlines: Array.isArray(d.missingFocusOutlines) ? d.missingFocusOutlines : [],
    keyboardTraps: Array.isArray(d.keyboardTraps) ? d.keyboardTraps : [],
    heavyAssets: Array.isArray(d.heavyAssets) ? d.heavyAssets : [],
    mixedContentItems: Array.isArray(d.mixedContentItems) ? d.mixedContentItems : [],
    leakedSecrets: Array.isArray(d.leakedSecrets) ? d.leakedSecrets : [],
    insecureForms: Array.isArray(d.insecureForms) ? d.insecureForms : [],
    securityProbes: Array.isArray(d.securityProbes) ? d.securityProbes : [],
    missingSecurityHeaders: Array.isArray(d.missingSecurityHeaders) ? d.missingSecurityHeaders : [],
    insecureCookies: Array.isArray(d.insecureCookies) ? d.insecureCookies : [],
    missingAutocompleteInputs: Array.isArray(d.missingAutocompleteInputs) ? d.missingAutocompleteInputs : []
  };
}

const MAX_BODY_BYTES = 256 * 1024;
const RUN_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

function safeJsonForScript(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (ch) => ({
    "<": "\\u003c",
    ">": "\\u003e",
    "&": "\\u0026",
    "\u2028": "\\u2028",
    "\u2029": "\\u2029"
  })[ch]);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectPromise(Object.assign(new Error("Request body too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolvePromise(raw ? JSON.parse(raw) : {});
      } catch {
        rejectPromise(Object.assign(new Error("Invalid JSON request body"), { statusCode: 400 }));
      }
    });
    req.on("error", rejectPromise);
  });
}

function tokensEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ""), "utf8");
  const bufB = Buffer.from(String(b ?? ""), "utf8");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return timingSafeEqual(bufA, bufB);
}

function isAllowedHost(hostHeader, port) {
  if (!hostHeader) return false;
  const h = String(hostHeader).trim().toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
}

function isAllowedOrigin(originHeader, port) {
  if (!originHeader) return true;
  const o = String(originHeader).trim().toLowerCase();
  return o === `http://127.0.0.1:${port}` || o === `http://localhost:${port}`;
}

function makeRunId(prefix) {
  const ts = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  return `${prefix}-${ts}-${randomBytes(3).toString("hex")}`;
}

async function atomicWriteJson(filePath, data) {
  await mkdir(resolve(filePath, ".."), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  await rename(tmp, filePath);
}

async function loadDecisions(decisionsPath) {
  try {
    const raw = JSON.parse(await readFile(decisionsPath, "utf8"));
    return Array.isArray(raw?.decisions) ? raw.decisions : [];
  } catch {
    return [];
  }
}

async function listRuns(runsDir) {
  try {
    const entries = await readdir(runsDir, { withFileTypes: true });
    const items = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !RUN_ID_RE.test(entry.name)) continue;
      const runDir = join(runsDir, entry.name);
      const cmpPath = join(runDir, "compare.json");
      const auditPath = join(runDir, "audit.json");
      const shipPath = join(runDir, "ship.json");
      const linksPath = join(runDir, "links.json");
      const evPath = join(runDir, "evidence.json");
      try {
        const ship = JSON.parse(await readFile(shipPath, "utf8"));
        const info = await stat(shipPath);
        items.push({
          runId: entry.name,
          name: ship.targetUrl ?? ship.afterOrigin ?? entry.name,
          kind: "proofrun-ship-check",
          status: ship.status ?? "PASSED",
          verdict: ship.verdict ?? "PASS",
          shipDecision: ship.shipDecision ?? (ship.verdict === "PASS" ? "SHIP_READY" : "DO_NOT_SHIP"),
          healthScore: ship.healthScore ?? 100,
          grade: ship.grade ?? "A",
          demoSample: false,
          stepsCount: Array.isArray(ship.pillars) ? ship.pillars.length : 0,
          capturedAt: ship.capturedAt ?? info.mtime.toISOString(),
          mtimeMs: info.mtimeMs
        });
        continue;
      } catch {}
      try {
        const links = JSON.parse(await readFile(linksPath, "utf8"));
        const info = await stat(linksPath);
        items.push({
          runId: entry.name,
          name: links.entryUrl ?? links.entryOrigin ?? entry.name,
          kind: "proofrun-link-audit",
          status: links.status ?? "PASSED",
          verdict: links.verdict ?? "PASS",
          healthScore: links.healthScore ?? 100,
          grade: links.grade ?? "A",
          demoSample: false,
          stepsCount: Number(links.linksChecked ?? 0),
          capturedAt: links.capturedAt ?? info.mtime.toISOString(),
          mtimeMs: info.mtimeMs
        });
        continue;
      } catch {}
      try {
        const cmp = JSON.parse(await readFile(cmpPath, "utf8"));
        const info = await stat(cmpPath);
        items.push({
          runId: entry.name,
          name: cmp.afterUrl ?? entry.name,
          kind: "proofrun-visual-compare",
          status: cmp.status ?? "PASSED",
          verdict: cmp.verdict ?? "PASS",
          beforeUrl: cmp.beforeUrl ?? null,
          afterUrl: cmp.afterUrl ?? null,
          demoSample: false,
          stepsCount: Array.isArray(cmp.surfaces) ? cmp.surfaces.length : 0,
          capturedAt: cmp.capturedAt ?? info.mtime.toISOString(),
          mtimeMs: info.mtimeMs
        });
        continue;
      } catch {}
      try {
        const audit = JSON.parse(await readFile(auditPath, "utf8"));
        const info = await stat(auditPath);
        items.push({
          runId: entry.name,
          name: audit.afterOrigin ?? entry.name,
          kind: "proofrun-site-audit",
          status: audit.status ?? "PASSED",
          verdict: audit.verdict ?? "PASS",
          healthScore: audit.healthScore ?? 100,
          grade: audit.grade ?? "A",
          demoSample: false,
          stepsCount: Array.isArray(audit.routes) ? audit.routes.length : 0,
          capturedAt: audit.capturedAt ?? info.mtime.toISOString(),
          mtimeMs: info.mtimeMs
        });
        continue;
      } catch {}
      try {
        const ev = JSON.parse(await readFile(evPath, "utf8"));
        const info = await stat(evPath);
        items.push({
          runId: entry.name,
          name: ev.name ?? entry.name,
          kind: ev.kind ?? "unknown",
          status: ev.status ?? "UNKNOWN",
          demoSample: Boolean(ev.demoSample),
          url: ev.url ?? null,
          stepsCount: Array.isArray(ev.steps) ? ev.steps.length : 0,
          capturedAt: ev.fingerprint?.capturedAt ?? info.mtime.toISOString(),
          mtimeMs: info.mtimeMs
        });
      } catch {}
    }
    items.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return items.slice(0, 30);
  } catch {
    return [];
  }
}

function paintRect(rgba, w, h, rx, ry, rw, rh, [r, g, b]) {
  const x0 = Math.max(0, Math.floor(rx));
  const y0 = Math.max(0, Math.floor(ry));
  const x1 = Math.min(w, Math.ceil(rx + rw));
  const y1 = Math.min(h, Math.ceil(ry + rh));
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * w + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = 255;
    }
  }
}

async function generateInstantAuditDemo({ outDir, lang = "en" }) {
  const screensDir = join(outDir, "screens");
  await mkdir(screensDir, { recursive: true });

  const dW = 640;
  const dH = 400;
  const dRgba = Buffer.alloc(dW * dH * 4, 248);
  paintRect(dRgba, dW, dH, 0, 0, dW, 48, [25, 31, 40]);
  paintRect(dRgba, dW, dH, 40, 72, 560, 140, [255, 255, 255]);
  paintRect(dRgba, dW, dH, 60, 108, 220, 32, [254, 226, 226]);
  paintRect(dRgba, dW, dH, 60, 158, 320, 22, [229, 231, 235]);
  paintRect(dRgba, dW, dH, 40, 250, 200, 48, [27, 100, 218]);
  paintRect(dRgba, dW, dH, 0, 272, dW, 128, [30, 41, 59]);
  const desktopPng = encodePngRgba(dW, dH, dRgba);

  const desktopAnnotations = [
    {
      id: 1,
      severity: "blocker",
      kind: "cta-occluded",
      labelKo: "결제 CTA 버튼이 쿠키 배너에 가려짐",
      labelEn: "Checkout CTA button occluded by sticky cookie banner",
      selector: "button#pay-now",
      detail: "button#pay-now covered by div.cookie-banner at 140,274",
      rect: { x: 40, y: 250, width: 200, height: 48 }
    },
    {
      id: 2,
      severity: "blocker",
      kind: "broken-copy",
      labelKo: "가격 영역에 $NaN 토큰 노출",
      labelEn: "Leaked $NaN runtime token in price summary",
      selector: ".price-total",
      detail: 'Leaked "$NaN" in "Total: $NaN / mo"',
      rect: { x: 60, y: 108, width: 220, height: 32 }
    },
    {
      id: 3,
      severity: "major",
      kind: "low-contrast",
      labelKo: "부가세 안내 텍스트 WCAG 대비 부족 (2.1:1)",
      labelEn: "VAT helper text fails WCAG AA contrast (2.1:1 < 4.5:1)",
      selector: "p.vat-note",
      detail: "ratio 2.1:1 < 4.5:1 (#b8c0cc on #ffffff)",
      rect: { x: 60, y: 158, width: 320, height: 22 }
    }
  ];
  const desktopAnnotated = renderAnnotatedDefectPng(desktopPng, desktopAnnotations, { viewport: { width: dW, height: dH } }).pngBuffer;

  const mW = 390;
  const mH = 520;
  const mRgba = Buffer.alloc(mW * mH * 4, 248);
  paintRect(mRgba, mW, mH, 0, 0, mW, 52, [25, 31, 40]);
  paintRect(mRgba, mW, mH, 20, 80, 350, 180, [255, 255, 255]);
  paintRect(mRgba, mW, mH, 24, 300, 366, 56, [254, 226, 226]);
  const mobilePng = encodePngRgba(mW, mH, mRgba);

  const mobileAnnotations = [
    {
      id: 1,
      severity: "blocker",
      kind: "overflow",
      labelKo: "모바일 가로 넘침 +42px",
      labelEn: "Mobile horizontal overflow +42px",
      selector: "section.pricing-table",
      detail: "scrollWidth exceeds 390px viewport by 42px",
      rect: { x: 24, y: 300, width: 350, height: 56 }
    }
  ];
  const mobileAnnotated = renderAnnotatedDefectPng(mobilePng, mobileAnnotations, { viewport: { width: mW, height: mH } }).pngBuffer;

  await Promise.all([
    writeFile(join(screensDir, "01-checkout-desktop-after.png"), desktopPng),
    writeFile(join(screensDir, "01-checkout-desktop-annotated.png"), desktopAnnotated),
    writeFile(join(screensDir, "01-checkout-mobile-after.png"), mobilePng),
    writeFile(join(screensDir, "01-checkout-mobile-annotated.png"), mobileAnnotated)
  ]);

  const routes = [{
    route: "/checkout",
    afterUrl: "https://demo-shop.proofrun.dev/checkout",
    beforeUrl: null,
    verdict: "FAIL",
    surfaces: [
      {
        id: "desktop",
        labelKo: "데스크톱 (데모)",
        labelEn: "Desktop (Demo)",
        viewport: { width: dW, height: dH },
        ok: false,
        diffPixels: 0,
        totalPixels: dW * dH,
        diffRatio: 0,
        diffPercent: 0,
        overflowPx: 0,
        brokenImages: 0,
        domAudit: defaultDomAudit({
          occludedCount: 1,
          occludedCtas: [{ tag: "button", selector: "button#pay-now", text: "Pay Now", occludedBy: "div.cookie-banner", rect: { x: 40, y: 250, width: 200, height: 48 } }],
          brokenCopyCount: 1,
          brokenCopyElements: [{ selector: ".price-total", token: "$NaN", text: "Total: $NaN / mo" }],
          lowContrastCount: 1,
          lowContrastElements: [{ selector: "p.vat-note", text: "VAT excluded", contrastRatio: 2.1, requiredRatio: 4.5, foreground: "#b8c0cc", background: "#ffffff" }]
        }),
        issues: [
          { kind: "cta-occluded", titleKo: "클릭 버튼 가려짐 1개", titleEn: "1 occluded CTA button", raw: "cta-occluded: button#pay-now covered by div.cookie-banner at 140,274" },
          { kind: "broken-copy", titleKo: "깨진 텍스트 토큰 노출 1개", titleEn: "1 broken text token leak", raw: 'broken-copy: .price-total leaked "$NaN" in "Total: $NaN / mo"' },
          { kind: "low-contrast", titleKo: "텍스트 대비 부족 1개", titleEn: "1 low-contrast text element", raw: "low-contrast: p.vat-note ratio 2.1:1 < 4.5:1 (#b8c0cc on #ffffff)" }
        ],
        annotations: desktopAnnotations,
        after: { url: "https://demo-shop.proofrun.dev/checkout", status: "FAILED", screenshot: "screens/01-checkout-desktop-after.png" },
        annotatedScreenshot: "screens/01-checkout-desktop-annotated.png"
      },
      {
        id: "mobile",
        labelKo: "모바일 (데모)",
        labelEn: "Mobile (Demo)",
        viewport: { width: mW, height: mH },
        ok: false,
        diffPixels: 0,
        totalPixels: mW * mH,
        diffRatio: 0,
        diffPercent: 0,
        overflowPx: 42,
        brokenImages: 0,
        domAudit: defaultDomAudit(),
        issues: [
          { kind: "overflow", titleKo: "가로 레이아웃 넘침 +42px", titleEn: "Horizontal overflow +42px", raw: "scrollWidth exceeds viewport 390px by 42px" }
        ],
        annotations: mobileAnnotations,
        after: { url: "https://demo-shop.proofrun.dev/checkout", status: "FAILED", screenshot: "screens/01-checkout-mobile-after.png" },
        annotatedScreenshot: "screens/01-checkout-mobile-annotated.png"
      }
    ]
  }];

  const health = computeHealthScore(routes);
  const flatSurfaces = routes.flatMap((r) => r.surfaces.map((s) => ({ ...s, labelKo: `${r.route} · ${s.labelKo}`, labelEn: `${r.route} · ${s.labelEn}` })));
  const fixPrompts = buildToolPrompts({
    verdict: "FAIL",
    afterUrl: "https://demo-shop.proofrun.dev",
    afterLabel: "https://demo-shop.proofrun.dev (DEMO_SAMPLE)",
    surfaces: flatSurfaces
  });
  const body = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-site-audit",
    demoSample: true,
    verdict: "FAIL",
    status: "FAILED",
    healthScore: health.score,
    grade: health.grade,
    totalIssues: health.totalIssues,
    afterOrigin: "https://demo-shop.proofrun.dev",
    mode: "site-audit",
    capturedAt: new Date().toISOString(),
    fingerprint: { gitHead: null, dirty: false, capturedAt: new Date().toISOString() },
    routes,
    fixPrompt: fixPrompts.universal
  };
  const manifest = { ...body, artifactSha256: createHash("sha256").update(JSON.stringify(body)).digest("hex") };
  const auditPath = join(outDir, "audit.json");
  const cardPath = join(outDir, "qa-card.svg");
  await Promise.all([
    writeFile(auditPath, JSON.stringify(manifest, null, 2) + "\n", "utf8"),
    writeFile(cardPath, renderShareableQaCardSvg(manifest, { lang }), "utf8")
  ]);
  return { manifest, auditPath, cardPath, fixPrompts };
}

async function hydrateAuditRoutesWithImages(runDir, routes) {
  const out = [];
  for (const r of routes ?? []) {
    const surfaces = [];
    for (const s of r.surfaces ?? []) {
      const [afterBuf, annotatedBuf, diffBuf] = await Promise.all([
        s.after?.screenshot ? readFile(join(runDir, s.after.screenshot)).catch(() => null) : null,
        s.annotatedScreenshot ? readFile(join(runDir, s.annotatedScreenshot)).catch(() => null) : null,
        s.diffScreenshot ? readFile(join(runDir, s.diffScreenshot)).catch(() => null) : null
      ]);
      surfaces.push({
        ...s,
        annotations: Array.isArray(s.annotations) ? s.annotations : [],
        afterSrc: afterBuf ? `data:image/png;base64,${afterBuf.toString("base64")}` : null,
        annotatedSrc: annotatedBuf ? `data:image/png;base64,${annotatedBuf.toString("base64")}` : null,
        diffSrc: diffBuf ? `data:image/png;base64,${diffBuf.toString("base64")}` : null
      });
    }
    out.push({ ...r, surfaces });
  }
  return out;
}

async function loadAuditPayload(runDir, runId) {
  const auditPath = join(runDir, "audit.json");
  const manifest = JSON.parse(await readFile(auditPath, "utf8"));
  const hydratedRoutes = await hydrateAuditRoutesWithImages(runDir, manifest.routes ?? []);
  const mergedSurfaces = hydratedRoutes.flatMap((r) =>
    (r.surfaces ?? []).map((s) => ({
      ...s,
      labelKo: `${r.route} · ${s.labelKo}`,
      labelEn: `${r.route} · ${s.labelEn}`
    }))
  );
  const fixPrompts = buildToolPrompts({
    verdict: manifest.verdict,
    afterUrl: manifest.afterOrigin,
    afterLabel: manifest.afterOrigin,
    surfaces: mergedSurfaces
  });
  return {
    runId,
    verdict: manifest.verdict,
    healthScore: manifest.healthScore,
    grade: manifest.grade,
    ...(typeof manifest.minScore === "number" ? { minScore: manifest.minScore, gatePassed: manifest.gatePassed } : {}),
    ...(manifest.branding ? { branding: manifest.branding } : {}),
    ...(manifest.sitemapDiscovery ? { sitemapDiscovery: manifest.sitemapDiscovery } : {}),
    afterOrigin: manifest.afterOrigin,
    auditPath,
    scorecardPath: join(runDir, "scorecard.html"),
    fixPrompt: manifest.fixPrompt ?? fixPrompts.universal,
    fixPrompts,
    routes: hydratedRoutes
  };
}

/**
 * Build chronological health score sparkline points and run-over-run delta for Studio.
 * Filters to site audits for the active origin when present.
 */
export function buildAuditScoreTrend(runs, activeRun, limit = 8) {
  const list = Array.isArray(runs) ? runs : [];
  const activeId = typeof activeRun === "string" ? activeRun : (activeRun?.runId ?? null);
  const activeOrigin = typeof activeRun === "object" && activeRun ? (activeRun.afterOrigin ?? activeRun.name ?? null) : null;
  const activeScore = typeof activeRun === "object" && activeRun && typeof activeRun.healthScore === "number"
    ? activeRun.healthScore
    : null;

  const byId = new Map();
  for (const r of list) {
    if (!r || r.kind !== "proofrun-site-audit" || typeof r.healthScore !== "number") continue;
    const origin = r.afterOrigin ?? r.name ?? null;
    if (activeOrigin && origin && origin !== activeOrigin) continue;
    byId.set(r.runId, {
      runId: r.runId,
      healthScore: r.healthScore,
      grade: r.grade ?? "A",
      capturedAt: r.capturedAt ?? null,
      mtimeMs: typeof r.mtimeMs === "number" ? r.mtimeMs : Date.parse(r.capturedAt || "") || 0
    });
  }
  if (activeId && activeScore !== null && !byId.has(activeId)) {
    byId.set(activeId, {
      runId: activeId,
      healthScore: activeScore,
      grade: activeRun.grade ?? "A",
      capturedAt: activeRun.capturedAt ?? null,
      mtimeMs: Date.now()
    });
  }

  const sorted = [...byId.values()].sort((a, b) => (a.mtimeMs - b.mtimeMs) || a.runId.localeCompare(b.runId));
  if (sorted.length === 0) return null;
  const points = sorted.slice(-Math.max(2, limit));
  let activeIndex = activeId ? points.findIndex((p) => p.runId === activeId) : points.length - 1;
  if (activeIndex < 0) activeIndex = points.length - 1;
  const current = points[activeIndex];
  const prev = activeIndex > 0 ? points[activeIndex - 1] : null;
  const delta = prev ? current.healthScore - prev.healthScore : null;
  return {
    points,
    activeIndex,
    activeScore: current.healthScore,
    previousScore: prev ? prev.healthScore : null,
    delta
  };
}

export { buildSignOffReceipt, verifySignOffReceipt };

function escapeCsvCell(value) {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildRunExportCsv(manifest) {
  const header = [
    "run_kind",
    "target",
    "route",
    "surface",
    "verdict",
    "health_score",
    "grade",
    "diff_percent",
    "overflow_px",
    "issue_kind",
    "issue_detail"
  ];
  const rows = [header.join(",")];
  const kind = manifest?.kind ?? "proofrun-visual-compare";

  if (kind === "proofrun-monitor-ledger") {
    const entries = Array.isArray(manifest?.recentEntries) && manifest.recentEntries.length > 0
      ? manifest.recentEntries
      : (manifest?.latest ? [manifest.latest] : []);
    for (const e of entries) {
      const verdict = String(e?.verdict || "FAIL").toUpperCase();
      rows.push([
        kind,
        manifest.target ?? e?.target ?? "",
        "/",
        e?.checkedAt ?? "",
        verdict,
        e?.healthScore ?? "",
        e?.grade ?? "",
        0,
        0,
        verdict === "PASS" ? "none" : "monitor-sla-fail",
        verdict === "PASS" ? "PASS" : "SLA check failed"
      ].map(escapeCsvCell).join(","));
    }
    return rows.join("\n") + "\n";
  }

  if (kind === "proofrun-portfolio-rollup" && Array.isArray(manifest.projects)) {
    for (const proj of manifest.projects) {
      const verdict = String(proj?.verdict || "FAIL").toUpperCase();
      rows.push([
        kind,
        proj?.target ?? "",
        proj?.client || manifest.brand || "-",
        proj?.receiptStatus || "NONE",
        verdict,
        proj?.healthScore ?? "",
        proj?.grade ?? "",
        0,
        0,
        verdict === "PASS" ? "none" : "portfolio-project-fail",
        verdict === "PASS" ? "PASS" : `${proj?.totalIssues ?? 0} issue(s)`
      ].map(escapeCsvCell).join(","));
    }
    return rows.join("\n") + "\n";
  }

  if (kind === "proofrun-ship-check" && Array.isArray(manifest?.pillars)) {
    const target = manifest.targetUrl ?? manifest.afterOrigin ?? "";
    for (const p of manifest.pillars) {
      const status = String(p?.status ?? "").toUpperCase();
      const ok = typeof p?.ok === "boolean" ? p.ok : status !== "FAIL";
      const id = String(p?.id || "ship-pillar");
      rows.push([
        kind,
        target,
        id,
        p?.labelEn || p?.labelKo || id,
        status === "WARN" ? "WARN" : (ok ? "PASS" : "FAIL"),
        manifest.healthScore ?? "",
        manifest.grade ?? "",
        0,
        0,
        ok ? "none" : id,
        p?.detailEn || p?.summaryEn || p?.detailKo || p?.summaryKo || (ok ? "PASS" : "FAIL")
      ].map(escapeCsvCell).join(","));
    }
    return rows.join("\n") + "\n";
  }

  if (kind === "proofrun-site-audit" && Array.isArray(manifest.routes)) {
    for (const r of manifest.routes) {
      for (const s of r.surfaces ?? []) {
        const issues = Array.isArray(s.issues) && s.issues.length > 0 ? s.issues : [null];
        for (const iss of issues) {
          rows.push([
            kind,
            manifest.afterOrigin ?? "",
            r.route ?? "/",
            s.id ?? "",
            s.ok ? "PASS" : "FAIL",
            manifest.healthScore ?? "",
            manifest.grade ?? "",
            s.diffPercent ?? 0,
            s.overflowPx ?? 0,
            iss ? iss.kind : "none",
            iss ? iss.raw : "PASS"
          ].map(escapeCsvCell).join(","));
        }
      }
    }
    return rows.join("\n") + "\n";
  }

  if (kind === "proofrun-portfolio-rollup" && Array.isArray(manifest.projects)) {
    for (const proj of manifest.projects) {
      const verdict = String(proj?.verdict || "FAIL").toUpperCase();
      rows.push([
        kind,
        proj?.target ?? "",
        proj?.client || manifest.brand || "-",
        proj?.receiptStatus || "NONE",
        verdict,
        proj?.healthScore ?? "",
        proj?.grade ?? "",
        0,
        0,
        verdict === "PASS" ? "none" : "portfolio-project-fail",
        verdict === "PASS" ? "PASS" : `${proj?.totalIssues ?? 0} issue(s)`
      ].map(escapeCsvCell).join(","));
    }
    return rows.join("\n") + "\n";
  }

  if (kind === "proofrun-link-audit") {
    const broken = Array.isArray(manifest.brokenLinks) ? manifest.brokenLinks : [];
    const warnings = Array.isArray(manifest.warnings) ? manifest.warnings : [];
    const items = [
      ...broken.map((b) => ({
        verdict: "FAIL",
        issueKind: b?.kind === "asset" ? "broken-asset" : "broken-link",
        detail: `[${b?.status ?? "ERR"}] ${b?.url ?? ""}`,
        route: Array.isArray(b?.foundOn) && b.foundOn[0] ? b.foundOn[0] : "/"
      })),
      ...warnings.map((w) => ({
        verdict: "WARN",
        issueKind: "link-warning",
        detail: `[${w?.status ?? "WARN"}] ${w?.url ?? ""}`,
        route: Array.isArray(w?.foundOn) && w.foundOn[0] ? w.foundOn[0] : "/"
      }))
    ];
    if (items.length === 0) {
      items.push({ verdict: String(manifest.verdict || "PASS").toUpperCase(), issueKind: "none", detail: "PASS", route: "/" });
    }
    for (const item of items) {
      rows.push([
        kind,
        manifest.entryUrl ?? manifest.entryOrigin ?? "",
        item.route,
        "crawler",
        item.verdict,
        manifest.healthScore ?? "",
        manifest.grade ?? "",
        0,
        0,
        item.issueKind,
        item.detail
      ].map(escapeCsvCell).join(","));
    }
    return rows.join("\n") + "\n";
  }

  if (kind === "proofrun-url-check" || (Array.isArray(manifest?.steps) && !Array.isArray(manifest?.routes) && !Array.isArray(manifest?.surfaces))) {
    const steps = Array.isArray(manifest?.steps) ? manifest.steps : [];
    for (const step of steps) {
      const stepIssues = [];
      if (step?.pixelCheck?.isBlank) stepIssues.push({ kind: "blank", raw: step.error || "blank" });
      if (Number(step?.leakedSecretCount ?? step?.domAudit?.leakedSecretCount ?? 0) > 0) {
        const first = (step?.leakedSecrets ?? step?.domAudit?.leakedSecrets)?.[0];
        stepIssues.push({ kind: "leaked-secret", raw: first ? `${first.provider} in ${first.source}` : "leaked-secret" });
      }
      if (Number(step?.insecureFormCount ?? step?.domAudit?.insecureFormCount ?? 0) > 0) {
        const first = (step?.insecureForms ?? step?.domAudit?.insecureForms)?.[0];
        stepIssues.push({ kind: "insecure-form", raw: first ? `${first.selector} -> ${first.action}` : "insecure-form" });
      }
      if (Number(step?.keyboardTrapCount ?? step?.domAudit?.keyboardTrapCount ?? 0) > 0) {
        stepIssues.push({ kind: "keyboard-trap", raw: "keyboard-trap" });
      }
      if (Number(step?.overflowPx ?? 0) > 0) stepIssues.push({ kind: "overflow", raw: `+${step.overflowPx}px` });
      if (Number(step?.brokenImages ?? 0) > 0) stepIssues.push({ kind: "broken-image", raw: `${step.brokenImages} broken` });
      if (Number(step?.httpStatus ?? 0) >= 400 || Number(step?.networkFailureCount ?? 0) > 0) {
        stepIssues.push({ kind: "network", raw: step.error || `HTTP ${step.httpStatus ?? 0}` });
      }
      if (Number(step?.consoleCount ?? 0) > 0) stepIssues.push({ kind: "console", raw: `${step.consoleCount} console` });
      if (stepIssues.length === 0 && step?.status && step.status !== "PASSED") {
        stepIssues.push({ kind: "step-error", raw: step.error || step.status });
      }
      const list = stepIssues.length > 0 ? stepIssues : [null];
      for (const iss of list) {
        rows.push([
          kind,
          manifest?.url ?? step?.url ?? "",
          "/",
          step?.id ?? "",
          step?.status === "PASSED" && stepIssues.length === 0 ? "PASS" : "FAIL",
          "",
          "",
          0,
          step?.overflowPx ?? 0,
          iss ? iss.kind : "none",
          iss ? iss.raw : "PASS"
        ].map(escapeCsvCell).join(","));
      }
    }
    return rows.join("\n") + "\n";
  }

  for (const s of manifest?.surfaces ?? []) {
    const issues = Array.isArray(s.issues) && s.issues.length > 0 ? s.issues : [null];
    for (const iss of issues) {
      rows.push([
        kind,
        manifest.afterUrl ?? manifest.afterLabel ?? "",
        "/",
        s.id ?? "",
        s.ok ? "PASS" : "FAIL",
        "",
        "",
        s.diffPercent ?? 0,
        s.overflowPx ?? 0,
        iss ? iss.kind : "none",
        iss ? iss.raw : "PASS"
      ].map(escapeCsvCell).join(","));
    }
  }
  return rows.join("\n") + "\n";
}

export function buildRunExportMarkdown(manifest) {
  const kind = manifest?.kind ?? "proofrun-visual-compare";
  const brand = manifest?.branding?.brand || "ProofRun";
  const client = manifest?.branding?.client || null;
  const lines = [];
  if (kind === "proofrun-monitor-ledger") {
    return renderMonitorMarkdown(manifest, { lang: "en" });
  }
  if (kind === "proofrun-ship-check") {
    const pillars = Array.isArray(manifest?.pillars) ? manifest.pillars : [];
    lines.push(`# ${brand} Ship Gate — ${manifest?.targetUrl ?? manifest?.afterOrigin ?? "Site"}`);
    lines.push("");
    if (client) lines.push(`- **Client**: ${client}`);
    lines.push(`- **Verdict**: ${manifest?.verdict ?? "UNKNOWN"}${manifest?.shipDecision ? ` (\`${manifest.shipDecision}\`)` : ""}`);
    lines.push(`- **Health Score**: ${manifest?.healthScore ?? 0}/100 (Grade ${manifest?.grade ?? "?"})`);
    lines.push("");
    if (pillars.length > 0) {
      lines.push("| Pillar | Status | Summary |");
      lines.push("| --- | --- | --- |");
      for (const p of pillars) {
        const label = p?.labelEn || p?.labelKo || p?.id || "pillar";
        const status = String(p?.status ?? "").toUpperCase();
        const ok = typeof p?.ok === "boolean" ? p.ok : status !== "FAIL";
        const statusText = status === "WARN" ? "WARN" : (ok ? "PASS" : "FAIL");
        const summary = String(p?.detailEn || p?.summaryEn || p?.detailKo || p?.summaryKo || "-").replace(/\|/g, "\\|");
        lines.push(`| ${label} | ${statusText} | ${summary} |`);
      }
    }
  } else if (kind === "proofrun-link-audit") {
    const broken = Array.isArray(manifest.brokenLinks) ? manifest.brokenLinks : [];
    lines.push(`# ${brand} Link Audit — ${manifest.entryUrl ?? manifest.entryOrigin ?? "Site"}`);
    lines.push("");
    if (client) lines.push(`- **Client**: ${client}`);
    lines.push(`- **Verdict**: ${manifest.verdict ?? "UNKNOWN"}`);
    lines.push(`- **Health Score**: ${manifest.healthScore ?? 0}/100 (Grade ${manifest.grade ?? "?"})`);
    lines.push(`- **Pages Crawled**: ${manifest.pagesCrawled ?? 0} · **Links Checked**: ${manifest.linksChecked ?? 0}`);
    lines.push("");
    if (broken.length > 0) {
      lines.push("| Status | Scope | Kind | URL | Found On |");
      lines.push("| --- | --- | --- | --- | --- |");
      for (const b of broken) {
        const found = Array.isArray(b?.foundOn) ? b.foundOn.slice(0, 2).join(", ") : "-";
        lines.push(`| ${b?.status ?? "ERR"} | ${b?.isExternal ? "External" : "Internal"} | ${b?.kind ?? "link"} | \`${b?.url ?? ""}\` | ${found} |`);
      }
    } else {
      lines.push("No broken links or assets detected.");
    }
  } else if (kind === "proofrun-url-check" || (Array.isArray(manifest?.steps) && !Array.isArray(manifest?.routes) && !Array.isArray(manifest?.surfaces))) {
    lines.push(`# ${brand} URL Check — ${manifest?.url ?? "Page"}`);
    lines.push("");
    if (client) lines.push(`- **Client**: ${client}`);
    lines.push(`- **Verdict**: ${manifest?.status === "PASSED" ? "PASS" : (manifest?.status ? "FAIL" : (manifest?.verdict ?? "UNKNOWN"))}`);
    lines.push("");
    lines.push("| Surface | Status | Overflow | Issues |");
    lines.push("| --- | --- | --- | --- |");
    for (const step of manifest?.steps ?? []) {
      const kinds = [];
      if (step?.pixelCheck?.isBlank) kinds.push("`blank`");
      if (Number(step?.leakedSecretCount ?? step?.domAudit?.leakedSecretCount ?? 0) > 0) kinds.push("`leaked-secret`");
      if (Number(step?.insecureFormCount ?? step?.domAudit?.insecureFormCount ?? 0) > 0) kinds.push("`insecure-form`");
      if (Number(step?.keyboardTrapCount ?? step?.domAudit?.keyboardTrapCount ?? 0) > 0) kinds.push("`keyboard-trap`");
      if (Number(step?.overflowPx ?? 0) > 0) kinds.push("`overflow`");
      if (Number(step?.brokenImages ?? 0) > 0) kinds.push("`broken-image`");
      if (Number(step?.httpStatus ?? 0) >= 400 || Number(step?.networkFailureCount ?? 0) > 0) kinds.push("`network`");
      if (Number(step?.consoleCount ?? 0) > 0) kinds.push("`console`");
      const ok = step?.status === "PASSED" && kinds.length === 0;
      lines.push(`| ${step?.id ?? "step"} | ${ok ? "PASS" : "FAIL"} | ${step?.overflowPx ?? 0}px | ${kinds.length > 0 ? kinds.join(", ") : "None"} |`);
    }
  } else if (kind === "proofrun-site-audit" && Array.isArray(manifest.routes)) {
    lines.push(`# ${brand} Site Audit — ${manifest.afterOrigin ?? "Site"}`);
    lines.push("");
    if (client) lines.push(`- **Client**: ${client}`);
    lines.push(`- **Verdict**: ${manifest.verdict ?? "UNKNOWN"}`);
    lines.push(`- **Health Score**: ${manifest.healthScore ?? 0}/100 (Grade ${manifest.grade ?? "?"})`);
    if (typeof manifest.minScore === "number") lines.push(`- **Min Score Gate**: ${manifest.minScore}`);
    if (typeof manifest.scoreComparison?.overallDelta === "number") {
      const d = manifest.scoreComparison.overallDelta;
      const deltaStr = `${d > 0 ? `+${d}` : d} pts`;
      const baseNote = typeof manifest.scoreComparison.baselineScore === "number" ? ` (vs baseline ${manifest.scoreComparison.baselineScore})` : "";
      lines.push(`- **Score Delta**: ${deltaStr}${baseNote}`);
    }
    lines.push(`- **Routes**: ${manifest.routes.length}`);
    lines.push("");
    lines.push("| Route | Surface | Status | Diff % | Overflow | Issues |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const r of manifest.routes) {
      for (const s of r.surfaces ?? []) {
        const issueSummary = (s.issues ?? []).length > 0
          ? s.issues.map((i) => `\`${i.kind}\``).join(", ")
          : "None";
        lines.push(`| \`${r.route}\` | ${s.id} | ${s.ok ? "PASS" : "FAIL"} | ${s.diffPercent ?? 0}% | ${s.overflowPx ?? 0}px | ${issueSummary} |`);
      }
    }
  } else {
    lines.push(`# ${brand} Visual Compare — ${manifest?.afterUrl ?? manifest?.afterLabel ?? "Page"}`);
    lines.push("");
    if (client) lines.push(`- **Client**: ${client}`);
    lines.push(`- **Verdict**: ${manifest?.verdict ?? "UNKNOWN"}`);
    if (manifest?.beforeUrl) lines.push(`- **Before**: ${manifest.beforeUrl}`);
    if (manifest?.afterUrl) lines.push(`- **After**: ${manifest.afterUrl}`);
    lines.push("");
    lines.push("| Surface | Status | Diff % | Overflow | Issues |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const s of manifest?.surfaces ?? []) {
      const issueSummary = (s.issues ?? []).length > 0
        ? s.issues.map((i) => `\`${i.kind}\``).join(", ")
        : "None";
      lines.push(`| ${s.id} | ${s.ok ? "PASS" : "FAIL"} | ${s.diffPercent ?? 0}% | ${s.overflowPx ?? 0}px | ${issueSummary} |`);
    }
  }
  const fixPrompt = manifest?.fixPrompt?.en ?? manifest?.fixPrompt?.ko ?? null;
  if (fixPrompt) {
    lines.push("", "## AI Fix Prompt", "", "```text", fixPrompt.trim(), "```");
  }
  return lines.join("\n") + "\n";
}

async function loadComparePayload(runDir, runId) {
  const cmpPath = join(runDir, "compare.json");
  const manifest = JSON.parse(await readFile(cmpPath, "utf8"));
  const prKo = await readFile(join(runDir, "pr-comment.md"), "utf8").catch(() => "");
  const surfaces = [];
  for (const s of manifest.surfaces ?? []) {
    const [bBuf, aBuf, dBuf] = await Promise.all([
      readFile(join(runDir, s.before.screenshot)).catch(() => null),
      readFile(join(runDir, s.after.screenshot)).catch(() => null),
      readFile(join(runDir, s.diffScreenshot)).catch(() => null)
    ]);
    surfaces.push({
      id: s.id,
      labelKo: s.labelKo,
      labelEn: s.labelEn,
      ok: s.ok,
      diffPercent: s.diffPercent,
      aaPixels: s.aaPixels ?? 0,
      diffBounds: s.diffBounds ?? null,
      diffRegions: Array.isArray(s.diffRegions) ? s.diffRegions : [],
      regionSummary: s.regionSummary ?? null,
      afterBlank: s.afterBlank,
      overflowPx: s.overflowPx,
      domAudit: defaultDomAudit(s.domAudit),
      issues: s.issues ?? [],
      beforeSrc: bBuf ? `data:image/png;base64,${bBuf.toString("base64")}` : null,
      afterSrc: aBuf ? `data:image/png;base64,${aBuf.toString("base64")}` : null,
      diffSrc: dBuf ? `data:image/png;base64,${dBuf.toString("base64")}` : null
    });
  }
  const fixPrompts = buildToolPrompts(manifest);
  return {
    runId,
    verdict: manifest.verdict,
    beforeUrl: manifest.beforeUrl,
    afterUrl: manifest.afterUrl,
    prMarkdownKo: prKo,
    prMarkdownEn: prKo,
    fixPromptKo: manifest.fixPrompt?.ko ?? fixPrompts.universal.ko,
    fixPromptEn: manifest.fixPrompt?.en ?? fixPrompts.universal.en,
    fixPrompts,
    surfaces
  };
}

function serializeRunDetail(runId, model) {
  return {
    runId,
    name: model.name,
    capturedAt: model.capturedAt,
    verdict: model.verdict,
    freshness: model.freshness,
    fingerprint: model.fingerprint
      ? {
          gitHead: model.fingerprint.gitHead ?? null,
          uncommittedDiffSha256: model.fingerprint.uncommittedDiffSha256 ?? null
        }
      : null,
    artifactSha256: model.artifactSha256 ?? null,
    explanations: model.explanations ?? [],
    console: (model.console ?? []).slice(0, 30),
    networkFailures: (model.networkFailures ?? []).slice(0, 30),
    summaryKo: buildMarkdownSummary(model, { lang: "ko" }),
    summaryEn: buildMarkdownSummary(model, { lang: "en" }),
    videoPath: model.videoPath ?? null,
    steps: model.steps.map((s, idx) => ({
      index: idx + 1,
      id: s.id,
      label: s.label,
      status: s.status,
      url: s.url,
      title: s.title,
      error: s.error,
      durationMs: s.durationMs,
      brokenImages: s.brokenImages,
      imageSrc: s.media.imageDataUrl ?? null,
      imageWidth: s.media.imageWidth,
      imageHeight: s.media.imageHeight,
      pixelCheck: s.media.pixelCheck
        ? {
            isBlank: s.media.pixelCheck.isBlank,
            verdict: s.media.pixelCheck.verdict,
            dominantColorRatio: s.media.pixelCheck.dominantColorRatio,
            luminanceStdDev: s.media.pixelCheck.luminanceStdDev
          }
        : null,
      mediaMissing: s.media.mediaMissing
    }))
  };
}

function renderStudioHtml({ token, repoPath, initialLang = null }) {
  const resolvedInitial = initialLang === "ko" || initialLang === "en" ? initialLang : null;
  const boot = safeJsonForScript({ token, repoPath, initialLang: resolvedInitial });
  return `<!doctype html>
<html lang="${resolvedInitial === "ko" ? "ko" : "en"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <script>
    try {
      var s = localStorage.getItem("proofrun-theme");
      if (s === "dark") document.querySelector('meta[name="color-scheme"]').content = "dark";
    } catch (e) {}
  </script>
  <title>ProofRun Studio</title>
  <meta name="description" content="Local ProofRun QA Studio for visual diffs, DOM audits, and 1-click AI fix prompts.">
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%231b64da'/%3E%3Cpath d='M9 16.5 14 21.5 23.5 11' stroke='%23fff' stroke-width='3' stroke-linecap='round' stroke-linejoin='round' fill='none'/%3E%3C/svg%3E">
  <style>
    :root {
      color-scheme: light;
      --bg: #ffffff;
      --stage: #f7f8fa;
      --track: #f2f4f6;
      --line: #e5e8eb;
      --line-strong: #9ca3af;
      --ink: #191f28;
      --ink-2: #4b5563;
      --ink-3: #596574;
      --accent: #1b64da;
      --accent-ink: #1b64da;
      --accent-hover: #154eb0;
      --pass: #047857;
      --warn: #b45309;
      --fail: #c62828;
      --fail-bg: #fff5f5;
      --shadow-bar: 0 2px 12px rgba(15, 23, 42, .05);
      --shadow-frame: 0 12px 32px rgba(15, 23, 42, .08);
      --shadow-pill: 0 1px 2px rgba(15, 23, 42, .08);
    }
    :root:has(> head > meta[name="color-scheme"][content="dark"]) {
      color-scheme: dark;
      --bg: #111315;
      --stage: #181b1f;
      --track: #22262c;
      --line: #2a2f37;
      --line-strong: #4b5563;
      --ink: #f2f4f7;
      --ink-2: #cbd5e1;
      --ink-3: #94a3b8;
      --accent: #2563eb;
      --accent-ink: #60a5fa;
      --accent-hover: #1d4ed8;
      --pass: #34d399;
      --warn: #fbbf24;
      --fail: #f87171;
      --fail-bg: #2a181a;
      --shadow-bar: 0 4px 16px rgba(0, 0, 0, .3);
      --shadow-frame: 0 14px 36px rgba(0, 0, 0, .45);
      --shadow-pill: 0 1px 2px rgba(0, 0, 0, .4);
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body { height: 100%; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard", "Segoe UI", system-ui, sans-serif;
      word-break: keep-all;
      -webkit-font-smoothing: antialiased;
      display: flex;
      flex-direction: column;
    }

    .topbar {
      height: 52px; flex-shrink: 0;
      border-bottom: 1px solid var(--line);
      background: var(--bg);
      padding: 0 20px;
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
    }
    .tb-left, .tb-center, .tb-right { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .brand { font-size: 15px; font-weight: 800; letter-spacing: -.03em; white-space: nowrap; }
    .stat-pill {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 12.5px; font-weight: 700; padding: 4px 10px; border-radius: 999px;
      background: var(--track); color: var(--ink-2); white-space: nowrap;
    }
    .stat-pill.fail { background: var(--fail-bg); color: var(--fail); }
    .dot { width: 6px; height: 6px; border-radius: 999px; background: var(--pass); display: inline-block; flex-shrink: 0; }
    .dot.warn { background: var(--warn); }
    .dot.fail { background: var(--fail); }

    .segmented { display: inline-flex; gap: 2px; padding: 3px; background: var(--track); border-radius: 9px; }
    .seg-btn {
      font: inherit; font-size: 12.5px; font-weight: 600; border: 0; background: transparent;
      color: var(--ink-2); border-radius: 7px; padding: 5px 11px; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
      transition: none;
    }
    .seg-btn[aria-selected="true"] { background: var(--bg); color: var(--ink); box-shadow: var(--shadow-pill); }

    button, .link-btn {
      font: inherit; font-size: 12.5px; font-weight: 600; border: 0; background: transparent;
      color: var(--ink-2); border-radius: 8px; padding: 6px 10px; cursor: pointer;
      text-decoration: none; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
      min-inline-size: 32px; min-block-size: 32px;
      transition: none;
    }
    button:hover, .link-btn:hover { background: var(--track); color: var(--ink); }
    button:disabled { opacity: .55; cursor: wait; }
    button:focus-visible, .link-btn:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--accent-ink); outline-offset: 2px; }
    button.btn-accent { background: var(--accent); color: #fff; padding: 8px 16px; border-radius: 9px; font-size: 13.5px; }
    button.btn-accent:hover { background: var(--accent-hover); color: #fff; }
    button.btn-ink { background: var(--ink); color: var(--bg); padding: 6px 12px; }
    button.btn-ink:hover { opacity: .88; background: var(--ink); color: var(--bg); }
    button.btn-outline, .link-btn.btn-outline { border: 1px solid var(--line-strong); color: var(--ink); background: var(--bg); }
    .icon-btn { width: 32px; height: 32px; padding: 0; justify-content: center; }
    .tool-select {
      font: inherit; font-size: 12.5px; font-weight: 600;
      min-block-size: 32px; padding: 4px 10px; border-radius: 8px;
      border: 1px solid var(--line-strong); background: var(--bg); color: var(--ink);
      cursor: pointer;
    }

    /* Empty full-height pure-white launch state */
    .empty-view {
      flex: 1 1 auto;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      padding: 24px;
    }
    .empty-box { width: 100%; max-width: 740px; }
    .empty-box h1 {
      margin: 0 0 20px; text-align: center;
      font-size: clamp(24px, 3vw, 30px); font-weight: 700; letter-spacing: -.03em;
    }

    .compare-form {
      display: flex; align-items: center; gap: 6px;
      padding: 6px 6px 6px 14px;
      border-radius: 14px; border: 1px solid var(--line-strong);
      background: var(--bg); box-shadow: var(--shadow-bar);
    }
    .compare-form:focus-within {
      border-color: var(--accent-ink);
      box-shadow: 0 0 0 3px color-mix(in oklab, var(--accent) 18%, transparent);
    }
    .url-field {
      flex: 1 1 0; min-width: 0; min-block-size: 36px; border: 0; background: transparent; color: var(--ink);
      font: inherit; font-size: 14px; padding: 8px 6px; border-radius: 8px;
    }
    .url-field:focus-visible { outline: 2px solid var(--accent-ink); outline-offset: -2px; }
    .url-field::placeholder { color: var(--ink-3); }
    .swap-sep { color: var(--ink-3); font-weight: 600; flex-shrink: 0; user-select: none; }

    .launch-switch { display: flex; justify-content: center; margin-bottom: 16px; max-width: 100%; }
    .launch-switch .segmented { max-width: 100%; overflow-x: auto; scroll-snap-type: inline proximity; }
    .launch-switch .seg-btn { flex: 0 0 auto; white-space: nowrap; scroll-snap-align: start; }
    .links-table-wrap {
      overflow: auto; max-inline-size: 100%; max-block-size: min(420px, 60vh);
      border: 1px solid var(--line); border-radius: 10px; container-type: inline-size;
    }
    .links-table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 12.5px; text-align: left; }
    .links-table thead { position: sticky; inset-block-start: 0; z-index: 1; background: var(--stage); }
    .links-table th, .links-table td { padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
    .links-table th { font-weight: 700; color: var(--ink-2); white-space: nowrap; }
    .links-table td code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; word-break: break-all; }
    @container (width < 560px) {
      .links-table, .links-table thead, .links-table tbody, .links-table tr, .links-table th, .links-table td { display: block; }
      .links-table thead { display: none; }
      .links-table tr { padding: 8px; border-bottom: 1px solid var(--line-strong); }
      .links-table td { border: 0; padding: 3px 4px; }
    }
    .flow-form { flex-direction: column; align-items: stretch; padding: 10px 12px; gap: 8px; }
    .flow-form-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .flow-json {
      width: 100%; min-block-size: 92px; padding: 10px 12px; border-radius: 10px;
      border: 1px solid var(--line); background: var(--stage); color: var(--ink);
      font: 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; resize: vertical;
    }
    .flow-json:focus-visible { outline: 2px solid var(--accent-ink); outline-offset: 2px; }
    .sr-only {
      position: absolute; clip-path: inset(50%); overflow: hidden;
      width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; white-space: nowrap;
    }
    .flow-step-row {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 8px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--bg);
      font-size: 13px;
    }
    .flow-chip {
      display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px;
      font-size: 11px; font-weight: 700; border: 1px solid var(--line-strong);
      color: var(--ink-2); background: var(--stage);
    }
    .social-sim-box {
      border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; background: var(--bg);
    }
    .social-sim-box summary {
      cursor: pointer; font-size: 13px; font-weight: 700; color: var(--ink);
      display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
      min-block-size: 30px; list-style: none;
    }
    .social-sim-box summary::-webkit-details-marker { display: none; }
    .social-tabs {
      display: flex; gap: 2px; overflow-x: auto; border-bottom: 1px solid var(--line);
      margin-top: 8px; scrollbar-width: none;
    }
    .social-tabs::-webkit-scrollbar { display: none; }
    .social-tabs [role="tab"] {
      position: relative; flex: none; min-block-size: 30px; padding: 5px 10px;
      border-radius: 6px 6px 0 0; font-size: 12px; font-weight: 700; color: var(--ink-3); background: transparent;
    }
    .social-tabs [role="tab"][aria-selected="true"] { color: var(--ink); }
    .social-tabs [role="tab"][aria-selected="true"]::after {
      content: ""; position: absolute; inset: auto 4px 0; border-block-end: 2.5px solid var(--accent);
    }
    .social-card-mock {
      margin-top: 10px; max-width: 520px; border: 1px solid var(--line); border-radius: 11px;
      overflow: hidden; background: var(--stage);
    }
    .social-card-mock[data-platform="slack"] {
      border-radius: 6px; border-inline-start: 4px solid var(--accent); background: var(--bg);
      padding: 10px 12px; display: flex; flex-direction: column; gap: 8px;
    }
    .social-card-mock[data-platform="slack"] .social-card-meta { padding: 0; }
    .social-card-mock[data-platform="slack"] .social-card-title { color: var(--accent-ink); }
    .social-card-mock[data-platform="slack"] .social-card-thumb { border: 1px solid var(--line); border-radius: 6px; max-width: 280px; }
    .social-card-mock[data-platform="linkedin"] { border-radius: 6px; }
    .social-card-mock[data-platform="kakao"] { max-width: 290px; border-radius: 14px; background: var(--bg); }
    .social-card-thumb {
      display: block; width: 100%; aspect-ratio: 1200 / 630; object-fit: cover;
      border-bottom: 1px solid var(--line); background: var(--track);
    }
    .social-card-warn {
      padding: 12px 14px; border-bottom: 1px dashed var(--line-strong);
      background: var(--fail-bg); color: var(--fail); font-size: 12.5px; font-weight: 600; overflow-wrap: anywhere;
    }
    .social-card-meta { padding: 10px 12px; display: flex; flex-direction: column; gap: 3px; }
    .social-card-host { font-size: 11.5px; font-weight: 600; color: var(--ink-3); text-transform: uppercase; }
    .social-card-title { font-size: 14px; font-weight: 700; color: var(--ink); line-height: 1.35; overflow-wrap: anywhere; }
    .social-card-desc { font-size: 12.5px; color: var(--ink-2); line-height: 1.45; overflow-wrap: anywhere; }
    .social-kakao-cta {
      padding: 8px 12px; border-top: 1px solid var(--line); text-align: center;
      font-size: 12px; font-weight: 700; color: var(--ink); background: var(--stage);
    }
    .social-foot-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
    .form-meta {
      margin-top: 12px; display: flex; justify-content: space-between; align-items: center;
      gap: 12px; flex-wrap: wrap; font-size: 13px; color: var(--ink-2);
    }
    .form-left { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
    .chk { display: inline-flex; align-items: center; gap: 6px; min-block-size: 32px; cursor: pointer; }
    .chk input[type="checkbox"] { min-inline-size: 24px; min-block-size: 24px; width: 24px; height: 24px; margin: 0; accent-color: var(--accent); cursor: pointer; }
    input[type="checkbox"][switch] { width: 38px; height: 24px; min-inline-size: 38px; min-block-size: 24px; }
    input[type="checkbox"][switch].switch-fallback {
      appearance: none;
      width: 38px; height: 24px; border-radius: 999px;
      background: var(--line-strong); position: relative;
      transition: background .15s ease;
    }
    input[type="checkbox"][switch].switch-fallback::after {
      content: ""; position: absolute; top: 4px; left: 4px;
      width: 16px; height: 16px; border-radius: 999px; background: #fff;
      box-shadow: 0 1px 2px rgba(15, 23, 42, .25);
      transition: transform .15s ease;
    }
    input[type="checkbox"][switch].switch-fallback:checked { background: var(--accent); }
    input[type="checkbox"][switch].switch-fallback:checked::after { transform: translateX(14px); }
    .base-pill { color: var(--accent-ink); font-weight: 600; padding: 4px 10px; }
    .busy-msg { font-size: 12.5px; color: var(--ink-3); }

    .err-bar {
      margin-top: 12px; padding: 10px 14px; border-radius: 10px;
      background: var(--fail-bg); color: var(--fail); font-size: 13px;
    }

    /* Compact docked command strip once comparing */
    .dock-bar {
      flex-shrink: 0;
      border-bottom: 1px solid var(--line);
      background: var(--bg);
      padding: 8px 20px;
      display: flex; align-items: center; justify-content: center; gap: 10px;
    }
    .dock-bar .compare-form {
      width: 100%; max-width: 820px; padding: 4px 4px 4px 12px; border-radius: 10px; box-shadow: none;
    }
    .dock-bar .url-field { font-size: 13px; padding: 5px 4px; }
    .dock-bar button.btn-accent { padding: 6px 14px; font-size: 12.5px; border-radius: 7px; }

    /* 90% Viewport Pure Visual Workspace */
    .workspace {
      flex: 1 1 auto;
      background: var(--stage);
      padding: 18px 20px;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 14px;
      min-height: 0;
      overflow: auto;
    }
    .compare-frame {
      position: relative;
      display: inline-block;
      max-width: min(100%, 1280px);
      max-height: calc(100vh - 160px);
      border-radius: 12px;
      overflow: hidden;
      background: #ffffff;
      border: 1px solid var(--line);
      box-shadow: var(--shadow-frame);
      user-select: none;
      touch-action: pan-y;
      --split: 50%;
    }
    .compare-frame img {
      display: block; max-width: 100%; max-height: calc(100vh - 160px);
      width: auto; height: auto; pointer-events: none;
    }
    .layer-before {
      position: absolute; inset: 0;
      clip-path: inset(0 calc(100% - var(--split)) 0 0);
    }
    .layer-before img { width: 100%; height: 100%; object-fit: cover; object-position: top left; }
    .divider {
      position: absolute; top: 0; bottom: 0; left: var(--split);
      width: 2px; background: var(--accent); transform: translateX(-1px);
      pointer-events: none;
    }
    .handle {
      position: absolute; top: 50%; left: var(--split);
      transform: translate(-50%, -50%);
      width: 36px; height: 36px; border-radius: 999px;
      background: #ffffff; color: #191f28;
      border: 1px solid rgba(15, 23, 42, .14);
      box-shadow: 0 4px 14px rgba(15, 23, 42, .18);
      display: flex; align-items: center; justify-content: center;
      cursor: ew-resize;
    }
    .corner-tag {
      position: absolute; bottom: 12px;
      padding: 3px 9px; border-radius: 6px;
      background: rgba(25, 31, 40, .74); color: #ffffff;
      font-size: 11.5px; font-weight: 600;
      pointer-events: none; transition: opacity .15s ease;
    }
    .corner-tag.left { left: 12px; }
    .corner-tag.right { right: 12px; }
    .compare-frame.dragging .corner-tag { opacity: 0; }
    .range-a11y {
      position: absolute; inset: 0; width: 100%; height: 100%;
      margin: 0; opacity: 0; cursor: ew-resize;
    }

    .side-grid {
      width: 100%; max-width: 1360px;
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px;
      align-items: start;
    }
    .side-col { display: flex; flex-direction: column; gap: 6px; align-items: center; }
    .side-label { font-size: 12px; font-weight: 600; color: var(--ink-3); }
    .shot-btn {
      padding: 0; border-radius: 12px; overflow: hidden;
      border: 1px solid var(--line); background: #ffffff;
      box-shadow: var(--shadow-frame); cursor: zoom-in;
      max-width: 100%;
    }
    .shot-btn:hover { background: #ffffff; }
    .shot-btn img { display: block; max-width: 100%; max-height: calc(100vh - 190px); width: auto; height: auto; }

    .issues-bar {
      width: 100%; max-width: 1040px;
      background: var(--bg); border: 1px solid var(--line);
      border-radius: 12px; padding: 12px 16px;
      display: flex; flex-direction: column; gap: 8px;
    }
    .issue-item {
      display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap;
      font-size: 13px; border-left: 3px solid var(--fail); padding-left: 10px;
    }
    .issue-item strong { color: var(--fail); font-weight: 700; }
    .issue-item code { font: 12px ui-monospace, monospace; color: var(--ink-3); overflow-wrap: anywhere; }
    .swatch-row { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ink-2); }
    .swatch { width: 12px; height: 12px; border-radius: 3px; border: 1px solid var(--line-strong); display: inline-block; }
    .audit-card {
      width: 100%; max-width: 1040px;
      background: var(--bg); border: 1px solid var(--line);
      border-radius: 14px; padding: 20px;
      display: flex; flex-direction: column; gap: 16px;
    }
    .audit-head { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; }
    .score-cluster { display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .score-ring {
      display: inline-flex; align-items: baseline; gap: 8px;
      padding: 8px 14px; border-radius: 12px; background: var(--track);
      font-weight: 800; font-size: 24px; letter-spacing: -.03em; color: var(--ink);
    }
    .score-ring.pass { color: var(--pass); }
    .score-ring.fail { color: var(--fail); background: var(--fail-bg); }
    .score-spark {
      display: inline-flex; align-items: center; gap: 8px;
      padding: 6px 10px; border-radius: 10px;
      border: 1px solid var(--line); background: var(--stage);
    }
    .score-spark-svg { display: block; overflow: visible; }
    .score-delta {
      display: inline-flex; align-items: center;
      font-size: 12px; font-weight: 700; padding: 3px 8px; border-radius: 999px;
      background: var(--track); color: var(--ink-3); white-space: nowrap;
    }
    .score-delta.up { color: var(--pass); background: var(--track); }
    .score-delta.down { color: var(--fail); background: var(--fail-bg); }
    .score-delta.flat { color: var(--ink-3); background: var(--track); }
    .route-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
    .route-box {
      border: 1px solid var(--line); border-radius: 12px; padding: 14px;
      background: var(--stage); display: flex; flex-direction: column; gap: 10px;
    }
    .route-box-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; font-weight: 700; }
    .surf-gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
    .surf-shot-card {
      border: 1px solid var(--line); border-radius: 10px; background: var(--bg);
      padding: 8px; display: flex; flex-direction: column; gap: 8px;
    }
    .surf-shot-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 12px; color: var(--ink-2); font-weight: 600; }
    .pin-stage { position: relative; border-radius: 8px; overflow: hidden; border: 1px solid var(--line); background: var(--stage); }
    .pin-stage img { display: block; width: 100%; height: auto; cursor: zoom-in; }
    .pin-dot {
      position: absolute; transform: translate(-50%, -50%);
      width: 24px; height: 24px; min-inline-size: 24px; min-block-size: 24px;
      padding: 0; border-radius: 999px; border: 2px solid #ffffff;
      color: #ffffff; font-size: 11px; font-weight: 800; justify-content: center;
      background: #c62828; box-shadow: 0 2px 6px rgba(0, 0, 0, .35); cursor: pointer;
    }
    .pin-dot.major { background: #b45309; }
    .pin-dot.minor { background: #1b64da; }
    .pin-dot[aria-pressed="true"] { transform: translate(-50%, -50%) scale(1.18); box-shadow: 0 0 0 3px var(--accent-ink); }
    .pin-inspector {
      border: 1px solid var(--line); border-left: 3px solid var(--fail); border-radius: 8px;
      background: var(--stage); padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; font-size: 12px;
    }
    .pin-inspector code { font: 11.5px ui-monospace, monospace; color: var(--ink-3); overflow-wrap: anywhere; }
    .prompt-row {
      display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
      margin-top: 6px; padding-top: 10px; border-top: 1px solid var(--line);
    }

    dialog.lightbox {
      max-width: min(95vw, 1360px); max-height: 92vh;
      border: 1px solid var(--line); border-radius: 14px; padding: 14px;
      background: var(--bg); color: var(--ink); box-shadow: 0 24px 60px rgba(0,0,0,.22);
    }
    dialog.lightbox:modal { overscroll-behavior: contain; }
    dialog.lightbox::backdrop { background: rgba(15, 23, 42, .56); backdrop-filter: blur(4px); overflow: hidden; overscroll-behavior: contain; }
    .lb-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
    .lb-head h1 { margin: 0; font-size: 14px; font-weight: 700; }
    .lb-img { max-width: 100%; max-height: 80vh; display: block; margin: 0 auto; border-radius: 8px; background: #fff; border: 1px solid var(--line); }

    .toast {
      position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%);
      background: var(--ink); color: var(--bg); padding: 8px 16px;
      border-radius: 999px; font-size: 12.5px; font-weight: 600;
    }
    .studio-more {
      width: 100%; margin-top: 6px; border-top: 1px solid var(--line); padding-top: 10px;
    }
    .studio-more > summary {
      cursor: pointer; font-size: 12.5px; font-weight: 700; color: var(--ink-2);
      list-style: none; display: inline-flex; align-items: center; gap: 6px; padding: 4px 0;
    }
    .studio-more > summary::-webkit-details-marker { display: none; }
    .studio-more > summary::after { content: "▾"; font-size: 11px; }
    .studio-more[open] > summary::after { content: "▴"; }
    .studio-more-body {
      display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin-top: 10px;
    }
    .studio-more:not([open]) .studio-more-body { display: none; }
    .hero-sub {
      margin: -6px 0 18px; color: var(--ink-2); font-size: 14px; line-height: 1.5;
    }
    @media (max-width: 820px) {
      .topbar { height: auto; padding: 10px 12px; flex-wrap: wrap; }
      .compare-form { flex-direction: column; align-items: stretch; padding: 10px; gap: 6px; }
      .compare-form .url-field + .url-field,
      .compare-form .swap-sep + .url-field { border-top: 1px solid var(--line); border-radius: 0; padding-top: 10px; }
      #auditRoutesInput { max-width: none !important; width: 100%; }
      .compare-form button[type="submit"] { justify-content: center; width: 100%; }
      .swap-sep { display: none; }
      .side-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
<header class="topbar">
  <div class="tb-left">
    <span class="brand">ProofRun</span>
    <select id="historySelect" class="tool-select" hidden aria-label="Run history"></select>
    <span class="stat-pill" id="statPill" hidden><span class="dot" id="statDot"></span><span id="statText"></span></span>
    <span class="stat-pill" id="noBrowserPill" hidden><span class="dot warn"></span><span data-i18n="noBrowser">브라우저 없음</span></span>
  </div>
  <div class="tb-center" id="compareControls" hidden>
    <div class="segmented" role="tablist" id="modeTabs">
      <button type="button" class="seg-btn" role="tab" aria-selected="true" data-mode="slider" data-i18n="mSlider">슬라이더</button>
      <button type="button" class="seg-btn" role="tab" aria-selected="false" data-mode="side" data-i18n="mSide">나란히</button>
      <button type="button" class="seg-btn" role="tab" aria-selected="false" data-mode="diff" data-i18n="mDiff">차이 강조</button>
    </div>
    <div class="segmented" role="tablist" id="surfaceTabs"></div>
  </div>
  <div class="tb-right">
    <button type="button" id="copyPrBtn" class="btn-ink" hidden data-i18n="copyPr">PR 복사</button>
    <a id="downloadLink" class="link-btn btn-outline" download hidden data-i18n="downloadHtml">HTML 저장</a>
    <button type="button" id="langBtn">EN</button>
    <button type="button" id="themeBtn" class="icon-btn" aria-label="테마 전환">
      <svg id="themeIcon" aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
    </button>
  </div>
</header>

<section id="dockBar" class="dock-bar" hidden>
  <form id="dockForm" class="compare-form">
    <input id="dockBefore" class="url-field" type="url" placeholder="Before URL" aria-label="Before URL">
    <span class="swap-sep" aria-hidden="true">→</span>
    <input id="dockAfter" class="url-field" type="url" placeholder="After URL" aria-label="After URL" required>
    <button type="submit" id="dockCompareBtn" class="btn-accent" data-i18n="compareBtn">비교</button>
  </form>
  <button type="button" id="dockAuditBtn" class="btn-outline" data-i18n="runAuditShort">사이트 진단</button>
  <button type="button" id="dockBaselineBtn" data-i18n="saveBaselineShort">기준 저장</button>
</section>

<main id="mainCanvas" style="flex:1 1 auto;display:flex;flex-direction:column;min-height:0">
<section id="emptyView" class="empty-view">
  <div class="empty-box">
    <h1 id="heroHeading" data-i18n="title">Proof, not vibes.</h1>
    <p class="hero-sub" data-i18n="heroSub">주소 하나만 입력하면 내 브라우저에서 바로 검사하고 AI 수정 요청을 만듭니다.</p>
    <div class="launch-switch">
      <div class="segmented" role="tablist" id="launchTabs" aria-label="Studio mode">
        <button type="button" class="seg-btn" role="tab" aria-selected="true" data-launch="compare" data-i18n="tabCompare">전후 비교</button>
        <button type="button" class="seg-btn" role="tab" aria-selected="false" data-launch="audit" data-i18n="tabAudit">사이트 진단</button>
        <button type="button" class="seg-btn" role="tab" aria-selected="false" data-launch="flow" data-i18n="tabFlow">플로우</button>
        <button type="button" class="seg-btn" role="tab" aria-selected="false" data-launch="monitor" data-i18n="tabMonitor">모니터</button>
        <button type="button" class="seg-btn" role="tab" aria-selected="false" data-launch="portfolio" data-i18n="tabPortfolio">포트폴리오</button>
        <button type="button" class="seg-btn" role="tab" aria-selected="false" data-launch="links" data-i18n="tabLinks">링크 검사</button>
      </div>
    </div>
    <form id="emptyForm" class="compare-form">
      <input id="beforeInput" class="url-field" type="url" placeholder="Before URL" aria-label="Before URL">
      <span class="swap-sep" aria-hidden="true">→</span>
      <input id="afterInput" class="url-field" type="url" placeholder="After URL" aria-label="After URL" required>
      <button type="submit" id="compareBtn" class="btn-accent" data-i18n="compareBtn">비교</button>
    </form>
    <form id="auditForm" class="compare-form" hidden>
      <input id="auditUrlInput" class="url-field" type="url" placeholder="https://your-app.example.com" aria-label="Site URL" required>
      <span class="swap-sep" aria-hidden="true">|</span>
      <input id="auditRoutesInput" class="url-field" type="text" placeholder="/, /pricing" aria-label="Routes" style="max-width:210px">
      <button type="submit" id="auditBtn" class="btn-accent" data-i18n="runAuditBtn">진단 실행</button>
    </form>
    <form id="linksForm" class="compare-form" hidden>
      <input id="linksUrlInput" class="url-field" type="url" placeholder="https://your-site.example.com" aria-label="Crawl entry URL" required>
      <span class="swap-sep" aria-hidden="true">|</span>
      <select id="linksMaxPagesSelect" class="tool-select" aria-label="Max pages to crawl">
        <option value="5">5 pages</option>
        <option value="10" selected>10 pages</option>
        <option value="20">20 pages</option>
        <option value="50">50 pages</option>
      </select>
      <label for="linksExternalOpt" class="chk" style="padding:0 6px"><input type="checkbox" id="linksExternalOpt"> <span data-i18n="linksExternalOpt">외부 링크</span></label>
      <button type="submit" id="linksRunBtn" class="btn-accent" data-i18n="runLinksBtn">링크 검사</button>
    </form>
    <form id="flowForm" class="compare-form flow-form" hidden>
      <div class="flow-form-row">
        <input id="flowUrlInput" class="url-field" type="url" placeholder="Target URL override (optional)" aria-label="Target URL override">
        <label class="base-pill" style="cursor:pointer" for="flowFileInput"><span data-i18n="loadFlowFile">JSON 열기</span><input id="flowFileInput" type="file" accept=".json,application/json" class="sr-only"></label>
        <button type="button" id="flowSampleBtn" class="base-pill" data-i18n="loadSampleFlow">샘플 플로우</button>
        <button type="submit" id="flowRunBtn" class="btn-accent" data-i18n="runFlowBtn">플로우 재실행</button>
      </div>
      <textarea id="flowJsonInput" class="flow-json" rows="4" aria-label="Vibe Flow JSON" placeholder='{"kind":"proofrun-flow","name":"Signup & Checkout","startUrl":"https://your-app.example.com","steps":[{"action":"click","locator":{"role":"button","name":"Start Free Trial"}}]}'></textarea>
    </form>
    <form id="monitorForm" class="compare-form" hidden>
      <input id="monitorUrlInput" class="url-field" type="url" placeholder="https://prod.example.com" aria-label="Monitor URL" required>
      <span class="swap-sep" aria-hidden="true">|</span>
      <select id="monitorRetriesSelect" class="tool-select" aria-label="Retry count">
        <option value="0">Retries: 0</option>
        <option value="1" selected>Retries: 1</option>
        <option value="2">Retries: 2</option>
      </select>
      <button type="submit" id="monitorBtn" class="btn-accent" data-i18n="runMonitorBtn">SLA 점검</button>
    </form>
    <form id="portfolioForm" class="compare-form flow-form" hidden>
      <div class="flow-form-row">
        <input id="portfolioBrandInput" class="url-field" type="text" placeholder="Brand (e.g. Soluni)" aria-label="Brand name">
        <span class="swap-sep" aria-hidden="true">|</span>
        <input id="portfolioTitleInput" class="url-field" type="text" placeholder="Portfolio Title (optional)" aria-label="Portfolio title" style="max-width:220px">
        <button type="submit" id="portfolioBtn" class="btn-accent" data-i18n="runPortfolioBtn">포트폴리오 생성</button>
      </div>
      <textarea id="portfolioUrlsInput" class="flow-json" rows="3" aria-label="Batch URLs (optional)" placeholder="선택: 여러 URL을 한 줄씩 붙여넣어 원클릭 일괄 QA (예: Acme | https://acme.example.com) · 비워두면 기존 진단 기록을 집계합니다"></textarea>
    </form>
    <div class="form-meta">
      <div class="form-left">
        <label for="mobileOpt" id="mobileWrap" class="chk"><input type="checkbox" id="mobileOpt" checked> <span data-i18n="mobileOpt">모바일 포함</span></label>
        <button type="button" id="shipGateBtn" class="btn-ink" hidden data-i18n="runShipBtn">출시 최종 검증</button>
        <button type="button" id="auditDemoBtn" class="base-pill" hidden data-i18n="tryAuditDemo">1초 샘플 체험</button>
        <button type="button" id="baselineBtn" class="base-pill" data-i18n="saveBaseline">기준 화면 저장</button>
      </div>
      <span id="statusMsg" class="busy-msg" role="status" aria-live="polite"></span>
      <details class="studio-more" id="studioMoreOptions">
        <summary data-i18n="moreOptions">세부 옵션</summary>
        <div class="studio-more-body">
          <label for="ignoreAaOpt" id="ignoreAaWrap" class="chk"><input type="checkbox" id="ignoreAaOpt" switch aria-label="안티앨리어싱 제외"> <span data-i18n="ignoreAa">안티앨리어싱 제외</span></label>
          <label for="keyboardOpt" id="keyboardWrap" class="chk"><input type="checkbox" id="keyboardOpt" aria-label="키보드 탭 감사"> <span data-i18n="keyboardOpt">키보드 탭 감사</span></label>
          <label for="probeSecurityOpt" id="probeSecurityWrap" class="chk"><input type="checkbox" id="probeSecurityOpt" aria-label="읽기 전용 보안 점검"> <span data-i18n="probeSecurityOpt">읽기 전용 보안 점검</span></label>
          <label for="throttleSelect" id="throttleWrap" class="chk"><span data-i18n="throttleLabel">네트워크</span> <select id="throttleSelect" class="tool-select" aria-label="Network throttle"><option value="none">Normal</option><option value="4g">4G</option><option value="fast-3g">Fast 3G</option><option value="slow-3g">Slow 3G</option></select></label>
          <label for="exploreOpt" id="exploreWrap" class="chk" hidden><input type="checkbox" id="exploreOpt" aria-label="안전 자동 탐색"> <span data-i18n="exploreOpt">안전 자동 탐색</span></label>
          <label for="bothThemesOpt" id="bothThemesWrap" class="chk" hidden><input type="checkbox" id="bothThemesOpt" aria-label="라이트+다크"> <span data-i18n="bothThemesOpt">라이트+다크</span></label>
          <label for="sitemapOpt" id="sitemapWrap" class="chk" hidden><input type="checkbox" id="sitemapOpt" aria-label="Sitemap 자동 탐색"> <span data-i18n="sitemapOpt">Sitemap 자동 탐색</span></label>
          <label for="minScoreSelect" id="minScoreWrap" class="chk" hidden><span data-i18n="minScoreLabel">합격 기준</span> <select id="minScoreSelect" class="tool-select" aria-label="Minimum Health Score"><option value="">100</option><option value="90">90+</option><option value="85">85+</option><option value="80">80+</option><option value="70">70+</option></select></label>
          <button type="button" id="saveConfigBtn" class="base-pill" data-i18n="saveConfig" aria-label="설정 저장">설정 저장</button>
          <button type="button" id="setupAiBtn" class="base-pill" data-i18n="setupAi" aria-label="AI 도구 연결">AI 도구 연결</button>
        </div>
      </details>
    </div>
    <div id="errorBox" class="err-bar" hidden></div>
  </div>
</section>

<section id="workspace" class="workspace" hidden>
  <div id="stageMount" style="width:100%;display:flex;justify-content:center"></div>
  <section id="issuesBar" class="issues-bar" hidden></section>
</section>
</main>

<dialog id="lightbox" class="lightbox" closedby="any" aria-labelledby="lbTitle">
  <div class="lb-head">
    <h1 id="lbTitle">Screen</h1>
    <form method="dialog"><button type="submit" autofocus data-i18n="closeBtn">닫기</button></form>
  </div>
  <img id="lbImg" class="lb-img" alt="">
</dialog>

<div id="toast" class="toast" role="status" aria-live="polite" hidden></div>

<script>
const BOOT = ${boot};
const COPY = {
  ko: {
    title: "감이 아니라 증거로 배포하세요.",
    heroSub: "주소 하나만 입력하면 내 브라우저에서 바로 검사하고 AI 수정 요청을 만듭니다.",
    moreOptions: "세부 옵션",
    auditTitle: "사이트 자동 QA 진단",
    linksTitle: "다중 페이지 깨진 링크 검사",
    flowTitle: "사용자 플로우 자동 재실행",
    monitorTitle: "운영 사이트 연속 점검",
    portfolioTitle: "멀티 프로젝트 QA 포트폴리오",
    tabCompare: "전후 비교",
    tabAudit: "사이트 진단",
    tabLinks: "링크 검사",
    tabFlow: "플로우",
    tabMonitor: "모니터",
    tabPortfolio: "포트폴리오",
    compareBtn: "비교",
    runAuditBtn: "진단 실행",
    runShipBtn: "출시 최종 검증",
    shipping: "6대 출시 영역 최종 검증 중...",
    shipTitle: "출시 전 6대 영역 최종 검증",
    runLinksBtn: "링크 검사",
    linksExternalOpt: "외부 링크",
    crawlingLinks: "깨진 링크·에셋 크롤링 중...",
    linksClean: "깨진 링크나 깨진 에셋이 발견되지 않았습니다",
    runFlowBtn: "플로우 재실행",
    loadFlowFile: "JSON 열기",
    loadSampleFlow: "샘플 플로우",
    replayingFlow: "Vibe 플로우 재실행 중...",
    copyPlaywright: "Playwright .spec.ts 복사",
    playwrightCopied: "Playwright 테스트 코드 복사됨",
    runMonitorBtn: "SLA 점검",
    runPortfolioBtn: "포트폴리오 생성",
    buildingPortfolio: "포트폴리오 집계 중...",
    portfolioNeedAudit: "먼저 사이트 진단을 1회 이상 실행하거나 1초 샘플 진단을 실행하세요",
    openPortfolioHtml: "HTML 리포트 열기",
    openPortfolioCard: "공유 카드 SVG",
    monitoring: "SLA 점검 중...",
    pdfCert: "PDF 인증서",
    verifyReceipt: "영수증 검증",
    receiptVerified: "SHA-256 영수증 검증 통과",
    receiptInvalid: "SHA-256 영수증 검증 실패",
    runAuditShort: "사이트 진단",
    mobileOpt: "모바일 포함",
    ignoreAa: "안티앨리어싱 제외",
    exploreOpt: "안전 자동 탐색",
    keyboardOpt: "키보드 탭 감사",
    probeSecurityOpt: "보안 프로브 (읽기 전용)",
    throttleLabel: "네트워크",
    bothThemesOpt: "라이트+다크",
    sitemapOpt: "Sitemap 자동 탐색",
    minScoreLabel: "합격 기준",
    saveBaseline: "현재 화면 기준 저장",
    tryAuditDemo: "1초 샘플 진단 체험",
    saveBaselineShort: "기준 저장",
    saveConfig: "설정 저장",
    setupAi: "AI 도구 연결",
    setupAiDone: "AI IDE MCP·규칙 연결 완료",
    configSaved: "proofrun.config.json 저장됨",
    historyLabel: "최근 실행",
    noBrowser: "Chrome 미감지",
    mSlider: "슬라이더",
    mSide: "나란히",
    mDiff: "차이 강조",
    copyPr: "PR 복사",
    copyFix: "AI 수정 프롬프트 복사",
    copyIssue: "이슈 초안 복사",
    issueCopied: "이슈 초안 복사됨",
    saveReceipt: "승인 영수증 저장",
    receiptSaved: "승인 영수증 저장됨",
    saveShareCard: "공유 카드 PNG 저장",
    shareCardSaved: "공유 QA 카드 저장됨",
    showRaw: "원본 보기",
    showAnnotated: "결함 핀 보기",
    copyPinFix: "이 결함만 AI 프롬프트 복사",
    pinFixCopied: "선택한 결함 수정 프롬프트 복사됨",
    fixCopied: "AI 수정 프롬프트 복사됨",
    copyFailed: "복사 실패",
    downloadHtml: "HTML 저장",
    closeBtn: "닫기",
    capturing: "캡처 중...",
    auditing: "사이트 진단 중...",
    savingBase: "기준 저장 중...",
    baseSaved: "기준 화면 저장됨",
    baseReadyPh: "저장된 기준 사용",
    copied: "PR 마크다운 복사됨",
    unchanged: "변경 없음",
    changed: "변경",
    aaFiltered: "AA 제외",
    regions: "구역",
    blank: "빈 화면",
    overflow: "가로 넘침",
    errors: "오류",
    auditScore: "건강 점수",
    noIssues: "차단할 UI 결함이 없습니다",
    aiToolLabel: "AI 도구",
    before: "Before",
    after: "After"
  },
  en: {
    title: "Proof, not vibes.",
    heroSub: "Enter any URL to inspect visual breaks and UI clutter locally, then copy a 1-click AI fix request.",
    moreOptions: "More Options",
    auditTitle: "Automated Site QA Audit",
    linksTitle: "Broken Link & Asset Check",
    flowTitle: "User Flow Replay",
    monitorTitle: "Continuous Site Monitor",
    portfolioTitle: "Multi-Project QA Portfolio",
    tabCompare: "Visual Diff",
    tabAudit: "Site Audit",
    tabLinks: "Links",
    tabFlow: "Flow",
    tabMonitor: "Monitor",
    tabPortfolio: "Portfolio",
    compareBtn: "Compare",
    runAuditBtn: "Run Audit",
    runShipBtn: "Run Ship Check",
    shipping: "Running 6-pillar Ship Check...",
    shipTitle: "Pre-Launch 6-Pillar Ship Check",
    runLinksBtn: "Crawl Links",
    linksExternalOpt: "External links",
    crawlingLinks: "Crawling links & assets...",
    linksClean: "Zero broken links or assets found",
    runFlowBtn: "Replay Flow",
    loadFlowFile: "Open JSON",
    loadSampleFlow: "Sample Flow",
    replayingFlow: "Replaying Vibe Flow...",
    copyPlaywright: "Copy Playwright .spec.ts",
    playwrightCopied: "Playwright spec copied",
    runMonitorBtn: "Run SLA Check",
    runPortfolioBtn: "Build Portfolio",
    buildingPortfolio: "Rolling up portfolio...",
    portfolioNeedAudit: "Run at least one Site Audit (or Try 1s Audit Demo) first",
    openPortfolioHtml: "Open HTML Report",
    openPortfolioCard: "Share Card SVG",
    monitoring: "Running SLA check...",
    pdfCert: "PDF Certificate",
    verifyReceipt: "Verify Receipt",
    receiptVerified: "SHA-256 receipt verified",
    receiptInvalid: "SHA-256 receipt invalid",
    runAuditShort: "Site Audit",
    mobileOpt: "Include mobile",
    ignoreAa: "Ignore anti-aliasing",
    exploreOpt: "Safe Auto-Explore",
    keyboardOpt: "Keyboard Tab Audit",
    probeSecurityOpt: "Read-Only Security Check",
    throttleLabel: "Network",
    bothThemesOpt: "Light + Dark",
    sitemapOpt: "Sitemap auto-discover",
    minScoreLabel: "Min score",
    saveBaseline: "Save baseline",
    tryAuditDemo: "Try 1s Audit Demo",
    saveBaselineShort: "Baseline",
    saveConfig: "Save config",
    setupAi: "Connect AI IDEs",
    setupAiDone: "AI IDE MCP & rules connected",
    configSaved: "Saved proofrun.config.json",
    historyLabel: "Recent runs",
    noBrowser: "Chrome not found",
    mSlider: "Slider",
    mSide: "Side by side",
    mDiff: "Diff",
    copyPr: "Copy PR",
    copyFix: "Copy AI Fix Prompt",
    copyIssue: "Copy Issue Draft",
    issueCopied: "Issue draft copied",
    saveReceipt: "Save Sign-Off Receipt",
    receiptSaved: "Sign-off receipt saved",
    saveShareCard: "Save Share Card PNG",
    shareCardSaved: "Shareable QA card saved",
    showRaw: "Raw image",
    showAnnotated: "Defect pins",
    copyPinFix: "Copy pin fix prompt",
    pinFixCopied: "Pin fix prompt copied",
    fixCopied: "AI Fix Prompt copied",
    copyFailed: "Copy failed",
    downloadHtml: "Save HTML",
    closeBtn: "Close",
    capturing: "Capturing...",
    auditing: "Running site audit...",
    savingBase: "Saving baseline...",
    baseSaved: "Baseline saved",
    baseReadyPh: "Using saved baseline",
    copied: "PR markdown copied",
    unchanged: "No visual change",
    changed: "changed",
    aaFiltered: "AA filtered",
    regions: "regions",
    blank: "Blank screen",
    overflow: "Overflow",
    errors: "errors",
    auditScore: "Health Score",
    noIssues: "No blocking UI issues found",
    aiToolLabel: "AI tool",
    before: "Before",
    after: "After"
  }
};

let lang = BOOT.initialLang || (() => {
  try {
    const saved = localStorage.getItem("proofrun-lang");
    if (saved === "ko" || saved === "en") return saved;
  } catch {}
  return (typeof navigator !== "undefined" && /^ko\b/i.test(String(navigator.language || ""))) ? "ko" : "en";
})();
let launchTab = "compare";
let mode = "slider";
let activeIdx = 0;
let splitPct = 50;
let activeTool = "universal";
let activeCompare = null;
let activeAudit = null;
let activeShip = null;
let activeLinks = null;
let activeFlow = null;
let activeMonitor = null;
let activePortfolio = null;
let auditHistory = [];
let baselineInfo = null;
${buildAuditScoreTrend.toString()}

const themeMeta = document.querySelector('meta[name="color-scheme"]');
function syncThemeIcon() {
  const isDark = themeMeta.content === "dark";
  document.getElementById("themeIcon").innerHTML = isDark
    ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
    : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
}
document.getElementById("themeBtn").addEventListener("click", () => {
  const next = themeMeta.content === "dark" ? "light" : "dark";
  themeMeta.content = next;
  try { localStorage.setItem("proofrun-theme", next); } catch {}
  syncThemeIcon();
});

let toastTimer = null;
let lastStatus = "";
function showToast(msg) {
  const el = document.getElementById("toast");
  clearTimeout(toastTimer);
  let out = msg;
  if (out === lastStatus) out += "\\u00A0";
  lastStatus = out;
  el.setAttribute("role", "status");
  el.textContent = out;
  el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; el.textContent = ""; }, 1800);
}

function legacyCopy(text) {
  const prev = document.activeElement;
  const field = Object.assign(document.createElement("textarea"), { value: text });
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
  document.body.append(field);
  field.select();
  try { return document.execCommand("copy"); } finally {
    field.remove();
    prev?.focus?.({ preventScroll: true });
  }
}

async function copyTextSafe(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return legacyCopy(text); }
}

function showError(msg) {
  const box = document.getElementById("errorBox");
  if (!msg) {
    box.hidden = true;
    box.textContent = "";
    return;
  }
  box.textContent = msg;
  box.hidden = false;
  if (activeCompare) showToast(msg);
}

function setBusy(busy, msg) {
  document.getElementById("compareBtn").disabled = busy;
  document.getElementById("auditBtn").disabled = busy;
  const linksBtn = document.getElementById("linksRunBtn");
  if (linksBtn) linksBtn.disabled = busy;
  const flowBtn = document.getElementById("flowRunBtn");
  if (flowBtn) flowBtn.disabled = busy;
  const monBtn = document.getElementById("monitorBtn");
  if (monBtn) monBtn.disabled = busy;
  const portBtn = document.getElementById("portfolioBtn");
  if (portBtn) portBtn.disabled = busy;
  document.getElementById("dockCompareBtn").disabled = busy;
  document.getElementById("dockAuditBtn").disabled = busy;
  document.getElementById("baselineBtn").disabled = busy;
  document.getElementById("dockBaselineBtn").disabled = busy;
  document.getElementById("statusMsg").textContent = msg || "";
}

async function checkBrowserReady() {
  try {
    const res = await fetch("/api/doctor?lang=" + lang);
    const data = await res.json();
    const br = (data.checks || []).find((c) => c.id === "browser");
    document.getElementById("noBrowserPill").hidden = Boolean(br && br.status === "PASS");
  } catch {}
}

async function refreshBaseline() {
  try {
    const res = await fetch("/api/baseline");
    baselineInfo = await res.json();
    const ph = baselineInfo && baselineInfo.exists ? COPY[lang].baseReadyPh : "Before URL";
    document.getElementById("beforeInput").placeholder = ph;
    document.getElementById("dockBefore").placeholder = ph;
  } catch {}
}

function renderSurfaceTabs() {
  const wrap = document.getElementById("surfaceTabs");
  wrap.innerHTML = "";
  if (!activeCompare || activeCompare.surfaces.length <= 1) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  activeCompare.surfaces.forEach((s, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "seg-btn";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(idx === activeIdx));
    const dot = document.createElement("span");
    dot.className = "dot" + (s.ok ? "" : " fail");
    btn.append(dot, document.createTextNode(lang === "ko" ? s.labelKo : s.labelEn));
    btn.addEventListener("click", () => { activeIdx = idx; renderCompareView(); });
    wrap.appendChild(btn);
  });
}

function renderStatusPill(surface) {
  const pill = document.getElementById("statPill");
  const dot = document.getElementById("statDot");
  const text = document.getElementById("statText");
  const t = COPY[lang];
  pill.hidden = false;
  pill.className = "stat-pill" + (surface.ok ? "" : " fail");
  dot.className = "dot" + (surface.ok ? "" : " fail");
  if (!surface.ok) {
    if (surface.afterBlank) text.textContent = t.blank;
    else if (surface.overflowPx > 2) text.textContent = t.overflow + " +" + surface.overflowPx + "px";
    else text.textContent = t.errors + " " + Math.max(1, (surface.issues || []).length);
  } else if (surface.diffPercent === 0) {
    text.textContent = t.unchanged;
  } else {
    const parts = [surface.diffPercent + "% " + t.changed];
    if (Array.isArray(surface.diffRegions) && surface.diffRegions.length > 0) {
      parts.push(surface.diffRegions.length + " " + t.regions);
    }
    if (surface.aaPixels > 0) {
      parts.push(surface.aaPixels + " " + t.aaFiltered);
    }
    text.textContent = parts.join(" · ");
  }
}

function renderStage(surface) {
  const mount = document.getElementById("stageMount");
  mount.innerHTML = "";
  const t = COPY[lang];

  if (mode === "slider" && surface.beforeSrc && surface.afterSrc) {
    const frame = document.createElement("div");
    frame.className = "compare-frame";
    frame.style.setProperty("--split", splitPct + "%");

    const afterImg = document.createElement("img");
    afterImg.src = surface.afterSrc;
    afterImg.alt = t.after;

    const beforeWrap = document.createElement("div");
    beforeWrap.className = "layer-before";
    const beforeImg = document.createElement("img");
    beforeImg.src = surface.beforeSrc;
    beforeImg.alt = t.before;
    beforeWrap.appendChild(beforeImg);

    const divider = document.createElement("div");
    divider.className = "divider";
    const handle = document.createElement("div");
    handle.className = "handle";
    handle.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 3 12 9 6"/><polyline points="15 6 21 12 15 18"/></svg>';

    const tagL = document.createElement("span");
    tagL.className = "corner-tag left";
    tagL.textContent = t.before;
    const tagR = document.createElement("span");
    tagR.className = "corner-tag right";
    tagR.textContent = t.after;

    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "100";
    slider.step = "0.5";
    slider.value = String(splitPct);
    slider.className = "range-a11y";
    slider.setAttribute("aria-label", "Before After slider");
    slider.setAttribute("aria-valuetext", Math.round(splitPct) + "% Before");
    slider.addEventListener("input", () => {
      splitPct = Number(slider.value);
      frame.style.setProperty("--split", splitPct + "%");
      slider.setAttribute("aria-valuetext", Math.round(splitPct) + "% Before");
    });
    slider.addEventListener("pointerdown", () => frame.classList.add("dragging"));
    slider.addEventListener("pointerup", () => frame.classList.remove("dragging"));
    slider.addEventListener("pointercancel", () => frame.classList.remove("dragging"));

    frame.append(afterImg, beforeWrap, divider, handle, tagL, tagR, slider);
    mount.appendChild(frame);
  } else if (mode === "side") {
    const grid = document.createElement("div");
    grid.className = "side-grid";
    for (const [label, src] of [[t.before, surface.beforeSrc], [t.after, surface.afterSrc]]) {
      const col = document.createElement("div");
      col.className = "side-col";
      const sp = document.createElement("span");
      sp.className = "side-label";
      sp.textContent = label;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "shot-btn";
      const img = document.createElement("img");
      img.src = src;
      img.alt = label;
      btn.appendChild(img);
      btn.addEventListener("click", () => openLightbox(label, src));
      col.append(sp, btn);
      grid.appendChild(col);
    }
    mount.appendChild(grid);
  } else {
    const src = surface.diffSrc || surface.afterSrc;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "shot-btn";
    const img = document.createElement("img");
    img.src = src;
    img.alt = t.mDiff;
    btn.appendChild(img);
    btn.addEventListener("click", () => openLightbox(t.mDiff, src));
    mount.appendChild(btn);
  }
}

function getPromptForPayload(payload) {
  if (!payload) return null;
  const byTool = payload.fixPrompts?.[activeTool];
  if (byTool) return lang === "ko" ? byTool.ko : byTool.en;
  if (payload.fixPrompt) return lang === "ko" ? payload.fixPrompt.ko : payload.fixPrompt.en;
  return lang === "ko" ? payload.fixPromptKo : payload.fixPromptEn;
}

function createCopyIssueDraftButton(id, getBody, statusEl) {
  const t = COPY[lang];
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = id;
  btn.className = "btn-outline";
  btn.textContent = t.copyIssue;
  btn.addEventListener("click", async () => {
    try {
      const res = await fetch("/api/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
        body: JSON.stringify({ ...getBody(), targetTool: activeTool, lang, dryRun: true })
      });
      const data = await res.json();
      const issueData = data?.payload || data;
      if (!res.ok || !issueData?.title) throw new Error(data?.error || "Issue draft failed");
      const draftText = "# " + issueData.title + "\\n\\n" + (issueData.body || "");
      const ok = await copyTextSafe(draftText);
      statusEl.textContent = ok ? t.issueCopied : t.copyFailed;
      showToast(ok ? t.issueCopied : t.copyFailed);
      setTimeout(() => { statusEl.textContent = ""; }, 2000);
    } catch (err) {
      showError(String(err?.message || err));
    }
  });
  return btn;
}

function buildPromptActionRow(payload, onSaveReceipt) {
  const t = COPY[lang];
  const row = document.createElement("div");
  row.className = "prompt-row";

  const select = document.createElement("select");
  select.id = "fixToolSelect";
  select.className = "tool-select";
  select.setAttribute("aria-label", t.aiToolLabel);
  for (const [val, label] of [
    ["universal", "Universal"],
    ["lovable", "Lovable"],
    ["v0", "v0"],
    ["cursor", "Cursor"],
    ["claude-code", "Claude Code"]
  ]) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = label;
    if (val === activeTool) opt.selected = true;
    select.appendChild(opt);
  }
  select.addEventListener("change", () => { activeTool = select.value; });

  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "copyFixPromptBtn";
  btn.className = "btn-accent";
  btn.textContent = t.copyFix;

  const receiptBtn = document.createElement("button");
  receiptBtn.type = "button";
  receiptBtn.id = "saveReceiptBtn";
  receiptBtn.className = "btn-outline";
  receiptBtn.textContent = t.saveReceipt;
  receiptBtn.addEventListener("click", () => onSaveReceipt());

  const status = document.createElement("span");
  status.setAttribute("role", "status");
  status.style.cssText = "font-size:12px;font-weight:600;color:var(--pass)";

  btn.addEventListener("click", async () => {
    const promptText = getPromptForPayload(payload);
    if (!promptText) return;
    const ok = await copyTextSafe(promptText);
    status.textContent = ok ? t.fixCopied : t.copyFailed;
    showToast(ok ? t.fixCopied : t.copyFailed);
    setTimeout(() => { status.textContent = ""; }, 2000);
  });

  row.append(select, btn, receiptBtn);
  if (payload && payload.runId) {
    const csvLink = document.createElement("a");
    csvLink.className = "link-btn btn-outline";
    csvLink.href = "/runs/" + encodeURIComponent(payload.runId) + "/export.csv";
    csvLink.download = payload.runId + ".csv";
    csvLink.textContent = "CSV";
    const jsonLink = document.createElement("a");
    jsonLink.className = "link-btn btn-outline";
    jsonLink.href = "/runs/" + encodeURIComponent(payload.runId) + "/export.json";
    jsonLink.download = payload.runId + ".json";
    jsonLink.textContent = "JSON";
    const issueBtn = createCopyIssueDraftButton("copyIssueBtn", () => ({ runId: payload.runId }), status);
    const certLink = document.createElement("a");
    certLink.id = "signoffCertLink";
    certLink.className = "link-btn btn-outline";
    certLink.href = "/runs/" + encodeURIComponent(payload.runId) + "/signoff.html?lang=" + encodeURIComponent(lang);
    certLink.target = "_blank";
    certLink.rel = "noreferrer";
    certLink.textContent = t.pdfCert;

    const verifyBtn = document.createElement("button");
    verifyBtn.type = "button";
    verifyBtn.id = "verifyReceiptBtn";
    verifyBtn.className = "btn-outline";
    verifyBtn.textContent = t.verifyReceipt;
    verifyBtn.addEventListener("click", async () => {
      try {
        const recRes = await fetch("/runs/" + encodeURIComponent(payload.runId) + "/receipt.json");
        if (!recRes.ok) throw new Error("Receipt fetch failed");
        const receipt = await recRes.json();
        const verRes = await fetch("/api/verify-receipt", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
          body: JSON.stringify({ receipt })
        });
        const ver = await verRes.json();
        const msg = ver.ok ? t.receiptVerified : (t.receiptInvalid + ": " + (ver.reason || ""));
        status.style.color = ver.ok ? "var(--pass)" : "var(--fail)";
        status.textContent = msg;
        showToast(msg);
      } catch (err) {
        showError(String(err?.message || err));
      }
    });

    const sarifLink = document.createElement("a");
    sarifLink.id = "sarifExportLink";
    sarifLink.className = "link-btn btn-outline";
    sarifLink.href = "/runs/" + encodeURIComponent(payload.runId) + "/export.sarif";
    sarifLink.download = payload.runId + ".sarif";
    sarifLink.textContent = "SARIF";

    const badgeLink = document.createElement("a");
    badgeLink.id = "badgeSvgLink";
    badgeLink.className = "link-btn btn-outline";
    badgeLink.href = "/runs/" + encodeURIComponent(payload.runId) + "/badge.svg";
    badgeLink.target = "_blank";
    badgeLink.rel = "noreferrer";
    badgeLink.textContent = "Badge";

    row.append(certLink, verifyBtn, issueBtn, csvLink, jsonLink, sarifLink, badgeLink);
  }
  row.append(status);
  return row;
}

async function saveSignOffReceipt(payload) {
  const t = COPY[lang];
  try {
    await fetch("/api/decision", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({
        runId: payload.runId || null,
        decision: payload.verdict === "PASS" ? "APPROVED" : "REQUEST_CHANGES",
        reportName: payload.afterUrl || payload.afterOrigin || "ProofRun Studio",
        reportVerdict: payload.verdict || "PASS"
      })
    });
  } catch {}
  const core = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-signoff-receipt",
    verdict: payload.verdict || "PASS",
    status: (payload.verdict || "PASS") === "PASS" ? "PASSED" : "FAILED",
    runId: payload.runId || null,
    target: payload.afterUrl || payload.afterOrigin || null,
    ...(typeof payload.healthScore === "number" ? { healthScore: payload.healthScore } : {}),
    ...(typeof payload.grade === "string" ? { grade: payload.grade } : {}),
    ...(payload.branding ? { branding: payload.branding } : {}),
    signedAt: new Date().toISOString()
  };
  let integrity = null;
  if (window.crypto && window.crypto.subtle) {
    try {
      const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(core)));
      const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
      integrity = { algorithm: "sha256", digest: "sha256-" + hex };
    } catch {}
  }
  const receipt = integrity ? { ...core, integrity } : core;
  const blob = new Blob([JSON.stringify(receipt, null, 2) + "\\n"], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = (payload.runId || "proofrun") + "-signoff.json";
  a.click();
  showToast(t.receiptSaved);
}

function appendIssueRows(container, issues, domAudit) {
  for (const item of issues) {
    const row = document.createElement("div");
    row.className = "issue-item";
    const strong = document.createElement("strong");
    strong.textContent = lang === "ko" ? item.titleKo : item.titleEn;
    const code = document.createElement("code");
    code.textContent = item.raw || "";
    row.append(strong, code);
    if (item.kind === "low-contrast" && Array.isArray(domAudit?.lowContrastElements) && domAudit.lowContrastElements[0]) {
      const c = domAudit.lowContrastElements[0];
      const sw = document.createElement("span");
      sw.className = "swatch-row";
      const fg = document.createElement("span");
      fg.className = "swatch";
      fg.style.background = c.foreground || "#000";
      const bg = document.createElement("span");
      bg.className = "swatch";
      bg.style.background = c.background || "#fff";
      sw.append(fg, bg, document.createTextNode((c.contrastRatio ?? "") + ":1 < " + (c.requiredRatio ?? 4.5) + ":1"));
      row.appendChild(sw);
    }
    container.appendChild(row);
  }
}

function renderIssues(surface) {
  const bar = document.getElementById("issuesBar");
  const issues = surface.issues || [];
  const promptText = getPromptForPayload(activeCompare);
  if (!issues.length && !promptText) {
    bar.hidden = true;
    bar.innerHTML = "";
    return;
  }
  bar.hidden = false;
  bar.innerHTML = "";
  appendIssueRows(bar, issues, surface.domAudit);
  if (promptText) {
    bar.appendChild(buildPromptActionRow(activeCompare, () => saveSignOffReceipt(activeCompare)));
  }
}

function renderAuditView() {
  if (!activeAudit) return;
  activeMonitor = null;
  activePortfolio = null;
  const t = COPY[lang];
  document.getElementById("emptyView").hidden = true;
  document.getElementById("dockBar").hidden = false;
  document.getElementById("workspace").hidden = false;
  document.getElementById("compareControls").hidden = true;
  document.getElementById("copyPrBtn").hidden = true;
  const dl = document.getElementById("downloadLink");
  dl.hidden = false;
  dl.href = "/runs/" + encodeURIComponent(activeAudit.runId) + "/download";
  dl.download = activeAudit.runId + "-scorecard.html";

  const pill = document.getElementById("statPill");
  const dot = document.getElementById("statDot");
  const text = document.getElementById("statText");
  pill.hidden = false;
  const ok = activeAudit.verdict === "PASS";
  pill.className = "stat-pill" + (ok ? "" : " fail");
  dot.className = "dot" + (ok ? "" : " fail");
  text.textContent = activeAudit.healthScore + "/100 · " + activeAudit.grade;

  const mount = document.getElementById("stageMount");
  mount.innerHTML = "";
  const bar = document.getElementById("issuesBar");
  bar.hidden = true;
  bar.innerHTML = "";

  const card = document.createElement("section");
  card.className = "audit-card";

  const head = document.createElement("div");
  head.className = "audit-head";
  const titleWrap = document.createElement("div");
  const h2 = document.createElement("h2");
  h2.style.cssText = "margin:0;font-size:18px;font-weight:700";
  h2.textContent = activeAudit.afterOrigin || "Site Audit";
  const sub = document.createElement("div");
  sub.style.cssText = "font-size:13px;color:var(--ink-3);margin-top:2px";
  const brandLabel = activeAudit.branding ? [activeAudit.branding.brand, activeAudit.branding.client].filter(Boolean).join(" · ") : "";
  sub.textContent = (brandLabel ? brandLabel + " · " : "") + (activeAudit.routes || []).length + " route(s) · " + t.auditScore;
  titleWrap.append(h2, sub);

  const scoreCluster = document.createElement("div");
  scoreCluster.className = "score-cluster";
  const ring = document.createElement("div");
  ring.className = "score-ring " + (ok ? "pass" : "fail");
  ring.textContent = activeAudit.healthScore + "/100 · " + activeAudit.grade;
  const trendMount = document.createElement("div");
  trendMount.id = "scoreTrendMount";
  trendMount.className = "score-cluster";
  scoreCluster.append(ring, trendMount);
  head.append(titleWrap, scoreCluster);
  card.appendChild(head);
  updateAuditTrendMount(trendMount);

  const routeGrid = document.createElement("div");
  routeGrid.className = "route-list";
  const allIssues = [];
  let firstDomAudit = null;
  for (const r of activeAudit.routes || []) {
    const box = document.createElement("div");
    box.className = "route-box";
    const rHead = document.createElement("div");
    rHead.className = "route-box-head";
    const rName = document.createElement("span");
    rName.textContent = r.route;
    const rBadge = document.createElement("span");
    rBadge.className = "stat-pill" + (r.verdict === "PASS" ? "" : " fail");
    rBadge.textContent = r.verdict;
    rHead.append(rName, rBadge);
    box.appendChild(rHead);
    const gallery = document.createElement("div");
    gallery.className = "surf-gallery";
    for (const s of r.surfaces || []) {
      const cnt = (s.issues || []).length;
      if (!firstDomAudit && s.domAudit) firstDomAudit = s.domAudit;
      for (const iss of s.issues || []) allIssues.push(iss);

      const sCard = document.createElement("div");
      sCard.className = "surf-shot-card";
      const sHead = document.createElement("div");
      sHead.className = "surf-shot-head";
      const sTitle = document.createElement("span");
      sTitle.textContent = (lang === "ko" ? s.labelKo : s.labelEn) + " · " + (cnt === 0 ? "PASS" : cnt + " " + t.errors);
      sHead.appendChild(sTitle);

      let showingAnnotated = Boolean(s.annotatedSrc);
      const toggleBtn = s.annotatedSrc && s.afterSrc ? document.createElement("button") : null;
      if (toggleBtn) {
        toggleBtn.type = "button";
        toggleBtn.className = "btn-outline";
        toggleBtn.style.cssText = "padding:2px 8px;font-size:11px;min-block-size:24px";
        toggleBtn.textContent = t.showRaw;
        sHead.appendChild(toggleBtn);
      }
      sCard.appendChild(sHead);

      const imgSrc = showingAnnotated ? s.annotatedSrc : s.afterSrc;
      if (imgSrc) {
        const stage = document.createElement("div");
        stage.className = "pin-stage";
        const img = document.createElement("img");
        img.src = imgSrc;
        img.alt = (r.route || "/") + " " + (lang === "ko" ? s.labelKo : s.labelEn);
        img.addEventListener("click", () => openLightbox(img.alt, img.src));
        stage.appendChild(img);

        const inspector = document.createElement("div");
        inspector.className = "pin-inspector";
        inspector.hidden = true;

        const pins = Array.isArray(s.annotations) ? s.annotations : [];
        const vw = s.viewport?.width || 1280;
        const vh = s.viewport?.height || 800;
        const pinBtns = [];
        pins.forEach((ann, pIdx) => {
          if (!ann.rect) return;
          const pin = document.createElement("button");
          pin.type = "button";
          pin.className = "pin-dot " + (ann.severity || "blocker");
          pin.setAttribute("aria-pressed", "false");
          pin.setAttribute("aria-label", "#" + (ann.id || pIdx + 1) + " " + (lang === "ko" ? (ann.labelKo || ann.kind) : (ann.labelEn || ann.kind)));
          const cx = Math.max(4, Math.min(96, ((ann.rect.x + ann.rect.width / 2) / vw) * 100));
          const cy = Math.max(4, Math.min(96, ((ann.rect.y + ann.rect.height / 2) / vh) * 100));
          pin.style.left = cx.toFixed(1) + "%";
          pin.style.top = cy.toFixed(1) + "%";
          pin.textContent = String(ann.id || pIdx + 1);
          pin.addEventListener("click", (ev) => {
            ev.stopPropagation();
            pinBtns.forEach((b) => b.setAttribute("aria-pressed", String(b === pin)));
            inspector.hidden = false;
            inspector.innerHTML = "";
            const titleEl = document.createElement("strong");
            titleEl.textContent = "#" + (ann.id || pIdx + 1) + " [" + String(ann.severity || "blocker").toUpperCase() + "] " + (lang === "ko" ? (ann.labelKo || ann.kind) : (ann.labelEn || ann.kind));
            const selEl = document.createElement("code");
            selEl.textContent = ann.selector || ann.detail || "";
            const copyBtn = document.createElement("button");
            copyBtn.type = "button";
            copyBtn.className = "btn-accent";
            copyBtn.style.cssText = "align-self:flex-start;padding:4px 10px;font-size:11.5px;min-block-size:28px";
            copyBtn.textContent = t.copyPinFix;
            copyBtn.addEventListener("click", async () => {
              const singlePrompt = lang === "ko"
                ? "[" + activeTool + "] " + (activeAudit.afterOrigin || "") + r.route + " (" + s.labelKo + ") 화면의 결함 #" + (ann.id || pIdx + 1) + " (" + (ann.labelKo || ann.kind) + ")을 수정해 주세요.\\n- 대상 셀렉터: " + (ann.selector || "N/A") + "\\n- 상세: " + (ann.detail || "") + "\\n수정 후 모바일·데스크톱에서 레이아웃과 접근성이 깨지지 않는지 확인해 주세요."
                : "[" + activeTool + "] Fix defect #" + (ann.id || pIdx + 1) + " (" + (ann.labelEn || ann.kind) + ") on " + (activeAudit.afterOrigin || "") + r.route + " (" + s.labelEn + ").\\n- Selector: " + (ann.selector || "N/A") + "\\n- Detail: " + (ann.detail || "") + "\\nVerify desktop and mobile layout/accessibility after the fix.";
              const copied = await copyTextSafe(singlePrompt);
              showToast(copied ? t.pinFixCopied : t.copyFailed);
            });
            inspector.append(titleEl, selEl, copyBtn);
          });
          pinBtns.push(pin);
          stage.appendChild(pin);
        });

        if (toggleBtn) {
          toggleBtn.addEventListener("click", () => {
            showingAnnotated = !showingAnnotated;
            img.src = showingAnnotated ? s.annotatedSrc : s.afterSrc;
            toggleBtn.textContent = showingAnnotated ? t.showRaw : t.showAnnotated;
          });
        }
        sCard.appendChild(stage);
        if (pins.length > 0) sCard.appendChild(inspector);
      }
      gallery.appendChild(sCard);
    }
    box.appendChild(gallery);
    routeGrid.appendChild(box);
  }
  card.appendChild(routeGrid);

  if (firstDomAudit && firstDomAudit.socialPreview) {
    const sp = firstDomAudit.socialPreview;
    const lr = firstDomAudit.launchReadiness;
    const isKo = lang === "ko";
    const details = document.createElement("details");
    details.id = "studioSocialPreview";
    details.className = "social-sim-box";
    details.open = !sp.ready;
    const summary = document.createElement("summary");
    const sumLabel = document.createElement("span");
    sumLabel.textContent = isKo
      ? "소셜 공유 링크 시뮬레이터 · X / Slack / LinkedIn / 카카오톡"
      : "Social Share Simulator · X / Slack / LinkedIn / KakaoTalk";
    const sumBadge = document.createElement("span");
    sumBadge.className = "stat-pill" + (sp.ready ? "" : " fail");
    sumBadge.textContent = sp.ready
      ? (isKo ? "공유 준비됨" : "Share Ready")
      : (isKo ? "OG 보완 필요" : "Needs OG Fix");
    summary.append(sumLabel, sumBadge);
    details.appendChild(summary);

    const platforms = [
      { id: "x", label: "X" },
      { id: "slack", label: "Slack" },
      { id: "linkedin", label: "LinkedIn" },
      { id: "kakao", label: isKo ? "카카오톡" : "KakaoTalk" }
    ];
    let curPlatform = "x";
    const tablist = document.createElement("div");
    tablist.className = "social-tabs";
    tablist.setAttribute("role", "tablist");
    tablist.setAttribute("aria-label", "Social preview platform");
    const panelMount = document.createElement("div");
    panelMount.setAttribute("role", "tabpanel");

    const buildCard = (pid) => {
      curPlatform = pid;
      tablist.querySelectorAll('[role="tab"]').forEach((b) => {
        const active = b.dataset.platform === pid;
        b.setAttribute("aria-selected", String(active));
        b.tabIndex = active ? 0 : -1;
      });
      panelMount.setAttribute("aria-labelledby", "ui-social-tab-" + pid);
      panelMount.innerHTML = "";
      const mock = document.createElement("div");
      mock.className = "social-card-mock";
      mock.dataset.platform = pid;
      const makeWarn = (msg) => {
        const w = document.createElement("div");
        w.className = "social-card-warn";
        w.textContent = msg;
        return w;
      };
      const buildMedia = () => {
        const lowerImg = typeof sp.resolvedImage === "string" ? sp.resolvedImage.toLowerCase() : "";
        if (sp.imageStatus === "ready" && (lowerImg.startsWith("https://") || lowerImg.startsWith("http://"))) {
          const img = document.createElement("img");
          img.className = "social-card-thumb";
          img.alt = sp.title || "Social share preview image";
          img.referrerPolicy = "no-referrer";
          img.loading = "lazy";
          img.src = sp.resolvedImage;
          img.addEventListener("error", () => {
            img.replaceWith(makeWarn((isKo ? "og:image 미리보기를 불러올 수 없습니다: " : "Could not load og:image: ") + sp.resolvedImage));
          }, { once: true });
          return img;
        }
        const msg = sp.imageStatus === "localhost"
          ? (isKo ? "og:image가 localhost URL입니다 — 외부 공유 봇이 불러올 수 없습니다" : "og:image points to localhost — social bots cannot fetch it")
          : (sp.imageStatus === "relative"
            ? (isKo ? "og:image가 상대 경로입니다 — 절대 https:// URL을 지정하세요" : "og:image uses a relative path — use an absolute https:// URL")
            : (isKo ? "og:image 누락 — 공유 시 썸네일이 비어 보입니다" : "Missing og:image — shared links will have no thumbnail"));
        return makeWarn(sp.image ? (msg + " (" + sp.image + ")") : msg);
      };
      const meta = document.createElement("div");
      meta.className = "social-card-meta";
      const hostEl = document.createElement("div");
      hostEl.className = "social-card-host";
      hostEl.textContent = pid === "slack"
        ? (sp.siteName || sp.host || activeAudit.afterOrigin || "")
        : (sp.siteName ? (sp.siteName + " · " + (sp.host || activeAudit.afterOrigin || "")) : (sp.host || activeAudit.afterOrigin || ""));
      const titleEl = document.createElement("div");
      titleEl.className = "social-card-title";
      titleEl.textContent = sp.title || "(no title)";
      const descEl = document.createElement("div");
      descEl.className = "social-card-desc";
      descEl.textContent = sp.description || (isKo ? "메타 설명(description) 누락" : "Missing meta description");
      if (pid === "slack") {
        meta.append(hostEl, titleEl, descEl);
        mock.append(meta, buildMedia());
      } else if (pid === "linkedin") {
        meta.append(titleEl, hostEl);
        mock.append(buildMedia(), meta);
      } else if (pid === "kakao") {
        meta.append(titleEl, descEl, hostEl);
        const cta = document.createElement("div");
        cta.className = "social-kakao-cta";
        cta.textContent = isKo ? "웹으로 보기" : "Open Link";
        mock.append(buildMedia(), meta, cta);
      } else {
        meta.append(hostEl, titleEl, descEl);
        mock.append(buildMedia(), meta);
      }
      panelMount.appendChild(mock);
    };

    platforms.forEach((p, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = "ui-social-tab-" + p.id;
      btn.setAttribute("role", "tab");
      btn.dataset.platform = p.id;
      btn.setAttribute("aria-selected", String(p.id === curPlatform));
      btn.tabIndex = p.id === curPlatform ? 0 : -1;
      btn.textContent = p.label;
      btn.addEventListener("click", () => buildCard(p.id));
      btn.addEventListener("keydown", (ev) => {
        if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft" && ev.key !== "Home" && ev.key !== "End") return;
        ev.preventDefault();
        const nextIdx = ev.key === "ArrowRight" ? (idx + 1) % platforms.length
          : (ev.key === "ArrowLeft" ? (idx - 1 + platforms.length) % platforms.length
            : (ev.key === "Home" ? 0 : platforms.length - 1));
        buildCard(platforms[nextIdx].id);
        document.getElementById("ui-social-tab-" + platforms[nextIdx].id)?.focus();
      });
      tablist.appendChild(btn);
    });
    buildCard("x");

    const footRow = document.createElement("div");
    footRow.className = "social-foot-row";
    const chipsWrap = document.createElement("div");
    chipsWrap.style.cssText = "display:flex;gap:6px;flex-wrap:wrap";
    const addChip = (txt) => {
      const c = document.createElement("span");
      c.className = "flow-chip";
      c.textContent = txt;
      chipsWrap.appendChild(c);
    };
    addChip("og:image " + sp.imageStatus);
    addChip("twitter:card " + (sp.twitterCard || "none"));
    if (lr && lr.inspected) {
      addChip(lr.blocksAllCrawlers ? "robots.txt BLOCKED" : (lr.hasRobotsTxt ? "robots.txt OK" : "robots.txt none"));
      addChip(lr.hasLlmsTxt ? "llms.txt OK" : "llms.txt none");
    }
    const copyOgBtn = document.createElement("button");
    copyOgBtn.type = "button";
    copyOgBtn.id = "studioCopyOgTagsBtn";
    copyOgBtn.className = "btn-outline";
    copyOgBtn.textContent = isKo ? "<meta> OG 태그 복사" : "Copy <meta> OG Tags";
    copyOgBtn.addEventListener("click", async () => {
      const esc = (v) => String(v || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      const origin = activeAudit.afterOrigin || "";
      const safeOrigin = (origin && !origin.includes("localhost") && !origin.includes("127.0.0.1")) ? origin : "https://your-domain.com";
      const ogImg = sp.imageStatus === "ready" && sp.resolvedImage ? sp.resolvedImage : (safeOrigin + "/og-image.png");
      const ogUrl = sp.canonical || (safeOrigin + "/");
      const snippet = [
        '<meta name="description" content="' + esc(sp.description || "Clear 1-sentence description.") + '">',
        '<meta property="og:type" content="website">',
        '<meta property="og:url" content="' + esc(ogUrl) + '">',
        '<meta property="og:title" content="' + esc(sp.title || "Your Product Name") + '">',
        '<meta property="og:description" content="' + esc(sp.description || "Clear 1-sentence description.") + '">',
        '<meta property="og:image" content="' + esc(ogImg) + '">',
        '<meta name="twitter:card" content="' + esc(sp.twitterCard || "summary_large_image") + '">',
        '<link rel="canonical" href="' + esc(ogUrl) + '">'
      ].join("\\n");
      const copied = await copyTextSafe(snippet);
      showToast(copied ? (isKo ? "<meta> OG 태그 복사됨" : "Copied <meta> OG tags") : t.copyFailed);
    });
    footRow.append(chipsWrap, copyOgBtn);
    details.append(tablist, panelMount, footRow);
    card.appendChild(details);
  }

  if (allIssues.length === 0) {
    const okMsg = document.createElement("div");
    okMsg.style.cssText = "font-size:13.5px;font-weight:600;color:var(--pass)";
    okMsg.textContent = t.noIssues;
    card.appendChild(okMsg);
  } else {
    appendIssueRows(card, allIssues, firstDomAudit);
  }
  const actionRow = buildPromptActionRow(activeAudit, () => saveSignOffReceipt(activeAudit));
  const shareCardBtn = document.createElement("button");
  shareCardBtn.type = "button";
  shareCardBtn.id = "saveShareCardBtn";
  shareCardBtn.className = "btn-outline";
  shareCardBtn.textContent = t.saveShareCard;
  shareCardBtn.addEventListener("click", async () => {
    const isDark = themeMeta.content === "dark";
    const svgUrl = "/runs/" + encodeURIComponent(activeAudit.runId) + "/export.svg?lang=" + encodeURIComponent(lang) + "&theme=" + (isDark ? "dark" : "light");
    try {
      const svgText = await (await fetch(svgUrl)).text();
      const svgBlob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
      const objUrl = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = 1200;
        canvas.height = 630;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, 1200, 630);
        URL.revokeObjectURL(objUrl);
        const a = document.createElement("a");
        a.href = canvas.toDataURL("image/png");
        a.download = activeAudit.runId + "-qa-card.png";
        a.click();
        showToast(COPY[lang].shareCardSaved);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        const a = document.createElement("a");
        a.href = svgUrl;
        a.download = activeAudit.runId + "-qa-card.svg";
        a.click();
        showToast(COPY[lang].shareCardSaved);
      };
      img.src = objUrl;
    } catch (err) {
      showError(String(err));
    }
  });
  actionRow.appendChild(shareCardBtn);
  card.appendChild(actionRow);
  mount.appendChild(card);
}

function updateAuditTrendMount(targetMount) {
  const mount = targetMount || document.getElementById("scoreTrendMount");
  if (!mount || !activeAudit) return;
  mount.innerHTML = "";
  const trend = buildAuditScoreTrend(auditHistory, activeAudit);
  if (!trend || trend.points.length < 2) return;

  const sparkWrap = document.createElement("div");
  sparkWrap.id = "scoreTrendWrap";
  sparkWrap.className = "score-spark";
  const summary = trend.points.map((p) => p.healthScore).join(" -> ");
  const deltaText = trend.delta === null ? "" : (trend.delta > 0 ? "+" + trend.delta + " pts" : trend.delta + " pts");
  sparkWrap.setAttribute("aria-label", deltaText ? summary + " (" + deltaText + ")" : summary);

  const w = 84;
  const h = 22;
  const pad = 3;
  const n = trend.points.length;
  const coords = trend.points.map((p, idx) => {
    const x = n === 1 ? w / 2 : pad + (idx * (w - pad * 2)) / (n - 1);
    const clamped = Math.max(0, Math.min(100, p.healthScore));
    const y = h - pad - (clamped / 100) * (h - pad * 2);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), active: idx === trend.activeIndex };
  });

  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("class", "score-spark-svg");
  svg.setAttribute("width", String(w));
  svg.setAttribute("height", String(h));
  svg.setAttribute("viewBox", "0 0 " + w + " " + h);
  svg.setAttribute("aria-hidden", "true");

  const poly = document.createElementNS(svgNs, "polyline");
  poly.setAttribute("fill", "none");
  poly.setAttribute("stroke", trend.delta !== null && trend.delta < 0 ? "var(--fail)" : "var(--pass)");
  poly.setAttribute("stroke-width", "1.75");
  poly.setAttribute("stroke-linecap", "round");
  poly.setAttribute("stroke-linejoin", "round");
  poly.setAttribute("points", coords.map((c) => c.x + "," + c.y).join(" "));
  svg.appendChild(poly);

  for (const c of coords) {
    const dot = document.createElementNS(svgNs, "circle");
    dot.setAttribute("cx", String(c.x));
    dot.setAttribute("cy", String(c.y));
    dot.setAttribute("r", c.active ? "3" : "1.8");
    dot.setAttribute("fill", c.active ? (trend.delta !== null && trend.delta < 0 ? "var(--fail)" : "var(--pass)") : "var(--ink-3)");
    svg.appendChild(dot);
  }
  sparkWrap.appendChild(svg);

  if (trend.delta !== null) {
    const badge = document.createElement("span");
    badge.id = "scoreDeltaBadge";
    const cls = trend.delta > 0 ? "up" : trend.delta < 0 ? "down" : "flat";
    badge.className = "score-delta " + cls;
    badge.textContent = deltaText;
    sparkWrap.appendChild(badge);
  }
  mount.appendChild(sparkWrap);
}

function renderCompareView() {
  if (!activeCompare) return;
  activeAudit = null;
  activeMonitor = null;
  activePortfolio = null;
  document.getElementById("emptyView").hidden = true;
  document.getElementById("dockBar").hidden = false;
  document.getElementById("workspace").hidden = false;
  document.getElementById("compareControls").hidden = false;
  document.getElementById("copyPrBtn").hidden = false;
  const dl = document.getElementById("downloadLink");
  dl.hidden = false;
  dl.href = "/runs/" + encodeURIComponent(activeCompare.runId) + "/download";
  dl.download = activeCompare.runId + "-diff.html";

  document.querySelectorAll("[data-mode]").forEach((b) => {
    b.setAttribute("aria-selected", String(b.dataset.mode === mode));
  });
  renderSurfaceTabs();
  const surface = activeCompare.surfaces[activeIdx] || activeCompare.surfaces[0];
  if (surface) {
    renderStatusPill(surface);
    renderStage(surface);
    renderIssues(surface);
  }
}

function applyLang() {
  document.documentElement.lang = lang;
  const t = COPY[lang];
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.getAttribute("data-i18n");
    if (t[k]) el.textContent = t[k];
  });
  document.getElementById("langBtn").textContent = lang === "ko" ? "EN" : "한국어";
  refreshBaseline();
  if (activePortfolio) renderPortfolioView();
  else if (activeShip) renderShipView();
  else if (activeMonitor) renderMonitorView();
  else if (activeLinks) renderLinksView();
  else if (activeFlow) renderFlowView();
  else if (activeAudit) renderAuditView();
  else if (activeCompare) renderCompareView();
}

function renderPortfolioView() {
  if (!activePortfolio) return;
  activeAudit = null;
  activeCompare = null;
  activeMonitor = null;
  const t = COPY[lang];
  const isKo = lang !== "en";
  document.getElementById("emptyView").hidden = true;
  document.getElementById("dockBar").hidden = false;
  document.getElementById("workspace").hidden = false;
  document.getElementById("compareControls").hidden = true;
  document.getElementById("copyPrBtn").hidden = true;
  document.getElementById("downloadLink").hidden = true;
  document.getElementById("issuesBar").hidden = true;

  const pill = document.getElementById("statPill");
  pill.hidden = false;
  const passed = activePortfolio.verdict === "PASS";
  document.getElementById("statDot").className = "dot" + (passed ? "" : " fail");
  document.getElementById("statText").textContent = activePortfolio.averageScore + "/100 (" + activePortfolio.overallGrade + ") · " + activePortfolio.projectCount + (isKo ? "개 프로젝트" : " projects");

  const mount = document.getElementById("stageMount");
  mount.innerHTML = "";
  const card = document.createElement("section");
  card.className = "audit-card";
  card.id = "portfolioResultCard";

  const head = document.createElement("div");
  head.className = "audit-head";
  const left = document.createElement("div");
  const h = document.createElement("h2");
  h.style.cssText = "margin:0;font-size:18px;font-weight:700";
  h.textContent = activePortfolio.title || ((activePortfolio.brand || "ProofRun") + " QA Portfolio");
  const meta = document.createElement("div");
  meta.style.cssText = "font-size:12.5px;color:var(--ink-3);margin-top:4px";
  meta.textContent = [
    (isKo ? "통과율 " : "Pass rate ") + (activePortfolio.passRate ?? 0) + "% (" + (activePortfolio.passCount ?? 0) + "/" + (activePortfolio.projectCount ?? 0) + ")",
    activePortfolio.verifiedReceiptsCount > 0 ? ((isKo ? "SHA-256 검증 " : "SHA-256 verified ") + activePortfolio.verifiedReceiptsCount) : ""
  ].filter(Boolean).join(" · ");
  left.append(h, meta);

  const ring = document.createElement("div");
  ring.className = "score-ring " + (passed ? "pass" : "fail");
  ring.textContent = activePortfolio.averageScore + "/100 (" + activePortfolio.overallGrade + ")";
  head.append(left, ring);
  card.appendChild(head);

  const grid = document.createElement("div");
  grid.className = "route-list";
  for (const proj of activePortfolio.projects || []) {
    const box = document.createElement("div");
    box.className = "route-box";
    const bh = document.createElement("div");
    bh.className = "route-box-head";
    const nm = document.createElement("span");
    nm.textContent = proj.client || proj.target || "Project";
    const sc = document.createElement("span");
    sc.style.color = proj.verdict === "PASS" ? "var(--pass)" : "var(--fail)";
    sc.textContent = proj.healthScore + "/100 (" + (proj.grade || "-") + ")";
    bh.append(nm, sc);
    const sub = document.createElement("div");
    sub.style.cssText = "font-size:12px;color:var(--ink-3);overflow-wrap:anywhere";
    sub.textContent = [proj.target || "-", (isKo ? "결함 " : "issues: ") + (proj.totalIssues ?? 0), proj.receiptStatus && proj.receiptStatus !== "NONE" ? ("Receipt: " + proj.receiptStatus) : ""].filter(Boolean).join(" · ");
    box.append(bh, sub);
    grid.appendChild(box);
  }
  card.appendChild(grid);

  const actions = document.createElement("div");
  actions.className = "prompt-row";
  const htmlLink = document.createElement("a");
  htmlLink.id = "portfolioHtmlLink";
  htmlLink.className = "link-btn btn-accent";
  htmlLink.href = "/api/portfolio/latest/html";
  htmlLink.target = "_blank";
  htmlLink.rel = "noreferrer";
  htmlLink.textContent = t.openPortfolioHtml;
  const cardLink = document.createElement("a");
  cardLink.id = "portfolioCardLink";
  cardLink.className = "link-btn btn-outline";
  cardLink.href = "/api/portfolio/latest/card.svg";
  cardLink.target = "_blank";
  cardLink.rel = "noreferrer";
  cardLink.textContent = t.openPortfolioCard;
  const certLink = document.createElement("a");
  certLink.id = "portfolioCertLink";
  certLink.className = "link-btn btn-outline";
  certLink.href = "/api/portfolio/latest/signoff.html";
  certLink.target = "_blank";
  certLink.rel = "noreferrer";
  certLink.textContent = t.pdfCert;
  const sarifLink = document.createElement("a");
  sarifLink.id = "portfolioSarifLink";
  sarifLink.className = "link-btn btn-outline";
  sarifLink.href = "/api/portfolio/latest/export.sarif";
  sarifLink.download = "portfolio.sarif";
  sarifLink.textContent = "SARIF";
  const badgeLink = document.createElement("a");
  badgeLink.id = "portfolioBadgeLink";
  badgeLink.className = "link-btn btn-outline";
  badgeLink.href = "/api/portfolio/latest/badge.svg";
  badgeLink.target = "_blank";
  badgeLink.rel = "noreferrer";
  badgeLink.textContent = "Badge";
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  status.style.cssText = "font-size:12px;font-weight:600;color:var(--pass)";
  const verifyBtn = document.createElement("button");
  verifyBtn.type = "button";
  verifyBtn.id = "portfolioVerifyBtn";
  verifyBtn.className = "btn-outline";
  verifyBtn.textContent = t.verifyReceipt;
  verifyBtn.addEventListener("click", async () => {
    try {
      const recRes = await fetch("/api/portfolio/latest/signoff.json");
      if (!recRes.ok) throw new Error("Receipt fetch failed");
      const receipt = await recRes.json();
      const verRes = await fetch("/api/verify-receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
        body: JSON.stringify({ receipt })
      });
      const ver = await verRes.json();
      const msg = ver.ok ? t.receiptVerified : (t.receiptInvalid + ": " + (ver.reason || ""));
      status.style.color = ver.ok ? "var(--pass)" : "var(--fail)";
      status.textContent = msg;
      showToast(msg);
    } catch (err) {
      showError(String(err?.message || err));
    }
  });
  const issueBtn = createCopyIssueDraftButton("portfolioIssueBtn", () => ({ manifestPath: activePortfolio.jsonPath }), status);
  const csvLink = document.createElement("a");
  csvLink.id = "portfolioCsvLink";
  csvLink.className = "link-btn btn-outline";
  csvLink.href = "/api/portfolio/latest/export.csv";
  csvLink.download = "portfolio.csv";
  csvLink.textContent = "CSV";
  const jsonLink = document.createElement("a");
  jsonLink.id = "portfolioJsonLink";
  jsonLink.className = "link-btn btn-outline";
  jsonLink.href = "/api/portfolio/latest/export.json";
  jsonLink.download = "portfolio.json";
  jsonLink.textContent = "JSON";
  actions.append(htmlLink, cardLink, certLink, sarifLink, badgeLink, verifyBtn, issueBtn, csvLink, jsonLink, status);
  card.appendChild(actions);

  mount.appendChild(card);
}

async function runPortfolioAction(brandRaw, titleRaw, batchUrlsRaw) {
  showError("");
  const urlsText = String(batchUrlsRaw || "").trim();
  const minScoreRaw = document.getElementById("minScoreSelect").value;
  if (urlsText) {
    setBusy(true, lang === "ko" ? "멀티 URL 일괄 QA 감사 중…" : "Running multi-URL batch QA…");
    try {
      const res = await fetch("/api/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
        body: JSON.stringify({
          urls: urlsText,
          brand: brandRaw || undefined,
          title: titleRaw || undefined,
          minScore: minScoreRaw ? Number(minScoreRaw) : undefined,
          mobile: document.getElementById("mobileOpt")?.checked ?? true,
          checkKeyboard: Boolean(document.getElementById("keyboardOpt")?.checked),
          probeSecurity: Boolean(document.getElementById("probeSecurityOpt")?.checked),
          receipt: true,
          sarif: true,
          lang
        })
      });
      const data = await res.json();
      if (!res.ok) {
        showError(data.error || "Batch QA failed");
        return;
      }
      activePortfolio = data;
      renderPortfolioView();
    } catch (err) {
      showError(String(err));
    } finally {
      setBusy(false, "");
    }
    return;
  }
  setBusy(true, COPY[lang].buildingPortfolio);
  try {
    const runs = await refreshHistory();
    const auditIds = (runs || []).filter((r) => r.kind === "proofrun-site-audit").map((r) => r.runId);
    if (auditIds.length === 0) {
      showError(COPY[lang].portfolioNeedAudit);
      return;
    }
    const res = await fetch("/api/portfolio", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({
        runIds: auditIds,
        brand: brandRaw || undefined,
        title: titleRaw || undefined,
        minScore: minScoreRaw ? Number(minScoreRaw) : undefined,
        receipt: true,
        sarif: true,
        lang
      })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Portfolio build failed");
      return;
    }
    activePortfolio = data;
    renderPortfolioView();
  } catch (err) {
    showError(String(err));
  } finally {
    setBusy(false, "");
  }
}

function renderMonitorView() {
  if (!activeMonitor) return;
  activeAudit = null;
  activeCompare = null;
  activePortfolio = null;
  const t = COPY[lang];
  const isKo = lang !== "en";
  document.getElementById("emptyView").hidden = true;
  document.getElementById("dockBar").hidden = false;
  document.getElementById("workspace").hidden = false;
  document.getElementById("compareControls").hidden = true;
  document.getElementById("copyPrBtn").hidden = true;
  document.getElementById("downloadLink").hidden = true;
  document.getElementById("issuesBar").hidden = true;

  const pill = document.getElementById("statPill");
  pill.hidden = false;
  const passed = activeMonitor.verdict === "PASS";
  document.getElementById("statDot").className = "dot" + (passed ? "" : " fail");
  const sla = activeMonitor.sla || {};
  document.getElementById("statText").textContent = "SLA " + (sla.slaPercent ?? 0) + "% · " + activeMonitor.healthScore + "/100 (" + activeMonitor.grade + ")";

  const mount = document.getElementById("stageMount");
  mount.innerHTML = "";
  const card = document.createElement("section");
  card.className = "audit-card";
  card.id = "monitorResultCard";

  const head = document.createElement("div");
  head.className = "audit-head";
  const left = document.createElement("div");
  const h = document.createElement("h2");
  h.style.cssText = "margin:0;font-size:18px;font-weight:700";
  h.textContent = (isKo ? "프로덕션 SLA 모니터 — " : "Production SLA Monitor — ") + (activeMonitor.latest?.target || "");
  const meta = document.createElement("div");
  meta.style.cssText = "font-size:12.5px;color:var(--ink-3);margin-top:4px";
  meta.textContent = [
    "SLA " + (sla.slaPercent ?? 0) + "% (" + (sla.passRuns ?? 0) + "/" + (sla.totalRuns ?? 0) + ")",
    sla.transition ? String(sla.transition) : "",
    activeMonitor.flakyRecovered ? (isKo ? "재시도 복구됨" : "Flaky recovered") : ""
  ].filter(Boolean).join(" · ");
  left.append(h, meta);

  const ring = document.createElement("div");
  ring.className = "score-ring " + (passed ? "pass" : "fail");
  ring.textContent = activeMonitor.healthScore + "/100 (" + activeMonitor.grade + ")";
  head.append(left, ring);
  card.appendChild(head);

  const info = document.createElement("div");
  info.className = "route-box";
  info.innerHTML = "";
  const r1 = document.createElement("div");
  r1.style.cssText = "font-size:13px;font-weight:600";
  r1.textContent = (isKo ? "최신 판정: " : "Latest verdict: ") + activeMonitor.verdict + " · " + (isKo ? "시도 횟수: " : "Attempts: ") + (activeMonitor.attempts ?? 1);
  const r2 = document.createElement("div");
  r2.style.cssText = "font-size:12px;color:var(--ink-3)";
  r2.textContent = [activeMonitor.htmlPath ? "monitor.html: " + activeMonitor.htmlPath : "", activeMonitor.receiptPath ? "signoff.json: " + activeMonitor.receiptPath : ""].filter(Boolean).join(" · ");
  info.append(r1, r2);
  card.appendChild(info);

  const actions = document.createElement("div");
  actions.className = "prompt-row";
  const htmlLink = document.createElement("a");
  htmlLink.id = "monitorHtmlLink";
  htmlLink.className = "link-btn btn-accent";
  htmlLink.href = "/api/monitor/latest/html";
  htmlLink.target = "_blank";
  htmlLink.rel = "noreferrer";
  htmlLink.textContent = t.openPortfolioHtml;
  const cardLink = document.createElement("a");
  cardLink.id = "monitorCardLink";
  cardLink.className = "link-btn btn-outline";
  cardLink.href = "/api/monitor/latest/card.svg?lang=" + encodeURIComponent(lang);
  cardLink.target = "_blank";
  cardLink.rel = "noreferrer";
  cardLink.textContent = t.openPortfolioCard;
  const badgeLink = document.createElement("a");
  badgeLink.id = "monitorBadgeLink";
  badgeLink.className = "link-btn btn-outline";
  badgeLink.href = "/api/monitor/latest/badge.svg";
  badgeLink.target = "_blank";
  badgeLink.rel = "noreferrer";
  badgeLink.textContent = "Badge";
  actions.append(htmlLink, cardLink, badgeLink);
  if (activeMonitor.receiptPath) {
    const certLink = document.createElement("a");
    certLink.id = "monitorCertLink";
    certLink.className = "link-btn btn-outline";
    certLink.href = "/api/monitor/latest/signoff.html?lang=" + encodeURIComponent(lang);
    certLink.target = "_blank";
    certLink.rel = "noreferrer";
    certLink.textContent = t.pdfCert;
    actions.appendChild(certLink);
  }
  if (activeMonitor.sarifPath) {
    const sarifLink = document.createElement("a");
    sarifLink.id = "monitorSarifLink";
    sarifLink.className = "link-btn btn-outline";
    sarifLink.href = "/api/monitor/latest/export.sarif";
    sarifLink.download = "monitor.sarif";
    sarifLink.textContent = "SARIF";
    actions.appendChild(sarifLink);
  }
  const monStatus = document.createElement("span");
  monStatus.setAttribute("role", "status");
  monStatus.style.cssText = "font-size:12px;font-weight:600;color:var(--pass)";
  if (activeMonitor.receiptPath) {
    const verifyBtn = document.createElement("button");
    verifyBtn.type = "button";
    verifyBtn.id = "monitorVerifyBtn";
    verifyBtn.className = "btn-outline";
    verifyBtn.textContent = t.verifyReceipt;
    verifyBtn.addEventListener("click", async () => {
      try {
        const recRes = await fetch("/api/monitor/latest/signoff.json");
        if (!recRes.ok) throw new Error("Receipt fetch failed");
        const receipt = await recRes.json();
        const verRes = await fetch("/api/verify-receipt", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
          body: JSON.stringify({ receipt })
        });
        const ver = await verRes.json();
        const msg = ver.ok ? t.receiptVerified : (t.receiptInvalid + ": " + (ver.reason || ""));
        monStatus.style.color = ver.ok ? "var(--pass)" : "var(--fail)";
        monStatus.textContent = msg;
        showToast(msg);
      } catch (err) {
        showError(String(err?.message || err));
      }
    });
    actions.appendChild(verifyBtn);
  }
  const monIssueBtn = createCopyIssueDraftButton("monitorIssueBtn", () => ({ manifestPath: activeMonitor.monitorPath }), monStatus);
  const monCsvLink = document.createElement("a");
  monCsvLink.id = "monitorCsvLink";
  monCsvLink.className = "link-btn btn-outline";
  monCsvLink.href = "/api/monitor/latest/export.csv";
  monCsvLink.download = "monitor.csv";
  monCsvLink.textContent = "CSV";
  const monJsonLink = document.createElement("a");
  monJsonLink.id = "monitorJsonLink";
  monJsonLink.className = "link-btn btn-outline";
  monJsonLink.href = "/api/monitor/latest/export.json";
  monJsonLink.download = "monitor.json";
  monJsonLink.textContent = "JSON";
  actions.append(monIssueBtn, monCsvLink, monJsonLink, monStatus);
  card.appendChild(actions);

  mount.appendChild(card);
}

function renderLinksView() {
  if (!activeLinks) return;
  const t = COPY[lang];
  const m = activeLinks.manifest || {};
  document.getElementById("emptyView").hidden = true;
  document.getElementById("dockBar").hidden = false;
  document.getElementById("workspace").hidden = false;
  document.getElementById("issuesBar").hidden = true;

  const mount = document.getElementById("stageMount");
  mount.innerHTML = "";

  const card = document.createElement("div");
  card.style.cssText = "width:100%;max-width:960px;background:var(--bg);border:1px solid var(--line);border-radius:16px;padding:20px;display:flex;flex-direction:column;gap:14px";

  const head = document.createElement("div");
  head.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap";
  const left = document.createElement("div");
  left.style.cssText = "display:flex;align-items:center;gap:10px;flex-wrap:wrap";
  const badge = document.createElement("span");
  badge.className = "verdict-pill " + (activeLinks.verdict === "PASS" ? "pass" : "fail");
  badge.textContent = (activeLinks.verdict || "FAIL") + " · " + (activeLinks.healthScore ?? 0) + "/100 (" + (activeLinks.grade || "F") + ")";
  const titleEl = document.createElement("strong");
  titleEl.style.fontSize = "15px";
  titleEl.textContent = m.entryUrl || "";
  left.append(badge, titleEl);

  const metaEl = document.createElement("span");
  metaEl.style.cssText = "font-size:12.5px;color:var(--ink-2)";
  metaEl.textContent = (lang === "ko"
    ? (m.pagesCrawled ?? 0) + "페이지 · " + (m.linksChecked ?? 0) + "건 검사 · 깨짐 " + (m.brokenCount ?? 0) + "건" + ((m.warningCount ?? 0) > 0 ? " · 경고 " + m.warningCount + "건" : "")
    : (m.pagesCrawled ?? 0) + " pages · " + (m.linksChecked ?? 0) + " refs · " + (m.brokenCount ?? 0) + " broken" + ((m.warningCount ?? 0) > 0 ? " · " + m.warningCount + " warnings" : ""));
  head.append(left, metaEl);
  card.appendChild(head);

  const broken = Array.isArray(m.brokenLinks) ? m.brokenLinks : [];
  if (broken.length === 0) {
    const okRow = document.createElement("div");
    okRow.className = "flow-step-row";
    okRow.style.borderLeft = "3px solid var(--pass)";
    okRow.textContent = t.linksClean;
    card.appendChild(okRow);
  } else {
    const wrap = document.createElement("div");
    wrap.className = "links-table-wrap";
    wrap.setAttribute("tabindex", "0");
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", lang === "ko" ? "깨진 링크 목록" : "Broken links table");
    const table = document.createElement("table");
    table.className = "links-table";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    for (const label of (lang === "ko" ? ["상태", "유형", "깨진 URL", "발견 페이지"] : ["Status", "Kind", "Broken URL", "Found On"])) {
      const th = document.createElement("th");
      th.setAttribute("scope", "col");
      th.textContent = label;
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    const tbody = document.createElement("tbody");
    for (const b of broken) {
      const tr = document.createElement("tr");
      const tdStatus = document.createElement("td");
      const stChip = document.createElement("span");
      stChip.className = "flow-chip";
      stChip.style.color = "var(--fail)";
      stChip.textContent = b.status ? "HTTP " + b.status : (b.error || "ERR");
      tdStatus.appendChild(stChip);
      const tdKind = document.createElement("td");
      tdKind.textContent = b.kind || "link";
      const tdUrl = document.createElement("td");
      const cUrl = document.createElement("code");
      cUrl.textContent = b.url || "";
      tdUrl.appendChild(cUrl);
      const tdFrom = document.createElement("td");
      const cFrom = document.createElement("code");
      cFrom.textContent = b.foundOn || "";
      tdFrom.appendChild(cFrom);
      tr.append(tdStatus, tdKind, tdUrl, tdFrom);
      tbody.appendChild(tr);
    }
    table.append(thead, tbody);
    wrap.appendChild(table);
    card.appendChild(wrap);
  }

  const actions = document.createElement("div");
  actions.className = "prompt-row";
  if (activeLinks.runId) {
    const htmlLink = document.createElement("a");
    htmlLink.id = "linksHtmlLink";
    htmlLink.className = "link-btn btn-accent";
    htmlLink.href = "/runs/" + encodeURIComponent(activeLinks.runId) + "/links.html";
    htmlLink.target = "_blank";
    htmlLink.rel = "noreferrer";
    htmlLink.textContent = t.openPortfolioHtml;
    actions.appendChild(htmlLink);

    const certLink = document.createElement("a");
    certLink.id = "linksCertLink";
    certLink.className = "link-btn btn-outline";
    certLink.href = "/runs/" + encodeURIComponent(activeLinks.runId) + "/signoff.html?lang=" + encodeURIComponent(lang);
    certLink.target = "_blank";
    certLink.rel = "noreferrer";
    certLink.textContent = t.pdfCert;
    actions.appendChild(certLink);
  }
  const fixBtn = document.createElement("button");
  fixBtn.type = "button";
  fixBtn.id = "linksCopyFixBtn";
  fixBtn.className = "btn-outline";
  fixBtn.textContent = t.copyFix;
  fixBtn.addEventListener("click", async () => {
    const text = m.fixPrompt?.[lang === "ko" ? "ko" : "en"] || "";
    const ok = await copyTextSafe(text);
    showToast(ok ? t.fixCopied : t.copyFailed);
  });
  actions.appendChild(fixBtn);
  if (activeLinks.runId) {
    const sarifLink = document.createElement("a");
    sarifLink.id = "linksSarifLink";
    sarifLink.className = "link-btn btn-outline";
    sarifLink.href = "/runs/" + encodeURIComponent(activeLinks.runId) + "/links.sarif";
    sarifLink.download = "links.sarif";
    sarifLink.textContent = "SARIF";
    actions.appendChild(sarifLink);

    const jsonLink = document.createElement("a");
    jsonLink.id = "linksJsonLink";
    jsonLink.className = "link-btn btn-outline";
    jsonLink.href = "/runs/" + encodeURIComponent(activeLinks.runId) + "/links.json";
    jsonLink.download = "links.json";
    jsonLink.textContent = "JSON";
    actions.appendChild(jsonLink);
  }
  card.appendChild(actions);
  mount.appendChild(card);
}

async function runLinksAction(siteUrl, maxPagesRaw, checkExternal) {
  if (!siteUrl) {
    showError(lang === "ko" ? "URL을 입력하세요" : "Enter a site URL");
    return;
  }
  showError("");
  setBusy(true, COPY[lang].crawlingLinks);
  try {
    const res = await fetch("/api/links", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({
        url: siteUrl,
        maxPages: Number(maxPagesRaw || 10),
        checkExternal: Boolean(checkExternal),
        lang
      })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Link crawl failed");
      return;
    }
    activeLinks = data;
    activeShip = null;
    activeFlow = null;
    activeAudit = null;
    activeCompare = null;
    activeMonitor = null;
    activePortfolio = null;
    renderLinksView();
  } catch (err) {
    showError(String(err));
  } finally {
    setBusy(false, "");
  }
}

function renderShipView() {
  if (!activeShip) return;
  const t = COPY[lang];
  const isKo = lang !== "en";
  const m = activeShip.manifest || activeShip;
  const decision = String(activeShip.shipDecision || m.shipDecision || (activeShip.verdict === "PASS" ? "SHIP_READY" : "DO_NOT_SHIP"));
  const passed = decision === "SHIP_READY";
  const pillars = Array.isArray(m.pillars) ? m.pillars : (Array.isArray(activeShip.pillars) ? activeShip.pillars : []);
  const passedCount = pillars.filter((p) => p.status === "PASS").length;
  const score = activeShip.healthScore ?? m.healthScore ?? 0;
  const grade = activeShip.grade || m.grade || "F";

  document.getElementById("emptyView").hidden = true;
  document.getElementById("dockBar").hidden = false;
  document.getElementById("workspace").hidden = false;
  document.getElementById("compareControls").hidden = true;
  document.getElementById("copyPrBtn").hidden = true;
  document.getElementById("downloadLink").hidden = true;
  document.getElementById("issuesBar").hidden = true;

  const pill = document.getElementById("statPill");
  pill.hidden = false;
  pill.className = "stat-pill" + (passed ? "" : " fail");
  document.getElementById("statDot").className = "dot" + (passed ? "" : " fail");
  document.getElementById("statText").textContent = decision.replaceAll("_", " ") + " · " + score + "/100 (" + grade + ")";

  const mount = document.getElementById("stageMount");
  mount.innerHTML = "";

  const card = document.createElement("section");
  card.id = "shipResultCard";
  card.className = "audit-card";

  const head = document.createElement("div");
  head.className = "audit-head";
  const left = document.createElement("div");
  const titleEl = document.createElement("h2");
  titleEl.style.cssText = "margin:0;font-size:18px;font-weight:800";
  titleEl.textContent = (isKo ? "출시 전 6대 영역 검증" : "Pre-Launch 6-Pillar Ship Check") + " — " + decision.replaceAll("_", " ");
  const metaEl = document.createElement("div");
  metaEl.style.cssText = "font-size:12.5px;color:var(--ink-3);margin-top:4px;overflow-wrap:anywhere";
  metaEl.textContent = [
    m.targetUrl || m.afterOrigin || "",
    passedCount + "/" + pillars.length + (isKo ? " 영역 통과" : " pillars passed"),
    (isKo ? "깨진 링크 " : "Broken links ") + (m.brokenLinksCount ?? 0)
  ].filter(Boolean).join(" · ");
  left.append(titleEl, metaEl);

  const ring = document.createElement("div");
  ring.className = "score-ring " + (passed ? "pass" : "fail");
  ring.textContent = score + "/100 (" + grade + ")";
  head.append(left, ring);
  card.appendChild(head);

  const wrap = document.createElement("div");
  wrap.className = "links-table-wrap";
  wrap.setAttribute("tabindex", "0");
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", isKo ? "5대 출시 검증 영역" : "5 pre-launch verification pillars");
  const table = document.createElement("table");
  table.className = "links-table";
  table.id = "shipPillarsTable";
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  for (const label of (isKo ? ["영역", "판정", "요약"] : ["Pillar", "Status", "Summary"])) {
    const th = document.createElement("th");
    th.setAttribute("scope", "col");
    th.textContent = label;
    hr.appendChild(th);
  }
  thead.appendChild(hr);
  const tbody = document.createElement("tbody");
  for (const p of pillars) {
    const tr = document.createElement("tr");
    const thName = document.createElement("th");
    thName.setAttribute("scope", "row");
    thName.textContent = isKo ? (p.labelKo || p.id) : (p.labelEn || p.id);
    const tdStatus = document.createElement("td");
    const stChip = document.createElement("span");
    stChip.className = "flow-chip";
    stChip.style.color = p.status === "PASS" ? "var(--pass)" : (p.status === "WARN" ? "var(--warn)" : "var(--fail)");
    stChip.textContent = p.status || "FAIL";
    tdStatus.appendChild(stChip);
    const tdDetail = document.createElement("td");
    tdDetail.textContent = isKo ? (p.detailKo || p.detailEn || "") : (p.detailEn || p.detailKo || "");
    tr.append(thName, tdStatus, tdDetail);
    tbody.appendChild(tr);
  }
  table.append(thead, tbody);
  wrap.appendChild(table);
  card.appendChild(wrap);

  const fixText = m.fixPrompt?.[isKo ? "ko" : "en"] || "";
  if (fixText) {
    const details = document.createElement("details");
    details.open = !passed;
    const summary = document.createElement("summary");
    summary.style.cssText = "cursor:pointer;font-weight:700;font-size:13px;padding:4px 0";
    summary.textContent = isKo ? "통합 AI 수정 프롬프트" : "Unified AI Fix Prompt";
    const pre = document.createElement("pre");
    pre.style.cssText = "margin:6px 0 0;padding:12px;border-radius:10px;background:var(--stage);border:1px solid var(--line);font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow:auto;max-height:220px";
    pre.textContent = fixText;
    details.append(summary, pre);
    card.appendChild(details);
  }

  const shipStatus = document.createElement("span");
  shipStatus.id = "shipVerifyStatus";
  shipStatus.style.cssText = "font-size:12px;font-weight:600;color:var(--ink-2)";
  shipStatus.setAttribute("role", "status");
  shipStatus.setAttribute("aria-live", "polite");

  const actions = document.createElement("div");
  actions.className = "prompt-row";
  if (activeShip.runId) {
    const rid = encodeURIComponent(activeShip.runId);
    const htmlLink = document.createElement("a");
    htmlLink.id = "shipHtmlLink";
    htmlLink.className = "link-btn btn-accent";
    htmlLink.href = "/runs/" + rid + "/ship.html";
    htmlLink.target = "_blank";
    htmlLink.rel = "noreferrer";
    htmlLink.textContent = t.openPortfolioHtml;
    actions.appendChild(htmlLink);

    const certLink = document.createElement("a");
    certLink.id = "shipCertLink";
    certLink.className = "link-btn btn-outline";
    certLink.href = "/runs/" + rid + "/signoff.html?lang=" + encodeURIComponent(lang);
    certLink.target = "_blank";
    certLink.rel = "noreferrer";
    certLink.textContent = t.pdfCert;
    actions.appendChild(certLink);

    const verifyBtn = document.createElement("button");
    verifyBtn.type = "button";
    verifyBtn.id = "shipVerifyBtn";
    verifyBtn.className = "btn-outline";
    verifyBtn.textContent = t.verifyReceipt;
    verifyBtn.addEventListener("click", async () => {
      try {
        const verRes = await fetch("/api/verify-receipt", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
          body: JSON.stringify({ runId: activeShip.runId })
        });
        const ver = await verRes.json();
        const msg = ver.ok ? t.receiptVerified : (t.receiptInvalid + ": " + (ver.reason || ""));
        shipStatus.style.color = ver.ok ? "var(--pass)" : "var(--fail)";
        shipStatus.textContent = msg;
        showToast(msg);
      } catch (err) {
        showError(String(err?.message || err));
      }
    });
    actions.appendChild(verifyBtn);
  }
  if (fixText) {
    const fixBtn = document.createElement("button");
    fixBtn.type = "button";
    fixBtn.id = "shipCopyFixBtn";
    fixBtn.className = "btn-outline";
    fixBtn.textContent = t.copyFix;
    fixBtn.addEventListener("click", async () => {
      const ok = await copyTextSafe(fixText);
      showToast(ok ? t.fixCopied : t.copyFailed);
    });
    actions.appendChild(fixBtn);
  }
  if (activeShip.runId) {
    const rid = encodeURIComponent(activeShip.runId);
    const issueBtn = createCopyIssueDraftButton("shipIssueBtn", () => ({ runId: activeShip.runId }), shipStatus);
    const cardLink = document.createElement("a");
    cardLink.id = "shipCardLink";
    cardLink.className = "link-btn btn-outline";
    cardLink.href = "/runs/" + rid + "/export.svg?lang=" + encodeURIComponent(lang);
    cardLink.target = "_blank";
    cardLink.rel = "noreferrer";
    cardLink.textContent = t.openPortfolioCard;
    const sarifLink = document.createElement("a");
    sarifLink.id = "shipSarifLink";
    sarifLink.className = "link-btn btn-outline";
    sarifLink.href = "/runs/" + rid + "/export.sarif";
    sarifLink.download = "ship.sarif";
    sarifLink.textContent = "SARIF";
    const csvLink = document.createElement("a");
    csvLink.id = "shipCsvLink";
    csvLink.className = "link-btn btn-outline";
    csvLink.href = "/runs/" + rid + "/export.csv";
    csvLink.download = "ship.csv";
    csvLink.textContent = "CSV";
    const jsonLink = document.createElement("a");
    jsonLink.id = "shipJsonLink";
    jsonLink.className = "link-btn btn-outline";
    jsonLink.href = "/runs/" + rid + "/export.json";
    jsonLink.download = "ship.json";
    jsonLink.textContent = "JSON";
    actions.append(issueBtn, cardLink, sarifLink, csvLink, jsonLink);
  }
  actions.appendChild(shipStatus);
  card.appendChild(actions);
  mount.appendChild(card);
}

async function runShipAction(siteUrl, routesRaw) {
  if (!siteUrl) {
    showError(lang === "ko" ? "URL을 입력하세요" : "Enter a site URL");
    return;
  }
  showError("");
  setBusy(true, COPY[lang].shipping);
  try {
    const routes = routesRaw ? routesRaw.split(",").map((r) => r.trim()).filter(Boolean) : null;
    const minScoreRaw = document.getElementById("minScoreSelect").value;
    const throttleVal = document.getElementById("throttleSelect").value;
    const res = await fetch("/api/ship", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({
        url: siteUrl,
        routes,
        sitemap: document.getElementById("sitemapOpt").checked,
        minScore: minScoreRaw ? Number(minScoreRaw) : null,
        mobile: document.getElementById("mobileOpt").checked,
        checkKeyboard: document.getElementById("keyboardOpt").checked,
        probeSecurity: document.getElementById("probeSecurityOpt").checked,
        throttle: throttleVal && throttleVal !== "none" ? throttleVal : null,
        sarif: true,
        receipt: true,
        lang
      })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Ship gate failed");
      return;
    }
    activeShip = data;
    activeAudit = null;
    activeCompare = null;
    activeLinks = null;
    activeFlow = null;
    activeMonitor = null;
    activePortfolio = null;
    document.getElementById("dockAfter").value = siteUrl;
    await refreshHistory(activeShip.runId).catch(() => {});
    renderShipView();
  } catch (err) {
    showError(String(err));
  } finally {
    setBusy(false, "");
  }
}

function renderFlowView() {
  if (!activeFlow) return;
  const t = COPY[lang];
  const m = activeFlow.manifest || {};
  document.getElementById("emptyView").hidden = true;
  document.getElementById("dockBar").hidden = false;
  document.getElementById("workspace").hidden = false;
  document.getElementById("issuesBar").hidden = true;

  const mount = document.getElementById("stageMount");
  mount.innerHTML = "";

  const card = document.createElement("div");
  card.style.cssText = "width:100%;max-width:960px;background:var(--bg);border:1px solid var(--line);border-radius:16px;padding:20px;display:flex;flex-direction:column;gap:14px";

  const head = document.createElement("div");
  head.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap";
  const left = document.createElement("div");
  left.style.cssText = "display:flex;align-items:center;gap:10px;flex-wrap:wrap";
  const badge = document.createElement("span");
  badge.className = "verdict-pill " + (activeFlow.verdict === "PASS" ? "pass" : "fail");
  badge.textContent = (activeFlow.verdict || "FAIL") + " · " + (activeFlow.healthScore ?? 0) + "/100 (" + (activeFlow.grade || "F") + ")";
  const titleEl = document.createElement("strong");
  titleEl.style.fontSize = "16px";
  titleEl.textContent = m.flowName || m.name || "Vibe Flow";
  left.append(badge, titleEl);

  const surfaces = Array.isArray(m.surfaces) && m.surfaces.length > 0
    ? m.surfaces
    : [{ id: "desktop", labelKo: "데스크톱", labelEn: "Desktop", steps: Array.isArray(m.steps) ? m.steps : [], durationMs: m.durationMs ?? 0 }];
  const allSteps = surfaces.flatMap((sf) => Array.isArray(sf.steps) ? sf.steps : []);
  const passedCount = allSteps.filter((s) => s.ok === true || s.status === "PASSED").length;
  const totalDuration = surfaces.reduce((acc, sf) => acc + Number(sf.durationMs ?? 0), 0);

  const metaEl = document.createElement("span");
  metaEl.style.cssText = "font-size:12.5px;color:var(--ink-2)";
  metaEl.textContent = passedCount + "/" + allSteps.length + " steps · " + totalDuration + "ms · " + (m.startUrl || m.targetUrl || "");
  head.append(left, metaEl);
  card.appendChild(head);

  const list = document.createElement("div");
  list.id = "flowStepTimeline";
  list.style.cssText = "display:flex;flex-direction:column;gap:6px";
  for (const sf of surfaces) {
    if (surfaces.length > 1) {
      const sfHead = document.createElement("div");
      sfHead.style.cssText = "font-size:12px;font-weight:700;color:var(--ink-2);margin-top:4px";
      sfHead.textContent = (lang === "ko" ? (sf.labelKo || sf.id) : (sf.labelEn || sf.id)) + " · " + (sf.ok ? "PASS" : "FAIL");
      list.appendChild(sfHead);
    }
    const sfSteps = Array.isArray(sf.steps) ? sf.steps : [];
    for (let idx = 0; idx < sfSteps.length; idx += 1) {
      const st = sfSteps[idx];
      const passed = st.ok === true || st.status === "PASSED";
      const statusLabel = passed ? "PASSED" : "FAILED";
      const row = document.createElement("div");
      row.className = "flow-step-row";
      const info = document.createElement("div");
      info.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0";
      const stPill = document.createElement("span");
      stPill.className = "flow-chip";
      stPill.style.color = passed ? "var(--pass)" : "var(--fail)";
      stPill.textContent = "#" + (typeof st.index === "number" ? st.index : idx + 1) + " " + st.action + " · " + statusLabel;
      const lbl = document.createElement("span");
      lbl.style.fontWeight = "600";
      lbl.textContent = st.label || st.value || st.text || st.urlPattern || "";
      info.append(stPill, lbl);
      if (st.matchedBy) {
        const mChip = document.createElement("span");
        mChip.className = "flow-chip";
        mChip.textContent = st.matchedBy;
        info.appendChild(mChip);
      }
      if (st.redacted) {
        const rChip = document.createElement("span");
        rChip.className = "flow-chip";
        rChip.textContent = "REDACTED";
        info.appendChild(rChip);
      }
      if (st.error) {
        const errSpan = document.createElement("span");
        errSpan.style.cssText = "color:var(--fail);font-size:12px";
        errSpan.textContent = st.error;
        info.appendChild(errSpan);
      }
      const dur = document.createElement("span");
      dur.style.cssText = "font-size:12px;color:var(--ink-3);flex-shrink:0";
      dur.textContent = (st.durationMs ?? 0) + "ms";
      row.append(info, dur);
      list.appendChild(row);
    }
  }
  card.appendChild(list);

  const actions = document.createElement("div");
  actions.className = "prompt-row";
  if (activeFlow.runId) {
    const htmlLink = document.createElement("a");
    htmlLink.id = "flowHtmlLink";
    htmlLink.className = "link-btn btn-accent";
    htmlLink.href = "/runs/" + encodeURIComponent(activeFlow.runId) + "/flow-report.html";
    htmlLink.target = "_blank";
    htmlLink.rel = "noreferrer";
    htmlLink.textContent = t.openPortfolioHtml;
    actions.appendChild(htmlLink);
  }
  if (activeFlow.playwrightCode) {
    const pwBtn = document.createElement("button");
    pwBtn.type = "button";
    pwBtn.id = "flowCopyPlaywrightBtn";
    pwBtn.className = "btn-outline";
    pwBtn.textContent = t.copyPlaywright;
    pwBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(activeFlow.playwrightCode);
        showToast(t.playwrightCopied);
      } catch {
        showToast(t.copyFailed);
      }
    });
    actions.appendChild(pwBtn);
  }
  const flowStatus = document.createElement("span");
  flowStatus.setAttribute("role", "status");
  flowStatus.style.cssText = "font-size:12px;font-weight:600;color:var(--pass)";
  const fixBtn = document.createElement("button");
  fixBtn.type = "button";
  fixBtn.id = "flowCopyFixBtn";
  fixBtn.className = "btn-outline";
  fixBtn.textContent = t.copyFix;
  fixBtn.addEventListener("click", async () => {
    try {
      const res = await fetch("/api/fix-prompt", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
        body: JSON.stringify({ manifest: m, lang, targetTool: activeTool })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Fix prompt failed");
      await navigator.clipboard.writeText(data.prompt || "");
      flowStatus.textContent = t.fixCopied;
      showToast(t.fixCopied);
    } catch (err) {
      showError(String(err?.message || err));
    }
  });
  actions.appendChild(fixBtn);
  if (activeFlow.runId) {
    const jsonLink = document.createElement("a");
    jsonLink.id = "flowJsonLink";
    jsonLink.className = "link-btn btn-outline";
    jsonLink.href = "/runs/" + encodeURIComponent(activeFlow.runId) + "/flow-result.json";
    jsonLink.download = "flow-result.json";
    jsonLink.textContent = "JSON";
    actions.appendChild(jsonLink);
  }
  actions.appendChild(flowStatus);
  card.appendChild(actions);

  mount.appendChild(card);
}

async function runFlowAction(flowText, overrideUrl) {
  let parsedFlow;
  try {
    parsedFlow = JSON.parse(String(flowText || "").trim());
  } catch {
    showError(lang === "ko" ? "유효한 Vibe Flow JSON을 입력하세요" : "Enter valid Vibe Flow JSON");
    return;
  }
  showError("");
  setBusy(true, COPY[lang].replayingFlow);
  try {
    const res = await fetch("/api/flow", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({
        flow: parsedFlow,
        ...(overrideUrl ? { baseUrl: overrideUrl } : {}),
        mobile: document.getElementById("mobileOpt").checked,
        checkKeyboard: document.getElementById("keyboardOpt").checked,
        probeSecurity: document.getElementById("probeSecurityOpt").checked,
        throttle: document.getElementById("throttleSelect")?.value || "none",
        lang
      })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Flow replay failed");
      return;
    }
    activeFlow = data;
    activeAudit = null;
    activeCompare = null;
    activeMonitor = null;
    activePortfolio = null;
    renderFlowView();
  } catch (err) {
    showError(String(err));
  } finally {
    setBusy(false, "");
  }
}

async function runMonitorAction(siteUrl, retriesRaw) {
  if (!siteUrl) {
    showError(lang === "ko" ? "URL을 입력하세요" : "Enter a site URL");
    return;
  }
  showError("");
  setBusy(true, COPY[lang].monitoring);
  try {
    const minScoreRaw = document.getElementById("minScoreSelect").value;
    const res = await fetch("/api/monitor", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({
        afterUrl: siteUrl,
        retries: Number(retriesRaw || 0),
        minScore: minScoreRaw ? Number(minScoreRaw) : null,
        mobile: document.getElementById("mobileOpt").checked,
        receipt: true,
        sarif: true,
        lang
      })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Monitor check failed");
      return;
    }
    activeMonitor = data;
    document.getElementById("dockAfter").value = siteUrl;
    renderMonitorView();
  } catch (err) {
    showError(String(err));
  } finally {
    setBusy(false, "");
  }
}

async function runCompareAction(beforeUrl, afterUrl) {
  showError("");
  setBusy(true, COPY[lang].capturing);
  try {
    const res = await fetch("/api/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({
        beforeUrl: beforeUrl || null,
        afterUrl,
        mobile: document.getElementById("mobileOpt").checked,
        ignoreAntialiasing: document.getElementById("ignoreAaOpt").checked,
        checkKeyboard: document.getElementById("keyboardOpt").checked,
        probeSecurity: document.getElementById("probeSecurityOpt").checked,
        explore: document.getElementById("exploreOpt").checked,
        themes: document.getElementById("bothThemesOpt").checked ? ["light", "dark"] : null,
        lang
      })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Compare failed");
      return;
    }
    activeCompare = data.report;
    activeAudit = null;
    activeIdx = 0;
    document.getElementById("dockBefore").value = beforeUrl || "";
    document.getElementById("dockAfter").value = afterUrl || "";
    await refreshHistory(activeCompare.runId).catch(() => {});
    renderCompareView();
  } catch (err) {
    showError(String(err));
  } finally {
    setBusy(false, "");
  }
}

async function runAuditAction(siteUrl, routesRaw) {
  if (!siteUrl) {
    showError(lang === "ko" ? "URL을 입력하세요" : "Enter a site URL");
    return;
  }
  showError("");
  setBusy(true, COPY[lang].auditing);
  try {
    const routes = routesRaw ? routesRaw.split(",").map((r) => r.trim()).filter(Boolean) : null;
    const minScoreRaw = document.getElementById("minScoreSelect").value;
    const res = await fetch("/api/audit", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({
        afterUrl: siteUrl,
        routes,
        sitemap: document.getElementById("sitemapOpt").checked,
        minScore: minScoreRaw ? Number(minScoreRaw) : null,
        mobile: document.getElementById("mobileOpt").checked,
        ignoreAntialiasing: document.getElementById("ignoreAaOpt").checked,
        checkKeyboard: document.getElementById("keyboardOpt").checked,
        probeSecurity: document.getElementById("probeSecurityOpt").checked,
        explore: document.getElementById("exploreOpt").checked,
        themes: document.getElementById("bothThemesOpt").checked ? ["light", "dark"] : null,
        lang
      })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Site audit failed");
      return;
    }
    activeAudit = data;
    activeShip = null;
    activeCompare = null;
    document.getElementById("dockAfter").value = siteUrl;
    await refreshHistory(activeAudit.runId).catch(() => {});
    renderAuditView();
  } catch (err) {
    showError(String(err));
  } finally {
    setBusy(false, "");
  }
}

async function saveBaselineAction(url) {
  if (!url) {
    showError("URL을 입력하세요");
    return;
  }
  showError("");
  setBusy(true, COPY[lang].savingBase);
  try {
    const res = await fetch("/api/baseline", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({ url, mobile: document.getElementById("mobileOpt").checked })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Baseline failed");
      return;
    }
    await refreshBaseline();
    showToast(COPY[lang].baseSaved);
  } catch (err) {
    showError(String(err));
  } finally {
    setBusy(false, "");
  }
}

const dialog = document.getElementById("lightbox");
function openLightbox(title, src) {
  document.getElementById("lbTitle").textContent = title;
  const img = document.getElementById("lbImg");
  img.src = src;
  img.alt = title;
  dialog.showModal();
}
if (!("closedBy" in HTMLDialogElement.prototype)) {
  let pressedOutside = false;
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  dialog.addEventListener("pointerdown", (e) => { pressedOutside = outside(e); });
  dialog.addEventListener("pointerup", (e) => { if (pressedOutside && outside(e)) dialog.close(); });
}

const aaOptEl = document.getElementById("ignoreAaOpt");
if (!("switch" in HTMLInputElement.prototype)) {
  aaOptEl.setAttribute("role", "switch");
  aaOptEl.classList.add("switch-fallback");
}
const launchButtons = [...document.querySelectorAll("[data-launch]")];
function selectLaunchTab(nextTab, { focus = false } = {}) {
  launchTab = nextTab;
  const isCompare = launchTab === "compare";
  const isAudit = launchTab === "audit";
  const isLinks = launchTab === "links";
  const isFlow = launchTab === "flow";
  const isMonitor = launchTab === "monitor";
  const isPortfolio = launchTab === "portfolio";
  launchButtons.forEach((b) => {
    const selected = b.dataset.launch === launchTab;
    b.setAttribute("aria-selected", String(selected));
    b.setAttribute("tabindex", selected ? "0" : "-1");
    if (selected) {
      b.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (focus) b.focus();
    }
  });
  document.getElementById("emptyForm").hidden = !isCompare;
  document.getElementById("auditForm").hidden = !isAudit;
  document.getElementById("linksForm").hidden = !isLinks;
  document.getElementById("flowForm").hidden = !isFlow;
  document.getElementById("monitorForm").hidden = !isMonitor;
  document.getElementById("portfolioForm").hidden = !isPortfolio;
  const mobileWrap = document.getElementById("mobileWrap");
  if (mobileWrap) mobileWrap.hidden = isLinks || isPortfolio;
  document.getElementById("ignoreAaWrap").hidden = !isCompare;
  document.getElementById("keyboardWrap").hidden = isLinks || isPortfolio;
  document.getElementById("probeSecurityWrap").hidden = isLinks || isPortfolio;
  document.getElementById("throttleWrap").hidden = isLinks || isPortfolio;
  document.getElementById("baselineBtn").hidden = !isCompare;
  document.getElementById("shipGateBtn").hidden = !isAudit;
  document.getElementById("auditDemoBtn").hidden = !isAudit;
  document.getElementById("exploreWrap").hidden = !isAudit;
  document.getElementById("bothThemesWrap").hidden = !isAudit;
  document.getElementById("sitemapWrap").hidden = !isAudit;
  document.getElementById("minScoreWrap").hidden = isCompare || isFlow || isLinks;
  const h = document.getElementById("heroHeading");
  if (h) {
    h.textContent = isPortfolio
      ? (COPY[lang].portfolioTitle || "Multi-Client QA Portfolio")
      : (isMonitor
        ? (COPY[lang].monitorTitle || "Production SLA Monitor")
        : (isFlow
          ? (COPY[lang].flowTitle || "Resilient Vibe Flow Replay")
          : (isLinks
            ? (COPY[lang].linksTitle || "Multi-Page Broken Link & Asset Crawler")
            : (isAudit ? (COPY[lang].auditTitle || "Site QA Audit") : COPY[lang].title))));
  }
}
launchButtons.forEach((btn, idx) => {
  btn.setAttribute("tabindex", btn.getAttribute("aria-selected") === "true" ? "0" : "-1");
  btn.addEventListener("click", () => selectLaunchTab(btn.dataset.launch));
  btn.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      selectLaunchTab(launchButtons[(idx + 1) % launchButtons.length].dataset.launch, { focus: true });
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      selectLaunchTab(launchButtons[(idx - 1 + launchButtons.length) % launchButtons.length].dataset.launch, { focus: true });
    } else if (e.key === "Home") {
      e.preventDefault();
      selectLaunchTab(launchButtons[0].dataset.launch, { focus: true });
    } else if (e.key === "End") {
      e.preventDefault();
      selectLaunchTab(launchButtons[launchButtons.length - 1].dataset.launch, { focus: true });
    }
  });
});
document.getElementById("linksForm").addEventListener("submit", (e) => {
  e.preventDefault();
  runLinksAction(
    document.getElementById("linksUrlInput").value.trim(),
    document.getElementById("linksMaxPagesSelect").value,
    document.getElementById("linksExternalOpt").checked
  );
});
document.getElementById("flowForm").addEventListener("submit", (e) => {
  e.preventDefault();
  runFlowAction(document.getElementById("flowJsonInput").value, document.getElementById("flowUrlInput").value.trim());
});
document.getElementById("flowFileInput").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    document.getElementById("flowJsonInput").value = await file.text();
  } catch (err) {
    showError(String(err));
  }
});
document.getElementById("flowSampleBtn").addEventListener("click", () => {
  const originUrl = window.location.origin + "/";
  const sample = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-flow",
    name: "Local Studio Smoke Flow",
    startUrl: originUrl,
    steps: [
      { action: "click", label: "Open Site Audit tab", locator: { role: "tab", name: COPY[lang].tabAudit, cssFallback: '[data-launch="audit"]' } },
      { action: "assert-visible", label: "Verify audit form visible", locator: { cssFallback: "#auditUrlInput" } },
      { action: "audit-checkpoint", label: "Verify Studio health" }
    ]
  };
  document.getElementById("flowJsonInput").value = JSON.stringify(sample, null, 2);
});
document.getElementById("emptyForm").addEventListener("submit", (e) => {
  e.preventDefault();
  runCompareAction(document.getElementById("beforeInput").value.trim(), document.getElementById("afterInput").value.trim());
});
document.getElementById("auditForm").addEventListener("submit", (e) => {
  e.preventDefault();
  runAuditAction(document.getElementById("auditUrlInput").value.trim(), document.getElementById("auditRoutesInput").value.trim());
});
document.getElementById("shipGateBtn").addEventListener("click", () => {
  runShipAction(document.getElementById("auditUrlInput").value.trim(), document.getElementById("auditRoutesInput").value.trim());
});
document.getElementById("monitorForm").addEventListener("submit", (e) => {
  e.preventDefault();
  runMonitorAction(document.getElementById("monitorUrlInput").value.trim(), document.getElementById("monitorRetriesSelect").value);
});
document.getElementById("portfolioForm").addEventListener("submit", (e) => {
  e.preventDefault();
  runPortfolioAction(
    document.getElementById("portfolioBrandInput").value.trim(),
    document.getElementById("portfolioTitleInput").value.trim(),
    document.getElementById("portfolioUrlsInput")?.value || ""
  );
});
document.getElementById("dockForm").addEventListener("submit", (e) => {
  e.preventDefault();
  runCompareAction(document.getElementById("dockBefore").value.trim(), document.getElementById("dockAfter").value.trim());
});
document.getElementById("dockAuditBtn").addEventListener("click", () => {
  const url = document.getElementById("dockAfter").value.trim() || document.getElementById("dockBefore").value.trim();
  runAuditAction(url, "");
});
document.getElementById("baselineBtn").addEventListener("click", () => {
  const url = document.getElementById("beforeInput").value.trim() || document.getElementById("afterInput").value.trim();
  saveBaselineAction(url);
});
document.getElementById("auditDemoBtn").addEventListener("click", async () => {
  showError("");
  setBusy(true, COPY[lang].auditing);
  try {
    const res = await fetch("/api/audit-demo", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({ lang })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Demo audit failed");
      return;
    }
    activeAudit = data;
    activeShip = null;
    activeCompare = null;
    await refreshHistory(activeAudit.runId).catch(() => {});
    renderAuditView();
  } catch (err) {
    showError(String(err));
  } finally {
    setBusy(false, "");
  }
});
document.getElementById("saveConfigBtn").addEventListener("click", async () => {
  const url = document.getElementById("auditUrlInput").value.trim()
    || document.getElementById("monitorUrlInput")?.value.trim()
    || document.getElementById("afterInput").value.trim()
    || document.getElementById("dockAfter").value.trim();
  const beforeUrl = document.getElementById("beforeInput").value.trim()
    || document.getElementById("dockBefore").value.trim();
  const routesRaw = document.getElementById("auditRoutesInput").value.trim();
  const routes = routesRaw ? routesRaw.split(",").map((r) => r.trim()).filter(Boolean) : ["/"];
  const minScoreRaw = document.getElementById("minScoreSelect").value;
  const retriesRaw = document.getElementById("monitorRetriesSelect")?.value;
  const payload = {
    ...(url ? { url } : {}),
    ...(beforeUrl ? { beforeUrl } : {}),
    routes,
    sitemap: document.getElementById("sitemapOpt").checked,
    ...(minScoreRaw ? { minScore: Number(minScoreRaw) } : {}),
    ...(retriesRaw !== undefined && retriesRaw !== "" ? { retries: Number(retriesRaw) } : {}),
    explore: document.getElementById("exploreOpt").checked,
    ...(document.getElementById("bothThemesOpt").checked ? { themes: ["light", "dark"] } : {}),
    mobile: document.getElementById("mobileOpt").checked,
    ignoreAntialiasing: document.getElementById("ignoreAaOpt").checked,
    checkKeyboard: document.getElementById("keyboardOpt").checked,
    probeSecurity: document.getElementById("probeSecurityOpt").checked,
    lang,
    targetTool: activeTool
  };
  try {
    const res = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Config save failed");
      return;
    }
    showToast(COPY[lang].configSaved);
  } catch (err) {
    showError(String(err));
  }
});
document.getElementById("setupAiBtn").addEventListener("click", async () => {
  try {
    const res = await fetch("/api/setup-ai", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({ target: "all" })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "AI IDE setup failed");
      return;
    }
    showToast(COPY[lang].setupAiDone + " (" + (data.files?.length || 0) + ")");
  } catch (err) {
    showError(String(err));
  }
});
document.getElementById("historySelect").addEventListener("change", async (e) => {
  const val = e.target.value;
  if (!val) return;
  const [kind, runId] = val.split(":");
  try {
    if (kind === "audit") {
      const res = await fetch("/api/audits/" + encodeURIComponent(runId));
      if (!res.ok) return;
      activeAudit = await res.json();
      activeShip = null;
      activeCompare = null;
      renderAuditView();
    } else if (kind === "ship") {
      const res = await fetch("/api/ships/" + encodeURIComponent(runId));
      if (!res.ok) return;
      activeShip = await res.json();
      activeAudit = null;
      activeCompare = null;
      renderShipView();
    } else if (kind === "compare") {
      const res = await fetch("/api/compares/" + encodeURIComponent(runId));
      if (!res.ok) return;
      activeCompare = await res.json();
      activeShip = null;
      activeAudit = null;
      activeIdx = 0;
      renderCompareView();
    }
  } catch {}
});
document.getElementById("dockBaselineBtn").addEventListener("click", () => {
  const url = document.getElementById("dockAfter").value.trim() || document.getElementById("dockBefore").value.trim();
  saveBaselineAction(url);
});
document.querySelectorAll("[data-mode]").forEach((b) => {
  b.addEventListener("click", () => { mode = b.dataset.mode; renderCompareView(); });
});
document.getElementById("langBtn").addEventListener("click", () => { lang = lang === "ko" ? "en" : "ko"; applyLang(); });
document.getElementById("copyPrBtn").addEventListener("click", async () => {
  if (!activeCompare) return;
  const md = lang === "ko" ? activeCompare.prMarkdownKo : activeCompare.prMarkdownEn;
  try { await navigator.clipboard.writeText(md); } catch {}
  showToast(COPY[lang].copied);
});

async function refreshHistory(selectedRunId) {
  try {
    const res = await fetch("/api/runs");
    const data = await res.json();
    auditHistory = (data.runs || []).filter((r) => r.kind === "proofrun-site-audit");
    if (activeAudit) updateAuditTrendMount();
    const sel = document.getElementById("historySelect");
    const relevant = (data.runs || []).filter((r) => r.kind === "proofrun-site-audit" || r.kind === "proofrun-visual-compare" || r.kind === "proofrun-ship-check").slice(0, 12);
    if (relevant.length === 0) {
      sel.hidden = true;
      return;
    }
    sel.hidden = false;
    sel.innerHTML = "";
    for (const item of relevant) {
      const opt = document.createElement("option");
      const prefix = item.kind === "proofrun-site-audit" ? "audit" : (item.kind === "proofrun-ship-check" ? "ship" : "compare");
      opt.value = prefix + ":" + item.runId;
      const badge = item.kind === "proofrun-site-audit"
        ? (item.healthScore + "/100 " + item.grade)
        : (item.kind === "proofrun-ship-check"
          ? (String(item.shipDecision || item.verdict || "PASS").replaceAll("_", " ") + " " + item.healthScore + "/100")
          : (item.verdict || "PASS"));
      opt.textContent = "[" + badge + "] " + String(item.name || item.runId).replace(/^https?:\\/\\//, "").slice(0, 28);
      if (selectedRunId && item.runId === selectedRunId) opt.selected = true;
      sel.appendChild(opt);
    }
    return relevant;
  } catch {
    return [];
  }
}

async function loadLatestCompareIfAny() {
  try {
    const relevant = await refreshHistory();
    if (!relevant || relevant.length === 0) return;
    const latest = relevant[0];
    if (latest.kind === "proofrun-site-audit") {
      const det = await fetch("/api/audits/" + encodeURIComponent(latest.runId));
      if (!det.ok) return;
      activeAudit = await det.json();
      activeShip = null;
      activeCompare = null;
      renderAuditView();
      return;
    }
    if (latest.kind === "proofrun-ship-check") {
      const det = await fetch("/api/ships/" + encodeURIComponent(latest.runId));
      if (!det.ok) return;
      activeShip = await det.json();
      activeAudit = null;
      activeCompare = null;
      renderShipView();
      return;
    }
    const det = await fetch("/api/compares/" + encodeURIComponent(latest.runId));
    if (!det.ok) return;
    activeCompare = await det.json();
    document.getElementById("dockBefore").value = activeCompare.beforeUrl || "";
    document.getElementById("dockAfter").value = activeCompare.afterUrl || "";
    renderCompareView();
  } catch {}
}

async function loadProjectConfig() {
  try {
    const res = await fetch("/api/config");
    if (!res.ok) return;
    const data = await res.json();
    const cfg = data && data.config ? data.config : {};
    const targetUrl = cfg.afterUrl || cfg.url || "";
    if (targetUrl) {
      const afterEl = document.getElementById("afterInput");
      const dockAfterEl = document.getElementById("dockAfter");
      const auditUrlEl = document.getElementById("auditUrlInput");
      const monitorUrlEl = document.getElementById("monitorUrlInput");
      if (afterEl && !afterEl.value) afterEl.value = targetUrl;
      if (dockAfterEl && !dockAfterEl.value) dockAfterEl.value = targetUrl;
      if (auditUrlEl && !auditUrlEl.value) auditUrlEl.value = targetUrl;
      if (monitorUrlEl && !monitorUrlEl.value) monitorUrlEl.value = targetUrl;
    } else if (data && data.detectedUrl) {
      const auditUrlEl = document.getElementById("auditUrlInput");
      const monitorUrlEl = document.getElementById("monitorUrlInput");
      if (auditUrlEl) auditUrlEl.placeholder = data.detectedUrl;
      if (monitorUrlEl) monitorUrlEl.placeholder = data.detectedUrl;
    }
    if (cfg.beforeUrl) {
      const beforeEl = document.getElementById("beforeInput");
      const dockBeforeEl = document.getElementById("dockBefore");
      if (beforeEl && !beforeEl.value) beforeEl.value = cfg.beforeUrl;
      if (dockBeforeEl && !dockBeforeEl.value) dockBeforeEl.value = cfg.beforeUrl;
    }
    if (Array.isArray(cfg.routes) && cfg.routes.length > 0) {
      const routesEl = document.getElementById("auditRoutesInput");
      if (routesEl && !routesEl.value) routesEl.value = cfg.routes.join(", ");
    }
    if (typeof cfg.mobile === "boolean") {
      document.getElementById("mobileOpt").checked = cfg.mobile;
    }
    if (typeof cfg.ignoreAntialiasing === "boolean") {
      document.getElementById("ignoreAaOpt").checked = cfg.ignoreAntialiasing;
    }
    if (typeof cfg.checkKeyboard === "boolean") {
      document.getElementById("keyboardOpt").checked = cfg.checkKeyboard;
    }
    if (typeof cfg.probeSecurity === "boolean") {
      document.getElementById("probeSecurityOpt").checked = cfg.probeSecurity;
    }
    if (cfg.sitemap) {
      document.getElementById("sitemapOpt").checked = true;
    }
    if (typeof cfg.minScore === "number") {
      const msEl = document.getElementById("minScoreSelect");
      if (msEl && [...msEl.options].some((o) => o.value === String(cfg.minScore))) {
        msEl.value = String(cfg.minScore);
      }
    }
    if (typeof cfg.retries === "number") {
      const retEl = document.getElementById("monitorRetriesSelect");
      if (retEl && [...retEl.options].some((o) => o.value === String(cfg.retries))) {
        retEl.value = String(cfg.retries);
      }
    }
    if (typeof cfg.explore === "boolean") {
      document.getElementById("exploreOpt").checked = cfg.explore;
    }
    if (Array.isArray(cfg.themes) && cfg.themes.includes("light") && cfg.themes.includes("dark")) {
      document.getElementById("bothThemesOpt").checked = true;
    }
    if (typeof cfg.targetTool === "string" && cfg.targetTool) {
      activeTool = cfg.targetTool;
    }
  } catch {}
}

syncThemeIcon();
applyLang();
checkBrowserReady();
loadProjectConfig();
loadLatestCompareIfAny();
</script>
</body>
</html>
`;
}

export async function createUiServer({
  repo = process.cwd(),
  port = 4318,
  lang = null,
  launcher = null,
  playwrightProbe = null,
  browserProbe = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const absRepo = resolve(repo);
  const runsDir = join(absRepo, ".proofrun", "ui-runs");
  const baselineDir = join(absRepo, ".proofrun", "baseline");
  const decisionsPath = join(absRepo, ".proofrun", "decisions.json");
  await mkdir(runsDir, { recursive: true });

  const token = randomBytes(32).toString("hex");
  let boundPort = port;

  const server = createServer(async (req, res) => {
    try {
      if (!isAllowedHost(req.headers.host, boundPort)) {
        return sendJson(res, 403, { error: "Forbidden host header (127.0.0.1 / localhost only)" });
      }
      const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${boundPort}`);
      const pathname = reqUrl.pathname;

      if (req.method === "POST") {
        if (!isAllowedOrigin(req.headers.origin, boundPort)) {
          return sendJson(res, 403, { error: "Forbidden origin" });
        }
        if (!tokensEqual(req.headers["x-proofrun-token"], token)) {
          return sendJson(res, 403, { error: "Missing or invalid X-ProofRun-Token" });
        }
      }

      if (req.method === "GET" && pathname === "/favicon.ico") {
        res.writeHead(204, { "Cache-Control": "public, max-age=86400" });
        res.end();
        return;
      }

      if (req.method === "GET" && pathname === "/") {
        const html = renderStudioHtml({ token, repoPath: absRepo, initialLang: lang });
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        });
        res.end(html);
        return;
      }

      if (req.method === "GET" && pathname === "/api/doctor") {
        const reqLang = reqUrl.searchParams.get("lang") === "en" ? "en" : "ko";
        const report = await runDoctor({ repo: absRepo, lang: reqLang, playwrightProbe, browserProbe });
        return sendJson(res, 200, report);
      }

      if (req.method === "GET" && pathname === "/api/config") {
        const detected = await detectProjectDefaults(absRepo);
        try {
          const loaded = await loadProofRunConfig({ repo: absRepo });
          return sendJson(res, 200, {
            exists: loaded.exists,
            valid: true,
            path: loaded.path,
            framework: detected.framework,
            detectedUrl: detected.url,
            config: loaded.config
          });
        } catch (err) {
          return sendJson(res, 200, {
            exists: true,
            valid: false,
            error: err.message,
            path: join(absRepo, DEFAULT_CONFIG_FILENAME),
            framework: detected.framework,
            detectedUrl: detected.url,
            config: {}
          });
        }
      }

      if (req.method === "POST" && pathname === "/api/config") {
        const body = await readJsonBody(req);
        try {
          const validated = validateProofRunConfig(body);
          const configPath = join(absRepo, DEFAULT_CONFIG_FILENAME);
          await atomicWriteJson(configPath, validated);
          return sendJson(res, 200, { ok: true, configPath, config: validated });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/setup-ai") {
        const body = await readJsonBody(req);
        try {
          const report = await setupAiIntegrations({
            repo: absRepo,
            target: body.target ?? "all",
            dryRun: Boolean(body.dryRun)
          });
          return sendJson(res, 200, { ok: true, ...report });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "GET" && pathname === "/api/baseline") {
        try {
          const base = JSON.parse(await readFile(join(baselineDir, "baseline.json"), "utf8"));
          return sendJson(res, 200, { exists: true, url: base.url, capturedAt: base.capturedAt });
        } catch {
          return sendJson(res, 200, { exists: false, url: null, capturedAt: null });
        }
      }

      if (req.method === "POST" && pathname === "/api/baseline") {
        const body = await readJsonBody(req);
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        try {
          const targetUrl = body.url || projectCfg.beforeUrl || projectCfg.afterUrl || projectCfg.url;
          const saved = await captureVisualBaseline(targetUrl, {
            repo: absRepo,
            outDir: baselineDir,
            mobile: body.mobile !== undefined ? Boolean(body.mobile) : (projectCfg.mobile !== undefined ? projectCfg.mobile : true),
            viewports: body.viewports ?? projectCfg.viewports ?? null,
            freezeAnimations: body.freezeAnimations !== undefined ? Boolean(body.freezeAnimations) : Boolean(projectCfg.freezeAnimations),
            checkKeyboard: body.checkKeyboard !== undefined ? Boolean(body.checkKeyboard) : Boolean(projectCfg.checkKeyboard),
            colorScheme: body.colorScheme ?? projectCfg.colorScheme ?? null,
            maskSelectors: Array.isArray(body.maskSelectors) || Array.isArray(body.ignoreSelectors)
              ? [...(Array.isArray(body.maskSelectors) ? body.maskSelectors : []), ...(Array.isArray(body.ignoreSelectors) ? body.ignoreSelectors : [])]
              : (projectCfg.maskSelectors ?? []),
            clickSelectors: Array.isArray(body.clickSelectors) ? body.clickSelectors : (projectCfg.clickSelectors ?? []),
            flowSteps: Array.isArray(body.flowSteps) ? body.flowSteps : (projectCfg.flowSteps ?? []),
            storageState: body.storageState ?? projectCfg.storageState ?? null,
            throttle: body.throttle ?? projectCfg.throttle ?? null,
            launcher
          });
          return sendJson(res, 200, { ok: true, url: saved.manifest.url, capturedAt: saved.manifest.capturedAt });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/compare") {
        const body = await readJsonBody(req);
        const runId = makeRunId("diff");
        const outDir = join(runsDir, runId);
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        const runLang = body.lang === "en" ? "en" : (body.lang === "ko" ? "ko" : (projectCfg.lang === "ko" ? "ko" : "en"));
        try {
          const result = await runVisualCompare({
            beforeUrl: body.beforeUrl || projectCfg.beforeUrl || null,
            afterUrl: body.afterUrl || projectCfg.afterUrl || projectCfg.url,
            baselinePath: join(baselineDir, "baseline.json"),
            repo: absRepo,
            outDir,
            mobile: body.mobile !== undefined ? Boolean(body.mobile) : (projectCfg.mobile !== undefined ? projectCfg.mobile : true),
            viewports: body.viewports ?? projectCfg.viewports ?? null,
            maxDiffRatio: typeof body.maxDiffRatio === "number" ? body.maxDiffRatio : (projectCfg.maxDiffRatio ?? null),
            freezeAnimations: body.freezeAnimations !== undefined ? Boolean(body.freezeAnimations) : Boolean(projectCfg.freezeAnimations),
            checkKeyboard: body.checkKeyboard !== undefined ? Boolean(body.checkKeyboard) : Boolean(projectCfg.checkKeyboard),
            probeSecurity: body.probeSecurity !== undefined ? Boolean(body.probeSecurity) : Boolean(projectCfg.probeSecurity),
            strictSecurityProbes: body.strictSecurityProbes !== undefined ? Boolean(body.strictSecurityProbes) : (body.strict !== undefined ? Boolean(body.strict) : Boolean(projectCfg.strictSecurityProbes)),
            ignoreAntialiasing: body.ignoreAntialiasing !== undefined ? Boolean(body.ignoreAntialiasing) : Boolean(projectCfg.ignoreAntialiasing),
            explore: Boolean(body.explore),
            themes: body.themes ?? null,
            colorScheme: body.colorScheme ?? projectCfg.colorScheme ?? null,
            maskSelectors: Array.isArray(body.maskSelectors) || Array.isArray(body.ignoreSelectors)
              ? [...(Array.isArray(body.maskSelectors) ? body.maskSelectors : []), ...(Array.isArray(body.ignoreSelectors) ? body.ignoreSelectors : [])]
              : (projectCfg.maskSelectors ?? []),
            clickSelectors: Array.isArray(body.clickSelectors) ? body.clickSelectors : (projectCfg.clickSelectors ?? []),
            flowSteps: Array.isArray(body.flowSteps) ? body.flowSteps : (projectCfg.flowSteps ?? []),
            storageState: body.storageState ?? projectCfg.storageState ?? null,
            throttle: body.throttle ?? projectCfg.throttle ?? null,
            lang: runLang,
            launcher,
            fetchImpl,
            writeRepoEvidence: false
          });
          const fixPrompts = buildToolPrompts(result.manifest);
          const report = {
            runId,
            verdict: result.verdict,
            beforeUrl: result.manifest.beforeUrl,
            afterUrl: result.manifest.afterUrl,
            prMarkdownKo: result.prMarkdownKo,
            prMarkdownEn: result.prMarkdownEn,
            fixPromptKo: result.manifest.fixPrompt?.ko ?? fixPrompts.universal.ko,
            fixPromptEn: result.manifest.fixPrompt?.en ?? fixPrompts.universal.en,
            fixPrompts,
            surfaces: result.surfaces.map((s) => ({
              id: s.id,
              labelKo: s.labelKo,
              labelEn: s.labelEn,
              ok: s.ok,
              diffPercent: s.diffPercent,
              aaPixels: s.aaPixels ?? 0,
              diffBounds: s.diffBounds ?? null,
              diffRegions: Array.isArray(s.diffRegions) ? s.diffRegions : [],
              regionSummary: s.regionSummary ?? null,
              afterBlank: s.afterBlank,
              overflowPx: s.overflowPx,
              domAudit: defaultDomAudit(s.domAudit),
              issues: s.issues,
              beforeSrc: s._inline.beforeSrc,
              afterSrc: s._inline.afterSrc,
              diffSrc: s._inline.diffSrc
            }))
          };
          return sendJson(res, 200, { runId, verdict: result.verdict, report });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/audit") {
        const body = await readJsonBody(req);
        const runId = makeRunId("audit");
        const outDir = join(runsDir, runId);
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        const runLang = body.lang === "en" ? "en" : (body.lang === "ko" ? "ko" : (projectCfg.lang === "ko" ? "ko" : "en"));
        try {
          const result = await runSiteAudit({
            beforeUrl: body.beforeUrl ?? projectCfg.beforeUrl ?? null,
            afterUrl: body.afterUrl ?? projectCfg.afterUrl ?? projectCfg.url ?? null,
            routes: body.routes ?? projectCfg.routes ?? null,
            discover: body.discover !== undefined ? Boolean(body.discover) : Boolean(projectCfg.discover),
            sitemap: body.sitemap !== undefined ? Boolean(body.sitemap) : Boolean(projectCfg.sitemap),
            maxRoutes: typeof body.maxRoutes === "number" ? body.maxRoutes : (projectCfg.maxRoutes ?? 5),
            minScore: body.minScore ?? projectCfg.minScore ?? null,
            baselineAudit: body.baselineAudit ?? projectCfg.baselineAudit ?? null,
            baselineTag: body.baselineTag ?? projectCfg.baselineTag ?? null,
            maxScoreDrop: body.maxScoreDrop ?? projectCfg.maxScoreDrop ?? null,
            retries: body.retries ?? projectCfg.retries ?? 0,
            ...(typeof body.retryDelayMs === "number" ? { retryDelayMs: body.retryDelayMs } : {}),
            sarif: body.sarif !== undefined ? Boolean(body.sarif) : Boolean(projectCfg.sarif),
            receipt: body.receipt !== undefined ? Boolean(body.receipt) : Boolean(projectCfg.receipt),
            webhookUrl: body.webhookUrl ?? projectCfg.webhookUrl ?? projectCfg.webhook ?? null,
            notifyOn: body.notifyOn ?? projectCfg.notifyOn ?? "fail",
            brand: body.brand ?? projectCfg.brand ?? null,
            client: body.client ?? projectCfg.client ?? null,
            repo: absRepo,
            outDir,
            mobile: body.mobile !== undefined ? Boolean(body.mobile) : (projectCfg.mobile ?? true),
            viewports: body.viewports ?? projectCfg.viewports ?? null,
            ignoreAntialiasing: body.ignoreAntialiasing !== undefined ? Boolean(body.ignoreAntialiasing) : Boolean(projectCfg.ignoreAntialiasing),
            checkKeyboard: body.checkKeyboard !== undefined ? Boolean(body.checkKeyboard) : Boolean(projectCfg.checkKeyboard),
            probeSecurity: body.probeSecurity !== undefined ? Boolean(body.probeSecurity) : Boolean(projectCfg.probeSecurity),
            strictSecurityProbes: body.strictSecurityProbes !== undefined ? Boolean(body.strictSecurityProbes) : (body.strict !== undefined ? Boolean(body.strict) : Boolean(projectCfg.strictSecurityProbes)),
            explore: Boolean(body.explore),
            themes: body.themes ?? null,
            colorScheme: body.colorScheme ?? projectCfg.colorScheme ?? null,
            lang: runLang,
            clickSelectors: Array.isArray(body.clickSelectors) ? body.clickSelectors : (projectCfg.clickSelectors ?? []),
            flowSteps: Array.isArray(body.flowSteps) ? body.flowSteps : (projectCfg.flowSteps ?? []),
            storageState: body.storageState ?? projectCfg.storageState ?? null,
            throttle: body.throttle ?? projectCfg.throttle ?? null,
            maskSelectors: Array.isArray(body.maskSelectors) || Array.isArray(body.ignoreSelectors)
              ? [...(Array.isArray(body.maskSelectors) ? body.maskSelectors : []), ...(Array.isArray(body.ignoreSelectors) ? body.ignoreSelectors : [])]
              : (projectCfg.maskSelectors ?? []),
            launcher,
            fetchImpl
          });
          const mergedSurfaces = (result.manifest.routes ?? []).flatMap((r) =>
            (r.surfaces ?? []).map((s) => ({
              ...s,
              labelKo: `${r.route} · ${s.labelKo}`,
              labelEn: `${r.route} · ${s.labelEn}`
            }))
          );
          const fixPrompts = buildToolPrompts({
            verdict: result.verdict,
            afterUrl: result.manifest.afterOrigin,
            afterLabel: result.manifest.afterOrigin,
            surfaces: mergedSurfaces
          });
          const hydratedRoutes = await hydrateAuditRoutesWithImages(outDir, result.manifest.routes);
          return sendJson(res, 200, {
            runId,
            verdict: result.verdict,
            healthScore: result.healthScore,
            grade: result.grade,
            ...(result.attempts > 1 ? { attempts: result.attempts, flakyRecovered: result.flakyRecovered } : {}),
            ...(typeof result.manifest.minScore === "number" ? { minScore: result.manifest.minScore, gatePassed: result.manifest.gatePassed } : {}),
            ...(result.manifest.branding ? { branding: result.manifest.branding } : {}),
            ...(result.manifest.sitemapDiscovery ? { sitemapDiscovery: result.manifest.sitemapDiscovery } : {}),
            afterOrigin: result.manifest.afterOrigin,
            auditPath: result.auditPath,
            scorecardPath: result.scorecardPath,
            ...(result.badgePath ? { badgePath: result.badgePath } : {}),
            ...(result.cardPath ? { cardPath: result.cardPath } : {}),
            ...(result.sarifPath ? { sarifPath: result.sarifPath } : {}),
            ...(result.receiptPath ? { receiptPath: result.receiptPath } : {}),
            ...(result.manifest.scoreComparison ? { scoreComparison: result.manifest.scoreComparison } : {}),
            fixPrompt: result.manifest.fixPrompt ?? fixPrompts.universal,
            fixPrompts,
            routes: hydratedRoutes
          });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "GET" && pathname === "/api/runs") {
        const [runs, decisions] = await Promise.all([listRuns(runsDir), loadDecisions(decisionsPath)]);
        return sendJson(res, 200, { runs, decisions });
      }

      const apiCmpMatch = /^\/api\/compares\/([A-Za-z0-9_-]{4,64})$/.exec(pathname);
      if (req.method === "GET" && apiCmpMatch) {
        const [, runId] = apiCmpMatch;
        try {
          const payload = await loadComparePayload(join(runsDir, runId), runId);
          return sendJson(res, 200, payload);
        } catch {
          return sendJson(res, 404, { error: "Comparison not found" });
        }
      }

      const apiAuditMatch = /^\/api\/audits\/([A-Za-z0-9_-]{4,64})$/.exec(pathname);
      if (req.method === "GET" && apiAuditMatch) {
        const [, runId] = apiAuditMatch;
        try {
          const payload = await loadAuditPayload(join(runsDir, runId), runId);
          return sendJson(res, 200, payload);
        } catch {
          return sendJson(res, 404, { error: "Site audit not found" });
        }
      }

      const apiShipMatch = /^\/api\/ships\/([A-Za-z0-9_-]{4,64})$/.exec(pathname);
      if (req.method === "GET" && apiShipMatch) {
        const [, runId] = apiShipMatch;
        try {
          const manifest = JSON.parse(await readFile(join(runsDir, runId, "ship.json"), "utf8"));
          return sendJson(res, 200, {
            runId,
            verdict: manifest.verdict,
            shipDecision: manifest.shipDecision,
            healthScore: manifest.healthScore,
            grade: manifest.grade,
            pillarsPassed: manifest.pillarsPassed,
            pillarsFailed: manifest.pillarsFailed,
            pillars: manifest.pillars,
            manifest
          });
        } catch {
          return sendJson(res, 404, { error: "Ship check not found" });
        }
      }

      const loadRunManifest = async (runId) => {
        const runDir = join(runsDir, runId);
        for (const candidate of ["audit.json", "compare.json", "ship.json", "links.json", "flow-result.json", "monitor.json", "portfolio.json", "evidence.json"]) {
          try {
            return JSON.parse(await readFile(join(runDir, candidate), "utf8"));
          } catch {}
        }
        return null;
      };

      const badgeMatch = /^\/runs\/([A-Za-z0-9_-]{4,64})\/badge\.svg$/.exec(pathname);
      if (req.method === "GET" && badgeMatch) {
        const [, runId] = badgeMatch;
        const manifest = await loadRunManifest(runId);
        if (!manifest) {
          return sendJson(res, 404, { error: "Run manifest not found" });
        }
        const safeId = basename(runId);
        const reqLabel = reqUrl.searchParams.get("label") || null;
        const reqStyle = reqUrl.searchParams.get("style") === "flat-square" ? "flat-square" : "flat";
        const svg = renderProofBadgeSvg(manifest, { label: reqLabel, style: reqStyle });
        res.writeHead(200, {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Content-Disposition": `inline; filename="${safeId}-badge.svg"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        });
        res.end(svg);
        return;
      }

      const receiptMatch = /^\/runs\/([A-Za-z0-9_-]{4,64})\/receipt\.json$/.exec(pathname);
      if (req.method === "GET" && receiptMatch) {
        const [, runId] = receiptMatch;
        const manifest = await loadRunManifest(runId);
        if (!manifest) {
          return sendJson(res, 404, { error: "Run manifest not found" });
        }
        const safeId = basename(runId);
        const receipt = buildSignOffReceipt({ ...manifest, runId });
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeId}-signoff.json"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        });
        res.end(JSON.stringify(receipt, null, 2) + "\n");
        return;
      }

      const signoffHtmlMatch = /^\/runs\/([A-Za-z0-9_-]{4,64})\/signoff\.html$/.exec(pathname);
      if (req.method === "GET" && signoffHtmlMatch) {
        const [, runId] = signoffHtmlMatch;
        const manifest = await loadRunManifest(runId);
        if (!manifest) {
          return sendJson(res, 404, { error: "Run manifest not found" });
        }
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        const langParam = reqUrl.searchParams.get("lang");
        const reqLang = langParam === "en" || langParam === "ko" ? langParam : (projectCfg.lang === "ko" ? "ko" : "en");
        const reqBrand = reqUrl.searchParams.get("brand") || manifest.branding?.brand || projectCfg.brand || null;
        const reqClient = reqUrl.searchParams.get("client") || manifest.branding?.client || projectCfg.client || null;
        const brandedManifest = (reqBrand || reqClient)
          ? { ...manifest, branding: { ...(manifest.branding || {}), ...(reqBrand ? { brand: reqBrand } : {}), ...(reqClient ? { client: reqClient } : {}) } }
          : manifest;
        const receipt = buildSignOffReceipt({ ...brandedManifest, runId });
        const html = renderSignOffCertificateHtml(receipt, { lang: reqLang });
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        });
        res.end(html);
        return;
      }

      const exportMatch = /^\/runs\/([A-Za-z0-9_-]{4,64})\/export\.(csv|md|json|svg|sarif)$/.exec(pathname);
      if (req.method === "GET" && exportMatch) {
        const [, runId, fmt] = exportMatch;
        const manifest = await loadRunManifest(runId);
        if (!manifest) {
          return sendJson(res, 404, { error: "Run manifest not found" });
        }
        const safeId = basename(runId);
        if (fmt === "sarif") {
          const sarif = buildSarifReport(manifest);
          res.writeHead(200, {
            "Content-Type": "application/sarif+json; charset=utf-8",
            "Content-Disposition": `attachment; filename="${safeId}.sarif"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          });
          res.end(JSON.stringify(sarif, null, 2) + "\n");
          return;
        }
        if (fmt === "svg") {
          let projectCfg = {};
          try {
            projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
          } catch {}
          const langParam = reqUrl.searchParams.get("lang");
          const reqLang = langParam === "en" || langParam === "ko" ? langParam : (projectCfg.lang === "ko" ? "ko" : "en");
          const reqTheme = reqUrl.searchParams.get("theme") === "dark" ? "dark" : "light";
          const reqBrand = reqUrl.searchParams.get("brand") || manifest.branding?.brand || projectCfg.brand || null;
          const reqClient = reqUrl.searchParams.get("client") || manifest.branding?.client || projectCfg.client || null;
          const svg = renderShareableQaCardSvg(manifest, { lang: reqLang, theme: reqTheme, brand: reqBrand, client: reqClient });
          res.writeHead(200, {
            "Content-Type": "image/svg+xml; charset=utf-8",
            "Content-Disposition": `inline; filename="${safeId}-qa-card.svg"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          });
          res.end(svg);
          return;
        }
        if (fmt === "csv") {
          const csv = buildRunExportCsv(manifest);
          res.writeHead(200, {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${safeId}.csv"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          });
          res.end(csv);
          return;
        }
        if (fmt === "md") {
          const md = buildRunExportMarkdown(manifest);
          res.writeHead(200, {
            "Content-Type": "text/markdown; charset=utf-8",
            "Content-Disposition": `attachment; filename="${safeId}.md"`,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          });
          res.end(md);
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeId}.json"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        });
        res.end(JSON.stringify(manifest, null, 2) + "\n");
        return;
      }

      const apiRunMatch = /^\/api\/runs\/([A-Za-z0-9_-]{4,64})$/.exec(pathname);
      if (req.method === "GET" && apiRunMatch) {
        const [, runId] = apiRunMatch;
        const runDir = join(runsDir, runId);
        const evPath = join(runDir, "evidence.json");
        try {
          const reqLang = reqUrl.searchParams.get("lang") === "en" ? "en" : "ko";
          const built = await generateShareableReport(evPath, {
            outDir: runDir,
            repo: absRepo,
            lang: reqLang,
            embedImages: true,
            writeFiles: false
          });
          return sendJson(res, 200, serializeRunDetail(runId, built.model));
        } catch {
          return sendJson(res, 404, { error: "Run not found" });
        }
      }

      if (req.method === "POST" && pathname === "/api/demo") {
        const body = await readJsonBody(req);
        const runLang = body.lang === "en" ? "en" : "ko";
        const runId = makeRunId("demo");
        const outDir = join(runsDir, runId);
        const result = await runDemo({ outDir, lang: runLang });
        return sendJson(res, 200, { runId, verdict: result.verdict, reportPath: result.reportPath });
      }

      if (req.method === "POST" && pathname === "/api/audit-demo") {
        const body = await readJsonBody(req);
        const runLang = body.lang === "en" ? "en" : "ko";
        const runId = makeRunId("demo-audit");
        const outDir = join(runsDir, runId);
        const demo = await generateInstantAuditDemo({ outDir, lang: runLang });
        const hydratedRoutes = await hydrateAuditRoutesWithImages(outDir, demo.manifest.routes);
        return sendJson(res, 200, {
          runId,
          demoSample: true,
          verdict: demo.manifest.verdict,
          healthScore: demo.manifest.healthScore,
          grade: demo.manifest.grade,
          afterOrigin: demo.manifest.afterOrigin,
          auditPath: demo.auditPath,
          cardPath: demo.cardPath,
          fixPrompt: demo.manifest.fixPrompt,
          fixPrompts: demo.fixPrompts,
          routes: hydratedRoutes
        });
      }

      if (req.method === "POST" && pathname === "/api/check") {
        const body = await readJsonBody(req);
        const runLang = body.lang === "en" ? "en" : "ko";
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        let validUrl;
        try {
          validUrl = validateCheckUrl(body.url || projectCfg.afterUrl || projectCfg.url);
        } catch (err) {
          return sendJson(res, 400, {
            error: err.message,
            explanation: translateDiagnostic(err.message, { source: "input" })
          });
        }
        const runId = makeRunId("check");
        const outDir = join(runsDir, runId);
        try {
          const result = await runUrlCheck(validUrl, {
            outDir,
            repo: absRepo,
            mobile: body.mobile !== undefined ? Boolean(body.mobile) : (projectCfg.mobile !== undefined ? projectCfg.mobile : true),
            viewports: body.viewports ?? projectCfg.viewports ?? null,
            storageState: body.storageState ?? projectCfg.storageState ?? null,
            checkKeyboard: body.checkKeyboard !== undefined ? Boolean(body.checkKeyboard) : Boolean(projectCfg.checkKeyboard),
            strictSecurityProbes: body.strictSecurityProbes !== undefined ? Boolean(body.strictSecurityProbes) : (body.strict !== undefined ? Boolean(body.strict) : Boolean(projectCfg.strictSecurityProbes)),
            throttle: body.throttle ?? projectCfg.throttle ?? null,
            maskSelectors: Array.isArray(body.maskSelectors) || Array.isArray(body.ignoreSelectors)
              ? [...(Array.isArray(body.maskSelectors) ? body.maskSelectors : []), ...(Array.isArray(body.ignoreSelectors) ? body.ignoreSelectors : [])]
              : (projectCfg.maskSelectors ?? []),
            lang: runLang,
            launcher
          });
          return sendJson(res, 200, { runId, verdict: result.verdict, counts: result.counts });
        } catch (err) {
          return sendJson(res, 500, {
            error: err.message,
            explanation: translateDiagnostic(err.message, { source: "check", url: validUrl })
          });
        }
      }

      if (req.method === "POST" && pathname === "/api/decision") {
        const body = await readJsonBody(req);
        if (body.decision !== "APPROVED" && body.decision !== "REQUEST_CHANGES") {
          return sendJson(res, 400, { error: "decision must be APPROVED or REQUEST_CHANGES" });
        }
        const entry = {
          schemaVersion: "0.1",
          kind: "proofrun-human-decision",
          runId: typeof body.runId === "string" && RUN_ID_RE.test(body.runId) ? body.runId : null,
          decision: body.decision,
          reportName: String(body.reportName ?? "").slice(0, 200),
          reportVerdict: String(body.reportVerdict ?? "").slice(0, 32),
          reviewer: body.reviewer ? String(body.reviewer).slice(0, 120) : null,
          note: body.note ? String(body.note).slice(0, 2000) : null,
          stepNotes: Array.isArray(body.stepNotes) ? body.stepNotes.slice(0, 50) : [],
          artifactSha256: body.artifactSha256 ? String(body.artifactSha256).slice(0, 128) : null,
          gitHead: body.gitHead ? String(body.gitHead).slice(0, 64) : null,
          decidedAt: new Date().toISOString()
        };
        const existing = await loadDecisions(decisionsPath);
        existing.unshift(entry);
        await atomicWriteJson(decisionsPath, { schemaVersion: "0.1", decisions: existing.slice(0, 200) });
        return sendJson(res, 200, { ok: true, saved: entry, decisionsPath });
      }

      if (req.method === "POST" && pathname === "/api/verify-receipt") {
        const body = await readJsonBody(req);
        try {
          let payload = body.receipt;
          let resolvedReceiptPath = null;
          if (payload === undefined) {
            if (typeof body.runId === "string" && RUN_ID_RE.test(body.runId)) {
              const runDir = join(runsDir, body.runId);
              for (const candidateName of ["signoff.json", "portfolio-signoff.json", "ship-signoff.json"]) {
                try {
                  resolvedReceiptPath = join(runDir, candidateName);
                  payload = JSON.parse(await readFile(resolvedReceiptPath, "utf8"));
                  break;
                } catch {}
              }
              if (payload === undefined) {
                throw new Error("Signoff receipt not found for runId");
              }
            } else if (typeof body.receiptPath === "string" && body.receiptPath.trim()) {
              resolvedReceiptPath = resolve(absRepo, body.receiptPath.trim());
              payload = JSON.parse(await readFile(resolvedReceiptPath, "utf8"));
            } else {
              resolvedReceiptPath = discoverSignoffReceiptPath(absRepo);
              if (!resolvedReceiptPath) {
                return sendJson(res, 400, { error: "Provide `receipt`, `runId`, or `receiptPath`" });
              }
              payload = JSON.parse(await readFile(resolvedReceiptPath, "utf8"));
            }
          }
          const verified = verifySignOffReceipt(payload);
          return sendJson(res, 200, {
            ...verified,
            ...(resolvedReceiptPath ? { receiptPath: resolvedReceiptPath } : {})
          });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      const resolveStudioManifest = async (body) => {
        if (body.manifest !== undefined) {
          return { manifest: body.manifest };
        }
        if (typeof body.runId === "string" && RUN_ID_RE.test(body.runId)) {
          const manifest = await loadRunManifest(body.runId);
          return manifest ? { manifest } : { status: 404, error: "Run manifest not found" };
        }
        if (typeof body.manifestPath === "string" && body.manifestPath.trim()) {
          return { manifest: JSON.parse(await readFile(resolve(absRepo, body.manifestPath.trim()), "utf8")) };
        }
        const discovered = await discoverPortfolioManifestPaths(absRepo);
        if (discovered.length > 0) {
          return { manifest: JSON.parse(await readFile(discovered[0], "utf8")) };
        }
        return { status: 400, error: "Provide `manifest`, `runId`, or `manifestPath`" };
      };

      if (req.method === "POST" && pathname === "/api/fix-prompt") {
        const body = await readJsonBody(req);
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        try {
          const resolved = await resolveStudioManifest(body);
          if (resolved.error) return sendJson(res, resolved.status, { error: resolved.error });
          const manifest = resolved.manifest;
          const lang = body.lang === "en" ? "en" : (body.lang === "ko" ? "ko" : (projectCfg.lang === "ko" ? "ko" : "en"));
          const targetTool = body.tool ?? body.targetTool ?? projectCfg.targetTool ?? "universal";
          return sendJson(res, 200, buildFixPrompt(manifest, { lang, targetTool }));
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/issue") {
        const body = await readJsonBody(req);
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        try {
          const resolved = await resolveStudioManifest(body);
          if (resolved.error) return sendJson(res, resolved.status, { error: resolved.error });
          const manifest = resolved.manifest;
          const lang = body.lang === "en" ? "en" : (body.lang === "ko" ? "ko" : (projectCfg.lang === "ko" ? "ko" : "en"));
          const tool = body.tool ?? body.targetTool ?? projectCfg.targetTool ?? "universal";
          const created = await createIssueFromManifest(manifest, {
            target: body.target ?? "github",
            repo: absRepo,
            teamId: body.teamId ?? null,
            title: body.title ?? null,
            labels: body.labels ?? [],
            lang,
            tool,
            dryRun: Boolean(body.dryRun)
          });
          return sendJson(res, 200, created);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/links") {
        const body = await readJsonBody(req);
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        const entryUrl = String(body.url ?? body.entryUrl ?? body.afterUrl ?? projectCfg.url ?? "").trim();
        if (!entryUrl) {
          return sendJson(res, 400, { error: "Provide `url` to crawl" });
        }
        const runId = makeRunId("links");
        const outDir = join(runsDir, runId);
        try {
          const result = await runLinkAudit(entryUrl, {
            maxPages: Number(body.maxPages ?? 10),
            maxLinks: Number(body.maxLinks ?? 120),
            checkExternal: Boolean(body.checkExternal ?? body.external),
            repo: absRepo,
            outDir,
            sarif: body.sarif !== false,
            receipt: body.receipt !== false,
            brand: body.brand ?? projectCfg.brand ?? null,
            client: body.client ?? projectCfg.client ?? null,
            lang: body.lang === "en" ? "en" : (body.lang === "ko" ? "ko" : (projectCfg.lang ?? "en")),
            fetchImpl
          });
          return sendJson(res, 200, {
            runId,
            verdict: result.verdict,
            healthScore: result.healthScore,
            grade: result.grade,
            pagesCrawled: result.pagesCrawled,
            linksChecked: result.linksChecked,
            brokenCount: result.brokenCount,
            warningCount: result.warningCount,
            reportPath: result.reportPath,
            resultPath: result.resultPath,
            ...(result.sarifPath ? { sarifPath: result.sarifPath } : {}),
            ...(result.receiptPath ? { receiptPath: result.receiptPath, signoffHtmlPath: result.signoffHtmlPath } : {}),
            manifest: result.manifest
          });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/ship") {
        const body = await readJsonBody(req);
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        const targetUrl = String(body.url ?? body.targetUrl ?? body.afterUrl ?? projectCfg.url ?? projectCfg.afterUrl ?? "").trim();
        if (!targetUrl) {
          return sendJson(res, 400, { error: "Provide `url` for ship check" });
        }
        const runId = makeRunId("ship");
        const outDir = join(runsDir, runId);
        try {
          const result = await runShipCheck(targetUrl, {
            repo: absRepo,
            outDir,
            routes: body.routes ?? projectCfg.routes ?? null,
            discover: body.discover !== undefined ? Boolean(body.discover) : Boolean(projectCfg.discover),
            sitemap: body.sitemap !== undefined ? Boolean(body.sitemap) : Boolean(projectCfg.sitemap),
            maxRoutes: Number(body.maxRoutes ?? projectCfg.maxRoutes ?? 5),
            maxPages: Number(body.maxPages ?? 10),
            checkExternalLinks: Boolean(body.checkExternalLinks ?? body.external),
            minScore: body.minScore ?? projectCfg.minScore ?? null,
            mobile: body.mobile !== undefined ? Boolean(body.mobile) : (projectCfg.mobile ?? true),
            viewports: body.viewports ?? projectCfg.viewports ?? null,
            checkKeyboard: body.checkKeyboard !== undefined ? Boolean(body.checkKeyboard) : true,
            probeSecurity: body.probeSecurity !== undefined ? Boolean(body.probeSecurity) : Boolean(projectCfg.probeSecurity),
            strictSecurityProbes: body.strictSecurityProbes !== undefined ? Boolean(body.strictSecurityProbes) : (body.strict !== undefined ? Boolean(body.strict) : Boolean(projectCfg.strictSecurityProbes)),
            throttle: body.throttle ?? projectCfg.throttle ?? null,
            retries: body.retries ?? projectCfg.retries ?? 0,
            maskSelectors: Array.isArray(body.maskSelectors) || Array.isArray(body.ignoreSelectors)
              ? [...(Array.isArray(body.maskSelectors) ? body.maskSelectors : []), ...(Array.isArray(body.ignoreSelectors) ? body.ignoreSelectors : [])]
              : (projectCfg.maskSelectors ?? []),
            brand: body.brand ?? projectCfg.brand ?? null,
            client: body.client ?? projectCfg.client ?? null,
            targetTool: body.targetTool ?? body.tool ?? projectCfg.targetTool ?? "universal",
            storageState: body.storageState ?? projectCfg.storageState ?? null,
            webhookUrl: body.webhookUrl ?? projectCfg.webhookUrl ?? projectCfg.webhook ?? null,
            notifyOn: body.notifyOn ?? projectCfg.notifyOn ?? "fail",
            receipt: body.receipt !== false,
            sarif: body.sarif !== undefined ? Boolean(body.sarif) : Boolean(projectCfg.sarif),
            lang: body.lang === "en" ? "en" : (body.lang === "ko" ? "ko" : (projectCfg.lang ?? "en")),
            ...(launcher ? { launcher } : {}),
            fetchImpl
          });
          return sendJson(res, 200, {
            runId,
            verdict: result.verdict,
            shipDecision: result.shipDecision,
            healthScore: result.healthScore,
            grade: result.grade,
            pillarsPassed: result.manifest.pillarsPassed,
            pillarsFailed: result.manifest.pillarsFailed,
            pillars: result.manifest.pillars,
            shipPath: result.shipPath,
            htmlPath: result.htmlPath,
            cardPath: result.cardPath,
            badgePath: result.badgePath,
            fixPromptPath: result.fixPromptPath,
            ...(result.receiptPath ? { receiptPath: result.receiptPath, signoffHtmlPath: result.signoffHtmlPath } : {}),
            ...(result.sarifPath ? { sarifPath: result.sarifPath } : {}),
            ...(result.notification ? { notification: result.notification } : {}),
            manifest: result.manifest
          });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/flow") {
        const body = await readJsonBody(req);
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        const flowInput = body.flow ?? (typeof body.flowPath === "string" && body.flowPath.trim() ? resolve(absRepo, body.flowPath.trim()) : null);
        if (!flowInput) {
          return sendJson(res, 400, { error: "Provide `flow` JSON object or `flowPath`" });
        }
        const runId = makeRunId("flow");
        const outDir = join(runsDir, runId);
        try {
          const result = await runFlowReplay(flowInput, {
            baseUrl: body.baseUrl ?? body.url ?? projectCfg.url ?? projectCfg.afterUrl ?? null,
            repo: absRepo,
            outDir,
            mobile: body.mobile !== undefined ? Boolean(body.mobile) : (projectCfg.mobile !== false),
            viewports: body.viewports ?? projectCfg.viewports ?? null,
            colorScheme: body.colorScheme ?? projectCfg.colorScheme ?? null,
            storageState: body.storageState ?? projectCfg.storageState ?? null,
            checkKeyboard: body.checkKeyboard !== undefined ? Boolean(body.checkKeyboard) : Boolean(projectCfg.checkKeyboard),
            probeSecurity: body.probeSecurity !== undefined ? Boolean(body.probeSecurity) : Boolean(projectCfg.probeSecurity),
            strictSecurityProbes: body.strictSecurityProbes !== undefined ? Boolean(body.strictSecurityProbes) : (body.strict !== undefined ? Boolean(body.strict) : Boolean(projectCfg.strictSecurityProbes)),
            throttle: body.throttle ?? projectCfg.throttle ?? null,
            retries: body.retries ?? projectCfg.retries ?? 0,
            receipt: body.receipt !== undefined ? Boolean(body.receipt) : Boolean(projectCfg.receipt),
            brand: body.brand ?? projectCfg.brand ?? null,
            client: body.client ?? projectCfg.client ?? null,
            lang: body.lang === "en" ? "en" : (body.lang === "ko" ? "ko" : (projectCfg.lang ?? "en")),
            launcher,
            fetchImpl
          });
          return sendJson(res, 200, {
            runId,
            verdict: result.verdict,
            healthScore: result.healthScore,
            grade: result.grade,
            playwrightCode: result.playwrightCode,
            reportPath: result.reportPath,
            resultPath: result.resultPath,
            ...(result.receiptPath ? { receiptPath: result.receiptPath, signoffHtmlPath: result.signoffHtmlPath } : {}),
            manifest: result.manifest
          });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/monitor") {
        const body = await readJsonBody(req);
        try {
          const result = await runMonitorCheck({
            afterUrl: body.afterUrl ?? body.url ?? null,
            routes: body.routes,
            discover: body.discover,
            sitemap: body.sitemap,
            maxRoutes: body.maxRoutes,
            minScore: body.minScore,
            maxScoreDrop: body.maxScoreDrop,
            brand: body.brand,
            client: body.client,
            mobile: body.mobile,
            checkKeyboard: body.checkKeyboard,
            probeSecurity: body.probeSecurity,
            strictSecurityProbes: body.strictSecurityProbes !== undefined ? Boolean(body.strictSecurityProbes) : (body.strict !== undefined ? Boolean(body.strict) : undefined),
            ...(body.strictSlop !== undefined ? { strictSlop: Boolean(body.strictSlop) } : {}),
            throttle: body.throttle,
            viewports: body.viewports,
            ...(Array.isArray(body.maskSelectors) ? { maskSelectors: body.maskSelectors } : {}),
            ...(Array.isArray(body.ignoreSelectors) ? { ignoreSelectors: body.ignoreSelectors } : {}),
            storageState: body.storageState,
            receipt: body.receipt,
            sarif: body.sarif,
            webhookUrl: body.webhookUrl,
            notifyOn: body.notifyOn,
            retries: body.retries,
            lang: body.lang,
            outDir: body.outDir ? resolve(absRepo, String(body.outDir)) : null,
            repo: absRepo,
            launcher,
            fetchImpl
          });
          return sendJson(res, 200, result);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/batch") {
        const body = await readJsonBody(req);
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        if (!body.urls || (Array.isArray(body.urls) && body.urls.length === 0) || (typeof body.urls === "string" && !body.urls.trim())) {
          return sendJson(res, 400, { error: "Provide non-empty `urls` (array or newline-separated URLs)" });
        }
        const outDir = body.outDir ? resolve(absRepo, String(body.outDir)) : join(absRepo, ".proofrun", "portfolio");
        try {
          const resBatch = await runBatchAudit(body.urls, {
            outDir,
            repo: absRepo,
            brand: body.brand ?? projectCfg.brand ?? null,
            title: body.title ?? null,
            lang: body.lang === "en" ? "en" : (body.lang === "ko" ? "ko" : (projectCfg.lang === "ko" ? "ko" : "en")),
            targetTool: body.targetTool ?? body.tool ?? projectCfg.targetTool ?? "universal",
            minScore: body.minScore ?? projectCfg.minScore ?? null,
            mobile: body.mobile !== undefined ? Boolean(body.mobile) : (projectCfg.mobile ?? true),
            viewports: body.viewports ?? projectCfg.viewports ?? null,
            checkKeyboard: body.checkKeyboard !== undefined ? Boolean(body.checkKeyboard) : Boolean(projectCfg.checkKeyboard),
            probeSecurity: body.probeSecurity !== undefined ? Boolean(body.probeSecurity) : Boolean(projectCfg.probeSecurity),
            strictSecurityProbes: body.strictSecurityProbes !== undefined ? Boolean(body.strictSecurityProbes) : (body.strict !== undefined ? Boolean(body.strict) : Boolean(projectCfg.strictSecurityProbes)),
            throttle: body.throttle ?? projectCfg.throttle ?? null,
            retries: body.retries ?? projectCfg.retries ?? 0,
            storageState: body.storageState ?? projectCfg.storageState ?? null,
            maskSelectors: Array.isArray(body.maskSelectors) || Array.isArray(body.ignoreSelectors)
              ? [...(Array.isArray(body.maskSelectors) ? body.maskSelectors : []), ...(Array.isArray(body.ignoreSelectors) ? body.ignoreSelectors : [])]
              : (projectCfg.maskSelectors ?? []),
            receipt: body.receipt !== undefined ? Boolean(body.receipt) : true,
            sarif: body.sarif !== undefined ? Boolean(body.sarif) : Boolean(projectCfg.sarif),
            webhookUrl: body.webhookUrl ?? projectCfg.webhookUrl ?? projectCfg.webhook ?? null,
            notifyOn: body.notifyOn ?? projectCfg.notifyOn ?? "fail",
            ...(launcher ? { launcher } : {}),
            fetchImpl
          });
          return sendJson(res, 200, {
            brand: resBatch.report.brand,
            title: resBatch.report.title,
            verdict: resBatch.verdict,
            ...(typeof resBatch.report.minScore === "number" ? { minScore: resBatch.report.minScore, gatePassed: resBatch.report.gatePassed } : {}),
            averageScore: resBatch.averageScore,
            overallGrade: resBatch.overallGrade,
            projectCount: resBatch.siteCount,
            passCount: resBatch.passCount,
            failCount: resBatch.failCount,
            passRate: resBatch.passRate,
            verifiedReceiptsCount: resBatch.report.verifiedReceiptsCount,
            invalidReceiptsCount: resBatch.report.invalidReceiptsCount,
            projects: resBatch.report.projects,
            sites: resBatch.sites,
            fixPrompt: resBatch.fixPrompt,
            batchPath: resBatch.batchPath,
            jsonPath: resBatch.portfolioPath,
            htmlPath: resBatch.htmlPath,
            cardPath: resBatch.cardPath,
            receiptPath: resBatch.receiptPath,
            signoffHtmlPath: resBatch.signoffHtmlPath,
            sarifPath: resBatch.sarifPath
          });
        } catch (err) {
          return sendJson(res, 400, { error: err?.message ?? String(err) });
        }
      }

      if (req.method === "POST" && pathname === "/api/portfolio") {
        const body = await readJsonBody(req);
        let projectCfg = {};
        try {
          projectCfg = (await loadProofRunConfig({ repo: absRepo })).config || {};
        } catch {}
        const inputPaths = [];
        if (Array.isArray(body.runIds)) {
          for (const id of body.runIds) {
            if (typeof id === "string" && RUN_ID_RE.test(id)) {
              inputPaths.push(join(runsDir, id, "audit.json"));
            }
          }
        }
        if (Array.isArray(body.paths)) {
          for (const p of body.paths) {
            if (typeof p === "string" && p.trim()) {
              inputPaths.push(resolve(absRepo, p.trim()));
            }
          }
        }
        const resolvedPaths = inputPaths.length > 0 ? inputPaths : await discoverPortfolioManifestPaths(absRepo);
        if (resolvedPaths.length === 0) {
          return sendJson(res, 400, { error: "Provide non-empty `runIds` or `paths`" });
        }
        const outDir = body.outDir ? resolve(absRepo, String(body.outDir)) : join(absRepo, ".proofrun", "portfolio");
        try {
          const resPort = await generatePortfolioFromPaths(resolvedPaths, {
            outDir,
            brand: body.brand ?? projectCfg.brand ?? null,
            title: body.title ?? null,
            lang: body.lang === "en" ? "en" : (body.lang === "ko" ? "ko" : (projectCfg.lang === "ko" ? "ko" : "en")),
            minScore: body.minScore ?? projectCfg.minScore ?? null,
            receipt: body.receipt !== undefined ? Boolean(body.receipt) : Boolean(projectCfg.receipt),
            sarif: body.sarif !== undefined ? Boolean(body.sarif) : Boolean(projectCfg.sarif),
            webhookUrl: body.webhookUrl ?? projectCfg.webhookUrl ?? projectCfg.webhook ?? null,
            notifyOn: body.notifyOn ?? projectCfg.notifyOn ?? "fail"
          });
          return sendJson(res, 200, {
            brand: resPort.report.brand,
            title: resPort.report.title,
            verdict: resPort.report.verdict,
            ...(typeof resPort.report.minScore === "number" ? { minScore: resPort.report.minScore, gatePassed: resPort.report.gatePassed } : {}),
            averageScore: resPort.report.averageScore,
            overallGrade: resPort.report.overallGrade,
            projectCount: resPort.report.projectCount,
            passCount: resPort.report.passCount,
            failCount: resPort.report.failCount,
            passRate: resPort.report.passRate,
            verifiedReceiptsCount: resPort.report.verifiedReceiptsCount,
            invalidReceiptsCount: resPort.report.invalidReceiptsCount,
            jsonPath: resPort.jsonPath,
            htmlPath: resPort.htmlPath,
            markdownPath: resPort.markdownPath,
            cardPath: resPort.cardPath,
            badgePath: resPort.badgePath,
            ...(resPort.sarifPath ? { sarifPath: resPort.sarifPath } : {}),
            ...(resPort.receiptPath ? { receiptPath: resPort.receiptPath } : {}),
            ...(resPort.receiptHtmlPath ? { receiptHtmlPath: resPort.receiptHtmlPath } : {}),
            ...(resPort.notification ? { notification: resPort.notification } : {}),
            projects: resPort.report.projects
          });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "GET" && (pathname === "/api/portfolio/latest/html" || pathname === "/api/portfolio/latest/card.svg" || pathname === "/api/portfolio/latest/badge.svg" || pathname === "/api/portfolio/latest/signoff.html" || pathname === "/api/portfolio/latest/export.sarif" || pathname === "/api/portfolio/latest/export.csv" || pathname === "/api/portfolio/latest/export.json" || pathname === "/api/portfolio/latest/signoff.json")) {
        const portDir = join(absRepo, ".proofrun", "portfolio");
        const isSvg = pathname.endsWith(".svg");
        const isBadge = pathname.endsWith("/badge.svg");
        const isCsv = pathname.endsWith("/export.csv");
        const isSarif = pathname.endsWith(".sarif");
        const isJson = pathname.endsWith(".json");
        const isExportJson = pathname.endsWith("/export.json");
        const fileName = isBadge || isCsv || isExportJson ? "portfolio.json" : (isSvg ? "portfolio-card.svg" : (isSarif ? "portfolio.sarif" : (isJson ? "portfolio-signoff.json" : (pathname.endsWith("/signoff.html") ? "portfolio-signoff.html" : "portfolio.html"))));
        const contentType = isSvg
          ? "image/svg+xml; charset=utf-8"
          : (isCsv ? "text/csv; charset=utf-8" : (isSarif ? "application/sarif+json; charset=utf-8" : (isJson ? "application/json; charset=utf-8" : "text/html; charset=utf-8")));
        try {
          const raw = await readFile(join(portDir, fileName), "utf8");
          const content = isBadge ? renderProofBadgeSvg(JSON.parse(raw)) : (isCsv ? buildRunExportCsv(JSON.parse(raw)) : raw);
          res.writeHead(200, {
            "Content-Type": contentType,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          });
          res.end(content);
          return;
        } catch {
          return sendJson(res, 404, { error: "Portfolio artifact not found" });
        }
      }

      if (req.method === "GET" && (pathname === "/api/monitor/latest/html" || pathname === "/api/monitor/latest/card.svg" || pathname === "/api/monitor/latest/badge.svg" || pathname === "/api/monitor/latest/signoff.html" || pathname === "/api/monitor/latest/export.sarif" || pathname === "/api/monitor/latest/export.csv" || pathname === "/api/monitor/latest/export.json" || pathname === "/api/monitor/latest/signoff.json")) {
        const monDir = join(absRepo, ".proofrun", "monitor");
        const reqLang = reqUrl.searchParams.get("lang") === "en" ? "en" : "ko";
        try {
          if (pathname.endsWith("/html")) {
            const content = await readFile(join(monDir, "monitor.html"), "utf8");
            res.writeHead(200, {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff"
            });
            res.end(content);
            return;
          }
          const ledgerRaw = await readFile(join(monDir, "monitor.json"), "utf8");
          if (pathname.endsWith("/export.json")) {
            res.writeHead(200, {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff"
            });
            res.end(ledgerRaw);
            return;
          }
          const ledger = JSON.parse(ledgerRaw);
          if (pathname.endsWith("/export.csv")) {
            res.writeHead(200, {
              "Content-Type": "text/csv; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff"
            });
            res.end(buildRunExportCsv(ledger));
            return;
          }
          if (pathname.endsWith(".svg")) {
            const svg = pathname.endsWith("/badge.svg")
              ? renderProofBadgeSvg(ledger)
              : renderShareableQaCardSvg(ledger, { lang: reqLang });
            res.writeHead(200, {
              "Content-Type": "image/svg+xml; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff"
            });
            res.end(svg);
            return;
          }
          if (pathname.endsWith(".sarif")) {
            const sarifFile = ledger.latest?.sarifPath ? resolve(ledger.latest.sarifPath) : null;
            const sarifBody = sarifFile && sarifFile.startsWith(monDir)
              ? await readFile(sarifFile, "utf8")
              : JSON.stringify(buildSarifReport(ledger), null, 2);
            res.writeHead(200, {
              "Content-Type": "application/sarif+json; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff"
            });
            res.end(sarifBody);
            return;
          }
          const receiptFile = ledger.latest?.receiptPath ? resolve(ledger.latest.receiptPath) : null;
          if (!receiptFile || !receiptFile.startsWith(monDir)) {
            return sendJson(res, 404, { error: "Monitor receipt not found" });
          }
          const receiptRaw = await readFile(receiptFile, "utf8");
          if (pathname.endsWith(".json")) {
            res.writeHead(200, {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff"
            });
            res.end(receiptRaw);
            return;
          }
          const receiptObj = JSON.parse(receiptRaw);
          const certHtml = renderSignOffCertificateHtml(receiptObj, { lang: reqLang });
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          });
          res.end(certHtml);
          return;
        } catch {
          return sendJson(res, 404, { error: "Monitor artifact not found" });
        }
      }

      const flowArtifactMatch = /^\/runs\/([A-Za-z0-9_-]{4,64})\/(flow-report\.html|flow-result\.json|links\.html|links\.json|links\.sarif|ship\.html|ship\.json|ship\.sarif|ship-signoff\.html|ship-signoff\.json|signoff\.html|signoff\.json)$/.exec(pathname);
      if (req.method === "GET" && flowArtifactMatch) {
        const [, runId, fileName] = flowArtifactMatch;
        const targetPath = join(runsDir, runId, fileName);
        try {
          const content = await readFile(targetPath, "utf8");
          const ctype = fileName.endsWith(".html")
            ? "text/html; charset=utf-8"
            : (fileName.endsWith(".sarif") ? "application/sarif+json; charset=utf-8" : "application/json; charset=utf-8");
          res.writeHead(200, {
            "Content-Type": ctype,
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          });
          res.end(content);
          return;
        } catch {
          return sendJson(res, 404, { error: "Run artifact not found" });
        }
      }

      const runMatch = /^\/runs\/([A-Za-z0-9_-]{4,64})\/(view|download)$/.exec(pathname);
      if (req.method === "GET" && runMatch) {
        const [, runId, mode] = runMatch;
        const runDir = join(runsDir, runId);
        const evPath = join(runDir, "evidence.json");
        const reportPath = join(runDir, "report.html");
        try {
          if (mode === "download") {
            let cleanHtml;
            let fileSuffix = "report.html";
            try {
              cleanHtml = await readFile(reportPath, "utf8");
            } catch {
              cleanHtml = await readFile(join(runDir, "scorecard.html"), "utf8");
              fileSuffix = "scorecard.html";
            }
            res.writeHead(200, {
              "Content-Type": "text/html; charset=utf-8",
              "Content-Disposition": `attachment; filename="${basename(runId)}-${fileSuffix}"`,
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff"
            });
            res.end(cleanHtml);
            return;
          }
          const reqLang = reqUrl.searchParams.get("lang") === "en" ? "en" : "ko";
          const built = await generateShareableReport(evPath, {
            outDir: runDir,
            repo: absRepo,
            lang: reqLang,
            embedImages: true,
            writeFiles: false
          });
          const liveHtml = renderShareableHtml(built.model, {
            defaultLang: reqLang,
            uiHook: { endpoint: "/api/decision", token, runId }
          });
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          });
          res.end(liveHtml);
          return;
        } catch {
          return sendJson(res, 404, { error: "Run not found" });
        }
      }

      return sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      return sendJson(res, err?.statusCode ?? 500, { error: err?.message ?? "Internal error" });
    }
  });

  await new Promise((resolvePromise, rejectPromise) => {
    server.once("error", rejectPromise);
    server.listen(port, "127.0.0.1", () => {
      boundPort = server.address().port;
      resolvePromise();
    });
  });

  const url = `http://127.0.0.1:${boundPort}/`;
  return {
    server,
    url,
    port: boundPort,
    token,
    runsDir,
    decisionsPath,
    close: () => new Promise((resolvePromise) => server.close(() => resolvePromise()))
  };
}

export function openInBrowser(url) {
  try {
    if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
    // Non-fatal in headless environments
  }
}
