import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Columns2,
  Copy,
  Download,
  Eye,
  FolderOpen,
  Forward,
  Loader2,
  Lock,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import {
  batchDownloadTasks,
  fetchTaskRawText,
  getDownloadUrl,
  getTaskRawUrl,
  isTauriRuntime,
  promoteTaskOutput,
  TaskRecord,
} from "../api/client";
import { useAppStore, ZoneId } from "../stores/useAppStore";
import { getScrollBehavior } from "../utils/modalA11y";
import { InlineAudioPlayer } from "./preview/InlineAudioPlayer";
import { OcrCompareModal } from "./preview/OcrCompareModal";
import { QuickLookModal } from "./preview/QuickLookModal";
import { copyTextToClipboard } from "../utils/clipboard";

interface HandoffTarget {
  label: string;
  zone: ZoneId;
  subAction?: string;
  singleFileMode?: boolean;
}

const IMAGE_HANDOFF_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp"]);
const VIDEO_HANDOFF_EXTS = new Set([".mp4", ".mov", ".mkv", ".webm", ".avi", ".flv"]);

function getHandoffTargets(ext: string, isEncrypted: boolean): HandoffTarget[] {
  if (ext === ".pdf") {
    if (isEncrypted) {
      return [
        { label: "PDF 解密", zone: "doc-pdf", subAction: "pdf-security", singleFileMode: true },
      ];
    }
    return [
      { label: "PDF 体积压缩", zone: "doc-pdf", subAction: "pdf-compress" },
      { label: "PDF 拆分 · 旋转", zone: "doc-pdf", subAction: "pdf-split", singleFileMode: true },
      { label: "PDF 加密保护", zone: "doc-pdf", subAction: "pdf-security", singleFileMode: true },
      { label: "PDF 添加水印", zone: "doc-pdf-enhance", subAction: "pdf-watermark" },
      { label: "PDF 离线 OCR", zone: "doc-pdf-enhance", subAction: "pdf-ocr" },
      { label: "PDF 扫描件处理", zone: "doc-pdf-enhance", subAction: "pdf-scan" },
      { label: "PDF 转 Word", zone: "doc-word", subAction: "pdf-to-word" },
      { label: "PDF 转高清图片", zone: "doc-images", subAction: "pdf-to-images" },
    ];
  }
  if (IMAGE_HANDOFF_EXTS.has(ext)) {
    return [
      { label: "图片压缩瘦身", zone: "img-compress" },
      { label: "图片格式互转", zone: "img-convert" },
      { label: "缩放与旋转", zone: "img-resize" },
      { label: "图片裁剪", zone: "img-crop", singleFileMode: true },
      { label: "图片加水印", zone: "img-watermark" },
      { label: "图片合成 PDF", zone: "img-pdf" },
      { label: "扫描件制作", zone: "img-scan" },
      { label: "图片识字 (OCR)", zone: "img-ocr" },
    ];
  }
  if (AUDIO_OUTPUT_EXTS.has(ext)) {
    return [
      { label: "音频格式互转", zone: "audio-transcode" },
      { label: "音频精准裁剪", zone: "audio-edit", subAction: "trim", singleFileMode: true },
      { label: "多段音频拼接", zone: "audio-edit", subAction: "concat" },
      { label: "压缩与响度标准化", zone: "audio-enhance" },
    ];
  }
  if (VIDEO_HANDOFF_EXTS.has(ext)) {
    return [
      { label: "视频压缩瘦身", zone: "video-compress" },
      { label: "视频精准裁剪", zone: "video-trim", singleFileMode: true },
      { label: "视频格式互转", zone: "video-convert" },
      { label: "视频转高清 GIF", zone: "video-gif", singleFileMode: true },
      { label: "视频提取音频", zone: "audio-extract" },
    ];
  }
  return [];
}

interface JobStatusPanelProps {
  taskIds: string[];
  onReprocess: () => void;
  onDismiss: () => void;
  onForceOcr?: () => void;
}

const SIZE_COMPARE_EXCLUDED_KINDS = new Set([
  "ocr_extract",
  "audio_extract",
  "pdf_to_images",
  "pdf_to_word",
  "pdf_to_ppt",
  "video_to_gif",
]);

function cleanDisplayName(name?: string | null): string {
  if (!name) return "";
  return name.replace(/^(?:[0-9a-f]{12}_)+/i, "") || name;
}

const AUDIO_OUTPUT_EXTS = new Set([".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg"]);
const PREVIEWABLE_OUTPUT_EXTS = new Set([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".bmp",
  ".ico",
  ".mp4",
  ".mov",
  ".mkv",
  ".webm",
  ".txt",
]);

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getExt(name?: string | null): string {
  if (!name || !name.includes(".")) return "";
  return `.${name.split(".").pop()?.toLowerCase() || ""}`;
}

/**
 * Inline real-time status & outcome value visualization panel inside the active workspace.
 * Strictly renders real backend progress, input/output sizes, elapsed time, and instant audition/preview.
 */
export const JobStatusPanel: React.FC<JobStatusPanelProps> = ({
  taskIds,
  onReprocess,
  onDismiss,
  onForceOcr,
}) => {
  const { tasks, activeZone, zoneSubAction, cancelTaskById, handoffFileToTool } = useAppStore();
  const [auditionTaskId, setAuditionTaskId] = useState<string | null>(null);
  const [previewTask, setPreviewTask] = useState<TaskRecord | null>(null);
  const [compareTask, setCompareTask] = useState<TaskRecord | null>(null);
  const [expandedOcrIds, setExpandedOcrIds] = useState<Record<string, boolean>>({});
  const [copiedTaskId, setCopiedTaskId] = useState<string | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [handoffBusyId, setHandoffBusyId] = useState<string | null>(null);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [handoffMenu, setHandoffMenu] = useState<{
    task: TaskRecord;
    targets: HandoffTarget[];
    top: number;
    left: number;
    openUp: boolean;
  } | null>(null);
  const handoffMenuRef = useRef<HTMLDivElement>(null);
  const handoffTriggerRef = useRef<HTMLButtonElement | null>(null);
  const handoffItemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const panelRef = useRef<HTMLDivElement>(null);
  const prevTaskSigRef = useRef<string>("");
  const taskSig = taskIds.join(",");

  useEffect(() => {
    if (!taskSig) {
      prevTaskSigRef.current = "";
      return;
    }
    if (prevTaskSigRef.current && prevTaskSigRef.current !== taskSig) {
      const id = window.requestAnimationFrame(() => {
        panelRef.current?.scrollIntoView({ behavior: getScrollBehavior(), block: "nearest" });
      });
      prevTaskSigRef.current = taskSig;
      return () => window.cancelAnimationFrame(id);
    }
    if (!prevTaskSigRef.current) {
      const id = window.requestAnimationFrame(() => {
        panelRef.current?.scrollIntoView({ behavior: getScrollBehavior(), block: "nearest" });
      });
      prevTaskSigRef.current = taskSig;
      return () => window.cancelAnimationFrame(id);
    }
  }, [taskSig]);

  useEffect(() => {
    if (!handoffMenu) return;
    handoffItemRefs.current = handoffItemRefs.current.slice(0, handoffMenu.targets.length);
    const rafId = window.requestAnimationFrame(() => {
      handoffItemRefs.current[0]?.focus({ preventScroll: true });
    });

    const closeAndRestoreFocus = () => {
      setHandoffMenu(null);
      window.requestAnimationFrame(() => {
        if (handoffTriggerRef.current?.isConnected) {
          handoffTriggerRef.current.focus({ preventScroll: true });
        }
      });
    };

    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        handoffMenuRef.current?.contains(target) ||
        handoffTriggerRef.current?.contains(target)
      ) {
        return;
      }
      setHandoffMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeAndRestoreFocus();
        return;
      }
      if (e.key === "Tab") {
        setHandoffMenu(null);
        return;
      }
      const items = handoffItemRefs.current.filter(
        (el): el is HTMLButtonElement => Boolean(el),
      );
      if (items.length === 0) return;
      const activeIdx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const nextIdx = activeIdx >= 0 ? (activeIdx + 1) % items.length : 0;
        items[nextIdx]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prevIdx = activeIdx >= 0 ? (activeIdx - 1 + items.length) % items.length : items.length - 1;
        items[prevIdx]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        items[items.length - 1]?.focus();
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [handoffMenu]);

  if (taskIds.length === 0) return null;

  const matched = taskIds
    .map((id) => tasks.find((t) => t.task_id === id))
    .filter((t): t is TaskRecord => Boolean(t));

  if (matched.length === 0) return null;

  const doneTasks = matched.filter((t) => t.status === "done");

  const handleBatchDownload = async () => {
    if (doneTasks.length < 2 || batchBusy) return;
    setBatchBusy(true);
    setHandoffError(null);
    try {
      await batchDownloadTasks(doneTasks.map((t) => t.task_id));
    } catch (err) {
      setHandoffError(err instanceof Error ? err.message : "打包下载失败");
    } finally {
      setBatchBusy(false);
    }
  };

  const openHandoffMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    task: TaskRecord,
    targets: HandoffTarget[],
  ) => {
    handoffTriggerRef.current = e.currentTarget;
    if (handoffMenu?.task.task_id === task.task_id) {
      setHandoffMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const estH = Math.min(280, targets.length * 34 + 16);
    const openUp = window.innerHeight - rect.bottom - 12 < estH && rect.top > estH;
    const width = 188;
    const left = Math.max(10, Math.min(rect.right - width, window.innerWidth - width - 10));
    const top = openUp ? rect.top - 6 : rect.bottom + 6;
    setHandoffMenu({ task, targets, top, left, openUp });
  };

  const executeHandoff = async (task: TaskRecord, target: HandoffTarget) => {
    setHandoffMenu(null);
    setHandoffBusyId(task.task_id);
    setHandoffError(null);
    try {
      const promoted = await promoteTaskOutput(task.task_id);
      handoffFileToTool(promoted, target.zone, target.subAction, Boolean(target.singleFileMode));
    } catch (err) {
      setHandoffError(err instanceof Error ? err.message : "发送至下一步工具失败");
    } finally {
      setHandoffBusyId(null);
    }
  };

  const copyOcrText = async (task: TaskRecord) => {
    const preview = typeof task.meta?.ocr_text === "string" ? task.meta.ocr_text : "";
    const truncated = Boolean(task.meta?.ocr_truncated);
    let textToCopy = preview;
    if (truncated && getExt(task.output_name) === ".txt") {
      try {
        textToCopy = await fetchTaskRawText(task.task_id);
      } catch {
        textToCopy = preview;
      }
    }
    if (!textToCopy) return;
    if (await copyTextToClipboard(textToCopy)) {
      setCopiedTaskId(task.task_id);
      window.setTimeout(() => {
        setCopiedTaskId((curr) => (curr === task.task_id ? null : curr));
      }, 2000);
    }
  };

  const openInFolder = async (task: TaskRecord) => {
    if (!task.output_path || !isTauriRuntime()) return;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_in_folder", { path: task.output_path });
  };

  return (
    <div
      ref={panelRef}
      aria-live="polite"
      className="animate-float-in mt-5 space-y-3 pt-5"
      style={{ borderTop: "1px solid var(--hairline)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <span
          className="text-[12px] font-medium"
          style={{ color: "var(--ink-secondary)" }}
        >
          处理成果
        </span>
        <div className="flex items-center gap-2.5">
          {doneTasks.length >= 2 && (
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => void handleBatchDownload()}
              className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium disabled:opacity-50"
            >
              {batchBusy ? (
                <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              ) : (
                <Archive size={12} aria-hidden="true" />
              )}
              <span className="tabular-nums">
                {batchBusy
                  ? `正在打包 (${doneTasks.length})…`
                  : `打包下载全部 (${doneTasks.length})`}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setAuditionTaskId(null);
              setPreviewTask(null);
              setHandoffMenu(null);
              onDismiss();
            }}
            className="cursor-pointer text-[11.5px] opacity-70 hover:opacity-100"
            style={{ color: "var(--ink-muted)" }}
          >
            隐藏
          </button>
        </div>
      </div>

      {handoffError && (
        <div
          role="alert"
          aria-live="polite"
          className="break-words rounded-2xl border border-rose-500/20 bg-rose-500/10 px-3.5 py-2 text-[12px] text-rose-700 dark:text-rose-300"
        >
          {handoffError}
        </div>
      )}

      {matched.map((t) => {
        const isActive = t.status === "queued" || t.status === "running";
        const hasRealProgress = t.status === "running" && t.progress > 0;
        const outExt = getExt(t.output_name);
        const isEncryptedOutput = Boolean(
          t.meta?.encrypted || t.meta?.needs_password,
        );
        const isAudioOutput = t.status === "done" && AUDIO_OUTPUT_EXTS.has(outExt);
        const isQuickLookOutput =
          t.status === "done" &&
          !isEncryptedOutput &&
          PREVIEWABLE_OUTPUT_EXTS.has(outExt);
        const auditionOpen = isAudioOutput && auditionTaskId === t.task_id;

        const isCrossMediumTask = SIZE_COMPARE_EXCLUDED_KINDS.has(
          (t.kind || "").toLowerCase(),
        );
        const hasOutputSize =
          t.status === "done" &&
          typeof t.output_size_bytes === "number" &&
          t.output_size_bytes > 0;
        const hasSizeStats =
          !isCrossMediumTask &&
          hasOutputSize &&
          typeof t.input_size_bytes === "number" &&
          t.input_size_bytes > 0;

        const savedPct =
          hasSizeStats && t.output_size_bytes! < t.input_size_bytes!
            ? ((1 - t.output_size_bytes! / t.input_size_bytes!) * 100).toFixed(1)
            : null;
        const ocrNativePages = Number(t.meta?.ocr_native_pages ?? 0);
        const ocrRunPages = Number(t.meta?.ocr_ocr_pages ?? 0);
        const isOcrNoText =
          t.status === "done" &&
          (Boolean(t.meta?.ocr_no_text) ||
            (typeof t.meta?.ocr_text === "string" &&
              Number(t.meta?.ocr_char_count ?? 0) === 0));
        const displayTitle =
          t.output_name && t.status === "done"
            ? cleanDisplayName(t.output_name)
            : cleanDisplayName(t.title);

        return (
          <div
            key={t.task_id}
            className="overflow-hidden rounded-[20px]"
            style={{
              background: "var(--glass-subsurface)",
              border: "1px solid var(--hairline)",
            }}
          >
            <div className="px-4 py-3.5 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {t.status === "done" && (
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                      style={{
                        background: "var(--zone-accent-soft)",
                        color: "var(--zone-accent)",
                      }}
                    >
                      <Check size={14} strokeWidth={2.4} aria-hidden="true" />
                    </span>
                  )}
                  {t.status === "error" && (
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-rose-600/15 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300">
                      <AlertCircle size={14} aria-hidden="true" />
                    </span>
                  )}
                  {(isActive || t.status === "cancelled") && (
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{
                        background: isActive ? "var(--zone-accent)" : "var(--ink-muted)",
                      }}
                    />
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="truncate text-[13.5px] font-semibold"
                        style={{ color: "var(--ink-primary)" }}
                        title={displayTitle}
                      >
                        {displayTitle}
                      </span>
                      {hasRealProgress && (
                        <span
                          className="tabular-nums shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold"
                          style={{
                            background: "var(--zone-accent-soft)",
                            color: "var(--zone-accent)",
                          }}
                        >
                          {" "}{Math.round(t.progress)}%
                        </span>
                      )}
                    </div>

                    {/* Real Outcome Metrics Strip when done; real status message otherwise */}
                    {t.status === "done" ? (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px]">
                        {hasSizeStats ? (
                          <span
                            className="tabular-nums font-medium"
                            style={{ color: "var(--ink-secondary)" }}
                          >
                            {fmtBytes(t.input_size_bytes!)} →{" "}
                            <strong style={{ color: "var(--ink-primary)" }}>
                              {fmtBytes(t.output_size_bytes!)}
                            </strong>
                          </span>
                        ) : hasOutputSize ? (
                          <span
                            className="tabular-nums font-medium"
                            style={{ color: "var(--ink-secondary)" }}
                          >
                            输出{" "}
                            <strong style={{ color: "var(--ink-primary)" }}>
                              {fmtBytes(t.output_size_bytes!)}
                            </strong>
                          </span>
                        ) : null}
                        {savedPct && Number(savedPct) >= 1 && (
                          <span
                            className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-semibold"
                            style={{
                              background: "var(--zone-accent-soft)",
                              color: "var(--zone-accent)",
                            }}
                          >
                            减小 {savedPct}%
                          </span>
                        )}
                        {t.kind === "ocr_extract" && (ocrRunPages > 0 || ocrNativePages > 0) && (
                          <span
                            className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              background: "var(--glass-well)",
                              color: "var(--ink-secondary)",
                              border: "1px solid var(--hairline)",
                            }}
                          >
                            {ocrNativePages > 0 && ocrRunPages > 0
                              ? `OCR 识别 ${ocrRunPages} 页 · 原生提取 ${ocrNativePages} 页`
                              : ocrNativePages > 0
                                ? `原生文本提取 ${ocrNativePages} 页`
                                : `OCR 识别 ${ocrRunPages} 页`}
                          </span>
                        )}
                        {t.kind === "ocr_extract" && ocrNativePages > 0 && onForceOcr && (
                          <button
                            type="button"
                            onClick={onForceOcr}
                            className="cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-medium underline decoration-dotted underline-offset-2 transition-opacity hover:opacity-80"
                            style={{ color: "var(--zone-accent)" }}
                            title="若页面含内嵌图片文字未提取，可强制逐页重新识别"
                          >
                            强制全页重识
                          </button>
                        )}
                        {isOcrNoText && (
                          <span
                            className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              background: "var(--glass-well)",
                              color: "var(--ink-secondary)",
                              border: "1px solid var(--hairline)",
                            }}
                          >
                            未识别到文字
                          </span>
                        )}
                        {typeof t.elapsed_sec === "number" && (
                          <span
                            className="tabular-nums inline-flex items-center gap-1"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            <Clock size={11} aria-hidden="true" />
                            {t.elapsed_sec < 1
                              ? `${Math.round(t.elapsed_sec * 1000)}ms`
                              : `${t.elapsed_sec.toFixed(1)}s`}
                          </span>
                        )}
                      </div>
                    ) : (() => {
                      const statusText = t.status === "error" ? t.error || t.message : t.message;
                      return (
                        <div
                          title={statusText || undefined}
                          className={`mt-0.5 break-words text-[12px] leading-snug ${
                            t.status === "error"
                              ? "text-rose-700 dark:text-rose-300"
                              : "line-clamp-2"
                          }`}
                          style={{
                            color:
                              t.status === "error"
                                ? undefined
                                : "var(--ink-secondary)",
                          }}
                        >
                          {statusText}
                        </div>
                      );
                    })()}
                  </div>
                </div>

                <div className="flex flex-wrap shrink-0 items-center gap-1.5">
                  {isActive && (
                    <button
                      type="button"
                      onClick={() => void cancelTaskById(t.task_id)}
                      className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-medium"
                    >
                      <X size={13} aria-hidden="true" />
                      取消
                    </button>
                  )}

                  {t.status === "done" && (
                    <>
                      {isAudioOutput && (
                        <button
                          type="button"
                          aria-expanded={auditionOpen}
                          onClick={() =>
                            setAuditionTaskId((curr) =>
                              curr === t.task_id ? null : t.task_id,
                            )
                          }
                          className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium"
                        >
                          <Play size={11} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                          {auditionOpen ? "收起试听" : "试听成品"}
                        </button>
                      )}

                      {isEncryptedOutput && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
                          style={{
                            background: "var(--zone-accent-soft)",
                            color: "var(--zone-accent)",
                          }}
                          title="已启用打开密码保护，需解密后预览"
                        >
                          <Lock size={11} aria-hidden="true" />
                          AES-256 已加密
                        </span>
                      )}

                      {isQuickLookOutput && (
                        <button
                          type="button"
                          onClick={() => setPreviewTask(t)}
                          className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium"
                        >
                          <Eye size={12} aria-hidden="true" />
                          预览成品
                        </button>
                      )}

                      {isTauriRuntime() && t.output_path && (
                        <button
                          type="button"
                          onClick={() => void openInFolder(t)}
                          className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium"
                        >
                          <FolderOpen size={13} aria-hidden="true" />
                          目录
                        </button>
                      )}

                      {(() => {
                        const currentSub = zoneSubAction[activeZone];
                        const targets = getHandoffTargets(outExt, isEncryptedOutput).filter(
                          (target) => {
                            if (target.zone !== activeZone) return true;
                            if (!target.subAction) return false;
                            return target.subAction !== currentSub;
                          },
                        );
                        if (targets.length === 0) return null;
                        const busyThis = handoffBusyId === t.task_id;
                        const menuOpenForThis = handoffMenu?.task.task_id === t.task_id;
                        return (
                          <button
                            type="button"
                            disabled={busyThis}
                            aria-haspopup="menu"
                            aria-expanded={menuOpenForThis}
                            onClick={(e) => openHandoffMenu(e, t, targets)}
                            className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-medium disabled:opacity-50"
                            title="直接将此成品送入下一个工具继续处理（无需重新上传）"
                          >
                            {busyThis ? (
                              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                            ) : (
                              <Forward size={12} aria-hidden="true" />
                            )}
                            <span>{busyThis ? "正在发送…" : "继续处理"}</span>
                            <ChevronDown size={11} className="opacity-70" aria-hidden="true" />
                          </button>
                        );
                      })()}

                      <button
                        type="button"
                        onClick={onReprocess}
                        className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium"
                      >
                        <RotateCcw size={12} aria-hidden="true" />
                        重新处理
                      </button>

                      <a
                        href={getDownloadUrl(t.task_id)}
                        download={t.output_name || undefined}
                        className="btn-espresso inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12px] font-medium"
                      >
                        <Download size={13} aria-hidden="true" />
                        下载
                      </a>
                    </>
                  )}

                  {(t.status === "error" || t.status === "cancelled") && (
                    <button
                      type="button"
                      onClick={onReprocess}
                      className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium"
                    >
                      <RotateCcw size={12} aria-hidden="true" />
                      重新处理
                    </button>
                  )}
                </div>
              </div>

              {isActive && (
                <div
                  role="progressbar"
                  aria-label="任务进度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={
                    hasRealProgress
                      ? Math.round(Math.min(100, Math.max(0, t.progress)))
                      : undefined
                  }
                  className="mt-3 h-[3.5px] w-full overflow-hidden rounded-full"
                  style={{ background: "var(--glass-well)" }}
                >
                  {hasRealProgress ? (
                    <div
                      className="h-full w-full rounded-full transition-transform duration-200 ease-out"
                      style={{
                        transform: `scaleX(${Math.min(100, Math.max(0, t.progress)) / 100})`,
                        transformOrigin: "left",
                        background: "var(--zone-accent)",
                      }}
                    />
                  ) : (
                    <div
                      className="animate-indeterminate h-full w-1/3 rounded-full"
                      style={{ background: "var(--zone-accent)", opacity: 0.72 }}
                    />
                  )}
                </div>
              )}
            </div>

            {auditionOpen && (
              <InlineAudioPlayer src={getTaskRawUrl(t.task_id)} autoPlay />
            )}

            {t.status === "done" && typeof t.meta?.ocr_text === "string" && (
              <div
                className="px-4 py-3 sm:px-5"
                style={{
                  borderTop: "1px solid var(--hairline)",
                  background: "var(--glass-well)",
                }}
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="tabular-nums text-[11.5px] font-medium"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    识别文字预览 · 共 {Number(t.meta.ocr_char_count ?? 0)} 字
                    {typeof t.meta.ocr_page_count === "number" && t.meta.ocr_page_count > 1
                      ? ` · ${t.meta.ocr_page_count} 页`
                      : ""}
                    {Boolean(t.meta.ocr_truncated) ? "（预览已截断，复制/下载可获取全文）" : ""}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCompareTask(t)}
                      className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium"
                      title="全屏左右对照：左侧原文件页面，右侧 OCR 识别结果"
                    >
                      <Columns2 size={12} aria-hidden="true" />
                      左右对照放大
                    </button>
                    {Number(t.meta.ocr_char_count ?? 0) > 0 && (
                      <>
                        <button
                          type="button"
                          aria-expanded={Boolean(expandedOcrIds[t.task_id])}
                          onClick={() =>
                            setExpandedOcrIds((prev) => ({
                              ...prev,
                              [t.task_id]: !prev[t.task_id],
                            }))
                          }
                          className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium"
                        >
                          {expandedOcrIds[t.task_id] ? (
                            <>
                              <ChevronUp size={12} aria-hidden="true" />
                              收起
                            </>
                          ) : (
                            <>
                              <ChevronDown size={12} aria-hidden="true" />
                              展开更高
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void copyOcrText(t)}
                          className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium"
                        >
                          {copiedTaskId === t.task_id ? (
                            <>
                              <Check size={12} aria-hidden="true" />
                              已复制全文
                            </>
                          ) : (
                            <>
                              <Copy size={12} aria-hidden="true" />
                              一键复制文字
                            </>
                          )}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {Number(t.meta.ocr_char_count ?? 0) > 0 ? (
                  <pre
                    className={`${
                      expandedOcrIds[t.task_id] ? "max-h-[480px]" : "max-h-72"
                    } overscroll-contain overflow-y-auto whitespace-pre-wrap break-words rounded-[12px] p-3.5 font-sans text-[13px] leading-relaxed select-text`}
                    style={{
                      background: "var(--glass-elevated)",
                      color: "var(--ink-primary)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    {t.meta.ocr_text}
                  </pre>
                ) : (
                  <div
                    className="rounded-[12px] px-3 py-2 text-[12px]"
                    style={{
                      background: "var(--glass-elevated)",
                      color: "var(--ink-muted)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    未识别到文字（可尝试提高清晰度或确认图片方向）。
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      {handoffMenu &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={handoffMenuRef}
            role="menu"
            aria-label="送往下一工具"
            className="glass-floating fixed z-[230] max-h-[320px] w-[188px] overscroll-contain overflow-y-auto rounded-[14px] p-1.5"
            style={{
              top: handoffMenu.top,
              left: handoffMenu.left,
              transform: handoffMenu.openUp ? "translateY(-100%)" : undefined,
            }}
          >
            <div
              className="px-2.5 py-1 text-[11px] font-semibold tracking-wider uppercase"
              style={{ color: "var(--ink-muted)" }}
            >
              送往下一工具
            </div>
            <div className="space-y-0.5">
              {handoffMenu.targets.map((target, idx) => (
                <button
                  key={`${target.zone}-${target.subAction || ""}`}
                  ref={(el) => {
                    handoffItemRefs.current[idx] = el;
                  }}
                  type="button"
                  role="menuitem"
                  onClick={() => void executeHandoff(handoffMenu.task, target)}
                  className="flex w-full cursor-pointer items-center justify-between rounded-[8px] px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-primary)" }}
                >
                  <span>{target.label}</span>
                  <Forward size={11.5} className="opacity-45" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}

      <QuickLookModal task={previewTask} onClose={() => setPreviewTask(null)} />
      <OcrCompareModal task={compareTask} onClose={() => setCompareTask(null)} />
    </div>
  );
};
