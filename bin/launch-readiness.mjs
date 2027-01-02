/**
 * Pure-Node zero-dependency Production Launch Readiness auditor (`bin/launch-readiness.mjs`).
 *
 * - Catches the #1 silent post-launch SEO disaster: staging `robots.txt` left with `User-agent: *` + `Disallow: /`.
 * - Passively detects `Sitemap:` directives and `/llms.txt` AI-agent discoverability with zero false positives.
 * - Rejects SPA HTML 200 fallbacks (`<!doctype html` / `text/html`) and skips localhost unless `strict: true`.
 */

const LOCALHOST_RE = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|.*\.local)$/i;

function isLocalhostUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ""));
    return LOCALHOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

function isHtmlLike(contentType, body) {
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/xhtml")) return true;
  const head = String(body || "").trimStart().slice(0, 256).toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html");
}

/**
 * Parses a robots.txt payload cleanly per RFC 9309 group semantics.
 */
export function parseRobotsTxt(rawText) {
  const text = String(rawText || "");
  if (!text.trim() || isHtmlLike("", text)) {
    return {
      isHtmlFallback: isHtmlLike("", text),
      hasUserAgentWildcard: false,
      blocksAllCrawlers: false,
      hasSitemapDirective: false,
      sitemapUrls: []
    };
  }

  const lines = text.split(/\r?\n/);
  const sitemapUrls = [];
  let inWildcardGroup = false;
  let seenRuleInGroup = false;
  let wildcardDisallowAll = false;
  let wildcardAllowAll = false;
  let hasUserAgentWildcard = false;
  let blocksAllCrawlers = false;

  const finalizeGroup = () => {
    if (inWildcardGroup && wildcardDisallowAll && !wildcardAllowAll) {
      blocksAllCrawlers = true;
    }
    inWildcardGroup = false;
    seenRuleInGroup = false;
    wildcardDisallowAll = false;
    wildcardAllowAll = false;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === "sitemap") {
      if (/^https?:\/\//i.test(value) && sitemapUrls.length < 5) {
        sitemapUrls.push(value);
      }
      continue;
    }

    if (directive === "user-agent") {
      if (seenRuleInGroup) finalizeGroup();
      if (value === "*") {
        inWildcardGroup = true;
        hasUserAgentWildcard = true;
      }
      continue;
    }

    if (directive === "disallow" || directive === "allow") {
      seenRuleInGroup = true;
      if (inWildcardGroup) {
        if (directive === "disallow" && value === "/") wildcardDisallowAll = true;
        if (directive === "allow" && value === "/") wildcardAllowAll = true;
      }
    }
  }
  finalizeGroup();

  return {
    isHtmlFallback: false,
    hasUserAgentWildcard,
    blocksAllCrawlers,
    hasSitemapDirective: sitemapUrls.length > 0,
    sitemapUrls
  };
}

async function safeFetchText(url, { fetchImpl = globalThis.fetch, timeoutMs = 3000 } = {}) {
  if (typeof fetchImpl !== "function") return null;
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      redirect: "follow",
      headers: { Accept: "text/plain, text/markdown;q=0.9, */*;q=0.1" },
      ...(ctrl ? { signal: ctrl.signal } : {})
    });
    const contentType = res?.headers?.get?.("content-type") ?? "";
    const status = Number(res?.status ?? 0);
    if (status !== 200) {
      return { status, contentType, text: "" };
    }
    const text = (await res.text().catch(() => "")).slice(0, 32768);
    return { status, contentType, text };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Inspects `/robots.txt` and `/llms.txt` once per origin for launch readiness.
 * Skips localhost unless `strict: true` to preserve zero false positives in local development.
 */
export async function inspectLaunchReadiness({
  pageUrl = "",
  fetchImpl = globalThis.fetch,
  timeoutMs = 3000,
  strict = false
} = {}) {
  let origin = null;
  let subpathPrefix = "";
  try {
    const parsed = new URL(String(pageUrl || ""));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return {
        inspected: false,
        origin: null,
        hasRobotsTxt: false,
        blocksAllCrawlers: false,
        hasSitemapDirective: false,
        sitemapUrls: [],
        hasLlmsTxt: false,
        findings: []
      };
    }
    origin = parsed.origin;
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length >= 1 && !segments[0].includes(".")) {
      subpathPrefix = `/${segments[0]}`;
    }
  } catch {
    return {
      inspected: false,
      origin: null,
      hasRobotsTxt: false,
      blocksAllCrawlers: false,
      hasSitemapDirective: false,
      sitemapUrls: [],
      hasLlmsTxt: false,
      findings: []
    };
  }

  if (!strict && isLocalhostUrl(origin)) {
    return {
      inspected: false,
      origin,
      hasRobotsTxt: false,
      blocksAllCrawlers: false,
      hasSitemapDirective: false,
      sitemapUrls: [],
      hasLlmsTxt: false,
      findings: []
    };
  }

  const [rootRobotsRes, rootLlmsRes] = await Promise.all([
    safeFetchText(`${origin}/robots.txt`, { fetchImpl, timeoutMs }),
    safeFetchText(`${origin}/llms.txt`, { fetchImpl, timeoutMs })
  ]);

  const isValidPlain = (res, minLen = 1) => Boolean(
    res && res.status === 200 && !isHtmlLike(res.contentType, res.text) && res.text.trim().length >= minLen
  );

  // Support GitHub Project Pages & subpath-hosted apps when root origin lacks robots.txt / llms.txt
  const needSubRobots = Boolean(subpathPrefix) && !isValidPlain(rootRobotsRes, 1);
  const needSubLlms = Boolean(subpathPrefix) && !isValidPlain(rootLlmsRes, 20);
  const [subRobotsRes, subLlmsRes] = await Promise.all([
    needSubRobots ? safeFetchText(`${origin}${subpathPrefix}/robots.txt`, { fetchImpl, timeoutMs }) : Promise.resolve(null),
    needSubLlms ? safeFetchText(`${origin}${subpathPrefix}/llms.txt`, { fetchImpl, timeoutMs }) : Promise.resolve(null)
  ]);

  const robotsRes = isValidPlain(rootRobotsRes, 1) ? rootRobotsRes : (isValidPlain(subRobotsRes, 1) ? subRobotsRes : rootRobotsRes);
  const robotsEndpoint = isValidPlain(rootRobotsRes, 1)
    ? `${origin}/robots.txt`
    : (isValidPlain(subRobotsRes, 1) ? `${origin}${subpathPrefix}/robots.txt` : `${origin}/robots.txt`);
  const llmsRes = isValidPlain(rootLlmsRes, 20) ? rootLlmsRes : (isValidPlain(subLlmsRes, 20) ? subLlmsRes : rootLlmsRes);

  let hasRobotsTxt = false;
  let blocksAllCrawlers = false;
  let hasSitemapDirective = false;
  let sitemapUrls = [];

  if (robotsRes && robotsRes.status === 200 && !isHtmlLike(robotsRes.contentType, robotsRes.text)) {
    const parsed = parseRobotsTxt(robotsRes.text);
    if (!parsed.isHtmlFallback) {
      hasRobotsTxt = true;
      blocksAllCrawlers = parsed.blocksAllCrawlers;
      hasSitemapDirective = parsed.hasSitemapDirective;
      sitemapUrls = parsed.sitemapUrls;
    }
  }

  const hasLlmsTxt = Boolean(
    llmsRes
    && llmsRes.status === 200
    && !isHtmlLike(llmsRes.contentType, llmsRes.text)
    && llmsRes.text.trim().length >= 20
  );

  const findings = blocksAllCrawlers
    ? [{
      kind: "robots-disallow-all",
      endpoint: robotsEndpoint,
      reason: "robots-txt-disallow-all"
    }]
    : [];

  return {
    inspected: true,
    origin,
    hasRobotsTxt,
    blocksAllCrawlers,
    hasSitemapDirective,
    sitemapUrls,
    hasLlmsTxt,
    findings
  };
}
