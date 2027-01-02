/**
 * Zero-dependency 1-Command Pre-Launch Ship Gate (`proofrun ship <url>`).
 *
 * Unifies Site Audit (Visual/WCAG/CWV/Security/Social Preview), Multi-Page Broken Link Crawler,
 * and Production Launch Readiness (robots.txt / Sitemap / llms.txt) into ONE executive
 * SHIP_READY / DO_NOT_SHIP scorecard, tamper-evident SHA-256 receipt, SARIF 2.1.0,
 * and unified AI Fix Prompt.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { runSiteAudit } from "./audit.mjs";
import { renderProofBadgeSvg } from "./badge.mjs";
import { renderShareableQaCardSvg } from "./card.mjs";
import { validateCheckUrl } from "./check.mjs";
import { buildOgFixMetaTags } from "./compare.mjs";
import { buildFixPrompt } from "./fix-prompt.mjs";
import { runLinkAudit } from "./links.mjs";
import { sendWebhookNotification } from "./notify.mjs";
import { buildSignOffReceipt, renderSignOffCertificateHtml } from "./receipt.mjs";
import { buildSarifReport } from "./sarif.mjs";
import { buildSlopFixInstructions } from "./slop-audit.mjs";

const VISUAL_KINDS = new Set([
  "blank", "overflow", "broken-image", "cta-occluded", "text-clipped",
  "broken-copy", "dead-link", "hydration-mismatch", "network",
  "console", "pageerror", "cls-shift", "heavy-asset", "step-error"
]);
const WCAG_KINDS = new Set([
  "low-contrast", "small-target", "unlabeled-control", "missing-alt",
  "focus-outline", "keyboard-trap", "missing-main-landmark",
  "form-missing-autocomplete", "lcp-slow", "ttfb-slow", "lcp-lazy-loaded"
]);
const SECURITY_KINDS = new Set([
  "leaked-secret", "supabase-rls-open", "exposed-env", "exposed-git",
  "exposed-sourcemap", "insecure-form", "mixed-content", "csp-violation",
  "missing-security-headers", "insecure-cookie"
]);
const SOCIAL_SEO_KINDS = new Set([
  "launch-meta", "missing-canonical", "heading-hierarchy",
  "missing-html-lang", "template-title"
]);
const CRAWL_KINDS = new Set(["robots-disallow-all", "noindex-block"]);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

function gradeFromScore(score) {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 55) return "C";
  if (score >= 40) return "D";
  return "F";
}

function isLocalhostHost(rawUrl) {
  try {
    const h = new URL(String(rawUrl || "")).hostname.toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" || h.endsWith(".local");
  } catch {
    return false;
  }
}

/**
 * Classifies combined audit, link-crawler, launch-readiness, social-preview, and UI focus signals
 * into 6 executive pre-launch pillars.
 */
export function buildShipPillars({
  targetUrl = "",
  auditManifest = null,
  linksManifest = null,
  strictSlop = false
} = {}) {
  const routes = Array.isArray(auditManifest?.routes) ? auditManifest.routes : [];
  const surfaces = routes.flatMap((r) => Array.isArray(r?.surfaces) ? r.surfaces : []);
  const allAuditIssues = surfaces.flatMap((s) => Array.isArray(s?.issues) ? s.issues : []);
  const firstSocial = surfaces.map((s) => s?.socialPreview || s?.domAudit?.socialPreview).find((sp) => sp && typeof sp === "object") || null;
  const firstLr = surfaces.map((s) => s?.launchReadiness || s?.domAudit?.launchReadiness).find((lr) => lr && lr.inspected) || null;
  const firstSecHdr = surfaces.map((s) => s?.securityHeaders || s?.domAudit?.securityHeaders).find((sh) => sh && sh.inspected) || null;

  const visualIssues = allAuditIssues.filter((i) => VISUAL_KINDS.has(i.kind));
  const wcagIssues = allAuditIssues.filter((i) => WCAG_KINDS.has(i.kind));
  const securityIssues = allAuditIssues.filter((i) => SECURITY_KINDS.has(i.kind));
  const crawlIssues = allAuditIssues.filter((i) => CRAWL_KINDS.has(i.kind));
  const socialSeoIssues = allAuditIssues.filter((i) => SOCIAL_SEO_KINDS.has(i.kind));

  const seenSlop = new Set();
  const slopFindings = [];
  for (const s of surfaces) {
    for (const f of Array.isArray(s?.domAudit?.slopFindings) ? s.domAudit.slopFindings : []) {
      const k = `${f.kind}|${f.selector}|${f.token || ""}`;
      if (seenSlop.has(k)) continue;
      seenSlop.add(k);
      slopFindings.push(f);
    }
  }
  const surfaceFocusScores = surfaces
    .map((s) => s?.domAudit?.focusScore)
    .filter((v) => typeof v === "number" && Number.isFinite(v));
  const focusScore = surfaceFocusScores.length > 0
    ? Math.min(...surfaceFocusScores)
    : (slopFindings.length === 0 ? 100 : Math.max(0, 100 - slopFindings.length * 5));

  const brokenLinksCount = Number(linksManifest?.brokenCount ?? linksManifest?.brokenLinks?.length ?? 0);
  const linksChecked = Number(linksManifest?.linksChecked ?? 0);
  const pagesCrawled = Number(linksManifest?.pagesCrawled ?? 0);
  const blocksAllCrawlers = Boolean(firstLr?.blocksAllCrawlers) || crawlIssues.some((i) => i.kind === "robots-disallow-all");
  const isLocal = isLocalhostHost(targetUrl);

  const socialReady = Boolean(firstSocial?.ready);
  const socialStatus = socialSeoIssues.length > 0
    ? "FAIL"
    : (firstSocial && !socialReady && !isLocal ? "WARN" : "PASS");

  const crawlFailCount = brokenLinksCount + crawlIssues.length;
  const focusStatus = slopFindings.length === 0 ? "PASS" : (strictSlop ? "FAIL" : "WARN");

  return {
    socialPreview: firstSocial,
    launchReadiness: firstLr,
    securityHeaders: firstSecHdr,
    slopFindings,
    focusScore,
    pillars: [
      {
        id: "visual",
        labelKo: "시각 · 모바일 레이아웃",
        labelEn: "Visual & Mobile Layout",
        status: visualIssues.length === 0 ? "PASS" : "FAIL",
        issueCount: visualIssues.length,
        detailKo: visualIssues.length === 0
          ? "데스크톱·모바일 넘침, 버튼 가림, $NaN 누출 없음"
          : `시각·레이아웃 결함 ${visualIssues.length}건 감지`,
        detailEn: visualIssues.length === 0
          ? "Zero overflow, occluded buttons, or broken copy across viewports"
          : `${visualIssues.length} visual layout issue detected`
      },
      {
        id: "wcag",
        labelKo: "접근성 · 속도",
        labelEn: "Accessibility & Speed",
        status: wcagIssues.length === 0 ? "PASS" : "FAIL",
        issueCount: wcagIssues.length,
        detailKo: wcagIssues.length === 0
          ? "글자 대비·터치 영역·키보드·로딩 속도 기준 통과"
          : `접근성·속도 결함 ${wcagIssues.length}건 감지`,
        detailEn: wcagIssues.length === 0
          ? "Contrast, tap targets, keyboard, and page speed healthy"
          : `${wcagIssues.length} accessibility or speed issue detected`
      },
      {
        id: "security",
        labelKo: "보안 · 키 보호",
        labelEn: "Security & Secrets",
        status: securityIssues.length === 0 ? "PASS" : "FAIL",
        issueCount: securityIssues.length,
        detailKo: securityIssues.length === 0
          ? `노출 키·권한 누락·안전하지 않은 쿠키 없음${firstSecHdr?.grade ? ` · 헤더 ${firstSecHdr.grade}` : ""}`
          : `보안 위험 ${securityIssues.length}건 감지`,
        detailEn: securityIssues.length === 0
          ? `Zero leaked secrets, open tables, or insecure cookies${firstSecHdr?.grade ? ` · Headers ${firstSecHdr.grade}` : ""}`
          : `${securityIssues.length} security finding detected`
      },
      {
        id: "links",
        labelKo: "링크 · 검색 노출",
        labelEn: "Links & Crawlability",
        status: crawlFailCount === 0 ? "PASS" : "FAIL",
        issueCount: crawlFailCount,
        detailKo: crawlFailCount === 0
          ? `${pagesCrawled}페이지·${linksChecked}링크 정상${firstLr?.hasLlmsTxt ? " · llms.txt 감지" : ""}`
          : `${brokenLinksCount > 0 ? `깨진 링크 ${brokenLinksCount}건` : ""}${brokenLinksCount > 0 && blocksAllCrawlers ? " · " : ""}${blocksAllCrawlers ? "robots.txt 전체 차단" : (crawlIssues.length > 0 ? `크롤링 차단 ${crawlIssues.length}건` : "")}`,
        detailEn: crawlFailCount === 0
          ? `${pagesCrawled} pages, ${linksChecked} links healthy${firstLr?.hasLlmsTxt ? " · llms.txt present" : ""}`
          : `${brokenLinksCount > 0 ? `${brokenLinksCount} broken links` : ""}${brokenLinksCount > 0 && blocksAllCrawlers ? " · " : ""}${blocksAllCrawlers ? "robots.txt blocks crawlers" : (crawlIssues.length > 0 ? `${crawlIssues.length} crawl blockers` : "")}`
      },
      {
        id: "social",
        labelKo: "공유 카드 · 기본 메타",
        labelEn: "Social Cards & Meta",
        status: socialStatus,
        issueCount: socialSeoIssues.length,
        detailKo: socialStatus === "PASS"
          ? (socialReady ? "X·Slack·카카오톡 공유 카드 준비 완료" : "기본 메타 정상")
          : (firstSocial && !socialReady ? `공유 이미지 상태 ${firstSocial.imageStatus}` : `메타 설정 결함 ${socialSeoIssues.length}건`),
        detailEn: socialStatus === "PASS"
          ? (socialReady ? "X, Slack, and LinkedIn share cards ready" : "Meta tags clean")
          : (firstSocial && !socialReady ? `Share image status ${firstSocial.imageStatus}` : `${socialSeoIssues.length} metadata issue detected`)
      },
      {
        id: "focus",
        labelKo: "화면 집중도 · 군더더기",
        labelEn: "Focus & Clean UI",
        status: focusStatus,
        issueCount: slopFindings.length,
        focusScore,
        detailKo: slopFindings.length === 0
          ? "더미 문구·누수 구문·배지 과밀·소괄호 군더더기 없음"
          : `화면 군더더기 ${slopFindings.length}건 감지 · 집중도 ${focusScore}/100`,
        detailEn: slopFindings.length === 0
          ? "Zero placeholder copy, syntax leaks, badge clutter, or parenthetical labels"
          : `${slopFindings.length} UI clutter finding detected · Focus ${focusScore}/100`
      }
    ]
  };
}

export function renderShipReportHtml(manifest, { lang = "ko" } = {}) {
  const isKo = lang !== "en";
  const passed = manifest.shipDecision === "SHIP_READY";
  const brand = String(manifest.branding?.brand || "ProofRun").trim() || "ProofRun";
  const client = String(manifest.branding?.client || "").trim() || null;
  const titleText = isKo
    ? `${brand} 출시 전 최종 점검 · ${manifest.targetUrl}`
    : `${brand} Pre-Launch Ship Check · ${manifest.targetUrl}`;
  const ogSnippet = manifest.socialPreview
    ? buildOgFixMetaTags(manifest.socialPreview, { pageUrl: manifest.targetUrl })
    : "";
  const pillarRows = (manifest.pillars || []).map((p) => {
    const cls = p.status === "PASS" ? "pass" : (p.status === "WARN" ? "warn" : "fail");
    const label = isKo ? p.labelKo : p.labelEn;
    const detail = isKo ? p.detailKo : p.detailEn;
    return `<tr>
      <td><strong>${escapeHtml(label)}</strong></td>
      <td><span class="pill ${cls}">${escapeHtml(p.status)}</span></td>
      <td>${escapeHtml(detail)}</td>
    </tr>`;
  }).join("\n");

  const fixPrompt = isKo ? (manifest.fixPrompt?.ko || "") : (manifest.fixPrompt?.en || "");

  return `<!doctype html>
<html lang="${isKo ? "ko" : "en"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(titleText)}</title>
  <style>
    :root { --bg:#ffffff; --stage:#f7f8fa; --line:#e5e8eb; --ink:#191f28; --muted:#596574; --pass:#047857; --pass-bg:#ecfdf5; --warn:#92400e; --warn-bg:#fffbeb; --fail:#c62828; --fail-bg:#fef2f2; --accent:#1b64da; }
    * { box-sizing:border-box; }
    body { margin:0; font:14px/1.55 -apple-system,BlinkMacSystemFont,"Pretendard","Segoe UI",sans-serif; background:var(--stage); color:var(--ink); padding:28px 20px; }
    main { max-width:960px; margin:0 auto; background:var(--bg); border:1px solid var(--line); border-radius:16px; padding:26px; display:flex; flex-direction:column; gap:18px; }
    header { display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:14px; border-bottom:1px solid var(--line); padding-bottom:16px; }
    .brand { font-size:12px; font-weight:800; text-transform:uppercase; letter-spacing:.05em; color:var(--accent); }
    h1 { margin:4px 0; font-size:22px; font-weight:800; }
    .sub { font-size:13px; color:var(--muted); overflow-wrap:anywhere; }
    .decision { padding:8px 16px; border-radius:999px; font-size:13.5px; font-weight:800; background:${passed ? "var(--pass-bg)" : "var(--fail-bg)"}; color:${passed ? "var(--pass)" : "var(--fail)"}; border:1px solid ${passed ? "#a7f3d0" : "#fecaca"}; }
    .kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; }
    .kpi { background:var(--stage); border:1px solid var(--line); border-radius:12px; padding:12px 14px; }
    .kpi .lbl { font-size:12px; color:var(--muted); font-weight:600; }
    .kpi .val { font-size:24px; font-weight:800; margin-top:2px; }
    table { width:100%; border-collapse:collapse; font-size:13.5px; }
    th, td { text-align:left; padding:11px 10px; border-bottom:1px solid var(--line); vertical-align:middle; }
    th { font-size:12px; color:var(--muted); font-weight:700; text-transform:uppercase; }
    .pill { display:inline-block; padding:2px 9px; border-radius:999px; font-size:11.5px; font-weight:800; }
    .pill.pass { background:var(--pass-bg); color:var(--pass); }
    .pill.warn { background:var(--warn-bg); color:var(--warn); }
    .pill.fail { background:var(--fail-bg); color:var(--fail); }
    pre { margin:0; padding:12px 14px; border-radius:10px; background:var(--stage); border:1px solid var(--line); font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace; white-space:pre-wrap; overflow:auto; max-height:260px; }
    details summary { cursor:pointer; font-weight:700; font-size:13px; padding:6px 0; }
    footer { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; font-size:12px; color:var(--muted); border-top:1px solid var(--line); padding-top:14px; }
    @media print { @page { size:A4; margin:14mm; } body { background:#fff; padding:0; } main { border:none; padding:0; } }
  </style>
</head>
<body>
<main>
  <header>
    <div>
      <div class="brand">${escapeHtml(brand)}${client ? ` · ${escapeHtml(client)}` : ""}</div>
      <h1>${isKo ? "출시 전 5대 영역 최종 검증" : "Pre-Launch 5-Pillar Ship Readiness"}</h1>
      <div class="sub">${escapeHtml(manifest.targetUrl)} · ${escapeHtml(String(manifest.capturedAt || "").slice(0, 19).replace("T", " "))} UTC</div>
    </div>
    <span class="decision">${escapeHtml(manifest.shipDecision.replaceAll("_", " "))} · ${manifest.healthScore}/100 (${escapeHtml(manifest.grade)})</span>
  </header>

  <section class="kpis">
    <div class="kpi"><div class="lbl">${isKo ? "종합 출시 점수" : "Ship Readiness Score"}</div><div class="val">${manifest.healthScore}/100 (${escapeHtml(manifest.grade)})</div></div>
    <div class="kpi"><div class="lbl">${isKo ? "통과 영역" : "Pillars Passed"}</div><div class="val">${manifest.pillarsPassed} / ${manifest.pillars.length}</div></div>
    <div class="kpi"><div class="lbl">${isKo ? "사이트 감사 / 깨진 링크" : "Audit / Broken Links"}</div><div class="val">${manifest.auditScore}/100 · ${manifest.brokenLinksCount}</div></div>
  </section>

  <table>
    <thead>
      <tr>
        <th>${isKo ? "검증 영역" : "Pillar"}</th>
        <th>${isKo ? "상태" : "Status"}</th>
        <th>${isKo ? "요약" : "Summary"}</th>
      </tr>
    </thead>
    <tbody>${pillarRows}</tbody>
  </table>

  ${fixPrompt ? `<details open><summary>${isKo ? "통합 AI 수정 프롬프트" : "Unified AI Fix Prompt"}</summary><pre>${escapeHtml(fixPrompt)}</pre></details>` : ""}
  ${ogSnippet ? `<details><summary>${isKo ? "복붙용 <meta> OG / Twitter 카드 태그" : "Copy-Paste <meta> OG & Twitter Card Tags"}</summary><pre>${escapeHtml(ogSnippet)}</pre></details>` : ""}

  <footer>
    <span>ProofRun · Open Proof Bundle Protocol (pbp/1.0)</span>
    <span>${isKo ? "100% 로컬 검증 · 외부 전송 0" : "100% Local Verification · Zero Telemetry"}</span>
  </footer>
</main>
</body>
</html>
`;
}

/**
 * Executes the complete 1-command Pre-Launch Ship Gate:
 * Site Audit + Multi-Page Broken Link Audit + Launch Readiness + Social Share Preview.
 */
export async function runShipCheck(targetUrl, {
  outDir = null,
  repo = process.cwd(),
  routes = null,
  discover = false,
  sitemap = false,
  maxRoutes = 5,
  maxPages = 10,
  checkExternalLinks = false,
  minScore = null,
  mobile = true,
  viewports = null,
  checkKeyboard = true,
  probeSecurity = false,
  strictSecurityProbes = false,
  strictSlop = false,
  throttle = null,
  retries = 0,
  maskSelectors = [],
  ignoreSelectors = [],
  brand = null,
  client = null,
  targetTool = "universal",
  storageState = null,
  webhookUrl = null,
  notifyOn = "fail",
  receipt = true,
  sarif = false,
  lang = "ko",
  timeoutMs = 20_000,
  waitMs = 250,
  launcher = null,
  browserPath = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const validUrl = validateCheckUrl(targetUrl);
  const absRepo = resolve(repo);
  const absOut = outDir ? resolve(absRepo, String(outDir)) : join(absRepo, ".proofrun", "ship");
  await mkdir(absOut, { recursive: true });

  const mergedMaskSelectors = [...new Set([
    ...(Array.isArray(maskSelectors) ? maskSelectors : []),
    ...(Array.isArray(ignoreSelectors) ? ignoreSelectors : [])
  ].map((s) => String(s).trim()).filter(Boolean))];

  const [auditResult, linksResult] = await Promise.all([
    runSiteAudit({
      afterUrl: validUrl,
      routes,
      discover,
      sitemap,
      maxRoutes,
      minScore,
      brand,
      client,
      repo: absRepo,
      outDir: join(absOut, "audit"),
      mobile,
      viewports,
      checkKeyboard,
      probeSecurity,
      strictSecurityProbes,
      strictSlop,
      throttle,
      retries,
      maskSelectors: mergedMaskSelectors,
      storageState,
      lang,
      timeoutMs,
      waitMs,
      launcher,
      browserPath,
      fetchImpl
    }),
    runLinkAudit(validUrl, {
      maxPages,
      checkExternal: Boolean(checkExternalLinks),
      brand,
      client,
      repo: absRepo,
      outDir: join(absOut, "links"),
      lang,
      fetchImpl
    })
  ]);

  const { pillars, socialPreview, launchReadiness, securityHeaders, slopFindings, focusScore } = buildShipPillars({
    targetUrl: validUrl,
    auditManifest: auditResult.manifest,
    linksManifest: linksResult.manifest,
    strictSlop: Boolean(strictSlop)
  });

  const auditScore = Number(auditResult.healthScore ?? 0);
  const linksScore = Number(linksResult.healthScore ?? 100);
  const combinedScore = Math.max(0, Math.min(100, Math.round(auditScore * 0.75 + linksScore * 0.25)));
  const finalScore = linksResult.brokenCount === 0 ? auditScore : Math.min(auditScore, combinedScore);
  const grade = gradeFromScore(finalScore);
  const pillarsPassed = pillars.filter((p) => p.status === "PASS").length;
  const pillarsFailed = pillars.filter((p) => p.status === "FAIL").length;
  const resolvedMinScore = minScore !== null && minScore !== undefined && minScore !== "" ? Number(minScore) : null;
  const gatePassed = resolvedMinScore === null || !Number.isFinite(resolvedMinScore) ? true : finalScore >= resolvedMinScore;

  const verdict = auditResult.verdict === "PASS" && linksResult.verdict === "PASS" && pillarsFailed === 0 && gatePassed
    ? "PASS"
    : "FAIL";
  const shipDecision = verdict === "PASS" ? "SHIP_READY" : "DO_NOT_SHIP";

  const auditPromptKo = auditResult.manifest?.fixPrompt?.ko || "";
  const auditPromptEn = auditResult.manifest?.fixPrompt?.en || "";
  const linksPromptKo = linksResult.brokenCount > 0 ? buildFixPrompt(linksResult.manifest, { lang: "ko", targetTool }).prompt : "";
  const linksPromptEn = linksResult.brokenCount > 0 ? buildFixPrompt(linksResult.manifest, { lang: "en", targetTool }).prompt : "";
  const slopLinesKo = buildSlopFixInstructions(slopFindings, { lang: "ko" });
  const slopLinesEn = buildSlopFixInstructions(slopFindings, { lang: "en" });
  const slopPromptKo = slopLinesKo.length > 0 && !auditPromptKo.includes("화면 더미 문구") && !auditPromptKo.includes("UI 라벨 단순화")
    ? `화면 집중도 개선 항목:\n${slopLinesKo.join("\n")}`
    : "";
  const slopPromptEn = slopLinesEn.length > 0 && !auditPromptEn.includes("Replace placeholder copy") && !auditPromptEn.includes("Simplify parenthetical UI label")
    ? `UI Focus & Clutter cleanup:\n${slopLinesEn.join("\n")}`
    : "";
  const combinedFixKo = [auditPromptKo, linksPromptKo, slopPromptKo].filter(Boolean).join("\n\n---\n\n") || null;
  const combinedFixEn = [auditPromptEn, linksPromptEn, slopPromptEn].filter(Boolean).join("\n\n---\n\n") || null;

  const totalIssues = Number(auditResult.manifest?.totalIssues ?? 0) + Number(linksResult.brokenCount ?? 0);
  const body = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-ship-check",
    verdict,
    status: verdict === "PASS" ? "PASSED" : "FAILED",
    shipDecision,
    healthScore: finalScore,
    grade,
    focusScore,
    slopCount: slopFindings.length,
    auditScore,
    linksScore,
    brokenLinksCount: Number(linksResult.brokenCount ?? 0),
    pagesCrawled: Number(linksResult.pagesCrawled ?? 0),
    linksChecked: Number(linksResult.linksChecked ?? 0),
    totalIssues,
    pillarsPassed,
    pillarsFailed,
    pillars,
    targetUrl: validUrl,
    afterOrigin: auditResult.manifest?.afterOrigin || new URL(validUrl).origin,
    ...(brand || client ? { branding: { ...(brand ? { brand } : {}), ...(client ? { client } : {}) } } : {}),
    socialPreview,
    launchReadiness,
    securityHeaders,
    capturedAt: new Date().toISOString(),
    fingerprint: auditResult.manifest?.fingerprint || { gitHead: "unknown", dirty: false },
    fixPrompt: combinedFixKo || combinedFixEn ? { ko: combinedFixKo || "", en: combinedFixEn || "" } : null,
    artifacts: {
      auditPath: auditResult.auditPath,
      scorecardPath: auditResult.scorecardPath,
      linksPath: linksResult.resultPath,
      linksHtmlPath: linksResult.reportPath
    }
  };
  const artifactSha256 = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const manifest = { ...body, artifactSha256 };

  const shipPath = join(absOut, "ship.json");
  const htmlPath = join(absOut, "ship.html");
  const cardPath = join(absOut, "ship-card.svg");
  const badgePath = join(absOut, "ship-badge.svg");
  const fixPromptPath = join(absOut, "fix-prompt.txt");

  const cardModel = {
    ...auditResult.manifest,
    verdict,
    healthScore: finalScore,
    grade,
    totalIssues
  };
  const writes = [
    writeFile(shipPath, JSON.stringify(manifest, null, 2) + "\n", "utf8"),
    writeFile(htmlPath, renderShipReportHtml(manifest, { lang }), "utf8"),
    writeFile(cardPath, renderShareableQaCardSvg(cardModel, { lang, brand, client }), "utf8"),
    writeFile(badgePath, renderProofBadgeSvg(cardModel, { label: brand || "ProofRun Ship" }), "utf8"),
    writeFile(fixPromptPath, ((lang === "en" ? combinedFixEn : combinedFixKo) || "All 5 pre-launch pillars passed — ready to ship!") + "\n", "utf8")
  ];

  let receiptPath = null;
  let signoffHtmlPath = null;
  let receiptDigest = null;
  if (receipt) {
    const signed = buildSignOffReceipt({
      ...cardModel,
      runId: manifest.fingerprint?.gitHead || null
    });
    receiptDigest = signed.integrity?.digest || null;
    receiptPath = join(absOut, "ship-signoff.json");
    signoffHtmlPath = join(absOut, "ship-signoff.html");
    writes.push(
      writeFile(receiptPath, JSON.stringify(signed, null, 2) + "\n", "utf8"),
      writeFile(signoffHtmlPath, renderSignOffCertificateHtml(signed, { lang }), "utf8")
    );
  }

  let sarifPath = null;
  if (sarif) {
    const auditSarif = buildSarifReport(auditResult.manifest);
    const linkSarif = buildSarifReport(linksResult.manifest);
    const mergedResults = [
      ...(auditSarif.runs?.[0]?.results || []),
      ...(linkSarif.runs?.[0]?.results || [])
    ];
    const mergedSarif = {
      ...auditSarif,
      runs: [{
        ...auditSarif.runs[0],
        results: mergedResults
      }]
    };
    sarifPath = join(absOut, "ship.sarif");
    writes.push(writeFile(sarifPath, JSON.stringify(mergedSarif, null, 2) + "\n", "utf8"));
  }

  await Promise.all(writes);

  let notification = null;
  if (webhookUrl) {
    notification = await sendWebhookNotification(manifest, {
      webhookUrl,
      notifyOn,
      lang,
      receiptDigest,
      fetchImpl
    });
  }

  return {
    verdict,
    shipDecision,
    healthScore: finalScore,
    grade,
    manifest,
    shipPath,
    htmlPath,
    cardPath,
    badgePath,
    fixPromptPath,
    receiptPath,
    signoffHtmlPath,
    sarifPath,
    notification,
    auditResult,
    linksResult
  };
}
