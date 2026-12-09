import type { UploadedFile } from "../api/client";

export const AUDIO_MEDIA_EXTS = new Set([
  ".mp3",
  ".wav",
  ".flac",
  ".aac",
  ".m4a",
  ".ogg",
  ".opus",
]);

export const VIDEO_MEDIA_EXTS = new Set([
  ".mp4",
  ".mkv",
  ".mov",
  ".avi",
  ".webm",
  ".flv",
  ".m4v",
]);

export function isPlayableAudioOrVideo(file: UploadedFile): boolean {
  const ext = (file.meta?.ext || "").toLowerCase();
  return AUDIO_MEDIA_EXTS.has(ext) || VIDEO_MEDIA_EXTS.has(ext);
}

export function isVideoFile(file: UploadedFile): boolean {
  const ext = (file.meta?.ext || "").toLowerCase();
  return VIDEO_MEDIA_EXTS.has(ext);
}
