<p align="center">
  <a href="README.md">English</a> &middot;
  <a href="README.ko.md">한국어</a> &middot;
  <strong>日本語</strong> &middot;
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://solve-for-x-labs.github.io/proofrun/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.png">
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/banner-light.png">
      <img alt="ProofRun — 感覚ではなく、証拠でリリースを。AIに目隠しでデプロイさせない。" src="./docs/assets/banner-light.png" width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb"><img alt="Chrome Web Store" src="https://img.shields.io/badge/Chrome%20Web%20Store-無料インストール-1d4ed8?style=flat-square&logo=googlechrome&logoColor=white"></a>
  <a href="https://github.com/solve-for-x-labs/proofrun/actions/workflows/test.yml"><img alt="CI" src="https://github.com/solve-for-x-labs/proofrun/actions/workflows/test.yml/badge.svg"></a>
  <a href="https://www.npmjs.com/package/@solve-for-x-labs/proofrun"><img alt="npm version" src="https://img.shields.io/npm/v/%40solve-for-x-labs%2Fproofrun?style=flat-square&color=047857"></a>
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/dependencies-0-047857?style=flat-square">
  <a href="https://github.com/marketplace/actions/proofrun-visual-diff"><img alt="GitHub Marketplace" src="https://img.shields.io/badge/GitHub%20Marketplace-Action-0f172a?style=flat-square&logo=github"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-475569?style=flat-square"></a>
</p>

<p align="center">
  <strong>感覚ではなく、証拠でリリースを。</strong> &mdash; <em>AIに目隠しでデプロイさせない。</em><br>
  実ブラウザChromeで6大基準（レイアウト・WCAG 2.1 AA・RLSセキュリティ・UIノイズ）を合格するまでAIの盲目プッシュ・デプロイを阻止する100%ローカル品質ゲート &mdash; 依存関係 <code>0</code>、ブラウザ追加インストール <code>0</code>、LLMコスト <code>$0</code>。
</p>

---

## クイックスタート

<p align="center">
  <img src="./docs/assets/demo-loop.gif" alt="ProofRun 12秒デモ: 実Chrome検証に失敗したgit pushをブロックし、1クリックAI修正プロンプトで100/100リリース" width="100%">
</p>

### 1. エンジニア・コーディングエージェント — 1コマンドでブラウザ真実ゲートを装備
```bash
# Claude Code Stop + PreToolUse フック、SKILL.md、Git pre-push ゲートを1コマンドで設定
npx @solve-for-x-labs/proofrun guard --git-hook

# 起動中の localhost:3000 / 5173 / 4321 / 8080 を自動検出し6大リリース検査を実行
npx @solve-for-x-labs/proofrun ship --strict-slop
```
現在のGit差分に紐づく実Chrome合格証拠が揃うまで、`git push`・`gh pr create`・`vercel --prod`・`wrangler deploy`・`netlify deploy`・`fly deploy` を自動でブロックします。

### 2. 非エンジニア・デザイナー — Chrome拡張機能 1クリック / Web Studio
無料の [**ProofRun Chrome拡張機能**](https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb) または [**インストール不要のWeb Studio**](https://solve-for-x-labs.github.io/proofrun/) を開くだけ。Lovable・v0・Bolt・localhostの画面上でレイアウト崩れ・コントラスト不足・シークレット漏洩・UIノイズを番号ピンで可視化し、**Pick Element** で任意の要素をクリックしてコンソール/HTTPエラー付きのAI修正プロンプトを1クリックでコピーできます。

### 3. エージェントスキル & 1クリックMCP
```bash
npx skills add solve-for-x-labs/proofrun                     # skills.sh 共通インストール
npx @solve-for-x-labs/proofrun install --skills              # .agents/skills/proofrun/SKILL.md (OpenCode / Cline / Copilot)
npx @solve-for-x-labs/proofrun install --skills=claude       # Claude Code (.claude/skills)
npx @solve-for-x-labs/proofrun install --skills=cursor       # Cursor (.cursor/skills)
claude plugin marketplace add solve-for-x-labs/proofrun      # Claude Code プラグインマーケットプレイス
```

<p>
  <a href="https://vscode.dev/redirect/mcp/install?name=proofrun&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40solve-for-x-labs%2Fproofrun%22%2C%22mcp%22%5D%7D"><img alt="Install in VS Code" src="https://img.shields.io/badge/VS%20Code-Install%20MCP-007ACC?style=flat-square&logo=visualstudiocode&logoColor=white"></a>
  <a href="https://cursor.com/en/install-mcp?name=proofrun&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBzb2x2ZS1mb3IteC1sYWJzL3Byb29mcnVuIiwibWNwIl19"><img alt="Add to Cursor" src="https://img.shields.io/badge/Cursor-Add%20MCP-0f172a?style=flat-square"></a>
</p>

---

## 再現可能なベンチマーク (`node scripts/bench-templates.mjs`)

実Chrome 5シナリオで **5/5 検知精度（正常ページ誤検知 0%）**・**中央値 `2.25s`**・**純Node YIQ差分 モバイル `50.8ms` / デスクトップ `135.2ms`**・**依存 `0` (`~611KB`)** を達成 ([ベンチマーク詳細](docs/BENCHMARKS.md))。

| 項目 | ProofRun | Playwright VRT | Percy / Chromatic | Marker.io / Jam | 有料バイブセキュリティSaaS |
| --- | --- | --- | --- | --- | --- |
| **料金** | **$0 (MIT)** | $0 | 月額 $149–$199 | 月額 $39–$149 | 月額 $24–$49 |
| **依存・サイズ** | **0 deps · ~611KB** | ブラウザ ~400MB | SDK + クラウド | 拡張 + クラウド | クラウドスキャン |
| **Git連動AIプッシュガード** | **対応 (`proofrun guard`)** | 非対応 | 非対応 | 非対応 | 非対応 |
| **ビジュアル差分** | **対応 (50ms YIQ)** | 対応 (手動ベースライン) | 対応 | 手動キャプチャ | 限定的 |
| **WCAG 2.1 AA (EAA/ADA)** | **対応 + SHA-256レシート** | 別途 `axe` | 一部 | 非対応 | 限定的 |
| **セキュリティ (RLS/キー)** | **対応 (100%ローカル)** | 非対応 | 非対応 | 非対応 | 対応 (外部送信) |
| **客観的UIノイズ検知** | **対応 (5ルール)** | 非対応 | 非対応 | 非対応 | 非対応 |
| **要素指定 (Pick & Fix)** | **対応 (Chrome拡張)** | 非対応 | 非対応 | 対応 (クラウド) | 非対応 |
| **100%ローカル / GDPR** | **対応 (外部送信 0)** | 対応 | 非対応 | 非対応 | 非対応 |

---

## Chrome拡張機能 & GitHub Actions CI

<p align="center">
  <img src="./docs/assets/extension-sidepanel-pins.png" alt="ProofRun Chrome拡張機能: 番号ピン・Focusタブ・Pick & Fix Element" width="100%">
</p>

<p align="center">
  <img src="./docs/assets/pr-comment-preview.png" alt="ProofRun GitHub Pull Request 自動コメントプレビュー" width="100%">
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

- **100%ローカル＆プライバシー保護**: 既存のChrome/Brave/Edge/ArcにCDPで直接接続。スクリーンショット・HTML・Cookie・テレメトリを外部送信しません ([プライバシーポリシー](https://solve-for-x-labs.github.io/proofrun/privacy.html))。
- **ドキュメント**: [English README](README.md) · [Benchmarks](docs/BENCHMARKS.md) · [Non-Dev Guide](docs/NON-DEV-GUIDE.md) · [`AGENTS.md`](AGENTS.md) · [`llms.txt`](llms.txt) · [MIT License](LICENSE)
