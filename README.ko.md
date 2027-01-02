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
      <img alt="ProofRun — 감이 아니라 증거로 배포하세요. AI가 눈 감고 배포하게 두지 마세요." src="./docs/assets/banner-light.png" width="100%">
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
  <strong>감이 아니라 증거로 배포하세요.</strong> &mdash; <em>AI가 눈 감고 배포하게 두지 마세요.</em><br>
  실제 Chrome에서 6대 출시 기준(레이아웃·WCAG 2.1 AA·RLS 보안·UI 군더더기)을 통과하기 전까지 눈 감은 AI 푸시·배포를 막는 100% 로컬 브라우저 진실 게이트 &mdash; 의존성 <code>0</code>, 브라우저 설치 <code>0</code>, LLM 토큰 <code>$0</code>.
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb"><strong>Chrome 확장 설치</strong></a> &middot;
  <a href="https://solve-for-x-labs.github.io/proofrun/">0-설치 웹 스튜디오</a> &middot;
  <a href="docs/BENCHMARKS.md">실측 벤치마크</a> &middot;
  <a href="https://github.com/marketplace/actions/proofrun-visual-diff">GitHub Action</a> &middot;
  <a href="docs/NON-DEV-GUIDE.md">비개발자 가이드</a> &middot;
  <a href="https://github.com/solve-for-x-labs/proofrun/discussions">Discussions</a>
</p>

---

## 왜 ProofRun인가?

Claude Code·Cursor·Lovable·v0·Bolt 같은 AI 코딩 에이전트는 30초 만에 화면을 만들어내고 자신 있게 *"완료했습니다!"*라고 답합니다. 정작 브라우저를 열어보면 결제 버튼이 쿠키 배너에 가려져 있거나, 가격에 `$NaN`이 찍히고, Supabase RLS가 뚫려 있거나, 모바일 화면이 `+130px` 넘쳐 있는 경우가 흔합니다.

**ProofRun은 AI 시대의 브라우저 진실 게이트(Browser Truth Gate)입니다.** 명령어 한 줄로 현재 Git 변경분과 실제 Chrome 통과 증거를 암호화 지문으로 묶어, AI가 검증 없이 *"완료"*를 선언하거나 `git push`·`vercel --prod`를 실행하지 못하게 막습니다.

<p align="center">
  <img src="./docs/assets/demo-loop.gif" alt="ProofRun 12초 데모: 실제 Chrome 결함 감지 시 git push 차단, 1클릭 AI 수정 요청 복사 후 100/100 통과 및 푸시 잠금 해제" width="100%">
</p>

---

## 빠른 시작

### 1. 개발자 · AI 코딩 에이전트 — 1줄 브라우저 진실 게이트 무장
```bash
# Claude Code Stop + PreToolUse 가드 훅, SKILL.md, 선택적 Git pre-push 훅을 1줄로 설치
npx @solve-for-x-labs/proofrun guard --git-hook

# 실행 중인 localhost:3000 / 5173 / 4321 / 8080 자동 감지 후 6대 출시 점검 실행
npx @solve-for-x-labs/proofrun ship --strict-slop --lang ko
```
코드가 변경되면 현재 Git 작업 트리와 일치하는 최신 통과 `.proofrun/ship/ship.json`(또는 `.proofrun/evidence.json`)이 확보될 때까지 `git push`, `gh pr create`, `npm publish`, `vercel --prod`, `wrangler deploy`, `netlify deploy`, `fly deploy`를 자동으로 차단합니다.

### 2. 비개발자 — 크롬 확장 1-클릭 또는 0-설치 웹 스튜디오
무료 [**ProofRun Chrome 확장**](https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb)을 설치하거나 [**0-설치 웹 스튜디오**](https://solve-for-x-labs.github.io/proofrun/)를 여세요(브라우저 로컬 즉시 HTML 집중도 점검 포함). Lovable·v0·Bolt·localhost 탭에서 아이콘을 누르면 깨진 화면·명암비·유출 키·AI 군더더기에 번호 핀을 꽂아주고, **요소 집기(Pick Element)**로 화면의 아무 요소를 클릭해 콘솔/HTTP 에러가 포함된 정밀 AI 수정 프롬프트를 1-클릭 복사합니다.

### 3. 에이전트 스킬 · 플러그인 마켓플레이스 · 1-클릭 MCP
```bash
npx skills add solve-for-x-labs/proofrun                     # skills.sh 공통 설치
npx @solve-for-x-labs/proofrun install --skills              # .agents/skills/proofrun/SKILL.md (OpenCode·Cline·Copilot)
npx @solve-for-x-labs/proofrun install --skills=claude       # Claude Code (.claude/skills)
npx @solve-for-x-labs/proofrun install --skills=cursor       # Cursor (.cursor/skills)
claude plugin marketplace add solve-for-x-labs/proofrun      # Claude Code 플러그인 마켓플레이스
```

<p>
  <a href="https://vscode.dev/redirect/mcp/install?name=proofrun&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40solve-for-x-labs%2Fproofrun%22%2C%22mcp%22%5D%7D"><img alt="VS Code MCP 설치" src="https://img.shields.io/badge/VS%20Code-Install%20MCP-007ACC?style=flat-square&logo=visualstudiocode&logoColor=white"></a>
  <a href="https://cursor.com/en/install-mcp?name=proofrun&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBzb2x2ZS1mb3IteC1sYWJzL3Byb29mcnVuIiwibWNwIl19"><img alt="Cursor MCP 추가" src="https://img.shields.io/badge/Cursor-Add%20MCP-0f172a?style=flat-square"></a>
</p>

---

## 재현 가능한 실측 벤치마크 (로컬 15초 재현)

마케팅 수치 대신 내 컴퓨터에서 `node scripts/bench-templates.mjs`와 `node scripts/bench-pixel.mjs`로 모든 수치를 직접 재현할 수 있습니다 ([벤치마크 전문](docs/BENCHMARKS.md)):

| 실제 Chrome 시나리오 (`--strict-slop`) | 판정 | 점수 | 집중도 | 결함 | 소요 |
| --- | --- | --- | --- | --- | --- |
| **1. 바이브 SaaS 결제** (`$NaN`, 가려진 결제 버튼, `sb_secret_` 유출) | **DO_NOT_SHIP** | `0/100` | `96/100` | `11` | `2.32s` |
| **2. AI 생성 랜딩** (`Lorem ipsum`, `{{var}}`, 8개 배지 과밀, 중복 카드) | **DO_NOT_SHIP** | `32/100` | `72/100` | `11` | `2.16s` |
| **3. 모바일 가격표 깨짐** (`+130px` 넘침, `16×16` 터치 영역, 깨진 이미지) | **DO_NOT_SHIP** | `36/100` | `100/100` | `8` | `2.25s` |
| **4. 스테이징 검색 차단 함정** (`Disallow: /`, `noindex`, 죽은 링크) | **DO_NOT_SHIP** | `46/100` | `100/100` | `8` | `2.58s` |
| **5. 정상 프로덕션 대조군** (오탐 0% 검증) | **SHIP_READY** | `100/100` | `100/100` | `0` | `2.23s` |

- **5 / 5 탐지 정확도 (오탐 0%)** · **전체 6대 기둥 실측 중앙값 `2.25초`** · **순수 Node YIQ 픽셀 diff 모바일 `50.8ms` / 데스크톱 `135.2ms`** · **의존성 `0` (`~611KB`)** · **LLM 비용 `$0`**.

---

## 주요 도구 정면 비교

| 비교 항목 | ProofRun | Playwright VRT | Percy / Chromatic | Marker.io / Jam | 바이브 보안 SaaS |
| --- | --- | --- | --- | --- | --- |
| **가격** | **$0 (MIT)** | $0 | 월 $149–$199 | 월 $39–$149 | 월 $24–$49 |
| **설치 · 의존성** | **0 deps · ~611KB** | 브라우저 ~400MB | SDK + 클라우드 | 위젯 · 클라우드 | 클라우드 스캐너 |
| **Git 연동 AI 푸시 가드** | **지원 (`proofrun guard`)** | 미지원 | 미지원 | 미지원 | 미지원 |
| **시각 Diff · 모바일** | **지원 (50ms YIQ)** | 지원 (수동 기준) | 지원 | 수동 캡처 | 제한적 |
| **WCAG 2.1 AA (EU EAA/ADA)** | **지원 + SHA-256 영수증** | 별도 `axe` 설치 | 일부 지원 | 미지원 | 제한적 |
| **바이브 보안 (RLS · 키)** | **지원 (100% 로컬)** | 미지원 | 미지원 | 미지원 | 지원 (외부 스캔) |
| **객관적 AI 군더더기(Focus)** | **지원 (5종 규칙)** | 미지원 | 미지원 | 미지원 | 미지원 |
| **비개발자 핀 · 요소 집기** | **지원 (Chrome 확장)** | 미지원 | 미지원 | 지원 (클라우드) | 미지원 |
| **100% 로컬 · GDPR 안전** | **지원 (외부 전송 0)** | 지원 | 미지원 | 미지원 | 미지원 |

---

## 6대 출시 최종 게이트 (100% 결정론적 · `$0` LLM 비용)

| 영역 | 로컬에서 `$0`로 잡아내는 항목 |
| --- | --- |
| **1. 시각 · 모바일 레이아웃** | 빈 화면, 모바일 가로 넘침, 가려진 결제/CTA 버튼, 텍스트 잘림, 깨진 이미지, `$NaN` / `undefined` 노출 |
| **2. 접근성 · 속도** | WCAG 2.1 AA 명암비(EU EAA·ADA 대응), 작은 터치 영역, 키보드 Tab 트랩, `<main>` 랜드마크, LCP / TTFB / CLS |
| **3. 보안 · 키 보호** | Stripe·GitHub·AWS·Supabase `service_role`·`sb_secret_` 키 유출, 공개 Supabase RLS 테이블(`--probe-security`), `/.env`, `/.git/HEAD`, 보안 헤더·쿠키 |
| **4. 링크 · 검색 노출** | 깨진 내부/외부 링크·이미지, 실수로 남은 `robots.txt Disallow: /`, `llms.txt` 점검(GitHub Pages 서브패스 지원) |
| **5. 공유 카드 · 메타** | X · Slack · LinkedIn · 카카오톡 Open Graph 미리보기 + `<meta>` 수정 코드 자동 생성 |
| **6. 화면 집중도 · 군더더기** | `Lorem ipsum`·`Acme`·`TODO:` 더미 문구, 미렌더링 `**마크다운**`·`{{변수}}`, 버튼/제목 소괄호 군더더기, 첫 화면 배지 과밀(`7개+`), 복붙 중복 카드(`3개+`) |

---

## Chrome 확장 & GitHub Actions CI

<p align="center">
  <img src="./docs/assets/extension-sidepanel-pins.png" alt="ProofRun Chrome 확장 사이드패널: 번호 핀, Focus 탭, Pick & Fix Element 카드" width="100%">
</p>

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
| `proofrun guard [--git-hook]` | Git 연동 브라우저 진실 게이트 무장(Claude Code `Stop`/`PreToolUse` 훅, `SKILL.md`, 선택적 `pre-push` 훅) |
| `proofrun ship [<url>] [--strict-slop]` | 6대 기둥 출시 최종 게이트(로컬 개발서버 자동 감지), HTML 리포트, SHA-256 영수증, AI 수정 프롬프트 |
| `proofrun install --skills` | Claude Code·Cursor·OpenCode·Cline·Windsurf·Copilot용 경량 `SKILL.md` 설치 |
| `proofrun ui` | 로컬 시각 스튜디오 실행(슬라이더 비교, 사이트 감사, 플로우 리플레이, 포트폴리오) |
| `proofrun audit <url> --watch` | 파일 저장마다 `.proofrun/fix-prompt.txt`를 자동 갱신하는 실시간 QA 루프 |
| `proofrun compare <before> <after>` | YIQ 픽셀 diff(`50ms`/`135ms`) + 변경 영역 박스 + 히트맵 |
| `proofrun record -- npm test` | 실제 테스트 종료 코드와 Git diff 해시를 `.proofrun/evidence.json`에 봉인 |
| `proofrun doctor` | Chrome CDP, Node 22+, `proofrun.config.json` 상태 점검 |

---

## 문서 및 프라이버시

- **100% 로컬 · GDPR 안전**: PC에 설치된 Chrome/Brave/Edge/Arc에 CDP로 직접 연결하며, 스크린샷·HTML·쿠키·네트워크·텔레메트리를 외부 서버로 일절 전송하지 않습니다 ([개인정보 처리방침](https://solve-for-x-labs.github.io/proofrun/privacy.html)).
- **가이드**: [실측 벤치마크](docs/BENCHMARKS.md) · [비개발자 가이드](docs/NON-DEV-GUIDE.md) · [에이전시 QA 플레이북](docs/AGENCY-QA-PLAYBOOK.md) · [엔지니어링 가이드 (`AGENTS.md`)](AGENTS.md) · [`llms.txt`](llms.txt) · [변경 이력](CHANGELOG.md)
- **라이선스**: [MIT](LICENSE)
