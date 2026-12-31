/**
 * ProofRun Zero-Dependency Broken Link & Asset Crawler (`proofrun links`).
 *
 * - Crawls same-origin pages via BFS (up to `maxPages`) with zero external dependencies and zero browser overhead.
 * - Verifies internal links, images, stylesheets, scripts, and optional external links (`--external`) with bounded concurrency.
 * - SSRF-hardened: blocks private/loopback/metadata IP ranges when crawling public targets.
 * - Emits PBP v1 `links.json`, interactive Light/Dark `links.html`, optional SARIF 2.1.0, SHA-256 Sign-Off Receipt, and AI Fix Prompts.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { validateCheckUrl } from "./check.mjs";
import { computeFingerprint } from "./record.mjs";
import { buildSignOffReceipt, renderSignOffCertificateHtml } from "./receipt.mjs";

const sha = (v) => createHash("sha256").update(v).digest("hex");
const json = (v) => JSON.stringify(v, null, 2) + "\n";

const ASSET_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|ico|pdf|zip|tar|gz|mp4|webm|mp3|woff2?|ttf|eot|css|js|mjs|cjs|json|xml|map|txt)$/i;
const PRIVATE_HOST_RE = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[::1\]|::1|.*\.local|.*\.internal)$/i;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

export function isPrivateHostname(hostname) {
  return PRIVATE_HOST_RE.test(String(hostname || "").trim().toLowerCase());
}

export function isSafeCrawlTarget(rawUrl, entryOrigin) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ""));
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  let entryParsed;
  try {
    entryParsed = new URL(String(entryOrigin || ""));
  } catch {
    return false;
  }
  if (parsed.origin === entryParsed.origin) return true;
  if (isPrivateHostname(parsed.hostname)) return false;
  return true;
}

function normalizeTargetUrl(rawHref, baseUrl) {
  const trimmed = String(rawHref || "").trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  if (/^(mailto:|tel:|javascript:|data:|blob:|about:)/i.test(trimmed)) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;
    resolved.hash = "";
    return resolved.toString();
  } catch {
    return null;
  }
}

/**
 * Extracts `<a href>`, `<img src>`, `<script src>`, and `<link href>` references from raw HTML.
 * Strips HTML comments, `<style>` blocks, and inline `<script>` bodies to avoid false positives.
 */
export function extractHtmlReferences(html, baseUrl) {
  const raw = String(html || "");
  if (!raw) return [];

  const refs = [];
  const seen = new Set();
  const pushRef = (rawTarget, kind) => {
    const normalized = normalizeTargetUrl(rawTarget, baseUrl);
    if (!normalized) return;
    const key = `${kind}|${normalized}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ url: normalized, kind });
  };

  // Strip comments first
  const noComments = raw.replace(/<!--[\s\S]*?-->/g, "");

  // Extract external <script src="..."> before stripping script bodies
  const scriptTagRe = /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*>/gi;
  let m;
  while ((m = scriptTagRe.exec(noComments)) !== null) {
    pushRef(m[1] ?? m[2] ?? m[3] ?? "", "script");
  }

  // Strip <script>...</script> and <style>...</style> bodies
  const cleanHtml = noComments
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");

  const aRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*>/gi;
  while ((m = aRe.exec(cleanHtml)) !== null) {
    pushRef(m[1] ?? m[2] ?? m[3] ?? "", "link");
  }

  const imgRe = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*>/gi;
  while ((m = imgRe.exec(cleanHtml)) !== null) {
    pushRef(m[1] ?? m[2] ?? m[3] ?? "", "image");
  }

  const linkRe = /<link\b([^>]*)>/gi;
  while ((m = linkRe.exec(cleanHtml)) !== null) {
    const attrs = m[1] || "";
    const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
    const relVal = String(relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? "").toLowerCase();
    if (!/\b(stylesheet|icon|shortcut|preload|canonical)\b/.test(relVal)) continue;
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
    if (hrefMatch) {
      pushRef(hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "", "asset");
    }
  }

  return refs;
}

async function fetchWithTimeout(fetchImpl, url, { method = "GET", timeoutMs = 8000 } = {}) {
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    return await fetchImpl(url, {
      method,
      redirect: "follow",
      headers: { "User-Agent": "ProofRun-LinkAuditor/3.4" },
      ...(ctrl ? { signal: ctrl.signal } : {})
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runPool(items, concurrency, worker) {
  const cap = Math.max(1, Math.min(12, Number(concurrency) || 6));
  const results = new Array(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(cap, items.length) }, async () => {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

function buildLinksFixPrompt(manifest, { lang = "ko" } = {}) {
  const isKo = lang !== "en";
  const broken = manifest.brokenLinks || [];
  if (broken.length === 0) {
    return isKo
      ? `ProofRun 링크 검사 통과 (${manifest.pagesCrawled}페이지, ${manifest.linksChecked}개 링크/에셋 정상).`
      : `ProofRun link audit passed (${manifest.pagesCrawled} pages, ${manifest.linksChecked} links/assets verified).`;
  }
  const lines = [
    isKo
      ? `아래 ProofRun 링크·에셋 검사(${manifest.healthScore}/100 · ${manifest.grade})에서 발견된 깨진 링크 ${broken.length}건을 수정해 주세요:`
      : `Fix the ${broken.length} broken link(s)/asset(s) found by ProofRun Link Audit (${manifest.healthScore}/100 · ${manifest.grade}):`,
    "",
    `Target: ${manifest.entryUrl}`,
    ""
  ];
  for (const item of broken.slice(0, 20)) {
    const pages = (item.foundOn || []).slice(0, 3).join(", ");
    const reason = item.status ? `HTTP ${item.status}` : (item.error || "unreachable");
    lines.push(
      isKo
        ? `- [${item.kind}] \`${item.url}\` -> ${reason} (발견 페이지: ${pages || manifest.entryUrl})`
        : `- [${item.kind}] \`${item.url}\` -> ${reason} (referenced on: ${pages || manifest.entryUrl})`
    );
  }
  lines.push(
    "",
    isKo
      ? "수정 후 `proofrun links`를 재실행해 깨진 링크 0건(PASS)인지 확인하세요."
      : "Re-run `proofrun links` after fixing to verify 0 broken links (PASS)."
  );
  return lines.join("\n");
}

function buildLinksSarif(manifest) {
  const results = (manifest.brokenLinks || []).map((item) => ({
    ruleId: item.kind === "link" ? "proofrun/broken-link" : "proofrun/broken-asset",
    level: "error",
    message: {
      text: `${item.kind} ${item.url} returned ${item.status ? `HTTP ${item.status}` : (item.error || "network error")} (found on ${(item.foundOn || [])[0] || manifest.entryUrl})`
    },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: item.foundOn?.[0] || manifest.entryUrl }
        }
      }
    ]
  }));
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "ProofRun",
            informationUri: "https://github.com/solve-for-x-labs/proofrun",
            rules: [
              {
                id: "proofrun/broken-link",
                name: "BrokenHttpLink",
                shortDescription: { text: "Internal or external hyperlink returned HTTP 4xx/5xx or failed to connect." }
              },
              {
                id: "proofrun/broken-asset",
                name: "BrokenPageAsset",
                shortDescription: { text: "Image, stylesheet, or script asset returned HTTP 4xx/5xx or failed to load." }
              }
            ]
          }
        },
        results
      }
    ]
  };
}

export function renderLinkAuditHtml(manifest, { lang = "ko" } = {}) {
  const isKo = lang !== "en";
  const brand = manifest?.branding?.brand || "ProofRun";
  const client = manifest?.branding?.client || "";
  const heading = `${client ? `${brand} · ${client}` : brand} — ${isKo ? "링크 · 에셋 전수 검사" : "Broken Link & Asset Audit"}`;
  const passed = manifest.verdict === "PASS";
  const broken = manifest.brokenLinks || [];
  const warnings = manifest.warnings || [];
  const promptText = manifest.fixPrompt?.[isKo ? "ko" : "en"] || "";

  const brokenRows = broken.length === 0
    ? `<div class="ok-box">${isKo ? "깨진 링크와 에셋이 0건입니다." : "Zero broken links or assets detected."}</div>`
    : `<table class="tbl"><thead><tr><th>${isKo ? "유형" : "Kind"}</th><th>URL</th><th>${isKo ? "상태" : "Status"}</th><th>${isKo ? "발견 페이지" : "Found On"}</th></tr></thead><tbody>${broken.map((b) => `<tr><td><span class="chip bad">${escapeHtml(b.kind)}</span></td><td><code>${escapeHtml(b.url)}</code></td><td>${escapeHtml(b.status ? `HTTP ${b.status}` : (b.error || "error"))}</td><td>${escapeHtml((b.foundOn || []).slice(0, 2).join(", "))}</td></tr>`).join("")}</tbody></table>`;

  const warnSection = warnings.length > 0
    ? `<section><h2>${isKo ? `외부 봇 차단/주의 (${warnings.length}건)` : `External Rate-Limited / Warnings (${warnings.length})`}</h2><ul>${warnings.map((w) => `<li><code>${escapeHtml(w.url)}</code> — HTTP ${escapeHtml(String(w.status || w.error || ""))}</li>`).join("")}</ul></section>`
    : "";

  return `<!doctype html>
<html lang="${isKo ? "ko" : "en"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>${escapeHtml(heading)}</title>
  <style>
    :root { color-scheme: light dark; --bg: light-dark(#f8fafc,#0b1120); --surf: light-dark(#fff,#111827); --line: light-dark(#e2e8f0,#283548); --ink: light-dark(#0f172a,#f8fafc); --muted: light-dark(#475569,#94a3b8); --pass: #047857; --pass-bg: light-dark(#ecfdf5,rgba(16,185,129,.16)); --fail: #dc2626; --fail-bg: light-dark(#fef2f2,rgba(220,38,38,.16)); }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px 16px; background: var(--bg); color: var(--ink); font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Pretendard", "Segoe UI", sans-serif; }
    main { max-width: 980px; margin: 0 auto; background: var(--surf); border: 1px solid var(--line); border-radius: 16px; padding: 24px; }
    header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; border-bottom: 1px solid var(--line); padding-bottom: 16px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 21px; }
    h2 { font-size: 15px; margin: 22px 0 10px; }
    .meta { color: var(--muted); font-size: 13px; margin-top: 4px; }
    .pill { display: inline-block; padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 800; background: ${passed ? "var(--pass-bg)" : "var(--fail-bg)"}; color: ${passed ? "var(--pass)" : "var(--fail)"}; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 20px; }
    .kpi { border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; }
    .kpi .lbl { font-size: 11.5px; color: var(--muted); font-weight: 700; text-transform: uppercase; }
    .kpi .val { font-size: 22px; font-weight: 800; margin-top: 4px; }
    .tbl { width: 100%; border-collapse: collapse; font-size: 13px; }
    .tbl th, .tbl td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--line); vertical-align: top; overflow-wrap: anywhere; }
    .chip { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; }
    .chip.bad { background: var(--fail-bg); color: var(--fail); }
    .ok-box { padding: 14px 16px; border-radius: 10px; background: var(--pass-bg); color: var(--pass); font-weight: 700; }
    pre { overflow: auto; padding: 12px; border-radius: 10px; border: 1px solid var(--line); font: 12px/1.5 ui-monospace, monospace; white-space: pre-wrap; }
  </style>
</head>
<body>
<main>
  <header>
    <div>
      <h1>${escapeHtml(heading)}</h1>
      <div class="meta">${escapeHtml(manifest.entryUrl)} · ${escapeHtml(manifest.capturedAt)}</div>
    </div>
    <span class="pill">${escapeHtml(manifest.verdict)} · ${manifest.healthScore}/100 (${escapeHtml(manifest.grade)})</span>
  </header>
  <section class="kpis">
    <div class="kpi"><div class="lbl">${isKo ? "크롤링 페이지" : "Pages Crawled"}</div><div class="val">${manifest.pagesCrawled}</div></div>
    <div class="kpi"><div class="lbl">${isKo ? "검증 링크·에셋" : "Links & Assets"}</div><div class="val">${manifest.linksChecked}</div></div>
    <div class="kpi"><div class="lbl">${isKo ? "깨진 링크" : "Broken"}</div><div class="val">${manifest.brokenCount}</div></div>
    <div class="kpi"><div class="lbl">${isKo ? "건강 점수" : "Health Score"}</div><div class="val">${manifest.healthScore}/100</div></div>
  </section>
  <section>
    <h2>${isKo ? "검증 결과" : "Broken Links & Assets"}</h2>
    ${brokenRows}
  </section>
  ${warnSection}
  <section>
    <h2>${isKo ? "AI 수정 프롬프트" : "AI Fix Prompt"}</h2>
    <pre>${escapeHtml(promptText)}</pre>
  </section>
</main>
</body>
</html>
`;
}

export async function runLinkAudit(rawEntryUrl, {
  maxPages = 15,
  maxLinks = 120,
  checkExternal = false,
  concurrency = 6,
  timeoutMs = 8000,
  outDir = null,
  repo = process.cwd(),
  sarif = false,
  receipt = false,
  brand = null,
  client = null,
  lang = "ko",
  fetchImpl = globalThis.fetch
} = {}) {
  const entryUrl = validateCheckUrl(rawEntryUrl);
  const entryOrigin = new URL(entryUrl).origin;
  const pageCap = Math.max(1, Math.min(50, Number(maxPages) || 15));
  const linkCap = Math.max(1, Math.min(200, Number(maxLinks) || 120));
  const absRepo = resolve(repo);
  const absOut = outDir ? resolve(absRepo, String(outDir)) : join(absRepo, ".proofrun", "links");
  await mkdir(absOut, { recursive: true });

  const relOut = relative(absRepo, absOut).replaceAll("\\", "/");
  const insideRepo = relOut && !relOut.startsWith("..") && !relOut.startsWith("/");
  const ignorePrefix = insideRepo ? `${relOut.replace(/\/$/, "")}/` : ".proofrun/";
  const fp = await computeFingerprint(absRepo, { ignorePrefix });

  const visitedPages = new Set();
  const pageQueue = [entryUrl];
  const checkedTargets = new Map(); // url -> { url, kind, isExternal, status, ok, warning, error, foundOn: Set }
  const ensureTarget = (url, kind, sourcePage) => {
    const isExternal = new URL(url).origin !== entryOrigin;
    if (!checkedTargets.has(url)) {
      checkedTargets.set(url, { url, kind, isExternal, status: null, ok: null, warning: false, error: null, foundOn: new Set() });
    }
    const slot = checkedTargets.get(url);
    if (sourcePage) slot.foundOn.add(sourcePage);
    return slot;
  };

  // Phase 1: BFS same-origin HTML crawl
  while (pageQueue.length > 0 && visitedPages.size < pageCap) {
    const currentUrl = pageQueue.shift();
    if (visitedPages.has(currentUrl)) continue;
    visitedPages.add(currentUrl);
    const slot = ensureTarget(currentUrl, "page", currentUrl === entryUrl ? null : entryUrl);

    try {
      const res = await fetchWithTimeout(fetchImpl, currentUrl, { method: "GET", timeoutMs });
      slot.status = Number(res.status || 0);
      slot.ok = slot.status >= 200 && slot.status < 400;
      const ct = String(res.headers?.get?.("content-type") || "").toLowerCase();
      if (slot.ok && (!ct || ct.includes("text/html") || ct.includes("application/xhtml"))) {
        const html = await res.text();
        const refs = extractHtmlReferences(html, res.url || currentUrl);
        for (const ref of refs) {
          if (checkedTargets.size >= linkCap && !checkedTargets.has(ref.url)) continue;
          if (!isSafeCrawlTarget(ref.url, entryOrigin)) continue;
          const isExt = new URL(ref.url).origin !== entryOrigin;
          if (isExt && !checkExternal) continue;
          ensureTarget(ref.url, ref.kind, currentUrl);
          if (!isExt && ref.kind === "link" && !ASSET_EXT_RE.test(new URL(ref.url).pathname) && !visitedPages.has(ref.url) && pageQueue.length + visitedPages.size < pageCap) {
            pageQueue.push(ref.url);
          }
        }
      }
    } catch (err) {
      slot.status = 0;
      slot.ok = false;
      slot.error = err?.name === "AbortError" ? `Timeout (${timeoutMs}ms)` : (err?.message || "Network error");
    }
  }

  // Phase 2: Bounded-concurrency verification of remaining unchecked links/assets
  const unchecked = [...checkedTargets.values()].filter((t) => t.ok === null);
  await runPool(unchecked, concurrency, async (slot) => {
    try {
      let res = await fetchWithTimeout(fetchImpl, slot.url, { method: "HEAD", timeoutMs });
      if (res.status === 405 || res.status === 501) {
        res = await fetchWithTimeout(fetchImpl, slot.url, { method: "GET", timeoutMs });
      }
      slot.status = Number(res.status || 0);
      if (slot.status >= 200 && slot.status < 400) {
        slot.ok = true;
      } else if (slot.isExternal && (slot.status === 403 || slot.status === 429)) {
        slot.ok = true;
        slot.warning = true;
      } else {
        slot.ok = false;
      }
    } catch (err) {
      slot.status = 0;
      slot.ok = false;
      slot.error = err?.name === "AbortError" ? `Timeout (${timeoutMs}ms)` : (err?.message || "Network error");
    }
  });

  const allChecked = [...checkedTargets.values()];
  const brokenLinks = allChecked
    .filter((t) => t.ok === false)
    .map((t) => ({
      url: t.url,
      kind: t.kind,
      isExternal: t.isExternal,
      status: t.status,
      ...(t.error ? { error: t.error } : {}),
      foundOn: [...t.foundOn]
    }));
  const warnings = allChecked
    .filter((t) => t.warning)
    .map((t) => ({
      url: t.url,
      kind: t.kind,
      status: t.status,
      foundOn: [...t.foundOn]
    }));

  const penalty = brokenLinks.reduce((acc, b) => acc + (b.isExternal ? 8 : 15), 0);
  const healthScore = Math.max(0, Math.min(100, 100 - penalty));
  const grade = healthScore >= 90 ? "A" : (healthScore >= 75 ? "B" : (healthScore >= 55 ? "C" : (healthScore >= 40 ? "D" : "F")));
  const verdict = brokenLinks.length === 0 ? "PASS" : "FAIL";
  const cleanBrand = String(brand ?? "").trim().slice(0, 40) || null;
  const cleanClient = String(client ?? "").trim().slice(0, 40) || null;

  const core = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-link-audit",
    entryUrl,
    entryOrigin,
    verdict,
    status: verdict === "PASS" ? "PASSED" : "FAILED",
    healthScore,
    grade,
    pagesCrawled: visitedPages.size,
    linksChecked: allChecked.length,
    brokenCount: brokenLinks.length,
    warningCount: warnings.length,
    checkExternal: Boolean(checkExternal),
    ...(cleanBrand || cleanClient ? { branding: { ...(cleanBrand ? { brand: cleanBrand } : {}), ...(cleanClient ? { client: cleanClient } : {}) } } : {}),
    capturedAt: new Date().toISOString(),
    fingerprint: fp,
    brokenLinks,
    warnings
  };
  core.fixPrompt = {
    ko: buildLinksFixPrompt(core, { lang: "ko" }),
    en: buildLinksFixPrompt(core, { lang: "en" })
  };
  const manifest = {
    ...core,
    artifactSha256: sha(JSON.stringify(core))
  };

  const resultPath = join(absOut, "links.json");
  const reportPath = join(absOut, "links.html");
  await writeFile(resultPath, json(manifest), "utf8");
  await writeFile(reportPath, renderLinkAuditHtml(manifest, { lang }), "utf8");

  let sarifPath = null;
  if (sarif) {
    sarifPath = join(absOut, "links.sarif");
    await writeFile(sarifPath, json(buildLinksSarif(manifest)), "utf8");
  }

  let receiptPath = null;
  let signoffHtmlPath = null;
  if (receipt) {
    const rec = buildSignOffReceipt({
      verdict,
      healthScore,
      grade,
      afterUrl: entryUrl,
      ...(core.branding ? { branding: core.branding } : {})
    });
    receiptPath = join(absOut, "signoff.json");
    signoffHtmlPath = join(absOut, "signoff.html");
    await writeFile(receiptPath, json(rec), "utf8");
    await writeFile(signoffHtmlPath, renderSignOffCertificateHtml(rec, { lang }), "utf8");
  }

  return {
    verdict,
    healthScore,
    grade,
    pagesCrawled: visitedPages.size,
    linksChecked: allChecked.length,
    brokenCount: brokenLinks.length,
    resultPath,
    reportPath,
    ...(sarifPath ? { sarifPath } : {}),
    ...(receiptPath ? { receiptPath, signoffHtmlPath } : {}),
    manifest
  };
}
