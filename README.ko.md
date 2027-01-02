<p align="center">
  <a href="README.md">English</a> &middot;
  <strong>한국어</strong> &middot;
  <a href="README.ja.md">日本語</a> &middot;
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://solve-for-x-labs.github.io/proofrun/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/banner-dark.png">
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/banner-light.png">
      <img alt="ProofRun — 군더더기는 덜어내고, 깨짐 없이 배포하세요." src="./docs/assets/banner-light.png" width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb"><img alt="Chrome Web Store" src="https://img.shields.io/badge/Chrome%20Web%20Store-무료%20설치-1d4ed8?style=flat-square&logo=googlechrome&logoColor=white"></a>
  <a href="https://github.com/solve-for-x-labs/proofrun/actions/workflows/test.yml"><img alt="CI" src="https://github.com/solve-for-x-labs/proofrun/actions/workflows/test.yml/badge.svg"></a>
  <a href="https://www.npmjs.com/package/@solve-for-x-labs/proofrun"><img alt="npm version" src="https://img.shields.io/npm/v/%40solve-for-x-labs%2Fproofrun?style=flat-square&color=047857"></a>
  <img alt="Zero Dependencies" src="https://img.shields.io/badge/dependencies-0-047857?style=flat-square">
  <a href="https://github.com/marketplace/actions/proofrun-visual-diff"><img alt="GitHub Marketplace" src="https://img.shields.io/badge/GitHub%20Marketplace-Action-0f172a?style=flat-square&logo=github"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-475569?style=flat-square"></a>
</p>

<p align="center">
  <strong>군더더기는 덜어내고, 깨짐 없이 배포하세요.</strong><br>
  내 라이브 페이지에서 깨진 레이아웃·WCAG 2.1 AA·바이브 보안·AI UI 군더더기를 100% 로컬로 잡아내는 결정론적 QA 게이트 — 런타임 의존성 <code>0</code>, 브라우저 별도 설치 <code>0</code>, LLM 토큰 <code>$0</code>.
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb"><strong>Chrome 확장 설치</strong></a> &middot;
  <a href="https://solve-for-x-labs.github.io/proofrun/">0-설치 웹 스튜디오</a> &middot;
  <a href="https://github.com/marketplace/actions/proofrun-visual-diff">GitHub Action</a> &middot;
  <a href="docs/NON-DEV-GUIDE.md">비개발자 가이드</a> &middot;
  <a href="https://github.com/solve-for-x-labs/proofrun/discussions">Discussions</a>
</p>

---

## 빠른 시작

<p align="center">
  <img src="./docs/assets/demo-loop.gif" alt="ProofRun 12초 데모: 깨진 레이아웃과 AI 군더더기를 번호 핀으로 잡고 1클릭 AI 수정 요청으로 100/100 출시 통과" width="100%">
</p>

### 1. 비개발자 — 크롬 확장 1-클릭 또는 0-설치 웹 스튜디오
무료 [**ProofRun Chrome 확장**](https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb)을 설치하거나 [**0-설치 웹 스튜디오**](https://solve-for-x-labs.github.io/proofrun/)를 여세요(브라우저 로컬 즉시 HTML 집중도 점검 포함). Lovable·v0·Bolt·localhost 탭에서 아이콘을 누르면 깨진 화면·명암비·유출 키·AI 군더더기에 번호 핀을 꽂아주고, **요소 집기(Pick Element)**로 화면의 아무 요소를 클릭해 콘솔/HTTP 에러가 포함된 정밀 AI 수정 프롬프트를 1-클릭 복사합니다.

### 2. 개발자 — 1줄 출시 전 최종 점검
```bash
# 실행 중인 localhost:3000 / 5173 / 4321 / 8080 자동 감지, 또는 URL 직접 지정
npx @solve-for-x-labs/proofrun ship --strict-slop --lang ko
npx @solve-for-x-labs/proofrun ship https://your-app.example.com --strict-slop --lang ko
```
6대 기둥을 모두 통과하면 `SHIP_READY`(종료 코드 `0`), 결함이 있으면 `DO_NOT_SHIP`(종료 코드 `3`)과 함께 HTML 리포트·SHA-256 승인 영수증·SARIF 2.1.0·AI 수정 프롬프트를 생성합니다.

### 3. 코딩 에이전트 — 토큰 절약형 `SKILL.md` · 마켓플레이스 · 1-클릭 MCP
Claude Code, Cursor, OpenCode, Cline, Windsurf, GitHub Copilot은 수십 개 MCP 스키마를 매 턴 적재하는 것보다 경량 CLI 스킬을 훨씬 빠르고 저렴하게 활용합니다:

```bash
npx skills add solve-for-x-labs/proofrun                     # skills.sh 공통 설치
npx @solve-for-x-labs/proofrun install --skills              # .agents/skills/proofrun/SKILL.md (OpenCode·Cline·Copilot)
npx @solve-for-x-labs/proofrun install --skills=claude       # Claude Code (.claude/skills)
npx @solve-for-x-labs/proofrun install --skills=cursor       # Cursor (.cursor/skills)
claude plugin marketplace add solve-for-x-labs/proofrun      # Claude Code 플러그인 마켓플레이스
```

MCP가 필요하시면 [공식 MCP 레지스트리](https://registry.modelcontextprotocol.io/v0/servers?search=solve-for-x-labs)의 23개 로컬 도구를 1-클릭으로 연결하세요:

<p>
  <a href="https://vscode.dev/redirect/mcp/install?name=proofrun&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40solve-for-x-labs%2Fproofrun%22%2C%22mcp%22%5D%7D"><img alt="VS Code MCP 설치" src="https://img.shields.io/badge/VS%20Code-Install%20MCP-007ACC?style=flat-square&logo=visualstudiocode&logoColor=white"></a>
  <a href="https://cursor.com/en/install-mcp?name=proofrun&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBzb2x2ZS1mb3IteC1sYWJzL3Byb29mcnVuIiwibWNwIl19"><img alt="Cursor MCP 추가" src="https://img.shields.io/badge/Cursor-Add%20MCP-0f172a?style=flat-square"></a>
</p>

---

## 주요 도구 정면 비교

Node 22+ 로컬 실측 기준(런타임 의존성 `0`개, npm 패키지 `~600KB`, 순수 Node YIQ 픽셀 diff 모바일 `45ms` · 데스크톱 `137ms`):

| 비교 항목 | ProofRun | Playwright VRT | Percy / Chromatic | Marker.io / Jam | 바이브 보안 SaaS |
| --- | --- | --- | --- | --- | --- |
| **가격** | **$0 (MIT)** | $0 | 월 $149–$199 | 월 $39–$149 | 월 $24–$49 |
| **설치 · 의존성** | **0 deps · ~600KB** | 브라우저 ~400MB | SDK + 클라우드 | 위젯 · 클라우드 | 클라우드 스캐너 |
| **시각 Diff · 모바일** | **지원 (45ms YIQ)** | 지원 (수동 기준) | 지원 | 수동 캡처 | 제한적 |
| **WCAG 2.1 AA (EU EAA/ADA)** | **지원 + 승인 영수증** | 별도 `axe` 설치 | 일부 지원 | 미지원 | 제한적 |
| **바이브 보안 (RLS · 키)** | **지원 (100% 로컬)** | 미지원 | 미지원 | 미지원 | 지원 (외부 스캔) |
| **객관적 AI 군더더기(Focus)** | **지원 (5종 규칙)** | 미지원 | 미지원 | 미지원 | 미지원 |
| **비개발자 핀 · 요소 집기** | **지원 (Chrome 확장)** | 미지원 | 미지원 | 지원 (클라우드) | 미지원 |
| **100% 로컬 · GDPR 안전** | **지원 (외부 전송 0)** | 지원 | 미지원 | 미지원 | 미지원 |

---

## 6대 출시 최종 게이트 (100% 결정론적 · `$0` LLM 비용)

주관적 취향 평가가 아니라 **실제 출시 사고와 명백한 UI 군더더기**만 100% 결정론적으로 감지합니다:

| 영역 | 로컬에서 `$0`로 잡아내는 항목 |
| --- | --- |
| **1. 시각 · 모바일 레이아웃** | 빈 화면, 모바일 가로 넘침, 가려진 결제/CTA 버튼, 텍스트 잘림, 깨진 이미지, `$NaN` / `undefined` 노출 |
| **2. 접근성 · 속도** | WCAG 2.1 AA 명암비(EU EAA·ADA 대응), 작은 터치 영역, 키보드 Tab 트랩, `<main>` 랜드마크, LCP / TTFB / CLS |
| **3. 보안 · 키 보호** | Stripe·GitHub·AWS·Supabase `service_role`·`sb_secret_` 키 유출, 공개 Supabase RLS 테이블(`--probe-security`), `/.env`, `/.git/HEAD`, 보안 헤더·쿠키 |
| **4. 링크 · 검색 노출** | 깨진 내부/외부 링크·이미지, 실수로 남은 `robots.txt Disallow: /`, `llms.txt` 점검(GitHub Pages 서브패스 지원) |
| **5. 공유 카드 · 메타** | X · Slack · LinkedIn · 카카오톡 Open Graph 미리보기 + `<meta>` 수정 코드 자동 생성 |
| **6. 화면 집중도 · 군더더기** | `Lorem ipsum`·`Acme`·`TODO:` 더미 문구, 미렌더링 `**마크다운**`·`{{변수}}`, 버튼/제목 소괄호 군더더기, 첫 화면 배지 과밀(`7개+`), 복붙 중복 카드(`3개+`) |

---

## Chrome 확장: 자동 번호 핀 + 요소 집기 (Pick & Fix Element)

**요소 집기(Pick Element)**로 화면의 아무 요소를 클릭하면 CSS 셀렉터, 크기, 계산된 스타일, React 컴포넌트명, 최근 콘솔/HTTP 에러까지 자동으로 묶어 Lovable·v0·Cursor·Claude Code용 정밀 수정 프롬프트를 복사합니다.

<p align="center">
  <img src="./docs/assets/extension-sidepanel-pins.png" alt="ProofRun v4.1 Chrome 확장 사이드패널: 번호 핀, Focus 탭, Pick & Fix Element 카드" width="100%">
</p>

로컬 시각 스튜디오 실행:
```bash
npx @solve-for-x-labs/proofrun ui
```

---

## GitHub Actions CI (Playwright 설치 `0`)

[GitHub Marketplace Action](https://github.com/marketplace/actions/proofrun-visual-diff)을 추가하면 PR마다 6대 기둥 통과 여부와 SHA-256 영수증이 담긴 리포트 댓글이 자동 갱신됩니다:

<p align="center">
  <img src="./docs/assets/pr-comment-preview.png" alt="ProofRun GitHub Pull Request 고정 댓글 프리뷰: 6대 기둥 SHIP READY 100/100 Grade A" width="100%">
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

스타터 템플릿: [Next.js](examples/starters/nextjs-app-router/) · [Lovable / Vite](examples/starters/lovable-vite/) · [Vercel Preview](examples/starters/vercel-preview/).

---

## 자주 쓰는 명령어

| 명령어 | 설명 |
| --- | --- |
| `proofrun ship [<url>] [--strict-slop]` | 6대 기둥 출시 최종 게이트(로컬 개발서버 자동 감지), HTML 리포트, SHA-256 영수증, AI 수정 프롬프트 |
| `proofrun install --skills` | Claude Code·Cursor·OpenCode·Cline·Windsurf·Copilot용 경량 `SKILL.md` 설치 |
| `proofrun ui` | 로컬 시각 스튜디오 실행(슬라이더 비교, 사이트 감사, 플로우 리플레이, 포트폴리오) |
| `proofrun audit <url> --watch` | 파일 저장마다 `.proofrun/fix-prompt.txt`를 자동 갱신하는 실시간 QA 루프 |
| `proofrun compare <before> <after>` | YIQ 픽셀 diff(`45ms`/`137ms`) + 변경 영역 박스 + 히트맵 |
| `proofrun record -- npm test` | 실제 테스트 종료 코드와 Git diff 해시를 `.proofrun/evidence.json`에 봉인 |
| `proofrun doctor` | Chrome CDP, Node 22+, `proofrun.config.json` 상태 점검 |

---

## 문서 및 프라이버시

- **100% 로컬 · GDPR 안전**: PC에 설치된 Chrome/Brave/Edge/Arc에 CDP로 직접 연결하며, 스크린샷·HTML·쿠키·네트워크·텔레메트리를 외부 서버로 일절 전송하지 않습니다 ([개인정보 처리방침](https://solve-for-x-labs.github.io/proofrun/privacy.html)).
- **가이드**: [비개발자 가이드](docs/NON-DEV-GUIDE.md) · [에이전시 QA 플레이북](docs/AGENCY-QA-PLAYBOOK.md) · [엔지니어링 가이드 (`AGENTS.md`)](AGENTS.md) · [`llms.txt`](llms.txt) · [변경 이력](CHANGELOG.md)
- **라이선스**: [MIT](LICENSE)
