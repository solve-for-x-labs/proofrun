/**
 * Pure-Node zero-dependency defect screenshot annotator.
 * Renders crisp severity-colored bounding boxes + numbered pin badges (#1..#10)
 * directly onto PNG buffers so non-developers, PR comments, Slack, and HTML reports
 * immediately pinpoint every visual/accessibility defect without DevTools.
 */
import { decodePng, encodePngRgba } from "./png-pixel.mjs";

const SEVERITY_COLORS = {
  blocker: { r: 220, g: 38, b: 38 }, // #dc2626 red
  major: { r: 217, g: 119, b: 6 },   // #d97706 amber
  minor: { r: 37, g: 99, b: 235 }    // #2563eb blue
};

// Crisp 5x7 pixel bitmap glyphs for digits 0-9 and '#'
const GLYPHS = {
  "#": [
    "01010",
    "11111",
    "01010",
    "01010",
    "11111",
    "01010",
    "00000"
  ],
  "0": [
    "01110",
    "10001",
    "10011",
    "10101",
    "11001",
    "10001",
    "01110"
  ],
  "1": [
    "00100",
    "01100",
    "00100",
    "00100",
    "00100",
    "00100",
    "01110"
  ],
  "2": [
    "01110",
    "10001",
    "00001",
    "00110",
    "01000",
    "10000",
    "11111"
  ],
  "3": [
    "11110",
    "00001",
    "00001",
    "01110",
    "00001",
    "00001",
    "11110"
  ],
  "4": [
    "00010",
    "00110",
    "01010",
    "10010",
    "11111",
    "00010",
    "00010"
  ],
  "5": [
    "11111",
    "10000",
    "11110",
    "00001",
    "00001",
    "10001",
    "01110"
  ],
  "6": [
    "01110",
    "10000",
    "11110",
    "10001",
    "10001",
    "10001",
    "01110"
  ],
  "7": [
    "11111",
    "00001",
    "00010",
    "00100",
    "01000",
    "01000",
    "01000"
  ],
  "8": [
    "01110",
    "10001",
    "10001",
    "01110",
    "10001",
    "10001",
    "01110"
  ],
  "9": [
    "01110",
    "10001",
    "10001",
    "01111",
    "00001",
    "00001",
    "01110"
  ]
};

function validRect(rect) {
  return Boolean(
    rect &&
    typeof rect === "object" &&
    Number.isFinite(Number(rect.x)) &&
    Number.isFinite(Number(rect.y)) &&
    Number.isFinite(Number(rect.width)) &&
    Number.isFinite(Number(rect.height)) &&
    Number(rect.width) > 0 &&
    Number(rect.height) > 0
  );
}

/**
 * Extracts prioritized, deduplicated defect annotations with bounding rects
 * from a surface's domAudit object.
 */
export function collectDefectAnnotations(domAudit, { maxAnnotations = 10 } = {}) {
  if (!domAudit || typeof domAudit !== "object") return [];
  const cap = Math.max(1, Math.min(20, Number(maxAnnotations) || 10));
  const raw = [];

  const pushGroup = (items, kind, severity, describeKo, describeEn) => {
    for (const item of Array.isArray(items) ? items : []) {
      if (!validRect(item?.rect)) continue;
      raw.push({
        kind,
        severity,
        selector: String(item.selector ?? item.tag ?? kind),
        labelKo: describeKo(item),
        labelEn: describeEn(item),
        rect: {
          x: Math.round(Number(item.rect.x)),
          y: Math.round(Number(item.rect.y)),
          width: Math.round(Number(item.rect.width)),
          height: Math.round(Number(item.rect.height))
        }
      });
    }
  };

  // Priority 1: Blocker defects (directly break user flows / trust)
  pushGroup(
    domAudit.occludedCtas,
    "cta-occluded",
    "blocker",
    (i) => `가려진 버튼 (${i.text || i.selector}) — ${i.occludedBy} 아래에 가려짐`,
    (i) => `Blocked button (${i.text || i.selector}) covered by ${i.occludedBy}`
  );
  pushGroup(
    domAudit.brokenCopyElements,
    "broken-copy",
    "blocker",
    (i) => `깨진 문구 "${i.token}" 노출 (${i.selector})`,
    (i) => `Leaked "${i.token}" copy rendered (${i.selector})`
  );
  pushGroup(
    domAudit.insecureForms,
    "insecure-form",
    "blocker",
    (i) => `비보안 HTTP 폼 전송 (${i.selector} -> ${i.action})`,
    (i) => `Insecure HTTP form action (${i.selector} -> ${i.action})`
  );

  // Priority 2: Major usability / readability defects
  pushGroup(
    domAudit.lowContrastElements,
    "low-contrast",
    "major",
    (i) => `글자 대비 부족 ${i.contrastRatio}:1 < ${i.requiredRatio}:1 (${i.selector})`,
    (i) => `Low text contrast ${i.contrastRatio}:1 < ${i.requiredRatio}:1 (${i.selector})`
  );
  pushGroup(
    domAudit.clippedElements,
    "text-clipped",
    "major",
    (i) => `텍스트 잘림 +${i.overflowPx}px (${i.selector})`,
    (i) => `Clipped text +${i.overflowPx}px (${i.selector})`
  );
  pushGroup(
    domAudit.deadLinks,
    "dead-link",
    "major",
    (i) => `죽은 링크 href="${i.href}" (${i.text || i.selector})`,
    (i) => `Dead link href="${i.href}" (${i.text || i.selector})`
  );
  pushGroup(
    domAudit.unlabeledControls,
    "unlabeled-control",
    "major",
    (i) => `접근성 라벨 누락 (${i.selector})`,
    (i) => `Missing accessible label (${i.selector})`
  );

  // Priority 3: Minor polish / accessibility completeness
  pushGroup(
    domAudit.smallTargets,
    "small-target",
    "minor",
    (i) => `작은 터치 영역 ${i.width}×${i.height}px (${i.selector})`,
    (i) => `Undersized touch target ${i.width}×${i.height}px (${i.selector})`
  );
  pushGroup(
    domAudit.missingAltImages,
    "missing-alt",
    "minor",
    (i) => `이미지 alt 누락 (${i.selector})`,
    (i) => `Image missing alt attribute (${i.selector})`
  );
  pushGroup(
    domAudit.missingFocusOutlines,
    "focus-outline",
    "minor",
    (i) => `키보드 포커스 링 제거됨 (${i.selector})`,
    (i) => `Keyboard focus outline removed (${i.selector})`
  );
  pushGroup(
    (domAudit.keyboardTraps ?? []).map((t) => ({ ...t, rect: t.bbox || t.rect })).filter((t) => t.rect),
    "keyboard-trap",
    "major",
    (i) => `키보드 포커스 트랩 (${i.selector})`,
    (i) => `Keyboard focus trap (${i.selector})`
  );
  pushGroup(
    domAudit.missingAutocompleteInputs,
    "form-missing-autocomplete",
    "minor",
    (i) => `autocomplete="${i.suggestedAutocomplete}" 누락 (${i.selector})`,
    (i) => `Missing autocomplete="${i.suggestedAutocomplete}" (${i.selector})`
  );
  pushGroup(
    domAudit.slopFindings,
    "slop",
    "minor",
    (i) => i.detailKo || `화면 군더더기 · ${i.selector}`,
    (i) => i.detailEn || `UI clutter · ${i.selector}`
  );
  if (domAudit.webVitals?.lcpRect && (domAudit.webVitals.lcpLazyLoaded || (typeof domAudit.webVitals.lcpMs === "number" && domAudit.webVitals.lcpMs > 2500))) {
    const wv = domAudit.webVitals;
    const isLazy = Boolean(wv.lcpLazyLoaded);
    pushGroup(
      [{ selector: wv.lcpElement || "img", rect: wv.lcpRect, lcpMs: wv.lcpMs }],
      isLazy ? "lcp-lazy-loaded" : "lcp-slow",
      isLazy ? "minor" : "major",
      (i) => isLazy ? `LCP 이미지 loading="lazy" 오적용 (${i.selector})` : `LCP 지연 ${i.lcpMs}ms (${i.selector})`,
      (i) => isLazy ? `LCP image uses loading="lazy" (${i.selector})` : `Slow LCP ${i.lcpMs}ms (${i.selector})`
    );
  }

  const deduped = [];
  const seen = new Set();
  for (const item of raw) {
    const key = `${item.kind}|${item.selector}|${item.rect.x},${item.rect.y},${item.rect.width},${item.rect.height}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({
      index: deduped.length + 1,
      ...item
    });
    if (deduped.length >= cap) break;
  }

  return deduped;
}

function blendPixel(rgba, width, height, x, y, r, g, b, alpha) {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const idx = (y * width + x) * 4;
  if (alpha >= 0.999) {
    rgba[idx] = r;
    rgba[idx + 1] = g;
    rgba[idx + 2] = b;
    rgba[idx + 3] = 255;
    return;
  }
  const inv = 1 - alpha;
  rgba[idx] = Math.round(r * alpha + rgba[idx] * inv);
  rgba[idx + 1] = Math.round(g * alpha + rgba[idx + 1] * inv);
  rgba[idx + 2] = Math.round(b * alpha + rgba[idx + 2] * inv);
  rgba[idx + 3] = 255;
}

function fillRect(rgba, width, height, x0, y0, w, h, color, alpha = 1) {
  const startX = Math.max(0, Math.floor(x0));
  const startY = Math.max(0, Math.floor(y0));
  const endX = Math.min(width, Math.ceil(x0 + w));
  const endY = Math.min(height, Math.ceil(y0 + h));
  for (let y = startY; y < endY; y += 1) {
    for (let x = startX; x < endX; x += 1) {
      blendPixel(rgba, width, height, x, y, color.r, color.g, color.b, alpha);
    }
  }
}

function strokeRect(rgba, width, height, x0, y0, w, h, thickness, color) {
  const t = Math.max(1, Math.round(thickness));
  // Top & Bottom bars
  fillRect(rgba, width, height, x0, y0, w, t, color, 1);
  fillRect(rgba, width, height, x0, y0 + h - t, w, t, color, 1);
  // Left & Right bars
  fillRect(rgba, width, height, x0, y0, t, h, color, 1);
  fillRect(rgba, width, height, x0 + w - t, y0, t, h, color, 1);
}

function drawBadgeLabel(rgba, width, height, text, bx, by, scale, bgColor) {
  const glyphW = 5 * scale;
  const glyphH = 7 * scale;
  const gap = scale;
  const padX = 4 * scale;
  const padY = 3 * scale;
  const chars = [...String(text)];
  const badgeW = padX * 2 + chars.length * glyphW + Math.max(0, chars.length - 1) * gap;
  const badgeH = padY * 2 + glyphH;

  const clampedX = Math.max(2, Math.min(width - badgeW - 2, Math.round(bx)));
  const clampedY = Math.max(2, Math.min(height - badgeH - 2, Math.round(by)));

  // White 1px halo so badges pop cleanly on dark or red backgrounds
  fillRect(rgba, width, height, clampedX - 1, clampedY - 1, badgeW + 2, badgeH + 2, { r: 255, g: 255, b: 255 }, 1);
  fillRect(rgba, width, height, clampedX, clampedY, badgeW, badgeH, bgColor, 1);

  let cursorX = clampedX + padX;
  const cursorY = clampedY + padY;
  const white = { r: 255, g: 255, b: 255 };
  for (const ch of chars) {
    const pattern = GLYPHS[ch];
    if (pattern) {
      for (let row = 0; row < pattern.length; row += 1) {
        const line = pattern[row];
        for (let col = 0; col < line.length; col += 1) {
          if (line[col] === "1") {
            fillRect(rgba, width, height, cursorX + col * scale, cursorY + row * scale, scale, scale, white, 1);
          }
        }
      }
    }
    cursorX += glyphW + gap;
  }
}

/**
 * Renders severity-colored bounding boxes and numbered #1..#N badges directly
 * onto a PNG screenshot buffer.
 */
export function renderAnnotatedDefectPng(pngBuffer, annotations, { viewport = null } = {}) {
  const decoded = decodePng(pngBuffer);
  const { width, height } = decoded;
  const rgba = new Uint8Array(decoded.rgba);
  const items = Array.isArray(annotations) ? annotations.filter((a) => validRect(a?.rect)) : [];

  const scaleX = viewport?.width > 0 ? width / viewport.width : 1;
  const scaleY = viewport?.height > 0 ? height / viewport.height : 1;
  const strokeW = Math.max(2, Math.round(2.5 * Math.max(1, scaleX)));
  const fontScale = width >= 900 ? 2 : 1;

  for (const item of items) {
    const color = SEVERITY_COLORS[item.severity] ?? SEVERITY_COLORS.major;
    const rx = Math.max(0, Math.min(width - 4, Math.round(item.rect.x * scaleX)));
    const ry = Math.max(0, Math.min(height - 4, Math.round(item.rect.y * scaleY)));
    const rw = Math.max(8, Math.min(width - rx, Math.round(item.rect.width * scaleX)));
    const rh = Math.max(8, Math.min(height - ry, Math.round(item.rect.height * scaleY)));

    // Subtle translucent highlight inside the defect box
    fillRect(rgba, width, height, rx, ry, rw, rh, color, 0.14);
    // White outer halo + crisp severity border
    strokeRect(rgba, width, height, Math.max(0, rx - 1), Math.max(0, ry - 1), Math.min(width - Math.max(0, rx - 1), rw + 2), Math.min(height - Math.max(0, ry - 1), rh + 2), 1, { r: 255, g: 255, b: 255 });
    strokeRect(rgba, width, height, rx, ry, rw, rh, strokeW, color);

    const badgeH = 13 * fontScale;
    const badgeY = ry >= badgeH + 4 ? ry - badgeH - 2 : ry + 2;
    drawBadgeLabel(rgba, width, height, `#${item.index}`, rx, badgeY, fontScale, color);
  }

  return {
    pngBuffer: encodePngRgba(width, height, rgba),
    width,
    height,
    annotationCount: items.length,
    annotations: items
  };
}
