<p align="center">
  <img src="docs/assets/hero.svg" alt="ProofRun — 명령 1줄로 실제 화면과 픽셀 검증 보고서 생성" width="100%">
</p>

<h1 align="center">ProofRun (한국어 가이드)</h1>

<p align="center">
  <strong>"잘 됩니다"라는 말 대신, 실제 화면 스크린샷·픽셀 검증·통과/차단 신호등이 담긴 1장짜리 보고서를 바로 공유하세요.</strong>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.ko.md"><strong>한국어</strong></a>
</p>

---

## 비개발자·기획자·대표님을 위한 30초 소개

개발자나 외주팀, 코딩 도구가 *"수정 끝났고 잘 작동합니다"*라고 보고했을 때, 막상 열어보면 **흰 화면(빈 화면)**이거나 **모바일에서 깨지거나**, **어제 찍은 옛날 캡처**인 경우가 많습니다.

**ProofRun**은 복잡한 설정 파일 없이 **단 한 번의 실행**으로 누구나 브라우저에서 바로 열어볼 수 있는 **단일 HTML 보고서(`report.html`)**를 만들어 줍니다:

- **🟢 통과 / 🟡 주의 / 🔴 차단** 신호등 카드로 30초 안에 승인 여부 판단
- **쉬운 말 ↔ 기술 원문 2단 번역**: `HTTP 500`, `CORS`, `TypeError`, `STALE`, 빈 화면 수치 같은 개발자 용어를 **무슨 뜻인지 · 사용자 영향 · 요청할 조치**로 자동 번역하고, 궁금할 때 원문을 바로 펼쳐 확인
- **보고서 안 1클릭 승인/수정 요청 (Sign-off)**: 고객·팀장이 `report.html`에서 화면별 메모를 적고 버튼 하나로 카톡/Slack 회신 문구를 복사하거나 `decision.json` 감사 기록 저장
- **로컬 원클릭 웹 스튜디오 (`proofrun ui`)**: 터미널 명령어 없이 브라우저에서 URL 입력 → 검증 → 승인 히스토리 관리까지 한 번에 실행
- **데스크톱 + 모바일 실제 캡처**가 파일 안에 통째로 내장되어 메신저·이메일로 파일 1개만 보내도 이미지가 깨지지 않음

---

## 30초 만에 바로 써보기

> 필요 환경: **Node.js 22 이상**

### 1) 로컬 원클릭 웹 스튜디오 열기 (또는 1초 체험)

```bash
# 브라우저 스튜디오 열기 (http://127.0.0.1:4318 — 터미널 명령 불필요)
node bin/proofrun.mjs ui

# 또는 브라우저 설치 없이 1초 체험 보고서 바로 만들기
node bin/proofrun.mjs demo
open proofrun-demo/report.html
```

또는 [`viewer/index.html`](viewer/index.html)을 브라우저로 바로 열고 **「체험 샘플 보기」** 버튼을 눌러보세요.

### 2) 내 웹사이트·서비스 주소 1줄로 자동 시각 검증

JSON 설정 파일이 전혀 필요 없습니다. URL 하나만 넣으면 **데스크톱 + 모바일 화면 캡처**, **녹화 영상**, **빈 화면 픽셀 검사**, **깨진 이미지/오류 검사**까지 한 번에 끝내고 `report.html`과 `summary.md`를 만들어 줍니다:

```bash
npm install --include=optional
npx playwright install chromium

node bin/proofrun.mjs check https://내서비스주소.com --out proof-result
open proof-result/report.html
```

### 3) 기존 검증 결과(`evidence.json`)를 공유용 보고서로 변환

```bash
node bin/proofrun.mjs report .proofrun/evidence.json --lang ko
# 단일 파일 report.html + Slack/PR 복사용 summary.md 생성
```

---

## 개발자·QA·CI 팀을 위한 핵심 기능

| 명령어 | 하는 일 |
| --- | --- |
| `proofrun ui` | 터미널 없이 브라우저에서 URL 검증·체험·승인 기록 관리까지 끝내는 로컬 웹 스튜디오 |
| `proofrun demo` | 0-의존성 체험 샘플 보고서 생성 (`DEMO_SAMPLE` 명시) |
| `proofrun explain [file]` | 개발자 오류(HTTP·CORS·JS·픽셀·Git)를 쉬운 한국어/영어 + 기술 원문 2단으로 해설 |
| `proofrun doctor` | Node · Git · Playwright 준비 상태를 쉬운 말로 1초 점검 |
| `proofrun check <url>` | URL 하나로 데스크톱+모바일 캡처, 빈 화면/오류 검증, `report.html` 생성 |
| `proofrun report [file]` | 어떤 `evidence.json`이든 비개발자 공유용 단일 `report.html` + `summary.md`로 변환 |
| `proofrun record -- <cmd>` | 테스트 명령을 실행하고 현재 Git 상태(추적 안 된 파일 포함)를 SHA-256으로 묶어 기록 |
| `proofrun status` | 검증 이후 코드가 바뀌었는지 즉시 확인 (`FRESH` / `STALE` / `FAILED` / `MISSING`) |
| `proofrun journey` | 로그인·폼 입력·결제 등 다단계 시나리오 실행 + 단계별 PNG + WebM 영상 기록 |
| `proofrun diff` | 이전 커밋 vs 현재 커밋 화면을 나란히 비교하고 픽셀 차이·회귀 여부 판정 |
| `proofrun gate` | CI에서 `ALLOW` / `BLOCK` 종료 코드(`0/1/2/3`)로 배포·병합 품질 게이트 적용 |
| `proofrun mcp` | 0-의존성 stdio MCP 서버 (`proofrun_record`, `proofrun_status`, `proofrun_gate`, `proofrun_pixel_check`, `proofrun_pixel_diff`) |
| `proofrun/playwright` | 기존 `playwright.config.js`에 1줄 추가로 Git 결합 증거 + 빈 화면 자동 차단 |

---

## ProofRun이 지키는 4가지 원칙

1. **가짜 증거 금지**: 체험용 샘플은 항상 `DEMO_SAMPLE`로 명확히 표시하며 실제 운영 증거로 위장하지 않습니다.
2. **시각 증거 우선**: 텍스트 주장보다 실제 렌더링된 픽셀과 캡처 화면을 먼저 보여줍니다.
3. **코드 변경 시 자동 무효화 (Fail-Closed)**: 검증 이후 파일이 한 줄이라도 바뀌면 `STALE`로 전환되어 재검증을 요구합니다.
4. **최종 판단은 사람이**: ProofRun은 근거와 신호등을 제공할 뿐, 임의로 코드를 병합하거나 배포하지 않습니다.

전체 영문 기술 문서·스키마·어댑터 규약은 [README.md](README.md) 및 [docs/](docs/)를 참고해 주세요.
