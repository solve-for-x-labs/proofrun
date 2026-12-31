import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { explainEvidenceModel } from "./explain.mjs";
import { analyzePngPixels } from "./png-pixel.mjs";
import { computeFingerprint } from "./record.mjs";

const MAX_INLINE_PNG_BYTES = 8 * 1024 * 1024;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

function safeJsonForScript(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (ch) => ({
    "<": "\\u003c",
    ">": "\\u003e",
    "&": "\\u0026",
    "\u2028": "\\u2028",
    "\u2029": "\\u2029"
  })[ch]);
}

async function resolveSafeLocalFile(relPath, baseDir) {
  if (typeof relPath !== "string" || !relPath || isAbsolute(relPath)) return null;
  try {
    const root = await realpath(resolve(baseDir));
    const target = await realpath(resolve(root, relPath));
    const rel = relative(root, target);
    if (rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return null;
    const info = await stat(target);
    if (!info.isFile()) return null;
    return { absPath: target, relPath: rel.replaceAll("\\", "/"), size: info.size };
  } catch {
    return null;
  }
}

async function inspectStepMedia(step, baseDir, { embedImages = true } = {}) {
  const result = {
    screenshotPath: step?.screenshot ?? null,
    imageDataUrl: null,
    imageWidth: null,
    imageHeight: null,
    pixelCheck: null,
    pixelCheckError: null,
    mediaMissing: false
  };

  if (!step?.screenshot) return result;
  const resolved = await resolveSafeLocalFile(step.screenshot, baseDir);
  if (!resolved) {
    result.mediaMissing = true;
    return result;
  }

  const ext = extname(resolved.absPath).toLowerCase();
  if (ext === ".png") {
    const bytes = await readFile(resolved.absPath);
    try {
      const check = analyzePngPixels(bytes);
      result.pixelCheck = check;
      result.imageWidth = check.width;
      result.imageHeight = check.height;
    } catch (error) {
      result.pixelCheckError = error.message;
    }
    if (embedImages && bytes.length <= MAX_INLINE_PNG_BYTES) {
      result.imageDataUrl = `data:image/png;base64,${bytes.toString("base64")}`;
    }
  } else if (embedImages && [".jpg", ".jpeg", ".webp"].includes(ext) && resolved.size <= MAX_INLINE_PNG_BYTES) {
    const mime = ext === ".webp" ? "image/webp" : "image/jpeg";
    const bytes = await readFile(resolved.absPath);
    result.imageDataUrl = `data:${mime};base64,${bytes.toString("base64")}`;
  }

  return result;
}

async function checkFreshness(evidence, repoDir) {
  const fp = evidence?.fingerprint;
  if (!fp?.gitHead || !fp?.uncommittedDiffSha256) {
    return { status: "UNBOUND", detailKo: "단독 캡처", detailEn: "Standalone capture" };
  }
  const targetRepo = repoDir ? resolve(repoDir) : fp.repo;
  if (!targetRepo) {
    return { status: "UNBOUND", detailKo: "저장소 경로 없음", detailEn: "Repository path unavailable" };
  }
  try {
    const ignorePrefix = typeof fp.ignorePrefix === "string" && fp.ignorePrefix ? fp.ignorePrefix : ".proofrun/";
    const current = await computeFingerprint(targetRepo, { ignorePrefix });
    if (!current.gitHead) {
      return { status: "UNBOUND", detailKo: "단독 캡처", detailEn: "Standalone capture" };
    }
    const fresh = current.gitHead === fp.gitHead && current.uncommittedDiffSha256 === fp.uncommittedDiffSha256;
    return fresh
      ? { status: "FRESH", detailKo: "최신 코드 일치", detailEn: "Matches latest code" }
      : { status: "STALE", detailKo: "캡처 이후 코드 변경됨", detailEn: "Code changed since capture" };
  } catch {
    return { status: "UNBOUND", detailKo: "단독 캡처", detailEn: "Standalone capture" };
  }
}

export function computeOverallVerdict({ evidence, steps, freshness }) {
  const isDemo = Boolean(evidence?.demoSample);
  const failedSteps = steps.filter((s) => s.status !== "PASSED");
  const blankScreens = steps.filter((s) => s.media.pixelCheck?.isBlank);
  const missingMedia = steps.filter((s) => s.media.mediaMissing);
  const networkFailures = Array.isArray(evidence?.networkFailures) ? evidence.networkFailures : [];
  const consoleErrors = (Array.isArray(evidence?.console) ? evidence.console : []).filter(
    (c) => String(c?.type ?? "").toLowerCase() === "error" || String(c?.type ?? "").toLowerCase() === "pageerror"
  );
  const brokenImages = steps.reduce((sum, s) => sum + Number(s.brokenImages ?? 0), 0);
  const keyboardTraps = steps.reduce((sum, s) => sum + Number(s.keyboardTrapCount ?? s.domAudit?.keyboardTrapCount ?? 0), 0);
  const leakedSecrets = steps.reduce((sum, s) => sum + Number(s.leakedSecretCount ?? s.domAudit?.leakedSecretCount ?? 0), 0);
  const insecureForms = steps.reduce((sum, s) => sum + Number(s.insecureFormCount ?? s.domAudit?.insecureFormCount ?? 0), 0);

  const reasonsKo = [];
  const reasonsEn = [];

  if (evidence?.kind === "proofrun-ship-check" && evidence?.shipDecision === "DO_NOT_SHIP") {
    const scorePart = typeof evidence.healthScore === "number"
      ? ` (${evidence.healthScore}/100${evidence.grade ? ` ${evidence.grade}` : ""})`
      : "";
    reasonsKo.push(`출시 게이트 판정이 DO_NOT_SHIP 입니다${scorePart}.`);
    reasonsEn.push(`Ship gate decision is DO_NOT_SHIP${scorePart}.`);
  } else if (evidence?.status && evidence.status !== "PASSED") {
    reasonsKo.push(`전체 실행 상태가 통과가 아닙니다 (${evidence.status}).`);
    reasonsEn.push(`Overall run status is not PASSED (${evidence.status}).`);
  }
  if (failedSteps.length > 0) {
    reasonsKo.push(`${failedSteps.length}개 확인 단계가 실패했습니다.`);
    reasonsEn.push(`${failedSteps.length} verification step(s) failed.`);
  }
  if (blankScreens.length > 0) {
    reasonsKo.push(`빈 화면(흰 화면/단색 화면) ${blankScreens.length}건이 감지되었습니다.`);
    reasonsEn.push(`${blankScreens.length} blank or single-color screen(s) detected.`);
  }
  if (missingMedia.length > 0) {
    reasonsKo.push(`참조된 스크린샷 파일 ${missingMedia.length}건을 찾을 수 없습니다.`);
    reasonsEn.push(`${missingMedia.length} referenced screenshot file(s) are missing.`);
  }
  if (brokenImages > 0) {
    reasonsKo.push(`깨진 이미지 ${brokenImages}개가 발견되었습니다.`);
    reasonsEn.push(`${brokenImages} broken image(s) detected on the page.`);
  }
  if (keyboardTraps > 0) {
    reasonsKo.push(`키보드 Tab 포커스 트랩 ${keyboardTraps}건이 감지되었습니다.`);
    reasonsEn.push(`${keyboardTraps} keyboard focus trap(s) detected during Tab traversal.`);
  }
  if (leakedSecrets > 0) {
    reasonsKo.push(`클라이언트 번들/DOM에 노출된 시크릿 또는 API 키 ${leakedSecrets}건이 감지되었습니다.`);
    reasonsEn.push(`${leakedSecrets} exposed client secret(s) or API key(s) detected in DOM/scripts.`);
  }
  if (insecureForms > 0) {
    reasonsKo.push(`평문 HTTP 폼 전송(insecure HTTP form) ${insecureForms}건이 감지되었습니다.`);
    reasonsEn.push(`${insecureForms} insecure HTTP form action(s) detected.`);
  }
  if (networkFailures.length > 0) {
    reasonsKo.push(`네트워크 요청 실패 ${networkFailures.length}건이 발생했습니다.`);
    reasonsEn.push(`${networkFailures.length} network request failure(s) occurred.`);
  }
  if (consoleErrors.length > 0) {
    reasonsKo.push(`브라우저 콘솔 오류 ${consoleErrors.length}건이 기록되었습니다.`);
    reasonsEn.push(`${consoleErrors.length} browser console/page error(s) recorded.`);
  }

  let level = "PASS";
  if (
    failedSteps.length > 0 ||
    blankScreens.length > 0 ||
    missingMedia.length > 0 ||
    keyboardTraps > 0 ||
    leakedSecrets > 0 ||
    insecureForms > 0 ||
    (evidence?.status && evidence.status !== "PASSED")
  ) {
    level = "FAIL";
  } else if (freshness.status === "STALE" || brokenImages > 0 || networkFailures.length > 0 || consoleErrors.length > 0 || isDemo) {
    level = "WARN";
  }

  if (freshness.status === "STALE") {
    reasonsKo.push("검증 이후 코드가 수정되어 최신 상태가 아닙니다.");
    reasonsEn.push("Code changed after this proof was captured (stale).");
  }
  if (isDemo) {
    reasonsKo.push("체험용 샘플 보고서입니다(실제 운영 사이트 캡처 아님).");
    reasonsEn.push("Interactive demo sample (not live production runtime proof).");
  }

  if (reasonsKo.length === 0) {
    reasonsKo.push("모든 화면과 검증 항목이 정상 통과했습니다.");
    reasonsEn.push("All captured screens and checks passed cleanly.");
  }

  let headlineKo;
  let headlineEn;
  if (level === "FAIL") {
    if (leakedSecrets > 0) {
      headlineKo = "노출된 시크릿 키가 감지됐어요";
      headlineEn = "Exposed client secret detected";
    } else if (insecureForms > 0) {
      headlineKo = "비보안 HTTP 폼이 감지됐어요";
      headlineEn = "Insecure HTTP form detected";
    } else if (blankScreens.length > 0) {
      headlineKo = "빈 화면이 감지됐어요";
      headlineEn = "Blank screen detected";
    } else if (missingMedia.length > 0) {
      headlineKo = "일부 화면 이미지가 없어요";
      headlineEn = "Missing screenshot";
    } else {
      headlineKo = `화면 ${failedSteps.length || 1}개에 오류가 있어요`;
      headlineEn = `Issues on ${failedSteps.length || 1} screen`;
    }
  } else if (isDemo) {
    headlineKo = `샘플 화면 ${steps.length}개`;
    headlineEn = `${steps.length} sample screens`;
  } else if (freshness.status === "STALE") {
    headlineKo = "캡처 이후 코드가 변경됐어요";
    headlineEn = "Code changed since capture";
  } else if (level === "WARN") {
    headlineKo = "확인이 필요한 항목이 있어요";
    headlineEn = "Items to review";
  } else {
    headlineKo = steps.length > 0
      ? `화면 ${steps.length}개 정상 확인`
      : "검증 완료";
    headlineEn = steps.length > 0
      ? `${steps.length} screens verified`
      : "All checks passed";
  }

  return {
    level,
    isDemo,
    headlineKo,
    headlineEn,
    counts: {
      totalSteps: steps.length,
      passedSteps: steps.length - failedSteps.length,
      failedSteps: failedSteps.length,
      screenshots: steps.filter((s) => Boolean(s.media.imageDataUrl || s.media.screenshotPath)).length,
      blankScreens: blankScreens.length,
      brokenImages,
      keyboardTraps,
      leakedSecrets,
      insecureForms,
      networkFailures: networkFailures.length,
      consoleErrors: consoleErrors.length
    },
    reasonsKo,
    reasonsEn
  };
}

export function buildMarkdownSummary(model, { lang = "ko" } = {}) {
  const isKo = lang !== "en";
  const badge = model.verdict.level === "PASS"
    ? (isKo ? "🟢 PASS (통과 · 공유 가능)" : "🟢 PASS (Ready to Share / Approve)")
    : model.verdict.level === "WARN"
      ? (isKo ? "🟡 WARN (주의 · 확인 필요)" : "🟡 WARN (Review Recommended)")
      : (isKo ? "🔴 FAIL (차단 · 수정 필요)" : "🔴 FAIL (Action Required)");

  const lines = [
    `## ProofRun ${isKo ? "시각 검증 보고서" : "Visual Proof Summary"} — ${model.name}`,
    "",
    `- **${isKo ? "판정" : "Verdict"}**: ${badge}`,
    `- **${isKo ? "생성 시각" : "Captured"}**: ${model.capturedAt}`,
    `- **${isKo ? "Git 최신성" : "Freshness"}**: \`${model.freshness.status}\` — ${isKo ? model.freshness.detailKo : model.freshness.detailEn}`,
    `- **${isKo ? "핵심 수치" : "Highlights"}**: ${isKo ? "단계" : "Steps"} **${model.verdict.counts.passedSteps}/${model.verdict.counts.totalSteps}** · ${isKo ? "스크린샷" : "Screens"} **${model.verdict.counts.screenshots}** · ${isKo ? "빈 화면" : "Blank"} **${model.verdict.counts.blankScreens}** · ${isKo ? "네트워크 오류" : "Network errors"} **${model.verdict.counts.networkFailures}** · ${isKo ? "콘솔 오류" : "Console errors"} **${model.verdict.counts.consoleErrors}**`,
    ""
  ];

  const reasons = isKo ? model.verdict.reasonsKo : model.verdict.reasonsEn;
  lines.push(`### ${isKo ? "한눈에 보는 요약" : "Key Findings"}`, "");
  for (const r of reasons) lines.push(`- ${r}`);

  if (Array.isArray(model.explanations) && model.explanations.length > 0) {
    lines.push("", `### ${isKo ? "쉬운 말 해설 (비개발자 · 기술 원문 병기)" : "Plain-Language Explanations"}`, "");
    for (const ex of model.explanations) {
      lines.push(`- **${isKo ? ex.titleKo : ex.titleEn}**`);
      lines.push(`  - ${isKo ? "영향" : "Impact"}: ${isKo ? ex.impactKo : ex.impactEn}`);
      lines.push(`  - ${isKo ? "권장 조치" : "Next step"}: ${isKo ? ex.actionKo : ex.actionEn}`);
      lines.push(`  - ${isKo ? "기술 원문" : "Raw"}: \`${String(ex.raw).replace(/`/g, "'")}\``);
    }
  }

  if (model.steps.length > 0) {
    lines.push(
      "",
      `### ${isKo ? "단계별 확인 결과" : "Step-by-Step Evidence"}`,
      "",
      isKo
        ? "| # | 항목 | 결과 | 화면 픽셀 검증 | 소요 시간 | 비고 |"
        : "| # | Step | Status | Pixel Check | Duration | Note |",
      "| --- | --- | --- | --- | --- | --- |"
    );
    model.steps.forEach((step, idx) => {
      const icon = step.status === "PASSED" && !step.media.pixelCheck?.isBlank ? "PASS" : "FAIL";
      const pixel = step.media.pixelCheck
        ? (step.media.pixelCheck.isBlank ? `BLANK (${(step.media.pixelCheck.dominantColorRatio * 100).toFixed(0)}%)` : `OK (${step.media.imageWidth}×${step.media.imageHeight})`)
        : (step.media.mediaMissing ? "MISSING" : "-");
      const note = step.error || step.title || step.url || (isKo ? "정상" : "OK");
      lines.push(`| ${idx + 1} | ${step.label} | \`${icon}\` | ${pixel} | ${step.durationMs ?? 0}ms | ${String(note).replace(/\|/g, "\\|")} |`);
    });
  }

  if (model.fingerprint?.gitHead) {
    lines.push("", `> Git HEAD: \`${model.fingerprint.gitHead.slice(0, 12)}\` · Diff SHA-256: \`${String(model.fingerprint.uncommittedDiffSha256 ?? "").slice(0, 12)}\``);
  }
  lines.push("");
  return lines.join("\n");
}

export function renderShareableHtml(model, { defaultLang = "ko", uiHook = null } = {}) {
  const initialLang = defaultLang === "en" ? "en" : "ko";
  const summaryKo = buildMarkdownSummary(model, { lang: "ko" });
  const summaryEn = buildMarkdownSummary(model, { lang: "en" });
  const clientPayload = safeJsonForScript({
    initialLang,
    verdict: model.verdict,
    summaryKo,
    summaryEn,
    name: model.name,
    capturedAt: model.capturedAt,
    freshness: model.freshness,
    fingerprint: model.fingerprint
      ? { gitHead: model.fingerprint.gitHead ?? null, uncommittedDiffSha256: model.fingerprint.uncommittedDiffSha256 ?? null }
      : null,
    artifactSha256: model.artifactSha256 ?? null,
    explanations: model.explanations ?? [],
    uiHook: uiHook ? { endpoint: uiHook.endpoint, token: uiHook.token, runId: uiHook.runId ?? null } : null,
    steps: model.steps.map((s, idx) => ({
      index: idx + 1,
      id: s.id,
      label: s.label,
      status: s.status,
      url: s.url,
      title: s.title,
      error: s.error,
      durationMs: s.durationMs,
      brokenImages: s.brokenImages,
      imageSrc: s.media.imageDataUrl ?? s.media.screenshotPath ?? null,
      imageWidth: s.media.imageWidth,
      imageHeight: s.media.imageHeight,
      pixelCheck: s.media.pixelCheck
        ? {
            isBlank: s.media.pixelCheck.isBlank,
            verdict: s.media.pixelCheck.verdict,
            dominantColorRatio: s.media.pixelCheck.dominantColorRatio,
            luminanceStdDev: s.media.pixelCheck.luminanceStdDev
          }
        : null,
      mediaMissing: s.media.mediaMissing
    })),
    videoPath: model.videoPath
  });

  const consoleItems = (model.console ?? []).slice(0, 30).map((c) =>
    `<li><code>[${escapeHtml(c.type ?? "log")}]</code> ${escapeHtml(c.text ?? "")}</li>`
  ).join("");
  const networkItems = (model.networkFailures ?? []).slice(0, 30).map((n) =>
    `<li><code>${escapeHtml(n.error ?? "FAILED")}</code> ${escapeHtml(n.url ?? "")}</li>`
  ).join("");

  return `<!doctype html>
<html lang="${initialLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <script>
    try {
      var s = localStorage.getItem("proofrun-theme");
      if (s === "dark") document.querySelector('meta[name="color-scheme"]').content = "dark";
    } catch (e) {}
  </script>
  <title>ProofRun · ${escapeHtml(model.name)}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #ffffff;
      --surface: #f7f8fa;
      --track: #f2f4f6;
      --line: #e5e8eb;
      --line-strong: #d1d6db;
      --ink: #191f28;
      --ink-2: #4e5968;
      --ink-3: #8b95a1;
      --accent: #3182f6;
      --accent-hover: #1b64da;
      --pass: #00a86b;
      --warn: #d97706;
      --fail: #e53935;
      --fail-bg: #fff5f5;
      --warn-bg: #fffbeb;
      --shadow-frame: 0 10px 30px rgba(15, 23, 42, .07);
      --shadow-pill: 0 1px 3px rgba(15, 23, 42, .08);
    }
    :root:has(> head > meta[name="color-scheme"][content="dark"]) {
      color-scheme: dark;
      --bg: #111315;
      --surface: #181b1f;
      --track: #22262c;
      --line: #2a2f37;
      --line-strong: #3a414b;
      --ink: #f2f4f7;
      --ink-2: #b4bcc8;
      --ink-3: #7d8694;
      --accent: #4c94ff;
      --accent-hover: #3182f6;
      --pass: #22c58b;
      --warn: #f5b041;
      --fail: #f87171;
      --fail-bg: #2a181a;
      --warn-bg: #262013;
      --shadow-frame: 0 12px 32px rgba(0, 0, 0, .42);
      --shadow-pill: 0 1px 3px rgba(0, 0, 0, .35);
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard", "Segoe UI", system-ui, sans-serif;
      word-break: keep-all;
      overflow-wrap: break-word;
      -webkit-font-smoothing: antialiased;
    }
    .nav-wrap { border-bottom: 1px solid var(--line); background: var(--bg); }
    .nav {
      max-width: 920px; margin: 0 auto; padding: 14px 24px;
      display: flex; justify-content: space-between; align-items: center; gap: 12px;
    }
    .brand-group { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .brand { font-size: 15px; font-weight: 800; letter-spacing: -.03em; color: var(--ink); white-space: nowrap; }
    .crumb-sep { color: var(--line-strong); }
    .crumb-name { font-size: 14px; color: var(--ink-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .nav-actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
    button {
      font: inherit; font-size: 13px; font-weight: 600;
      border: 0; background: transparent; color: var(--ink-2);
      border-radius: 8px; padding: 7px 11px; cursor: pointer;
      transition: background .12s ease, color .12s ease;
    }
    button:hover { background: var(--track); color: var(--ink); }
    button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    button.btn-primary { background: var(--accent); color: #fff; padding: 10px 18px; border-radius: 10px; font-size: 14px; }
    button.btn-primary:hover { background: var(--accent-hover); color: #fff; }
    button.btn-secondary { background: var(--bg); color: var(--ink); border: 1px solid var(--line-strong); padding: 10px 18px; border-radius: 10px; font-size: 14px; }
    button.btn-secondary:hover { background: var(--track); }
    button.btn-secondary[aria-pressed="true"] { border-color: var(--ink); background: var(--ink); color: var(--bg); }
    button.btn-primary[aria-pressed="true"] { box-shadow: inset 0 0 0 2px rgba(255,255,255,.45); }
    .icon-btn { width: 32px; height: 32px; padding: 0; display: inline-flex; align-items: center; justify-content: center; }

    .shell { max-width: 920px; margin: 0 auto; padding: 36px 24px 80px; }
    .status-line { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 700; }
    .status-dot { width: 8px; height: 8px; border-radius: 999px; display: inline-block; }
    .status-line.pass { color: var(--pass); }
    .status-line.pass .status-dot { background: var(--pass); }
    .status-line.warn { color: var(--warn); }
    .status-line.warn .status-dot { background: var(--warn); }
    .status-line.fail { color: var(--fail); }
    .status-line.fail .status-dot { background: var(--fail); }

    h1.headline { margin: 10px 0 8px; font-size: clamp(24px, 3.2vw, 30px); font-weight: 700; letter-spacing: -.025em; line-height: 1.3; }
    .meta-sub { margin: 0; font-size: 14px; color: var(--ink-3); }
    .demo-note {
      margin-top: 16px; padding: 11px 14px; border-radius: 10px;
      background: var(--surface); border: 1px solid var(--line);
      font-size: 13px; color: var(--ink-2);
    }

    .stage-wrap { margin-top: 28px; }
    .stage-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 14px; }
    .segmented {
      display: inline-flex; gap: 2px; padding: 3px;
      background: var(--track); border-radius: 10px;
    }
    .seg-btn {
      padding: 6px 14px; border-radius: 8px; font-size: 13px; font-weight: 600;
      color: var(--ink-2); background: transparent;
      display: inline-flex; align-items: center; gap: 6px;
    }
    .seg-btn[aria-selected="true"] { background: var(--bg); color: var(--ink); box-shadow: var(--shadow-pill); }
    .seg-dot { width: 6px; height: 6px; border-radius: 999px; background: var(--pass); }
    .seg-dot.bad { background: var(--fail); }
    .stage-hint { font-size: 13px; color: var(--ink-3); }

    .stage {
      background: var(--surface); border: 1px solid var(--line);
      border-radius: 18px; padding: 24px;
    }
    .shot-trigger {
      display: block; width: fit-content; max-width: 100%; margin: 0 auto; padding: 0;
      border-radius: 12px; overflow: hidden;
      background: #ffffff; border: 1px solid var(--line); box-shadow: var(--shadow-frame);
      cursor: zoom-in;
    }
    .shot-trigger:hover { background: #ffffff; }
    .shot-trigger img { max-width: 100%; max-height: 540px; width: auto; height: auto; display: block; margin: 0 auto; background: #ffffff; }
    .no-shot { padding: 56px 20px; text-align: center; color: var(--ink-3); font-size: 14px; }
    .stage-foot {
      margin-top: 14px; display: flex; justify-content: space-between; align-items: center;
      gap: 12px; flex-wrap: wrap; font-size: 13px; color: var(--ink-2);
    }
    .stage-foot-url { color: var(--ink-3); overflow-wrap: anywhere; }
    .inline-memo {
      margin-top: 12px; width: 100%; font: inherit; font-size: 13px;
      padding: 9px 12px; border-radius: 10px; border: 1px solid var(--line);
      background: var(--bg); color: var(--ink);
    }
    .step-error-strip {
      margin-top: 12px; padding: 10px 14px; border-radius: 10px;
      background: var(--fail-bg); color: var(--fail); font-size: 13px; font-weight: 500;
    }

    .video-wrap { margin-top: 20px; }
    .video-wrap video { width: 100%; max-height: 440px; border-radius: 14px; background: #000; display: block; border: 1px solid var(--line); }

    .explain-wrap { margin-top: 28px; }
    .explain-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
    .explain-head h2 { margin: 0; font-size: 16px; font-weight: 700; }
    .explain-list { border-top: 1px solid var(--line); }
    .explain-row { padding: 16px 0 16px 14px; border-bottom: 1px solid var(--line); border-left: 3px solid var(--warn); }
    .explain-row.high { border-left-color: var(--fail); }
    .explain-row h3 { margin: 0 0 6px; font-size: 15px; font-weight: 700; color: var(--ink); }
    .explain-row p { margin: 3px 0; font-size: 14px; color: var(--ink-2); }
    .explain-row .act { color: var(--ink); font-weight: 600; margin-top: 6px; }
    .raw-det { margin-top: 8px; }
    .raw-det summary { cursor: pointer; font-size: 12px; color: var(--ink-3); font-weight: 600; }
    .raw-det code {
      display: block; margin-top: 6px; padding: 9px 12px; border-radius: 8px;
      background: var(--surface); border: 1px solid var(--line);
      font: 12px/1.5 ui-monospace, SFMono-Regular, monospace; color: var(--ink-2); overflow-wrap: anywhere;
    }

    .signoff {
      margin-top: 32px; background: var(--surface); border: 1px solid var(--line);
      border-radius: 18px; padding: 22px 24px;
    }
    .signoff-bar { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; }
    .signoff-bar h2 { margin: 0 0 2px; font-size: 17px; font-weight: 700; }
    .signoff-bar p { margin: 0; font-size: 13px; color: var(--ink-2); }
    .signoff-btns { display: flex; gap: 8px; flex-wrap: wrap; }
    .signoff-drawer { margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--line); }
    .drawer-grid { display: grid; grid-template-columns: 200px 1fr; gap: 10px; }
    .field {
      width: 100%; font: inherit; font-size: 14px; padding: 10px 12px;
      border-radius: 10px; border: 1px solid var(--line-strong);
      background: var(--bg); color: var(--ink);
    }
    .drawer-actions { margin-top: 12px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .drawer-preview { margin-top: 10px; }
    .drawer-preview summary { cursor: pointer; font-size: 12px; color: var(--ink-3); }
    .drawer-preview pre {
      margin: 8px 0 0; padding: 12px; border-radius: 10px; background: var(--bg);
      border: 1px solid var(--line); font: 12px/1.5 ui-monospace, SFMono-Regular, monospace;
      color: var(--ink-2); white-space: pre-wrap; overflow-wrap: anywhere;
    }

    details.tech-foot { margin-top: 28px; font-size: 13px; color: var(--ink-3); }
    details.tech-foot > summary { cursor: pointer; font-weight: 600; padding: 8px 0; }
    .kv-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin-top: 10px; }
    .kv { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
    .kv code { display: block; margin-top: 3px; font: 12px ui-monospace, monospace; color: var(--ink-2); overflow-wrap: anywhere; }
    .log-ul { margin: 8px 0 0; padding-left: 18px; max-height: 200px; overflow: auto; }
    footer { margin-top: 44px; font-size: 12px; color: var(--ink-3); }

    dialog.lightbox {
      max-width: min(94vw, 1240px); max-height: 92vh;
      border: 1px solid var(--line); border-radius: 16px; padding: 16px;
      background: var(--bg); color: var(--ink); box-shadow: 0 24px 60px rgba(0,0,0,.22);
    }
    dialog.lightbox:modal { overscroll-behavior: contain; }
    dialog.lightbox::backdrop { background: rgba(15, 23, 42, .56); backdrop-filter: blur(4px); overflow: hidden; overscroll-behavior: contain; }
    .lb-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; }
    .lb-head h1 { font-size: 16px; margin: 0; font-weight: 700; }
    .lb-img { max-width: 100%; max-height: 78vh; display: block; margin: 0 auto; border-radius: 10px; background: #fff; border: 1px solid var(--line); }

    .toast {
      position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);
      background: var(--ink); color: var(--bg); padding: 10px 18px;
      border-radius: 999px; font-size: 13px; font-weight: 600; box-shadow: 0 8px 24px rgba(0,0,0,.18);
    }
    @media (max-width: 680px) {
      .nav { padding: 12px 16px; }
      .shell { padding: 24px 16px 64px; }
      .stage { padding: 14px; }
      .drawer-grid { grid-template-columns: 1fr; }
    }
    @media print { .nav-actions, .signoff, .inline-memo, .toast { display: none !important; } }
  </style>
</head>
<body>
<div class="nav-wrap">
  <header class="nav">
    <div class="brand-group">
      <span class="brand">ProofRun</span>
      <span class="crumb-sep">/</span>
      <span class="crumb-name">${escapeHtml(model.name)}</span>
    </div>
    <div class="nav-actions">
      <button type="button" id="copyBtn" data-i18n="copyBtn">복사</button>
      <button type="button" onclick="window.print()" data-i18n="printBtn">인쇄</button>
      <button type="button" id="langBtn">EN</button>
      <button type="button" id="themeBtn" class="icon-btn" aria-label="테마 전환" title="다크 모드">
        <svg id="themeIcon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
      </button>
    </div>
  </header>
</div>

<main class="shell"${model.verdict.isDemo ? ' data-sample="DEMO_SAMPLE"' : ""}>
  <section aria-label="Verification verdict">
    <div class="status-line ${model.verdict.level.toLowerCase()}" id="statusLine">
      <span class="status-dot" aria-hidden="true"></span>
      <span id="statusText"></span>
    </div>
    <h1 class="headline" id="headline"></h1>
    <p class="meta-sub" id="metaSub"></p>
  </section>

  <section class="stage-wrap" aria-label="Captured screen">
    <div class="stage-top">
      <div class="segmented" role="tablist" id="stepTabs"></div>
    </div>
    <div class="stage">
      <div id="stageMedia"></div>
      <div class="stage-foot">
        <span id="stagePixelMeta"></span>
        <span class="stage-foot-url" id="stageUrl"></span>
      </div>
      <div id="stageError" class="step-error-strip" hidden></div>
      <input type="text" id="stepMemoInput" class="inline-memo" autocomplete="off">
    </div>
    ${model.videoPath ? `<div class="video-wrap"><video controls preload="metadata" src="${escapeHtml(model.videoPath)}"></video></div>` : ""}
  </section>

  <section class="explain-wrap" id="explainSection" hidden>
    <div class="explain-head">
      <h2 data-i18n="explainTitle">문제 요약</h2>
      <button type="button" id="techToggleBtn" data-i18n="techToggleOpen">원문 펼치기</button>
    </div>
    <div class="explain-list" id="explainGrid"></div>
  </section>

  <section class="signoff" id="signoffCard" aria-labelledby="signoffTitle">
    <div class="signoff-bar">
      <h2 id="signoffTitle" data-i18n="signoffTitle">이 화면을 승인할까요?</h2>
      <div class="signoff-btns">
        <button type="button" class="btn-secondary" id="changesBtn" aria-pressed="false" data-i18n="changesBtn">수정 요청</button>
        <button type="button" class="btn-primary" id="approveBtn" aria-pressed="false" data-i18n="approveBtn">승인하기</button>
      </div>
    </div>
    <div id="signoffDrawer" class="signoff-drawer" hidden>
      <div class="drawer-grid">
        <input type="text" id="reviewerInput" class="field" autocomplete="name">
        <input type="text" id="decisionNote" class="field" autocomplete="off">
      </div>
      <div class="drawer-actions">
        <button type="button" id="copyDecisionBtn" class="btn-primary" data-i18n="copyDecisionBtn">문구 복사</button>
        <button type="button" id="downloadDecisionBtn" class="btn-secondary" data-i18n="downloadDecisionBtn">파일 저장</button>
        <span id="saveStateText" style="font-size:13px;color:var(--pass)"></span>
      </div>
      <details class="drawer-preview">
        <summary data-i18n="previewSummary">문구 미리보기</summary>
        <pre id="decisionPreview"></pre>
      </details>
    </div>
  </section>

  <details class="tech-foot">
    <summary data-i18n="techSummary">기술 정보</summary>
    <div class="kv-list">
      <div class="kv"><span data-i18n="freshLabel">최신성</span><code id="freshCode"></code></div>
      <div class="kv"><span>Git HEAD</span><code>${escapeHtml(model.fingerprint?.gitHead ?? "UNBOUND")}</code></div>
      <div class="kv"><span>Working-Tree SHA-256</span><code>${escapeHtml(model.fingerprint?.uncommittedDiffSha256 ?? "UNBOUND")}</code></div>
      <div class="kv"><span>Artifact SHA-256</span><code>${escapeHtml(model.artifactSha256 ?? "N/A")}</code></div>
    </div>
    ${consoleItems ? `<ul class="log-ul">${consoleItems}</ul>` : ""}
    ${networkItems ? `<ul class="log-ul">${networkItems}</ul>` : ""}
  </details>

  <footer>ProofRun</footer>
</main>

<dialog id="lightbox" class="lightbox" closedby="any" aria-labelledby="lbTitle">
  <div class="lb-head">
    <h1 id="lbTitle">Screen</h1>
    <form method="dialog"><button type="submit" autofocus data-i18n="closeBtn">닫기</button></form>
  </div>
  <img id="lbImg" class="lb-img" alt="">
  <p id="lbMeta" class="meta-sub" style="margin-top:10px"></p>
</dialog>

<div id="toast" class="toast" hidden></div>

<script>
const REPORT = ${clientPayload};
const COPY = {
  ko: {
    copyBtn: "복사",
    printBtn: "인쇄",
    noShot: "이미지 없음",
    explainTitle: "문제 요약",
    techToggleOpen: "원문 펼치기",
    techToggleClose: "원문 접기",
    explainAction: "권장 조치",
    explainRaw: "원문 보기",
    signoffTitle: "이 화면을 승인할까요?",
    approveBtn: "승인하기",
    changesBtn: "수정 요청",
    copyDecisionBtn: "문구 복사",
    downloadDecisionBtn: "파일 저장",
    previewSummary: "문구 미리보기",
    reviewerPh: "이름",
    notePh: "한 줄 메모",
    stepMemoPh: "메모 남기기",
    techSummary: "기술 정보",
    freshLabel: "최신성",
    closeBtn: "닫기",
    copied: "복사됨",
    decisionCopied: "복사됨",
    decisionSavedLocal: "저장됨",
    sampleStatus: "샘플",
    statusLabels: { PASS: "확인 완료", WARN: "확인 필요", FAIL: "수정 필요" }
  },
  en: {
    copyBtn: "Copy",
    printBtn: "Print",
    noShot: "No image",
    explainTitle: "Issues",
    techToggleOpen: "Show raw",
    techToggleClose: "Hide raw",
    explainAction: "Next",
    explainRaw: "Raw log",
    signoffTitle: "Approve this screen?",
    approveBtn: "Approve",
    changesBtn: "Request changes",
    copyDecisionBtn: "Copy reply",
    downloadDecisionBtn: "Save file",
    previewSummary: "Preview",
    reviewerPh: "Name",
    notePh: "Note",
    stepMemoPh: "Add a note",
    techSummary: "Technical info",
    freshLabel: "Freshness",
    closeBtn: "Close",
    copied: "Copied",
    decisionCopied: "Copied",
    decisionSavedLocal: "Saved",
    sampleStatus: "Sample",
    statusLabels: { PASS: "Verified", WARN: "Review", FAIL: "Action needed" }
  }
};

let lang = REPORT.initialLang || "ko";
let activeStep = 0;
let techExpanded = false;
let decisionState = null;
const stepMemos = new Map();

const themeMeta = document.querySelector('meta[name="color-scheme"]');
function syncThemeIcon() {
  const isDark = themeMeta.content === "dark";
  document.getElementById("themeIcon").innerHTML = isDark
    ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
    : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
}
document.getElementById("themeBtn").addEventListener("click", () => {
  const next = themeMeta.content === "dark" ? "light" : "dark";
  themeMeta.content = next;
  try { localStorage.setItem("proofrun-theme", next); } catch {}
  syncThemeIcon();
});

function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.hidden = false;
  setTimeout(() => { toast.hidden = true; }, 2200);
}

function renderTabs() {
  const wrap = document.getElementById("stepTabs");
  wrap.innerHTML = "";
  REPORT.steps.forEach((step, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "seg-btn";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(idx === activeStep));
    const dot = document.createElement("span");
    const ok = step.status === "PASSED" && !step.pixelCheck?.isBlank && !step.mediaMissing;
    dot.className = "seg-dot" + (ok ? "" : " bad");
    btn.append(dot, document.createTextNode(step.label));
    btn.addEventListener("click", () => { activeStep = idx; renderTabs(); renderStage(); });
    wrap.appendChild(btn);
  });
}

function renderStage() {
  const step = REPORT.steps[activeStep];
  const media = document.getElementById("stageMedia");
  media.innerHTML = "";
  if (!step) {
    const d = document.createElement("div");
    d.className = "no-shot";
    d.textContent = COPY[lang].noShot;
    media.appendChild(d);
    return;
  }
  if (step.imageSrc) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "shot-trigger";
    const img = document.createElement("img");
    img.src = step.imageSrc;
    img.alt = step.label;
    btn.appendChild(img);
    btn.addEventListener("click", () => openLightbox(step));
    media.appendChild(btn);
  } else {
    const d = document.createElement("div");
    d.className = "no-shot";
    d.textContent = COPY[lang].noShot;
    media.appendChild(d);
  }

  const pixelLabel = step.pixelCheck?.isBlank
    ? (lang === "ko" ? "빈 화면 감지" : "Blank screen")
    : (step.mediaMissing ? (lang === "ko" ? "이미지 누락" : "Missing image") : "");
  document.getElementById("stagePixelMeta").textContent = pixelLabel;
  document.getElementById("stageUrl").textContent = step.url || "";

  const errEl = document.getElementById("stageError");
  if (step.error) {
    errEl.textContent = step.error;
    errEl.hidden = false;
  } else {
    errEl.hidden = true;
  }

  const memoInput = document.getElementById("stepMemoInput");
  memoInput.placeholder = COPY[lang].stepMemoPh;
  memoInput.value = stepMemos.get(step.id) || "";
}

document.getElementById("stepMemoInput").addEventListener("input", (e) => {
  const step = REPORT.steps[activeStep];
  if (!step) return;
  const val = e.target.value.trim();
  if (val) stepMemos.set(step.id, val);
  else stepMemos.delete(step.id);
  updateDecisionPreview();
});

function renderExplanations() {
  const items = REPORT.explanations || [];
  const sec = document.getElementById("explainSection");
  if (!items.length) {
    sec.hidden = true;
    return;
  }
  sec.hidden = false;
  const grid = document.getElementById("explainGrid");
  const t = COPY[lang];
  grid.innerHTML = "";
  for (const item of items) {
    const row = document.createElement("article");
    row.className = "explain-row" + (item.severity === "high" ? " high" : "");
    const h3 = document.createElement("h3");
    h3.textContent = lang === "ko" ? item.titleKo : item.titleEn;
    const p1 = document.createElement("p");
    p1.textContent = (lang === "ko" ? item.meaningKo : item.meaningEn) + " " + (lang === "ko" ? item.impactKo : item.impactEn);
    const p2 = document.createElement("p");
    p2.className = "act";
    p2.textContent = t.explainAction + ": " + (lang === "ko" ? item.actionKo : item.actionEn);
    const det = document.createElement("details");
    det.className = "raw-det";
    if (techExpanded) det.open = true;
    const sum = document.createElement("summary");
    sum.textContent = t.explainRaw;
    const code = document.createElement("code");
    code.textContent = item.raw + (item.url && !String(item.raw).includes(item.url) ? " · " + item.url : "");
    det.append(sum, code);
    row.append(h3, p1, p2, det);
    grid.appendChild(row);
  }
}

function collectDecisionRecord() {
  const reviewer = (document.getElementById("reviewerInput").value || "").trim();
  const note = (document.getElementById("decisionNote").value || "").trim();
  const stepNotes = [];
  for (const step of REPORT.steps) {
    const memo = stepMemos.get(step.id);
    if (memo) stepNotes.push({ stepId: step.id, label: step.label, note: memo });
  }
  return {
    schemaVersion: "0.1",
    kind: "proofrun-human-decision",
    decision: decisionState || "APPROVED",
    reportName: REPORT.name,
    reportVerdict: REPORT.verdict.level,
    reviewer: reviewer || null,
    note: note || null,
    stepNotes,
    artifactSha256: REPORT.artifactSha256,
    gitHead: REPORT.fingerprint?.gitHead ?? null,
    decidedAt: new Date().toISOString()
  };
}

function buildDecisionMessage(rec) {
  const isKo = lang === "ko";
  const label = rec.decision === "APPROVED"
    ? (isKo ? "승인" : "APPROVED")
    : (isKo ? "수정 요청" : "REQUEST CHANGES");
  const lines = [
    "[ProofRun] " + rec.reportName,
    (isKo ? "결정" : "Decision") + ": " + label,
    (isKo ? "판정" : "Verdict") + ": " + rec.reportVerdict + (rec.gitHead ? " · " + rec.gitHead.slice(0, 8) : "")
  ];
  if (rec.reviewer) lines.push((isKo ? "검토자" : "Reviewer") + ": " + rec.reviewer);
  if (rec.note) lines.push((isKo ? "메모" : "Note") + ": " + rec.note);
  if (rec.stepNotes.length) {
    for (const s of rec.stepNotes) lines.push("- " + s.label + ": " + s.note);
  }
  return lines.join("\\n");
}

function updateDecisionPreview() {
  if (!decisionState) return;
  document.getElementById("decisionPreview").textContent = buildDecisionMessage(collectDecisionRecord());
}

function chooseDecision(state) {
  decisionState = state;
  document.getElementById("approveBtn").setAttribute("aria-pressed", String(state === "APPROVED"));
  document.getElementById("changesBtn").setAttribute("aria-pressed", String(state === "REQUEST_CHANGES"));
  document.getElementById("signoffDrawer").hidden = false;
  updateDecisionPreview();
}

async function persistDecisionIfLocalUi(rec) {
  if (!REPORT.uiHook || !REPORT.uiHook.endpoint || !REPORT.uiHook.token) return false;
  try {
    const res = await fetch(REPORT.uiHook.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": REPORT.uiHook.token },
      body: JSON.stringify({ ...rec, runId: REPORT.uiHook.runId })
    });
    if (res.ok) {
      document.getElementById("saveStateText").textContent = COPY[lang].decisionSavedLocal;
      return true;
    }
  } catch {}
  return false;
}

function applyLang() {
  document.documentElement.lang = lang;
  const t = COPY[lang];
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.getAttribute("data-i18n");
    if (t[k]) el.textContent = t[k];
  });
  document.getElementById("statusText").textContent = REPORT.verdict.isDemo
    ? t.sampleStatus
    : (t.statusLabels[REPORT.verdict.level] || REPORT.verdict.level);
  document.getElementById("headline").textContent = lang === "ko" ? REPORT.verdict.headlineKo : REPORT.verdict.headlineEn;
  const errCount = REPORT.verdict.counts.networkFailures + REPORT.verdict.counts.consoleErrors + REPORT.verdict.counts.blankScreens;
  const dt = String(REPORT.capturedAt || "").slice(0, 16).replace("T", " ");
  const metaParts = [dt];
  if (REPORT.freshness.status === "STALE") metaParts.push(lang === "ko" ? "코드 변경됨" : "Code changed");
  if (errCount > 0) metaParts.push(lang === "ko" ? "오류 " + errCount + "건" : errCount + " issues");
  document.getElementById("metaSub").textContent = metaParts.join(" · ");
  const freshCode = document.getElementById("freshCode");
  if (freshCode) freshCode.textContent = REPORT.freshness.status + " — " + (lang === "ko" ? REPORT.freshness.detailKo : REPORT.freshness.detailEn);
  document.getElementById("reviewerInput").placeholder = t.reviewerPh;
  document.getElementById("decisionNote").placeholder = t.notePh;
  document.getElementById("langBtn").textContent = lang === "ko" ? "EN" : "한국어";
  document.getElementById("techToggleBtn").textContent = techExpanded ? t.techToggleClose : t.techToggleOpen;
  renderTabs();
  renderStage();
  renderExplanations();
  updateDecisionPreview();
}

const dialog = document.getElementById("lightbox");
function openLightbox(step) {
  document.getElementById("lbTitle").textContent = step.label;
  const img = document.getElementById("lbImg");
  img.src = step.imageSrc;
  img.alt = step.label;
  document.getElementById("lbMeta").textContent = [step.imageWidth ? step.imageWidth + " × " + step.imageHeight : "", step.url || ""].filter(Boolean).join(" · ");
  dialog.showModal();
}

if (!("closedBy" in HTMLDialogElement.prototype)) {
  let pressedOutside = false;
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  dialog.addEventListener("pointerdown", (e) => { pressedOutside = outside(e); });
  dialog.addEventListener("pointerup", (e) => { if (pressedOutside && outside(e)) dialog.close(); });
}

document.getElementById("langBtn").addEventListener("click", () => { lang = lang === "ko" ? "en" : "ko"; applyLang(); });
document.getElementById("techToggleBtn").addEventListener("click", () => {
  techExpanded = !techExpanded;
  document.querySelectorAll("details.raw-det").forEach((d) => { d.open = techExpanded; });
  document.getElementById("techToggleBtn").textContent = techExpanded ? COPY[lang].techToggleClose : COPY[lang].techToggleOpen;
});
document.getElementById("copyBtn").addEventListener("click", async () => {
  const md = lang === "ko" ? REPORT.summaryKo : REPORT.summaryEn;
  try { await navigator.clipboard.writeText(md); } catch {}
  showToast(COPY[lang].copied);
});
document.getElementById("approveBtn").addEventListener("click", () => chooseDecision("APPROVED"));
document.getElementById("changesBtn").addEventListener("click", () => chooseDecision("REQUEST_CHANGES"));
document.getElementById("reviewerInput").addEventListener("input", updateDecisionPreview);
document.getElementById("decisionNote").addEventListener("input", updateDecisionPreview);
document.getElementById("copyDecisionBtn").addEventListener("click", async () => {
  const rec = collectDecisionRecord();
  try { await navigator.clipboard.writeText(buildDecisionMessage(rec)); } catch {}
  await persistDecisionIfLocalUi(rec);
  showToast(COPY[lang].decisionCopied);
});
document.getElementById("downloadDecisionBtn").addEventListener("click", async () => {
  const rec = collectDecisionRecord();
  await persistDecisionIfLocalUi(rec);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(rec, null, 2) + "\\n"], { type: "application/json" }));
  a.download = "proofrun-decision.json";
  a.click();
});

syncThemeIcon();
applyLang();
</script>
</body>
</html>
`;
}

export async function generateShareableReport(inputPath, { outDir, repo, lang = "ko", embedImages = true, uiHook = null, writeFiles = true } = {}) {
  const absRepo = repo ? resolve(repo) : null;
  const absInput = absRepo ? resolve(absRepo, String(inputPath)) : resolve(inputPath);
  const baseDir = dirname(absInput);
  const targetOut = outDir ? (absRepo ? resolve(absRepo, String(outDir)) : resolve(outDir)) : baseDir;
  const evidence = JSON.parse(await readFile(absInput, "utf8"));

  const rawSteps = Array.isArray(evidence.steps) ? evidence.steps : [];
  const steps = [];
  if (evidence.kind === "proofrun-ship-check" && rawSteps.length === 0 && Array.isArray(evidence.pillars)) {
    for (let i = 0; i < evidence.pillars.length; i += 1) {
      const p = evidence.pillars[i];
      const status = String(p?.status ?? "").toUpperCase();
      const label = lang === "en" ? (p.labelEn || p.id || `Pillar ${i + 1}`) : (p.labelKo || p.id || `필러 ${i + 1}`);
      const detail = lang === "en" ? (p.detailEn || p.detailKo || null) : (p.detailKo || p.detailEn || null);
      steps.push({
        id: p.id ?? `pillar-${i + 1}`,
        label,
        status: status === "FAIL" ? "FAILED" : "PASSED",
        url: evidence.targetUrl ?? null,
        title: p.labelEn || p.id || null,
        error: status === "FAIL" ? detail : null,
        durationMs: 0,
        brokenImages: 0,
        keyboardTrapCount: 0,
        keyboardTraps: [],
        leakedSecretCount: 0,
        leakedSecrets: [],
        insecureFormCount: 0,
        insecureForms: [],
        media: { hasScreenshot: false, mediaMissing: false, pixelCheck: null }
      });
    }
  }
  for (let i = 0; i < rawSteps.length; i += 1) {
    const s = rawSteps[i];
    const media = await inspectStepMedia(s, baseDir, { embedImages });
    steps.push({
      id: s.id ?? `step-${i + 1}`,
      label: s.label ?? s.title ?? s.id ?? `Step ${i + 1}`,
      status: s.status ?? "PASSED",
      url: s.url ?? null,
      title: s.title ?? null,
      error: s.error ?? null,
      durationMs: s.durationMs ?? 0,
      brokenImages: Number(s.brokenImages ?? 0),
      keyboardTrapCount: Number(s.keyboardTrapCount ?? s.domAudit?.keyboardTrapCount ?? 0),
      keyboardTraps: Array.isArray(s.keyboardTraps)
        ? s.keyboardTraps
        : (Array.isArray(s.domAudit?.keyboardTraps) ? s.domAudit.keyboardTraps : []),
      leakedSecretCount: Number(s.leakedSecretCount ?? s.domAudit?.leakedSecretCount ?? 0),
      leakedSecrets: Array.isArray(s.leakedSecrets)
        ? s.leakedSecrets
        : (Array.isArray(s.domAudit?.leakedSecrets) ? s.domAudit.leakedSecrets : []),
      insecureFormCount: Number(s.insecureFormCount ?? s.domAudit?.insecureFormCount ?? 0),
      insecureForms: Array.isArray(s.insecureForms)
        ? s.insecureForms
        : (Array.isArray(s.domAudit?.insecureForms) ? s.domAudit.insecureForms : []),
      media
    });
  }

  const freshness = await checkFreshness(evidence, repo);
  const verdict = computeOverallVerdict({ evidence, steps, freshness });
  const consoleEvents = Array.isArray(evidence.console) ? evidence.console : [];
  const networkFailures = Array.isArray(evidence.networkFailures) ? evidence.networkFailures : [];
  const explanations = explainEvidenceModel({
    kind: evidence.kind ?? null,
    pillars: evidence.pillars ?? null,
    targetUrl: evidence.targetUrl ?? null,
    shipDecision: evidence.shipDecision ?? null,
    steps,
    consoleEvents,
    networkFailures,
    freshness
  });

  let videoPath = null;
  const rawVideo = evidence?.runtime?.video ?? evidence?.visualEvidence?.video ?? null;
  if (rawVideo) {
    const resolvedVideo = await resolveSafeLocalFile(rawVideo, baseDir);
    if (resolvedVideo) {
      videoPath = relative(targetOut, resolvedVideo.absPath).replaceAll("\\", "/");
    }
  }

  const model = {
    name: evidence.name ?? basename(absInput, ".json"),
    kind: evidence.kind ?? "proofrun-evidence",
    capturedAt: evidence?.fingerprint?.capturedAt ?? new Date().toISOString(),
    fingerprint: evidence.fingerprint ?? null,
    artifactSha256: evidence.artifactSha256 ?? null,
    freshness,
    verdict,
    explanations,
    steps,
    console: consoleEvents,
    networkFailures,
    videoPath
  };

  const htmlPath = join(targetOut, "report.html");
  const summaryPath = join(targetOut, "summary.md");
  const htmlContent = writeFiles ? renderShareableHtml(model, { defaultLang: lang, uiHook }) : null;
  const summaryContent = buildMarkdownSummary(model, { lang });
  if (writeFiles) {
    await mkdir(targetOut, { recursive: true });
    await writeFile(htmlPath, htmlContent, "utf8");
    await writeFile(summaryPath, summaryContent, "utf8");
  }

  return {
    verdict: verdict.level,
    htmlPath,
    summaryPath,
    freshness,
    counts: verdict.counts,
    explanations,
    summary: summaryContent,
    model
  };
}
