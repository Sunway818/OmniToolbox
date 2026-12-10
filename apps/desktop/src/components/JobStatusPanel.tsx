import React, { useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Columns2,
  Copy,
  Download,
  Eye,
  FolderOpen,
  Lock,
  Play,
  RotateCcw,
  X,
} from "lucide-react";
import {
  fetchTaskRawText,
  getDownloadUrl,
  getTaskRawUrl,
  isTauriRuntime,
  TaskRecord,
} from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import { InlineAudioPlayer } from "./preview/InlineAudioPlayer";
import { OcrCompareModal } from "./preview/OcrCompareModal";
import { QuickLookModal } from "./preview/QuickLookModal";

interface JobStatusPanelProps {
  taskIds: string[];
  onReprocess: () => void;
  onDismiss: () => void;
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
}) => {
  const { tasks, cancelTaskById } = useAppStore();
  const [auditionTaskId, setAuditionTaskId] = useState<string | null>(null);
  const [previewTask, setPreviewTask] = useState<TaskRecord | null>(null);
  const [compareTask, setCompareTask] = useState<TaskRecord | null>(null);
  const [expandedOcrIds, setExpandedOcrIds] = useState<Record<string, boolean>>({});
  const [copiedTaskId, setCopiedTaskId] = useState<string | null>(null);

  if (taskIds.length === 0) return null;

  const matched = taskIds
    .map((id) => tasks.find((t) => t.task_id === id))
    .filter((t): t is TaskRecord => Boolean(t));

  if (matched.length === 0) return null;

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
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedTaskId(task.task_id);
      window.setTimeout(() => {
        setCopiedTaskId((curr) => (curr === task.task_id ? null : curr));
      }, 2000);
    } catch {
      // ignore clipboard denial
    }
  };

  const openInFolder = async (task: TaskRecord) => {
    if (!task.output_path || !isTauriRuntime()) return;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_in_folder", { path: task.output_path });
  };

  return (
    <div
      className="animate-float-in mt-5 space-y-3 pt-5"
      style={{ borderTop: "1px solid var(--hairline)" }}
    >
      <div className="flex items-center justify-between px-1">
        <span
          className="text-[12px] font-medium"
          style={{ color: "var(--ink-secondary)" }}
        >
          处理成果
        </span>
        <button
          type="button"
          onClick={() => {
            setAuditionTaskId(null);
            setPreviewTask(null);
            onDismiss();
          }}
          className="cursor-pointer text-[11.5px] opacity-70 hover:opacity-100"
          style={{ color: "var(--ink-muted)" }}
        >
          隐藏
        </button>
      </div>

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

        const hasSizeStats =
          t.status === "done" &&
          typeof t.input_size_bytes === "number" &&
          t.input_size_bytes > 0 &&
          typeof t.output_size_bytes === "number" &&
          t.output_size_bytes > 0;

        const savedPct =
          hasSizeStats && t.output_size_bytes! < t.input_size_bytes!
            ? ((1 - t.output_size_bytes! / t.input_size_bytes!) * 100).toFixed(1)
            : null;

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
                      <Check size={14} strokeWidth={2.4} />
                    </span>
                  )}
                  {t.status === "error" && (
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-rose-600/15 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300">
                      <AlertCircle size={14} />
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
                      >
                        {t.output_name && t.status === "done" ? t.output_name : t.title}
                      </span>
                      {hasRealProgress && (
                        <span
                          className="tabular-nums shrink-0 text-[11.5px] font-semibold"
                          style={{ color: "var(--zone-accent)" }}
                        >
                          {Math.round(t.progress)}%
                        </span>
                      )}
                    </div>

                    {/* Real Outcome Metrics Strip when done; real status message otherwise */}
                    {t.status === "done" ? (
                      <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px]">
                        {hasSizeStats && (
                          <span
                            className="tabular-nums font-medium"
                            style={{ color: "var(--ink-secondary)" }}
                          >
                            {fmtBytes(t.input_size_bytes!)} →{" "}
                            <strong style={{ color: "var(--ink-primary)" }}>
                              {fmtBytes(t.output_size_bytes!)}
                            </strong>
                          </span>
                        )}
                        {savedPct && Number(savedPct) >= 1 && (
                          <span
                            className="tabular-nums rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                            style={{
                              background: "var(--zone-accent-soft)",
                              color: "var(--zone-accent)",
                            }}
                          >
                            减小 {savedPct}%
                          </span>
                        )}
                        {typeof t.elapsed_sec === "number" && (
                          <span
                            className="tabular-nums inline-flex items-center gap-1"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            <Clock size={11} />
                            {t.elapsed_sec < 1
                              ? `${Math.round(t.elapsed_sec * 1000)}ms`
                              : `${t.elapsed_sec.toFixed(1)}s`}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div
                        className="mt-0.5 truncate text-[12px]"
                        style={{
                          color:
                            t.status === "error"
                              ? "#b91c1c"
                              : "var(--ink-secondary)",
                        }}
                      >
                        {t.status === "error" ? t.error || t.message : t.message}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap shrink-0 items-center gap-1.5">
                  {isActive && (
                    <button
                      type="button"
                      onClick={() => void cancelTaskById(t.task_id)}
                      className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-medium"
                    >
                      <X size={13} />
                      取消
                    </button>
                  )}

                  {t.status === "done" && (
                    <>
                      {isAudioOutput && (
                        <button
                          type="button"
                          onClick={() =>
                            setAuditionTaskId((curr) =>
                              curr === t.task_id ? null : t.task_id,
                            )
                          }
                          className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium"
                        >
                          <Play size={11} fill="currentColor" strokeWidth={0} />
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
                          <Lock size={11} />
                          AES-256 已加密
                        </span>
                      )}

                      {isQuickLookOutput && (
                        <button
                          type="button"
                          onClick={() => setPreviewTask(t)}
                          className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium"
                        >
                          <Eye size={12} />
                          预览成品
                        </button>
                      )}

                      {isTauriRuntime() && t.output_path && (
                        <button
                          type="button"
                          onClick={() => void openInFolder(t)}
                          className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium"
                        >
                          <FolderOpen size={13} />
                          目录
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={onReprocess}
                        className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium"
                      >
                        <RotateCcw size={12} />
                        重新处理
                      </button>

                      <a
                        href={getDownloadUrl(t.task_id)}
                        download={t.output_name || undefined}
                        className="btn-espresso inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12px] font-medium"
                      >
                        <Download size={13} />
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
                      <RotateCcw size={12} />
                      重新处理
                    </button>
                  )}
                </div>
              </div>

              {isActive && (
                <div
                  className="mt-3 h-[3.5px] w-full overflow-hidden rounded-full"
                  style={{ background: "var(--glass-well)" }}
                >
                  {hasRealProgress ? (
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(100, t.progress)}%`,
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
                      <Columns2 size={12} />
                      左右对照放大
                    </button>
                    {Number(t.meta.ocr_char_count ?? 0) > 0 && (
                      <>
                        <button
                          type="button"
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
                              <ChevronUp size={12} />
                              收起
                            </>
                          ) : (
                            <>
                              <ChevronDown size={12} />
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
                              <Check size={12} />
                              已复制全文
                            </>
                          ) : (
                            <>
                              <Copy size={12} />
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
                    } overflow-y-auto whitespace-pre-wrap break-words rounded-[12px] p-3.5 font-sans text-[13px] leading-relaxed select-text transition-[max-height] duration-200`}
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
                    未在画面中识别到可读文字（可尝试提高清晰度或确认图片方向）。
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      <QuickLookModal task={previewTask} onClose={() => setPreviewTask(null)} />
      <OcrCompareModal task={compareTask} onClose={() => setCompareTask(null)} />
    </div>
  );
};
