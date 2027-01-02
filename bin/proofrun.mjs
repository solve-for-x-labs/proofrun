#!/usr/bin/env node
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { basename, extname, join, relative, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { DEFAULT_RECEIPT_CANDIDATES } from "./receipt.mjs";

const VERSION = (() => { try { return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version; } catch { return "0.0.0-unpackaged"; } })();
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs", ".java", ".kt", ".swift", ".vue", ".svelte", ".php", ".rb"]);
const QUICK_HELP = `ProofRun ${VERSION} — Proof, not vibes. Don't let AI ship blind. (0 deps, $0 LLM, 100% local)

Quickstart:
  proofrun ship [<url>] [--strict-slop]     6-pillar real-Chrome gate (auto-detects local dev server)
  proofrun guard [--git]                    Block AI stop/push/deploy until fresh Chrome proof passes
  proofrun ui                               Open Local Visual Studio in your browser
  proofrun install --skills                 Install token-efficient SKILL.md for coding agents
  proofrun audit <url> [--watch]            Live visual, WCAG 2.1 AA, security & UI focus loop
  proofrun status                           Check whether latest browser/test proof is FRESH or STALE

Run \`proofrun --help\` for all commands & flags.
`;
const HELP = `ProofRun ${VERSION} — Proof, not vibes. Don't let AI ship blind. (0 deps, $0 LLM cost)\n\nQuickstart (uses your installed Chrome, zero Playwright install):\n  proofrun ship [<url>] [--routes /,/pricing] [--discover] [--sitemap] [--max-pages <n>] [--external] [--min-score <0-100>] [--no-mobile] [--no-keyboard] [--probe-security] [--strict-slop] [--throttle <preset>] [--storage-state <file>] [--webhook <url>] [--notify-on fail|always|never] [--brand <name>] [--client <name>] [--tool <tool>] [--no-receipt] [--sarif] [--out <dir>] [--lang en|ko] [--json]\n  proofrun guard [--claude] [--git] [--skills[=agents|claude|cursor|windsurf|opencode|cline|copilot|all]] [--all] [--repo <dir>] [--dry-run] [--json]\n  proofrun install --skills[=agents|claude|cursor|windsurf|opencode|cline|copilot|all] [--global] [--repo <dir>] [--dry-run] [--json]\n  proofrun init [--url <url>] [--before <url>] [--routes /,/pricing] [--tool universal|lovable|v0|cursor|claude-code] [--brand <name>] [--client <name>] [--min-score <0-100>] [--retries <0-5>] [--viewports <list>] [--storage-state <file>] [--check-keyboard] [--probe-security] [--baseline-tag <tag>] [--receipt] [--sarif] [--webhook <url>] [--notify-on fail|always|never] [--lang en|ko] [--force]\n  proofrun setup-ai [--tool cursor|claude|windsurf|vscode|all] [--repo <dir>] [--dry-run] [--json]\n  proofrun ui [--port <n>] [--repo <dir>] [--lang en|ko] [--no-open]\n  proofrun compare <before-url> <after-url> [--config <file>] [--watch] [--watch-dir <dir>] [--out <dir>] [--no-mobile] [--max-diff <n>] [--ignore-aa] [--freeze-animations] [--check-keyboard] [--probe-security] [--mask <selector>] [--click <selector>] [--step <spec>] [--header "Name: Value"] [--cookie "name=value"] [--storage-state <file>] [--color-scheme light|dark]\n  proofrun baseline <url> [--config <file>] [--out <dir>] [--no-mobile] [--freeze-animations] [--mask <selector>] [--click <selector>] [--step <spec>] [--header "Name: Value"] [--cookie "name=value"] [--storage-state <file>] [--color-scheme light|dark]\n  proofrun compare <after-url> [--baseline <file>] [--config <file>] [--watch] [--out <dir>] [--no-mobile] [--freeze-animations] [--check-keyboard] [--probe-security] [--mask <selector>] [--click <selector>] [--step <spec>] [--header "Name: Value"] [--cookie "name=value"] [--storage-state <file>] [--color-scheme light|dark]\n  proofrun audit <url> [<after-url>] [--config <file>] [--watch] [--watch-dir <dir>] [--routes /,/pricing] [--discover] [--sitemap [path]] [--max-routes <n>] [--min-score <0-100>] [--baseline-audit <file>] [--baseline-tag <tag>] [--publish-baseline] [--max-score-drop <n>] [--retries <0-5>] [--sarif] [--receipt] [--webhook <url>] [--notify-on fail|always|never] [--brand <name>] [--client <name>] [--explore] [--max-explore <n>] [--themes light,dark] [--check-keyboard] [--probe-security] [--click <selector>] [--step <spec>] [--header "Name: Value"] [--cookie "name=value"] [--storage-state <file>] [--out <dir>] [--no-mobile] [--viewports <list>] [--lang en|ko]
  proofrun batch <url1> [<url2> ...] [--file <urls.txt>] [--brand <name>] [--title <text>] [--min-score <0-100>] [--no-mobile] [--viewports <list>] [--check-keyboard] [--probe-security] [--throttle <preset>] [--receipt] [--sarif] [--webhook <url>] [--notify-on fail|always|never] [--tool <tool>] [--out <dir>] [--lang en|ko] [--json]
  proofrun links <url> [--max-pages 15] [--max-links 120] [--external] [--out <dir>] [--sarif] [--receipt] [--brand <name>] [--client <name>] [--lang en|ko] [--json]\n  proofrun pr [compare.json|audit.json|portfolio.json|monitor.json] [--post] [--attach] [--asset-tag <tag>] [--pr <number>] [--lang en|ko] [--no-sticky]\n  proofrun fix-prompt [compare.json|audit.json|portfolio.json|monitor.json] [--config <file>] [--lang en|ko] [--tool universal|cursor|lovable|v0|claude-code] [--json]\n  proofrun badge [audit.json|compare.json|monitor.json] [--out <file.svg>] [--label <text>] [--style flat|flat-square]\n  proofrun card [audit.json|compare.json|monitor.json] [--out <file.svg>] [--lang en|ko] [--theme light|dark] [--brand <name>] [--client <name>]\n  proofrun sarif [audit.json|compare.json|portfolio.json|monitor.json] [--out <results.sarif>] [--repo <dir>] [--json]\n  proofrun check <url> [--out <dir>] [--no-mobile] [--viewports <list>] [--storage-state <file>] [--check-keyboard] [--lang en|ko]\n  proofrun doctor [--repo <dir>] [--config <file>] [--check-url] [--url <url>] [--lang en|ko] [--json]\n  (Tip: run \`proofrun init\` to create proofrun.config.json so audit/compare/baseline run with zero flags.)\n\nCore & developer commands:\n  proofrun baseline <source-dir> [options]\n  proofrun report [evidence.json] [--out <dir>] [--lang en|ko]\n  proofrun explain [evidence.json] [--lang en|ko] [--json]\n  proofrun demo [--out <dir>] [--lang en|ko]\n  proofrun journey <journey.json> --out <dir> --repo <source-dir>\n  proofrun verify <evidence.json> --repo <source-dir>
  proofrun verify-receipt [<signoff.json>] [--repo <dir>] [--json]
  proofrun portfolio <audit-or-dir...> [--out <dir>] [--brand <name>] [--title <text>] [--min-score <0-100>] [--receipt] [--sarif] [--webhook <url>] [--notify-on fail|always|never] [--lang en|ko] [--json]
  proofrun monitor [<url>] [--repo <dir>] [--out <dir>] [--routes /,/pricing] [--sitemap [path]] [--discover] [--max-routes <n>] [--min-score <0-100>] [--max-score-drop <n>] [--retries <0-5>] [--brand <name>] [--client <name>] [--viewports <list>] [--storage-state <file>] [--receipt] [--sarif] [--webhook <url>] [--notify-on fail|change|always|never] [--lang en|ko] [--json]
  proofrun issue [<manifest.json>] [--target github|linear] [--team-id <id>] [--title <text>] [--label <name>] [--tool universal|cursor|lovable|v0|claude-code] [--lang en|ko] [--repo <dir>] [--dry-run] [--json]
  proofrun flow <flow.json> [--url <base-url>] [--export-playwright <file.spec.ts>] [--out <dir>] [--no-mobile] [--viewports <list>] [--storage-state <file>] [--check-keyboard] [--probe-security] [--receipt] [--brand <name>] [--client <name>] [--lang en|ko] [--json]
  proofrun launch-readiness [<url>] [--repo <dir>] [--config <file>] [--strict] [--timeout <ms>] [--lang en|ko] [--json]
  proofrun auth <url> [--out <file>] [--headless] [--wait-ms <n>] [--repo <dir>] [--lang en|ko] [--json]\n\n  --version         Print version\n  --help            Print this help\n  --help-all        Print full command reference\n`;
const MERGE_HELP = `\n  proofrun record [--repo <dir>] [--out <dir>] [--name <label>] -- <cmd...>\n  proofrun status [--repo <dir>] [--evidence <file>] [--json]\n  proofrun mcp [--repo <dir>]\n  proofrun pixel-check <image.png> [--json]\n  proofrun pixel-diff <before.png> <after.png> [--max-diff-ratio <n>] [--ignore-aa] [--json]\n  proofrun hook claude [--repo <dir>] [--evidence <file>] [--require-clean-tree]\n  proofrun merge <evidence.json>... --out <dir>\n  proofrun diff <before-evidence.json> <after-evidence.json> --out <dir> --repo <source-dir>\n  proofrun gate <evidence.json> --repo <source-dir> [policy]\n\nRecord runs any test/verification command and binds its exit code, output digest,\nand Git working-tree fingerprint (including untracked files) into .proofrun/evidence.json.\n\nStatus checks whether .proofrun/evidence.json is FRESH, STALE, FAILED, or MISSING.\nMCP starts a zero-dependency stdio JSON-RPC 2.0 MCP server exposing ProofRun tools.\nPixel-check and pixel-diff perform pure-Node PNG blank-screen and pixel diff checks.\n\nHook claude reads Claude Code hook JSON from stdin (Stop / PreToolUse) and blocks\ncompletion or push/PR actions when verification evidence is missing, failing, or stale.\n\nMerge combines web/mobile runtime manifests into one visual admin viewer.\n\nDiff replays the same journey at two commits side by side and marks each step\nREGRESSION, FIX, STILL_FAILING, or STABLE, with the commits in between and the\nchanged files the step actually references. Exit 3 when a regression is found.\n\nGate options (CI):\n  --no-fresh                 Skip Git freshness re-verification (recorded as a warning)\n  --allow-missing-media      Do not block when a step has no captured media\n  --max-network-failures <n> Allowed network failures (default: 0)\n  --max-console-events <n>   Allowed console events (default: unchecked)\n\nExit codes: 0 pass, 1 error, 2 stale evidence, 3 gate blocked or regression found.\n`;

async function walk(root, dir = root, out = {}) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) await walk(root, path, out);
    else if (SOURCE_EXTENSIONS.has(extname(entry.name).toLowerCase())) out[relative(root, path).replaceAll("\\", "/")] = await readFile(path, "utf8");
  }
  return out;
}

function list(value) { return value ? value.split(",").map((item) => item.trim()).filter(Boolean) : []; }
function selected(path, include, exclude) { return (!include.length || include.some((item) => path.includes(item))) && !exclude.some((item) => path.includes(item)); }

function classify(path, text) {
  const lower = path.toLowerCase();
  if (/(^|\/)(test|tests|spec|__tests__)(\/|$)|\.(test|spec)\.[^.]+$/.test(lower)) return "test";
  if (/(^|\/)(state|store|reducers?)(\/|$)/.test(lower) || /\b(enum|reducer)\b/.test(text)) return "state";
  if (/(^|\/)(app|pages|routes?)(\/|$)/.test(lower) || /(^|\/)(page|layout|route)\.[^.]+$/.test(lower)) return "route";
  return "component";
}

function analyze(files) {
  const nodes = Object.entries(files).map(([path, text]) => {
    const declaration = /(?:function|class|enum|struct|module|def)\s+([A-Za-z_$][\w$]*)/.exec(text);
    return { id: path, kind: classify(path, text), label: declaration?.[1] ?? basename(path), source: { path, line: declaration ? text.slice(0, declaration.index).split("\n").length : 1 } };
  });
  const paths = new Set(nodes.map((node) => node.id));
  const edges = [];
  for (const [path, text] of Object.entries(files)) {
    const imports = [...text.matchAll(/(?:from\s*|import\s*|require\s*\(\s*)["']([^"']+)["']/g)].map((match) => match[1]);
    for (const specifier of imports) {
      if (!specifier.startsWith(".")) continue;
      const base = path.split("/").slice(0, -1).join("/");
      const candidates = [join(base, specifier), join(base, `${specifier}.ts`), join(base, `${specifier}.tsx`), join(base, `${specifier}.js`), join(base, `${specifier}.py`), join(base, `${specifier}/index.ts`), join(base, `${specifier}/page.tsx`)].map((item) => item.replaceAll("\\", "/"));
      const target = candidates.find((item) => paths.has(item));
      if (target) edges.push({ from: path, to: target, relation: classify(path, text) === "test" ? "tests" : "imports" });
    }
  }
  return { schemaVersion: "0.3", basis: "heuristic", nodes, edges, limitations: ["Regex-based import and declaration analysis; not a full AST.", "Dynamic runtime behavior and generated files are not inferred.", "Source paths are relative to the analyzed directory."] };
}

function html(graph) {
  const data = JSON.stringify(graph).replaceAll("<", "\\u003c");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>ProofRun · Visual Evidence Report</title>
<style>:root{--bg:#08111f;--panel:#101d31;--line:#27415f;--text:#e9f2ff;--muted:#91a6c4;--blue:#69b7ff;--green:#56d6a0;--amber:#ffc266}*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 15% 0,#17345b,#08111f 45%);color:var(--text);font:15px/1.5 system-ui,sans-serif}.shell{max-width:1440px;margin:auto;padding:28px 22px 60px}.top{display:flex;justify-content:space-between;gap:20px;align-items:flex-start}.eyebrow{color:var(--blue);font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase}.top h1{font-size:34px;margin:8px 0}.sub{color:var(--muted);max-width:760px}.badge{border:1px solid #2e8068;background:#12392f;color:#8ff0c5;border-radius:999px;padding:7px 12px;font-size:12px;font-weight:800}.panel{background:linear-gradient(145deg,#12233b,#0d192b);border:1px solid #203a59;border-radius:18px;padding:20px;box-shadow:0 18px 50px #0005;margin-top:16px}.decision{display:grid;grid-template-columns:1fr auto;gap:18px;align-items:center}.decision h2{font-size:23px;margin:6px 0}.muted,small{color:var(--muted)}.metrics{display:grid;grid-template-columns:repeat(4,110px);gap:10px}.metric{background:#0b1728;border:1px solid var(--line);border-radius:12px;padding:12px}.metric strong{display:block;font-size:25px}.metric span{color:var(--muted);font-size:11px}.actions{display:flex;gap:8px;margin-top:15px;flex-wrap:wrap}button{border:1px solid #31577d;border-radius:9px;padding:8px 12px;color:var(--text);background:#142a45;cursor:pointer}.primary{background:#216a57;border-color:#48b789}.tabs{display:flex;gap:8px;margin-bottom:12px}.tab.active{background:#20436a}.canvas{height:405px;overflow:hidden;background:#091525;border:1px solid var(--line);border-radius:12px}.canvas svg{width:100%;height:100%}.edge{stroke:#416383;stroke-width:1.4;opacity:.75}.node{cursor:pointer}.node circle{fill:#1b385b;stroke:var(--blue);stroke-width:2}.node[data-kind="test"] circle{fill:#214b43;stroke:var(--green)}.node[data-kind="route"] circle{fill:#513e22;stroke:var(--amber)}.node text{fill:#e6f2ff;font-size:11px}.list{display:flex;flex-direction:column;gap:8px;max-height:370px;overflow:auto}.item{padding:11px 12px;border:1px solid var(--line);background:#0c192b;border-radius:10px;margin:8px 0}.item b{display:block}.mono{font:12px ui-monospace,monospace;color:#b8dcff}.split{display:grid;grid-template-columns:1fr 1fr;gap:16px}.timeline{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}.step{border-top:3px solid var(--blue);padding:10px 8px;background:#0c192b;border-radius:8px}.step:nth-child(2){border-color:#927dff}.step:nth-child(3){border-color:var(--amber)}.step:nth-child(4){border-color:#ff8c66}.step:nth-child(5){border-color:var(--green)}.step span{display:block;color:var(--muted);font-size:11px;margin-top:5px}.notice{border-left:3px solid var(--amber);background:#2a2112;color:#ffe0a6;padding:12px 14px;border-radius:8px}.foot{color:var(--muted);font-size:12px}@media(max-width:900px){.top,.decision{display:block}.metrics{grid-template-columns:repeat(2,1fr);margin-top:16px}.split{grid-template-columns:1fr}.timeline{grid-template-columns:1fr 1fr}}</style></head>
<body><main class="shell"><header class="top"><div><div class="eyebrow">ProofRun · Visual Truth Layer</div><h1>Evidence, not claims.</h1><p class="sub">A decision surface for source structure, runtime evidence, risk, and human review. Text is a fallback; this visual report is the primary output.</p></div><div class="badge">● VERIFIED · SOURCE BASELINE</div></header>
<section class="panel decision"><div><div class="eyebrow">Decision card</div><h2>Baseline ready for visual review</h2><p class="muted">Deterministic source-linked heuristic graph. Runtime behavior is deliberately not inferred.</p><div class="actions"><button class="primary" onclick="document.getElementById('evidence').scrollIntoView({behavior:'smooth'})">Review evidence</button><button onclick="downloadGraph()">Download JSON</button><button onclick="window.print()">Print report</button></div></div><div class="metrics"><div class="metric"><strong>${graph.nodes.length}</strong><span>source nodes</span></div><div class="metric"><strong>${graph.edges.length}</strong><span>detected edges</span></div><div class="metric"><strong>0</strong><span>runtime traces</span></div><div class="metric"><strong>30s</strong><span>review target</span></div></div></section>
<section class="panel" id="evidence"><div class="tabs"><button class="tab active" onclick="tab('map',this)">Architecture map</button><button class="tab" onclick="tab('source',this)">Source evidence</button><button class="tab" onclick="tab('limits',this)">Limitations</button></div><div id="map"><h2>Source map · click a node for provenance</h2><div class="canvas"><svg id="graph" viewBox="0 0 1000 405" role="img" aria-label="Source architecture graph"></svg></div></div><div id="source" hidden><h2>Source-linked evidence</h2><div class="list">${graph.nodes.slice(0,120).map((node) => `<div class="item"><b>${escapeHtml(node.label)} <span class="mono">${escapeHtml(node.kind)}</span></b><small>${escapeHtml(node.source.path)}:${node.source.line}</small></div>`).join("")}</div></div><div id="limits" hidden><h2>What this report does not claim</h2><div class="notice">${graph.limitations.map((item) => `<div>• ${escapeHtml(item)}</div>`).join("")}</div></div></section>
<section class="split"><section class="panel"><h2>Review timeline</h2><div class="timeline"><div class="step"><b>01 · Intent</b><span>source selected</span></div><div class="step"><b>02 · Analyze</b><span>nodes extracted</span></div><div class="step"><b>03 · Link</b><span>imports resolved</span></div><div class="step"><b>04 · Observe</b><span>runtime missing</span></div><div class="step"><b>05 · Decide</b><span>human review</span></div></div></section><section class="panel"><h2>Risk & forecast</h2><div class="item"><b>Blast radius <span class="mono">LOW · baseline only</span></b><small>No code was changed by this report.</small></div><div class="item"><b>Human review ETA</b><small>30 sec target · prior only · uncertainty high</small></div></section></section><p class="foot">Schema ${graph.schemaVersion} · Visual evidence is conservative: PASS requires runtime verification and matching provenance.</p></main>
<script>const DATA=${data};function escapeHtml(value){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}function tab(id,button){for(const name of ['map','source','limits'])document.getElementById(name).hidden=name!==id;document.querySelectorAll('.tab').forEach(x=>x.classList.remove('active'));button.classList.add('active');if(id==='map')draw()}function downloadGraph(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(DATA,null,2)],{type:'application/json'}));a.download='proofrun-graph.json';a.click()}function draw(){const svg=document.getElementById('graph'),ns='http://www.w3.org/2000/svg',nodes=DATA.nodes.slice(0,80),cols=8,pos=new Map();svg.innerHTML='';nodes.forEach((n,i)=>pos.set(n.id,{x:75+(i%cols)*122,y:55+Math.floor(i/cols)*42}));DATA.edges.forEach(e=>{const a=pos.get(e.from),b=pos.get(e.to);if(!a||!b)return;const l=document.createElementNS(ns,'line');l.setAttribute('x1',a.x);l.setAttribute('y1',a.y);l.setAttribute('x2',b.x);l.setAttribute('y2',b.y);l.setAttribute('class','edge');svg.appendChild(l)});nodes.forEach(n=>{const p=pos.get(n.id),g=document.createElementNS(ns,'g');g.setAttribute('class','node');g.dataset.kind=n.kind;g.innerHTML='<circle cx="'+p.x+'" cy="'+p.y+'" r="15"></circle><text x="'+(p.x-48)+'" y="'+(p.y+30)+'">'+escapeHtml(n.label.slice(0,14))+'</text>';g.onclick=()=>alert(n.source.path+':'+n.source.line+'\\n'+n.kind);svg.appendChild(g)})}draw();</script></body></html>`;
}

function escapeHtml(value) { return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]); }

const DEFAULT_AUDIT_FIRST_CANDIDATES = [
  [".proofrun", "audit", "audit.json"],
  [".proofrun", "compare", "compare.json"],
  [".proofrun", "portfolio", "portfolio.json"],
  [".proofrun", "batch", "portfolio.json"],
  [".proofrun", "ship", "ship.json"],
  [".proofrun", "ship", "audit", "audit.json"],
  [".proofrun", "monitor", "monitor.json"],
  [".proofrun", "links", "links.json"],
  [".proofrun", "evidence.json"]
];

const DEFAULT_COMPARE_FIRST_CANDIDATES = [
  [".proofrun", "compare", "compare.json"],
  [".proofrun", "audit", "audit.json"],
  [".proofrun", "portfolio", "portfolio.json"],
  [".proofrun", "batch", "portfolio.json"],
  [".proofrun", "ship", "ship.json"],
  [".proofrun", "ship", "audit", "audit.json"],
  [".proofrun", "monitor", "monitor.json"],
  [".proofrun", "links", "links.json"],
  [".proofrun", "evidence.json"]
];

const DEFAULT_REPORT_CANDIDATES = [
  [".proofrun", "evidence.json"],
  [".proofrun", "check", "evidence.json"],
  [".proofrun", "ship", "ship.json"]
];

async function resolveDefaultManifestPath(repo, candidates, { fallbackToFirst = true } = {}) {
  for (const parts of candidates) {
    const candidate = join(repo, ...parts);
    try {
      await stat(candidate);
      return candidate;
    } catch {}
  }
  return fallbackToFirst ? join(repo, ...candidates[0]) : null;
}

function findPositionalArgs(argv, valueFlags) {
  const positional = [];
  for (let i = 1; i < argv.length; i += 1) {
    if (valueFlags.has(argv[i])) {
      i += 1;
      continue;
    }
    if (!argv[i].startsWith("--")) {
      positional.push(argv[i]);
    }
  }
  return positional;
}

function findPositionalArg(argv, valueFlags) {
  return findPositionalArgs(argv, valueFlags)[0] ?? null;
}

async function main(argv) {
  if (argv.length === 0) { process.stdout.write(QUICK_HELP); return; }
  if (argv.includes("--help") || argv.includes("--help-all") || argv.includes("-h")) { process.stdout.write(HELP + MERGE_HELP + "\n  proofrun assess <evidence.json> --out <dir>\n"); return; }
  if (argv.includes("--version")) { process.stdout.write(`${VERSION}\n`); return; }
  if (argv[0] === "guard") {
    const { installProofRunGuard } = await import("./guard.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const all = argv.includes("--all");
    const hasExplicitLayer = argv.includes("--claude") || argv.includes("--git") || argv.includes("--skills") || argv.some((a) => a.startsWith("--skills="));
    const skillsEq = argv.find((a) => a.startsWith("--skills="));
    const claude = all || !hasExplicitLayer || argv.includes("--claude") || argv.includes("--git");
    const skills = all || !hasExplicitLayer || argv.includes("--skills") || Boolean(skillsEq) || argv.includes("--git");
    const git = all || argv.includes("--git");
    const dryRun = argv.includes("--dry-run");
    const skillTargets = skillsEq ? skillsEq.slice("--skills=".length) : "agents,claude";
    const res = await installProofRunGuard({ repo, claude, skills, skillTargets, git, dryRun });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else {
      const lines = [
        `ProofRun guard installed — ${res.slogan}${res.dryRun ? " [dry-run]" : ""}`,
        ...res.files.map((f) => `  [${f.action}] ${f.relPath} (${f.layer})`),
        "AI agents and push/deploy gates now require fresh Chrome or test proof (`proofrun ship --strict-slop`)."
      ];
      process.stdout.write(lines.join("\n") + "\n");
    }
    return;
  }
  if (argv[0] === "install" || (argv[0] === "skills" && argv[1] === "install")) {
    const { installProofRunSkills } = await import("./install-skills.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const skillsEq = argv.find((arg) => arg.startsWith("--skills="));
    const hasSkillsFlag = argv[0] === "skills" || argv.includes("--skills") || Boolean(skillsEq);
    if (!hasSkillsFlag) {
      process.stderr.write("Usage: proofrun install --skills[=agents|claude|cursor|windsurf|all] [--target <list>] [--global] [--repo <dir>] [--dry-run] [--json]\n");
      process.exit(1);
    }
    const target = skillsEq
      ? skillsEq.slice("--skills=".length)
      : (argv.includes("--target") ? option("--target", "agents") : (argv.includes("--tool") ? option("--tool", "agents") : "agents"));
    const repo = resolve(option("--repo", process.cwd()));
    const isGlobal = argv.includes("--global") || argv.includes("-g");
    const dryRun = argv.includes("--dry-run");
    const res = await installProofRunSkills({ repo, target, global: isGlobal, dryRun });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else {
      const lines = [
        `ProofRun skill installed (${res.scope}): ${res.targets.join(", ")}${res.dryRun ? " [dry-run]" : ""}`,
        ...res.files.map((f) => `  [${f.action}] ${f.path}`),
        "Next: run `npx @solve-for-x-labs/proofrun ship http://localhost:3000 --strict-slop`"
      ];
      process.stdout.write(lines.join("\n") + "\n");
    }
    return;
  }
  if (argv[0] === "links") {
    const { runLinkAudit } = await import("./links.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--max-pages", "--max-links", "--concurrency", "--timeout", "--out", "--repo", "--brand", "--client", "--lang"]);
    let targetUrl = null;
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        targetUrl = argv[i];
        break;
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    const resolvedUrl = targetUrl || cfg.url || cfg.afterUrl || null;
    if (!resolvedUrl) {
      process.stderr.write("Usage: proofrun links <url> [--max-pages 15] [--max-links 120] [--external] [--out <dir>] [--sarif] [--receipt] [--brand <name>] [--client <name>] [--lang ko|en] [--json]\n");
      process.exit(1);
    }
    const res = await runLinkAudit(resolvedUrl, {
      maxPages: argv.includes("--max-pages") ? Number(option("--max-pages", "15")) : 15,
      maxLinks: argv.includes("--max-links") ? Number(option("--max-links", "120")) : 120,
      checkExternal: argv.includes("--external"),
      concurrency: argv.includes("--concurrency") ? Number(option("--concurrency", "6")) : 6,
      timeoutMs: argv.includes("--timeout") ? Number(option("--timeout", "8000")) : 8000,
      repo,
      outDir: argv.includes("--out") ? resolve(repo, option("--out", "")) : join(repo, ".proofrun", "links"),
      sarif: argv.includes("--sarif") ? true : Boolean(cfg.sarif),
      receipt: argv.includes("--receipt") ? true : Boolean(cfg.receipt),
      brand: argv.includes("--brand") ? option("--brand", null) : (cfg.brand ?? null),
      client: argv.includes("--client") ? option("--client", null) : (cfg.client ?? null),
      lang: argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en")
    });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(res.manifest, null, 2) + "\n");
    } else {
      process.stdout.write(
        `ProofRun links ${res.verdict} (${res.healthScore}/100 ${res.grade}): ${res.pagesCrawled} pages, ${res.linksChecked} refs, ${res.brokenCount} broken\n` +
        `Report: ${res.reportPath}\nResult: ${res.resultPath}\n` +
        `${res.sarifPath ? `SARIF: ${res.sarifPath}\n` : ""}` +
        `${res.receiptPath ? `Receipt: ${res.receiptPath}\nSign-Off Cert: ${res.signoffHtmlPath}\n` : ""}`
      );
    }
    if (res.verdict !== "PASS") process.exitCode = 3;
    return;
  }
  if (argv[0] === "ship") {
    const { detectLocalDevServer, runShipCheck } = await import("./ship.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--repo", "--out", "--routes", "--max-routes", "--max-pages", "--min-score", "--viewports", "--throttle", "--retries", "--mask", "--ignore", "--storage-state", "--webhook", "--notify-on", "--brand", "--client", "--tool", "--lang", "--timeout"]);
    const cliMasks = [];
    for (let i = 1; i < argv.length; i += 1) {
      if ((argv[i] === "--mask" || argv[i] === "--ignore") && argv[i + 1]) {
        cliMasks.push(argv[i + 1]);
        i += 1;
      }
    }
    let targetUrl = null;
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        targetUrl = argv[i];
        break;
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    let resolvedUrl = targetUrl || cfg.url || cfg.afterUrl || null;
    if (!resolvedUrl) {
      resolvedUrl = await detectLocalDevServer();
      if (resolvedUrl && !argv.includes("--json")) {
        process.stdout.write(`Auto-detected local dev server: ${resolvedUrl}\n`);
      }
    }
    if (!resolvedUrl) {
      process.stderr.write("No target URL provided and no local dev server detected on ports 3000/5173/4321/8080/4173/8000.\nUsage: proofrun ship <url> [--strict-slop] [--probe-security] [--min-score <0-100>] [--lang en|ko] [--json]\n");
      process.exit(1);
    }
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const res = await runShipCheck(resolvedUrl, {
      repo,
      outDir: argv.includes("--out") ? resolve(repo, option("--out", "")) : join(repo, ".proofrun", "ship"),
      routes: argv.includes("--routes") ? option("--routes", null) : (cfg.routes ?? null),
      discover: argv.includes("--discover") ? true : Boolean(cfg.discover),
      sitemap: argv.includes("--sitemap") ? true : Boolean(cfg.sitemap),
      maxRoutes: argv.includes("--max-routes") ? Number(option("--max-routes", "5")) : (cfg.maxRoutes ?? 5),
      maxPages: argv.includes("--max-pages") ? Number(option("--max-pages", "10")) : 10,
      checkExternalLinks: argv.includes("--external"),
      minScore: argv.includes("--min-score") ? Number(option("--min-score", null)) : (cfg.minScore ?? null),
      mobile: argv.includes("--no-mobile") ? false : (cfg.mobile ?? true),
      viewports: argv.includes("--viewports") ? option("--viewports", null) : (cfg.viewports ?? null),
      checkKeyboard: argv.includes("--no-keyboard") ? false : true,
      probeSecurity: argv.includes("--probe-security") ? true : Boolean(cfg.probeSecurity),
      strictSecurityProbes: argv.includes("--strict") ? true : Boolean(cfg.strictSecurityProbes),
      strictSlop: argv.includes("--strict-slop") ? true : Boolean(cfg.strictSlop),
      throttle: argv.includes("--throttle") ? option("--throttle", null) : (cfg.throttle ?? null),
      retries: argv.includes("--retries") ? Number(option("--retries", "0")) : (cfg.retries ?? 0),
      maskSelectors: cliMasks.length > 0 ? cliMasks : (cfg.maskSelectors ?? []),
      brand: argv.includes("--brand") ? option("--brand", null) : (cfg.brand ?? null),
      client: argv.includes("--client") ? option("--client", null) : (cfg.client ?? null),
      targetTool: argv.includes("--tool") ? option("--tool", "universal") : (cfg.targetTool ?? "universal"),
      storageState: argv.includes("--storage-state") ? option("--storage-state", null) : (cfg.storageState ?? null),
      webhookUrl: argv.includes("--webhook") ? option("--webhook", null) : (cfg.webhookUrl ?? cfg.webhook ?? null),
      notifyOn: argv.includes("--notify-on") ? option("--notify-on", "fail") : (cfg.notifyOn ?? "fail"),
      receipt: argv.includes("--no-receipt") ? false : true,
      sarif: argv.includes("--sarif") ? true : Boolean(cfg.sarif),
      lang
    });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(res.manifest, null, 2) + "\n");
    } else {
      const lines = [
        `ProofRun ship ${res.shipDecision} (${res.healthScore}/100 ${res.grade}) — ${res.manifest.pillarsPassed}/${res.manifest.pillars.length} pillars passed`,
        ...res.manifest.pillars.map((p) => `  [${p.status}] ${lang === "en" ? p.labelEn : p.labelKo}: ${lang === "en" ? p.detailEn : p.detailKo}`),
        `Ship Report: ${res.htmlPath}`,
        `Ship JSON: ${res.shipPath}`,
        `QA Card: ${res.cardPath}`,
        `Fix Prompt: ${res.fixPromptPath}`,
        ...(res.receiptPath ? [`Receipt: ${res.receiptPath}`, `Sign-Off Cert: ${res.signoffHtmlPath}`] : []),
        ...(res.sarifPath ? [`SARIF: ${res.sarifPath}`] : []),
        ...(res.notification ? [`Webhook: ${res.notification.sent ? `sent (${res.notification.format})` : `skipped (${res.notification.reason})`}`] : [])
      ];
      process.stdout.write(lines.join("\n") + "\n");
    }
    if (res.verdict !== "PASS") process.exitCode = 3;
    return;
  }
  if (argv[0] === "batch") {
    const { parseBatchTargetsFile, runBatchAudit } = await import("./batch.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--file", "--repo", "--out", "--brand", "--title", "--min-score", "--viewports", "--throttle", "--retries", "--storage-state", "--mask", "--ignore", "--webhook", "--notify-on", "--tool", "--lang", "--timeout"]);
    const positional = [];
    const cliMasks = [];
    for (let i = 1; i < argv.length; i += 1) {
      if ((argv[i] === "--mask" || argv[i] === "--ignore") && argv[i + 1]) {
        cliMasks.push(argv[i + 1]);
        i += 1;
        continue;
      }
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        positional.push(argv[i]);
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    const fileArg = argv.includes("--file") ? option("--file", null) : null;
    let targets = [...positional];
    if (fileArg) {
      const fromFile = await parseBatchTargetsFile(resolve(repo, fileArg));
      targets = [...targets, ...fromFile];
    }
    if (targets.length === 0) {
      process.stderr.write("Usage: proofrun batch <url1> [<url2> ...] [--file <urls.txt>] [--brand <name>] [--title <text>] [--min-score <0-100>] [--no-mobile] [--check-keyboard] [--probe-security] [--receipt] [--sarif] [--out <dir>] [--lang ko|en] [--json]\n");
      process.exit(1);
    }
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const res = await runBatchAudit(targets, {
      repo,
      outDir: argv.includes("--out") ? resolve(repo, option("--out", "")) : join(repo, ".proofrun", "batch"),
      brand: argv.includes("--brand") ? option("--brand", null) : (cfg.brand ?? null),
      title: argv.includes("--title") ? option("--title", null) : null,
      lang,
      targetTool: argv.includes("--tool") ? option("--tool", "universal") : (cfg.targetTool ?? "universal"),
      minScore: argv.includes("--min-score") ? Number(option("--min-score", null)) : (cfg.minScore ?? null),
      mobile: argv.includes("--no-mobile") ? false : (cfg.mobile ?? true),
      viewports: argv.includes("--viewports") ? option("--viewports", null) : (cfg.viewports ?? null),
      checkKeyboard: argv.includes("--check-keyboard") ? true : Boolean(cfg.checkKeyboard),
      probeSecurity: argv.includes("--probe-security") ? true : Boolean(cfg.probeSecurity),
      strictSecurityProbes: argv.includes("--strict") ? true : Boolean(cfg.strictSecurityProbes),
      strictSlop: argv.includes("--strict-slop") ? true : Boolean(cfg.strictSlop),
      throttle: argv.includes("--throttle") ? option("--throttle", null) : (cfg.throttle ?? null),
      retries: argv.includes("--retries") ? Number(option("--retries", "0")) : (cfg.retries ?? 0),
      storageState: argv.includes("--storage-state") ? option("--storage-state", null) : (cfg.storageState ?? null),
      maskSelectors: cliMasks.length > 0 ? cliMasks : (cfg.maskSelectors ?? []),
      receipt: argv.includes("--receipt") ? true : Boolean(cfg.receipt),
      sarif: argv.includes("--sarif") ? true : Boolean(cfg.sarif),
      webhookUrl: argv.includes("--webhook") ? option("--webhook", null) : (cfg.webhookUrl ?? cfg.webhook ?? null),
      notifyOn: argv.includes("--notify-on") ? option("--notify-on", "fail") : (cfg.notifyOn ?? "fail")
    });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(res.manifest, null, 2) + "\n");
    } else {
      process.stdout.write(
        `ProofRun batch ${res.verdict} (${res.averageScore}/100 ${res.overallGrade}) — ${res.passCount}/${res.siteCount} sites passed (${res.passRate}%)\n` +
        `Portfolio HTML: ${res.htmlPath}\nPortfolio JSON: ${res.portfolioPath}\nQA Card: ${res.cardPath}\nFix Prompt: ${res.fixPromptPath}\n` +
        `${res.receiptPath ? `Receipt: ${res.receiptPath}\nSign-Off Cert: ${res.signoffHtmlPath}\n` : ""}`
      );
    }
    if (res.verdict !== "PASS") process.exitCode = 3;
    return;
  }
  if (argv[0] === "launch-readiness") {
    const { inspectLaunchReadiness } = await import("./launch-readiness.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--repo", "--config", "--timeout", "--lang"]);
    let targetUrl = null;
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        targetUrl = argv[i];
        break;
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const configPath = argv.includes("--config") ? resolve(repo, option("--config", "")) : null;
    const cfg = (await loadProofRunConfig({ repo, ...(configPath ? { configPath } : {}) }).catch(() => ({ config: {} }))).config;
    const resolvedUrl = targetUrl || cfg.url || cfg.afterUrl || null;
    if (!resolvedUrl) {
      process.stderr.write("Usage: proofrun launch-readiness [<url>] [--repo <dir>] [--config <file>] [--strict] [--timeout <ms>] [--lang ko|en] [--json]\n");
      process.exit(1);
    }
    const timeoutMs = argv.includes("--timeout") ? Number(option("--timeout", "3000")) : 3000;
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const res = await inspectLaunchReadiness({
      pageUrl: resolvedUrl,
      timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 3000,
      strict: argv.includes("--strict") ? true : Boolean(cfg.strictSecurityProbes)
    });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else if (!res.inspected) {
      process.stdout.write(
        lang === "ko"
          ? `ProofRun launch-readiness SKIPPED (${res.origin || resolvedUrl}): 로컬호스트 검사를 강제하려면 --strict 를 전달하세요.\n`
          : `ProofRun launch-readiness SKIPPED (${res.origin || resolvedUrl}): pass --strict to inspect localhost origins.\n`
      );
    } else {
      const verdict = res.blocksAllCrawlers ? "FAIL" : "PASS";
      const robotsStatus = !res.hasRobotsTxt
        ? (lang === "ko" ? "없음" : "missing")
        : res.blocksAllCrawlers
          ? (lang === "ko" ? "차단됨 (Disallow: /)" : "BLOCKED (Disallow: /)")
          : (lang === "ko" ? "정상" : "OK");
      const sitemapStatus = res.hasSitemapDirective
        ? `${res.sitemapUrls.length} (${res.sitemapUrls[0]})`
        : (lang === "ko" ? "미설정" : "missing");
      const llmsStatus = res.hasLlmsTxt
        ? (lang === "ko" ? "감지됨" : "present")
        : (lang === "ko" ? "없음" : "missing");
      process.stdout.write(
        `ProofRun launch-readiness ${verdict} (${res.origin})\n` +
        `robots.txt: ${robotsStatus}\n` +
        `Sitemap: ${sitemapStatus}\n` +
        `llms.txt: ${llmsStatus}\n`
      );
    }
    if (res.blocksAllCrawlers) process.exitCode = 3;
    return;
  }
  if (argv[0] === "flow") {
    const { exportFlowToPlaywright, runFlowReplay } = await import("./flow.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--url", "--out", "--repo", "--export-playwright", "--viewports", "--storage-state", "--baseline-flow", "--max-diff-ratio", "--throttle", "--retries", "--mask", "--ignore", "--brand", "--client", "--lang", "--color-scheme"]);
    let flowFile = null;
    const cliMasks = [];
    for (let i = 1; i < argv.length; i += 1) {
      if ((argv[i] === "--mask" || argv[i] === "--ignore") && argv[i + 1]) {
        cliMasks.push(argv[i + 1]);
        i += 1;
        continue;
      }
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--") && !flowFile) {
        flowFile = argv[i];
      }
    }
    if (!flowFile) {
      process.stderr.write("Usage: proofrun flow <flow.json> [--url <base-url>] [--baseline-flow <dir>] [--max-diff-ratio <0..1>] [--ignore-antialiasing] [--export-playwright <file.spec.ts>] [--out <dir>] [--no-mobile] [--viewports <list>] [--storage-state <file>] [--check-keyboard] [--probe-security] [--receipt] [--brand <name>] [--client <name>] [--lang ko|en] [--json]\n");
      process.exit(1);
    }
    const repo = resolve(option("--repo", process.cwd()));
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    const exportOnly = argv.includes("--export-only");
    const exportPlaywrightPath = argv.includes("--export-playwright") ? resolve(repo, option("--export-playwright", "")) : null;
    if (exportOnly) {
      const flowRaw = JSON.parse(await readFile(resolve(repo, flowFile), "utf8"));
      const code = exportFlowToPlaywright(flowRaw);
      if (exportPlaywrightPath) {
        await writeFile(exportPlaywrightPath, code, "utf8");
        process.stdout.write(`Playwright test written: ${exportPlaywrightPath}\n`);
      } else {
        process.stdout.write(code);
      }
      return;
    }
    const res = await runFlowReplay(resolve(repo, flowFile), {
      baseUrl: argv.includes("--url") ? option("--url", null) : (cfg.url ?? cfg.afterUrl ?? null),
      repo,
      outDir: argv.includes("--out") ? resolve(repo, option("--out", "")) : join(repo, ".proofrun", "flow"),
      mobile: argv.includes("--no-mobile") ? false : (cfg.mobile ?? true),
      viewports: argv.includes("--viewports") ? option("--viewports", null) : (cfg.viewports ?? null),
      colorScheme: argv.includes("--color-scheme") ? option("--color-scheme", null) : (cfg.colorScheme ?? null),
      storageState: argv.includes("--storage-state") ? option("--storage-state", null) : (cfg.storageState ?? null),
      checkKeyboard: argv.includes("--check-keyboard") ? true : Boolean(cfg.checkKeyboard),
      probeSecurity: argv.includes("--probe-security") ? true : Boolean(cfg.probeSecurity),
      strictSecurityProbes: argv.includes("--strict") ? true : Boolean(cfg.strictSecurityProbes),
      baselineFlow: argv.includes("--baseline-flow") ? resolve(repo, option("--baseline-flow", "")) : null,
      maxDiffRatio: argv.includes("--max-diff-ratio") ? Number(option("--max-diff-ratio", "0.01")) : (cfg.maxDiffRatio ?? 0.01),
      ignoreAntialiasing: argv.includes("--ignore-antialiasing") ? true : Boolean(cfg.ignoreAntialiasing),
      throttle: argv.includes("--throttle") ? option("--throttle", null) : (cfg.throttle ?? null),
      retries: argv.includes("--retries") ? Number(option("--retries", "0")) : (cfg.retries ?? 0),
      maskSelectors: cliMasks.length > 0 ? cliMasks : (cfg.maskSelectors ?? []),
      receipt: argv.includes("--receipt") ? true : Boolean(cfg.receipt),
      brand: argv.includes("--brand") ? option("--brand", null) : (cfg.brand ?? null),
      client: argv.includes("--client") ? option("--client", null) : (cfg.client ?? null),
      lang: argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en"),
      exportPlaywrightPath
    });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(res.manifest, null, 2) + "\n");
    } else {
      process.stdout.write(
        `ProofRun flow ${res.verdict} (${res.healthScore}/100 ${res.grade}) — ${res.manifest.flowName}\n` +
        `Report: ${res.reportPath}\nResult: ${res.resultPath}\nPlaywright: ${res.playwrightPath}\n` +
        `${res.receiptPath ? `Receipt: ${res.receiptPath}\nSign-Off Cert: ${res.signoffHtmlPath}\n` : ""}`
      );
    }
    if (res.verdict !== "PASS") process.exitCode = 3;
    return;
  }
  if (argv[0] === "launch-readiness") {
    const { inspectLaunchReadiness } = await import("./launch-readiness.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--repo", "--config", "--timeout", "--lang"]);
    let targetUrl = null;
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        targetUrl = argv[i];
        break;
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const configPath = argv.includes("--config") ? resolve(repo, option("--config", "")) : null;
    const cfg = (await loadProofRunConfig({ repo, ...(configPath ? { configPath } : {}) }).catch(() => ({ config: {} }))).config;
    const resolvedUrl = targetUrl || cfg.url || cfg.afterUrl || null;
    if (!resolvedUrl) {
      process.stderr.write("Usage: proofrun launch-readiness [<url>] [--repo <dir>] [--config <file>] [--strict] [--timeout <ms>] [--lang ko|en] [--json]\n");
      process.exit(1);
    }
    const timeoutMs = argv.includes("--timeout") ? Number(option("--timeout", "3000")) : 3000;
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const res = await inspectLaunchReadiness({
      pageUrl: resolvedUrl,
      timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 3000,
      strict: argv.includes("--strict") ? true : Boolean(cfg.strictSecurityProbes)
    });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else if (!res.inspected) {
      process.stdout.write(
        lang === "ko"
          ? `ProofRun launch-readiness SKIPPED (${res.origin || resolvedUrl}): 로컬호스트 검사를 강제하려면 --strict 를 전달하세요.\n`
          : `ProofRun launch-readiness SKIPPED (${res.origin || resolvedUrl}): pass --strict to inspect localhost origins.\n`
      );
    } else {
      const verdict = res.blocksAllCrawlers ? "FAIL" : "PASS";
      const robotsStatus = !res.hasRobotsTxt
        ? (lang === "ko" ? "없음" : "missing")
        : res.blocksAllCrawlers
          ? (lang === "ko" ? "차단됨 (Disallow: /)" : "BLOCKED (Disallow: /)")
          : (lang === "ko" ? "정상" : "OK");
      const sitemapStatus = res.hasSitemapDirective
        ? `${res.sitemapUrls.length} (${res.sitemapUrls[0]})`
        : (lang === "ko" ? "미설정" : "missing");
      const llmsStatus = res.hasLlmsTxt
        ? (lang === "ko" ? "감지됨" : "present")
        : (lang === "ko" ? "없음" : "missing");
      process.stdout.write(
        `ProofRun launch-readiness ${verdict} (${res.origin})\n` +
        `robots.txt: ${robotsStatus}\n` +
        `Sitemap: ${sitemapStatus}\n` +
        `llms.txt: ${llmsStatus}\n`
      );
    }
    if (res.blocksAllCrawlers) process.exitCode = 3;
    return;
  }
  if (argv[0] === "init") {
    const { initProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const configPath = argv.includes("--config") ? option("--config", null) : null;
    const url = argv.includes("--url") ? option("--url", null) : null;
    const beforeUrl = argv.includes("--before") ? option("--before", null) : null;
    const routes = argv.includes("--routes") ? option("--routes", null) : null;
    const lang = option("--lang", "en");
    const targetTool = option("--tool", "universal");
    const brand = argv.includes("--brand") ? option("--brand", null) : null;
    const client = argv.includes("--client") ? option("--client", null) : null;
    const minScore = argv.includes("--min-score") ? Number(option("--min-score", null)) : null;
    const viewports = argv.includes("--viewports") ? option("--viewports", null) : null;
    const receipt = argv.includes("--receipt");
    const sarif = argv.includes("--sarif");
    const webhookUrl = argv.includes("--webhook") ? option("--webhook", null) : null;
    const notifyOn = argv.includes("--notify-on") ? option("--notify-on", null) : null;
    const retries = argv.includes("--retries") ? Number(option("--retries", null)) : null;
    const storageState = argv.includes("--storage-state") ? option("--storage-state", null) : null;
    const checkKeyboard = argv.includes("--check-keyboard");
    const probeSecurity = argv.includes("--probe-security");
    const strictSecurityProbes = argv.includes("--strict");
    const strictSlop = argv.includes("--strict-slop");
    const baselineTag = argv.includes("--baseline-tag") ? option("--baseline-tag", "proofrun-baseline") : null;
    const throttle = argv.includes("--throttle") ? option("--throttle", null) : null;
    const maskSelectors = [];
    for (let i = 1; i < argv.length; i += 1) {
      if ((argv[i] === "--mask" || argv[i] === "--ignore") && argv[i + 1]) {
        maskSelectors.push(argv[i + 1]);
        i += 1;
      }
    }
    const ci = argv.includes("--ci");
    const ciPath = argv.includes("--ci-path") ? option("--ci-path", null) : null;
    const ciMode = argv.includes("--ci-mode") ? option("--ci-mode", "audit") : "audit";
    const flowFile = argv.includes("--flow-file") ? option("--flow-file", null) : null;
    const force = argv.includes("--force");
    const created = await initProofRunConfig({ repo, configPath, url, beforeUrl, routes, lang, targetTool, brand, client, minScore, viewports, receipt, sarif, webhookUrl, notifyOn, retries, storageState, checkKeyboard, probeSecurity, strictSecurityProbes, strictSlop, baselineTag, throttle, maskSelectors, ci, ciPath, ciMode, flowFile, force });
    process.stdout.write(
      `ProofRun config initialized (${created.framework}): ${created.configPath}\n` +
      (created.workflowPath ? `GitHub Actions workflow written: ${created.workflowPath}\n` : "") +
      `Next: run \`proofrun ship\`, \`proofrun audit\`, or \`proofrun ui\` to verify ${created.config.url}\n`
    );
    return;
  }
  if (argv[0] === "verify-receipt") {
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const positional = findPositionalArg(argv, new Set(["--repo"]));
    const resolvedPath = positional
      ? resolve(repo, positional)
      : await resolveDefaultManifestPath(repo, DEFAULT_RECEIPT_CANDIDATES, { fallbackToFirst: false });
    if (!resolvedPath) {
      process.stderr.write("Usage: proofrun verify-receipt [<signoff.json>] [--repo <dir>] [--json]\n");
      process.exit(1);
    }
    const { verifySignOffReceipt } = await import("./ui.mjs");
    const raw = JSON.parse(await readFile(resolvedPath, "utf8"));
    const result = verifySignOffReceipt(raw);
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify({ ...result, receiptPath: resolvedPath }, null, 2) + "\n");
    } else {
      const brandLabel = result.branding ? [result.branding.brand, result.branding.client].filter(Boolean).join(" · ") : "";
      process.stdout.write(
        `ProofRun Receipt ${result.ok ? "VERIFIED" : "INVALID"}: ${result.reason}` +
        (brandLabel ? ` [${brandLabel}]` : "") + "\n"
      );
    }
    if (!result.ok) process.exit(3);
    return;
  }
  if (argv[0] === "portfolio") {
    const { discoverPortfolioManifestPaths, generatePortfolioFromPaths } = await import("./portfolio.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--out", "--brand", "--title", "--lang", "--repo", "--min-score", "--webhook", "--notify-on"]);
    const paths = [];
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) paths.push(argv[i]);
    }
    const repo = resolve(option("--repo", process.cwd()));
    const resolvedPaths = paths.length > 0 ? paths : await discoverPortfolioManifestPaths(repo);
    if (resolvedPaths.length === 0) {
      process.stderr.write("Usage: proofrun portfolio [<audit-or-dir...>] [--out <dir>] [--brand <name>] [--title <text>] [--min-score <0-100>] [--receipt] [--sarif] [--webhook <url>] [--notify-on fail|always|never] [--lang ko|en] [--json]\n");
      process.exit(1);
    }
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    const outDir = argv.includes("--out") ? resolve(repo, option("--out", "")) : join(repo, ".proofrun", "portfolio");
    const brand = argv.includes("--brand") ? option("--brand", null) : (cfg.brand ?? null);
    const title = argv.includes("--title") ? option("--title", null) : null;
    const lang = option("--lang", cfg.lang ?? "en");
    const minScore = argv.includes("--min-score") ? Number(option("--min-score", 0)) : (cfg.minScore ?? null);
    const receipt = argv.includes("--receipt") || Boolean(cfg.receipt);
    const sarif = argv.includes("--sarif") || Boolean(cfg.sarif);
    const webhookUrl = argv.includes("--webhook") ? option("--webhook", null) : (cfg.webhookUrl ?? cfg.webhook ?? null);
    const notifyOn = argv.includes("--notify-on") ? option("--notify-on", "fail") : (cfg.notifyOn ?? "fail");
    const res = await generatePortfolioFromPaths(resolvedPaths, { outDir, brand, title, lang, minScore, receipt, sarif, webhookUrl, notifyOn });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(res.report, null, 2) + "\n");
    } else {
      process.stdout.write(
        `${res.report.title} (${res.report.verdict}) — ${res.report.averageScore}/100 (${res.report.overallGrade}) across ${res.report.projectCount} project(s)\n` +
        `HTML: ${res.htmlPath}\nMarkdown: ${res.markdownPath}\nCard: ${res.cardPath}\nBadge: ${res.badgePath}\nJSON: ${res.jsonPath}\n${res.sarifPath ? `SARIF: ${res.sarifPath}\n` : ""}${res.receiptPath ? `Receipt: ${res.receiptPath}\n` : ""}${res.receiptHtmlPath ? `Sign-Off Cert: ${res.receiptHtmlPath}\n` : ""}`
      );
    }
    if (res.report.verdict !== "PASS") process.exit(3);
    return;
  }
  if (argv[0] === "monitor") {
    const { runMonitorCheck } = await import("./monitor.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--repo", "--out", "--routes", "--max-routes", "--min-score", "--max-score-drop", "--retries", "--brand", "--client", "--viewports", "--mask", "--ignore", "--storage-state", "--throttle", "--webhook", "--notify-on", "--lang"]);
    let targetUrl = null;
    const cliMasks = [];
    for (let i = 1; i < argv.length; i += 1) {
      if ((argv[i] === "--mask" || argv[i] === "--ignore") && argv[i + 1]) {
        cliMasks.push(argv[i + 1]);
        i += 1;
        continue;
      }
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (argv[i] === "--sitemap" && argv[i + 1] && !argv[i + 1].startsWith("--")) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        targetUrl = argv[i];
        break;
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const outDir = argv.includes("--out") ? resolve(repo, option("--out", "")) : undefined;
    const routes = argv.includes("--routes") ? option("--routes", null) : undefined;
    const discover = argv.includes("--discover") ? true : undefined;
    const sitemapIdx = argv.indexOf("--sitemap");
    const sitemap = sitemapIdx >= 0
      ? (argv[sitemapIdx + 1] && !argv[sitemapIdx + 1].startsWith("--") ? argv[sitemapIdx + 1] : true)
      : undefined;
    const maxRoutes = argv.includes("--max-routes") ? Number(option("--max-routes", 5)) : undefined;
    const minScore = argv.includes("--min-score") ? Number(option("--min-score", 0)) : undefined;
    const maxScoreDrop = argv.includes("--max-score-drop") ? Number(option("--max-score-drop", 0)) : undefined;
    const brand = argv.includes("--brand") ? option("--brand", null) : undefined;
    const client = argv.includes("--client") ? option("--client", null) : undefined;
    const viewports = argv.includes("--viewports") ? option("--viewports", null) : undefined;
    const storageState = argv.includes("--storage-state") ? option("--storage-state", null) : undefined;
    const mobile = argv.includes("--no-mobile") ? false : undefined;
    const checkKeyboard = argv.includes("--check-keyboard") ? true : undefined;
    const probeSecurity = argv.includes("--probe-security") ? true : undefined;
    const strictSecurityProbes = argv.includes("--strict") ? true : undefined;
    const strictSlop = argv.includes("--strict-slop") ? true : undefined;
    const throttle = argv.includes("--throttle") ? option("--throttle", null) : undefined;
    const receipt = argv.includes("--receipt") ? true : undefined;
    const sarif = argv.includes("--sarif") ? true : undefined;
    const webhookUrl = argv.includes("--webhook") ? option("--webhook", null) : undefined;
    const notifyOn = argv.includes("--notify-on") ? option("--notify-on", "fail") : undefined;
    const retries = argv.includes("--retries") ? Number(option("--retries", 0)) : undefined;
    const lang = argv.includes("--lang") ? option("--lang", "en") : undefined;
    const res = await runMonitorCheck({
      afterUrl: targetUrl,
      routes,
      discover,
      sitemap,
      maxRoutes,
      minScore,
      maxScoreDrop,
      retries,
      brand,
      client,
      viewports,
      ...(cliMasks.length > 0 ? { maskSelectors: cliMasks } : {}),
      storageState,
      mobile,
      checkKeyboard,
      probeSecurity,
      strictSecurityProbes,
      strictSlop,
      throttle,
      receipt,
      sarif,
      webhookUrl,
      notifyOn,
      lang,
      outDir,
      repo
    });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else {
      const recoveryNote = res.flakyRecovered ? ` [recovered on attempt ${res.attempts}]` : "";
      process.stdout.write(
        `ProofRun Monitor ${res.verdict} (${res.healthScore}/100 ${res.grade}) — SLA ${res.sla.slaPercent}% (${res.sla.passRuns}/${res.sla.totalRuns}, ${res.sla.transition})${recoveryNote}\n` +
        `Ledger: ${res.monitorPath}\nHTML: ${res.htmlPath}\nScorecard: ${res.scorecardPath}\n` +
        `${res.sarifPath ? `SARIF: ${res.sarifPath}\n` : ""}${res.receiptPath ? `Receipt: ${res.receiptPath}\n` : ""}${res.signoffHtmlPath ? `Sign-Off Cert: ${res.signoffHtmlPath}\n` : ""}`
      );
    }
    if (res.verdict !== "PASS") process.exit(3);
    return;
  }
  if (argv[0] === "auth") {
    const { captureStorageState } = await import("./auth.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--out", "--wait-ms", "--repo", "--lang"]);
    let targetUrl = null;
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        targetUrl = argv[i];
        break;
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    targetUrl = targetUrl ?? cfg.url ?? cfg.afterUrl ?? null;
    if (!targetUrl) {
      throw new Error("proofrun auth requires a URL (pass `<url>` or set `url` in proofrun.config.json).");
    }
    const outPath = argv.includes("--out") ? resolve(repo, option("--out", "")) : null;
    const headless = argv.includes("--headless");
    const waitMs = argv.includes("--wait-ms") ? Number(option("--wait-ms", 300)) : 300;
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const res = await captureStorageState(targetUrl, { outPath, repo, headless, waitForEnter: !headless, waitMs, lang });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify({
        outPath: res.outPath,
        targetUrl: res.targetUrl,
        cookieCount: res.cookieCount,
        originCount: res.originCount
      }, null, 2) + "\n");
    } else {
      process.stdout.write(`ProofRun auth session saved (${res.cookieCount} cookies, ${res.originCount} origins, chmod 0600): ${res.outPath}\n`);
    }
    return;
  }
  if (argv[0] === "issue") {
    const { createIssueFromManifest } = await import("./issue.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const collectAll = (flag) => {
      const out = [];
      for (let i = 1; i < argv.length; i += 1) {
        if (argv[i] === flag && argv[i + 1]) {
          out.push(argv[i + 1]);
          i += 1;
        }
      }
      return out;
    };
    const valueFlags = new Set(["--repo", "--target", "--team-id", "--title", "--label", "--tool", "--lang"]);
    let positional = null;
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        positional = argv[i];
        break;
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    const input = positional
      ? resolve(repo, positional)
      : await resolveDefaultManifestPath(repo, DEFAULT_AUDIT_FIRST_CANDIDATES);
    const manifest = JSON.parse(await readFile(input, "utf8"));
    const target = option("--target", "github");
    const teamId = argv.includes("--team-id") ? option("--team-id", null) : null;
    const title = argv.includes("--title") ? option("--title", null) : null;
    const labels = collectAll("--label");
    const tool = argv.includes("--tool") ? option("--tool", "universal") : (cfg.targetTool ?? "universal");
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const dryRun = argv.includes("--dry-run");
    const res = await createIssueFromManifest(manifest, { target, repo, teamId, title, labels, lang, tool, dryRun });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else if (res.dryRun) {
      process.stdout.write(`[dry-run:${res.target}] ${res.title}\n\n${res.body}`);
    } else {
      process.stdout.write(`ProofRun ${res.target} issue created: ${res.url}\n`);
    }
    return;
  }
  if (argv[0] === "setup-ai") {
    const { setupAiIntegrations } = await import("./setup-ai.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const target = option("--tool", "all");
    const dryRun = argv.includes("--dry-run");
    const report = await setupAiIntegrations({ repo, target, dryRun });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(report, null, 2) + "\n");
      return;
    }
    const modeLabel = dryRun ? " (dry-run)" : "";
    process.stdout.write(`ProofRun AI IDE setup${modeLabel} [${report.targets.join(", ")}]:\n`);
    for (const f of report.files) {
      process.stdout.write(`  [${f.action.padEnd(9)}] ${f.relPath}\n`);
    }
    if (report.detected?.url) {
      process.stdout.write(`Detected: ${report.detected.framework} (${report.detected.url})\n`);
    }
    if (Array.isArray(report.nextSteps) && report.nextSteps.length > 0) {
      process.stdout.write("Next steps:\n");
      for (const step of report.nextSteps) {
        process.stdout.write(`  - ${step}\n`);
      }
    }
    return;
  }
  if (argv[0] === "compare") {
    const module = await import("./compare.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const collectAll = (name) => {
      const values = [];
      for (let i = 1; i < argv.length; i += 1) {
        if (argv[i] === name && i + 1 < argv.length) {
          values.push(argv[i + 1]);
          i += 1;
        }
      }
      return values;
    };
    const valueFlags = new Set(["--repo", "--out", "--config", "--baseline", "--max-diff", "--lang", "--mask", "--ignore", "--click", "--step", "--header", "--cookie", "--storage-state", "--throttle", "--color-scheme", "--viewports", "--watch-dir", "--debounce"]);
    const positional = [];
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (argv[i].startsWith("--")) continue;
      positional.push(argv[i]);
    }
    const repo = resolve(option("--repo", process.cwd()));
    const loaded = await loadProofRunConfig({ repo, configPath: argv.includes("--config") ? option("--config", null) : null });
    const cfg = loaded.config;
    const beforeUrl = positional.length >= 2 ? positional[0] : (positional.length === 0 ? (cfg.beforeUrl ?? null) : null);
    const afterUrl = positional.length >= 2 ? positional[1] : (positional[0] ?? cfg.afterUrl ?? cfg.url ?? null);
    if (!afterUrl) {
      throw new Error("compare requires `<before-url> <after-url>`, `<after-url>` with a saved baseline, or `url`/`afterUrl` in proofrun.config.json");
    }
    const outDir = argv.includes("--out")
      ? resolve(repo, option("--out", "proofrun-compare"))
      : (cfg.outDir ? resolve(repo, cfg.outDir) : join(repo, ".proofrun", "compare"));
    const baselinePath = argv.includes("--baseline") ? resolve(repo, option("--baseline", "")) : null;
    const maxDiffRatio = argv.includes("--max-diff") ? Number(option("--max-diff", 0.05)) : (cfg.maxDiffRatio ?? null);
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const mobile = argv.includes("--no-mobile") ? false : (cfg.mobile ?? true);
    const viewports = argv.includes("--viewports") ? option("--viewports", null) : (cfg.viewports ?? null);
    const fullPage = argv.includes("--full-page") ? true : (cfg.fullPage ?? false);
    const freezeAnimations = argv.includes("--freeze-animations") ? true : (cfg.freezeAnimations ?? false);
    const checkKeyboard = argv.includes("--check-keyboard") ? true : (cfg.checkKeyboard ?? false);
    const probeSecurity = argv.includes("--probe-security") ? true : (cfg.probeSecurity ?? false);
    const strictSecurityProbes = argv.includes("--strict") ? true : (cfg.strictSecurityProbes ?? false);
    const strictSlop = argv.includes("--strict-slop") ? true : (cfg.strictSlop ?? false);
    const ignoreAntialiasing = argv.includes("--ignore-aa") ? true : (cfg.ignoreAntialiasing ?? false);
    const cliMasks = [...collectAll("--mask"), ...collectAll("--ignore")];
    const cliClicks = collectAll("--click");
    const cliSteps = collectAll("--step");
    const maskSelectors = cliMasks.length > 0 ? cliMasks : (cfg.maskSelectors ?? []);
    const clickSelectors = cliClicks.length > 0 ? cliClicks : (cfg.clickSelectors ?? []);
    const flowSteps = cliSteps.length > 0 ? cliSteps : (cfg.flowSteps ?? []);
    const extraHeaders = collectAll("--header");
    const cookies = collectAll("--cookie");
    const storageState = argv.includes("--storage-state") ? option("--storage-state", null) : (cfg.storageState ?? null);
    const colorScheme = argv.includes("--color-scheme") ? option("--color-scheme", null) : (cfg.colorScheme ?? null);
    const throttle = argv.includes("--throttle") ? option("--throttle", null) : (cfg.throttle ?? null);
    const compareOptions = {
      beforeUrl,
      afterUrl,
      baselinePath,
      repo,
      outDir,
      mobile,
      viewports,
      fullPage,
      maxDiffRatio,
      ignoreAntialiasing,
      lang,
      freezeAnimations,
      checkKeyboard,
      probeSecurity,
      strictSecurityProbes,
      strictSlop,
      maskSelectors,
      clickSelectors,
      flowSteps,
      extraHeaders,
      cookies,
      storageState,
      colorScheme,
      throttle
    };
    if (argv.includes("--watch")) {
      const { startWatchLoop, formatWatchSummary } = await import("./watch.mjs");
      const watchDir = argv.includes("--watch-dir") ? resolve(repo, option("--watch-dir", ".")) : repo;
      const debounceMs = Number(option("--debounce", 350));
      const ac = new AbortController();
      process.once("SIGINT", () => ac.abort());
      process.once("SIGTERM", () => ac.abort());
      process.stdout.write(`ProofRun compare watch started on ${watchDir} (Ctrl+C to stop)\n`);
      const handle = await startWatchLoop({
        dir: watchDir,
        repo,
        debounceMs,
        lang,
        signal: ac.signal,
        runOnce: () => module.runVisualCompare(compareOptions),
        onCycle: (cycle) => {
          process.stdout.write(`${formatWatchSummary(cycle, { lang })}\n`);
          if (cycle.promptPath) {
            process.stdout.write(`  Fix prompt: ${cycle.promptPath}\n`);
          }
        }
      });
      await handle.done;
      return;
    }
    const result = await module.runVisualCompare(compareOptions);
    const summary = result.manifest.surfaces.map((s) => `${s.id}:${s.ok ? "PASS" : "FAIL"}(${s.diffPercent}%)`).join(" ");
    process.stdout.write(`ProofRun compare ${result.verdict}: ${summary}\nReport: ${result.reportPath}\nPR: ${result.prPath}\n`);
    if (result.verdict === "FAIL") process.exitCode = 3;
    return;
  }
  if (argv[0] === "audit") {
    const module = await import("./audit.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const collectAll = (name) => {
      const values = [];
      for (let i = 1; i < argv.length; i += 1) {
        if (argv[i] === name && i + 1 < argv.length) {
          values.push(argv[i + 1]);
          i += 1;
        }
      }
      return values;
    };
    const valueFlags = new Set(["--repo", "--out", "--config", "--routes", "--max-routes", "--min-score", "--fail-under", "--baseline-audit", "--baseline-tag", "--max-score-drop", "--retries", "--brand", "--client", "--webhook", "--notify-on", "--max-explore", "--themes", "--max-diff", "--lang", "--mask", "--ignore", "--click", "--step", "--header", "--cookie", "--storage-state", "--throttle", "--color-scheme", "--viewports", "--watch-dir", "--debounce"]);
    const positional = [];
    let cliSitemap = null;
    for (let i = 1; i < argv.length; i += 1) {
      if (argv[i] === "--sitemap") {
        const next = argv[i + 1];
        if (next && !next.startsWith("--") && (next.startsWith("/") || /\.xml(?:[?#]|$)/i.test(next))) {
          cliSitemap = next;
          i += 1;
        } else {
          cliSitemap = true;
        }
        continue;
      }
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (argv[i].startsWith("--")) continue;
      positional.push(argv[i]);
    }
    const repo = resolve(option("--repo", process.cwd()));
    const loaded = await loadProofRunConfig({ repo, configPath: argv.includes("--config") ? option("--config", null) : null });
    const cfg = loaded.config;
    const beforeUrl = positional.length >= 2 ? positional[0] : (positional.length === 0 ? (cfg.beforeUrl ?? null) : null);
    const afterUrl = positional.length >= 2 ? positional[1] : (positional[0] ?? cfg.afterUrl ?? cfg.url ?? null);
    if (!afterUrl) {
      throw new Error("audit requires `<url>`, `<before-url> <after-url>`, or `url` in proofrun.config.json");
    }
    const outDir = argv.includes("--out")
      ? resolve(repo, option("--out", "proofrun-audit"))
      : (cfg.outDir ? resolve(repo, cfg.outDir) : join(repo, ".proofrun", "audit"));
    const routes = argv.includes("--routes") ? option("--routes", "/") : (cfg.routes ?? null);
    const discover = argv.includes("--discover") ? true : (cfg.discover ?? false);
    const sitemap = cliSitemap !== null ? cliSitemap : (cfg.sitemap ?? false);
    const maxRoutes = argv.includes("--max-routes") ? Number(option("--max-routes", 5)) : (cfg.maxRoutes ?? 5);
    const minScore = argv.includes("--min-score")
      ? Number(option("--min-score", 0))
      : (argv.includes("--fail-under") ? Number(option("--fail-under", 0)) : (cfg.minScore ?? null));
    const baselineAudit = argv.includes("--baseline-audit")
      ? resolve(repo, option("--baseline-audit", ""))
      : (cfg.baselineAudit ? resolve(repo, cfg.baselineAudit) : null);
    const baselineTag = argv.includes("--baseline-tag")
      ? option("--baseline-tag", "proofrun-baseline")
      : (cfg.baselineTag ?? null);
    const publishBaseline = argv.includes("--publish-baseline") ? true : Boolean(cfg.publishBaseline);
    const maxScoreDrop = argv.includes("--max-score-drop")
      ? Number(option("--max-score-drop", 0))
      : (cfg.maxScoreDrop ?? null);
    const retries = argv.includes("--retries") ? Number(option("--retries", 0)) : (cfg.retries ?? 0);
    const sarif = argv.includes("--sarif") ? true : Boolean(cfg.sarif);
    const receipt = argv.includes("--receipt") ? true : Boolean(cfg.receipt);
    const webhookUrl = argv.includes("--webhook") ? option("--webhook", null) : (cfg.webhookUrl ?? cfg.webhook ?? null);
    const notifyOn = argv.includes("--notify-on") ? option("--notify-on", "fail") : (cfg.notifyOn ?? "fail");
    const brand = argv.includes("--brand") ? option("--brand", null) : (cfg.brand ?? null);
    const client = argv.includes("--client") ? option("--client", null) : (cfg.client ?? null);
    const maxDiffRatio = argv.includes("--max-diff") ? Number(option("--max-diff", 0.05)) : (cfg.maxDiffRatio ?? null);
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const mobile = argv.includes("--no-mobile") ? false : (cfg.mobile ?? true);
    const viewports = argv.includes("--viewports") ? option("--viewports", null) : (cfg.viewports ?? null);
    const fullPage = argv.includes("--full-page") ? true : (cfg.fullPage ?? false);
    const freezeAnimations = argv.includes("--freeze-animations") ? true : (cfg.freezeAnimations ?? false);
    const checkKeyboard = argv.includes("--check-keyboard") ? true : (cfg.checkKeyboard ?? false);
    const probeSecurity = argv.includes("--probe-security") ? true : (cfg.probeSecurity ?? false);
    const strictSecurityProbes = argv.includes("--strict") ? true : (cfg.strictSecurityProbes ?? false);
    const strictSlop = argv.includes("--strict-slop") ? true : (cfg.strictSlop ?? false);
    const ignoreAntialiasing = argv.includes("--ignore-aa") ? true : (cfg.ignoreAntialiasing ?? false);
    const cliMasks = [...collectAll("--mask"), ...collectAll("--ignore")];
    const cliClicks = collectAll("--click");
    const cliSteps = collectAll("--step");
    const maskSelectors = cliMasks.length > 0 ? cliMasks : (cfg.maskSelectors ?? []);
    const clickSelectors = cliClicks.length > 0 ? cliClicks : (cfg.clickSelectors ?? []);
    const flowSteps = cliSteps.length > 0 ? cliSteps : (cfg.flowSteps ?? []);
    const extraHeaders = collectAll("--header");
    const cookies = collectAll("--cookie");
    const storageState = argv.includes("--storage-state") ? option("--storage-state", null) : (cfg.storageState ?? null);
    const colorScheme = argv.includes("--color-scheme") ? option("--color-scheme", null) : (cfg.colorScheme ?? null);
    const throttle = argv.includes("--throttle") ? option("--throttle", null) : (cfg.throttle ?? null);
    const themes = argv.includes("--themes") ? option("--themes", null) : (cfg.themes ?? null);
    const explore = argv.includes("--explore") ? true : (cfg.explore ?? false);
    const maxExploreStates = argv.includes("--max-explore") ? Number(option("--max-explore", 4)) : (cfg.maxExploreStates ?? 4);
    const auditOptions = {
      beforeUrl,
      afterUrl,
      routes,
      discover,
      sitemap,
      maxRoutes,
      minScore,
      baselineAudit,
      baselineTag,
      publishBaseline,
      maxScoreDrop,
      retries,
      sarif,
      receipt,
      webhookUrl,
      notifyOn,
      brand,
      client,
      explore,
      maxExploreStates,
      themes,
      repo,
      outDir,
      mobile,
      viewports,
      fullPage,
      maxDiffRatio,
      ignoreAntialiasing,
      lang,
      freezeAnimations,
      checkKeyboard,
      probeSecurity,
      strictSecurityProbes,
      strictSlop,
      maskSelectors,
      clickSelectors,
      flowSteps,
      extraHeaders,
      cookies,
      storageState,
      colorScheme,
      throttle
    };
    if (argv.includes("--watch")) {
      const { startWatchLoop, formatWatchSummary } = await import("./watch.mjs");
      const watchDir = argv.includes("--watch-dir") ? resolve(repo, option("--watch-dir", ".")) : repo;
      const debounceMs = Number(option("--debounce", 350));
      const ac = new AbortController();
      process.once("SIGINT", () => ac.abort());
      process.once("SIGTERM", () => ac.abort());
      process.stdout.write(`ProofRun audit watch started on ${watchDir} (Ctrl+C to stop)\n`);
      const handle = await startWatchLoop({
        dir: watchDir,
        repo,
        debounceMs,
        lang,
        signal: ac.signal,
        runOnce: () => module.runSiteAudit(auditOptions),
        onCycle: (cycle) => {
          process.stdout.write(`${formatWatchSummary(cycle, { lang })}\n`);
          if (cycle.promptPath) {
            process.stdout.write(`  Fix prompt: ${cycle.promptPath}\n`);
          }
        }
      });
      await handle.done;
      return;
    }
    const result = await module.runSiteAudit(auditOptions);
    const deltaNote = result.manifest.scoreComparison
      ? ` (${result.manifest.scoreComparison.overallDelta >= 0 ? "+" : ""}${result.manifest.scoreComparison.overallDelta} vs ${result.manifest.scoreComparison.baselineScore})`
      : "";
    const recoveryNote = result.flakyRecovered ? ` [recovered on attempt ${result.attempts}]` : "";
    process.stdout.write(`ProofRun audit ${result.verdict} (${result.healthScore}/100 ${result.grade}${deltaNote}): ${result.manifest.routes.length} routes${recoveryNote}\nScorecard: ${result.scorecardPath}\nBundle: ${result.auditPath}\n${result.sarifPath ? `SARIF: ${result.sarifPath}\n` : ""}${result.receiptPath ? `Receipt: ${result.receiptPath}\n` : ""}${result.signoffHtmlPath ? `Sign-Off Cert: ${result.signoffHtmlPath}\n` : ""}${result.baselinePublished ? `Baseline Published: ${result.baselinePublished.tag}\n` : ""}`);
    if (result.verdict === "FAIL") process.exitCode = 3;
    return;
  }
  if (argv[0] === "pr") {
    const module = await import("./compare.mjs");
    const auditModule = await import("./audit.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const positional = findPositionalArg(argv, new Set(["--repo", "--lang", "--asset-tag", "--pr"]));
    const repo = resolve(option("--repo", process.cwd()));
    const { loadProofRunConfig } = await import("./config.mjs");
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const attach = argv.includes("--attach");
    const sticky = !argv.includes("--no-sticky");
    const assetTag = option("--asset-tag", "proofrun-assets");
    const prNum = argv.includes("--pr") ? option("--pr", null) : null;
    const input = positional
      ? resolve(repo, positional)
      : await resolveDefaultManifestPath(repo, DEFAULT_COMPARE_FIRST_CANDIDATES);
    const manifest = JSON.parse(await readFile(input, "utf8"));
    const isPortfolio = manifest?.kind === "proofrun-portfolio-rollup";
    const isMonitor = manifest?.kind === "proofrun-monitor-ledger";
    const isSiteAudit = manifest?.kind === "proofrun-site-audit";
    const isLinkAudit = manifest?.kind === "proofrun-link-audit";
    const isShipCheck = manifest?.kind === "proofrun-ship-check";
    const isUrlCheck = manifest?.kind === "proofrun-url-check" || (Array.isArray(manifest?.steps) && !Array.isArray(manifest?.routes) && !Array.isArray(manifest?.surfaces));
    let imageUrls = null;
    if (attach && !argv.includes("--post") && !isPortfolio && !isMonitor && !isLinkAudit && !isUrlCheck && !isShipCheck) {
      const uploaded = isSiteAudit
        ? await auditModule.uploadAuditPrVisualAssets({ manifest, auditPath: input, repo, pr: prNum, assetTag })
        : await module.uploadPrVisualAssets({ manifest, comparePath: input, repo, pr: prNum, assetTag });
      imageUrls = uploaded.imageUrls;
    }
    let markdown;
    if (isPortfolio) {
      const { renderPortfolioMarkdown } = await import("./portfolio.mjs");
      markdown = `<!-- proofrun-pr-comment -->\n${renderPortfolioMarkdown(manifest, { lang })}`;
    } else if (isMonitor) {
      const { renderMonitorMarkdown } = await import("./monitor.mjs");
      markdown = `<!-- proofrun-pr-comment -->\n${renderMonitorMarkdown(manifest, { lang })}`;
    } else if (isLinkAudit || isUrlCheck || isShipCheck) {
      const { buildRunExportMarkdown } = await import("./ui.mjs");
      markdown = `<!-- proofrun-pr-comment -->\n${buildRunExportMarkdown(manifest)}`;
    } else {
      markdown = isSiteAudit
        ? auditModule.buildAuditPrMarkdown(manifest, { lang, imageUrls })
        : module.buildPrCommentMarkdown(manifest, { lang, imageUrls });
    }
    if (argv.includes("--post")) {
      const posted = await module.postPrComment({
        repo,
        pr: prNum,
        markdown,
        attach,
        manifest,
        comparePath: input,
        lang,
        assetTag,
        sticky
      });
      const verb = posted.updated ? "updated" : "posted";
      process.stdout.write(`ProofRun PR comment ${verb}${posted.output ? `: ${posted.output}` : ""}\n`);
    } else {
      process.stdout.write(markdown);
    }
    return;
  }
  if (argv[0] === "fix-prompt") {
    const { buildFixPrompt } = await import("./fix-prompt.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const positional = findPositionalArg(argv, new Set(["--repo", "--config", "--lang", "--tool"]));
    const repo = resolve(option("--repo", process.cwd()));
    const loaded = await loadProofRunConfig({ repo, configPath: argv.includes("--config") ? option("--config", null) : null });
    const cfg = loaded.config;
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const targetTool = argv.includes("--tool") ? option("--tool", "universal") : (cfg.targetTool ?? "universal");
    const input = positional
      ? resolve(repo, positional)
      : await resolveDefaultManifestPath(repo, DEFAULT_COMPARE_FIRST_CANDIDATES);
    const manifest = JSON.parse(await readFile(input, "utf8"));
    const compiled = buildFixPrompt(manifest, { lang, targetTool });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(compiled, null, 2) + "\n");
    } else {
      process.stdout.write(compiled.prompt);
    }
    return;
  }
  if (argv[0] === "badge") {
    const { generateBadgeFromFile } = await import("./badge.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--repo", "--out", "--label", "--style"]);
    let positional = null;
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        positional = argv[i];
        break;
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const { loadProofRunConfig } = await import("./config.mjs");
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    const input = positional
      ? resolve(repo, positional)
      : await resolveDefaultManifestPath(repo, DEFAULT_AUDIT_FIRST_CANDIDATES);
    const outPath = argv.includes("--out") ? resolve(repo, option("--out", "")) : null;
    const label = argv.includes("--label") ? option("--label", null) : (cfg.brand ?? null);
    const style = option("--style", "flat");
    const built = await generateBadgeFromFile(input, { outPath, label, style });
    if (built.outPath) {
      process.stdout.write(`ProofRun badge (${built.metrics.value}) written to ${built.outPath}\n`);
    } else {
      process.stdout.write(built.svg);
    }
    return;
  }
  if (argv[0] === "card") {
    const { generateCardFromFile } = await import("./card.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--repo", "--out", "--lang", "--theme", "--brand", "--client"]);
    let positional = null;
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        positional = argv[i];
        break;
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const { loadProofRunConfig } = await import("./config.mjs");
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    const input = positional
      ? resolve(repo, positional)
      : await resolveDefaultManifestPath(repo, DEFAULT_AUDIT_FIRST_CANDIDATES);
    const outPath = argv.includes("--out") ? resolve(repo, option("--out", "")) : null;
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const theme = option("--theme", "light");
    const brand = argv.includes("--brand") ? option("--brand", null) : (cfg.brand ?? null);
    const client = argv.includes("--client") ? option("--client", null) : (cfg.client ?? null);
    const built = await generateCardFromFile(input, { outPath, lang, theme, brand, client });
    if (built.outPath) {
      process.stdout.write(`ProofRun QA card (${built.metrics.healthScore}/100 ${built.metrics.grade}) written to ${built.outPath}\n`);
    } else {
      process.stdout.write(built.svg);
    }
    return;
  }
  if (argv[0] === "sarif") {
    const { buildSarifReport, generateSarifFromFile } = await import("./sarif.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--repo", "--out", "--base-uri"]);
    let positional = null;
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        positional = argv[i];
        break;
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const input = positional
      ? resolve(repo, positional)
      : await resolveDefaultManifestPath(repo, DEFAULT_AUDIT_FIRST_CANDIDATES);
    const baseUri = argv.includes("--base-uri") ? option("--base-uri", null) : null;
    if (argv.includes("--json") && !argv.includes("--out")) {
      const manifest = JSON.parse(await readFile(input, "utf8"));
      process.stdout.write(JSON.stringify(buildSarifReport(manifest, { baseUri }), null, 2) + "\n");
      return;
    }
    const outPath = argv.includes("--out") ? resolve(repo, option("--out", "")) : null;
    const built = await generateSarifFromFile(input, { outPath, baseUri });
    process.stdout.write(`ProofRun SARIF (${built.resultCount} findings) written to ${built.outPath}\n`);
    return;
  }
  if (argv[0] === "ui") {
    const module = await import("./ui.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    const port = Number(option("--port", 4318));
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const studio = await module.createUiServer({ repo, port, lang });
    process.stdout.write(`ProofRun Studio running at ${studio.url} (127.0.0.1 only)\nPress Ctrl+C to stop.\n`);
    if (!argv.includes("--no-open")) module.openInBrowser(studio.url);
    return;
  }
  if (argv[0] === "explain") {
    const { generateShareableReport } = await import("./report.mjs");
    const { formatExplanationsText } = await import("./explain.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const positional = findPositionalArg(argv, new Set(["--repo", "--lang"]));
    const repo = argv.includes("--repo") ? resolve(option("--repo", process.cwd())) : undefined;
    const baseDir = repo ?? process.cwd();
    const cfg = (await loadProofRunConfig({ repo: baseDir }).catch(() => ({ config: {} }))).config;
    const input = positional
      ? resolve(baseDir, positional)
      : await resolveDefaultManifestPath(baseDir, DEFAULT_REPORT_CANDIDATES);
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const built = await generateShareableReport(input, { repo, lang, embedImages: false, writeFiles: false });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify({ verdict: built.verdict, explanations: built.explanations }, null, 2) + "\n");
    } else {
      process.stdout.write(formatExplanationsText(built.explanations, { lang }));
    }
    if (built.verdict === "FAIL") process.exitCode = 3;
    return;
  }
  if (argv[0] === "doctor") {
    const module = await import("./doctor.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const { loadProofRunConfig } = await import("./config.mjs");
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const configPath = argv.includes("--config") ? option("--config", null) : null;
    const checkUrl = argv.includes("--check-url");
    const targetUrl = argv.includes("--url") ? option("--url", null) : null;
    const report = await module.runDoctor({ repo, lang, configPath, checkUrl, targetUrl });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    } else {
      process.stdout.write(module.formatDoctorReport(report));
    }
    if (report.status === "FAIL") process.exitCode = 1;
    return;
  }
  if (argv[0] === "demo") {
    const module = await import("./demo.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const out = resolve(option("--out", "proofrun-demo"));
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? null);
    const result = await module.runDemo({ outDir: out, lang });
    process.stdout.write(`ProofRun demo ready (${result.verdict}): ${result.reportPath}\nSummary: ${result.summaryPath}\n`);
    return;
  }
  if (argv[0] === "check") {
    const module = await import("./check.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const valueFlags = new Set(["--repo", "--out", "--lang", "--viewports", "--storage-state", "--throttle", "--mask", "--ignore"]);
    const collectAll = (flag) => {
      const out = [];
      for (let i = 1; i < argv.length; i += 1) {
        if (argv[i] === flag && argv[i + 1]) {
          out.push(argv[i + 1]);
          i += 1;
        }
      }
      return out;
    };
    let targetUrl = null;
    for (let i = 1; i < argv.length; i += 1) {
      if (valueFlags.has(argv[i])) {
        i += 1;
        continue;
      }
      if (!argv[i].startsWith("--")) {
        targetUrl = argv[i];
        break;
      }
    }
    const repo = resolve(option("--repo", process.cwd()));
    const cfg = (await loadProofRunConfig({ repo }).catch(() => ({ config: {} }))).config;
    targetUrl = targetUrl ?? cfg.url ?? cfg.afterUrl ?? null;
    if (!targetUrl) throw new Error("check requires a URL, e.g. `proofrun check https://example.com`");
    const out = argv.includes("--out") ? resolve(repo, option("--out", "proofrun-check")) : join(repo, ".proofrun", "check");
    const lang = option("--lang", cfg.lang ?? "en");
    const mobile = argv.includes("--no-mobile") ? false : (cfg.mobile ?? true);
    const viewports = argv.includes("--viewports") ? option("--viewports", null) : (cfg.viewports ?? null);
    const storageState = argv.includes("--storage-state") ? option("--storage-state", null) : (cfg.storageState ?? null);
    const checkKeyboard = argv.includes("--check-keyboard") ? true : Boolean(cfg.checkKeyboard);
    const strictSecurityProbes = argv.includes("--strict") ? true : Boolean(cfg.strictSecurityProbes);
    const strictSlop = argv.includes("--strict-slop") ? true : Boolean(cfg.strictSlop);
    const throttle = argv.includes("--throttle") ? option("--throttle", null) : (cfg.throttle ?? null);
    const cliMasks = [...collectAll("--mask"), ...collectAll("--ignore")];
    const maskSelectors = cliMasks.length > 0 ? cliMasks : (cfg.maskSelectors ?? []);
    const result = await module.runUrlCheck(targetUrl, { outDir: out, repo, mobile, viewports, storageState, checkKeyboard, strictSecurityProbes, strictSlop, throttle, maskSelectors, lang });
    process.stdout.write(`ProofRun check ${result.verdict}: ${result.reportPath}\nSummary: ${result.summaryPath}\n`);
    if (result.verdict === "FAIL") process.exitCode = 3;
    return;
  }
  if (argv[0] === "report") {
    const module = await import("./report.mjs");
    const { loadProofRunConfig } = await import("./config.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const positional = findPositionalArg(argv, new Set(["--repo", "--out", "--lang"]));
    const repo = argv.includes("--repo") ? resolve(option("--repo", process.cwd())) : undefined;
    const baseDir = repo ?? process.cwd();
    const cfg = (await loadProofRunConfig({ repo: baseDir }).catch(() => ({ config: {} }))).config;
    const input = positional
      ? resolve(baseDir, positional)
      : await resolveDefaultManifestPath(baseDir, DEFAULT_REPORT_CANDIDATES);
    const out = argv.includes("--out") ? resolve(baseDir, option("--out", ".")) : undefined;
    const lang = argv.includes("--lang") ? option("--lang", "en") : (cfg.lang ?? "en");
    const embedImages = !argv.includes("--no-embed");
    const result = await module.generateShareableReport(input, { outDir: out, repo, lang, embedImages });
    process.stdout.write(`ProofRun report ${result.verdict}: ${result.htmlPath}\nSummary: ${result.summaryPath}\n`);
    if (result.verdict === "FAIL") process.exitCode = 3;
    return;
  }
  if (argv[0] === "record") {
    const module = await import("./record.mjs");
    const sep = argv.indexOf("--");
    const flagArgs = sep >= 0 ? argv.slice(1, sep) : argv.slice(1);
    const commandArgs = sep >= 0 ? argv.slice(sep + 1) : [];
    const option = (name, fallback) => { const index = flagArgs.indexOf(name); return index >= 0 ? flagArgs[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const out = flagArgs.includes("--out") ? resolve(repo, option("--out", ".proofrun")) : join(repo, ".proofrun");
    const name = option("--name", undefined);
    const { manifest, manifestPath } = await module.recordCommand(commandArgs, { repo, out, name });
    process.stdout.write(`ProofRun record ${manifest.status}: ${manifestPath}\n`);
    if (manifest.status !== "PASSED") process.exitCode = manifest.steps[0]?.exitCode || 1;
    return;
  }
  if (argv[0] === "hook") {
    if (argv[1] !== "claude") throw new Error("Unsupported hook target. Use `proofrun hook claude`.");
    const module = await import("./hook.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    const payload = raw ? JSON.parse(raw) : {};
    const event = payload.hook_event_name ?? option("--event", "Stop");
    const hookRepo = argv.includes("--repo") ? resolve(option("--repo", process.cwd())) : undefined;
    const verdict = await module.evaluateClaudeHook(payload, {
      event,
      repo: hookRepo,
      evidence: argv.includes("--evidence") ? resolve(hookRepo ?? process.cwd(), option("--evidence", "")) : undefined,
      requireCleanTree: argv.includes("--require-clean-tree")
    });
    const response = module.formatClaudeHookResponse(event, verdict);
    if (response) process.stdout.write(JSON.stringify(response) + "\n");
    return;
  }
  if (argv[0] === "mcp") {
    const module = await import("./mcp.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    await module.startMcpServer({ repo });
    return;
  }
  if (argv[0] === "status") {
    const module = await import("./mcp.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const evidence = argv.includes("--evidence") ? resolve(repo, option("--evidence", "")) : undefined;
    const report = await module.inspectEvidenceStatus({ repo, evidence });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    } else {
      process.stdout.write(`ProofRun status ${report.status}${report.name ? ` (${report.name})` : ""}: ${report.evidencePath}\n`);
    }
    if (report.status === "STALE") process.exitCode = 2;
    else if (report.status !== "FRESH") process.exitCode = 3;
    return;
  }
  if (argv[0] === "pixel-check") {
    const module = await import("./png-pixel.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const target = findPositionalArg(argv, new Set(["--repo"]));
    if (!target) throw new Error("pixel-check requires <image.png>");
    const report = await module.analyzePngFile(resolve(repo, target));
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    } else {
      process.stdout.write(`ProofRun pixel-check ${report.verdict}: ${report.width}x${report.height} dominant=${(report.dominantColorRatio * 100).toFixed(1)}% stdDev=${report.luminanceStdDev}\n`);
    }
    if (report.isBlank) process.exitCode = 3;
    return;
  }
  if (argv[0] === "pixel-diff") {
    const module = await import("./png-pixel.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const positional = findPositionalArgs(argv, new Set(["--repo", "--max-diff-ratio", "--channel-tolerance"]));
    if (positional.length < 2) throw new Error("pixel-diff requires <before.png> <after.png>");
    const report = await module.diffPngFiles(resolve(repo, positional[0]), resolve(repo, positional[1]), {
      maxDiffRatio: Number(option("--max-diff-ratio", 0.01)),
      channelTolerance: Number(option("--channel-tolerance", 8)),
      ignoreAntialiasing: argv.includes("--ignore-aa")
    });
    if (argv.includes("--json")) {
      process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    } else {
      process.stdout.write(`ProofRun pixel-diff ${report.verdict}: ${report.diffPixels}/${report.totalPixels} pixels (${(report.diffRatio * 100).toFixed(2)}%)\n`);
    }
    if (report.verdict === "VISUAL_DIFF_EXCEEDED" || report.verdict === "DIMENSION_MISMATCH") process.exitCode = 3;
    return;
  }
  if (argv[0] === "journey" || argv[0] === "verify") {
    const module = await import("./journey.mjs");
    if (argv[0] === "journey") {
      const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
      const repo = resolve(option("--repo", process.cwd()));
      const specArg = findPositionalArg(argv, new Set(["--repo", "--out"])) ?? "";
      const spec = resolve(repo, specArg);
      const out = resolve(repo, option("--out", "proofrun-journey"));
      const result = await module.runJourney(spec, out, repo);
      process.stdout.write(`ProofRun journey ${result.status}: ${out}/replay.html\n`);
      return;
    }
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const evidenceArg = findPositionalArg(argv, new Set(["--repo"])) ?? "";
    const evidencePath = resolve(repo, evidenceArg);
    const parsed = JSON.parse(await readFile(evidencePath, "utf8"));
    const result = (
      parsed.kind === "proofrun-command-record" ||
      parsed.kind === "proofrun-playwright-record" ||
      parsed.kind === "proofrun-url-check"
    )
      ? await (await import("./record.mjs")).verifyRecordedEvidence(evidencePath, repo)
      : await module.verifyEvidence(evidencePath, repo);
    process.stdout.write(`ProofRun evidence ${result.status}\n`);
    if (result.status !== "FRESH") process.exitCode = 2;
    return;
  }
  if (argv[0] === "merge") {
    const module = await import("./merge.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const out = resolve(repo, option("--out", "proofrun-admin"));
    const inputs = findPositionalArgs(argv, new Set(["--repo", "--out"]));
    if (!inputs.length) throw new Error("merge requires at least one evidence.json");
    const result = await module.mergeEvidence(inputs.map((item) => resolve(repo, item)), out);
    process.stdout.write(`ProofRun merge ${result.status}: ${out}/admin.html\n`);
    return;
  }
  if (argv[0] === "diff") {
    const module = await import("./diff.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const positional = findPositionalArgs(argv, new Set(["--repo", "--out"]));
    if (positional.length < 2) throw new Error("diff requires <before-evidence.json> <after-evidence.json>");
    const repo = resolve(option("--repo", process.cwd()));
    const out = resolve(repo, option("--out", "proofrun-diff"));
    const report = await module.diffEvidence(resolve(repo, positional[0]), resolve(repo, positional[1]), out, repo);
    const { regressions, fixes, visualChanges, steps } = report.summary;
    process.stdout.write(`ProofRun diff ${report.status}: ${steps} steps · ${regressions} regression(s) · ${fixes} fix(es) · ${visualChanges} visual change(s)\n${out}/diff.html\n`);
    if (regressions > 0) process.exitCode = 3;
    return;
  }
  if (argv[0] === "gate") {
    const module = await import("./gate.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const evidenceArg = findPositionalArg(argv, new Set(["--repo", "--max-network-failures", "--max-console-events"])) ?? "";
    const report = await module.gateEvidence(resolve(repo, evidenceArg), repo, {
      requireFresh: !argv.includes("--no-fresh"),
      requireMedia: !argv.includes("--allow-missing-media"),
      maxNetworkFailures: Number(option("--max-network-failures", 0)),
      maxConsoleEvents: argv.includes("--max-console-events") ? Number(option("--max-console-events", 0)) : null
    });
    for (const item of report.checks) process.stdout.write(`  ${item.status.padEnd(5)} ${item.id} — ${item.detail}\n`);
    process.stdout.write(`ProofRun gate ${report.decision}${report.blocking.length ? `: ${report.blocking.join(", ")}` : ""}\n`);
    if (report.decision === "BLOCK") process.exitCode = 3;
    return;
  }
  if (argv[0] === "assess") {
    const module = await import("./readiness.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const repo = resolve(option("--repo", process.cwd()));
    const positional = findPositionalArg(argv, new Set(["--repo", "--out"]));
    const out = resolve(repo, option("--out", "."));
    const report = await module.assessEvidenceFile(resolve(repo, positional ?? ""), out, { repo });
    process.stdout.write(`ProofRun readiness ${report.approval}: ${report.totalSteps} steps\n${out}/readiness.json\n`);
    if (report.approval !== "APPROVABLE") process.exitCode = 3;
    return;
  }
  if (argv[0] !== "baseline") throw new Error("Unknown command. Run `proofrun --help`.");
  const baselineValueFlags = new Set(["--repo", "--out", "--config", "--format", "--include", "--exclude", "--mask", "--ignore", "--click", "--step", "--header", "--cookie", "--storage-state", "--viewports", "--color-scheme"]);
  const baselinePositional = [];
  for (let i = 1; i < argv.length; i += 1) {
    if (baselineValueFlags.has(argv[i])) {
      i += 1;
      continue;
    }
    if (argv[i].startsWith("--")) continue;
    baselinePositional.push(argv[i]);
  }
  const baselineRepo = resolve((() => { const idx = argv.indexOf("--repo"); return idx >= 0 ? argv[idx + 1] : process.cwd(); })());
  const baselineCfgLoaded = await (await import("./config.mjs")).loadProofRunConfig({
    repo: baselineRepo,
    configPath: argv.includes("--config") ? argv[argv.indexOf("--config") + 1] : null
  });
  const baselineCfg = baselineCfgLoaded.config;
  const baselineTarget = baselinePositional[0] ?? baselineCfg.beforeUrl ?? baselineCfg.url ?? "";
  if (/^https?:\/\//i.test(String(baselineTarget))) {
    const module = await import("./compare.mjs");
    const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
    const collectAll = (name) => {
      const values = [];
      for (let i = 1; i < argv.length; i += 1) {
        if (argv[i] === name && i + 1 < argv.length) {
          values.push(argv[i + 1]);
          i += 1;
        }
      }
      return values;
    };
    const repo = baselineRepo;
    const outDir = argv.includes("--out") ? resolve(repo, option("--out", "")) : join(repo, ".proofrun", "baseline");
    const mobile = argv.includes("--no-mobile") ? false : (baselineCfg.mobile ?? true);
    const viewports = argv.includes("--viewports") ? option("--viewports", null) : (baselineCfg.viewports ?? null);
    const fullPage = argv.includes("--full-page") ? true : (baselineCfg.fullPage ?? false);
    const freezeAnimations = argv.includes("--freeze-animations") ? true : (baselineCfg.freezeAnimations ?? false);
    const checkKeyboard = argv.includes("--check-keyboard") ? true : (baselineCfg.checkKeyboard ?? false);
    const cliMasks = [...collectAll("--mask"), ...collectAll("--ignore")];
    const cliClicks = collectAll("--click");
    const cliSteps = collectAll("--step");
    const maskSelectors = cliMasks.length > 0 ? cliMasks : (baselineCfg.maskSelectors ?? []);
    const clickSelectors = cliClicks.length > 0 ? cliClicks : (baselineCfg.clickSelectors ?? []);
    const flowSteps = cliSteps.length > 0 ? cliSteps : (baselineCfg.flowSteps ?? []);
    const extraHeaders = collectAll("--header");
    const cookies = collectAll("--cookie");
    const storageState = argv.includes("--storage-state") ? option("--storage-state", null) : (baselineCfg.storageState ?? null);
    const colorScheme = argv.includes("--color-scheme") ? option("--color-scheme", null) : (baselineCfg.colorScheme ?? null);
    const result = await module.captureVisualBaseline(baselineTarget, {
      repo,
      outDir,
      mobile,
      viewports,
      fullPage,
      freezeAnimations,
      checkKeyboard,
      maskSelectors,
      clickSelectors,
      flowSteps,
      extraHeaders,
      cookies,
      storageState,
      colorScheme
    });
    process.stdout.write(`ProofRun baseline saved: ${result.baselinePath} (${result.manifest.surfaces.length} surfaces via ${result.manifest.runtime.browser})\n`);
    return;
  }
  const source = resolve(baselineTarget);
  const option = (name, fallback) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : fallback; };
  const out = resolve(option("--out", "proofrun-output"));
  const format = option("--format", "both");
  const include = list(option("--include", "")); const exclude = list(option("--exclude", ""));
  if (!["json", "html", "both"].includes(format)) throw new Error("--format must be json, html, or both");
  if (!baselineTarget || !(await stat(source).catch(() => false))) throw new Error("source-dir is required and must exist");
  const allFiles = await walk(source); const files = Object.fromEntries(Object.entries(allFiles).filter(([path]) => selected(path, include, exclude)));
  const graph = { sourceRoot: ".", ...analyze(files), filters: { include, exclude } };
  await mkdir(out, { recursive: true });
  if (format === "json" || format === "both") await writeFile(join(out, "graph.json"), JSON.stringify(graph, null, 2) + "\n");
  if (format === "html" || format === "both") await writeFile(join(out, "index.html"), html(graph));
  process.stdout.write(`ProofRun baseline written to ${out} (${graph.nodes.length} nodes, ${graph.edges.length} edges, format=${format})\n`);
}

main(process.argv.slice(2)).catch((error) => { process.stderr.write(`ProofRun error: ${error.message}\n`); process.exitCode = 1; });
