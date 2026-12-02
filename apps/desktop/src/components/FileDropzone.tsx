import React, { useRef, useState } from "react";
import { ArrowUp, Eye, Play, Plus, X } from "lucide-react";
import {
  getRawFileUrl,
  isTauriRuntime,
  registerLocalPaths,
  UploadedFile,
  uploadFiles,
} from "../api/client";
import { InlineAudioPlayer } from "./preview/InlineAudioPlayer";
import { QuickLookModal } from "./preview/QuickLookModal";

interface FileDropzoneProps {
  accept: string;
  extensions?: string[];
  multiple?: boolean;
  label: string;
  hint: string;
  formatTags?: string[];
  files: UploadedFile[];
  onFilesChange: (files: UploadedFile[]) => void;
}

const AUDIO_EXTS = new Set([".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg"]);
const QUICKLOOK_EXTS = new Set([
  ".pdf",
  ".ppt",
  ".pptx",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".bmp",
  ".gif",
  ".mp4",
  ".mkv",
  ".mov",
  ".avi",
  ".webm",
  ".flv",
]);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(sec?: number): string {
  if (!sec || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export const FileDropzone: React.FC<FileDropzoneProps> = ({
  accept,
  extensions,
  multiple = true,
  label,
  hint,
  formatTags,
  files,
  onFilesChange,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeAudioId, setActiveAudioId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<UploadedFile | null>(null);

  const handleBrowserFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setError(null);
    try {
      const selected = Array.from(fileList);
      const uploaded = await uploadFiles(multiple ? selected : [selected[0]]);
      onFilesChange(multiple ? [...files, ...uploaded] : uploaded);
    } catch (err) {
      setError(err instanceof Error ? err.message : "文件读取失败");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handlePickFiles = async () => {
    if (isTauriRuntime()) {
      try {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const selected = await open({
          multiple,
          filters: extensions?.length ? [{ name: label, extensions }] : undefined,
        });
        if (!selected) return;
        const paths = Array.isArray(selected) ? selected : [selected];
        setUploading(true);
        setError(null);
        const registered = await registerLocalPaths(paths);
        onFilesChange(multiple ? [...files, ...registered] : registered);
      } catch (err) {
        setError(err instanceof Error ? err.message : "选择本地文件失败");
      } finally {
        setUploading(false);
      }
      return;
    }
    inputRef.current?.click();
  };

  const removeFile = (fileId: string) => {
    if (activeAudioId === fileId) setActiveAudioId(null);
    if (previewFile?.file_id === fileId) setPreviewFile(null);
    onFilesChange(files.filter((f) => f.file_id !== fileId));
  };

  const handleRowClick = (f: UploadedFile) => {
    const ext = f.meta.ext.toLowerCase();
    if (AUDIO_EXTS.has(ext)) {
      setActiveAudioId((curr) => (curr === f.file_id ? null : f.file_id));
    } else if (QUICKLOOK_EXTS.has(ext)) {
      setPreviewFile(f);
    }
  };

  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(true);
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void handleBrowserFiles(e.dataTransfer.files);
  };

  return (
    <div onDragOver={onDragOver} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => void handleBrowserFiles(e.target.files)}
      />

      {files.length === 0 ? (
        <div
          onClick={handlePickFiles}
          className="group relative flex min-h-[340px] cursor-pointer flex-col items-center justify-center overflow-hidden rounded-[24px] px-10 py-14 text-center select-none"
          style={{
            background: dragging
              ? "var(--glass-elevated)"
              : "var(--glass-subsurface)",
            border: dragging
              ? "1.5px dashed var(--ink-primary)"
              : "1px dashed var(--hairline-strong)",
            transform: dragging ? "scale(1.015)" : "scale(1)",
            boxShadow: dragging
              ? "0 20px 44px -16px rgba(52, 40, 26, 0.18)"
              : "none",
            transition:
              "transform 420ms var(--spring-snappy), background 240ms ease, border-color 220ms ease, box-shadow 300ms ease",
          }}
        >
          {/* Animated Medallion + Subtle Breathing Halo */}
          <div className="relative mb-6">
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute -inset-3 rounded-[26px] transition-opacity duration-300 ${
                dragging
                  ? "animate-gentle-pulse opacity-100"
                  : "opacity-0 group-hover:opacity-60"
              }`}
              style={{ border: "1px solid var(--hairline-strong)" }}
            />
            <div
              className="relative flex h-16 w-16 items-center justify-center rounded-[22px] transition-all duration-420 group-hover:-translate-y-2 group-hover:scale-110 group-hover:-rotate-3 group-active:scale-95"
              style={{
                background: "var(--glass-elevated)",
                border: "1px solid var(--glass-border)",
                boxShadow:
                  "0 14px 30px -10px rgba(52, 40, 26, 0.18), inset 0 1px 0 rgba(255,255,255,0.92)",
                color: "var(--ink-primary)",
                transitionTimingFunction: "var(--spring-snappy)",
              }}
            >
              <ArrowUp
                size={24}
                strokeWidth={1.85}
                className={
                  dragging
                    ? "-translate-y-1 transition-transform duration-300"
                    : "transition-transform duration-300"
                }
              />
            </div>
          </div>

          <div
            className="text-[18px] font-semibold tracking-[-0.02em] transition-transform duration-300 group-hover:-translate-y-0.5"
            style={{
              color: "var(--ink-primary)",
              transitionTimingFunction: "var(--spring-snappy)",
            }}
          >
            {uploading ? "正在载入文件..." : dragging ? "松开即可导入" : label}
          </div>

          <p
            className="mt-2.5 max-w-lg text-[13.5px] leading-relaxed"
            style={{ color: "var(--ink-secondary)" }}
          >
            {hint}
          </p>

          {formatTags && formatTags.length > 0 && (
            <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
              {formatTags.map((tag, i) => (
                <span
                  key={tag}
                  className="tabular-nums rounded-full px-3.5 py-1 text-[11.5px] font-medium tracking-wider uppercase transition-transform duration-300 group-hover:-translate-y-0.5"
                  style={{
                    background: "var(--glass-well)",
                    color: "var(--ink-secondary)",
                    transitionDelay: `${i * 25}ms`,
                    transitionTimingFunction: "var(--spring-snappy)",
                  }}
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="animate-float-in space-y-3.5">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-3">
              <span
                className="tabular-nums text-[13px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                已载入 {files.length} 个文件
              </span>
              <span className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                点击任意文件即可预览或播放
              </span>
            </div>
            <div className="flex items-center gap-2">
              {multiple && (
                <button
                  type="button"
                  onClick={handlePickFiles}
                  className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium"
                >
                  <Plus size={13} />
                  继续添加
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveAudioId(null);
                  setPreviewFile(null);
                  onFilesChange([]);
                }}
                className="cursor-pointer rounded-full px-3 py-1.5 text-[12.5px] transition-opacity hover:opacity-100"
                style={{ color: "var(--ink-muted)" }}
              >
                清空
              </button>
            </div>
          </div>

          <div
            className="max-h-[380px] overflow-y-auto rounded-[20px]"
            style={{
              background: "var(--glass-subsurface)",
              border: "1px solid var(--hairline)",
            }}
          >
            <ul className="divide-y" style={{ borderColor: "var(--hairline)" }}>
              {files.map((f, idx) => {
                const ext = f.meta.ext.toLowerCase();
                const extLabel = ext.replace(".", "").toUpperCase() || "FILE";
                const isAudio = AUDIO_EXTS.has(ext);
                const canPreview = isAudio || QUICKLOOK_EXTS.has(ext);
                const audioExpanded = isAudio && activeAudioId === f.file_id;

                return (
                  <li
                    key={f.file_id}
                    className="animate-nav-in transition-colors duration-200"
                    style={{
                      borderColor: "var(--hairline)",
                      animationDelay: `${Math.min(idx * 40, 240)}ms`,
                    }}
                  >
                    <div
                      onClick={() => canPreview && handleRowClick(f)}
                      className={`group flex items-center justify-between gap-4 px-5 py-3.5 transition-all duration-200 ${
                        canPreview
                          ? "cursor-pointer hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
                          : ""
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-4 transition-transform duration-250 group-hover:translate-x-0.5">
                        <span
                          className="tabular-nums flex h-9 w-12 shrink-0 items-center justify-center rounded-[10px] text-[11px] font-semibold tracking-wider transition-transform duration-300 group-hover:scale-105"
                          style={{
                            background: audioExpanded
                              ? "var(--ink-primary)"
                              : "var(--glass-well)",
                            color: audioExpanded
                              ? "var(--cta-text)"
                              : "var(--ink-primary)",
                            transitionTimingFunction: "var(--spring-snappy)",
                          }}
                        >
                          {extLabel}
                        </span>
                        <div className="min-w-0">
                          <div
                            className="truncate text-[14px] font-medium"
                            style={{ color: "var(--ink-primary)" }}
                          >
                            {f.name}
                          </div>
                          <div
                            className="tabular-nums mt-0.5 text-[12px]"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            {formatBytes(f.meta.size_bytes)}
                            {f.meta.pages ? ` · ${f.meta.pages} 页` : ""}
                            {f.meta.media?.duration
                              ? ` · ${formatDuration(f.meta.media.duration)}`
                              : ""}
                            {f.meta.media?.sample_rate
                              ? ` · ${(f.meta.media.sample_rate / 1000).toFixed(1)} kHz`
                              : ""}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {canPreview && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRowClick(f);
                            }}
                            className={`btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium transition-opacity duration-200 ${
                              audioExpanded
                                ? "opacity-100"
                                : "opacity-0 group-hover:opacity-100"
                            }`}
                          >
                            {isAudio ? (
                              <>
                                <Play size={11} fill="currentColor" strokeWidth={0} />
                                {audioExpanded ? "收起" : "播放"}
                              </>
                            ) : (
                              <>
                                <Eye size={12} />
                                预览
                              </>
                            )}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeFile(f.file_id);
                          }}
                          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full opacity-0 transition-all duration-200 group-hover:opacity-100 hover:scale-105 hover:bg-black/[0.06] active:scale-90 dark:hover:bg-white/[0.08]"
                          style={{ color: "var(--ink-secondary)" }}
                          title="移除"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>

                    {audioExpanded && (
                      <InlineAudioPlayer
                        src={getRawFileUrl(f.file_id)}
                        initialDuration={f.meta.media?.duration || 0}
                        autoPlay
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}

      {error && (
        <div className="mt-3 rounded-2xl border border-red-500/20 bg-red-500/8 px-4 py-2.5 text-[12.5px] text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      <QuickLookModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  );
};
