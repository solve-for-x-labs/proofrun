/**
 * Zero-dependency Slack, Discord & generic webhook notifier for ProofRun QA verdicts.
 */
import { createHmac } from "node:crypto";
import { extractCardMetrics } from "./card.mjs";

export function validateWebhookUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? "").trim());
  } catch {
    throw new Error(`Invalid webhook URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported webhook URL protocol: ${parsed.protocol}. Only http/https are allowed.`);
  }
  return parsed.toString();
}

export function detectWebhookFormat(rawUrl, format = "auto") {
  const explicit = String(format ?? "auto").trim().toLowerCase();
  if (explicit === "slack" || explicit === "discord" || explicit === "generic") {
    return explicit;
  }
  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? ""));
  } catch {
    return "generic";
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "hooks.slack.com" || host.endsWith(".slack.com")) {
    return "slack";
  }
  if ((host === "discord.com" || host === "discordapp.com" || host.endsWith(".discord.com")) && parsed.pathname.includes("/webhooks/")) {
    return "discord";
  }
  return "generic";
}

export function shouldNotifyVerdict(verdict, notifyOn = "fail", previousVerdict = null) {
  const mode = String(notifyOn ?? "fail").trim().toLowerCase();
  const current = String(verdict ?? "").toUpperCase();
  if (mode === "never") return false;
  if (mode === "always") return true;
  if (mode === "change") {
    if (previousVerdict === null || previousVerdict === undefined || previousVerdict === "") {
      return current !== "PASS";
    }
    return current !== String(previousVerdict).toUpperCase();
  }
  return current !== "PASS";
}

function buildPortfolioWebhookPayload(m, format) {
  const brand = String(m.brand || "ProofRun").trim() || "ProofRun";
  const title = String(m.title || `${brand} QA Portfolio`).trim();
  const verdict = String(m.verdict || "FAIL").toUpperCase();
  const passSummary = `${m.passRate ?? 0}% (${m.passCount ?? 0}/${m.projectCount ?? 0})`;
  const scoreSummary = `${m.averageScore ?? 0}/100 (${m.overallGrade || "F"})`;
  const receiptSummary = `${m.verifiedReceiptsCount ?? 0}/${m.projectCount ?? 0}`;
  const headline = `${title} ${verdict} — ${scoreSummary} · Pass ${passSummary}`;
  const flaggedLines = (m.projects ?? [])
    .filter((p) => p.verdict !== "PASS" || p.receiptStatus === "INVALID")
    .slice(0, 5)
    .map((p) => `[${p.verdict}] ${p.client} (${p.healthScore}/100 ${p.grade}, ${p.totalIssues} issues, receipt:${p.receiptStatus})`);

  if (format === "slack") {
    const color = verdict === "PASS" ? "#047857" : "#c62828";
    const fields = [
      { type: "mrkdwn", text: `*Verdict*\n${verdict}` },
      { type: "mrkdwn", text: `*Average Score*\n${scoreSummary}` },
      { type: "mrkdwn", text: `*Pass Rate*\n${passSummary}` },
      { type: "mrkdwn", text: `*Verified Receipts*\n${receiptSummary}` }
    ];
    const blocks = [{ type: "section", text: { type: "mrkdwn", text: `*${headline}*` }, fields }];
    if (flaggedLines.length > 0) {
      blocks.push({
        type: "section",
        text: { type: "mrkdwn", text: `*Flagged Projects*\n${flaggedLines.map((l) => `• ${l}`).join("\n")}` }
      });
    }
    return { text: headline, attachments: [{ color, blocks }] };
  }

  if (format === "discord") {
    const color = verdict === "PASS" ? 0x047857 : 0xc62828;
    const fields = [
      { name: "Verdict", value: verdict, inline: true },
      { name: "Average Score", value: scoreSummary, inline: true },
      { name: "Pass Rate", value: passSummary, inline: true },
      { name: "Verified Receipts", value: receiptSummary, inline: true }
    ];
    if (flaggedLines.length > 0) {
      fields.push({ name: "Flagged Projects", value: flaggedLines.join("\n").slice(0, 1000), inline: false });
    }
    return {
      username: brand,
      embeds: [{
        title: `${title} — ${verdict} (${scoreSummary})`,
        description: `${m.projectCount ?? 0} client project(s)`,
        color,
        fields,
        footer: { text: "ProofRun · Zero-Install Chrome CDP QA" }
      }]
    };
  }

  return {
    protocol: "pbp/1.0",
    kind: "proofrun-portfolio-webhook-event",
    brand,
    title,
    verdict,
    averageScore: m.averageScore ?? 0,
    overallGrade: m.overallGrade || "F",
    projectCount: m.projectCount ?? 0,
    passCount: m.passCount ?? 0,
    failCount: m.failCount ?? 0,
    passRate: m.passRate ?? 0,
    verifiedReceiptsCount: m.verifiedReceiptsCount ?? 0,
    invalidReceiptsCount: m.invalidReceiptsCount ?? 0,
    flaggedProjects: flaggedLines,
    sentAt: new Date().toISOString()
  };
}

export function buildWebhookPayload(manifest, {
  format = "generic",
  lang = "en",
  receiptDigest = null
} = {}) {
  const m = manifest && typeof manifest === "object" ? manifest : {};
  if (m.kind === "proofrun-portfolio-rollup") {
    return buildPortfolioWebhookPayload(m, format);
  }
  const metrics = extractCardMetrics(m, { lang });
  const shipDecision = m.kind === "proofrun-ship-check"
    ? String(m.shipDecision || (metrics.verdict === "PASS" ? "SHIP_READY" : "DO_NOT_SHIP"))
    : null;
  const brand = String(m.branding?.brand || "ProofRun").trim() || "ProofRun";
  const client = String(m.branding?.client || "").trim() || null;
  const headerBrand = client ? `${brand} · ${client}` : brand;
  const deltaText = metrics.scoreDelta !== null
    ? `${metrics.scoreDelta > 0 ? `+${metrics.scoreDelta}` : metrics.scoreDelta} pts${metrics.baselineScore !== null ? ` vs ${metrics.baselineScore}` : ""}`
    : null;
  const scoreSummary = `${metrics.healthScore}/100 (${metrics.grade})${deltaText ? ` · ${deltaText}` : ""}`;
  const headline = `${headerBrand} ${metrics.verdict} — ${scoreSummary} · ${metrics.target}`;
  const topIssueLines = metrics.topIssues.map((i) => `[${i.severity.toUpperCase()}] ${i.kind}: ${i.text}`);

  if (format === "slack") {
    const color = metrics.verdict === "PASS" ? "#047857" : "#c62828";
    const fields = [
      { type: "mrkdwn", text: `*Verdict*\n${metrics.verdict}` },
      ...(shipDecision ? [{ type: "mrkdwn", text: `*Ship Gate*\n${shipDecision}` }] : []),
      { type: "mrkdwn", text: `*Health Score*\n${scoreSummary}` },
      { type: "mrkdwn", text: `*Target*\n${metrics.target}` },
      { type: "mrkdwn", text: `*Issues*\n${metrics.totalIssues} (B:${metrics.counts.blocker} M:${metrics.counts.major} m:${metrics.counts.minor})` }
    ];
    if (receiptDigest) {
      fields.push({ type: "mrkdwn", text: `*Receipt SHA-256*\n\`${receiptDigest.slice(0, 22)}...\`` });
    }
    const blocks = [
      { type: "section", text: { type: "mrkdwn", text: `*${headline}*` }, fields }
    ];
    if (topIssueLines.length > 0) {
      blocks.push({
        type: "section",
        text: { type: "mrkdwn", text: `*Top Findings*\n${topIssueLines.map((l) => `• ${l}`).join("\n")}` }
      });
    }
    return {
      text: headline,
      attachments: [{ color, blocks }]
    };
  }

  if (format === "discord") {
    const color = metrics.verdict === "PASS" ? 0x047857 : 0xc62828;
    const fields = [
      { name: "Verdict", value: metrics.verdict, inline: true },
      ...(shipDecision ? [{ name: "Ship Gate", value: shipDecision, inline: true }] : []),
      { name: "Health Score", value: scoreSummary, inline: true },
      { name: "Issues", value: `${metrics.totalIssues} (B:${metrics.counts.blocker} M:${metrics.counts.major} m:${metrics.counts.minor})`, inline: true }
    ];
    if (topIssueLines.length > 0) {
      fields.push({ name: "Top Findings", value: topIssueLines.join("\n").slice(0, 1000), inline: false });
    }
    if (receiptDigest) {
      fields.push({ name: "Receipt SHA-256", value: `\`${receiptDigest}\``, inline: false });
    }
    return {
      username: brand,
      embeds: [{
        title: `${headerBrand} — ${metrics.verdict} (${metrics.healthScore}/100 ${metrics.grade})`,
        description: metrics.target,
        color,
        fields,
        footer: { text: "ProofRun · Zero-Install Chrome CDP QA" }
      }]
    };
  }

  return {
    protocol: "pbp/1.0",
    kind: "proofrun-webhook-event",
    sourceKind: metrics.kind,
    ...(shipDecision ? { shipDecision } : {}),
    brand,
    client,
    target: metrics.target,
    verdict: metrics.verdict,
    healthScore: metrics.healthScore,
    grade: metrics.grade,
    scoreDelta: metrics.scoreDelta,
    baselineScore: metrics.baselineScore,
    minScore: metrics.minScore,
    counts: metrics.counts,
    topIssues: metrics.topIssues,
    ...(receiptDigest ? { receiptDigest } : {}),
    sentAt: new Date().toISOString()
  };
}

export async function sendWebhookNotification(manifest, {
  webhookUrl,
  notifyOn = "fail",
  previousVerdict = null,
  format = "auto",
  lang = "en",
  receiptDigest = null,
  secret = null,
  timeoutMs = 8000,
  fetchImpl = globalThis.fetch
} = {}) {
  const safeUrl = validateWebhookUrl(webhookUrl);
  const resolvedFormat = detectWebhookFormat(safeUrl, format);
  const resolvedVerdict = manifest?.kind === "proofrun-portfolio-rollup"
    ? String(manifest?.verdict || "FAIL").toUpperCase()
    : extractCardMetrics(manifest, { lang }).verdict;
  if (!shouldNotifyVerdict(resolvedVerdict, notifyOn, previousVerdict)) {
    return { sent: false, skipped: true, format: resolvedFormat, reason: `notifyOn=${notifyOn}` };
  }
  const payload = buildWebhookPayload(manifest, { format: resolvedFormat, lang, receiptDigest });
  const body = JSON.stringify(payload);
  const headers = { "Content-Type": "application/json" };
  if (typeof secret === "string" && secret.length > 0) {
    headers["X-ProofRun-Signature"] = `sha256-${createHmac("sha256", secret).update(body).digest("hex")}`;
  }
  const res = await fetchImpl(safeUrl, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(timeoutMs)
  });
  return {
    sent: Boolean(res?.ok),
    skipped: false,
    status: res?.status ?? 0,
    format: resolvedFormat
  };
}
