import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { collectDefectAnnotations, renderAnnotatedDefectPng } from "./annotate.mjs";

const exec = promisify(execFile);
import { renderProofBadgeSvg } from "./badge.mjs";
import { sendWebhookNotification } from "./notify.mjs";
import { buildSignOffReceipt, renderSignOffCertificateHtml } from "./receipt.mjs";
import { renderShareableQaCardSvg } from "./card.mjs";
import { discoverSafeExploreTargets, normalizeThemes } from "./explore.mjs";
import { normalizeThrottlePreset, resolveBrowserLauncher } from "./cdp.mjs";
import { validateCheckUrl } from "./check.mjs";
import {
  DEFAULT_SURFACES,
  applyStorageState,
  capturePageSurface,
  collectSurfaceIssues,
  loadStorageState,
  PR_COMMENT_MARKER,
  normalizeClickSelectors,
  normalizeViewportSurfaces,
  normalizeColorScheme,
  normalizeCookies,
  normalizeExtraHeaders,
  normalizeFlowSteps,
  normalizeMaskSelectors
} from "./compare.mjs";
import { buildFixPrompt } from "./fix-prompt.mjs";
import { renderDiffHeatmapPng } from "./png-pixel.mjs";
import { computeFingerprint } from "./record.mjs";
import { buildSarifReport } from "./sarif.mjs";
import { SLOP_PENALTIES } from "./slop-audit.mjs";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const json = (value) => JSON.stringify(value, null, 2) + "\n";

const ASSET_EXT_RE = /\.(png|jpe?g|gif|webp|svg|ico|pdf|zip|tar|gz|mp4|webm|mp3|woff2?|ttf|css|js|mjs|json|xml)$/i;

const ISSUE_PENALTY = {
  blank: 25,
  "step-error": 25,
  "leaked-secret": 25,
  "supabase-rls-open": 25,
  "exposed-env": 25,
  "exposed-git": 22,
  "cta-occluded": 18,
  "insecure-form": 18,
  "broken-copy": 14,
  "hydration-mismatch": 14,
  network: 12,
  overflow: 12,
  "cls-shift": 10,
  "lcp-slow": 10,
  "ttfb-slow": 8,
  "lcp-lazy-loaded": 6,
  "mixed-content": 10,
  "csp-violation": 10,
  console: 10,
  "diff-threshold": 10,
  "low-contrast": 8,
  "unlabeled-control": 8,
  "dead-link": 8,
  "text-clipped": 8,
  "broken-image": 8,
  "exposed-sourcemap": 8,
  "missing-security-headers": 6,
  "insecure-cookie": 10,
  "small-target": 6,
  "missing-alt": 6,
  "focus-outline": 6,
  "keyboard-trap": 10,
  "heavy-asset": 6,
  "launch-meta": 5,
  "noindex-block": 10,
  "robots-disallow-all": 15,
  "missing-canonical": 5,
  "heading-hierarchy": 5,
  "missing-html-lang": 6,
  "missing-main-landmark": 5,
  "form-missing-autocomplete": 5,
  "template-title": 5,
  ...SLOP_PENALTIES
};

function safeJsonForScript(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (ch) => ({
    "<": "\\u003c",
    ">": "\\u003e",
    "&": "\\u0026",
    "\u2028": "\\u2028",
    "\u2029": "\\u2029"
  })[ch]);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

export function normalizeRoutes(input) {
  if (!input || (Array.isArray(input) && input.length === 0)) return ["/"];
  const rawList = Array.isArray(input)
    ? input
    : String(input).split(",");

  const out = [];
  const seen = new Set();
  for (const item of rawList) {
    const raw = String(item ?? "").trim();
    if (!raw) continue;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw) || raw.startsWith("//")) {
      throw new Error(`Invalid route "${raw}". Route must be a same-origin path starting with '/'.`);
    }
    let normalized = raw.startsWith("/") ? raw : `/${raw}`;
    const qIdx = normalized.indexOf("?");
    let pathPart = qIdx >= 0 ? normalized.slice(0, qIdx) : normalized;
    const queryPart = qIdx >= 0 ? normalized.slice(qIdx) : "";
    pathPart = pathPart.replace(/\/{2,}/g, "/");
    if (pathPart.length > 1 && pathPart.endsWith("/")) {
      pathPart = pathPart.slice(0, -1);
    }
    normalized = `${pathPart}${queryPart}`;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out.length > 0 ? out : ["/"];
}

export function computeHealthScore(routes) {
  let score = 100;
  let totalIssues = 0;
  for (const route of routes ?? []) {
    for (const surface of route.surfaces ?? []) {
      for (const issue of surface.issues ?? []) {
        totalIssues += 1;
        score -= ISSUE_PENALTY[issue.kind] ?? 8;
      }
    }
  }
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const grade = clamped >= 90 ? "A" : (clamped >= 75 ? "B" : (clamped >= 55 ? "C" : "F"));
  return { score: clamped, grade, totalIssues };
}

function slugRoute(routePath, idx) {
  if (routePath === "/") return `${String(idx + 1).padStart(2, "0")}-root`;
  const clean = routePath.replace(/^\//, "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  return `${String(idx + 1).padStart(2, "0")}-${clean || "route"}`;
}

function joinOriginRoute(baseUrl, routePath) {
  const origin = new URL(baseUrl).origin;
  return new URL(routePath, origin).toString();
}

async function discoverSameOriginRoutes(browser, entryUrl, { maxRoutes = 5, timeoutMs = 20_000, extraHeaders = {}, cookies = [], storageState = null } = {}) {
  const entryOrigin = new URL(entryUrl).origin;
  const hasHeaders = extraHeaders && Object.keys(extraHeaders).length > 0;
  const context = await browser.newContext({
    viewport: DEFAULT_SURFACES[0].viewport,
    ...(hasHeaders ? { extraHTTPHeaders: extraHeaders } : {})
  });
  if (hasHeaders && typeof context.setExtraHTTPHeaders === "function") {
    await context.setExtraHTTPHeaders(extraHeaders);
  }
  await applyStorageState(context, storageState, entryUrl);
  if (Array.isArray(cookies) && cookies.length > 0 && typeof context.addCookies === "function") {
    const resolvedCookies = cookies.map((c) => (!c.url && !c.domain ? { ...c, url: entryOrigin } : c));
    await context.addCookies(resolvedCookies);
  }
  const page = await context.newPage();
  const discovered = [];
  try {
    await page.goto(entryUrl, { waitUntil: "networkidle", timeout: timeoutMs });
    const rawHrefs = await page.evaluate(() => {
      return [...document.querySelectorAll("a[href]")]
        .map((a) => a.getAttribute("href") || "")
        .filter(Boolean);
    }).catch(() => []);
    for (const href of Array.isArray(rawHrefs) ? rawHrefs : []) {
      if (discovered.length >= maxRoutes) break;
      const trimmed = String(href).trim();
      if (!trimmed || trimmed.startsWith("#") || /^(mailto:|tel:|javascript:)/i.test(trimmed)) continue;
      let resolved;
      try {
        resolved = new URL(trimmed, entryUrl);
      } catch {
        continue;
      }
      if (resolved.origin !== entryOrigin) continue;
      if (ASSET_EXT_RE.test(resolved.pathname)) continue;
      let path = resolved.pathname.replace(/\/{2,}/g, "/");
      if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
      if (!discovered.includes(path)) discovered.push(path);
    }
  } finally {
    await context.close();
  }
  return discovered;
}

function buildMasterAuditFixPrompt(manifest, { lang = "ko", targetTool = "universal" } = {}) {
  const flatSurfaces = [];
  for (const r of manifest.routes ?? []) {
    for (const s of r.surfaces ?? []) {
      flatSurfaces.push({
        ...s,
        labelKo: `${r.route} · ${s.labelKo || s.id}`,
        labelEn: `${r.route} · ${s.labelEn || s.id}`
      });
    }
  }
  return buildFixPrompt(
    {
      verdict: manifest.verdict,
      beforeLabel: manifest.beforeOrigin || null,
      afterLabel: manifest.afterOrigin,
      afterUrl: manifest.afterOrigin,
      surfaces: flatSurfaces
    },
    { lang, targetTool }
  );
}

function decodeXmlEntities(text) {
  return String(text ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

export function normalizeMinScore(input) {
  if (input === null || input === undefined || input === "") return null;
  const n = Number(input);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new Error(`Invalid minScore "${input}". Must be a number between 0 and 100.`);
  }
  return Math.round(n);
}

export function normalizeMaxScoreDrop(input) {
  if (input === null || input === undefined || input === "") return null;
  const n = Number(input);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new Error(`Invalid maxScoreDrop "${input}". Must be a number between 0 and 100.`);
  }
  return Math.round(n);
}

export function computeAuditScoreDelta(routes, baselineManifest) {
  if (!baselineManifest || !Array.isArray(baselineManifest.routes)) {
    throw new Error("Invalid baseline audit manifest: routes array is required.");
  }
  const currentOverall = computeHealthScore(routes).score;
  const baselineScore = typeof baselineManifest.healthScore === "number"
    ? baselineManifest.healthScore
    : computeHealthScore(baselineManifest.routes).score;

  const baseByRoute = new Map();
  for (const r of baselineManifest.routes) {
    if (r && typeof r.route === "string" && !baseByRoute.has(r.route)) {
      baseByRoute.set(r.route, r);
    }
  }

  let maxDropObserved = Math.max(0, baselineScore - currentOverall);
  const routeDeltas = [];
  for (const r of routes ?? []) {
    const currentRouteScore = typeof r.healthScore === "number"
      ? r.healthScore
      : computeHealthScore([r]).score;
    const prev = baseByRoute.get(r.route);
    const previousRouteScore = prev
      ? (typeof prev.healthScore === "number" ? prev.healthScore : computeHealthScore([prev]).score)
      : null;
    const delta = previousRouteScore !== null ? currentRouteScore - previousRouteScore : null;
    if (delta !== null && delta < 0) {
      maxDropObserved = Math.max(maxDropObserved, -delta);
    }
    routeDeltas.push({
      route: r.route,
      currentScore: currentRouteScore,
      previousScore: previousRouteScore,
      delta
    });
  }

  return {
    baselineScore,
    currentScore: currentOverall,
    overallDelta: currentOverall - baselineScore,
    maxDropObserved,
    routeDeltas
  };
}

export function parseSitemapXml(xml, entryOrigin, { maxRoutes = 5 } = {}) {
  const cap = Math.max(1, Math.min(20, Number(maxRoutes) || 5));
  const origin = new URL(entryOrigin).origin;
  const body = String(xml ?? "");
  const locRe = /<loc\b[^>]*>([\s\S]*?)<\/loc>/gi;
  const routes = [];
  const seen = new Set();
  let match;
  while ((match = locRe.exec(body)) !== null) {
    if (routes.length >= cap) break;
    let raw = match[1].trim();
    if (raw.startsWith("<![CDATA[") && raw.endsWith("]]>")) {
      raw = raw.slice(9, -3).trim();
    }
    raw = decodeXmlEntities(raw).trim();
    if (!raw) continue;
    let parsed;
    try {
      parsed = new URL(raw, origin);
    } catch {
      continue;
    }
    if (parsed.origin !== origin) continue;
    if (ASSET_EXT_RE.test(parsed.pathname)) continue;
    let path = parsed.pathname.replace(/\/{2,}/g, "/");
    if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
    const full = `${path}${parsed.search || ""}`;
    if (!seen.has(full)) {
      seen.add(full);
      routes.push(full);
    }
  }
  return routes;
}

export async function discoverSitemapRoutes(entryUrl, {
  sitemapUrl = null,
  maxRoutes = 5,
  timeoutMs = 15_000,
  extraHeaders = {},
  fetchImpl = globalThis.fetch
} = {}) {
  const entryOrigin = new URL(entryUrl).origin;
  let targetUrl = `${entryOrigin}/sitemap.xml`;
  if (typeof sitemapUrl === "string" && sitemapUrl.trim()) {
    const raw = sitemapUrl.trim();
    const resolved = new URL(raw, entryOrigin);
    if (resolved.origin !== entryOrigin) {
      throw new Error(`Invalid sitemap URL "${raw}". Sitemap must be on the same origin (${entryOrigin}).`);
    }
    targetUrl = resolved.toString();
  }

  if (typeof fetchImpl !== "function") {
    return { attempted: true, ok: false, status: null, url: targetUrl, foundCount: 0, routes: [] };
  }

  try {
    const res = await fetchImpl(targetUrl, {
      headers: {
        Accept: "application/xml, text/xml;q=0.9, */*;q=0.1",
        ...(extraHeaders && typeof extraHeaders === "object" ? extraHeaders : {})
      },
      signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined
    });
    if (!res.ok) {
      return { attempted: true, ok: false, status: res.status, url: targetUrl, foundCount: 0, routes: [] };
    }
    const xml = await res.text();
    const routes = parseSitemapXml(xml, entryOrigin, { maxRoutes });
    return { attempted: true, ok: true, status: res.status, url: targetUrl, foundCount: routes.length, routes };
  } catch {
    return { attempted: true, ok: false, status: null, url: targetUrl, foundCount: 0, routes: [] };
  }
}

function baseSurfaceColumnId(surface) {
  return String(surface?.id ?? "").replace(/-(light|dark)$/, "");
}

function collectAuditSurfaceColumns(routes) {
  const seen = [];
  for (const r of routes ?? []) {
    for (const s of r.surfaces ?? []) {
      const col = baseSurfaceColumnId(s);
      if (col && !seen.includes(col)) seen.push(col);
    }
  }
  const defaultOnly = seen.length === 0 || seen.every((c) => c === "desktop" || c === "mobile");
  return {
    columns: defaultOnly ? ["desktop", "mobile"] : seen,
    defaultOnly
  };
}

function findRouteSurfaceForColumn(route, colId) {
  return (route?.surfaces ?? []).find((s) => {
    const id = String(s?.id ?? "");
    return id === colId || id.startsWith(`${colId}-`);
  });
}

export function buildAuditPrMarkdown(manifest, { lang = "ko", imageUrls = null } = {}) {
  const isKo = lang !== "en";
  const gateText = typeof manifest.minScore === "number"
    ? ` · ${isKo ? "기준" : "Gate"} \`>= ${manifest.minScore}\``
    : "";
  const deltaComp = manifest.scoreComparison;
  const deltaHeader = deltaComp
    ? ` · ${deltaComp.overallDelta >= 0 ? "+" : ""}${deltaComp.overallDelta} vs \`${deltaComp.baselineScore}\``
    : "";
  const headingBrand = String(manifest.branding?.brand || "ProofRun").trim() || "ProofRun";
  const clientName = String(manifest.branding?.client || "").trim() || null;
  const lines = [
    PR_COMMENT_MARKER,
    `### ${headingBrand} Site Audit — \`${manifest.verdict}\` · Health Score \`${manifest.healthScore}/100 (${manifest.grade})\`${gateText}${deltaHeader}`,
    "",
    `- Target: \`${manifest.afterOrigin}\``
  ];
  if (clientName) {
    lines.push(`- ${isKo ? "고객사" : "Client"}: \`${clientName}\``);
  }
  if (manifest.beforeOrigin) {
    lines.push(`- Baseline: \`${manifest.beforeOrigin}\``);
  }
  if (manifest.sitemapDiscovery?.attempted) {
    lines.push(
      isKo
        ? `- Sitemap 탐색: \`${manifest.sitemapDiscovery.url}\` (${manifest.sitemapDiscovery.foundCount}개 경로 발견)`
        : `- Sitemap discovery: \`${manifest.sitemapDiscovery.url}\` (${manifest.sitemapDiscovery.foundCount} routes found)`
    );
  }
  const { columns, defaultOnly } = collectAuditSurfaceColumns(manifest.routes);
  const colLabel = (colId) => {
    if (defaultOnly) {
      if (colId === "desktop") return isKo ? "데스크톱" : "Desktop";
      if (colId === "mobile") return isKo ? "모바일" : "Mobile";
    }
    return colId;
  };
  const headerCols = [
    isKo ? "경로" : "Route",
    isKo ? "판정" : "Status",
    ...(deltaComp ? [isKo ? "델타" : "Delta"] : []),
    ...columns.map(colLabel),
    isKo ? "감지된 문제" : "Issues"
  ];
  lines.push(
    "",
    `| ${headerCols.join(" | ")} |`,
    `| ${headerCols.map(() => "---").join(" | ")} |`
  );

  for (const r of manifest.routes ?? []) {
    const fmt = (s) => {
      if (!s) return "-";
      const badge = s.ok ? "`PASS`" : "`FAIL`";
      return typeof s.diffPercent === "number" && manifest.beforeOrigin ? `${badge} (${s.diffPercent}%)` : badge;
    };
    const issueCount = r.surfaces.reduce((sum, s) => sum + (s.issues?.length ?? 0), 0);
    const cells = [
      `\`${r.route}\``,
      `\`${r.verdict}\``,
      ...(deltaComp
        ? [typeof r.scoreDelta === "number"
          ? `${r.previousHealthScore}→${r.healthScore} (${r.scoreDelta >= 0 ? "+" : ""}${r.scoreDelta})`
          : (typeof r.healthScore === "number" ? `${r.healthScore} (new)` : "-")]
        : []),
      ...columns.map((colId) => fmt(findRouteSurfaceForColumn(r, colId))),
      String(issueCount)
    ];
    lines.push(`| ${cells.join(" | ")} |`);
  }

  if (imageUrls && typeof imageUrls === "object" && Object.keys(imageUrls).length > 0) {
    const imgRows = [];
    for (const r of manifest.routes ?? []) {
      const routeImgs = imageUrls[r.route];
      if (!routeImgs) continue;
      const cells = columns.map((colId) => {
        const entry = routeImgs[colId];
        return entry?.url ? `![${r.route} ${colId}](${entry.url})` : "-";
      });
      imgRows.push(`| \`${r.route}\` | ${cells.join(" | ")} |`);
    }
    if (imgRows.length > 0) {
      const imgHeaders = [isKo ? "경로" : "Route", ...columns.map(colLabel)];
      lines.push(
        "",
        isKo
          ? "#### 시각 증거 스냅샷 (결함 핀 주석 포함)"
          : "#### Visual Proof Snapshots (with Annotated Defect Pins)",
        "",
        `| ${imgHeaders.join(" | ")} |`,
        `| ${imgHeaders.map(() => "---").join(" | ")} |`,
        ...imgRows
      );
    }
  }

  const promptText = manifest.fixPrompt?.[isKo ? "ko" : "en"];
  if ((manifest.verdict === "FAIL" || (manifest.totalIssues ?? 0) > 0) && promptText) {
    lines.push(
      "",
      "<details>",
      `<summary>${isKo ? "마스터 AI 수정 프롬프트 복사 (Master AI Fix Prompt)" : "Master AI Fix Prompt"}</summary>`,
      "",
      "```text",
      promptText.trim(),
      "```",
      "</details>"
    );
  }
  if (manifest.fingerprint?.gitHead) {
    lines.push("", `Git \`${manifest.fingerprint.gitHead.slice(0, 12)}\``);
  }
  lines.push("");
  return lines.join("\n");
}

const RELEASE_TAG_RE = /^[a-zA-Z0-9._-]+$/;

function validateReleaseTag(tag, label = "baseline tag") {
  const cleanTag = String(tag ?? "").trim();
  if (!cleanTag || !RELEASE_TAG_RE.test(cleanTag)) {
    throw new Error(`Invalid ${label}: ${String(tag)}`);
  }
  return cleanTag;
}

export async function downloadBaselineAuditFromRelease({
  repo = process.cwd(),
  tag = "proofrun-baseline",
  assetName = "audit-baseline.json",
  outPath = null,
  runGh = null
} = {}) {
  const cleanTag = validateReleaseTag(tag, "baseline tag");
  const absRepo = resolve(repo);
  const ghExec = runGh ?? ((args) => exec("gh", args, { cwd: absRepo, timeout: 30_000 }));
  const stageDir = await mkdtemp(join(tmpdir(), "proofrun-baseline-dl-"));
  try {
    try {
      await ghExec(["release", "download", cleanTag, "--pattern", assetName, "--dir", stageDir, "--clobber"]);
    } catch {
      return { found: false, tag: cleanTag, manifest: null, baselinePath: null };
    }
    const downloadedPath = join(stageDir, assetName);
    const raw = await readFile(downloadedPath, "utf8");
    const manifest = JSON.parse(raw);
    if (!manifest || manifest.kind !== "proofrun-site-audit") {
      return { found: false, tag: cleanTag, manifest: null, baselinePath: null };
    }
    let savedPath = null;
    if (outPath) {
      await mkdir(dirname(outPath), { recursive: true });
      await writeFile(outPath, raw, "utf8");
      savedPath = outPath;
    }
    return { found: true, tag: cleanTag, manifest, baselinePath: savedPath };
  } catch {
    return { found: false, tag: cleanTag, manifest: null, baselinePath: null };
  } finally {
    await rm(stageDir, { recursive: true, force: true });
  }
}

export async function publishBaselineAuditToRelease({
  manifest,
  auditPath = null,
  repo = process.cwd(),
  tag = "proofrun-baseline",
  assetName = "audit-baseline.json",
  runGh = null
} = {}) {
  if (!manifest || manifest.kind !== "proofrun-site-audit") {
    throw new Error("Invalid site audit manifest for baseline publish.");
  }
  const cleanTag = validateReleaseTag(tag, "baseline tag");
  const absRepo = resolve(repo);
  const ghExec = runGh ?? ((args) => exec("gh", args, { cwd: absRepo, timeout: 30_000 }));
  const stageDir = await mkdtemp(join(tmpdir(), "proofrun-baseline-up-"));
  try {
    const stagedPath = join(stageDir, assetName);
    if (auditPath) {
      await copyFile(resolve(auditPath), stagedPath);
    } else {
      await writeFile(stagedPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    }
    try {
      await ghExec(["release", "view", cleanTag]);
    } catch {
      await ghExec([
        "release",
        "create",
        cleanTag,
        "--title",
        "ProofRun Baseline",
        "--notes",
        "Main-branch site audit baseline bundle published by ProofRun for zero-SaaS PR regression checks."
      ]);
    }
    await ghExec(["release", "upload", cleanTag, stagedPath, "--clobber"]);
    return { tag: cleanTag, assetName, uploaded: true, healthScore: manifest.healthScore };
  } finally {
    await rm(stageDir, { recursive: true, force: true });
  }
}

export async function uploadAuditPrVisualAssets({
  manifest,
  auditPath = null,
  repo = process.cwd(),
  pr = null,
  assetTag = "proofrun-assets",
  runGh = null
} = {}) {
  if (!manifest || manifest.kind !== "proofrun-site-audit" || !Array.isArray(manifest.routes)) {
    throw new Error("Invalid site audit manifest: routes array is required.");
  }
  const cleanTag = String(assetTag ?? "").trim();
  if (!cleanTag || !/^[a-zA-Z0-9._-]+$/.test(cleanTag)) {
    throw new Error(`Invalid asset tag: ${String(assetTag)}`);
  }

  const absRepo = resolve(repo);
  const auditDir = auditPath ? dirname(resolve(auditPath)) : join(absRepo, ".proofrun", "audit");
  const ghExec = runGh ?? ((args) => exec("gh", args, { cwd: absRepo, timeout: 30_000 }));

  const repoRes = await ghExec(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
  const repoSlug = String(repoRes?.stdout ?? "").trim();
  if (!repoSlug || !repoSlug.includes("/")) {
    throw new Error("Could not resolve GitHub repository (owner/repo) via gh repo view.");
  }

  let prLabel = pr ? String(pr).replace(/^#/, "").trim() : "";
  if (!prLabel) {
    try {
      const prRes = await ghExec(["pr", "view", "--json", "number", "--jq", ".number"]);
      prLabel = String(prRes?.stdout ?? "").trim() || "local";
    } catch {
      prLabel = "local";
    }
  }

  const shortSha = String(manifest.fingerprint?.gitHead ?? "local").replace(/[^a-zA-Z0-9]/g, "").slice(0, 7) || "local";
  const stageDir = await mkdtemp(join(tmpdir(), "proofrun-audit-pr-assets-"));
  const stagedPaths = [];
  const imageUrls = {};

  const { columns } = collectAuditSurfaceColumns(manifest.routes);
  try {
    for (let idx = 0; idx < manifest.routes.length; idx += 1) {
      const route = manifest.routes[idx];
      const slug = slugRoute(route.route, idx);
      const routeEntry = {};

      for (const slotName of columns) {
        const surf = findRouteSurfaceForColumn(route, slotName);
        if (!surf) continue;
        const preferredRel = surf.annotatedScreenshot || surf.after?.screenshot;
        if (!preferredRel) continue;
        const suffix = surf.annotatedScreenshot ? "annotated" : "after";
        const assetName = `audit-pr-${prLabel}-${shortSha}-${slug}-${slotName}-${suffix}.png`;
        const srcPath = resolve(auditDir, preferredRel);
        const dstPath = join(stageDir, assetName);
        try {
          await copyFile(srcPath, dstPath);
          stagedPaths.push(dstPath);
          routeEntry[slotName] = {
            url: `https://github.com/${repoSlug}/releases/download/${encodeURIComponent(cleanTag)}/${encodeURIComponent(assetName)}`,
            annotated: Boolean(surf.annotatedScreenshot)
          };
        } catch {
          // Skip missing local screenshot without failing remaining surfaces
        }
      }

      if (Object.keys(routeEntry).length > 0) {
        imageUrls[route.route] = routeEntry;
      }
    }

    if (stagedPaths.length === 0) {
      throw new Error(`No audit screenshot PNGs found in ${auditDir} to attach.`);
    }

    try {
      await ghExec(["release", "view", cleanTag]);
    } catch {
      await ghExec([
        "release",
        "create",
        cleanTag,
        "--title",
        "ProofRun Visual Assets",
        "--notes",
        "Visual diff and site audit screenshots uploaded by ProofRun for pull request reviews."
      ]);
    }

    await ghExec(["release", "upload", cleanTag, ...stagedPaths, "--clobber"]);
    return { repoSlug, assetTag: cleanTag, prNumber: prLabel, imageUrls, uploadedCount: stagedPaths.length };
  } finally {
    await rm(stageDir, { recursive: true, force: true });
  }
}

export function renderAuditScorecardHtml(payload, { defaultLang = "ko" } = {}) {
  const initialLang = defaultLang === "en" ? "en" : "ko";
  const cleanBrand = String(payload.brand || "").trim() || null;
  const cleanClient = String(payload.client || "").trim() || null;
  const brandTitle = cleanBrand ? `${cleanBrand} Audit` : "ProofRun Audit";
  const clientData = safeJsonForScript({
    initialLang,
    verdict: payload.verdict,
    healthScore: payload.healthScore,
    grade: payload.grade,
    brand: cleanBrand,
    client: cleanClient,
    afterOrigin: payload.afterOrigin,
    beforeOrigin: payload.beforeOrigin || null,
    fixPromptKo: payload.fixPromptKo || null,
    fixPromptEn: payload.fixPromptEn || null,
    routes: payload.routes
  });

  return `<!doctype html>
<html lang="${initialLang}">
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
  <title>ProofRun Site Audit · ${escapeHtml(payload.afterOrigin)}</title>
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
      --accent-hover: #154eb0;
      --pass: #047857;
      --fail: #c62828;
      --fail-bg: #fff5f5;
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
      --accent-hover: #1d4ed8;
      --pass: #34d399;
      --fail: #f87171;
      --fail-bg: #2a181a;
      --shadow-frame: 0 14px 36px rgba(0, 0, 0, .45);
      --shadow-pill: 0 1px 2px rgba(0, 0, 0, .4);
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    body {
      margin: 0; background: var(--bg); color: var(--ink);
      font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard", "Segoe UI", system-ui, sans-serif;
      word-break: keep-all; -webkit-font-smoothing: antialiased;
    }
    .topbar {
      height: 54px; border-bottom: 1px solid var(--line); padding: 0 20px;
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
    }
    .tb-group { display: flex; align-items: center; gap: 8px; }
    .brand { font-size: 15px; font-weight: 800; letter-spacing: -.03em; }
    .score-pill {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
      border-radius: 999px; font-size: 12.5px; font-weight: 700;
      background: var(--track); color: var(--pass);
    }
    .score-pill.fail { background: var(--fail-bg); color: var(--fail); }
    .dot { width: 6px; height: 6px; border-radius: 999px; background: var(--pass); display: inline-block; }
    .dot.fail { background: var(--fail); }
    button {
      font: inherit; font-size: 12.5px; font-weight: 600; border: 0; background: transparent;
      color: var(--ink-2); border-radius: 8px; padding: 6px 11px; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px; min-inline-size: 24px; min-block-size: 30px;
    }
    button:hover { background: var(--track); color: var(--ink); }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    button.btn-accent { background: var(--accent); color: #fff; }
    button.btn-accent:hover { background: var(--accent-hover); color: #fff; }
    .shell { max-width: 1080px; margin: 0 auto; padding: 24px 20px 64px; display: flex; flex-direction: column; gap: 16px; }
    .tabs-bar { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
    .segmented { display: inline-flex; gap: 2px; padding: 3px; background: var(--track); border-radius: 9px; flex-wrap: wrap; }
    .seg-btn { padding: 5px 11px; border-radius: 7px; }
    .seg-btn[aria-selected="true"] { background: var(--bg); color: var(--ink); box-shadow: var(--shadow-pill); }
    .stage {
      background: var(--stage); border: 1px solid var(--line); border-radius: 14px;
      padding: 18px; display: flex; justify-content: center;
    }
    .pin-stage { position: relative; display: inline-block; max-width: 100%; line-height: 0; }
    .pin-stage img { display: block; max-width: 100%; max-height: 560px; border-radius: 10px; border: 1px solid var(--line); box-shadow: var(--shadow-frame); background: #fff; }
    .pin-btn {
      position: absolute; transform: translate(-50%, -50%);
      min-inline-size: 26px; min-block-size: 26px; padding: 0 7px; border-radius: 999px;
      font-size: 11.5px; font-weight: 800; color: #fff; background: #d97706;
      border: 2px solid #fff; box-shadow: 0 2px 8px rgba(15, 23, 42, .35);
      cursor: pointer; z-index: 3; justify-content: center;
    }
    .pin-btn.blocker { background: #dc2626; }
    .pin-btn.major { background: #d97706; }
    .pin-btn.minor { background: #2563eb; }
    .pin-btn:hover, .pin-btn.active { transform: translate(-50%, -50%) scale(1.14); z-index: 4; }
    .panel {
      background: var(--bg); border: 1px solid var(--line); border-radius: 12px;
      padding: 14px 16px; display: flex; flex-direction: column; gap: 10px;
    }
    .issue-item {
      display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap;
      font-size: 13px; border-left: 3px solid var(--fail); padding: 6px 10px; border-radius: 0 8px 8px 0;
    }
    .issue-item.major { border-left-color: #d97706; }
    .issue-item.minor { border-left-color: #2563eb; }
    .issue-item.active { background: var(--stage); outline: 2px solid var(--accent); }
    .issue-item strong { color: var(--ink); }
    .sev-pill {
      display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px;
      font-size: 11px; font-weight: 700; color: #fff; background: #dc2626; margin-right: 6px;
    }
    .sev-pill.major { background: #b45309; }
    .sev-pill.minor { background: #1d4ed8; }
    .issue-item code { font: 12px ui-monospace, monospace; color: var(--ink-3); overflow-wrap: anywhere; }
    .copy-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .copy-tip { font-size: 12px; font-weight: 600; color: var(--pass); opacity: 0; transition: opacity .15s ease; }
    .copy-tip.visible { opacity: 1; }
    .copy-tip.failed { color: var(--fail); }
    pre.prompt-box {
      margin: 8px 0 0; padding: 10px 12px; border-radius: 8px; background: var(--stage);
      border: 1px solid var(--line); font: 12px/1.55 ui-monospace, monospace;
      white-space: pre-wrap; max-height: 220px; overflow: auto;
    }
    .social-details summary {
      cursor: pointer; font-weight: 700; font-size: 13px; color: var(--ink);
      display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      min-block-size: 30px; list-style: none;
    }
    .social-details summary::-webkit-details-marker { display: none; }
    .social-card-mock {
      margin-top: 10px; max-width: 520px; border: 1px solid var(--line); border-radius: 12px;
      overflow: hidden; background: var(--stage);
    }
    .social-thumb {
      display: block; width: 100%; aspect-ratio: 1200 / 630; object-fit: cover;
      background: var(--track); border-bottom: 1px solid var(--line);
    }
    .social-thumb-warn {
      padding: 18px 16px; border-bottom: 1px dashed var(--line-strong);
      background: var(--fail-bg); color: var(--fail); font-size: 12.5px; font-weight: 600;
      display: flex; align-items: center; gap: 8px;
    }
    .social-body { padding: 12px 14px; display: flex; flex-direction: column; gap: 4px; }
    .social-host { font-size: 11.5px; font-weight: 600; color: var(--ink-3); text-transform: uppercase; letter-spacing: .02em; }
    .social-title { font-size: 14.5px; font-weight: 700; color: var(--ink); line-height: 1.35; overflow-wrap: anywhere; }
    .social-desc { font-size: 12.5px; color: var(--ink-2); line-height: 1.45; overflow-wrap: anywhere; }
    .social-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
    .social-chip {
      display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px;
      font-size: 11px; font-weight: 700; background: var(--track); color: var(--ink-2);
    }
    .social-tabs {
      display: flex; gap: 2px; overflow-x: auto; border-bottom: 1px solid var(--line);
      margin-top: 10px; scrollbar-width: none;
    }
    .social-tabs::-webkit-scrollbar { display: none; }
    .social-tabs [role="tab"] {
      position: relative; flex: none; min-block-size: 30px; padding: 5px 10px; border-radius: 6px 6px 0 0;
      font-size: 12px; font-weight: 700; color: var(--ink-3); background: transparent;
    }
    .social-tabs [role="tab"][aria-selected="true"] { color: var(--ink); }
    .social-tabs [role="tab"][aria-selected="true"]::after {
      content: ""; position: absolute; inset: auto 4px 0; border-block-end: 2.5px solid var(--accent);
    }
    .social-card-mock[data-platform="slack"] {
      border-radius: 6px; border-inline-start: 4px solid var(--accent); background: var(--bg);
      padding: 10px 12px; display: flex; flex-direction: column; gap: 8px;
    }
    .social-card-mock[data-platform="slack"] .social-body { padding: 0; }
    .social-card-mock[data-platform="slack"] .social-title { color: var(--accent); }
    .social-card-mock[data-platform="slack"] .social-thumb { border: 1px solid var(--line); border-radius: 6px; max-width: 280px; }
    .social-card-mock[data-platform="linkedin"] { border-radius: 6px; }
    .social-card-mock[data-platform="kakao"] { max-width: 290px; border-radius: 14px; background: var(--bg); box-shadow: var(--shadow-pill); }
    .social-kakao-cta {
      padding: 8px 12px; border-top: 1px solid var(--line); text-align: center;
      font-size: 12px; font-weight: 700; color: var(--ink); background: var(--stage);
    }
    .social-foot-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
    .social-foot-row .social-chips { margin-top: 0; }
    .social-chip.ok { background: #ecfdf5; color: #047857; }
    .social-chip.warn { background: #fffbeb; color: #92400e; }
    .social-chip.fail { background: #fef2f2; color: #b91c1c; }
    :root:has(> head > meta[name="color-scheme"][content="dark"]) .social-chip.ok { background: #064e3b; color: #a7f3d0; }
    :root:has(> head > meta[name="color-scheme"][content="dark"]) .social-chip.warn { background: #451a03; color: #fde68a; }
    :root:has(> head > meta[name="color-scheme"][content="dark"]) .social-chip.fail { background: #450a0a; color: #fecaca; }
    @media print {
      @page { size: A4; margin: 14mm; }
      body { background: #fff !important; color: #111 !important; }
      .topbar, .tabs-bar, .copy-row, button { display: none !important; }
      .shell { padding: 0 !important; max-width: 100% !important; }
      .panel, .stage { border-color: #cbd5e1 !important; box-shadow: none !important; }
    }
  </style>
</head>
<body>
<header class="topbar">
  <div class="tb-group">
    <span class="brand">${escapeHtml(brandTitle)}</span>${cleanClient ? `\n    <span class="client-pill">${escapeHtml(cleanClient)}</span>` : ""}
    <span class="score-pill${payload.verdict === "FAIL" ? " fail" : ""}" id="scorePill">
      <span class="dot${payload.verdict === "FAIL" ? " fail" : ""}"></span>
      <span>${payload.healthScore}/100 · ${payload.grade}</span>
    </span>
  </div>
  <div class="tb-group">
    <button type="button" id="langBtn">EN</button>
    <button type="button" id="themeBtn" aria-label="테마 전환">Theme</button>
  </div>
</header>
<main class="shell">
  <div class="tabs-bar">
    <div class="segmented" role="tablist" id="routeTabs"></div>
    <div class="segmented" role="tablist" id="surfaceTabs"></div>
  </div>
  <div class="stage" id="stageMount"></div>
  <section class="panel" id="socialPanel" hidden></section>
  <section class="panel" id="issuesPanel" hidden></section>
</main>
<div id="auditStatus" role="status" aria-live="polite" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)"></div>
<script>
const DATA = ${clientData};
const COPY = {
  ko: { copyFix: "마스터 AI 수정 프롬프트 복사", copyPin: "이 결함 프롬프트 복사", preview: "프롬프트 미리보기", copied: "복사됨", failed: "복사 실패", ok: "문제 없음", socialHeading: "소셜 공유 링크 미리보기 · X / Slack / LinkedIn / 카카오톡", socialReady: "공유 카드 준비됨", socialFix: "공유 메타 보완 필요", socialImgMissing: "og:image 미설정 — X/Slack/카카오톡 공유 시 썸네일이 비어 보입니다", socialImgLocalhost: "og:image가 localhost URL입니다 — 외부 공유 봇이 불러올 수 없습니다", socialImgRelative: "og:image가 상대 경로입니다 — 절대 https:// URL이 필요합니다", socialImgBroken: "og:image URL을 불러올 수 없습니다", socialNoDesc: "메타 설명(description)이 비어 있습니다", copyOgTags: "<meta> OG 태그 복사", kakaoCta: "웹으로 보기" },
  en: { copyFix: "Copy Master AI Fix Prompt", copyPin: "Copy pin fix", preview: "Preview prompt", copied: "Copied", failed: "Copy failed", ok: "All clear", socialHeading: "Social Share Preview · X / Slack / LinkedIn / KakaoTalk", socialReady: "Share Card Ready", socialFix: "Needs OG Polish", socialImgMissing: "Missing og:image — links shared on X, Slack, or KakaoTalk will have no thumbnail", socialImgLocalhost: "og:image points to localhost — social bots cannot fetch it", socialImgRelative: "og:image uses a relative path — use an absolute https:// URL", socialImgBroken: "Could not load og:image preview", socialNoDesc: "Missing meta description", copyOgTags: "Copy <meta> OG Tags", kakaoCta: "Open Link" }
};
let lang = DATA.initialLang || "ko";
let routeIdx = 0;
let surfaceIdx = 0;
let socialPlatform = "x";
const themeMeta = document.querySelector('meta[name="color-scheme"]');
document.getElementById("themeBtn").addEventListener("click", () => {
  const next = themeMeta.content === "dark" ? "light" : "dark";
  themeMeta.content = next;
  try { localStorage.setItem("proofrun-theme", next); } catch {}
});
function legacyCopy(text) {
  const prev = document.activeElement;
  const ta = Object.assign(document.createElement("textarea"), { value: text });
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
  document.body.append(ta);
  ta.select();
  try { return document.execCommand("copy"); } finally {
    ta.remove();
    prev?.focus?.({ preventScroll: true });
  }
}
async function copySafe(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return legacyCopy(text); }
}
function render() {
  document.documentElement.lang = lang;
  document.getElementById("langBtn").textContent = lang === "ko" ? "EN" : "한국어";
  const rTabs = document.getElementById("routeTabs");
  rTabs.innerHTML = "";
  DATA.routes.forEach((r, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "seg-btn";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(idx === routeIdx));
    const dot = document.createElement("span");
    dot.className = "dot" + (r.verdict === "PASS" ? "" : " fail");
    btn.append(dot, document.createTextNode(r.route));
    btn.addEventListener("click", () => { routeIdx = idx; surfaceIdx = 0; render(); });
    rTabs.appendChild(btn);
  });

  const route = DATA.routes[routeIdx] || DATA.routes[0];
  const sTabs = document.getElementById("surfaceTabs");
  sTabs.innerHTML = "";
  (route?.surfaces || []).forEach((s, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "seg-btn";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(idx === surfaceIdx));
    const dot = document.createElement("span");
    dot.className = "dot" + (s.ok ? "" : " fail");
    btn.append(dot, document.createTextNode(lang === "ko" ? s.labelKo : s.labelEn));
    btn.addEventListener("click", () => { surfaceIdx = idx; render(); });
    sTabs.appendChild(btn);
  });

  const surf = route?.surfaces?.[surfaceIdx] || route?.surfaces?.[0];
  const stage = document.getElementById("stageMount");
  stage.innerHTML = "";
  const annotations = Array.isArray(surf?.annotations) ? surf.annotations : [];
  if (surf && (surf.annotatedSrc || surf.afterSrc)) {
    const wrap = document.createElement("div");
    wrap.className = "pin-stage";
    const img = document.createElement("img");
    img.src = surf.annotatedSrc || surf.diffSrc || surf.afterSrc;
    img.alt = route.route + " " + surf.id;
    wrap.appendChild(img);
    const vpW = surf.viewport?.width || 1280;
    const vpH = surf.viewport?.height || 800;
    for (const ann of annotations) {
      if (!ann?.rect) continue;
      const pin = document.createElement("button");
      pin.type = "button";
      pin.className = "pin-btn " + (ann.severity || "major");
      pin.textContent = "#" + ann.index;
      pin.dataset.pinIndex = String(ann.index);
      const pctX = Math.max(2, Math.min(98, ((ann.rect.x + ann.rect.width / 2) / vpW) * 100));
      const pctY = Math.max(2, Math.min(98, ((ann.rect.y + ann.rect.height / 2) / vpH) * 100));
      pin.style.left = pctX.toFixed(2) + "%";
      pin.style.top = pctY.toFixed(2) + "%";
      pin.setAttribute("aria-label", "#" + ann.index + " " + (lang === "ko" ? ann.labelKo : ann.labelEn));
      pin.addEventListener("click", () => {
        document.querySelectorAll(".pin-btn.active, .issue-item.active").forEach((el) => el.classList.remove("active"));
        pin.classList.add("active");
        const card = document.querySelector('[data-ann-index="' + ann.index + '"]');
        if (card) {
          card.classList.add("active");
          card.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      });
      wrap.appendChild(pin);
    }
    stage.appendChild(wrap);
  }

  const socialPanel = document.getElementById("socialPanel");
  const sp = surf?.socialPreview || null;
  const lr = surf?.launchReadiness || null;
  if (socialPanel && sp) {
    const t = COPY[lang];
    socialPanel.hidden = false;
    socialPanel.innerHTML = "";
    const details = document.createElement("details");
    details.className = "social-details";
    details.open = !sp.ready;
    const summary = document.createElement("summary");
    const sumTitle = document.createElement("span");
    sumTitle.textContent = t.socialHeading;
    const sumChip = document.createElement("span");
    sumChip.className = "social-chip " + (sp.ready ? "ok" : "warn");
    sumChip.textContent = sp.ready ? t.socialReady : t.socialFix;
    summary.append(sumTitle, sumChip);
    details.appendChild(summary);

    const platforms = [
      { id: "x", label: "X" },
      { id: "slack", label: "Slack" },
      { id: "linkedin", label: "LinkedIn" },
      { id: "kakao", label: lang === "ko" ? "카카오톡" : "KakaoTalk" }
    ];
    const tablist = document.createElement("div");
    tablist.className = "social-tabs";
    tablist.setAttribute("role", "tablist");
    tablist.setAttribute("aria-label", "Social preview platform");
    const panelMount = document.createElement("div");
    panelMount.setAttribute("role", "tabpanel");

    const buildCard = (pid) => {
      socialPlatform = pid;
      tablist.querySelectorAll('[role="tab"]').forEach((b) => {
        const active = b.dataset.platform === pid;
        b.setAttribute("aria-selected", String(active));
        b.tabIndex = active ? 0 : -1;
      });
      panelMount.setAttribute("aria-labelledby", "sc-social-tab-" + pid);
      panelMount.innerHTML = "";
      const card = document.createElement("div");
      card.className = "social-card-mock";
      card.dataset.platform = pid;
      const makeWarn = (msg) => {
        const w = document.createElement("div");
        w.className = "social-thumb-warn";
        w.textContent = msg;
        return w;
      };
      const buildMedia = () => {
        const lowerImg = typeof sp.resolvedImage === "string" ? sp.resolvedImage.toLowerCase() : "";
        if (sp.imageStatus === "ready" && (lowerImg.startsWith("https://") || lowerImg.startsWith("http://"))) {
          const thumb = document.createElement("img");
          thumb.className = "social-thumb";
          thumb.alt = sp.title || "Social share preview image";
          thumb.referrerPolicy = "no-referrer";
          thumb.loading = "lazy";
          thumb.src = sp.resolvedImage;
          thumb.addEventListener("error", () => {
            thumb.replaceWith(makeWarn(t.socialImgBroken + ": " + sp.resolvedImage));
          }, { once: true });
          return thumb;
        }
        const msg = sp.imageStatus === "localhost"
          ? t.socialImgLocalhost
          : (sp.imageStatus === "relative" ? t.socialImgRelative : t.socialImgMissing);
        return makeWarn(sp.image ? msg + " (" + sp.image + ")" : msg);
      };
      const body = document.createElement("div");
      body.className = "social-body";
      const hostEl = document.createElement("div");
      hostEl.className = "social-host";
      hostEl.textContent = pid === "slack"
        ? (sp.siteName || sp.host || DATA.afterOrigin || "")
        : (sp.siteName ? (sp.siteName + " · " + (sp.host || DATA.afterOrigin || "")) : (sp.host || DATA.afterOrigin || ""));
      const titleEl = document.createElement("div");
      titleEl.className = "social-title";
      titleEl.textContent = sp.title || "(no title)";
      const descEl = document.createElement("div");
      descEl.className = "social-desc";
      descEl.textContent = sp.description || t.socialNoDesc;
      if (pid === "slack") {
        body.append(hostEl, titleEl, descEl);
        card.append(body, buildMedia());
      } else if (pid === "linkedin") {
        body.append(titleEl, hostEl);
        card.append(buildMedia(), body);
      } else if (pid === "kakao") {
        body.append(titleEl, descEl, hostEl);
        const cta = document.createElement("div");
        cta.className = "social-kakao-cta";
        cta.textContent = t.kakaoCta;
        card.append(buildMedia(), body, cta);
      } else {
        body.append(hostEl, titleEl, descEl);
        card.append(buildMedia(), body);
      }
      panelMount.appendChild(card);
    };

    platforms.forEach((p, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.id = "sc-social-tab-" + p.id;
      btn.setAttribute("role", "tab");
      btn.dataset.platform = p.id;
      btn.setAttribute("aria-selected", String(p.id === socialPlatform));
      btn.tabIndex = p.id === socialPlatform ? 0 : -1;
      btn.textContent = p.label;
      btn.addEventListener("click", () => buildCard(p.id));
      btn.addEventListener("keydown", (ev) => {
        if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft" && ev.key !== "Home" && ev.key !== "End") return;
        ev.preventDefault();
        const nextIdx = ev.key === "ArrowRight" ? (idx + 1) % platforms.length
          : (ev.key === "ArrowLeft" ? (idx - 1 + platforms.length) % platforms.length
            : (ev.key === "Home" ? 0 : platforms.length - 1));
        buildCard(platforms[nextIdx].id);
        document.getElementById("sc-social-tab-" + platforms[nextIdx].id)?.focus();
      });
      tablist.appendChild(btn);
    });
    buildCard(socialPlatform);

    const footRow = document.createElement("div");
    footRow.className = "social-foot-row";
    const chips = document.createElement("div");
    chips.className = "social-chips";
    const addChip = (label, cls) => {
      const c = document.createElement("span");
      c.className = "social-chip " + cls;
      c.textContent = label;
      chips.appendChild(c);
    };
    addChip("og:image " + sp.imageStatus, sp.imageStatus === "ready" ? "ok" : "fail");
    addChip("twitter:card " + (sp.twitterCard || "none"), sp.twitterCard ? "ok" : "warn");
    addChip(sp.canonical ? "canonical OK" : "canonical missing", sp.canonical ? "ok" : "warn");
    if (lr && lr.inspected) {
      addChip(lr.blocksAllCrawlers ? "robots.txt BLOCKED" : (lr.hasRobotsTxt ? "robots.txt OK" : "robots.txt none"), lr.blocksAllCrawlers ? "fail" : (lr.hasRobotsTxt ? "ok" : "warn"));
      addChip(lr.hasLlmsTxt ? "llms.txt OK" : "llms.txt none", lr.hasLlmsTxt ? "ok" : "");
    }
    const copyOgBtn = document.createElement("button");
    copyOgBtn.type = "button";
    copyOgBtn.id = "copyOgTagsBtn";
    copyOgBtn.textContent = t.copyOgTags;
    copyOgBtn.addEventListener("click", async () => {
      const esc = (v) => String(v || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      const safeOrigin = (DATA.afterOrigin && !DATA.afterOrigin.includes("localhost") && !DATA.afterOrigin.includes("127.0.0.1")) ? DATA.afterOrigin : "https://your-domain.com";
      const ogImg = sp.imageStatus === "ready" && sp.resolvedImage ? sp.resolvedImage : (safeOrigin + "/og-image.png");
      const ogUrl = sp.canonical || (safeOrigin + (route?.route || "/"));
      const ogTitle = sp.title || "Your Product Name";
      const ogDesc = sp.description || "Clear 1-sentence description for link previews.";
      const snippet = [
        '<meta name="description" content="' + esc(ogDesc) + '">',
        '<meta property="og:type" content="website">',
        '<meta property="og:url" content="' + esc(ogUrl) + '">',
        '<meta property="og:title" content="' + esc(ogTitle) + '">',
        '<meta property="og:description" content="' + esc(ogDesc) + '">',
        '<meta property="og:image" content="' + esc(ogImg) + '">',
        '<meta name="twitter:card" content="' + esc(sp.twitterCard || "summary_large_image") + '">',
        '<link rel="canonical" href="' + esc(ogUrl) + '">'
      ].join("\\n");
      const ok = await copySafe(snippet);
      copyOgBtn.textContent = ok ? t.copied : t.failed;
      setTimeout(() => { copyOgBtn.textContent = t.copyOgTags; }, 1600);
    });
    footRow.append(chips, copyOgBtn);
    details.append(tablist, panelMount, footRow);
    socialPanel.appendChild(details);
  } else if (socialPanel) {
    socialPanel.hidden = true;
    socialPanel.innerHTML = "";
  }

  const panel = document.getElementById("issuesPanel");
  const issues = surf?.issues || [];
  const promptText = lang === "ko" ? DATA.fixPromptKo : DATA.fixPromptEn;
  if (!issues.length && !annotations.length && !promptText) {
    panel.hidden = true;
    panel.innerHTML = "";
    return;
  }
  panel.hidden = false;
  panel.innerHTML = "";
  const t = COPY[lang];
  for (const ann of annotations) {
    const row = document.createElement("div");
    row.className = "issue-item " + (ann.severity || "major");
    row.dataset.annIndex = String(ann.index);
    const left = document.createElement("div");
    const pill = document.createElement("span");
    pill.className = "sev-pill " + (ann.severity || "major");
    pill.textContent = "#" + ann.index + " " + String(ann.severity || "major").toUpperCase();
    const strong = document.createElement("strong");
    strong.textContent = lang === "ko" ? ann.labelKo : ann.labelEn;
    left.append(pill, strong);
    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    pinBtn.textContent = t.copyPin;
    pinBtn.addEventListener("click", async () => {
      const single = (lang === "ko"
        ? "다음 UI 결함을 수정해 주세요: " + ann.labelKo + " (셀렉터: " + ann.selector + ", 경로: " + route.route + ")"
        : "Fix this verified UI defect: " + ann.labelEn + " (selector: " + ann.selector + ", route: " + route.route + ")");
      const ok = await copySafe(single);
      pinBtn.textContent = ok ? t.copied : t.failed;
      setTimeout(() => { pinBtn.textContent = t.copyPin; }, 1600);
    });
    row.append(left, pinBtn);
    panel.appendChild(row);
  }
  for (const item of issues) {
    const row = document.createElement("div");
    row.className = "issue-item";
    const strong = document.createElement("strong");
    strong.textContent = lang === "ko" ? item.titleKo : item.titleEn;
    const code = document.createElement("code");
    code.textContent = item.raw || "";
    row.append(strong, code);
    panel.appendChild(row);
  }
  if (promptText) {
    const t = COPY[lang];
    const row = document.createElement("div");
    row.className = "copy-row";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "copyFixPromptBtn";
    btn.className = "btn-accent";
    btn.textContent = t.copyFix;
    const tip = document.createElement("span");
    tip.className = "copy-tip";
    tip.setAttribute("role", "status");
    btn.addEventListener("click", async () => {
      const ok = await copySafe(promptText);
      tip.classList.toggle("failed", !ok);
      tip.textContent = ok ? t.copied : t.failed;
      tip.classList.add("visible");
      setTimeout(() => { tip.classList.remove("visible"); tip.textContent = ""; }, 2000);
    });
    row.append(btn, tip);
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = t.preview;
    const pre = document.createElement("pre");
    pre.className = "prompt-box";
    pre.textContent = promptText;
    details.append(summary, pre);
    panel.append(row, details);
  }
}
document.getElementById("langBtn").addEventListener("click", () => { lang = lang === "ko" ? "en" : "ko"; render(); });
render();
</script>
</body>
</html>
`;
}

async function runSiteAuditAttempt({
  afterUrl,
  beforeUrl = null,
  routes = null,
  discover = false,
  sitemap = false,
  maxRoutes = 5,
  minScore = null,
  baselineAudit = null,
  maxScoreDrop = null,
  sarif = false,
  receipt = false,
  webhookUrl = null,
  notifyOn = "fail",
  brand = null,
  client = null,
  repo = process.cwd(),
  outDir = null,
  mobile = true,
  viewports = null,
  fullPage = false,
  channelTolerance = 10,
  maxDiffRatio = null,
  ignoreAntialiasing = false,
  lang = "ko",
  timeoutMs = 20_000,
  waitMs = 250,
  freezeAnimations = false,
  checkKeyboard = false,
  probeSecurity = false,
  strictSecurityProbes = false,
  strictSlop = false,
  throttle = null,
  maskSelectors = [],
  clickSelectors = [],
  flowSteps = [],
  colorScheme = null,
  themes = null,
  explore = false,
  maxExploreStates = 4,
  extraHeaders = null,
  headers = null,
  cookies = [],
  storageState = null,
  launcher = null,
  browserPath = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const validAfterUrl = validateCheckUrl(afterUrl);
  const validBeforeUrl = beforeUrl ? validateCheckUrl(beforeUrl) : null;
  const afterOrigin = new URL(validAfterUrl).origin;
  const beforeOrigin = validBeforeUrl ? new URL(validBeforeUrl).origin : null;
  const resolvedMinScore = normalizeMinScore(minScore);
  const resolvedMaxScoreDrop = normalizeMaxScoreDrop(maxScoreDrop);
  const absRepo = resolve(repo);
  let resolvedBaselineAudit = null;
  if (baselineAudit) {
    resolvedBaselineAudit = typeof baselineAudit === "string"
      ? JSON.parse(await readFile(resolve(absRepo, baselineAudit), "utf8"))
      : baselineAudit;
  }
  const resolvedColorScheme = normalizeColorScheme(colorScheme);
  const resolvedThemes = normalizeThemes(themes, resolvedColorScheme);
  const resolvedMaskSelectors = normalizeMaskSelectors(maskSelectors);
  const resolvedClickSelectors = normalizeClickSelectors(clickSelectors);
  const resolvedFlowSteps = normalizeFlowSteps(flowSteps);
  const resolvedExtraHeaders = normalizeExtraHeaders(extraHeaders ?? headers);
  const resolvedCookies = normalizeCookies(cookies);
  const resolvedFreeze = Boolean(freezeAnimations);
  const resolvedCheckKeyboard = Boolean(checkKeyboard);
  const resolvedProbeSecurity = Boolean(probeSecurity);
  const resolvedStrictSecurityProbes = Boolean(strictSecurityProbes);
  const resolvedStrictSlop = Boolean(strictSlop);
  const resolvedThrottle = normalizeThrottlePreset(throttle);
  const securityProbeCache = new Map();
  const launchReadinessCache = new Map();
  const cleanBrand = String(brand ?? "").trim().slice(0, 40) || null;
  const cleanClient = String(client ?? "").trim().slice(0, 40) || null;
  const loadedStorageState = storageState ? await loadStorageState(storageState, { repo: absRepo }) : null;
  const absOut = outDir ? resolve(absRepo, String(outDir)) : join(absRepo, ".proofrun", "audit");
  const screensDir = join(absOut, "screens");
  await mkdir(screensDir, { recursive: true });

  const relOut = relative(absRepo, absOut).replaceAll("\\", "/");
  const insideRepo = relOut && !relOut.startsWith("..") && !relOut.startsWith("/");
  const ignorePrefix = insideRepo ? `${relOut.replace(/\/$/, "")}/` : ".proofrun/";
  const fp = await computeFingerprint(absRepo, { ignorePrefix });
  if (insideRepo) fp.ignorePrefix = ignorePrefix;

  const resolvedBrowser = await resolveBrowserLauncher({ launcher, browserPath });
  const chromium = await resolvedBrowser.launcher();
  const browser = await chromium.launch({ headless: true });

  const initialRoutes = routes ? normalizeRoutes(routes) : [new URL(validAfterUrl).pathname || "/"];
  const routeList = [...initialRoutes];
  const baseTargets = normalizeViewportSurfaces(viewports, { mobile });
  const multiTheme = resolvedThemes.length > 1;
  const targets = [];
  for (const theme of resolvedThemes) {
    for (const s of baseTargets) {
      if (multiTheme && theme) {
        const themeKo = theme === "dark" ? "다크" : "라이트";
        const themeEn = theme === "dark" ? "Dark" : "Light";
        targets.push({
          ...s,
          id: `${s.id}-${theme}`,
          labelKo: `${s.labelKo} (${themeKo})`,
          labelEn: `${s.labelEn} (${themeEn})`,
          colorScheme: theme
        });
      } else {
        targets.push({ ...s, colorScheme: theme });
      }
    }
  }
  const routeResults = [];

  const routeCap = Math.max(1, Math.min(20, Number(maxRoutes) || 5));
  let sitemapDiscovery = null;

  try {
    if (sitemap) {
      sitemapDiscovery = await discoverSitemapRoutes(validAfterUrl, {
        sitemapUrl: typeof sitemap === "string" ? sitemap : null,
        maxRoutes: routeCap,
        timeoutMs,
        extraHeaders: resolvedExtraHeaders,
        fetchImpl
      });
      for (const r of sitemapDiscovery.routes) {
        if (routeList.length >= routeCap) break;
        if (!routeList.includes(r)) routeList.push(r);
      }
    }
    if (discover) {
      const found = await discoverSameOriginRoutes(browser, validAfterUrl, {
        maxRoutes: routeCap,
        timeoutMs,
        extraHeaders: resolvedExtraHeaders,
        cookies: resolvedCookies,
        storageState: loadedStorageState
      });
      for (const r of found) {
        if (routeList.length >= routeCap) break;
        if (!routeList.includes(r)) routeList.push(r);
      }
    }

    for (let idx = 0; idx < routeList.length; idx += 1) {
      const routePath = routeList[idx];
      const slug = slugRoute(routePath, idx);
      const targetAfterUrl = joinOriginRoute(validAfterUrl, routePath);
      const targetBeforeUrl = validBeforeUrl ? joinOriginRoute(validBeforeUrl, routePath) : null;
      const surfaces = [];
      let routeExploreTargets = [];
      let exploreBlockedCount = 0;
      if (explore) {
        const discovered = await discoverSafeExploreTargets(browser, targetAfterUrl, {
          maxStates: maxExploreStates,
          timeoutMs,
          extraHeaders: resolvedExtraHeaders,
          cookies: resolvedCookies,
          storageState: loadedStorageState,
          throttle: resolvedThrottle
        });
        routeExploreTargets = discovered.targets;
        exploreBlockedCount = discovered.blockedCount;
      }

      const routeSurfaces = [...targets];
      if (routeExploreTargets.length > 0) {
        const baseSurf = targets[0];
        routeExploreTargets.forEach((et, etIdx) => {
          routeSurfaces.push({
            ...baseSurf,
            id: `${baseSurf.id}-explore-${etIdx + 1}`,
            labelKo: `${baseSurf.labelKo} · 탐색: ${et.label}`,
            labelEn: `${baseSurf.labelEn} · Explore: ${et.label}`,
            extraClickSelectors: [et.selector],
            exploreCategory: et.category
          });
        });
      }

      for (const s of routeSurfaces) {
        const surfaceClickSelectors = Array.isArray(s.extraClickSelectors)
          ? [...resolvedClickSelectors, ...s.extraClickSelectors]
          : resolvedClickSelectors;
        const surfaceColorScheme = s.colorScheme ?? resolvedColorScheme;
        let beforeBytes = null;
        let beforeMeta = null;
        if (targetBeforeUrl) {
          const bRel = `screens/${slug}-${s.id}-before.png`;
          const capB = await capturePageSurface(browser, {
            ...s,
            url: targetBeforeUrl,
            screenshotPath: join(absOut, bRel),
            fullPage,
            timeoutMs,
            waitMs,
            freezeAnimations: resolvedFreeze,
          checkKeyboard: resolvedCheckKeyboard,
            maskSelectors: resolvedMaskSelectors,
            clickSelectors: surfaceClickSelectors,
            flowSteps: resolvedFlowSteps,
            colorScheme: surfaceColorScheme,
            extraHeaders: resolvedExtraHeaders,
            cookies: resolvedCookies,
            throttle: resolvedThrottle
          });
          beforeBytes = capB.pngBytes;
          beforeMeta = {
            url: capB.url,
            status: capB.status,
            screenshot: bRel,
            screenshotSha256: capB.screenshotSha256
          };
        }

        const aRel = `screens/${slug}-${s.id}-after.png`;
        const capA = await capturePageSurface(browser, {
          ...s,
          url: targetAfterUrl,
          screenshotPath: join(absOut, aRel),
          fullPage,
          timeoutMs,
          waitMs,
          freezeAnimations: resolvedFreeze,
          checkKeyboard: resolvedCheckKeyboard,
          probeSecurity: resolvedProbeSecurity,
          strictSecurityProbes: resolvedStrictSecurityProbes,
          securityProbeCache,
          launchReadinessCache,
          fetchImpl,
          maskSelectors: resolvedMaskSelectors,
          clickSelectors: surfaceClickSelectors,
          flowSteps: resolvedFlowSteps,
          colorScheme: surfaceColorScheme,
          extraHeaders: resolvedExtraHeaders,
          cookies: resolvedCookies,
          storageState: loadedStorageState,
          throttle: resolvedThrottle
        });

        let diffPixels = 0;
        let aaPixels = 0;
        let totalPixels = capA.pixelCheck.width * capA.pixelCheck.height;
        let diffRatio = 0;
        let diffPercent = 0;
        let diffBounds = null;
        let diffRegions = [];
        let regionSummary = { top: 0, middle: 0, bottom: 0 };
        let sameDimensions = true;
        let diffRel = null;
        let diffSrc = null;

        if (beforeBytes) {
          const heatmap = renderDiffHeatmapPng(beforeBytes, capA.pngBytes, {
            channelTolerance,
            maxDiffRatio: maxDiffRatio ?? 1,
            ignoreAntialiasing: Boolean(ignoreAntialiasing)
          });
          diffRel = `screens/${slug}-${s.id}-diff.png`;
          await writeFile(join(absOut, diffRel), heatmap.pngBuffer);
          diffPixels = heatmap.diffPixels;
          aaPixels = heatmap.aaPixels;
          totalPixels = heatmap.totalPixels;
          diffRatio = heatmap.diffRatio;
          diffPercent = heatmap.diffPercent;
          diffBounds = heatmap.diffBounds;
          diffRegions = heatmap.diffRegions;
          regionSummary = heatmap.regionSummary;
          sameDimensions = heatmap.sameDimensions;
          diffSrc = `data:image/png;base64,${heatmap.pngBuffer.toString("base64")}`;
        }

        const issues = collectSurfaceIssues(capA, { strictSlop: resolvedStrictSlop });
        if (beforeBytes && maxDiffRatio !== null && diffRatio > maxDiffRatio) {
          issues.push({
            kind: "diff-threshold",
            titleKo: `픽셀 변화 한도 초과 ${diffPercent}%`,
            titleEn: `Pixel diff exceeded ${diffPercent}%`,
            raw: `diffRatio=${diffRatio} > maxDiffRatio=${maxDiffRatio}`
          });
        }

        const annotations = collectDefectAnnotations(capA.domAudit);
        let annotatedRel = null;
        let annotatedSrc = null;
        if (annotations.length > 0 && capA.pngBytes) {
          const rendered = renderAnnotatedDefectPng(capA.pngBytes, annotations, { viewport: s.viewport });
          annotatedRel = `screens/${slug}-${s.id}-annotated.png`;
          await writeFile(join(absOut, annotatedRel), rendered.pngBuffer);
          annotatedSrc = `data:image/png;base64,${rendered.pngBuffer.toString("base64")}`;
        }

        surfaces.push({
          id: s.id,
          labelKo: s.labelKo,
          labelEn: s.labelEn,
          viewport: s.viewport,
          ok: issues.length === 0,
          diffPixels,
          aaPixels,
          totalPixels,
          diffRatio,
          diffPercent,
          diffBounds,
          diffRegions,
          regionSummary,
          sameDimensions,
          afterBlank: capA.pixelCheck.isBlank,
          overflowPx: capA.overflowPx,
          brokenImages: capA.brokenImages,
          cls: capA.cls ?? 0,
          domAudit: capA.domAudit,
          httpStatus: capA.httpStatus,
          consoleErrors: capA.consoleErrors,
          networkFailures: capA.networkFailures,
          issues,
          annotations,
          before: beforeMeta,
          after: {
            url: capA.url,
            title: capA.title,
            status: capA.status,
            error: capA.error,
            screenshot: aRel,
            screenshotSha256: capA.screenshotSha256,
            pixelCheck: capA.pixelCheck,
            durationMs: capA.durationMs
          },
          diffScreenshot: diffRel,
          annotatedScreenshot: annotatedRel,
          _inline: {
            afterSrc: `data:image/png;base64,${capA.pngBytes.toString("base64")}`,
            diffSrc,
            annotatedSrc
          }
        });
      }

      const routeOk = surfaces.every((s) => s.ok);
      routeResults.push({
        route: routePath,
        afterUrl: targetAfterUrl,
        beforeUrl: targetBeforeUrl,
        verdict: routeOk ? "PASS" : "FAIL",
        ...(explore ? {
          exploreSummary: {
            enabled: true,
            discoveredCount: routeExploreTargets.length,
            blockedCount: exploreBlockedCount,
            states: routeExploreTargets
          }
        } : {}),
        surfaces
      });
    }
  } finally {
    await browser.close();
  }

  const health = computeHealthScore(routeResults);
  const cleanRoutes = routeResults.map((r) => ({
    ...r,
    healthScore: computeHealthScore([r]).score,
    surfaces: r.surfaces.map(({ _inline, ...rest }) => rest)
  }));

  let scoreComparison = null;
  if (resolvedBaselineAudit) {
    const delta = computeAuditScoreDelta(cleanRoutes, resolvedBaselineAudit);
    const deltaByRoute = new Map(delta.routeDeltas.map((d) => [d.route, d]));
    for (const r of cleanRoutes) {
      const entry = deltaByRoute.get(r.route);
      if (entry) {
        r.previousHealthScore = entry.previousScore;
        r.scoreDelta = entry.delta;
      }
    }
    const dropPassed = resolvedMaxScoreDrop !== null ? delta.maxDropObserved <= resolvedMaxScoreDrop : true;
    scoreComparison = {
      baselineScore: delta.baselineScore,
      currentScore: delta.currentScore,
      overallDelta: delta.overallDelta,
      maxDropObserved: delta.maxDropObserved,
      ...(resolvedMaxScoreDrop !== null ? { maxScoreDrop: resolvedMaxScoreDrop, gatePassed: dropPassed } : {})
    };
  }

  const minScoreOk = resolvedMinScore !== null ? health.score >= resolvedMinScore : null;
  const dropGateOk = scoreComparison && typeof scoreComparison.gatePassed === "boolean"
    ? scoreComparison.gatePassed
    : null;
  let verdict;
  if (minScoreOk === false || dropGateOk === false) {
    verdict = "FAIL";
  } else if (minScoreOk === true || dropGateOk === true) {
    verdict = "PASS";
  } else {
    verdict = routeResults.every((r) => r.verdict === "PASS") ? "PASS" : "FAIL";
  }

  const allFocusScores = cleanRoutes
    .flatMap((r) => r.surfaces ?? [])
    .map((s) => s.domAudit?.focusScore)
    .filter((v) => typeof v === "number" && Number.isFinite(v));
  const focusScore = allFocusScores.length > 0 ? Math.min(...allFocusScores) : 100;
  const slopCount = cleanRoutes
    .flatMap((r) => r.surfaces ?? [])
    .reduce((sum, s) => sum + Number(s.domAudit?.slopCount ?? s.domAudit?.slopFindings?.length ?? 0), 0);

  const draft = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-site-audit",
    verdict,
    status: verdict === "PASS" ? "PASSED" : "FAILED",
    healthScore: health.score,
    grade: health.grade,
    focusScore,
    slopCount,
    totalIssues: health.totalIssues,
    ...(resolvedMinScore !== null ? { minScore: resolvedMinScore, gatePassed: health.score >= resolvedMinScore } : {}),
    ...(scoreComparison ? { scoreComparison } : {}),
    ...(cleanBrand || cleanClient ? {
      branding: {
        ...(cleanBrand ? { brand: cleanBrand } : {}),
        ...(cleanClient ? { client: cleanClient } : {})
      }
    } : {}),
    ...(sitemapDiscovery ? {
      sitemapDiscovery: {
        attempted: sitemapDiscovery.attempted,
        ok: sitemapDiscovery.ok,
        status: sitemapDiscovery.status,
        url: sitemapDiscovery.url,
        foundCount: sitemapDiscovery.foundCount
      }
    } : {}),
    beforeOrigin,
    afterOrigin,
    mode: beforeOrigin ? "site-compare" : "site-audit",
    capturedAt: new Date().toISOString(),
    fingerprint: fp,
    runtime: { adapter: resolvedBrowser.engine, browser: resolvedBrowser.browserName },
    captureOptions: {
      freezeAnimations: resolvedFreeze,
      maskSelectors: resolvedMaskSelectors,
      colorScheme: resolvedColorScheme,
      ...(resolvedThrottle !== "none" ? { throttle: resolvedThrottle } : {}),
      ...(resolvedClickSelectors.length > 0 ? { clickSelectors: resolvedClickSelectors } : {}),
      ...(resolvedFlowSteps.length > 0 ? { flowSteps: resolvedFlowSteps } : {}),
      ...(Object.keys(resolvedExtraHeaders).length > 0 ? { extraHeaderNames: Object.keys(resolvedExtraHeaders) } : {}),
      ...(resolvedCookies.length > 0 ? { cookieNames: resolvedCookies.map((c) => c.name) } : {})
    },
    routes: cleanRoutes
  };

  const hasIssues = verdict === "FAIL" || health.totalIssues > 0;
  const fixPromptKo = buildMasterAuditFixPrompt(draft, { lang: "ko" }).prompt;
  const fixPromptEn = buildMasterAuditFixPrompt(draft, { lang: "en" }).prompt;
  const manifestBody = {
    ...draft,
    fixPrompt: hasIssues ? { ko: fixPromptKo, en: fixPromptEn } : null
  };
  const manifest = { ...manifestBody, artifactSha256: sha(json(manifestBody)) };

  const prMarkdownKo = buildAuditPrMarkdown(manifest, { lang: "ko" });
  const prMarkdownEn = buildAuditPrMarkdown(manifest, { lang: "en" });
  const scorecardHtml = renderAuditScorecardHtml({
    verdict,
    healthScore: health.score,
    grade: health.grade,
    brand: cleanBrand,
    client: cleanClient,
    afterOrigin,
    beforeOrigin,
    fixPromptKo: hasIssues ? fixPromptKo : null,
    fixPromptEn: hasIssues ? fixPromptEn : null,
    routes: routeResults.map((r) => ({
      route: r.route,
      verdict: r.verdict,
      surfaces: r.surfaces.map((s) => ({
        id: s.id,
        labelKo: s.labelKo,
        labelEn: s.labelEn,
        viewport: s.viewport,
        ok: s.ok,
        issues: s.issues,
        annotations: s.annotations ?? [],
        socialPreview: s.domAudit?.socialPreview ?? null,
        launchReadiness: s.domAudit?.launchReadiness ?? null,
        afterSrc: s._inline.afterSrc,
        diffSrc: s._inline.diffSrc,
        annotatedSrc: s._inline.annotatedSrc ?? null
      }))
    }))
  }, { defaultLang: lang });

  const auditPath = join(absOut, "audit.json");
  const scorecardPath = join(absOut, "scorecard.html");
  const prPath = join(absOut, "pr-comment.md");
  const badgePath = join(absOut, "badge.svg");
  const cardPath = join(absOut, "qa-card.svg");
  const sarifPath = sarif ? join(absOut, "results.sarif") : null;
  const receiptPath = receipt ? join(absOut, "signoff.json") : null;
  const writes = [
    writeFile(auditPath, json(manifest), "utf8"),
    writeFile(scorecardPath, scorecardHtml, "utf8"),
    writeFile(prPath, lang === "en" ? prMarkdownEn : prMarkdownKo, "utf8"),
    writeFile(badgePath, renderProofBadgeSvg(manifest), "utf8"),
    writeFile(cardPath, renderShareableQaCardSvg(manifest, { lang, brand: cleanBrand, client: cleanClient }), "utf8")
  ];
  if (sarifPath) {
    writes.push(writeFile(sarifPath, json(buildSarifReport(manifest)), "utf8"));
  }
  let receiptDigest = null;
  let signoffHtmlPath = null;
  if (receiptPath) {
    const signedReceipt = buildSignOffReceipt({ ...manifest, runId: manifest.fingerprint?.gitHead || null });
    receiptDigest = signedReceipt.integrity?.digest ?? null;
    signoffHtmlPath = join(absOut, "signoff.html");
    writes.push(
      writeFile(receiptPath, json(signedReceipt), "utf8"),
      writeFile(signoffHtmlPath, renderSignOffCertificateHtml(signedReceipt, { lang }), "utf8")
    );
  }
  await Promise.all(writes);

  let notification = null;
  if (webhookUrl) {
    try {
      notification = await sendWebhookNotification(manifest, {
        webhookUrl,
        notifyOn,
        lang,
        receiptDigest,
        fetchImpl
      });
    } catch (err) {
      notification = { sent: false, skipped: false, error: err?.message ?? String(err) };
    }
  }

  return {
    verdict,
    healthScore: health.score,
    grade: health.grade,
    manifest,
    auditPath,
    scorecardPath,
    prPath,
    badgePath,
    cardPath,
    ...(sarifPath ? { sarifPath } : {}),
    ...(receiptPath ? { receiptPath } : {}),
    ...(signoffHtmlPath ? { signoffHtmlPath } : {}),
    ...(notification ? { notification } : {}),
    prMarkdownKo,
    prMarkdownEn
  };
}

export async function runSiteAudit(options = {}) {
  const effectiveRetries = Math.max(0, Math.min(5, Math.floor(Number(options.retries ?? 0) || 0)));
  const effectiveDelayMs = Math.max(0, Number(options.retryDelayMs ?? 250) || 0);
  const webhookUrl = options.webhookUrl ?? null;
  const notifyOn = options.notifyOn ?? "fail";
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const lang = options.lang ?? "ko";
  const repo = options.repo ?? process.cwd();
  const baselineTag = options.baselineTag ?? null;
  const publishBaseline = Boolean(options.publishBaseline);
  const runGh = options.runGh ?? null;

  let resolvedBaselineAudit = options.baselineAudit ?? null;
  if (!resolvedBaselineAudit && baselineTag) {
    const dl = await downloadBaselineAuditFromRelease({
      repo,
      tag: baselineTag,
      runGh
    });
    if (dl.found) {
      resolvedBaselineAudit = dl.manifest;
    }
  }

  let result = null;
  let lastError = null;
  let attempts = 0;
  for (let attempt = 1; attempt <= 1 + effectiveRetries; attempt += 1) {
    attempts = attempt;
    try {
      result = await runSiteAuditAttempt({
        ...options,
        baselineAudit: resolvedBaselineAudit,
        webhookUrl: null,
        notifyOn: "never"
      });
      lastError = null;
      if (result.verdict === "PASS") break;
    } catch (err) {
      lastError = err;
    }
    if (attempt <= effectiveRetries && effectiveDelayMs > 0) {
      await new Promise((r) => setTimeout(r, effectiveDelayMs));
    }
  }
  if (!result) throw lastError;

  const flakyRecovered = attempts > 1 && result.verdict === "PASS";
  if (attempts > 1) {
    result.manifest = {
      ...result.manifest,
      attempts,
      flakyRecovered
    };
    await writeFile(result.auditPath, json(result.manifest), "utf8");
  }

  let baselinePublished = null;
  if (publishBaseline && result.verdict === "PASS") {
    baselinePublished = await publishBaselineAuditToRelease({
      manifest: result.manifest,
      auditPath: result.auditPath,
      repo,
      tag: baselineTag || "proofrun-baseline",
      runGh
    });
  }

  let notification = null;
  if (webhookUrl) {
    try {
      notification = await sendWebhookNotification(result.manifest, {
        webhookUrl,
        notifyOn,
        lang,
        fetchImpl
      });
    } catch (err) {
      notification = { sent: false, skipped: false, error: err?.message ?? String(err) };
    }
  }

  return {
    ...result,
    attempts,
    flakyRecovered,
    ...(baselinePublished ? { baselinePublished } : {}),
    ...(notification ? { notification } : {})
  };
}
