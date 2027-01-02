import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { findSystemBrowser } from "./cdp.mjs";
import { loadStorageState } from "./compare.mjs";
import { DEFAULT_CONFIG_FILENAME, detectProjectDefaults, loadProofRunConfig } from "./config.mjs";
import { detectWebhookFormat } from "./notify.mjs";

const exec = promisify(execFile);

async function checkCommand(cmd, args, cwd) {
  try {
    const { stdout } = await exec(cmd, args, { cwd, timeout: 5000 });
    return { ok: true, output: stdout.trim() };
  } catch (err) {
    return { ok: false, output: err?.message ?? String(err) };
  }
}

async function probeTargetUrl(url, timeoutMs = 2500) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, status: null, error: "Invalid URL" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, status: null, error: `Unsupported protocol: ${parsed.protocol}` };
  }
  try {
    const res = await fetch(parsed.toString(), {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs)
    });
    return { ok: res.status >= 200 && res.status < 400, status: res.status, error: null };
  } catch (err) {
    return { ok: false, status: null, error: err?.message ?? String(err) };
  }
}

export async function runDoctor({
  repo = process.cwd(),
  lang = "en",
  configPath = null,
  checkUrl = false,
  targetUrl = null,
  nodeVersion = process.versions.node,
  playwrightProbe = null,
  browserProbe = null,
  urlProbe = null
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

  const detected = await detectProjectDefaults(absRepo);
  let configCheck;
  let loadedConfig = {};
  let hasConfigFile = false;
  try {
    const loaded = await loadProofRunConfig({ repo: absRepo, configPath });
    loadedConfig = loaded.config;
    hasConfigFile = loaded.exists;
    if (loaded.exists) {
      const cfgUrl = loaded.config.afterUrl || loaded.config.url || null;
      const routesCount = Array.isArray(loaded.config.routes) && loaded.config.routes.length > 0
        ? loaded.config.routes.length
        : 1;
      const toolLabel = loaded.config.targetTool || "universal";
      const brandLabel = [loaded.config.brand, loaded.config.client].filter(Boolean).join(" · ");
      const viewportCount = Array.isArray(loaded.config.viewports) ? loaded.config.viewports.length : 0;
      const webhookFormat = loaded.config.webhookUrl ? detectWebhookFormat(loaded.config.webhookUrl) : null;
      let storageStateToken = null;
      let storageStateError = null;
      if (loaded.config.storageState) {
        try {
          const loadedState = await loadStorageState(loaded.config.storageState, { repo: absRepo });
          const s = loadedState?.redactedSummary;
          storageStateToken = `storageState:${s?.cookieCount ?? 0}c/${s?.originCount ?? 0}o`;
        } catch (ssErr) {
          storageStateError = ssErr.message;
        }
      }
      const maskSelectors = Array.isArray(loaded.config.maskSelectors) ? loaded.config.maskSelectors : [];
      const ignoreSelectors = Array.isArray(loaded.config.ignoreSelectors) ? loaded.config.ignoreSelectors : [];
      const gateTokens = [
        typeof loaded.config.minScore === "number" ? `minScore ${loaded.config.minScore}` : null,
        typeof loaded.config.maxScoreDrop === "number" ? `maxDrop ${loaded.config.maxScoreDrop}` : null,
        viewportCount > 0 ? (isKo ? `뷰포트 ${viewportCount}개` : `${viewportCount} viewports`) : null,
        maskSelectors.length > 0 ? `mask:${maskSelectors.length}` : null,
        ignoreSelectors.length > 0 ? `ignore:${ignoreSelectors.length}` : null,
        webhookFormat ? `webhook:${webhookFormat}` : null,
        loaded.config.notifyOn ? `notifyOn:${loaded.config.notifyOn}` : null,
        storageStateToken,
        typeof loaded.config.retries === "number" ? `retries:${loaded.config.retries}` : null,
        loaded.config.checkKeyboard ? "checkKeyboard" : null,
        loaded.config.probeSecurity ? "probeSecurity" : null,
        loaded.config.strictSecurityProbes ? "strictSecurityProbes" : null,
        loaded.config.throttle ? `throttle:${loaded.config.throttle}` : null,
        loaded.config.baselineTag ? `baselineTag:${loaded.config.baselineTag}` : null,
        loaded.config.sarif ? "sarif" : null,
        loaded.config.receipt ? "receipt" : null
      ].filter(Boolean);
      const summaryParts = isKo
        ? [cfgUrl ?? "URL 미지정", `경로 ${routesCount}개`, `도구 ${toolLabel}`, brandLabel || null, ...gateTokens].filter(Boolean)
        : [cfgUrl ?? "no URL", `${routesCount} route(s)`, `tool: ${toolLabel}`, brandLabel || null, ...gateTokens].filter(Boolean);
      const hasBranding = Boolean(loaded.config.brand || loaded.config.client);
      const hasGates = gateTokens.length > 0;
      configCheck = {
        id: "config",
        status: storageStateError ? "WARN" : "PASS",
        configPath: loaded.path,
        framework: detected.framework,
        ...(hasBranding ? { branding: { ...(loaded.config.brand ? { brand: loaded.config.brand } : {}), ...(loaded.config.client ? { client: loaded.config.client } : {}) } } : {}),
        ...(hasGates ? {
          gates: {
            ...(typeof loaded.config.minScore === "number" ? { minScore: loaded.config.minScore } : {}),
            ...(typeof loaded.config.maxScoreDrop === "number" ? { maxScoreDrop: loaded.config.maxScoreDrop } : {}),
            ...(maskSelectors.length > 0 ? { maskSelectors } : {}),
            ...(ignoreSelectors.length > 0 ? { ignoreSelectors } : {}),
            ...(typeof loaded.config.retries === "number" ? { retries: loaded.config.retries } : {}),
            ...(loaded.config.checkKeyboard ? { checkKeyboard: true } : {}),
            ...(loaded.config.probeSecurity ? { probeSecurity: true } : {}),
            ...(loaded.config.strictSecurityProbes ? { strictSecurityProbes: true } : {}),
            ...(loaded.config.throttle ? { throttle: loaded.config.throttle } : {}),
            ...(loaded.config.notifyOn ? { notifyOn: loaded.config.notifyOn } : {}),
            ...(loaded.config.baselineTag ? { baselineTag: loaded.config.baselineTag } : {}),
            ...(loaded.config.sarif ? { sarif: true } : {}),
            ...(loaded.config.receipt ? { receipt: true } : {})
          }
        } : {}),
        detail: storageStateError
          ? (isKo
              ? `${DEFAULT_CONFIG_FILENAME} 확인됨, 단 storageState 오류: ${storageStateError}`
              : `${DEFAULT_CONFIG_FILENAME} valid, but storageState check failed: ${storageStateError}`)
          : (isKo
              ? `${DEFAULT_CONFIG_FILENAME} 확인됨 (${summaryParts.join(" · ")})`
              : `${DEFAULT_CONFIG_FILENAME} valid (${summaryParts.join(" · ")})`),
        remedy: storageStateError ? "Create or fix the configured storageState JSON file." : null
      };
    } else {
      configCheck = {
        id: "config",
        status: "INFO",
        configPath: loaded.path,
        framework: detected.framework,
        detail: isKo
          ? `${DEFAULT_CONFIG_FILENAME} 미생성 (${detected.framework} 기본값: ${detected.url}) — 한 줄 초기화로 무플래그 실행 가능`
          : `No ${DEFAULT_CONFIG_FILENAME} found (detected ${detected.framework}: ${detected.url}) — initialize once for zero-flag runs`,
        remedy: `npx @solve-for-x-labs/proofrun init --url ${detected.url}`
      };
    }
  } catch (err) {
    configCheck = {
      id: "config",
      status: "FAIL",
      configPath: configPath ? resolve(absRepo, configPath) : resolve(absRepo, DEFAULT_CONFIG_FILENAME),
      framework: detected.framework,
      detail: isKo
        ? `${DEFAULT_CONFIG_FILENAME} 형식 오류: ${err.message}`
        : `${DEFAULT_CONFIG_FILENAME} invalid: ${err.message}`,
      remedy: "npx @solve-for-x-labs/proofrun init --force"
    };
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
        ? "설치 없이 바로 실행 가능: ship, init, setup-ai, ui, audit, batch, compare, baseline, check, flow, links, launch-readiness, monitor, portfolio, badge, card, sarif, verify-receipt, fix-prompt, issue, auth, demo, report, record, status, pixel-check, pixel-diff, mcp, gate, diff"
        : "Zero-dependency commands ready: ship, init, setup-ai, ui, audit, batch, compare, baseline, check, flow, links, launch-readiness, monitor, portfolio, badge, card, sarif, verify-receipt, fix-prompt, issue, auth, demo, report, record, status, pixel-check, pixel-diff, mcp, gate, diff",
      remedy: null
    },
    configCheck,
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
        : (systemBrowser
            ? (isKo
                ? "Playwright 미설치 (선택 사항 — `ship/audit/compare/check`는 로컬 Chrome으로 이미 실행 가능; `journey` 또는 헤드리스 CI 폴백 시에만 필요)"
                : "Playwright not installed (optional — `ship/audit/compare/check` already work zero-install via system Chrome; only needed for `journey` or headless CI fallback)")
            : (isKo
                ? "Playwright 미설치 (선택 사항) — 웹사이트 URL 자동 캡처(`ship/audit/compare/check`/`journey`)를 쓰려면 아래 1줄만 실행하세요."
                : "Playwright not installed (optional) — install once to enable live URL capture (`ship/audit/compare/check`/`journey`).")),
      remedy: playwrightOk ? null : "npm install -D playwright && npx playwright install chromium"
    }
  ];

  if (checkUrl || Boolean(targetUrl) || typeof urlProbe === "function") {
    const resolvedTarget = targetUrl || loadedConfig.afterUrl || loadedConfig.url || detected.url;
    const probed = typeof urlProbe === "function"
      ? await urlProbe(resolvedTarget)
      : await probeTargetUrl(resolvedTarget);
    checks.push({
      id: "target-url",
      url: resolvedTarget,
      httpStatus: probed?.status ?? null,
      status: probed?.ok ? "PASS" : "WARN",
      detail: probed?.ok
        ? (isKo
            ? `${resolvedTarget} 연결 확인 (HTTP ${probed.status ?? 200})`
            : `${resolvedTarget} reachable (HTTP ${probed.status ?? 200})`)
        : (probed?.status
            ? (isKo
                ? `${resolvedTarget} 응답 상태 HTTP ${probed.status} — 페이지 오류를 확인하세요`
                : `${resolvedTarget} returned HTTP ${probed.status} — verify route or server health`)
            : (isKo
                ? `${resolvedTarget}에 연결할 수 없습니다 (${probed?.error ?? "연결 거부"})`
                : `Cannot reach ${resolvedTarget} (${probed?.error ?? "connection failed"})`)),
      remedy: probed?.ok
        ? null
        : (isKo
            ? "로컬 개발 서버(예: npm run dev)를 먼저 실행한 뒤 `npx @solve-for-x-labs/proofrun audit`를 실행하세요."
            : "Start your dev server (e.g. npm run dev) before running `npx @solve-for-x-labs/proofrun audit`.")
    });
  }

  const overall = checks.some((c) => c.status === "FAIL")
    ? "FAIL"
    : (checks.some((c) => c.status === "WARN") ? "WARN" : "PASS");

  const suggestedUrl = targetUrl || loadedConfig.afterUrl || loadedConfig.url || detected.url;
  const nextSteps = [
    `npx @solve-for-x-labs/proofrun ship ${suggestedUrl}`,
    "npx @solve-for-x-labs/proofrun ui",
    ...(!hasConfigFile ? [`npx @solve-for-x-labs/proofrun init --url ${detected.url}`] : [])
  ];

  return {
    schemaVersion: "0.1",
    kind: "proofrun-doctor",
    status: overall,
    lang: isKo ? "ko" : "en",
    detected: {
      framework: detected.framework,
      url: detected.url
    },
    nextSteps,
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
  if (Array.isArray(report.nextSteps) && report.nextSteps.length > 0) {
    lines.push("");
    lines.push(isKo ? "다음 단계:" : "Next steps:");
    for (const step of report.nextSteps) {
      lines.push(`  - ${step}`);
    }
  }
  lines.push("");
  return lines.join("\n");
}
