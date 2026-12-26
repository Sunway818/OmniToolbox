/** Dual-mode API client: trusted desktop session auth + resilient SSE/poll task observation. */

export interface DependencyStatus {
  available: boolean;
  path?: string | null;
  engine?: string | null;
  version?: string | null;
}

export interface EngineSettings {
  version?: number;
  custom_output_dir: string;
  custom_libreoffice_path: string;
  custom_ffmpeg_path: string;
  auto_cleanup_enabled: boolean;
  upload_retention_hours: number;
  temp_retention_hours: number;
  output_retention_days: number;
  task_history_limit: number;
}

export type StorageBucketName = "temp" | "uploads" | "outputs";

export interface StorageBucketStats {
  path: string;
  label: string;
  files: number;
  bytes: number;
}

export interface StorageGcRecord {
  ran_at: number;
  trigger: string;
  targets: StorageBucketName[];
  removed_files: number;
  freed_bytes: number;
  skipped_files: number;
}

export interface StorageSummary {
  workspace_dir: string;
  total_files: number;
  total_bytes: number;
  buckets: Record<StorageBucketName, StorageBucketStats>;
  policy: {
    auto_cleanup_enabled: boolean;
    upload_retention_hours: number;
    temp_retention_hours: number;
    output_retention_days: number;
    task_history_limit: number;
  };
  last_gc: StorageGcRecord | null;
}

export interface StorageCleanupResult extends StorageGcRecord {
  summary: StorageSummary;
}

export interface CloudLimits {
  max_file_mb: number;
  max_batch_mb: number;
  retention_minutes: number;
  max_active_tasks_per_owner: number;
}

export interface ClearMineResult {
  ok: boolean;
  removed_tasks: number;
  removed_files: number;
  freed_bytes: number;
  skipped_files: number;
}

export interface HealthStatus {
  status: string;
  version: string;
  deploy_mode?: "desktop" | "cloud";
  platform: string;
  python_version: string;
  output_dir: string;
  settings?: EngineSettings;
  cloud_limits?: CloudLimits;
  dependencies: {
    ffmpeg: DependencyStatus;
    ffprobe: DependencyStatus;
    libreoffice: DependencyStatus;
    ocr?: DependencyStatus;
  };
}

export interface UploadedFile {
  file_id: string;
  name: string;
  path?: string;
  meta: {
    size_bytes: number;
    ext: string;
    pages?: number;
    encrypted?: boolean;
    needs_password?: boolean;
    permissions_locked?: boolean;
    animated?: boolean;
    frames?: number;
    width?: number;
    height?: number;
    media?: {
      duration?: number;
      bitrate?: number;
      audio_codec?: string;
      sample_rate?: number;
      channels?: number;
      has_video?: boolean;
      width?: number;
      height?: number;
      fps?: number;
    };
  };
}

export interface TaskRecord {
  task_id: string;
  kind: string;
  title: string;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  progress: number;
  message: string;
  output_path?: string | null;
  output_name?: string | null;
  output_dir?: string | null;
  output_exists?: boolean | null;
  input_size_bytes?: number | null;
  output_size_bytes?: number | null;
  elapsed_sec?: number | null;
  error?: string | null;
  meta?: Record<string, unknown>;
  created_at: number;
  updated_at: number;
}

export class ApiHttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiHttpError";
    this.status = status;
  }
}

let trustedEngineOrigin = "http://127.0.0.1:18765";
export const SESSION_HEADER_NAME = "X-Omni-Session";

// Strictly in-memory session token (NEVER persisted to localStorage, URLs, logs, or workflow saves)
let _inMemorySessionToken: string | null = null;
let _sessionInitPromise: Promise<void> | null = null;

/** Test/runtime helper to set the in-memory session token without touching storage. */
export function setInMemorySessionToken(token: string | null): void {
  _inMemorySessionToken = token && token.trim() ? token.trim() : null;
  _sessionInitPromise = null;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function isLocalViteOrigin(): boolean {
  if (typeof window === "undefined" || isTauriRuntime()) return false;
  const { hostname, protocol } = window.location;
  return protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1");
}

function isWebHttpOrigin(): boolean {
  if (typeof window === "undefined" || isTauriRuntime()) return false;
  const { protocol } = window.location;
  return protocol === "http:" || protocol === "https:";
}

export function getApiBase(): string {
  // On any deployed public/LAN web origin (non-Tauri, non-localhost), always use same-origin /api/v1
  // so visitors open and use immediately via signed HttpOnly guest cookie without any config.
  if (isWebHttpOrigin() && !isLocalViteOrigin()) {
    return "";
  }
  const saved =
    typeof localStorage !== "undefined" ? localStorage.getItem("omni_api_base") : null;
  if (saved && saved.trim()) {
    return saved.trim().replace(/\/+$/, "");
  }
  // On Vite dev/preview (localhost:1420), use same-origin /api proxy so HttpOnly SameSite=Strict
  // cookies work seamlessly for EventSource, <img>/<audio>/<video> Range, and downloads.
  if (isLocalViteOrigin()) {
    return "";
  }
  return trustedEngineOrigin;
}

export function setApiBase(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, "");
  if (typeof localStorage !== "undefined") {
    if (cleaned) {
      localStorage.setItem("omni_api_base", cleaned);
    } else {
      localStorage.removeItem("omni_api_base");
    }
  }
  _sessionInitPromise = null;
}

async function resolveSessionToken(): Promise<string | null> {
  if (_inMemorySessionToken) return _inMemorySessionToken;
  if (isTauriRuntime()) {
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const session = await invoke<[string, number] | null>("get_engine_session");
      const token = session?.[0];
      if (session && token && token.trim()) {
        trustedEngineOrigin = `http://127.0.0.1:${session[1]}`;
        _inMemorySessionToken = token.trim();
        return _inMemorySessionToken;
      }
    } catch {
      // ignore if command unavailable
    }
  }
  return null;
}

/**
 * Establish an HttpOnly desktop session cookie on the engine for native EventSource,
 * <img>/<audio>/<video> Range requests, and downloads (zero secrets in URLs).
 */
export async function ensureDesktopSession(): Promise<void> {
  if (getApiBase() !== trustedEngineOrigin) return;
  if (_sessionInitPromise) return _sessionInitPromise;
  const handshake = async () => {
    const token = await resolveSessionToken();
    if (!token) return;
    try {
      const status = await fetch(trustedEngineOrigin + "/api/v1/auth/status", {
        credentials: "include", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000),
      });
      if (status.ok) return;
      if (status.status === 401) {
        await fetch(trustedEngineOrigin + "/api/v1/auth/session", {
          method: "POST", credentials: "include", redirect: "error", signal: AbortSignal.timeout(5000),
          headers: { [SESSION_HEADER_NAME]: token },
        });
      }
    } catch {
      // The engine may be restarting. The next call probes the real cookie again.
    }
  };
  const pending = handshake();
  _sessionInitPromise = pending;
  try { await pending; } finally {
    if (_sessionInitPromise === pending) _sessionInitPromise = null;
  }
}

async function buildAuthHeaders(base: string, extra?: HeadersInit): Promise<Headers> {
  const headers = new Headers(extra);
  headers.delete(SESSION_HEADER_NAME);
  if (base === trustedEngineOrigin) {
    const token = await resolveSessionToken();
    if (token) headers.set(SESSION_HEADER_NAME, token);
  } else if (base === "" && isLocalViteOrigin()) {
    headers.set("X-Omni-Preview", "1");
  }
  return headers;
}

let _pairHashListenerBound = false;
let _lastAttemptedPairCode: string | null = null;

async function tryPairFromHash(): Promise<boolean> {
  if (!isLocalViteOrigin()) return false;
  const code = new URLSearchParams(location.hash.slice(1)).get("omni-pair");
  if (!code || code === _lastAttemptedPairCode) return false;
  _lastAttemptedPairCode = code;
  history.replaceState(null, "", location.pathname + location.search);
  try {
    const res = await fetch("/api/browser-pair", {
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      headers: { "X-Omni-Pair": code },
    });
    if (res.ok) {
      window.dispatchEvent(new CustomEvent("omni:paired"));
      return true;
    }
  } catch {
    // ignore network failure
  }
  return false;
}

export async function initializeDesktopAccess(): Promise<void> {
  if (isLocalViteOrigin()) {
    await tryPairFromHash();
    if (!_pairHashListenerBound && typeof window !== "undefined") {
      _pairHashListenerBound = true;
      window.addEventListener("hashchange", () => {
        void tryPairFromHash();
      });
    }
  }
  if (!isTauriRuntime()) return;
  await resolveSessionToken();
  await ensureDesktopSession();
  window.addEventListener("focus", () => { void ensureDesktopSession(); });
  window.addEventListener("online", () => { void ensureDesktopSession(); });

  // Native elements cannot attach a request header. If cookies are expired or
  // WebView policy blocks cross-site cookies, retry the exact resource by ticket.
  const ticketFor = async (url: URL) => {
    if (getApiBase() !== trustedEngineOrigin || url.origin !== trustedEngineOrigin ||
        !url.pathname.startsWith("/api/v1/")) return null;
    const response = await fetch(trustedEngineOrigin + "/api/v1/auth/ticket", {
      method: "POST", redirect: "error",
      headers: await buildAuthHeaders(trustedEngineOrigin, { "Content-Type": "application/json" }),
      body: JSON.stringify({ path_prefix: url.pathname }),
    });
    if (!response.ok) return null;
    const { ticket } = await response.json();
    url.searchParams.set("ticket", ticket);
    return url.href;
  };
  document.addEventListener("error", (event) => {
    const element = event.target;
    if (!(element instanceof HTMLImageElement || element instanceof HTMLMediaElement) || !element.src) return;
    const url = new URL(element.src);
    if (url.origin !== trustedEngineOrigin || (url.searchParams.has("ticket") && Date.now() < Number(element.dataset.omniExpiry || 0)) ||
        getApiBase() !== trustedEngineOrigin || element.dataset.omniRetry === element.src) return;
    const original = element.src;
    element.dataset.omniRetry = original;
    event.stopImmediatePropagation();
    void ticketFor(url).catch(() => null).then((href) => {
      if (!element.isConnected || element.src !== original) return;
      if (href) {
        element.dataset.omniExpiry = String(Date.now() + 285_000);
        element.src = href;
      }
      else element.dispatchEvent(new Event("error"));
    });
  }, true);
  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[download]") : null;
    if (!link || getApiBase() !== trustedEngineOrigin) return;
    const url = new URL(link.href);
    if (url.origin !== trustedEngineOrigin || !url.pathname.startsWith("/api/v1/") || url.searchParams.has("ticket")) return;
    event.preventDefault();
    void ticketFor(url).catch(() => null).then((href) => {
      if (!href) { window.alert("下载授权失败，请检查本地引擎连接并重试"); return; }
      const download = document.createElement("a");
      download.href = href;
      download.download = link.download;
      download.click();
    });
  }, true);
}

async function requestText(path: string, signal?: AbortSignal): Promise<string> {
  const base = getApiBase();
  await ensureDesktopSession();
  const headers = await buildAuthHeaders(base);
  const res = await fetch(`${base}${path}`, {
    method: "GET",
    signal,
    redirect: "error",
    credentials: base === trustedEngineOrigin || base === "" ? "include" : "omit",
    headers,
  });
  if (!res.ok) {
    throw new ApiHttpError(res.status, `读取文本失败 (${res.status})`);
  }
  return res.text();
}

export async function fetchTaskRawText(taskId: string, signal?: AbortSignal): Promise<string> {
  return requestText(`/api/v1/tasks/${taskId}/raw`, signal);
}

export async function fetchFileRawText(fileId: string, signal?: AbortSignal): Promise<string> {
  return requestText(`/api/v1/files/${fileId}/raw`, signal);
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getApiBase();
  await ensureDesktopSession();
  const headers = await buildAuthHeaders(base, init?.headers);
  if (!headers.has("Content-Type") && !(init?.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${base}${path}`, {
    ...init,
    redirect: "error",
    credentials: base === trustedEngineOrigin || base === "" ? "include" : "omit",
    headers,
  });
  if (!res.ok) {
    let detail = `请求失败 (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore json parse error
    }
    throw new ApiHttpError(res.status, detail);
  }
  return res.json() as Promise<T>;
}

export async function fetchHealth(refresh = false): Promise<HealthStatus> {
  return requestJson<HealthStatus>(
    refresh ? "/api/v1/health?refresh=true" : "/api/v1/health",
  );
}

export async function updateEngineSettings(
  payload: Partial<EngineSettings>,
): Promise<HealthStatus> {
  return requestJson<HealthStatus>("/api/v1/settings", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function fetchStorageSummary(): Promise<StorageSummary> {
  return requestJson<StorageSummary>("/api/v1/storage/summary");
}

export async function cleanupStorage(payload: {
  targets: StorageBucketName[];
  older_than_hours?: number;
}): Promise<StorageCleanupResult> {
  return requestJson<StorageCleanupResult>("/api/v1/storage/cleanup", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function clearMyCloudSessionData(): Promise<ClearMineResult> {
  return requestJson<ClearMineResult>("/api/v1/storage/clear-mine", {
    method: "POST",
  });
}

export async function uploadFiles(files: File[]): Promise<UploadedFile[]> {
  const base = getApiBase();
  await ensureDesktopSession();
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  const headers = await buildAuthHeaders(base);
  const res = await fetch(`${base}/api/v1/files/upload`, {
    method: "POST",
    redirect: "error",
    credentials: base === trustedEngineOrigin || base === "" ? "include" : "omit",
    headers,
    body: form,
  });
  if (!res.ok) {
    let detail = `上传文件失败 (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore
    }
    throw new ApiHttpError(res.status, detail);
  }
  const data = (await res.json()) as { files: UploadedFile[] };
  return data.files;
}

export async function registerLocalPaths(paths: string[]): Promise<UploadedFile[]> {
  const data = await requestJson<{ files: UploadedFile[] }>("/api/v1/files/register-local", {
    method: "POST",
    body: JSON.stringify({ paths }),
  });
  return data.files;
}

export async function verifyFiles(
  fileIds: string[],
): Promise<{ existing: string[]; missing: string[] }> {
  if (fileIds.length === 0) return { existing: [], missing: [] };
  return requestJson<{ existing: string[]; missing: string[] }>("/api/v1/files/verify", {
    method: "POST",
    body: JSON.stringify({ file_ids: fileIds }),
  });
}

// Document endpoints
export async function batchConvertDocs(payload: {
  file_ids: string[];
  target_format: string;
  pptx_mode?: "visual" | "editable";
  dpi?: number;
  long_image?: boolean;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/doc/batch-convert", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export type PdfPageSizeMode = "a4" | "a4_auto" | "fit_width" | "original";

export async function imagesToPdf(payload: {
  file_ids: string[];
  output_name?: string;
  page_size?: PdfPageSizeMode;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/doc/images-to-pdf", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

// PDF toolkit endpoints
export async function mergePdfs(payload: {
  file_ids: string[];
  output_name?: string;
  normalize_a4?: boolean;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/pdf/merge", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function organizePdf(payload: {
  file_id: string;
  mode: "every_page" | "ranges" | "delete" | "rotate";
  ranges?: string;
  rotate_angle?: number;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/pdf/organize", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function compressPdfs(payload: {
  file_ids: string[];
  level: "low" | "medium" | "high";
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/pdf/compress", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function watermarkPdf(payload: {
  file_ids: string[];
  mode: "text" | "image";
  text?: string;
  watermark_file_id?: string | null;
  position: "tile" | "center" | "top_left" | "top_right" | "bottom_left" | "bottom_right";
  opacity?: number;
  font_size?: number;
  angle?: number;
  color?: string;
  scale_ratio?: number;
  pages_scope?: "all" | "first";
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/pdf/watermark", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export interface PdfWatermarkPreviewReq {
  file_id: string;
  page?: number;
  mode: "text" | "image";
  text?: string;
  watermark_file_id?: string | null;
  position: "tile" | "center" | "top_left" | "top_right" | "bottom_left" | "bottom_right";
  opacity: number;
  font_size: number;
  angle: number;
  color: string;
  scale_ratio?: number;
}

export async function fetchPdfWatermarkPreview(
  payload: PdfWatermarkPreviewReq,
  signal?: AbortSignal,
): Promise<Blob> {
  const base = getApiBase();
  await ensureDesktopSession();
  const headers = await buildAuthHeaders(base, { "Content-Type": "application/json" });
  const res = await fetch(`${base}/api/v1/pdf/watermark/preview`, {
    method: "POST",
    signal,
    redirect: "error",
    credentials: base === trustedEngineOrigin || base === "" ? "include" : "omit",
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let detail = `水印样张渲染失败 (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore non-json error body
    }
    throw new ApiHttpError(res.status, detail);
  }
  return res.blob();
}

export async function encryptPdf(payload: {
  file_ids: string[];
  user_password: string;
  owner_password?: string;
  allow_print?: boolean;
  allow_copy?: boolean;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/pdf/encrypt", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function decryptPdf(payload: {
  file_ids: string[];
  password: string;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/pdf/decrypt", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

// Image toolkit endpoints
export async function compressImages(payload: {
  file_ids: string[];
  preset: "light" | "balanced" | "extreme" | "custom";
  quality?: number;
  strip_exif?: boolean;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/image/compress", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function convertImages(payload: {
  file_ids: string[];
  target_format: "jpg" | "png" | "webp" | "bmp" | "ico";
  quality?: number;
  bg_color?: string;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/image/convert", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function resizeRotateImages(payload: {
  file_ids: string[];
  mode: "percent" | "exact";
  percent?: number;
  width?: number | null;
  height?: number | null;
  keep_aspect?: boolean;
  rotate_angle?: number;
  quality?: number;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/image/resize-rotate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function watermarkImages(payload: {
  file_ids: string[];
  mode: "text" | "image";
  text?: string;
  watermark_file_id?: string | null;
  position: "tile" | "center" | "top_left" | "top_right" | "bottom_left" | "bottom_right";
  opacity?: number;
  font_size?: number;
  angle?: number;
  color?: string;
  scale_ratio?: number;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/image/watermark", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function cropImages(payload: {
  file_ids: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  normalized?: boolean;
  quality?: number;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/image/crop", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

// Video toolkit endpoints
export async function compressVideos(payload: {
  file_ids: string[];
  preset: "wechat" | "light" | "balanced" | "high" | "custom";
  crf?: number | null;
  resolution: "original" | "1080p" | "720p" | "480p";
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/video/compress", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function trimVideo(payload: {
  file_id: string;
  start_time: string;
  end_time: string;
  lossless?: boolean;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/video/trim", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function convertVideos(payload: {
  file_ids: string[];
  target_format: "mp4" | "mov" | "mkv" | "webm";
  mute?: boolean;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/video/convert", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function videoToGif(payload: {
  file_id: string;
  start_time: string;
  end_time: string;
  fps?: number;
  width?: number;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/video/to-gif", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export type OcrOutputFormat = "txt" | "docx" | "searchable_pdf";
export type OcrPdfMode = "auto" | "force";

export async function ocrExtract(payload: {
  file_ids: string[];
  output_format?: OcrOutputFormat;
  pdf_mode?: OcrPdfMode;
  dpi?: number;
  merge_output?: boolean;
  output_name?: string;
  page_range?: string;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/ocr/extract", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

// Document Scan endpoints (photo-to-scan enhance & digital-to-scan simulate)
export type ScanMode = "enhance" | "simulate";
export type ScanColorMode = "color" | "gray" | "bw";
export type ScanOutputFormat = "jpg" | "png" | "pdf";
export type ScanPageSize = "a4" | "a4_auto" | "original";

export interface ScanParams {
  mode: ScanMode;
  color_mode: ScanColorMode;
  strength: number; // 0.0 .. 1.0
  auto_deskew: boolean;
  sharpen: boolean;
  tilt_deg: number; // 0.0 .. 2.5
  paper_texture: boolean;
  ink_grain: boolean;
  seed?: number;
}

export interface ScanPreviewReq extends ScanParams {
  file_id: string;
  page?: number;
}

export interface ScanProcessReq extends ScanParams {
  file_ids: string[];
  output_format?: ScanOutputFormat;
  merge_pdf?: boolean;
  page_size?: ScanPageSize;
  dpi?: number;
  output_name?: string;
}

export async function fetchScanPreview(
  payload: ScanPreviewReq,
  signal?: AbortSignal,
): Promise<Blob> {
  const base = getApiBase();
  await ensureDesktopSession();
  const headers = await buildAuthHeaders(base, { "Content-Type": "application/json" });
  const res = await fetch(`${base}/api/v1/scan/preview`, {
    method: "POST",
    signal,
    redirect: "error",
    credentials: base === trustedEngineOrigin || base === "" ? "include" : "omit",
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let detail = `样张预览渲染失败 (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore non-json error body
    }
    throw new ApiHttpError(res.status, detail);
  }
  return res.blob();
}

export async function processScan(payload: ScanProcessReq): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/scan/process", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

// Audio endpoints
export async function extractAudio(payload: {
  file_ids: string[];
  target_format: string;
  bitrate: string;
  sample_rate?: number | null;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/audio/extract", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function transcodeAudio(payload: {
  file_ids: string[];
  target_format: string;
  bitrate: string;
  sample_rate?: number | null;
  channels?: number | null;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/audio/transcode", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function trimAudio(payload: {
  file_id: string;
  start_time: string;
  end_time: string;
  target_format?: string;
  lossless?: boolean;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/audio/trim", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function concatAudio(payload: {
  file_ids: string[];
  target_format: string;
  bitrate: string;
  output_name?: string;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/audio/concat", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

export async function compressNormalizeAudio(payload: {
  file_ids: string[];
  target_format: string;
  bitrate: string;
  normalize_loudness: boolean;
  target_lufs: number;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/audio/compress-normalize", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return data.tasks;
}

// Tasks & SSE
export async function listTasks(): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>("/api/v1/tasks");
  return data.tasks;
}

export async function getTask(taskId: string): Promise<TaskRecord> {
  return requestJson<TaskRecord>(`/api/v1/tasks/${taskId}`);
}

export async function cancelTask(taskId: string): Promise<void> {
  await requestJson(`/api/v1/tasks/${taskId}/cancel`, { method: "POST" });
}

export async function deleteTask(taskId: string): Promise<void> {
  await requestJson(`/api/v1/tasks/${taskId}`, { method: "DELETE" });
}

export async function clearFinishedTasks(): Promise<void> {
  await requestJson("/api/v1/tasks/clear-finished", { method: "POST" });
}

export function getDownloadUrl(taskId: string, filename?: string): string {
  const base = `${getApiBase()}/api/v1/tasks/${taskId}/download`;
  if (filename && filename.trim()) {
    return `${base}?filename=${encodeURIComponent(filename.trim())}`;
  }
  return base;
}

export function getFileDownloadUrl(fileId: string, filename?: string): string {
  const base = `${getApiBase()}/api/v1/files/${fileId}/download`;
  if (filename && filename.trim()) {
    return `${base}?filename=${encodeURIComponent(filename.trim())}`;
  }
  return base;
}

export function getTaskRawUrl(taskId: string): string {
  return `${getApiBase()}/api/v1/tasks/${taskId}/raw`;
}

export interface OcrPageDetail {
  file_id: string;
  name: string;
  kind: "pdf" | "image";
  page: number;
  heading?: string | null;
  text: string;
  char_count?: number;
  truncated?: boolean;
}

export interface OcrTaskDetail {
  full_text: string;
  char_count: number;
  line_count: number;
  page_count: number;
  ocr_pages: number;
  output_format: string;
  pages: OcrPageDetail[];
}

export async function fetchTaskOcrDetail(
  taskId: string,
  signal?: AbortSignal,
): Promise<OcrTaskDetail> {
  return requestJson<OcrTaskDetail>(`/api/v1/tasks/${taskId}/ocr-detail`, {
    signal,
  });
}

export async function fetchTaskPreviewInfo(taskId: string): Promise<PreviewInfo> {
  return requestJson<PreviewInfo>(`/api/v1/tasks/${taskId}/preview-info`);
}

export function getTaskPreviewPageUrl(
  taskId: string,
  page: number,
  dpi = 160,
): string {
  return `${getApiBase()}/api/v1/tasks/${taskId}/preview-page/${page}?dpi=${dpi}`;
}

export interface PreviewInfo {
  kind: "document" | "image" | "audio" | "video" | "text";
  ext: string;
  name: string;
  page_count?: number;
}

export async function fetchPreviewInfo(fileId: string): Promise<PreviewInfo> {
  return requestJson<PreviewInfo>(`/api/v1/files/${fileId}/preview-info`);
}

export function getRawFileUrl(fileId: string): string {
  return `${getApiBase()}/api/v1/files/${fileId}/raw`;
}

export function getPreviewPageUrl(
  fileId: string,
  page: number,
  dpi = 150,
): string {
  return `${getApiBase()}/api/v1/files/${fileId}/preview-page/${page}?dpi=${dpi}`;
}

export function getThumbnailUrl(fileId: string, width = 220): string {
  return `${getApiBase()}/api/v1/files/${fileId}/thumbnail?width=${width}`;
}

export interface TaskEventSubscriptionOptions {
  onNotFound?: (taskId: string) => void;
  onError?: (err: Error) => void;
  pollIntervalMs?: number;
  maxReconnects?: number;
  maxConsecutivePollErrors?: number;
}

export function isTerminalTaskStatus(status: TaskRecord["status"]): boolean {
  return status === "done" || status === "error" || status === "cancelled";
}

/**
 * Subscribe to a task's real-time SSE stream with automatic poll fallback + bounded reconnects.
 * Cleans up EventSource, reconnect timers, poll timers, and unload listeners on terminal state,
 * 404 (engine restart / vanished task), or explicit unsubscribe.
 */
export function subscribeTaskEvents(
  taskId: string,
  onUpdate: (task: TaskRecord) => void,
  options?: TaskEventSubscriptionOptions,
): () => void {
  const pollIntervalMs = options?.pollIntervalMs ?? 1200;
  const maxReconnects = options?.maxReconnects ?? 3;
  const maxConsecutivePollErrors = options?.maxConsecutivePollErrors ?? 8;

  let closed = false;
  let es: EventSource | null = null;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempts = 0;
  let consecutivePollErrors = 0;
  let pollInFlight = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (es) {
      es.onmessage = null;
      es.onerror = null;
      es.close();
      es = null;
    }
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("beforeunload", cleanup);
    }
  };

  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", cleanup);
  }

  const handleRecord = (record: TaskRecord) => {
    if (closed) return;
    consecutivePollErrors = 0;
    onUpdate(record);
    if (isTerminalTaskStatus(record.status)) {
      cleanup();
    }
  };

  const pollOnce = async () => {
    if (closed || pollInFlight) return;
    pollInFlight = true;
    try {
      const rec = await getTask(taskId);
      handleRecord(rec);
    } catch (err) {
      if (closed) return;
      if (err instanceof ApiHttpError && err.status === 404) {
        cleanup();
        options?.onNotFound?.(taskId);
        return;
      }
      consecutivePollErrors += 1;
      if (consecutivePollErrors >= maxConsecutivePollErrors) {
        cleanup();
        options?.onError?.(
          err instanceof Error ? err : new Error("任务状态同步中断，请检查本地引擎连接"),
        );
      }
    } finally {
      pollInFlight = false;
    }
  };

  const ensureFallbackPolling = () => {
    if (closed || pollTimer !== null) return;
    void pollOnce();
    pollTimer = setInterval(() => {
      void pollOnce();
    }, pollIntervalMs);
  };

  const openStream = () => {
    if (closed) return;
    if (typeof EventSource === "undefined") {
      ensureFallbackPolling();
      return;
    }
    try {
      es = new EventSource(`${getApiBase()}/api/v1/tasks/${taskId}/events`, {
        withCredentials: getApiBase() === trustedEngineOrigin || getApiBase() === "",
      });
    } catch {
      ensureFallbackPolling();
      return;
    }

    es.onmessage = (evt) => {
      if (closed) return;
      try {
        const parsed = JSON.parse(evt.data) as TaskRecord & { error?: string };
        if (parsed.error === "not_found" && !parsed.task_id) {
          cleanup();
          options?.onNotFound?.(taskId);
          return;
        }
        if (parsed.task_id) {
          reconnectAttempts = 0;
          handleRecord(parsed);
        }
      } catch {
        // ignore malformed event frames
      }
    };

    es.onerror = () => {
      if (closed) return;
      if (es) {
        es.onmessage = null;
        es.onerror = null;
        es.close();
        es = null;
      }
      // Immediately start HTTP polling fallback so progress never stalls
      ensureFallbackPolling();
      if (reconnectAttempts < maxReconnects) {
        const delay = 1500 * Math.pow(2, reconnectAttempts);
        reconnectAttempts += 1;
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (!closed) openStream();
        }, delay);
      }
    };
  };

  void ensureDesktopSession().finally(() => {
    if (!closed) openStream();
  });

  return cleanup;
}

/** Promote a finished task output into the shared file registry for instant cross-tool handoff. */
export async function promoteTaskOutput(taskId: string): Promise<UploadedFile> {
  const data = await requestJson<{ file: UploadedFile }>(
    `/api/v1/tasks/${taskId}/promote`,
    { method: "POST" },
  );
  return data.file;
}

/** Bundle multiple finished task outputs into one ZIP and trigger a browser download. */
export async function batchDownloadTasks(taskIds: string[]): Promise<void> {
  if (taskIds.length === 0) return;
  const base = getApiBase();
  await ensureDesktopSession();
  const headers = await buildAuthHeaders(base, {
    "Content-Type": "application/json",
  });
  const res = await fetch(`${base}/api/v1/tasks/batch-download`, {
    method: "POST",
    redirect: "error",
    credentials: base === trustedEngineOrigin || base === "" ? "include" : "omit",
    headers,
    body: JSON.stringify({ task_ids: taskIds }),
  });
  if (!res.ok) {
    let detail = `批量打包下载失败 (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore
    }
    throw new ApiHttpError(res.status, detail);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `OmniToolbox_outputs_${taskIds.length}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------------------------------------------------------------------------
// Modular Plugin System & Audio Adapter Extensions
// ---------------------------------------------------------------------------

export type AppEdition = "public" | "dev";
export type PluginTier = "standard" | "dev" | "local";
export type PluginStatus = "loaded" | "disabled" | "error" | "incompatible";

export interface PluginWorkflowNodeDescriptor {
  kind: string;
  plugin_id: string;
  plugin_name: string;
  plugin_version: string;
  node_key: string;
  title: string;
  short_desc: string;
  category: "plugin";
  icon_name: string;
  input_type: "any" | "video" | "audio" | "pdf" | "office" | "image";
  output_type: "any" | "video" | "audio" | "pdf" | "office" | "image";
  multi_input: boolean;
  default_params: Record<string, unknown>;
  fields: {
    key: string;
    label: string;
    type: "text" | "password" | "select" | "number" | "toggle" | "files" | "logo_file" | "time";
    placeholder?: string;
    options?: { value: string; label: string }[];
    min?: number;
    max?: number;
    step?: number;
    helper?: string;
  }[];
}

export interface BackendPluginRecord {
  id: string;
  name: string;
  version: string;
  api_version: string;
  tier: PluginTier;
  source: "builtin" | "dev" | "local";
  description: string;
  author: string;
  capabilities: string[];
  status: PluginStatus;
  enabled: boolean;
  error: string | null;
  loaded_at: number | null;
  workflow_nodes: PluginWorkflowNodeDescriptor[];
}

export interface AudioAdapterRecord {
  adapter_id: string;
  plugin_id: string;
  display_name: string;
  extensions: string[];
  priority: number;
  is_authorized_decoder: boolean;
  description: string;
}

export interface PluginRegistrySnapshot {
  edition: AppEdition;
  locked: boolean;
  allow_local_plugins: boolean;
  allow_dev_tools: boolean;
  api_version: string;
  local_plugins_dir: string | null;
  plugins: BackendPluginRecord[];
  audio_adapters: AudioAdapterRecord[];
  workflow_nodes: PluginWorkflowNodeDescriptor[];
}

export interface PluginDiagnosticsSnapshot {
  edition: {
    edition: AppEdition;
    locked: boolean;
    allow_local_plugins: boolean;
    allow_dev_tools: boolean;
    dev_modules_present: boolean;
  };
  api_version: string;
  local_plugins_dir: string;
  plugin_counts: {
    total: number;
    loaded: number;
    disabled: number;
    error: number;
    incompatible: number;
  };
  audio_adapter_count: number;
  workflow_node_count: number;
}

export async function fetchPlugins(): Promise<PluginRegistrySnapshot> {
  return requestJson<PluginRegistrySnapshot>("/api/v1/plugins");
}

export async function enablePlugin(pluginId: string): Promise<{
  plugin: BackendPluginRecord;
  audio_adapters: AudioAdapterRecord[];
  workflow_nodes: PluginWorkflowNodeDescriptor[];
}> {
  return requestJson(`/api/v1/plugins/${encodeURIComponent(pluginId)}/enable`, {
    method: "POST",
  });
}

export async function disablePlugin(pluginId: string): Promise<{
  plugin: BackendPluginRecord;
  audio_adapters: AudioAdapterRecord[];
  workflow_nodes: PluginWorkflowNodeDescriptor[];
}> {
  return requestJson(`/api/v1/plugins/${encodeURIComponent(pluginId)}/disable`, {
    method: "POST",
  });
}

export async function reloadLocalPlugins(): Promise<{
  plugins: BackendPluginRecord[];
  audio_adapters: AudioAdapterRecord[];
  workflow_nodes: PluginWorkflowNodeDescriptor[];
}> {
  return requestJson("/api/v1/plugins/reload", { method: "POST" });
}

export async function fetchPluginDiagnostics(): Promise<PluginDiagnosticsSnapshot> {
  return requestJson<PluginDiagnosticsSnapshot>("/api/v1/plugins/diagnostics");
}

export async function executePluginWorkflowNode(payload: {
  node_kind: string;
  file_ids: string[];
  params: Record<string, unknown>;
}): Promise<TaskRecord[]> {
  const data = await requestJson<{ tasks: TaskRecord[] }>(
    "/api/v1/plugins/workflow/execute",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return data.tasks;
}
