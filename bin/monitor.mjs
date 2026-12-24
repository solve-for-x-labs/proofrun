/**
 * Continuous zero-dependency production monitor & SLA history ledger (`proofrun monitor`).
 * Accumulates rolling run history, auto-wires the previous audit as baselineAudit,
 * computes SLA pass-rate / consecutive failure streaks, and supports `--notify-on change`.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { runSiteAudit } from "./audit.mjs";
import { loadProofRunConfig } from "./config.mjs";
import { sendWebhookNotification, shouldNotifyVerdict } from "./notify.mjs";

const json = (value) => JSON.stringify(value, null, 2) + "\n";

export function computeSlaSummary(entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  const totalRuns = list.length;
  let passRuns = 0;
  let scoreSum = 0;
  let scoreCount = 0;
  for (const item of list) {
    if (String(item?.verdict || "").toUpperCase() === "PASS") passRuns += 1;
    if (typeof item?.healthScore === "number" && Number.isFinite(item.healthScore)) {
      scoreSum += item.healthScore;
      scoreCount += 1;
    }
  }
  const failRuns = totalRuns - passRuns;
  const slaPercent = totalRuns > 0 ? Math.round((passRuns / totalRuns) * 1000) / 10 : 0;
  const meanHealthScore = scoreCount > 0 ? Math.round(scoreSum / scoreCount) : 0;

  let consecutiveFailures = 0;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (String(list[i]?.verdict || "").toUpperCase() === "PASS") break;
    consecutiveFailures += 1;
  }

  const latestVerdict = totalRuns > 0 ? String(list[totalRuns - 1]?.verdict || "FAIL").toUpperCase() : null;
  const previousVerdict = totalRuns > 1 ? String(list[totalRuns - 2]?.verdict || "FAIL").toUpperCase() : null;

  let transition = null;
  if (latestVerdict) {
    if (!previousVerdict) {
      transition = latestVerdict === "PASS" ? "INITIAL_PASS" : "INITIAL_FAIL";
    } else if (previousVerdict === "PASS" && latestVerdict === "FAIL") {
      transition = "REGRESSION";
    } else if (previousVerdict === "FAIL" && latestVerdict === "PASS") {
      transition = "RECOVERY";
    } else {
      transition = latestVerdict === "PASS" ? "STEADY_PASS" : "STEADY_FAIL";
    }
  }

  return {
    totalRuns,
    passRuns,
    failRuns,
    slaPercent,
    meanHealthScore,
    consecutiveFailures,
    latestVerdict,
    previousVerdict,
    transition
  };
}

export async function runMonitorCheck({
  afterUrl = null,
  routes = null,
  discover = undefined,
  sitemap = undefined,
  maxRoutes = undefined,
  minScore = undefined,
  baselineAudit = undefined,
  maxScoreDrop = undefined,
  sarif = undefined,
  receipt = undefined,
  webhookUrl = undefined,
  notifyOn = undefined,
  brand = undefined,
  client = undefined,
  outDir = null,
  repo = process.cwd(),
  mobile = undefined,
  viewports = undefined,
  lang = undefined,
  maxHistory = 200,
  launcher = null,
  fetchImpl = globalThis.fetch
} = {}) {
  const absRepo = resolve(repo);
  const cfg = (await loadProofRunConfig({ repo: absRepo }).catch(() => ({ config: {} }))).config;
  const targetUrl = afterUrl ?? cfg.url ?? cfg.afterUrl ?? null;
  if (!targetUrl) {
    throw new Error("proofrun monitor requires a URL (pass `<url>` or set `url` in proofrun.config.json).");
  }

  const absOut = resolve(outDir ?? join(absRepo, ".proofrun", "monitor"));
  const historyPath = join(absOut, "history.json");
  const monitorPath = join(absOut, "monitor.json");
  await mkdir(join(absOut, "runs"), { recursive: true });

  let historyEntries = [];
  if (existsSync(historyPath)) {
    try {
      const parsed = JSON.parse(await readFile(historyPath, "utf8"));
      if (Array.isArray(parsed?.entries)) historyEntries = parsed.entries;
    } catch {}
  }

  const priorEntry = historyEntries.length > 0 ? historyEntries[historyEntries.length - 1] : null;
  const previousVerdict = priorEntry?.verdict ?? null;
  const resolvedBaseline = baselineAudit !== undefined
    ? baselineAudit
    : (priorEntry?.auditPath && existsSync(priorEntry.auditPath) ? priorEntry.auditPath : null);

  const runStamp = new Date().toISOString().replace(/[:.]/g, "-");
  const runDir = join(absOut, "runs", `run-${runStamp}-${historyEntries.length + 1}`);
  const effectiveLang = lang ?? cfg.lang ?? "en";

  const auditRes = await runSiteAudit({
    afterUrl: targetUrl,
    routes: routes ?? cfg.routes ?? null,
    discover: discover !== undefined ? Boolean(discover) : Boolean(cfg.discover),
    sitemap: sitemap !== undefined ? sitemap : (cfg.sitemap ?? false),
    maxRoutes: maxRoutes ?? cfg.maxRoutes ?? 5,
    minScore: minScore !== undefined ? minScore : (cfg.minScore ?? null),
    baselineAudit: resolvedBaseline,
    maxScoreDrop: maxScoreDrop !== undefined ? maxScoreDrop : (cfg.maxScoreDrop ?? null),
    sarif: sarif !== undefined ? Boolean(sarif) : Boolean(cfg.sarif),
    receipt: receipt !== undefined ? Boolean(receipt) : Boolean(cfg.receipt),
    webhookUrl: null,
    notifyOn: "never",
    brand: brand ?? cfg.brand ?? null,
    client: client ?? cfg.client ?? null,
    repo: absRepo,
    outDir: runDir,
    mobile: mobile !== undefined ? Boolean(mobile) : (cfg.mobile !== false),
    viewports: viewports ?? cfg.viewports ?? null,
    lang: effectiveLang,
    launcher,
    fetchImpl
  });

  const entry = {
    checkedAt: auditRes.manifest.capturedAt ?? new Date().toISOString(),
    target: auditRes.manifest.afterOrigin,
    verdict: auditRes.verdict,
    healthScore: auditRes.healthScore,
    grade: auditRes.grade,
    runDir,
    auditPath: auditRes.auditPath,
    scorecardPath: auditRes.scorecardPath,
    ...(auditRes.receiptPath ? { receiptPath: auditRes.receiptPath } : {}),
    ...(auditRes.sarifPath ? { sarifPath: auditRes.sarifPath } : {})
  };

  const nextEntries = [...historyEntries, entry].slice(-Math.max(1, Number(maxHistory) || 200));
  const sla = computeSlaSummary(nextEntries);

  const effectiveWebhook = webhookUrl !== undefined ? webhookUrl : (cfg.webhookUrl ?? null);
  const effectiveNotifyOn = notifyOn ?? cfg.notifyOn ?? "fail";
  let notification = { sent: false, skipped: true, reason: "No webhook URL configured" };
  if (effectiveWebhook) {
    notification = await sendWebhookNotification(auditRes.manifest, {
      webhookUrl: effectiveWebhook,
      notifyOn: effectiveNotifyOn,
      previousVerdict,
      lang: effectiveLang,
      fetchImpl
    });
  }

  await writeFile(historyPath, json({ schemaVersion: "1.0", kind: "proofrun-monitor-history", entries: nextEntries }), "utf8");
  await writeFile(monitorPath, json({
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-monitor-ledger",
    target: auditRes.manifest.afterOrigin,
    ...(auditRes.manifest.branding ? { branding: auditRes.manifest.branding } : {}),
    sla,
    latest: entry,
    recentEntries: nextEntries.slice(-20)
  }), "utf8");

  return {
    monitorPath,
    historyPath,
    auditPath: auditRes.auditPath,
    scorecardPath: auditRes.scorecardPath,
    verdict: auditRes.verdict,
    healthScore: auditRes.healthScore,
    grade: auditRes.grade,
    sla,
    latest: entry,
    notification
  };
}
