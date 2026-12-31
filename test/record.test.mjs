import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordCommand, verifyRecordedEvidence } from "../bin/record.mjs";

function initTempRepo() {
  const dir = mkdtempSync(join(tmpdir(), "proofrun-record-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  writeFileSync(join(dir, "app.txt"), "v1\n");
  execFileSync("git", ["add", "app.txt"], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });
  return dir;
}

test("record captures passing command and verify stays FRESH until a file changes", async () => {
  const repo = initTempRepo();
  try {
    const { manifest, manifestPath } = await recordCommand(
      [process.execPath, "-e", "console.log('ok')"],
      { repo }
    );
    assert.equal(manifest.status, "PASSED");
    assert.equal(manifest.kind, "proofrun-command-record");
    assert.equal(manifest.steps[0].exitCode, 0);

    const fresh = await verifyRecordedEvidence(manifestPath, repo);
    assert.equal(fresh.status, "FRESH");

    // Modifying a tracked file invalidates freshness.
    writeFileSync(join(repo, "app.txt"), "v2\n");
    const staleTracked = await verifyRecordedEvidence(manifestPath, repo);
    assert.equal(staleTracked.status, "STALE_REVERIFY_REQUIRED");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("record hashes untracked file contents so post-verification edits become STALE", async () => {
  const repo = initTempRepo();
  try {
    writeFileSync(join(repo, "new-file.txt"), "draft-1\n");
    const { manifestPath } = await recordCommand(
      [process.execPath, "-e", "process.exit(0)"],
      { repo }
    );
    assert.equal((await verifyRecordedEvidence(manifestPath, repo)).status, "FRESH");

    // Changing only the contents of an already-untracked file must still invalidate FRESH.
    writeFileSync(join(repo, "new-file.txt"), "draft-2\n");
    assert.equal(
      (await verifyRecordedEvidence(manifestPath, repo)).status,
      "STALE_REVERIFY_REQUIRED"
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("record marks non-zero exit as FAILED and preserves exit code", async () => {
  const repo = initTempRepo();
  try {
    const { manifest } = await recordCommand(
      [process.execPath, "-e", "console.error('boom'); process.exit(2)"],
      { repo }
    );
    assert.equal(manifest.status, "FAILED");
    assert.equal(manifest.steps[0].exitCode, 2);
    assert.match(manifest.steps[0].stderrTail, /boom/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("recordCommand and verifyRecordedEvidence resolve relative paths against repo", async () => {
  const repo = initTempRepo();
  try {
    const { manifestPath } = await recordCommand(
      [process.execPath, "-e", "process.exit(0)"],
      { repo, out: ".proofrun/rec" }
    );
    assert.equal(manifestPath, join(repo, ".proofrun", "rec", "evidence.json"));
    assert.equal(existsSync(manifestPath), true);

    const verified = await verifyRecordedEvidence(".proofrun/rec/evidence.json", repo);
    assert.equal(verified.status, "FRESH");
    assert.equal(existsSync(join(repo, ".proofrun", "rec", "verification.json")), true);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
