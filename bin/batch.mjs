/**
 * Zero-dependency Multi-URL Batch QA Auditor & Executive Agency Portfolio Generator (`proofrun batch`).
 *
 * Audits multiple URLs in one run, isolates individual target errors (fail-closed),
 * compiles an executive multi-client portfolio (HTML, Markdown, QA Card SVG, Badge SVG,
 * optional SHA-256 Sign-Off Receipt + PDF Certificate, and SARIF 2.1.0), and emits a
 * unified cross-site AI Fix Prompt.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { runSiteAudit } from "./audit.mjs";
import { validateCheckUrl } from "./check.mjs";
import { buildFixPrompt } from "./fix-prompt.mjs";
import { generatePortfolioFromPaths } from "./portfolio.mjs";

const MAX_BATCH_SITES = 20;

function slugTarget(rawUrl, client, index) {
  let hostPart = "";
  try {
    const u = new URL(rawUrl);
    hostPart = `${u.hostname}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    hostPart = rawUrl;
  }
  const base = (client || hostPart || `site-${index + 1}`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || `site-${index + 1}`;
  return `${String(index + 1).padStart(2, "0")}-${base}`;
}

function parseSingleLineTarget(rawLine) {
  const trimmed = String(rawLine ?? "").trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const pipeIdx = trimmed.indexOf("|");
  if (pipeIdx > 0) {
    const left = trimmed.slice(0, pipeIdx).trim();
    const right = trimmed.slice(pipeIdx + 1).trim();
    if (/^https?:\/\//i.test(right)) {
      return { client: left.slice(0, 80) || null, url: validateCheckUrl(right) };
    }
  }
  return { client: null, url: validateCheckUrl(trimmed) };
}

/**
 * Parses URL arrays, objects `{ url, client?, routes? }`, or newline/comma-separated text
 * (supporting `# comments` and `Client Name | https://example.com`) into validated batch targets.
 */
export function parseBatchTargets(input, { maxSites = MAX_BATCH_SITES } = {}) {
  const cap = Math.max(1, Math.min(MAX_BATCH_SITES, Number(maxSites) || MAX_BATCH_SITES));
  const rawItems = [];

  if (typeof input === "string") {
    for (const line of input.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      if (t.includes("|")) {
        rawItems.push(t);
      } else {
        for (const part of t.split(",")) {
          if (part.trim()) rawItems.push(part.trim());
        }
      }
    }
  } else if (Array.isArray(input)) {
    for (const entry of input) {
      if (typeof entry === "string") {
        for (const line of entry.split(/\r?\n/)) {
          if (line.trim() && !line.trim().startsWith("#")) rawItems.push(line.trim());
        }
      } else if (entry && typeof entry === "object" && entry.url) {
        rawItems.push(entry);
      }
    }
  }

  const seenUrls = new Set();
  const targets = [];
  for (const item of rawItems) {
    if (targets.length >= cap) break;
    let parsed = null;
    if (typeof item === "string") {
      parsed = parseSingleLineTarget(item);
    } else if (item && typeof item === "object") {
      parsed = {
        url: validateCheckUrl(item.url),
        client: item.client ? String(item.client).trim().slice(0, 80) : null,
        ...(Array.isArray(item.routes) ? { routes: item.routes } : {})
      };
    }
    if (!parsed) continue;
    if (seenUrls.has(parsed.url)) continue;
    seenUrls.add(parsed.url);
    targets.push(parsed);
  }

  if (targets.length === 0) {
    throw new Error("Batch QA requires at least one valid http(s) URL.");
  }
  return targets;
}

export async function parseBatchTargetsFile(filePath, options = {}) {
  const raw = await readFile(resolve(filePath), "utf8");
  return parseBatchTargets(raw, options);
}

function buildFailedSiteManifest({ url, client, brand, error }) {
  let origin = url;
  try {
    origin = new URL(url).origin;
  } catch {}
  return {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    status: "FAILED",
    healthScore: 0,
    grade: "F",
    totalIssues: 1,
    afterOrigin: origin,
    afterUrl: url,
    ...(brand || client ? { branding: { ...(brand ? { brand } : {}), ...(client ? { client } : {}) } } : {}),
    capturedAt: new Date().toISOString(),
    routes: [
      {
        route: "/",
        afterUrl: url,
        verdict: "FAIL",
        healthScore: 0,
        surfaces: [
          {
            id: "desktop",
            labelKo: "데스크톱",
            labelEn: "Desktop",
            ok: false,
            issues: [
              {
                kind: "network",
                titleKo: `대상 URL 감사 실패 (${error})`,
                titleEn: `Target URL audit failed (${error})`,
                raw: `network: ${error}`
              }
            ]
          }
        ]
      }
    ]
  };
}

/**
 * Runs live ProofRun Site Audits across multiple URLs and rolls them up into
 * a single executive Agency Portfolio + tamper-evident SHA-256 receipt + cross-site AI fix prompt.
 */
export async function runBatchAudit(targetsInput, {
  outDir = null,
  repo = process.cwd(),
  brand = null,
  title = null,
  lang = "en",
  targetTool = "universal",
  minScore = null,
  mobile = true,
  viewports = null,
  checkKeyboard = false,
  probeSecurity = false,
  strictSecurityProbes = false,
  throttle = null,
  retries = 0,
  storageState = null,
  maskSelectors = [],
  ignoreSelectors = [],
  receipt = false,
  sarif = false,
  webhookUrl = null,
  notifyOn = "fail",
  timeoutMs = 20_000,
  waitMs = 250,
  launcher = null,
  browserPath = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const targets = parseBatchTargets(targetsInput);
  const absRepo = resolve(repo);
  const absOut = outDir ? resolve(absRepo, String(outDir)) : join(absRepo, ".proofrun", "batch");
  const sitesDir = join(absOut, "sites");
  await mkdir(sitesDir, { recursive: true });

  const mergedMaskSelectors = [...new Set([
    ...(Array.isArray(maskSelectors) ? maskSelectors : []),
    ...(Array.isArray(ignoreSelectors) ? ignoreSelectors : [])
  ].map((s) => String(s).trim()).filter(Boolean))];

  const auditPaths = [];
  const sites = [];

  for (let i = 0; i < targets.length; i += 1) {
    const target = targets[i];
    const slug = slugTarget(target.url, target.client, i);
    const siteOutDir = join(sitesDir, slug);
    let derivedClient = target.client;
    if (!derivedClient) {
      try {
        const u = new URL(target.url);
        derivedClient = u.pathname && u.pathname !== "/" ? `${u.host}${u.pathname}` : u.host;
      } catch {
        derivedClient = target.url;
      }
    }

    try {
      const res = await runSiteAudit({
        afterUrl: target.url,
        ...(Array.isArray(target.routes) ? { routes: target.routes } : {}),
        repo: absRepo,
        outDir: siteOutDir,
        brand,
        client: derivedClient,
        lang,
        mobile,
        viewports,
        checkKeyboard,
        probeSecurity,
        strictSecurityProbes,
        throttle,
        retries,
        storageState,
        maskSelectors: mergedMaskSelectors,
        minScore,
        receipt,
        sarif,
        timeoutMs,
        waitMs,
        launcher,
        browserPath,
        fetchImpl
      });
      auditPaths.push(res.auditPath);
      sites.push({
        slug,
        client: derivedClient,
        url: target.url,
        verdict: res.verdict,
        healthScore: res.healthScore,
        grade: res.grade,
        totalIssues: res.manifest?.totalIssues ?? 0,
        auditPath: res.auditPath,
        scorecardPath: res.scorecardPath,
        ...(res.receiptPath ? { receiptPath: res.receiptPath, signoffHtmlPath: res.signoffHtmlPath } : {}),
        error: null
      });
    } catch (err) {
      const msg = err?.message || String(err);
      await mkdir(siteOutDir, { recursive: true });
      const fallbackPath = join(siteOutDir, "audit.json");
      const failedManifest = buildFailedSiteManifest({
        url: target.url,
        client: derivedClient,
        brand,
        error: msg
      });
      await writeFile(fallbackPath, JSON.stringify(failedManifest, null, 2) + "\n", "utf8");
      auditPaths.push(fallbackPath);
      sites.push({
        slug,
        client: derivedClient,
        url: target.url,
        verdict: "FAIL",
        healthScore: 0,
        grade: "F",
        totalIssues: 1,
        auditPath: fallbackPath,
        scorecardPath: null,
        error: msg
      });
    }
  }

  const portfolio = await generatePortfolioFromPaths(auditPaths, {
    outDir: absOut,
    brand,
    title: title || (brand ? `${brand} Batch QA Portfolio` : "ProofRun Batch QA Portfolio"),
    lang,
    minScore,
    receipt,
    sarif,
    webhookUrl,
    notifyOn,
    fetchImpl
  });

  const fixCompiled = buildFixPrompt(portfolio.report, { lang, targetTool });
  const fixPromptText = fixCompiled?.prompt || "";
  const fixPromptPath = join(absOut, "fix-prompt.txt");
  const batchPath = join(absOut, "batch.json");
  const batchManifest = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-batch-audit",
    verdict: portfolio.report.verdict,
    averageScore: portfolio.report.averageScore,
    overallGrade: portfolio.report.overallGrade,
    passRate: portfolio.report.passRate,
    siteCount: sites.length,
    passCount: portfolio.report.passCount,
    failCount: portfolio.report.failCount,
    brand: portfolio.report.brand,
    title: portfolio.report.title,
    generatedAt: portfolio.report.generatedAt,
    portfolioPath: portfolio.jsonPath,
    htmlPath: portfolio.htmlPath,
    sites
  };

  await Promise.all([
    writeFile(fixPromptPath, fixPromptText + (fixPromptText.endsWith("\n") ? "" : "\n"), "utf8"),
    writeFile(batchPath, JSON.stringify(batchManifest, null, 2) + "\n", "utf8")
  ]);

  return {
    verdict: portfolio.report.verdict,
    averageScore: portfolio.report.averageScore,
    overallGrade: portfolio.report.overallGrade,
    passRate: portfolio.report.passRate,
    siteCount: sites.length,
    passCount: portfolio.report.passCount,
    failCount: portfolio.report.failCount,
    report: portfolio.report,
    manifest: batchManifest,
    sites,
    batchPath,
    portfolioPath: portfolio.jsonPath,
    htmlPath: portfolio.htmlPath,
    markdownPath: portfolio.markdownPath,
    cardPath: portfolio.cardPath,
    badgePath: portfolio.badgePath,
    receiptPath: portfolio.receiptPath ?? null,
    signoffHtmlPath: portfolio.receiptHtmlPath ?? null,
    sarifPath: portfolio.sarifPath ?? null,
    ...(portfolio.notification ? { notification: portfolio.notification } : {}),
    fixPromptPath,
    fixPrompt: fixPromptText
  };
}
