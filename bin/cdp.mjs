import { spawn } from "node:child_process";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAC_BROWSERS = [
  { name: "Google Chrome", path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
  { name: "Brave Browser", path: "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" },
  { name: "Microsoft Edge", path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
  { name: "Arc", path: "/Applications/Arc.app/Contents/MacOS/Arc" },
  { name: "Chromium", path: "/Applications/Chromium.app/Contents/MacOS/Chromium" },
  { name: "Google Chrome Canary", path: "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary" }
];

const LINUX_BROWSERS = [
  { name: "Google Chrome", path: "/usr/bin/google-chrome" },
  { name: "Google Chrome", path: "/usr/bin/google-chrome-stable" },
  { name: "Chromium", path: "/usr/bin/chromium" },
  { name: "Chromium", path: "/usr/bin/chromium-browser" },
  { name: "Chromium", path: "/snap/bin/chromium" },
  { name: "Microsoft Edge", path: "/usr/bin/microsoft-edge" },
  { name: "Brave Browser", path: "/usr/bin/brave-browser" }
];

function getWindowsBrowsers() {
  const roots = [
    process.env.PROGRAMFILES,
    process.env["PROGRAMFILES(X86)"],
    process.env.LOCALAPPDATA
  ].filter(Boolean);
  const rels = [
    { name: "Google Chrome", rel: join("Google", "Chrome", "Application", "chrome.exe") },
    { name: "Microsoft Edge", rel: join("Microsoft", "Edge", "Application", "msedge.exe") },
    { name: "Brave Browser", rel: join("BraveSoftware", "Brave-Browser", "Application", "brave.exe") }
  ];
  const out = [];
  for (const root of roots) {
    for (const item of rels) {
      out.push({ name: item.name, path: join(root, item.rel) });
    }
  }
  return out;
}

async function isExecutable(filePath) {
  if (!filePath) return false;
  try {
    await access(filePath, process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function findSystemBrowser({ browserPath = null } = {}) {
  const envCandidates = [browserPath, process.env.PROOFRUN_CHROME_PATH, process.env.CHROME_PATH].filter(Boolean);
  for (const candidate of envCandidates) {
    if (await isExecutable(candidate)) {
      return { executablePath: candidate, name: "Chrome" };
    }
  }

  const list = process.platform === "darwin"
    ? MAC_BROWSERS
    : process.platform === "win32"
      ? getWindowsBrowsers()
      : LINUX_BROWSERS;

  for (const item of list) {
    if (await isExecutable(item.path)) {
      return { executablePath: item.path, name: item.name };
    }
  }
  return null;
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.eventListeners = new Set();

    ws.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8"));
      } catch {
        return;
      }
      if (typeof msg.id === "number") {
        const slot = this.pending.get(msg.id);
        if (!slot) return;
        this.pending.delete(msg.id);
        if (msg.error) {
          slot.reject(new Error(`CDP ${slot.method} failed: ${msg.error.message || JSON.stringify(msg.error)}`));
        } else {
          slot.resolve(msg.result ?? {});
        }
        return;
      }
      if (msg.method) {
        for (const fn of this.eventListeners) fn(msg);
      }
    });

    ws.addEventListener("close", () => {
      for (const [, slot] of this.pending) {
        slot.reject(new Error("CDP WebSocket closed"));
      }
      this.pending.clear();
    });
  }

  static connect(wsUrl, timeoutMs = 20_000) {
    if (typeof globalThis.WebSocket !== "function") {
      return Promise.reject(new Error("Node 22+ built-in WebSocket is required for zero-install Chrome CDP capture."));
    }
    return new Promise((resolvePromise, rejectPromise) => {
      let settled = false;
      const ws = new globalThis.WebSocket(wsUrl);
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch {}
        rejectPromise(new Error("Timed out connecting to Chrome DevTools WebSocket"));
      }, timeoutMs);
      ws.addEventListener("open", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolvePromise(new CdpClient(ws));
      }, { once: true });
      ws.addEventListener("error", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rejectPromise(new Error("Failed to connect to Chrome DevTools WebSocket"));
      }, { once: true });
    });
  }

  send(method, params = {}, sessionId = undefined) {
    return new Promise((resolvePromise, rejectPromise) => {
      if (this.ws.readyState !== 1) {
        rejectPromise(new Error(`CDP WebSocket not open (state=${this.ws.readyState})`));
        return;
      }
      const id = this.nextId++;
      this.pending.set(id, { resolve: resolvePromise, reject: rejectPromise, method });
      const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
      this.ws.send(JSON.stringify(payload));
    });
  }

  onEvent(fn) {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

function launchChromeProcess(executablePath, userDataDir, opts = 20_000) {
  const timeoutMs = typeof opts === "number" ? opts : (opts?.timeoutMs ?? 20_000);
  const headless = typeof opts === "object" && opts !== null && opts.headless === false ? false : true;
  const args = [
    ...(headless ? ["--headless=new"] : []),
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-sync",
    "--disable-translate",
    "--mute-audio",
    "--hide-scrollbars",
    "--metrics-recording-only",
    "--disable-gpu",
    ...(process.platform === "linux" ? ["--disable-dev-shm-usage"] : []),
    "about:blank"
  ];
  if (
    process.platform === "linux" &&
    ((typeof process.getuid === "function" && process.getuid() === 0) || Boolean(process.env.CI))
  ) {
    args.push("--no-sandbox");
  }

  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(executablePath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderrBuf = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill("SIGKILL"); } catch {}
      const tail = stderrBuf.trim().slice(-300);
      rejectPromise(
        new Error(
          `Chrome did not expose DevTools endpoint within ${timeoutMs}ms${tail ? `: ${tail}` : ""}`
        )
      );
    }, timeoutMs);

    child.stderr.on("data", (chunk) => {
      if (settled) return;
      stderrBuf += chunk.toString("utf8");
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderrBuf);
      if (match) {
        settled = true;
        clearTimeout(timer);
        resolvePromise({ child, wsUrl: match[1] });
      }
    });

    child.once("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(err);
    });

    child.once("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(new Error(`Chrome exited early (code ${code}): ${stderrBuf.slice(0, 300)}`));
    });
  });
}

export const NETWORK_THROTTLE_PRESETS = Object.freeze({
  none: null,
  "4g": Object.freeze({
    offline: false,
    latency: 40,
    downloadThroughput: 1_125_000,
    uploadThroughput: 375_000,
    connectionType: "cellular4g"
  }),
  "fast-3g": Object.freeze({
    offline: false,
    latency: 150,
    downloadThroughput: 204_800,
    uploadThroughput: 96_000,
    connectionType: "cellular3g"
  }),
  "slow-3g": Object.freeze({
    offline: false,
    latency: 400,
    downloadThroughput: 51_200,
    uploadThroughput: 25_600,
    connectionType: "cellular3g"
  }),
  offline: Object.freeze({
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
    connectionType: "none"
  })
});

export function normalizeThrottlePreset(input) {
  if (input === null || input === undefined || input === "" || input === false) return "none";
  const key = String(input).trim().toLowerCase().replace(/\s+/g, "-");
  if (!Object.prototype.hasOwnProperty.call(NETWORK_THROTTLE_PRESETS, key)) {
    throw new Error(`Invalid network throttle preset "${input}". Expected one of: none, 4g, fast-3g, slow-3g, offline.`);
  }
  return key;
}

function createCdpPage(client, sessionId, viewport, networkHeadersCache = null) {
  const listeners = { console: [], pageerror: [], requestfailed: [], response: [] };
  const inFlight = new Set();
  const requestUrls = new Map();
  let mainFrameId = null;
  let mainDocRequestId = null;
  let mainDocUrlKey = null;
  let mainDocStatus = null;
  let mainDocHeaders = {};
  let loadResolvers = [];

  const normalizeLowerHeaders = (rawHeaders) => {
    const out = {};
    if (!rawHeaders || typeof rawHeaders !== "object") return out;
    for (const [k, v] of Object.entries(rawHeaders)) {
      const lower = String(k || "").trim().toLowerCase();
      if (lower) out[lower] = Array.isArray(v) ? v.join(", ") : String(v ?? "");
    }
    return out;
  };

  const emit = (name, arg) => {
    for (const fn of listeners[name] ?? []) {
      try { fn(arg); } catch {}
    }
  };

  const unsub = client.onEvent((msg) => {
    if (msg.sessionId !== sessionId) return;
    const { method, params = {} } = msg;

    if (method === "Page.loadEventFired") {
      const pending = loadResolvers;
      loadResolvers = [];
      for (const fn of pending) fn();
      return;
    }

    if (method === "Network.requestWillBeSent") {
      inFlight.add(params.requestId);
      requestUrls.set(params.requestId, params.request?.url ?? "");
      if (params.type === "Document" && (!mainFrameId || params.frameId === mainFrameId)) {
        if (!mainFrameId && params.frameId) mainFrameId = params.frameId;
        mainDocRequestId = params.requestId;
      }
      return;
    }

    if (method === "Network.responseReceived") {
      const url = params.response?.url ?? requestUrls.get(params.requestId) ?? "";
      const status = params.response?.status ?? 0;
      const lowerHeaders = normalizeLowerHeaders(params.response?.headers);
      const fromCache = Boolean(params.response?.fromDiskCache || params.response?.fromPrefetchCache || status === 304);
      const urlKey = String(url).split("#")[0];
      if (params.type === "Document" && (!mainFrameId || params.frameId === mainFrameId)) {
        mainDocStatus = status;
        mainDocRequestId = params.requestId;
        mainDocUrlKey = urlKey;
        const cached = networkHeadersCache?.get(urlKey) || null;
        if (!fromCache && Object.keys(lowerHeaders).length > 0) {
          mainDocHeaders = { ...lowerHeaders };
          if (networkHeadersCache && urlKey) networkHeadersCache.set(urlKey, { ...lowerHeaders });
        } else {
          // Chromium strips headers like Strict-Transport-Security from disk-cached responses;
          // preserve the live network response headers observed earlier for this URL.
          mainDocHeaders = cached ? { ...cached, ...lowerHeaders } : { ...lowerHeaders };
        }
      }
      emit("response", { status: () => status, url: () => url, headers: () => ({ ...lowerHeaders }) });
      return;
    }

    if (method === "Network.responseReceivedExtraInfo") {
      if (params.requestId && params.requestId === mainDocRequestId && params.headers) {
        const extraLower = normalizeLowerHeaders(params.headers);
        if (Object.keys(extraLower).length > 0) {
          mainDocHeaders = { ...mainDocHeaders, ...extraLower };
          if (networkHeadersCache && mainDocUrlKey) {
            const prev = networkHeadersCache.get(mainDocUrlKey) || {};
            networkHeadersCache.set(mainDocUrlKey, { ...prev, ...extraLower });
          }
        }
      }
      return;
    }

    if (method === "Network.loadingFinished") {
      inFlight.delete(params.requestId);
      return;
    }

    if (method === "Network.loadingFailed") {
      inFlight.delete(params.requestId);
      if (params.canceled) return;
      const url = requestUrls.get(params.requestId) ?? "";
      const errorText = params.errorText || "requestfailed";
      emit("requestfailed", { url: () => url, failure: () => ({ errorText }) });
      return;
    }

    if (method === "Runtime.consoleAPICalled") {
      const type = params.type === "warning" ? "warning" : params.type || "log";
      const text = (params.args || []).map((a) => a.value ?? a.description ?? "").join(" ").trim();
      emit("console", { type: () => type, text: () => text });
      return;
    }

    if (method === "Runtime.exceptionThrown") {
      const details = params.exceptionDetails || {};
      const text = details.exception?.description || details.text || "Uncaught exception";
      emit("pageerror", new Error(text));
      return;
    }

    if (method === "Log.entryAdded") {
      const entry = params.entry || {};
      const level = String(entry.level || "").toLowerCase();
      const source = String(entry.source || "").toLowerCase();
      const text = String(entry.text || "").trim();
      if (!text) return;
      if (
        (level === "error" && (source === "security" || source === "violation")) ||
        /content security policy|content-security-policy|mixed content|blocked:mixed-content/i.test(text)
      ) {
        emit("console", { type: () => "error", text: () => text });
      }
    }
  });

  async function evalExpr(expression) {
    const res = await client.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    }, sessionId);
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || "Evaluation failed");
    }
    return res.result?.value;
  }

  let lastUrl = "about:blank";

  return {
    on(event, fn) {
      if (listeners[event]) listeners[event].push(fn);
    },
    async goto(url, { timeout = 20_000 } = {}) {
      mainFrameId = null;
      mainDocRequestId = null;
      mainDocUrlKey = null;
      mainDocStatus = null;
      mainDocHeaders = {};
      inFlight.clear();
      requestUrls.clear();
      lastUrl = url;

      const loadDone = new Promise((resolveLoad) => loadResolvers.push(resolveLoad));
      const nav = await client.send("Page.navigate", { url }, sessionId);
      if (nav.errorText) {
        throw new Error(`Navigation failed (${nav.errorText}) for ${url}`);
      }
      if (nav.frameId) mainFrameId = nav.frameId;

      let navTimer;
      try {
        await Promise.race([
          loadDone,
          new Promise((_, rejectTimeout) => {
            navTimer = setTimeout(() => rejectTimeout(new Error(`Timeout ${timeout}ms exceeded while loading ${url}`)), timeout);
          })
        ]);
      } finally {
        clearTimeout(navTimer);
      }

      // Brief network-idle settle so client frameworks render
      const settleDeadline = Date.now() + Math.min(2500, Math.max(400, timeout / 4));
      let quietSince = inFlight.size === 0 ? Date.now() : 0;
      while (Date.now() < settleDeadline) {
        if (inFlight.size === 0) {
          if (!quietSince) quietSince = Date.now();
          if (Date.now() - quietSince >= 180) break;
        } else {
          quietSince = 0;
        }
        await new Promise((r) => setTimeout(r, 50));
      }

      try {
        await evalExpr("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
        const href = await evalExpr("window.location.href");
        if (typeof href === "string" && href) lastUrl = href;
      } catch {}

      return {
        status: () => mainDocStatus ?? 200,
        headers: () => ({ ...mainDocHeaders })
      };
    },
    async emulateMedia({ colorScheme } = {}) {
      const features = colorScheme
        ? [{ name: "prefers-color-scheme", value: String(colorScheme) }]
        : [];
      await client.send("Emulation.setEmulatedMedia", { features }, sessionId);
    },
    async waitForTimeout(ms) {
      if (ms > 0) await new Promise((r) => setTimeout(r, ms));
    },
    async title() {
      return String((await evalExpr("document.title")) ?? "");
    },
    url() {
      return lastUrl;
    },
    async evaluate(fn, arg) {
      const expr = typeof fn === "function"
        ? `(${fn.toString()})(${arg === undefined ? "" : JSON.stringify(arg)})`
        : String(fn);
      return evalExpr(expr);
    },
    async content() {
      return String((await evalExpr("document.documentElement ? document.documentElement.outerHTML : ''")) ?? "");
    },
    async screenshot({ path, fullPage = false } = {}) {
      const params = { format: "png", fromSurface: true };
      if (fullPage) {
        params.captureBeyondViewport = true;
      } else if (viewport) {
        params.clip = { x: 0, y: 0, width: viewport.width, height: viewport.height, scale: 1 };
      }
      const res = await client.send("Page.captureScreenshot", params, sessionId);
      const buf = Buffer.from(res.data, "base64");
      if (path) await writeFile(path, buf);
      return buf;
    },
    keyboard: {
      async press(key, { modifiers = 0 } = {}) {
        const keyMap = {
          Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
          Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
          Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
          Space: { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " }
        };
        const spec = keyMap[key] || {
          key,
          code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
          windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0,
          text: key.length === 1 ? key : undefined
        };
        await client.send("Input.dispatchKeyEvent", {
          type: "rawKeyDown",
          modifiers,
          key: spec.key,
          code: spec.code,
          windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
          nativeVirtualKeyCode: spec.windowsVirtualKeyCode,
          ...(spec.text ? { text: spec.text, unmodifiedText: spec.text } : {})
        }, sessionId);
        await client.send("Input.dispatchKeyEvent", {
          type: "keyUp",
          modifiers,
          key: spec.key,
          code: spec.code,
          windowsVirtualKeyCode: spec.windowsVirtualKeyCode,
          nativeVirtualKeyCode: spec.windowsVirtualKeyCode
        }, sessionId);
      }
    },
    async setNetworkThrottle(preset) {
      const normalized = normalizeThrottlePreset(preset);
      const spec = NETWORK_THROTTLE_PRESETS[normalized];
      if (!spec) {
        await client.send("Network.setCacheDisabled", { cacheDisabled: false }, sessionId).catch(() => {});
        await client.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: -1
        }, sessionId);
        return "none";
      }
      await client.send("Network.setCacheDisabled", { cacheDisabled: true }, sessionId).catch(() => {});
      await client.send("Network.emulateNetworkConditions", { ...spec }, sessionId);
      return normalized;
    },
    video() {
      return null;
    },
    _dispose() {
      unsub();
    }
  };
}

export function createCdpLauncher({ executablePath }) {
  return async () => ({
    launch: async ({ headless = true } = {}) => {
      const userDataDir = await mkdtemp(join(tmpdir(), "proofrun-cdp-"));
      let child = null;
      let client = null;
      try {
        const launched = await launchChromeProcess(executablePath, userDataDir, { headless });
        child = launched.child;
        client = await CdpClient.connect(launched.wsUrl);
      } catch (err) {
        if (child) {
          try { child.kill("SIGKILL"); } catch {}
        }
        await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
        throw err;
      }

      const networkHeadersCache = new Map();
      return {
        async newContext({ viewport = { width: 1280, height: 800 }, colorScheme = null, extraHTTPHeaders = null, networkThrottle = null } = {}) {
          const { targetId } = await client.send("Target.createTarget", { url: "about:blank" });
          const { sessionId } = await client.send("Target.attachToTarget", { targetId, flatten: true });
          const setupCalls = [
            client.send("Page.enable", {}, sessionId),
            client.send("Runtime.enable", {}, sessionId),
            client.send("Network.enable", {}, sessionId),
            client.send("Log.enable", {}, sessionId).catch(() => {}),
            client.send("Emulation.setDeviceMetricsOverride", {
              width: viewport.width,
              height: viewport.height,
              deviceScaleFactor: 1,
              mobile: viewport.width <= 500
            }, sessionId)
          ];
          if (colorScheme) {
            setupCalls.push(
              client.send("Emulation.setEmulatedMedia", {
                features: [{ name: "prefers-color-scheme", value: String(colorScheme) }]
              }, sessionId)
            );
          }
          await Promise.all(setupCalls);
          if (extraHTTPHeaders && typeof extraHTTPHeaders === "object" && Object.keys(extraHTTPHeaders).length > 0) {
            await client.send("Network.setExtraHTTPHeaders", { headers: extraHTTPHeaders }, sessionId);
          }
          const page = createCdpPage(client, sessionId, viewport, networkHeadersCache);
          if (networkThrottle) {
            const preset = normalizeThrottlePreset(networkThrottle);
            if (preset !== "none") {
              await page.setNetworkThrottle(preset);
            }
          }
          return {
            async setExtraHTTPHeaders(headers) {
              if (headers && typeof headers === "object" && Object.keys(headers).length > 0) {
                await client.send("Network.setExtraHTTPHeaders", { headers }, sessionId);
              }
            },
            async addCookies(cookies) {
              if (!Array.isArray(cookies) || cookies.length === 0) return;
              for (const cookie of cookies) {
                if (!cookie || !cookie.name) continue;
                const params = {
                  name: String(cookie.name),
                  value: String(cookie.value ?? "")
                };
                if (cookie.url) params.url = String(cookie.url);
                if (cookie.domain) params.domain = String(cookie.domain);
                if (cookie.path) params.path = String(cookie.path);
                if (typeof cookie.secure === "boolean") params.secure = cookie.secure;
                if (typeof cookie.httpOnly === "boolean") params.httpOnly = cookie.httpOnly;
                if (cookie.sameSite) params.sameSite = String(cookie.sameSite);
                await client.send("Network.setCookie", params, sessionId);
              }
            },
            async cookies() {
              const res = await client.send("Network.getAllCookies", {}, sessionId);
              return Array.isArray(res?.cookies) ? res.cookies : [];
            },
            async addInitScript(script) {
              if (!script) return;
              const source = typeof script === "function" ? `(${script.toString()})()` : String(script);
              await client.send("Page.addScriptToEvaluateOnNewDocument", { source }, sessionId);
            },
            async newPage() {
              return page;
            },
            async close() {
              page._dispose();
              try { await client.send("Target.closeTarget", { targetId }); } catch {}
            }
          };
        },
        async close() {
          try { await client.send("Browser.close"); } catch {}
          client.close();
          if (child && !child.killed) {
            try { child.kill("SIGTERM"); } catch {}
            await new Promise((r) => setTimeout(r, 150));
            try { child.kill("SIGKILL"); } catch {}
          }
          await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
        }
      };
    }
  });
}

export async function resolveBrowserLauncher({ launcher = null, browserPath = null } = {}) {
  if (typeof launcher === "function") {
    return { engine: "custom", browserName: "Custom Launcher", launcher };
  }
  const sys = await findSystemBrowser({ browserPath });
  if (sys) {
    return {
      engine: "cdp",
      browserName: sys.name,
      executablePath: sys.executablePath,
      launcher: createCdpLauncher({ executablePath: sys.executablePath })
    };
  }
  try {
    const pw = await import("playwright");
    return {
      engine: "playwright",
      browserName: "Playwright Chromium",
      launcher: async () => pw.chromium
    };
  } catch {
    throw new Error(
      "No Chromium-based browser found. Install Google Chrome/Brave/Edge, set PROOFRUN_CHROME_PATH, or install Playwright."
    );
  }
}
