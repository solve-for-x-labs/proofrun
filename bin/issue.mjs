/**
 * Zero-dependency Linear & GitHub Issue handoff (`proofrun issue`).
 * Compiles ProofRun audit, compare, monitor, or portfolio findings + AI Fix Prompt
 * into a structured GitHub Issue (via `gh issue create`) or Linear ticket (via GraphQL).
 */
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { extractCardMetrics } from "./card.mjs";
import { buildFixPrompt } from "./fix-prompt.mjs";

const exec = promisify(execFile);

function normalizeTarget(raw) {
  const t = String(raw || "github").trim().toLowerCase();
  if (t !== "github" && t !== "linear") {
    throw new Error(`Unsupported issue target "${raw}". Expected "github" or "linear".`);
  }
  return t;
}

export function buildIssuePayload(manifest, {
  target = "github",
  lang = "ko",
  tool = "universal",
  title = null,
  labels = []
} = {}) {
  const m = manifest && typeof manifest === "object" ? manifest : {};
  const normalizedTarget = normalizeTarget(target);
  const isKo = lang !== "en";
  const metrics = extractCardMetrics(m, { lang });
  const compiled = buildFixPrompt(m, { lang, targetTool: tool });

  const brand = String(m.branding?.brand || m.brand || "ProofRun").trim() || "ProofRun";
  const client = String(m.branding?.client || "").trim() || null;
  const brandHeader = client ? `${brand} · ${client}` : brand;

  const finalTitle = title && String(title).trim()
    ? String(title).trim()
    : `[${brandHeader}] ProofRun ${metrics.verdict} (${metrics.healthScore}/100 ${metrics.grade}) — ${metrics.target}`;

  const findingsBlock = metrics.topIssues.length > 0
    ? [
        `### ${isKo ? "주요 감지 이슈" : "Top Findings"}`,
        ...metrics.topIssues.map((i) => `- **[${String(i.severity).toUpperCase()}]** \`${i.kind}\`: ${i.text}`)
      ].join("\n")
    : "";

  const bodyLines = [
    `## ${brandHeader} ${isKo ? "시각·런타임 QA 리포트" : "Visual & Runtime QA Report"}`,
    "",
    `- **${isKo ? "판정" : "Verdict"}**: ${metrics.verdict}`,
    `- **${isKo ? "건강 점수" : "Health Score"}**: ${metrics.healthScore}/100 (${metrics.grade})`,
    `- **${isKo ? "대상" : "Target"}**: \`${metrics.target}\``,
    `- **${isKo ? "이슈 분포" : "Issues"}**: ${metrics.totalIssues} (Blocker ${metrics.counts.blocker} · Major ${metrics.counts.major} · Minor ${metrics.counts.minor})`,
    ...(metrics.gitSha ? [`- **Git**: \`${metrics.gitSha}\``] : []),
    ...(findingsBlock ? ["", findingsBlock] : []),
    "",
    `### ${isKo ? "AI 수정 프롬프트" : "AI Fix Prompt"}`,
    "```text",
    compiled.prompt.trimEnd(),
    "```"
  ];

  const normalizedLabels = (Array.isArray(labels) ? labels : String(labels || "").split(","))
    .map((l) => String(l || "").trim())
    .filter(Boolean);

  return {
    target: normalizedTarget,
    verdict: metrics.verdict,
    healthScore: metrics.healthScore,
    grade: metrics.grade,
    issueCount: compiled.issueCount ?? metrics.totalIssues,
    title: finalTitle,
    body: bodyLines.join("\n") + "\n",
    labels: normalizedLabels.length > 0 ? normalizedLabels : ["proofrun", "visual-qa"]
  };
}

export async function createIssueFromManifest(manifest, {
  target = "github",
  repo = process.cwd(),
  teamId = null,
  apiKey = null,
  title = null,
  labels = [],
  lang = "ko",
  tool = "universal",
  dryRun = false,
  fetchImpl = globalThis.fetch,
  runGh = null
} = {}) {
  const payload = buildIssuePayload(manifest, { target, lang, tool, title, labels });
  if (dryRun) {
    return { created: false, dryRun: true, ...payload };
  }

  if (payload.target === "linear") {
    const resolvedKey = String(apiKey ?? process.env.LINEAR_API_KEY ?? "").trim();
    const resolvedTeam = String(teamId ?? process.env.LINEAR_TEAM_ID ?? "").trim();
    if (!resolvedKey || !resolvedTeam) {
      throw new Error("Linear target requires LINEAR_API_KEY and --team-id (or LINEAR_TEAM_ID).");
    }
    const mutation = `
      mutation IssueCreate($input: IssueCreateInput!) {
        issueCreate(input: $input) {
          success
          issue {
            id
            identifier
            url
          }
        }
      }
    `;
    const res = await fetchImpl("https://api.linear.app/graphql", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: resolvedKey
      },
      body: JSON.stringify({
        query: mutation,
        variables: {
          input: {
            teamId: resolvedTeam,
            title: payload.title,
            description: payload.body
          }
        }
      })
    });
    if (!res?.ok) {
      throw new Error(`Linear API error (${res?.status ?? "unknown"})`);
    }
    const json = await res.json();
    const createdIssue = json?.data?.issueCreate?.issue;
    if (!json?.data?.issueCreate?.success || !createdIssue?.url) {
      const msg = json?.errors?.[0]?.message || "Linear issueCreate failed";
      throw new Error(msg);
    }
    return {
      created: true,
      dryRun: false,
      id: createdIssue.id,
      identifier: createdIssue.identifier,
      url: createdIssue.url,
      ...payload
    };
  }

  const absRepo = resolve(repo);
  const ghExec = runGh ?? ((args) => exec("gh", args, { cwd: absRepo, timeout: 20_000 }));
  const ghArgs = ["issue", "create", "--title", payload.title, "--body", payload.body];
  for (const label of payload.labels) {
    ghArgs.push("--label", label);
  }
  const { stdout } = await ghExec(ghArgs);
  const url = String(stdout ?? "").trim().split(/\r?\n/).find((line) => /^https?:\/\//.test(line.trim())) || String(stdout ?? "").trim();
  return {
    created: true,
    dryRun: false,
    url,
    ...payload
  };
}
