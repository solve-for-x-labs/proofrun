/**
 * Safe Whitelist Auto-Explore engine & Theme Matrix normalizer for ProofRun.
 * Discovers non-destructive interactive UI states (tabs, accordions, disclosures,
 * menus, modals, theme toggles) while Fail-Closed blocking destructive or
 * transactional actions (delete, pay, checkout, logout, form submit).
 * Zero external dependencies.
 */
import { DEFAULT_SURFACES, normalizeColorScheme } from "./compare.mjs";

const DESTRUCTIVE_KEYWORD_RE =
  /\b(?:delete|remove|destroy|erase|purge|drop|pay|checkout|purchase|buy|subscribe|billing|charge|order|confirm|submit|send|post|publish|deploy|logout|log\s*out|sign\s*out|signout|revoke|reset|deactivate|terminate|unlink|disconnect|cancel\s+account|close\s+account)\b|삭제|제거|결제|구매|주문|구독|전송|제출|발행|배포|로그아웃|탈퇴|해지|초기화/i;

const THEME_KEYWORD_RE = /\b(?:theme|dark\s*mode|light\s*mode|color\s*scheme)\b|다크|라이트|테마/i;

export function normalizeThemes(input, fallbackColorScheme = null) {
  if (input === null || input === undefined || input === "") {
    return fallbackColorScheme ? [normalizeColorScheme(fallbackColorScheme)] : [null];
  }
  const rawList = Array.isArray(input) ? input : String(input).split(",");
  const out = [];
  for (const item of rawList) {
    const trimmed = String(item ?? "").trim();
    if (!trimmed) continue;
    const normalized = normalizeColorScheme(trimmed);
    if (normalized && !out.includes(normalized)) out.push(normalized);
  }
  if (out.length === 0) {
    return fallbackColorScheme ? [normalizeColorScheme(fallbackColorScheme)] : [null];
  }
  return out;
}

/**
 * Fail-Closed classifier for interactive Auto-Explore candidates.
 * Only allows explicitly non-destructive UI state triggers and rejects
 * form submissions, external navigations, downloads, and destructive keywords.
 */
export function isSafeExploreCandidate(candidate) {
  if (!candidate || typeof candidate !== "object") {
    return { safe: false, reason: "invalid-candidate", category: "blocked" };
  }
  const tag = String(candidate.tag ?? "").toLowerCase();
  const type = String(candidate.type ?? "").toLowerCase();
  const role = String(candidate.role ?? "").toLowerCase();
  const text = String(candidate.text ?? "").trim();
  const ariaLabel = String(candidate.ariaLabel ?? "").trim();
  const title = String(candidate.title ?? "").trim();
  const id = String(candidate.id ?? "").trim();
  const name = String(candidate.name ?? "").trim();
  const testId = String(candidate.testId ?? "").trim();
  const href = String(candidate.href ?? "").trim();

  if (candidate.disabled || candidate.ariaDisabled === "true") {
    return { safe: false, reason: "disabled", category: "blocked" };
  }
  if (candidate.hasDownload) {
    return { safe: false, reason: "download-link", category: "blocked" };
  }
  if (tag === "button" && (type === "submit" || type === "reset")) {
    return { safe: false, reason: "form-submit", category: "blocked" };
  }
  if (tag === "input" && (type === "submit" || type === "reset" || type === "image")) {
    return { safe: false, reason: "form-submit", category: "blocked" };
  }
  if (candidate.inForm && tag === "button" && type !== "button" && !role) {
    return { safe: false, reason: "implicit-form-submit", category: "blocked" };
  }
  if (tag === "a" && href && href !== "#" && !href.startsWith("#")) {
    return { safe: false, reason: "navigation-link", category: "blocked" };
  }

  const combinedText = [text, ariaLabel, title, id, name, testId].filter(Boolean).join(" ");
  if (DESTRUCTIVE_KEYWORD_RE.test(combinedText)) {
    return { safe: false, reason: "destructive-keyword", category: "blocked" };
  }

  if (role === "tab") {
    if (candidate.ariaSelected === "true") {
      return { safe: false, reason: "already-active-tab", category: "blocked" };
    }
    return { safe: true, reason: "safe-tab", category: "tab" };
  }
  if (tag === "summary") {
    if (candidate.detailsOpen) {
      return { safe: false, reason: "already-open-details", category: "blocked" };
    }
    return { safe: true, reason: "safe-accordion", category: "accordion" };
  }
  if (candidate.hasAriaExpanded) {
    if (candidate.ariaExpanded === "true") {
      return { safe: false, reason: "already-expanded", category: "blocked" };
    }
    return { safe: true, reason: "safe-disclosure", category: "disclosure" };
  }
  if (candidate.hasAriaControls || candidate.hasAriaHaspopup || candidate.hasToggleAttr) {
    return { safe: true, reason: "safe-menu-or-modal", category: "menu" };
  }
  if (tag === "button" && THEME_KEYWORD_RE.test(combinedText)) {
    return { safe: true, reason: "safe-theme-toggle", category: "theme" };
  }

  return { safe: false, reason: "not-whitelisted", category: "blocked" };
}

/**
 * Discovers safe non-destructive interactive state triggers on a live page
 * using a single CDP evaluation pass.
 */
export async function discoverSafeExploreTargets(browser, url, {
  maxStates = 4,
  timeoutMs = 20_000,
  extraHeaders = {},
  cookies = []
} = {}) {
  const cap = Math.max(1, Math.min(10, Number(maxStates) || 4));
  const origin = new URL(url).origin;
  const hasHeaders = extraHeaders && Object.keys(extraHeaders).length > 0;
  const context = await browser.newContext({
    viewport: DEFAULT_SURFACES[0].viewport,
    ...(hasHeaders ? { extraHTTPHeaders: extraHeaders } : {})
  });
  if (hasHeaders && typeof context.setExtraHTTPHeaders === "function") {
    await context.setExtraHTTPHeaders(extraHeaders);
  }
  if (Array.isArray(cookies) && cookies.length > 0 && typeof context.addCookies === "function") {
    const resolvedCookies = cookies.map((c) => (!c.url && !c.domain ? { ...c, url: origin } : c));
    await context.addCookies(resolvedCookies);
  }
  const page = await context.newPage();
  const discovered = [];
  let blockedCount = 0;

  try {
    await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
    const rawCandidates = await page.evaluate(() => {
      const cssEscape = (val) => String(val ?? "").replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, "\\$1");
      const buildUniqueSelector = (el) => {
        if (el.id) {
          const sel = `#${cssEscape(el.id)}`;
          if (document.querySelectorAll(sel).length === 1) return sel;
        }
        const testId = el.getAttribute("data-testid");
        if (testId) {
          const sel = `[data-testid="${cssEscape(testId)}"]`;
          if (document.querySelectorAll(sel).length === 1) return sel;
        }
        const ariaControls = el.getAttribute("aria-controls");
        if (ariaControls) {
          const sel = `${el.tagName.toLowerCase()}[aria-controls="${cssEscape(ariaControls)}"]`;
          if (document.querySelectorAll(sel).length === 1) return sel;
        }
        const parts = [];
        let cur = el;
        while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 5) {
          const tag = cur.tagName.toLowerCase();
          if (cur.id) {
            parts.unshift(`#${cssEscape(cur.id)}`);
            break;
          }
          const siblings = cur.parentElement
            ? [...cur.parentElement.children].filter((c) => c.tagName === cur.tagName)
            : [];
          const idx = siblings.indexOf(cur) + 1;
          parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${idx})` : tag);
          cur = cur.parentElement;
        }
        return parts.join(" > ");
      };

      const nodes = [...document.querySelectorAll(
        '[role="tab"], summary, [aria-expanded], [aria-controls], [aria-haspopup], [data-bs-toggle], [data-toggle], [data-dialog-trigger], [data-modal-trigger], button'
      )];
      const seen = new Set();
      const items = [];
      for (const el of nodes) {
        if (seen.has(el) || items.length >= 60) continue;
        seen.add(el);
        const rect = el.getBoundingClientRect();
        if (!rect || rect.width < 8 || rect.height < 8) continue;
        const st = window.getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden" || Number.parseFloat(st.opacity || "1") === 0) continue;
        if (el.closest("dialog:not([open]), [hidden]")) continue;

        const selector = buildUniqueSelector(el);
        if (!selector) continue;
        const detailsEl = el.tagName.toLowerCase() === "summary" ? el.closest("details") : null;
        items.push({
          selector,
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute("type") || "",
          role: el.getAttribute("role") || "",
          text: String(el.innerText ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60),
          ariaLabel: el.getAttribute("aria-label") || "",
          title: el.getAttribute("title") || "",
          id: el.id || "",
          name: el.getAttribute("name") || "",
          testId: el.getAttribute("data-testid") || "",
          href: el.getAttribute("href") || "",
          disabled: Boolean(el.disabled),
          ariaDisabled: el.getAttribute("aria-disabled") || "",
          ariaSelected: el.getAttribute("aria-selected") || "",
          ariaExpanded: el.getAttribute("aria-expanded") || "",
          hasAriaExpanded: el.hasAttribute("aria-expanded"),
          hasAriaControls: el.hasAttribute("aria-controls"),
          hasAriaHaspopup: el.hasAttribute("aria-haspopup"),
          hasToggleAttr: Boolean(
            el.hasAttribute("data-bs-toggle") ||
            el.hasAttribute("data-toggle") ||
            el.hasAttribute("data-dialog-trigger") ||
            el.hasAttribute("data-modal-trigger")
          ),
          hasDownload: el.hasAttribute("download"),
          inForm: Boolean(el.closest("form")),
          detailsOpen: Boolean(detailsEl?.open)
        });
      }
      return items;
    }).catch(() => []);

    const seenSelectors = new Set();
    for (const raw of Array.isArray(rawCandidates) ? rawCandidates : []) {
      const verdict = isSafeExploreCandidate(raw);
      if (!verdict.safe) {
        if (verdict.reason === "destructive-keyword" || verdict.reason === "form-submit" || verdict.reason === "implicit-form-submit") {
          blockedCount += 1;
        }
        continue;
      }
      if (seenSelectors.has(raw.selector)) continue;
      seenSelectors.add(raw.selector);
      discovered.push({
        selector: raw.selector,
        label: raw.text || raw.ariaLabel || raw.title || raw.selector,
        category: verdict.category
      });
      if (discovered.length >= cap) break;
    }
  } finally {
    await context.close();
  }

  return { targets: discovered, blockedCount };
}
