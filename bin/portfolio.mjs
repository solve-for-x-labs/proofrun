/**
 * Zero-dependency multi-project agency & Soluni client QA portfolio rollup (`proofrun portfolio`).
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { renderProofBadgeSvg } from "./badge.mjs";
import { extractCardMetrics, renderShareableQaCardSvg } from "./card.mjs";
import { sendWebhookNotification } from "./notify.mjs";
import { buildSignOffReceipt, renderSignOffCertificateHtml, verifySignOffReceipt } from "./receipt.mjs";
import { buildSarifReport } from "./sarif.mjs";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

function gradeFromScore(score) {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 55) return "C";
  if (score >= 40) return "D";
  return "F";
}

export function buildPortfolioReport(entries, {
  brand = null,
  title = null,
  lang = "en",
  generatedAt = null,
  minScore = null
} = {}) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0) {
    throw new Error("Portfolio rollup requires at least one audit.json manifest.");
  }

  const projects = [];
  let resolvedBrand = brand ? String(brand).trim() : null;
  let scoreSum = 0;
  let passCount = 0;
  let verifiedReceiptsCount = 0;
  let invalidReceiptsCount = 0;

  for (const entry of list) {
    const audit = entry?.audit ?? entry;
    const receipt = entry?.receipt ?? null;
    const metrics = extractCardMetrics(audit, { lang });
    if (!resolvedBrand && audit?.branding?.brand) {
      resolvedBrand = String(audit.branding.brand).trim();
    }
    const clientName = String(audit?.branding?.client || metrics.target || entry?.sourcePath || "Project").trim();
    let receiptStatus = "NONE";
    let receiptDigest = null;
    if (receipt) {
      const verified = verifySignOffReceipt(receipt);
      receiptStatus = verified.ok ? "VERIFIED" : "INVALID";
      receiptDigest = verified.digest ?? null;
      if (verified.ok) verifiedReceiptsCount += 1;
      else invalidReceiptsCount += 1;
    }
    if (metrics.verdict === "PASS") passCount += 1;
    scoreSum += metrics.healthScore;

    projects.push({
      client: clientName,
      brand: audit?.branding?.brand ?? resolvedBrand ?? "ProofRun",
      target: audit?.afterOrigin || audit?.afterUrl || metrics.target,
      verdict: metrics.verdict,
      healthScore: metrics.healthScore,
      grade: metrics.grade,
      scoreDelta: metrics.scoreDelta,
      baselineScore: metrics.baselineScore,
      routeCount: metrics.routeCount,
      surfaceCount: metrics.surfaceCount,
      totalIssues: metrics.totalIssues,
      counts: metrics.counts,
      receiptStatus,
      receiptDigest,
      capturedAt: audit?.capturedAt ?? null,
      sourcePath: entry?.sourcePath ?? null
    });
  }

  const projectCount = projects.length;
  const failCount = projectCount - passCount;
  const averageScore = Math.round(scoreSum / projectCount);
  const passRate = Math.round((passCount / projectCount) * 100);
  const overallGrade = gradeFromScore(averageScore);
  const finalBrand = resolvedBrand || "ProofRun";
  let resolvedMinScore = null;
  if (minScore !== null && minScore !== undefined && minScore !== "") {
    const n = Number(minScore);
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      throw new Error(`Invalid minScore: ${minScore}. Expected a number between 0 and 100.`);
    }
    resolvedMinScore = Math.round(n);
  }
  const gatePassed = resolvedMinScore === null ? null : averageScore >= resolvedMinScore;
  const verdict = failCount === 0 && invalidReceiptsCount === 0 && gatePassed !== false ? "PASS" : "FAIL";

  return {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-portfolio-rollup",
    brand: finalBrand,
    title: title || `${finalBrand} QA Portfolio`,
    verdict,
    ...(resolvedMinScore !== null ? { minScore: resolvedMinScore, gatePassed } : {}),
    projectCount,
    passCount,
    failCount,
    passRate,
    averageScore,
    overallGrade,
    verifiedReceiptsCount,
    invalidReceiptsCount,
    generatedAt: generatedAt || new Date().toISOString(),
    projects
  };
}

export function renderPortfolioHtml(report, { lang = "en" } = {}) {
  const isKo = lang !== "en";
  const safeTitle = escapeHtml(report.title || `${report.brand} QA Portfolio`);
  const safeBrand = escapeHtml(report.brand || "ProofRun");
  const rows = (report.projects ?? []).map((p) => {
    const deltaStr = p.scoreDelta !== null
      ? ` <span class="delta ${p.scoreDelta > 0 ? "up" : (p.scoreDelta < 0 ? "down" : "flat")}">${p.scoreDelta > 0 ? `+${p.scoreDelta}` : p.scoreDelta}</span>`
      : "";
    const receiptCls = p.receiptStatus === "VERIFIED" ? "pass" : (p.receiptStatus === "INVALID" ? "fail" : "muted");
    const verdictCls = p.verdict === "PASS" ? "pass" : "fail";
    return `<tr>
      <td><strong>${escapeHtml(p.client)}</strong><div class="sub">${escapeHtml(p.target || "")}</div></td>
      <td><span class="pill ${verdictCls}">${escapeHtml(p.verdict)}</span></td>
      <td><strong>${p.healthScore}/100</strong> (${escapeHtml(p.grade)})${deltaStr}</td>
      <td>B:${p.counts?.blocker ?? 0} · M:${p.counts?.major ?? 0} · m:${p.counts?.minor ?? 0}</td>
      <td><span class="pill ${receiptCls}">${escapeHtml(p.receiptStatus)}</span></td>
    </tr>`;
  }).join("\n");

  return `<!doctype html>
<html lang="${isKo ? "ko" : "en"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${safeTitle}</title>
  <style>
    :root { --bg:#fff; --stage:#f7f8fa; --line:#e5e8eb; --ink:#191f28; --muted:#596574; --pass:#047857; --pass-bg:#ecfdf5; --fail:#c62828; --fail-bg:#fef2f2; --accent:#1b64da; }
    * { box-sizing:border-box; }
    body { margin:0; font:14px/1.5 -apple-system,BlinkMacSystemFont,"Pretendard","Segoe UI",sans-serif; background:var(--stage); color:var(--ink); padding:28px 20px; }
    main { max-width:1040px; margin:0 auto; background:var(--bg); border:1px solid var(--line); border-radius:16px; padding:24px; }
    header { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; border-bottom:1px solid var(--line); padding-bottom:16px; margin-bottom:20px; }
    h1 { margin:0; font-size:20px; font-weight:800; }
    .meta { font-size:12.5px; color:var(--muted); margin-top:4px; }
    .kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:12px; margin-bottom:20px; }
    .kpi { background:var(--stage); border:1px solid var(--line); border-radius:12px; padding:12px 14px; }
    .kpi .lbl { font-size:12px; color:var(--muted); font-weight:600; }
    .kpi .val { font-size:24px; font-weight:800; margin-top:4px; }
    table { width:100%; border-collapse:collapse; font-size:13.5px; }
    th, td { text-align:left; padding:12px 10px; border-bottom:1px solid var(--line); vertical-align:middle; }
    th { font-size:12px; color:var(--muted); font-weight:700; text-transform:uppercase; }
    .sub { font-size:12px; color:var(--muted); }
    .pill { display:inline-block; padding:3px 9px; border-radius:999px; font-size:11.5px; font-weight:800; }
    .pill.pass { background:var(--pass-bg); color:var(--pass); }
    .pill.fail { background:var(--fail-bg); color:var(--fail); }
    .pill.muted { background:var(--stage); color:var(--muted); border:1px solid var(--line); }
    .delta { font-size:11.5px; font-weight:700; margin-left:4px; }
    .delta.up { color:var(--pass); }
    .delta.down { color:var(--fail); }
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
      <h1>${safeTitle}</h1>
      <div class="meta">${safeBrand} · ${escapeHtml(String(report.generatedAt).slice(0, 10))}</div>
    </div>
    <div style="display:flex;align-items:center;gap:8px;">
      <button type="button" class="print-btn no-print" onclick="window.print()">${isKo ? "인쇄 / PDF" : "Print / PDF"}</button>
      <span class="pill ${report.verdict === "PASS" ? "pass" : "fail"}">${escapeHtml(report.verdict)}</span>
    </div>
  </header>
  <section class="kpis">
    <div class="kpi"><div class="lbl">${isKo ? "평균 건강 점수" : "Average Score"}</div><div class="val">${report.averageScore}/100 (${escapeHtml(report.overallGrade)})</div></div>
    <div class="kpi"><div class="lbl">${isKo ? "통과율" : "Pass Rate"}</div><div class="val">${report.passRate}% (${report.passCount}/${report.projectCount})</div></div>
    <div class="kpi"><div class="lbl">${isKo ? "SHA-256 영수증 검증" : "Verified Receipts"}</div><div class="val">${report.verifiedReceiptsCount} / ${report.projectCount}</div></div>
  </section>
  <table>
    <thead>
      <tr>
        <th>${isKo ? "클라이언트 / 대상" : "Client / Target"}</th>
        <th>${isKo ? "판정" : "Verdict"}</th>
        <th>${isKo ? "점수" : "Health Score"}</th>
        <th>${isKo ? "이슈" : "Issues"}</th>
        <th>${isKo ? "승인 영수증" : "Receipt"}</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
</main>
</body>
</html>
`;
}

export function renderPortfolioMarkdown(report, { lang = "en" } = {}) {
  const isKo = lang !== "en";
  const title = report?.title || `${report?.brand || "ProofRun"} QA Portfolio`;
  const lines = [
    `### ${title} — \`${report.verdict}\` · ${report.averageScore}/100 (${report.overallGrade})`,
    "",
    `- ${isKo ? "브랜드" : "Brand"}: \`${report.brand || "ProofRun"}\``,
    `- ${isKo ? "통과율" : "Pass Rate"}: \`${report.passRate}%\` (${report.passCount}/${report.projectCount})`,
    `- ${isKo ? "SHA-256 영수증 검증" : "Verified Receipts"}: \`${report.verifiedReceiptsCount}/${report.projectCount}\``,
    "",
    isKo
      ? "| 클라이언트 / 대상 | 판정 | 건강 점수 | 이슈 | 승인 영수증 |"
      : "| Client / Target | Verdict | Health Score | Issues | Receipt |",
    "| --- | --- | --- | --- | --- |"
  ];
  for (const p of report.projects ?? []) {
    const delta = p.scoreDelta !== null ? ` (${p.scoreDelta >= 0 ? "+" : ""}${p.scoreDelta})` : "";
    const receiptCell = p.receiptStatus === "VERIFIED"
      ? `VERIFIED (\`${String(p.receiptDigest || "").slice(0, 8)}\`)`
      : p.receiptStatus;
    lines.push(`| ${p.client} (\`${p.target}\`) | \`${p.verdict}\` | ${p.healthScore}/100 (${p.grade})${delta} | ${p.totalIssues} | ${receiptCell} |`);
  }
  lines.push("");
  return lines.join("\n");
}

const DEFAULT_PORTFOLIO_DISCOVERY_CANDIDATES = [
  [".proofrun", "audit", "audit.json"],
  [".proofrun", "compare", "compare.json"],
  [".proofrun", "ship", "ship.json"],
  [".proofrun", "ship", "audit", "audit.json"],
  [".proofrun", "monitor", "monitor.json"],
  [".proofrun", "links", "links.json"],
  [".proofrun", "evidence.json"]
];

export async function discoverPortfolioManifestPaths(repo = process.cwd()) {
  const absRepo = resolve(repo);
  const found = [];
  for (const parts of DEFAULT_PORTFOLIO_DISCOVERY_CANDIDATES) {
    const candidate = join(absRepo, ...parts);
    if (await stat(candidate).then((s) => s.isFile()).catch(() => false)) {
      found.push(candidate);
    }
  }
  return found;
}

export async function generatePortfolioFromPaths(inputPaths, {
  repo = process.cwd(),
  outDir = null,
  brand = null,
  title = null,
  lang = "en",
  minScore = null,
  receipt = false,
  sarif = false,
  webhookUrl = null,
  notifyOn = "fail",
  fetchImpl = globalThis.fetch
} = {}) {
  const absRepo = resolve(repo);
  const entries = [];
  for (const raw of inputPaths ?? []) {
    const abs = resolve(absRepo, String(raw));
    const info = await stat(abs);
    let auditPath = abs;
    if (info.isDirectory()) {
      auditPath = join(abs, "audit.json");
      for (const candidateName of ["ship.json", "audit.json", "monitor.json", "compare.json", "links.json", "evidence.json"]) {
        const candidatePath = join(abs, candidateName);
        if (await stat(candidatePath).then((s) => s.isFile()).catch(() => false)) {
          auditPath = candidatePath;
          break;
        }
      }
    }
    const audit = JSON.parse(await readFile(auditPath, "utf8"));
    const receiptCandidates = audit?.kind === "proofrun-monitor-ledger" && audit?.latest?.receiptPath
      ? [resolve(dirname(auditPath), audit.latest.receiptPath)]
      : [join(dirname(auditPath), "signoff.json"), join(dirname(auditPath), "ship-signoff.json")];
    let receipt = null;
    for (const candidateReceipt of receiptCandidates) {
      try {
        receipt = JSON.parse(await readFile(candidateReceipt, "utf8"));
        break;
      } catch {}
    }
    entries.push({ audit, receipt, sourcePath: auditPath });
  }

  const report = buildPortfolioReport(entries, { brand, title, lang, minScore });
  const html = renderPortfolioHtml(report, { lang });
  const markdown = renderPortfolioMarkdown(report, { lang });
  const cardSvg = renderShareableQaCardSvg(report, { lang, brand: report.brand });
  const badgeSvg = renderProofBadgeSvg(report, { label: report.brand });
  const sarifReport = sarif ? buildSarifReport(report) : null;
  const receiptObj = receipt ? buildSignOffReceipt(report) : null;
  let jsonPath = null;
  let htmlPath = null;
  let markdownPath = null;
  let cardPath = null;
  let badgePath = null;
  let sarifPath = null;
  let receiptPath = null;
  let receiptHtmlPath = null;
  if (outDir) {
    const absOut = resolve(absRepo, String(outDir));
    await mkdir(absOut, { recursive: true });
    jsonPath = join(absOut, "portfolio.json");
    htmlPath = join(absOut, "portfolio.html");
    markdownPath = join(absOut, "portfolio.md");
    cardPath = join(absOut, "portfolio-card.svg");
    badgePath = join(absOut, "portfolio-badge.svg");
    const writes = [
      writeFile(jsonPath, JSON.stringify(report, null, 2) + "\n", "utf8"),
      writeFile(htmlPath, html, "utf8"),
      writeFile(markdownPath, markdown, "utf8"),
      writeFile(cardPath, cardSvg, "utf8"),
      writeFile(badgePath, badgeSvg, "utf8")
    ];
    if (sarifReport) {
      sarifPath = join(absOut, "portfolio.sarif");
      writes.push(writeFile(sarifPath, JSON.stringify(sarifReport, null, 2) + "\n", "utf8"));
    }
    if (receiptObj) {
      receiptPath = join(absOut, "portfolio-signoff.json");
      receiptHtmlPath = join(absOut, "portfolio-signoff.html");
      writes.push(
        writeFile(receiptPath, JSON.stringify(receiptObj, null, 2) + "\n", "utf8"),
        writeFile(receiptHtmlPath, renderSignOffCertificateHtml(receiptObj, { lang }), "utf8")
      );
    }
    await Promise.all(writes);
  }
  let notification = null;
  if (webhookUrl) {
    notification = await sendWebhookNotification(report, { webhookUrl, notifyOn, lang, fetchImpl });
  }
  return { report, html, markdown, cardSvg, badgeSvg, jsonPath, htmlPath, markdownPath, cardPath, badgePath, ...(sarifPath ? { sarifPath } : {}), ...(receiptPath ? { receiptPath } : {}), ...(receiptHtmlPath ? { receiptHtmlPath } : {}), ...(notification ? { notification } : {}) };
}
