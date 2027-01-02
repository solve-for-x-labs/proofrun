/**
 * Deterministic 1-click AI Fix Prompt compiler for ProofRun visual verification bundles.
 * Turns pixel diff telemetry, spatial bounds, DOM geometry audits, and runtime errors
 * into copy-pasteable prompts tailored for Lovable, v0, Cursor, Claude Code, or any AI tool.
 * Zero external dependencies, zero network/LLM calls.
 */

import { buildSlopFixInstructions } from "./slop-audit.mjs";

const VALID_TOOLS = new Map([
  ["universal", { id: "universal", labelKo: "AI 코딩 도구", labelEn: "AI Coding Assistant" }],
  ["cursor", { id: "cursor", labelKo: "Cursor", labelEn: "Cursor" }],
  ["lovable", { id: "lovable", labelKo: "Lovable", labelEn: "Lovable" }],
  ["v0", { id: "v0", labelKo: "v0", labelEn: "v0" }],
  ["claude-code", { id: "claude-code", labelKo: "Claude Code", labelEn: "Claude Code" }]
]);

export function normalizeTargetTool(value) {
  if (value === null || value === undefined || value === "") return "universal";
  const normalized = String(value).trim().toLowerCase();
  if (!VALID_TOOLS.has(normalized)) {
    throw new Error(
      `Invalid target tool "${String(value)}". Expected one of: ${[...VALID_TOOLS.keys()].join(", ")}.`
    );
  }
  return normalized;
}

function formatRegionLine(surface, isKo) {
  const bounds = surface?.diffBounds;
  if (!bounds) return null;
  const box = `${bounds.x},${bounds.y} ${bounds.width}×${bounds.height}`;
  const summary = surface?.regionSummary;
  if (!summary) return box;
  const labels = isKo
    ? [["top", "상단"], ["middle", "중단"], ["bottom", "하단"]]
    : [["top", "top"], ["middle", "middle"], ["bottom", "bottom"]];
  const parts = [];
  for (const [key, label] of labels) {
    const pct = Math.round(Number(summary[key] ?? 0) * 100);
    if (pct > 0) parts.push(`${label} ${pct}%`);
  }
  return parts.length > 0 ? `${box} (${parts.join(", ")})` : box;
}

function formatSurfaceHeader(surface, isKo) {
  const label = isKo ? (surface.labelKo || surface.id) : (surface.labelEn || surface.id);
  const vp = surface.viewport?.width && surface.viewport?.height
    ? `${surface.viewport.width}×${surface.viewport.height}`
    : null;
  return vp ? `${label} (${vp})` : label;
}

function toolGuidanceLine(toolId, isKo) {
  if (toolId === "lovable") {
    return isKo
      ? "Lovable에서 아래 UI/레이아웃 문제를 최소한의 스타일 및 컴포넌트 수정으로 해결해 주세요."
      : "In Lovable, fix the verified UI and layout issues below with minimal component and CSS edits.";
  }
  if (toolId === "v0") {
    return isKo
      ? "v0 컴포넌트 코드에서 아래 검증된 UI/레이아웃 문제를 수정해 주세요."
      : "In the v0 component code, fix the verified UI and layout issues below.";
  }
  if (toolId === "cursor") {
    return isKo
      ? "Cursor에서 관련 프론트엔드 컴포넌트와 스타일을 찾아 아래 검증된 UI 결함을 수정해 주세요."
      : "In Cursor, locate the relevant frontend components and stylesheets and fix the verified UI defects below.";
  }
  if (toolId === "claude-code") {
    return isKo
      ? "Claude Code로 아래 검증된 UI 결함을 수정한 뒤 `proofrun compare`를 다시 실행해 PASS를 확인해 주세요."
      : "In Claude Code, fix the verified UI defects below and re-run `proofrun compare` until verdict is PASS.";
  }
  return isKo
    ? "아래 ProofRun 시각 검증에서 발견된 UI/레이아웃 문제를 수정해 주세요."
    : "Fix the verified UI and layout issues detected by ProofRun below.";
}

function buildPortfolioFixPrompt(manifest, { isKo, toolId, toolMeta }) {
  const projects = Array.isArray(manifest?.projects) ? manifest.projects : [];
  const flagged = projects.filter((p) => p.verdict !== "PASS" || p.receiptStatus === "INVALID");
  const issueCount = flagged.reduce((sum, p) => sum + Number(p.totalIssues ?? 0), 0);
  const verdict = manifest?.verdict === "FAIL" || flagged.length > 0 ? "FAIL" : "PASS";
  const title = manifest?.title || `${manifest?.brand || "ProofRun"} QA Portfolio`;
  if (verdict === "PASS" && issueCount === 0) {
    const prompt = isKo
      ? `ProofRun 포트폴리오 검증 결과 모든 프로젝트가 통과했습니다 (PASS). 대상: ${title}`
      : `No blocking issues across ProofRun portfolio (PASS). Target: ${title}`;
    return {
      verdict: "PASS",
      lang: isKo ? "ko" : "en",
      targetTool: toolId,
      hasIssues: false,
      issueCount: 0,
      summary: isKo ? "차단 문제 없음" : "No blocking issues",
      prompt
    };
  }
  const lines = [
    toolGuidanceLine(toolId, isKo),
    "",
    `${isKo ? "포트폴리오" : "Portfolio"}: ${title} (${manifest?.averageScore ?? 0}/100 ${manifest?.overallGrade ?? "F"})`,
    ""
  ];
  for (const p of flagged) {
    lines.push(`### ${p.client} (${p.target})`);
    lines.push(`- ${isKo ? "판정" : "Verdict"}: ${p.verdict} · ${p.healthScore}/100 (${p.grade}) · ${isKo ? "이슈" : "Issues"}: ${p.totalIssues} · receipt:${p.receiptStatus}`);
    if (p.sourcePath) {
      lines.push(
        isKo
          ? `  - 세부 수정 프롬프트 확인: \`npx @solve-for-x-labs/proofrun fix-prompt ${p.sourcePath}\``
          : `  - Inspect project fix prompt: \`npx @solve-for-x-labs/proofrun fix-prompt ${p.sourcePath}\``
      );
    }
    if (p.receiptStatus === "INVALID") {
      lines.push(
        isKo
          ? "  - SHA-256 승인 영수증(signoff.json) 무결성 검증 실패 — 감사 재실행(--receipt) 필요"
          : "  - SHA-256 signoff.json integrity check failed — re-run audit with --receipt"
      );
    }
    lines.push("");
  }
  const toolLabel = isKo ? toolMeta.labelKo : toolMeta.labelEn;
  return {
    verdict: "FAIL",
    lang: isKo ? "ko" : "en",
    targetTool: toolId,
    hasIssues: true,
    issueCount,
    summary: isKo
      ? `${toolLabel}용 포트폴리오 수정 프롬프트 생성 완료 (${flagged.length}개 프로젝트, ${issueCount}개 문제)`
      : `Compiled ${toolLabel} portfolio fix prompt (${flagged.length} project(s), ${issueCount} issue(s))`,
    prompt: lines.join("\n").trimEnd() + "\n"
  };
}

function buildMonitorFixPrompt(manifest, { isKo, toolId, toolMeta }) {
  const sla = manifest?.sla || {};
  const latest = manifest?.latest || {};
  const target = manifest?.target || latest?.target || "-";
  const verdict = String(sla.latestVerdict || latest.verdict || "PASS").toUpperCase();
  const consecutiveFailures = Number(sla.consecutiveFailures ?? 0);
  const recentFailures = (Array.isArray(manifest?.recentEntries) ? manifest.recentEntries : [])
    .filter((e) => String(e?.verdict || "").toUpperCase() !== "PASS")
    .slice(-5)
    .reverse();
  const issueCount = Math.max(consecutiveFailures, recentFailures.length, verdict === "FAIL" ? 1 : 0);

  if (verdict === "PASS" && consecutiveFailures === 0) {
    const prompt = isKo
      ? `ProofRun SLA 모니터 검증 결과 정상 통과했습니다 (PASS). 대상: ${target} (SLA ${sla.slaPercent ?? 100}%)`
      : `No blocking issues in ProofRun SLA monitor (PASS). Target: ${target} (SLA ${sla.slaPercent ?? 100}%)`;
    return {
      verdict: "PASS",
      lang: isKo ? "ko" : "en",
      targetTool: toolId,
      hasIssues: false,
      issueCount: 0,
      summary: isKo ? "차단 문제 없음" : "No blocking issues",
      prompt
    };
  }

  const latestScore = typeof latest.healthScore === "number"
    ? `${latest.healthScore}/100 (${latest.grade || "-"})`
    : "-";
  const lines = [
    toolGuidanceLine(toolId, isKo),
    "",
    `${isKo ? "SLA 모니터 대상" : "SLA Monitor Target"}: ${target}`,
    `- ${isKo ? "판정" : "Verdict"}: ${verdict} · ${latestScore} · SLA ${sla.slaPercent ?? 0}% (${sla.passRuns ?? 0}/${sla.totalRuns ?? 0}) · ${isKo ? "연속 실패" : "Consecutive Failures"}: ${consecutiveFailures}`
  ];
  if (latest.auditPath) {
    lines.push(
      isKo
        ? `- 최신 감사 상세 수정 프롬프트 확인: \`npx @solve-for-x-labs/proofrun fix-prompt ${latest.auditPath}\``
        : `- Inspect latest audit fix prompt: \`npx @solve-for-x-labs/proofrun fix-prompt ${latest.auditPath}\``
    );
  }
  if (recentFailures.length > 0) {
    lines.push("", isKo ? "최근 실패 이력:" : "Recent Failing Checks:");
    for (const entry of recentFailures) {
      const ts = String(entry?.checkedAt || "-").replace("T", " ").slice(0, 19);
      const score = typeof entry?.healthScore === "number" ? `${entry.healthScore}/100 (${entry.grade || "-"})` : "-";
      lines.push(`- ${ts} · ${score}`);
    }
  }
  const toolLabel = isKo ? toolMeta.labelKo : toolMeta.labelEn;
  return {
    verdict: "FAIL",
    lang: isKo ? "ko" : "en",
    targetTool: toolId,
    hasIssues: true,
    issueCount,
    summary: isKo
      ? `${toolLabel}용 SLA 모니터 수정 프롬프트 생성 완료 (${issueCount}건 실패)`
      : `Compiled ${toolLabel} SLA monitor fix prompt (${issueCount} failure(s))`,
    prompt: lines.join("\n").trimEnd() + "\n"
  };
}

function normalizeUrlCheckManifest(manifest) {
  const steps = Array.isArray(manifest?.steps) ? manifest.steps : [];
  const targetUrl = manifest?.url ?? steps[0]?.url ?? null;
  const surfaces = steps.map((step, idx) => {
    const issues = [];
    if (step?.pixelCheck?.isBlank) {
      issues.push({ kind: "blank", titleKo: "빈 화면(흰 화면/단색) 감지", titleEn: "Blank or single-color screen detected", raw: step.error || "blank" });
    }
    const leakedSecretCount = Number(step?.domAudit?.leakedSecretCount ?? step?.leakedSecretCount ?? 0);
    const leakedSecrets = step?.domAudit?.leakedSecrets ?? step?.leakedSecrets ?? [];
    if (leakedSecretCount > 0) {
      issues.push({ kind: "leaked-secret", titleKo: `클라이언트 노출 시크릿 ${leakedSecretCount}건`, titleEn: `${leakedSecretCount} leaked client secret(s)` });
    }
    const insecureFormCount = Number(step?.domAudit?.insecureFormCount ?? step?.insecureFormCount ?? 0);
    const insecureForms = step?.domAudit?.insecureForms ?? step?.insecureForms ?? [];
    if (insecureFormCount > 0) {
      issues.push({ kind: "insecure-form", titleKo: `비보안 HTTP 폼 ${insecureFormCount}건`, titleEn: `${insecureFormCount} insecure HTTP form action(s)` });
    }
    if (Number(step?.overflowPx ?? 0) > 0) {
      issues.push({ kind: "overflow", titleKo: `가로 스크롤 오버플로 (+${step.overflowPx}px)`, titleEn: `Horizontal overflow (+${step.overflowPx}px)` });
    }
    if (Number(step?.brokenImages ?? 0) > 0) {
      issues.push({ kind: "broken-image", titleKo: `깨진 이미지 ${step.brokenImages}건`, titleEn: `${step.brokenImages} broken image(s)` });
    }
    const keyboardTrapCount = Number(step?.domAudit?.keyboardTrapCount ?? step?.keyboardTrapCount ?? 0);
    const keyboardTraps = step?.domAudit?.keyboardTraps ?? step?.keyboardTraps ?? [];
    if (keyboardTrapCount > 0) {
      issues.push({ kind: "keyboard-trap", titleKo: `키보드 Tab 포커스 트랩 ${keyboardTrapCount}건`, titleEn: `${keyboardTrapCount} keyboard focus trap(s)` });
    }
    if (Number(step?.httpStatus ?? 0) >= 400 || Number(step?.networkFailureCount ?? 0) > 0) {
      issues.push({ kind: "network", titleKo: "네트워크/HTTP 오류", titleEn: "Network / HTTP failure", raw: step.error || `httpStatus=${step.httpStatus ?? 0}` });
    }
    if (Number(step?.consoleCount ?? 0) > 0) {
      issues.push({ kind: "console", titleKo: `브라우저 콘솔 오류 ${step.consoleCount}건`, titleEn: `${step.consoleCount} browser console event(s)` });
    }
    if (issues.length === 0 && step?.status && step.status !== "PASSED") {
      issues.push({ kind: "step-error", titleKo: step.error || `단계 ${step.id || idx + 1} 실패`, titleEn: step.error || `Step ${step.id || idx + 1} failed` });
    }
    return {
      id: step?.id || `step-${idx + 1}`,
      labelKo: step?.label || step?.id || `단계 ${idx + 1}`,
      labelEn: step?.label || step?.id || `Step ${idx + 1}`,
      ok: step?.status === "PASSED" && issues.length === 0,
      viewport: step?.viewport ?? null,
      domAudit: {
        leakedSecretCount,
        leakedSecrets,
        insecureFormCount,
        insecureForms,
        keyboardTrapCount,
        keyboardTraps
      },
      issues
    };
  });
  return {
    ...manifest,
    afterUrl: targetUrl,
    afterLabel: targetUrl,
    verdict: manifest?.verdict ?? (manifest?.status === "PASSED" ? "PASS" : (manifest?.status ? "FAIL" : undefined)),
    surfaces
  };
}

function buildLinkAuditFixPrompt(manifest, { isKo, toolId }) {
  const brokenLinks = Array.isArray(manifest?.brokenLinks) ? manifest.brokenLinks : [];
  const target = manifest?.entryUrl || manifest?.entryOrigin || "-";
  const verdict = String(manifest?.verdict ?? (brokenLinks.length === 0 ? "PASS" : "FAIL")).toUpperCase();
  if (verdict === "PASS" && brokenLinks.length === 0) {
    return {
      verdict: "PASS",
      lang: isKo ? "ko" : "en",
      targetTool: toolId,
      hasIssues: false,
      issueCount: 0,
      summary: isKo ? "깨진 링크 없음" : "No broken links",
      prompt: isKo
        ? `ProofRun 링크 크롤링 검증 결과 깨진 링크/에셋이 없습니다 (PASS). 대상: ${target}`
        : `No broken links or assets detected by ProofRun (PASS). Target: ${target}`
    };
  }
  const scoreLine = typeof manifest?.healthScore === "number"
    ? `${manifest.healthScore}/100 (${manifest.grade || "-"})`
    : verdict;
  const lines = [
    toolGuidanceLine(toolId, isKo),
    "",
    `${isKo ? "대상 사이트" : "Target"}: ${target}`,
    `${isKo ? "링크 건강 점수" : "Link Health"}: ${scoreLine} · ${isKo ? "깨진 항목" : "Broken"} ${brokenLinks.length}`,
    ""
  ];
  for (const item of brokenLinks.slice(0, 20)) {
    const scope = item?.isExternal ? (isKo ? "외부" : "external") : (isKo ? "내부" : "internal");
    const sources = Array.isArray(item?.foundOn) && item.foundOn.length > 0 ? ` (${isKo ? "발견 페이지" : "found on"}: ${item.foundOn.slice(0, 2).join(", ")})` : "";
    lines.push(
      isKo
        ? `- [${item?.status || "ERR"} · ${scope} ${item?.kind || "link"}] \`${item?.url || ""}\`${sources}`
        : `- [${item?.status || "ERR"} · ${scope} ${item?.kind || "link"}] \`${item?.url || ""}\`${sources}`
    );
  }
  lines.push(
    "",
    isKo
      ? "깨진 내부 라우트/에셋 경로를 복구하거나 올바른 URL로 수정한 뒤 다시 크롤링해 확인해 주세요."
      : "Fix or redirect each broken route/asset URL above and re-run the link audit to confirm 0 broken links."
  );
  return {
    verdict: "FAIL",
    lang: isKo ? "ko" : "en",
    targetTool: toolId,
    hasIssues: true,
    issueCount: brokenLinks.length,
    summary: isKo ? `깨진 링크/에셋 ${brokenLinks.length}건` : `${brokenLinks.length} broken link(s)/asset(s)`,
    prompt: lines.join("\n") + "\n"
  };
}

function buildShipFixPrompt(manifest, { isKo, toolId }) {
  const target = manifest?.targetUrl || manifest?.afterOrigin || "target";
  const pillars = Array.isArray(manifest?.pillars) ? manifest.pillars : [];
  const failingPillars = pillars.filter((p) => p && (p.ok === false || String(p.status ?? "").toUpperCase() === "FAIL"));
  const verdict = String(manifest?.verdict || (failingPillars.length > 0 ? "FAIL" : "PASS")).toUpperCase();
  const issueCount = Number(manifest?.totalIssues ?? failingPillars.length) || failingPillars.length;

  if (verdict === "PASS" && failingPillars.length === 0) {
    return {
      verdict: "PASS",
      lang: isKo ? "ko" : "en",
      targetTool: toolId,
      hasIssues: false,
      issueCount: 0,
      summary: isKo ? "출시 게이트 통과" : "Ship gate passed",
      prompt: isKo
        ? `ProofRun 출시 게이트 검증을 모두 통과했습니다 (PASS). 대상: ${target}`
        : `All ProofRun launch-gate pillars passed (PASS). Target: ${target}`
    };
  }

  const lines = [
    toolGuidanceLine(toolId, isKo),
    "",
    `${isKo ? "대상 사이트" : "Target"}: ${target}`,
    `${isKo ? "출시 점수" : "Ship Score"}: ${manifest?.healthScore ?? "-"}/100 (${manifest?.grade || "-"}) · ${isKo ? "실패 영역" : "Failed Pillars"} ${failingPillars.length}`
  ];
  for (const pillar of failingPillars) {
    const label = isKo ? (pillar.labelKo || pillar.labelEn || pillar.id) : (pillar.labelEn || pillar.labelKo || pillar.id);
    const detail = isKo
      ? (pillar.detailKo || pillar.summaryKo || pillar.detailEn || pillar.summaryEn || "")
      : (pillar.detailEn || pillar.summaryEn || pillar.detailKo || pillar.summaryKo || "");
    lines.push(`- [${label}] ${detail}`);
  }
  const embedded = isKo ? (manifest?.fixPrompt?.ko || manifest?.fixPrompt?.en) : (manifest?.fixPrompt?.en || manifest?.fixPrompt?.ko);
  if (embedded) {
    lines.push("", String(embedded).trim());
  }
  return {
    verdict: "FAIL",
    lang: isKo ? "ko" : "en",
    targetTool: toolId,
    hasIssues: true,
    issueCount: Math.max(1, issueCount),
    summary: isKo ? `출시 게이트 실패 (${failingPillars.length}개 영역)` : `Ship gate failed (${failingPillars.length} pillar(s))`,
    prompt: lines.join("\n") + "\n"
  };
}

export function buildFixPrompt(manifest, { lang = "ko", targetTool = "universal" } = {}) {
  const isKo = lang !== "en";
  const toolId = normalizeTargetTool(targetTool);
  const toolMeta = VALID_TOOLS.get(toolId);
  if (manifest?.kind === "proofrun-portfolio-rollup") {
    return buildPortfolioFixPrompt(manifest, { isKo, toolId, toolMeta });
  }
  if (manifest?.kind === "proofrun-monitor-ledger") {
    return buildMonitorFixPrompt(manifest, { isKo, toolId, toolMeta });
  }
  if (manifest?.kind === "proofrun-link-audit") {
    return buildLinkAuditFixPrompt(manifest, { isKo, toolId });
  }
  if (manifest?.kind === "proofrun-ship-check") {
    return buildShipFixPrompt(manifest, { isKo, toolId });
  }
  const isUrlCheck = manifest?.kind === "proofrun-url-check" || (Array.isArray(manifest?.steps) && !Array.isArray(manifest?.surfaces) && !Array.isArray(manifest?.routes));
  const normalizedManifest = isUrlCheck
    ? normalizeUrlCheckManifest(manifest)
    : (!Array.isArray(manifest?.surfaces) && Array.isArray(manifest?.routes)
        ? {
            ...manifest,
            afterUrl: manifest.afterUrl ?? manifest.afterOrigin,
            afterLabel: manifest.afterLabel ?? manifest.afterOrigin,
            surfaces: manifest.routes.flatMap((r) =>
              (r.surfaces ?? []).map((s) => ({
                ...s,
                labelKo: `${r.route} · ${s.labelKo || s.id}`,
                labelEn: `${r.route} · ${s.labelEn || s.id}`
              }))
            )
          }
        : manifest);
  const surfaces = Array.isArray(normalizedManifest?.surfaces) ? normalizedManifest.surfaces : [];

  const failingSurfaces = surfaces.filter((s) => !s.ok || (Array.isArray(s.issues) && s.issues.length > 0));
  const issueCount = failingSurfaces.reduce((sum, s) => sum + (Array.isArray(s.issues) ? s.issues.length : 0), 0);
  const verdict = normalizedManifest?.verdict === "FAIL" || issueCount > 0 ? "FAIL" : "PASS";

  if (verdict === "PASS" && issueCount === 0) {
    const prompt = isKo
      ? `ProofRun 검증 결과 차단할 UI 문제가 없습니다 (PASS). 대상: ${normalizedManifest?.afterLabel || normalizedManifest?.afterUrl || "-"}`
      : `No blocking UI issues detected by ProofRun (PASS). Target: ${normalizedManifest?.afterLabel || normalizedManifest?.afterUrl || "-"}`;
    return {
      verdict: "PASS",
      lang: isKo ? "ko" : "en",
      targetTool: toolId,
      hasIssues: false,
      issueCount: 0,
      summary: isKo ? "차단 문제 없음" : "No blocking issues",
      prompt
    };
  }

  const lines = [
    toolGuidanceLine(toolId, isKo),
    "",
    `${isKo ? "대상 화면" : "Target"}: ${normalizedManifest?.afterLabel || normalizedManifest?.afterUrl || manifest?.afterLabel || manifest?.afterUrl || manifest?.flowName || manifest?.startUrl || "-"}`
  ];
  if (manifest?.beforeLabel) {
    lines.push(`${isKo ? "비교 기준" : "Baseline"}: ${manifest.beforeLabel}`);
  }
  lines.push("");

  for (const surface of failingSurfaces) {
    lines.push(`### ${formatSurfaceHeader(surface, isKo)}`);
    const failedSteps = (surface.steps ?? []).filter((st) => st.status === "FAILED");
    for (const st of failedSteps) {
      lines.push(
        isKo
          ? `  - [플로우 단계 #${st.index} 실패 · ${st.action}] "${st.label}": ${st.error || "요소를 찾지 못했거나 검증에 실패했습니다."}`
          : `  - [Flow Step #${st.index} FAILED · ${st.action}] "${st.label}": ${st.error || "Element not found or assertion failed."}`
      );
    }
    const region = formatRegionLine(surface, isKo);
    if (typeof surface.diffPercent === "number" && surface.diffPercent > 0) {
      lines.push(
        isKo
          ? `- 시각 변화: ${surface.diffPercent}%${region ? ` · 영역 ${region}` : ""}`
          : `- Visual diff: ${surface.diffPercent}%${region ? ` · area ${region}` : ""}`
      );
    }
    if (Array.isArray(surface.diffRegions) && surface.diffRegions.length > 1) {
      const bandLabels = isKo
        ? { top: "상단", middle: "중단", bottom: "하단" }
        : { top: "top", middle: "middle", bottom: "bottom" };
      const clusters = surface.diffRegions
        .slice(0, 5)
        .map((r) => `${bandLabels[r.band] || r.band} ${r.x},${r.y} ${r.width}×${r.height} (${Math.round((r.share ?? 0) * 100)}%)`)
        .join(", ");
      lines.push(
        isKo
          ? `- 분리된 변경 구역 (${surface.diffRegions.length}개): ${clusters}`
          : `- Separated diff regions (${surface.diffRegions.length}): ${clusters}`
      );
    }

    for (const issue of surface.issues ?? []) {
      const title = isKo ? (issue.titleKo || issue.titleEn || issue.kind) : (issue.titleEn || issue.titleKo || issue.kind);
      const raw = issue.raw ? ` — ${issue.raw}` : "";
      lines.push(`- [${issue.kind}] ${title}${raw}`);
    }

    const occluded = surface.domAudit?.occludedCtas ?? [];
    for (const item of occluded) {
      lines.push(
        isKo
          ? `  - 가려진 CTA 수정: \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""}가 \`${item.occludedBy}\` 아래에 가려져 있습니다. z-index 또는 겹치는 배너/오버레이 위치를 조정해 클릭 가능하게 하세요.`
          : `  - Unblock occluded CTA: \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""} is covered by \`${item.occludedBy}\`. Adjust z-index or overlapping overlay positioning so it is clickable.`
      );
    }

    const clipped = surface.domAudit?.clippedElements ?? [];
    for (const item of clipped) {
      lines.push(
        isKo
          ? `  - 잘린 텍스트 수정: \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""}가 ${item.axis}축으로 +${item.overflowPx}px 잘렸습니다. 줄바꿈(wrap), 반응형 폭, 또는 폰트 크기를 조정하세요.`
          : `  - Fix clipped text: \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""} overflows by +${item.overflowPx}px on the ${item.axis}-axis. Allow wrapping or adjust container width/font size.`
      );
    }

    const lowContrast = surface.domAudit?.lowContrastElements ?? [];
    for (const item of lowContrast) {
      lines.push(
        isKo
          ? `  - 저대비 텍스트 수정: \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""}의 대비비가 ${item.contrastRatio}:1 (${item.foreground} / 배경 ${item.background})로 기준(${item.requiredRatio}:1) 미만입니다. 글자색 또는 배경색 대비를 ${item.requiredRatio}:1 이상으로 높이세요.`
          : `  - Fix low-contrast text: \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""} has contrast ${item.contrastRatio}:1 (${item.foreground} on ${item.background}), below WCAG ${item.requiredRatio}:1. Increase text/background color contrast to >= ${item.requiredRatio}:1.`
      );
    }

    const brokenCopy = surface.domAudit?.brokenCopyElements ?? [];
    for (const item of brokenCopy) {
      lines.push(
        isKo
          ? `  - 깨진 문구 누출 수정: \`${item.selector}\`에 "${item.token}" 토큰이 그대로 노출되었습니다 ("${item.text}"). 데이터 기본값(fallback)과 포맷팅을 추가하세요.`
          : `  - Fix leaked placeholder text: \`${item.selector}\` rendered raw "${item.token}" ("${item.text}"). Add null/NaN guards or proper string formatting.`
      );
    }

    const smallTargets = surface.domAudit?.smallTargets ?? [];
    for (const item of smallTargets) {
      lines.push(
        isKo
          ? `  - 터치 타깃 확대: \`${item.selector}\` 크기가 ${item.width}×${item.height}px로 WCAG 최소 기준(${item.minPx ?? 24}×${item.minPx ?? 24}px)보다 작습니다. 최소 폭·높이 또는 패딩을 24×24px 이상으로 키우세요.`
          : `  - Enlarge touch target: \`${item.selector}\` is ${item.width}×${item.height}px, below the WCAG ${item.minPx ?? 24}×${item.minPx ?? 24}px minimum. Increase min-width/min-height or padding to >= 24×24px.`
      );
    }

    const unlabeledControls = surface.domAudit?.unlabeledControls ?? [];
    for (const item of unlabeledControls) {
      lines.push(
        isKo
          ? `  - 접근성 라벨 추가: \`${item.selector}\` (${item.role || item.tag})에 보이는 텍스트나 \`aria-label\`이 없습니다. 명확한 \`aria-label\` 또는 \`<label>\`을 연결하세요.`
          : `  - Add accessible label: \`${item.selector}\` (${item.role || item.tag}) has no visible text or \`aria-label\`. Add an explicit \`aria-label\` or associated \`<label>\`.`
      );
    }

    const deadLinks = surface.domAudit?.deadLinks ?? [];
    for (const item of deadLinks) {
      lines.push(
        isKo
          ? `  - 죽은 링크 복구: \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""}가 플레이스홀더 \`href="${item.href}"\` (${item.reason}) 상태입니다. 실제 라우트로 연결하거나 동작 버튼이라면 \`<button type="button">\`으로 변경하세요.`
          : `  - Fix dead placeholder link: \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""} uses placeholder \`href="${item.href}"\` (${item.reason}). Point it to a real route or convert non-navigational actions into \`<button type="button">\`.`
      );
    }

    const launchMetaIssues = surface.domAudit?.launchMetaIssues ?? [];
    for (const item of launchMetaIssues) {
      lines.push(
        isKo
          ? `  - 배포 메타/파비콘 수정: \`${item.selector}\` (${item.reason}${item.value ? `, 현재값: "${item.value}"` : ""}). 절대 HTTPS \`og:image\`, 고유 파비콘, 비어 있지 않은 \`meta[name="description"]\`을 설정하세요.`
          : `  - Fix launch metadata: \`${item.selector}\` (${item.reason}${item.value ? `, value="${item.value}"` : ""}). Set an absolute HTTPS \`og:image\`, a custom favicon, and a non-empty \`meta[name="description"]\`.`
      );
    }

    const seoStructureIssues = surface.domAudit?.seoStructureIssues ?? [];
    for (const item of seoStructureIssues) {
      lines.push(
        isKo
          ? `  - SEO/문서 구조 수정 (${item.kind}): \`${item.selector}\` (${item.reason}${item.value ? `, 현재값: "${item.value}"` : ""}). \`noindex\` 제거, \`<link rel="canonical">\`, \`<html lang>\`, 순차적 H1~H6 계층을 확인하세요.`
          : `  - Fix SEO / document structure (${item.kind}): \`${item.selector}\` (${item.reason}${item.value ? `, value="${item.value}"` : ""}). Remove \`noindex\`, ensure \`<link rel="canonical">\`, set \`<html lang>\`, and keep sequential H1-H6 headings.`
      );
    }

    const missingAltImages = surface.domAudit?.missingAltImages ?? [];
    for (const item of missingAltImages) {
      lines.push(
        isKo
          ? `  - 이미지 alt 속성 추가: \`${item.selector}\`${item.src ? ` (src="${item.src}")` : ""}에 \`alt\` 속성이 없습니다. 설명 텍스트를 넣거나 장식용이면 \`alt=""\`를 명시하세요.`
          : `  - Add image \`alt\` attribute: \`${item.selector}\`${item.src ? ` (src="${item.src}")` : ""} is missing \`alt\`. Add descriptive text or \`alt=""\` if purely decorative.`
      );
    }

    const missingFocusOutlines = surface.domAudit?.missingFocusOutlines ?? [];
    for (const item of missingFocusOutlines) {
      lines.push(
        isKo
          ? `  - 키보드 포커스 링 복구: \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""}가 대체 표시 없이 포커스 아웃라인을 숨겼습니다 (${item.reason}). \`:focus-visible\` 아웃라인 또는 \`box-shadow\` 링을 추가하세요.`
          : `  - Restore keyboard focus ring: \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""} suppresses outline without a replacement (${item.reason}). Add a visible \`:focus-visible\` outline or \`box-shadow\` ring.`
      );
    }

    const keyboardTraps = surface.domAudit?.keyboardTraps ?? [];
    for (const item of keyboardTraps) {
      lines.push(
        isKo
          ? `  - 키보드 포커스 트랩 해결: \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""}에서 Tab 키 이동이 막혔습니다 (${item.reason}). \`keydown\`에서 \`Tab\` 기본 동작 차단을 제거하고 모든 대화형 요소에 Tab으로 도달 가능하게 하세요.`
          : `  - Fix keyboard focus trap: Tab navigation is stuck or unreachable at \`${item.selector}\`${item.text ? ` ("${item.text}")` : ""} (${item.reason}). Remove \`Tab\` keydown blocking and ensure all interactive controls are reachable via Tab.`
      );
    }

    const heavyAssets = surface.domAudit?.heavyAssets ?? [];
    for (const item of heavyAssets) {
      const kb = Math.round(Number(item.bytes ?? 0) / 1024);
      lines.push(
        isKo
          ? `  - 대용량 에셋 경량화: ${item.resourceType} \`${item.url}\` (${kb}KB). 이미지는 WebP/AVIF 리사이즈·압축, JS 번들은 코드 스플리팅(\`import()\`)으로 500KB 이하로 줄이세요.`
          : `  - Shrink oversized asset: ${item.resourceType} \`${item.url}\` (${kb}KB). Compress images to WebP/AVIF or code-split JS bundles with dynamic \`import()\` to stay <= 500KB.`
      );
    }

    const mixedContentItems = surface.domAudit?.mixedContentItems ?? [];
    for (const item of mixedContentItems) {
      lines.push(
        isKo
          ? `  - 비보안 HTTP 리소스 교체: \`${item.url}\` (${item.source}). HTTPS 프로덕션 차단 방지를 위해 \`https://\` 주소로 변경하세요.`
          : `  - Upgrade insecure HTTP subresource: \`${item.url}\` (${item.source}). Switch to \`https://\` so production browsers do not block it.`
      );
    }

    const leakedSecrets = surface.domAudit?.leakedSecrets ?? [];
    for (const item of leakedSecrets) {
      lines.push(
        isKo
          ? `  - [치명적 보안] 클라이언트 노출 시크릿 제거: \`${item.source}\`에서 \`${item.provider}\` (${item.masked})가 감지되었습니다. 브라우저 코드/HTML에서 즉시 제거하고 서버 전용 환경 변수 및 백엔드 API 라우트로 옮긴 뒤 노출된 키를 폐기(rotate)하세요.`
          : `  - [CRITICAL SECURITY] Remove exposed client secret: \`${item.provider}\` (${item.masked}) detected in \`${item.source}\`. Strip it from client code/HTML immediately, proxy calls through a server route using server-only env vars, and rotate the compromised key.`
      );
    }

    const insecureForms = surface.domAudit?.insecureForms ?? [];
    for (const item of insecureForms) {
      lines.push(
        isKo
          ? `  - 비보안 HTTP 폼 수정: \`${item.selector}\`가 \`${item.action}\`으로 평문 전송합니다. \`https://\` 엔드포인트 또는 동일 출처 상대 경로로 변경하세요.`
          : `  - Upgrade insecure HTTP form: \`${item.selector}\` posts to plaintext \`${item.action}\`. Switch the form \`action\` to \`https://\` or a same-origin relative path.`
      );
    }

    const securityProbes = surface.domAudit?.securityProbes ?? [];
    for (const item of securityProbes) {
      if (item.kind === "supabase-rls-open") {
        const safeTable = String(item.target || "").replace(/"/g, "\"\"");
        const sqlFix = `ALTER TABLE public."${safeTable}" ENABLE ROW LEVEL SECURITY;`;
        lines.push(
          isKo
            ? `  - [치명적 보안 · Supabase RLS] \`${item.target}\` 테이블이 익명(\`anon\`) 키로 조회됩니다. Supabase SQL 마이그레이션에 \`${sqlFix}\` 를 추가하고 인증된 소유자(\`auth.uid()\`)만 접근할 수 있는 최소 권한 RLS 정책을 설정하세요.`
            : `  - [CRITICAL SECURITY · Supabase RLS] Table \`${item.target}\` is readable via the public \`anon\` key. Run \`${sqlFix}\` in a Supabase SQL migration and add least-privilege RLS policies scoped to \`auth.uid()\`.`
        );
      } else if (item.kind === "exposed-env") {
        lines.push(
          isKo
            ? `  - [치명적 보안 · /.env 노출] \`${item.endpoint}\` 에서 환경 변수 파일이 다운로드됩니다. 공개 배포 폴더에서 \`.env\`를 삭제하고 웹 서버/CDN에서 dotfile 접근을 차단한 뒤 노출된 시크릿을 모두 재발급(rotate)하세요.`
            : `  - [CRITICAL SECURITY · Exposed /.env] \`${item.endpoint}\` serves an environment file publicly. Remove \`.env\` from public assets, block dotfiles at the web server/CDN, and rotate every secret inside it.`
        );
      } else if (item.kind === "exposed-git") {
        lines.push(
          isKo
            ? `  - [치명적 보안 · /.git 노출] \`${item.endpoint}\` 에서 Git 저장소 메타데이터가 노출됩니다. 배포 산출물에서 \`.git\`을 제외하고 웹 서버에서 \`/.git/*\` 접근을 403/404로 차단하세요.`
            : `  - [CRITICAL SECURITY · Exposed /.git] \`${item.endpoint}\` exposes Git metadata. Exclude \`.git\` from builds/deployments and deny HTTP access to \`/.git/*\`.`
        );
      } else if (item.kind === "exposed-sourcemap") {
        lines.push(
          isKo
            ? `  - [보안 · 소스맵 노출] 프로덕션 소스맵 \`${item.target}\` 이 공개되어 있습니다. 프로덕션 빌드 설정에서 공개 소스맵(\`sourcemap: false\` 또는 \`hidden\`)을 비활성화하세요.`
            : `  - [SECURITY · Exposed Source Map] Production source map \`${item.target}\` is publicly accessible. Disable public source maps (\`sourcemap: false\` or \`hidden\`) in production builds.`
        );
      }
    }

    const cspIssues = (surface.issues ?? []).filter((i) => i.kind === "csp-violation");
    if (cspIssues.length > 0) {
      lines.push(
        isKo
          ? "  - CSP 위반 수정: 차단된 외부 출처 또는 인라인 스크립트를 Content Security Policy 허용 목록(또는 nonce/외부 번들)에 맞게 조정하세요."
          : "  - Fix CSP violation: Allowlist the blocked origin in your Content Security Policy header or replace blocked inline scripts with bundled modules or nonces."
      );
    }

    const clsIssues = (surface.issues ?? []).filter((i) => i.kind === "cls-shift");
    if (clsIssues.length > 0) {
      lines.push(
        isKo
          ? "  - 레이아웃 시프트(CLS) 수정: 늦게 로드되는 이미지·배너·스켈레톤에 명시적 `width`/`height`, `aspect-ratio`, 또는 `min-height`를 지정해 로딩 중 CLS를 0.1 이하로 낮추세요."
          : "  - Fix layout shift (CLS): Reserve explicit `width`/`height`, `aspect-ratio`, or `min-height` on late-loading images, banners, and async containers so CLS stays <= 0.1."
      );
    }

    const wv = surface.domAudit?.webVitals ?? null;
    const lcpIssues = (surface.issues ?? []).filter((i) => i.kind === "lcp-slow");
    if (lcpIssues.length > 0) {
      const targetDesc = wv?.lcpElement ? ` (\`${wv.lcpElement}\`, ${wv.lcpMs}ms)` : "";
      const imgHintKo = wv?.lcpTag === "img"
        ? " 해당 히어로 `<img>`에서 `loading=\"lazy\"`를 제거하고 `fetchpriority=\"high\"`, 명시적 `width`/`height`, AVIF/WebP 포맷을 적용하세요."
        : " 렌더링 차단 CSS/JS를 `defer`하고 핵심 히어로 리소스를 `<link rel=\"preload\">`로 우선 로드하세요.";
      const imgHintEn = wv?.lcpTag === "img"
        ? " Remove `loading=\"lazy\"`, add `fetchpriority=\"high\"` + explicit `width`/`height`, and serve AVIF/WebP for the hero `<img>`."
        : " Defer non-critical scripts/CSS and preload the critical hero resource.";
      lines.push(
        isKo
          ? `  - Core Web Vitals LCP 최적화${targetDesc}: 초기 핵심 콘텐츠 로딩을 2,500ms 이하로 낮추세요.${imgHintKo}`
          : `  - Optimize Core Web Vitals LCP${targetDesc}: Bring Largest Contentful Paint under 2500ms.${imgHintEn}`
      );
    }

    const lcpLazyIssues = (surface.issues ?? []).filter((i) => i.kind === "lcp-lazy-loaded");
    if (lcpLazyIssues.length > 0) {
      const el = wv?.lcpElement || "img";
      lines.push(
        isKo
          ? `  - LCP 히어로 이미지 우선순위 수정 (\`${el}\`): 첫 화면 이미지에 적용된 \`loading="lazy"\`를 제거하고 \`fetchpriority="high"\`를 추가하세요.`
          : `  - Fix LCP hero image priority (\`${el}\`): Remove \`loading="lazy"\` from the above-the-fold LCP image and add \`fetchpriority="high"\`.`
      );
    }

    const ttfbIssues = (surface.issues ?? []).filter((i) => i.kind === "ttfb-slow");
    if (ttfbIssues.length > 0) {
      lines.push(
        isKo
          ? `  - 서버 응답 속도(TTFB ${wv?.ttfbMs ?? ">800"}ms) 개선: CDN/엣지 캐싱(\`Cache-Control\`, ISR/정적 생성)을 활성화하고 SSR 경로의 느린 DB 쿼리나 외부 API 호출을 최적화하세요.`
          : `  - Improve server TTFB (${wv?.ttfbMs ?? ">800"}ms): Enable CDN/edge caching (\`Cache-Control\`, ISR/SSG) and optimize slow blocking SSR database/API calls to stay <= 800ms.`
      );
    }

    const landmarkIssues = (surface.issues ?? []).filter((i) => i.kind === "missing-main-landmark");
    if (landmarkIssues.length > 0) {
      lines.push(
        isKo
          ? "  - WCAG `<main>` 랜드마크 구조 수정: 페이지 핵심 본문을 단 하나의 `<main>` 요소로 감싸고 중복 `<main>`이 없도록 정리하세요."
          : "  - Fix WCAG `<main>` landmark structure: Wrap primary page content in exactly one visible `<main>` element (no missing or duplicate `<main>` landmarks)."
      );
    }

    const acInputs = surface.domAudit?.missingAutocompleteInputs ?? [];
    for (const item of acInputs.slice(0, 4)) {
      lines.push(
        isKo
          ? `  - 폼 자동완성(WCAG 1.3.5) 수정: \`${item.selector}\` 입력창에 \`autocomplete="${item.suggestedAutocomplete}"\` 속성을 추가하세요.`
          : `  - Fix form autofill (WCAG 1.3.5): Add \`autocomplete="${item.suggestedAutocomplete}"\` to \`${item.selector}\`.`
      );
    }

    if (surface.domAudit?.robotsDisallowAll) {
      lines.push(
        isKo
          ? "  - [출시 SEO 차단] `/robots.txt`에 `User-agent: *` + `Disallow: /`가 남아 전체 사이트가 검색에서 제외됩니다. `public/robots.txt`(또는 `app/robots.ts`)를 `User-agent: *` / `Allow: /`로 변경하고 프로덕션 `Sitemap:` URL을 명시하세요."
          : "  - [LAUNCH BLOCKER · SEO] `/robots.txt` contains `User-agent: *` + `Disallow: /`, blocking all search engines. Replace it in `public/robots.txt` (or `app/robots.ts`) with `User-agent: *` / `Allow: /` and add your production `Sitemap:` directive."
      );
    }

    const secHeaderFindings = surface.domAudit?.missingSecurityHeaders ?? [];
    if (secHeaderFindings.length > 0) {
      const pairs = secHeaderFindings.map((h) => `${h.header}: ${h.recommendedValue}`).join("; ");
      lines.push(
        isKo
          ? `  - [보안 · HTTP 헤더] 누락된 응답 헤더를 \`vercel.json\` / \`next.config.mjs\`(\`headers()\`) / 서버 설정에 추가하세요: \`${pairs}\`.`
          : `  - [SECURITY · HTTP Headers] Add missing response headers in \`vercel.json\`, \`next.config.mjs\` (\`headers()\`), or your web server: \`${pairs}\`.`
      );
    }

    const insecureCookies = surface.domAudit?.insecureCookies ?? [];
    for (const ck of insecureCookies.slice(0, 4)) {
      lines.push(
        isKo
          ? `  - [보안 · 인증 쿠키] \`${ck.name}\` 쿠키에 누락된 보안 속성(${ck.missingFlags.join(", ")})을 추가해 \`Set-Cookie: ${ck.name}=...; HttpOnly; Secure; SameSite=Lax\`로 강화하세요.`
          : `  - [SECURITY · Auth Cookie] Harden cookie \`${ck.name}\` by adding missing flags (${ck.missingFlags.join(", ")}): \`Set-Cookie: ${ck.name}=...; HttpOnly; Secure; SameSite=Lax\`.`
      );
    }

    const hydrationIssues = (surface.issues ?? []).filter((i) => i.kind === "hydration-mismatch");
    if (hydrationIssues.length > 0) {
      lines.push(
        isKo
          ? "  - SSR 하이드레이션 수정: 초기 서버/클라이언트 렌더링이 일치하도록 `Date.now()`·`Math.random()`·`window` 접근을 `useEffect` 또는 클라이언트 전용 경계로 분리하세요."
          : "  - Fix SSR hydration mismatch: Keep initial server and client markup identical by moving `Date.now()`, `Math.random()`, and `window`/`localStorage` reads into `useEffect` or client-only boundaries."
      );
    }

    const templateTitleIssues = (surface.issues ?? []).filter((i) => i.kind === "template-title");
    if (templateTitleIssues.length > 0) {
      lines.push(
        isKo
          ? `  - 페이지 제목 교체: \`<title>\`이 기본 템플릿 문구(${templateTitleIssues[0].raw}) 그대로입니다. 실제 서비스명과 화면 제목으로 변경하세요.`
          : `  - Replace starter \`<title>\`: Page title is still boilerplate (${templateTitleIssues[0].raw}). Update \`index.html\` or route metadata with your real product and page name.`
      );
    }

    const slopLines = buildSlopFixInstructions(surface.domAudit?.slopFindings ?? [], { lang: isKo ? "ko" : "en" });
    for (const sLine of slopLines) lines.push(sLine);
    lines.push("");
  }

  lines.push(isKo ? "완료 기준:" : "Acceptance criteria:");
  lines.push(
    isKo
      ? "1. 데스크톱 및 모바일 뷰포트에서 가로 넘침(0px), 가려진 클릭 버튼(0개), 잘린 텍스트(0개), WCAG 저대비 텍스트(0개), 깨진 텍스트 토큰(0개)을 보장하세요."
      : "1. Ensure 0px horizontal overflow, 0 occluded CTA buttons, 0 clipped text elements, 0 WCAG low-contrast violations, and 0 leaked undefined/NaN tokens across desktop and mobile viewports."
  );
  lines.push(
    isKo
      ? "2. 콘솔 오류, 네트워크 실패, 깨진 이미지가 0건이어야 합니다."
      : "2. Ensure 0 console errors, 0 failed network requests, and 0 broken images."
  );
  lines.push(
    isKo
      ? "3. 수정 후 `proofrun compare`를 다시 실행해 판정이 PASS인지 확인하세요."
      : "3. Re-run `proofrun compare` after editing to verify verdict is PASS."
  );

  const toolLabel = isKo ? toolMeta.labelKo : toolMeta.labelEn;
  return {
    verdict: "FAIL",
    lang: isKo ? "ko" : "en",
    targetTool: toolId,
    hasIssues: true,
    issueCount,
    summary: isKo
      ? `${toolLabel}용 수정 프롬프트 (${issueCount}건)`
      : `Fix prompt for ${toolLabel} (${issueCount} issue${issueCount === 1 ? "" : "s"})`,
    prompt: lines.join("\n").trim() + "\n"
  };
}
