<p align="center">
  <a href="README.md">English</a> &middot;
  <a href="README.ko.md">한국어</a> &middot;
  <a href="README.ja.md">日本語</a> &middot;
  <strong>简体中文</strong>
</p>

<p align="center">
  <a href="https://solve-for-x-labs.github.io/proofrun/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.png">
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/banner-light.png">
      <img alt="ProofRun — Less clutter. Zero broken launches." src="./docs/assets/banner-light.png" width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb"><img alt="Chrome Web Store" src="https://img.shields.io/badge/Chrome%20Web%20Store-免费安装-1d4ed8?style=flat-square&logo=googlechrome&logoColor=white"></a>
  <a href="https://github.com/solve-for-x-labs/proofrun/actions/workflows/test.yml"><img alt="CI" src="https://github.com/solve-for-x-labs/proofrun/actions/workflows/test.yml/badge.svg"></a>
  <a href="https://www.npmjs.com/package/@solve-for-x-labs/proofrun"><img alt="npm version" src="https://img.shields.io/npm/v/%40solve-for-x-labs%2Fproofrun?style=flat-square&color=047857"></a>
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/dependencies-0-047857?style=flat-square">
  <a href="https://github.com/marketplace/actions/proofrun-visual-diff"><img alt="GitHub Marketplace" src="https://img.shields.io/badge/GitHub%20Marketplace-Action-0f172a?style=flat-square&logo=github"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-475569?style=flat-square"></a>
</p>

<p align="center">
  <strong>去除冗余，零故障上线。</strong><br>
  100% 本地运行的确定性视觉 QA、WCAG 2.1 AA、Vibe 安全与 AI 冗余检测工具 — <code>0</code> 运行时依赖、<code>0</code> 额外浏览器下载、<code>$0</code> LLM Token 成本。
</p>

---

## 快速开始

<p align="center">
  <img src="./docs/assets/demo-loop.gif" alt="ProofRun 12秒演示：编号图钉定位页面缺陷与AI冗余，一键复制AI修复提示词并通过100/100上线检查" width="100%">
</p>

### 1. 非开发者 / 产品经理 — Chrome 插件一键检测或零安装 Web Studio
安装免费的 [**ProofRun Chrome 扩展**](https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb) 或直接打开 [**零安装 Web Studio**](https://solve-for-x-labs.github.io/proofrun/)（内置 100% 本地 HTML 专注度检测）。在任意 Lovable、v0、Bolt、localhost 或线上页面一键标记布局错位、对比度不足、密钥泄露与界面冗余，还可使用 **Pick Element** 点击任意元素，自动附带选择器、样式、React 组件名和控制台/HTTP 报错，一键复制给 AI 精准修复。

### 2. 开发者 — 一条命令完成上线前 6 大检查
```bash
# 自动检测运行中的 localhost:3000 / 5173 / 4321 / 8080，或直接传入 URL
npx @solve-for-x-labs/proofrun ship --strict-slop
npx @solve-for-x-labs/proofrun ship https://your-app.example.com --strict-slop
```

### 3. AI 编程代理 — 省 Token 的 `SKILL.md` 与一键 MCP
相比在每轮对话中加载几十个 MCP Schema，Claude Code、Cursor、OpenCode、Cline、Windsurf、GitHub Copilot 使用轻量 CLI Skill 速度更快、Token 消耗极低：

```bash
npx skills add solve-for-x-labs/proofrun                     # skills.sh 通用安装
npx @solve-for-x-labs/proofrun install --skills              # .agents/skills/proofrun/SKILL.md (OpenCode / Cline / Copilot)
npx @solve-for-x-labs/proofrun install --skills=claude       # Claude Code (.claude/skills)
npx @solve-for-x-labs/proofrun install --skills=cursor       # Cursor (.cursor/skills)
claude plugin marketplace add solve-for-x-labs/proofrun      # Claude Code 插件市场
```

<p>
  <a href="https://vscode.dev/redirect/mcp/install?name=proofrun&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40solve-for-x-labs%2Fproofrun%22%2C%22mcp%22%5D%7D"><img alt="Install in VS Code" src="https://img.shields.io/badge/VS%20Code-Install%20MCP-007ACC?style=flat-square&logo=visualstudiocode&logoColor=white"></a>
  <a href="https://cursor.com/en/install-mcp?name=proofrun&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBzb2x2ZS1mb3IteC1sYWJzL3Byb29mcnVuIiwibWNwIl19"><img alt="Add to Cursor" src="https://img.shields.io/badge/Cursor-Add%20MCP-0f172a?style=flat-square"></a>
</p>

---

## 与主流工具对比

基于 Node 22+ 本地实测（`0` 依赖、`~600KB` npm 包、纯 Node YIQ 像素对比 移动端 `45ms` / 桌面端 `137ms`）：

| 能力维度 | ProofRun | Playwright VRT | Percy / Chromatic | Marker.io / Jam | 付费安全扫描 SaaS |
| --- | --- | --- | --- | --- | --- |
| **价格** | **$0 (MIT)** | $0 | $149–$199/月 | $39–$149/月 | $24–$49/月 |
| **安装与依赖** | **0 依赖 · ~600KB** | 浏览器 ~400MB | SDK + 云端 | 插件 + 云端 | 云端扫描 |
| **视觉对比 & 移动端** | **支持 (45ms YIQ)** | 支持（需手动维护基线） | 支持 | 手动录制 | 有限 |
| **WCAG 2.1 AA (EAA/ADA)** | **支持 + SHA-256 凭证** | 需另装 `axe` | 部分 | 不支持 | 有限 |
| **Vibe 安全 (RLS/密钥)** | **支持 (100% 本地)** | 不支持 | 不支持 | 不支持 | 支持（云端扫描） |
| **客观 UI 冗余检测** | **支持 (5 项规则)** | 不支持 | 不支持 | 不支持 | 不支持 |
| **页面选点修复 (Pick & Fix)** | **支持 (Chrome 扩展)** | 不支持 | 不支持 | 支持（云端） | 不支持 |
| **100% 本地 / GDPR 合规** | **支持（零上传）** | 支持 | 不支持 | 不支持 | 不支持 |

---

## Chrome 扩展与 GitHub Actions CI

<p align="center">
  <img src="./docs/assets/extension-sidepanel-pins.png" alt="ProofRun v4.1 Chrome 扩展侧边栏：编号图钉、Focus 标签页与 Pick & Fix Element" width="100%">
</p>

<p align="center">
  <img src="./docs/assets/pr-comment-preview.png" alt="ProofRun GitHub Pull Request 自动门禁评论预览" width="100%">
</p>

```yaml
- uses: solve-for-x-labs/proofrun@v4
  with:
    mode: ship
    after-url: http://127.0.0.1:3000
    min-score: "90"
    strict-slop: "true"
    post-comment: "true"
```

- **100% 本地隐私保护**：直接通过 CDP 连接本机已安装的 Chrome/Brave/Edge/Arc，零截图、HTML、Cookie 或遥测上传（[隐私政策](https://solve-for-x-labs.github.io/proofrun/privacy.html)）。
- **文档导航**：[English README](README.md) · [Non-Dev Guide](docs/NON-DEV-GUIDE.md) · [`AGENTS.md`](AGENTS.md) · [`llms.txt`](llms.txt) · [MIT License](LICENSE)
