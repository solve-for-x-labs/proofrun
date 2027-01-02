export type Verdict = "PASS" | "FAIL";
export type NetworkThrottlePreset = "none" | "4g" | "fast-3g" | "slow-3g" | "offline";
export type RunStatus = "PASSED" | "FAILED";
export type Lang = "ko" | "en";
export type ColorScheme = "light" | "dark";
export type TargetAiTool = "universal" | "cursor" | "lovable" | "v0" | "claude-code";
export type HealthGrade = "A" | "B" | "C" | "F";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DiffRegion extends Rect {
  diffPixels: number;
  share: number;
  band: "top" | "middle" | "bottom";
}

export interface RegionSummary {
  top: number;
  middle: number;
  bottom: number;
}

export interface ClippedElement {
  tag: string;
  selector: string;
  text: string;
  axis: "x" | "y" | "xy";
  overflowPx: number;
  rect: Rect;
}

export interface OccludedCta {
  tag: string;
  selector: string;
  text: string;
  occludedBy: string;
  rect: Rect;
}

export interface LowContrastElement {
  tag: string;
  selector: string;
  text: string;
  contrastRatio: number;
  requiredRatio: number;
  isLargeText: boolean;
  fontSizePx: number;
  foreground: string;
  background: string;
  rect: Rect;
}

export interface BrokenCopyElement {
  tag: string;
  selector: string;
  token: string;
  text: string;
  rect: Rect;
}

export interface SmallTargetElement {
  tag: string;
  selector: string;
  text: string;
  width: number;
  height: number;
  minPx: number;
  rect: Rect;
}

export interface UnlabeledControlElement {
  tag: string;
  selector: string;
  role: string;
  rect: Rect;
}

export interface DeadLinkElement {
  tag: string;
  selector: string;
  text: string;
  href: string;
  reason: "empty-href" | "hash-placeholder" | "javascript-void";
  rect: Rect;
}

export interface LaunchMetaIssue {
  check: string;
  selector: string;
  value: string;
  reason:
    | "default-favicon"
    | "missing-favicon"
    | "missing-description"
    | "empty-description"
    | "missing-og-image"
    | "localhost-og-image"
    | "relative-og-image";
}

export interface MissingAltImage {
  tag: string;
  selector: string;
  src?: string;
  rect: Rect;
}

export interface MissingFocusOutlineElement {
  tag: string;
  selector: string;
  text?: string;
  reason: "inline-outline-none" | "css-focus-outline-none";
  rect: Rect;
}

export interface KeyboardTrapElement {
  tag: string;
  selector: string;
  text?: string;
  reason: "focus-stuck" | "no-reachable-controls";
  tabCount?: number;
  bbox?: Rect | null;
}

export interface HeavyAssetElement {
  url: string;
  resourceType: "image" | "script";
  bytes: number;
  thresholdBytes: number;
  basis: "transfer" | "decoded";
}

export interface MixedContentItem {
  url: string;
  source: "resource" | "dom";
}

export type FlowStep =
  | string
  | { action: "click"; selector: string }
  | { action: "fill"; selector: string; value: string }
  | { action: "wait"; ms: number }
  | { action: "assert-text"; selector?: string; text: string };

export interface CookieInput {
  name: string;
  value: string;
  url?: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}

export interface SeoStructureIssue {
  kind: "noindex-block" | "missing-canonical" | "heading-hierarchy" | "missing-html-lang";
  selector: string;
  value?: string;
  reason: string;
}

export interface DomAudit {
  clippedCount: number;
  occludedCount: number;
  lowContrastCount?: number;
  brokenCopyCount?: number;
  smallTargetCount?: number;
  unlabeledControlCount?: number;
  deadLinkCount?: number;
  launchMetaIssueCount?: number;
  seoStructureCount?: number;
  missingAltCount?: number;
  missingFocusOutlineCount?: number;
  keyboardTrapCount?: number;
  heavyAssetCount?: number;
  mixedContentCount?: number;
  leakedSecretCount?: number;
  insecureFormCount?: number;
  supabaseDetected?: boolean;
  supabaseProjectUrl?: string | null;
  securityProbeCount?: number;
  clippedElements: ClippedElement[];
  occludedCtas: OccludedCta[];
  lowContrastElements?: LowContrastElement[];
  brokenCopyElements?: BrokenCopyElement[];
  smallTargets?: SmallTargetElement[];
  unlabeledControls?: UnlabeledControlElement[];
  deadLinks?: DeadLinkElement[];
  launchMetaIssues?: LaunchMetaIssue[];
  seoStructureIssues?: SeoStructureIssue[];
  missingAltImages?: MissingAltImage[];
  missingFocusOutlines?: MissingFocusOutlineElement[];
  keyboardTraps?: KeyboardTrapElement[];
  heavyAssets?: HeavyAssetElement[];
  mixedContentItems?: MixedContentItem[];
  leakedSecrets?: Array<{ provider: string; source: string; masked: string; reason: string }>;
  insecureForms?: Array<{ selector: string; action: string; hasSensitiveField?: boolean; reason: string }>;
  securityProbes?: SecurityProbeFinding[];
  missingSecurityHeaderCount?: number;
  missingSecurityHeaders?: MissingSecurityHeaderFinding[];
  securityHeaders?: SecurityHeadersSummary;
  insecureCookieCount?: number;
  insecureCookies?: InsecureCookieFinding[];
  robotsDisallowAll?: boolean;
  launchReadiness?: LaunchReadinessSummary;
  socialPreview?: SocialPreviewMetadata | null;
  missingAutocompleteCount?: number;
  missingAutocompleteInputs?: MissingAutocompleteInput[];
  webVitals?: WebVitalsMetrics;
}

export interface SecurityHeadersSummary {
  inspected: boolean;
  grade: "A" | "B" | "C" | "F" | null;
  present: string[];
  missing: string[];
  hasHsts: boolean;
  hasCsp: boolean;
  hasClickjackingDefense: boolean;
  hasNosniff: boolean;
  hasReferrerPolicy: boolean;
}

export interface MissingSecurityHeaderFinding {
  header: string;
  reason: string;
  recommendedValue: string;
}

export interface InsecureCookieFinding {
  name: string;
  missingFlags: string[];
  reason: string;
}

export interface LaunchReadinessSummary {
  inspected: boolean;
  hasRobotsTxt: boolean;
  blocksAllCrawlers: boolean;
  hasSitemapDirective: boolean;
  hasLlmsTxt: boolean;
}

export interface SocialPreviewMetadata {
  title: string;
  description: string;
  image: string | null;
  resolvedImage: string | null;
  twitterCard: string | null;
  siteName: string | null;
  canonical: string | null;
  host: string;
  imageStatus: "ready" | "missing" | "localhost" | "relative";
  ready: boolean;
}

export function buildSocialPreview(input?: {
  pageUrl?: string;
  docTitle?: string | null;
  ogTitle?: string | null;
  twitterTitle?: string | null;
  description?: string | null;
  ogDescription?: string | null;
  twitterDescription?: string | null;
  ogImage?: string | null;
  twitterImage?: string | null;
  twitterCard?: string | null;
  ogSiteName?: string | null;
  canonicalHref?: string | null;
}): SocialPreviewMetadata;

export function buildOgFixMetaTags(
  socialPreview?: Partial<SocialPreviewMetadata> | null,
  options?: { pageUrl?: string }
): string;

export interface WebVitalsMetrics {
  lcpMs: number | null;
  lcpElement: string | null;
  lcpTag: string | null;
  lcpLazyLoaded: boolean;
  lcpFetchPriority: string | null;
  lcpRect?: Rect;
  ttfbMs: number | null;
}

export interface MissingAutocompleteInput {
  selector: string;
  inputType: string;
  currentAutocomplete: string | null;
  suggestedAutocomplete: string;
  reason: "missing-autocomplete" | "autocomplete-disabled-on-auth";
  rect?: Rect;
}

export interface SecurityProbeFinding {
  kind: "supabase-rls-open" | "exposed-env" | "exposed-git" | "exposed-sourcemap";
  target: string;
  endpoint: string;
  columnsCount?: number;
  approxCount?: number;
  varCount?: number;
  reason: string;
}

export interface SupabaseClientConfig {
  detected: boolean;
  projectUrl: string | null;
  anonKey: string | null;
  maskedKey: string | null;
  source: string | null;
}

export type SurfaceIssueKind =
  | "blank"
  | "overflow"
  | "broken-image"
  | "cta-occluded"
  | "text-clipped"
  | "low-contrast"
  | "broken-copy"
  | "small-target"
  | "unlabeled-control"
  | "dead-link"
  | "launch-meta"
  | "noindex-block"
  | "robots-disallow-all"
  | "missing-canonical"
  | "heading-hierarchy"
  | "missing-html-lang"
  | "missing-main-landmark"
  | "form-missing-autocomplete"
  | "missing-alt"
  | "focus-outline"
  | "keyboard-trap"
  | "heavy-asset"
  | "mixed-content"
  | "leaked-secret"
  | "insecure-form"
  | "supabase-rls-open"
  | "exposed-env"
  | "exposed-git"
  | "exposed-sourcemap"
  | "missing-security-headers"
  | "insecure-cookie"
  | "csp-violation"
  | "template-title"
  | "cls-shift"
  | "lcp-slow"
  | "lcp-lazy-loaded"
  | "ttfb-slow"
  | "hydration-mismatch"
  | "step-error"
  | "network"
  | "console"
  | "diff-threshold";

export interface SurfaceIssue {
  kind: SurfaceIssueKind;
  titleKo: string;
  titleEn: string;
  raw: string;
}

export interface DefectAnnotation {
  index: number;
  kind: SurfaceIssueKind;
  severity: "blocker" | "major" | "minor";
  selector: string;
  labelKo: string;
  labelEn: string;
  rect: Rect;
}

export interface AnnotatedPngResult {
  pngBuffer: Uint8Array;
  width: number;
  height: number;
  annotationCount: number;
  annotations: DefectAnnotation[];
}

export interface ProofSurface {
  id: string;
  labelKo?: string;
  labelEn?: string;
  viewport?: { width: number; height: number };
  ok: boolean;
  diffPixels: number;
  aaPixels?: number;
  totalPixels: number;
  diffRatio: number;
  diffPercent: number;
  diffBounds?: Rect | null;
  diffRegions?: DiffRegion[];
  regionSummary?: RegionSummary | null;
  sameDimensions?: boolean;
  afterBlank?: boolean;
  overflowPx?: number;
  brokenImages?: number;
  cls?: number;
  domAudit?: DomAudit;
  issues: SurfaceIssue[];
  annotations?: DefectAnnotation[];
  diffScreenshot?: string | null;
  annotatedScreenshot?: string | null;
}

export interface ProofFingerprint {
  gitHead?: string | null;
  gitBranch?: string | null;
  dirty?: boolean;
  workingTreeSha256?: string | null;
  capturedAt?: string;
}

export interface SignOffReceipt {
  decision: "APPROVED" | "CHANGES_REQUESTED";
  reviewer?: string;
  note?: string;
  signedAt: string;
  bundleSha256?: string;
}

export interface BilingualFixPrompt {
  ko: string;
  en: string;
}

export interface ProofCompareManifest {
  schemaVersion: string;
  protocol?: "pbp/1.0";
  kind: "proofrun-visual-compare" | "proofrun-signoff-receipt";
  verdict: Verdict;
  status: RunStatus;
  beforeLabel?: string;
  afterLabel?: string;
  beforeUrl?: string | null;
  afterUrl?: string | null;
  mode?: "url-vs-url" | "baseline-vs-url" | "browser-canvas-diff";
  capturedAt: string;
  fingerprint: ProofFingerprint;
  surfaces: ProofSurface[];
  fixPrompt?: BilingualFixPrompt | null;
  signOff?: SignOffReceipt | null;
  artifactSha256: string;
}

export interface AuditRouteResult {
  route: string;
  afterUrl?: string;
  beforeUrl?: string | null;
  verdict: Verdict;
  surfaces: ProofSurface[];
}

export interface SitemapDiscoverySummary {
  attempted: boolean;
  ok: boolean;
  status: number | null;
  url: string;
  foundCount: number;
}

export interface ProofSiteAuditManifest {
  schemaVersion: string;
  protocol?: "pbp/1.0";
  kind: "proofrun-site-audit";
  verdict: Verdict;
  status: RunStatus;
  healthScore: number;
  grade: HealthGrade;
  totalIssues?: number;
  minScore?: number;
  gatePassed?: boolean;
  sitemapDiscovery?: SitemapDiscoverySummary;
  beforeOrigin?: string | null;
  afterOrigin: string;
  mode?: "site-audit" | "site-compare";
  capturedAt: string;
  fingerprint: ProofFingerprint;
  routes: AuditRouteResult[];
  fixPrompt?: BilingualFixPrompt | null;
  signOff?: SignOffReceipt | null;
  artifactSha256: string;
}

export type ProofBundleV1 = ProofCompareManifest | ProofSiteAuditManifest;

export interface BundleValidationResult {
  valid: boolean;
  protocol: string | null;
  kind: string | null;
  errors: string[];
}

export interface FixPromptResult {
  verdict: Verdict;
  lang: Lang;
  targetTool: TargetAiTool;
  hasIssues: boolean;
  issueCount: number;
  summary: string;
  prompt: string;
}

export interface CompareOptions {
  beforeUrl?: string | null;
  afterUrl: string;
  baselinePath?: string | null;
  repo?: string;
  outDir?: string | null;
  mobile?: boolean;
  fullPage?: boolean;
  maxDiffRatio?: number | null;
  channelTolerance?: number;
  ignoreAntialiasing?: boolean;
  lang?: Lang;
  timeoutMs?: number;
  waitMs?: number;
  freezeAnimations?: boolean;
  checkKeyboard?: boolean;
  probeSecurity?: boolean;
  strictSecurityProbes?: boolean;
  strictSlop?: boolean;
  throttle?: ThrottlePreset | null;
  maskSelectors?: string[];
  ignoreSelectors?: string[];
  clickSelectors?: string[];
  flowSteps?: FlowStep[];
  extraHeaders?: Record<string, string> | string[] | null;
  headers?: Record<string, string> | string[] | null;
  cookies?: (string | CookieInput)[];
  storageState?: string | Record<string, unknown> | null;
  colorScheme?: ColorScheme | null;
  writeRepoEvidence?: boolean;
}

export interface CompareResult {
  verdict: Verdict;
  manifest: ProofCompareManifest;
  comparePath: string;
  reportPath: string;
  prPath: string;
  evidencePath: string;
  prMarkdownKo: string;
  prMarkdownEn: string;
}

export interface SiteAuditOptions {
  afterUrl: string;
  beforeUrl?: string | null;
  routes?: string[] | string | null;
  discover?: boolean;
  sitemap?: boolean | string;
  maxRoutes?: number;
  minScore?: number | null;
  baselineAudit?: string | Record<string, unknown> | null;
  maxScoreDrop?: number | null;
  sarif?: boolean;
  receipt?: boolean;
  webhookUrl?: string | null;
  notifyOn?: "fail" | "always" | "never";
  brand?: string | null;
  client?: string | null;
  explore?: boolean;
  maxExploreStates?: number;
  themes?: ColorScheme[] | string | null;
  repo?: string;
  outDir?: string | null;
  mobile?: boolean;
  viewports?: string | string[] | null;
  fullPage?: boolean;
  channelTolerance?: number;
  maxDiffRatio?: number | null;
  ignoreAntialiasing?: boolean;
  lang?: Lang;
  timeoutMs?: number;
  waitMs?: number;
  freezeAnimations?: boolean;
  checkKeyboard?: boolean;
  probeSecurity?: boolean;
  strictSecurityProbes?: boolean;
  strictSlop?: boolean;
  throttle?: ThrottlePreset | null;
  maskSelectors?: string[];
  ignoreSelectors?: string[];
  clickSelectors?: string[];
  flowSteps?: FlowStep[];
  extraHeaders?: Record<string, string> | string[] | null;
  headers?: Record<string, string> | string[] | null;
  cookies?: (string | CookieInput)[];
  storageState?: string | Record<string, unknown> | null;
  colorScheme?: ColorScheme | null;
}

export interface SiteAuditResult {
  verdict: Verdict;
  healthScore: number;
  grade: HealthGrade;
  manifest: ProofSiteAuditManifest;
  auditPath: string;
  scorecardPath: string;
  prPath: string;
  badgePath?: string;
  cardPath?: string;
  sarifPath?: string;
  receiptPath?: string;
  notification?: { sent: boolean; skipped: boolean; status?: number; format?: string; reason?: string; error?: string };
  prMarkdownKo: string;
  prMarkdownEn: string;
}

export interface PixelCheckResult {
  width: number;
  height: number;
  isBlank: boolean;
  verdict: string;
  dominantColorRatio: number;
  dominantColorHex: string;
  luminanceStdDev: number;
}

export interface PixelDiffResult {
  verdict: string;
  sameDimensions: boolean;
  width: number;
  height: number;
  diffPixels: number;
  aaPixels: number;
  totalPixels: number;
  diffRatio: number;
  diffPercent: number;
  ignoreAntialiasing?: boolean;
  diffBounds: Rect | null;
  diffRegions: DiffRegion[];
  regionSummary: RegionSummary;
}

export const PBP_PROTOCOL_VERSION: "pbp/1.0";
export const NETWORK_THROTTLE_PRESETS: Readonly<Record<NetworkThrottlePreset, { offline: boolean; latency: number; downloadThroughput: number; uploadThroughput: number; connectionType: string } | null>>;
export function normalizeThrottlePreset(input?: string | null | false): NetworkThrottlePreset;
export function generateCiWorkflowYaml(
  config?: Record<string, unknown>,
  options?: { framework?: string; mode?: "audit" | "ship" | "compare" | "flow"; flowFile?: string | null }
): string;
export function classifySecurityHeaders(options?: {
  pageUrl?: string;
  headers?: Record<string, string | string[]> | null;
  metaCsp?: string;
  metaReferrerPolicy?: string;
  hasSensitiveForm?: boolean;
  hasAuthCookies?: boolean;
  strict?: boolean;
}): { summary: SecurityHeadersSummary; findings: MissingSecurityHeaderFinding[] };
export function classifyInsecureCookies(options?: {
  pageUrl?: string;
  cookies?: Array<{ name: string; secure?: boolean; httpOnly?: boolean; sameSite?: string }>;
  strict?: boolean;
}): InsecureCookieFinding[];
export function isAuthCookieName(name: string): boolean;

export interface BrokenLinkEntry {
  url: string;
  kind: "page" | "link" | "image" | "asset" | "script";
  isExternal: boolean;
  status: number;
  error?: string;
  foundOn: string[];
}

export interface LinkAuditResult {
  verdict: Verdict;
  healthScore: number;
  grade: HealthGrade;
  pagesCrawled: number;
  linksChecked: number;
  brokenCount: number;
  resultPath: string;
  reportPath: string;
  sarifPath?: string;
  receiptPath?: string;
  signoffHtmlPath?: string;
  manifest: Record<string, unknown> & { brokenLinks: BrokenLinkEntry[] };
}

export function extractHtmlReferences(html: string, baseUrl: string): Array<{ url: string; kind: string }>;
export function isPrivateHostname(hostname: string): boolean;
export function isSafeCrawlTarget(rawUrl: string, entryOrigin: string): boolean;
export function renderLinkAuditHtml(manifest: Record<string, unknown>, options?: { lang?: Lang }): string;
export function runLinkAudit(
  entryUrl: string,
  options?: {
    maxPages?: number;
    maxLinks?: number;
    checkExternal?: boolean;
    concurrency?: number;
    timeoutMs?: number;
    outDir?: string | null;
    repo?: string;
    sarif?: boolean;
    receipt?: boolean;
    brand?: string | null;
    client?: string | null;
    lang?: Lang;
    fetchImpl?: typeof fetch;
  }
): Promise<LinkAuditResult>;
export const DEFAULT_CONFIG_FILENAME: "proofrun.config.json";

export interface ProofRunConfig {
  url?: string;
  beforeUrl?: string | null;
  afterUrl?: string | null;
  routes?: string[];
  discover?: boolean;
  maxRoutes?: number;
  minScore?: number;
  baselineAudit?: string;
  maxScoreDrop?: number;
  sarif?: boolean;
  receipt?: boolean;
  webhookUrl?: string;
  notifyOn?: "fail" | "change" | "always" | "never";
  retries?: number;
  storageState?: string;
  brand?: string;
  client?: string;
  mobile?: boolean;
  viewports?: string | string[] | null;
  fullPage?: boolean;
  freezeAnimations?: boolean;
  checkKeyboard?: boolean;
  probeSecurity?: boolean;
  strictSecurityProbes?: boolean;
  ignoreAntialiasing?: boolean;
  maxDiffRatio?: number;
  colorScheme?: ColorScheme;
  lang?: Lang;
  targetTool?: TargetAiTool;
  maskSelectors?: string[];
  ignoreSelectors?: string[];
  clickSelectors?: string[];
  flowSteps?: FlowStep[];
  outDir?: string;
}

export function detectProjectDefaults(repoDir?: string): Promise<{ framework: string; url: string; projectName: string | null }>;
export function validateProofRunConfig(raw: unknown): ProofRunConfig;
export function loadProofRunConfig(options?: { repo?: string; configPath?: string | null }): Promise<{ exists: boolean; path: string; config: ProofRunConfig }>;
export function initProofRunConfig(options?: {
  repo?: string;
  configPath?: string | null;
  url?: string | null;
  beforeUrl?: string | null;
  routes?: string[] | string | null;
  lang?: Lang;
  targetTool?: TargetAiTool;
  brand?: string | null;
  client?: string | null;
  minScore?: number | null;
  storageState?: string | null;
  checkKeyboard?: boolean;
  probeSecurity?: boolean;
  strictSecurityProbes?: boolean;
  strictSlop?: boolean;
  throttle?: ThrottlePreset | null;
  maskSelectors?: string[];
  ignoreSelectors?: string[];
  force?: boolean;
}): Promise<{ configPath: string; framework: string; config: ProofRunConfig }>;

export interface WatchCycle {
  index: number;
  trigger: string;
  startedAt: string;
  verdict: "PASS" | "FAIL" | "ERROR";
  previousVerdict: string | null;
  healthScore: number | null;
  previousScore: number | null;
  grade: "A" | "B" | "C" | "D" | "F" | null;
  promptPath: string | null;
  error: string | null;
  result: unknown;
}

export function shouldIgnoreWatchPath(relPath: string): boolean;
export function formatWatchSummary(cycle: WatchCycle, options?: { lang?: Lang }): string;
export function writeLiveFixPrompt(repoDir: string, result: unknown, options?: { lang?: Lang }): Promise<string>;
export function startWatchLoop(options: {
  dir?: string;
  repo?: string;
  debounceMs?: number;
  lang?: Lang;
  runOnce: (info: { index: number; trigger: string }) => Promise<unknown>;
  onCycle?: ((cycle: WatchCycle) => void | Promise<void>) | null;
  writePromptFile?: boolean;
  signal?: AbortSignal | null;
  maxCycles?: number;
}): Promise<{ close: () => void; done: Promise<WatchCycle[]>; cycles: WatchCycle[] }>;

export type SetupAiTarget = "cursor" | "claude" | "windsurf" | "vscode";
export const SETUP_AI_TARGETS: readonly SetupAiTarget[];

export interface SetupAiFileResult {
  target: SetupAiTarget;
  path: string;
  relPath: string;
  action: "create" | "update" | "unchanged";
}

export interface SetupAiResult {
  repo: string;
  targets: SetupAiTarget[];
  dryRun: boolean;
  files: SetupAiFileResult[];
}

export function normalizeSetupTargets(target?: string | string[]): SetupAiTarget[];
export function setupAiIntegrations(options?: {
  repo?: string;
  target?: string | string[];
  dryRun?: boolean;
}): Promise<SetupAiResult>;

export type BadgeStyle = "flat" | "flat-square";
export function resolveBadgeMetrics(manifest: unknown): { value: string; color: string; verdict: string };
export function renderProofBadgeSvg(manifest: unknown, options?: { label?: string; style?: BadgeStyle }): string;
export function generateBadgeFromFile(manifestPath: string, options?: {
  outPath?: string | null;
  label?: string;
  style?: BadgeStyle;
}): Promise<{ svg: string; outPath: string | null; metrics: { value: string; color: string; verdict: string } }>;

export interface ShareableCardMetrics {
  kind: "proofrun-site-audit" | "proofrun-visual-compare";
  target: string;
  verdict: string;
  healthScore: number;
  grade: HealthGrade;
  minScore: number | null;
  routeCount: number;
  surfaceCount: number;
  totalIssues: number;
  counts: { blocker: number; major: number; minor: number };
  topIssues: Array<{ severity: "blocker" | "major" | "minor"; kind: string; text: string }>;
  gitSha: string | null;
  capturedDate: string;
}

export function extractCardMetrics(manifest: unknown, options?: { lang?: Lang }): ShareableCardMetrics;
export function renderShareableQaCardSvg(manifest: unknown, options?: {
  lang?: Lang;
  theme?: ColorScheme;
  brand?: string | null;
  client?: string | null;
}): string;
export function generateCardFromFile(manifestPath: string, options?: {
  outPath?: string | null;
  lang?: Lang;
  theme?: ColorScheme;
  brand?: string | null;
  client?: string | null;
}): Promise<{ svg: string; outPath: string | null; metrics: ShareableCardMetrics }>;

export function validateProofBundle(bundle: unknown): BundleValidationResult;
export function normalizeTargetTool(value?: string | null): TargetAiTool;
export function normalizeRoutes(input?: string[] | string | null): string[];
export function normalizeMinScore(input?: number | string | null): number | null;
export function normalizeMaxScoreDrop(input?: number | string | null): number | null;
export interface AuditScoreDeltaEntry {
  route: string;
  currentScore: number;
  previousScore: number | null;
  delta: number | null;
}
export interface AuditScoreComparison {
  baselineScore: number;
  currentScore: number;
  overallDelta: number;
  maxDropObserved: number;
  maxScoreDrop?: number;
  gatePassed?: boolean;
}
export function computeAuditScoreDelta(routes: AuditRouteResult[], baselineManifest: { healthScore?: number; routes: AuditRouteResult[] }): AuditScoreComparison & { routeDeltas: AuditScoreDeltaEntry[] };
export interface SarifReport {
  $schema: string;
  version: "2.1.0";
  runs: Array<{
    tool: { driver: { name: string; version: string; informationUri: string; rules: Array<Record<string, unknown>> } };
    results: Array<Record<string, unknown>>;
  }>;
}
export function buildSarifReport(manifest: ProofSiteAuditManifest | ProofCompareManifest, options?: { toolVersion?: string; baseUri?: string | null }): SarifReport;
export function generateSarifFromFile(inputPath: string, options?: { outPath?: string | null; baseUri?: string | null }): Promise<{ sarif: SarifReport; outPath: string; resultCount: number }>;
export function parseSitemapXml(xml: string, entryOrigin: string, options?: { maxRoutes?: number }): string[];
export function discoverSitemapRoutes(entryUrl: string, options?: {
  sitemapUrl?: string | null;
  maxRoutes?: number;
  timeoutMs?: number;
  extraHeaders?: Record<string, string>;
}): Promise<SitemapDiscoverySummary & { routes: string[] }>;
export function computeHealthScore(routes: AuditRouteResult[]): { score: number; grade: HealthGrade; totalIssues: number };
export function buildAuditPrMarkdown(manifest: ProofSiteAuditManifest, options?: {
  lang?: Lang;
  imageUrls?: Record<string, { desktop?: { url: string; annotated?: boolean }; mobile?: { url: string; annotated?: boolean } }> | null;
}): string;
export function uploadAuditPrVisualAssets(options: {
  manifest: ProofSiteAuditManifest;
  auditPath?: string | null;
  repo?: string;
  pr?: string | number | null;
  assetTag?: string;
}): Promise<{ repoSlug: string; assetTag: string; prNumber: string; imageUrls: Record<string, { desktop?: { url: string; annotated?: boolean }; mobile?: { url: string; annotated?: boolean } }>; uploadedCount: number }>;
export function compileFixPrompt(
  manifest: Partial<ProofCompareManifest>,
  options?: { lang?: Lang; targetTool?: TargetAiTool }
): FixPromptResult;
export function compareUrls(options: CompareOptions): Promise<CompareResult>;
export function captureBaseline(url: string, options?: Omit<CompareOptions, "beforeUrl" | "afterUrl">): Promise<{ manifest: Record<string, unknown>; baselinePath: string; outDir: string }>;
export function auditSite(options: SiteAuditOptions): Promise<SiteAuditResult>;
export function buildPrCommentMarkdown(manifest: ProofCompareManifest, options?: { lang?: Lang; imageUrls?: Record<string, { beforeUrl?: string; afterUrl?: string; diffUrl?: string }> | null }): string;
export function inspectPng(bytes: Uint8Array): PixelCheckResult;
export function diffPng(beforeBytes: Uint8Array, afterBytes: Uint8Array, options?: { channelTolerance?: number; maxDiffRatio?: number; ignoreAntialiasing?: boolean }): PixelDiffResult;
export function renderDiffHeatmap(beforeBytes: Uint8Array, afterBytes: Uint8Array, options?: { channelTolerance?: number; maxDiffRatio?: number; ignoreAntialiasing?: boolean }): PixelDiffResult & { pngBuffer: Uint8Array };
export interface ExploreTarget {
  selector: string;
  label: string;
  category: "tab" | "accordion" | "disclosure" | "menu" | "theme";
}

export interface ExploreSummary {
  enabled: boolean;
  discoveredCount: number;
  blockedCount: number;
  states: ExploreTarget[];
}

export function isSafeExploreCandidate(candidate: Record<string, unknown>): {
  safe: boolean;
  reason: string;
  category: "tab" | "accordion" | "disclosure" | "menu" | "theme" | "blocked";
};

export interface SignOffReceipt {
  schemaVersion: string;
  protocol: "pbp/1.0";
  kind: "proofrun-signoff-receipt";
  verdict: Verdict;
  status: "PASSED" | "FAILED";
  runId: string | null;
  target: string | null;
  healthScore?: number;
  grade?: HealthGrade;
  branding?: ProofBranding;
  signedAt: string;
  integrity: {
    algorithm: "sha256";
    digest: string;
  };
}

export interface SignOffReceiptVerification {
  ok: boolean;
  reason: string;
  verdict?: Verdict | null;
  status?: "PASSED" | "FAILED" | null;
  runId?: string | null;
  target?: string | null;
  healthScore?: number | null;
  grade?: HealthGrade | null;
  branding?: ProofBranding | null;
  signedAt?: string | null;
  digest?: string | null;
}

export interface AuditScoreTrend {
  points: Array<{ runId: string; healthScore: number; grade: HealthGrade; capturedAt: string | null; mtimeMs: number }>;
  activeIndex: number;
  activeScore: number;
  previousScore: number | null;
  delta: number | null;
}

export function buildSignOffReceipt(
  payload: Partial<ProofSiteAuditManifest> & Partial<ProofCompareManifest> & { runId?: string | null },
  options?: { signedAt?: string | null }
): SignOffReceipt;
export function renderSignOffCertificateHtml(receipt: SignOffReceipt, options?: { lang?: Lang }): string;

export function verifySignOffReceipt(receipt: unknown): SignOffReceiptVerification;

export function detectSupabaseClientConfig(
  sources?: Array<{ source?: string; text?: string }>
): SupabaseClientConfig;
export function runActiveSecurityProbes(options?: {
  pageUrl?: string;
  supabaseConfig?: SupabaseClientConfig | null;
  sameOriginScriptUrls?: string[];
  strict?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ findings: SecurityProbeFinding[]; probedTargets: string[] }>;

export interface SemanticLocator {
  testId?: string;
  role?: string;
  name?: string;
  label?: string;
  placeholder?: string;
  text?: string;
  cssFallback?: string;
}

export interface ProofRunFlowStep {
  id?: string;
  action: "navigate" | "click" | "fill" | "select" | "press" | "wait" | "wait-text" | "assert-text" | "assert-url" | "assert-visible" | "audit-checkpoint";
  label?: string;
  locator?: SemanticLocator;
  url?: string;
  text?: string;
  key?: string;
  ms?: number;
  value?: string;
  redacted?: boolean;
  envVar?: string;
}

export interface ProofRunFlow {
  schemaVersion: string;
  protocol: "pbp/1.0";
  kind: "proofrun-flow";
  name: string;
  startUrl: string | null;
  createdAt: string;
  steps: ProofRunFlowStep[];
}

export interface FlowReplayResult {
  verdict: Verdict;
  healthScore: number;
  grade: HealthGrade;
  manifest: Record<string, unknown>;
  resultPath: string;
  reportPath: string;
  playwrightPath: string;
  playwrightCode: string;
  receiptPath?: string;
  signoffHtmlPath?: string;
}

export function isSensitiveFieldHints(hints?: {
  type?: string;
  name?: string;
  id?: string;
  autocomplete?: string;
  label?: string;
  placeholder?: string;
}): boolean;
export function validateProofRunFlow(raw: unknown): ProofRunFlow;
export function exportFlowToPlaywright(flow: ProofRunFlow | Record<string, unknown>, options?: { testName?: string | null }): string;
export function renderFlowReportHtml(manifest: Record<string, unknown>, options?: { lang?: Lang; playwrightCode?: string }): string;
export function runFlowReplay(
  flowInput: string | ProofRunFlow | Record<string, unknown>,
  options?: {
    baseUrl?: string | null;
    repo?: string;
    outDir?: string | null;
    mobile?: boolean;
    viewports?: string | string[] | null;
    colorScheme?: ColorScheme | null;
    extraHeaders?: Record<string, string> | string[] | null;
    headers?: Record<string, string> | string[] | null;
    cookies?: (string | CookieInput)[];
    storageState?: string | Record<string, unknown> | null;
    checkKeyboard?: boolean;
    probeSecurity?: boolean;
    strictSecurityProbes?: boolean;
    baselineFlow?: string | null;
    maxDiffRatio?: number;
    ignoreAntialiasing?: boolean;
    throttle?: NetworkThrottlePreset | null;
    retries?: number;
    maskSelectors?: string[];
    ignoreSelectors?: string[];
    receipt?: boolean;
    brand?: string | null;
    client?: string | null;
    lang?: Lang;
    stepTimeoutMs?: number;
    exportPlaywrightPath?: string | null;
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  }
): Promise<FlowReplayResult>;

export function buildAuditScoreTrend(
  runs: Array<Record<string, unknown>>,
  activeRun: string | { runId?: string | null; afterOrigin?: string | null; name?: string | null; healthScore?: number; grade?: HealthGrade; capturedAt?: string | null },
  limit?: number
): AuditScoreTrend | null;

export function validateWebhookUrl(rawUrl: string): string;
export function detectWebhookFormat(rawUrl: string, format?: "auto" | "slack" | "discord" | "generic"): "slack" | "discord" | "generic";
export function shouldNotifyVerdict(verdict: string, notifyOn?: "fail" | "always" | "never"): boolean;
export function buildWebhookPayload(
  manifest: Record<string, unknown>,
  options?: { format?: "slack" | "discord" | "generic"; lang?: Lang; receiptDigest?: string | null }
): Record<string, unknown>;
export function sendWebhookNotification(
  manifest: Record<string, unknown>,
  options: {
    webhookUrl: string;
    notifyOn?: "fail" | "always" | "never";
    format?: "auto" | "slack" | "discord" | "generic";
    lang?: Lang;
    receiptDigest?: string | null;
    secret?: string | null;
    timeoutMs?: number;
  }
): Promise<{ sent: boolean; skipped: boolean; status?: number; format: "slack" | "discord" | "generic"; reason?: string }>;

export interface PortfolioProjectSummary {
  client: string;
  brand: string;
  target: string;
  verdict: Verdict;
  healthScore: number;
  grade: HealthGrade;
  scoreDelta: number | null;
  baselineScore: number | null;
  routeCount: number;
  surfaceCount: number;
  totalIssues: number;
  counts: { blocker: number; major: number; minor: number };
  receiptStatus: "VERIFIED" | "INVALID" | "NONE";
  receiptDigest: string | null;
  capturedAt: string | null;
  sourcePath: string | null;
}

export interface PortfolioReport {
  schemaVersion: string;
  protocol: "pbp/1.0";
  kind: "proofrun-portfolio-rollup";
  brand: string;
  title: string;
  verdict: Verdict;
  minScore?: number;
  gatePassed?: boolean;
  projectCount: number;
  passCount: number;
  failCount: number;
  passRate: number;
  averageScore: number;
  overallGrade: HealthGrade;
  verifiedReceiptsCount: number;
  invalidReceiptsCount: number;
  generatedAt: string;
  projects: PortfolioProjectSummary[];
}

export function buildPortfolioReport(
  entries: Array<Record<string, unknown>>,
  options?: { brand?: string | null; title?: string | null; lang?: Lang; generatedAt?: string | null; minScore?: number | null }
): PortfolioReport;

export function renderPortfolioHtml(report: PortfolioReport, options?: { lang?: Lang }): string;
export function renderPortfolioMarkdown(report: PortfolioReport, options?: { lang?: Lang }): string;
export function renderMonitorMarkdown(ledger: Record<string, unknown>, options?: { lang?: Lang }): string;
export function buildIssuePayload(
  manifest: Record<string, unknown>,
  options?: { target?: "github" | "linear"; lang?: Lang; tool?: TargetAiTool; title?: string | null; labels?: string[] | string }
): { target: "github" | "linear"; verdict: string; healthScore: number; grade: string; issueCount: number; title: string; body: string; labels: string[] };
export function createIssueFromManifest(
  manifest: Record<string, unknown>,
  options?: { target?: "github" | "linear"; repo?: string; teamId?: string | null; apiKey?: string | null; title?: string | null; labels?: string[] | string; lang?: Lang; tool?: TargetAiTool; dryRun?: boolean }
): Promise<{ created: boolean; dryRun: boolean; target: "github" | "linear"; verdict: string; healthScore: number; grade: string; issueCount: number; title: string; body: string; labels: string[]; url?: string; id?: string; identifier?: string }>;
export function captureStorageState(
  rawUrl: string,
  options?: { outPath?: string | null; repo?: string; headless?: boolean; waitForEnter?: boolean; waitMs?: number; lang?: Lang }
): Promise<{ outPath: string; targetUrl: string; cookieCount: number; originCount: number; storageState: { cookies: Array<Record<string, unknown>>; origins: Array<Record<string, unknown>> } }>;

export function generatePortfolioFromPaths(
  inputPaths: string[],
  options?: { repo?: string; outDir?: string | null; brand?: string | null; title?: string | null; lang?: Lang; minScore?: number | null; receipt?: boolean; sarif?: boolean; webhookUrl?: string | null; notifyOn?: "fail" | "always" | "never" }
): Promise<{ report: PortfolioReport; html: string; markdown: string; cardSvg: string; badgeSvg: string; jsonPath: string | null; htmlPath: string | null; markdownPath: string | null; cardPath: string | null; badgePath: string | null; sarifPath?: string | null; receiptPath?: string | null; receiptHtmlPath?: string | null; notification?: { sent: boolean; skipped: boolean; status?: number; format?: string; reason?: string } }>;
export function normalizeThemes(input?: ColorScheme[] | string | null, fallbackColorScheme?: ColorScheme | null): Array<ColorScheme | null>;
export function normalizeViewportSurfaces(viewports?: string | string[] | null, options?: { mobile?: boolean }): Array<{ id: string; label: string; viewport: { width: number; height: number } }>;
export function collectDefectAnnotations(domAudit: DomAudit | null | undefined, options?: { maxAnnotations?: number }): DefectAnnotation[];
export function renderAnnotatedDefectPng(pngBuffer: Uint8Array, annotations: DefectAnnotation[], options?: { viewport?: { width: number; height: number } | null }): AnnotatedPngResult;

export interface DoctorCheckItem {
  id: string;
  label: string;
  status: "PASS" | "WARN" | "FAIL";
  detail: string;
}

export interface DoctorReport {
  schemaVersion: string;
  kind: "proofrun-doctor";
  repo: string;
  ok: boolean;
  detected?: { framework: string; url: string };
  nextSteps?: string[];
  checks: DoctorCheckItem[];
}

export function validateCheckUrl(rawUrl: string): string;
export function checkUrl(
  rawUrl: string,
  options?: {
    outDir?: string | null;
    repo?: string;
    mobile?: boolean;
    viewports?: string | string[] | null;
    lang?: Lang;
    timeoutMs?: number;
    waitMs?: number;
    storageState?: string | Record<string, unknown> | null;
    checkKeyboard?: boolean;
    strictSecurityProbes?: boolean;
    throttle?: ThrottlePreset | null;
    maskSelectors?: string[];
    ignoreSelectors?: string[];
    launcher?: unknown;
  }
): Promise<{
  manifest: Record<string, unknown>;
  evidencePath: string;
  reportPath: string;
  summaryPath: string;
  verdict: Verdict;
  counts: Record<string, unknown>;
}>;
export function runDoctor(options?: {
  repo?: string;
  configPath?: string | null;
  checkUrl?: boolean;
  targetUrl?: string | null;
  lang?: Lang;
}): Promise<DoctorReport>;
export function formatDoctorReport(report: DoctorReport): string;

export interface MonitorSlaSummary {
  totalRuns: number;
  passRuns: number;
  failRuns: number;
  flakyRecoveredRuns: number;
  slaPercent: number;
  meanHealthScore: number;
  consecutiveFailures: number;
  latestVerdict: Verdict | null;
  previousVerdict: Verdict | null;
  transition: string | null;
}

export function computeSlaSummary(entries: Array<Record<string, unknown>>): MonitorSlaSummary;
export function runMonitorCheck(options?: {
  afterUrl?: string | null;
  routes?: string | string[] | null;
  discover?: boolean;
  sitemap?: boolean | string;
  maxRoutes?: number;
  minScore?: number | null;
  baselineAudit?: string | null;
  maxScoreDrop?: number | null;
  sarif?: boolean;
  receipt?: boolean;
  webhookUrl?: string | null;
  notifyOn?: "fail" | "change" | "always" | "never";
  brand?: string | null;
  client?: string | null;
  outDir?: string | null;
  repo?: string;
  mobile?: boolean;
  viewports?: string | string[] | null;
  checkKeyboard?: boolean;
  probeSecurity?: boolean;
  strictSecurityProbes?: boolean;
  strictSlop?: boolean;
  throttle?: ThrottlePreset | null;
  maskSelectors?: string[];
  ignoreSelectors?: string[];
  storageState?: string | Record<string, unknown> | null;
  retries?: number | null;
  lang?: Lang;
  maxHistory?: number;
  launcher?: unknown;
  fetchImpl?: typeof fetch;
}): Promise<{
  monitorPath: string;
  historyPath: string;
  htmlPath: string;
  auditPath: string;
  scorecardPath: string;
  sarifPath: string | null;
  receiptPath: string | null;
  signoffHtmlPath?: string | null;
  attempts: number;
  flakyRecovered: boolean;
  verdict: Verdict;
  healthScore: number;
  grade: HealthGrade;
  sla: MonitorSlaSummary;
  latest: Record<string, unknown>;
  notification: { sent: boolean; skipped: boolean; status?: number; format?: string; reason?: string };
}>;
export function renderMonitorHtml(ledger: Record<string, unknown>, options?: { lang?: Lang }): string;

export function discoverPortfolioManifestPaths(repo?: string): Promise<string[]>;
export function discoverSignoffReceiptPath(repo?: string): string | null;

export interface SarifRuleDefinition {
  id: string;
  name: string;
  level: "error" | "warning" | "note";
  shortDescription: string;
  help: string;
}

export const PROOFRUN_SARIF_RULES: Readonly<Record<string, SarifRuleDefinition>>;

export function discoverSafeExploreTargets(
  browser: unknown,
  url: string,
  options?: {
    maxStates?: number;
    timeoutMs?: number;
    extraHeaders?: Record<string, string>;
    cookies?: Array<Record<string, unknown>>;
  }
): Promise<Array<{ label: string; selector: string; kind: string }>>;

export interface DiagnosticExplanation {
  id: string;
  severity: "blocker" | "major" | "minor" | "info";
  source: string;
  url: string | null;
  raw: string;
  titleKo: string;
  titleEn: string;
  causeKo: string;
  causeEn: string;
  fixKo: string;
  fixEn: string;
}

export function translateDiagnostic(
  rawText: string,
  options?: { source?: string; url?: string | null }
): DiagnosticExplanation;

export function explainDiagnostics(input?: {
  steps?: Array<Record<string, unknown>>;
  consoleEvents?: Array<Record<string, unknown>>;
  networkFailures?: Array<Record<string, unknown>>;
  freshness?: Record<string, unknown> | null;
}): DiagnosticExplanation[];

export function formatExplanationsText(
  findings: DiagnosticExplanation[],
  options?: { lang?: Lang }
): string;

export function normalizeHeadersMap(headers: Record<string, unknown> | null | undefined): Record<string, string>;

export interface RobotsTxtParseResult {
  isHtmlFallback: boolean;
  hasUserAgentWildcard: boolean;
  blocksAllCrawlers: boolean;
  hasSitemapDirective: boolean;
  sitemapUrls: string[];
}

export interface LaunchReadinessResult {
  inspected: boolean;
  origin: string | null;
  hasRobotsTxt: boolean;
  blocksAllCrawlers: boolean;
  hasSitemapDirective: boolean;
  sitemapUrls: string[];
  hasLlmsTxt: boolean;
  findings: Array<{ kind: string; endpoint: string; reason: string }>;
}

export function parseRobotsTxt(rawText: string): RobotsTxtParseResult;

export function inspectLaunchReadiness(options?: {
  pageUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  strict?: boolean;
}): Promise<LaunchReadinessResult>;

export interface BatchTarget {
  url: string;
  client?: string | null;
  routes?: string[];
}

export interface BatchSiteResult {
  slug: string;
  client: string;
  url: string;
  verdict: Verdict;
  healthScore: number;
  grade: string;
  totalIssues: number;
  auditPath: string;
  scorecardPath: string | null;
  receiptPath?: string;
  signoffHtmlPath?: string;
  error: string | null;
}

export interface BatchAuditResult {
  verdict: Verdict;
  averageScore: number;
  overallGrade: string;
  passRate: number;
  siteCount: number;
  passCount: number;
  failCount: number;
  report: Record<string, unknown>;
  manifest: Record<string, unknown>;
  sites: BatchSiteResult[];
  batchPath: string;
  portfolioPath: string;
  htmlPath: string;
  markdownPath: string;
  cardPath: string;
  badgePath: string;
  receiptPath: string | null;
  signoffHtmlPath: string | null;
  sarifPath: string | null;
  fixPromptPath: string;
  fixPrompt: string;
}

export function parseBatchTargets(
  input: string | Array<string | BatchTarget>,
  options?: { maxSites?: number }
): BatchTarget[];

export function parseBatchTargetsFile(
  filePath: string,
  options?: { maxSites?: number }
): Promise<BatchTarget[]>;

export function runBatchAudit(
  targetsInput: string | Array<string | BatchTarget>,
  options?: {
    outDir?: string | null;
    repo?: string;
    brand?: string | null;
    title?: string | null;
    lang?: "ko" | "en";
    targetTool?: TargetTool;
    minScore?: number | null;
    mobile?: boolean;
    viewports?: string | ViewportSurface[] | null;
    checkKeyboard?: boolean;
    probeSecurity?: boolean;
    strictSecurityProbes?: boolean;
    throttle?: NetworkThrottlePreset | null;
    retries?: number;
    storageState?: string | Record<string, unknown> | null;
    maskSelectors?: string[];
    ignoreSelectors?: string[];
    receipt?: boolean;
    sarif?: boolean;
    webhookUrl?: string | null;
    notifyOn?: "fail" | "always" | "never";
    timeoutMs?: number;
    waitMs?: number;
    launcher?: unknown;
    browserPath?: string | null;
    fetchImpl?: typeof fetch;
  }
): Promise<BatchAuditResult>;

export interface ShipPillar {
  id: "visual" | "wcag" | "security" | "links" | "social";
  labelKo: string;
  labelEn: string;
  status: "PASS" | "WARN" | "FAIL";
  issueCount: number;
  detailKo: string;
  detailEn: string;
}

export interface ShipCheckResult {
  verdict: Verdict;
  shipDecision: "SHIP_READY" | "DO_NOT_SHIP";
  healthScore: number;
  grade: string;
  manifest: Record<string, unknown>;
  shipPath: string;
  htmlPath: string;
  cardPath: string;
  badgePath: string;
  fixPromptPath: string;
  receiptPath: string | null;
  signoffHtmlPath: string | null;
  sarifPath: string | null;
  auditResult: Record<string, unknown>;
  linksResult: Record<string, unknown>;
}

export type SkillTarget = "agents" | "claude" | "cursor" | "windsurf";

export const SKILL_TARGETS: readonly SkillTarget[];

export function normalizeSkillTargets(target?: SkillTarget | "all" | string | string[]): SkillTarget[];

export function installProofRunSkills(options?: {
  repo?: string;
  target?: SkillTarget | "all" | string | string[];
  global?: boolean;
  homeDir?: string | null;
  dryRun?: boolean;
}): Promise<{
  skill: "proofrun";
  scope: "local" | "global";
  baseDir: string;
  targets: SkillTarget[];
  dryRun: boolean;
  files: Array<{ target: SkillTarget; path: string; relPath: string; action: "create" | "update" | "unchanged" }>;
}>;

export interface SlopFinding {
  kind:
    | "slop-placeholder-copy"
    | "slop-raw-syntax-leak"
    | "slop-parenthetical-ui"
    | "slop-pill-clutter"
    | "slop-duplicate-cards";
  severity: "major" | "minor";
  selector: string;
  token?: string;
  text?: string;
  detailKo: string;
  detailEn: string;
  rect?: { x: number; y: number; width: number; height: number };
}

export const SLOP_KINDS: ReadonlySet<string>;
export const SLOP_PENALTIES: Readonly<Record<string, number>>;

export function classifySlopFindings(
  signals?: Record<string, unknown>,
  options?: { pillThreshold?: number }
): {
  findings: SlopFinding[];
  focusScore: number;
  summary: {
    total: number;
    placeholderCount: number;
    syntaxLeakCount: number;
    parentheticalCount: number;
    pillClutterCount: number;
    duplicateCardCount: number;
  };
};

export function buildSlopFixInstructions(
  findings?: SlopFinding[],
  options?: { lang?: "ko" | "en" }
): string[];

export function lintStaticHtmlSimplicity(
  htmlText: string,
  options?: { label?: string; checkFakeWireframe?: boolean }
): {
  ok: boolean;
  label: string;
  violations: Array<{ rule: string; label: string; tag?: string; token?: string; text?: string; detail?: string }>;
};

export function buildShipPillars(input?: {
  targetUrl?: string;
  auditManifest?: Record<string, unknown> | null;
  linksManifest?: Record<string, unknown> | null;
  strictSlop?: boolean;
}): {
  socialPreview: SocialPreviewMetadata | null;
  launchReadiness: LaunchReadinessSummary | null;
  securityHeaders: SecurityHeadersSummary | null;
  slopFindings: SlopFinding[];
  focusScore: number;
  pillars: ShipPillar[];
};

export function renderShipReportHtml(
  manifest: Record<string, unknown>,
  options?: { lang?: "ko" | "en" }
): string;

export function runShipCheck(
  targetUrl: string,
  options?: {
    outDir?: string | null;
    repo?: string;
    routes?: string | string[] | null;
    discover?: boolean;
    sitemap?: boolean | string;
    maxRoutes?: number;
    maxPages?: number;
    checkExternalLinks?: boolean;
    minScore?: number | null;
    mobile?: boolean;
    viewports?: string | ViewportSurface[] | null;
    checkKeyboard?: boolean;
    probeSecurity?: boolean;
    strictSecurityProbes?: boolean;
    strictSlop?: boolean;
    throttle?: NetworkThrottlePreset | null;
    retries?: number;
    maskSelectors?: string[];
    ignoreSelectors?: string[];
    brand?: string | null;
    client?: string | null;
    targetTool?: TargetTool;
    storageState?: string | null;
    webhookUrl?: string | null;
    notifyOn?: "fail" | "always" | "never";
    receipt?: boolean;
    sarif?: boolean;
    lang?: "ko" | "en";
    timeoutMs?: number;
    waitMs?: number;
    launcher?: unknown;
    browserPath?: string | null;
    fetchImpl?: typeof fetch;
  }
): Promise<ShipCheckResult>;
