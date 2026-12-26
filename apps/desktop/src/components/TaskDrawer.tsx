import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Clock,
  Download,
  Eye,
  FolderOpen,
  History,
  Loader2,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { getDownloadUrl, isTauriRuntime, TaskRecord } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import { useDialogFocusTrap } from "../utils/modalA11y";
import { QuickLookModal } from "./preview/QuickLookModal";

type TaskCategory = "all" | "doc" | "image" | "media";

const PREVIEWABLE_EXTS = new Set([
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

function getExt(name?: string | null): string {
  if (!name || !name.includes(".")) return "";
  return `.${name.split(".").pop()?.toLowerCase() || ""}`;
}

function cleanDisplayName(name?: string | null): string {
  if (!name) return "";
  return name.replace(/^(?:[0-9a-f]{12}_)+/i, "") || name;
}

function fmtBytes(bytes?: number | null): string {
  if (typeof bytes !== "number" || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const CLOCK_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function fmtClock(epochSec?: number): string {
  if (typeof epochSec !== "number" || !Number.isFinite(epochSec) || epochSec <= 0) return "";
  return CLOCK_FORMATTER.format(new Date(epochSec * 1000));
}

function classifyTask(t: TaskRecord): Exclude<TaskCategory, "all"> {
  const k = (t.kind || "").toLowerCase();
  if (k.startsWith("image_") || k.startsWith("img_") || k === "scan_image") return "image";
  if (k.startsWith("audio_") || k.startsWith("video_")) return "media";
  if (k === "ocr_extract") {
    const srcKind = Array.isArray(t.meta?.ocr_pages) ? t.meta?.ocr_pages[0]?.kind : null;
    if (srcKind === "image") return "image";
  }
  return "doc";
}

const FILTER_OPTIONS: { id: TaskCategory; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "doc", label: "文档" },
  { id: "image", label: "图片" },
  { id: "media", label: "音视频" },
];

/**
 * Topbar-docked task history trigger & frosted popover drawer.
 * Docked inside the top utility bar so it NEVER occludes bottom-right action/download buttons.
 */
interface TaskDrawerProps {
  variant?: "atelier" | "workflow";
}

export const TaskDrawer: React.FC<TaskDrawerProps> = ({ variant = "atelier" }) => {
  const { tasks, cancelTaskById, removeTaskById, clearDoneTasks } = useAppStore();
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<TaskCategory>("all");
  const [previewTask, setPreviewTask] = useState<TaskRecord | null>(null);
  const [confirmClearDone, setConfirmClearDone] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ top: number; right: number }>({
    top: 64,
    right: 20,
  });

  useDialogFocusTrap(expanded, popoverRef, {
    initialFocusRef: popoverRef,
    restoreFocus: true,
    trapTab: false,
  });

  useEffect(() => {
    if (!expanded) {
      setConfirmClearDone(false);
      return;
    }
    if (!confirmClearDone) return;
    const timer = window.setTimeout(() => setConfirmClearDone(false), 4000);
    return () => window.clearTimeout(timer);
  }, [expanded, confirmClearDone]);

  useEffect(() => {
    if (!expanded) return;
    const syncPos = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      setAnchor({
        top: rect.bottom + 8,
        right: Math.max(12, window.innerWidth - rect.right),
      });
    };
    syncPos();
    const onPointerDown = (e: MouseEvent) => {
      if (previewTask) return;
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setExpanded(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !previewTask) {
        e.preventDefault();
        setExpanded(false);
        window.requestAnimationFrame(() => {
          triggerRef.current?.focus({ preventScroll: true });
        });
      }
    };
    window.addEventListener("resize", syncPos);
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", syncPos);
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [expanded, previewTask]);

  const filteredTasks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      if (category !== "all" && classifyTask(t) !== category) return false;
      if (!q) return true;
      const hay = `${t.title} ${cleanDisplayName(t.output_name)} ${t.message || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [tasks, category, query]);

  if (tasks.length === 0) return null;

  const activeTasks = tasks.filter(
    (t) => t.status === "queued" || t.status === "running",
  );
  const doneCount = tasks.filter((t) => t.status === "done").length;

  const runningWithProgress = activeTasks.filter(
    (t) => t.status === "running" && t.progress > 0,
  );
  const hasDeterminateProgress = runningWithProgress.length > 0;
  const avgProgress = hasDeterminateProgress
    ? Math.round(
        runningWithProgress.reduce((acc, t) => acc + t.progress, 0) /
          runningWithProgress.length,
      )
    : 0;

  const openInFolder = async (task: TaskRecord) => {
    if (!task.output_path || !isTauriRuntime()) return;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_in_folder", { path: task.output_path });
  };

  const radius = 7;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = circumference - (avgProgress / 100) * circumference;
  const triggerStatusLabel =
    activeTasks.length > 0
      ? hasDeterminateProgress
        ? `任务记录：正在处理 ${activeTasks.length} 项，平均进度 ${avgProgress}%`
        : `任务记录：正在处理 ${activeTasks.length} 项`
      : `任务记录：已完成 ${doneCount} 项（共 ${tasks.length} 条）`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className={
          variant === "workflow"
            ? `mac-tb-btn inline-flex h-[30px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap px-2 text-[12px] font-medium ${expanded ? "is-active" : ""}`
            : "btn-ghost-glass inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-[12px] font-medium sm:h-9 sm:px-3"
        }
        style={
          variant === "workflow"
            ? undefined
            : {
                background: expanded ? "var(--glass-elevated)" : undefined,
                borderColor: expanded ? "var(--hairline-strong)" : undefined,
                color: "var(--ink-primary)",
              }
        }
        title={triggerStatusLabel}
        aria-haspopup="dialog"
        aria-expanded={expanded}
        aria-label={triggerStatusLabel}
      >
        {activeTasks.length > 0 ? (
          hasDeterminateProgress ? (
            <svg className="h-4 w-4 shrink-0 -rotate-90" viewBox="0 0 18 18" aria-hidden="true">
              <circle
                cx="9"
                cy="9"
                r={radius}
                fill="none"
                stroke="var(--hairline-strong)"
                strokeWidth="2"
              />
              <circle
                cx="9"
                cy="9"
                r={radius}
                fill="none"
                stroke="var(--zone-accent)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={strokeOffset}
                style={{ transition: "stroke-dashoffset 280ms ease" }}
              />
            </svg>
          ) : (
            <Loader2
              size={14}
              className="shrink-0 animate-spin"
              style={{ color: "var(--zone-accent)" }}
              aria-hidden="true"
            />
          )
        ) : (
          <History
            size={14}
            className="shrink-0"
            style={{ color: "var(--ink-secondary)" }}
            aria-hidden="true"
          />
        )}

        <span className="tabular-nums hidden 2xl:inline">
          {activeTasks.length > 0
            ? hasDeterminateProgress
              ? `处理中 ${avgProgress}%`
              : `处理中 ${activeTasks.length}`
            : `任务记录`}
        </span>

        <span
          className="tabular-nums inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] font-semibold"
          style={{
            background:
              activeTasks.length > 0
                ? "var(--zone-accent-soft)"
                : "var(--status-ok-soft)",
            color:
              activeTasks.length > 0
                ? "var(--zone-accent)"
                : "var(--status-ok)",
          }}
        >
          {activeTasks.length > 0 ? activeTasks.length : doneCount || tasks.length}
        </span>
      </button>

      {expanded &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="任务记录"
            tabIndex={-1}
            className="glass-floating mac-origin-pop fixed z-[95] flex w-[430px] max-w-[calc(100vw-24px)] flex-col overscroll-contain overflow-hidden rounded-[22px] outline-none"
            style={{
              top: anchor.top,
              right: anchor.right,
              maxHeight: "min(560px, calc(100vh - 88px))",
              transformOrigin: "top right",
            }}
          >
            {/* Header */}
            <div
              className="flex shrink-0 items-center justify-between gap-2 px-4 py-3"
              style={{ borderBottom: "1px solid var(--hairline)" }}
            >
              <div className="flex items-center gap-2">
                <span
                  className="text-[13px] font-semibold"
                  style={{ color: "var(--ink-primary)" }}
                >
                  任务记录
                </span>
                <span
                  className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    background: "var(--glass-well)",
                    color: "var(--ink-secondary)",
                  }}
                >
                  {filteredTasks.length} / {tasks.length}
                </span>
              </div>

              <div className="flex items-center gap-1">
                {tasks.some((t) => ["done", "error", "cancelled"].includes(t.status)) &&
                  (confirmClearDone ? (
                    <div
                      role="group"
                      aria-label="确认清空已完成记录"
                      className="inline-flex items-center gap-1 rounded-full px-1 py-0.5"
                      style={{
                        background: "var(--status-err-soft)",
                        border: "1px solid var(--status-err-border)",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmClearDone(false);
                          void clearDoneTasks();
                        }}
                        className="cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-semibold transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                        style={{ color: "var(--status-err)" }}
                      >
                        确认清空？
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearDone(false)}
                        className="cursor-pointer rounded-full px-1.5 py-0.5 text-[11px] transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                        style={{ color: "var(--ink-secondary)" }}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmClearDone(true)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                      style={{ color: "var(--ink-secondary)" }}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                      清空已完成
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={() => setExpanded(false)}
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                  style={{ color: "var(--ink-secondary)" }}
                  title="关闭 (Esc)"
                  aria-label="关闭任务记录"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Search + Category Filter Bar */}
            <div
              className="shrink-0 space-y-2 px-4 py-2.5"
              style={{
                borderBottom: "1px solid var(--hairline)",
                background: "var(--glass-subsurface)",
              }}
            >
              <div
                className="flex items-center gap-2 rounded-full px-3 py-1.5 focus-within:ring-2 focus-within:ring-[var(--focus-ring)]"
                style={{
                  background: "var(--glass-well)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <Search size={13} style={{ color: "var(--ink-muted)" }} aria-hidden="true" />
                <input
                  type="text"
                  name="task-search"
                  autoComplete="off"
                  aria-label="搜索文件名或任务名称"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索文件名或任务名称…"
                  className="w-full bg-transparent text-[12px] [&:focus-visible]:shadow-none"
                  style={{ color: "var(--ink-primary)" }}
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="cursor-pointer rounded-full opacity-60 hover:opacity-100"
                    style={{ color: "var(--ink-muted)" }}
                    aria-label="清空搜索"
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {FILTER_OPTIONS.map((opt) => {
                  const active = category === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setCategory(opt.id)}
                      className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                        active
                          ? "border border-[var(--hairline-strong)] bg-[var(--glass-elevated)] text-[var(--ink-primary)]"
                          : "border border-transparent bg-transparent text-[var(--ink-muted)] hover:bg-black/[0.045] hover:text-[var(--ink-primary)] dark:hover:bg-white/[0.06]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Task List */}
            <div
              className="min-h-0 flex-1 divide-y overscroll-contain overflow-y-auto"
              style={{ borderColor: "var(--hairline)" }}
            >
              {filteredTasks.length === 0 ? (
                <div
                  className="py-10 text-center text-[12.5px]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  没有匹配的任务记录
                </div>
              ) : (
                filteredTasks.map((t) => {
                  const isActive = t.status === "queued" || t.status === "running";
                  const hasRealPct = t.status === "running" && t.progress > 0;
                  const cleanName = cleanDisplayName(t.output_name);
                  const ext = getExt(t.output_name);
                  const isEncrypted = Boolean(t.meta?.encrypted || t.meta?.needs_password);
                  const outputMissing = t.status === "done" && t.output_exists === false;
                  const canPreview =
                    t.status === "done" &&
                    !outputMissing &&
                    !isEncrypted &&
                    PREVIEWABLE_EXTS.has(ext);
                  const sizeLabel = fmtBytes(t.output_size_bytes);
                  const elapsedLabel =
                    typeof t.elapsed_sec === "number"
                      ? t.elapsed_sec < 1
                        ? `${Math.round(t.elapsed_sec * 1000)}ms`
                        : `${t.elapsed_sec.toFixed(1)}s`
                      : "";
                  const timeLabel = fmtClock(t.updated_at || t.created_at);
                  const statusText = t.error ? t.error : t.message;

                  return (
                    <div
                      key={t.task_id}
                      className="px-4 py-3 [content-visibility:auto] [contain-intrinsic-size:auto_72px]"
                      style={{ borderColor: "var(--hairline)" }}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {t.status === "done" && (
                              <Check
                                size={12.5}
                                strokeWidth={2.5}
                                className="shrink-0 text-emerald-600 dark:text-emerald-400"
                                aria-hidden="true"
                              />
                            )}
                            <span
                              className="truncate text-[12.5px] font-medium"
                              style={{ color: "var(--ink-primary)" }}
                              title={cleanName || t.title}
                            >
                              {cleanName || cleanDisplayName(t.title)}
                            </span>
                            {hasRealPct && (
                              <span
                                className="tabular-nums shrink-0 text-[11px] font-semibold"
                                style={{ color: "var(--zone-accent)" }}
                              >
                                {Math.round(t.progress)}%
                              </span>
                            )}
                          </div>

                          <div
                            className={`mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] ${
                              t.status === "error"
                                ? "text-rose-700 dark:text-rose-300"
                                : ""
                            }`}
                            style={{
                              color:
                                t.status === "error"
                                  ? undefined
                                  : "var(--ink-muted)",
                            }}
                          >
                            {t.status === "done" ? (
                              <>
                                <span className="truncate max-w-[150px]">{cleanDisplayName(t.title)}</span>
                                {sizeLabel && <span className="tabular-nums">· {sizeLabel}</span>}
                                {elapsedLabel && (
                                  <span className="tabular-nums inline-flex items-center gap-0.5">
                                    · <Clock size={10} aria-hidden="true" /> {elapsedLabel}
                                  </span>
                                )}
                                {timeLabel && <span className="tabular-nums">· {timeLabel}</span>}
                              </>
                            ) : (
                              <span
                                className="line-clamp-2 break-words"
                                title={statusText || undefined}
                              >
                                {statusText}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {isActive && (
                            <button
                              type="button"
                              onClick={() => void cancelTaskById(t.task_id)}
                              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                              style={{ color: "var(--ink-secondary)" }}
                              title="取消任务"
                              aria-label="取消任务"
                            >
                              <X size={13} aria-hidden="true" />
                            </button>
                          )}

                          {t.status === "done" && outputMissing && (
                            <span
                              className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                              style={{
                                background: "var(--glass-well)",
                                color: "var(--ink-muted)",
                              }}
                              title="该成品文件已从磁盘清理或移走"
                            >
                              文件已清理
                            </span>
                          )}

                          {t.status === "done" && !outputMissing && (
                            <>
                              {canPreview && (
                                <button
                                  type="button"
                                  onClick={() => setPreviewTask(t)}
                                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                                  style={{ color: "var(--ink-secondary)" }}
                                  title="预览成品"
                                  aria-label="预览成品"
                                >
                                  <Eye size={13} aria-hidden="true" />
                                </button>
                              )}
                              {isTauriRuntime() && t.output_path && (
                                <button
                                  type="button"
                                  onClick={() => void openInFolder(t)}
                                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                                  style={{ color: "var(--ink-secondary)" }}
                                  title="打开所在文件夹"
                                  aria-label="打开所在文件夹"
                                >
                                  <FolderOpen size={13} aria-hidden="true" />
                                </button>
                              )}
                              <a
                                href={getDownloadUrl(t.task_id)}
                                download={cleanName || undefined}
                                className="btn-espresso inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium"
                              >
                                <Download size={11.5} aria-hidden="true" />
                                下载
                              </a>
                            </>
                          )}

                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => void removeTaskById(t.task_id)}
                              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full opacity-55 transition-[background-color,opacity,transform] duration-150 hover:bg-black/[0.06] hover:opacity-100 focus-visible:opacity-100 active:scale-95 dark:hover:bg-white/[0.08]"
                              style={{ color: "var(--ink-secondary)" }}
                              title="移除此记录"
                              aria-label="移除此记录"
                            >
                              <X size={12.5} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isActive && (
                        <div
                          role="progressbar"
                          aria-label={`${cleanName || cleanDisplayName(t.title)} 任务进度`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={
                            hasRealPct
                              ? Math.round(Math.min(100, Math.max(0, t.progress)))
                              : undefined
                          }
                          className="mt-2 h-[3px] w-full overflow-hidden rounded-full"
                          style={{ background: "var(--glass-well)" }}
                        >
                          {hasRealPct ? (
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
                              style={{ background: "var(--zone-accent)", opacity: 0.65 }}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}

      <QuickLookModal task={previewTask} onClose={() => setPreviewTask(null)} />
    </>
  );
};
