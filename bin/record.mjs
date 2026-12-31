import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const exec = promisify(execFile);
const sha = (value) => createHash("sha256").update(value).digest("hex");
const json = (value) => JSON.stringify(value, null, 2) + "\n";

async function git(repo, args) {
  try {
    const { stdout } = await exec("git", ["-C", repo, ...args], { maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } catch {
    return null;
  }
}

// Hash HEAD, tracked diff, porcelain status, AND untracked file contents so
// modifying or creating an untracked file after a passing run invalidates FRESH.
export async function computeFingerprint(repo, { ignorePrefix = ".proofrun/" } = {}) {
  const repoRoot = resolve(repo);
  const head = (await git(repoRoot, ["rev-parse", "HEAD"]))?.trim() ?? null;
  const diff = (await git(repoRoot, ["diff", "--binary", "HEAD"])) ?? "";
  const rawStatus = (await git(repoRoot, ["status", "--porcelain=v1", "--untracked-files=all"])) ?? "";
  const statusLines = rawStatus
    .split("\n")
    .filter((line) => line.length > 0)
    .filter((line) => {
      const pathPart = line.slice(3).trim().replace(/^"|"$/g, "");
      return !ignorePrefix || (pathPart !== ignorePrefix.replace(/\/$/, "") && !pathPart.startsWith(ignorePrefix));
    });
  const normalizedStatus = statusLines.join("\n");

  const untrackedHashes = [];
  for (const line of statusLines) {
    if (!line.startsWith("?? ")) continue;
    const relPath = line.slice(3).trim().replace(/^"|"$/g, "");
    const absPath = resolve(repoRoot, relPath);
    try {
      if ((await stat(absPath)).isFile()) {
        const bytes = await readFile(absPath);
        untrackedHashes.push(`${relPath}:${sha(bytes)}`);
      }
    } catch {
      untrackedHashes.push(`${relPath}:UNREADABLE`);
    }
  }
  untrackedHashes.sort();

  const digestInput = `${diff}\n---\n${normalizedStatus}\n---\n${untrackedHashes.join("\n")}`;
  return {
    repo: repoRoot,
    gitHead: head,
    uncommittedDiffSha256: sha(digestInput),
    workingTreeStatus: normalizedStatus,
    untrackedFilesCount: untrackedHashes.length,
    capturedAt: new Date().toISOString()
  };
}

function runCommand(commandArgs, cwd, timeoutMs) {
  return new Promise((resolvePromise) => {
    const started = Date.now();
    const [cmd, ...args] = commandArgs;
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const stdoutChunks = [];
    const stderrChunks = [];
    let timedOut = false;
    let spawnError = null;

    const timer = timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
        }, timeoutMs)
      : null;

    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk));
    child.on("error", (err) => {
      spawnError = err;
      if (timer) clearTimeout(timer);
      resolvePromise({
        exitCode: 1,
        durationMs: Date.now() - started,
        stdout: "",
        stderr: err.message,
        timedOut: false,
        error: err.message
      });
    });
    child.on("close", (code, signal) => {
      if (spawnError) return;
      if (timer) clearTimeout(timer);
      const stdout = Buffer.concat(stdoutChunks).toString("utf8");
      const stderr = Buffer.concat(stderrChunks).toString("utf8");
      const exitCode = timedOut ? 124 : (code ?? (signal ? 1 : 0));
      resolvePromise({
        exitCode,
        durationMs: Date.now() - started,
        stdout,
        stderr,
        timedOut,
        error: timedOut ? `Command timed out after ${timeoutMs}ms` : (exitCode !== 0 ? `Exited with code ${exitCode}` : null)
      });
    });
  });
}

export async function recordCommand(commandArgs, options = {}) {
  if (!Array.isArray(commandArgs) || commandArgs.length === 0) {
    throw new Error("record requires a command after `--` (e.g. `proofrun record -- npm test`)");
  }
  const repo = resolve(options.repo ?? process.cwd());
  const outDir = options.out ? resolve(repo, options.out) : join(repo, ".proofrun");
  const name = options.name ?? commandArgs.join(" ");
  const timeoutMs = options.timeoutMs ?? 300_000;

  const fpBefore = await computeFingerprint(repo);
  const run = await runCommand(commandArgs, repo, timeoutMs);
  const fpAfter = await computeFingerprint(repo);
  const mutatedDuringRun =
    fpBefore.gitHead !== fpAfter.gitHead ||
    fpBefore.uncommittedDiffSha256 !== fpAfter.uncommittedDiffSha256;

  const status = run.exitCode === 0 ? "PASSED" : "FAILED";
  const outputTail = (text) => (text.length > 4000 ? text.slice(-4000) : text);

  await mkdir(outDir, { recursive: true });
  const evidence = {
    schemaVersion: "0.3",
    kind: "proofrun-command-record",
    name,
    status,
    command: commandArgs,
    fingerprint: fpAfter,
    mutatedDuringRun,
    steps: [
      {
        id: "command",
        action: "exec",
        command: commandArgs.join(" "),
        status,
        exitCode: run.exitCode,
        error: run.error,
        durationMs: run.durationMs,
        stdoutSha256: sha(run.stdout),
        stderrSha256: sha(run.stderr),
        stdoutTail: outputTail(run.stdout),
        stderrTail: outputTail(run.stderr)
      }
    ],
    console: [],
    networkFailures: [],
    limitations: [
      "A PASSED status means the recorded command exited with code 0; it is not an exhaustive proof of product correctness.",
      "Freshness covers HEAD, tracked diffs, and untracked file contents outside .proofrun/ at capture time."
    ]
  };
  const manifest = { ...evidence, artifactSha256: sha(json(evidence)) };
  const manifestPath = join(outDir, "evidence.json");
  await writeFile(manifestPath, json(manifest));
  return { manifest, manifestPath };
}

export async function verifyRecordedEvidence(evidencePath, repo = process.cwd()) {
  const absRepo = resolve(repo ?? process.cwd());
  const absEvidence = resolve(absRepo, evidencePath);
  const evidence = JSON.parse(await readFile(absEvidence, "utf8"));
  const current = await computeFingerprint(absRepo);
  const expected = evidence.fingerprint ?? {};
  const fresh =
    Boolean(expected.gitHead) &&
    expected.gitHead === current.gitHead &&
    expected.uncommittedDiffSha256 === current.uncommittedDiffSha256;
  const result = {
    status: fresh ? "FRESH" : "STALE_REVERIFY_REQUIRED",
    expected,
    current
  };
  await writeFile(join(dirname(absEvidence), "verification.json"), json(result));
  return result;
}
