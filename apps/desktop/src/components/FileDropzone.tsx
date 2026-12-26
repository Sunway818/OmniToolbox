import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Eye,
  GripVertical,
  Lock,
  Play,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import {
  getRawFileUrl,
  getThumbnailUrl,
  isTauriRuntime,
  registerLocalPaths,
  UploadedFile,
  uploadFiles,
} from "../api/client";
import {
  AudioTrimControl,
  InlineAudioPlayer,
} from "./preview/InlineAudioPlayer";
import { QuickLookModal } from "./preview/QuickLookModal";
import { EmblemKind, ZoneEmblem } from "./ui/ZoneEmblem";
import { useAppStore } from "../stores/useAppStore";
import {
  extractFilesFromDataTransfer,
  getCanonicalFileExtension,
  isExtensionAllowed,
  normalizeDroppedFile,
} from "../utils/fileDropHelpers";

export type FilesStateUpdate =
  | UploadedFile[]
  | ((prev: UploadedFile[]) => UploadedFile[]);

interface FileDropzoneProps {
  accept: string;
  extensions?: string[];
  multiple?: boolean;
  reorderable?: boolean;
  maxFiles?: number;
  maxFileSizeMB?: number;
  emblemKind?: EmblemKind;
  label: string;
  hint: string;
  formatTags?: string[];
  files: UploadedFile[];
  onFilesChange: (next: FilesStateUpdate) => void;
  autoExpandAudio?: boolean;
  trimControl?: AudioTrimControl;
  compact?: boolean;
}

const AUDIO_EXTS = new Set([".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg"]);
const VIDEO_EXTS = new Set([".mp4", ".mkv", ".mov", ".avi", ".webm", ".flv"]);
const THUMB_EXTS = new Set([
  ".pdf",
  ".doc",
  ".docx",
  ".ppt",
  ".pptx",
  ".xls",
  ".xlsx",
  ".png",
  ".jpg",
  ".jpeg",
  ".jfif",
  ".webp",
  ".bmp",
  ".gif",
]);
const SLIDE_EXTS = new Set([".ppt", ".pptx"]);
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".jfif", ".webp", ".bmp", ".gif"]);

interface FileCoverThumbProps {
  fileId: string;
  ext: string;
  extLabel: string;
  name: string;
}

const FileCoverThumb: React.FC<FileCoverThumbProps> = ({
  fileId,
  ext,
  extLabel,
  name,
}) => {
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");

  useEffect(() => {
    setStatus("loading");
  }, [fileId]);

  const isSlide = SLIDE_EXTS.has(ext);
  const isImage = IMAGE_EXTS.has(ext);

  if (status === "error") {
    return (
      <span
        className="tabular-nums flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-[11px] font-semibold tracking-wider"
        style={{
          background: "var(--glass-well)",
          color: "var(--ink-primary)",
          border: "1px solid var(--hairline)",
        }}
      >
        {extLabel}
      </span>
    );
  }

  const sizeClass = isSlide
    ? "h-[44px] w-[66px]"
    : isImage
      ? "h-[48px] w-[48px]"
      : "h-[54px] w-[42px]";
  const thumbWidth = isSlide ? 66 : isImage ? 48 : 42;
  const thumbHeight = isSlide ? 44 : isImage ? 48 : 54;

  return (
    <span
      className={`relative block shrink-0 overflow-hidden rounded-[8px] transition-transform duration-200 group-hover:scale-[1.04] ${sizeClass}`}
      style={{
        background: isImage ? "var(--glass-well)" : "#ffffff",
        border: "1px solid var(--hairline-strong)",
        boxShadow: "0 4px 10px -4px rgba(38, 30, 22, 0.18)",
      }}
    >
      {status === "loading" && (
        <span
          className="absolute inset-0 flex animate-pulse items-center justify-center"
          style={{ background: "var(--emblem-paper-back)" }}
        >
          <span
            className="tabular-nums text-[11px] font-semibold tracking-wider"
            style={{ color: "var(--ink-muted)" }}
          >
            {extLabel}
          </span>
        </span>
      )}

      <img
        src={getThumbnailUrl(fileId, isSlide ? 260 : 220)}
        alt={isImage ? `${name} 预览缩略图` : `${name} 首页封面`}
        width={thumbWidth}
        height={thumbHeight}
        loading="lazy"
        onLoad={() => setStatus("loaded")}
        onError={() => setStatus("error")}
        className={`h-full w-full transition-opacity duration-300 ${
          isImage ? "object-cover" : "object-cover object-top dark:brightness-[0.9] dark:contrast-[0.96]"
        } ${status === "loaded" ? "opacity-100" : "opacity-0"}`}
      />

      {status === "loaded" && (
        <span
          className="tabular-nums pointer-events-none absolute right-0.5 bottom-0.5 rounded-[4px] px-1 py-[1px] text-[11px] leading-none font-semibold uppercase"
          style={{
            background: "rgba(32, 26, 20, 0.78)",
            color: "#fbf8f3",
            backdropFilter: "blur(4px)",
          }}
        >
          {extLabel}
        </span>
      )}
    </span>
  );
};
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
  ".jfif",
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
  reorderable = false,
  maxFiles = 20,
  maxFileSizeMB = 200,
  emblemKind = "pdf",
  label,
  hint,
  formatTags,
  files,
  onFilesChange,
  autoExpandAudio = false,
  trimControl,
  compact = false,
}) => {
  const health = useAppStore((s) => s.health);
  const isCloudMode = health?.deploy_mode === "cloud";
  const effectiveMaxFileSizeMB =
    isCloudMode && health?.cloud_limits?.max_file_mb
      ? Math.min(maxFileSizeMB, health.cloud_limits.max_file_mb)
      : maxFileSizeMB;

  const inputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceTargetIdRef = useRef<string | null>(null);
  const dragDepthRef = useRef(0);
  const dragRowIndexRef = useRef<number | null>(null);
  const filesRef = useRef<UploadedFile[]>(files);
  const uploadingCountRef = useRef(0);
  const inFlightSlotsRef = useRef(0);
  const uploadHandlerRef = useRef<(incoming: File[]) => Promise<void>>(async () => {});

  filesRef.current = files;

  const [draggingExternal, setDraggingExternal] = useState(false);
  const [dragOverRowIdx, setDragOverRowIdx] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeAudioId, setActiveAudioId] = useState<string | null>(null);
  const [audioAutoPlay, setAudioAutoPlay] = useState(true);
  const [previewFile, setPreviewFile] = useState<UploadedFile | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!confirmClear) return;
    if (files.length < 2) {
      setConfirmClear(false);
      return;
    }
    const timer = window.setTimeout(() => setConfirmClear(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmClear, files.length]);

  // Reset lingering drag highlight whenever drag ends anywhere or window loses drag
  useEffect(() => {
    const resetDrag = () => {
      dragDepthRef.current = 0;
      setDraggingExternal(false);
    };
    window.addEventListener("dragend", resetDrag);
    window.addEventListener("drop", resetDrag);
    return () => {
      window.removeEventListener("dragend", resetDrag);
      window.removeEventListener("drop", resetDrag);
    };
  }, []);

  // Support Ctrl+V pasting of copied images/files (e.g. from WeChat or screenshots)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const pasted = extractFilesFromDataTransfer(e.clipboardData);
      if (pasted.length === 0) return;
      e.preventDefault();
      void uploadHandlerRef.current(pasted);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  useEffect(() => {
    if (!autoExpandAudio) return;
    if (files.length === 0) {
      setActiveAudioId(null);
      return;
    }
    const first = files[0];
    if (AUDIO_EXTS.has(first.meta.ext.toLowerCase())) {
      setAudioAutoPlay(false);
      setActiveAudioId(first.file_id);
    }
  }, [autoExpandAudio, files]);

  const allowedExtSet = extensions?.length
    ? new Set(extensions.map((e) => e.toLowerCase().replace(/^\./, "")))
    : null;

  const validateAndUploadFiles = async (incoming: File[]) => {
    if (incoming.length === 0) return;
    const raw = incoming.map((f, idx) => normalizeDroppedFile(f, idx));
    const issues: string[] = [];
    const valid: File[] = [];

    const maxBytes = effectiveMaxFileSizeMB * 1024 * 1024;
    const currentCount = filesRef.current.length + inFlightSlotsRef.current;
    const remainingSlots = multiple ? Math.max(0, maxFiles - currentCount) : 1;

    for (const f of raw) {
      const ext = getCanonicalFileExtension(f);

      if (!isExtensionAllowed(ext, allowedExtSet)) {
        issues.push(`「${f.name}」格式不支持（仅支持 ${extensions?.map((e) => e.toUpperCase()).join(" / ")}）`);
        continue;
      }
      if (f.size === 0) {
        issues.push(`「${f.name}」为空文件或已损坏`);
        continue;
      }
      if (f.size > maxBytes) {
        issues.push(`「${f.name}」超过单文件 ${effectiveMaxFileSizeMB} MB 上限`);
        continue;
      }
      if (valid.length >= remainingSlots) {
        issues.push(
          multiple
            ? `单次最多支持 ${maxFiles} 个文件，已忽略超出部分`
            : "当前模式仅支持单个文件，已自动采用首个文件",
        );
        break;
      }
      valid.push(f);
    }

    if (valid.length === 0) {
      setNotice(issues.join("；") || "未检测到有效文件");
      if (inputRef.current) inputRef.current.value = "";
      return;
    }

    const batch = multiple ? valid : [valid[0]];
    uploadingCountRef.current += 1;
    inFlightSlotsRef.current += batch.length;
    setUploading(true);
    setNotice(issues.length > 0 ? issues.join("；") : null);
    try {
      const uploaded = await uploadFiles(batch);
      onFilesChange((prev) => {
        if (!multiple) return uploaded;
        const merged = [...prev, ...uploaded];
        return merged.slice(0, maxFiles);
      });

      const encryptedPdfs = uploaded.filter(
        (u) =>
          u.meta.ext.toLowerCase() === ".pdf" &&
          Boolean(u.meta.encrypted || u.meta.needs_password),
      );
      const brokenPdfs = uploaded.filter(
        (u) =>
          u.meta.ext.toLowerCase() === ".pdf" &&
          !u.meta.encrypted &&
          !u.meta.needs_password &&
          (!u.meta.pages || u.meta.pages <= 0),
      );
      if (brokenPdfs.length > 0) {
        const names = brokenPdfs.map((b) => `「${b.name}」`).join("、");
        setNotice(`${names} 无法读取页数，文件可能已损坏`);
      } else if (encryptedPdfs.length > 0) {
        const names = encryptedPdfs.map((b) => `「${b.name}」`).join("、");
        setNotice(`${names} 受打开密码保护，暂不直接预览，可直接输入密码解密`);
      }
    } catch (err) {
      setNotice(
        err instanceof Error
          ? err.message
          : isCloudMode
            ? "文件上传失败，请稍后重试"
            : "文件上传失败，请检查本地引擎连接",
      );
    } finally {
      inFlightSlotsRef.current = Math.max(0, inFlightSlotsRef.current - batch.length);
      uploadingCountRef.current = Math.max(0, uploadingCountRef.current - 1);
      if (uploadingCountRef.current === 0) {
        setUploading(false);
      }
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  uploadHandlerRef.current = validateAndUploadFiles;

  const validateAndUploadBrowserFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    await validateAndUploadFiles(Array.from(fileList));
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
        const paths: string[] = Array.isArray(selected) ? selected : [selected];
        const remaining = multiple ? Math.max(0, maxFiles - files.length) : 1;
        const sliced: string[] = paths.slice(0, remaining);
        if (sliced.length === 0) {
          setNotice(`最多支持导入 ${maxFiles} 个文件`);
          return;
        }
        setUploading(true);
        setNotice(
          paths.length > remaining ? `超出数量限制，仅载入前 ${remaining} 个文件` : null,
        );
        const registered = await registerLocalPaths(sliced);
        onFilesChange((prev) =>
          multiple ? [...prev, ...registered].slice(0, maxFiles) : registered,
        );
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "选择本地文件失败");
      } finally {
        setUploading(false);
      }
      return;
    }
    inputRef.current?.click();
  };

  const validateAndReplaceBrowserFile = async (fileList: FileList | null) => {
    const targetId = replaceTargetIdRef.current;
    replaceTargetIdRef.current = null;
    if (!fileList || fileList.length === 0 || !targetId) return;
    const raw = normalizeDroppedFile(fileList[0], 0);
    const ext = getCanonicalFileExtension(raw);
    const maxBytes = effectiveMaxFileSizeMB * 1024 * 1024;

    if (!isExtensionAllowed(ext, allowedExtSet)) {
      setNotice(
        `「${raw.name}」格式不支持（仅支持 ${extensions?.map((e) => e.toUpperCase()).join(" / ")}）`,
      );
      if (replaceInputRef.current) replaceInputRef.current.value = "";
      return;
    }
    if (raw.size === 0) {
      setNotice(`「${raw.name}」为空文件或已损坏`);
      if (replaceInputRef.current) replaceInputRef.current.value = "";
      return;
    }
    if (raw.size > maxBytes) {
      setNotice(`「${raw.name}」超过单文件 ${effectiveMaxFileSizeMB} MB 上限`);
      if (replaceInputRef.current) replaceInputRef.current.value = "";
      return;
    }

    uploadingCountRef.current += 1;
    setUploading(true);
    setNotice(null);
    try {
      const uploaded = await uploadFiles([raw]);
      if (uploaded.length > 0) {
        const replacement = uploaded[0];
        if (activeAudioId === targetId) setActiveAudioId(null);
        if (previewFile?.file_id === targetId) setPreviewFile(null);
        onFilesChange((prev) =>
          prev.map((item) => (item.file_id === targetId ? replacement : item)),
        );
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "替换文件失败，请检查本地引擎连接");
    } finally {
      uploadingCountRef.current = Math.max(0, uploadingCountRef.current - 1);
      if (uploadingCountRef.current === 0) setUploading(false);
      if (replaceInputRef.current) replaceInputRef.current.value = "";
    }
  };

  const handleReplaceFile = async (targetFileId: string) => {
    if (isTauriRuntime()) {
      try {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const selected = await open({
          multiple: false,
          filters: extensions?.length ? [{ name: label, extensions }] : undefined,
        });
        if (!selected) return;
        const singlePath = Array.isArray(selected) ? selected[0] : selected;
        if (!singlePath) return;
        setUploading(true);
        setNotice(null);
        const registered = await registerLocalPaths([singlePath]);
        if (registered.length > 0) {
          const replacement = registered[0];
          if (activeAudioId === targetFileId) setActiveAudioId(null);
          if (previewFile?.file_id === targetFileId) setPreviewFile(null);
          onFilesChange((prev) =>
            prev.map((item) => (item.file_id === targetFileId ? replacement : item)),
          );
        }
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "替换本地文件失败");
      } finally {
        setUploading(false);
      }
      return;
    }
    replaceTargetIdRef.current = targetFileId;
    replaceInputRef.current?.click();
  };

  const removeFile = (fileId: string) => {
    if (activeAudioId === fileId) setActiveAudioId(null);
    if (previewFile?.file_id === fileId) setPreviewFile(null);
    onFilesChange((prev) => prev.filter((f) => f.file_id !== fileId));
  };

  const moveFile = (fromIdx: number, toIdx: number) => {
    onFilesChange((prev) => {
      if (fromIdx === toIdx || toIdx < 0 || toIdx >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
  };

  const handleRowClick = (f: UploadedFile) => {
    const ext = f.meta.ext.toLowerCase();
    if (AUDIO_EXTS.has(ext)) {
      setAudioAutoPlay(true);
      setActiveAudioId((curr) => (curr === f.file_id ? null : f.file_id));
    } else if (QUICKLOOK_EXTS.has(ext)) {
      setPreviewFile(f);
    }
  };

  // External file drag handlers (ignored when reordering internal rows)
  const isExternalFileDrag = (e: React.DragEvent) =>
    dragRowIndexRef.current === null &&
    (e.dataTransfer.types.includes("Files") || e.dataTransfer.items?.length > 0);

  const onContainerDragEnter = (e: React.DragEvent) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    dragDepthRef.current += 1;
    setDraggingExternal(true);
  };

  const onContainerDragOver = (e: React.DragEvent) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!draggingExternal) setDraggingExternal(true);
  };

  const onContainerDragLeave = (e: React.DragEvent) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDraggingExternal(false);
    }
  };

  const onContainerDrop = (e: React.DragEvent) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    dragDepthRef.current = 0;
    setDraggingExternal(false);
    const dropped = extractFilesFromDataTransfer(e.dataTransfer);
    void validateAndUploadFiles(dropped);
  };

  const cloudRetentionNote =
    isCloudMode && health?.cloud_limits?.retention_minutes
      ? ` · ${health.cloud_limits.retention_minutes} 分钟后自动清理`
      : "";
  const limitSummary = multiple
    ? `最多 ${maxFiles} 个文件 · 单文件上限 ${effectiveMaxFileSizeMB} MB${cloudRetentionNote}`
    : `单文件模式 · 上限 ${effectiveMaxFileSizeMB} MB${cloudRetentionNote}`;

  return (
    <div
      onDragEnter={onContainerDragEnter}
      onDragOver={onContainerDragOver}
      onDragLeave={onContainerDragLeave}
      onDrop={onContainerDrop}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => void validateAndUploadBrowserFiles(e.target.files)}
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept={accept}
        multiple={false}
        className="hidden"
        onChange={(e) => void validateAndReplaceBrowserFile(e.target.files)}
      />

      {files.length === 0 ? (
        <button
          type="button"
          onClick={() => void handlePickFiles()}
          className={`focus-ring-outline group relative flex w-full cursor-pointer flex-col items-center justify-center overflow-hidden rounded-[20px] px-6 text-center select-none sm:px-9 ${
            compact
              ? "min-h-[184px] py-5 sm:min-h-[196px] sm:py-6"
              : "min-h-[228px] py-7 sm:min-h-[244px] sm:py-8"
          }`}
          style={{
            background: draggingExternal
              ? "var(--glass-elevated)"
              : "var(--glass-subsurface)",
            border: draggingExternal
              ? "1.5px dashed var(--zone-accent)"
              : "1.5px dashed var(--drop-border)",
            transform: draggingExternal ? "scale(1.01)" : "scale(1)",
            boxShadow: draggingExternal
              ? "0 20px 44px -18px var(--zone-accent-soft), inset 0 1px 0 rgba(255,255,255,0.85)"
              : "inset 0 1px 3px rgba(62, 48, 34, 0.03)",
            transition:
              "transform 220ms var(--ease-out), background 180ms ease, border-color 180ms ease, box-shadow 200ms ease",
          }}
        >
          {/* Bespoke Sculptural Tactile Emblem for Each Studio Zone */}
          <span className={`block ${compact ? "mb-2 scale-[0.86]" : "mb-3 scale-[0.94]"}`}>
            <ZoneEmblem kind={emblemKind} dragging={draggingExternal} />
          </span>

          <span
            className={`block ${compact ? "text-[15.5px]" : "text-[16.5px]"} font-semibold tracking-[-0.02em]`}
            style={{ color: "var(--ink-primary)" }}
          >
            {uploading ? "正在导入文件…" : draggingExternal ? "松开鼠标即可导入" : label}
          </span>

          <span
            className="text-balance mt-1.5 block max-w-md text-[12.5px] leading-relaxed"
            style={{ color: "var(--ink-secondary)" }}
          >
            {hint}
          </span>

          {formatTags && formatTags.length > 0 && (
            <span className={`${compact ? "mt-3" : "mt-4"} flex flex-wrap items-center justify-center gap-1.5`}>
              {formatTags.map((tag) => (
                <span
                  key={tag}
                  className="tabular-nums rounded-full px-2.5 py-0.5 text-[11px] font-medium tracking-wider uppercase transition-colors duration-180"
                  style={{
                    background: "var(--zone-accent-soft)",
                    color: "var(--zone-accent)",
                    border: "1px solid var(--zone-accent-border)",
                  }}
                >
                  {tag}
                </span>
              ))}
            </span>
          )}

          <span
            className={`tabular-nums block ${compact ? "mt-2.5" : "mt-3"} text-[11px]`}
            style={{ color: "var(--ink-muted)" }}
          >
            {limitSummary}
          </span>
        </button>
      ) : (
        <div
          className="animate-float-in space-y-3 rounded-[20px] transition-[box-shadow] duration-180"
          style={{
            boxShadow: draggingExternal ? "0 0 0 2px var(--drop-border-active)" : "none",
          }}
        >
          {/* File List Header */}
          {(() => {
            const hasAudioFiles = files.some((f) => AUDIO_EXTS.has(f.meta.ext.toLowerCase()));
            const hasVisualFiles = files.some((f) => !AUDIO_EXTS.has(f.meta.ext.toLowerCase()));
            const clickHint = hasAudioFiles && hasVisualFiles
              ? "点击文件可预览或试听"
              : hasAudioFiles
                ? "点击文件可展开试听"
                : "点击文件可预览";
            return (
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span
                    className="tabular-nums text-[13px] font-semibold"
                    style={{ color: "var(--ink-primary)" }}
                  >
                    已导入 {files.length} 个文件
                  </span>
                  <span className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                    {reorderable && files.length > 1
                      ? `拖拽左侧手柄可调整顺序 · ${clickHint}`
                      : clickHint}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {multiple && files.length < maxFiles && (
                    <button
                      type="button"
                      onClick={handlePickFiles}
                      className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium"
                    >
                      <Plus size={13} aria-hidden="true" />
                      继续添加
                    </button>
                  )}
                  {confirmClear && files.length >= 2 ? (
                    <div
                      role="group"
                      aria-label="确认清空文件队列"
                      className="inline-flex items-center gap-1 rounded-full px-1 py-0.5"
                      style={{
                        background: "var(--status-err-soft)",
                        border: "1px solid var(--status-err-border)",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmClear(false);
                          setActiveAudioId(null);
                          setPreviewFile(null);
                          setNotice(null);
                          onFilesChange([]);
                        }}
                        className="tabular-nums cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                        style={{ color: "var(--status-err)" }}
                      >
                        确认清空 ({files.length})？
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClear(false)}
                        className="cursor-pointer rounded-full px-2 py-1 text-[11.5px] transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                        style={{ color: "var(--ink-secondary)" }}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        if (files.length >= 2) {
                          setConfirmClear(true);
                          return;
                        }
                        setActiveAudioId(null);
                        setPreviewFile(null);
                        setNotice(null);
                        onFilesChange([]);
                      }}
                      className="cursor-pointer rounded-full px-2.5 py-1.5 text-[12px] transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      清空
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {/* File Manifest Container */}
          <div
            className="max-h-[380px] overscroll-contain overflow-y-auto rounded-[18px]"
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
                const isEncryptedPdf =
                  ext === ".pdf" &&
                  Boolean(f.meta.encrypted || f.meta.needs_password);
                const canPreview = isAudio || QUICKLOOK_EXTS.has(ext);
                const audioExpanded = isAudio && activeAudioId === f.file_id;
                const isBrokenPdf =
                  ext === ".pdf" &&
                  !isEncryptedPdf &&
                  (!f.meta.pages || f.meta.pages <= 0);
                const isDropTarget = dragOverRowIdx === idx;

                return (
                  <li
                    key={f.file_id}
                    draggable={reorderable && files.length > 1}
                    onDragStart={(e) => {
                      if (!reorderable) return;
                      dragRowIndexRef.current = idx;
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", String(idx));
                    }}
                    onDragOver={(e) => {
                      if (dragRowIndexRef.current === null) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverRowIdx !== idx) setDragOverRowIdx(idx);
                    }}
                    onDrop={(e) => {
                      if (dragRowIndexRef.current === null) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const from = dragRowIndexRef.current;
                      dragRowIndexRef.current = null;
                      setDragOverRowIdx(null);
                      moveFile(from, idx);
                    }}
                    onDragEnd={() => {
                      dragRowIndexRef.current = null;
                      setDragOverRowIdx(null);
                    }}
                    className="animate-nav-in relative transition-colors duration-150"
                    style={{
                      borderColor: "var(--hairline)",
                      animationDelay: `${Math.min(idx * 35, 210)}ms`,
                      boxShadow: isDropTarget
                        ? "inset 0 2px 0 0 var(--accent-bar)"
                        : "none",
                    }}
                  >
                    <div
                      className={`group flex items-center justify-between gap-3 px-4 py-3.5 transition-colors duration-150 sm:px-5 ${
                        canPreview
                          ? "hover:bg-black/[0.024] dark:hover:bg-white/[0.032]"
                          : ""
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        {reorderable && files.length > 1 && (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span
                              className="cursor-grab active:cursor-grabbing"
                              style={{ color: "var(--ink-muted)" }}
                              title="拖拽调整顺序"
                            >
                              <GripVertical size={15} aria-hidden="true" />
                            </span>
                            <span
                              className="tabular-nums w-5 text-center text-[11px] font-semibold"
                              style={{ color: "var(--ink-muted)" }}
                            >
                              {String(idx + 1).padStart(2, "0")}
                            </span>
                          </div>
                        )}

                        {(() => {
                          const rowContent = (
                            <>
                              {isEncryptedPdf ? (
                                <span
                                  className="flex h-[54px] w-[42px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-[8px]"
                                  style={{
                                    background: "var(--zone-accent-soft)",
                                    color: "var(--zone-accent)",
                                    border: "1px solid var(--zone-accent-border)",
                                  }}
                                  title="AES-256 加密 PDF（不请求缩略图）"
                                >
                                  <Lock size={14} strokeWidth={2} aria-hidden="true" />
                                  <span className="tabular-nums text-[11px] font-semibold">
                                    锁
                                  </span>
                                </span>
                              ) : THUMB_EXTS.has(ext) ? (
                                <FileCoverThumb
                                  fileId={f.file_id}
                                  ext={ext}
                                  extLabel={extLabel}
                                  name={f.name}
                                />
                              ) : (
                                <span
                                  className="tabular-nums flex h-9 w-11 shrink-0 items-center justify-center rounded-[10px] text-[11px] font-semibold tracking-wider transition-colors"
                                  style={{
                                    background: audioExpanded
                                      ? "var(--ink-primary)"
                                      : "var(--glass-well)",
                                    color: audioExpanded
                                      ? "var(--cta-text)"
                                      : "var(--ink-primary)",
                                    border: "1px solid var(--hairline)",
                                  }}
                                >
                                  {extLabel}
                                </span>
                              )}

                              <span className="block min-w-0 flex-1">
                                <span
                                  className="block truncate text-[13.5px] font-medium sm:text-[14px]"
                                  style={{ color: "var(--ink-primary)" }}
                                >
                                  {f.name}
                                </span>
                                <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span
                                    className="tabular-nums text-[12px]"
                                    style={{ color: "var(--ink-muted)" }}
                                  >
                                    {formatBytes(f.meta.size_bytes)}
                                    {f.meta.pages ? ` · ${f.meta.pages} 页` : ""}
                                    {f.meta.width && f.meta.height
                                      ? ` · ${f.meta.width} × ${f.meta.height}`
                                      : ""}
                                    {f.meta.media?.duration
                                      ? ` · ${formatDuration(f.meta.media.duration)}`
                                      : ""}
                                    {f.meta.media?.has_video || VIDEO_EXTS.has(ext)
                                      ? `${
                                          f.meta.media?.width && f.meta.media?.height
                                            ? ` · ${f.meta.media.width}×${f.meta.media.height}`
                                            : ""
                                        }${
                                          f.meta.media?.fps
                                            ? ` · ${Math.round(f.meta.media.fps)} fps`
                                            : ""
                                        }`
                                      : f.meta.media?.sample_rate
                                        ? ` · ${(f.meta.media.sample_rate / 1000).toFixed(1)} kHz`
                                        : ""}
                                  </span>
                                  {isEncryptedPdf && (
                                    <span
                                      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                                      style={{
                                        background: "var(--zone-accent-soft)",
                                        color: "var(--zone-accent)",
                                      }}
                                    >
                                      <Lock size={10} aria-hidden="true" />
                                      已加密（需密码解锁后预览）
                                    </span>
                                  )}
                                  {isBrokenPdf && (
                                    <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                                      <AlertCircle size={11} aria-hidden="true" />
                                      页数解析异常（文件可能已损坏）
                                    </span>
                                  )}
                                </span>
                              </span>
                            </>
                          );

                          if (canPreview) {
                            return (
                              <button
                                type="button"
                                onClick={() => handleRowClick(f)}
                                aria-expanded={isAudio ? audioExpanded : undefined}
                                aria-label={
                                  isAudio
                                    ? audioExpanded
                                      ? `收起试听 ${f.name}`
                                      : `播放试听 ${f.name}`
                                    : `预览 ${f.name}`
                                }
                                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-[10px] text-left"
                              >
                                {rowContent}
                                <span
                                  aria-hidden="true"
                                  className={`btn-ghost-glass inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-opacity duration-150 ${
                                    audioExpanded
                                      ? "opacity-100"
                                      : "opacity-85 group-hover:opacity-100 group-focus-within:opacity-100"
                                  }`}
                                >
                                  {isAudio ? (
                                    <>
                                      <Play size={11} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                                      {audioExpanded ? "收起" : "播放"}
                                    </>
                                  ) : (
                                    <>
                                      <Eye size={12} aria-hidden="true" />
                                      预览
                                    </>
                                  )}
                                </span>
                              </button>
                            );
                          }

                          return (
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              {rowContent}
                            </div>
                          );
                        })()}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        {/* Mobile-friendly quick reorder arrows */}
                        {reorderable && files.length > 1 && (
                          <div className="flex items-center gap-0.5 sm:opacity-65 sm:transition-opacity sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveFile(idx, idx - 1)}
                              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-25 focus-visible:opacity-100 dark:hover:bg-white/[0.08]"
                              style={{ color: "var(--ink-secondary)" }}
                              title="上移一位"
                              aria-label="上移一位"
                            >
                              <ArrowUp size={13} aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === files.length - 1}
                              onClick={() => moveFile(idx, idx + 1)}
                              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-25 focus-visible:opacity-100 dark:hover:bg-white/[0.08]"
                              style={{ color: "var(--ink-secondary)" }}
                              title="下移一位"
                              aria-label="下移一位"
                            >
                              <ArrowDown size={13} aria-hidden="true" />
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleReplaceFile(f.file_id)}
                          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-[background-color,opacity,transform] duration-150 hover:bg-black/[0.06] active:scale-[0.94] sm:opacity-65 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100 dark:hover:bg-white/[0.08]"
                          style={{ color: "var(--ink-secondary)" }}
                          title="替换为其他文件"
                          aria-label={`替换 ${f.name}`}
                        >
                          <RefreshCw size={13} aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() => removeFile(f.file_id)}
                          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-[background-color,opacity,transform] duration-150 hover:bg-black/[0.06] active:scale-[0.94] sm:opacity-65 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100 dark:hover:bg-white/[0.08]"
                          style={{ color: "var(--ink-secondary)" }}
                          title="移除此文件"
                          aria-label={`移除 ${f.name}`}
                        >
                          <X size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {audioExpanded && (
                      <InlineAudioPlayer
                        src={getRawFileUrl(f.file_id)}
                        initialDuration={f.meta.media?.duration || 0}
                        autoPlay={audioAutoPlay}
                        trimControl={trimControl}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          {multiple ? (
            <button
              type="button"
              disabled={files.length >= maxFiles}
              onClick={() => void handlePickFiles()}
              className="tabular-nums flex w-full flex-wrap items-center justify-between gap-2 rounded-[14px] border border-dashed px-3.5 py-2.5 text-left text-[11.5px] transition-colors enabled:cursor-pointer enabled:hover:bg-black/[0.02] dark:enabled:hover:bg-white/[0.03] disabled:cursor-not-allowed disabled:opacity-65"
              style={{
                borderColor: draggingExternal
                  ? "var(--zone-accent)"
                  : "var(--drop-border)",
                background: draggingExternal
                  ? "var(--zone-accent-soft)"
                  : "transparent",
                color: draggingExternal
                  ? "var(--zone-accent)"
                  : "var(--ink-muted)",
              }}
            >
              <span>
                {uploading
                  ? "正在连续导入文件…"
                  : draggingExternal
                    ? "松开即可继续追加文件"
                    : "继续拖入文件到此处或按 Ctrl+V 粘贴（支持连续拖拽导入）"}
              </span>
              <span>
                {files.length} / {maxFiles} · 单文件上限 {maxFileSizeMB} MB
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handlePickFiles()}
              className="tabular-nums flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 rounded-[14px] border border-dashed px-3.5 py-2 text-left text-[11.5px] transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
              style={{
                borderColor: draggingExternal
                  ? "var(--zone-accent)"
                  : "var(--drop-border)",
                background: draggingExternal
                  ? "var(--zone-accent-soft)"
                  : "transparent",
                color: draggingExternal
                  ? "var(--zone-accent)"
                  : "var(--ink-muted)",
              }}
            >
              <span>
                {uploading
                  ? "正在替换文件…"
                  : draggingExternal
                    ? "松开即可直接替换为新文件"
                    : "拖入新文件到此处或按 Ctrl+V 粘贴可直接替换"}
              </span>
              <span>单文件模式 · 上限 {maxFileSizeMB} MB</span>
            </button>
          )}
        </div>
      )}

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="animate-float-in mt-3.5 flex items-start gap-2.5 rounded-2xl border border-amber-700/20 bg-amber-500/10 px-4 py-3 text-[12.5px] text-amber-900 dark:border-amber-400/20 dark:text-amber-200"
        >
          <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words leading-relaxed">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="shrink-0 cursor-pointer rounded-full opacity-60 hover:opacity-100"
            title="关闭提示"
            aria-label="关闭提示"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      <QuickLookModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  );
};
