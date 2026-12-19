import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { formatDoctorReport, runDoctor } from "../bin/doctor.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

test("runDoctor passes on Node 22+ and gives friendly Playwright guidance when absent", async () => {
  const report = await runDoctor({
    repo: resolve("."),
    lang: "ko",
    nodeVersion: "22.14.0",
    playwrightProbe: async () => false
  });
  assert.equal(report.status, "PASS");
  assert.equal(report.checks.find((c) => c.id === "node")?.status, "PASS");
  assert.equal(report.checks.find((c) => c.id === "playwright")?.status, "INFO");
  const text = formatDoctorReport(report);
  assert.match(text, /ProofRun 환경 점검 \(PASS\)/);
  assert.match(text, /npx playwright install chromium/);
});

test("runDoctor fails when Node major version is below 22", async () => {
  const report = await runDoctor({
    repo: resolve("."),
    lang: "en",
    nodeVersion: "20.11.0",
    playwrightProbe: async () => true
  });
  assert.equal(report.status, "FAIL");
  assert.equal(report.checks.find((c) => c.id === "node")?.status, "FAIL");
});

test("CLI `proofrun doctor --json` outputs valid JSON", async () => {
  const { stdout } = await exec("node", [CLI, "doctor", "--json"]);
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.kind, "proofrun-doctor");
  assert.ok(Array.isArray(parsed.checks));
});
