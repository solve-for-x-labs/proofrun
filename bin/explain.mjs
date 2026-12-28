/**
 * Offline deterministic translator from raw developer/computing diagnostics
 * into plain Korean & English explanations while preserving 100% of raw detail.
 * Zero external dependencies, zero network/LLM calls.
 */

const RULES = [
  {
    id: "http-500",
    severity: "high",
    match: /\bHTTP\s*500\b|internal server error/i,
    titleKo: "서버 내부에서 오류가 발생했습니다 (HTTP 500)",
    titleEn: "Server internal error occurred (HTTP 500)",
    meaningKo: "웹사이트를 처리하는 서버 프로그램이 예상치 못한 문제로 멈췄습니다.",
    meaningEn: "The backend server crashed or hit an unhandled error while responding.",
    impactKo: "사용자에게 빈 화면이나 에러 화면이 표시되어 기능을 이용할 수 없습니다.",
    impactEn: "Visitors see a broken page or error screen and cannot complete this action.",
    actionKo: "백엔드 서버 에러 로그를 확인해 원인을 수정해 달라고 요청하세요.",
    actionEn: "Ask the engineer to inspect the backend server error log for this URL."
  },
  {
    id: "http-502-503-504",
    severity: "high",
    match: /\bHTTP\s*(502|503|504)\b|bad gateway|service unavailable|gateway timeout/i,
    titleKo: "서버가 일시적으로 응답하지 않거나 과부하 상태입니다 (502/503/504)",
    titleEn: "Server is unavailable or timed out upstream (502/503/504)",
    meaningKo: "앞단 게이트웨이가 실제 앱 서버와 연결하지 못했거나 응답 시간이 초과되었습니다.",
    meaningEn: "The gateway could not reach the upstream application or waited too long.",
    impactKo: "사이트 전체 또는 일부 API가 열리지 않습니다.",
    impactEn: "The site or a critical API request fails to load for users.",
    actionKo: "배포 상태, 서버 재시작 여부, 서버 부하를 확인해 달라고 요청하세요.",
    actionEn: "Check deployment health, container status, or upstream timeouts."
  },
  {
    id: "http-404",
    severity: "medium",
    match: /\bHTTP\s*404\b|not found/i,
    titleKo: "요청한 페이지나 파일을 찾을 수 없습니다 (HTTP 404)",
    titleEn: "Requested page or asset was not found (HTTP 404)",
    meaningKo: "주소(URL)가 잘못되었거나 이미지·스크립트·API 파일이 서버에 올라가지 않았습니다.",
    meaningEn: "The route, image, script, or API endpoint does not exist at this URL.",
    impactKo: "링크가 끊어지거나 화면 일부(이미지·아이콘·데이터)가 비어 보입니다.",
    impactEn: "Links lead to a missing page or parts of the UI fail to appear.",
    actionKo: "해당 경로가 배포 파일에 포함되어 있는지, 링크 오타가 없는지 확인하세요.",
    actionEn: "Verify the route path, link spelling, and deployed static assets."
  },
  {
    id: "http-401-403",
    severity: "medium",
    match: /\bHTTP\s*(401|403)\b|unauthorized|forbidden/i,
    titleKo: "로그인 또는 접근 권한이 없어 차단되었습니다 (HTTP 401/403)",
    titleEn: "Access blocked due to missing login or permission (HTTP 401/403)",
    meaningKo: "인증 토큰이 없거나 만료되었고, 혹은 이 계정에 허용되지 않은 요청입니다.",
    meaningEn: "Authentication is missing/expired, or the account lacks permission.",
    impactKo: "사용자가 데이터를 보거나 버튼을 눌러도 권한 오류로 막힙니다.",
    impactEn: "Users cannot view protected data or complete this action.",
    actionKo: "공개 페이지라면 권한 설정을 풀고, 로그인 필요 화면이라면 테스트 계정을 연결하세요.",
    actionEn: "Review auth rules if public, or provide valid session credentials for testing."
  },
  {
    id: "http-429",
    severity: "medium",
    match: /\bHTTP\s*429\b|too many requests|rate limit/i,
    titleKo: "짧은 시간에 요청이 너무 많아 잠시 제한되었습니다 (HTTP 429)",
    titleEn: "Too many requests — temporarily rate-limited (HTTP 429)",
    meaningKo: "서버 보호를 위해 일정 횟수 이상의 연속 요청을 막아두었습니다.",
    meaningEn: "The server throttled requests to prevent overload.",
    impactKo: "화면 데이터가 간헐적으로 안 불러와질 수 있습니다.",
    impactEn: "Data may fail to load during traffic spikes or rapid retries.",
    actionKo: "불필요한 중복 API 호출이 발생하고 있는지 확인하거나 잠시 후 재검증하세요.",
    actionEn: "Check for duplicate frontend polling loops or retry after the cooldown."
  },
  {
    id: "http-400",
    severity: "medium",
    match: /\bHTTP\s*(400|422)\b|bad request|unprocessable/i,
    titleKo: "화면이 보낸 요청 형식을 서버가 거절했습니다 (HTTP 400/422)",
    titleEn: "Server rejected invalid request data (HTTP 400/422)",
    meaningKo: "입력값 누락이나 형식 불일치 때문에 서버가 요청을 처리하지 못했습니다.",
    meaningEn: "Required fields or payload format did not match what the API expects.",
    impactKo: "폼 제출·저장·조회 버튼이 동작하지 않습니다.",
    impactEn: "Form submissions, saves, or lookups fail.",
    actionKo: "프론트엔드 요청 필드와 백엔드 API 규격이 일치하는지 확인해 주세요.",
    actionEn: "Compare frontend request payload fields against backend validation rules."
  },
  {
    id: "conn-refused",
    severity: "high",
    match: /ERR_CONNECTION_REFUSED|ECONNREFUSED/i,
    titleKo: "서버가 아직 켜져 있지 않거나 포트가 닫혀 있습니다",
    titleEn: "Target server is not running or refused the connection",
    meaningKo: "입력한 주소(예: localhost:3000)에서 응답하는 서버 프로그램이 실행 중이 아닙니다.",
    meaningEn: "No server is listening on the target host and port.",
    impactKo: "페이지에 아예 접속할 수 없습니다.",
    impactEn: "The site cannot be opened at all.",
    actionKo: "로컬 개발 서버(`npm run dev` 등)가 켜져 있는지, 포트 번호가 맞는지 확인하세요.",
    actionEn: "Start the local dev server and double-check the port number."
  },
  {
    id: "dns-unresolved",
    severity: "high",
    match: /ERR_NAME_NOT_RESOLVED|ENOTFOUND/i,
    titleKo: "도메인 주소를 찾을 수 없습니다 (DNS 오류)",
    titleEn: "Domain name could not be found (DNS error)",
    meaningKo: "웹 주소에 오타가 있거나, 도메인 연결(DNS)이 아직 완료되지 않았습니다.",
    meaningEn: "The hostname has a typo or its DNS record is not resolving.",
    impactKo: "사용자가 주소창에 입력해도 사이트가 열리지 않습니다.",
    impactEn: "Visitors cannot reach the site via this domain.",
    actionKo: "URL 철자와 도메인 DNS 설정, 인터넷 연결 상태를 확인하세요.",
    actionEn: "Verify URL spelling, DNS configuration, and network connectivity."
  },
  {
    id: "ssl-cert",
    severity: "high",
    match: /ERR_CERT_|SSL|TLS|certificate/i,
    titleKo: "보안 인증서(HTTPS)에 문제가 있습니다",
    titleEn: "HTTPS security certificate problem",
    meaningKo: "사이트의 HTTPS 인증서가 만료되었거나 신뢰할 수 없는 상태입니다.",
    meaningEn: "The site's TLS/SSL certificate is expired, mismatched, or untrusted.",
    impactKo: "브라우저가 '안전하지 않은 사이트' 경고를 띄워 사용자가 이탈합니다.",
    impactEn: "Browsers show a full-screen security warning blocking visitors.",
    actionKo: "SSL 인증서 갱신 상태와 도메인 일치 여부를 확인해 주세요.",
    actionEn: "Renew the TLS certificate and confirm it covers this domain."
  },
  {
    id: "cors",
    severity: "high",
    match: /CORS|Access-Control-Allow-Origin|Cross-Origin/i,
    titleKo: "브라우저 보안 정책(CORS) 때문에 데이터 통신이 막혔습니다",
    titleEn: "Browser security policy blocked API data (CORS)",
    meaningKo: "웹 화면 주소와 API 서버 주소가 다른데, 서버가 이 화면의 접근을 허용 목록에 넣지 않았습니다.",
    meaningEn: "The API server did not allow requests coming from this web origin.",
    impactKo: "화면은 열리지만 목록·로그인·저장 등 실제 데이터가 불러와지지 않습니다.",
    impactEn: "The shell loads, but live data, login, or actions silently fail.",
    actionKo: "백엔드 서버의 CORS 허용 도메인(`Access-Control-Allow-Origin`)에 현재 사이트 주소를 추가해 주세요.",
    actionEn: "Add this frontend origin to the backend CORS allowlist."
  },
  {
    id: "mixed-content",
    severity: "medium",
    match: /mixed-content|Mixed Content|blocked:mixed-content|requested an insecure/i,
    titleKo: "보안 페이지(HTTPS) 안에서 비보안(HTTP) 리소스가 차단되었습니다",
    titleEn: "Insecure HTTP resource blocked inside HTTPS page (Mixed Content)",
    meaningKo: "HTTPS 사이트가 암호화되지 않은 `http://` 이미지나 API를 불러오려다 브라우저에 막혔습니다.",
    meaningEn: "The browser blocked an unencrypted `http://` asset or API call on an HTTPS page.",
    impactKo: "일부 이미지가 안 보이거나 기능이 멈출 수 있습니다.",
    impactEn: "Assets fail to appear or scripts/API calls are blocked.",
    actionKo: "내부 리소스 주소를 모두 `https://`로 통일해 달라고 요청하세요.",
    actionEn: "Upgrade embedded asset and API URLs from `http://` to `https://`."
  },
  {
    id: "csp-violation",
    severity: "high",
    match: /csp-violation|content security policy|content-security-policy|violates the following (?:content security policy|csp)/i,
    titleKo: "콘텐츠 보안 정책(CSP) 위반으로 스크립트·리소스가 차단되었습니다",
    titleEn: "Content Security Policy (CSP) blocked a script or resource",
    meaningKo: "사이트 보안 헤더(CSP)가 외부 스크립트·폰트·인라인 코드·API 요청을 허용하지 않아 브라우저가 실행을 막았습니다.",
    meaningEn: "The browser blocked a script, style, inline block, or fetch request disallowed by the site's Content Security Policy header.",
    impactKo: "결제 위젯, 분석 도구, API 호출 또는 핵심 JS 코드가 배포 환경에서만 멈출 수 있습니다.",
    impactEn: "Widgets, API calls, or core scripts fail silently in production even though they worked locally.",
    actionKo: "CSP 헤더에 필요한 출처를 추가하거나 인라인 스크립트를 번들 파일·nonce 방식으로 분리하세요.",
    actionEn: "Allowlist the required origin in your CSP directive or move inline scripts to bundled files or nonced tags."
  },
  {
    id: "heavy-asset",
    severity: "medium",
    match: /heavy-asset|oversized (?:image|script)/i,
    titleKo: "과도하게 큰 이미지 또는 JS 번들 파일(> 500KB)이 감지되었습니다",
    titleEn: "Oversized image or JavaScript bundle (> 500KB) detected",
    meaningKo: "단일 이미지나 스크립트 파일이 500KB를 초과해 모바일·저속 네트워크에서 첫 화면 로딩이 크게 느려집니다.",
    meaningEn: "A single image or script asset exceeds 500KB, slowing down initial load and interaction on mobile networks.",
    impactKo: "로딩 대기 시간이 길어져 첫 방문자 이탈률이 높아집니다.",
    impactEn: "Slow downloads delay First/Largest Contentful Paint and increase bounce rate.",
    actionKo: "이미지는 WebP/AVIF 리사이즈·압축을 적용하고, JS 번들은 코드 스플리팅·지연 로딩(dynamic import)으로 분리하세요.",
    actionEn: "Compress/resize images to WebP/AVIF and split large JS bundles using dynamic `import()` and tree-shaking."
  },
  {
    id: "timeout",
    severity: "high",
    match: /Timeout\s+\d+ms\s+exceeded|ERR_TIMED_OUT|ETIMEDOUT|render-timeout/i,
    titleKo: "페이지 응답이 너무 느려 제한 시간을 초과했습니다",
    titleEn: "Page or request timed out waiting to respond",
    meaningKo: "제한 시간 안에 화면이 다 열리지 않았거나 API 응답이 끝까지 오지 않았습니다.",
    meaningEn: "Loading or waiting for an element exceeded the configured timeout.",
    impactKo: "사용자가 로딩 화면만 보다가 이탈하게 됩니다.",
    impactEn: "Visitors are stuck on a spinner and leave the page.",
    actionKo: "느린 API 쿼리, 무한 로딩 루프, 또는 큰 리소스 파일이 있는지 점검하세요.",
    actionEn: "Inspect slow API queries, blocking scripts, or missing UI selectors."
  },
  {
    id: "js-typeerror",
    severity: "high",
    match: /TypeError:|Cannot read properties of (undefined|null)|is not a function/i,
    titleKo: "화면 코드가 비어 있는 데이터를 읽으려다 멈췄습니다 (JS TypeError)",
    titleEn: "Frontend script crashed reading empty data (TypeError)",
    meaningKo: "화면이 기대한 데이터(목록·사용자 정보 등)가 아직 없거나 비어 있는데 바로 접근해 오류가 났습니다.",
    meaningEn: "JavaScript tried to read a property or call a function on `null`/`undefined`.",
    impactKo: "버튼이 반응하지 않거나 화면 전체가 하얗게 멈출 수 있습니다.",
    impactEn: "Buttons stop working or the entire screen crashes blank.",
    actionKo: "개발자에게 원문 스택과 함께 null/빈 데이터 방어 처리를 요청하세요.",
    actionEn: "Share the raw TypeError line so the developer adds null/empty guards."
  },
  {
    id: "js-reference-syntax",
    severity: "high",
    match: /ReferenceError:|SyntaxError:|ChunkLoadError|Failed to fetch dynamically imported module/i,
    titleKo: "화면 스크립트 파일이 손상되었거나 로딩에 실패했습니다",
    titleEn: "Frontend script failed to load or execute",
    meaningKo: "정의되지 않은 변수 참조, 배포 캐시 불일치(ChunkLoadError), 또는 JS 문법 오류가 발생했습니다.",
    meaningEn: "A missing variable, syntax error, or stale JS bundle chunk broke execution.",
    impactKo: "페이지 핵심 동작이 실행되지 않습니다.",
    impactEn: "Interactive features fail to start.",
    actionKo: "최근 배포 빌드와 정적 JS 파일 캐시를 다시 확인해 주세요.",
    actionEn: "Rebuild and verify deployed JS bundles and CDN cache invalidation."
  },
  {
    id: "hydration",
    severity: "high",
    match: /hydration-mismatch|Hydration failed|did not match|didn['’]?t match the (?:server|client)|hydration mismatch|while hydrating|hydration completed but contains mismatches|react error #(?:418|423|425)\b/i,
    titleKo: "서버 화면과 브라우저 화면이 서로 다르게 그려졌습니다 (SSR Hydration 불일치)",
    titleEn: "Server HTML did not match browser render (SSR Hydration mismatch)",
    meaningKo: "서버가 처음 보낸 HTML과 브라우저가 자바스크립트로 다시 그린 내용이 어긋났습니다.",
    meaningEn: "Initial server-rendered markup differed from client-side rendering.",
    impactKo: "화면이 깜빡이거나 클릭 이벤트가 엉뚱하게 동작할 수 있습니다.",
    impactEn: "Visual flicker, broken layout, or unresponsive controls.",
    actionKo: "날짜·랜덤값·브라우저 전용 분기(`window`/`localStorage`)가 초기 렌더링에 섞였는지 확인해 `useEffect` 안으로 옮기세요.",
    actionEn: "Remove time-dependent, random, or client-only (`window`/`localStorage`) branches from initial render and guard them inside `useEffect`."
  },
  {
    id: "cls-shift",
    severity: "medium",
    match: /cls-shift|Cumulative Layout Shift|누적 레이아웃 시프트/i,
    titleKo: "로딩 중 화면 요소가 크게 밀렸습니다 (CLS > 0.1)",
    titleEn: "Page elements shifted noticeably during load (CLS > 0.1)",
    meaningKo: "이미지·배너·폰트·비동기 컴포넌트가 늦게 로드되면서 아래 콘텐츠 위치를 밀어냈습니다.",
    meaningEn: "Late-loading images, banners, web fonts, or dynamic blocks pushed surrounding content after first paint.",
    impactKo: "사용자가 버튼을 누르려던 순간 위치가 바뀌어 잘못 클릭하거나 화면이 불안정해 보입니다.",
    impactEn: "Users mis-tap moving buttons and perceive the page as janky or unstable.",
    actionKo: "이미지와 비동기 배너에 명시적 `width`/`height`, `aspect-ratio`, 또는 `min-height` 공간을 미리 예약하세요.",
    actionEn: "Reserve explicit `width`/`height`, `aspect-ratio`, or `min-height` placeholders on images, fonts, and async banners."
  },
  {
    id: "lcp-slow",
    severity: "medium",
    match: /lcp-slow|Largest Contentful Paint|초기 핵심 콘텐츠 로딩\(LCP\)/i,
    titleKo: "첫 화면 핵심 콘텐츠(LCP) 로딩이 2.5초를 넘었습니다",
    titleEn: "Main above-the-fold content (LCP) loaded slower than 2.5s",
    meaningKo: "방문자가 가장 먼저 보는 히어로 이미지나 제목 블록이 2,500ms 이후에야 그려졌습니다.",
    meaningEn: "The largest visible hero image or headline block took longer than Google's 2500ms Core Web Vitals Good threshold.",
    impactKo: "방문자가 화면이 느리다고 느껴 이탈하며 검색 순위(Core Web Vitals)가 하락합니다.",
    impactEn: "Visitors bounce before the page feels ready and search ranking Core Web Vitals suffer.",
    actionKo: "히어로 `<img>`에 `fetchpriority=\"high\"`와 명시적 `width`/`height`를 지정하고 AVIF/WebP 최적화 및 `<head>`의 렌더링 차단 스크립트를 `defer`로 전환하세요.",
    actionEn: "Add `fetchpriority=\"high\"` and explicit `width`/`height` on the hero image, serve AVIF/WebP, preload critical assets, and defer non-critical scripts."
  },
  {
    id: "lcp-lazy-loaded",
    severity: "low",
    match: /lcp-lazy-loaded|loading="lazy" on LCP/i,
    titleKo: "첫 화면 히어로(LCP) 이미지에 `loading=\"lazy\"`가 잘못 적용되어 있습니다",
    titleEn: "Above-the-fold hero (LCP) image erroneously uses `loading=\"lazy\"`",
    meaningKo: "화면 맨 위에 즉시 보여야 할 핵심 이미지가 지연 로딩(`loading=\"lazy\"`)으로 설정되어 브라우저가 다운로드를 늦췄습니다.",
    meaningEn: "The above-the-fold LCP image is marked `loading=\"lazy\"`, delaying image discovery until layout completes.",
    impactKo: "모바일·저속 네트워크에서 첫 화면 이미지가 늦게 나타나 체감 속도와 LCP 점수가 크게 떨어집니다.",
    impactEn: "Real users on mobile networks experience noticeably slower hero image paint and worse LCP.",
    actionKo: "첫 화면 히어로 이미지에서 `loading=\"lazy\"`를 제거하고 `fetchpriority=\"high\"`를 추가하세요 (`loading=\"lazy\"`는 스크롤 아래 이미지에만 사용).",
    actionEn: "Remove `loading=\"lazy\"` from the above-the-fold LCP image and add `fetchpriority=\"high\"` (keep `loading=\"lazy\"` for below-the-fold images only)."
  },
  {
    id: "ttfb-slow",
    severity: "medium",
    match: /ttfb-slow|Time to First Byte|서버 첫 응답\(TTFB\)/i,
    titleKo: "서버 첫 바이트 응답(TTFB)이 800ms를 초과했습니다",
    titleEn: "Server Time to First Byte (TTFB) exceeded 800ms",
    meaningKo: "브라우저가 요청을 보낸 뒤 서버로부터 첫 HTML 바이트를 받기까지 0.8초 이상 대기했습니다.",
    meaningEn: "The server took longer than 800ms to send the first byte of the HTML document.",
    impactKo: "CSS·JS·이미지 다운로드 전체가 뒤로 밀려 페이지 전체가 느려집니다.",
    impactEn: "Every downstream asset fetch is delayed, inflating overall load time and LCP.",
    actionKo: "CDN/엣지 캐싱(`Cache-Control` / ISR)을 적용하고 느린 SSR 데이터베이스 쿼리나 동기 외부 API 호출을 캐시·최적화하세요.",
    actionEn: "Enable CDN/edge caching or static generation, and optimize blocking SSR database/API calls."
  },
  {
    id: "missing-main-landmark",
    severity: "low",
    match: /missing-main-landmark|multiple-main-landmarks/i,
    titleKo: "페이지에 핵심 본문 랜드마크(`<main>`)가 누락되었거나 중복되었습니다",
    titleEn: "Page is missing a single `<main>` landmark region",
    meaningKo: "시맨틱 `<main>`(또는 `role=\"main\"`) 영역이 없거나 2개 이상 중복 선언되어 있습니다.",
    meaningEn: "The document lacks a `<main>` landmark or exposes more than one visible `<main>` landmark (WCAG 1.3.1).",
    impactKo: "스크린 리더와 키보드 사용자가 반복 헤더·네비게이션을 건너뛰어 본문으로 바로 이동하기 어렵습니다.",
    impactEn: "Screen-reader and keyboard users cannot reliably jump straight to primary page content.",
    actionKo: "페이지 핵심 콘텐츠 전체를 단 하나의 `<main>` 태그로 감싸고 헤더·네비게이션은 `<header>`/`<nav>`로 분리하세요.",
    actionEn: "Wrap primary page content inside exactly one `<main>` element and keep navigation inside `<header>`/`<nav>`."
  },
  {
    id: "form-missing-autocomplete",
    severity: "low",
    match: /form-missing-autocomplete|missing-autocomplete|autocomplete-disabled-on-auth/i,
    titleKo: "개인정보·로그인 폼 입력창에 `autocomplete` 속성이 누락되었습니다",
    titleEn: "Personal-data form input is missing a valid `autocomplete` attribute",
    meaningKo: "이메일·비밀번호·전화번호·주소·결제 입력창에 표준 `autocomplete` 힌트가 없거나 인증 필드에 `autocomplete=\"off\"`가 설정되어 있습니다.",
    meaningEn: "An email, password, phone, name, address, or payment `<input>` lacks a valid HTML `autocomplete` token (WCAG 1.3.5).",
    impactKo: "브라우저 자동완성과 비밀번호 관리자가 작동하지 않아 모바일 가입·결제 전환율이 떨어집니다.",
    impactEn: "Password managers and browser autofill fail, creating friction on mobile sign-up and checkout forms.",
    actionKo: "각 입력창에 표준 속성(`autocomplete=\"email\"`, `\"current-password\"`, `\"new-password\"`, `\"tel\"`, `\"name\"`, `\"postal-code\"`)을 추가하세요.",
    actionEn: "Add the standard `autocomplete` attribute (`email`, `current-password`, `new-password`, `tel`, `name`, `postal-code`) to each personal-data input."
  },
  {
    id: "blank-screen",
    severity: "high",
    match: /blank or single-color|blank-capture|LIVE_BLANK/i,
    titleKo: "화면이 완전히 빈(흰) 화면이나 단색으로 멈췄습니다",
    titleEn: "Screen rendered completely blank or single-color",
    meaningKo: "서버 응답은 왔지만 실제 픽셀을 검사해 보니 사용자에게 보이는 UI 내용이 전혀 그려지지 않았습니다.",
    meaningEn: "Pixel analysis found almost 100% uniform color with no visible UI content.",
    impactKo: "방문자에게 하얀 빈 화면만 보여 서비스 장애처럼 느껴집니다.",
    impactEn: "Users see an empty white/black screen instead of your app.",
    actionKo: "콘솔 에러, 로딩 스피너 정지, 또는 CSS 숨김 조건을 먼저 확인하세요.",
    actionEn: "Inspect console errors, stuck loading states, or failed root mounts."
  },
  {
    id: "broken-images",
    severity: "medium",
    match: /broken image|깨진 이미지/i,
    titleKo: "화면에 깨진 이미지가 포함되어 있습니다",
    titleEn: "One or more images failed to load on screen",
    meaningKo: "이미지 파일 경로가 잘못되었거나 외부 이미지 서버가 응답하지 않았습니다.",
    meaningEn: "An `<img>` element finished loading with zero width (`naturalWidth === 0`).",
    impactKo: "깨진 아이콘이 노출되어 브랜드 신뢰도가 떨어집니다.",
    impactEn: "Broken image placeholders degrade visual quality.",
    actionKo: "해당 이미지 파일 경로와 배포 포함 여부를 확인해 주세요.",
    actionEn: "Check the missing image URLs and ensure assets are published."
  },
  {
    id: "cta-occluded",
    severity: "high",
    match: /cta-occluded|occluded CTA|클릭 버튼 가려짐/i,
    titleKo: "핵심 클릭 버튼이 다른 요소에 가려져 누를 수 없습니다",
    titleEn: "An interactive CTA button is covered by another element",
    meaningKo: "배너, 모달, 스티키 바 등 다른 레이어가 버튼 중앙을 덮고 있어 클릭이 가로채집니다.",
    meaningEn: "Another DOM element intercepts pointer hit-testing at the center of the button.",
    impactKo: "사용자가 결제·가입·제출 버튼을 눌러도 반응하지 않아 이탈합니다.",
    impactEn: "Visitors cannot click key call-to-action buttons, breaking conversion flows.",
    actionKo: "겹치는 요소의 z-index나 고정 위치를 조정해 버튼이 완전히 드러나도록 수정하세요.",
    actionEn: "Adjust the overlapping element's z-index or fixed positioning so the CTA is unobstructed."
  },
  {
    id: "text-clipped",
    severity: "medium",
    match: /text-clipped|clipped text|텍스트 잘림/i,
    titleKo: "화면 텍스트나 제목이 컨테이너 밖으로 잘려 보입니다",
    titleEn: "Text or heading is clipped inside its container",
    meaningKo: "좁은 폭에 `overflow: hidden`이 걸려 글자가 끝까지 표시되지 못했습니다.",
    meaningEn: "Element content exceeds its clipped box dimensions (`scrollWidth > clientWidth` or `scrollHeight > clientHeight`).",
    impactKo: "버튼 문구, 가격, 제목이 끊겨 사용자가 내용을 정확히 읽지 못합니다.",
    impactEn: "Users miss critical button labels, pricing, or heading text.",
    actionKo: "줄바꿈 허용, 반응형 여백 축소, 또는 컨테이너 최소 폭 조정을 적용하세요.",
    actionEn: "Allow text wrapping, adjust responsive widths, or tune typography size."
  },
  {
    id: "low-contrast",
    severity: "medium",
    match: /low-contrast|저대비|텍스트 대비 부족/i,
    titleKo: "글자색과 배경색의 대비가 낮아 읽기 어렵습니다 (WCAG 미달)",
    titleEn: "Text contrast against its background is too low to read (WCAG)",
    meaningKo: "배경색(반투명 상위 레이어 포함) 대비 글자색 명도 차이가 WCAG AA 기준(일반 4.5:1, 대형 3.0:1)보다 낮습니다.",
    meaningEn: "Text foreground vs effective background luminance ratio falls below WCAG AA minimums (4.5:1 normal, 3.0:1 large).",
    impactKo: "라이트/다크 모드나 모바일 야외 환경에서 안내 문구와 버튼 글자가 흐려져 읽히지 않습니다.",
    impactEn: "Labels, hints, and buttons become hard or impossible to read in light/dark themes.",
    actionKo: "글자색을 더 진하게 하거나 배경과의 명도 대비를 최소 4.5:1(큰 제목은 3.0:1) 이상으로 조정하세요.",
    actionEn: "Darken or lighten the text/background color tokens to reach at least 4.5:1 (3.0:1 for large text)."
  },
  {
    id: "broken-copy",
    severity: "high",
    match: /broken-copy|깨진 텍스트 토큰|token leak/i,
    titleKo: "화면에 깨진 데이터 문자열(undefined / NaN / [object Object])이 그대로 노출되었습니다",
    titleEn: "Raw runtime placeholder text (undefined / NaN / [object Object]) leaked onto screen",
    meaningKo: "데이터 바인딩이나 숫자 계산이 실패한 값이 방어 처리 없이 사용자 화면 텍스트에 그대로 찍혔습니다.",
    meaningEn: "Unchecked runtime values (`undefined`, `$undefined`, `NaN`, or `[object Object]`) rendered directly into visible UI text.",
    impactKo: "가격·사용자명·요약 정보가 망가져 서비스 신뢰도와 결제 전환율이 즉시 떨어집니다.",
    impactEn: "Broken prices, labels, or names immediately undermine user trust and break flows.",
    actionKo: "해당 셀렉터의 데이터 소스에서 null/undefined/NaN 기본값 처리 및 문자열 직렬화를 수정하세요.",
    actionEn: "Add null/undefined/NaN guards and format objects before rendering text in this component."
  },
  {
    id: "small-target",
    severity: "medium",
    match: /small-target|undersized touch target|터치 타깃 크기 부족/i,
    titleKo: "클릭·터치 영역이 너무 작아 모바일에서 누르기 어렵습니다 (WCAG 2.5.8)",
    titleEn: "Interactive target is smaller than the WCAG 2.5.8 24×24px minimum",
    meaningKo: "버튼이나 링크의 폭 또는 높이가 24px 미만이라 손가락으로 정확히 누르기 어렵습니다.",
    meaningEn: "A button, link, or control is smaller than 24×24 CSS pixels.",
    impactKo: "모바일 사용자가 닫기·메뉴·필터 버튼을 여러 번 헛누르게 되어 이탈합니다.",
    impactEn: "Mobile visitors mis-tap tiny icons and controls, creating frustration.",
    actionKo: "해당 요소에 최소 `min-width: 24px; min-height: 24px` (권장 36–44px) 또는 패딩을 추가하세요.",
    actionEn: "Increase the target size or padding to at least 24×24px (44×44px recommended on mobile)."
  },
  {
    id: "unlabeled-control",
    severity: "medium",
    match: /unlabeled-control|unlabeled interactive control|접근성 라벨 누락/i,
    titleKo: "아이콘 버튼이나 입력창에 접근성 라벨(aria-label)이 빠져 있습니다",
    titleEn: "Interactive control is missing an accessible name (aria-label / label)",
    meaningKo: "텍스트가 없는 아이콘 버튼이나 입력 필드에 `aria-label`, `<label>`, `title`이 전혀 없습니다.",
    meaningEn: "An icon-only button, link, or form input exposes no accessible name to assistive technologies or tests.",
    impactKo: "스크린 리더 사용자와 자동화 테스트가 버튼의 역할을 식별할 수 없습니다.",
    impactEn: "Screen readers and keyboard/assistive tools cannot announce what the control does.",
    actionKo: "아이콘 버튼에는 `aria-label`을, 입력창에는 `<label for=\"...\">`를 추가하세요.",
    actionEn: "Add `aria-label` to icon-only buttons or associate a `<label>` with form inputs."
  },
  {
    id: "dead-link",
    severity: "medium",
    match: /dead-link|dead placeholder link|죽은 플레이스홀더 링크|hash-placeholder|javascript-void/i,
    titleKo: "눌러도 이동하지 않는 가짜 링크(`href=\"#\"` / `javascript:void(0)`)가 남아 있습니다",
    titleEn: "Dead placeholder link (`href=\"#\"`, empty `href`, or `javascript:void(0)`) detected",
    meaningKo: "내비게이션이나 CTA 링크가 실제 경로 대신 빈 `href`, `#`, 또는 `javascript:void(0)` 플레이스홀더로 남아 있습니다.",
    meaningEn: "A visible anchor uses a placeholder target (`#`, empty string, or `javascript:void(0)`) instead of a real route.",
    impactKo: "사용자가 링크나 CTA를 눌러도 페이지가 이동하지 않거나 상단으로만 튀어 미완성 앱처럼 보입니다.",
    impactEn: "Visitors click navigation or CTA links that go nowhere, breaking trust and user journeys.",
    actionKo: "실제 대상 경로(`href=\"/pricing\"` 등)를 연결하거나, 페이지 내 동작이라면 `<button type=\"button\">`으로 교체하세요.",
    actionEn: "Wire the anchor to a real route or replace non-navigational click actions with a semantic `<button type=\"button\">`."
  },
  {
    id: "template-title",
    severity: "medium",
    match: /template-title|starter boilerplate|기본 템플릿 제목/i,
    titleKo: "브라우저 탭 제목(`<title>`)이 기본 템플릿 문구 그대로 남아 있습니다",
    titleEn: "Browser tab `<title>` is still default starter boilerplate",
    meaningKo: "`Vite + React`, `Create Next App`, `Lovable App` 같은 스캐폴딩 기본 제목이 배포 직전까지 수정되지 않았습니다.",
    meaningEn: "The page `<title>` still shows framework or AI-builder starter text such as `Vite + React` or `Create Next App`.",
    impactKo: "브라우저 탭·검색 결과·링크 미리보기(Slack/카카오톡)에 미완성 앱처럼 보입니다.",
    impactEn: "Browser tabs, search snippets, and shared link previews look unfinished and untrustworthy.",
    actionKo: "`index.html` 또는 페이지 메타데이터의 `<title>`을 서비스 이름과 현재 화면 설명으로 교체하세요.",
    actionEn: "Replace `<title>` in `index.html` or route metadata with your real product and page name."
  },
  {
    id: "launch-meta",
    severity: "medium",
    match: /launch-meta|default-favicon|missing-favicon|missing-og-image|localhost-og-image|relative-og-image|missing-description|empty-description/i,
    titleKo: "배포용 메타 태그·공유 카드(`og:image`) 또는 기본 파비콘 설정이 잘못되었습니다",
    titleEn: "Launch metadata, social share image (`og:image`), or favicon needs fixing",
    meaningKo: "Slack·X·카카오톡 링크 미리보기 이미지(`og:image`)가 빠졌거나 `localhost`/상대 경로로 남아 있거나, `vite.svg` 기본 파비콘·빈 설명 태그가 남아 있습니다.",
    meaningEn: "Social preview `og:image` is missing, points to localhost, or uses a relative path, or starter favicon (`vite.svg`) / meta description is misconfigured.",
    impactKo: "외부에 서비스 링크를 공유할 때 썸네일이 깨지거나 검색 결과에 미완성 앱처럼 노출됩니다.",
    impactEn: "Shared links on Slack, X, or chat apps show broken or blank cards and hurt launch credibility.",
    actionKo: "절대 HTTPS `og:image` URL, 고유한 `favicon`, 서비스 설명 `<meta name=\"description\">`을 추가하세요.",
    actionEn: "Set an absolute HTTPS `og:image` URL, a custom favicon, and a concise `<meta name=\"description\">`."
  },
  {
    id: "leaked-secret",
    severity: "high",
    match: /leaked-secret|exposed-client-secret|exposed-service-role-jwt/i,
    titleKo: "클라이언트 코드에 비밀 API 키/시크릿이 노출되었습니다",
    titleEn: "Live secret key or privileged JWT exposed in client code",
    meaningKo: "브라우저에 전달되는 HTML·인라인 스크립트에 라이브 비밀 키(Stripe/AWS/OpenAI/Anthropic/GitHub/Supabase service_role 등)가 포함되어 있습니다.",
    meaningEn: "Rendered HTML or inline scripts expose a live secret key or privileged service_role JWT directly to the browser.",
    impactKo: "누구나 개발자 도구에서 키를 복사해 결제·데이터베이스·LLM 요금을 악용할 수 있는 치명적 보안 사고로 이어집니다.",
    impactEn: "Any visitor can extract the credential from browser DevTools to hijack billing, databases, or private APIs.",
    actionKo: "노출된 키를 즉시 폐기(rotate)하고 클라이언트 코드에서 제거한 뒤 서버 API 라우트와 서버 전용 환경 변수로 옮기세요.",
    actionEn: "Rotate the exposed credential immediately, remove it from client bundles/HTML, and call the API only from a server-side endpoint using server env vars."
  },
  {
    id: "insecure-form",
    severity: "high",
    match: /insecure-form|insecure-http-form-action/i,
    titleKo: "HTTPS 페이지에서 암호화되지 않은 HTTP로 폼을 전송합니다",
    titleEn: "HTTPS page submits a form over plaintext HTTP",
    meaningKo: "보안(HTTPS) 페이지의 `<form action=\"http://...\">`이 입력값을 암호화 없이 전송하도록 설정되어 있습니다.",
    meaningEn: "A form on an HTTPS page points its `action` attribute to a plaintext `http://` endpoint.",
    impactKo: "브라우저가 보안 경고를 띄우며 로그인·이메일·결제 입력값이 네트워크 중간에서 탈취될 수 있습니다.",
    impactEn: "Browsers warn users about insecure submission and form payloads can be intercepted in transit.",
    actionKo: "폼의 `action` URL을 `https://` 엔드포인트 또는 동일 출처 상대 경로로 변경하세요.",
    actionEn: "Update the form `action` URL to `https://` or a same-origin relative path."
  },
  {
    id: "supabase-rls-open",
    severity: "high",
    match: /supabase-rls-open/i,
    titleKo: "Supabase 테이블이 RLS 없이 외부에 공개되어 있습니다",
    titleEn: "Supabase database table is publicly readable without RLS",
    meaningKo: "프런트엔드 공개 `anon` 키만으로 로그인 없이 데이터베이스 테이블 행을 직접 조회할 수 있습니다.",
    meaningEn: "The public frontend `anon` key can query rows directly from a Supabase table without Row-Level Security enforcement.",
    impactKo: "누구나 브라우저 콘솔에서 사용자·주문·개인정보 데이터를 통째로 열람할 수 있는 치명적 데이터 유출 위험이 있습니다.",
    impactEn: "Any anonymous visitor can read user records or sensitive rows directly through PostgREST.",
    actionKo: "Supabase SQL Editor에서 `ALTER TABLE public.\"<table>\" ENABLE ROW LEVEL SECURITY;`를 실행하고 소유자/인증 정책을 추가하세요.",
    actionEn: "Run `ALTER TABLE public.\"<table>\" ENABLE ROW LEVEL SECURITY;` in Supabase SQL Editor and add least-privilege RLS policies."
  },
  {
    id: "exposed-env",
    severity: "high",
    match: /exposed-env/i,
    titleKo: "`/.env` 환경 변수 파일이 웹에 그대로 노출되어 있습니다",
    titleEn: "Environment file `/.env` is publicly downloadable",
    meaningKo: "배포된 웹 서버가 `/.env` 요청에 환경 변수 설정 텍스트를 그대로 응답하고 있습니다.",
    meaningEn: "The web server returned environment variable assignments directly at `/.env`.",
    impactKo: "DB 비밀번호, 결제 키, API 시크릿이 즉시 탈취될 수 있습니다.",
    impactEn: "Database credentials, API secrets, and signing keys can be downloaded by anyone.",
    actionKo: "웹 서버/CDN에서 dotfile(`/.env*`) 접근을 즉시 차단하고 공개 폴더에서 제거한 뒤 모든 시크릿을 재발급(rotate)하세요.",
    actionEn: "Block `/.env*` at the web server/CDN immediately, remove `.env` from public assets, and rotate every secret inside it."
  },
  {
    id: "exposed-git",
    severity: "high",
    match: /exposed-git/i,
    titleKo: "`.git` 저장소 메타데이터가 웹에 노출되어 있습니다",
    titleEn: "`.git` repository metadata is publicly exposed",
    meaningKo: "`/.git/HEAD` 요청이 200 OK로 Git 브랜치 참조를 반환하고 있습니다.",
    meaningEn: "The server exposed `/.git/HEAD` publicly over HTTP.",
    impactKo: "공격자가 전체 소스코드와 과거 커밋 히스토리를 복원할 수 있습니다.",
    impactEn: "Attackers can reconstruct your entire source repository and commit history.",
    actionKo: "정적 배포 산출물에서 `.git` 디렉터리를 제외하고 서버 설정에서 `/.git/*` 접근을 403/404로 차단하세요.",
    actionEn: "Exclude `.git` from deployments and deny HTTP access to `/.git/*`."
  },
  {
    id: "exposed-sourcemap",
    severity: "medium",
    match: /exposed-sourcemap/i,
    titleKo: "프로덕션 JavaScript 소스맵(`*.js.map`)이 공개되어 있습니다",
    titleEn: "Production JavaScript source map (`*.js.map`) is publicly accessible",
    meaningKo: "프로덕션 번들 옆에 `.js.map` 파일이 공개되어 원본 TypeScript/React 코드 구조가 그대로 복원됩니다.",
    meaningEn: "A production `*.js.map` file is served publicly, exposing original client source files.",
    impactKo: "비즈니스 로직, 내부 API 경로, 숨겨진 관리자 라우트 구조가 외부에 노출됩니다.",
    impactEn: "Internal API paths, business logic, and unobfuscated frontend code are exposed to anyone.",
    actionKo: "프로덕션 빌드에서 공개 소스맵 생성을 끄거나(`sourcemap: false` / `hidden`) 에러 트래커에만 비공개 업로드하세요.",
    actionEn: "Disable public source maps in production builds (`sourcemap: false` or `hidden`) and upload them privately to your error tracker."
  },
  {
    id: "missing-security-headers",
    severity: "medium",
    match: /missing-security-headers/i,
    titleKo: "필수 HTTP 보안 헤더(HSTS / 클릭재킹 방어 / nosniff)가 누락되었습니다",
    titleEn: "Baseline HTTP security headers (HSTS / clickjacking / nosniff) are missing",
    meaningKo: "웹 서버 응답에 `Strict-Transport-Security`, `X-Frame-Options`(또는 CSP `frame-ancestors`), `X-Content-Type-Options: nosniff` 헤더가 빠져 있습니다.",
    meaningEn: "The HTTPS document response omits HSTS, clickjacking defense, or `X-Content-Type-Options: nosniff`.",
    impactKo: "로그인·결제 페이지가 악성 iframe에 삽입(클릭재킹)되거나 다운그레이드·MIME 스니핑 공격에 노출될 수 있습니다.",
    impactEn: "Login and checkout pages can be framed for clickjacking or downgraded on untrusted networks.",
    actionKo: "`vercel.json`, `next.config.mjs`의 `headers()`, 또는 리버스 프록시에 `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`를 추가하세요.",
    actionEn: "Configure `Strict-Transport-Security`, `X-Frame-Options: DENY`, and `X-Content-Type-Options: nosniff` in `vercel.json`, `next.config.mjs`, or your web server."
  },
  {
    id: "insecure-cookie",
    severity: "high",
    match: /insecure-cookie|auth-cookie-missing-/i,
    titleKo: "로그인·세션 쿠키에 보안 속성(`HttpOnly`/`Secure`/`SameSite`)이 빠져 있습니다",
    titleEn: "Authentication/session cookie is missing `HttpOnly`, `Secure`, or `SameSite` flags",
    meaningKo: "인증·세션 쿠키가 자바스크립트(`document.cookie`)나 평문 HTTP·크로스 사이트 요청에 노출되도록 설정되어 있습니다.",
    meaningEn: "A session or auth token cookie omits mandatory browser protection flags (`HttpOnly`, `Secure`, `SameSite`).",
    impactKo: "XSS 스크립트나 CSRF 공격으로 사용자 계정이 즉시 탈취될 수 있습니다.",
    impactEn: "Session tokens can be stolen via XSS or abused via cross-site request forgery.",
    actionKo: "서버의 `Set-Cookie` 설정에 `HttpOnly; Secure; SameSite=Lax` 옵션을 반드시 추가하세요.",
    actionEn: "Set `HttpOnly; Secure; SameSite=Lax` on every session and authentication cookie."
  },
  {
    id: "noindex-block",
    severity: "high",
    match: /noindex-block/i,
    titleKo: "검색 색인 차단(`noindex`) 메타 태그가 남아 있습니다",
    titleEn: "Search engine indexing is blocked by `noindex`",
    meaningKo: "`<meta name=\"robots\" content=\"...noindex...\">`가 설정되어 Google/Naver 검색 결과에서 페이지가 제외됩니다.",
    meaningEn: "A `robots` or `googlebot` meta tag contains `noindex`, blocking search crawlers.",
    impactKo: "배포 후에도 검색 유입이 전혀 발생하지 않습니다.",
    impactEn: "The deployed site will be excluded from search engine results.",
    actionKo: "프로덕션 배포 시 `noindex`를 제거하거나 `index, follow`로 변경하세요.",
    actionEn: "Remove `noindex` from `<meta name=\"robots\">` for production releases."
  },
  {
    id: "robots-disallow-all",
    severity: "high",
    match: /robots-disallow-all/i,
    titleKo: "`/robots.txt`가 사이트 전체 검색 색인을 차단(`Disallow: /`)하고 있습니다",
    titleEn: "`/robots.txt` blocks all search crawlers (`User-agent: *` + `Disallow: /`)",
    meaningKo: "사이트 루트의 `/robots.txt` 파일에 스테이징용 `Disallow: /` 규칙이 그대로 남아 있어 Google·Naver·AI 검색엔진이 모든 페이지를 색인에서 제외합니다.",
    meaningEn: "The root `/robots.txt` file contains `User-agent: *` with `Disallow: /`, instructing Google, Bing, and AI crawlers to de-index the entire site.",
    impactKo: "출시 후에도 브랜드명이나 서비스 URL이 검색 결과에서 완전히 사라질 수 있습니다.",
    impactEn: "Organic search traffic and AI search citations drop to zero until the rule is fixed.",
    actionKo: "`public/robots.txt`(또는 Next.js `app/robots.ts`)를 `User-agent: *\\nAllow: /`로 수정하고 `Sitemap: https://...`을 추가하세요.",
    actionEn: "Update `public/robots.txt` (or Next.js `app/robots.ts`) to `User-agent: *\\nAllow: /` and add your production `Sitemap:` URL."
  },
  {
    id: "missing-canonical",
    severity: "medium",
    match: /missing-canonical/i,
    titleKo: "표준 URL(`<link rel=\"canonical\">`) 태그가 누락되었습니다",
    titleEn: "Missing `<link rel=\"canonical\">` tag",
    meaningKo: "공개 페이지 `<head>`에 정규 URL을 지정하는 `canonical` 링크가 없습니다.",
    meaningEn: "The public page `<head>` omits `<link rel=\"canonical\">`.",
    impactKo: "UTM 파라미터나 도메인 변형에 의해 검색 엔진이 중복 페이지로 오인할 수 있습니다.",
    impactEn: "Search engines may split ranking signals across duplicate URL variants.",
    actionKo: "`<head>`에 `<link rel=\"canonical\" href=\"https://...\">`를 추가하세요.",
    actionEn: "Add `<link rel=\"canonical\" href=\"https://...\">` inside `<head>`."
  },
  {
    id: "heading-hierarchy",
    severity: "medium",
    match: /heading-hierarchy|skipped-heading-level|multiple-h1/i,
    titleKo: "제목 태그(`<h1>`~`<h6>`) 계층 구조가 깨졌습니다",
    titleEn: "Broken heading hierarchy (`<h1>`-`<h6>`)",
    meaningKo: "화면에 표시되는 제목이 단계(`h1` → `h3`)를 건너뛰거나 `<h1>`이 2개 이상 존재합니다.",
    meaningEn: "Visible headings skip hierarchy levels (e.g. `h1` to `h3`) or multiple visible `<h1>` tags exist.",
    impactKo: "스크린 리더 목차 탐색과 검색 엔진의 문서 구조 파악을 방해합니다.",
    impactEn: "Screen reader outline navigation and search engine document structure parsing degrade.",
    actionKo: "페이지당 하나의 `<h1>`만 두고 `h1` → `h2` → `h3` 순서로 단계를 지키세요.",
    actionEn: "Keep one visible `<h1>` and increment heading levels sequentially without skipping."
  },
  {
    id: "missing-html-lang",
    severity: "medium",
    match: /missing-html-lang/i,
    titleKo: "`<html lang>` 언어 속성이 누락되었습니다",
    titleEn: "Missing `<html lang>` attribute",
    meaningKo: "루트 `<html>` 요소에 `lang=\"ko\"` 또는 `lang=\"en\"` 속성이 비어 있거나 선언되지 않았습니다.",
    meaningEn: "The root `<html>` element has no non-empty `lang` attribute.",
    impactKo: "스크린 리더 음성 엔진이 잘못된 언어로 읽고 브라우저 자동 번역이 오작동합니다.",
    impactEn: "Screen readers cannot pick the right pronunciation profile and WCAG 3.1.1 fails.",
    actionKo: "`<html lang=\"ko\">` 또는 `<html lang=\"en\">`처럼 기본 언어 코드를 지정하세요.",
    actionEn: "Set `<html lang=\"en\">` (or your page's primary ISO language code) on the root element."
  },
  {
    id: "missing-alt",
    severity: "medium",
    match: /missing-alt|missing alt attribute/i,
    titleKo: "이미지에 대체 텍스트(`alt`) 속성이 빠져 있습니다",
    titleEn: "Visible image is missing an `alt` attribute",
    meaningKo: "화면에 표시되는 의미 있는 `<img>` 요소에 `alt` 속성이 선언되지 않았습니다.",
    meaningEn: "A visible non-decorative `<img>` element has no `alt` attribute.",
    impactKo: "스크린 리더 사용자가 이미지 내용을 알 수 없고, 이미지 로딩 실패 시 빈 깨진 아이콘만 보입니다.",
    impactEn: "Screen reader users cannot understand the image, and broken loads show no fallback text.",
    actionKo: "내용을 설명하는 `alt=\"...\"`를 추가하거나, 순수 장식용 이미지라면 `alt=\"\"`를 명시하세요.",
    actionEn: "Add descriptive `alt=\"...\"` text, or explicitly set `alt=\"\"` for purely decorative images."
  },
  {
    id: "focus-outline",
    severity: "medium",
    match: /focus-outline|inline-outline-none|css-focus-outline-none/i,
    titleKo: "키보드 포커스 테두리(`outline: none`)가 대체 표시 없이 제거되었습니다",
    titleEn: "Keyboard focus outline removed without a visible replacement",
    meaningKo: "버튼·링크·입력창에 `outline: none`이 적용되었는데 `box-shadow`나 `:focus-visible` 대체 링이 없습니다.",
    meaningEn: "A focusable control sets `outline: none` / `0` with no visible `box-shadow` or `:focus-visible` ring.",
    impactKo: "키보드(`Tab`) 사용자가 현재 어느 버튼에 포커스가 있는지 볼 수 없어 WCAG 접근성 기준을 위반합니다.",
    impactEn: "Keyboard users cannot see which control is focused, failing WCAG focus-visible requirements.",
    actionKo: "`outline: none`을 제거하거나 `:focus-visible { outline: 2px solid ...; box-shadow: ...; }` 스타일을 추가하세요.",
    actionEn: "Restore the default outline or add a clear `:focus-visible` outline or `box-shadow` ring."
  },
  {
    id: "keyboard-trap",
    severity: "high",
    match: /keyboard-trap|focus-stuck|no-reachable-controls/i,
    titleKo: "키보드 `Tab` 포커스가 특정 요소에 갇히거나 컨트롤에 도달할 수 없습니다",
    titleEn: "Keyboard Tab navigation is trapped or cannot reach interactive controls",
    meaningKo: "실제 `Tab` 키를 반복 입력했을 때 포커스가 다음 요소로 이동하지 않거나(`focus-stuck`), 보이는 버튼·링크에 전혀 도달하지 못했습니다.",
    meaningEn: "Pressing `Tab` repeatedly gets stuck on one element (`focus-stuck`) or fails to reach any visible interactive control.",
    impactKo: "키보드 및 스크린 리더 사용자가 페이지 탐색이나 모달 탈출을 할 수 없어 치명적인 WCAG 2.1.2 위반에 해당합니다.",
    impactEn: "Keyboard and assistive-technology users are trapped and cannot navigate the page, violating WCAG 2.1.2.",
    actionKo: "`keydown` 핸들러에서 `Tab`의 `preventDefault()`를 제거하고, 모달 닫기/포커스 복귀 경로를 보장하세요.",
    actionEn: "Remove `Tab` `preventDefault()` traps and ensure focus moves cleanly across interactive controls and can exit modals."
  },
  {
    id: "git-stale",
    severity: "medium",
    match: /STALE_REVERIFY_REQUIRED|code changed|검증 이후 코드가 변경/i,
    titleKo: "이 캡처를 찍은 뒤에 코드가 수정되어 최신 증거가 아닙니다",
    titleEn: "Code changed after this capture — evidence is stale",
    meaningKo: "캡처 당시의 코드 지문(Git SHA)과 현재 폴더의 코드가 서로 다릅니다.",
    meaningEn: "The repository's Git commit or working-tree hash no longer matches the capture.",
    impactKo: "지금 보는 스크린샷은 수정 전 화면일 수 있어 최종 승인 근거로 쓰면 위험합니다.",
    impactEn: "The screenshots may reflect older code rather than what is about to ship.",
    actionKo: "최신 코드 상태에서 화면 검증을 한 번 더 실행해 새 보고서를 받아주세요.",
    actionEn: "Re-run ProofRun verification on the latest code before approving."
  },
  {
    id: "missing-media",
    severity: "high",
    match: /referenced screenshot file|스크린샷 파일|NO_RUNTIME_MEDIA/i,
    titleKo: "보고서가 가리키는 실제 스크린샷 파일이 빠져 있습니다",
    titleEn: "Referenced screenshot file is missing or unreadable",
    meaningKo: "증거 기록(evidence.json)에는 화면이 있다고 적혀 있지만 실제 PNG 파일을 찾지 못했습니다.",
    meaningEn: "The manifest points to an image path that does not exist inside the bundle.",
    impactKo: "눈으로 확인할 실제 화면 증거가 누락되어 승인할 수 없습니다.",
    impactEn: "Reviewers cannot visually verify this step.",
    actionKo: "스크린샷 폴더와 함께 다시 패키징하거나 `proofrun report`로 단일 HTML을 생성해 주세요.",
    actionEn: "Re-capture or bundle with `proofrun report` to inline PNG files."
  },
  {
    id: "playwright-missing",
    severity: "low",
    match: /requires Playwright|playwright install/i,
    titleKo: "자동 화면 캡처용 브라우저(Playwright)가 아직 설치되지 않았습니다",
    titleEn: "Optional Chromium capture engine (Playwright) is not installed yet",
    meaningKo: "ProofRun 코어는 설치 없이 동작하지만, 실제 웹사이트를 열어 찍으려면 Playwright가 한 번 필요합니다.",
    meaningEn: "Playwright + Chromium is an optional dependency needed only for live browser captures.",
    impactKo: "실제 URL 캡처(`check`/`journey`)를 실행하려면 1회 설치가 필요합니다.",
    impactEn: "Live URL capture cannot launch Chromium until Playwright is installed.",
    actionKo: "`npm install -D playwright && npx playwright install chromium` 한 줄을 실행해 주세요.",
    actionEn: "Run `npm install -D playwright && npx playwright install chromium` once."
  }
];

export function translateDiagnostic(rawText, { source = "runtime", url = null } = {}) {
  const raw = String(rawText ?? "").trim();
  for (const rule of RULES) {
    if (rule.match.test(raw)) {
      return {
        id: rule.id,
        severity: rule.severity,
        source,
        url,
        titleKo: rule.titleKo,
        titleEn: rule.titleEn,
        meaningKo: rule.meaningKo,
        meaningEn: rule.meaningEn,
        impactKo: rule.impactKo,
        impactEn: rule.impactEn,
        actionKo: rule.actionKo,
        actionEn: rule.actionEn,
        raw
      };
    }
  }
  return {
    id: "generic-technical",
    severity: "medium",
    source,
    url,
    titleKo: "기술적인 오류가 감지되었습니다 (원문 확인 권장)",
    titleEn: "Technical diagnostic detected (inspect raw detail)",
    meaningKo: "실행 중 자동 분류되지 않은 기술 메시지가 기록되었습니다.",
    meaningEn: "An unrecognized technical error or warning was captured during verification.",
    impactKo: "화면 동작에 영향을 줄 수 있으므로 담당자 확인이 필요합니다.",
    impactEn: "This may affect runtime behavior and should be reviewed by an engineer.",
    actionKo: "아래 '기술 원문'을 복사해 개발자에게 전달하면 바로 원인을 찾을 수 있습니다.",
    actionEn: "Share the raw technical line below with the engineer for diagnosis.",
    raw
  };
}

export function explainEvidenceModel({
  kind = null,
  pillars = null,
  targetUrl = null,
  shipDecision = null,
  steps = [],
  consoleEvents = [],
  networkFailures = [],
  freshness = null
} = {}) {
  const findings = [];
  const seen = new Set();
  const pushUnique = (item) => {
    const key = `${item.id}:${item.source}:${item.url ?? ""}:${item.raw.slice(0, 80)}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(item);
  };

  if (freshness?.status === "STALE") {
    pushUnique(translateDiagnostic("STALE_REVERIFY_REQUIRED", { source: "git" }));
  }

  if (kind === "proofrun-ship-check" && Array.isArray(pillars)) {
    for (const pillar of pillars) {
      const status = String(pillar?.status ?? "").toUpperCase();
      if (status !== "FAIL" && status !== "WARN") continue;
      const isFail = status === "FAIL";
      const labelKo = pillar.labelKo || pillar.id;
      const labelEn = pillar.labelEn || pillar.id;
      const detailKo = pillar.detailKo || `${pillar.issueCount ?? 0}건 감지`;
      const detailEn = pillar.detailEn || `${pillar.issueCount ?? 0} issue(s) detected`;
      const raw = `${pillar.id} (${status}): ${detailEn}`;
      pushUnique({
        id: `ship-pillar-${pillar.id}`,
        severity: isFail ? "blocker" : "minor",
        source: "ship",
        url: targetUrl ?? null,
        titleKo: `${labelKo} (${status})`,
        titleEn: `${labelEn} (${status})`,
        meaningKo: detailKo,
        meaningEn: detailEn,
        impactKo: isFail
          ? "통합 출시 게이트(DO_NOT_SHIP)가 차단되어 배포 전 수정이 필요합니다."
          : "경고 항목이 있어 배포 전 확인을 권장합니다.",
        impactEn: isFail
          ? `Blocks the ship gate (${shipDecision || "DO_NOT_SHIP"}) until resolved before release.`
          : "Recommended to review before production launch.",
        actionKo: `proofrun fix-prompt 또는 ship.html에서 '${labelKo}' 상세 원인을 확인하고 수정 후 다시 검증하세요.`,
        actionEn: `Inspect '${labelEn}' details in ship.html or run proofrun fix-prompt, fix the underlying issues, and re-run ship check.`,
        raw
      });
    }
  }

  for (const step of steps) {
    if (step.media?.pixelCheck?.isBlank) {
      pushUnique(
        translateDiagnostic(
          `Blank or single-color screen (${step.label}): dominantColorRatio=${(step.media.pixelCheck.dominantColorRatio * 100).toFixed(1)}% luminanceStdDev=${step.media.pixelCheck.luminanceStdDev}`,
          { source: "pixel", url: step.url }
        )
      );
    } else if (step.media?.mediaMissing) {
      pushUnique(
        translateDiagnostic(`Missing referenced screenshot file: ${step.media.screenshotPath ?? step.label}`, {
          source: "media",
          url: step.url
        })
      );
    }
    if (step.brokenImages > 0) {
      pushUnique(
        translateDiagnostic(`${step.brokenImages} broken image(s) on ${step.label}`, {
          source: "dom",
          url: step.url
        })
      );
    }
    if (step.domAudit?.occludedCount > 0) {
      const first = step.domAudit.occludedCtas?.[0];
      const detail = first
        ? `cta-occluded: ${first.selector} covered by ${first.occludedBy}`
        : `cta-occluded: ${step.domAudit.occludedCount} occluded CTA(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    if (step.domAudit?.clippedCount > 0) {
      const first = step.domAudit.clippedElements?.[0];
      const detail = first
        ? `text-clipped: ${first.selector} overflow +${first.overflowPx}px (${first.axis})`
        : `text-clipped: ${step.domAudit.clippedCount} clipped text element(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    if (step.domAudit?.lowContrastCount > 0) {
      const first = step.domAudit.lowContrastElements?.[0];
      const detail = first
        ? `low-contrast: ${first.selector} ratio ${first.contrastRatio}:1 < ${first.requiredRatio}:1 (${first.foreground} on ${first.background})`
        : `low-contrast: ${step.domAudit.lowContrastCount} low-contrast text element(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    if (step.domAudit?.brokenCopyCount > 0) {
      const first = step.domAudit.brokenCopyElements?.[0];
      const detail = first
        ? `broken-copy: ${first.selector} leaked "${first.token}" in "${first.text}"`
        : `broken-copy: ${step.domAudit.brokenCopyCount} broken text token leak(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    if (step.domAudit?.smallTargetCount > 0) {
      const first = step.domAudit.smallTargets?.[0];
      const detail = first
        ? `small-target: ${first.selector} size ${first.width}x${first.height}px < ${first.minPx ?? 24}x${first.minPx ?? 24}px`
        : `small-target: ${step.domAudit.smallTargetCount} undersized touch target(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    if (step.domAudit?.unlabeledControlCount > 0) {
      const first = step.domAudit.unlabeledControls?.[0];
      const detail = first
        ? `unlabeled-control: ${first.selector} (${first.role}) missing accessible name`
        : `unlabeled-control: ${step.domAudit.unlabeledControlCount} unlabeled interactive control(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    if (step.domAudit?.launchMetaIssueCount > 0) {
      const first = step.domAudit.launchMetaIssues?.[0];
      const detail = first
        ? `launch-meta: ${first.selector} (${first.reason})${first.value ? ` value="${first.value}"` : ""}`
        : `launch-meta: ${step.domAudit.launchMetaIssueCount} launch metadata issue(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    if (step.domAudit?.seoStructureCount > 0) {
      const first = step.domAudit.seoStructureIssues?.[0];
      const detail = first
        ? `${first.kind}: ${first.selector} (${first.reason})${first.value ? ` value="${first.value}"` : ""}`
        : `noindex-block: ${step.domAudit.seoStructureCount} SEO/structure issue(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    if (step.domAudit?.missingAltCount > 0) {
      const first = step.domAudit.missingAltImages?.[0];
      const detail = first
        ? `missing-alt: ${first.selector}${first.src ? ` src="${first.src}"` : ""} missing alt attribute`
        : `missing-alt: ${step.domAudit.missingAltCount} image(s) missing alt attribute on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    if (step.domAudit?.missingFocusOutlineCount > 0) {
      const first = step.domAudit.missingFocusOutlines?.[0];
      const detail = first
        ? `focus-outline: ${first.selector} (${first.reason})`
        : `focus-outline: ${step.domAudit.missingFocusOutlineCount} control(s) missing focus outline on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    const kbTrapCount = Number(step.domAudit?.keyboardTrapCount ?? step.keyboardTrapCount ?? 0);
    if (kbTrapCount > 0) {
      const kbTraps = step.domAudit?.keyboardTraps ?? step.keyboardTraps;
      const first = kbTraps?.[0];
      const detail = first
        ? `keyboard-trap: ${first.selector} (${first.reason})`
        : `keyboard-trap: ${kbTrapCount} keyboard focus trap(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    if (step.domAudit?.heavyAssetCount > 0) {
      const first = step.domAudit.heavyAssets?.[0];
      const detail = first
        ? `heavy-asset: ${first.resourceType} ${first.url} is ${first.bytes} bytes`
        : `heavy-asset: ${step.domAudit.heavyAssetCount} oversized asset(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    if (step.domAudit?.mixedContentCount > 0) {
      const first = step.domAudit.mixedContentItems?.[0];
      const detail = first
        ? `mixed-content: ${first.url} (${first.source})`
        : `mixed-content: ${step.domAudit.mixedContentCount} insecure HTTP resource(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    const leakedSecretCount = Number(step.domAudit?.leakedSecretCount ?? step.leakedSecretCount ?? 0);
    if (leakedSecretCount > 0) {
      const leakedSecrets = step.domAudit?.leakedSecrets ?? step.leakedSecrets;
      const first = leakedSecrets?.[0];
      const detail = first
        ? `leaked-secret: ${first.provider} in ${first.source} (${first.masked})`
        : `leaked-secret: ${leakedSecretCount} client secret(s) exposed on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    const insecureFormCount = Number(step.domAudit?.insecureFormCount ?? step.insecureFormCount ?? 0);
    if (insecureFormCount > 0) {
      const insecureForms = step.domAudit?.insecureForms ?? step.insecureForms;
      const first = insecureForms?.[0];
      const detail = first
        ? `insecure-form: ${first.selector} posts over plaintext ${first.action}`
        : `insecure-form: ${insecureFormCount} insecure HTTP form action(s) on ${step.label}`;
      pushUnique(translateDiagnostic(detail, { source: "dom", url: step.url }));
    }
    const securityProbes = Array.isArray(step.domAudit?.securityProbes) ? step.domAudit.securityProbes : [];
    for (const probe of securityProbes) {
      const detail = `${probe.kind}: ${probe.target} (${probe.endpoint || probe.reason || ""})`;
      pushUnique(translateDiagnostic(detail, { source: "security", url: step.url }));
    }
    if (step.error && !step.media?.pixelCheck?.isBlank) {
      pushUnique(translateDiagnostic(step.error, { source: "step", url: step.url }));
    }
  }

  for (const net of networkFailures) {
    const raw = `${net.error ?? "requestfailed"} — ${net.url ?? ""}`.trim();
    pushUnique(translateDiagnostic(raw, { source: "network", url: net.url ?? null }));
  }

  for (const c of consoleEvents) {
    const kind = String(c?.type ?? "").toLowerCase();
    if (kind === "error" || kind === "pageerror") {
      pushUnique(translateDiagnostic(c.text ?? "Console error", { source: "console" }));
    }
  }

  return findings;
}

export function formatExplanationsText(findings, { lang = "ko" } = {}) {
  const isKo = lang !== "en";
  if (!findings.length) {
    return isKo
      ? "감지된 오류나 경고가 없습니다. 모든 화면과 검사 항목이 정상입니다.\n"
      : "No technical issues detected. All captured screens and checks passed.\n";
  }
  const lines = [
    isKo ? `ProofRun 쉬운 말 해설 (${findings.length}건)` : `ProofRun Plain-Language Explanations (${findings.length})`,
    ""
  ];
  findings.forEach((f, idx) => {
    lines.push(`${idx + 1}. [${f.severity.toUpperCase()}] ${isKo ? f.titleKo : f.titleEn}`);
    lines.push(`   ${isKo ? "뜻" : "Meaning"}: ${isKo ? f.meaningKo : f.meaningEn}`);
    lines.push(`   ${isKo ? "영향" : "Impact"}: ${isKo ? f.impactKo : f.impactEn}`);
    lines.push(`   ${isKo ? "권장 조치" : "Next step"}: ${isKo ? f.actionKo : f.actionEn}`);
    lines.push(`   ${isKo ? "기술 원문" : "Raw"}: ${f.raw}`);
    lines.push("");
  });
  return lines.join("\n");
}
