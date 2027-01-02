import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { verifyRecordedEvidence } from "./record.mjs";
import { verifyEvidence } from "./journey.mjs";

// Commands gated on PreToolUse(Bash): publishing/pushing/deploying/merging actions where
// stale or failing verification should block before leaving the local machine.
const GATED_BASH_PATTERNS = [
  /\bgit\s+push\b/,
  /\bgh\s+pr\s+(create|merge)\b/,
  /\bnpm\s+publish\b/,
  /\bpnpm\s+publish\b/,
  /\bvercel\s+(?:--prod|deploy)\b/,
  /\bwrangler\s+deploy\b/,
  /\bnetlify\s+deploy\b/,
  /\bfly(?:ctl)?\s+deploy\b/
];

const DEFAULT_PROOF_CANDIDATES = [
  [".proofrun", "ship", "ship.json"],
  [".proofrun", "evidence.json"],
  [".proofrun", "audit", "audit.json"],
  [".proofrun", "compare", "compare.json"]
];

const RECORD_FRESHNESS_KINDS = new Set([
  "proofrun-command-record",
  "proofrun-playwright-record",
  "proofrun-ship-check",
  "proofrun-site-audit",
  "proofrun-visual-compare"
]);

export function isGatedBashCommand(command) {
  if (typeof command !== "string" || !command.trim()) return false;
  return GATED_BASH_PATTERNS.some((pattern) => pattern.test(command));
}

export async function resolveLatestProofPath(repo) {
  const absRepo = resolve(repo);
  let best = null;
  for (const parts of DEFAULT_PROOF_CANDIDATES) {
    const candidate = join(absRepo, ...parts);
    try {
      const info = await stat(candidate);
      if (!info.isFile()) continue;
      if (!best || info.mtimeMs > best.mtimeMs) {
        best = { path: candidate, mtimeMs: info.mtimeMs };
      }
    } catch {}
  }
  return best ? best.path : join(absRepo, ".proofrun", "evidence.json");
}

function isPassingProof(evidence) {
  if (!evidence || typeof evidence !== "object") return false;
  if (evidence.kind === "proofrun-ship-check") {
    return evidence.shipDecision === "SHIP_READY" && evidence.verdict === "PASS" && evidence.status === "PASSED";
  }
  if (evidence.kind === "proofrun-site-audit" || evidence.kind === "proofrun-visual-compare") {
    return evidence.verdict === "PASS" && (evidence.status === undefined || evidence.status === "PASSED");
  }
  return evidence.status === "PASSED";
}

export async function evaluateClaudeHook(payload, options = {}) {
  const event = payload?.hook_event_name ?? options.event ?? "Stop";
  const repo = resolve(options.repo ?? payload?.cwd ?? process.cwd());
  const evidencePath = options.evidence
    ? resolve(repo, options.evidence)
    : await resolveLatestProofPath(repo);

  // Prevent infinite retry loops when Claude Code already re-entered Stop once.
  if (event === "Stop" && payload?.stop_hook_active === true && !options.strictStop) {
    return { allow: true, reason: "stop_hook_active=true; allowing stop to avoid loop", status: "LOOP_GUARD" };
  }

  // For PreToolUse, only inspect gated Bash commands; allow all other tool calls.
  if (event === "PreToolUse") {
    const toolName = payload?.tool_name ?? "";
    const command = payload?.tool_input?.command ?? "";
    if (toolName !== "Bash" || !isGatedBashCommand(command)) {
      return { allow: true, reason: "tool call is not a gated publish/push/deploy command", status: "SKIPPED" };
    }
  }

  let evidence;
  try {
    evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  } catch {
    return {
      allow: false,
      status: "MISSING_EVIDENCE",
      reason: `Proof, not vibes — ProofRun gate blocked (${event}): no browser or test proof found. Run \`proofrun ship --strict-slop\` or \`proofrun record -- <test-cmd>\` before finishing or pushing.`
    };
  }

  if (!isPassingProof(evidence)) {
    const label = evidence.kind === "proofrun-ship-check"
      ? `${evidence.shipDecision ?? "DO_NOT_SHIP"} (${evidence.healthScore ?? 0}/100)`
      : `status=${evidence.status ?? evidence.verdict ?? "UNKNOWN"}`;
    return {
      allow: false,
      status: "FAILED_EVIDENCE",
      reason: `Proof, not vibes — ProofRun gate blocked (${event}): last proof (${evidence.name ?? evidence.kind ?? "evidence"}) failed with ${label}. Fix the issues and re-run \`proofrun ship --strict-slop\` or \`proofrun record\`.`
    };
  }

  const verify = RECORD_FRESHNESS_KINDS.has(evidence.kind)
    ? await verifyRecordedEvidence(evidencePath, repo)
    : await verifyEvidence(evidencePath, repo);

  if (verify.status !== "FRESH") {
    return {
      allow: false,
      status: "STALE_EVIDENCE",
      reason: `Proof, not vibes — ProofRun gate blocked (${event}): verification proof is stale (${verify.status}). Code changed since last passing run; re-run \`proofrun ship --strict-slop\` or \`proofrun record\` before finishing or pushing.`
    };
  }

  if (options.requireCleanTree && verify.current?.workingTreeStatus !== "") {
    return {
      allow: false,
      status: "DIRTY_TREE",
      reason: `Proof, not vibes — ProofRun gate blocked (${event}): working tree has uncommitted changes; commit and re-verify before pushing.`
    };
  }

  return {
    allow: true,
    status: "ALLOW",
    proofKind: evidence.kind ?? "unknown",
    evidencePath,
    reason: `ProofRun proof FRESH and PASSED (${evidence.name ?? evidence.kind ?? evidencePath})`
  };
}

export function formatClaudeHookResponse(event, verdict) {
  if (verdict.allow) return null;
  if (event === "PreToolUse") {
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: verdict.reason
      }
    };
  }
  return {
    decision: "block",
    reason: verdict.reason
  };
}
