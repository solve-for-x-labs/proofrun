/**
 * Zero-config interactive authentication session capture (`proofrun auth`).
 * Opens Chrome to a login page, lets the user sign in manually (or runs headless),
 * and writes Playwright-compatible storageState JSON (`cookies` + `origins[].localStorage`)
 * with 0o600 permissions for `--storage-state` reuse.
 */
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { resolveBrowserLauncher } from "./cdp.mjs";

function validateAuthUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? ""));
  } catch {
    throw new Error(`Invalid URL "${rawUrl}".`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`URL must use http:// or https:// (got "${parsed.protocol}").`);
  }
  return parsed.toString();
}

function waitForLine(inputStream) {
  return new Promise((resolvePromise) => {
    const rl = createInterface({ input: inputStream, crlfDelay: Infinity });
    rl.once("line", () => {
      rl.close();
      resolvePromise();
    });
    rl.once("close", () => resolvePromise());
  });
}

export async function captureStorageState(rawUrl, {
  outPath = null,
  repo = process.cwd(),
  headless = false,
  waitForEnter = !headless,
  waitMs = 300,
  inputStream = process.stdin,
  outputStream = process.stderr,
  lang = "ko",
  launcher = null
} = {}) {
  const targetUrl = validateAuthUrl(rawUrl);
  const absRepo = resolve(repo);
  const absOut = outPath ? resolve(absRepo, outPath) : join(absRepo, ".proofrun", "auth.json");
  const isKo = lang !== "en";

  const resolved = await resolveBrowserLauncher({ launcher });
  const browserType = await resolved.launcher();
  const browser = await browserType.launch({ headless });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await context.newPage();
      await page.goto(targetUrl, { waitUntil: "load" });
      if (waitForEnter) {
        outputStream.write(
          isKo
            ? `브라우저 창에서 로그인을 완료한 뒤 Enter 키를 누르면 세션이 저장됩니다 (${absOut})...\n`
            : `Complete sign-in in the browser window, then press Enter here to save session (${absOut})...\n`
        );
        await waitForLine(inputStream);
      } else if (Number(waitMs) > 0 && typeof page.waitForTimeout === "function") {
        await page.waitForTimeout(Number(waitMs));
      }

      const rawCookies = typeof context.cookies === "function" ? await context.cookies() : [];
      const cookies = (Array.isArray(rawCookies) ? rawCookies : [])
        .filter((c) => c && c.name)
        .map((c) => ({
          name: String(c.name),
          value: String(c.value ?? ""),
          domain: String(c.domain ?? ""),
          path: String(c.path ?? "/"),
          expires: typeof c.expires === "number" ? c.expires : -1,
          httpOnly: Boolean(c.httpOnly),
          secure: Boolean(c.secure),
          sameSite: c.sameSite ? String(c.sameSite) : "Lax"
        }));

      let originEntry = null;
      try {
        const ls = await page.evaluate(() => {
          const items = [];
          for (let i = 0; i < window.localStorage.length; i += 1) {
            const k = window.localStorage.key(i);
            if (k !== null) {
              items.push({ name: k, value: window.localStorage.getItem(k) ?? "" });
            }
          }
          return { origin: window.location.origin, localStorage: items };
        });
        if (ls && ls.origin && Array.isArray(ls.localStorage) && ls.localStorage.length > 0) {
          originEntry = ls;
        }
      } catch {}

      const storageState = {
        cookies,
        origins: originEntry ? [originEntry] : []
      };

      await mkdir(dirname(absOut), { recursive: true });
      await writeFile(absOut, JSON.stringify(storageState, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
      await chmod(absOut, 0o600).catch(() => {});

      return {
        outPath: absOut,
        targetUrl,
        cookieCount: cookies.length,
        originCount: storageState.origins.length,
        storageState
      };
    } finally {
      await context.close().catch(() => {});
    }
  } finally {
    await browser.close().catch(() => {});
  }
}
