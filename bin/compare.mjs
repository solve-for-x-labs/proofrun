import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { collectDefectAnnotations, renderAnnotatedDefectPng } from "./annotate.mjs";
import { normalizeThrottlePreset, resolveBrowserLauncher } from "./cdp.mjs";
import { validateCheckUrl } from "./check.mjs";
import { renderCompareHtml } from "./compare-html.mjs";
import { buildFixPrompt } from "./fix-prompt.mjs";
import { analyzePngPixels, renderDiffHeatmapPng } from "./png-pixel.mjs";
import { computeFingerprint } from "./record.mjs";
import { detectSupabaseClientConfig, runActiveSecurityProbes } from "./security-probes.mjs";
import { classifyInsecureCookies, classifySecurityHeaders, isAuthCookieName } from "./security-headers.mjs";
import { inspectLaunchReadiness } from "./launch-readiness.mjs";
import { classifySlopFindings } from "./slop-audit.mjs";

const exec = promisify(execFile);
const sha = (value) => createHash("sha256").update(value).digest("hex");
const json = (value) => JSON.stringify(value, null, 2) + "\n";

export const DEFAULT_SURFACES = [
  { id: "desktop", labelKo: "데스크톱", labelEn: "Desktop", viewport: { width: 1280, height: 800 } },
  { id: "mobile", labelKo: "모바일", labelEn: "Mobile", viewport: { width: 390, height: 844 } }
];

const MAX_VIEWPORTS = 8;

export function normalizeViewportSurfaces(viewports, { mobile = true } = {}) {
  if (viewports === undefined || viewports === null || viewports === "") {
    return mobile ? DEFAULT_SURFACES : [DEFAULT_SURFACES[0]];
  }
  const rawItems = Array.isArray(viewports)
    ? viewports
    : (typeof viewports === "string" ? viewports.split(",").map((v) => v.trim()).filter(Boolean) : null);
  if (!rawItems) {
    throw new Error("Invalid viewports: expected comma-separated string or array.");
  }
  if (rawItems.length === 0) {
    return mobile ? DEFAULT_SURFACES : [DEFAULT_SURFACES[0]];
  }
  if (rawItems.length > MAX_VIEWPORTS) {
    throw new Error(`Too many viewports (max ${MAX_VIEWPORTS}).`);
  }

  const seenIds = new Set();
  const surfaces = [];
  for (const item of rawItems) {
    let rawId = "";
    let width;
    let height;
    if (typeof item === "string") {
      const m = /^(?:([a-zA-Z0-9_-]+):)?(\d+)[x×](\d+)$/i.exec(item.trim());
      if (!m) {
        throw new Error(`Invalid viewport "${item}". Expected "<WxH>" or "<name>:<WxH>" (e.g. "tablet:768x1024").`);
      }
      width = Number(m[2]);
      height = Number(m[3]);
      rawId = (m[1] || `${width}x${height}`).toLowerCase();
    } else if (item && typeof item === "object") {
      const vp = item.viewport && typeof item.viewport === "object" ? item.viewport : item;
      width = Number(vp.width);
      height = Number(vp.height);
      rawId = String(item.id || `${width}x${height}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
    } else {
      throw new Error("Invalid viewport entry.");
    }
    if (!Number.isInteger(width) || width < 240 || width > 3840) {
      throw new Error(`Invalid viewport width ${width}: must be an integer between 240 and 3840.`);
    }
    if (!Number.isInteger(height) || height < 240 || height > 4320) {
      throw new Error(`Invalid viewport height ${height}: must be an integer between 240 and 4320.`);
    }
    let id = rawId || `${width}x${height}`;
    if (seenIds.has(id)) {
      let n = 2;
      while (seenIds.has(`${id}-${n}`)) n += 1;
      id = `${id}-${n}`;
    }
    seenIds.add(id);
    surfaces.push({
      id,
      labelKo: `${id} (${width}×${height})`,
      labelEn: `${id} (${width}x${height})`,
      viewport: { width, height }
    });
  }
  return surfaces;
}

export const CLS_THRESHOLD = 0.1;
export const LCP_THRESHOLD_MS = 2500;
export const TTFB_THRESHOLD_MS = 800;
export const HEAVY_ASSET_BYTES = 500_000;

const HYDRATION_MISMATCH_RE =
  /hydration failed|didn['’]?t match the (?:server|client)|text content (?:did|does) not match|there was an error while hydrating|hydration completed but contains mismatches|hydration node mismatch|hydration mismatch|react error #(?:418|423|425)\b|minified react error #(?:418|423|425)\b/i;

export function isHydrationMismatchMessage(text) {
  return HYDRATION_MISMATCH_RE.test(String(text ?? ""));
}

const MIXED_CONTENT_RE = /mixed content|blocked:mixed-content|requested an insecure/i;
const CSP_VIOLATION_RE =
  /content security policy|content-security-policy|violates the following (?:content security policy|csp)|refused to (?:load|execute|apply|connect|frame|create).*security policy/i;

export function isMixedContentConsoleMessage(text) {
  return MIXED_CONTENT_RE.test(String(text ?? ""));
}

export function isCspViolationMessage(text) {
  return CSP_VIOLATION_RE.test(String(text ?? ""));
}

const THIRD_PARTY_TRACKER_HOST_RE =
  /(?:^|\.)(google-analytics\.com|googletagmanager\.com|doubleclick\.net|googlesyndication\.com|analytics\.google\.com|segment\.io|segment\.com|mixpanel\.com|posthog\.com|plausible\.io|hotjar\.com|clarity\.ms|sentry\.io|connect\.facebook\.net|analytics\.tiktok\.com)$/i;

export function isBenignNetworkNoise({ pageUrl = "", requestUrl = "", errorText = "" } = {}) {
  const err = String(errorText ?? "");
  if (/ERR_BLOCKED_BY_CLIENT/i.test(err)) return true;
  if (!/ERR_ABORTED/i.test(err)) return false;
  try {
    const req = new URL(String(requestUrl || ""));
    const page = pageUrl ? new URL(String(pageUrl)) : null;
    if (page && req.origin === page.origin) return false;
    return THIRD_PARTY_TRACKER_HOST_RE.test(req.hostname);
  } catch {
    return false;
  }
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|avif|bmp|ico)(?:[?#]|$)/i;
const SCRIPT_EXT_RE = /\.(?:m?js|cjs)(?:[?#]|$)/i;

export function classifyHeavyAssets(entries, { thresholdBytes = HEAVY_ASSET_BYTES } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  const limit = Number.isFinite(Number(thresholdBytes)) && Number(thresholdBytes) > 0
    ? Number(thresholdBytes)
    : HEAVY_ASSET_BYTES;
  const out = [];
  const seen = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const rawUrl = String(entry.name ?? "").trim();
    if (!rawUrl || seen.has(rawUrl)) continue;
    const initiator = String(entry.initiatorType ?? "").toLowerCase();
    let resourceType = null;
    if (initiator === "img" || initiator === "image" || IMAGE_EXT_RE.test(rawUrl)) {
      resourceType = "image";
    } else if (initiator === "script" || SCRIPT_EXT_RE.test(rawUrl)) {
      resourceType = "script";
    }
    if (!resourceType) continue;
    const transfer = Number(entry.transferSize ?? 0);
    const decoded = Number(entry.decodedBodySize ?? entry.encodedBodySize ?? 0);
    const basis = Number.isFinite(transfer) && transfer > 0 ? "transfer" : "decoded";
    const bytes = Math.round(basis === "transfer" ? transfer : (Number.isFinite(decoded) ? decoded : 0));
    if (bytes <= limit) continue;
    seen.add(rawUrl);
    out.push({
      url: rawUrl.slice(0, 240),
      resourceType,
      bytes,
      thresholdBytes: limit,
      basis
    });
  }
  out.sort((a, b) => b.bytes - a.bytes);
  return out.slice(0, 10);
}

export function classifyMixedContent({ pageUrl = "", resourceUrls = [], domSubresourceUrls = [] } = {}) {
  if (!String(pageUrl ?? "").trim().toLowerCase().startsWith("https://")) return [];
  const out = [];
  const seen = new Set();
  const add = (rawUrl, source) => {
    if (out.length >= 10) return;
    const trimmed = String(rawUrl ?? "").trim();
    if (!trimmed || !/^http:\/\//i.test(trimmed)) return;
    if (seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push({ url: trimmed.slice(0, 240), source });
  };
  for (const u of Array.isArray(resourceUrls) ? resourceUrls : []) add(u, "resource");
  for (const u of Array.isArray(domSubresourceUrls) ? domSubresourceUrls : []) add(u, "dom");
  return out;
}

const DEAD_LINK_JS_RE = /^javascript\s*:\s*(?:void\s*\(\s*0?\s*\)|;|false|null|undefined|return\s+false|\s)*;?$/i;

export function classifyDeadLinkHref(rawHref) {
  if (rawHref === null || rawHref === undefined) return null;
  const trimmed = String(rawHref).trim();
  if (trimmed === "") return "empty-href";
  if (trimmed === "#") return "hash-placeholder";
  if (DEAD_LINK_JS_RE.test(trimmed)) return "javascript-void";
  return null;
}

const DEFAULT_FAVICON_RE = /(?:^|\/)(?:vite|react|next)\.svg(?:[?#]|$)/i;

export function isLocalhostUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl ?? ""));
    const host = parsed.hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host === "[::1]" ||
      host.endsWith(".local")
    );
  } catch {
    return false;
  }
}

export function classifyLaunchMeta({
  pageUrl = "",
  ogImage = null,
  hasOgImageMeta = false,
  description = null,
  hasDescriptionMeta = false,
  faviconHref = null,
  hasFaviconLink = false,
  strict = false
} = {}) {
  const issues = [];
  const checkMissing = Boolean(strict) || (Boolean(pageUrl) && !isLocalhostUrl(pageUrl));

  const trimmedOg = String(ogImage ?? "").trim();
  if (hasOgImageMeta && trimmedOg) {
    if (!/^https?:\/\//i.test(trimmedOg)) {
      issues.push({
        check: "og:image",
        selector: 'meta[property="og:image"]',
        value: trimmedOg.slice(0, 200),
        reason: "relative-og-image"
      });
    } else if (isLocalhostUrl(trimmedOg)) {
      issues.push({
        check: "og:image",
        selector: 'meta[property="og:image"]',
        value: trimmedOg.slice(0, 200),
        reason: "localhost-og-image"
      });
    }
  } else if (hasOgImageMeta && !trimmedOg) {
    issues.push({
      check: "og:image",
      selector: 'meta[property="og:image"]',
      value: "",
      reason: "relative-og-image"
    });
  } else if (checkMissing) {
    issues.push({
      check: "og:image",
      selector: 'meta[property="og:image"]',
      value: "",
      reason: "missing-og-image"
    });
  }

  const trimmedDesc = String(description ?? "").trim();
  if (hasDescriptionMeta && !trimmedDesc) {
    issues.push({
      check: "description",
      selector: 'meta[name="description"]',
      value: "",
      reason: "empty-description"
    });
  } else if (!hasDescriptionMeta && checkMissing) {
    issues.push({
      check: "description",
      selector: 'meta[name="description"]',
      value: "",
      reason: "missing-description"
    });
  }

  const trimmedFav = String(faviconHref ?? "").trim();
  if (hasFaviconLink && trimmedFav) {
    if (DEFAULT_FAVICON_RE.test(trimmedFav)) {
      issues.push({
        check: "favicon",
        selector: 'link[rel*="icon"]',
        value: trimmedFav.slice(0, 200),
        reason: "default-favicon"
      });
    }
  } else if (checkMissing) {
    issues.push({
      check: "favicon",
      selector: 'link[rel*="icon"]',
      value: "",
      reason: "missing-favicon"
    });
  }

  return issues;
}

const UNSAFE_PREVIEW_SCHEME_RE = /^(?:javascript|data|vbscript|file):/i;

function cleanPreviewText(value, maxLen) {
  const s = String(value ?? "").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, maxLen) : "";
}

export function buildSocialPreview({
  pageUrl = "",
  docTitle = null,
  ogTitle = null,
  twitterTitle = null,
  description = null,
  ogDescription = null,
  twitterDescription = null,
  ogImage = null,
  twitterImage = null,
  twitterCard = null,
  ogSiteName = null,
  canonicalHref = null
} = {}) {
  let host = "";
  try {
    if (pageUrl) host = new URL(pageUrl).host;
  } catch {}

  const title = cleanPreviewText(ogTitle, 160)
    || cleanPreviewText(twitterTitle, 160)
    || cleanPreviewText(docTitle, 160);
  const resolvedDesc = cleanPreviewText(ogDescription, 240)
    || cleanPreviewText(twitterDescription, 240)
    || cleanPreviewText(description, 240);
  const rawImageCandidate = cleanPreviewText(ogImage, 300) || cleanPreviewText(twitterImage, 300);

  let image = null;
  let resolvedImage = null;
  let imageStatus = "missing";

  if (rawImageCandidate && !UNSAFE_PREVIEW_SCHEME_RE.test(rawImageCandidate)) {
    image = rawImageCandidate;
    if (/^https?:\/\//i.test(rawImageCandidate)) {
      try {
        const parsed = new URL(rawImageCandidate);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          if (isLocalhostUrl(parsed.href)) {
            imageStatus = "localhost";
            resolvedImage = null;
          } else {
            imageStatus = "ready";
            resolvedImage = parsed.href;
          }
        }
      } catch {
        imageStatus = "relative";
      }
    } else {
      imageStatus = "relative";
    }
  }

  const cardVal = cleanPreviewText(twitterCard, 40).toLowerCase() || null;
  const siteName = cleanPreviewText(ogSiteName, 80) || null;
  const rawCanonical = cleanPreviewText(canonicalHref, 300);
  const canonical = rawCanonical && !UNSAFE_PREVIEW_SCHEME_RE.test(rawCanonical) ? rawCanonical : null;

  return {
    title,
    description: resolvedDesc,
    image,
    resolvedImage,
    twitterCard: cardVal,
    siteName,
    canonical,
    host,
    imageStatus,
    ready: Boolean(title && resolvedDesc && imageStatus === "ready")
  };
}

function escapeMetaAttr(val) {
  return String(val ?? "").replace(/[&<>"]/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;"
  })[ch]);
}

export function buildOgFixMetaTags(socialPreview = {}, { pageUrl = "" } = {}) {
  const sp = socialPreview && typeof socialPreview === "object" ? socialPreview : {};
  let origin = "";
  let canonicalUrl = sp.canonical || "";
  try {
    if (pageUrl) {
      const parsed = new URL(pageUrl);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        origin = parsed.origin;
        if (!canonicalUrl) canonicalUrl = parsed.href;
      }
    }
  } catch {}
  const host = sp.host || (origin ? new URL(origin).host : "your-domain.com");
  const safeOrigin = origin && !isLocalhostUrl(origin) ? origin : `https://${host && !isLocalhostUrl(`https://${host}`) ? host : "your-domain.com"}`;
  const title = sp.title || "Your Product Name — Concise Value Proposition";
  const description = sp.description || "Clear 1-sentence summary of what your app does for visitors.";
  const imageUrl = sp.imageStatus === "ready" && sp.resolvedImage
    ? sp.resolvedImage
    : `${safeOrigin}/og-image.png`;
  const finalCanonical = canonicalUrl && /^https?:\/\//i.test(canonicalUrl) && !isLocalhostUrl(canonicalUrl)
    ? canonicalUrl
    : `${safeOrigin}/`;
  const twitterCard = sp.twitterCard || "summary_large_image";

  return [
    `<meta name="description" content="${escapeMetaAttr(description)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:url" content="${escapeMetaAttr(finalCanonical)}">`,
    `<meta property="og:title" content="${escapeMetaAttr(title)}">`,
    `<meta property="og:description" content="${escapeMetaAttr(description)}">`,
    `<meta property="og:image" content="${escapeMetaAttr(imageUrl)}">`,
    `<meta name="twitter:card" content="${escapeMetaAttr(twitterCard)}">`,
    `<meta name="twitter:title" content="${escapeMetaAttr(title)}">`,
    `<meta name="twitter:description" content="${escapeMetaAttr(description)}">`,
    `<meta name="twitter:image" content="${escapeMetaAttr(imageUrl)}">`,
    `<link rel="canonical" href="${escapeMetaAttr(finalCanonical)}">`
  ].join("\n");
}

export function classifySeoStructure({
  pageUrl = "",
  robotsContent = null,
  hasCanonicalLink = false,
  canonicalHref = null,
  htmlLang = null,
  visibleH1Count = null,
  headingJump = null,
  hasMainLandmark = null,
  mainLandmarkCount = null,
  strict = false
} = {}) {
  const issues = [];
  const checkMissing = Boolean(strict) || (Boolean(pageUrl) && !isLocalhostUrl(pageUrl));

  const trimmedRobots = String(robotsContent ?? "").trim();
  if (trimmedRobots && /\bnoindex\b/i.test(trimmedRobots)) {
    issues.push({
      kind: "noindex-block",
      selector: 'meta[name="robots"]',
      value: trimmedRobots.slice(0, 200),
      reason: "noindex-block"
    });
  }

  const trimmedCanonical = String(canonicalHref ?? "").trim();
  if (checkMissing && (!hasCanonicalLink || !trimmedCanonical)) {
    issues.push({
      kind: "missing-canonical",
      selector: 'link[rel="canonical"]',
      value: trimmedCanonical,
      reason: "missing-canonical"
    });
  }

  if (checkMissing && htmlLang !== null && !String(htmlLang).trim()) {
    issues.push({
      kind: "missing-html-lang",
      selector: "html",
      value: "",
      reason: "missing-html-lang"
    });
  }

  if (typeof mainLandmarkCount === "number" && mainLandmarkCount > 1) {
    issues.push({
      kind: "missing-main-landmark",
      selector: "main",
      value: `${mainLandmarkCount} main landmarks`,
      reason: "multiple-main-landmarks"
    });
  } else if (checkMissing && hasMainLandmark === false) {
    issues.push({
      kind: "missing-main-landmark",
      selector: "body",
      value: "",
      reason: "missing-main-landmark"
    });
  }

  if (headingJump && headingJump.from && headingJump.to) {
    issues.push({
      kind: "heading-hierarchy",
      selector: headingJump.to,
      value: `${headingJump.from} -> ${headingJump.to}`,
      reason: "skipped-heading-level"
    });
  } else if (typeof visibleH1Count === "number" && visibleH1Count > 1) {
    issues.push({
      kind: "heading-hierarchy",
      selector: "h1",
      value: `${visibleH1Count} h1 elements`,
      reason: "multiple-h1"
    });
  }

  return issues;
}

export function maskLeakedSecret(token) {
  const s = String(token ?? "").trim();
  if (!s) return "****";
  if (/^-----BEGIN\b/i.test(s)) return "[PEM-PRIVATE-KEY]";
  if (s.length <= 10) return `${s.slice(0, 2)}****`;
  const prefixMatch = /^(sk_live_|rk_live_|sb_secret_|sk-ant-api03-|sk-proj-|sk-svcacct-|github_pat_|ghp_|xox[baprs]-|AKIA|eyJ)/.exec(s);
  const prefix = prefixMatch ? prefixMatch[0] : s.slice(0, 4);
  return `${prefix}****${s.slice(-4)}`;
}

function isLikelyPlaceholderSecret(token) {
  const s = String(token ?? "");
  if (/EXAMPLE|YOUR[_-]?KEY|REPLACE[_-]?ME|DUMMY|PLACEHOLDER|TEST[_-]?KEY/i.test(s)) return true;
  if (/(.)\1{9,}/.test(s)) return true;
  return false;
}

function decodeJwtPayloadSafe(jwt) {
  try {
    const parts = String(jwt ?? "").split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    const decoded = Buffer.from(b64 + pad, "base64").toString("utf8");
    const parsed = JSON.parse(decoded);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

const CLIENT_SECRET_RULES = [
  { provider: "stripe-live-secret", re: /\b[sr]k_live_[0-9A-Za-z]{16,}\b/g },
  { provider: "supabase-secret-key", re: /\bsb_secret_[0-9A-Za-z_-]{16,}\b/g },
  { provider: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { provider: "github-pat", re: /\b(?:ghp_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{30,})\b/g },
  { provider: "anthropic-api-key", re: /\bsk-ant-api03-[0-9A-Za-z_-]{20,}\b/g },
  { provider: "openai-api-key", re: /\bsk-(?:proj|svcacct)-[0-9A-Za-z_-]{20,}\b/g },
  { provider: "slack-token", re: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g },
  { provider: "private-key-pem", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g }
];

const JWT_TOKEN_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;

export function classifyClientSecrets(sources = []) {
  if (!Array.isArray(sources) || sources.length === 0) return [];
  const findings = [];
  const seen = new Set();

  for (const entry of sources) {
    const source = String(entry?.source || "inline-script").slice(0, 80);
    const text = String(entry?.text ?? "");
    if (!text) continue;

    for (const rule of CLIENT_SECRET_RULES) {
      rule.re.lastIndex = 0;
      let match;
      while ((match = rule.re.exec(text)) !== null) {
        const raw = match[0];
        if (rule.provider !== "private-key-pem" && isLikelyPlaceholderSecret(raw)) continue;
        const masked = maskLeakedSecret(raw);
        const key = `${rule.provider}|${masked}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({
          provider: rule.provider,
          source,
          masked,
          reason: "exposed-client-secret"
        });
        if (findings.length >= 8) return findings;
      }
    }

    JWT_TOKEN_RE.lastIndex = 0;
    let jwtMatch;
    while ((jwtMatch = JWT_TOKEN_RE.exec(text)) !== null) {
      const rawJwt = jwtMatch[0];
      const payload = decodeJwtPayloadSafe(rawJwt);
      if (String(payload?.role ?? "").toLowerCase() !== "service_role") continue;
      const masked = maskLeakedSecret(rawJwt);
      const key = `supabase-service-role-jwt|${masked}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({
        provider: "supabase-service-role-jwt",
        source,
        masked,
        reason: "exposed-service-role-jwt"
      });
      if (findings.length >= 8) return findings;
    }
  }

  return findings;
}

export function classifyInsecureForms({ pageUrl = "", forms = [], strict = false } = {}) {
  const isHttpsPage = /^https:\/\//i.test(String(pageUrl || "").trim());
  if (!isHttpsPage && !strict) return [];
  const findings = [];
  const seen = new Set();
  for (const form of Array.isArray(forms) ? forms : []) {
    const action = String(form?.action ?? "").trim();
    if (!/^http:\/\//i.test(action) || isLocalhostUrl(action)) continue;
    const selector = String(form?.selector || "form").slice(0, 120);
    const key = `${selector}|${action}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      selector,
      action: action.slice(0, 200),
      hasSensitiveField: Boolean(form?.hasSensitiveField),
      reason: "insecure-http-form-action",
      ...(form?.rect && Number(form.rect.width) > 0 && Number(form.rect.height) > 0
        ? {
            rect: {
              x: Math.round(Number(form.rect.x ?? 0)),
              y: Math.round(Number(form.rect.y ?? 0)),
              width: Math.round(Number(form.rect.width)),
              height: Math.round(Number(form.rect.height))
            }
          }
        : {})
    });
    if (findings.length >= 8) break;
  }
  return findings;
}

export function computeClsFromEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return 0;
  let maxSession = 0;
  let sessionValue = 0;
  let firstTs = null;
  let prevTs = null;
  for (const entry of entries) {
    if (!entry || entry.hadRecentInput) continue;
    const val = Number(entry.value ?? 0);
    if (!Number.isFinite(val) || val <= 0) continue;
    const ts = Number(entry.startTime ?? 0);
    if (firstTs !== null && prevTs !== null && ts - prevTs < 1000 && ts - firstTs < 5000) {
      sessionValue += val;
    } else {
      firstTs = ts;
      sessionValue = val;
    }
    prevTs = ts;
    if (sessionValue > maxSession) maxSession = sessionValue;
  }
  return Number(maxSession.toFixed(4));
}

const VALID_COLOR_SCHEMES = new Set(["light", "dark"]);

export function normalizeColorScheme(value) {
  if (value === null || value === undefined || value === "") return null;
  const normalized = String(value).trim().toLowerCase();
  if (!VALID_COLOR_SCHEMES.has(normalized)) {
    throw new Error(`Invalid colorScheme "${String(value)}". Expected "light" or "dark".`);
  }
  return normalized;
}

export function normalizeMaskSelectors(value) {
  if (!value) return [];
  const rawList = Array.isArray(value) ? value : [value];
  const out = [];
  for (const item of rawList) {
    const trimmed = String(item ?? "").trim();
    if (trimmed) out.push(trimmed);
  }
  return out;
}

export function normalizeClickSelectors(value) {
  return normalizeMaskSelectors(value);
}

const HTTP_HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const COOKIE_NAME_RE = /^[^()<>@,;:\\"/[\]?={}\s\x00-\x1f\x7f]+$/;

export function normalizeExtraHeaders(input) {
  if (!input) return {};
  const headers = {};
  if (typeof input === "string" || Array.isArray(input)) {
    const entries = Array.isArray(input) ? input : [input];
    for (const raw of entries) {
      const line = String(raw ?? "").trim();
      if (!line) continue;
      if (/[\r\n]/.test(line)) {
        throw new Error("Invalid HTTP header: CR/LF characters are not allowed.");
      }
      const sep = line.indexOf(":");
      if (sep <= 0) {
        throw new Error(`Invalid HTTP header "${line}". Expected "Name: Value".`);
      }
      const name = line.slice(0, sep).trim();
      const val = line.slice(sep + 1).trim();
      if (!HTTP_HEADER_NAME_RE.test(name)) {
        throw new Error(`Invalid HTTP header name "${name}".`);
      }
      headers[name] = val;
    }
    return headers;
  }
  if (typeof input === "object") {
    for (const [rawName, rawVal] of Object.entries(input)) {
      if (rawVal === undefined || rawVal === null) continue;
      const name = String(rawName).trim();
      const val = String(rawVal);
      if (!HTTP_HEADER_NAME_RE.test(name)) {
        throw new Error(`Invalid HTTP header name "${name}".`);
      }
      if (/[\r\n]/.test(val)) {
        throw new Error(`Invalid HTTP header value for "${name}": CR/LF characters are not allowed.`);
      }
      headers[name] = val;
    }
    return headers;
  }
  throw new Error('Invalid headers input. Expected an object or array of "Name: Value" strings.');
}

export function normalizeCookies(input) {
  if (!input) return [];
  const list = Array.isArray(input) ? input : [input];
  const out = [];
  for (const item of list) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (!trimmed) continue;
      if (/[\r\n]/.test(trimmed)) {
        throw new Error("Invalid cookie: CR/LF characters are not allowed.");
      }
      const eq = trimmed.indexOf("=");
      if (eq <= 0) {
        throw new Error(`Invalid cookie "${trimmed}". Expected "name=value".`);
      }
      const name = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (!COOKIE_NAME_RE.test(name)) {
        throw new Error(`Invalid cookie name "${name}".`);
      }
      out.push({ name, value });
      continue;
    }
    if (item && typeof item === "object") {
      const name = String(item.name ?? "").trim();
      const value = String(item.value ?? "");
      if (!name || !COOKIE_NAME_RE.test(name)) {
        throw new Error(`Invalid cookie name "${name}".`);
      }
      if (/[\r\n]/.test(value)) {
        throw new Error(`Invalid cookie value for "${name}": CR/LF characters are not allowed.`);
      }
      const normalized = { name, value };
      if (item.url) normalized.url = String(item.url);
      if (item.domain) normalized.domain = String(item.domain);
      if (item.path) normalized.path = String(item.path);
      if (typeof item.secure === "boolean") normalized.secure = item.secure;
      if (typeof item.httpOnly === "boolean") normalized.httpOnly = item.httpOnly;
      if (item.sameSite) normalized.sameSite = String(item.sameSite);
      out.push(normalized);
      continue;
    }
    throw new Error('Invalid cookie entry. Expected "name=value" string or { name, value } object.');
  }
  return out;
}

export async function loadStorageState(input, { repo = process.cwd() } = {}) {
  if (!input) return null;
  let parsed = input;
  if (typeof input === "string") {
    const filePath = resolve(repo, input.trim());
    let raw;
    try {
      raw = await readFile(filePath, "utf8");
    } catch (err) {
      throw new Error(`Unable to read storageState file "${filePath}": ${err.message}`);
    }
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(`Invalid JSON in storageState file "${filePath}": ${err.message}`);
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("storageState must be a JSON object with `cookies` and/or `origins`.");
  }
  const cookies = normalizeCookies(Array.isArray(parsed.cookies) ? parsed.cookies : []);
  const origins = [];
  if (Array.isArray(parsed.origins)) {
    for (const entry of parsed.origins) {
      if (!entry || typeof entry !== "object" || typeof entry.origin !== "string" || !entry.origin.trim()) continue;
      const items = Array.isArray(entry.localStorage)
        ? entry.localStorage
            .filter((kv) => kv && typeof kv.name === "string" && kv.name.length > 0)
            .map((kv) => ({ name: String(kv.name), value: String(kv.value ?? "") }))
        : [];
      if (items.length > 0) {
        origins.push({ origin: entry.origin.trim(), localStorage: items });
      }
    }
  }
  return {
    cookies,
    origins,
    redactedSummary: {
      cookieCount: cookies.length,
      originCount: origins.length
    }
  };
}

export async function applyStorageState(context, storageState, targetUrl) {
  if (!storageState || !context) return;
  const defaultOrigin = new URL(targetUrl).origin;
  if (Array.isArray(storageState.cookies) && storageState.cookies.length > 0 && typeof context.addCookies === "function") {
    const resolvedCookies = storageState.cookies.map((c) => (!c.url && !c.domain ? { ...c, url: defaultOrigin } : c));
    await context.addCookies(resolvedCookies);
  }
  if (Array.isArray(storageState.origins) && storageState.origins.length > 0 && typeof context.addInitScript === "function") {
    const entriesJson = JSON.stringify(storageState.origins);
    const script = `(() => {
      try {
        const origins = ${entriesJson};
        const current = window.location.origin;
        for (const entry of origins) {
          if (entry && entry.origin === current && Array.isArray(entry.localStorage)) {
            for (const kv of entry.localStorage) {
              window.localStorage.setItem(kv.name, kv.value);
            }
          }
        }
      } catch {}
    })();`;
    await context.addInitScript(script);
  }
}

const VALID_FLOW_ACTIONS = new Set(["click", "fill", "wait", "assert-text"]);

export function normalizeFlowSteps(value) {
  if (!value) return [];
  const rawList = Array.isArray(value) ? value : [value];
  const out = [];
  for (const item of rawList) {
    if (item === null || item === undefined || item === "") continue;
    let step;
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (!trimmed) continue;
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx <= 0) {
        throw new Error(`Invalid flow step "${trimmed}". Expected "<action>:<arg>" (e.g. click:#btn, fill:#email=hi@x.io, wait:200, assert-text:#msg=OK).`);
      }
      const action = trimmed.slice(0, colonIdx).trim().toLowerCase();
      const rest = trimmed.slice(colonIdx + 1).trim();
      if (!VALID_FLOW_ACTIONS.has(action)) {
        throw new Error(`Unsupported flow step action "${action}". Expected one of: click, fill, wait, assert-text.`);
      }
      if (action === "click") {
        step = { action: "click", selector: rest };
      } else if (action === "wait") {
        step = { action: "wait", ms: Number(rest) };
      } else if (action === "fill") {
        const eqIdx = rest.indexOf("=");
        if (eqIdx <= 0) {
          throw new Error(`Flow step "fill" requires "<selector>=<value>", got "${trimmed}".`);
        }
        step = { action: "fill", selector: rest.slice(0, eqIdx).trim(), value: rest.slice(eqIdx + 1) };
      } else {
        const eqIdx = rest.indexOf("=");
        step = eqIdx > 0
          ? { action: "assert-text", selector: rest.slice(0, eqIdx).trim(), text: rest.slice(eqIdx + 1) }
          : { action: "assert-text", selector: "body", text: rest };
      }
    } else if (typeof item === "object") {
      const action = String(item.action ?? "").trim().toLowerCase();
      if (!VALID_FLOW_ACTIONS.has(action)) {
        throw new Error(`Unsupported flow step action "${action}". Expected one of: click, fill, wait, assert-text.`);
      }
      if (action === "click") {
        step = { action: "click", selector: String(item.selector ?? "").trim() };
      } else if (action === "fill") {
        step = { action: "fill", selector: String(item.selector ?? "").trim(), value: String(item.value ?? "") };
      } else if (action === "wait") {
        step = { action: "wait", ms: Number(item.ms ?? 0) };
      } else {
        step = {
          action: "assert-text",
          selector: String(item.selector ?? "body").trim() || "body",
          text: String(item.text ?? "")
        };
      }
    } else {
      throw new Error(`Invalid flow step entry: ${String(item)}`);
    }

    if ((step.action === "click" || step.action === "fill") && !step.selector) {
      throw new Error(`Flow step "${step.action}" requires a CSS selector.`);
    }
    if (step.action === "wait") {
      if (!Number.isFinite(step.ms) || step.ms < 0) {
        throw new Error(`Flow step "wait" requires a non-negative millisecond value, got "${step.ms}".`);
      }
      step.ms = Math.min(10_000, Math.round(step.ms));
    }
    if (step.action === "assert-text" && !step.text) {
      throw new Error('Flow step "assert-text" requires non-empty expected text.');
    }
    out.push(step);
  }
  return out;
}

export function parseCssRgba(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw || raw === "transparent") return null;
  const comma = raw.match(
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?|\.\d+))?\s*\)$/
  );
  if (comma) {
    return {
      r: Math.max(0, Math.min(255, Math.round(Number(comma[1])))),
      g: Math.max(0, Math.min(255, Math.round(Number(comma[2])))),
      b: Math.max(0, Math.min(255, Math.round(Number(comma[3])))),
      a: comma[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(comma[4])))
    };
  }
  const space = raw.match(
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?|\.\d+)(%)?)?\s*\)$/
  );
  if (space) {
    let alpha = 1;
    if (space[4] !== undefined) {
      alpha = Number(space[4]);
      if (space[5] === "%") alpha /= 100;
    }
    return {
      r: Math.max(0, Math.min(255, Math.round(Number(space[1])))),
      g: Math.max(0, Math.min(255, Math.round(Number(space[2])))),
      b: Math.max(0, Math.min(255, Math.round(Number(space[3])))),
      a: Math.max(0, Math.min(1, alpha))
    };
  }
  return null;
}

export function compositeRgba(fg, bg) {
  const aF = Math.max(0, Math.min(1, fg?.a ?? 1));
  const aB = Math.max(0, Math.min(1, bg?.a ?? 1));
  const outA = aF + aB * (1 - aF);
  if (outA <= 0) return { r: 255, g: 255, b: 255, a: 0 };
  return {
    r: Math.round((fg.r * aF + bg.r * aB * (1 - aF)) / outA),
    g: Math.round((fg.g * aF + bg.g * aB * (1 - aF)) / outA),
    b: Math.round((fg.b * aF + bg.b * aB * (1 - aF)) / outA),
    a: outA
  };
}

function relativeLuminance({ r, g, b }) {
  const toLin = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

export function computeWcagContrast(fg, bg) {
  const bgOpaque = bg.a < 1 ? compositeRgba(bg, { r: 255, g: 255, b: 255, a: 1 }) : bg;
  const fgResolved = fg.a < 1 ? compositeRgba(fg, bgOpaque) : fg;
  const l1 = relativeLuminance(fgResolved);
  const l2 = relativeLuminance(bgOpaque);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const BROKEN_COPY_PATTERNS = [
  { token: "[object Object]", re: /\[object Object\]/ },
  { token: "$undefined", re: /\$undefined\b/ },
  { token: "NaN", re: /\bNaN\b/ },
  { token: "undefined", re: /(?<!\$)\bundefined\b/ }
];

export function findBrokenCopyTokens(text) {
  const raw = String(text ?? "");
  if (!raw.trim()) return [];
  const found = [];
  for (const entry of BROKEN_COPY_PATTERNS) {
    if (entry.re.test(raw)) found.push(entry.token);
  }
  return found;
}

const BOILERPLATE_TITLES = new Set([
  "vite + react",
  "vite + react + ts",
  "vite + ts",
  "vite app",
  "create next app",
  "react app",
  "next.js app",
  "lovable app",
  "bolt app",
  "v0 app",
  "document",
  "untitled",
  "my app"
]);

export function isBoilerplateTitle(title) {
  const normalized = String(title ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!normalized) return false;
  return BOILERPLATE_TITLES.has(normalized);
}

export async function runKeyboardFocusAudit(page, { maxTabs = 25 } = {}) {
  if (!page || typeof page.evaluate !== "function" || typeof page.keyboard?.press !== "function") {
    return { keyboardTraps: [], visitedCount: 0 };
  }
  const setup = await page.evaluate(() => {
    const savedScrollX = window.scrollX || 0;
    const savedScrollY = window.scrollY || 0;
    try {
      if (document.activeElement && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
    } catch {}
    const focusableSelector = [
      "a[href]",
      "button:not([disabled])",
      "input:not([disabled]):not([type='hidden'])",
      "select:not([disabled])",
      "textarea:not([disabled])",
      "[tabindex]:not([tabindex='-1'])",
      "[role='button']",
      "[role='link']",
      "[role='menuitem']",
      "[role='tab']"
    ].join(", ");
    let visibleFocusableCount = 0;
    for (const el of document.querySelectorAll(focusableSelector)) {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) visibleFocusableCount += 1;
    }
    window.__proofrunFocusMap = new WeakMap();
    window.__proofrunFocusSeq = 0;
    return { visibleFocusableCount, savedScrollX, savedScrollY };
  });
  const savedScrollX = setup?.savedScrollX ?? 0;
  const savedScrollY = setup?.savedScrollY ?? 0;
  const visibleFocusableCount = setup?.visibleFocusableCount ?? 0;
  if (visibleFocusableCount === 0) {
    return { keyboardTraps: [], visitedCount: 0 };
  }

  const keyboardTraps = [];
  const visitedNodeIds = new Set();
  const limit = Math.min(maxTabs, Math.max(visibleFocusableCount + 4, 8));
  let prevNodeId = null;
  let consecutiveSame = 0;
  let stepsRun = 0;

  try {
    for (let i = 0; i < limit; i += 1) {
      stepsRun = i + 1;
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el === document.documentElement) {
          return { isBody: true, nodeId: null, selector: "body", tag: "body", text: "", bbox: null };
        }
        if (!window.__proofrunFocusMap) {
          window.__proofrunFocusMap = new WeakMap();
          window.__proofrunFocusSeq = 0;
        }
        let nodeId = window.__proofrunFocusMap.get(el);
        if (!nodeId) {
          nodeId = ++window.__proofrunFocusSeq;
          window.__proofrunFocusMap.set(el, nodeId);
        }
        const tag = el.tagName.toLowerCase();
        const idPart = el.id ? `#${el.id}` : "";
        const classPart = !idPart && typeof el.className === "string" && el.className.trim()
          ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}`
          : "";
        const selector = `${tag}${idPart}${classPart}`;
        const text = String(el.innerText || el.getAttribute("aria-label") || el.getAttribute("title") || "")
          .trim()
          .replace(/\s+/g, " ")
          .slice(0, 60);
        const r = el.getBoundingClientRect();
        const bbox = r && r.width > 0 && r.height > 0
          ? { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
          : null;
        return { isBody: false, nodeId, selector, tag, text, bbox };
      });

      if (!info || info.isBody) {
        prevNodeId = null;
        consecutiveSame = 0;
        continue;
      }

      visitedNodeIds.add(info.nodeId);
      if (info.nodeId === prevNodeId) {
        consecutiveSame += 1;
        if (consecutiveSame >= 2 && visibleFocusableCount > 1) {
          keyboardTraps.push({
            selector: info.selector,
            tag: info.tag,
            text: info.text,
            reason: "focus-stuck",
            tabCount: stepsRun,
            bbox: info.bbox
          });
          break;
        }
      } else {
        prevNodeId = info.nodeId;
        consecutiveSame = 0;
      }
    }
  } finally {
    try {
      await page.evaluate(async ({ sx, sy }) => {
        delete window.__proofrunFocusMap;
        delete window.__proofrunFocusSeq;
        if (document.activeElement && typeof document.activeElement.blur === "function") {
          document.activeElement.blur();
        }
        window.scrollTo(sx, sy);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }, { sx: savedScrollX, sy: savedScrollY });
    } catch {}
  }

  if (keyboardTraps.length === 0 && visitedNodeIds.size === 0 && visibleFocusableCount > 0) {
    keyboardTraps.push({
      selector: "body",
      tag: "body",
      text: "",
      reason: "no-reachable-controls",
      tabCount: stepsRun,
      bbox: null
    });
  }

  return { keyboardTraps, visitedCount: visitedNodeIds.size };
}

export async function capturePageSurface(browser, {
  id,
  labelKo,
  labelEn,
  url,
  viewport,
  screenshotPath,
  fullPage = false,
  timeoutMs = 20_000,
  waitMs = 250,
  freezeAnimations = false,
  maskSelectors = [],
  clickSelectors = [],
  flowSteps = [],
  colorScheme = null,
  extraHeaders = {},
  cookies = [],
  storageState = null,
  strictLaunchMeta = false,
  checkKeyboard = false,
  probeSecurity = false,
  strictSecurityProbes = false,
  securityProbeCache = null,
  launchReadinessCache = null,
  throttle = null,
  fetchImpl = globalThis.fetch
}) {
  const started = Date.now();
  const resolvedThrottle = normalizeThrottlePreset(throttle);
  const hasHeaders = extraHeaders && Object.keys(extraHeaders).length > 0;
  const contextOptions = {
    viewport,
    ...(colorScheme ? { colorScheme } : {}),
    ...(hasHeaders ? { extraHTTPHeaders: extraHeaders } : {})
  };
  const context = await browser.newContext(contextOptions);
  if (hasHeaders && typeof context.setExtraHTTPHeaders === "function") {
    await context.setExtraHTTPHeaders(extraHeaders);
  }
  await applyStorageState(context, storageState, url);
  if (Array.isArray(cookies) && cookies.length > 0 && typeof context.addCookies === "function") {
    const defaultOrigin = new URL(url).origin;
    const resolvedCookies = cookies.map((c) => (!c.url && !c.domain ? { ...c, url: defaultOrigin } : c));
    await context.addCookies(resolvedCookies);
  }
  const page = await context.newPage();

  if (colorScheme && typeof page.emulateMedia === "function") {
    await page.emulateMedia({ colorScheme });
  }
  if (resolvedThrottle !== "none" && typeof page.setNetworkThrottle === "function") {
    await page.setNetworkThrottle(resolvedThrottle);
  }

  const consoleErrors = [];
  const networkFailures = [];
  page.on("console", (msg) => {
    const type = String(msg.type?.() ?? "").toLowerCase();
    const text = String(msg.text?.() ?? "");
    if (type === "error" && /ERR_BLOCKED_BY_CLIENT/i.test(text)) return;
    if (type === "error" || ((type === "warning" || type === "warn") && isHydrationMismatchMessage(text))) {
      consoleErrors.push({ type, text });
    }
  });
  page.on("pageerror", (err) => {
    consoleErrors.push({ type: "pageerror", text: err?.message ?? String(err) });
  });
  page.on("requestfailed", (req) => {
    const reqUrl = req.url();
    const errorText = req.failure()?.errorText ?? "requestfailed";
    if (isBenignNetworkNoise({ pageUrl: url, requestUrl: reqUrl, errorText })) return;
    networkFailures.push({ url: reqUrl, error: errorText });
  });
  page.on("response", (res) => {
    if (res.status() >= 400) {
      networkFailures.push({ url: res.url(), error: `HTTP ${res.status()}` });
    }
  });

  let status = "PASSED";
  let error = null;
  let httpStatus = null;
  let title = "";
  let finalUrl = url;
  let brokenImages = 0;
  let overflowPx = 0;
  let cls = 0;
  let clsSources = [];
  let domAudit = {
    clippedCount: 0,
    occludedCount: 0,
    lowContrastCount: 0,
    brokenCopyCount: 0,
    smallTargetCount: 0,
    unlabeledControlCount: 0,
    deadLinkCount: 0,
    launchMetaIssueCount: 0,
    seoStructureCount: 0,
    missingAltCount: 0,
    missingFocusOutlineCount: 0,
    keyboardTrapCount: 0,
    heavyAssetCount: 0,
    mixedContentCount: 0,
    leakedSecretCount: 0,
    insecureFormCount: 0,
    supabaseDetected: false,
    supabaseProjectUrl: null,
    securityProbeCount: 0,
    missingSecurityHeaderCount: 0,
    insecureCookieCount: 0,
    robotsDisallowAll: false,
    missingAutocompleteCount: 0,
    slopCount: 0,
    focusScore: 100,
    webVitals: { lcpMs: null, lcpElement: null, lcpTag: null, lcpLazyLoaded: false, lcpFetchPriority: null, ttfbMs: null },
    securityHeaders: { inspected: false, grade: null, present: [], missing: [], hasHsts: false, hasCsp: false, hasClickjackingDefense: false, hasNosniff: false, hasReferrerPolicy: false },
    launchReadiness: { inspected: false, hasRobotsTxt: false, blocksAllCrawlers: false, hasSitemapDirective: false, hasLlmsTxt: false },
    socialPreview: null,
    clippedElements: [],
    occludedCtas: [],
    lowContrastElements: [],
    brokenCopyElements: [],
    smallTargets: [],
    unlabeledControls: [],
    deadLinks: [],
    launchMetaIssues: [],
    seoStructureIssues: [],
    missingAltImages: [],
    missingFocusOutlines: [],
    keyboardTraps: [],
    heavyAssets: [],
    mixedContentItems: [],
    leakedSecrets: [],
    insecureForms: [],
    securityProbes: [],
    missingSecurityHeaders: [],
    insecureCookies: [],
    missingAutocompleteInputs: [],
    slopFindings: []
  };

  try {
    const resp = await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
    httpStatus = resp?.status?.() ?? null;
    const responseHeaders = typeof resp?.headers === "function" ? resp.headers() : {};
    if (waitMs > 0) await page.waitForTimeout(waitMs);
    if (httpStatus !== null && httpStatus >= 400) {
      status = "FAILED";
      error = `HTTP ${httpStatus} returned by ${url}`;
    }
    title = await page.title();
    finalUrl = page.url();
    if (typeof page.evaluate === "function") {
      await page.evaluate(async () => {
        if (document.fonts && document.fonts.ready) {
          await Promise.race([
            document.fonts.ready,
            new Promise((resolveTimer) => setTimeout(resolveTimer, 2000))
          ]);
        }
      }).catch(() => {});

      if (Array.isArray(clickSelectors) && clickSelectors.length > 0) {
        const clickOutcome = await page.evaluate(async ({ selectors }) => {
          for (const selector of selectors) {
            let target = null;
            try {
              target = document.querySelector(selector);
            } catch {
              return { ok: false, missing: selector, invalid: true };
            }
            if (!target) return { ok: false, missing: selector, invalid: false };
            if (typeof target.click === "function") target.click();
          }
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return { ok: true };
        }, { selectors: clickSelectors }).catch(() => ({ ok: true }));
        if (clickOutcome && clickOutcome.ok === false) {
          status = "FAILED";
          error = clickOutcome.invalid
            ? `Invalid click selector: ${clickOutcome.missing}`
            : `Click selector not found: ${clickOutcome.missing}`;
        } else if (waitMs > 0) {
          await page.waitForTimeout(Math.min(waitMs, 250));
        }
      }

      if (Array.isArray(flowSteps) && flowSteps.length > 0 && status === "PASSED") {
        for (let stepIdx = 0; stepIdx < flowSteps.length; stepIdx += 1) {
          const step = flowSteps[stepIdx];
          if (step.action === "wait") {
            if (step.ms > 0) await page.waitForTimeout(step.ms);
            continue;
          }
          const outcome = await page.evaluate(async ({ step: current }) => {
            let target = null;
            try {
              target = document.querySelector(current.selector);
            } catch {
              return { ok: false, reason: `invalid selector "${current.selector}"` };
            }
            if (!target) return { ok: false, reason: `selector "${current.selector}" not found` };
            if (current.action === "click") {
              if (typeof target.click === "function") target.click();
            } else if (current.action === "fill") {
              const proto = target.tagName === "TEXTAREA"
                ? window.HTMLTextAreaElement?.prototype
                : (target.tagName === "SELECT" ? window.HTMLSelectElement?.prototype : window.HTMLInputElement?.prototype);
              const setter = proto && Object.getOwnPropertyDescriptor(proto, "value")?.set;
              if (typeof setter === "function") setter.call(target, current.value);
              else target.value = current.value;
              target.dispatchEvent(new Event("input", { bubbles: true }));
              target.dispatchEvent(new Event("change", { bubbles: true }));
            } else if (current.action === "assert-text") {
              const actual = String(target.innerText ?? target.textContent ?? "");
              if (!actual.includes(current.text)) {
                return { ok: false, reason: `assert-text "${current.selector}" missing "${current.text}"` };
              }
            }
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            return { ok: true };
          }, { step }).catch((err) => ({ ok: false, reason: err?.message ?? String(err) }));
          if (!outcome || outcome.ok === false) {
            status = "FAILED";
            error = `Flow step #${stepIdx + 1} (${step.action}) failed: ${outcome?.reason ?? "unknown error"}`;
            break;
          }
        }
      }

      const domStats = await page.evaluate(async () => {
        const describeEl = (el) => {
          if (!el || !el.tagName) return "unknown";
          const tag = el.tagName.toLowerCase();
          if (el.id) return `${tag}#${el.id}`.slice(0, 64);
          const classes = typeof el.className === "string"
            ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2)
            : [];
          return (classes.length ? `${tag}.${classes.join(".")}` : tag).slice(0, 64);
        };
        const isVisible = (el, style, rect) => {
          if (!rect || rect.width < 8 || rect.height < 8) return false;
          if (style.display === "none" || style.visibility === "hidden") return false;
          if (Number.parseFloat(style.opacity || "1") === 0) return false;
          return true;
        };

        const imgs = [...document.querySelectorAll("img")];
        const broken = imgs.filter((img) => {
          const hasSrc = Boolean(img.getAttribute("src") || img.getAttribute("srcset"));
          if (!hasSrc) return false;
          if (img.closest("dialog:not([open]), [hidden]")) return false;
          const style = window.getComputedStyle(img);
          if (style.display === "none" || style.visibility === "hidden") return false;
          return img.complete && img.naturalWidth === 0;
        }).length;
        const overflow = Math.max(0, Math.round((document.documentElement?.scrollWidth ?? 0) - window.innerWidth));

        const clippedElements = [];
        const textNodes = [...document.querySelectorAll('button, a, h1, h2, h3, h4, [role="button"], label, input[type="submit"], input[type="button"]')];
        for (const el of textNodes) {
          if (clippedElements.length >= 10) break;
          const text = String(el.innerText ?? el.value ?? "").trim().replace(/\s+/g, " ");
          if (!text) continue;
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          if (!isVisible(el, style, rect)) continue;
          if (el.clientWidth <= 0 || el.clientHeight <= 0) continue;
          const clipX = (style.overflowX === "hidden" || style.overflowX === "clip") && (el.scrollWidth - el.clientWidth > 2);
          const clipY = (style.overflowY === "hidden" || style.overflowY === "clip") && (el.scrollHeight - el.clientHeight > 2);
          if (clipX || clipY) {
            const dx = clipX ? Math.round(el.scrollWidth - el.clientWidth) : 0;
            const dy = clipY ? Math.round(el.scrollHeight - el.clientHeight) : 0;
            clippedElements.push({
              tag: el.tagName.toLowerCase(),
              selector: describeEl(el),
              text: text.slice(0, 60),
              axis: clipX && clipY ? "xy" : (clipX ? "x" : "y"),
              overflowPx: Math.max(dx, dy),
              rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
            });
          }
        }

        const occludedCtas = [];
        const ctas = [...document.querySelectorAll('button, a[href], [role="button"], input[type="submit"], input[type="button"]')];
        for (const el of ctas) {
          if (occludedCtas.length >= 10) break;
          if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
          const rect = el.getBoundingClientRect();
          if (rect.width < 16 || rect.height < 16) continue;
          const style = window.getComputedStyle(el);
          if (!isVisible(el, style, rect) || style.pointerEvents === "none") continue;
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          if (cx < 0 || cy < 0 || cx >= window.innerWidth || cy >= window.innerHeight) continue;
          const hit = document.elementFromPoint(cx, cy);
          if (hit && hit !== el && !el.contains(hit) && !hit.contains(el) && !hit.hasAttribute("data-proofrun-mask")) {
            const text = String(el.innerText ?? el.value ?? el.getAttribute("aria-label") ?? "").trim().replace(/\s+/g, " ");
            occludedCtas.push({
              tag: el.tagName.toLowerCase(),
              selector: describeEl(el),
              text: text.slice(0, 60),
              occludedBy: describeEl(hit),
              rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
            });
          }
        }

        const parseColor = (raw) => {
          const s = String(raw ?? "").trim().toLowerCase();
          if (!s || s === "transparent") return null;
          const m1 = s.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d+(?:\.\d+)?|\.\d+))?\s*\)$/);
          if (m1) {
            return {
              r: Math.max(0, Math.min(255, Math.round(Number(m1[1])))),
              g: Math.max(0, Math.min(255, Math.round(Number(m1[2])))),
              b: Math.max(0, Math.min(255, Math.round(Number(m1[3])))),
              a: m1[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(m1[4])))
            };
          }
          const m2 = s.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+(?:\.\d+)?|\.\d+)(%)?)?\s*\)$/);
          if (m2) {
            let a = m2[4] === undefined ? 1 : Number(m2[4]);
            if (m2[5] === "%") a /= 100;
            return {
              r: Math.max(0, Math.min(255, Math.round(Number(m2[1])))),
              g: Math.max(0, Math.min(255, Math.round(Number(m2[2])))),
              b: Math.max(0, Math.min(255, Math.round(Number(m2[3])))),
              a: Math.max(0, Math.min(1, a))
            };
          }
          return null;
        };
        const blendOver = (fg, bg) => {
          const aF = Math.max(0, Math.min(1, fg.a));
          const aB = Math.max(0, Math.min(1, bg.a));
          const outA = aF + aB * (1 - aF);
          if (outA <= 0) return { r: 255, g: 255, b: 255, a: 1 };
          return {
            r: Math.round((fg.r * aF + bg.r * aB * (1 - aF)) / outA),
            g: Math.round((fg.g * aF + bg.g * aB * (1 - aF)) / outA),
            b: Math.round((fg.b * aF + bg.b * aB * (1 - aF)) / outA),
            a: outA
          };
        };
        const toHex = ({ r, g, b }) =>
          "#" + [r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")).join("");
        const luminance = ({ r, g, b }) => {
          const lin = (v) => {
            const c = v / 255;
            return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
        };
        const hasHiddenAncestor = (el) => {
          let cur = el;
          while (cur && cur.nodeType === 1) {
            if (cur.getAttribute("aria-hidden") === "true" || cur.hasAttribute("hidden")) return true;
            const st = window.getComputedStyle(cur);
            if (st.display === "none" || st.visibility === "hidden" || Number.parseFloat(st.opacity || "1") === 0) return true;
            cur = cur.parentElement;
          }
          return false;
        };

        const lowContrastCandidates = [];
        const brokenCopyElements = [];
        const seenContrast = new Set();
        const seenBroken = new Set();
        const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD", "TITLE"]);
        const SKIP_COPY_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "CODE", "PRE", "TEXTAREA", "SVG"]);
        const LEAK_RULES = [
          { token: "[object Object]", re: /\[object Object\]/ },
          { token: "$undefined", re: /\$undefined\b/ },
          { token: "NaN", re: /\bNaN\b/ },
          { token: "undefined", re: /(?<!\$)\bundefined\b/ }
        ];

        const rootBody = document.body;
        if (rootBody && typeof document.createTreeWalker === "function") {
          const walker = document.createTreeWalker(rootBody, NodeFilter.SHOW_TEXT);
          let visited = 0;
          let node;
          while ((node = walker.nextNode()) && visited < 1500) {
            visited += 1;
            const rawText = String(node.nodeValue ?? "").trim().replace(/\s+/g, " ");
            if (!rawText) continue;
            const el = node.parentElement;
            if (!el || SKIP_TAGS.has(el.tagName)) continue;
            if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
            const rect = el.getBoundingClientRect();
            const style = window.getComputedStyle(el);
            if (!isVisible(el, style, rect) || hasHiddenAncestor(el)) continue;

            // 1) Broken placeholder/template copy leak check (skip code/pre/textarea)
            if (brokenCopyElements.length < 10) {
              let inCodeBlock = false;
              let anc = el;
              while (anc && anc.nodeType === 1) {
                if (SKIP_COPY_TAGS.has(anc.tagName)) {
                  inCodeBlock = true;
                  break;
                }
                anc = anc.parentElement;
              }
              if (!inCodeBlock) {
                for (const rule of LEAK_RULES) {
                  if (!rule.re.test(rawText)) continue;
                  const selector = describeEl(el);
                  const key = `${selector}|${rule.token}|${rawText.slice(0, 60)}`;
                  if (seenBroken.has(key)) continue;
                  seenBroken.add(key);
                  brokenCopyElements.push({
                    tag: el.tagName.toLowerCase(),
                    selector,
                    token: rule.token,
                    text: rawText.slice(0, 80),
                    rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
                  });
                  if (brokenCopyElements.length >= 10) break;
                }
              }
            }

            // 2) Zero-dependency WCAG 2.1 contrast check with ancestor alpha resolution
            if (!seenContrast.has(el)) {
              seenContrast.add(el);
              let hasBgImage = false;
              let effectiveOpacity = 1;
              const bgLayers = [];
              let cur = el;
              while (cur && cur.nodeType === 1) {
                const st = cur === el ? style : window.getComputedStyle(cur);
                const op = Number.parseFloat(st.opacity || "1");
                if (Number.isFinite(op)) effectiveOpacity *= Math.max(0, Math.min(1, op));
                if (st.backgroundImage && st.backgroundImage !== "none") {
                  hasBgImage = true;
                  break;
                }
                const bg = parseColor(st.backgroundColor);
                if (bg && bg.a > 0) {
                  bgLayers.push(bg);
                  if (bg.a >= 0.999) break;
                }
                cur = cur.parentElement;
              }
              if (!hasBgImage && effectiveOpacity > 0) {
                const fg = parseColor(style.color);
                if (fg && fg.a > 0) {
                  let resolvedBg = { r: 255, g: 255, b: 255, a: 1 };
                  for (let i = bgLayers.length - 1; i >= 0; i -= 1) {
                    resolvedBg = blendOver(bgLayers[i], resolvedBg);
                  }
                  const fgEffective = blendOver(
                    { r: fg.r, g: fg.g, b: fg.b, a: fg.a * effectiveOpacity },
                    resolvedBg
                  );
                  const l1 = luminance(fgEffective);
                  const l2 = luminance(resolvedBg);
                  const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
                  const fontSizePx = Number.parseFloat(style.fontSize || "16") || 16;
                  const weightNum = Number.parseInt(style.fontWeight || "400", 10);
                  const isBold = style.fontWeight === "bold" || style.fontWeight === "bolder" || (Number.isFinite(weightNum) && weightNum >= 700);
                  const isLargeText = fontSizePx >= 24 || (isBold && fontSizePx >= 18.66);
                  const requiredRatio = isLargeText ? 3.0 : 4.5;
                  if (ratio + 0.01 < requiredRatio) {
                    lowContrastCandidates.push({
                      tag: el.tagName.toLowerCase(),
                      selector: describeEl(el),
                      text: rawText.slice(0, 60),
                      contrastRatio: Number(ratio.toFixed(2)),
                      requiredRatio,
                      isLargeText,
                      fontSizePx: Number(fontSizePx.toFixed(1)),
                      foreground: toHex(fgEffective),
                      background: toHex(resolvedBg),
                      rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
                      _deficit: requiredRatio - ratio
                    });
                  }
                }
              }
            }
          }
        }
        lowContrastCandidates.sort((a, b) => b._deficit - a._deficit);
        const lowContrastElements = lowContrastCandidates.slice(0, 10).map(({ _deficit, ...item }) => item);

        const smallTargetCandidates = [];
        const unlabeledControls = [];
        const interactiveNodes = [...document.querySelectorAll('button, a[href], [role="button"], input:not([type="hidden"]), select, textarea')];
        const hasAccessibleName = (el) => {
          const ariaLabel = String(el.getAttribute("aria-label") ?? "").trim();
          if (ariaLabel) return true;
          const labelledBy = String(el.getAttribute("aria-labelledby") ?? "").trim();
          if (labelledBy) {
            const joined = labelledBy
              .split(/\s+/)
              .map((id) => String(document.getElementById(id)?.innerText ?? document.getElementById(id)?.textContent ?? "").trim())
              .filter(Boolean)
              .join(" ");
            if (joined) return true;
          }
          if (String(el.getAttribute("title") ?? "").trim()) return true;
          const tag = el.tagName.toLowerCase();
          if (tag === "input" || tag === "select" || tag === "textarea") {
            if (tag === "input" && (el.type === "submit" || el.type === "button" || el.type === "reset")) {
              if (String(el.value ?? "").trim()) return true;
            }
            if (el.id) {
              const labels = [...document.querySelectorAll("label")];
              const matchLabel = labels.find((lb) => lb.htmlFor === el.id && String(lb.innerText ?? lb.textContent ?? "").trim());
              if (matchLabel) return true;
            }
            const parentLabel = el.closest("label");
            if (parentLabel && String(parentLabel.innerText ?? parentLabel.textContent ?? "").trim()) return true;
            if (String(el.getAttribute("placeholder") ?? "").trim()) return true;
            return false;
          }
          if (String(el.innerText ?? el.textContent ?? "").trim()) return true;
          const imgAlt = el.querySelector("img[alt]");
          if (imgAlt && String(imgAlt.getAttribute("alt") ?? "").trim()) return true;
          const svgTitle = el.querySelector("svg title");
          if (svgTitle && String(svgTitle.textContent ?? "").trim()) return true;
          return false;
        };

        for (const el of interactiveNodes) {
          if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
          const rect = el.getBoundingClientRect();
          if (!rect || rect.width < 4 || rect.height < 4) continue;
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || Number.parseFloat(style.opacity || "1") === 0) continue;
          if (hasHiddenAncestor(el)) continue;

          const tag = el.tagName.toLowerCase();
          const selector = describeEl(el);
          const isInlineProseLink = tag === "a" && Boolean(el.closest("p, li, dd, blockquote")) && style.display === "inline";
          if (!isInlineProseLink && tag !== "textarea" && (rect.width < 24 || rect.height < 24)) {
            smallTargetCandidates.push({
              tag,
              selector,
              text: String(el.innerText ?? el.value ?? el.getAttribute("aria-label") ?? "").trim().replace(/\s+/g, " ").slice(0, 60),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
              minPx: 24,
              rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
              _area: rect.width * rect.height
            });
          }

          if (unlabeledControls.length < 10 && !hasAccessibleName(el)) {
            unlabeledControls.push({
              tag,
              selector,
              role: el.getAttribute("role") || (tag === "a" ? "link" : tag),
              rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
            });
          }
        }
        smallTargetCandidates.sort((a, b) => a._area - b._area);
        const smallTargets = smallTargetCandidates.slice(0, 10).map(({ _area, ...item }) => item);

        const deadLinks = [];
        const deadJsRe = /^javascript\s*:\s*(?:void\s*\(\s*0?\s*\)|;|false|null|undefined|return\s+false|\s)*;?$/i;
        const anchorNodes = [...document.querySelectorAll("a")].filter((node) => node.hasAttribute("href"));
        for (const el of anchorNodes) {
          if (deadLinks.length >= 10) break;
          if (el.hasAttribute("download") || el.getAttribute("aria-disabled") === "true") continue;
          const role = String(el.getAttribute("role") ?? "").trim().toLowerCase();
          if (role === "tab" || role === "button" || role === "menuitem" || role === "switch") continue;
          if (
            el.hasAttribute("aria-controls") ||
            el.hasAttribute("aria-expanded") ||
            el.hasAttribute("aria-haspopup") ||
            el.hasAttribute("aria-selected") ||
            el.hasAttribute("data-bs-toggle") ||
            el.hasAttribute("data-toggle")
          ) {
            continue;
          }
          const rawHref = el.getAttribute("href");
          const trimmedHref = String(rawHref ?? "").trim();
          let reason = null;
          if (trimmedHref === "") reason = "empty-href";
          else if (trimmedHref === "#") reason = "hash-placeholder";
          else if (deadJsRe.test(trimmedHref)) reason = "javascript-void";
          if (!reason) continue;

          const rect = el.getBoundingClientRect();
          if (!rect || rect.width < 4 || rect.height < 4) continue;
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || Number.parseFloat(style.opacity || "1") === 0) continue;
          if (hasHiddenAncestor(el)) continue;

          deadLinks.push({
            tag: "a",
            selector: describeEl(el),
            text: String(el.innerText ?? el.getAttribute("aria-label") ?? "").trim().replace(/\s+/g, " ").slice(0, 60),
            href: trimmedHref,
            reason,
            rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
          });
        }

        const missingAltImages = [];
        for (const img of imgs) {
          if (missingAltImages.length >= 10) break;
          const rawSrc = img.getAttribute("src") || img.getAttribute("srcset") || "";
          if (!rawSrc.trim()) continue;
          if (img.closest("dialog:not([open]), [hidden]")) continue;
          if (img.getAttribute("aria-hidden") === "true") continue;
          const imgRole = String(img.getAttribute("role") ?? "").trim().toLowerCase();
          if (imgRole === "presentation" || imgRole === "none") continue;
          if (img.hasAttribute("alt")) continue;
          const rect = img.getBoundingClientRect();
          const style = window.getComputedStyle(img);
          if (!isVisible(img, style, rect) || hasHiddenAncestor(img)) continue;
          missingAltImages.push({
            tag: "img",
            selector: describeEl(img),
            src: rawSrc.trim().slice(0, 160),
            rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
          });
        }

        const focusKillRules = [];
        const focusReplaceRules = [];
        const splitSelectors = (selectorText) => {
          const parts = [];
          let buf = "";
          let depth = 0;
          for (let i = 0; i < selectorText.length; i += 1) {
            const ch = selectorText[i];
            if (ch === "(" || ch === "[") depth += 1;
            else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
            if (ch === "," && depth === 0) {
              if (buf.trim()) parts.push(buf.trim());
              buf = "";
            } else {
              buf += ch;
            }
          }
          if (buf.trim()) parts.push(buf.trim());
          return parts;
        };
        const collectFocusRules = (ruleList) => {
          for (const rule of ruleList || []) {
            if (rule.type === 1 && rule.selectorText && rule.style) {
              const st = rule.style;
              const rawOutline = String(st.getPropertyValue("outline") || "").trim().toLowerCase();
              const rawOutlineStyle = String(st.getPropertyValue("outline-style") || "").trim().toLowerCase();
              const rawOutlineWidth = String(st.getPropertyValue("outline-width") || "").trim().toLowerCase();
              const rawBoxShadow = String(st.getPropertyValue("box-shadow") || "").trim().toLowerCase();
              const rawBorderColor = String(st.getPropertyValue("border-color") || "").trim();
              const rawTwRing = String(st.getPropertyValue("--tw-ring-shadow") || "").trim();
              const kills =
                rawOutlineStyle === "none" ||
                rawOutlineWidth === "0px" ||
                rawOutlineWidth === "0" ||
                rawOutline === "none" ||
                rawOutline === "0";
              const restoresOutline =
                Boolean(rawOutlineStyle) &&
                rawOutlineStyle !== "none" &&
                rawOutlineWidth !== "0px" &&
                rawOutlineWidth !== "0";
              const replaces =
                (Boolean(rawBoxShadow) && rawBoxShadow !== "none") ||
                Boolean(rawBorderColor) ||
                Boolean(rawTwRing) ||
                restoresOutline;
              if (!kills && !replaces) continue;
              for (const part of splitSelectors(rule.selectorText)) {
                if (!/:focus(?:-visible)?\b/.test(part) || /:focus-within\b/.test(part)) continue;
                const baseSel = part.replace(/:focus-visible\b|:focus\b/g, "").trim() || "*";
                if (kills && !replaces) focusKillRules.push(baseSel);
                if (replaces) focusReplaceRules.push(baseSel);
              }
            } else if (rule.cssRules) {
              if (rule.type === 4 && rule.conditionText) {
                try {
                  if (!window.matchMedia(rule.conditionText).matches) continue;
                } catch {}
              }
              collectFocusRules(rule.cssRules);
            }
          }
        };
        try {
          for (const sheet of document.styleSheets || []) {
            try {
              collectFocusRules(sheet.cssRules);
            } catch {}
          }
        } catch {}

        const matchesAnySel = (el, selectors) => {
          for (const sel of selectors) {
            try {
              if (el.matches(sel)) return true;
            } catch {}
          }
          return false;
        };

        const missingFocusOutlines = [];
        const focusNodes = [...document.querySelectorAll('a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])')];
        for (const el of focusNodes) {
          if (missingFocusOutlines.length >= 10) break;
          if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
          const rect = el.getBoundingClientRect();
          if (!rect || rect.width < 4 || rect.height < 4) continue;
          const style = window.getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || Number.parseFloat(style.opacity || "1") === 0) continue;
          if (hasHiddenAncestor(el)) continue;

          const inlineStyle = String(el.style?.outlineStyle ?? "").toLowerCase();
          const inlineWidth = String(el.style?.outlineWidth ?? "").toLowerCase();
          const inlineOutline = String(el.style?.outline ?? "").trim().toLowerCase();
          const inlineKilled =
            inlineStyle === "none" ||
            inlineWidth === "0px" ||
            inlineWidth === "0" ||
            inlineOutline === "none" ||
            inlineOutline === "0";
          const cssKilled = !inlineKilled && matchesAnySel(el, focusKillRules);
          if (!inlineKilled && !cssKilled) continue;

          const hasBoxShadow =
            (String(el.style?.boxShadow ?? "").trim() !== "" && String(el.style?.boxShadow ?? "").trim() !== "none") ||
            (style.boxShadow && style.boxShadow !== "none");
          const hasCssReplacement = matchesAnySel(el, focusReplaceRules);
          if (hasBoxShadow || hasCssReplacement) continue;

          missingFocusOutlines.push({
            tag: el.tagName.toLowerCase(),
            selector: describeEl(el),
            text: String(el.innerText ?? el.value ?? el.getAttribute("aria-label") ?? "").trim().replace(/\s+/g, " ").slice(0, 60),
            reason: inlineKilled ? "inline-outline-none" : "css-focus-outline-none",
            rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
          });
        }

        const ogMetaEl = document.querySelector('meta[property="og:image"]');
        const ogTitleEl = document.querySelector('meta[property="og:title"]');
        const ogDescEl = document.querySelector('meta[property="og:description"]');
        const ogSiteEl = document.querySelector('meta[property="og:site_name"]');
        const twTitleEl = document.querySelector('meta[name="twitter:title"]');
        const twDescEl = document.querySelector('meta[name="twitter:description"]');
        const twImgEl = document.querySelector('meta[name="twitter:image"]');
        const twCardEl = document.querySelector('meta[name="twitter:card"]');
        const descMetaEl = document.querySelector('meta[name="description"]');
        const favLinkEl = document.querySelector('link[rel~="icon"], link[rel="shortcut icon"], link[rel*="icon"]');
        const robotsMetaEl = document.querySelector('meta[name="robots"], meta[name="googlebot"]');
        const canonicalEl = document.querySelector('link[rel="canonical"]');
        let visibleH1Count = 0;
        let prevHeadingLevel = 0;
        let headingJump = null;
        for (const h of document.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
          if (h.getAttribute("aria-hidden") === "true") continue;
          const style = window.getComputedStyle(h);
          if (style.display === "none" || style.visibility === "hidden") continue;
          const r = h.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          const lvl = Number(h.tagName.slice(1));
          if (lvl === 1) visibleH1Count += 1;
          if (prevHeadingLevel > 0 && lvl - prevHeadingLevel > 1 && !headingJump) {
            headingJump = { from: `h${prevHeadingLevel}`, to: `h${lvl}` };
          }
          prevHeadingLevel = lvl;
        }
        const mainLandmarks = [...document.querySelectorAll('main, [role="main"]')].filter((el) => {
          if (el.getAttribute("aria-hidden") === "true" || el.hidden) return false;
          const st = window.getComputedStyle(el);
          return st.display !== "none" && st.visibility !== "hidden";
        });
        const pageMeta = {
          docTitle: String(document.title || ""),
          ogTitle: ogTitleEl ? ogTitleEl.getAttribute("content") : null,
          ogDescription: ogDescEl ? ogDescEl.getAttribute("content") : null,
          ogSiteName: ogSiteEl ? ogSiteEl.getAttribute("content") : null,
          twitterTitle: twTitleEl ? twTitleEl.getAttribute("content") : null,
          twitterDescription: twDescEl ? twDescEl.getAttribute("content") : null,
          twitterImage: twImgEl ? twImgEl.getAttribute("content") : null,
          twitterCard: twCardEl ? twCardEl.getAttribute("content") : null,
          hasOgImageMeta: Boolean(ogMetaEl),
          ogImage: ogMetaEl ? ogMetaEl.getAttribute("content") : null,
          hasDescriptionMeta: Boolean(descMetaEl),
          description: descMetaEl ? descMetaEl.getAttribute("content") : null,
          hasFaviconLink: Boolean(favLinkEl),
          faviconHref: favLinkEl ? favLinkEl.getAttribute("href") : null,
          robotsContent: robotsMetaEl ? robotsMetaEl.getAttribute("content") : null,
          hasCanonicalLink: Boolean(canonicalEl),
          canonicalHref: canonicalEl ? canonicalEl.getAttribute("href") : null,
          htmlLang: document.documentElement ? (document.documentElement.getAttribute("lang") ?? "") : "",
          visibleH1Count,
          headingJump,
          hasMainLandmark: mainLandmarks.length > 0,
          mainLandmarkCount: mainLandmarks.length,
          hasSensitiveForm: Boolean(document.querySelector('form input[type="password"], form input[type="email"], form input[name*="pass" i], form input[name*="card" i]')),
          metaCsp: document.querySelector('meta[http-equiv="Content-Security-Policy" i]')?.getAttribute("content") ?? null,
          metaReferrerPolicy: document.querySelector('meta[name="referrer" i]')?.getAttribute("content") ?? null
        };

        const missingAutocompleteInputs = [];
        try {
          for (const inputEl of document.querySelectorAll("form input")) {
            if (inputEl.disabled || inputEl.readOnly || inputEl.hidden) continue;
            const rawType = String(inputEl.getAttribute("type") || "text").trim().toLowerCase();
            if (["hidden", "submit", "button", "reset", "checkbox", "radio", "file", "image", "range", "color", "date"].includes(rawType)) continue;
            const st = window.getComputedStyle(inputEl);
            if (st.display === "none" || st.visibility === "hidden" || Number.parseFloat(st.opacity || "1") === 0) continue;
            if (hasHiddenAncestor(inputEl)) continue;
            const rect = inputEl.getBoundingClientRect();
            if (!rect || rect.width <= 0 || rect.height <= 0) continue;
            const hint = `${inputEl.name || ""} ${inputEl.id || ""} ${inputEl.getAttribute("placeholder") || ""}`.toLowerCase();
            let suggestedAutocomplete = null;
            if (rawType === "email" || /(?:^|[\s_-])e?mail(?:$|[\s_-])/.test(hint)) suggestedAutocomplete = "email";
            else if (rawType === "password") suggestedAutocomplete = /(new|confirm|signup|register|create)/.test(hint) ? "new-password" : "current-password";
            else if (rawType === "tel" || /(?:^|[\s_-])(phone|tel|mobile)(?:$|[\s_-])/.test(hint)) suggestedAutocomplete = "tel";
            else if (/(?:^|[\s_-])(full[_-]?name|your[_-]?name|customer[_-]?name)(?:$|[\s_-])/.test(hint)) suggestedAutocomplete = "name";
            else if (/(?:^|[\s_-])(postal|zip)(?:$|[\s_-])/.test(hint)) suggestedAutocomplete = "postal-code";
            else if (/(?:^|[\s_-])(street|address[_-]?line1)(?:$|[\s_-])/.test(hint)) suggestedAutocomplete = "street-address";
            else if (/(?:^|[\s_-])(cc[_-]?number|card[_-]?number)(?:$|[\s_-])/.test(hint)) suggestedAutocomplete = "cc-number";
            if (!suggestedAutocomplete) continue;
            const currentAc = String(inputEl.getAttribute("autocomplete") || "").trim().toLowerCase();
            const isAuthField = rawType === "email" || rawType === "password";
            const missingOrBlocked = !currentAc || (isAuthField && currentAc === "off");
            if (!missingOrBlocked) continue;
            missingAutocompleteInputs.push({
              selector: describeEl(inputEl),
              inputType: rawType,
              currentAutocomplete: currentAc || null,
              suggestedAutocomplete,
              reason: currentAc === "off" ? "autocomplete-disabled-on-auth" : "missing-autocomplete",
              rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
            });
            if (missingAutocompleteInputs.length >= 10) break;
          }
        } catch {}

        let resourceEntries = [];
        try {
          if (typeof performance !== "undefined" && typeof performance.getEntriesByType === "function") {
            resourceEntries = performance.getEntriesByType("resource")
              .slice(0, 300)
              .map((entry) => ({
                name: String(entry.name || ""),
                initiatorType: String(entry.initiatorType || ""),
                transferSize: Number(entry.transferSize || 0),
                encodedBodySize: Number(entry.encodedBodySize || 0),
                decodedBodySize: Number(entry.decodedBodySize || 0)
              }));
          }
        } catch {}

        const domSubresourceUrls = [];
        try {
          for (const el of document.querySelectorAll("img[src], script[src], iframe[src], link[href]")) {
            const rawAttr = el.getAttribute("src") || el.getAttribute("href") || "";
            if (/^http:\/\//i.test(rawAttr.trim())) {
              domSubresourceUrls.push(rawAttr.trim());
            }
          }
        } catch {}

        const clientSecretInputs = [];
        const sameOriginScriptUrls = [];
        try {
          let scIdx = 0;
          const sameOriginScripts = [];
          const seenScriptUrls = new Set();
          for (const scriptEl of document.querySelectorAll("script")) {
            if (scriptEl.src) {
              try {
                const parsed = new URL(scriptEl.src, window.location.href);
                if (parsed.origin === window.location.origin && !seenScriptUrls.has(parsed.href)) {
                  seenScriptUrls.add(parsed.href);
                  sameOriginScripts.push({ href: parsed.href, path: parsed.pathname || "/script.js" });
                  sameOriginScriptUrls.push(parsed.href);
                }
              } catch {}
              continue;
            }
            const txt = String(scriptEl.textContent || "");
            if (!txt.trim()) continue;
            const label = scriptEl.id ? `script#${scriptEl.id}` : `inline-script[${scIdx}]`;
            scIdx += 1;
            clientSecretInputs.push({ source: label, text: txt.slice(0, 65536) });
            if (clientSecretInputs.length >= 24) break;
          }
          for (const ext of sameOriginScripts.slice(0, 8)) {
            try {
              const ctrl = typeof AbortController === "function" ? new AbortController() : null;
              const timer = ctrl ? setTimeout(() => ctrl.abort(), 400) : null;
              const res = await fetch(ext.href, {
                credentials: "same-origin",
                cache: "force-cache",
                ...(ctrl ? { signal: ctrl.signal } : {})
              });
              if (timer) clearTimeout(timer);
              if (res && res.ok) {
                const bundleText = await res.text();
                if (bundleText && /(?:sk_live_|rk_live_|sb_secret_|AKIA|ghp_|github_pat_|sk-ant-|sk-proj-|sk-svcacct-|xox[baprs]-|eyJ|PRIVATE KEY|supabase\.co|sb_publishable_)/i.test(bundleText)) {
                  clientSecretInputs.push({ source: `script:${ext.path}`, text: bundleText.slice(0, 524288) });
                }
              }
            } catch {}
          }
          for (const metaEl of document.querySelectorAll("meta[content]")) {
            const c = String(metaEl.getAttribute("content") || "");
            if (c.length >= 20 && /(?:sk_live_|rk_live_|sb_secret_|AKIA|ghp_|github_pat_|sk-ant-|sk-proj-|xox[baprs]-|eyJ|PRIVATE KEY)/.test(c)) {
              const name = metaEl.getAttribute("name") || metaEl.getAttribute("property") || "meta";
              clientSecretInputs.push({ source: `meta[${name}]`, text: c.slice(0, 4096) });
            }
          }
          const bodySnippet = String(document.body?.innerText || "");
          if (bodySnippet && /(?:sk_live_|rk_live_|sb_secret_|AKIA|ghp_|github_pat_|sk-ant-|sk-proj-|xox[baprs]-|eyJ|PRIVATE KEY)/.test(bodySnippet)) {
            clientSecretInputs.push({ source: "dom-text", text: bodySnippet.slice(0, 65536) });
          }
        } catch {}

        const insecureFormCandidates = [];
        try {
          for (const formEl of document.querySelectorAll("form[action]")) {
            const rawAction = String(formEl.getAttribute("action") || "").trim();
            if (!/^http:\/\//i.test(rawAction)) continue;
            const hasSensitiveField = Boolean(formEl.querySelector('input[type="password"], input[type="email"], input[name*="pass" i], input[name*="card" i], input[name*="token" i]'));
            const r = formEl.getBoundingClientRect();
            const rect = r && r.width > 0 && r.height > 0
              ? { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
              : null;
            insecureFormCandidates.push({
              selector: describeEl(formEl),
              action: rawAction,
              hasSensitiveField,
              ...(rect ? { rect } : {})
            });
            if (insecureFormCandidates.length >= 10) break;
          }
        } catch {}

        let cls = 0;
        const clsSources = [];
        try {
          if (
            typeof PerformanceObserver === "function" &&
            Array.isArray(PerformanceObserver.supportedEntryTypes) &&
            PerformanceObserver.supportedEntryTypes.includes("layout-shift")
          ) {
            const rawShifts = await new Promise((resolveShifts) => {
              const collected = [];
              let settled = false;
              let obs = null;
              const finish = () => {
                if (settled) return;
                settled = true;
                try { obs?.disconnect(); } catch {}
                resolveShifts(collected);
              };
              try {
                obs = new PerformanceObserver((list) => {
                  for (const entry of list.getEntries()) collected.push(entry);
                });
                obs.observe({ type: "layout-shift", buffered: true });
                setTimeout(() => {
                  try {
                    const extra = obs?.takeRecords?.() ?? [];
                    for (const entry of extra) collected.push(entry);
                  } catch {}
                  finish();
                }, 40);
              } catch {
                finish();
              }
            });
            let maxSession = 0;
            let sessionValue = 0;
            let firstTs = null;
            let prevTs = null;
            const seenSrc = new Set();
            for (const entry of rawShifts) {
              if (!entry || entry.hadRecentInput) continue;
              const val = Number(entry.value ?? 0);
              if (!Number.isFinite(val) || val <= 0) continue;
              const ts = Number(entry.startTime ?? 0);
              if (firstTs !== null && prevTs !== null && ts - prevTs < 1000 && ts - firstTs < 5000) {
                sessionValue += val;
              } else {
                firstTs = ts;
                sessionValue = val;
              }
              prevTs = ts;
              if (sessionValue > maxSession) maxSession = sessionValue;
              if (Array.isArray(entry.sources)) {
                for (const src of entry.sources) {
                  if (clsSources.length >= 3) break;
                  const node = src?.node;
                  if (node && node.nodeType === 1) {
                    const sel = describeEl(node);
                    if (!seenSrc.has(sel)) {
                      seenSrc.add(sel);
                      clsSources.push(sel);
                    }
                  }
                }
              }
            }
            cls = Number(maxSession.toFixed(4));
          }
        } catch {}

        let webVitals = { lcpMs: null, lcpElement: null, lcpTag: null, lcpLazyLoaded: false, lcpFetchPriority: null, lcpRect: null, ttfbMs: null };
        try {
          if (typeof performance !== "undefined" && typeof performance.getEntriesByType === "function") {
            const nav = performance.getEntriesByType("navigation")[0];
            if (nav && Number.isFinite(Number(nav.responseStart))) {
              const start = Number(nav.requestStart || 0);
              const diff = Number(nav.responseStart) - (start > 0 && start <= Number(nav.responseStart) ? start : 0);
              webVitals.ttfbMs = Math.max(0, Math.round(diff));
            }
          }
        } catch {}
        try {
          if (
            typeof PerformanceObserver === "function" &&
            Array.isArray(PerformanceObserver.supportedEntryTypes) &&
            PerformanceObserver.supportedEntryTypes.includes("largest-contentful-paint")
          ) {
            const lcpEntries = await new Promise((resolveLcp) => {
              const collected = [];
              let settled = false;
              let obs = null;
              const finish = () => {
                if (settled) return;
                settled = true;
                try { obs?.disconnect(); } catch {}
                resolveLcp(collected);
              };
              try {
                obs = new PerformanceObserver((list) => {
                  for (const entry of list.getEntries()) collected.push(entry);
                });
                obs.observe({ type: "largest-contentful-paint", buffered: true });
                setTimeout(() => {
                  try {
                    const extra = obs?.takeRecords?.() ?? [];
                    for (const entry of extra) collected.push(entry);
                  } catch {}
                  finish();
                }, 40);
              } catch {
                finish();
              }
            });
            const lastLcp = lcpEntries.length > 0 ? lcpEntries[lcpEntries.length - 1] : null;
            if (lastLcp) {
              const rawTime = Number(lastLcp.renderTime || lastLcp.loadTime || lastLcp.startTime || 0);
              if (Number.isFinite(rawTime) && rawTime > 0) {
                webVitals.lcpMs = Math.round(rawTime);
              }
              const el = lastLcp.element;
              if (el && el.nodeType === 1) {
                webVitals.lcpElement = describeEl(el);
                webVitals.lcpTag = el.tagName ? el.tagName.toLowerCase() : null;
                if (webVitals.lcpTag === "img") {
                  webVitals.lcpLazyLoaded = String(el.getAttribute("loading") || "").trim().toLowerCase() === "lazy";
                  webVitals.lcpFetchPriority = el.getAttribute("fetchpriority") || null;
                }
                const lr = el.getBoundingClientRect?.();
                if (lr && lr.width > 0 && lr.height > 0) {
                  webVitals.lcpRect = {
                    x: Math.round(lr.left),
                    y: Math.round(lr.top),
                    width: Math.round(lr.width),
                    height: Math.round(lr.height)
                  };
                }
              }
            }
          }
        } catch {}

        // 6) Deterministic AI Slop & UI Focus signal collection (zero LLM cost)
        const slopUiLabels = [];
        const slopBodyTexts = [];
        let aboveFoldPillCount = 0;
        let maxSiblingPillCluster = null;
        const duplicateCards = [];
        try {
          const SLOP_SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "CODE", "PRE", "TEXTAREA", "SVG"]);
          const isInCodeEl = (el) => {
            let cur = el;
            while (cur && cur.nodeType === 1) {
              if (SLOP_SKIP_TAGS.has(cur.tagName)) return true;
              cur = cur.parentElement;
            }
            return false;
          };
          const vpH = window.innerHeight || 800;

          const labelNodes = document.querySelectorAll("h1,h2,h3,button,a,[role='button'],[role='tab'],summary,label");
          for (const el of labelNodes) {
            if (slopUiLabels.length >= 160) break;
            if (isInCodeEl(el)) continue;
            const rect = el.getBoundingClientRect();
            const st = window.getComputedStyle(el);
            if (!isVisible(el, st, rect) || hasHiddenAncestor(el)) continue;
            const txt = String(el.innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
            if (!txt || txt.length > 140) continue;
            slopUiLabels.push({
              tag: el.tagName.toLowerCase(),
              selector: describeEl(el),
              text: txt,
              rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
            });
          }

          const bodyNodes = document.querySelectorAll("p,li,blockquote,figcaption,td,dd,span");
          for (const el of bodyNodes) {
            if (slopBodyTexts.length >= 160) break;
            if (isInCodeEl(el) || el.children.length > 3) continue;
            const rect = el.getBoundingClientRect();
            const st = window.getComputedStyle(el);
            if (!isVisible(el, st, rect) || hasHiddenAncestor(el)) continue;
            const txt = String(el.innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
            if (txt.length < 4 || txt.length > 260) continue;
            slopBodyTexts.push({
              tag: el.tagName.toLowerCase(),
              selector: describeEl(el),
              text: txt,
              rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
            });
          }

          const pillParents = new Map();
          const pillCandidates = document.querySelectorAll("span,div,a,button,li");
          let pillScanned = 0;
          for (const el of pillCandidates) {
            if (++pillScanned > 500) break;
            if (isInCodeEl(el)) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width < 24 || rect.width > 260 || rect.height < 14 || rect.height > 36) continue;
            const st = window.getComputedStyle(el);
            if (!isVisible(el, st, rect) || hasHiddenAncestor(el)) continue;
            const br = Number.parseFloat(st.borderTopLeftRadius || "0");
            const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
            const hasBg = st.backgroundColor && st.backgroundColor !== "rgba(0, 0, 0, 0)" && st.backgroundColor !== "transparent";
            const hasBorder = Number.parseFloat(st.borderTopWidth || "0") > 0;
            const isPillStyled = (br >= 12 || /\b(pill|chip|badge|tag)\b/.test(cls)) && (hasBg || hasBorder);
            const txt = String(el.innerText ?? "").replace(/\s+/g, " ").trim();
            if (!isPillStyled || !txt || txt.length > 40) continue;
            if (rect.top >= 0 && rect.top < vpH) aboveFoldPillCount += 1;
            const parent = el.parentElement;
            if (parent) {
              pillParents.set(parent, (pillParents.get(parent) || 0) + 1);
            }
          }
          for (const [parent, count] of pillParents.entries()) {
            if (!maxSiblingPillCluster || count > maxSiblingPillCluster.count) {
              const pr = parent.getBoundingClientRect();
              maxSiblingPillCluster = {
                count,
                selector: describeEl(parent),
                rect: { x: Math.round(pr.left), y: Math.round(pr.top), width: Math.round(pr.width), height: Math.round(pr.height) }
              };
            }
          }

          const containers = document.querySelectorAll("section,ul,ol,div,main");
          let contScanned = 0;
          for (const cont of containers) {
            if (++contScanned > 120 || duplicateCards.length >= 3) break;
            if (cont.children.length < 3 || cont.children.length > 24) continue;
            const counts = new Map();
            for (const child of cont.children) {
              if (isInCodeEl(child)) continue;
              const cr = child.getBoundingClientRect();
              const cs = window.getComputedStyle(child);
              if (!isVisible(child, cs, cr)) continue;
              const t = String(child.innerText ?? "").replace(/\s+/g, " ").trim();
              if (t.length < 24 || t.length > 320) continue;
              counts.set(t, (counts.get(t) || 0) + 1);
            }
            for (const [sample, count] of counts.entries()) {
              if (count >= 3) {
                const cr = cont.getBoundingClientRect();
                duplicateCards.push({
                  count,
                  selector: describeEl(cont),
                  sample: sample.slice(0, 80),
                  rect: { x: Math.round(cr.left), y: Math.round(cr.top), width: Math.round(cr.width), height: Math.round(cr.height) }
                });
                break;
              }
            }
          }
        } catch {}

        const slopSignals = { uiLabels: slopUiLabels, bodyTexts: slopBodyTexts, aboveFoldPillCount, maxSiblingPillCluster, duplicateCards };
        return { broken, overflow, cls, clsSources, webVitals, clippedElements, occludedCtas, lowContrastElements, brokenCopyElements, smallTargets, unlabeledControls, deadLinks, missingAltImages, missingFocusOutlines, missingAutocompleteInputs, pageMeta, resourceEntries, domSubresourceUrls, clientSecretInputs, sameOriginScriptUrls, insecureFormCandidates, slopSignals };
      }).catch(() => ({
        broken: 0,
        overflow: 0,
        cls: 0,
        clsSources: [],
        webVitals: { lcpMs: null, lcpElement: null, lcpTag: null, lcpLazyLoaded: false, lcpFetchPriority: null, lcpRect: null, ttfbMs: null },
        clippedElements: [],
        occludedCtas: [],
        lowContrastElements: [],
        brokenCopyElements: [],
        smallTargets: [],
        unlabeledControls: [],
        deadLinks: [],
        missingAltImages: [],
        missingFocusOutlines: [],
        missingAutocompleteInputs: [],
        pageMeta: null,
        resourceEntries: [],
        domSubresourceUrls: [],
        clientSecretInputs: [],
        sameOriginScriptUrls: [],
        insecureFormCandidates: []
      }));
      if (typeof domStats === "number") {
        brokenImages = domStats;
      } else if (domStats && typeof domStats === "object") {
        brokenImages = Number(domStats.broken ?? 0);
        overflowPx = Number(domStats.overflow ?? 0);
        cls = Number.isFinite(Number(domStats.cls)) ? Number(Number(domStats.cls).toFixed(4)) : 0;
        clsSources = Array.isArray(domStats.clsSources) ? domStats.clsSources.slice(0, 3) : [];
        const clippedElements = Array.isArray(domStats.clippedElements) ? domStats.clippedElements : [];
        const occludedCtas = Array.isArray(domStats.occludedCtas) ? domStats.occludedCtas : [];
        const lowContrastElements = Array.isArray(domStats.lowContrastElements) ? domStats.lowContrastElements : [];
        const brokenCopyElements = Array.isArray(domStats.brokenCopyElements) ? domStats.brokenCopyElements : [];
        const smallTargets = Array.isArray(domStats.smallTargets) ? domStats.smallTargets : [];
        const unlabeledControls = Array.isArray(domStats.unlabeledControls) ? domStats.unlabeledControls : [];
        const deadLinks = Array.isArray(domStats.deadLinks) ? domStats.deadLinks : [];
        const missingAltImages = Array.isArray(domStats.missingAltImages) ? domStats.missingAltImages : [];
        const missingFocusOutlines = Array.isArray(domStats.missingFocusOutlines) ? domStats.missingFocusOutlines : [];
        const missingAutocompleteInputs = Array.isArray(domStats.missingAutocompleteInputs) ? domStats.missingAutocompleteInputs : [];
        const rawVitals = domStats.webVitals && typeof domStats.webVitals === "object" ? domStats.webVitals : {};
        const webVitals = {
          lcpMs: Number.isFinite(Number(rawVitals.lcpMs)) && rawVitals.lcpMs !== null ? Math.round(Number(rawVitals.lcpMs)) : null,
          lcpElement: rawVitals.lcpElement ? String(rawVitals.lcpElement) : null,
          lcpTag: rawVitals.lcpTag ? String(rawVitals.lcpTag) : null,
          lcpLazyLoaded: Boolean(rawVitals.lcpLazyLoaded),
          lcpFetchPriority: rawVitals.lcpFetchPriority ? String(rawVitals.lcpFetchPriority) : null,
          ...(rawVitals.lcpRect ? { lcpRect: rawVitals.lcpRect } : {}),
          ttfbMs: Number.isFinite(Number(rawVitals.ttfbMs)) && rawVitals.ttfbMs !== null ? Math.round(Number(rawVitals.ttfbMs)) : null
        };
        const launchMetaIssues = domStats.pageMeta
          ? classifyLaunchMeta({ ...domStats.pageMeta, pageUrl: finalUrl, strict: Boolean(strictLaunchMeta) })
          : [];
        const seoStructureIssues = domStats.pageMeta
          ? classifySeoStructure({ ...domStats.pageMeta, pageUrl: finalUrl, strict: Boolean(strictLaunchMeta) })
          : [];
        const resourceEntries = Array.isArray(domStats.resourceEntries) ? domStats.resourceEntries : [];
        const heavyAssets = classifyHeavyAssets(resourceEntries);
        const mixedContentItems = classifyMixedContent({
          pageUrl: finalUrl,
          resourceUrls: resourceEntries.map((e) => e?.name),
          domSubresourceUrls: Array.isArray(domStats.domSubresourceUrls) ? domStats.domSubresourceUrls : []
        });
        const secretInputs = Array.isArray(domStats.clientSecretInputs) ? domStats.clientSecretInputs : [];
        const leakedSecrets = classifyClientSecrets(secretInputs);
        const insecureForms = classifyInsecureForms({
          pageUrl: finalUrl,
          forms: Array.isArray(domStats.insecureFormCandidates) ? domStats.insecureFormCandidates : [],
          strict: Boolean(strictSecurityProbes)
        });
        const supabaseConfig = detectSupabaseClientConfig(secretInputs);
        let securityProbes = [];
        if (probeSecurity) {
          const scriptUrls = Array.isArray(domStats.sameOriginScriptUrls) ? domStats.sameOriginScriptUrls : [];
          let cacheKey = null;
          try {
            cacheKey = `${new URL(finalUrl).origin}|${supabaseConfig.projectUrl || ""}|${scriptUrls.slice(0, 3).join(",")}`;
          } catch {
            cacheKey = `${finalUrl}|${supabaseConfig.projectUrl || ""}`;
          }
          if (securityProbeCache && securityProbeCache.has(cacheKey)) {
            securityProbes = securityProbeCache.get(cacheKey);
          } else {
            const probed = await runActiveSecurityProbes({
              pageUrl: finalUrl,
              supabaseConfig,
              sameOriginScriptUrls: scriptUrls,
              strict: Boolean(strictSecurityProbes),
              fetchImpl
            });
            securityProbes = Array.isArray(probed?.findings) ? probed.findings : [];
            if (securityProbeCache) securityProbeCache.set(cacheKey, securityProbes);
          }
        }
        const liveCookies = typeof context.cookies === "function"
          ? await context.cookies().catch(() => [])
          : [];
        const hasAuthCookies = Array.isArray(liveCookies) && liveCookies.some((c) => isAuthCookieName(c?.name));
        const secHeaderEval = classifySecurityHeaders({
          pageUrl: finalUrl,
          headers: responseHeaders,
          metaCsp: domStats.pageMeta?.metaCsp || "",
          metaReferrerPolicy: domStats.pageMeta?.metaReferrerPolicy || "",
          hasSensitiveForm: Boolean(domStats.pageMeta?.hasSensitiveForm),
          hasAuthCookies,
          strict: Boolean(strictSecurityProbes)
        });
        const securityHeaders = secHeaderEval.summary;
        const missingSecurityHeaders = secHeaderEval.findings;
        const insecureCookies = classifyInsecureCookies({
          pageUrl: finalUrl,
          cookies: liveCookies,
          strict: Boolean(strictSecurityProbes)
        });
        let launchReadiness = { inspected: false, hasRobotsTxt: false, blocksAllCrawlers: false, hasSitemapDirective: false, hasLlmsTxt: false };
        try {
          const lrOrigin = new URL(finalUrl).origin;
          const lrKey = `${lrOrigin}|${Boolean(strictSecurityProbes)}`;
          if (launchReadinessCache && launchReadinessCache.has(lrKey)) {
            launchReadiness = launchReadinessCache.get(lrKey);
          } else {
            const rawLr = await inspectLaunchReadiness({
              pageUrl: finalUrl,
              strict: Boolean(strictSecurityProbes),
              fetchImpl
            });
            launchReadiness = {
              inspected: Boolean(rawLr.inspected),
              hasRobotsTxt: Boolean(rawLr.hasRobotsTxt),
              blocksAllCrawlers: Boolean(rawLr.blocksAllCrawlers),
              hasSitemapDirective: Boolean(rawLr.hasSitemapDirective),
              hasLlmsTxt: Boolean(rawLr.hasLlmsTxt)
            };
            if (launchReadinessCache) launchReadinessCache.set(lrKey, launchReadiness);
          }
        } catch {}
        const socialPreview = domStats.pageMeta
          ? buildSocialPreview({ ...domStats.pageMeta, pageUrl: finalUrl })
          : null;
        const slopEval = classifySlopFindings(domStats.slopSignals || {});
        domAudit = {
          clippedCount: clippedElements.length,
          occludedCount: occludedCtas.length,
          lowContrastCount: lowContrastElements.length,
          brokenCopyCount: brokenCopyElements.length,
          smallTargetCount: smallTargets.length,
          unlabeledControlCount: unlabeledControls.length,
          deadLinkCount: deadLinks.length,
          launchMetaIssueCount: launchMetaIssues.length,
          seoStructureCount: seoStructureIssues.length,
          missingAltCount: missingAltImages.length,
          missingFocusOutlineCount: missingFocusOutlines.length,
          keyboardTrapCount: 0,
          heavyAssetCount: heavyAssets.length,
          mixedContentCount: mixedContentItems.length,
          leakedSecretCount: leakedSecrets.length,
          insecureFormCount: insecureForms.length,
          supabaseDetected: Boolean(supabaseConfig.detected),
          supabaseProjectUrl: supabaseConfig.projectUrl || null,
          securityProbeCount: securityProbes.length,
          missingSecurityHeaderCount: missingSecurityHeaders.length,
          insecureCookieCount: insecureCookies.length,
          robotsDisallowAll: Boolean(launchReadiness.blocksAllCrawlers),
          missingAutocompleteCount: missingAutocompleteInputs.length,
          slopCount: slopEval.findings.length,
          focusScore: slopEval.focusScore,
          webVitals,
          securityHeaders,
          launchReadiness,
          socialPreview,
          clippedElements,
          occludedCtas,
          lowContrastElements,
          brokenCopyElements,
          smallTargets,
          unlabeledControls,
          deadLinks,
          launchMetaIssues,
          seoStructureIssues,
          missingAltImages,
          missingFocusOutlines,
          keyboardTraps: [],
          heavyAssets,
          mixedContentItems,
          leakedSecrets,
          insecureForms,
          securityProbes,
          missingSecurityHeaders,
          insecureCookies,
          missingAutocompleteInputs,
          slopFindings: slopEval.findings
        };
      }

      if (checkKeyboard) {
        const kbAudit = await runKeyboardFocusAudit(page);
        domAudit.keyboardTraps = kbAudit.keyboardTraps;
        domAudit.keyboardTrapCount = kbAudit.keyboardTraps.length;
      }

      if (freezeAnimations || maskSelectors.length > 0) {
        await page.evaluate(async ({ freeze, selectors }) => {
          if (freeze) {
            const style = document.createElement("style");
            style.setAttribute("data-proofrun-freeze", "true");
            style.textContent = [
              "*, *::before, *::after {",
              "  animation: none !important;",
              "  transition: none !important;",
              "  scroll-behavior: auto !important;",
              "  caret-color: transparent !important;",
              "}"
            ].join("\n");
            (document.head || document.documentElement).appendChild(style);
            if (typeof document.getAnimations === "function") {
              for (const anim of document.getAnimations()) {
                try {
                  anim.currentTime = 0;
                  anim.pause();
                } catch {}
              }
            }
          }
          if (Array.isArray(selectors) && selectors.length > 0) {
            const root = document.body || document.documentElement;
            for (const selector of selectors) {
              let nodes = [];
              try {
                nodes = [...document.querySelectorAll(selector)];
              } catch {
                continue;
              }
              for (const el of nodes) {
                const rect = el.getBoundingClientRect();
                if (!rect || rect.width <= 0 || rect.height <= 0) continue;
                const left = Math.floor(rect.left + window.scrollX);
                const top = Math.floor(rect.top + window.scrollY);
                const width = Math.ceil(rect.right + window.scrollX) - left;
                const height = Math.ceil(rect.bottom + window.scrollY) - top;
                const box = document.createElement("div");
                box.setAttribute("data-proofrun-mask", "true");
                box.style.position = "absolute";
                box.style.left = `${left}px`;
                box.style.top = `${top}px`;
                box.style.width = `${width}px`;
                box.style.height = `${height}px`;
                box.style.background = "#e5e8eb";
                box.style.pointerEvents = "none";
                box.style.zIndex = "2147483647";
                root.appendChild(box);
              }
            }
          }
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        }, { freeze: Boolean(freezeAnimations), selectors: maskSelectors }).catch(() => {});
      }
    }
  } catch (caught) {
    status = "FAILED";
    error = caught?.message ?? String(caught);
  }

  await page.screenshot({ path: screenshotPath, fullPage });
  const pngBytes = await readFile(screenshotPath);
  const pixelCheck = analyzePngPixels(pngBytes);
  if (pixelCheck.isBlank && status === "PASSED") {
    status = "FAILED";
    error = `Blank screen detected (${(pixelCheck.dominantColorRatio * 100).toFixed(1)}% uniform)`;
  }

  await context.close();

  return {
    id,
    labelKo,
    labelEn,
    url: finalUrl,
    title,
    viewport,
    status,
    error,
    httpStatus,
    brokenImages,
    overflowPx,
    cls,
    clsSources,
    domAudit,
    consoleErrors,
    networkFailures,
    pixelCheck,
    pngBytes,
    screenshotSha256: sha(pngBytes),
    durationMs: Date.now() - started
  };
}

export async function captureVisualBaseline(rawUrl, {
  repo = process.cwd(),
  outDir = null,
  mobile = true,
  fullPage = false,
  timeoutMs = 20_000,
  waitMs = 250,
  freezeAnimations = false,
  maskSelectors = [],
  clickSelectors = [],
  flowSteps = [],
  colorScheme = null,
  extraHeaders = null,
  headers = null,
  cookies = [],
  storageState = null,
  viewports = null,
  launcher = null,
  browserPath = null,
  checkKeyboard = false
} = {}) {
  const url = validateCheckUrl(rawUrl);
  const resolvedColorScheme = normalizeColorScheme(colorScheme);
  const resolvedMaskSelectors = normalizeMaskSelectors(maskSelectors);
  const resolvedClickSelectors = normalizeClickSelectors(clickSelectors);
  const resolvedFlowSteps = normalizeFlowSteps(flowSteps);
  const resolvedExtraHeaders = normalizeExtraHeaders(extraHeaders ?? headers);
  const resolvedCookies = normalizeCookies(cookies);
  const resolvedFreeze = Boolean(freezeAnimations);
  const absRepo = resolve(repo);
  const loadedStorageState = storageState ? await loadStorageState(storageState, { repo: absRepo }) : null;
  const absOut = outDir ? resolve(absRepo, String(outDir)) : join(absRepo, ".proofrun", "baseline");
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

  const targets = normalizeViewportSurfaces(viewports, { mobile });
  const surfaces = [];
  try {
    for (const s of targets) {
      const filename = `${s.id}.png`;
      const captured = await capturePageSurface(browser, {
        ...s,
        url,
        screenshotPath: join(screensDir, filename),
        fullPage,
        timeoutMs,
        waitMs,
        freezeAnimations: resolvedFreeze,
        maskSelectors: resolvedMaskSelectors,
        clickSelectors: resolvedClickSelectors,
        flowSteps: resolvedFlowSteps,
        colorScheme: resolvedColorScheme,
        extraHeaders: resolvedExtraHeaders,
        cookies: resolvedCookies,
        storageState: loadedStorageState,
        checkKeyboard: Boolean(checkKeyboard)
      });
      surfaces.push({
        id: captured.id,
        labelKo: captured.labelKo,
        labelEn: captured.labelEn,
        url: captured.url,
        title: captured.title,
        viewport: captured.viewport,
        status: captured.status,
        error: captured.error,
        httpStatus: captured.httpStatus,
        brokenImages: captured.brokenImages,
        overflowPx: captured.overflowPx,
        domAudit: captured.domAudit,
        consoleErrors: captured.consoleErrors,
        networkFailures: captured.networkFailures,
        pixelCheck: captured.pixelCheck,
        screenshot: `screens/${filename}`,
        screenshotSha256: captured.screenshotSha256,
        durationMs: captured.durationMs
      });
    }
  } finally {
    await browser.close();
  }

  const manifest = {
    schemaVersion: "0.1",
    kind: "proofrun-visual-baseline",
    url,
    capturedAt: new Date().toISOString(),
    fingerprint: fp,
    runtime: { adapter: resolvedBrowser.engine, browser: resolvedBrowser.browserName },
    captureOptions: {
      freezeAnimations: resolvedFreeze,
      maskSelectors: resolvedMaskSelectors,
      colorScheme: resolvedColorScheme,
      ...(resolvedClickSelectors.length > 0 ? { clickSelectors: resolvedClickSelectors } : {}),
      ...(resolvedFlowSteps.length > 0 ? { flowSteps: resolvedFlowSteps } : {}),
      ...(Object.keys(resolvedExtraHeaders).length > 0 ? { extraHeaderNames: Object.keys(resolvedExtraHeaders) } : {}),
      ...(resolvedCookies.length > 0 ? { cookieNames: resolvedCookies.map((c) => c.name) } : {})
    },
    surfaces
  };
  const baselinePath = join(absOut, "baseline.json");
  await writeFile(baselinePath, json(manifest), "utf8");
  return { manifest, baselinePath, outDir: absOut };
}

export function collectSurfaceIssues(after, options = {}) {
  const strictSlop = Boolean(options?.strictSlop);
  const issues = [];
  if (after.pixelCheck?.isBlank) {
    issues.push({
      kind: "blank",
      titleKo: "빈 화면 감지",
      titleEn: "Blank screen detected",
      raw: `${(after.pixelCheck.dominantColorRatio * 100).toFixed(1)}% ${after.pixelCheck.dominantColorHex}`
    });
  }
  if (after.overflowPx > 2) {
    issues.push({
      kind: "overflow",
      titleKo: `가로 레이아웃 넘침 +${after.overflowPx}px`,
      titleEn: `Horizontal overflow +${after.overflowPx}px`,
      raw: `scrollWidth exceeds viewport ${after.viewport.width}px by ${after.overflowPx}px`
    });
  }
  if (after.brokenImages > 0) {
    issues.push({
      kind: "broken-image",
      titleKo: `깨진 이미지 ${after.brokenImages}개`,
      titleEn: `${after.brokenImages} broken image`,
      raw: `${after.brokenImages} <img> elements with naturalWidth === 0`
    });
  }
  const occludedCtas = after.domAudit?.occludedCtas ?? [];
  if (occludedCtas.length > 0) {
    const first = occludedCtas[0];
    const cx = first.rect ? Math.round(first.rect.x + first.rect.width / 2) : 0;
    const cy = first.rect ? Math.round(first.rect.y + first.rect.height / 2) : 0;
    issues.push({
      kind: "cta-occluded",
      titleKo: `클릭 버튼 가려짐 ${occludedCtas.length}개`,
      titleEn: `${occludedCtas.length} occluded CTA button${occludedCtas.length === 1 ? "" : "s"}`,
      raw: `cta-occluded: ${first.selector}${first.text ? ` ("${first.text}")` : ""} covered by ${first.occludedBy} at ${cx},${cy}`
    });
  }
  const clippedElements = after.domAudit?.clippedElements ?? [];
  if (clippedElements.length > 0) {
    const first = clippedElements[0];
    issues.push({
      kind: "text-clipped",
      titleKo: `텍스트 잘림 감지 ${clippedElements.length}개`,
      titleEn: `${clippedElements.length} clipped text element${clippedElements.length === 1 ? "" : "s"}`,
      raw: `text-clipped: ${first.selector}${first.text ? ` ("${first.text}")` : ""} overflow +${first.overflowPx}px (${first.axis})`
    });
  }
  const lowContrastElements = after.domAudit?.lowContrastElements ?? [];
  if (lowContrastElements.length > 0) {
    const first = lowContrastElements[0];
    issues.push({
      kind: "low-contrast",
      titleKo: `텍스트 대비 부족 ${lowContrastElements.length}개`,
      titleEn: `${lowContrastElements.length} low-contrast text element${lowContrastElements.length === 1 ? "" : "s"}`,
      raw: `low-contrast: ${first.selector}${first.text ? ` ("${first.text}")` : ""} ratio ${first.contrastRatio}:1 < ${first.requiredRatio}:1 (${first.foreground} on ${first.background})`
    });
  }
  const brokenCopyElements = after.domAudit?.brokenCopyElements ?? [];
  if (brokenCopyElements.length > 0) {
    const first = brokenCopyElements[0];
    issues.push({
      kind: "broken-copy",
      titleKo: `깨진 텍스트 토큰 노출 ${brokenCopyElements.length}개`,
      titleEn: `${brokenCopyElements.length} broken text token leak${brokenCopyElements.length === 1 ? "" : "s"}`,
      raw: `broken-copy: ${first.selector} leaked "${first.token}" in "${first.text}"`
    });
  }
  const smallTargets = after.domAudit?.smallTargets ?? [];
  if (smallTargets.length > 0) {
    const first = smallTargets[0];
    issues.push({
      kind: "small-target",
      titleKo: `터치 타깃 크기 부족 ${smallTargets.length}개`,
      titleEn: `${smallTargets.length} undersized touch target${smallTargets.length === 1 ? "" : "s"}`,
      raw: `small-target: ${first.selector}${first.text ? ` ("${first.text}")` : ""} size ${first.width}×${first.height}px < ${first.minPx ?? 24}×${first.minPx ?? 24}px`
    });
  }
  const unlabeledControls = after.domAudit?.unlabeledControls ?? [];
  if (unlabeledControls.length > 0) {
    const first = unlabeledControls[0];
    issues.push({
      kind: "unlabeled-control",
      titleKo: `접근성 라벨 누락 ${unlabeledControls.length}개`,
      titleEn: `${unlabeledControls.length} unlabeled interactive control${unlabeledControls.length === 1 ? "" : "s"}`,
      raw: `unlabeled-control: ${first.selector} (${first.role}) missing accessible name`
    });
  }
  const deadLinks = after.domAudit?.deadLinks ?? [];
  if (deadLinks.length > 0) {
    const first = deadLinks[0];
    issues.push({
      kind: "dead-link",
      titleKo: `죽은 플레이스홀더 링크 ${deadLinks.length}개`,
      titleEn: `${deadLinks.length} dead placeholder link${deadLinks.length === 1 ? "" : "s"}`,
      raw: `dead-link: ${first.selector}${first.text ? ` ("${first.text}")` : ""} has placeholder href="${first.href}" (${first.reason})`
    });
  }
  const launchMetaIssues = after.domAudit?.launchMetaIssues ?? [];
  if (launchMetaIssues.length > 0) {
    const first = launchMetaIssues[0];
    issues.push({
      kind: "launch-meta",
      titleKo: `배포 메타/공유 카드 설정 누락 ${launchMetaIssues.length}개`,
      titleEn: `${launchMetaIssues.length} launch metadata / social preview issue${launchMetaIssues.length === 1 ? "" : "s"}`,
      raw: `launch-meta: ${first.selector} (${first.reason})${first.value ? ` value="${first.value}"` : ""}`
    });
  }
  const seoStructureIssues = after.domAudit?.seoStructureIssues ?? [];
  const seenSeoKinds = new Set();
  for (const item of seoStructureIssues) {
    if (!item?.kind || seenSeoKinds.has(item.kind)) continue;
    seenSeoKinds.add(item.kind);
    const titles = {
      "noindex-block": ["검색 색인 차단(noindex) 감지", "Search indexing blocked by robots noindex"],
      "missing-canonical": ["Canonical URL 태그 누락", "Missing rel=\"canonical\" link tag"],
      "heading-hierarchy": ["제목(H1~H6) 계층 구조 깨짐", "Broken heading hierarchy (H1-H6)"],
      "missing-html-lang": ["<html lang> 속성 누락", "Missing <html lang> attribute"],
      "missing-main-landmark": ["<main> 랜드마크 구조 누락/중복", "Missing or duplicate <main> landmark"]
    };
    const [titleKo, titleEn] = titles[item.kind] ?? ["SEO/문서 구조 문제", "SEO / document structure issue"];
    issues.push({
      kind: item.kind,
      titleKo,
      titleEn,
      raw: `${item.kind}: ${item.selector} (${item.reason})${item.value ? ` value="${item.value}"` : ""}`
    });
  }
  const missingAltImages = after.domAudit?.missingAltImages ?? [];
  if (missingAltImages.length > 0) {
    const first = missingAltImages[0];
    issues.push({
      kind: "missing-alt",
      titleKo: `대체 텍스트(alt) 누락 이미지 ${missingAltImages.length}개`,
      titleEn: `${missingAltImages.length} image${missingAltImages.length === 1 ? "" : "s"} missing alt attribute`,
      raw: `missing-alt: ${first.selector}${first.src ? ` src="${first.src}"` : ""} missing alt attribute`
    });
  }
  const missingFocusOutlines = after.domAudit?.missingFocusOutlines ?? [];
  if (missingFocusOutlines.length > 0) {
    const first = missingFocusOutlines[0];
    issues.push({
      kind: "focus-outline",
      titleKo: `키보드 포커스 테두리 제거됨 ${missingFocusOutlines.length}개`,
      titleEn: `${missingFocusOutlines.length} control${missingFocusOutlines.length === 1 ? "" : "s"} with removed focus outline`,
      raw: `focus-outline: ${first.selector}${first.text ? ` ("${first.text}")` : ""} (${first.reason})`
    });
  }
  const keyboardTraps = after.domAudit?.keyboardTraps ?? [];
  if (keyboardTraps.length > 0) {
    const first = keyboardTraps[0];
    issues.push({
      kind: "keyboard-trap",
      titleKo: `키보드 포커스 트랩/도달 불가 ${keyboardTraps.length}건`,
      titleEn: `${keyboardTraps.length} keyboard focus ${first.reason === "no-reachable-controls" ? "unreachability" : "trap"} issue${keyboardTraps.length === 1 ? "" : "s"}`,
      raw: `keyboard-trap: ${first.selector}${first.text ? ` ("${first.text}")` : ""} (${first.reason})`
    });
  }
  const heavyAssets = after.domAudit?.heavyAssets ?? [];
  if (heavyAssets.length > 0) {
    const first = heavyAssets[0];
    const kb = Math.round(first.bytes / 1024);
    issues.push({
      kind: "heavy-asset",
      titleKo: `대용량 이미지/JS 번들 감지 ${heavyAssets.length}개 (${kb}KB)`,
      titleEn: `${heavyAssets.length} oversized ${first.resourceType} asset${heavyAssets.length === 1 ? "" : "s"} (${kb}KB)`,
      raw: `heavy-asset: ${first.resourceType} ${first.url} is ${first.bytes} bytes (${kb}KB, ${first.basis}) > ${first.thresholdBytes}`
    });
  }
  const mixedContentItems = after.domAudit?.mixedContentItems ?? [];
  if (mixedContentItems.length > 0) {
    const first = mixedContentItems[0];
    issues.push({
      kind: "mixed-content",
      titleKo: `HTTPS 페이지 내 비보안 HTTP 리소스 ${mixedContentItems.length}개`,
      titleEn: `${mixedContentItems.length} insecure HTTP mixed-content resource${mixedContentItems.length === 1 ? "" : "s"}`,
      raw: `mixed-content: ${first.url} (${first.source})`
    });
  }
  const leakedSecrets = after.domAudit?.leakedSecrets ?? [];
  if (leakedSecrets.length > 0) {
    const first = leakedSecrets[0];
    issues.push({
      kind: "leaked-secret",
      titleKo: `클라이언트 노출 시크릿/API 키 ${leakedSecrets.length}건 (${first.provider})`,
      titleEn: `${leakedSecrets.length} leaked client secret${leakedSecrets.length === 1 ? "" : "s"} (${first.provider})`,
      raw: `leaked-secret: ${first.provider} in ${first.source} (${first.masked})`
    });
  }
  const insecureForms = after.domAudit?.insecureForms ?? [];
  if (insecureForms.length > 0) {
    const first = insecureForms[0];
    issues.push({
      kind: "insecure-form",
      titleKo: `비보안 HTTP 폼 전송 ${insecureForms.length}건`,
      titleEn: `${insecureForms.length} insecure HTTP form action${insecureForms.length === 1 ? "" : "s"}`,
      raw: `insecure-form: ${first.selector} posts over plaintext ${first.action}`
    });
  }
  const securityProbes = after.domAudit?.securityProbes ?? [];
  for (const probe of securityProbes) {
    if (probe.kind === "supabase-rls-open") {
      issues.push({
        kind: "supabase-rls-open",
        titleKo: `Supabase RLS 미설정 테이블 노출 (\`${probe.target}\`)`,
        titleEn: `Supabase table \`${probe.target}\` readable without RLS`,
        raw: `supabase-rls-open: table "${probe.target}" readable via anon key (${probe.columnsCount ?? 0} cols${probe.approxCount ? `, ~${probe.approxCount} rows` : ""})`
      });
    } else if (probe.kind === "exposed-env") {
      issues.push({
        kind: "exposed-env",
        titleKo: `환경 변수 파일(\`/.env\`) 외부 공개 노출`,
        titleEn: `Publicly accessible \`/.env\` file exposed`,
        raw: `exposed-env: ${probe.endpoint} returned ${probe.varCount ?? 1}+ env assignments`
      });
    } else if (probe.kind === "exposed-git") {
      issues.push({
        kind: "exposed-git",
        titleKo: `Git 메타데이터(\`/.git/HEAD\`) 외부 공개 노출`,
        titleEn: `Publicly accessible \`/.git/HEAD\` repository metadata`,
        raw: `exposed-git: ${probe.endpoint} exposed repository HEAD`
      });
    } else if (probe.kind === "exposed-sourcemap") {
      issues.push({
        kind: "exposed-sourcemap",
        titleKo: `프로덕션 소스맵(\`${probe.target}\`) 공개 노출`,
        titleEn: `Production source map \`${probe.target}\` publicly accessible`,
        raw: `exposed-sourcemap: ${probe.endpoint} exposes original source tree`
      });
    }
  }
  if (isBoilerplateTitle(after.title)) {
    issues.push({
      kind: "template-title",
      titleKo: `기본 템플릿 제목 그대로 노출 ("${after.title}")`,
      titleEn: `Default starter template <title> left unchanged ("${after.title}")`,
      raw: `template-title: <title> is still starter boilerplate "${after.title}"`
    });
  }
  if (after.domAudit?.robotsDisallowAll) {
    issues.push({
      kind: "robots-disallow-all",
      titleKo: "robots.txt가 전체 검색 크롤러를 차단 중 (`Disallow: /`)",
      titleEn: "robots.txt blocks all search crawlers (`User-agent: *` + `Disallow: /`)",
      raw: "robots-disallow-all: /robots.txt contains User-agent: * with Disallow: /"
    });
  }
  const missingSecurityHeaders = after.domAudit?.missingSecurityHeaders ?? [];
  if (missingSecurityHeaders.length > 0) {
    const names = missingSecurityHeaders.map((h) => h.header).join(", ");
    issues.push({
      kind: "missing-security-headers",
      titleKo: `HTTP 보안 헤더 누락 (${names})`,
      titleEn: `Missing HTTP security headers (${names})`,
      raw: `missing-security-headers: ${names}`
    });
  }
  const insecureCookies = after.domAudit?.insecureCookies ?? [];
  if (insecureCookies.length > 0) {
    const first = insecureCookies[0];
    issues.push({
      kind: "insecure-cookie",
      titleKo: `보안 플래그 누락 인증 쿠키 ${insecureCookies.length}개 (${first.name})`,
      titleEn: `${insecureCookies.length} insecure auth cookie${insecureCookies.length === 1 ? "" : "s"} (${first.name} missing ${first.missingFlags.join("/")})`,
      raw: `insecure-cookie: cookie "${first.name}" missing ${first.missingFlags.join(", ")} (${first.reason})`
    });
  }
  const missingAutocompleteInputs = after.domAudit?.missingAutocompleteInputs ?? [];
  if (missingAutocompleteInputs.length > 0) {
    const first = missingAutocompleteInputs[0];
    issues.push({
      kind: "form-missing-autocomplete",
      titleKo: `폼 입력창 autocomplete 속성 누락 ${missingAutocompleteInputs.length}개`,
      titleEn: `${missingAutocompleteInputs.length} form input${missingAutocompleteInputs.length === 1 ? "" : "s"} missing autocomplete attribute`,
      raw: `form-missing-autocomplete: ${first.selector} (${first.reason}; suggested autocomplete="${first.suggestedAutocomplete}")`
    });
  }
  const webVitals = after.domAudit?.webVitals ?? null;
  if (webVitals && typeof webVitals.lcpMs === "number" && webVitals.lcpMs > LCP_THRESHOLD_MS) {
    const elPart = webVitals.lcpElement ? ` (${webVitals.lcpElement})` : "";
    issues.push({
      kind: "lcp-slow",
      titleKo: `초기 핵심 콘텐츠 로딩(LCP) 지연 ${webVitals.lcpMs}ms`,
      titleEn: `Slow Largest Contentful Paint (LCP) ${webVitals.lcpMs}ms > ${LCP_THRESHOLD_MS}ms`,
      raw: `lcp-slow: LCP ${webVitals.lcpMs}ms > ${LCP_THRESHOLD_MS}ms${elPart}`
    });
  }
  if (webVitals && webVitals.lcpLazyLoaded) {
    issues.push({
      kind: "lcp-lazy-loaded",
      titleKo: `핵심(LCP) 히어로 이미지에 loading="lazy" 오적용`,
      titleEn: `Above-the-fold LCP image uses loading="lazy"`,
      raw: `lcp-lazy-loaded: ${webVitals.lcpElement || "img"} has loading="lazy" on LCP candidate (use fetchpriority="high" instead)`
    });
  }
  if (webVitals && typeof webVitals.ttfbMs === "number" && webVitals.ttfbMs > TTFB_THRESHOLD_MS) {
    issues.push({
      kind: "ttfb-slow",
      titleKo: `서버 첫 응답(TTFB) 지연 ${webVitals.ttfbMs}ms`,
      titleEn: `Slow Time to First Byte (TTFB) ${webVitals.ttfbMs}ms > ${TTFB_THRESHOLD_MS}ms`,
      raw: `ttfb-slow: TTFB ${webVitals.ttfbMs}ms > ${TTFB_THRESHOLD_MS}ms`
    });
  }
  if (Number(after.cls ?? 0) > CLS_THRESHOLD) {
    const clsVal = Number(after.cls).toFixed(3);
    const shifted = Array.isArray(after.clsSources) && after.clsSources.length > 0
      ? ` (shifted: ${after.clsSources.join(", ")})`
      : "";
    issues.push({
      kind: "cls-shift",
      titleKo: `누적 레이아웃 시프트(CLS) 초과 ${clsVal}`,
      titleEn: `Cumulative Layout Shift (CLS) ${clsVal} > ${CLS_THRESHOLD}`,
      raw: `cls-shift: CLS ${clsVal} > ${CLS_THRESHOLD}${shifted}`
    });
  }
  if (after.error && !after.pixelCheck?.isBlank) {
    issues.push({
      kind: "step-error",
      titleKo: "페이지 로드 실패",
      titleEn: "Page load failed",
      raw: after.error
    });
  }
  for (const nf of (after.networkFailures ?? []).slice(0, 8)) {
    issues.push({
      kind: "network",
      titleKo: "네트워크 요청 실패",
      titleEn: "Network request failed",
      raw: `${nf.error} ${nf.url}`
    });
  }
  for (const ce of (after.consoleErrors ?? []).slice(0, 8)) {
    if (isHydrationMismatchMessage(ce.text)) {
      issues.push({
        kind: "hydration-mismatch",
        titleKo: "SSR 하이드레이션 불일치 감지",
        titleEn: "SSR hydration mismatch detected",
        raw: `hydration-mismatch: ${ce.text}`
      });
    } else if (isMixedContentConsoleMessage(ce.text)) {
      issues.push({
        kind: "mixed-content",
        titleKo: "비보안 혼합 콘텐츠(Mixed Content) 차단",
        titleEn: "Blocked insecure Mixed Content resource",
        raw: `mixed-content: ${ce.text}`
      });
    } else if (isCspViolationMessage(ce.text)) {
      issues.push({
        kind: "csp-violation",
        titleKo: "콘텐츠 보안 정책(CSP) 위반 차단",
        titleEn: "Content Security Policy (CSP) violation",
        raw: `csp-violation: ${ce.text}`
      });
    } else {
      issues.push({
        kind: "console",
        titleKo: "브라우저 콘솔 오류",
        titleEn: "Console error",
        raw: ce.text
      });
    }
  }
  if (strictSlop) {
    const slopFindings = after.domAudit?.slopFindings ?? [];
    for (const sf of slopFindings) {
      issues.push({
        kind: sf.kind,
        titleKo: sf.detailKo || "화면 군더더기 감지",
        titleEn: sf.detailEn || "UI clutter detected",
        raw: `${sf.kind}: ${sf.selector} ${sf.token || ""}`.trim()
      });
    }
  }
  return issues;
}

function formatDiffRegionCell(surface, isKo) {
  const bounds = surface?.diffBounds;
  if (!bounds) return "-";
  const box = `\`${bounds.x},${bounds.y} ${bounds.width}×${bounds.height}\``;
  const summary = surface?.regionSummary;
  if (!summary) return box;
  const labels = isKo
    ? [["top", "상단"], ["middle", "중단"], ["bottom", "하단"]]
    : [["top", "top"], ["middle", "middle"], ["bottom", "bottom"]];
  const parts = [];
  for (const [key, label] of labels) {
    const pct = Math.round(Number(summary[key] ?? 0) * 100);
    if (pct > 0) parts.push(`${label} ${pct}%`);
  }
  return parts.length > 0 ? `${box} · ${parts.join(" · ")}` : box;
}

export const PR_COMMENT_MARKER = "<!-- proofrun-pr-comment -->";

export function buildPrCommentMarkdown(manifest, { lang = "en", imageUrls = null } = {}) {
  const isKo = lang !== "en";
  const statusTag = manifest.verdict === "PASS"
    ? (isKo ? "PASS" : "PASS")
    : "FAIL";
  const hasSpatial = (manifest.surfaces ?? []).some(
    (s) => s.diffBounds !== undefined || s.regionSummary !== undefined
  );

  const lines = [
    PR_COMMENT_MARKER,
    `### ProofRun Visual Diff — \`${statusTag}\``,
    "",
    `- Before: \`${manifest.beforeLabel}\``,
    `- After: \`${manifest.afterLabel}\``,
    ""
  ];

  if (hasSpatial) {
    lines.push(
      isKo
        ? "| 화면 | 판정 | 픽셀 변화 | 변경 영역 | 가로 넘침 | 오류 |"
        : "| Surface | Status | Pixel Diff | Diff Area | Overflow | Errors |",
      "| --- | --- | --- | --- | --- | --- |"
    );
  } else {
    lines.push(
      isKo
        ? "| 화면 | 판정 | 픽셀 변화 | 가로 넘침 | 오류 |"
        : "| Surface | Status | Pixel Diff | Overflow | Errors |",
      "| --- | --- | --- | --- | --- |"
    );
  }

  for (const s of manifest.surfaces) {
    const label = isKo ? s.labelKo : s.labelEn;
    const st = s.ok ? "`PASS`" : "`FAIL`";
    const diff = `${s.diffPercent}%`;
    const ov = s.overflowPx > 2 ? `+${s.overflowPx}px` : "0px";
    const errs = String((s.issues ?? []).length);
    if (hasSpatial) {
      const area = formatDiffRegionCell(s, isKo);
      lines.push(`| ${label} | ${st} | ${diff} | ${area} | ${ov} | ${errs} |`);
    } else {
      lines.push(`| ${label} | ${st} | ${diff} | ${ov} | ${errs} |`);
    }
  }

  const allIssues = manifest.surfaces.flatMap((s) => (s.issues ?? []).map((i) => ({ surface: isKo ? s.labelKo : s.labelEn, ...i })));
  if (allIssues.length > 0) {
    lines.push("", isKo ? "#### 감지된 문제" : "#### Blocking Issues", "");
    for (const item of allIssues) {
      lines.push(`- **${item.surface}**: ${isKo ? item.titleKo : item.titleEn} — \`${String(item.raw).replace(/`/g, "'")}\``);
    }
    const compiledFix = manifest.fixPrompt?.[isKo ? "ko" : "en"]
      || buildFixPrompt(manifest, { lang: isKo ? "ko" : "en" }).prompt;
    if (compiledFix) {
      lines.push(
        "",
        "<details>",
        `<summary>${isKo ? "AI 수정 프롬프트 복사 (AI Fix Prompt)" : "AI Fix Prompt"}</summary>`,
        "",
        "```text",
        compiledFix.trim(),
        "```",
        "</details>"
      );
    }
  }

  const surfacesWithImages = (manifest.surfaces ?? []).filter((s) => {
    const entry = imageUrls?.[s.id];
    return entry && (entry.beforeUrl || entry.afterUrl || entry.diffUrl);
  });
  if (surfacesWithImages.length > 0) {
    lines.push(
      "",
      isKo ? "#### 시각 비교" : "#### Visual Comparison",
      "",
      isKo ? "| 화면 | Before | After | Diff |" : "| Surface | Before | After | Diff |",
      "| --- | :---: | :---: | :---: |"
    );
    for (const s of surfacesWithImages) {
      const label = isKo ? s.labelKo : s.labelEn;
      const entry = imageUrls[s.id];
      const cell = (alt, url) => (url ? `![${alt}](${url})` : "-");
      lines.push(`| ${label} | ${cell("Before", entry.beforeUrl)} | ${cell("After", entry.afterUrl)} | ${cell("Diff", entry.diffUrl)} |`);
    }
  }

  if (manifest.fingerprint?.gitHead) {
    lines.push("", `Git \`${manifest.fingerprint.gitHead.slice(0, 12)}\``);
  }
  lines.push("");
  return lines.join("\n");
}

export async function runVisualCompare({
  beforeUrl = null,
  afterUrl,
  baselinePath = null,
  repo = process.cwd(),
  outDir = null,
  mobile = true,
  fullPage = false,
  maxDiffRatio = null,
  channelTolerance = 10,
  ignoreAntialiasing = false,
  lang = "en",
  timeoutMs = 20_000,
  waitMs = 250,
  freezeAnimations = false,
  maskSelectors = [],
  clickSelectors = [],
  flowSteps = [],
  colorScheme = null,
  extraHeaders = null,
  headers = null,
  cookies = [],
  storageState = null,
  viewports = null,
  launcher = null,
  browserPath = null,
  writeRepoEvidence = true,
  checkKeyboard = false,
  probeSecurity = false,
  strictSecurityProbes = false,
  throttle = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const validAfterUrl = validateCheckUrl(afterUrl);
  const validBeforeUrl = beforeUrl ? validateCheckUrl(beforeUrl) : null;
  const resolvedColorScheme = normalizeColorScheme(colorScheme);
  const resolvedThrottle = normalizeThrottlePreset(throttle);
  const resolvedMaskSelectors = normalizeMaskSelectors(maskSelectors);
  const resolvedClickSelectors = normalizeClickSelectors(clickSelectors);
  const resolvedFlowSteps = normalizeFlowSteps(flowSteps);
  const resolvedExtraHeaders = normalizeExtraHeaders(extraHeaders ?? headers);
  const resolvedCookies = normalizeCookies(cookies);
  const resolvedFreeze = Boolean(freezeAnimations);
  const absRepo = resolve(repo);
  const loadedStorageState = storageState ? await loadStorageState(storageState, { repo: absRepo }) : null;
  const absOut = outDir ? resolve(absRepo, String(outDir)) : join(absRepo, ".proofrun", "compare");
  const screensDir = join(absOut, "screens");
  await mkdir(screensDir, { recursive: true });

  const relOut = relative(absRepo, absOut).replaceAll("\\", "/");
  const insideRepo = relOut && !relOut.startsWith("..") && !relOut.startsWith("/");
  const ignorePrefix = insideRepo ? `${relOut.replace(/\/$/, "")}/` : ".proofrun/";
  const fp = await computeFingerprint(absRepo, { ignorePrefix });
  if (insideRepo) fp.ignorePrefix = ignorePrefix;

  let baselineManifest = null;
  let baselineDir = null;
  if (!validBeforeUrl) {
    const resolvedBaseline = resolve(baselinePath ?? join(absRepo, ".proofrun", "baseline", "baseline.json"));
    try {
      baselineManifest = JSON.parse(await readFile(resolvedBaseline, "utf8"));
      baselineDir = resolve(resolvedBaseline, "..");
    } catch {
      throw new Error("No baseline found. Pass two URLs (`proofrun compare <before> <after>`) or capture one first (`proofrun baseline <url>`).");
    }
  }

  const resolvedBrowser = await resolveBrowserLauncher({ launcher, browserPath });
  const chromium = await resolvedBrowser.launcher();
  const browser = await chromium.launch({ headless: true });

  const targets = normalizeViewportSurfaces(viewports, { mobile });
  const surfaceResults = [];
  const securityProbeCache = new Map();
  const launchReadinessCache = new Map();

  try {
    for (const s of targets) {
      let beforeBytes;
      let beforeMeta;
      if (validBeforeUrl) {
        const bPath = join(screensDir, `${s.id}-before.png`);
        const capB = await capturePageSurface(browser, {
          ...s,
          url: validBeforeUrl,
          screenshotPath: bPath,
          fullPage,
          timeoutMs,
          waitMs,
          freezeAnimations: resolvedFreeze,
          maskSelectors: resolvedMaskSelectors,
          clickSelectors: resolvedClickSelectors,
          flowSteps: resolvedFlowSteps,
          colorScheme: resolvedColorScheme,
          extraHeaders: resolvedExtraHeaders,
          cookies: resolvedCookies,
          storageState: loadedStorageState,
          checkKeyboard: Boolean(checkKeyboard),
          throttle: resolvedThrottle
        });
        beforeBytes = capB.pngBytes;
        beforeMeta = {
          url: capB.url,
          status: capB.status,
          screenshot: `screens/${s.id}-before.png`,
          screenshotSha256: capB.screenshotSha256
        };
      } else {
        const saved = (baselineManifest.surfaces ?? []).find((x) => x.id === s.id);
        if (!saved) continue;
        beforeBytes = await readFile(join(baselineDir, saved.screenshot));
        await writeFile(join(screensDir, `${s.id}-before.png`), beforeBytes);
        beforeMeta = {
          url: saved.url,
          status: saved.status,
          screenshot: `screens/${s.id}-before.png`,
          screenshotSha256: sha(beforeBytes)
        };
      }

      const aPath = join(screensDir, `${s.id}-after.png`);
      const capA = await capturePageSurface(browser, {
        ...s,
        url: validAfterUrl,
        screenshotPath: aPath,
        fullPage,
        timeoutMs,
        waitMs,
        freezeAnimations: resolvedFreeze,
        maskSelectors: resolvedMaskSelectors,
        clickSelectors: resolvedClickSelectors,
        flowSteps: resolvedFlowSteps,
        colorScheme: resolvedColorScheme,
        extraHeaders: resolvedExtraHeaders,
        cookies: resolvedCookies,
        storageState: loadedStorageState,
        checkKeyboard: Boolean(checkKeyboard),
        probeSecurity: Boolean(probeSecurity),
        strictSecurityProbes: Boolean(strictSecurityProbes),
        securityProbeCache,
        launchReadinessCache,
        throttle: resolvedThrottle,
        fetchImpl
      });

      const heatmap = renderDiffHeatmapPng(beforeBytes, capA.pngBytes, {
        channelTolerance,
        maxDiffRatio: maxDiffRatio ?? 1,
        ignoreAntialiasing: Boolean(ignoreAntialiasing)
      });
      const diffRel = `screens/${s.id}-diff.png`;
      await writeFile(join(absOut, diffRel), heatmap.pngBuffer);

      const issues = collectSurfaceIssues(capA);
      if (maxDiffRatio !== null && heatmap.diffRatio > maxDiffRatio) {
        issues.push({
          kind: "diff-threshold",
          titleKo: `픽셀 변화 한도 초과 ${heatmap.diffPercent}%`,
          titleEn: `Pixel diff exceeded ${heatmap.diffPercent}%`,
          raw: `diffRatio=${heatmap.diffRatio} > maxDiffRatio=${maxDiffRatio}`
        });
      }

      const annotations = collectDefectAnnotations(capA.domAudit);
      let annotatedRel = null;
      let annotatedSrc = null;
      if (annotations.length > 0 && capA.pngBytes) {
        const rendered = renderAnnotatedDefectPng(capA.pngBytes, annotations, { viewport: s.viewport });
        annotatedRel = `screens/${s.id}-annotated.png`;
        await writeFile(join(absOut, annotatedRel), rendered.pngBuffer);
        annotatedSrc = `data:image/png;base64,${rendered.pngBuffer.toString("base64")}`;
      }

      surfaceResults.push({
        id: s.id,
        labelKo: s.labelKo,
        labelEn: s.labelEn,
        viewport: s.viewport,
        ok: issues.length === 0,
        diffPixels: heatmap.diffPixels,
        aaPixels: heatmap.aaPixels,
        totalPixels: heatmap.totalPixels,
        diffRatio: heatmap.diffRatio,
        diffPercent: heatmap.diffPercent,
        diffBounds: heatmap.diffBounds,
        diffRegions: heatmap.diffRegions,
        regionSummary: heatmap.regionSummary,
        sameDimensions: heatmap.sameDimensions,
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
          screenshot: `screens/${s.id}-after.png`,
          screenshotSha256: capA.screenshotSha256,
          pixelCheck: capA.pixelCheck,
          durationMs: capA.durationMs
        },
        diffScreenshot: diffRel,
        annotatedScreenshot: annotatedRel,
        _inline: {
          beforeSrc: `data:image/png;base64,${beforeBytes.toString("base64")}`,
          afterSrc: `data:image/png;base64,${capA.pngBytes.toString("base64")}`,
          diffSrc: `data:image/png;base64,${heatmap.pngBuffer.toString("base64")}`,
          annotatedSrc
        }
      });
    }
  } finally {
    await browser.close();
  }

  if (surfaceResults.length === 0) {
    throw new Error("No matching surfaces found between baseline and target URL.");
  }

  const verdict = surfaceResults.every((s) => s.ok) ? "PASS" : "FAIL";
  const beforeLabel = validBeforeUrl ?? `${baselineManifest.url} (baseline)`;
  const afterLabel = validAfterUrl;

  const cleanSurfaces = surfaceResults.map(({ _inline, ...rest }) => rest);
  const draftManifest = {
    schemaVersion: "0.2",
    protocol: "pbp/1.0",
    kind: "proofrun-visual-compare",
    verdict,
    status: verdict === "PASS" ? "PASSED" : "FAILED",
    beforeLabel,
    afterLabel,
    beforeUrl: validBeforeUrl ?? baselineManifest.url,
    afterUrl: validAfterUrl,
    mode: validBeforeUrl ? "url-vs-url" : "baseline-vs-url",
    capturedAt: new Date().toISOString(),
    fingerprint: fp,
    runtime: { adapter: resolvedBrowser.engine, browser: resolvedBrowser.browserName },
    captureOptions: {
      freezeAnimations: resolvedFreeze,
      maskSelectors: resolvedMaskSelectors,
      colorScheme: resolvedColorScheme,
      ...(resolvedClickSelectors.length > 0 ? { clickSelectors: resolvedClickSelectors } : {}),
      ...(resolvedFlowSteps.length > 0 ? { flowSteps: resolvedFlowSteps } : {}),
      ...(ignoreAntialiasing ? { ignoreAntialiasing: true } : {}),
      ...(Object.keys(resolvedExtraHeaders).length > 0 ? { extraHeaderNames: Object.keys(resolvedExtraHeaders) } : {}),
      ...(resolvedCookies.length > 0 ? { cookieNames: resolvedCookies.map((c) => c.name) } : {})
    },
    surfaces: cleanSurfaces
  };
  const fixPromptKo = buildFixPrompt(draftManifest, { lang: "ko" }).prompt;
  const fixPromptEn = buildFixPrompt(draftManifest, { lang: "en" }).prompt;
  const manifestBody = {
    ...draftManifest,
    fixPrompt: verdict === "FAIL" ? { ko: fixPromptKo, en: fixPromptEn } : null,
    ...(loadedStorageState ? { auth: { storageState: true, ...loadedStorageState.redactedSummary } } : {})
  };
  const manifest = { ...manifestBody, artifactSha256: sha(json(manifestBody)) };

  const prMarkdownKo = buildPrCommentMarkdown(manifest, { lang: "ko" });
  const prMarkdownEn = buildPrCommentMarkdown(manifest, { lang: "en" });

  const html = renderCompareHtml({
    verdict,
    beforeLabel,
    afterLabel,
    prMarkdownKo,
    prMarkdownEn,
    fixPromptKo: verdict === "FAIL" ? fixPromptKo : null,
    fixPromptEn: verdict === "FAIL" ? fixPromptEn : null,
    surfaces: surfaceResults.map((s) => ({
      id: s.id,
      labelKo: s.labelKo,
      labelEn: s.labelEn,
      ok: s.ok,
      diffPercent: s.diffPercent,
      afterBlank: s.afterBlank,
      overflowPx: s.overflowPx,
      domAudit: s.domAudit,
      issues: s.issues,
      beforeSrc: s._inline.beforeSrc,
      afterSrc: s._inline.afterSrc,
      diffSrc: s._inline.diffSrc
    }))
  }, { defaultLang: lang });

  const comparePath = join(absOut, "compare.json");
  const reportPath = join(absOut, "report.html");
  const prPath = join(absOut, "pr-comment.md");
  await Promise.all([
    writeFile(comparePath, json(manifest), "utf8"),
    writeFile(reportPath, html, "utf8"),
    writeFile(prPath, lang === "en" ? prMarkdownEn : prMarkdownKo, "utf8")
  ]);

  // Also write Git-bound evidence.json so `proofrun status` / `proofrun hook claude` / `proofrun gate` enforce visual truth
  const evidencePath = join(absOut, "evidence.json");
  const evidenceManifest = {
    schemaVersion: "0.2",
    kind: "proofrun-url-check",
    name: `Visual Diff · ${new URL(validAfterUrl).host}`,
    url: validAfterUrl,
    status: verdict === "PASS" ? "PASSED" : "FAILED",
    fingerprint: fp,
    runtime: manifest.runtime,
    steps: cleanSurfaces.map((s) => ({
      id: s.id,
      label: lang === "en" ? s.labelEn : s.labelKo,
      action: "compare",
      status: s.ok ? "PASSED" : "FAILED",
      error: s.issues[0]?.raw ?? null,
      httpStatus: s.httpStatus,
      url: s.after.url,
      title: s.after.title,
      viewport: s.viewport,
      brokenImages: s.brokenImages,
      overflowPx: s.overflowPx,
      domAudit: s.domAudit,
      diffPercent: s.diffPercent,
      diffBounds: s.diffBounds,
      diffRegions: s.diffRegions,
      aaPixels: s.aaPixels,
      regionSummary: s.regionSummary,
      screenshot: s.after.screenshot,
      screenshotSha256: s.after.screenshotSha256,
      capture: s.afterBlank ? "blank-capture" : "verified-real",
      pixelCheck: s.after.pixelCheck,
      durationMs: s.after.durationMs
    })),
    console: cleanSurfaces.flatMap((s) => s.consoleErrors),
    networkFailures: cleanSurfaces.flatMap((s) => s.networkFailures)
  };
  await writeFile(evidencePath, json(evidenceManifest), "utf8");

  if (writeRepoEvidence) {
    const repoEvidenceDir = join(absRepo, ".proofrun");
    await mkdir(repoEvidenceDir, { recursive: true });
    // Keep relative screenshot paths valid from .proofrun/
    const relFromProofrun = relative(repoEvidenceDir, absOut).replaceAll("\\", "/");
    const repoSteps = evidenceManifest.steps.map((st) => ({
      ...st,
      screenshot: relFromProofrun ? `${relFromProofrun}/${st.screenshot}` : st.screenshot
    }));
    await writeFile(
      join(repoEvidenceDir, "evidence.json"),
      json({ ...evidenceManifest, steps: repoSteps }),
      "utf8"
    );
  }

  return {
    verdict,
    manifest,
    comparePath,
    reportPath,
    prPath,
    evidencePath,
    prMarkdownKo,
    prMarkdownEn,
    surfaces: surfaceResults
  };
}

export async function uploadPrVisualAssets({
  manifest,
  comparePath = null,
  repo = process.cwd(),
  pr = null,
  assetTag = "proofrun-assets",
  runGh = null
} = {}) {
  if (!manifest || !Array.isArray(manifest.surfaces)) {
    throw new Error("Invalid compare manifest: surfaces array is required.");
  }
  const cleanTag = String(assetTag ?? "").trim();
  if (!cleanTag || !/^[a-zA-Z0-9._-]+$/.test(cleanTag)) {
    throw new Error(`Invalid asset tag: ${String(assetTag)}`);
  }

  const absRepo = resolve(repo);
  const compareDir = comparePath ? dirname(resolve(comparePath)) : join(absRepo, ".proofrun", "compare");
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
  const stageDir = await mkdtemp(join(tmpdir(), "proofrun-pr-assets-"));
  const stagedPaths = [];
  const imageUrls = {};

  try {
    for (const surface of manifest.surfaces) {
      const slots = [
        ["beforeUrl", surface.before?.screenshot, "before"],
        ["afterUrl", surface.after?.screenshot, "after"],
        ["diffUrl", surface.diffScreenshot, "diff"]
      ];
      const entry = {};
      for (const [key, relPath, suffix] of slots) {
        if (!relPath) continue;
        const srcPath = resolve(compareDir, relPath);
        const assetName = `pr-${prLabel}-${shortSha}-${surface.id}-${suffix}.png`;
        const dstPath = join(stageDir, assetName);
        try {
          await copyFile(srcPath, dstPath);
          stagedPaths.push(dstPath);
          entry[key] = `https://github.com/${repoSlug}/releases/download/${encodeURIComponent(cleanTag)}/${encodeURIComponent(assetName)}`;
        } catch {
          // Skip missing local screenshot file without failing remaining surfaces
        }
      }
      if (Object.keys(entry).length > 0) {
        imageUrls[surface.id] = entry;
      }
    }

    if (stagedPaths.length === 0) {
      throw new Error(`No screenshot PNGs found in ${compareDir} to attach.`);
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
        "Visual diff screenshots uploaded by ProofRun for pull request reviews."
      ]);
    }

    await ghExec(["release", "upload", cleanTag, ...stagedPaths, "--clobber"]);
    return { repoSlug, assetTag: cleanTag, prNumber: prLabel, imageUrls, uploadedCount: stagedPaths.length };
  } finally {
    await rm(stageDir, { recursive: true, force: true });
  }
}

async function findStickyPrComment({ ghExec, pr, marker = PR_COMMENT_MARKER }) {
  const repoRes = await ghExec(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
  const repoSlug = String(repoRes?.stdout ?? "").trim();
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repoSlug)) return null;

  let prNumber = pr ? String(pr).replace(/^#/, "").trim() : "";
  if (!prNumber) {
    const prRes = await ghExec(["pr", "view", "--json", "number", "--jq", ".number"]);
    prNumber = String(prRes?.stdout ?? "").trim();
  }
  if (!prNumber || !/^\d+$/.test(prNumber)) return null;

  const listRes = await ghExec(["api", `repos/${repoSlug}/issues/${prNumber}/comments`, "--paginate"]);
  const comments = JSON.parse(String(listRes?.stdout ?? "[]"));
  if (!Array.isArray(comments)) return null;

  for (let i = comments.length - 1; i >= 0; i -= 1) {
    const c = comments[i];
    if (c && typeof c.body === "string" && c.body.includes(marker) && c.id) {
      return { repoSlug, prNumber, commentId: c.id };
    }
  }
  return { repoSlug, prNumber, commentId: null };
}

export async function postPrComment({
  repo = process.cwd(),
  pr = null,
  markdown = null,
  attach = false,
  manifest = null,
  comparePath = null,
  lang = "en",
  assetTag = "proofrun-assets",
  sticky = true,
  runGh = null
} = {}) {
  const absRepo = resolve(repo);
  const ghExec = runGh ?? ((args) => exec("gh", args, { cwd: absRepo, timeout: 20_000 }));

  let uploaded = null;
  let finalMarkdown = markdown;
  const isSiteAudit = manifest?.kind === "proofrun-site-audit";
  const isPortfolio = manifest?.kind === "proofrun-portfolio-rollup";
  const isMonitor = manifest?.kind === "proofrun-monitor-ledger";
  if (attach && !isPortfolio && !isMonitor) {
    if (!manifest) {
      throw new Error("compare or audit manifest is required when attach is enabled.");
    }
    if (isSiteAudit) {
      const { buildAuditPrMarkdown, uploadAuditPrVisualAssets } = await import("./audit.mjs");
      uploaded = await uploadAuditPrVisualAssets({ manifest, auditPath: comparePath, repo: absRepo, pr, assetTag, runGh: ghExec });
      finalMarkdown = buildAuditPrMarkdown(manifest, { lang, imageUrls: uploaded.imageUrls });
    } else {
      uploaded = await uploadPrVisualAssets({ manifest, comparePath, repo: absRepo, pr, assetTag, runGh: ghExec });
      finalMarkdown = buildPrCommentMarkdown(manifest, { lang, imageUrls: uploaded.imageUrls });
    }
  } else if (!finalMarkdown && manifest) {
    if (isPortfolio) {
      const { renderPortfolioMarkdown } = await import("./portfolio.mjs");
      finalMarkdown = renderPortfolioMarkdown(manifest, { lang });
    } else if (isMonitor) {
      const { renderMonitorMarkdown } = await import("./monitor.mjs");
      finalMarkdown = renderMonitorMarkdown(manifest, { lang });
    } else if (isSiteAudit) {
      const { buildAuditPrMarkdown } = await import("./audit.mjs");
      finalMarkdown = buildAuditPrMarkdown(manifest, { lang });
    } else {
      finalMarkdown = buildPrCommentMarkdown(manifest, { lang });
    }
  }

  if (finalMarkdown && !finalMarkdown.includes(PR_COMMENT_MARKER)) {
    finalMarkdown = `${PR_COMMENT_MARKER}\n${finalMarkdown}`;
  }

  if (sticky) {
    try {
      const existing = await findStickyPrComment({ ghExec, pr, marker: PR_COMMENT_MARKER });
      if (existing?.commentId) {
        const { stdout } = await ghExec([
          "api",
          "-X",
          "PATCH",
          `repos/${existing.repoSlug}/issues/comments/${existing.commentId}`,
          "-f",
          `body=${finalMarkdown}`
        ]);
        let outputUrl = "";
        try {
          const parsed = JSON.parse(String(stdout ?? "{}"));
          outputUrl = String(parsed?.html_url ?? "").trim();
        } catch {
          outputUrl = String(stdout ?? "").trim();
        }
        return {
          posted: true,
          updated: true,
          commentId: existing.commentId,
          output: outputUrl,
          attached: Boolean(attach),
          imageUrls: uploaded?.imageUrls ?? null
        };
      }
    } catch {
      // Fall back cleanly to creating a new PR comment when comment lookup is unavailable
    }
  }

  const args = ["pr", "comment"];
  if (pr) args.push(String(pr));
  args.push("--body", finalMarkdown);
  const { stdout } = await ghExec(args);
  return {
    posted: true,
    updated: false,
    output: String(stdout ?? "").trim(),
    attached: Boolean(attach),
    imageUrls: uploaded?.imageUrls ?? null
  };
}
