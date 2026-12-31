/**
 * Zero-dependency SVG Health Score & Verdict Badge generator (`proofrun badge`).
 *
 * Generates crisp, self-contained, shields-compatible SVG badges from any
 * ProofRun `audit.json` or `compare.json` manifest so teams, indie makers, and
 * agencies can embed live verified UI health scores directly into READMEs,
 * Notion pages, or client delivery reports.
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { extractCardMetrics } from "./card.mjs";

function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

function estimateTextWidth(text) {
  let px = 0;
  for (const ch of String(text ?? "")) {
    if (ch === "i" || ch === "l" || ch === "1" || ch === "." || ch === ":" || ch === " ") px += 4.2;
    else if (/[A-ZWM@]/.test(ch)) px += 7.6;
    else if (/[^\x00-\x7f]/.test(ch)) px += 11;
    else px += 6.4;
  }
  return Math.ceil(px);
}

export function resolveBadgeMetrics(manifest) {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("Badge generator requires a ProofRun audit.json or compare.json manifest object.");
  }

  if (manifest.kind === "proofrun-monitor-ledger") {
    const latest = manifest.latest && typeof manifest.latest === "object" ? manifest.latest : {};
    const sla = manifest.sla && typeof manifest.sla === "object" ? manifest.sla : {};
    const score = Math.max(0, Math.min(100, Math.round(Number(latest.healthScore ?? sla.averageScore ?? 0))));
    const grade = String(latest.grade ?? (score >= 90 ? "A" : score >= 80 ? "B" : score >= 70 ? "C" : score >= 60 ? "D" : "F"));
    const verdict = String(latest.verdict ?? (score >= 70 ? "PASS" : "FAIL")).toUpperCase();
    const slaText = typeof sla.slaPercent === "number" ? `${sla.slaPercent}% SLA` : null;
    const value = slaText ? `${slaText} · ${score}/100 ${grade}` : `${score}/100 ${grade}`;
    const color = verdict === "PASS" && score >= 85 ? "#047857" : (score >= 70 ? "#b45309" : "#c62828");
    return { value, color, verdict };
  }

  if (manifest.kind === "proofrun-ship-check") {
    const score = Math.max(0, Math.min(100, Math.round(Number(manifest.healthScore ?? 0))));
    const grade = String(manifest.grade ?? (score >= 90 ? "A" : score >= 80 ? "B" : score >= 70 ? "C" : score >= 60 ? "D" : "F"));
    const decision = String(manifest.shipDecision ?? (String(manifest.verdict ?? "").toUpperCase() === "PASS" ? "SHIP_READY" : "DO_NOT_SHIP")).toUpperCase();
    const verdict = decision === "SHIP_READY" && String(manifest.verdict ?? "PASS").toUpperCase() === "PASS" ? "PASS" : "FAIL";
    const color = verdict === "FAIL" ? "#c62828" : (score >= 85 ? "#047857" : "#b45309");
    const labelPrefix = decision === "SHIP_READY" ? "SHIP READY" : "DO NOT SHIP";
    return {
      value: `${labelPrefix} · ${score}/100 ${grade}`,
      color,
      verdict
    };
  }

  if (manifest.kind === "proofrun-site-audit" || manifest.kind === "proofrun-portfolio-rollup" || typeof manifest.healthScore === "number") {
    const rawScore = manifest.kind === "proofrun-portfolio-rollup" ? manifest.averageScore : manifest.healthScore;
    const rawGrade = manifest.kind === "proofrun-portfolio-rollup" ? manifest.overallGrade : manifest.grade;
    const score = Math.max(0, Math.min(100, Math.round(Number(rawScore ?? 0))));
    const grade = String(rawGrade ?? (score >= 90 ? "A" : score >= 80 ? "B" : score >= 70 ? "C" : score >= 60 ? "D" : "F"));
    const resolvedVerdict = String(manifest.verdict ?? (score >= 70 ? "PASS" : "FAIL")).toUpperCase();
    const gateFailed = manifest.gatePassed === false || (resolvedVerdict === "FAIL" && score >= 85);
    const color = gateFailed ? "#c62828" : (score >= 85 ? "#047857" : score >= 70 ? "#b45309" : "#c62828");
    const delta = typeof manifest.scoreComparison?.overallDelta === "number" ? manifest.scoreComparison.overallDelta : null;
    const deltaSuffix = delta !== null ? ` (${delta >= 0 ? "+" : ""}${delta})` : "";
    return {
      value: `${score}/100 ${grade}${deltaSuffix}`,
      color,
      verdict: resolvedVerdict
    };
  }

  if (manifest.kind === "proofrun-url-check" || (Array.isArray(manifest.steps) && !Array.isArray(manifest.routes) && !Array.isArray(manifest.surfaces))) {
    const card = extractCardMetrics(manifest);
    const verdict = card.verdict;
    const score = card.healthScore;
    const color = verdict === "PASS" && score >= 85
      ? "#047857"
      : (verdict === "PASS" && score >= 70 ? "#b45309" : "#c62828");
    return {
      value: `${score}/100 ${card.grade}`,
      color,
      verdict
    };
  }

  const verdict = String(manifest.verdict ?? (manifest.status === "PASSED" ? "PASS" : "FAIL")).toUpperCase();
  const surfaces = Array.isArray(manifest.surfaces) ? manifest.surfaces : [];
  const maxDiff = surfaces.reduce((acc, s) => Math.max(acc, Number(s?.diffPercent ?? 0)), 0);
  const color = verdict === "PASS" ? "#047857" : "#c62828";
  const value = verdict === "PASS"
    ? (surfaces.length > 0 ? `PASS · ${maxDiff}% diff` : "PASS")
    : "FAIL";
  return { value, color, verdict };
}

export function renderProofBadgeSvg(manifest, {
  label = null,
  style = "flat"
} = {}) {
  if (style !== "flat" && style !== "flat-square") {
    throw new Error('Badge style must be "flat" or "flat-square".');
  }
  const { value, color } = resolveBadgeMetrics(manifest);
  const safeLabel = String(label || manifest?.branding?.brand || manifest?.brand || "ProofRun").trim() || "ProofRun";
  const leftW = Math.max(58, estimateTextWidth(safeLabel) + 18);
  const rightW = Math.max(54, estimateTextWidth(value) + 18);
  const totalW = leftW + rightW;
  const radius = style === "flat-square" ? 0 : 4;
  const leftCenter = (leftW / 2).toFixed(1);
  const rightCenter = (leftW + rightW / 2).toFixed(1);
  const aria = `${safeLabel}: ${value}`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="20" role="img" aria-label="${escapeXml(aria)}">`,
    `  <title>${escapeXml(aria)}</title>`,
    radius > 0
      ? `  <clipPath id="r"><rect width="${totalW}" height="20" rx="${radius}" fill="#fff"/></clipPath>`
      : "",
    `  <g${radius > 0 ? ' clip-path="url(#r)"' : ""}>`,
    `    <rect width="${leftW}" height="20" fill="#191f28"/>`,
    `    <rect x="${leftW}" width="${rightW}" height="20" fill="${color}"/>`,
    "  </g>",
    '  <g fill="#ffffff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11" font-weight="600">',
    `    <text x="${leftCenter}" y="14">${escapeXml(safeLabel)}</text>`,
    `    <text x="${rightCenter}" y="14">${escapeXml(value)}</text>`,
    "  </g>",
    "</svg>",
    ""
  ].filter(Boolean).join("\n");
}

export async function generateBadgeFromFile(manifestPath, {
  repo = null,
  outPath = null,
  label = null,
  style = "flat"
} = {}) {
  const absRepo = repo ? resolve(repo) : null;
  const absInput = absRepo ? resolve(absRepo, String(manifestPath)) : resolve(manifestPath);
  const manifest = JSON.parse(await readFile(absInput, "utf8"));
  const svg = renderProofBadgeSvg(manifest, { label, style });
  let savedPath = null;
  if (outPath) {
    savedPath = absRepo ? resolve(absRepo, String(outPath)) : resolve(outPath);
    await mkdir(dirname(savedPath), { recursive: true });
    await writeFile(savedPath, svg, "utf8");
  }
  return {
    svg,
    outPath: savedPath,
    metrics: resolveBadgeMetrics(manifest)
  };
}
