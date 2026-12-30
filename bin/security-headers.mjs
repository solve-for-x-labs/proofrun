/**
 * Pure-Node zero-dependency HTTP Security Headers & Session Cookie Hygiene auditor.
 *
 * - Operates on main-document HTTP response headers and browser cookie flags with ZERO extra network requests.
 * - Fail-closed cookie auditing: NEVER reads, logs, or persists cookie values — only cookie names and missing flags.
 * - Zero false positives on localhost and static doc hosts (e.g. GitHub Pages with HSTS and no auth forms/cookies).
 */

const LOCALHOST_RE = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i;

const AUTH_COOKIE_RE = /(?:^|[._-])(session|sess|sid|auth|token|jwt|access[_-]?token|refresh[_-]?token|id[_-]?token|next-auth|connect\.sid|phpsessid|jsessionid|sb-[a-z0-9_-]+-auth-token)(?:$|[._-])/i;
const CSRF_COOKIE_RE = /(?:^|[._-])(csrf|xsrf)(?:$|[._-])/i;

function isLocalhostUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ""));
    return LOCALHOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

export function normalizeHeadersMap(headers) {
  const out = {};
  if (!headers || typeof headers !== "object") return out;
  for (const [key, value] of Object.entries(headers)) {
    const lower = String(key || "").trim().toLowerCase();
    if (!lower) continue;
    out[lower] = Array.isArray(value) ? value.join(", ") : String(value ?? "").trim();
  }
  return out;
}

export function isAuthCookieName(name) {
  const clean = String(name || "").trim();
  if (!clean) return false;
  return AUTH_COOKIE_RE.test(clean);
}

/**
 * Audits main-document HTTP response headers for OWASP baseline security protections.
 * Always computes a transparent `summary` (0 extra requests), and emits actionable
 * `findings` when a public HTTPS origin (or `strict: true`) omits HSTS or serves
 * sensitive/authenticated pages without clickjacking or MIME-sniffing defenses.
 */
export function classifySecurityHeaders({
  pageUrl = "",
  headers = null,
  metaCsp = "",
  metaReferrerPolicy = "",
  hasSensitiveForm = false,
  hasAuthCookies = false,
  strict = false
} = {}) {
  const map = normalizeHeadersMap(headers);
  const hasAnyHeaders = Object.keys(map).length > 0;

  const hstsVal = map["strict-transport-security"] || "";
  const cspVal = map["content-security-policy"] || "";
  const metaCspVal = String(metaCsp || "").trim();
  const xfoVal = map["x-frame-options"] || "";
  const xctoVal = map["x-content-type-options"] || "";
  const rpVal = map["referrer-policy"] || "";
  const metaRpVal = String(metaReferrerPolicy || "").trim();

  const hasHsts = /max-age\s*=\s*[1-9]\d*/i.test(hstsVal);
  const hasHttpCsp = cspVal.length > 0;
  const hasMetaCsp = metaCspVal.length > 0;
  const hasCsp = hasHttpCsp || hasMetaCsp;
  // Browsers ignore frame-ancestors inside <meta> CSP; only HTTP CSP counts as clickjacking defense.
  const hasFrameAncestors = /(?:^|;)\s*frame-ancestors\b/i.test(cspVal);
  const hasXfo = /^(deny|sameorigin)$/i.test(xfoVal.trim());
  const hasClickjackingDefense = hasXfo || hasFrameAncestors;
  const hasNosniff = /^nosniff$/i.test(xctoVal.trim());
  const hasHttpReferrerPolicy = rpVal.length > 0;
  const hasSafeMetaReferrerPolicy =
    metaRpVal.length > 0 && !/^(unsafe-url|no-referrer-when-downgrade)$/i.test(metaRpVal);
  const hasReferrerPolicy = hasHttpReferrerPolicy || hasSafeMetaReferrerPolicy;

  const present = [];
  const missing = [];
  if (hasHsts) present.push("strict-transport-security");
  else missing.push("strict-transport-security");

  if (hasCsp) present.push(hasHttpCsp ? "content-security-policy" : "meta:content-security-policy");
  else missing.push("content-security-policy");

  if (hasClickjackingDefense) present.push(hasFrameAncestors ? "csp:frame-ancestors" : "x-frame-options");
  else missing.push("x-frame-options");

  if (hasNosniff) present.push("x-content-type-options");
  else missing.push("x-content-type-options");

  if (hasReferrerPolicy) present.push(hasHttpReferrerPolicy ? "referrer-policy" : "meta:referrer-policy");
  else missing.push("referrer-policy");

  const presentCount = [hasHsts, hasCsp, hasClickjackingDefense, hasNosniff, hasReferrerPolicy].filter(Boolean).length;
  const grade = !hasAnyHeaders
    ? null
    : (presentCount >= 5 ? "A" : (presentCount >= 3 ? "B" : (presentCount >= 2 ? "C" : "F")));

  const isPublicHttps = Boolean(pageUrl && /^https:\/\//i.test(String(pageUrl)) && !isLocalhostUrl(pageUrl));
  const shouldEnforce = Boolean(strict) || isPublicHttps;
  const findings = [];

  if (hasAnyHeaders && shouldEnforce) {
    if (!hasHsts) {
      findings.push({
        header: "strict-transport-security",
        reason: "missing-hsts",
        recommendedValue: "max-age=31536000; includeSubDomains"
      });
    }
    if (Boolean(strict) || Boolean(hasSensitiveForm) || Boolean(hasAuthCookies)) {
      if (!hasClickjackingDefense) {
        findings.push({
          header: "x-frame-options",
          reason: "missing-clickjacking-defense",
          recommendedValue: "DENY"
        });
      }
      if (!hasNosniff) {
        findings.push({
          header: "x-content-type-options",
          reason: "missing-nosniff",
          recommendedValue: "nosniff"
        });
      }
    }
  }

  return {
    summary: {
      inspected: hasAnyHeaders,
      grade,
      present: hasAnyHeaders ? present : [],
      missing: hasAnyHeaders ? missing : [],
      hasHsts,
      hasCsp,
      hasClickjackingDefense,
      hasNosniff,
      hasReferrerPolicy
    },
    findings
  };
}

/**
 * Fail-closed audit of auth/session cookies (NEVER reads or returns cookie values).
 */
export function classifyInsecureCookies({
  pageUrl = "",
  cookies = [],
  strict = false
} = {}) {
  if (!Array.isArray(cookies) || cookies.length === 0) return [];
  const isPublicHttps = Boolean(pageUrl && /^https:\/\//i.test(String(pageUrl)) && !isLocalhostUrl(pageUrl));
  if (!strict && !isPublicHttps) return [];

  const findings = [];
  const seen = new Set();
  for (const c of cookies) {
    if (!c || typeof c !== "object") continue;
    const name = String(c.name || "").trim();
    if (!name || seen.has(name)) continue;
    if (!isAuthCookieName(name)) continue;
    seen.add(name);

    const isCsrf = CSRF_COOKIE_RE.test(name);
    const missingFlags = [];
    if (!c.secure) missingFlags.push("Secure");
    if (!isCsrf && !c.httpOnly) missingFlags.push("HttpOnly");
    const sameSite = String(c.sameSite || "").trim().toLowerCase();
    if (!sameSite || (sameSite === "none" && !c.secure)) {
      missingFlags.push("SameSite");
    }

    if (missingFlags.length > 0) {
      findings.push({
        name: name.slice(0, 80),
        missingFlags,
        reason: missingFlags.includes("HttpOnly")
          ? "auth-cookie-missing-httponly"
          : (missingFlags.includes("Secure") ? "auth-cookie-missing-secure" : "auth-cookie-missing-samesite")
      });
      if (findings.length >= 10) break;
    }
  }
  return findings;
}
