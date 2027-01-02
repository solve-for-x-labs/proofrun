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
  let flakyRecoveredRuns = 0;
  let scoreSum = 0;
  let scoreCount = 0;
  for (const item of list) {
    if (String(item?.verdict || "").toUpperCase() === "PASS") passRuns += 1;
    if (item?.flakyRecovered === true) flakyRecoveredRuns += 1;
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
    flakyRecoveredRuns,
    slaPercent,
    meanHealthScore,
    consecutiveFailures,
    latestVerdict,
    previousVerdict,
    transition
  };
}

function escapeMonitorHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

export function renderMonitorHtml(ledger, { lang = "en" } = {}) {
  const isKo = lang !== "en";
  const sla = ledger?.sla || {};
  const brand = String(ledger?.branding?.brand || "ProofRun").trim() || "ProofRun";
  const client = String(ledger?.branding?.client || "").trim() || null;
  const headerLabel = client ? `${brand} · ${client}` : brand;
  const target = String(ledger?.target || "-");
  const verdict = String(sla.latestVerdict || "PASS").toUpperCase();
  const transition = String(sla.transition || "INITIAL_PASS");
  const rows = [...(ledger?.recentEntries ?? [])].reverse().map((e) => {
    const v = String(e?.verdict || "FAIL").toUpperCase();
    const score = typeof e?.healthScore === "number" ? `${e.healthScore}/100 (${e.grade || "-"})` : "-";
    return `<tr>
      <td>${escapeMonitorHtml(String(e?.checkedAt || "-").replace("T", " ").slice(0, 19))}</td>
      <td><span class="pill ${v === "PASS" ? "pass" : "fail"}">${escapeMonitorHtml(v)}</span></td>
      <td><strong>${escapeMonitorHtml(score)}</strong></td>
      <td>${e?.receiptPath ? `<span class="pill pass">SIGNED</span>` : `<span class="pill muted">-</span>`}</td>
    </tr>`;
  }).join("");

  return `<!doctype html>
<html lang="${isKo ? "ko" : "en"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeMonitorHtml(headerLabel)} · SLA Monitor</title>
  <style>
    :root { --bg:#fff; --stage:#f7f8fa; --line:#e5e8eb; --ink:#191f28; --muted:#596574; --pass:#047857; --pass-bg:#ecfdf5; --fail:#c62828; --fail-bg:#fef2f2; }
    * { box-sizing:border-box; }
    body { margin:0; font:14px/1.5 -apple-system,BlinkMacSystemFont,"Pretendard","Segoe UI",sans-serif; background:var(--stage); color:var(--ink); padding:28px 20px; }
    main { max-width:960px; margin:0 auto; background:var(--bg); border:1px solid var(--line); border-radius:16px; padding:24px; }
    header { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; border-bottom:1px solid var(--line); padding-bottom:16px; margin-bottom:20px; }
    h1 { margin:0; font-size:20px; font-weight:800; }
    .meta { font-size:12.5px; color:var(--muted); margin-top:4px; }
    .kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; margin-bottom:20px; }
    .kpi { background:var(--stage); border:1px solid var(--line); border-radius:12px; padding:12px 14px; }
    .kpi .lbl { font-size:12px; color:var(--muted); font-weight:600; }
    .kpi .val { font-size:24px; font-weight:800; margin-top:4px; }
    table { width:100%; border-collapse:collapse; font-size:13.5px; }
    th, td { text-align:left; padding:10px; border-bottom:1px solid var(--line); }
    th { font-size:12px; color:var(--muted); font-weight:700; text-transform:uppercase; }
    .pill { display:inline-block; padding:3px 9px; border-radius:999px; font-size:11.5px; font-weight:800; }
    .pill.pass { background:var(--pass-bg); color:var(--pass); }
    .pill.fail { background:var(--fail-bg); color:var(--fail); }
    .pill.muted { background:var(--stage); color:var(--muted); border:1px solid var(--line); }
    .print-btn { border:1px solid var(--line); background:var(--bg); color:var(--ink); border-radius:8px; padding:6px 12px; font-size:12.5px; font-weight:700; cursor:pointer; }
    @media print {
      @page { size: A4; margin: 14mm; }
      body { background:#fff; padding:0; }
      main { border:none; padding:0; max-width:100%; }
      .no-print { display:none !important; }
    }
  </style>
</head>
<body>
<main>
  <header>
    <div>
      <h1>${escapeMonitorHtml(headerLabel)} · ${isKo ? "프로덕션 SLA 모니터" : "Production SLA Monitor"}</h1>
      <div class="meta">${escapeMonitorHtml(target)} · ${escapeMonitorHtml(transition)}</div>
    </div>
    <div style="display:flex;align-items:center;gap:8px;">
      <button type="button" class="print-btn no-print" onclick="window.print()">${isKo ? "인쇄 / PDF" : "Print / PDF"}</button>
      <span class="pill ${verdict === "PASS" ? "pass" : "fail"}">${escapeMonitorHtml(verdict)}</span>
    </div>
  </header>
  <section class="kpis">
    <div class="kpi"><div class="lbl">${isKo ? "SLA 통과율" : "SLA Pass Rate"}</div><div class="val">${sla.slaPercent ?? 0}% (${sla.passRuns ?? 0}/${sla.totalRuns ?? 0})</div></div>
    <div class="kpi"><div class="lbl">${isKo ? "평균 건강 점수" : "Mean Health Score"}</div><div class="val">${sla.meanHealthScore ?? 0}/100</div></div>
    <div class="kpi"><div class="lbl">${isKo ? "연속 실패" : "Consecutive Failures"}</div><div class="val">${sla.consecutiveFailures ?? 0}</div></div>
  </section>
  <table>
    <thead>
      <tr>
        <th>${isKo ? "점검 시각 (UTC)" : "Checked At (UTC)"}</th>
        <th>${isKo ? "판정" : "Verdict"}</th>
        <th>${isKo ? "건강 점수" : "Health Score"}</th>
        <th>${isKo ? "영수증" : "Receipt"}</th>
      </tr>
    </thead>
    <tbody>${rows || `<tr><td colspan="4">${isKo ? "기록 없음" : "No runs recorded"}</td></tr>`}</tbody>
  </table>
</main>
</body>
</html>
`;
}

export function renderMonitorMarkdown(ledger, { lang = "en" } = {}) {
  const isKo = lang !== "en";
  const sla = ledger?.sla || {};
  const latest = ledger?.latest || {};
  const brand = String(ledger?.branding?.brand || "ProofRun").trim() || "ProofRun";
  const client = String(ledger?.branding?.client || "").trim() || null;
  const headerLabel = client ? `${brand} · ${client}` : brand;
  const target = String(ledger?.target || latest?.target || "-");
  const verdict = String(sla.latestVerdict || latest.verdict || "PASS").toUpperCase();
  const transition = String(sla.transition || "INITIAL_PASS");
  const latestScore = typeof latest.healthScore === "number"
    ? `${latest.healthScore}/100 (${latest.grade || "-"})`
    : "-";

  const lines = [
    `## ${headerLabel} ${isKo ? "프로덕션 SLA 모니터" : "Production SLA Monitor"} — **${verdict}**`,
    "",
    `- **${isKo ? "대상" : "Target"}**: \`${target}\``,
    `- **${isKo ? "상태 전이" : "Transition"}**: \`${transition}\``,
    "",
    `| ${isKo ? "지표" : "Metric"} | ${isKo ? "값" : "Value"} |`,
    "|---|---|",
    `| ${isKo ? "SLA 통과율" : "SLA Pass Rate"} | **${sla.slaPercent ?? 0}%** (${sla.passRuns ?? 0}/${sla.totalRuns ?? 0}) |`,
    `| ${isKo ? "최신 건강 점수" : "Latest Health Score"} | **${latestScore}** |`,
    `| ${isKo ? "평균 건강 점수" : "Mean Health Score"} | ${sla.meanHealthScore ?? 0}/100 |`,
    `| ${isKo ? "연속 실패" : "Consecutive Failures"} | ${sla.consecutiveFailures ?? 0} |`
  ];

  const recent = [...(ledger?.recentEntries ?? [])].slice(-10).reverse();
  if (recent.length > 0) {
    lines.push(
      "",
      `### ${isKo ? "최근 점검 이력" : "Recent Checks"}`,
      "",
      `| ${isKo ? "점검 시각 (UTC)" : "Checked At (UTC)"} | ${isKo ? "판정" : "Verdict"} | ${isKo ? "건강 점수" : "Health Score"} |`,
      "|---|---|---|"
    );
    for (const e of recent) {
      const ts = String(e?.checkedAt || "-").replace("T", " ").slice(0, 19);
      const v = String(e?.verdict || "FAIL").toUpperCase();
      const s = typeof e?.healthScore === "number" ? `${e.healthScore}/100 (${e.grade || "-"})` : "-";
      lines.push(`| ${ts} | **${v}** | ${s} |`);
    }
  }
  return lines.join("\n") + "\n";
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
  checkKeyboard = undefined,
  probeSecurity = undefined,
  strictSecurityProbes = undefined,
  strictSlop = undefined,
  throttle = undefined,
  maskSelectors = undefined,
  ignoreSelectors = undefined,
  storageState = undefined,
  lang = undefined,
  retries = undefined,
  retryDelayMs = 250,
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

  const absOut = outDir ? resolve(absRepo, String(outDir)) : join(absRepo, ".proofrun", "monitor");
  const historyPath = join(absOut, "history.json");
  const monitorPath = join(absOut, "monitor.json");
  const htmlPath = join(absOut, "monitor.html");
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
  const effectiveRetries = Math.max(0, Math.min(5, Math.floor(Number(retries ?? cfg.retries ?? 0) || 0)));
  const effectiveRetryDelayMs = Math.max(0, Number(retryDelayMs) || 0);
  const hasExplicitMasks = Array.isArray(maskSelectors) || Array.isArray(ignoreSelectors);
  const effectiveMaskSelectors = [...new Set((hasExplicitMasks
    ? [...(Array.isArray(maskSelectors) ? maskSelectors : []), ...(Array.isArray(ignoreSelectors) ? ignoreSelectors : [])]
    : (Array.isArray(cfg.maskSelectors) ? cfg.maskSelectors : [])
  ).map((s) => String(s).trim()).filter(Boolean))];

  let auditRes = null;
  let lastError = null;
  let attempts = 0;
  for (let attempt = 1; attempt <= 1 + effectiveRetries; attempt += 1) {
    attempts = attempt;
    try {
      auditRes = await runSiteAudit({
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
        checkKeyboard: checkKeyboard !== undefined ? Boolean(checkKeyboard) : Boolean(cfg.checkKeyboard),
        probeSecurity: probeSecurity !== undefined ? Boolean(probeSecurity) : Boolean(cfg.probeSecurity),
        strictSecurityProbes: strictSecurityProbes !== undefined ? Boolean(strictSecurityProbes) : Boolean(cfg.strictSecurityProbes),
        strictSlop: strictSlop !== undefined ? Boolean(strictSlop) : Boolean(cfg.strictSlop),
        throttle: throttle !== undefined ? throttle : (cfg.throttle ?? null),
        maskSelectors: effectiveMaskSelectors,
        storageState: storageState !== undefined ? storageState : (cfg.storageState ?? null),
        lang: effectiveLang,
        launcher,
        fetchImpl
      });
      lastError = null;
      if (auditRes.verdict === "PASS") break;
    } catch (err) {
      lastError = err;
    }
    if (attempt <= effectiveRetries && effectiveRetryDelayMs > 0) {
      await new Promise((r) => setTimeout(r, effectiveRetryDelayMs));
    }
  }
  if (!auditRes && lastError) throw lastError;
  const flakyRecovered = auditRes.verdict === "PASS" && attempts > 1;

  const entry = {
    checkedAt: auditRes.manifest.capturedAt ?? new Date().toISOString(),
    target: auditRes.manifest.afterOrigin,
    verdict: auditRes.verdict,
    healthScore: auditRes.healthScore,
    grade: auditRes.grade,
    attempts,
    flakyRecovered,
    runDir,
    auditPath: auditRes.auditPath,
    scorecardPath: auditRes.scorecardPath,
    ...(auditRes.receiptPath ? { receiptPath: auditRes.receiptPath } : {}),
    ...(auditRes.signoffHtmlPath ? { signoffHtmlPath: auditRes.signoffHtmlPath } : {}),
    ...(auditRes.sarifPath ? { sarifPath: auditRes.sarifPath } : {})
  };

  const nextEntries = [...historyEntries, entry].slice(-Math.max(1, Number(maxHistory) || 200));
  const sla = computeSlaSummary(nextEntries);

  const effectiveWebhook = webhookUrl !== undefined ? webhookUrl : (cfg.webhookUrl ?? cfg.webhook ?? null);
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

  const ledger = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-monitor-ledger",
    target: auditRes.manifest.afterOrigin,
    ...(auditRes.manifest.branding ? { branding: auditRes.manifest.branding } : {}),
    sla,
    latest: entry,
    recentEntries: nextEntries.slice(-20)
  };
  await Promise.all([
    writeFile(historyPath, json({ schemaVersion: "1.0", kind: "proofrun-monitor-history", entries: nextEntries }), "utf8"),
    writeFile(monitorPath, json(ledger), "utf8"),
    writeFile(htmlPath, renderMonitorHtml(ledger, { lang: effectiveLang }), "utf8")
  ]);

  return {
    monitorPath,
    historyPath,
    htmlPath,
    auditPath: auditRes.auditPath,
    scorecardPath: auditRes.scorecardPath,
    ...(auditRes.receiptPath ? { receiptPath: auditRes.receiptPath } : {}),
    ...(auditRes.signoffHtmlPath ? { signoffHtmlPath: auditRes.signoffHtmlPath } : {}),
    ...(auditRes.sarifPath ? { sarifPath: auditRes.sarifPath } : {}),
    verdict: auditRes.verdict,
    healthScore: auditRes.healthScore,
    grade: auditRes.grade,
    attempts,
    flakyRecovered,
    sla,
    latest: entry,
    notification
  };
}
