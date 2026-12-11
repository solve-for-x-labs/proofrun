import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);

test("installed-style CLI generates source-linked artifacts", async () => {
  const root = await mkdtemp(join(tmpdir(), "proofrun-"));
  const source = join(root, "src"); const out = join(root, "out");
  await mkdir(join(source, "app"), { recursive: true });
  await writeFile(join(source, "app/page.tsx"), "export default function Home(){ return null }\n");
  const result = await run(process.execPath, ["bin/proofrun.mjs", "baseline", source, "--out", out]);
  assert.match(result.stdout, /ProofRun baseline written/);
  assert.match(await readFile(join(out, "graph.json"), "utf8"), /Home/);
  assert.match(await readFile(join(out, "index.html"), "utf8"), /app\/page\.tsx:1/);
});

test("CLI exposes stable version and scoped JSON output", async () => {
  const packaged = JSON.parse(await readFile("package.json", "utf8")).version;
  const version = await run(process.execPath, ["bin/proofrun.mjs", "--version"]);
  assert.equal(version.stdout.trim(), packaged);
  const root = await mkdtemp(join(tmpdir(), "proofrun-scope-"));
  const source = join(root, "src"); const out = join(root, "out");
  await mkdir(join(source, "app"), { recursive: true });
  await writeFile(join(source, "app/page.py"), "def home():\n    return None\n");
  await writeFile(join(source, "README.md"), "ignore me\n");
  await run(process.execPath, ["bin/proofrun.mjs", "baseline", source, "--out", out, "--format", "json", "--include", "app"]);
  const graph = JSON.parse(await readFile(join(out, "graph.json"), "utf8"));
  assert.equal(graph.schemaVersion, "0.3");
  assert.equal(graph.nodes.length, 1);
  assert.equal(graph.nodes[0].source.path, "app/page.py");
});

test("CLI help documents proofrun pr --attach and --asset-tag", async () => {
  const help = await run(process.execPath, ["bin/proofrun.mjs", "--help"]);
  assert.match(help.stdout, /proofrun pr \[compare\.json\] \[--post\] \[--attach\] \[--asset-tag <tag>\]/);
  assert.match(help.stdout, /--freeze-animations/);
  assert.match(help.stdout, /--mask <selector>/);
  assert.match(help.stdout, /--color-scheme light\|dark/);
});
