<div align="center">

# ProofRun

**깨진 AI 웹앱, 그대로 배포하지 마세요.**<br>
바이브코딩·웹앱의 UI 깨짐·Supabase 보안 구멍을 1클릭으로 잡고 AI 수정 프롬프트까지 뽑는 오픈소스 QA 스튜디오 — **설치 0 · 의존성 0 · LLM 비용 0원**

[![npm version](https://img.shields.io/npm/v/%40solve-for-x-labs%2Fproofrun?style=flat-square&color=1b64da)](https://www.npmjs.com/package/@solve-for-x-labs/proofrun)
[![npm downloads](https://img.shields.io/npm/dm/%40solve-for-x-labs%2Fproofrun?style=flat-square&color=047857)](https://www.npmjs.com/package/@solve-for-x-labs/proofrun)
[![Official MCP Registry](https://img.shields.io/badge/MCP%20Registry-active-5319e7?style=flat-square)](https://registry.modelcontextprotocol.io/v0/servers?search=solve-for-x-labs)
[![GitHub Marketplace](https://img.shields.io/badge/GitHub%20Marketplace-ProofRun%20Action-1b64da?style=flat-square&logo=github)](https://github.com/marketplace/actions/proofrun-visual-diff)
[![Zero Runtime Dependencies](https://img.shields.io/badge/dependencies-0-047857?style=flat-square)](package.json)
[![Node 22+](https://img.shields.io/badge/node-%3E%3D22-1b64da?style=flat-square)](https://nodejs.org)
[![License MIT](https://img.shields.io/badge/license-MIT-596574?style=flat-square)](LICENSE)

[**브라우저에서 바로 체험 (설치 0)**](https://solve-for-x-labs.github.io/proofrun/) · [**GitHub Marketplace 액션**](https://github.com/marketplace/actions/proofrun-visual-diff) · [**Chrome 확장 (MV3)**](extension/) · [**v3.10.0 릴리스**](https://github.com/solve-for-x-labs/proofrun/releases/tag/v3.10.0) · [**English**](README.md) · [**비개발자 가이드**](docs/NON-DEV-GUIDE.md) · [**Discussions**](https://github.com/solve-for-x-labs/proofrun/discussions)

</div>

---

### 30초 퀵스타트

```bash
npx @solve-for-x-labs/proofrun ship https://your-app.example.com
```

명령 한 줄로 **레이아웃·모바일 · 접근성·웹 바이탈 · 보안·시크릿 · 깨진 링크·`robots.txt` · 소셜 공유 카드**를 점검하고 **`SHIP_READY`(출시 가능) 아니면 `DO_NOT_SHIP`(출시 보류)** 으로 답합니다. AI에게 그대로 붙여넣을 수정 프롬프트와 위변조 방지 SHA-256 검수 영수증도 함께 나옵니다. Node 22+와 이미 설치된 Chrome만 있으면 되고, 아무것도 외부로 업로드되지 않습니다.

<p align="center">
  <img src="docs/assets/ship-gate-report.png" alt="ProofRun ship 리포트: DO NOT SHIP 42/100, 5대 영역(시각·접근성·보안·깨진 링크·소셜 카드)과 통합 AI 수정 프롬프트" width="80%">
</p>

> 타이핑보다 클릭이 편하다면 [설치 없는 웹 스튜디오](https://solve-for-x-labs.github.io/proofrun/) 또는 [Chrome 확장](extension/)을 쓰세요.

---

<p align="center">
  <img src="docs/assets/extension-sidepanel-pins.png" alt="ProofRun Chrome 확장 Side Panel이 결제 버튼 가림(#1), $NaN 가격 누출(#2), 저대비 텍스트(#3), Supabase RLS 미설정 테이블을 원클릭으로 감지하고 AI 수정 프롬프트를 생성하는 화면" width="100%">
</p>

<p align="center">
  <img src="docs/assets/vibe-qa-loop.svg" alt="ProofRun 4단계 Vibe-QA 루프: AI로 제작 -> 1클릭 라이브 진단 -> LLM 토큰 0원 AI 수정 프롬프트 복사 -> 100/100 Grade A 및 SHA-256 검수 인증서 발급" width="100%">
</p>

<details>
<summary>로컬 스튜디오 Before / After 슬라이더 미리보기</summary>
<p align="center">
  <img src="docs/assets/studio-slider.png" alt="ProofRun 실시간 Before / After 슬라이더 스튜디오" width="100%">
</p>
</details>

### ProofRun이 해결하는 단 하나의 문제

> **AI가 *"수정 완료했습니다!"*라고 말했지만, 실제 라이브 화면은 결제 버튼이 가려져 있거나 `$NaN`이 노출되거나 Supabase DB가 외부에 통째로 열려 있습니다.**

**ProofRun**은 이미 PC에 설치된 **Chrome · Brave · Edge · Arc**를 순수 Node 22 내장 WebSocket + Chrome DevTools Protocol로 직접 연결합니다. **400MB Playwright 다운로드도, 유료 LLM API 키도, SaaS 회원가입도, 외부 서버 전송도 0%**입니다.

| 비교 항목 | **ProofRun (`v3.10`)** | Playwright / Lighthouse | Midscene / Browser Use / DevTools MCP | Percy / Chromatic |
| --- | --- | --- | --- | --- |
| **설치 및 런타임 의존성** | **`0` deps · `0MB` 브라우저 설치** | ~400MB 브라우저 + 코드 설정 | Python/SDK + API 키 필수 | 유료 SaaS + CI 연동 |
| **실행당 비용** | **`0원` (`0` LLM 토큰 · 100% 로컬)** | `0원` (직접 테스트 코드 작성) | 매 스텝 비전/LLM 토큰 과금 | 월 `$199–$999+` |
| **비개발자 1-Click UX** | **Chrome Side Panel + `#1–#N` 핀 + 무설치 웹 스튜디오** | 개발자 CLI/코드 전용 | 개발자 스크립트/프롬프트 | PR 리뷰 화면 전용 |
| **풀스택 출시 검증 범위** | **시각 디프 + WCAG + CWV + 소셜 공유 미리보기 + Supabase RLS SQL + 시크릿/헤더/쿠키 + `robots.txt` + 깨진 링크 + 노코드 플로우 + SHA-256 PDF 인증서** | 개별 도구 분산, 보안·수정 루프 없음 | 브라우저 액션 위주, 보안·영수증 없음 | 픽셀 비교 전용 |

---

## 10초 만에 시작하기

### 트랙 A — 비개발자 · 바이브 코더 · PM (터미널 설정 0)

1. **Chrome 확장 프로그램 (MV3) — 원클릭 실시간 탭 QA** (`extension/`):
   - `chrome://extensions`에서 `extension/` 폴더를 바로 로드하거나 `npm run build:extension`으로 Chrome Web Store `.zip` 패키지를 생성합니다.
   - **Lovable · v0 · Bolt · localhost · 로그인된 운영 대시보드** 어느 탭에서든 ProofRun 아이콘을 한 번 클릭하면 Side Panel이 열리고 페이지 위에 `#1–#N` 결함 핀이 즉시 표시됩니다. **플로우 녹화** 탭에서 클릭만으로 노코드 사용자 여정(로그인·요금제·결제)을 녹화(비밀번호 자동 마스킹, Tailwind 개편 내성 리플레이, **Playwright `.spec.ts` 원클릭 복사**)하고, Supabase 감지 시 원클릭 읽기 전용 **RLS 보안 프로브**(`/.env`·`/.git`·소스맵 포함)와 정확한 SQL 수정문(`ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`)이 포함된 AI 수정 프롬프트 복사, **1200×630 QA 카드 PNG**, **SHA-256 검수 인증서** 내보내기까지 100% 기기 내에서 완료됩니다([개인정보 처리방침](https://solve-for-x-labs.github.io/proofrun/privacy.html)).
2. **브라우저 웹 스튜디오 (설치 0)**: **[solve-for-x-labs.github.io/proofrun](https://solve-for-x-labs.github.io/proofrun/)** 접속
   - 스크린샷 2장(**Before / After**)이나 PBP v1 번들(`compare.json` · `audit.json` · `portfolio.json` · `monitor.json` · `signoff.json`)을 끌어다 놓으면 서버 업로드 없이 브라우저 안에서 즉시 비교·검증합니다.
   - **깨진 UI 진단 체험**(`62/100 C`, `LCP`/`TTFB` 웹 바이탈 · `Headers C` · Supabase RLS SQL 포함), **Vibe Flow 체험**(다단계 결제 여정 리플레이 + 원클릭 Playwright `.spec.ts` 복사), **깨진 링크 체험**(404/500 링크·이미지 크롤러 검사), **에이전시 포트폴리오 체험**(`96/100 A` 3개 고객사 집계), **SHA-256 검증 체험**(실시간 서명 + 1점 위변조 시뮬레이션)을 원클릭으로 체험하고 5대 영역 커버리지 매트릭스가 포함된 **인쇄/PDF 검수 인증서**를 바로 저장할 수 있습니다.
   - 사용 중인 AI 도구(**Lovable**, **v0**, **Cursor**, **Claude Code**)를 고르고 **AI 수정 프롬프트 복사**를 눌러 바로 붙여넣으면 끝입니다.
   - 검수 완료 시 `proofrun verify-receipt` 및 웹 스튜디오 양쪽에서 검증 가능한 표준 SHA-256 **승인 영수증**(`proofrun-signoff.json`)을 바로 저장할 수 있습니다.
3. **한 줄 로컬 스튜디오** (실제 URL 비교 + 0~100 사이트 진단 + 연속 SLA 모니터 + 에이전시 포트폴리오):
   ```bash
   npx @solve-for-x-labs/proofrun ui
   ```
   `http://127.0.0.1:4318`에서 **Before / After 비교**, **사이트 0~100 진단**, **Vibe Flow**, **SLA 모니터**, **포트폴리오**, **깨진 링크** 6개 탭과 모바일 네트워크 속도 제한(`4G`/`Fast 3G`/`Slow 3G`), 키보드 트랩 점검(`--check-keyboard`), 옵트인 읽기 전용 보안 프로브(`--probe-security`), 원클릭 **PDF 인증서**, **영수증 검증**, **이슈 초안 복사**, **SARIF/Badge/CSV/JSON/HTML 내보내기**, **AI 수정 프롬프트 복사**를 클릭만으로 실행합니다.

👉 Lovable · v0 · Bolt · Cursor 실무 워크플로 및 클라이언트 검수 가이드: **[docs/NON-DEV-GUIDE.md](docs/NON-DEV-GUIDE.md)**

---

### 트랙 B — 개발자 · CI · AI 코딩 에이전트

#### 1. 1회 초기화 (`proofrun init`) & 다중 경로 사이트 QA 진단
```bash
# 프레임워크 포트 자동 감지 + proofrun.config.json 생성 + GitHub Actions CI 자동 생성(--ci)
npx @solve-for-x-labs/proofrun init --routes /,/pricing,/checkout --tool lovable --lang ko --ci

# 이후 URL/옵션 반복 입력 없이 바로 실행 (라이트/다크 매트릭스 + 4G 스로틀링 + 읽기 전용 보안 프로브 지원)
npx @solve-for-x-labs/proofrun audit
npx @solve-for-x-labs/proofrun audit http://localhost:3000 --discover --explore --themes light,dark --throttle 4g --probe-security

# 전체 사이트 깨진 링크·이미지(404/500) 크롤러 (외부 의존성 0, SSRF 차단)
npx @solve-for-x-labs/proofrun links https://your-site.example.com --max-pages 20 --sarif --receipt

# 로그인 필수 대시보드 감사 (헤더·쿠키 값은 결과 파일에 절대 기록되지 않음)
npx @solve-for-x-labs/proofrun audit http://localhost:3000/dashboard \
  --header "Authorization: Bearer $PREVIEW_TOKEN" \
  --cookie "session=$SESSION_ID"

# 진단 결과를 도구별 AI 수정 프롬프트로 컴파일
npx @solve-for-x-labs/proofrun fix-prompt .proofrun/audit/audit.json --tool lovable
```

<p align="center">
  <img src="docs/assets/audit-scorecard.png" alt="ProofRun 사이트 진단 0~100 건강 점수표 및 WCAG·NaN·터치타깃·가려진 버튼 자동 감지" width="100%">
</p>

#### 2. YIQ 안티앨리어싱 필터 & 다중 구역 히트맵 비교
```bash
# 1px 폰트 렌더링 노이즈를 제외한 정밀 비교
npx @solve-for-x-labs/proofrun compare https://your-prod.app http://localhost:3000 --ignore-aa --freeze-animations

# 수정 전 기준 저장 → 수정 후 자동 비교
npx @solve-for-x-labs/proofrun baseline http://localhost:3000
npx @solve-for-x-labs/proofrun compare http://localhost:3000 --ignore-aa

# 로그인·모달·폼 입력 등 선언형 E2E 단계 실행 후 검증
npx @solve-for-x-labs/proofrun compare http://localhost:3000 \
  --step "fill:#email=demo@example.com" \
  --step "click:button[type=submit]" \
  --step "wait:300" \
  --step "assert-text:h1=Order Summary"
```

<p align="center">
  <img src="docs/assets/diff-regions.png" alt="YIQ 안티앨리어싱 필터가 적용된 ProofRun 다중 구역 차이 히트맵" width="100%">
</p>

#### 3. GitHub Actions ([GitHub Marketplace 정식 등재](https://github.com/marketplace/actions/proofrun-visual-diff) · 제로 설치 PR 시각 증거)
`ubuntu-latest` 기본 Chrome을 그대로 사용해 Playwright 400MB 설치나 외부 S3/SaaS 키 없이 PR에 시각 증거를 자동 등록합니다. 출시 최종 검증 게이트([examples/ci/ship-gate.yml](examples/ci/ship-gate.yml)), 전후 비교([examples/ci/visual-diff-pr.yml](examples/ci/visual-diff-pr.yml)), 사이트 전체 건강 점수 + 결함 핀 주석 감사([examples/ci/site-audit-pr.yml](examples/ci/site-audit-pr.yml)) 및 프레임워크 스타터([examples/starters/](examples/starters/README.md))를 모두 지원합니다:

```yaml
- uses: solve-for-x-labs/proofrun@v3
  env:
    GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
  with:
    mode: audit # compare(기본값) · audit · monitor 지원
    after-url: https://your-preview.example.com
    sitemap: "true"
    explore: "true"
    themes: "light,dark"
    probe-security: "true" # 옵트인 읽기 전용 Supabase RLS · /.env · /.git · *.js.map 점검
    min-score: "85"
    receipt: "true"
    post-comment: "true"
    attach: "true"
```

#### 3b. 에이전시 납품 · 연속 SLA 모니터 · 이슈 자동 발행 (v2.0–v2.2)
외부 유료 SaaS 없이 화이트라벨 클라이언트 점수표, 인쇄/PDF용 SHA-256 검수 인증서, 멀티 클라이언트 포트폴리오, 오탐 방지 SLA 모니터, 로그인 세션 캡처, Linear/GitHub 이슈 티켓 생성까지 한 번에 운영합니다:

```bash
# 1. 비개발자용 대화형 로그인 캡처 (cookies + localStorage -> 0600 안전 저장)
npx @solve-for-x-labs/proofrun auth https://app.example.com/login --out .proofrun/auth.json

# 2. 화이트라벨 감사 + SHA-256 영수증 + 점수 하락 게이트 + SARIF 2.1.0
npx @solve-for-x-labs/proofrun audit https://client.example.com \
  --storage-state .proofrun/auth.json \
  --brand "Your Agency" --client "Acme Corp" \
  --min-score 85 --max-score-drop 5 --baseline-audit ./prev/audit.json \
  --receipt --sarif --viewports 390x844,768x1024,1440x900

# 3. 연속 프로덕션 SLA 모니터 (자동 재시도 + 상태 전이 시에만 웹훅 알림)
npx @solve-for-x-labs/proofrun monitor https://client.example.com \
  --retries 2 --notify-on change --webhook "$SLACK_WEBHOOK_URL" --receipt

# 4. 감지된 결함을 Linear / GitHub Issue 티켓으로 즉시 생성 (AI 수정 프롬프트 자동 첨부)
npx @solve-for-x-labs/proofrun issue .proofrun/audit/audit.json --target linear --tool cursor --dry-run

# 5. 원커맨드 출시 전 최종 검증 게이트 (5대 영역 SHIP_READY / DO_NOT_SHIP 판정 + 영수증)
npx @solve-for-x-labs/proofrun ship https://your-app.example.com --probe-security --sarif

# 6. 여러 고객사 URL 원클릭 일괄 QA 감사 또는 기존 감사 집계 & 오프라인 영수증 검증
npx @solve-for-x-labs/proofrun batch "Acme | https://acme.example.com" "Nova | https://nova.example.com" --brand "Your Agency" --receipt --sarif
npx @solve-for-x-labs/proofrun verify-receipt .proofrun/audit/signoff.json
npx @solve-for-x-labs/proofrun portfolio ./clients/* --brand "Your Agency" --out ./portfolio-out
```

#### 4. 원커맨드 AI IDE & MCP 자동 연동 (`proofrun setup-ai`)
**Cursor · Claude Code · Windsurf · VS Code**의 MCP 설정과 UI 검증 규칙을 기존 설정을 덮어쓰지 않고 안전하게 자동 병합합니다:

```bash
npx @solve-for-x-labs/proofrun setup-ai --tool all
# 특정 도구만 선택하거나 미리보기: npx @solve-for-x-labs/proofrun setup-ai --tool cursor,claude --dry-run
```

수동 설정 예시:

```json
{
  "mcpServers": {
    "proofrun": {
      "command": "npx",
      "args": ["-y", "@solve-for-x-labs/proofrun", "mcp"]
    }
  }
}
```
23개 MCP 도구(`proofrun_ship`, `proofrun_doctor`, `proofrun_check`, `proofrun_baseline`, `proofrun_compare`, `proofrun_audit`, `proofrun_batch`, `proofrun_monitor`, `proofrun_flow`, `proofrun_links`, `proofrun_launch_readiness`, `proofrun_card`, `proofrun_badge`, `proofrun_sarif`, `proofrun_issue`, `proofrun_fix_prompt`, `proofrun_portfolio`, `proofrun_verify_receipt`, `proofrun_record`, `proofrun_status`, `proofrun_gate`, `proofrun_pixel_check`, `proofrun_pixel_diff`)를 제공하며(`proofrun.config.json` 기본값 자동 적용) 공식 MCP Registry용 루트 [`server.json`](server.json)을 포함합니다.

#### 5. TypeScript / ESM SDK
```ts
import { auditSite, compareUrls, compileFixPrompt } from "@solve-for-x-labs/proofrun/sdk";

const audit = await auditSite({
  afterUrl: "http://localhost:3000",
  routes: ["/", "/pricing"],
  ignoreAntialiasing: true,
  flowSteps: [{ action: "click", selector: "button[data-plan=pro]" }]
});

console.log(audit.healthScore, audit.grade, audit.verdict);
const { prompt } = compileFixPrompt(audit.manifest, { targetTool: "lovable", lang: "ko" });
```

---

## 자동 검증 항목

| 영역 | 자동 감지 항목 |
| --- | --- |
| **시각 비교 · 주석 엔진** | 슬라이더 · 나란히 · 차이 히트맵, **순수 Node 결함 번호 핀 PNG(`#1`–`#10`)**, **YIQ 지각 안티앨리어싱 필터**(`--ignore-aa`, `aaPixels`), **16×16 다중 구역 클러스터링**(`diffRegions`), `--freeze-animations`, `--mask`, `--themes light,dark` |
| **안전 자동 탐색 (`--explore`)** | 탭·아코디언·모달·메뉴 등 비파괴 UI 상태를 자동 순회하며 숨겨진 결함까지 포착 (삭제·결제·로그아웃·폼 제출은 **Fail-Closed 차단**) |
| **접근성 (WCAG 2.1 & 2.5.8)** | **라이브 CDP 키보드 `Tab` 포커스 순서·트랩 감사**(`--check-keyboard`, WCAG 2.1.1/2.1.2), **텍스트 대비 부족**(`4.5:1` / 큰 텍스트 `3:1`, 부모 알파 합성 포함), **작은 터치 타깃**(`< 24×24px`), **접근성 라벨 누락 컨트롤**, **`img[alt]` 누락**, **대체 링 없는 포커스 테두리 제거**(`outline: none`) |
| **UI 깨짐 · SEO · 레이아웃 기하** | **실시간 소셜 공유 링크 미리보기 (`X / Slack / LinkedIn / 카카오톡` 카드 시뮬레이터 — CLI·스코어카드·Chrome 확장·웹 스튜디오)**, **출시 SEO·문서 구조 점검**(`noindex-block`, `robots-disallow-all`, `missing-canonical`, `heading-hierarchy`, `missing-html-lang`), **깨진 텍스트 토큰 누출**(`undefined`, `$undefined`, `NaN`, `[object Object]`), **죽은 플레이스홀더 링크**(`href="#"`, 빈 `href`, `javascript:void(0)`), **출시 메타**(기본 `vite.svg` 파비콘, localhost/상대경로 `og:image`, 설명 누락), **누적 레이아웃 시프트**(`CLS > 0.1`, 브라우저 내장 `PerformanceObserver`), **SSR 하이드레이션 불일치**, **빈 화면 감지**(HTTP 200이어도 차단), **모바일 가로 넘침**(`390×844`), **가려진 CTA 버튼**, **잘린 텍스트** |
| **런타임 · 성능 · 보안** | **Core Web Vitals(`LCP`, `TTFB`, `lcp-lazy-loaded`) · CDP 네트워크 스로틀링(`--throttle 4g\|fast-3g\|slow-3g`)**, **HTTP 보안 헤더(`HSTS`/`CSP`/`X-Frame-Options`/`nosniff` A~F 등급) · Fail-Closed 세션 쿠키 위생(`HttpOnly`/`Secure`/`SameSite`, 쿠키 값 0 저장)**, **다중 페이지 깨진 링크·에셋 크롤러(`proofrun links`)**, **클라이언트 시크릿·`service_role` JWT 가드**(`leaked-secret`, 마스킹, SARIF `9.8`) · **옵트인 Supabase RLS / `/.env` / `/.git` / `*.js.map` 보안 프로브(`--probe-security`)**, **비보안 HTTP 폼 감지**, 대용량 에셋 게이트(`> 500KB`), HTTPS Mixed Content · CSP 위반, 인증 세션(`--header`/`--cookie`/`--storage-state`), 깨진 `<img>`, HTTP 4xx/5xx, JS 콘솔 오류 |
| **신뢰 · 증적 프로토콜** | **Git 최신성 바인딩**(HEAD + 미커밋/미추적 SHA-256 지문), **Open Proof Bundle Protocol v1**([`schemas/pbp-v1.schema.json`](schemas/pbp-v1.schema.json)), 위변조 방지 승인 영수증 |

---

## 왜 ProofRun인가? (vs Google Lighthouse · Chrome DevTools MCP)

| 기능 | ProofRun | Google Lighthouse | Chrome DevTools MCP |
| --- | --- | --- | --- |
| **결함 위치 번호 핀 스크린샷 (`#1`–`#10`)** | 순수 Node PNG 직접 주석 + HTML 클릭 핀 기본 제공 | 없음 (개발자용 텍스트 나열) | 수동 원본 캡처만 제공 |
| **안전 자동 탐색 (`--explore`)** | 탭·아코디언·모달 자동 순회 + 파괴적 클릭 Fail-Closed 차단 | 초기 정적 화면 1회만 검사 | 에이전트가 매 턴 수동 조작 필요 |
| **라이트+다크 × 데스크톱+모바일 매트릭스** | 1커맨드 (`--themes light,dark`) | 실행당 단일 뷰포트·테마 | 수동 반복 호출 필요 |
| **원클릭 AI 수정 프롬프트 (Lovable/v0/Cursor)** | 결정론적 0원 컴파일 (LLM 토큰 0) | 없음 | 매 실행 LLM·비전 토큰 소모 |
| **Before / After 시각 비교 + Git 최신성** | YIQ AA + `diffRegions` + Git SHA 지문 바인딩 | 없음 | 없음 |
| **비개발자/클라이언트 승인 영수증 (PBP v1)** | 단일 `scorecard.html` + SHA-256 승인 영수증 | 개발자용 리포트 | 없음 |

<p align="center">
  <img src="docs/assets/annotated-defects.png" alt="ProofRun 순수 Node 결함 주석 스크린샷: #1 가려진 결제 버튼, #2 $NaN 가격 누출, #3 저대비 VAT 문구 자동 핀 표시" width="100%">
</p>

---

## 주요 명령

| 명령 | 역할 |
| --- | --- |
| `proofrun init [--ci]` | 프레임워크 포트 자동 감지, `proofrun.config.json` 생성 및 `.github/workflows/proofrun.yml` 원클릭 스캐폴딩 |
| `proofrun setup-ai` | Cursor·Claude Code·Windsurf·VS Code에 ProofRun MCP 및 UI 자동 검증 규칙 안전 병합 |
| `proofrun ui` | 로컬 스튜디오 실행 (`http://127.0.0.1:4318`: 비교·진단·SLA 모니터·포트폴리오·Vibe Flow 5탭, 네트워크 스로틀링, 키보드/보안 토글, PDF 인증서, 영수증 검증, 이슈 초안 복사, SARIF/Badge/CSV/JSON 내보내기) |
| `proofrun ship [url]` | **원커맨드 출시 전 최종 검증 게이트**: 사이트 감사 + 깨진 링크 + `robots.txt`/`llms.txt` + 소셜 OG 카드를 5대 영역 `SHIP_READY`/`DO_NOT_SHIP` 단일 리포트(`ship.html`, SHA-256 영수증+PDF, `ship-card.svg`, `ship.sarif`, 통합 `fix-prompt.txt`)로 통합 판정 |
| `proofrun audit [url] [--watch]` | 다중 경로 사이트 QA 진단 (`--sitemap`, `--explore`, `--check-keyboard`, `--probe-security`, `--throttle`, `--themes`, `--viewports`, `--storage-state`, `--retries`, `--min-score`, `--baseline-audit`, `--baseline-tag`, `--max-score-drop`, `--brand`, `--client`, `--receipt`, `--sarif`, `--webhook`) |
| `proofrun batch <urls...> [--file]` | 최대 20개 URL(`"Client \| https://..."`)을 한 번에 일괄 감사해 에이전시 포트폴리오(`portfolio.html`, `qa-card.svg`, SHA-256 영수증+PDF 인증서, SARIF, 통합 `fix-prompt.txt`) 생성 |
| `proofrun flow <flow.json>` | 녹화된 PBP v1 Vibe Flow 데스크톱·모바일 리플레이 (`--baseline-flow` 픽셀 회귀 디프, `--throttle`, Playwright `.spec.ts` 내보내기) |
| `proofrun links <url>` | 외부 의존성 없는 다중 페이지 깨진 링크·에셋 크롤러 (`--max-pages`, `--external`, `--sarif`, `--receipt`, SSRF 차단) |
| `proofrun launch-readiness <url>` | `/robots.txt`(`Disallow: /` 차단 가드), `Sitemap:`, `/llms.txt` AI 에이전트 노출 여부 즉시 점검 (`--strict`, `--json`) |
| `proofrun monitor [url]` | 연속 프로덕션 SLA 모니터 (`monitor.html`, 누적 가용성 %, `--retries` 오탐 복구, `--notify-on change` 상태 전이 알림) |
| `proofrun auth <url> --out <file>` | 비개발자용 Chrome 대화형 로그인 캡처 (`cookies` + `localStorage` `0600` Playwright 호환 `storageState` 저장) |
| `proofrun issue [manifest]` | `audit.json` · `monitor.json` · `portfolio.json` 결함에서 Linear / GitHub Issue 티켓 자동 생성 |
| `proofrun portfolio <audit-or-dir...>` | 멀티 클라이언트 감사/모니터 결과를 `portfolio.html`, `portfolio.md`, `portfolio-signoff.json`, 1200×630 `qa-card.svg`로 집계 |
| `proofrun verify-receipt <signoff.json>` | 오프라인 SHA-256 클라이언트 검수 영수증 위변조 검증 |
| `proofrun sarif [manifest]` | GitHub Code Scanning / CI 보안 탭용 OASIS SARIF 2.1.0(`results.sarif`) 내보내기 |
| `proofrun compare <before> <after>` | 데스크톱·모바일 비교, DOM/WCAG/CLS/죽은 링크 감사, `report.html`, `pr-comment.md` 생성 |
| `proofrun baseline [url]` | UI 수정 전 기준 화면 저장 |
| `proofrun compare [after]` | 저장된 기준 화면과 현재 URL 자동 비교 |
| `proofrun fix-prompt [file]` | AI 빌더용 수정 프롬프트 출력 (`--tool universal\|lovable\|v0\|cursor\|claude-code`) |
| `proofrun card [file]` | 1200×630 공유용 QA 검증 카드 SVG 생성 (`--theme light\|dark`, `--lang ko\|en`, `qa-card.svg` 자동 생성) |
| `proofrun pr [--post --attach]` | GitHub PR 시각 증거 마크다운 출력 또는 스크린샷 첨부 코멘트 등록 (`compare.json` · `audit.json` 모두 지원) |
| `proofrun doctor [--check-url]` | Node 22+, Git, `proofrun.config.json`, 로컬 Chrome/Brave/Edge/Arc 및 개발 서버 연결 점검 |
| `proofrun mcp` | AI 에이전트용 stdio JSON-RPC 2.0 MCP 서버 실행 |
| `proofrun hook claude` | 미검증·오래된 증거 상태의 완료/푸시를 차단하는 Fail-Closed 훅 |

---

## 커뮤니티 & 기여하기

- **질문 및 활용 사례 공유**: [GitHub Discussions](https://github.com/solve-for-x-labs/proofrun/discussions)
- **오픈소스 기여**: [CONTRIBUTING.md](CONTRIBUTING.md)를 읽고 [`good first issue`](https://github.com/solve-for-x-labs/proofrun/labels/good%20first%20issue) 이슈에서 첫 PR을 시작해 보세요 (외부 런타임 의존성 0개, 순수 Node 22+ & 웹 표준)
- **보안 정책**: [SECURITY.md](SECURITY.md) (텔레메트리 0%, 시크릿·쿠키 미저장, 비공개 취약점 제보)
- **Verified with ProofRun 배지**: `npx @solve-for-x-labs/proofrun badge`로 실시간 `badge.svg`를 생성하거나, 프로젝트 README에 아래 배지를 추가할 수 있습니다:
  ```markdown
  [![Verified with ProofRun](https://img.shields.io/badge/verified%20with-ProofRun-047857?style=flat-square)](https://github.com/solve-for-x-labs/proofrun)
  ```
- ProofRun이 깨진 화면이나 열린 DB 배포를 막는 데 도움이 되었다면, 더 많은 비개발자와 팀이 찾을 수 있도록 GitHub **Star**를 눌러 응원해 주세요.

## 요구 사항 & 라이선스

- **Node.js 22+** (외부 런타임 의존성 0개)
- 로컬 설치된 **Chrome · Brave · Edge · Arc** (CI에서는 Playwright 자동 폴백)
- **MIT License** · [변경 이력](CHANGELOG.md) · [에이전시·클라이언트 검수 플레이북](docs/AGENCY-QA-PLAYBOOK.md) · [Open Proof Bundle Protocol v1](schemas/pbp-v1.schema.json)
