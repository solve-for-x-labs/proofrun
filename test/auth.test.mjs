import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";
import { captureStorageState } from "../bin/auth.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

test("captureStorageState extracts cookies and localStorage origins and saves with 0o600 permissions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-auth-"));
  try {
    const outPath = join(dir, ".proofrun", "auth.json");
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          async cookies() {
            return [
              {
                name: "sb-access-token",
                value: "SECRET_JWT_TOKEN",
                domain: "app.example.com",
                path: "/",
                expires: -1,
                httpOnly: true,
                secure: true,
                sameSite: "Lax"
              }
            ];
          },
          newPage: async () => ({
            async goto() { return { status: () => 200 }; },
            async waitForTimeout() {},
            async evaluate() {
              return {
                origin: "https://app.example.com",
                localStorage: [{ name: "user_pref", value: "SECRET_PREF" }]
              };
            }
          }),
          async close() {}
        }),
        async close() {}
      })
    });

    const inputStream = Readable.from(["\n"]);
    const res = await captureStorageState("https://app.example.com/login", {
      outPath,
      headless: true,
      waitForEnter: true,
      inputStream,
      launcher: fakeLauncher
    });

    assert.equal(res.outPath, outPath);
    assert.equal(res.cookieCount, 1);
    assert.equal(res.originCount, 1);
    const saved = JSON.parse(await readFile(outPath, "utf8"));
    assert.equal(saved.cookies[0].name, "sb-access-token");
    assert.equal(saved.cookies[0].value, "SECRET_JWT_TOKEN");
    assert.equal(saved.origins[0].origin, "https://app.example.com");
    assert.equal(saved.origins[0].localStorage[0].name, "user_pref");

    const fileStat = await stat(outPath);
    assert.equal(fileStat.mode & 0o777, 0o600);

    await assert.rejects(
      () => captureStorageState("file:///etc/passwd", { outPath, headless: true, launcher: fakeLauncher }),
      /http:\/\/ or https:\/\//
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("live Chrome CDP `proofrun auth --headless` captures real Set-Cookie and localStorage without leaking secrets in stdout", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-auth-live-"));
  const server = createServer((req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Set-Cookie": "pr_session=LIVE_COOKIE_VAL; Path=/; HttpOnly"
    });
    res.end("<html><body><script>localStorage.setItem('pr_token', 'LIVE_LS_VAL');</script><h1>Logged In</h1></body></html>");
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = server.address().port;
    const outPath = join(dir, "auth.json");
    const cliRes = await exec("node", [
      CLI,
      "auth",
      `http://127.0.0.1:${port}/`,
      "--out",
      outPath,
      "--headless",
      "--wait-ms",
      "200",
      "--json"
    ]);
    const parsed = JSON.parse(cliRes.stdout);
    assert.equal(parsed.outPath, outPath);
    assert.ok(parsed.cookieCount >= 1);
    assert.equal(parsed.originCount, 1);
    assert.doesNotMatch(cliRes.stdout, /LIVE_COOKIE_VAL|LIVE_LS_VAL/);

    const saved = JSON.parse(await readFile(outPath, "utf8"));
    assert.ok(saved.cookies.some((c) => c.name === "pr_session" && c.value === "LIVE_COOKIE_VAL"));
    assert.ok(saved.origins[0].localStorage.some((item) => item.name === "pr_token" && item.value === "LIVE_LS_VAL"));
  } finally {
    await new Promise((r) => server.close(r));
    await rm(dir, { recursive: true, force: true });
  }
});

test("captureStorageState resolves relative outPath against repo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-auth-rel-"));
  try {
    const fakeLauncher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => ({
            goto: async () => {},
            waitForTimeout: async () => {}
          }),
          storageState: async () => ({ cookies: [], origins: [] }),
          async close() {}
        }),
        async close() {}
      })
    });

    const res = await captureStorageState("https://app.example.com/login", {
      repo: dir,
      outPath: ".proofrun/custom-auth.json",
      headless: true,
      waitForEnter: false,
      launcher: fakeLauncher
    });

    assert.equal(res.outPath, join(dir, ".proofrun", "custom-auth.json"));
    const saved = JSON.parse(await readFile(res.outPath, "utf8"));
    assert.deepEqual(saved.cookies, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
