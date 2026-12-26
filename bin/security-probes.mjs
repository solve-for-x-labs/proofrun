/**
 * Zero-dependency passive Supabase detection & opt-in read-only Vibe-Coding Security Probes.
 *
 * Ethics & Fail-Closed Guarantees:
 * - Passive detection (`detectSupabaseClientConfig`) makes ZERO network requests.
 * - Active probes (`runActiveSecurityProbes`) run ONLY when explicitly opted in (`--probe-security`),
 *   issue strictly read-only GET/HEAD requests, cap table checks at 3 tables (`limit=1`),
 *   NEVER mutate any remote state, and NEVER persist raw secrets, .env contents, or table row data.
 */

const SUPABASE_URL_RE = /https?:\/\/[a-z0-9-]{4,63}\.supabase\.co\b/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const SUPABASE_PUBLISHABLE_RE = /\bsb_publishable_[A-Za-z0-9_-]{16,}\b/g;

const HIGH_RISK_TABLE_HINTS = [
  "users", "user", "profiles", "profile", "accounts", "customers", "orders",
  "payments", "invoices", "subscriptions", "bookings", "leads", "contacts",
  "messages", "chats", "secrets", "api_keys", "tokens", "sessions", "admins"
];

function decodeJwtPayloadSafe(jwt) {
  try {
    const parts = String(jwt ?? "").split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
    const parsed = JSON.parse(Buffer.from(b64 + pad, "base64").toString("utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function maskKeyShort(key) {
  const s = String(key ?? "").trim();
  if (s.length <= 10) return "****";
  return `${s.slice(0, 6)}****${s.slice(-4)}`;
}

/**
 * Passively detect Supabase project URL and public anon/publishable key from already-loaded page sources.
 * Makes zero network requests.
 */
export function detectSupabaseClientConfig(sources = []) {
  if (!Array.isArray(sources) || sources.length === 0) {
    return { detected: false, projectUrl: null, anonKey: null, maskedKey: null, source: null };
  }
  let projectUrl = null;
  let anonKey = null;
  let foundSource = null;

  for (const entry of sources) {
    const text = String(entry?.text ?? "");
    if (!text) continue;
    const src = String(entry?.source || "inline-script");

    if (!projectUrl) {
      SUPABASE_URL_RE.lastIndex = 0;
      const m = SUPABASE_URL_RE.exec(text);
      if (m) {
        projectUrl = m[0].replace(/\/+$/, "");
        foundSource = src;
      }
    }
    if (!anonKey) {
      JWT_RE.lastIndex = 0;
      let jm;
      while ((jm = JWT_RE.exec(text)) !== null) {
        const payload = decodeJwtPayloadSafe(jm[0]);
        if (String(payload?.role ?? "").toLowerCase() === "anon" && (String(payload?.iss ?? "").toLowerCase().includes("supabase") || projectUrl)) {
          anonKey = jm[0];
          if (!foundSource) foundSource = src;
          break;
        }
      }
    }
    if (!anonKey) {
      SUPABASE_PUBLISHABLE_RE.lastIndex = 0;
      const pm = SUPABASE_PUBLISHABLE_RE.exec(text);
      if (pm) {
        anonKey = pm[0];
        if (!foundSource) foundSource = src;
      }
    }
    if (projectUrl && anonKey) break;
  }

  if (!projectUrl) {
    return { detected: false, projectUrl: null, anonKey: null, maskedKey: null, source: null };
  }
  return {
    detected: true,
    projectUrl,
    anonKey,
    maskedKey: anonKey ? maskKeyShort(anonKey) : null,
    source: foundSource
  };
}

async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = 3500) {
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    return await fetchImpl(url, {
      redirect: "manual",
      ...options,
      ...(ctrl ? { signal: ctrl.signal } : {})
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isHtmlContentType(res) {
  const ct = String(res?.headers?.get?.("content-type") ?? "").toLowerCase();
  return ct.includes("text/html") || ct.includes("application/xhtml");
}

function isLocalOrigin(urlStr) {
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]" || h.endsWith(".local");
  } catch {
    return false;
  }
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

/**
 * Run opt-in read-only Vibe-Coding Security Probes:
 * 1. Supabase PostgREST RLS open-table check (max 3 tables, limit=1, 0 row data stored)
 * 2. Publicly exposed /.env file check (0 file contents stored)
 * 3. Publicly exposed /.git/HEAD metadata check
 * 4. Public production *.js.map source-map check (up to 3 same-origin scripts)
 */
export async function runActiveSecurityProbes({
  pageUrl = "",
  supabaseConfig = null,
  sameOriginScriptUrls = [],
  strict = false,
  timeoutMs = 3500,
  fetchImpl = globalThis.fetch
} = {}) {
  const findings = [];
  if (typeof fetchImpl !== "function") {
    return { findings, probedTargets: [] };
  }

  let origin = null;
  try {
    origin = pageUrl ? new URL(pageUrl).origin : null;
  } catch {
    origin = null;
  }
  const probedTargets = [];

  // 1. Read-only Supabase RLS table probe (max 3 tables, limit=1, zero PII persisted)
  if (supabaseConfig?.projectUrl && supabaseConfig?.anonKey) {
    const base = String(supabaseConfig.projectUrl).replace(/\/+$/, "");
    const headers = {
      apikey: supabaseConfig.anonKey,
      Authorization: `Bearer ${supabaseConfig.anonKey}`,
      Accept: "application/openapi+json, application/json"
    };
    try {
      probedTargets.push(`${base}/rest/v1/`);
      const specRes = await fetchWithTimeout(fetchImpl, `${base}/rest/v1/`, { method: "GET", headers }, timeoutMs);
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
            probedTargets.push(tableUrl);
            const rowRes = await fetchWithTimeout(
              fetchImpl,
              tableUrl,
              { method: "GET", headers: { ...headers, Prefer: "count=exact" } },
              timeoutMs
            );
            if (!rowRes || rowRes.status !== 200 || isHtmlContentType(rowRes)) continue;
            const rows = await rowRes.json().catch(() => null);
            if (Array.isArray(rows) && rows.length > 0 && rows[0] && typeof rows[0] === "object") {
              const approxCount = parseContentRangeCount(rowRes.headers?.get?.("content-range"));
              findings.push({
                kind: "supabase-rls-open",
                target: table,
                endpoint: `${base}/rest/v1/${table}`,
                columnsCount: Object.keys(rows[0]).length,
                ...(approxCount !== null ? { approxCount } : {}),
                reason: "supabase-rls-open"
              });
            }
          } catch {}
        }
      }
    } catch {}
  }

  // 2. Exposed /.env check (never stores file content)
  if (origin) {
    try {
      const envUrl = `${origin}/.env`;
      probedTargets.push(envUrl);
      const envRes = await fetchWithTimeout(fetchImpl, envUrl, { method: "GET" }, timeoutMs);
      if (envRes && envRes.status === 200 && !isHtmlContentType(envRes)) {
        const body = (await envRes.text().catch(() => "")).slice(0, 8192);
        if (!/<!doctype html|<html\b/i.test(body)) {
          const envLines = body.split(/\r?\n/).filter((l) => /^\s*(?:export\s+)?[A-Z][A-Z0-9_]{2,}\s*=\s*\S+/.test(l));
          const hasSensitiveKey = /\b(?:DATABASE_URL|SUPABASE_|STRIPE_|OPENAI_|ANTHROPIC_|SECRET|PRIVATE_KEY|API_KEY|AWS_)\w*\s*=/i.test(body);
          if (envLines.length >= 2 || (envLines.length >= 1 && hasSensitiveKey)) {
            findings.push({
              kind: "exposed-env",
              target: "/.env",
              endpoint: envUrl,
              varCount: envLines.length,
              reason: "exposed-env-file"
            });
          }
        }
      }
    } catch {}

    // 3. Exposed /.git/HEAD check
    try {
      const gitUrl = `${origin}/.git/HEAD`;
      probedTargets.push(gitUrl);
      const gitRes = await fetchWithTimeout(fetchImpl, gitUrl, { method: "GET" }, timeoutMs);
      if (gitRes && gitRes.status === 200 && !isHtmlContentType(gitRes)) {
        const body = (await gitRes.text().catch(() => "")).trim().slice(0, 512);
        if (/^ref:\s*refs\/heads\/[^\s]+$/.test(body) || /^[a-f0-9]{40}$/i.test(body)) {
          findings.push({
            kind: "exposed-git",
            target: "/.git/HEAD",
            endpoint: gitUrl,
            reason: "exposed-git-metadata"
          });
        }
      }
    } catch {}

    // 4. Public production *.js.map source-map check (skip localhost unless strict)
    if (strict || !isLocalOrigin(origin)) {
      const checkedMaps = new Set();
      for (const rawUrl of (Array.isArray(sameOriginScriptUrls) ? sameOriginScriptUrls : []).slice(0, 3)) {
        try {
          const parsed = new URL(rawUrl, origin);
          if (parsed.origin !== origin || !/\.m?js$/i.test(parsed.pathname)) continue;
          const mapUrl = `${parsed.origin}${parsed.pathname}.map`;
          if (checkedMaps.has(mapUrl)) continue;
          checkedMaps.add(mapUrl);
          probedTargets.push(mapUrl);
          const mapRes = await fetchWithTimeout(fetchImpl, mapUrl, { method: "GET" }, timeoutMs);
          if (mapRes && mapRes.status === 200 && !isHtmlContentType(mapRes)) {
            const snippet = (await mapRes.text().catch(() => "")).slice(0, 4096);
            if (/"version"\s*:\s*3\b/.test(snippet) && /"sources"\s*:\s*\[/.test(snippet)) {
              findings.push({
                kind: "exposed-sourcemap",
                target: `${parsed.pathname}.map`,
                endpoint: mapUrl,
                reason: "exposed-production-sourcemap"
              });
            }
          }
        } catch {}
      }
    }
  }

  return { findings, probedTargets };
}
