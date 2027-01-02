/**
 * ProofRun Chrome Extension (MV3) In-Page Passive Audit Engine & Shadow-DOM #1-#N Pin Overlay.
 *
 * Guarantees:
 * - Zero external dependencies; completely idempotent when re-injected.
 * - Passive audit makes ZERO cross-origin or mutating requests (only same-origin force-cache bundle reads).
 * - Fail-closed secret masking: raw secrets and Supabase anon keys are NEVER returned in the audit report.
 * - Shadow DOM isolation: page styles never leak into pins and ProofRun styles never affect the host page.
 * - requestAnimationFrame batched DOM updates (never blocks the page main thread).
 */
(() => {
  if (globalThis.__PROOFRUN_AUDIT__) return;

  const HOST_ID = "proofrun-ext-overlay-host";
  const SECRET_RULES = [
    { provider: "stripe-secret-key", re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/g },
    { provider: "supabase-secret-key", re: /\bsb_secret_[0-9A-Za-z_-]{16,}\b/g },
    { provider: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
    { provider: "github-token", re: /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b/g },
    { provider: "anthropic-api-key", re: /\bsk-ant-api03-[A-Za-z0-9_-]{20,}\b/g },
    { provider: "openai-api-key", re: /\bsk-(?:proj|svcacct)-[A-Za-z0-9_-]{20,}\b/g },
    { provider: "slack-token", re: /\bxox[baprs]-[0-9]{8,}-[0-9A-Za-z-]{10,}\b/g },
    { provider: "private-key-pem", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g }
  ];
  const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
  const SUPABASE_URL_RE = /https?:\/\/[a-z0-9-]{4,63}\.supabase\.co\b/gi;
  const SUPABASE_PUBLISHABLE_RE = /\bsb_publishable_[A-Za-z0-9_-]{16,}\b/g;
  const BOILERPLATE_TITLE_RE = /^(?:vite\s*\+\s*react(?:\s*\+\s*ts)?|react app|create next app|vite app|nuxt|sveltekit app|untitled|document|lovable app|v0 app)$/i;
  const BROKEN_COPY_RE = /(?:\$NaN\b|\bNaN%|\bundefined\b|\[object Object\]|\bLorem ipsum\b)/;
  const SLOP_PLACEHOLDER_RULES = [
    { token: "Lorem ipsum", re: /\blorem\s+ipsum\b/i },
    { token: "Acme Corp", re: /\bacme\s+(?:corp|inc|co|labs?)\b/i },
    { token: "John Doe", re: /\b(?:john|jane)\s+doe\b/i },
    { token: "PayFlow", re: /\bpayflow\b/i },
    { token: "TODO", re: /\b(?:TODO|FIXME|TBD)\s*[:\-]\s*\S/ },
    { token: "placeholder", re: /\[\s*(?:insert|replace|todo|placeholder|your\s+[a-z0-9\s]{2,24})\s*\]/i },
    { token: "insert copy", re: /\b(?:insert|replace)\s+(?:your\s+)?(?:title|headline|copy|text|logo|image)\s+here\b/i }
  ];
  const SLOP_RAW_SYNTAX_RULES = [
    { token: "**markdown**", re: /\*\*[^*\n]{2,60}\*\*/ },
    { token: "{{template}}", re: /\{\{\s*[a-zA-Z0-9_.-]{1,40}\s*\}\}/ },
    { token: "${expr}", re: /\$\{\s*[a-zA-Z_$][a-zA-Z0-9_$.()[\]]{0,40}\s*\}/ },
    { token: "## heading", re: /^#{2,4}\s+\S/ }
  ];
  const SLOP_PAREN_RE = /\(([^()]{2,42})\)/g;
  const SLOP_HARMLESS_PAREN_RE = /^(?:[0-9+\-,./%×x\s]+|c|r|tm|sm|en|ko|ja|zh)$/i;

  let pinnedEntries = [];
  let overlayHost = null;
  let overlayRoot = null;
  let pinsVisible = true;
  let rafScrollPending = false;
  let scrollListenerBound = false;
  let ephemeralSupabaseKey = null;
  let isRecording = false;
  let recordedSteps = [];
  let recordedStartUrl = "";
  let secretSeq = 1;
  let recClickHandler = null;
  let recChangeHandler = null;
  let recKeyHandler = null;
  let isPicking = false;
  let pickerMoveHandler = null;
  let pickerClickHandler = null;
  let pickerKeyHandler = null;
  let pickerBoxEl = null;
  let pickerLabelEl = null;
  const runtimeErrors = [];
  const seenRuntimeErrors = new Set();
  const SENSITIVE_FIELD_RE = /(?:^|[\s_-])(pass(?:word)?|pwd|secret|token|api[_-]?key|otp|pin|cvv|cvc|card|cc|ssn|auth)(?:$|[\s_-])|(?:password|passwd|secret|cvv|cvc|credit.?card|api.?key)/i;

  function pushRuntimeError(kind, message, source = "") {
    const cleanMsg = String(message || "").replace(/\s+/g, " ").trim().slice(0, 180);
    if (!cleanMsg) return;
    const cleanSrc = String(source || "").trim().slice(0, 120);
    const key = `${kind}|${cleanMsg}|${cleanSrc}`;
    if (seenRuntimeErrors.has(key)) return;
    seenRuntimeErrors.add(key);
    runtimeErrors.push({ kind, message: cleanMsg, ...(cleanSrc ? { source: cleanSrc } : {}), at: new Date().toISOString() });
    if (runtimeErrors.length > 10) runtimeErrors.shift();
  }

  try {
    window.addEventListener("error", (ev) => {
      pushRuntimeError("js-error", ev?.message || ev?.error?.message || "Uncaught error", ev?.filename ? `${ev.filename}:${ev.lineno || 0}` : "");
    }, true);
    window.addEventListener("unhandledrejection", (ev) => {
      const reason = ev?.reason;
      pushRuntimeError("unhandled-rejection", reason?.message || String(reason || "Unhandled promise rejection"));
    }, true);
  } catch {}

  function collectPassiveFailedResources() {
    const failed = [];
    try {
      if (typeof performance !== "undefined" && typeof performance.getEntriesByType === "function") {
        const entries = performance.getEntriesByType("resource") || [];
        for (const e of entries) {
          const status = Number(e?.responseStatus ?? 0);
          if (status >= 400) {
            let shortUrl = String(e.name || "");
            try { shortUrl = new URL(shortUrl).pathname; } catch {}
            failed.push({ kind: "http-error", status, message: `HTTP ${status} ${e.initiatorType || "resource"} ${shortUrl.slice(0, 120)}` });
            if (failed.length >= 5) break;
          }
        }
      }
    } catch {}
    return failed;
  }

  function findParentheticalUiLabel(text) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (!clean || clean.length > 96) return null;
    SLOP_PAREN_RE.lastIndex = 0;
    let m;
    while ((m = SLOP_PAREN_RE.exec(clean)) !== null) {
      const inner = m[1].trim();
      if (!inner || SLOP_HARMLESS_PAREN_RE.test(inner)) continue;
      if (!/[A-Za-z가-힣]{2}/.test(inner)) continue;
      return m[0];
    }
    return null;
  }

  function getReactComponentHint(el) {
    let cur = el;
    for (let depth = 0; cur && depth < 6; depth += 1, cur = cur.parentElement) {
      try {
        const fiberKey = Object.keys(cur).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
        if (!fiberKey) continue;
        let fiber = cur[fiberKey];
        for (let f = 0; fiber && f < 10; f += 1, fiber = fiber.return) {
          const t = fiber.type;
          const name = typeof t === "function"
            ? (t.displayName || t.name)
            : (t && typeof t === "object" ? (t.displayName || t.render?.displayName || t.render?.name) : null);
          if (name && typeof name === "string" && /^[A-Z]/.test(name) && !/^Fragment|Suspense|Context/.test(name)) {
            return name.slice(0, 64);
          }
        }
      } catch {}
    }
    return null;
  }

  function maskSecret(val) {
    const s = String(val || "").trim();
    if (s.length <= 10) return "****";
    return `${s.slice(0, 6)}****${s.slice(-4)}`;
  }

  function decodeJwtPayload(jwt) {
    try {
      const parts = String(jwt || "").split(".");
      if (parts.length !== 3) return null;
      const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
      return JSON.parse(atob(b64 + pad));
    } catch {
      return null;
    }
  }

  function describeEl(el) {
    if (!el || el.nodeType !== 1) return "element";
    const tag = el.tagName.toLowerCase();
    if (el.id) return `${tag}#${el.id}`;
    const cls = typeof el.className === "string"
      ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".")
      : "";
    return cls ? `${tag}.${cls}` : tag;
  }

  function parseRgba(str) {
    const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(String(str || ""));
    if (!m) return null;
    return {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3]),
      a: m[4] === undefined ? 1 : Number(m[4])
    };
  }

  function compositeOver(fg, bg) {
    const a = fg.a;
    return {
      r: fg.r * a + bg.r * (1 - a),
      g: fg.g * a + bg.g * (1 - a),
      b: fg.b * a + bg.b * (1 - a),
      a: 1
    };
  }

  function resolveEffectiveBg(el) {
    const layers = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const bg = parseRgba(getComputedStyle(cur).backgroundColor);
      if (bg && bg.a > 0) {
        layers.push(bg);
        if (bg.a >= 0.99) break;
      }
      cur = cur.parentElement;
    }
    let acc = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      acc = compositeOver(layers[i], acc);
    }
    return acc;
  }

  function relativeLuminance(rgb) {
    const ch = [rgb.r, rgb.g, rgb.b].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }

  function contrastRatio(fg, bg) {
    const l1 = relativeLuminance(fg);
    const l2 = relativeLuminance(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  function isVisibleElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.closest(`#${HOST_ID}`)) return false;
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function makePinEntry(el, issue) {
    const rect = el ? el.getBoundingClientRect() : null;
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      el,
      issue,
      rect: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      }
    };
  }

  function ensureOverlayHost() {
    if (overlayHost && overlayHost.isConnected && overlayRoot) return overlayRoot;
    const existing = document.getElementById(HOST_ID);
    if (existing) existing.remove();

    overlayHost = document.createElement("div");
    overlayHost.id = HOST_ID;
    overlayHost.setAttribute("data-proofrun-overlay", "true");
    overlayHost.style.cssText = "position:fixed;inset:0;z-index:2147483646;pointer-events:none;contain:layout style;";
    overlayRoot = overlayHost.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; }
      .layer { position: fixed; inset: 0; pointer-events: none; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      .layer.hidden { display: none; }
      .pin {
        position: fixed;
        transform: translate(-50%, -50%);
        width: 24px;
        height: 24px;
        border-radius: 999px;
        border: 2px solid #ffffff;
        color: #ffffff;
        font-size: 11px;
        font-weight: 800;
        line-height: 20px;
        text-align: center;
        padding: 0;
        cursor: pointer;
        pointer-events: auto;
        box-shadow: 0 2px 8px rgba(15, 23, 42, 0.35);
        transition: transform 0.14s ease, box-shadow 0.14s ease;
      }
      .pin.blocker { background: #dc2626; }
      .pin.major { background: #d97706; }
      .pin.minor { background: #2563eb; }
      .pin:hover, .pin:focus-visible {
        transform: translate(-50%, -50%) scale(1.18);
        outline: 2px solid #0f172a;
        outline-offset: 2px;
      }
      .pin.active {
        transform: translate(-50%, -50%) scale(1.28);
        box-shadow: 0 0 0 6px rgba(220, 38, 38, 0.28), 0 4px 12px rgba(15, 23, 42, 0.45);
      }
      .ring {
        position: fixed;
        border: 2.5px solid #dc2626;
        border-radius: 6px;
        background: rgba(220, 38, 38, 0.09);
        pointer-events: none;
        box-sizing: border-box;
        transition: opacity 0.2s ease;
      }
      .ring.major { border-color: #d97706; background: rgba(217, 119, 6, 0.09); }
      .ring.minor { border-color: #2563eb; background: rgba(37, 99, 235, 0.08); }
      .ring.pulse { animation: pr-pulse 1.1s ease-out 2; }
      .ring.ok { border-color: #10b981; background: rgba(16, 185, 129, 0.14); }
      .rec-pill {
        position: fixed;
        right: 16px;
        bottom: 16px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 8px 14px;
        border-radius: 999px;
        background: #0f172a;
        color: #ffffff;
        font-size: 12px;
        font-weight: 800;
        border: 1.5px solid #ef4444;
        box-shadow: 0 6px 20px rgba(15, 23, 42, 0.42);
        pointer-events: none;
      }
      .rec-dot {
        width: 9px;
        height: 9px;
        border-radius: 999px;
        background: #ef4444;
        animation: pr-blink 1.2s ease-in-out infinite;
      }
      @keyframes pr-blink {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.25; }
      }
      @keyframes pr-pulse {
        0% { box-shadow: 0 0 0 0 rgba(220, 38, 38, 0.55); }
        100% { box-shadow: 0 0 0 14px rgba(220, 38, 38, 0); }
      }
    `;
    const layer = document.createElement("div");
    layer.className = "layer";
    layer.id = "pr-layer";
    overlayRoot.append(style, layer);
    (document.documentElement || document.body).appendChild(overlayHost);
    return overlayRoot;
  }

  function updatePinPositions() {
    if (!overlayRoot) return;
    const layer = overlayRoot.getElementById("pr-layer");
    if (!layer) return;
    const buttons = layer.querySelectorAll("button.pin");
    buttons.forEach((btn) => {
      const idx = Number(btn.dataset.pinIndex);
      const entry = pinnedEntries.find((p) => p.pinIndex === idx);
      if (!entry || !entry.el || !entry.el.isConnected) {
        btn.style.display = "none";
        return;
      }
      const r = entry.el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.bottom < -20 || r.top > window.innerHeight + 20) {
        btn.style.display = "none";
        return;
      }
      btn.style.display = "block";
      const cx = Math.max(14, Math.min(window.innerWidth - 14, r.right - 4));
      const cy = Math.max(14, Math.min(window.innerHeight - 14, r.top + 4));
      btn.style.left = `${Math.round(cx)}px`;
      btn.style.top = `${Math.round(cy)}px`;
    });
  }

  function scheduleReposition() {
    if (rafScrollPending) return;
    rafScrollPending = true;
    requestAnimationFrame(() => {
      rafScrollPending = false;
      updatePinPositions();
    });
  }

  function bindScrollListeners() {
    if (scrollListenerBound) return;
    scrollListenerBound = true;
    window.addEventListener("scroll", scheduleReposition, { passive: true, capture: true });
    window.addEventListener("resize", scheduleReposition, { passive: true });
  }

  async function renderPinsBatched(entries) {
    const root = ensureOverlayHost();
    const layer = root.getElementById("pr-layer");
    if (!layer) return;
    layer.innerHTML = "";
    layer.classList.toggle("hidden", !pinsVisible);
    bindScrollListeners();

    const BATCH = 12;
    for (let i = 0; i < entries.length; i += BATCH) {
      const slice = entries.slice(i, i + BATCH);
      await new Promise((resolveFrame) => {
        requestAnimationFrame(() => {
          const frag = document.createDocumentFragment();
          for (const entry of slice) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `pin ${entry.issue.severity || "major"}`;
            btn.dataset.pinIndex = String(entry.pinIndex);
            btn.textContent = String(entry.pinIndex);
            btn.title = `#${entry.pinIndex} ${entry.issue.titleEn}`;
            btn.setAttribute("aria-label", `Defect #${entry.pinIndex}: ${entry.issue.titleEn}`);
            btn.addEventListener("click", (ev) => {
              ev.stopPropagation();
              highlightPin(entry.pinIndex);
              try {
                chrome.runtime?.sendMessage?.({ type: "PIN_SELECTED", pinIndex: entry.pinIndex });
              } catch {}
            });
            frag.appendChild(btn);
          }
          layer.appendChild(frag);
          resolveFrame();
        });
      });
    }
    updatePinPositions();
  }

  function highlightPin(pinIndex) {
    const entry = pinnedEntries.find((p) => p.pinIndex === Number(pinIndex));
    if (!entry || !entry.el || !entry.el.isConnected) return false;
    pinsVisible = true;
    const root = ensureOverlayHost();
    const layer = root.getElementById("pr-layer");
    if (layer) layer.classList.remove("hidden");

    try {
      entry.el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    } catch {}

    const showRing = () => {
      updatePinPositions();
      if (!layer) return;
      layer.querySelectorAll(".ring").forEach((n) => n.remove());
      layer.querySelectorAll("button.pin").forEach((b) => {
        b.classList.toggle("active", Number(b.dataset.pinIndex) === Number(pinIndex));
      });
      const r = entry.el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const ring = document.createElement("div");
        ring.className = `ring ${entry.issue.severity || "blocker"} pulse`;
        ring.style.left = `${Math.max(0, Math.round(r.left) - 3)}px`;
        ring.style.top = `${Math.max(0, Math.round(r.top) - 3)}px`;
        ring.style.width = `${Math.round(r.width) + 6}px`;
        ring.style.height = `${Math.round(r.height) + 6}px`;
        layer.appendChild(ring);
        setTimeout(() => {
          ring.style.opacity = "0";
          setTimeout(() => ring.remove(), 250);
        }, 2600);
      }
    };
    setTimeout(showRing, 180);
    return true;
  }

  function setPinsVisible(visible) {
    pinsVisible = Boolean(visible);
    if (overlayRoot) {
      const layer = overlayRoot.getElementById("pr-layer");
      if (layer) layer.classList.toggle("hidden", !pinsVisible);
      if (pinsVisible) updatePinPositions();
    }
    return pinsVisible;
  }

  function clearPins() {
    pinnedEntries = [];
    if (overlayHost) {
      overlayHost.remove();
      overlayHost = null;
      overlayRoot = null;
    }
    return true;
  }

  async function runPassiveAudit({ showPins = true } = {}) {
    const issues = [];
    const pinCandidates = [];
    const sameOriginScriptUrls = [];
    const secretInputs = [];
    let pinSeq = 1;

    const addIssue = (issue, el = null) => {
      let pinIndex = null;
      let rect = null;
      if (el && pinCandidates.length < 30) {
        const p = makePinEntry(el, issue);
        if (p) {
          pinIndex = pinSeq;
          pinSeq += 1;
          rect = p.rect;
          pinCandidates.push({ ...p, pinIndex });
        }
      }
      issues.push({
        ...issue,
        ...(pinIndex !== null ? { pinIndex } : {}),
        ...(rect ? { rect } : {})
      });
    };

    // 1. Collect inline + cached same-origin JS bundles for secret & passive Supabase detection
    let scIdx = 0;
    const seenScripts = new Set();
    for (const scriptEl of document.querySelectorAll("script")) {
      if (scriptEl.src) {
        try {
          const parsed = new URL(scriptEl.src, window.location.href);
          if (parsed.origin === window.location.origin && !seenScripts.has(parsed.href)) {
            seenScripts.add(parsed.href);
            sameOriginScriptUrls.push(parsed.href);
          }
        } catch {}
        continue;
      }
      const txt = String(scriptEl.textContent || "");
      if (!txt.trim()) continue;
      secretInputs.push({ source: scriptEl.id ? `script#${scriptEl.id}` : `inline-script[${scIdx}]`, text: txt.slice(0, 65536) });
      scIdx += 1;
      if (secretInputs.length >= 24) break;
    }

    for (const href of sameOriginScriptUrls.slice(0, 6)) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 350);
        const res = await fetch(href, { credentials: "same-origin", cache: "force-cache", signal: ctrl.signal });
        clearTimeout(timer);
        if (res && res.ok) {
          const bundleText = await res.text();
          if (bundleText && /(?:sk_live_|rk_live_|sb_secret_|AKIA|ghp_|github_pat_|sk-ant-|sk-proj-|sk-svcacct-|xox[baprs]-|eyJ|PRIVATE KEY|supabase\.co|sb_publishable_)/i.test(bundleText)) {
            const pathName = new URL(href).pathname || "/script.js";
            secretInputs.push({ source: `script:${pathName}`, text: bundleText.slice(0, 524288) });
          }
        }
      } catch {}
    }

    const bodyText = String(document.body?.innerText || "");
    if (bodyText && /(?:sk_live_|rk_live_|sb_secret_|AKIA|ghp_|github_pat_|sk-ant-|sk-proj-|sk-svcacct-|xox[baprs]-|eyJ|PRIVATE KEY)/i.test(bodyText)) {
      secretInputs.push({ source: "dom-text", text: bodyText.slice(0, 65536) });
    }

    // 2. Fail-closed client secret scan + passive Supabase detection
    const seenSecrets = new Set();
    let supabaseProjectUrl = null;
    let detectedAnonKey = null;
    for (const entry of secretInputs) {
      const text = entry.text;
      if (!supabaseProjectUrl) {
        SUPABASE_URL_RE.lastIndex = 0;
        const sm = SUPABASE_URL_RE.exec(text);
        if (sm) supabaseProjectUrl = sm[0].replace(/\/+$/, "");
      }
      for (const rule of SECRET_RULES) {
        rule.re.lastIndex = 0;
        let m;
        while ((m = rule.re.exec(text)) !== null) {
          const masked = maskSecret(m[0]);
          const key = `${rule.provider}:${entry.source}:${masked}`;
          if (seenSecrets.has(key)) continue;
          seenSecrets.add(key);
          addIssue({
            kind: "leaked-secret",
            category: "security",
            severity: "blocker",
            penalty: 25,
            selector: entry.source,
            provider: rule.provider,
            masked,
            titleKo: `클라이언트 노출 시크릿 (${rule.provider})`,
            titleEn: `Exposed client secret (${rule.provider})`,
            fixKo: `${entry.source}의 ${rule.provider} (${masked})를 즉시 폐기하고 서버 환경 변수/백엔드 API 라우트로 옮기세요.`,
            fixEn: `Rotate ${rule.provider} (${masked}) found in ${entry.source} and move calls to a server route with server-only env vars.`
          });
        }
      }
      JWT_RE.lastIndex = 0;
      let jm;
      while ((jm = JWT_RE.exec(text)) !== null) {
        const payload = decodeJwtPayload(jm[0]);
        const role = String(payload?.role || "").toLowerCase();
        if (role === "service_role") {
          const masked = maskSecret(jm[0]);
          const key = `supabase-service-role-jwt:${entry.source}:${masked}`;
          if (!seenSecrets.has(key)) {
            seenSecrets.add(key);
            addIssue({
              kind: "leaked-secret",
              category: "security",
              severity: "blocker",
              penalty: 25,
              selector: entry.source,
              provider: "supabase-service-role-jwt",
              masked,
              titleKo: "Supabase service_role 비밀 JWT 브라우저 노출",
              titleEn: "Supabase service_role JWT exposed in client code",
              fixKo: "브라우저 코드에서 service_role 키를 즉시 삭제하고 키를 재발급한 뒤 서버 전용 API에서만 사용하세요.",
              fixEn: "Remove the Supabase service_role JWT from browser code immediately, rotate it, and keep it server-side only."
            });
          }
        } else if (role === "anon" && !detectedAnonKey && (String(payload?.iss || "").toLowerCase().includes("supabase") || supabaseProjectUrl)) {
          detectedAnonKey = jm[0];
        }
      }
      if (!detectedAnonKey) {
        SUPABASE_PUBLISHABLE_RE.lastIndex = 0;
        const pm = SUPABASE_PUBLISHABLE_RE.exec(text);
        if (pm) detectedAnonKey = pm[0];
      }
    }
    ephemeralSupabaseKey = detectedAnonKey;

    // 3. Insecure HTTP form actions on HTTPS pages
    if (window.location.protocol === "https:") {
      for (const formEl of document.querySelectorAll("form[action]")) {
        const rawAction = String(formEl.getAttribute("action") || "").trim();
        if (!/^http:\/\//i.test(rawAction)) continue;
        const sel = describeEl(formEl);
        addIssue({
          kind: "insecure-form",
          category: "security",
          severity: "blocker",
          penalty: 18,
          selector: sel,
          titleKo: `비보안 HTTP 폼 전송 (${sel})`,
          titleEn: `Insecure HTTP form action (${sel})`,
          fixKo: `${sel}의 form action("${rawAction}")을 https:// 또는 동일 출처 상대 경로로 변경하세요.`,
          fixEn: `Change form action on ${sel} from plaintext "${rawAction}" to an https:// URL or relative path.`
        }, isVisibleElement(formEl) ? formEl : null);
      }
    }

    // 4. Horizontal overflow
    const overflowPx = Math.max(0, Math.round(document.documentElement.scrollWidth - window.innerWidth));
    if (overflowPx > 2) {
      addIssue({
        kind: "overflow",
        category: "visual",
        severity: "blocker",
        penalty: 12,
        selector: "html",
        titleKo: `가로 스크롤 넘침 (+${overflowPx}px)`,
        titleEn: `Horizontal overflow (+${overflowPx}px)`,
        fixKo: `뷰포트 너비(${window.innerWidth}px)를 초과하는 요소에 max-width: 100% 또는 overflow-x: clip을 적용하세요.`,
        fixEn: `Constrain elements exceeding ${window.innerWidth}px width with max-width: 100% or responsive flex/grid wrapping.`
      });
    }

    // 5. Broken images & missing alt
    let brokenImgCount = 0;
    let missingAltCount = 0;
    for (const img of document.querySelectorAll("img")) {
      if (!isVisibleElement(img)) continue;
      if (img.complete && img.naturalWidth === 0 && brokenImgCount < 5) {
        brokenImgCount += 1;
        const sel = describeEl(img);
        addIssue({
          kind: "broken-image",
          category: "visual",
          severity: "major",
          penalty: 8,
          selector: sel,
          titleKo: `깨진 이미지 (${sel})`,
          titleEn: `Broken image (${sel})`,
          fixKo: `${sel} 이미지 경로("${img.getAttribute("src") || ""}")를 확인하고 유효한 에셋으로 교체하세요.`,
          fixEn: `Fix broken image source ("${img.getAttribute("src") || ""}") on ${sel}.`
        }, img);
      } else if (!img.hasAttribute("alt") && img.getAttribute("aria-hidden") !== "true" && missingAltCount < 5) {
        missingAltCount += 1;
        const sel = describeEl(img);
        addIssue({
          kind: "missing-alt",
          category: "wcag",
          severity: "minor",
          penalty: 6,
          selector: sel,
          titleKo: `이미지 alt 속성 누락 (${sel})`,
          titleEn: `Image missing alt attribute (${sel})`,
          fixKo: `${sel}에 의미 있는 alt 설명을 추가하거나 장식용이면 alt=""를 지정하세요.`,
          fixEn: `Add descriptive alt text to ${sel} (or alt="" if purely decorative).`
        }, img);
      }
    }

    // 6. Interactive controls: occluded CTAs, undersized touch targets, unlabeled controls, dead links
    let smallCount = 0;
    let unlabeledCount = 0;
    let deadLinkCount = 0;
    let occludedCount = 0;
    for (const el of document.querySelectorAll("a, button, input:not([type='hidden']), select, textarea, [role='button']")) {
      if (!isVisibleElement(el)) continue;
      const r = el.getBoundingClientRect();
      const sel = describeEl(el);
      const tag = el.tagName.toLowerCase();

      // Occluded CTA check for visible primary viewport buttons/links
      if (occludedCount < 4 && (tag === "button" || tag === "a") && r.top >= 0 && r.bottom <= window.innerHeight && r.width >= 36 && r.height >= 24) {
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        if (hit && hit !== el && !el.contains(hit) && !hit.contains(el) && !hit.closest(`#${HOST_ID}`)) {
          occludedCount += 1;
          addIssue({
            kind: "cta-occluded",
            category: "visual",
            severity: "blocker",
            penalty: 18,
            selector: sel,
            titleKo: `버튼/CTA 가림 (${sel})`,
            titleEn: `CTA occluded by ${describeEl(hit)} (${sel})`,
            fixKo: `${sel}이(가) ${describeEl(hit)} 아래에 가려져 클릭되지 않습니다. z-index 또는 sticky 여백을 조정하세요.`,
            fixEn: `${sel} is overlapped by ${describeEl(hit)}. Adjust z-index, stacking context, or sticky offset.`
          }, el);
        }
      }

      // Undersized touch target (< 24x24 WCAG 2.5.8)
      if (smallCount < 5 && (r.width < 24 || r.height < 24) && tag !== "input") {
        smallCount += 1;
        addIssue({
          kind: "small-target",
          category: "wcag",
          severity: "minor",
          penalty: 6,
          selector: sel,
          titleKo: `작은 터치 영역 ${Math.round(r.width)}×${Math.round(r.height)}px (${sel})`,
          titleEn: `Small tap target ${Math.round(r.width)}×${Math.round(r.height)}px (${sel})`,
          fixKo: `${sel}에 min-width: 24px; min-height: 24px (권장 44×44px) 패딩을 확보하세요.`,
          fixEn: `Increase clickable target size of ${sel} to at least 24×24px (WCAG 2.5.8).`
        }, el);
      }

      // Unlabeled control
      const accessibleName = (
        el.getAttribute("aria-label") ||
        el.getAttribute("aria-labelledby") ||
        el.getAttribute("title") ||
        el.getAttribute("placeholder") ||
        (el.labels && el.labels.length > 0 ? el.labels[0].innerText : "") ||
        el.innerText ||
        el.querySelector?.("img[alt]")?.getAttribute("alt") ||
        ""
      ).trim();
      if (!accessibleName && unlabeledCount < 5) {
        unlabeledCount += 1;
        addIssue({
          kind: "unlabeled-control",
          category: "wcag",
          severity: "major",
          penalty: 8,
          selector: sel,
          titleKo: `접근성 라벨 누락 컨트롤 (${sel})`,
          titleEn: `Unlabeled interactive control (${sel})`,
          fixKo: `${sel}에 visible text, aria-label, 또는 연결된 <label for>을 추가하세요.`,
          fixEn: `Add visible text, aria-label, or an associated <label> to ${sel}.`
        }, el);
      }

      // Dead placeholder links
      if (tag === "a" && deadLinkCount < 5) {
        const href = String(el.getAttribute("href") ?? "").trim();
        if (href === "" || href === "#" || /^javascript:\s*void\(0\)/i.test(href)) {
          deadLinkCount += 1;
          addIssue({
            kind: "dead-link",
            category: "visual",
            severity: "major",
            penalty: 8,
            selector: sel,
            titleKo: `미연결 플레이스홀더 링크 (${sel})`,
            titleEn: `Dead placeholder link "${href || "(empty)"}" (${sel})`,
            fixKo: `${sel}의 href를 실제 경로로 연결하거나 JS 액션이라면 <button type="button">으로 변경하세요.`,
            fixEn: `Wire ${sel} to a real URL or replace it with a semantic <button type="button">.`
          }, el);
        }
      }
    }

    // 7. WCAG 2.1 AA low contrast & broken placeholder copy
    let contrastCount = 0;
    let brokenCopyCount = 0;
    let clippedCount = 0;
    const textEls = document.querySelectorAll("h1, h2, h3, h4, p, span, a, button, li, label");
    for (const el of textEls) {
      if (contrastCount >= 5 && brokenCopyCount >= 4 && clippedCount >= 4) break;
      if (!isVisibleElement(el)) continue;
      const directText = [...el.childNodes]
        .filter((n) => n.nodeType === 3)
        .map((n) => n.nodeValue || "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (!directText || directText.length < 2) continue;

      const sel = describeEl(el);
      if (brokenCopyCount < 4 && BROKEN_COPY_RE.test(directText)) {
        brokenCopyCount += 1;
        const tok = directText.match(BROKEN_COPY_RE)?.[0] || "placeholder";
        addIssue({
          kind: "broken-copy",
          category: "visual",
          severity: "blocker",
          penalty: 14,
          selector: sel,
          titleKo: `미렌더링 플레이스홀더 문구 "${tok}" · ${sel}`,
          titleEn: `Unrendered placeholder text "${tok}" · ${sel}`,
          fixKo: `${sel}에 렌더링된 "${tok}" 값을 안전한 기본값/포맷터로 방어하세요.`,
          fixEn: `Guard template data rendering "${tok}" inside ${sel} with safe fallback formatting.`
        }, el);
      }

      let matchedSlop = false;
      for (const rule of SLOP_PLACEHOLDER_RULES) {
        if (!rule.re.test(directText)) continue;
        matchedSlop = true;
        addIssue({
          kind: "slop-placeholder-copy",
          category: "focus",
          severity: "major",
          penalty: 6,
          selector: sel,
          titleKo: `더미 문구 "${rule.token}" 노출 · ${sel}`,
          titleEn: `Placeholder copy "${rule.token}" visible · ${sel}`,
          fixKo: `${sel}에 남아 있는 "${rule.token}" 문구를 실제 서비스 내용으로 교체하세요.`,
          fixEn: `Replace "${rule.token}" inside ${sel} with real production copy.`
        }, el);
        break;
      }
      if (!matchedSlop) {
        for (const rule of SLOP_RAW_SYNTAX_RULES) {
          const rm = directText.match(rule.re);
          if (!rm) continue;
          addIssue({
            kind: "slop-raw-syntax-leak",
            category: "focus",
            severity: "major",
            penalty: 8,
            selector: sel,
            titleKo: `미렌더링 구문 "${rm[0].slice(0, 28)}" 노출 · ${sel}`,
            titleEn: `Unrendered syntax "${rm[0].slice(0, 28)}" visible · ${sel}`,
            fixKo: `${sel}에 그대로 노출된 "${rm[0].slice(0, 28)}" 구문이 정상 렌더링되도록 수정하세요.`,
            fixEn: `Fix unrendered markup "${rm[0].slice(0, 28)}" inside ${sel}.`
          }, el);
          break;
        }
      }

      const style = getComputedStyle(el);
      if (contrastCount < 5) {
        const fg = parseRgba(style.color);
        if (fg && fg.a > 0) {
          const bg = resolveEffectiveBg(el);
          const effFg = fg.a < 1 ? compositeOver(fg, bg) : fg;
          const ratio = contrastRatio(effFg, bg);
          const fontSize = parseFloat(style.fontSize) || 16;
          const weight = parseInt(style.fontWeight, 10) || 400;
          const isLarge = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);
          const req = isLarge ? 3.0 : 4.5;
          if (ratio < req) {
            contrastCount += 1;
            addIssue({
              kind: "low-contrast",
              category: "wcag",
              severity: "major",
              penalty: 8,
              selector: sel,
              titleKo: `명암비 부족 ${ratio.toFixed(2)}:1 < ${req}:1 · ${sel}`,
              titleEn: `Low text contrast ${ratio.toFixed(2)}:1 < ${req}:1 · ${sel}`,
              fixKo: `${sel}의 글자색·배경색 대비를 최소 ${req}:1 이상으로 높이세요.`,
              fixEn: `Increase text and background contrast on ${sel} from ${ratio.toFixed(2)}:1 to at least ${req}:1.`
            }, el);
          }
        }
      }

      if (clippedCount < 4 && (style.overflowX === "hidden" || style.overflowX === "clip") && style.textOverflow !== "ellipsis") {
        if (el.scrollWidth - el.clientWidth > 6 && el.clientWidth > 20) {
          clippedCount += 1;
          addIssue({
            kind: "text-clipped",
            category: "visual",
            severity: "major",
            penalty: 8,
            selector: sel,
            titleKo: `텍스트 잘림 +${Math.round(el.scrollWidth - el.clientWidth)}px · ${sel}`,
            titleEn: `Clipped text +${Math.round(el.scrollWidth - el.clientWidth)}px · ${sel}`,
            fixKo: `${sel}의 고정 너비를 풀거나 줄바꿈·말줄임 처리를 적용하세요.`,
            fixEn: `Allow wrapping or widen container on ${sel} so text is not silently clipped.`
          }, el);
        }
      }
    }

    // 8. SEO & Launch readiness checks
    const htmlLang = (document.documentElement.getAttribute("lang") || "").trim();
    if (!htmlLang) {
      addIssue({
        kind: "missing-html-lang",
        category: "seo",
        severity: "minor",
        penalty: 6,
        selector: "html",
        titleKo: "<html lang> 언어 속성 누락",
        titleEn: "Missing <html lang> attribute",
        fixKo: `<html lang="ko"> 또는 페이지 기본 언어 코드를 루트 태그에 추가하세요.`,
        fixEn: `Add a primary language attribute such as <html lang="en"> to the root element.`
      });
    }
    const robotsMeta = document.querySelector('meta[name="robots" i], meta[name="googlebot" i]');
    if (robotsMeta && /\bnoindex\b/i.test(robotsMeta.getAttribute("content") || "")) {
      addIssue({
        kind: "noindex-block",
        category: "seo",
        severity: "blocker",
        penalty: 10,
        selector: 'meta[name="robots"]',
        titleKo: "검색 색인 차단(noindex) 메타 태그 감지",
        titleEn: "Search engine indexing blocked by noindex",
        fixKo: `<meta name="robots">에서 noindex를 제거해 프로덕션 검색 노출을 허용하세요.`,
        fixEn: `Remove noindex from <meta name="robots"> before launching to production.`
      });
    }
    const docTitle = (document.title || "").trim();
    if (!docTitle || BOILERPLATE_TITLE_RE.test(docTitle)) {
      addIssue({
        kind: "template-title",
        category: "seo",
        severity: "minor",
        penalty: 5,
        selector: "head > title",
        titleKo: `기본 템플릿 <title> 그대로 노출 ("${docTitle || "(비어 있음)"}")`,
        titleEn: `Default boilerplate <title> ("${docTitle || "(empty)"}")`,
        fixKo: "<title> 태그를 실제 서비스명과 페이지 주제로 교체하세요.",
        fixEn: "Replace the scaffold <title> with your product and page title."
      });
    }
    const metaDesc = (document.querySelector('meta[name="description" i]')?.getAttribute("content") || "").trim();
    const ogTitle = (document.querySelector('meta[property="og:title" i]')?.getAttribute("content") || "").replace(/\s+/g, " ").trim();
    const ogDesc = (document.querySelector('meta[property="og:description" i]')?.getAttribute("content") || "").replace(/\s+/g, " ").trim();
    const ogImgRaw = (document.querySelector('meta[property="og:image" i]')?.getAttribute("content") || "").trim();
    const ogSite = (document.querySelector('meta[property="og:site_name" i]')?.getAttribute("content") || "").replace(/\s+/g, " ").trim();
    const twTitle = (document.querySelector('meta[name="twitter:title" i]')?.getAttribute("content") || "").replace(/\s+/g, " ").trim();
    const twDesc = (document.querySelector('meta[name="twitter:description" i]')?.getAttribute("content") || "").replace(/\s+/g, " ").trim();
    const twImgRaw = (document.querySelector('meta[name="twitter:image" i]')?.getAttribute("content") || "").trim();
    const twCard = (document.querySelector('meta[name="twitter:card" i]')?.getAttribute("content") || "").trim().toLowerCase() || null;
    const canonicalRaw = (document.querySelector('link[rel="canonical" i]')?.getAttribute("href") || "").trim();
    const unsafePreviewSchemeRe = /^(?:javascript|data|vbscript|file):/i;
    const previewImgCandidate = (ogImgRaw || twImgRaw).slice(0, 300);
    let previewImg = null;
    let previewResolvedImg = null;
    let previewImgStatus = "missing";
    if (previewImgCandidate && !unsafePreviewSchemeRe.test(previewImgCandidate)) {
      previewImg = previewImgCandidate;
      if (/^https?:\/\//i.test(previewImgCandidate)) {
        try {
          const parsedImg = new URL(previewImgCandidate);
          if (parsedImg.protocol === "http:" || parsedImg.protocol === "https:") {
            if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|.*\.local)$/i.test(parsedImg.hostname)) {
              previewImgStatus = "localhost";
            } else {
              previewImgStatus = "ready";
              previewResolvedImg = parsedImg.href;
            }
          }
        } catch {
          previewImgStatus = "relative";
        }
      } else {
        previewImgStatus = "relative";
      }
    }
    const previewTitle = (ogTitle || twTitle || docTitle).slice(0, 160);
    const previewDescription = (ogDesc || twDesc || metaDesc).slice(0, 240);
    const socialPreview = {
      title: previewTitle,
      description: previewDescription,
      image: previewImg,
      resolvedImage: previewResolvedImg,
      twitterCard: twCard ? twCard.slice(0, 40) : null,
      siteName: ogSite ? ogSite.slice(0, 80) : null,
      canonical: canonicalRaw && !unsafePreviewSchemeRe.test(canonicalRaw) ? canonicalRaw.slice(0, 300) : null,
      host: window.location.host || "",
      imageStatus: previewImgStatus,
      ready: Boolean(previewTitle && previewDescription && previewImgStatus === "ready")
    };
    if (!metaDesc) {
      addIssue({
        kind: "launch-meta",
        category: "seo",
        severity: "minor",
        penalty: 5,
        selector: 'meta[name="description"]',
        titleKo: "SEO 메타 설명(<meta name=\"description\">) 누락",
        titleEn: "Missing <meta name=\"description\"> tag",
        fixKo: `<meta name="description" content="..."> 태그를 <head>에 추가하세요.`,
        fixEn: `Add a concise <meta name="description"> tag in <head>.`
      });
    }
    const h1Count = document.querySelectorAll("h1").length;
    if (h1Count > 1) {
      addIssue({
        kind: "heading-hierarchy",
        category: "seo",
        severity: "minor",
        penalty: 5,
        selector: "h1",
        titleKo: `중복 <h1> 헤딩 ${h1Count}개 감지`,
        titleEn: `Multiple <h1> headings detected (${h1Count})`,
        fixKo: "페이지당 하나의 메인 <h1>만 남기고 하위 섹션은 <h2>/<h3> 계층으로 정리하세요.",
        fixEn: "Keep a single main <h1> per page and use <h2>/<h3> for subsections."
      });
    }

    // 9. WCAG 1.3.1 <main> landmark & WCAG 1.3.5 Form autocomplete
    const mainLandmarks = [...document.querySelectorAll('main, [role="main"]')].filter((el) => {
      if (el.getAttribute("aria-hidden") === "true" || el.hidden) return false;
      const st = getComputedStyle(el);
      return st.display !== "none" && st.visibility !== "hidden";
    });
    const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/i.test(window.location.hostname || "");
    if (mainLandmarks.length > 1) {
      addIssue({
        kind: "missing-main-landmark",
        category: "wcag",
        severity: "minor",
        penalty: 5,
        selector: "main",
        titleKo: `중복 <main> 랜드마크 ${mainLandmarks.length}개 감지`,
        titleEn: `Duplicate <main> landmarks detected (${mainLandmarks.length})`,
        fixKo: "페이지당 하나의 보이는 <main> 랜드마크만 유지하세요 (WCAG 1.3.1).",
        fixEn: "Keep exactly one visible <main> landmark per page (WCAG 1.3.1)."
      });
    } else if (!isLocalHost && mainLandmarks.length === 0) {
      addIssue({
        kind: "missing-main-landmark",
        category: "wcag",
        severity: "minor",
        penalty: 5,
        selector: "body",
        titleKo: "핵심 본문 <main> 랜드마크 누락",
        titleEn: "Missing <main> landmark region",
        fixKo: "페이지 핵심 본문 전체를 단 하나의 <main> 태그로 감싸세요 (WCAG 1.3.1).",
        fixEn: "Wrap primary page content inside a single <main> element (WCAG 1.3.1)."
      });
    }

    let missingAcCount = 0;
    for (const inputEl of document.querySelectorAll("form input")) {
      if (missingAcCount >= 4) break;
      if (inputEl.disabled || inputEl.readOnly || !isVisibleElement(inputEl)) continue;
      const rawType = String(inputEl.getAttribute("type") || "text").trim().toLowerCase();
      if (["hidden", "submit", "button", "reset", "checkbox", "radio", "file", "image", "range", "color", "date"].includes(rawType)) continue;
      const hint = `${inputEl.name || ""} ${inputEl.id || ""} ${inputEl.getAttribute("placeholder") || ""}`.toLowerCase();
      let suggested = null;
      if (rawType === "email" || /(?:^|[\s_-])e?mail(?:$|[\s_-])/.test(hint)) suggested = "email";
      else if (rawType === "password") suggested = /(new|confirm|signup|register|create)/.test(hint) ? "new-password" : "current-password";
      else if (rawType === "tel" || /(?:^|[\s_-])(phone|tel|mobile)(?:$|[\s_-])/.test(hint)) suggested = "tel";
      else if (/(?:^|[\s_-])(full[_-]?name|your[_-]?name|customer[_-]?name)(?:$|[\s_-])/.test(hint)) suggested = "name";
      else if (/(?:^|[\s_-])(postal|zip)(?:$|[\s_-])/.test(hint)) suggested = "postal-code";
      else if (/(?:^|[\s_-])(street|address[_-]?line1)(?:$|[\s_-])/.test(hint)) suggested = "street-address";
      else if (/(?:^|[\s_-])(cc[_-]?number|card[_-]?number)(?:$|[\s_-])/.test(hint)) suggested = "cc-number";
      if (!suggested) continue;
      const curAc = String(inputEl.getAttribute("autocomplete") || "").trim().toLowerCase();
      const isAuth = rawType === "email" || rawType === "password";
      if (!curAc || (isAuth && curAc === "off")) {
        missingAcCount += 1;
        const sel = describeEl(inputEl);
        addIssue({
          kind: "form-missing-autocomplete",
          category: "wcag",
          severity: "minor",
          penalty: 5,
          selector: sel,
          titleKo: `폼 autocomplete 속성 누락 (${sel})`,
          titleEn: `Form input missing autocomplete="${suggested}" (${sel})`,
          fixKo: `${sel} 입력창에 autocomplete="${suggested}" 속성을 추가하세요 (WCAG 1.3.5).`,
          fixEn: `Add autocomplete="${suggested}" to ${sel} so password managers and autofill work reliably (WCAG 1.3.5).`
        }, inputEl);
      }
    }

    // 10. Core Web Vitals (TTFB, LCP, lcp-lazy-loaded, CLS)
    const webVitals = { lcpMs: null, lcpElement: null, lcpTag: null, lcpLazyLoaded: false, ttfbMs: null, cls: 0 };
    try {
      if (typeof performance !== "undefined" && typeof performance.getEntriesByType === "function") {
        const nav = performance.getEntriesByType("navigation")[0];
        if (nav && Number.isFinite(Number(nav.responseStart))) {
          const start = Number(nav.requestStart || 0);
          webVitals.ttfbMs = Math.max(0, Math.round(Number(nav.responseStart) - (start > 0 && start <= Number(nav.responseStart) ? start : 0)));
        }
      }
    } catch {}
    let lcpNode = null;
    try {
      if (typeof PerformanceObserver === "function" && Array.isArray(PerformanceObserver.supportedEntryTypes)) {
        if (PerformanceObserver.supportedEntryTypes.includes("largest-contentful-paint")) {
          const lcpList = await new Promise((resolveLcp) => {
            const collected = [];
            let done = false;
            let obs = null;
            const finish = () => { if (done) return; done = true; try { obs?.disconnect(); } catch {} resolveLcp(collected); };
            try {
              obs = new PerformanceObserver((list) => { for (const e of list.getEntries()) collected.push(e); });
              obs.observe({ type: "largest-contentful-paint", buffered: true });
              setTimeout(() => { try { for (const e of obs?.takeRecords?.() || []) collected.push(e); } catch {} finish(); }, 35);
            } catch { finish(); }
          });
          const lastLcp = lcpList.length > 0 ? lcpList[lcpList.length - 1] : null;
          if (lastLcp) {
            const rawMs = Number(lastLcp.renderTime || lastLcp.loadTime || lastLcp.startTime || 0);
            if (Number.isFinite(rawMs) && rawMs > 0) webVitals.lcpMs = Math.round(rawMs);
            if (lastLcp.element && lastLcp.element.nodeType === 1) {
              lcpNode = lastLcp.element;
              webVitals.lcpElement = describeEl(lcpNode);
              webVitals.lcpTag = lcpNode.tagName ? lcpNode.tagName.toLowerCase() : null;
              if (webVitals.lcpTag === "img") {
                webVitals.lcpLazyLoaded = String(lcpNode.getAttribute("loading") || "").trim().toLowerCase() === "lazy";
              }
            }
          }
        }
        if (PerformanceObserver.supportedEntryTypes.includes("layout-shift")) {
          const shifts = await new Promise((resolveCls) => {
            const collected = [];
            let done = false;
            let obs = null;
            const finish = () => { if (done) return; done = true; try { obs?.disconnect(); } catch {} resolveCls(collected); };
            try {
              obs = new PerformanceObserver((list) => { for (const e of list.getEntries()) collected.push(e); });
              obs.observe({ type: "layout-shift", buffered: true });
              setTimeout(() => { try { for (const e of obs?.takeRecords?.() || []) collected.push(e); } catch {} finish(); }, 35);
            } catch { finish(); }
          });
          let clsSum = 0;
          for (const e of shifts) {
            if (!e || e.hadRecentInput) continue;
            const v = Number(e.value || 0);
            if (Number.isFinite(v) && v > 0) clsSum += v;
          }
          webVitals.cls = Number(clsSum.toFixed(3));
        }
      }
    } catch {}

    if (typeof webVitals.lcpMs === "number" && webVitals.lcpMs > 2500) {
      addIssue({
        kind: "lcp-slow",
        category: "visual",
        severity: "major",
        penalty: 10,
        selector: webVitals.lcpElement || "main",
        titleKo: `초기 핵심 콘텐츠(LCP) 지연 ${webVitals.lcpMs}ms`,
        titleEn: `Slow Largest Contentful Paint (LCP) ${webVitals.lcpMs}ms > 2500ms`,
        fixKo: `히어로 리소스(${webVitals.lcpElement || "LCP"})에 fetchpriority="high"와 preload를 적용하고 렌더링 차단 스크립트를 defer 하세요.`,
        fixEn: `Prioritize ${webVitals.lcpElement || "the LCP element"} with fetchpriority="high", preload critical assets, and defer non-critical scripts.`
      }, lcpNode && isVisibleElement(lcpNode) ? lcpNode : null);
    }
    if (webVitals.lcpLazyLoaded) {
      addIssue({
        kind: "lcp-lazy-loaded",
        category: "visual",
        severity: "minor",
        penalty: 6,
        selector: webVitals.lcpElement || "img",
        titleKo: `LCP 히어로 이미지 loading="lazy" 오적용 (${webVitals.lcpElement || "img"})`,
        titleEn: `Above-the-fold LCP image uses loading="lazy" (${webVitals.lcpElement || "img"})`,
        fixKo: `${webVitals.lcpElement || "img"}에서 loading="lazy"를 제거하고 fetchpriority="high"를 추가하세요.`,
        fixEn: `Remove loading="lazy" from ${webVitals.lcpElement || "the LCP image"} and add fetchpriority="high".`
      }, lcpNode && isVisibleElement(lcpNode) ? lcpNode : null);
    }
    if (typeof webVitals.ttfbMs === "number" && webVitals.ttfbMs > 800) {
      addIssue({
        kind: "ttfb-slow",
        category: "visual",
        severity: "major",
        penalty: 8,
        selector: "document",
        titleKo: `서버 첫 응답(TTFB) 지연 ${webVitals.ttfbMs}ms`,
        titleEn: `Slow Time to First Byte (TTFB) ${webVitals.ttfbMs}ms > 800ms`,
        fixKo: "CDN/엣지 캐싱 또는 ISR을 활성화하고 느린 SSR DB/API 쿼리를 최적화해 TTFB를 800ms 이하로 낮추세요.",
        fixEn: "Enable CDN/edge caching or static generation and optimize slow blocking SSR database/API calls so TTFB <= 800ms."
      });
    }
    if (webVitals.cls > 0.1) {
      addIssue({
        kind: "cls-shift",
        category: "visual",
        severity: "major",
        penalty: 10,
        selector: "body",
        titleKo: `누적 레이아웃 시프트(CLS) 초과 ${webVitals.cls}`,
        titleEn: `Cumulative Layout Shift (CLS) ${webVitals.cls} > 0.1`,
        fixKo: "이미지·배너·비동기 영역에 명시적 width/height 또는 aspect-ratio를 예약해 CLS를 0.1 이하로 낮추세요.",
        fixEn: "Reserve explicit width/height or aspect-ratio on images and async banners so CLS stays <= 0.1."
      });
    }

    // 10b. Remaining AI Slop / UI Focus checks (Parenthetical UI, Hero Pill Clutter, Duplicate Cards)
    let parenSlopCount = 0;
    for (const ctrl of document.querySelectorAll('button, a, h1, h2, h3, summary, label, [role="tab"], [role="button"]')) {
      if (parenSlopCount >= 5) break;
      if (!isVisibleElement(ctrl) || ctrl.closest(`#${HOST_ID}`)) continue;
      const txt = String(ctrl.innerText || "").replace(/\s+/g, " ").trim();
      const hit = findParentheticalUiLabel(txt);
      if (!hit) continue;
      parenSlopCount += 1;
      const sel = describeEl(ctrl);
      addIssue({
        kind: "slop-parenthetical-ui",
        category: "focus",
        severity: "minor",
        penalty: 4,
        selector: sel,
        titleKo: `UI 라벨 소괄호 군더더기 · "${txt.slice(0, 40)}"`,
        titleEn: `Parenthetical UI label clutter · "${txt.slice(0, 40)}"`,
        fixKo: `${sel}의 "${txt.slice(0, 48)}"에서 소괄호 설명을 없애고 짧고 명확한 라벨로 다듬으세요.`,
        fixEn: `Simplify "${txt.slice(0, 48)}" inside ${sel} to a concise plain label without parentheses.`
      }, ctrl);
    }

    const foldLimit = Math.max(760, window.innerHeight || 800);
    const pillEls = [];
    const pillByParent = new Map();
    for (const node of document.querySelectorAll("span, a, div, li")) {
      if (node.closest(`#${HOST_ID}`) || !isVisibleElement(node)) continue;
      if (node.children.length > 1) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width < 28 || rect.width > 220 || rect.height < 16 || rect.height > 40) continue;
      const txt = String(node.innerText || "").replace(/\s+/g, " ").trim();
      if (!txt || txt.length > 34) continue;
      const st = getComputedStyle(node);
      const radius = parseFloat(st.borderTopLeftRadius) || 0;
      const hasChrome = (st.backgroundColor && st.backgroundColor !== "rgba(0, 0, 0, 0)" && st.backgroundColor !== "transparent")
        || (parseFloat(st.borderTopWidth) || 0) >= 1;
      if (!hasChrome || radius < 6) continue;
      if (rect.top < foldLimit) pillEls.push(node);
      const parent = node.parentElement;
      if (parent) pillByParent.set(parent, (pillByParent.get(parent) || 0) + 1);
    }
    let maxClusterCount = 0;
    let maxClusterEl = null;
    for (const [parent, cnt] of pillByParent.entries()) {
      if (cnt > maxClusterCount) {
        maxClusterCount = cnt;
        maxClusterEl = parent;
      }
    }
    const maxPills = Math.max(pillEls.length, maxClusterCount);
    if (maxPills >= 7) {
      const targetEl = maxClusterEl && isVisibleElement(maxClusterEl) ? maxClusterEl : (pillEls[0] || null);
      const sel = targetEl ? describeEl(targetEl) : "main";
      addIssue({
        kind: "slop-pill-clutter",
        category: "focus",
        severity: "minor",
        penalty: 4,
        selector: sel,
        titleKo: `첫 화면 배지·칩 과밀 ${maxPills}개 · ${sel}`,
        titleEn: `${maxPills} badges or chips crowded above the fold · ${sel}`,
        fixKo: `${sel} 주변의 장식 배지를 핵심 2~3개만 남기고 나머지는 제거하거나 접기 영역으로 옮기세요.`,
        fixEn: `Trim badges and chips around ${sel} to 2-3 high-signal indicators and collapse or remove the rest.`
      }, targetEl);
    }

    let dupFound = 0;
    for (const parent of document.querySelectorAll("section, main, div, ul")) {
      if (dupFound >= 2 || parent.closest(`#${HOST_ID}`)) continue;
      const kids = [...parent.children].filter((k) => isVisibleElement(k));
      if (kids.length < 3 || kids.length > 24) continue;
      const freq = new Map();
      for (const k of kids) {
        const normTxt = String(k.innerText || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (normTxt.length < 24 || normTxt.length > 360) continue;
        const entry = freq.get(normTxt) || { count: 0, el: k };
        entry.count += 1;
        freq.set(normTxt, entry);
      }
      for (const { count, el: sampleEl } of freq.values()) {
        if (count >= 3) {
          dupFound += 1;
          const sel = describeEl(parent);
          addIssue({
            kind: "slop-duplicate-cards",
            category: "focus",
            severity: "minor",
            penalty: 4,
            selector: sel,
            titleKo: `동일한 복붙 카드 ${count}개 반복 · ${sel}`,
            titleEn: `${count} identical copy-pasted cards repeated · ${sel}`,
            fixKo: `${sel}에 반복된 복붙 카드를 실제 고유 콘텐츠로 교체하거나 불필요한 항목을 삭제하세요.`,
            fixEn: `Replace the ${count} duplicated placeholder cards inside ${sel} with unique real content.`
          }, sampleEl);
          break;
        }
      }
    }

    const focusIssues = issues.filter((i) => i.category === "focus");
    let focusScore = 100;
    for (const fi of focusIssues) focusScore -= Number(fi.penalty || 4);
    focusScore = Math.max(0, Math.min(100, Math.round(focusScore)));
    const combinedRuntimeErrors = [...runtimeErrors, ...collectPassiveFailedResources()].slice(0, 8);

    // Compute 0-100 Health Score
    let score = 100;
    for (const iss of issues) score -= Number(iss.penalty || 6);
    const healthScore = Math.max(0, Math.min(100, Math.round(score)));
    const grade = healthScore >= 90 ? "A" : (healthScore >= 75 ? "B" : (healthScore >= 55 ? "C" : (healthScore >= 40 ? "D" : "F")));
    const verdict = issues.length === 0 ? "PASS" : "FAIL";

    pinnedEntries = pinCandidates;
    pinsVisible = Boolean(showPins);
    if (pinCandidates.length > 0) {
      await renderPinsBatched(pinCandidates);
    } else {
      clearPins();
    }

    const sameOriginLinks = [];
    const seenSameOriginLinks = new Set();
    try {
      const currentNoHash = window.location.href.split("#")[0];
      for (const node of document.querySelectorAll("a[href], img[src]")) {
        if (sameOriginLinks.length >= 12) break;
        const rawRef = String(node.getAttribute("href") || node.getAttribute("src") || "").trim();
        if (!rawRef || rawRef.startsWith("#") || /^(?:mailto:|tel:|javascript:|data:|blob:)/i.test(rawRef)) continue;
        try {
          const parsed = new URL(rawRef, window.location.href);
          if (parsed.origin !== window.location.origin) continue;
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
          const clean = `${parsed.origin}${parsed.pathname}${parsed.search}`;
          if (clean === currentNoHash || seenSameOriginLinks.has(clean)) continue;
          seenSameOriginLinks.add(clean);
          sameOriginLinks.push({ url: clean, kind: node.tagName.toLowerCase() === "img" ? "image" : "link" });
        } catch {}
      }
    } catch {}

    return {
      url: window.location.href,
      origin: window.location.origin,
      title: docTitle || window.location.hostname,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      healthScore,
      grade,
      verdict,
      focusScore,
      slopCount: focusIssues.length,
      runtimeErrors: combinedRuntimeErrors,
      overflowPx,
      webVitals,
      socialPreview,
      supabaseDetected: Boolean(supabaseProjectUrl),
      supabaseProjectUrl: supabaseProjectUrl || null,
      hasSupabaseAnonKey: Boolean(detectedAnonKey),
      sameOriginScriptUrls: sameOriginScriptUrls.slice(0, 6),
      sameOriginLinks,
      pinCount: pinCandidates.length,
      issues
    };
  }

  function getImplicitRole(el) {
    if (!el || el.nodeType !== 1) return "";
    const explicit = (el.getAttribute("role") || "").trim().toLowerCase();
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "button") return "button";
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      const t = (el.getAttribute("type") || "text").toLowerCase();
      if (["button", "submit", "reset"].includes(t)) return "button";
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      if (t === "search") return "searchbox";
      return "textbox";
    }
    return "";
  }

  function getAccessibleNameForRecorder(el) {
    if (!el || el.nodeType !== 1) return "";
    const aria = (el.getAttribute("aria-label") || "").trim();
    if (aria) return aria;
    const lb = el.getAttribute("aria-labelledby");
    if (lb) {
      const txt = lb.split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" ").trim();
      if (txt) return txt;
    }
    if (el.labels && el.labels.length > 0) {
      const lt = [...el.labels].map((l) => l.innerText || "").join(" ").trim();
      if (lt) return lt;
    }
    if (el.id) {
      try {
        const linked = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (linked?.innerText?.trim()) return linked.innerText.trim();
      } catch {}
    }
    const ph = (el.getAttribute("placeholder") || "").trim();
    if (ph) return ph;
    const title = (el.getAttribute("title") || "").trim();
    if (title) return title;
    const txt = (el.innerText || "").replace(/\s+/g, " ").trim();
    if (txt) return txt.slice(0, 80);
    return (el.querySelector?.("img[alt]")?.getAttribute("alt") || "").trim();
  }

  function extractSemanticLocator(el) {
    const loc = {};
    const testId = (el.getAttribute("data-testid") || el.getAttribute("data-test") || el.getAttribute("data-cy") || "").trim();
    if (testId) loc.testId = testId.slice(0, 120);

    const role = getImplicitRole(el);
    const accName = getAccessibleNameForRecorder(el).slice(0, 120);
    if (role) loc.role = role;
    if (accName) loc.name = accName;

    if (el.labels && el.labels.length > 0) {
      const lbl = [...el.labels].map((l) => l.innerText || "").join(" ").replace(/\s+/g, " ").trim();
      if (lbl) loc.label = lbl.slice(0, 120);
    } else if (el.id) {
      try {
        const linked = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (linked?.innerText?.trim()) loc.label = linked.innerText.replace(/\s+/g, " ").trim().slice(0, 120);
      } catch {}
    }

    const ph = (el.getAttribute("placeholder") || "").trim();
    if (ph) loc.placeholder = ph.slice(0, 120);

    const visibleText = (el.innerText || "").replace(/\s+/g, " ").trim();
    if (visibleText && visibleText.length <= 80 && el.tagName.toLowerCase() !== "select") {
      loc.text = visibleText;
    }

    const tag = el.tagName.toLowerCase();
    if (el.id) {
      loc.cssFallback = `${tag}#${el.id}`;
    } else if (el.getAttribute("name")) {
      loc.cssFallback = `${tag}[name="${el.getAttribute("name")}"]`;
    } else {
      loc.cssFallback = tag;
    }
    return loc;
  }

  function isSensitiveInputEl(el) {
    if (!el || el.nodeType !== 1) return false;
    const type = (el.getAttribute("type") || "").toLowerCase();
    if (type === "password") return true;
    const combined = [
      el.getAttribute("name") || "",
      el.id || "",
      el.getAttribute("autocomplete") || "",
      el.getAttribute("placeholder") || "",
      getAccessibleNameForRecorder(el)
    ].join(" ");
    return SENSITIVE_FIELD_RE.test(combined);
  }

  function flashElementRing(el, kind = "ok") {
    if (!el || !el.isConnected) return;
    const root = ensureOverlayHost();
    const layer = root.getElementById("pr-layer");
    if (!layer) return;
    layer.classList.remove("hidden");
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    const ring = document.createElement("div");
    ring.className = `ring ${kind}`;
    ring.style.left = `${Math.max(0, Math.round(r.left) - 3)}px`;
    ring.style.top = `${Math.max(0, Math.round(r.top) - 3)}px`;
    ring.style.width = `${Math.round(r.width) + 6}px`;
    ring.style.height = `${Math.round(r.height) + 6}px`;
    layer.appendChild(ring);
    setTimeout(() => {
      ring.style.opacity = "0";
      setTimeout(() => ring.remove(), 220);
    }, 650);
  }

  function updateRecPill() {
    if (!overlayRoot) return;
    const layer = overlayRoot.getElementById("pr-layer");
    if (!layer) return;
    let pill = overlayRoot.getElementById("pr-rec-pill");
    if (!isRecording) {
      if (pill) pill.remove();
      return;
    }
    layer.classList.remove("hidden");
    if (!pill) {
      pill = document.createElement("div");
      pill.id = "pr-rec-pill";
      pill.className = "rec-pill";
      const dot = document.createElement("span");
      dot.className = "rec-dot";
      const txt = document.createElement("span");
      txt.id = "pr-rec-text";
      pill.append(dot, txt);
      layer.appendChild(pill);
    }
    const label = overlayRoot.getElementById("pr-rec-text");
    if (label) label.textContent = `REC · ${recordedSteps.length} step${recordedSteps.length === 1 ? "" : "s"}`;
  }

  function pushRecordedStep(step, targetEl = null) {
    const entry = {
      id: `step-${recordedSteps.length + 1}`,
      ...step
    };
    recordedSteps.push(entry);
    updateRecPill();
    if (targetEl) flashElementRing(targetEl, "ok");
    try {
      chrome.runtime?.sendMessage?.({ type: "RECORDED_STEP", step: entry, startUrl: recordedStartUrl });
    } catch {}
    return entry;
  }

  function startRecording({ initialSteps = [] } = {}) {
    if (isRecording) return { ok: true, recording: true, startUrl: recordedStartUrl, steps: recordedSteps };
    isRecording = true;
    recordedStartUrl = window.location.href;
    recordedSteps = Array.isArray(initialSteps) ? [...initialSteps] : [];
    secretSeq = 1;
    ensureOverlayHost();
    updateRecPill();

    recClickHandler = (ev) => {
      const raw = ev.target;
      if (!raw || raw.nodeType !== 1 || raw.closest(`#${HOST_ID}`)) return;
      const el = raw.closest("button, a[href], [role='button'], [role='link'], [role='tab'], input[type='submit'], input[type='button'], input[type='checkbox'], input[type='radio']") || raw;
      const tag = el.tagName.toLowerCase();
      if (tag === "input" && !["submit", "button", "checkbox", "radio"].includes((el.type || "").toLowerCase())) return;
      if (tag === "textarea" || tag === "select" || tag === "html" || tag === "body") return;
      const locator = extractSemanticLocator(el);
      const label = locator.name || locator.text || locator.testId || locator.cssFallback || tag;
      pushRecordedStep({ action: "click", label: `Click ${label}`, locator }, el);
    };

    recChangeHandler = (ev) => {
      const el = ev.target;
      if (!el || el.nodeType !== 1 || el.closest(`#${HOST_ID}`)) return;
      const tag = el.tagName.toLowerCase();
      if (tag === "select") {
        const locator = extractSemanticLocator(el);
        const selText = el.options?.[el.selectedIndex]?.textContent?.trim() || el.value;
        pushRecordedStep({
          action: "select",
          label: `Select "${selText}" in ${locator.label || locator.name || "select"}`,
          locator,
          value: el.value
        }, el);
      } else if (tag === "input" || tag === "textarea") {
        const type = (el.getAttribute("type") || "text").toLowerCase();
        if (["checkbox", "radio", "submit", "button", "file"].includes(type)) return;
        const locator = extractSemanticLocator(el);
        const sensitive = isSensitiveInputEl(el);
        const fieldLabel = locator.label || locator.placeholder || locator.name || "field";
        if (sensitive) {
          const envVar = `PROOFRUN_SECRET_${secretSeq}`;
          secretSeq += 1;
          pushRecordedStep({
            action: "fill",
            label: `Fill ${fieldLabel} (redacted)`,
            locator,
            value: `$${envVar}`,
            envVar,
            redacted: true
          }, el);
        } else {
          pushRecordedStep({
            action: "fill",
            label: `Fill ${fieldLabel}`,
            locator,
            value: String(el.value ?? "").slice(0, 200)
          }, el);
        }
      }
    };

    recKeyHandler = (ev) => {
      if (ev.key !== "Enter") return;
      const el = ev.target;
      if (!el || el.nodeType !== 1 || el.closest(`#${HOST_ID}`)) return;
      if (el.tagName.toLowerCase() === "input") {
        pushRecordedStep({ action: "press", key: "Enter", label: "Press Enter" }, el);
      }
    };

    document.addEventListener("click", recClickHandler, true);
    document.addEventListener("change", recChangeHandler, true);
    document.addEventListener("keydown", recKeyHandler, true);
    return { ok: true, recording: true, startUrl: recordedStartUrl, steps: recordedSteps };
  }

  function stopRecording() {
    isRecording = false;
    if (recClickHandler) document.removeEventListener("click", recClickHandler, true);
    if (recChangeHandler) document.removeEventListener("change", recChangeHandler, true);
    if (recKeyHandler) document.removeEventListener("keydown", recKeyHandler, true);
    recClickHandler = null;
    recChangeHandler = null;
    recKeyHandler = null;
    updateRecPill();
    return {
      ok: true,
      recording: false,
      startUrl: recordedStartUrl || window.location.href,
      steps: [...recordedSteps]
    };
  }

  function resolveSemanticElementInPage(loc) {
    const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (loc?.testId) {
      try {
        const esc = CSS.escape(loc.testId);
        const el = document.querySelector(`[data-testid="${esc}"], [data-test="${esc}"], [data-cy="${esc}"]`);
        if (el && isVisibleElement(el)) return { el, matchedBy: "testid" };
      } catch {}
    }
    if (loc?.role && loc?.name) {
      const wantRole = norm(loc.role);
      const wantName = norm(loc.name);
      for (const el of document.querySelectorAll("button, a[href], input, select, textarea, [role]")) {
        if (!isVisibleElement(el)) continue;
        if (getImplicitRole(el) !== wantRole) continue;
        const acc = norm(getAccessibleNameForRecorder(el));
        if (acc === wantName || acc.includes(wantName)) return { el, matchedBy: "role-name" };
      }
    }
    if (loc?.label) {
      const wantLabel = norm(loc.label);
      for (const lbl of document.querySelectorAll("label")) {
        const lt = norm(lbl.innerText);
        if (!lt || (lt !== wantLabel && !lt.includes(wantLabel))) continue;
        const target = lbl.control || (lbl.htmlFor ? document.getElementById(lbl.htmlFor) : lbl.querySelector("input, select, textarea"));
        if (target && isVisibleElement(target)) return { el: target, matchedBy: "label" };
      }
    }
    if (loc?.placeholder) {
      const wantPh = norm(loc.placeholder);
      for (const el of document.querySelectorAll("input[placeholder], textarea[placeholder]")) {
        if (!isVisibleElement(el)) continue;
        const ph = norm(el.getAttribute("placeholder"));
        if (ph === wantPh || ph.includes(wantPh)) return { el, matchedBy: "placeholder" };
      }
    }
    if (loc?.text) {
      const wantText = norm(loc.text);
      for (const el of document.querySelectorAll("button, a, [role='button'], [role='link'], [role='tab'], label, h1, h2, h3, p, span")) {
        if (!isVisibleElement(el)) continue;
        const txt = norm(el.innerText);
        if (txt === wantText || (txt.length <= wantText.length + 24 && txt.includes(wantText))) {
          return { el, matchedBy: "text" };
        }
      }
    }
    if (loc?.cssFallback) {
      try {
        const el = document.querySelector(loc.cssFallback);
        if (el && isVisibleElement(el)) return { el, matchedBy: "css" };
      } catch {}
    }
    return null;
  }

  async function replayRecordedFlow(flow, { stepDelayMs = 220 } = {}) {
    if (isRecording) stopRecording();
    const steps = Array.isArray(flow?.steps) ? flow.steps : [];
    const results = [];
    let allOk = true;

    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i];
      const t0 = Date.now();
      let status = "PASSED";
      let error = null;
      let matchedBy = null;

      try {
        if (["click", "fill", "select", "assert-visible"].includes(step.action)) {
          let hit = null;
          const deadline = Date.now() + 2500;
          while (Date.now() <= deadline) {
            hit = resolveSemanticElementInPage(step.locator);
            if (hit) break;
            await new Promise((r) => setTimeout(r, 120));
          }
          if (!hit) {
            status = "FAILED";
            error = `Element not found for "${step.label || step.action}"`;
          } else {
            matchedBy = hit.matchedBy;
            hit.el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
            flashElementRing(hit.el, "ok");
            const tag = hit.el.tagName.toLowerCase();
            if (step.action === "click") {
              hit.el.focus?.();
              hit.el.click();
            } else if (step.action === "fill") {
              hit.el.focus?.();
              const val = step.redacted ? "" : String(step.value ?? "");
              const proto = tag === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
              if (setter) setter.call(hit.el, val);
              else hit.el.value = val;
              hit.el.dispatchEvent(new Event("input", { bubbles: true }));
              hit.el.dispatchEvent(new Event("change", { bubbles: true }));
            } else if (step.action === "select") {
              hit.el.focus?.();
              hit.el.value = String(step.value ?? "");
              hit.el.dispatchEvent(new Event("input", { bubbles: true }));
              hit.el.dispatchEvent(new Event("change", { bubbles: true }));
            }
          }
        } else if (step.action === "assert-text" || step.action === "wait-text") {
          const deadline = Date.now() + 2000;
          let matched = false;
          while (Date.now() <= deadline) {
            if (String(document.body?.innerText || "").toLowerCase().includes(String(step.text || "").toLowerCase())) {
              matched = true;
              break;
            }
            await new Promise((r) => setTimeout(r, 120));
          }
          if (!matched) {
            status = "FAILED";
            error = `Expected text "${step.text}" not visible`;
          } else {
            matchedBy = "text";
          }
        } else if (step.action === "assert-url") {
          if (!window.location.href.includes(String(step.url || ""))) {
            status = "FAILED";
            error = `Expected URL to contain "${step.url}"`;
          }
        } else if (step.action === "audit-checkpoint") {
          const rep = await runPassiveAudit({ showPins: true });
          if (rep.verdict !== "PASS") {
            status = "FAILED";
            error = `Checkpoint QA score ${rep.healthScore}/100 (${rep.issues.length} issues)`;
          }
        }
      } catch (err) {
        status = "FAILED";
        error = err?.message || String(err);
      }

      results.push({
        id: step.id || `step-${i + 1}`,
        index: i + 1,
        action: step.action,
        label: step.label || step.action,
        status,
        ...(matchedBy ? { matchedBy } : {}),
        ...(error ? { error } : {}),
        durationMs: Date.now() - t0
      });

      if (status === "FAILED") {
        allOk = false;
        if (step.action !== "audit-checkpoint") break;
      }
      if (stepDelayMs > 0) await new Promise((r) => setTimeout(r, stepDelayMs));
    }

    return {
      ok: allOk,
      stepsPassed: results.filter((r) => r.status === "PASSED").length,
      stepsTotal: steps.length,
      stepResults: results
    };
  }

  function inspectPickedElement(el) {
    if (!el || el.nodeType !== 1) return null;
    const rect = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    const sel = describeEl(el);
    const text = String(el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
    let htmlSnippet = "";
    try {
      const clone = el.cloneNode(true);
      if (clone.querySelectorAll) {
        for (const inp of clone.querySelectorAll("input, textarea")) {
          if (inp.type === "password" || SENSITIVE_FIELD_RE.test(`${inp.name || ""} ${inp.id || ""}`)) {
            inp.removeAttribute("value");
          }
        }
      }
      htmlSnippet = String(clone.outerHTML || "").replace(/\s+/g, " ").trim().slice(0, 260);
    } catch {}
    return {
      selector: sel,
      tag: el.tagName.toLowerCase(),
      role: getImplicitRole(el) || null,
      text,
      reactComponent: getReactComponentHint(el),
      rect: {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      },
      styles: {
        display: st.display,
        fontSize: st.fontSize,
        fontWeight: st.fontWeight,
        color: st.color,
        backgroundColor: st.backgroundColor,
        padding: st.padding,
        borderRadius: st.borderRadius
      },
      htmlSnippet,
      runtimeErrors: [...runtimeErrors, ...collectPassiveFailedResources()].slice(0, 5),
      pageUrl: window.location.href,
      viewport: { width: window.innerWidth, height: window.innerHeight }
    };
  }

  function removePickerOverlay() {
    if (pickerBoxEl) { pickerBoxEl.remove(); pickerBoxEl = null; }
    if (pickerLabelEl) { pickerLabelEl.remove(); pickerLabelEl = null; }
  }

  function stopElementPicker() {
    isPicking = false;
    if (pickerMoveHandler) { document.removeEventListener("mousemove", pickerMoveHandler, true); pickerMoveHandler = null; }
    if (pickerClickHandler) { document.removeEventListener("click", pickerClickHandler, true); pickerClickHandler = null; }
    if (pickerKeyHandler) { document.removeEventListener("keydown", pickerKeyHandler, true); pickerKeyHandler = null; }
    removePickerOverlay();
    return { picking: false };
  }

  function startElementPicker() {
    if (isPicking) return { picking: true };
    stopElementPicker();
    isPicking = true;
    const root = ensureOverlayHost();
    pickerBoxEl = document.createElement("div");
    pickerBoxEl.style.cssText = "position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #2563eb;background:rgba(37,99,235,0.12);border-radius:4px;box-sizing:border-box;display:none;";
    pickerLabelEl = document.createElement("div");
    pickerLabelEl.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;background:#0f172a;color:#f8fafc;font:700 11px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;padding:3px 7px;border-radius:6px;box-shadow:0 4px 12px rgba(0,0,0,0.28);display:none;max-width:280px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
    root.append(pickerBoxEl, pickerLabelEl);

    pickerMoveHandler = (ev) => {
      if (!isPicking) return;
      const target = ev.target;
      if (!target || target.nodeType !== 1 || target.id === HOST_ID || target.closest?.(`#${HOST_ID}`)) return;
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pickerBoxEl.style.display = "block";
      pickerBoxEl.style.left = `${Math.round(rect.left)}px`;
      pickerBoxEl.style.top = `${Math.round(rect.top)}px`;
      pickerBoxEl.style.width = `${Math.round(rect.width)}px`;
      pickerBoxEl.style.height = `${Math.round(rect.height)}px`;
      const comp = getReactComponentHint(target);
      const label = `${comp ? `<${comp}> ` : ""}${describeEl(target)} · ${Math.round(rect.width)}×${Math.round(rect.height)}`;
      pickerLabelEl.textContent = label;
      pickerLabelEl.style.display = "block";
      pickerLabelEl.style.left = `${Math.max(6, Math.min(window.innerWidth - 220, Math.round(rect.left)))}px`;
      pickerLabelEl.style.top = `${Math.max(6, Math.round(rect.top) > 28 ? Math.round(rect.top) - 26 : Math.round(rect.bottom) + 6)}px`;
    };

    pickerClickHandler = (ev) => {
      if (!isPicking) return;
      const target = ev.target;
      if (!target || target.nodeType !== 1 || target.id === HOST_ID || target.closest?.(`#${HOST_ID}`)) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      const picked = inspectPickedElement(target);
      stopElementPicker();
      flashElementRing(target, "ok");
      try {
        chrome?.runtime?.sendMessage?.({ type: "ELEMENT_PICKED", picked });
      } catch {}
    };

    pickerKeyHandler = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        stopElementPicker();
        try {
          chrome?.runtime?.sendMessage?.({ type: "PICKER_CANCELLED" });
        } catch {}
      }
    };

    document.addEventListener("mousemove", pickerMoveHandler, true);
    document.addEventListener("click", pickerClickHandler, true);
    document.addEventListener("keydown", pickerKeyHandler, true);
    return { picking: true };
  }

  globalThis.__PROOFRUN_AUDIT__ = {
    runPassiveAudit,
    highlightPin,
    setPinsVisible,
    clearPins,
    startRecording,
    stopRecording,
    replayRecordedFlow,
    extractSemanticLocator,
    startElementPicker,
    stopElementPicker,
    inspectPickedElement,
    getRuntimeErrors: () => [...runtimeErrors, ...collectPassiveFailedResources()].slice(0, 8),
    getEphemeralSupabaseKey: () => ephemeralSupabaseKey,
    getPinCount: () => pinnedEntries.length
  };
})();
