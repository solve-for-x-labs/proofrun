/**
 * ProofRun Chrome Extension (MV3) Background Service Worker.
 *
 * Guarantees:
 * - Zero global mutable state (ephemeral SW — state stored in chrome.storage.session/local).
 * - Opens Side Panel synchronously on action click before awaiting tab injection.
 * - Strictly read-only opt-in security probes (GET only, max 3 Supabase tables, limit=1, 0 PII stored).
 */

const SESSION_KEY = "proofrun_latest_audit";
const FLOW_SESSION_KEY = "proofrun_recorded_flow";
const HIGH_RISK_TABLE_HINTS = [
  "users", "user", "profiles", "profile", "accounts", "customers", "orders",
  "payments", "invoices", "subscriptions", "bookings", "leads", "contacts",
  "messages", "chats", "secrets", "api_keys", "tokens", "sessions", "admins"
];

function isAuditableUrl(url) {
  if (typeof url !== "string" || !url) return false;
  return /^https?:\/\//i.test(url);
}

function isLocalOrigin(urlStr) {
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" || h.endsWith(".local");
  } catch {
    return false;
  }
}

function isHtmlContentType(res) {
  const ct = String(res?.headers?.get?.("content-type") ?? "").toLowerCase();
  return ct.includes("text/html") || ct.includes("application/xhtml");
}

function rankSupabaseTables(tableNames) {
  const score = (name) => {
    const low = name.toLowerCase();
    const idx = HIGH_RISK_TABLE_HINTS.findIndex((h) => low === h || low.includes(h));
    return idx === -1 ? 999 : idx;
  };
  return [...tableNames].sort((a, b) => score(a) - score(b) || a.localeCompare(b));
}

function parseContentRangeCount(headerVal) {
  const m = /\/(\d+)$/.exec(String(headerVal ?? "").trim());
  return m ? Number(m[1]) : null;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4000, fetchImpl = globalThis.fetch) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      redirect: "manual",
      ...options,
      signal: ctrl.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

export function parseRobotsTxtExt(rawText) {
  const text = String(rawText || "");
  const head = text.trimStart().slice(0, 256).toLowerCase();
  if (!text.trim() || head.startsWith("<!doctype html") || head.startsWith("<html")) {
    return { isHtmlFallback: true, blocksAllCrawlers: false, hasSitemapDirective: false };
  }
  let inWildcard = false;
  let seenRule = false;
  let disallowAll = false;
  let allowAll = false;
  let blocksAllCrawlers = false;
  let hasSitemapDirective = false;
  const flush = () => {
    if (inWildcard && disallowAll && !allowAll) blocksAllCrawlers = true;
    inWildcard = false;
    seenRule = false;
    disallowAll = false;
    allowAll = false;
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const dir = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (dir === "sitemap" && /^https?:\/\//i.test(val)) {
      hasSitemapDirective = true;
      continue;
    }
    if (dir === "user-agent") {
      if (seenRule) flush();
      if (val === "*") inWildcard = true;
      continue;
    }
    if (dir === "disallow" || dir === "allow") {
      seenRule = true;
      if (inWildcard) {
        if (dir === "disallow" && val === "/") disallowAll = true;
        if (dir === "allow" && val === "/") allowAll = true;
      }
    }
  }
  flush();
  return { isHtmlFallback: false, blocksAllCrawlers, hasSitemapDirective };
}

async function updateBadgeForReport(tabId, report) {
  try {
    if (!tabId || !report || typeof report.healthScore !== "number") return;
    const score = Math.max(0, Math.min(100, Math.round(report.healthScore)));
    const color = report.verdict === "PASS"
      ? "#047857"
      : (score >= 70 ? "#d97706" : "#dc2626");
    await chrome.action.setBadgeText({ tabId, text: String(score) });
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
  } catch {}
}

async function injectAndAuditTab(tabId, { showPins = true } = {}) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/audit-overlay.js"]
  });

  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (opts) => {
      if (typeof globalThis.__PROOFRUN_AUDIT__?.runPassiveAudit !== "function") {
        throw new Error("ProofRun overlay failed to initialize.");
      }
      return await globalThis.__PROOFRUN_AUDIT__.runPassiveAudit(opts);
    },
    args: [{ showPins }]
  });

  const report = results?.[0]?.result;
  if (!report || typeof report !== "object") {
    throw new Error("Empty audit result returned from tab.");
  }
  const enriched = {
    ...report,
    tabId,
    auditedAt: new Date().toISOString()
  };
  await chrome.storage.session.set({ [SESSION_KEY]: enriched });
  await updateBadgeForReport(tabId, enriched);
  try {
    await chrome.runtime.sendMessage({ type: "AUDIT_UPDATED", report: enriched });
  } catch {
    // Side panel may still be mounting; it reads SESSION_KEY on boot.
  }
  return enriched;
}

function classifyExtensionSecurityHeaders(pageUrl, headersObj) {
  const map = {};
  if (headersObj && typeof headersObj.forEach === "function") {
    headersObj.forEach((v, k) => {
      const low = String(k || "").trim().toLowerCase();
      if (low) map[low] = String(v ?? "").trim();
    });
  } else if (headersObj && typeof headersObj === "object") {
    for (const [k, v] of Object.entries(headersObj)) {
      const low = String(k || "").trim().toLowerCase();
      if (low) map[low] = String(v ?? "").trim();
    }
  }
  const hasAny = Object.keys(map).length > 0;
  const hsts = map["strict-transport-security"] || "";
  const csp = map["content-security-policy"] || "";
  const xfo = map["x-frame-options"] || "";
  const xcto = map["x-content-type-options"] || "";
  const rp = map["referrer-policy"] || "";

  const hasHsts = /max-age\s*=\s*[1-9]\d*/i.test(hsts);
  const hasCsp = csp.length > 0;
  const hasFrameAncestors = /(?:^|;)\s*frame-ancestors\b/i.test(csp);
  const hasClickjackingDefense = /^(deny|sameorigin)$/i.test(xfo.trim()) || hasFrameAncestors;
  const hasNosniff = /^nosniff$/i.test(xcto.trim());
  const hasReferrerPolicy = rp.length > 0;

  const present = [];
  const missing = [];
  (hasHsts ? present : missing).push("strict-transport-security");
  (hasCsp ? present : missing).push("content-security-policy");
  if (hasClickjackingDefense) present.push(hasFrameAncestors ? "csp:frame-ancestors" : "x-frame-options");
  else missing.push("x-frame-options");
  (hasNosniff ? present : missing).push("x-content-type-options");
  (hasReferrerPolicy ? present : missing).push("referrer-policy");

  const count = [hasHsts, hasCsp, hasClickjackingDefense, hasNosniff, hasReferrerPolicy].filter(Boolean).length;
  const grade = !hasAny ? null : (count >= 5 ? "A" : (count >= 3 ? "B" : (count >= 2 ? "C" : "F")));
  const isPublicHttps = Boolean(pageUrl && /^https:\/\//i.test(pageUrl) && !isLocalOrigin(pageUrl));

  const findings = [];
  if (hasAny && isPublicHttps && !hasHsts) {
    findings.push({
      kind: "missing-security-headers",
      category: "security",
      severity: "major",
      penalty: 6,
      target: "Strict-Transport-Security",
      endpoint: pageUrl,
      titleKo: "HTTP 보안 헤더 누락 (`Strict-Transport-Security`)",
      titleEn: "Missing HTTP security header (`Strict-Transport-Security`)",
      fixKo: "`vercel.json` / `next.config.mjs` 또는 웹 서버 응답 헤더에 `Strict-Transport-Security: max-age=31536000; includeSubDomains`를 추가하세요.",
      fixEn: "Add `Strict-Transport-Security: max-age=31536000; includeSubDomains` in `vercel.json`, `next.config.mjs`, or your web server."
    });
  }
  return {
    summary: {
      inspected: hasAny,
      grade,
      present: hasAny ? present : [],
      missing: hasAny ? missing : [],
      hasHsts,
      hasCsp,
      hasClickjackingDefense,
      hasNosniff,
      hasReferrerPolicy
    },
    findings
  };
}

export async function runReadOnlySecurityProbes({
  pageUrl,
  supabaseProjectUrl,
  tabId,
  sameOriginScriptUrls = [],
  sameOriginLinks = [],
  strict = false,
  fetchImpl = globalThis.fetch
}) {
  const findings = [];
  let securityHeaders = null;
  let launchReadiness = {
    inspected: false,
    hasRobotsTxt: false,
    blocksAllCrawlers: false,
    hasSitemapDirective: false,
    hasLlmsTxt: false
  };
  let linkProbeSummary = { checkedCount: 0, brokenCount: 0 };
  let origin = null;
  try {
    origin = pageUrl ? new URL(pageUrl).origin : null;
  } catch {
    origin = null;
  }

  // 0. Live main-document HTTP security headers inspection (HEAD -> GET fallback, zero secrets stored)
  if (pageUrl && isAuditableUrl(pageUrl)) {
    try {
      let headRes = await fetchWithTimeout(pageUrl, { method: "HEAD", credentials: "omit" }, 4000, fetchImpl);
      if (headRes && (headRes.status === 405 || headRes.status === 501)) {
        headRes = await fetchWithTimeout(pageUrl, { method: "GET", credentials: "omit" }, 4000, fetchImpl);
      }
      if (headRes && headRes.headers) {
        const evalHeaders = classifyExtensionSecurityHeaders(pageUrl, headRes.headers);
        securityHeaders = evalHeaders.summary;
        for (const f of evalHeaders.findings) findings.push(f);
      }
    } catch {}
  }

  // Pull ephemeral anon key directly from the live tab only for this opt-in check (never persisted).
  let ephemeralAnonKey = null;
  if (supabaseProjectUrl && tabId && typeof chrome !== "undefined" && chrome.scripting?.executeScript) {
    try {
      const res = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => globalThis.__PROOFRUN_AUDIT__?.getEphemeralSupabaseKey?.() || null
      });
      ephemeralAnonKey = res?.[0]?.result || null;
    } catch {}
  }

  // 1. Supabase PostgREST RLS open-table probe (GET only, max 3 tables, limit=1, 0 row data stored)
  if (supabaseProjectUrl && ephemeralAnonKey) {
    const base = String(supabaseProjectUrl).replace(/\/+$/, "");
    const headers = {
      apikey: ephemeralAnonKey,
      Authorization: `Bearer ${ephemeralAnonKey}`,
      Accept: "application/openapi+json, application/json"
    };
    try {
      const specRes = await fetchWithTimeout(`${base}/rest/v1/`, { method: "GET", headers }, 4000, fetchImpl);
      if (specRes && specRes.ok && !isHtmlContentType(specRes)) {
        const spec = await specRes.json().catch(() => null);
        const rawPaths = spec && typeof spec === "object" && spec.paths && typeof spec.paths === "object"
          ? Object.keys(spec.paths)
          : [];
        const tables = rawPaths
          .map((p) => String(p).replace(/^\/+/, ""))
          .filter((name) => /^[A-Za-z0-9_-]{1,64}$/.test(name) && !name.startsWith("rpc"));
        const candidates = rankSupabaseTables(tables).slice(0, 3);
        for (const table of candidates) {
          try {
            const tableUrl = `${base}/rest/v1/${encodeURIComponent(table)}?select=*&limit=1`;
            const rowRes = await fetchWithTimeout(tableUrl, {
              method: "GET",
              headers: { ...headers, Prefer: "count=exact" }
            }, 4000, fetchImpl);
            if (!rowRes || rowRes.status !== 200 || isHtmlContentType(rowRes)) continue;
            const rows = await rowRes.json().catch(() => null);
            if (Array.isArray(rows) && rows.length > 0 && rows[0] && typeof rows[0] === "object") {
              const approxCount = parseContentRangeCount(rowRes.headers?.get?.("content-range"));
              findings.push({
                kind: "supabase-rls-open",
                category: "security",
                severity: "blocker",
                penalty: 25,
                target: table,
                endpoint: `${base}/rest/v1/${table}`,
                columnsCount: Object.keys(rows[0]).length,
                ...(approxCount !== null ? { approxCount } : {}),
                titleKo: `Supabase RLS 미설정 테이블 노출 (\`${table}\`)`,
                titleEn: `Supabase table \`${table}\` readable without RLS`,
                fixKo: `ALTER TABLE public."${table.replace(/"/g, "\"\"")}" ENABLE ROW LEVEL SECURITY; 실행 후 auth.uid() 기반 정책을 추가하세요.`,
                fixEn: `Run ALTER TABLE public."${table.replace(/"/g, "\"\"")}" ENABLE ROW LEVEL SECURITY; and add least-privilege auth.uid() policies.`
              });
            }
          } catch {}
        }
      }
    } catch {}
  }

  // 2. Exposed /.env check (never stores content)
  if (origin) {
    try {
      const envUrl = `${origin}/.env`;
      const envRes = await fetchWithTimeout(envUrl, { method: "GET" }, 4000, fetchImpl);
      if (envRes && envRes.status === 200 && !isHtmlContentType(envRes)) {
        const body = (await envRes.text().catch(() => "")).slice(0, 8192);
        if (!/<!doctype html|<html\b/i.test(body)) {
          const envLines = body.split(/\r?\n/).filter((l) => /^\s*(?:export\s+)?[A-Z][A-Z0-9_]{2,}\s*=\s*\S+/.test(l));
          const hasSensitiveKey = /\b(?:DATABASE_URL|SUPABASE_|STRIPE_|OPENAI_|ANTHROPIC_|SECRET|PRIVATE_KEY|API_KEY|AWS_)\w*\s*=/i.test(body);
          if (envLines.length >= 2 || (envLines.length >= 1 && hasSensitiveKey)) {
            findings.push({
              kind: "exposed-env",
              category: "security",
              severity: "blocker",
              penalty: 25,
              target: "/.env",
              endpoint: envUrl,
              varCount: envLines.length,
              titleKo: "환경 변수 파일(`/.env`) 외부 공개 노출",
              titleEn: "Publicly accessible `/.env` file exposed",
              fixKo: "공개 배포 디렉터리에서 .env를 삭제하고 웹 서버/CDN에서 dotfile 접근을 차단한 뒤 모든 키를 재발급하세요.",
              fixEn: "Remove .env from public assets, block dotfiles at your server/CDN, and rotate every exposed secret."
            });
          }
        }
      }
    } catch {}

    // 3. Exposed /.git/HEAD check
    try {
      const gitUrl = `${origin}/.git/HEAD`;
      const gitRes = await fetchWithTimeout(gitUrl, { method: "GET" }, 4000, fetchImpl);
      if (gitRes && gitRes.status === 200 && !isHtmlContentType(gitRes)) {
        const body = (await gitRes.text().catch(() => "")).trim().slice(0, 512);
        if (/^ref:\s*refs\/heads\/[^\s]+$/.test(body) || /^[a-f0-9]{40}$/i.test(body)) {
          findings.push({
            kind: "exposed-git",
            category: "security",
            severity: "blocker",
            penalty: 22,
            target: "/.git/HEAD",
            endpoint: gitUrl,
            titleKo: "Git 메타데이터(`/.git/HEAD`) 외부 공개 노출",
            titleEn: "Publicly accessible `/.git/HEAD` repository metadata",
            fixKo: "배포 산출물에서 .git 폴더를 제외하고 웹 서버에서 /.git/* 접근을 403/404로 차단하세요.",
            fixEn: "Exclude .git from deployments and deny HTTP access to /.git/*."
          });
        }
      }
    } catch {}

    // 4. Production *.js.map source maps (skip localhost)
    if (!isLocalOrigin(origin) || strict) {
      const checked = new Set();
      for (const rawUrl of (Array.isArray(sameOriginScriptUrls) ? sameOriginScriptUrls : []).slice(0, 3)) {
        try {
          const parsed = new URL(rawUrl, origin);
          if (parsed.origin !== origin || !/\.m?js$/i.test(parsed.pathname)) continue;
          const mapUrl = `${parsed.origin}${parsed.pathname}.map`;
          if (checked.has(mapUrl)) continue;
          checked.add(mapUrl);
          const mapRes = await fetchWithTimeout(mapUrl, { method: "GET" }, 4000, fetchImpl);
          if (mapRes && mapRes.status === 200 && !isHtmlContentType(mapRes)) {
            const snippet = (await mapRes.text().catch(() => "")).slice(0, 4096);
            if (/"version"\s*:\s*3\b/.test(snippet) && /"sources"\s*:\s*\[/.test(snippet)) {
              findings.push({
                kind: "exposed-sourcemap",
                category: "security",
                severity: "major",
                penalty: 8,
                target: `${parsed.pathname}.map`,
                endpoint: mapUrl,
                titleKo: `프로덕션 소스맵(\`${parsed.pathname}.map\`) 공개 노출`,
                titleEn: `Production source map \`${parsed.pathname}.map\` publicly accessible`,
                fixKo: "프로덕션 빌드에서 공개 소스맵(sourcemap: false 또는 hidden)을 비활성화하세요.",
                fixEn: "Disable public source maps (sourcemap: false or hidden) in production builds."
              });
            }
          }
        } catch {}
      }

      // 5. Production Launch Readiness (/robots.txt Disallow: / guard & /llms.txt)
      launchReadiness.inspected = true;
      try {
        const robotsRes = await fetchWithTimeout(`${origin}/robots.txt`, { method: "GET", redirect: "follow" }, 3000, fetchImpl);
        if (robotsRes && robotsRes.status === 200 && !isHtmlContentType(robotsRes)) {
          const robotsText = (await robotsRes.text().catch(() => "")).slice(0, 16384);
          const parsedRobots = parseRobotsTxtExt(robotsText);
          if (!parsedRobots.isHtmlFallback) {
            launchReadiness.hasRobotsTxt = true;
            launchReadiness.blocksAllCrawlers = parsedRobots.blocksAllCrawlers;
            launchReadiness.hasSitemapDirective = parsedRobots.hasSitemapDirective;
            if (parsedRobots.blocksAllCrawlers) {
              findings.push({
                kind: "robots-disallow-all",
                category: "seo",
                severity: "blocker",
                penalty: 15,
                target: "/robots.txt",
                endpoint: `${origin}/robots.txt`,
                titleKo: "robots.txt 전체 크롤러 차단 (`Disallow: /`)",
                titleEn: "robots.txt blocks all search engines (`Disallow: /`)",
                fixKo: "public/robots.txt (또는 Next.js app/robots.ts)에서 `Disallow: /`를 `Allow: /`로 변경해 검색 노출을 복구하세요.",
                fixEn: "Update public/robots.txt (or app/robots.ts) to replace `Disallow: /` with `Allow: /` before launch."
              });
            }
          }
        }
      } catch {}
      try {
        const llmsRes = await fetchWithTimeout(`${origin}/llms.txt`, { method: "GET", redirect: "follow" }, 3000, fetchImpl);
        if (llmsRes && llmsRes.status === 200 && !isHtmlContentType(llmsRes)) {
          const llmsText = (await llmsRes.text().catch(() => "")).trim();
          if (llmsText.length >= 20 && !/^<!doctype html|^<html\b/i.test(llmsText)) {
            launchReadiness.hasLlmsTxt = true;
          }
        }
      } catch {}
    }

    // 6. On-page same-origin broken link & image asset probe (bounded to 12 URLs, HEAD -> GET fallback)
    const linkList = (Array.isArray(sameOriginLinks) ? sameOriginLinks : [])
      .map((entry) => (typeof entry === "string" ? { url: entry, kind: "link" } : entry))
      .filter((entry) => {
        try {
          return entry?.url && new URL(entry.url).origin === origin;
        } catch {
          return false;
        }
      })
      .slice(0, 12);

    const checkOneLink = async (item) => {
      linkProbeSummary.checkedCount += 1;
      try {
        let res = await fetchWithTimeout(item.url, { method: "HEAD", redirect: "follow", credentials: "omit" }, 2500, fetchImpl);
        if (res && (res.status === 405 || res.status === 501)) {
          res = await fetchWithTimeout(item.url, { method: "GET", redirect: "follow", credentials: "omit" }, 2500, fetchImpl);
        }
        if (res && res.status >= 400) {
          linkProbeSummary.brokenCount += 1;
          const shortPath = (() => { try { return new URL(item.url).pathname; } catch { return item.url; } })();
          findings.push({
            kind: "broken-link",
            category: "visual",
            severity: "major",
            penalty: 8,
            target: shortPath,
            endpoint: item.url,
            status: res.status,
            titleKo: `깨진 ${item.kind === "image" ? "이미지" : "링크"} HTTP ${res.status} (${shortPath})`,
            titleEn: `Broken ${item.kind === "image" ? "image" : "link"} HTTP ${res.status} (${shortPath})`,
            fixKo: `${shortPath} (${item.url})의 대상 경로를 복구하거나 깨진 링크/에셋 참조를 수정하세요.`,
            fixEn: `Restore the missing route/asset at ${shortPath} (${item.url}) or update the broken reference.`
          });
        }
      } catch {}
    };

    for (let i = 0; i < linkList.length; i += 4) {
      await Promise.all(linkList.slice(i, i + 4).map(checkOneLink));
    }
  }

  return { findings, securityHeaders, launchReadiness, linkProbeSummary };
}

function recomputeHealthScore(issues) {
  let score = 100;
  for (const item of issues) {
    score -= Number(item?.penalty ?? 6);
  }
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const grade = clamped >= 90 ? "A" : (clamped >= 75 ? "B" : (clamped >= 55 ? "C" : (clamped >= 40 ? "D" : "F")));
  const hasBlocker = issues.some((i) => i.severity === "blocker");
  const verdict = !hasBlocker && issues.length === 0 ? "PASS" : "FAIL";
  return { healthScore: clamped, grade, verdict };
}

if (typeof chrome !== "undefined" && chrome.action?.onClicked) chrome.action.onClicked.addListener(async (tab) => {
  // Open Side Panel synchronously first while user gesture is active.
  const openPanelPromise = chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});

  if (!tab?.id || !isAuditableUrl(tab.url)) {
    const restricted = {
      restricted: true,
      url: tab?.url || "",
      title: tab?.title || "",
      tabId: tab?.id || null,
      auditedAt: new Date().toISOString(),
      error: "ProofRun can audit http:// and https:// pages only (Chrome internal pages cannot be inspected)."
    };
    await chrome.storage.session.set({ [SESSION_KEY]: restricted });
    await openPanelPromise;
    try {
      await chrome.runtime.sendMessage({ type: "AUDIT_UPDATED", report: restricted });
    } catch {}
    return;
  }

  await openPanelPromise;
  try {
    await injectAndAuditTab(tab.id, { showPins: true });
  } catch (err) {
    const failed = {
      restricted: true,
      url: tab.url,
      title: tab.title || "",
      tabId: tab.id,
      auditedAt: new Date().toISOString(),
      error: err?.message || String(err)
    };
    await chrome.storage.session.set({ [SESSION_KEY]: failed });
    try {
      await chrome.runtime.sendMessage({ type: "AUDIT_UPDATED", report: failed });
    } catch {}
  }
});

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "GET_LATEST_AUDIT") {
    (async () => {
      try {
        const stored = await chrome.storage.session.get(SESSION_KEY);
        sendResponse({ ok: true, report: stored?.[SESSION_KEY] || null });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message.type === "RE_AUDIT_TAB") {
    (async () => {
      try {
        const stored = await chrome.storage.session.get(SESSION_KEY);
        const tabId = message.tabId || stored?.[SESSION_KEY]?.tabId;
        if (!tabId) {
          sendResponse({ ok: false, needsIconClick: true, error: "Click the ProofRun toolbar icon on the page you want to audit." });
          return;
        }
        const report = await injectAndAuditTab(tabId, { showPins: message.showPins !== false });
        sendResponse({ ok: true, report });
      } catch (err) {
        sendResponse({
          ok: false,
          needsIconClick: true,
          error: err?.message || "Click the ProofRun toolbar icon once on this tab to grant one-time page access."
        });
      }
    })();
    return true;
  }

  if (message.type === "RUN_SECURITY_PROBE") {
    (async () => {
      try {
        const stored = await chrome.storage.session.get(SESSION_KEY);
        const current = stored?.[SESSION_KEY];
        if (!current || !isAuditableUrl(current.url)) {
          sendResponse({ ok: false, error: "Audit an http/https page first before running security probes." });
          return;
        }
        const probeResult = await runReadOnlySecurityProbes({
          pageUrl: current.url,
          supabaseProjectUrl: current.supabaseProjectUrl || null,
          tabId: current.tabId || null,
          sameOriginScriptUrls: current.sameOriginScriptUrls || [],
          sameOriginLinks: current.sameOriginLinks || []
        });
        const probeFindings = Array.isArray(probeResult?.findings) ? probeResult.findings : [];
        const baseIssues = (Array.isArray(current.issues) ? current.issues : []).filter(
          (i) => !["supabase-rls-open", "exposed-env", "exposed-git", "exposed-sourcemap", "missing-security-headers", "robots-disallow-all", "broken-link"].includes(i.kind)
        );
        const mergedIssues = [...probeFindings, ...baseIssues];
        const scored = recomputeHealthScore(mergedIssues);
        const updated = {
          ...current,
          ...scored,
          ...(probeResult?.securityHeaders ? { securityHeaders: probeResult.securityHeaders } : {}),
          ...(probeResult?.launchReadiness ? { launchReadiness: probeResult.launchReadiness } : {}),
          ...(probeResult?.linkProbeSummary ? { linkProbeSummary: probeResult.linkProbeSummary } : {}),
          issues: mergedIssues,
          securityProbeRan: true,
          securityProbeFindingsCount: probeFindings.length,
          securityProbeAt: new Date().toISOString()
        };
        await chrome.storage.session.set({ [SESSION_KEY]: updated });
        await updateBadgeForReport(updated.tabId, updated);
        sendResponse({ ok: true, report: updated, probeFindings });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message.type === "HIGHLIGHT_PIN" || message.type === "TOGGLE_PINS" || message.type === "CLEAR_PINS") {
    (async () => {
      try {
        const stored = await chrome.storage.session.get(SESSION_KEY);
        const tabId = message.tabId || stored?.[SESSION_KEY]?.tabId;
        if (!tabId) {
          sendResponse({ ok: false, error: "No active audited tab." });
          return;
        }
        await chrome.scripting.executeScript({
          target: { tabId },
          func: (cmd) => {
            const api = globalThis.__PROOFRUN_AUDIT__;
            if (!api) return false;
            if (cmd.type === "HIGHLIGHT_PIN") return api.highlightPin(cmd.pinIndex);
            if (cmd.type === "TOGGLE_PINS") return api.setPinsVisible(Boolean(cmd.visible));
            if (cmd.type === "CLEAR_PINS") return api.clearPins();
            return false;
          },
          args: [message]
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message.type === "GET_RECORDED_FLOW") {
    (async () => {
      try {
        const stored = await chrome.storage.session.get(FLOW_SESSION_KEY);
        sendResponse({ ok: true, flowState: stored?.[FLOW_SESSION_KEY] || null });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message.type === "RECORDED_STEP") {
    (async () => {
      try {
        const stored = await chrome.storage.session.get(FLOW_SESSION_KEY);
        const cur = stored?.[FLOW_SESSION_KEY] || { recording: true, name: "Vibe Flow", startUrl: message.startUrl || "", steps: [] };
        const steps = Array.isArray(cur.steps) ? [...cur.steps, message.step] : [message.step];
        const next = { ...cur, startUrl: cur.startUrl || message.startUrl || "", steps };
        await chrome.storage.session.set({ [FLOW_SESSION_KEY]: next });
        try {
          await chrome.runtime.sendMessage({ type: "FLOW_UPDATED", flowState: next });
        } catch {}
        sendResponse({ ok: true, flowState: next });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message.type === "START_RECORDING" || message.type === "STOP_RECORDING" || message.type === "REPLAY_FLOW") {
    (async () => {
      try {
        const auditStored = await chrome.storage.session.get([SESSION_KEY, FLOW_SESSION_KEY]);
        const tabId = message.tabId || auditStored?.[SESSION_KEY]?.tabId;
        if (!tabId) {
          sendResponse({ ok: false, error: "Click the ProofRun toolbar icon once on the target tab first." });
          return;
        }
        await chrome.scripting.executeScript({ target: { tabId }, files: ["content/audit-overlay.js"] });
        if (message.type === "START_RECORDING") {
          const curFlow = auditStored?.[FLOW_SESSION_KEY] || { name: message.name || "Vibe Flow", startUrl: auditStored?.[SESSION_KEY]?.url || "", steps: [] };
          const res = await chrome.scripting.executeScript({
            target: { tabId },
            func: (steps) => globalThis.__PROOFRUN_AUDIT__?.startRecording({ initialSteps: steps }),
            args: [curFlow.steps || []]
          });
          const data = res?.[0]?.result || {};
          const next = {
            recording: true,
            name: message.name || curFlow.name || "Vibe Flow",
            startUrl: data.startUrl || curFlow.startUrl || "",
            steps: Array.isArray(data.steps) ? data.steps : (curFlow.steps || [])
          };
          await chrome.storage.session.set({ [FLOW_SESSION_KEY]: next });
          sendResponse({ ok: true, flowState: next });
          return;
        }
        if (message.type === "STOP_RECORDING") {
          const curFlow = auditStored?.[FLOW_SESSION_KEY] || { name: "Vibe Flow", startUrl: "", steps: [] };
          const res = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => globalThis.__PROOFRUN_AUDIT__?.stopRecording()
          });
          const data = res?.[0]?.result || {};
          const next = {
            ...curFlow,
            recording: false,
            startUrl: curFlow.startUrl || data.startUrl || "",
            steps: Array.isArray(curFlow.steps) && curFlow.steps.length > 0 ? curFlow.steps : (data.steps || [])
          };
          await chrome.storage.session.set({ [FLOW_SESSION_KEY]: next });
          sendResponse({ ok: true, flowState: next });
          return;
        }
        if (message.type === "REPLAY_FLOW") {
          const res = await chrome.scripting.executeScript({
            target: { tabId },
            func: async (flowPayload) => globalThis.__PROOFRUN_AUDIT__?.replayRecordedFlow(flowPayload),
            args: [message.flow]
          });
          sendResponse({ ok: true, replay: res?.[0]?.result || { ok: false, stepResults: [] } });
          return;
        }
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message.type === "START_ELEMENT_PICKER" || message.type === "STOP_ELEMENT_PICKER") {
    (async () => {
      try {
        const stored = await chrome.storage.session.get(SESSION_KEY);
        const tabId = message.tabId || stored?.[SESSION_KEY]?.tabId;
        if (!tabId) {
          sendResponse({ ok: false, error: "Click the ProofRun toolbar icon once on the target tab first." });
          return;
        }
        await chrome.scripting.executeScript({ target: { tabId }, files: ["content/audit-overlay.js"] });
        const res = await chrome.scripting.executeScript({
          target: { tabId },
          func: (start) => start
            ? globalThis.__PROOFRUN_AUDIT__?.startElementPicker()
            : globalThis.__PROOFRUN_AUDIT__?.stopElementPicker(),
          args: [message.type === "START_ELEMENT_PICKER"]
        });
        sendResponse({ ok: true, ...(res?.[0]?.result || {}) });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message.type === "ELEMENT_PICKED" || message.type === "PICKER_CANCELLED") {
    try {
      chrome.runtime.sendMessage(message).catch(() => {});
    } catch {}
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "SAVE_FLOW_STATE") {
    (async () => {
      try {
        await chrome.storage.session.set({ [FLOW_SESSION_KEY]: message.flowState });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  return false;
});
