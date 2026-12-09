import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

test("proofrun demo creates a zero-dependency shareable report marked as DEMO_SAMPLE", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-demo-"));
  try {
    const { stdout } = await exec("node", [CLI, "demo", "--out", dir, "--lang", "ko"]);
    assert.match(stdout, /ProofRun demo ready \(WARN\)/);
    const evidence = JSON.parse(await readFile(join(dir, "evidence.json"), "utf8"));
    const html = await readFile(join(dir, "report.html"), "utf8");
    const summary = await readFile(join(dir, "summary.md"), "utf8");

    assert.equal(evidence.demoSample, true);
    assert.equal(evidence.steps.length, 2);
    assert.equal(evidence.steps[0].pixelCheck.isBlank, false);
    assert.match(html, /data:image\/png;base64,/);
    assert.match(html, /DEMO_SAMPLE/);
    assert.match(summary, /체험용 샘플 보고서/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
