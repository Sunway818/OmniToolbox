/** Dual-mode API client: works seamlessly against local Python sidecar or Phase 2 cloud API. */

export interface DependencyStatus {
  available: boolean;
  path?: string | null;
  version?: string | null;
}

export interface HealthStatus {
  status: string;
  version: string;
  platform: string;
  python_version: string;
  output_dir: string;
  dependencies: {
    ffmpeg: DependencyStatus;
    ffprobe: DependencyStatus;
    libreoffice: DependencyStatus;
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
  input_size_bytes?: number | null;
  output_size_bytes?: number | null;
  elapsed_sec?: number | null;
  error?: string | null;
  meta?: Record<string, unknown>;
  created_at: number;
  updated_at: number;
}

const DEFAULT_LOCAL_API = "http://127.0.0.1:18765";

export function getApiBase(): string {
  return localStorage.getItem("omni_api_base") || DEFAULT_LOCAL_API;
}

export function setApiBase(url: string): void {
  localStorage.setItem("omni_api_base", url.replace(/\/+$/, ""));
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getApiBase()}${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    let detail = `请求失败 (${res.status})`;
    try {
      const body = await res.json();
      if (body?.detail) detail = String(body.detail);
    } catch {
      // ignore json parse error
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export async function fetchHealth(refresh = false): Promise<HealthStatus> {
  return requestJson<HealthStatus>(
    refresh ? "/api/v1/health?refresh=true" : "/api/v1/health",
  );
}

export async function updateEngineSettings(payload: {
  custom_output_dir: string;
  custom_libreoffice_path: string;
  custom_ffmpeg_path: string;
}): Promise<HealthStatus> {
  return requestJson<HealthStatus>("/api/v1/settings", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function uploadFiles(files: File[]): Promise<UploadedFile[]> {
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  const res = await fetch(`${getApiBase()}/api/v1/files/upload`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    throw new Error(`上传文件失败 (${res.status})`);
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

export async function imagesToPdf(payload: {
  file_ids: string[];
  output_name?: string;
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

export async function cancelTask(taskId: string): Promise<void> {
  await requestJson(`/api/v1/tasks/${taskId}/cancel`, { method: "POST" });
}

export async function clearFinishedTasks(): Promise<void> {
  await requestJson("/api/v1/tasks/clear-finished", { method: "POST" });
}

export function getDownloadUrl(taskId: string): string {
  return `${getApiBase()}/api/v1/tasks/${taskId}/download`;
}

export function getTaskRawUrl(taskId: string): string {
  return `${getApiBase()}/api/v1/tasks/${taskId}/raw`;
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
  kind: "document" | "image" | "audio" | "video";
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

export function subscribeTaskEvents(
  taskId: string,
  onUpdate: (task: TaskRecord) => void,
): () => void {
  const es = new EventSource(`${getApiBase()}/api/v1/tasks/${taskId}/events`);
  es.onmessage = (evt) => {
    try {
      const parsed = JSON.parse(evt.data) as TaskRecord;
      if (parsed.task_id) {
        onUpdate(parsed);
        if (["done", "error", "cancelled"].includes(parsed.status)) {
          es.close();
        }
      }
    } catch {
      // ignore malformed event
    }
  };
  es.onerror = () => {
    es.close();
  };
  return () => es.close();
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
