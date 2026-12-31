/**
 * Pure-Node zero-dependency 1200x630 Shareable QA Verification Card generator (SVG).
 * Turns any ProofRun audit.json or compare.json bundle into an editorial, OG/Slack/X/Notion-ready
 * summary card with a 0-100 SVG ring gauge, severity breakdown, top findings, and Git provenance.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const BLOCKER_KINDS = new Set(["blank", "step-error", "leaked-secret", "supabase-rls-open", "exposed-env", "exposed-git", "insecure-form", "cta-occluded", "broken-copy", "hydration-mismatch", "network", "overflow", "console"]);
const MAJOR_KINDS = new Set(["cls-shift", "lcp-slow", "ttfb-slow", "mixed-content", "csp-violation", "diff-threshold", "low-contrast", "unlabeled-control", "dead-link", "text-clipped", "broken-image", "keyboard-trap", "noindex-block", "exposed-sourcemap", "insecure-cookie"]);

const ISSUE_PENALTY = {
  blank: 25,
  "step-error": 25,
  "leaked-secret": 25,
  "supabase-rls-open": 25,
  "exposed-env": 25,
  "exposed-git": 22,
  "cta-occluded": 18,
  "insecure-form": 18,
  "broken-copy": 14,
  "hydration-mismatch": 14,
  network: 12,
  overflow: 12,
  "cls-shift": 10,
  "lcp-slow": 10,
  "ttfb-slow": 8,
  "lcp-lazy-loaded": 6,
  "mixed-content": 10,
  "csp-violation": 10,
  console: 10,
  "diff-threshold": 10,
  "low-contrast": 8,
  "unlabeled-control": 8,
  "dead-link": 8,
  "text-clipped": 8,
  "broken-image": 8,
  "exposed-sourcemap": 8,
  "missing-security-headers": 6,
  "insecure-cookie": 10,
  "small-target": 6,
  "missing-alt": 6,
  "focus-outline": 6,
  "keyboard-trap": 10,
  "heavy-asset": 6,
  "launch-meta": 5,
  "noindex-block": 10,
  "robots-disallow-all": 15,
  "missing-canonical": 5,
  "heading-hierarchy": 5,
  "missing-html-lang": 6,
  "missing-main-landmark": 5,
  "form-missing-autocomplete": 5,
  "template-title": 5
};

function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

function truncate(value, maxLen) {
  const s = String(value ?? "").replace(/\s+/g, " ").trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

function classifySeverity(kind) {
  if (BLOCKER_KINDS.has(kind)) return "blocker";
  if (MAJOR_KINDS.has(kind)) return "major";
  return "minor";
}

export function extractCardMetrics(manifest, { lang = "ko" } = {}) {
  const isKo = lang !== "en";
  const m = manifest && typeof manifest === "object" ? manifest : {};
  if (m.kind === "proofrun-portfolio-rollup") {
    const projects = Array.isArray(m.projects) ? m.projects : [];
    const counts = { blocker: 0, major: 0, minor: 0 };
    const flagged = [];
    let surfaceCount = 0;
    for (const p of projects) {
      surfaceCount += Number(p.surfaceCount ?? 0);
      counts.blocker += Number(p.counts?.blocker ?? 0);
      counts.major += Number(p.counts?.major ?? 0);
      counts.minor += Number(p.counts?.minor ?? 0);
      if (p.verdict !== "PASS" || p.receiptStatus === "INVALID") {
        const sev = Number(p.counts?.blocker ?? 0) > 0 || p.receiptStatus === "INVALID" ? "blocker" : "major";
        const label = isKo
          ? `${p.client} · ${p.healthScore}/100 (${p.grade}) · 이슈 ${p.totalIssues}건`
          : `${p.client} · ${p.healthScore}/100 (${p.grade}) · ${p.totalIssues} issues`;
        flagged.push({ severity: sev, kind: "portfolio-project", text: truncate(label, 68) });
      }
    }
    const totalIssues = counts.blocker + counts.major + counts.minor;
    const healthScore = typeof m.averageScore === "number" ? Math.max(0, Math.min(100, Math.round(m.averageScore))) : 100;
    const grade = typeof m.overallGrade === "string" && m.overallGrade
      ? m.overallGrade
      : (healthScore >= 90 ? "A" : (healthScore >= 75 ? "B" : (healthScore >= 55 ? "C" : "F")));
    const verdict = String(m.verdict || "FAIL").toUpperCase();
    const target = String(m.title || `${m.brand || "ProofRun"} QA Portfolio (${m.passCount ?? 0}/${projects.length})`);
    const capturedDate = m.generatedAt ? String(m.generatedAt).slice(0, 10) : new Date().toISOString().slice(0, 10);
    return {
      kind: "proofrun-portfolio-rollup",
      target: truncate(target, 56),
      verdict,
      healthScore,
      grade,
      minScore: null,
      scoreDelta: null,
      baselineScore: null,
      routeCount: projects.length,
      surfaceCount,
      totalIssues,
      counts,
      topIssues: flagged.slice(0, 3),
      gitSha: null,
      capturedDate
    };
  }
  if (m.kind === "proofrun-monitor-ledger") {
    const latest = m.latest && typeof m.latest === "object" ? m.latest : {};
    const sla = m.sla && typeof m.sla === "object" ? m.sla : {};
    const entries = Array.isArray(m.recentEntries) ? m.recentEntries : [];
    const healthScore = Math.max(0, Math.min(100, Math.round(Number(latest.healthScore ?? sla.averageScore ?? 100))));
    const grade = typeof latest.grade === "string" && latest.grade
      ? latest.grade
      : (healthScore >= 90 ? "A" : (healthScore >= 75 ? "B" : (healthScore >= 55 ? "C" : "F")));
    const verdict = String(latest.verdict ?? (healthScore >= 70 ? "PASS" : "FAIL")).toUpperCase();
    const slaPercent = typeof sla.slaPercent === "number" ? sla.slaPercent : (verdict === "PASS" ? 100 : 0);
    const totalChecks = Number(sla.totalChecks ?? entries.length ?? 1);
    const passCount = Number(sla.passCount ?? (verdict === "PASS" ? 1 : 0));
    const failCount = Number(sla.failCount ?? Math.max(0, totalChecks - passCount));
    const baseTarget = String(m.target || latest.target || "https://example.com");
    const capturedDate = latest.checkedAt ? String(latest.checkedAt).slice(0, 10) : new Date().toISOString().slice(0, 10);
    const recentFailures = entries
      .filter((e) => e?.verdict !== "PASS")
      .slice(-3)
      .reverse()
      .map((e) => ({
        severity: "blocker",
        kind: "monitor-fail",
        text: truncate(
          isKo
            ? `${String(e.checkedAt ?? "").slice(0, 16)} · ${e.healthScore ?? 0}/100 (${e.grade ?? "F"}) 실패`
            : `${String(e.checkedAt ?? "").slice(0, 16)} · ${e.healthScore ?? 0}/100 (${e.grade ?? "F"}) FAIL`,
          68
        )
      }));
    return {
      kind: "proofrun-monitor-ledger",
      target: truncate(`${baseTarget} · ${slaPercent}% SLA (${passCount}/${totalChecks})`, 56),
      verdict,
      healthScore,
      grade,
      minScore: null,
      scoreDelta: null,
      baselineScore: null,
      routeCount: totalChecks,
      surfaceCount: passCount,
      totalIssues: failCount,
      counts: { blocker: failCount, major: 0, minor: 0 },
      topIssues: recentFailures,
      gitSha: null,
      capturedDate
    };
  }
  if (m.kind === "proofrun-link-audit") {
    const brokenLinks = Array.isArray(m.brokenLinks) ? m.brokenLinks : [];
    const warnings = Array.isArray(m.warnings) ? m.warnings : [];
    const counts = { blocker: 0, major: 0, minor: 0 };
    const flagged = [];
    for (const item of brokenLinks) {
      const sev = item?.isExternal ? "major" : "blocker";
      counts[sev] += 1;
      const statusTag = item?.status ? `[${item.status}]` : "[ERR]";
      const kindTag = item?.kind === "asset" ? (isKo ? "에셋" : "asset") : (isKo ? "링크" : "link");
      flagged.push({
        severity: sev,
        kind: item?.kind === "asset" ? "broken-asset" : "broken-link",
        text: truncate(`${statusTag} ${kindTag} ${item?.url || ""}`, 68)
      });
    }
    for (const w of warnings) {
      counts.minor += 1;
      const statusTag = w?.status ? `[${w.status}]` : "[WARN]";
      flagged.push({
        severity: "minor",
        kind: "link-warning",
        text: truncate(`${statusTag} ${w?.url || ""}`, 68)
      });
    }
    const order = { blocker: 0, major: 1, minor: 2 };
    flagged.sort((a, b) => order[a.severity] - order[b.severity]);
    const healthScore = typeof m.healthScore === "number" ? Math.max(0, Math.min(100, Math.round(m.healthScore))) : (brokenLinks.length === 0 ? 100 : 50);
    const grade = typeof m.grade === "string" && m.grade
      ? m.grade
      : (healthScore >= 90 ? "A" : (healthScore >= 75 ? "B" : (healthScore >= 55 ? "C" : "F")));
    const verdict = String(m.verdict ?? (brokenLinks.length === 0 ? "PASS" : "FAIL")).toUpperCase();
    const target = String(m.entryUrl || m.entryOrigin || "Link Audit");
    const gitSha = m.fingerprint?.gitHead ? String(m.fingerprint.gitHead).slice(0, 8) : null;
    const capturedDate = m.capturedAt ? String(m.capturedAt).slice(0, 10) : new Date().toISOString().slice(0, 10);
    return {
      kind: "proofrun-link-audit",
      target: truncate(target, 56),
      verdict,
      healthScore,
      grade,
      minScore: null,
      scoreDelta: null,
      baselineScore: null,
      routeCount: Number(m.pagesCrawled ?? 1),
      surfaceCount: Number(m.linksChecked ?? brokenLinks.length),
      totalIssues: counts.blocker + counts.major + counts.minor,
      counts,
      topIssues: flagged.slice(0, 3),
      gitSha,
      capturedDate
    };
  }
  if (m.kind === "proofrun-ship-check") {
    const pillars = Array.isArray(m.pillars) ? m.pillars : [];
    const failing = pillars.filter((p) => p && (p.ok === false || String(p.status ?? "").toUpperCase() === "FAIL"));
    const counts = { blocker: 0, major: 0, minor: 0 };
    const flagged = [];
    for (const pillar of failing) {
      const id = String(pillar.id || "ship-pillar");
      const sev = (id === "launch-readiness" || id === "links" || id === "security") ? "blocker" : "major";
      const kind = id === "launch-readiness"
        ? "noindex-block"
        : (id === "security-headers" ? "missing-security-headers" : (id === "links" ? "broken-link" : id));
      counts[sev] += 1;
      const label = isKo ? (pillar.labelKo || pillar.labelEn || id) : (pillar.labelEn || pillar.labelKo || id);
      const detail = isKo
        ? (pillar.detailKo || pillar.summaryKo || pillar.detailEn || pillar.summaryEn || "")
        : (pillar.detailEn || pillar.summaryEn || pillar.detailKo || pillar.summaryKo || "");
      flagged.push({
        severity: sev,
        kind,
        text: truncate(detail ? `${label}: ${detail}` : label, 68)
      });
    }
    const order = { blocker: 0, major: 1, minor: 2 };
    flagged.sort((a, b) => order[a.severity] - order[b.severity]);
    const healthScore = typeof m.healthScore === "number" ? Math.max(0, Math.min(100, Math.round(m.healthScore))) : (failing.length === 0 ? 100 : 50);
    const grade = typeof m.grade === "string" && m.grade
      ? m.grade
      : (healthScore >= 90 ? "A" : (healthScore >= 75 ? "B" : (healthScore >= 55 ? "C" : "F")));
    const verdict = String(m.verdict ?? (failing.length === 0 ? "PASS" : "FAIL")).toUpperCase();
    const target = String(m.targetUrl || m.afterOrigin || "Ship Gate");
    const gitSha = m.fingerprint?.gitHead ? String(m.fingerprint.gitHead).slice(0, 8) : null;
    const capturedDate = m.capturedAt ? String(m.capturedAt).slice(0, 10) : new Date().toISOString().slice(0, 10);
    return {
      kind: "proofrun-ship-check",
      target: truncate(target, 56),
      verdict,
      healthScore,
      grade,
      minScore: null,
      scoreDelta: null,
      baselineScore: null,
      routeCount: pillars.length || 1,
      surfaceCount: Number(m.totalIssues ?? failing.length),
      totalIssues: Math.max(counts.blocker + counts.major + counts.minor, Number(m.totalIssues ?? 0)),
      counts,
      topIssues: flagged.slice(0, 3),
      gitSha,
      capturedDate
    };
  }
  const isUrlCheck = m.kind === "proofrun-url-check" || (Array.isArray(m.steps) && !Array.isArray(m.routes) && !Array.isArray(m.surfaces));
  const isAudit = !isUrlCheck && (m.kind === "proofrun-site-audit" || Array.isArray(m.routes));
  const urlCheckSurfaces = isUrlCheck
    ? (Array.isArray(m.steps) ? m.steps : []).map((step, idx) => {
        const issues = [];
        if (step?.pixelCheck?.isBlank) {
          issues.push({ kind: "blank", titleKo: "빈 화면(흰 화면/단색)", titleEn: "Blank or single-color screen" });
        }
        const leakedSecretCount = Number(step?.domAudit?.leakedSecretCount ?? step?.leakedSecretCount ?? 0);
        if (leakedSecretCount > 0) {
          const first = (step?.domAudit?.leakedSecrets ?? step?.leakedSecrets)?.[0];
          issues.push({
            kind: "leaked-secret",
            titleKo: first ? `클라이언트 노출 시크릿 (${first.provider})` : `클라이언트 노출 시크릿 ${leakedSecretCount}건`,
            titleEn: first ? `Exposed client secret (${first.provider})` : `${leakedSecretCount} exposed client secret(s)`
          });
        }
        const insecureFormCount = Number(step?.domAudit?.insecureFormCount ?? step?.insecureFormCount ?? 0);
        if (insecureFormCount > 0) {
          const first = (step?.domAudit?.insecureForms ?? step?.insecureForms)?.[0];
          issues.push({
            kind: "insecure-form",
            titleKo: first ? `비보안 HTTP 폼 (${first.selector})` : `비보안 HTTP 폼 ${insecureFormCount}건`,
            titleEn: first ? `Insecure HTTP form (${first.selector})` : `${insecureFormCount} insecure HTTP form(s)`
          });
        }
        if (Number(step?.overflowPx ?? 0) > 0) {
          issues.push({ kind: "overflow", titleKo: `가로 넘침 +${step.overflowPx}px`, titleEn: `Horizontal overflow +${step.overflowPx}px` });
        }
        if (Number(step?.brokenImages ?? 0) > 0) {
          issues.push({ kind: "broken-image", titleKo: `깨진 이미지 ${step.brokenImages}건`, titleEn: `${step.brokenImages} broken image(s)` });
        }
        const kbTrapCount = Number(step?.domAudit?.keyboardTrapCount ?? step?.keyboardTrapCount ?? 0);
        if (kbTrapCount > 0) {
          issues.push({ kind: "keyboard-trap", titleKo: `키보드 포커스 트랩 ${kbTrapCount}건`, titleEn: `${kbTrapCount} keyboard focus trap(s)` });
        }
        if (Number(step?.httpStatus ?? 0) >= 400 || Number(step?.networkFailureCount ?? 0) > 0) {
          issues.push({ kind: "network", titleKo: "네트워크/HTTP 오류", titleEn: "Network / HTTP failure" });
        }
        if (Number(step?.consoleCount ?? 0) > 0) {
          issues.push({ kind: "console", titleKo: `콘솔 오류 ${step.consoleCount}건`, titleEn: `${step.consoleCount} console event(s)` });
        }
        if (issues.length === 0 && step?.status && step.status !== "PASSED") {
          issues.push({ kind: "step-error", titleKo: step.error || `${step.id || `단계 ${idx + 1}`} 실패`, titleEn: step.error || `Step ${step.id || idx + 1} failed` });
        }
        return { id: step?.id || `step-${idx + 1}`, issues };
      })
    : null;
  const routes = isAudit && Array.isArray(m.routes)
    ? m.routes
    : [{ route: "/", surfaces: urlCheckSurfaces ?? (Array.isArray(m.surfaces) ? m.surfaces : []) }];

  const counts = { blocker: 0, major: 0, minor: 0 };
  const topIssues = [];
  const seenLabels = new Set();
  let surfaceCount = 0;
  let penaltyTotal = 0;

  for (const r of routes) {
    const surfaces = Array.isArray(r.surfaces) ? r.surfaces : [];
    surfaceCount += surfaces.length;
    for (const s of surfaces) {
      for (const iss of s.issues ?? []) {
        const kind = String(iss.kind ?? "issue");
        const sev = classifySeverity(kind);
        counts[sev] += 1;
        penaltyTotal += ISSUE_PENALTY[kind] ?? 8;
        const label = (isKo ? (iss.titleKo || iss.titleEn) : (iss.titleEn || iss.titleKo)) || iss.raw || kind;
        const prefix = isAudit && routes.length > 1 ? `${r.route} · ` : "";
        const full = `${prefix}${label}`;
        if (!seenLabels.has(full)) {
          seenLabels.add(full);
          topIssues.push({ severity: sev, kind, text: truncate(full, 68) });
        }
      }
    }
  }

  const order = { blocker: 0, major: 1, minor: 2 };
  topIssues.sort((a, b) => order[a.severity] - order[b.severity]);

  const computedScore = Math.max(0, Math.min(100, Math.round(100 - penaltyTotal)));
  const healthScore = typeof m.healthScore === "number" ? Math.max(0, Math.min(100, Math.round(m.healthScore))) : computedScore;
  const grade = typeof m.grade === "string" && m.grade
    ? m.grade
    : (healthScore >= 90 ? "A" : (healthScore >= 75 ? "B" : (healthScore >= 55 ? "C" : "F")));
  const fallbackVerdict = m.status
    ? (String(m.status).toUpperCase() === "PASSED" && counts.blocker + counts.major + counts.minor === 0 ? "PASS" : "FAIL")
    : (healthScore === 100 && counts.blocker + counts.major + counts.minor === 0 ? "PASS" : "FAIL");
  const verdict = String(m.verdict ?? fallbackVerdict).toUpperCase();
  const target = String(m.afterOrigin || m.afterUrl || m.afterLabel || m.url || m.steps?.[0]?.url || m.flowName || m.startUrl || "Local UI Verification");
  const gitSha = m.fingerprint?.gitHead ? String(m.fingerprint.gitHead).slice(0, 8) : null;
  const capturedDate = m.capturedAt ? String(m.capturedAt).slice(0, 10) : new Date().toISOString().slice(0, 10);

  return {
    kind: isUrlCheck ? "proofrun-url-check" : (m.kind === "proofrun-flow-result" ? "proofrun-flow-result" : (isAudit ? "proofrun-site-audit" : "proofrun-visual-compare")),
    target: truncate(target, 56),
    verdict,
    healthScore,
    grade,
    minScore: typeof m.minScore === "number" ? m.minScore : null,
    scoreDelta: typeof m.scoreComparison?.overallDelta === "number" ? m.scoreComparison.overallDelta : null,
    baselineScore: typeof m.scoreComparison?.baselineScore === "number" ? m.scoreComparison.baselineScore : null,
    routeCount: routes.length,
    surfaceCount,
    totalIssues: counts.blocker + counts.major + counts.minor,
    counts,
    topIssues: topIssues.slice(0, 3),
    gitSha,
    capturedDate
  };
}

export function renderShareableQaCardSvg(manifest, {
  lang = "ko",
  theme = "light",
  brand = null,
  client = null
} = {}) {
  const isKo = lang !== "en";
  const isDark = theme === "dark";
  const data = extractCardMetrics(manifest, { lang });
  const resolvedBrand = String(brand || manifest?.branding?.brand || manifest?.brand || "ProofRun").trim() || "ProofRun";
  const resolvedClient = String(client || manifest?.branding?.client || "").trim() || null;

  const palette = isDark
    ? {
        bg: "#0f1419",
        panel: "#171d24",
        track: "#26303c",
        line: "#2d3744",
        ink: "#f3f6fa",
        muted: "#94a3b8",
        pass: "#34d399",
        passBg: "#0f2e25",
        warn: "#fbbf24",
        warnBg: "#332510",
        fail: "#f87171",
        failBg: "#33171a",
        accent: "#60a5fa"
      }
    : {
        bg: "#f8fafc",
        panel: "#ffffff",
        track: "#e5e8eb",
        line: "#e2e8f0",
        ink: "#191f28",
        muted: "#596574",
        pass: "#047857",
        passBg: "#ecfdf5",
        warn: "#b45309",
        warnBg: "#fffbeb",
        fail: "#c62828",
        failBg: "#fef2f2",
        accent: "#1b64da"
      };

  const scoreColor = data.healthScore >= 90 ? palette.pass : (data.healthScore >= 70 ? palette.warn : palette.fail);
  const verdictBg = data.verdict === "PASS" ? palette.passBg : palette.failBg;
  const verdictFg = data.verdict === "PASS" ? palette.pass : palette.fail;

  const radius = 84;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - data.healthScore / 100);

  const safeBrand = escapeXml(truncate(resolvedClient ? `${resolvedBrand} · ${resolvedClient}` : resolvedBrand, 36));
  const safeTarget = escapeXml(data.target);
  const metaRight = escapeXml([
    data.gitSha ? `git ${data.gitSha}` : null,
    data.capturedDate,
    data.minScore !== null ? `gate >= ${data.minScore}` : null
  ].filter(Boolean).join("  ·  "));

  const lblSubtitle = escapeXml(isKo ? "자동 시각·접근성·런타임 QA 검증 카드" : "Automated Visual, WCAG & Runtime QA Card");
  const lblRoutes = escapeXml(isKo ? "검증 경로" : "Routes");
  const lblSurfaces = escapeXml(isKo ? "화면 서피스" : "Surfaces");
  const lblFindings = escapeXml(isKo ? "심각도 분포" : "Severity Breakdown");
  const lblTopTitle = escapeXml(
    data.topIssues.length > 0
      ? (isKo ? "핵심 감지 항목" : "Top Detected Findings")
      : (isKo ? "검증 결과" : "Verification Summary")
  );

  const sevMeta = {
    blocker: { bg: palette.failBg, fg: palette.fail, label: "BLOCKER" },
    major: { bg: palette.warnBg, fg: palette.warn, label: "MAJOR" },
    minor: { bg: isDark ? "#17253d" : "#eff6ff", fg: palette.accent, label: "MINOR" }
  };

  let findingsRows = "";
  if (data.topIssues.length === 0) {
    const cleanMsg = escapeXml(
      isKo
        ? "차단할 레이아웃 깨짐, WCAG 대비 부족, 콘솔·네트워크 오류가 감지되지 않았습니다."
        : "Zero blocking layout, WCAG contrast, console, or network defects detected."
    );
    findingsRows = `
    <rect x="430" y="370" width="710" height="72" rx="14" fill="${palette.passBg}" stroke="${palette.pass}" stroke-opacity="0.3"/>
    <circle cx="468" cy="406" r="14" fill="${palette.pass}"/>
    <path d="M462 406 L466 410 L475 401" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="496" y="411" font-size="17" font-weight="600" fill="${palette.pass}">${cleanMsg}</text>`;
  } else {
    findingsRows = data.topIssues.map((item, idx) => {
      const y = 362 + idx * 58;
      const sm = sevMeta[item.severity] || sevMeta.minor;
      return `
    <rect x="430" y="${y}" width="710" height="48" rx="11" fill="${palette.bg}" stroke="${palette.line}"/>
    <rect x="444" y="${y + 11}" width="84" height="26" rx="13" fill="${sm.bg}"/>
    <text x="486" y="${y + 28}" text-anchor="middle" font-size="11.5" font-weight="800" fill="${sm.fg}">${sm.label}</text>
    <text x="542" y="${y + 29}" font-size="16" font-weight="600" fill="${palette.ink}">${escapeXml(item.text)}</text>`;
    }).join("");
  }

  const deltaLabel = data.scoreDelta !== null
    ? `${data.scoreDelta > 0 ? `+${data.scoreDelta}` : data.scoreDelta} pts${data.baselineScore !== null ? ` vs ${data.baselineScore}` : ""}`
    : null;
  const deltaBg = data.scoreDelta > 0 ? palette.passBg : (data.scoreDelta < 0 ? palette.failBg : palette.track);
  const deltaFg = data.scoreDelta > 0 ? palette.pass : (data.scoreDelta < 0 ? palette.fail : palette.muted);
  const deltaPill = deltaLabel
    ? `\n  <rect x="144" y="448" width="170" height="26" rx="13" fill="${deltaBg}"/>\n  <text x="229" y="466" text-anchor="middle" font-size="13" font-weight="800" fill="${deltaFg}">${escapeXml(deltaLabel)}</text>`
    : "";
  const totalIssuesY = deltaLabel ? 506 : 492;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${safeBrand} QA Verification Card — ${data.verdict} ${data.healthScore}/100 (${escapeXml(data.grade)})">
  <defs>
    <style>
      text { font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard", "Segoe UI", system-ui, sans-serif; }
      .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    </style>
  </defs>
  <rect width="1200" height="630" fill="${palette.bg}"/>
  <rect x="28" y="28" width="1144" height="574" rx="26" fill="${palette.panel}" stroke="${palette.line}" stroke-width="2"/>

  <!-- Header -->
  <rect x="64" y="64" width="38" height="38" rx="10" fill="${palette.accent}"/>
  <path d="M74 83.5 L80.5 90 L93 76.5" fill="none" stroke="#ffffff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="116" y="84" font-size="22" font-weight="800" fill="${palette.ink}">${safeBrand}</text>
  <text x="116" y="105" font-size="14" font-weight="500" fill="${palette.muted}">${lblSubtitle}</text>

  <rect x="990" y="64" width="146" height="42" rx="21" fill="${verdictBg}" stroke="${verdictFg}" stroke-opacity="0.35"/>
  <circle cx="1020" cy="85" r="6" fill="${verdictFg}"/>
  <text x="1038" y="91" font-size="17" font-weight="800" fill="${verdictFg}">${escapeXml(data.verdict)}</text>

  <line x1="64" y1="128" x2="1136" y2="128" stroke="${palette.line}" stroke-width="1.5"/>

  <!-- Target Row -->
  <text x="64" y="166" font-size="23" font-weight="700" fill="${palette.ink}">${safeTarget}</text>
  <text x="1136" y="164" text-anchor="end" font-size="14" font-weight="500" fill="${palette.muted}" class="mono">${metaRight}</text>

  <!-- Left Score Ring Card -->
  <rect x="64" y="196" width="330" height="338" rx="20" fill="${palette.bg}" stroke="${palette.line}"/>
  <g transform="translate(229, 342)">
    <circle r="${radius}" fill="none" stroke="${palette.track}" stroke-width="16"/>
    <circle r="${radius}" fill="none" stroke="${scoreColor}" stroke-width="16" stroke-linecap="round"
      stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}"
      transform="rotate(-90)"/>
    <text y="6" text-anchor="middle" font-size="58" font-weight="800" fill="${palette.ink}">${data.healthScore}</text>
    <text y="34" text-anchor="middle" font-size="15" font-weight="700" fill="${palette.muted}">/ 100  ·  GRADE ${escapeXml(data.grade)}</text>
  </g>${deltaPill}
  <text x="229" y="${totalIssuesY}" text-anchor="middle" font-size="15" font-weight="700" fill="${scoreColor}">${escapeXml(isKo ? `총 감지 이슈 ${data.totalIssues}건` : `${data.totalIssues} Total Issues`)}</text>

  <!-- Right KPI Strip -->
  <rect x="430" y="196" width="160" height="106" rx="16" fill="${palette.bg}" stroke="${palette.line}"/>
  <text x="452" y="226" font-size="13.5" font-weight="600" fill="${palette.muted}">${lblRoutes}</text>
  <text x="452" y="276" font-size="38" font-weight="800" fill="${palette.ink}">${data.routeCount}</text>

  <rect x="606" y="196" width="160" height="106" rx="16" fill="${palette.bg}" stroke="${palette.line}"/>
  <text x="628" y="226" font-size="13.5" font-weight="600" fill="${palette.muted}">${lblSurfaces}</text>
  <text x="628" y="276" font-size="38" font-weight="800" fill="${palette.ink}">${data.surfaceCount}</text>

  <rect x="782" y="196" width="358" height="106" rx="16" fill="${palette.bg}" stroke="${palette.line}"/>
  <text x="804" y="226" font-size="13.5" font-weight="600" fill="${palette.muted}">${lblFindings}</text>
  <rect x="804" y="246" width="100" height="34" rx="17" fill="${palette.failBg}"/>
  <text x="854" y="268" text-anchor="middle" font-size="14" font-weight="800" fill="${palette.fail}">B ${data.counts.blocker}</text>
  <rect x="914" y="246" width="100" height="34" rx="17" fill="${palette.warnBg}"/>
  <text x="964" y="268" text-anchor="middle" font-size="14" font-weight="800" fill="${palette.warn}">M ${data.counts.major}</text>
  <rect x="1024" y="246" width="96" height="34" rx="17" fill="${isDark ? "#17253d" : "#eff6ff"}"/>
  <text x="1072" y="268" text-anchor="middle" font-size="14" font-weight="800" fill="${palette.accent}">m ${data.counts.minor}</text>

  <!-- Top Findings -->
  <text x="430" y="344" font-size="16" font-weight="700" fill="${palette.ink}">${lblTopTitle}</text>
  ${findingsRows}

  <!-- Footer -->
  <line x1="64" y1="552" x2="1136" y2="552" stroke="${palette.line}" stroke-width="1"/>
  <text x="64" y="582" font-size="13.5" font-weight="600" fill="${palette.muted}">Verified with ProofRun · Zero-Install Chrome CDP Visual &amp; WCAG QA</text>
  <text x="1136" y="582" text-anchor="end" font-size="13.5" font-weight="600" fill="${palette.accent}" class="mono">solve-for-x-labs.github.io/proofrun</text>
</svg>
`;
}

export async function generateCardFromFile(manifestPath, {
  repo = null,
  outPath = null,
  lang = "ko",
  theme = "light",
  brand = null,
  client = null
} = {}) {
  const absRepo = repo ? resolve(repo) : null;
  const absIn = absRepo ? resolve(absRepo, String(manifestPath)) : resolve(manifestPath);
  const manifest = JSON.parse(await readFile(absIn, "utf8"));
  const metrics = extractCardMetrics(manifest, { lang });
  const svg = renderShareableQaCardSvg(manifest, { lang, theme, brand, client });
  let writtenPath = null;
  if (outPath) {
    writtenPath = absRepo ? resolve(absRepo, String(outPath)) : resolve(outPath);
    await mkdir(dirname(writtenPath), { recursive: true });
    await writeFile(writtenPath, svg, "utf8");
  }
  return { svg, outPath: writtenPath, metrics };
}
