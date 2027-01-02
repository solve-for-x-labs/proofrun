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
  <a href="https://www.npmjs.com/package/@solve-for-x-labs/proofrun"><img alt="npm downloads" src="https://img.shields.io/npm/dm/%40solve-for-x-labs%2Fproofrun?style=flat-square&color=0f172a"></a>
  <a href="https://github.com/marketplace/actions/proofrun-visual-diff"><img alt="GitHub Marketplace" src="https://img.shields.io/badge/GitHub%20Marketplace-Action-0f172a?style=flat-square&logo=github"></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-475569?style=flat-square"></a>
</p>

<p align="center">
  <strong>군더더기는 덜어내고, 깨짐 없이 배포하세요.</strong><br>
  내 브라우저에서 깨진 화면·보안 위험·AI 군더더기만 짚어주고 수정 요청을 1클릭으로 복사합니다 — 설치 0, 의존성 0, LLM 비용 <code>$0</code>.
</p>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb"><strong>Chrome 확장 설치</strong></a> &middot;
  <a href="https://solve-for-x-labs.github.io/proofrun/">웹 스튜디오 바로 열기</a> &middot;
  <a href="https://github.com/marketplace/actions/proofrun-visual-diff">GitHub Action</a> &middot;
  <a href="docs/NON-DEV-GUIDE.md">비개발자 가이드</a> &middot;
  <a href="README.md">English</a>
</p>

---

## 빠른 시작

<p align="center">
  <img src="./docs/assets/demo-loop.gif" alt="ProofRun v4 12초 데모: 깨진 화면과 AI 군더더기를 번호 핀으로 감지하고 1클릭 수정 요청 복사 후 100/100 배포 통과" width="100%">
</p>

### 1. 비개발자 · 기획자 — Chrome에서 클릭 1번
무료 [**ProofRun Chrome 확장 프로그램**](https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb)을 설치하거나 [**무설치 웹 스튜디오**](https://solve-for-x-labs.github.io/proofrun/)를 여세요. Lovable·v0·Bolt·로컬·운영 페이지에서 아이콘을 클릭하면 깨진 레이아웃·저대비 글자·노출된 키·AI 군더더기를 번호 핀으로 짚어주고 바로 붙여넣을 AI 수정 요청을 만들어 줍니다.

### 2. 개발자 — 1줄 출시 전 최종 점검
```bash
npx @solve-for-x-labs/proofrun ship https://your-app.example.com
```
`--strict-slop` 옵션을 붙이면 더미 문구, 누수된 마크다운·템플릿 구문, 과잉 배지, 버튼 소괄호 군더더기가 남아 있을 때 바로 배포를 차단(`DO_NOT_SHIP`, 종료 코드 `3`)합니다.

### 3. AI 코딩 에이전트 — 토큰 절약형 `SKILL.md` 원클릭 설치
무거운 MCP 도구 스키마를 매 턴 불러오는 대신, 간결한 CLI + `SKILL.md` 조합이 빠르고 토큰 효율적입니다:
```bash
npx skills add solve-for-x-labs/proofrun                   # skills.sh CLI로 원클릭 설치
npx @solve-for-x-labs/proofrun install --skills            # .agents/skills/proofrun/SKILL.md
npx @solve-for-x-labs/proofrun install --skills=claude     # Claude Code (.claude/skills)
npx @solve-for-x-labs/proofrun install --skills=cursor     # Cursor (.cursor/skills)
npx @solve-for-x-labs/proofrun install --skills --global   # 홈 디렉터리 전역 설치
```
MCP가 필요하다면 [공식 MCP Registry](https://registry.modelcontextprotocol.io/v0/servers?search=solve-for-x-labs) 및 `npx @solve-for-x-labs/proofrun setup-ai`도 함께 지원합니다.

---

## 왜 ProofRun인가

<p align="center">
  <img src="./docs/assets/before-after-compare.png" alt="기존 QA 스택과 ProofRun v4.0 비교: 의존성 0, LLM 비용 $0, 6대 출시 영역, CLI SKILL.md" width="100%">
</p>

## 한 번의 로컬 실행으로 점검하는 6대 출시 영역

| 영역 | 로컬 결정론적 검증 항목 (LLM 토큰 0) |
| --- | --- |
| **1. 시각 · 모바일 레이아웃** | 빈 화면, 모바일 가로 넘침, 가려진 결제 버튼, 텍스트 잘림, 깨진 이미지, `$NaN` · `undefined` 노출 |
| **2. 접근성 · 속도** | WCAG 2.1 글자 대비, 작은 터치 영역, 키보드 Tab 트랩, LCP / TTFB / CLS 웹 바이탈 |
| **3. 보안 · 키 보호** | 노출된 Stripe/GitHub/Supabase 키, RLS 미설정 테이블(`--probe-security`), `/.env`, `/.git/HEAD`, 보안 헤더·쿠키 |
| **4. 링크 · 검색 노출** | 깨진 내부·외부 링크 및 에셋, 실수로 남은 `robots.txt Disallow: /`, `llms.txt` 확인 |
| **5. 공유 카드 · 기본 메타** | X · Slack · LinkedIn · 카카오톡 공유 카드 미리보기 + 복붙용 `<meta>` 태그 |
| **6. 화면 집중도 · AI 군더더기** | `Lorem ipsum` · `Acme` · `TODO:` 더미 카피, 누수된 `**마크다운**` · `{{변수}}`, 버튼 소괄호 군더더기, 첫 화면 배지 과밀, 반복 복붙 카드 |

---

## Chrome 번호 핀 & 로컬 스튜디오

<p align="center">
  <img src="./docs/assets/extension-sidepanel-pins.png" alt="ProofRun Chrome 확장 사이드 패널 번호 핀 및 원클릭 AI 수정 요청" width="100%">
</p>

로컬 비주얼 스튜디오는 명령어 한 줄로 바로 열립니다:
```bash
npx @solve-for-x-labs/proofrun ui
```

---

## GitHub Actions CI (Playwright 설치 없음)

[GitHub Marketplace Action](https://github.com/marketplace/actions/proofrun-visual-diff)으로 PR마다 자동 출시 게이트를 실행하세요:

```yaml
- uses: solve-for-x-labs/proofrun@v4
  with:
    mode: ship
    after-url: http://127.0.0.1:3000
    min-score: "90"
    strict-slop: "true"
    post-comment: "true"
```

스타터 템플릿: [Next.js](examples/starters/nextjs-app-router/), [Lovable / Vite](examples/starters/lovable-vite/), [Vercel Preview](examples/starters/vercel-preview/).

---

## 자주 쓰는 명령어

| 명령어 | 설명 |
| --- | --- |
| `proofrun ship <url> [--strict-slop]` | 6대 영역 출시 판정, HTML 리포트, SHA-256 영수증, AI 수정 요청 일괄 생성 |
| `proofrun install --skills` | Claude Code·Cursor·Windsurf·`.agents/skills`용 토큰 절약형 `SKILL.md` 설치 |
| `proofrun ui` | 심플 로컬 비주얼 스튜디오 실행 |
| `proofrun audit <url> --watch` | 파일 저장마다 `.proofrun/fix-prompt.txt` 자동 갱신 |
| `proofrun compare <before> <after>` | 운영 vs 로컬 YIQ 픽셀 비교 및 히트맵 생성 |
| `proofrun record -- npm test` | 실제 테스트 결과와 Git diff 해시를 `.proofrun/evidence.json`에 바인딩 |
| `proofrun doctor` | Chrome CDP·Node 22+·설정 상태 점검 |

---

## 문서 및 프라이버시

- **100% 로컬 동작**: 이미 설치된 Chrome/Brave/Edge/Arc에 CDP로 직접 연결합니다. 스크린샷·HTML·쿠키·텔레메트리 어느 것도 외부 서버로 전송하지 않습니다 ([개인정보처리방침](https://solve-for-x-labs.github.io/proofrun/privacy.html)).
- **문서**: [비개발자 가이드](docs/NON-DEV-GUIDE.md) · [에이전시 QA 플레이북](docs/AGENCY-QA-PLAYBOOK.md) · [엔지니어링 가이드 (`AGENTS.md`)](AGENTS.md) · [`llms.txt`](llms.txt) · [변경 이력](CHANGELOG.md)
- **라이선스**: [MIT](LICENSE)
