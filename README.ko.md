# ProofRun

**내 PC의 Chrome으로 설치 없이 Before / After UI를 비교하고 PR·AI 에이전트에 실제 화면 증거를 붙이는 시각 검증기**

[English](README.md) · [라이브 슬라이더 미리보기](https://solve-for-x-labs.github.io/proofrun/)

ProofRun은 이미 PC에 설치된 **Chrome · Brave · Edge · Arc**를 순수 Node 22 내장 WebSocket + Chrome DevTools Protocol로 직접 연결합니다. **Playwright 설치도, 400MB 브라우저 다운로드도, 외부 의존성도 0개**입니다.

두 URL을 바로 비교하거나 AI 에이전트가 코드를 고치기 전에 기준 화면을 저장해 두고, **Before / After 슬라이더와 픽셀 차이 히트맵**으로 변화를 확인하며, **빈 화면 · 모바일 가로 넘침 · 깨진 이미지 · HTTP 5xx · 콘솔 오류**를 자동으로 차단합니다.

---

## 바로 시작하기

### 1. 브라우저에서 바로 비교하기
```bash
node bin/proofrun.mjs ui
```
`http://127.0.0.1:4318`에 순백 Before / After 비교 화면이 열립니다. 두 URL을 넣거나 현재 화면을 기준으로 저장한 뒤 슬라이더로 바로 확인합니다.

### 2. 운영 URL vs 로컬 비교
```bash
node bin/proofrun.mjs compare https://your-prod.app http://localhost:3000
```

### 3. 수정 전 기준 저장 → 수정 후 자동 비교 → PR 코멘트
```bash
# 나 또는 AI 에이전트가 UI를 수정하기 전 기준 저장
node bin/proofrun.mjs baseline http://localhost:3000

# 수정 후 데스크톱·모바일 자동 비교 및 깨진 화면 차단
node bin/proofrun.mjs compare http://localhost:3000

# GitHub PR에 바로 붙일 마크다운 출력 또는 이미지 포함 자동 등록
node bin/proofrun.mjs pr
node bin/proofrun.mjs pr --post --attach
```

### 4. GitHub Actions (제로 설치 CI)
`ubuntu-latest` 기본 탑재 Chrome을 그대로 사용해 Playwright 400MB 설치나 외부 S3·SaaS 키 없이 PR에 Before / After / Diff 증명을 자동 등록합니다. 전체 예시는 [examples/ci/visual-diff-pr.yml](examples/ci/visual-diff-pr.yml)을 참고하세요.

```yaml
- uses: solve-for-x-labs/proofrun@v1
  env:
    GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
  with:
    before-url: https://your-prod.example.com
    after-url: https://your-preview.example.com
    post-comment: "true"
    attach: "true"
```

---

## 핵심 차별점

- **브라우저 설치 0**: macOS · Windows · Linux에 설치된 Chrome / Brave / Edge / Arc를 자동 감지해 1초 만에 실제 화면을 캡처합니다. CI에 Playwright가 있으면 자동 폴백합니다.
- **말이 아니라 픽셀로 검증**:
  - **슬라이더 · 나란히 · 차이 강조 히트맵** 단일 HTML 보고서 생성
  - HTTP 200이어도 흰/검은 빈 화면을 잡아내는 순수 Node 픽셀 분석
  - **모바일 가로 레이아웃 넘침 & DOM 기하 감사**(`scrollWidth > innerWidth`, 다른 레이어에 가려진 클릭 버튼, 잘린 제목·라벨 자동 감지)
  - **원클릭 AI 수정 프롬프트 생성**(`proofrun fix-prompt`): 실패 원인·변경 좌표(`diffBounds`)를 Lovable · v0 · Cursor · Claude Code에 바로 붙여넣는 프롬프트로 컴파일
  - **서버리스 브라우저 스튜디오**(`viewer/index.html` 및 GitHub Pages): PNG/JPG 2장을 끌어다 놓으면 업로드 없이 즉시 픽셀 비교·슬라이더·히트맵·수정 프롬프트 복사·PBP v1 승인 영수증 저장
  - **Open Proof Bundle Protocol v1**(`schemas/pbp-v1.schema.json`, JSON Schema Draft 2020-12)
  - 깨진 이미지, HTTP 4xx/5xx, JS 콘솔 오류 자동 차단
- **AI 코딩 에이전트 가드 & Git 최신성 바인딩**:
  - 모든 검증 결과에 Git `HEAD`와 미커밋·미추적 파일 SHA-256 지문을 바인딩해 검증 이후 코드가 바뀌면 자동 무효화합니다.
  - `proofrun mcp` 서버로 `proofrun_baseline`, `proofrun_compare`, `proofrun_gate` 등 도구를 AI 에이전트에 바로 연결합니다.
  - `proofrun hook claude` 훅으로 깨진 화면이나 검증 없는 완료·푸시를 자동 차단합니다.

---

## 주요 명령

| 명령 | 역할 |
| --- | --- |
| `proofrun ui` | 로컬 Before / After 슬라이더 스튜디오 실행 |
| `proofrun compare <before> <after>` | 데스크톱·모바일 비교, 픽셀 히트맵, `report.html`, `pr-comment.md` 생성 (`--click <selector>` 지원) |
| `proofrun audit <url> [--routes /,/pricing]` | 다중 경로 사이트 일괄 QA 감사, 0~100 건강 점수, `scorecard.html`, 마스터 AI 수정 프롬프트 생성 |
| `proofrun baseline <url>` | 수정 전 기준 화면 저장 |
| `proofrun compare <after>` | 저장된 기준 화면과 현재 URL 자동 비교 |
| `proofrun pr [--post]` | GitHub PR용 마크다운 표 출력 또는 바로 코멘트 등록 |
| `proofrun fix-prompt [compare.json]` | AI 빌더용 수정 프롬프트 출력 (`--tool universal\|cursor\|lovable\|v0\|claude-code`) |
| `proofrun doctor` | Node 22+, Git, 감지된 로컬 Chrome 환경 확인 |
| `proofrun mcp` | AI 에이전트용 stdio MCP 서버 실행 |

MIT License.
