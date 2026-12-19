import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { findSystemBrowser } from "./cdp.mjs";

const exec = promisify(execFile);

async function checkCommand(cmd, args, cwd) {
  try {
    const { stdout } = await exec(cmd, args, { cwd, timeout: 5000 });
    return { ok: true, output: stdout.trim() };
  } catch (err) {
    return { ok: false, output: err?.message ?? String(err) };
  }
}

export async function runDoctor({
  repo = process.cwd(),
  lang = "ko",
  nodeVersion = process.versions.node,
  playwrightProbe = null,
  browserProbe = null
} = {}) {
  const absRepo = resolve(repo);
  const isKo = lang !== "en";
  const major = Number(String(nodeVersion).split(".")[0] || 0);
  const nodeOk = Number.isFinite(major) && major >= 22;

  const gitVer = await checkCommand("git", ["--version"], absRepo);
  const gitRepo = gitVer.ok ? await checkCommand("git", ["rev-parse", "--is-inside-work-tree"], absRepo) : { ok: false };

  const systemBrowser = typeof browserProbe === "function"
    ? await browserProbe()
    : await findSystemBrowser();

  let playwrightOk = false;
  if (typeof playwrightProbe === "function") {
    playwrightOk = Boolean(await playwrightProbe());
  } else {
    try {
      await import("playwright");
      playwrightOk = true;
    } catch {
      playwrightOk = false;
    }
  }

  const checks = [
    {
      id: "node",
      status: nodeOk ? "PASS" : "FAIL",
      detail: nodeOk
        ? (isKo ? `Node.js v${nodeVersion} 확인 (요구: v22+)` : `Node.js v${nodeVersion} detected (requires v22+)`)
        : (isKo ? `Node.js v${nodeVersion}은 낮습니다. v22 이상을 설치해 주세요.` : `Node.js v${nodeVersion} is too old. Install Node.js 22+.`),
      remedy: nodeOk ? null : "https://nodejs.org/"
    },
    {
      id: "core-zero-dep",
      status: nodeOk ? "PASS" : "FAIL",
      detail: isKo
        ? "설치 없이 바로 실행 가능: demo, report, record, status, pixel-check, pixel-diff, mcp, gate, diff"
        : "Zero-dependency commands ready: demo, report, record, status, pixel-check, pixel-diff, mcp, gate, diff",
      remedy: null
    },
    {
      id: "git",
      status: gitVer.ok ? "PASS" : "WARN",
      detail: gitVer.ok
        ? (gitRepo.ok
            ? (isKo ? `${gitVer.output} · 현재 폴더는 Git 저장소입니다 (최신성 자동 추적 가능)` : `${gitVer.output} · inside a Git repository (freshness binding enabled)`)
            : (isKo ? `${gitVer.output} · 현재 폴더는 일반 폴더입니다 (단독 시각 보고서 생성 가능)` : `${gitVer.output} · not inside a Git repo (standalone visual reports work fine)`))
        : (isKo ? "Git이 설치되어 있지 않습니다 (단독 demo/report/check는 사용 가능, 최신성 검증은 제한)" : "Git not found (standalone demo/report/check still work; Git freshness disabled)"),
      remedy: gitVer.ok ? null : "Install Git if you want SHA-256 freshness binding."
    },
    {
      id: "browser",
      status: systemBrowser ? "PASS" : (playwrightOk ? "PASS" : "INFO"),
      browserName: systemBrowser?.name ?? (playwrightOk ? "Playwright Chromium" : null),
      detail: systemBrowser
        ? (isKo ? `${systemBrowser.name} 감지됨 · 추가 설치 없이 바로 캡처 가능` : `${systemBrowser.name} detected — zero-install capture ready`)
        : (playwrightOk
            ? (isKo ? "Playwright Chromium 사용 가능" : "Playwright Chromium ready")
            : (isKo ? "Chrome/Edge/Brave 미감지 · 설치하거나 Playwright를 추가하세요" : "No Chrome/Edge/Brave detected — install Chrome or Playwright")),
      remedy: systemBrowser || playwrightOk ? null : "Install Google Chrome or run: npm install -D playwright && npx playwright install chromium"
    },
    {
      id: "playwright",
      status: playwrightOk ? "PASS" : "INFO",
      detail: playwrightOk
        ? (isKo ? "Playwright 감지됨 — `proofrun check <url>` 및 `journey` 바로 실행 가능" : "Playwright detected — `proofrun check <url>` and `journey` ready")
        : (isKo ? "Playwright 미설치 (선택 사항) — 웹사이트 URL 자동 캡처(`check`/`journey`)를 쓰려면 아래 1줄만 실행하세요." : "Playwright not installed (optional) — install once to enable live URL capture (`check`/`journey`)."),
      remedy: playwrightOk ? null : "npm install -D playwright && npx playwright install chromium"
    }
  ];

  const overall = checks.some((c) => c.status === "FAIL")
    ? "FAIL"
    : (checks.some((c) => c.status === "WARN") ? "WARN" : "PASS");

  return {
    schemaVersion: "0.1",
    kind: "proofrun-doctor",
    status: overall,
    lang: isKo ? "ko" : "en",
    checks
  };
}

export function formatDoctorReport(report) {
  const isKo = report.lang !== "en";
  const header = isKo
    ? `ProofRun 환경 점검 (${report.status})`
    : `ProofRun Environment Doctor (${report.status})`;
  const lines = [header, ""];
  for (const c of report.checks) {
    const icon = c.status === "PASS" ? "✓" : c.status === "FAIL" ? "✗" : c.status === "WARN" ? "!" : "i";
    lines.push(`  [${icon}] ${c.id.padEnd(14)} ${c.detail}`);
    if (c.remedy) lines.push(`      -> ${c.remedy}`);
  }
  lines.push("");
  return lines.join("\n");
}
