import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ProofRunPlaywrightReporter from "../bin/playwright-reporter.mjs";
import { verifyRecordedEvidence } from "../bin/record.mjs";
import { evaluateClaudeHook } from "../bin/hook.mjs";
import { encodePngRgba } from "../bin/png-pixel.mjs";

const exec = promisify(execFile);

async function makeTempRepo() {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-pw-reporter-"));
  await exec("git", ["-C", dir, "init"]);
  await exec("git", ["-C", dir, "config", "user.name", "Test"]);
  await exec("git", ["-C", dir, "config", "user.email", "test@example.com"]);
  await writeFile(join(dir, "app.js"), "export const ready = true;\n");
  await exec("git", ["-C", dir, "add", "app.js"]);
  await exec("git", ["-C", dir, "commit", "-m", "init"]);
  return dir;
}

function makeNonBlankPng() {
  const rgba = new Uint8Array(32 * 24 * 4);
  for (let y = 0; y < 24; y += 1) {
    for (let x = 0; x < 32; x += 1) {
      const i = (y * 32 + x) * 4;
      rgba[i] = y < 12 ? 20 : 240;
      rgba[i + 1] = x < 16 ? 120 : 210;
      rgba[i + 2] = 180;
      rgba[i + 3] = 255;
    }
  }
  return encodePngRgba(32, 24, rgba);
}

function makeBlankPng() {
  const rgba = new Uint8Array(32 * 24 * 4);
  rgba.fill(255);
  return encodePngRgba(32, 24, rgba);
}

test("Playwright reporter writes Git-bound evidence that unlocks verify and Claude hooks until code changes", async () => {
  const repo = await makeTempRepo();
  const artifactDir = await mkdtemp(join(tmpdir(), "proofrun-pw-artifacts-"));
  try {
    const shotPath = join(artifactDir, "checkout-cart.png");
    await writeFile(shotPath, makeNonBlankPng());
    const reporter = new ProofRunPlaywrightReporter({ repo, name: "e2e-suite" });
    reporter.onBegin({}, { allTests: () => [{}, {}] });
    reporter.onTestEnd(
      {
        titlePath: () => ["checkout", "loads cart"],
        location: { file: join(repo, "tests", "checkout.spec.ts"), line: 14 }
      },
      {
        status: "passed",
        duration: 420,
        retry: 0,
        attachments: [{ name: "screenshot", contentType: "image/png", path: shotPath }]
      }
    );
    reporter.onTestEnd(
      {
        titlePath: () => ["checkout", "submits order"],
        location: { file: join(repo, "tests", "checkout.spec.ts"), line: 35 }
      },
      { status: "passed", duration: 310, retry: 0, attachments: [] }
    );

    const { manifest, manifestPath } = await reporter.onEnd({ status: "passed", duration: 730 });
    assert.equal(manifest.kind, "proofrun-playwright-record");
    assert.equal(manifest.status, "PASSED");
    assert.equal(manifest.summary.passed, 2);
    assert.equal(manifest.summary.failed, 0);
    assert.equal(manifest.summary.blankScreens, 0);
    assert.equal(manifest.steps[0].capture, "verified-real");
    assert.equal(manifest.steps[0].pixelCheck.isBlank, false);
    assert.deepEqual(manifest.steps[0].sourceRefs, ["tests/checkout.spec.ts:14"]);
    assert.ok(manifest.steps[0].screenshot.startsWith("media/"));

    const persisted = JSON.parse(await readFile(manifestPath, "utf8"));
    assert.equal(persisted.artifactSha256, manifest.artifactSha256);

    const fresh = await verifyRecordedEvidence(manifestPath, repo);
    assert.equal(fresh.status, "FRESH");

    const stopAllow = await evaluateClaudeHook({ hook_event_name: "Stop", cwd: repo }, { strictStop: true });
    assert.equal(stopAllow.allow, true);
    assert.equal(stopAllow.status, "ALLOW");

    // Mutate repo -> evidence immediately becomes STALE and blocks push
    await writeFile(join(repo, "app.js"), "export const ready = false;\n");
    const stale = await verifyRecordedEvidence(manifestPath, repo);
    assert.equal(stale.status, "STALE_REVERIFY_REQUIRED");

    const pushDeny = await evaluateClaudeHook({
      hook_event_name: "PreToolUse",
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "git push origin main" }
    });
    assert.equal(pushDeny.allow, false);
    assert.equal(pushDeny.status, "STALE_EVIDENCE");
  } finally {
    await rm(repo, { recursive: true, force: true });
    await rm(artifactDir, { recursive: true, force: true });
  }
});

test("Playwright reporter blocks blank-screen PNG captures and failing test assertions", async () => {
  const repo = await makeTempRepo();
  try {
    const reporter = new ProofRunPlaywrightReporter({ repo, name: "blank-check" });
    reporter.onBegin({}, { allTests: () => [{}] });
    reporter.onTestEnd(
      {
        titlePath: () => ["admin", "renders dashboard"],
        location: { file: join(repo, "tests", "admin.spec.ts"), line: 8 }
      },
      {
        status: "passed",
        duration: 180,
        attachments: [{ name: "dashboard", contentType: "image/png", body: makeBlankPng() }]
      }
    );
    const { manifest } = await reporter.onEnd({ status: "passed", duration: 180 });
    assert.equal(manifest.status, "FAILED");
    assert.equal(manifest.summary.blankScreens, 1);
    assert.equal(manifest.steps[0].capture, "blank-capture");
    assert.equal(manifest.steps[0].status, "FAILED");

    const stopBlock = await evaluateClaudeHook({ hook_event_name: "Stop", cwd: repo }, { strictStop: true });
    assert.equal(stopBlock.allow, false);
    assert.equal(stopBlock.status, "FAILED_EVIDENCE");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
