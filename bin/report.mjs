import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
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
    return { status: "UNBOUND", detailKo: "Git 저장소와 연결되지 않은 단일 실행 증거", detailEn: "Standalone capture (not bound to a Git repository)" };
  }
  const targetRepo = repoDir ? resolve(repoDir) : fp.repo;
  if (!targetRepo) {
    return { status: "UNBOUND", detailKo: "저장소 경로 없음", detailEn: "Repository path unavailable" };
  }
  try {
    const ignorePrefix = typeof fp.ignorePrefix === "string" && fp.ignorePrefix ? fp.ignorePrefix : ".proofrun/";
    const current = await computeFingerprint(targetRepo, { ignorePrefix });
    if (!current.gitHead) {
      return { status: "UNBOUND", detailKo: "현재 위치가 Git 저장소가 아님", detailEn: "Target directory is not a Git repository" };
    }
    const fresh = current.gitHead === fp.gitHead && current.uncommittedDiffSha256 === fp.uncommittedDiffSha256;
    return fresh
      ? { status: "FRESH", detailKo: "현재 코드와 100% 일치 (최신 검증)", detailEn: "Matches current code (fresh verification)" }
      : { status: "STALE", detailKo: "검증 이후 코드가 변경됨 — 재검증 필요", detailEn: "Code changed since capture — re-verify required" };
  } catch {
    return { status: "UNBOUND", detailKo: "Git 상태 확인 생략", detailEn: "Git freshness check skipped" };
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

  const reasonsKo = [];
  const reasonsEn = [];

  if (evidence?.status && evidence.status !== "PASSED") {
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
    reasonsKo.push("모든 화면과 검증 항목이 정상 통과했습니다. 바로 공유·승인할 수 있습니다.");
    reasonsEn.push("All screens and checks passed. Ready to share or approve.");
  }

  return {
    level,
    isDemo,
    counts: {
      totalSteps: steps.length,
      passedSteps: steps.length - failedSteps.length,
      failedSteps: failedSteps.length,
      screenshots: steps.filter((s) => Boolean(s.media.imageDataUrl || s.media.screenshotPath)).length,
      blankScreens: blankScreens.length,
      brokenImages,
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
      const icon = step.status === "PASSED" && !step.media.pixelCheck?.isBlank ? "✅" : "❌";
      const pixel = step.media.pixelCheck
        ? (step.media.pixelCheck.isBlank ? `⚠️ BLANK (${(step.media.pixelCheck.dominantColorRatio * 100).toFixed(0)}%)` : `OK (${step.media.imageWidth}×${step.media.imageHeight})`)
        : (step.media.mediaMissing ? "⚠️ MISSING" : "-");
      const note = step.error || step.title || step.url || (isKo ? "정상" : "OK");
      lines.push(`| ${idx + 1} | ${step.label} | ${icon} \`${step.status}\` | ${pixel} | ${step.durationMs ?? 0}ms | ${String(note).replace(/\|/g, "\\|")} |`);
    });
  }

  if (model.fingerprint?.gitHead) {
    lines.push("", `> Git HEAD: \`${model.fingerprint.gitHead.slice(0, 12)}\` · Diff SHA-256: \`${String(model.fingerprint.uncommittedDiffSha256 ?? "").slice(0, 12)}\``);
  }
  lines.push("");
  return lines.join("\n");
}

export function renderShareableHtml(model, { defaultLang = "ko" } = {}) {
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

  const verdictClass = model.verdict.level.toLowerCase();
  const cardsHtml = model.steps.map((step, idx) => {
    const imgSrc = step.media.imageDataUrl ?? step.media.screenshotPath;
    const isBlank = Boolean(step.media.pixelCheck?.isBlank);
    const stepOk = step.status === "PASSED" && !isBlank && !step.media.mediaMissing;
    const pillClass = stepOk ? "ok" : "bad";
    const pixelMeta = step.media.pixelCheck
      ? `${step.media.imageWidth}×${step.media.imageHeight} · ${isBlank ? "BLANK" : "REAL UI"}`
      : (step.media.mediaMissing ? "MISSING FILE" : "NO SCREENSHOT");

    return `<article class="card">
      <div class="card-head">
        <div>
          <span class="step-num">#${idx + 1}</span>
          <h3>${escapeHtml(step.label)}</h3>
        </div>
        <span class="pill ${pillClass}">${stepOk ? "PASS" : "CHECK"}</span>
      </div>
      ${imgSrc
        ? `<button type="button" class="shot-btn" data-zoom-index="${idx}" aria-label="${escapeHtml(step.label)} 확대 보기">
            <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(step.label)}" loading="lazy">
            <span class="zoom-hint" data-i18n="zoomHint">클릭해서 크게 보기</span>
          </button>`
        : `<div class="no-shot" data-i18n="noShot">캡처된 이미지가 없는 명령 실행 단계입니다.</div>`}
      <div class="card-meta">
        <span>${escapeHtml(pixelMeta)}</span>
        <span>${Number(step.durationMs ?? 0)}ms</span>
      </div>
      ${step.url ? `<p class="card-url">${escapeHtml(step.url)}</p>` : ""}
      ${step.error ? `<p class="card-err">${escapeHtml(step.error)}</p>` : ""}
    </article>`;
  }).join("\n");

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
  <meta name="color-scheme" content="light dark">
  <title>ProofRun · ${escapeHtml(model.name)}</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg-light: #f6f8fb; --bg-dark: #09111f;
      --panel-light: #ffffff; --panel-dark: #101d32;
      --sub-light: #f0f4fa; --sub-dark: #0c1729;
      --line-light: #d7e0ec; --line-dark: #223854;
      --text-light: #102038; --text-dark: #ebf3ff;
      --muted-light: #51657f; --muted-dark: #93a9c5;
      --accent-light: #0f62fe; --accent-dark: #6cb6ff;
      --pass-bg-light: #e6f7ef; --pass-bg-dark: #0f362b;
      --pass-fg-light: #0d6847; --pass-fg-dark: #7de5b6;
      --warn-bg-light: #fff6e0; --warn-bg-dark: #382a10;
      --warn-fg-light: #8f5b00; --warn-fg-dark: #ffd479;
      --fail-bg-light: #fdecec; --fail-bg-dark: #3e191b;
      --fail-fg-light: #b42318; --fail-fg-dark: #ff9c94;

      --bg: var(--bg-light); --panel: var(--panel-light); --sub: var(--sub-light);
      --line: var(--line-light); --text: var(--text-light); --muted: var(--muted-light);
      --accent: var(--accent-light);
      --pass-bg: var(--pass-bg-light); --pass-fg: var(--pass-fg-light);
      --warn-bg: var(--warn-bg-light); --warn-fg: var(--warn-fg-light);
      --fail-bg: var(--fail-bg-light); --fail-fg: var(--fail-fg-light);
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: var(--bg-dark); --panel: var(--panel-dark); --sub: var(--sub-dark);
        --line: var(--line-dark); --text: var(--text-dark); --muted: var(--muted-dark);
        --accent: var(--accent-dark);
        --pass-bg: var(--pass-bg-dark); --pass-fg: var(--pass-fg-dark);
        --warn-bg: var(--warn-bg-dark); --warn-fg: var(--warn-fg-dark);
        --fail-bg: var(--fail-bg-dark); --fail-fg: var(--fail-fg-dark);
      }
    }
    @supports (color: light-dark(white, black)) {
      :root {
        --bg: light-dark(var(--bg-light), var(--bg-dark));
        --panel: light-dark(var(--panel-light), var(--panel-dark));
        --sub: light-dark(var(--sub-light), var(--sub-dark));
        --line: light-dark(var(--line-light), var(--line-dark));
        --text: light-dark(var(--text-light), var(--text-dark));
        --muted: light-dark(var(--muted-light), var(--muted-dark));
        --accent: light-dark(var(--accent-light), var(--accent-dark));
        --pass-bg: light-dark(var(--pass-bg-light), var(--pass-bg-dark));
        --pass-fg: light-dark(var(--pass-fg-light), var(--pass-fg-dark));
        --warn-bg: light-dark(var(--warn-bg-light), var(--warn-bg-dark));
        --warn-fg: light-dark(var(--warn-fg-light), var(--warn-fg-dark));
        --fail-bg: light-dark(var(--fail-bg-light), var(--fail-bg-dark));
        --fail-fg: light-dark(var(--fail-fg-light), var(--fail-fg-dark));
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
    .shell { max-width: 1180px; margin: 0 auto; padding: 28px 20px 64px; }
    .topbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 18px; }
    .brand { font-size: 13px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; color: var(--accent); }
    .controls { display: flex; gap: 8px; flex-wrap: wrap; }
    button { font: inherit; font-weight: 600; border: 1px solid var(--line); background: var(--panel); color: var(--text); border-radius: 10px; padding: 8px 14px; cursor: pointer; }
    button:hover { border-color: var(--accent); }
    button.primary { background: var(--accent); color: #fff; border-color: transparent; }
    button:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    .hero { border-radius: 20px; padding: 24px; border: 1px solid var(--line); background: var(--panel); box-shadow: 0 10px 30px rgba(0,0,0,.06); }
    .hero.pass { border-top: 6px solid var(--pass-fg); }
    .hero.warn { border-top: 6px solid var(--warn-fg); }
    .hero.fail { border-top: 6px solid var(--fail-fg); }
    .verdict-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
    .verdict-badge { display: inline-flex; align-items: center; gap: 8px; padding: 8px 16px; border-radius: 999px; font-weight: 800; font-size: 14px; }
    .verdict-badge.pass { background: var(--pass-bg); color: var(--pass-fg); }
    .verdict-badge.warn { background: var(--warn-bg); color: var(--warn-fg); }
    .verdict-badge.fail { background: var(--fail-bg); color: var(--fail-fg); }
    h1 { margin: 10px 0 6px; font-size: clamp(22px, 3vw, 32px); line-height: 1.2; }
    .muted { color: var(--muted); margin: 0; }
    .reasons { margin: 16px 0 0; padding-left: 20px; }
    .reasons li { margin: 4px 0; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-top: 18px; }
    .stat { background: var(--sub); border: 1px solid var(--line); border-radius: 14px; padding: 14px; }
    .stat strong { display: block; font-size: 24px; line-height: 1.1; }
    .stat span { font-size: 12px; color: var(--muted); }
    .demo-banner { margin-top: 14px; padding: 12px 14px; border-radius: 12px; background: var(--warn-bg); color: var(--warn-fg); font-weight: 600; font-size: 14px; }
    .section-head { display: flex; justify-content: space-between; align-items: baseline; margin: 28px 0 12px; gap: 12px; flex-wrap: wrap; }
    .section-head h2 { margin: 0; font-size: 20px; }
    .gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr)); gap: 16px; }
    .card { background: var(--panel); border: 1px solid var(--line); border-radius: 16px; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
    .card-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
    .card-head h3 { margin: 2px 0 0; font-size: 16px; }
    .step-num { font-size: 11px; font-weight: 800; color: var(--muted); text-transform: uppercase; letter-spacing: .08em; }
    .pill { font-size: 11px; font-weight: 800; padding: 4px 10px; border-radius: 999px; }
    .pill.ok { background: var(--pass-bg); color: var(--pass-fg); }
    .pill.bad { background: var(--fail-bg); color: var(--fail-fg); }
    .shot-btn { position: relative; padding: 0; border-radius: 12px; overflow: hidden; background: var(--sub); border: 1px solid var(--line); width: 100%; display: block; }
    .shot-btn img { width: 100%; aspect-ratio: 16 / 10; object-fit: contain; display: block; background: #fff; }
    .zoom-hint { position: absolute; right: 10px; bottom: 10px; background: rgba(9, 17, 31, .82); color: #fff; font-size: 12px; padding: 4px 10px; border-radius: 999px; }
    .no-shot { padding: 28px 16px; text-align: center; border-radius: 12px; background: var(--sub); color: var(--muted); font-size: 13px; }
    .card-meta { display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); }
    .card-url { margin: 0; font-size: 12px; color: var(--muted); overflow-wrap: anywhere; }
    .card-err { margin: 0; padding: 8px 10px; border-radius: 10px; background: var(--fail-bg); color: var(--fail-fg); font-size: 13px; }
    .video-box { background: var(--panel); border: 1px solid var(--line); border-radius: 16px; padding: 16px; margin-top: 16px; }
    .video-box video { width: 100%; max-height: 480px; border-radius: 12px; background: #000; display: block; }
    details.tech { margin-top: 24px; background: var(--panel); border: 1px solid var(--line); border-radius: 16px; padding: 14px 18px; }
    details.tech summary { cursor: pointer; font-weight: 700; }
    .kv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin-top: 12px; }
    .kv { background: var(--sub); border-radius: 10px; padding: 10px 12px; font-size: 13px; }
    .kv code { display: block; margin-top: 4px; font: 12px ui-monospace, SFMono-Regular, monospace; overflow-wrap: anywhere; }
    .log-list { margin: 8px 0 0; padding-left: 18px; font-size: 13px; max-height: 220px; overflow: auto; }
    .toast { position: fixed; bottom: 20px; right: 20px; background: var(--text); color: var(--bg); padding: 10px 16px; border-radius: 12px; font-weight: 600; font-size: 13px; }
    dialog.lightbox { max-width: min(94vw, 1280px); max-height: 92vh; border: 1px solid var(--line); border-radius: 16px; padding: 16px; background: var(--panel); color: var(--text); }
    dialog.lightbox:modal { overscroll-behavior: contain; }
    dialog.lightbox::backdrop { background: rgba(0, 0, 0, .72); backdrop-filter: blur(3px); overflow: hidden; overscroll-behavior: contain; }
    .lb-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; }
    .lb-head h1 { font-size: 18px; margin: 0; }
    .lb-img { max-width: 100%; max-height: 76vh; display: block; margin: 0 auto; border-radius: 10px; background: #fff; }
    footer { margin-top: 32px; font-size: 12px; color: var(--muted); text-align: center; }
    @media print { .controls, .zoom-hint, .toast { display: none !important; } body { background: #fff; color: #000; } }
  </style>
</head>
<body>
<main class="shell">
  <div class="topbar">
    <div class="brand">ProofRun · Visual Proof Report</div>
    <div class="controls">
      <button type="button" id="langBtn">EN / 한국어</button>
      <button type="button" id="copyBtn" class="primary" data-i18n="copyBtn">Slack · PR 요약 복사</button>
      <button type="button" onclick="window.print()" data-i18n="printBtn">PDF 저장 / 인쇄</button>
    </div>
  </div>

  <section class="hero ${verdictClass}">
    <div class="verdict-row">
      <div>
        <span class="verdict-badge ${verdictClass}" id="verdictBadge"></span>
        <h1>${escapeHtml(model.name)}</h1>
        <p class="muted" id="subMeta"></p>
      </div>
    </div>
    ${model.verdict.isDemo ? `<div class="demo-banner" id="demoBanner"></div>` : ""}
    <ul class="reasons" id="reasonsList"></ul>
    <div class="stats">
      <div class="stat"><strong>${model.verdict.counts.passedSteps} / ${model.verdict.counts.totalSteps}</strong><span data-i18n="statSteps">통과한 단계</span></div>
      <div class="stat"><strong>${model.verdict.counts.screenshots}</strong><span data-i18n="statScreens">실제 화면 캡처</span></div>
      <div class="stat"><strong>${model.verdict.counts.blankScreens}</strong><span data-i18n="statBlank">빈 화면(흰 화면)</span></div>
      <div class="stat"><strong>${model.verdict.counts.networkFailures}</strong><span data-i18n="statNet">네트워크 실패</span></div>
      <div class="stat"><strong>${model.verdict.counts.consoleErrors}</strong><span data-i18n="statConsole">콘솔 오류</span></div>
    </div>
  </section>

  <div class="section-head">
    <h2 data-i18n="galleryTitle">실제 화면 증거</h2>
    <span class="muted" data-i18n="gallerySub">말로만 "잘 됩니다"가 아니라 실제 캡처와 픽셀 검사 결과로 확인합니다.</span>
  </div>
  <section class="gallery">${cardsHtml}</section>

  ${model.videoPath ? `<section class="video-box"><h2 style="margin:0 0 10px;font-size:18px" data-i18n="videoTitle">실행 녹화 영상</h2><video controls preload="metadata" src="${escapeHtml(model.videoPath)}"></video></section>` : ""}

  <details class="tech">
    <summary data-i18n="techSummary">개발자용 기술 상세 보기 (Git 지문 · 콘솔 · 네트워크 로그)</summary>
    <div class="kv-grid">
      <div class="kv"><span data-i18n="freshLabel">최신성 상태</span><code id="freshCode"></code></div>
      <div class="kv"><span>Git HEAD</span><code>${escapeHtml(model.fingerprint?.gitHead ?? "UNBOUND")}</code></div>
      <div class="kv"><span>Working-Tree SHA-256</span><code>${escapeHtml(model.fingerprint?.uncommittedDiffSha256 ?? "UNBOUND")}</code></div>
      <div class="kv"><span>Artifact SHA-256</span><code>${escapeHtml(model.artifactSha256 ?? "N/A")}</code></div>
    </div>
    ${consoleItems ? `<h3 style="margin:16px 0 4px;font-size:14px">Console (${model.console.length})</h3><ul class="log-list">${consoleItems}</ul>` : ""}
    ${networkItems ? `<h3 style="margin:16px 0 4px;font-size:14px">Network Failures (${model.networkFailures.length})</h3><ul class="log-list">${networkItems}</ul>` : ""}
  </details>

  <footer>ProofRun · Self-contained visual proof (single-file HTML)</footer>
</main>

<dialog id="lightbox" class="lightbox" closedby="any" aria-labelledby="lbTitle">
  <div class="lb-head">
    <h1 id="lbTitle">Screenshot</h1>
    <form method="dialog"><button type="submit" autofocus data-i18n="closeBtn">닫기</button></form>
  </div>
  <img id="lbImg" class="lb-img" alt="">
  <p id="lbMeta" class="muted" style="margin-top:10px"></p>
</dialog>

<div id="toast" class="toast" hidden></div>

<script>
const REPORT = ${clientPayload};
const COPY = {
  ko: {
    copyBtn: "Slack · PR 요약 복사",
    printBtn: "PDF 저장 / 인쇄",
    statSteps: "통과한 단계",
    statScreens: "실제 화면 캡처",
    statBlank: "빈 화면(흰 화면)",
    statNet: "네트워크 실패",
    statConsole: "콘솔 오류",
    galleryTitle: "실제 화면 증거",
    gallerySub: "말로만 '잘 됩니다'가 아니라 실제 캡처와 픽셀 검사 결과로 확인합니다.",
    zoomHint: "클릭해서 크게 보기",
    noShot: "캡처된 이미지가 없는 명령 실행 단계입니다.",
    videoTitle: "실행 녹화 영상",
    techSummary: "개발자용 기술 상세 보기 (Git 지문 · 콘솔 · 네트워크 로그)",
    freshLabel: "최신성 상태",
    closeBtn: "닫기",
    copied: "요약 마크다운을 클립보드에 복사했습니다.",
    demoBanner: "체험용 샘플 보고서(DEMO_SAMPLE) — ProofRun은 샘플 이미지를 실제 운영 검증 증거로 위장하지 않습니다.",
    badges: { PASS: "🟢 통과 · 바로 공유 가능", WARN: "🟡 주의 · 확인 후 공유", FAIL: "🔴 차단 · 수정 필요" }
  },
  en: {
    copyBtn: "Copy Slack / PR Summary",
    printBtn: "Save PDF / Print",
    statSteps: "Steps Passed",
    statScreens: "Captured Screens",
    statBlank: "Blank Screens",
    statNet: "Network Failures",
    statConsole: "Console Errors",
    galleryTitle: "Visual Screen Evidence",
    gallerySub: "Real screenshots and pure-Node pixel checks — never just 'trust me, it works'.",
    zoomHint: "Click to zoom",
    noShot: "Command verification step (no screenshot attached).",
    videoTitle: "Recorded Session Video",
    techSummary: "Technical Provenance (Git fingerprint, console & network logs)",
    freshLabel: "Freshness",
    closeBtn: "Close",
    copied: "Copied Markdown summary to clipboard.",
    demoBanner: "DEMO_SAMPLE — Interactive showcase only; ProofRun never presents sample output as live production proof.",
    badges: { PASS: "🟢 PASS · Ready to Share", WARN: "🟡 WARN · Needs Review", FAIL: "🔴 FAIL · Action Required" }
  }
};

let lang = REPORT.initialLang || "ko";
function applyLang() {
  document.documentElement.lang = lang;
  const t = COPY[lang];
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    if (t[key]) el.textContent = t[key];
  });
  document.getElementById("verdictBadge").textContent = t.badges[REPORT.verdict.level] || REPORT.verdict.level;
  document.getElementById("subMeta").textContent =
    (lang === "ko" ? "검증 시각: " : "Captured: ") + REPORT.capturedAt + " · " +
    (lang === "ko" ? REPORT.freshness.detailKo : REPORT.freshness.detailEn);
  const freshCode = document.getElementById("freshCode");
  if (freshCode) freshCode.textContent = REPORT.freshness.status + " — " + (lang === "ko" ? REPORT.freshness.detailKo : REPORT.freshness.detailEn);
  const demoBanner = document.getElementById("demoBanner");
  if (demoBanner) demoBanner.textContent = t.demoBanner;
  const reasons = lang === "ko" ? REPORT.verdict.reasonsKo : REPORT.verdict.reasonsEn;
  const ul = document.getElementById("reasonsList");
  ul.innerHTML = "";
  for (const r of reasons) {
    const li = document.createElement("li");
    li.textContent = r;
    ul.appendChild(li);
  }
  document.getElementById("langBtn").textContent = lang === "ko" ? "Switch to English" : "한국어로 보기";
}

document.getElementById("langBtn").addEventListener("click", () => {
  lang = lang === "ko" ? "en" : "ko";
  applyLang();
});

document.getElementById("copyBtn").addEventListener("click", async () => {
  const md = lang === "ko" ? REPORT.summaryKo : REPORT.summaryEn;
  try {
    await navigator.clipboard.writeText(md);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = md;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  const toast = document.getElementById("toast");
  toast.textContent = COPY[lang].copied;
  toast.hidden = false;
  setTimeout(() => { toast.hidden = true; }, 2200);
});

const dialog = document.getElementById("lightbox");
const lbTitle = document.getElementById("lbTitle");
const lbImg = document.getElementById("lbImg");
const lbMeta = document.getElementById("lbMeta");

document.querySelectorAll("[data-zoom-index]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const step = REPORT.steps[Number(btn.getAttribute("data-zoom-index"))];
    if (!step || !step.imageSrc) return;
    lbTitle.textContent = "#" + step.index + " " + step.label;
    lbImg.src = step.imageSrc;
    lbImg.alt = step.label;
    lbMeta.textContent = [
      step.status,
      step.imageWidth ? step.imageWidth + "x" + step.imageHeight : "",
      step.pixelCheck ? (step.pixelCheck.isBlank ? "BLANK SCREEN DETECTED" : "Pixel check OK") : "",
      step.url || ""
    ].filter(Boolean).join(" · ");
    dialog.showModal();
  });
});

if (!("closedBy" in HTMLDialogElement.prototype)) {
  let pressedOutside = false;
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  dialog.addEventListener("pointerdown", (e) => { pressedOutside = outside(e); });
  dialog.addEventListener("pointerup", (e) => { if (pressedOutside && outside(e)) dialog.close(); });
}

applyLang();
</script>
</body>
</html>
`;
}

export async function generateShareableReport(inputPath, { outDir, repo, lang = "ko", embedImages = true } = {}) {
  const absInput = resolve(inputPath);
  const baseDir = dirname(absInput);
  const targetOut = resolve(outDir ?? baseDir);
  const evidence = JSON.parse(await readFile(absInput, "utf8"));

  const rawSteps = Array.isArray(evidence.steps) ? evidence.steps : [];
  const steps = [];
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
      media
    });
  }

  const freshness = await checkFreshness(evidence, repo);
  const verdict = computeOverallVerdict({ evidence, steps, freshness });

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
    steps,
    console: Array.isArray(evidence.console) ? evidence.console : [],
    networkFailures: Array.isArray(evidence.networkFailures) ? evidence.networkFailures : [],
    videoPath
  };

  await mkdir(targetOut, { recursive: true });
  const htmlPath = join(targetOut, "report.html");
  const summaryPath = join(targetOut, "summary.md");
  const htmlContent = renderShareableHtml(model, { defaultLang: lang });
  const summaryContent = buildMarkdownSummary(model, { lang });
  await writeFile(htmlPath, htmlContent, "utf8");
  await writeFile(summaryPath, summaryContent, "utf8");

  return {
    verdict: verdict.level,
    htmlPath,
    summaryPath,
    freshness,
    counts: verdict.counts,
    summary: summaryContent,
    model
  };
}
