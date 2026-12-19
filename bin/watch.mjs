/**
 * Zero-dependency debounced file watcher for continuous visual QA (`--watch`).
 *
 * Watches project files (ignoring .git, node_modules, .proofrun, build dirs),
 * coalesces rapid bursts and edits during active captures so browser runs never
 * overlap, computes score/verdict progression deltas, and writes the latest AI
 * Fix Prompt to `.proofrun/fix-prompt.txt` for instant IDE pickup.
 */
import { watch } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const DEFAULT_IGNORED_SEGMENTS = new Set([
  ".git",
  "node_modules",
  ".proofrun",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  "coverage",
  "tmp",
  ".DS_Store"
]);

export function shouldIgnoreWatchPath(relPath) {
  const normalized = String(relPath ?? "").replace(/\\/g, "/").trim();
  if (!normalized) return true;
  if (normalized.endsWith(".tmp") || normalized.endsWith(".swp") || normalized.endsWith("~")) {
    return true;
  }
  const parts = normalized.split("/").filter(Boolean);
  for (const part of parts) {
    if (DEFAULT_IGNORED_SEGMENTS.has(part)) return true;
  }
  return false;
}

export function formatWatchSummary(cycle, { lang = "ko" } = {}) {
  const isKo = lang !== "en";
  const prefix = `[watch #${cycle.index} · ${cycle.trigger}]`;
  if (cycle.error) {
    return isKo
      ? `${prefix} 오류: ${cycle.error}`
      : `${prefix} ERROR: ${cycle.error}`;
  }
  if (typeof cycle.healthScore === "number") {
    const scoreNow = `${cycle.healthScore}/100 (${cycle.grade ?? "?"})`;
    const delta = typeof cycle.previousScore === "number" && cycle.previousScore !== cycle.healthScore
      ? `${cycle.previousScore}/100 → ${scoreNow}`
      : scoreNow;
    return `${prefix} ${cycle.verdict} · ${delta}`;
  }
  const transition = cycle.previousVerdict && cycle.previousVerdict !== cycle.verdict
    ? `${cycle.previousVerdict} → ${cycle.verdict}`
    : cycle.verdict;
  return `${prefix} ${transition}`;
}

export async function writeLiveFixPrompt(repoDir, result, { lang = "ko" } = {}) {
  const promptDir = join(resolve(repoDir), ".proofrun");
  const promptPath = join(promptDir, "fix-prompt.txt");
  await mkdir(promptDir, { recursive: true });
  const fixText = lang === "en"
    ? (result?.manifest?.fixPrompt?.en ?? result?.fixPrompt?.en ?? null)
    : (result?.manifest?.fixPrompt?.ko ?? result?.fixPrompt?.ko ?? null);
  const content = fixText && String(fixText).trim()
    ? String(fixText).trim() + "\n"
    : (lang === "en" ? "PASS — no UI issues detected.\n" : "PASS — 감지된 UI 문제가 없습니다.\n");
  await writeFile(promptPath, content, "utf8");
  return promptPath;
}

export async function startWatchLoop({
  dir = process.cwd(),
  repo = dir,
  debounceMs = 350,
  lang = "ko",
  runOnce,
  onCycle = null,
  writePromptFile = true,
  signal = null,
  maxCycles = Infinity
} = {}) {
  if (typeof runOnce !== "function") {
    throw new Error("startWatchLoop requires a `runOnce` async function.");
  }
  const absDir = resolve(dir);
  const absRepo = resolve(repo);
  const waitMs = Math.max(50, Number.isFinite(Number(debounceMs)) ? Number(debounceMs) : 350);

  let closed = false;
  let running = false;
  let pendingTrigger = null;
  let debounceTimer = null;
  let watcher = null;
  let cycleIndex = 0;
  let previousScore = null;
  let previousVerdict = null;
  const cycles = [];
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });

  function close() {
    if (closed) return;
    closed = true;
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (watcher) {
      try { watcher.close(); } catch {}
      watcher = null;
    }
    resolveDone(cycles);
  }

  async function executeCycle(trigger) {
    if (closed) return;
    running = true;
    cycleIndex += 1;
    const startedAt = new Date().toISOString();
    let cycle;
    try {
      const result = await runOnce({ index: cycleIndex, trigger });
      const verdict = result?.verdict ?? "PASS";
      const healthScore = typeof result?.healthScore === "number" ? result.healthScore : null;
      const grade = result?.grade ?? null;
      let promptPath = null;
      if (writePromptFile) {
        promptPath = await writeLiveFixPrompt(absRepo, result, { lang });
      }
      cycle = {
        index: cycleIndex,
        trigger,
        startedAt,
        verdict,
        previousVerdict,
        healthScore,
        previousScore,
        grade,
        promptPath,
        error: null,
        result
      };
      previousVerdict = verdict;
      if (healthScore !== null) previousScore = healthScore;
    } catch (err) {
      cycle = {
        index: cycleIndex,
        trigger,
        startedAt,
        verdict: "ERROR",
        previousVerdict,
        healthScore: null,
        previousScore,
        grade: null,
        promptPath: null,
        error: err?.message ?? String(err),
        result: null
      };
    }

    cycles.push(cycle);
    if (typeof onCycle === "function") {
      await onCycle(cycle);
    }

    running = false;
    if (cycleIndex >= maxCycles) {
      close();
      return;
    }
    if (!closed && pendingTrigger) {
      const next = pendingTrigger;
      pendingTrigger = null;
      await executeCycle(next);
    }
  }

  function scheduleTrigger(filename) {
    if (closed) return;
    const rel = String(filename ?? "").replace(/\\/g, "/");
    if (shouldIgnoreWatchPath(rel)) return;
    if (running) {
      pendingTrigger = rel;
      return;
    }
    pendingTrigger = rel;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (closed || running) return;
      const next = pendingTrigger || "change";
      pendingTrigger = null;
      void executeCycle(next);
    }, waitMs);
  }

  if (signal) {
    if (signal.aborted) {
      close();
      return { close, done, cycles };
    }
    signal.addEventListener("abort", () => close(), { once: true });
  }

  await executeCycle("initial");

  if (!closed) {
    try {
      watcher = watch(absDir, { recursive: true }, (_eventType, filename) => {
        scheduleTrigger(filename);
      });
    } catch {
      watcher = watch(absDir, (_eventType, filename) => {
        scheduleTrigger(filename);
      });
    }
    watcher.on("error", () => {
      // Keep watch loop alive on transient fs.watch descriptor errors
    });
  }

  return { close, done, cycles };
}
