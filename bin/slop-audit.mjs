/**
 * Zero-dependency deterministic AI Slop & UI Focus Auditor (`bin/slop-audit.mjs`).
 *
 * Philosophy: "Proof, not vibes. — Don't let AI ship blind."
 * High-precision, zero-LLM-cost checks for the 5 most common AI-generated UI clutter
 * and placeholder mistakes, plus static HTML simplicity linting for CI gates.
 */

export const SLOP_KINDS = Object.freeze(new Set([
  "slop-placeholder-copy",
  "slop-raw-syntax-leak",
  "slop-parenthetical-ui",
  "slop-pill-clutter",
  "slop-duplicate-cards"
]));

export const SLOP_PENALTIES = Object.freeze({
  "slop-placeholder-copy": 6,
  "slop-raw-syntax-leak": 8,
  "slop-parenthetical-ui": 4,
  "slop-pill-clutter": 4,
  "slop-duplicate-cards": 4
});

const PLACEHOLDER_RULES = [
  { token: "Lorem ipsum", re: /\blorem\s+ipsum\b/i },
  { token: "Acme Corp", re: /\bacme\s+(?:corp|inc|co|labs?)\b/i },
  { token: "John Doe", re: /\b(?:john|jane)\s+doe\b/i },
  { token: "PayFlow", re: /\bpayflow\b/i },
  { token: "TODO", re: /\b(?:TODO|FIXME|TBD)\s*[:\-]\s*\S/ },
  { token: "placeholder", re: /\[\s*(?:insert|replace|todo|placeholder|your\s+[a-z0-9\s]{2,24})\s*\]/i },
  { token: "insert copy", re: /\b(?:insert|replace)\s+(?:your\s+)?(?:title|headline|copy|text|logo|image)\s+here\b/i }
];

const RAW_SYNTAX_RULES = [
  { token: "**markdown**", re: /\*\*[^*\n]{2,60}\*\*/ },
  { token: "{{template}}", re: /\{\{\s*[a-zA-Z0-9_.-]{1,40}\s*\}\}/ },
  { token: "${expr}", re: /\$\{\s*[a-zA-Z_$][a-zA-Z0-9_$.()[\]]{0,40}\s*\}/ },
  { token: "## heading", re: /^#{2,4}\s+\S/ }
];

// Matches explanatory parenthetical text in interactive UI controls or headings
// while ignoring pure numeric counts like "(3)" or "(12)" and copyright "(c)".
const PARENTHETICAL_UI_RE = /\(([^()]{2,42})\)/g;
const HARMLESS_PAREN_CONTENT_RE = /^(?:[0-9+\-,./%×x\s]+|c|r|tm|sm|en|ko)$/i;

function normalizeText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function cleanRect(rect) {
  if (!rect || typeof rect !== "object") return undefined;
  const width = Math.round(Number(rect.width));
  const height = Math.round(Number(rect.height));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined;
  return {
    x: Math.round(Number(rect.x || 0)),
    y: Math.round(Number(rect.y || 0)),
    width,
    height
  };
}

function findParentheticalLabel(text) {
  const clean = normalizeText(text);
  if (!clean || clean.length > 96) return null;
  PARENTHETICAL_UI_RE.lastIndex = 0;
  let match;
  while ((match = PARENTHETICAL_UI_RE.exec(clean)) !== null) {
    const inner = match[1].trim();
    if (!inner || HARMLESS_PAREN_CONTENT_RE.test(inner)) continue;
    // Require at least 2 alphabetic or Hangul characters so numeric/symbol tokens never trigger
    if (!/[A-Za-z가-힣]{2}/.test(inner)) continue;
    return match[0];
  }
  return null;
}

/**
 * Classifies browser-extracted UI signals into high-precision AI Slop / Clutter findings.
 */
export function classifySlopFindings(signals = {}, { pillThreshold = 7 } = {}) {
  const findings = [];
  const seen = new Set();

  const pushFinding = (entry) => {
    const key = `${entry.kind}|${entry.selector}|${entry.token || ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(entry);
  };

  const uiLabels = Array.isArray(signals?.uiLabels) ? signals.uiLabels : [];
  const bodyTexts = Array.isArray(signals?.bodyTexts) ? signals.bodyTexts : [];
  const allTexts = [...uiLabels, ...bodyTexts];

  // 1) Placeholder / template copy leak
  let placeholderHits = 0;
  for (const item of allTexts) {
    if (placeholderHits >= 6) break;
    const text = normalizeText(item?.text);
    if (!text) continue;
    for (const rule of PLACEHOLDER_RULES) {
      if (!rule.re.test(text)) continue;
      placeholderHits += 1;
      const selector = String(item?.selector || item?.tag || "text");
      const rect = cleanRect(item?.rect);
      pushFinding({
        kind: "slop-placeholder-copy",
        severity: "major",
        selector,
        token: rule.token,
        text: text.slice(0, 90),
        detailKo: `더미 문구 "${rule.token}"가 화면에 그대로 노출됨 · ${selector}`,
        detailEn: `Placeholder copy "${rule.token}" left visible in ${selector}`,
        ...(rect ? { rect } : {})
      });
      break;
    }
  }

  // 2) Raw markdown or template syntax leak
  let syntaxHits = 0;
  for (const item of allTexts) {
    if (syntaxHits >= 6) break;
    const text = normalizeText(item?.text);
    if (!text) continue;
    for (const rule of RAW_SYNTAX_RULES) {
      const m = text.match(rule.re);
      if (!m) continue;
      syntaxHits += 1;
      const selector = String(item?.selector || item?.tag || "text");
      const rect = cleanRect(item?.rect);
      pushFinding({
        kind: "slop-raw-syntax-leak",
        severity: "major",
        selector,
        token: m[0].slice(0, 40),
        text: text.slice(0, 90),
        detailKo: `렌더링되지 않은 구문 "${m[0].slice(0, 32)}" 노출 · ${selector}`,
        detailEn: `Unrendered syntax "${m[0].slice(0, 32)}" leaked in ${selector}`,
        ...(rect ? { rect } : {})
      });
      break;
    }
  }

  // 3) Explanatory parenthetical clutter inside buttons, tabs, links, summaries, and headings
  let parenHits = 0;
  for (const item of uiLabels) {
    if (parenHits >= 6) break;
    const text = normalizeText(item?.text);
    const hit = findParentheticalLabel(text);
    if (!hit) continue;
    parenHits += 1;
    const selector = String(item?.selector || item?.tag || "control");
    const rect = cleanRect(item?.rect);
    pushFinding({
      kind: "slop-parenthetical-ui",
      severity: "minor",
      selector,
      token: hit,
      text: text.slice(0, 90),
      detailKo: `UI 라벨 소괄호 군더더기 감지 · "${text.slice(0, 48)}"`,
      detailEn: `Parenthetical UI label clutter in ${selector} · "${text.slice(0, 48)}"`,
      ...(rect ? { rect } : {})
    });
  }

  // 4) Pill / badge clutter above the fold or crowded inside a single container
  const aboveFoldPillCount = Number(signals?.aboveFoldPillCount ?? 0);
  const cluster = signals?.maxSiblingPillCluster && typeof signals.maxSiblingPillCluster === "object"
    ? signals.maxSiblingPillCluster
    : null;
  const clusterCount = Number(cluster?.count ?? 0);
  const maxPills = Math.max(aboveFoldPillCount, clusterCount);
  if (maxPills >= pillThreshold) {
    const selector = String(cluster?.selector || "main");
    const rect = cleanRect(cluster?.rect);
    pushFinding({
      kind: "slop-pill-clutter",
      severity: "minor",
      selector,
      token: `${maxPills} pills`,
      text: `${maxPills} badges/chips visible`,
      detailKo: `첫 화면 배지·칩 과밀 ${maxPills}개 · 핵심 3개 이하로 축소 권장`,
      detailEn: `${maxPills} badges or chips crowded above the fold · trim to 3 or fewer`,
      ...(rect ? { rect } : {})
    });
  }

  // 5) Mechanically duplicated sibling boilerplate cards (>= 3 identical cards)
  const duplicateCards = Array.isArray(signals?.duplicateCards) ? signals.duplicateCards : [];
  for (const dup of duplicateCards.slice(0, 3)) {
    const count = Number(dup?.count ?? 0);
    if (count < 3) continue;
    const selector = String(dup?.selector || "section");
    const sample = normalizeText(dup?.sample).slice(0, 64);
    const rect = cleanRect(dup?.rect);
    pushFinding({
      kind: "slop-duplicate-cards",
      severity: "minor",
      selector,
      token: `${count}x duplicate`,
      text: sample,
      detailKo: `동일한 복붙 카드 ${count}개 반복 · ${selector}`,
      detailEn: `${count} identical copy-pasted cards repeated in ${selector}`,
      ...(rect ? { rect } : {})
    });
  }

  let focusScore = 100;
  for (const f of findings) {
    focusScore -= SLOP_PENALTIES[f.kind] ?? 4;
  }
  focusScore = Math.max(0, Math.min(100, Math.round(focusScore)));

  return {
    findings,
    focusScore,
    summary: {
      total: findings.length,
      placeholderCount: findings.filter((f) => f.kind === "slop-placeholder-copy").length,
      syntaxLeakCount: findings.filter((f) => f.kind === "slop-raw-syntax-leak").length,
      parentheticalCount: findings.filter((f) => f.kind === "slop-parenthetical-ui").length,
      pillClutterCount: findings.filter((f) => f.kind === "slop-pill-clutter").length,
      duplicateCardCount: findings.filter((f) => f.kind === "slop-duplicate-cards").length
    }
  };
}

/**
 * Generates deterministic, selector-grounded AI fix instructions for detected UI clutter.
 */
export function buildSlopFixInstructions(findings = [], { lang = "en" } = {}) {
  const isKo = lang !== "en";
  const lines = [];
  for (const f of Array.isArray(findings) ? findings.slice(0, 8) : []) {
    if (f.kind === "slop-placeholder-copy") {
      lines.push(
        isKo
          ? `  - 화면 더미 문구 교체 · \`${f.selector}\`에 남아 있는 "${f.token}" 문구를 실제 서비스 내용으로 바꾸세요.`
          : `  - Replace placeholder copy in \`${f.selector}\`: remove "${f.token}" and write real product copy.`
      );
    } else if (f.kind === "slop-raw-syntax-leak") {
      lines.push(
        isKo
          ? `  - 누수된 템플릿·마크다운 구문 수정 · \`${f.selector}\`에 그대로 보이는 "${f.token}"를 정상 렌더링되게 고치세요.`
          : `  - Fix unrendered syntax leak in \`${f.selector}\`: resolve "${f.token}" so raw template or markdown markup never renders.`
      );
    } else if (f.kind === "slop-parenthetical-ui") {
      lines.push(
        isKo
          ? `  - UI 라벨 단순화 · \`${f.selector}\`의 "${f.text}"에서 소괄호 설명을 제거하고 짧고 명확한 한 단어·한 문구로 다듬으세요.`
          : `  - Simplify parenthetical UI label in \`${f.selector}\`: rewrite "${f.text}" into a concise plain label without parentheses.`
      );
    } else if (f.kind === "slop-pill-clutter") {
      lines.push(
        isKo
          ? `  - 과잉 배지·칩 정리 · \`${f.selector}\` 주변의 장식성 칩을 핵심 2~3개만 남기고 나머지는 제거하거나 접기 영역으로 옮기세요.`
          : `  - Reduce badge and chip clutter in \`${f.selector}\`: keep at most 2 to 3 high-signal indicators and remove or collapse the rest.`
      );
    } else if (f.kind === "slop-duplicate-cards") {
      lines.push(
        isKo
          ? `  - 반복 복붙 카드 정리 · \`${f.selector}\`에 동일하게 반복된 카드를 실제 고유 내용으로 채우거나 불필요한 항목을 삭제하세요.`
          : `  - Remove duplicate boilerplate cards in \`${f.selector}\`: replace repeated placeholder items with distinct real content.`
      );
    }
  }
  return lines;
}

/**
 * Static HTML simplicity linter used by CI gates to prevent parenthetical UI clutter
 * and fake SVG wireframes from re-entering user-facing HTML surfaces.
 */
export function lintStaticHtmlSimplicity(htmlText, { label = "document.html", checkFakeWireframe = true } = {}) {
  const source = String(htmlText ?? "");
  const violations = [];

  if (checkFakeWireframe) {
    if (/\bmakeProductSvg\b/.test(source) || /\bPayFlow\b/.test(source)) {
      violations.push({
        rule: "fake-wireframe",
        label,
        detail: "Contains fake PayFlow/makeProductSvg wireframe instead of real rendered screenshots"
      });
    }
  }

  // Strip script, style, noscript, template, pre, and code blocks before inspecting visible UI tags
  const stripped = source
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "")
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, "")
    .replace(/<code\b[^>]*>[\s\S]*?<\/code>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");

  const UI_TAG_RE = /<(button|a|h1|h2|h3|summary|label|option|th|span|footer)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = UI_TAG_RE.exec(stripped)) !== null) {
    const tag = match[1].toLowerCase();
    const innerText = normalizeText(match[2].replace(/<[^>]+>/g, " "));
    if (!innerText) continue;
    const hit = findParentheticalLabel(innerText);
    if (!hit) continue;
    violations.push({
      rule: "ui-parentheses",
      label,
      tag,
      token: hit,
      text: innerText.slice(0, 96)
    });
  }

  return {
    ok: violations.length === 0,
    label,
    violations
  };
}
