import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { verifyRecordedEvidence } from "./record.mjs";
import { verifyEvidence } from "./journey.mjs";

// Commands gated on PreToolUse(Bash): publishing/pushing/merging actions where
// stale or failing verification should block before leaving the local machine.
const GATED_BASH_PATTERNS = [
  /\bgit\s+push\b/,
  /\bgh\s+pr\s+(create|merge)\b/,
  /\bnpm\s+publish\b/,
  /\bpnpm\s+publish\b/
];

export function isGatedBashCommand(command) {
  if (typeof command !== "string" || !command.trim()) return false;
  return GATED_BASH_PATTERNS.some((pattern) => pattern.test(command));
}

export async function evaluateClaudeHook(payload, options = {}) {
  const event = payload?.hook_event_name ?? options.event ?? "Stop";
  const repo = resolve(options.repo ?? payload?.cwd ?? process.cwd());
  const evidencePath = options.evidence ? resolve(repo, options.evidence) : join(repo, ".proofrun", "evidence.json");

  // Prevent infinite retry loops when Claude Code already re-entered Stop once.
  if (event === "Stop" && payload?.stop_hook_active === true && !options.strictStop) {
    return { allow: true, reason: "stop_hook_active=true; allowing stop to avoid loop", status: "LOOP_GUARD" };
  }

  // For PreToolUse, only inspect gated Bash commands; allow all other tool calls.
  if (event === "PreToolUse") {
    const toolName = payload?.tool_name ?? "";
    const command = payload?.tool_input?.command ?? "";
    if (toolName !== "Bash" || !isGatedBashCommand(command)) {
      return { allow: true, reason: "tool call is not a gated publish/push command", status: "SKIPPED" };
    }
  }

  let evidence;
  try {
    evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  } catch {
    return {
      allow: false,
      status: "MISSING_EVIDENCE",
      reason: `ProofRun gate blocked (${event}): no verification evidence found at ${evidencePath}. Run \`proofrun record -- <test-cmd>\` or \`proofrun journey ...\` before proceeding.`
    };
  }

  if (evidence.status !== "PASSED") {
    return {
      allow: false,
      status: "FAILED_EVIDENCE",
      reason: `ProofRun gate blocked (${event}): last recorded verification (${evidence.name ?? "evidence"}) has status=${evidence.status ?? "UNKNOWN"}. Fix the failure and re-run verification.`
    };
  }

  const verify = (evidence.kind === "proofrun-command-record" || evidence.kind === "proofrun-playwright-record")
    ? await verifyRecordedEvidence(evidencePath, repo)
    : await verifyEvidence(evidencePath, repo);

  if (verify.status !== "FRESH") {
    return {
      allow: false,
      status: "STALE_EVIDENCE",
      reason: `ProofRun gate blocked (${event}): verification evidence is stale (${verify.status}). Repository changed since last passing run; re-run \`proofrun record -- <test-cmd>\` before finishing or pushing.`
    };
  }

  if (options.requireCleanTree && verify.current?.workingTreeStatus !== "") {
    return {
      allow: false,
      status: "DIRTY_TREE",
      reason: `ProofRun gate blocked (${event}): working tree has uncommitted changes; commit and re-verify before pushing.`
    };
  }

  return {
    allow: true,
    status: "ALLOW",
    reason: `ProofRun evidence FRESH and PASSED (${evidence.name ?? evidencePath})`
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
