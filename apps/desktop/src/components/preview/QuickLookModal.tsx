import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Image as ImageIcon,
  Loader2,
  Lock,
  Pause,
  Play,
  Rows3,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  fetchFileRawText,
  fetchPreviewInfo,
  fetchTaskPreviewInfo,
  fetchTaskRawText,
  getPreviewPageUrl,
  getRawFileUrl,
  getTaskPreviewPageUrl,
  getTaskRawUrl,
  PreviewInfo,
  TaskRecord,
  UploadedFile,
} from "../../api/client";
import { getScrollBehavior, useDialogFocusTrap } from "../../utils/modalA11y";
import { copyTextToClipboard } from "../../utils/clipboard";

interface QuickLookModalProps {
  file?: UploadedFile | null;
  task?: TaskRecord | null;
  compareSourceFileId?: string | null;
  onClose: () => void;
}

type DocViewMode = "scroll" | "paged";

const RATES = [1, 1.25, 1.5, 2, 0.75];
const PPT_EXTS = new Set([".ppt", ".pptx"]);

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const QuickLookModal: React.FC<QuickLookModalProps> = ({
  file = null,
  task = null,
  compareSourceFileId = null,
  onClose,
}) => {
  const [info, setInfo] = useState<PreviewInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Document & image state
  const [viewMode, setViewMode] = useState<DocViewMode>("scroll");
  const [page, setPage] = useState(1);
  const [pageLoading, setPageLoading] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [textContent, setTextContent] = useState<string>("");
  const [copiedText, setCopiedText] = useState(false);
  const [imageCompare, setImageCompare] = useState(false);
  const [compareSplit, setCompareSplit] = useState(50);
  const compareContainerRef = useRef<HTMLDivElement>(null);

  const scrollViewportRef = useRef<HTMLDivElement>(null);
  const pageNodeRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const programmaticScrollUntilRef = useRef<number>(0);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Custom video player state
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [rateIdx, setRateIdx] = useState(0);
  const [dragging, setDragging] = useState(false);

  const isTaskMode = !file && Boolean(task);
  const isOcrNoTextTask =
    isTaskMode &&
    Boolean(
      task?.meta?.ocr_no_text ||
        (typeof task?.meta?.ocr_text === "string" &&
          Number(task?.meta?.ocr_char_count ?? 0) === 0),
    );
  const targetKey = file ? `f-${file.file_id}` : task ? `t-${task.task_id}` : "";
  const isEncryptedTarget = Boolean(
    file?.meta?.encrypted ||
      file?.meta?.needs_password ||
      task?.meta?.encrypted ||
      task?.meta?.needs_password,
  );

  const isOpen = Boolean(file || task);

  // Accessible dialog focus trap & focus restoration
  useDialogFocusTrap(isOpen, dialogRef);

  // Media teardown on close / target switch
  useEffect(() => {
    if (!isOpen) return;
    return () => {
      const v = videoRef.current;
      if (v) {
        v.pause();
        v.removeAttribute("src");
        v.load();
      }
    };
  }, [targetKey, isOpen]);

  useEffect(() => {
    if (!file && !task) return;
    let active = true;
    const textAbort = new AbortController();
    setError(null);
    setInfo(null);
    setTextContent("");
    setCopiedText(false);
    setPage(1);
    setZoom(100);
    setImageCompare(false);
    setCompareSplit(50);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(file?.meta.media?.duration || 0);
    pageNodeRefs.current = {};

    // Never request /preview-info or /preview-page for password-locked PDFs (zero 422 traffic)
    if (isEncryptedTarget) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const req = file
      ? fetchPreviewInfo(file.file_id)
      : fetchTaskPreviewInfo(task!.task_id);

    req
      .then(async (res) => {
        if (!active) return;
        setInfo(res);
        // PPT defaults to slide-by-slide paged mode; PDF & Word default to continuous vertical scroll
        const defaultMode: DocViewMode = PPT_EXTS.has(res.ext.toLowerCase())
          ? "paged"
          : "scroll";
        setViewMode(defaultMode);
        if (res.kind === "document" && defaultMode === "paged") {
          setPageLoading(true);
        } else if (res.kind === "text") {
          const content = file
            ? await fetchFileRawText(file.file_id, textAbort.signal)
            : await fetchTaskRawText(task!.task_id, textAbort.signal);
          if (active) setTextContent(content);
        }
      })
      .catch((err) => {
        if (!active || textAbort.signal.aborted) return;
        setError(err instanceof Error ? err.message : "预览加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      textAbort.abort();
    };
  }, [targetKey, file, task]);

  // Track visible page in continuous vertical scroll mode
  useEffect(() => {
    if (!info || info.kind !== "document" || viewMode !== "scroll") return;
    const root = scrollViewportRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return;

    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const p = Number(entry.target.getAttribute("data-page"));
          if (p) ratios.set(p, entry.intersectionRatio);
        });
        if (Date.now() < programmaticScrollUntilRef.current) return;
        let bestPage = 1;
        let bestRatio = -1;
        ratios.forEach((r, p) => {
          if (r > bestRatio) {
            bestRatio = r;
            bestPage = p;
          }
        });
        if (bestRatio > 0) setPage(bestPage);
      },
      { root, threshold: [0.15, 0.4, 0.7] },
    );

    Object.values(pageNodeRefs.current).forEach((node) => {
      if (node) observer.observe(node);
    });

    return () => observer.disconnect();
  }, [info, viewMode, zoom]);

  // Keyboard navigation (Esc, Left/Right in paged mode, Space/Arrows/M in video mode)
  useEffect(() => {
    if (!file && !task) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      const target = e.target as HTMLElement | null;
      const isTextField =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT");
      if (isTextField) return;

      if (info?.kind === "document" && viewMode === "paged" && info.page_count) {
        if (e.key === "ArrowLeft" && page > 1) {
          setPageLoading(true);
          setPage((p) => p - 1);
        } else if (e.key === "ArrowRight" && page < info.page_count) {
          setPageLoading(true);
          setPage((p) => p + 1);
        }
      } else if (info?.kind === "video") {
        const v = videoRef.current;
        if (!v) return;
        const isInteractiveButton =
          target?.tagName === "BUTTON" || target?.tagName === "A";
        const isSlider = target?.getAttribute("role") === "slider";
        if (e.key === " " && !isInteractiveButton) {
          e.preventDefault();
          if (v.paused) void v.play();
          else v.pause();
        } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !isSlider) {
          if (duration > 0) {
            e.preventDefault();
            const delta = e.key === "ArrowLeft" ? -5 : 5;
            const next = Math.max(0, Math.min(duration, v.currentTime + delta));
            v.currentTime = next;
            setCurrentTime(next);
          }
        } else if (e.key === "m" || e.key === "M") {
          e.preventDefault();
          v.muted = !v.muted;
          setMuted(v.muted);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [file, task, info, viewMode, page, duration, onClose]);

  if (!file && !task) return null;

  const displayName = file ? file.name : task?.output_name || task?.title || "成品预览";
  const rawExt = file
    ? file.meta.ext
    : displayName.includes(".")
      ? `.${displayName.split(".").pop()}`
      : "";
  const extBadge = rawExt.replace(".", "").toUpperCase() || "FILE";
  const totalPages = info?.page_count || 1;
  const pageNumbers = Array.from({ length: totalPages }, (_, i) => i + 1);

  const pageUrl = (p: number) =>
    isTaskMode && task
      ? getTaskPreviewPageUrl(task.task_id, p, 160)
      : getPreviewPageUrl(file!.file_id, p, 160);

  const rawUrl =
    isTaskMode && task ? getTaskRawUrl(task.task_id) : getRawFileUrl(file!.file_id);

  const effectiveCompareSourceId =
    compareSourceFileId ||
    (isTaskMode && typeof task?.meta?.source_file_id === "string"
      ? task.meta.source_file_id
      : null);
  const canCompareImage =
    info?.kind === "image" && Boolean(effectiveCompareSourceId) && isTaskMode;

  const goPage = (next: number) => {
    const clamped = Math.min(totalPages, Math.max(1, next));
    if (viewMode === "scroll") {
      setPage(clamped);
      programmaticScrollUntilRef.current = Date.now() + 550;
      const root = scrollViewportRef.current;
      const node = pageNodeRefs.current[clamped];
      const behavior = getScrollBehavior();
      if (root && node) {
        const rootRect = root.getBoundingClientRect();
        const nodeRect = node.getBoundingClientRect();
        const targetTop = Math.max(0, root.scrollTop + (nodeRect.top - rootRect.top) - 20);
        root.scrollTo({ top: targetTop, behavior });
      } else if (node) {
        node.scrollIntoView({ behavior, block: "start" });
      }
      return;
    }
    if (clamped !== page) {
      setPageLoading(true);
      setPage(clamped);
    }
  };

  const switchViewMode = (nextMode: DocViewMode) => {
    if (nextMode === viewMode) return;
    setViewMode(nextMode);
    if (nextMode === "scroll") {
      requestAnimationFrame(() => {
        pageNodeRefs.current[page]?.scrollIntoView({ behavior: "auto", block: "start" });
      });
    } else {
      setPageLoading(true);
    }
  };

  // Video helpers
  const toggleVideoPlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };

  const seekVideo = (clientX: number) => {
    const track = trackRef.current;
    const v = videoRef.current;
    if (!track || !v || !duration) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    v.currentTime = ratio * duration;
    setCurrentTime(ratio * duration);
  };

  const seekVideoTo = (targetSec: number) => {
    const v = videoRef.current;
    if (!v || !duration) return;
    const clamped = Math.max(0, Math.min(duration, targetSec));
    v.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const imgIntrinsicW =
    file?.meta.width ||
    (typeof task?.meta?.width === "number" && task.meta.width > 0 ? task.meta.width : 1200);
  const imgIntrinsicH =
    file?.meta.height ||
    (typeof task?.meta?.height === "number" && task.meta.height > 0 ? task.meta.height : 800);

  return createPortal(
    <div
      className="mac-backdrop fixed inset-0 z-[100] flex items-center justify-center overscroll-contain p-4 sm:p-8"
      style={{
        background: "rgba(24, 20, 16, 0.36)",
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
      }}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={displayName}
        tabIndex={-1}
        className="glass-floating animate-spring-pop flex h-[88vh] w-[95vw] max-w-[1020px] flex-col overflow-hidden rounded-[28px] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Minimalist Quick Look Header */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 sm:px-6"
          style={{ borderBottom: "1px solid var(--hairline)" }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="tabular-nums shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold tracking-wider"
              style={{
                background: "var(--zone-accent-soft)",
                color: "var(--zone-accent)",
              }}
            >
              {extBadge}
            </span>
            <h3
              className="truncate text-[14px] font-semibold sm:text-[14.5px]"
              style={{ color: "var(--ink-primary)" }}
            >
              {displayName}
            </h3>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Scroll vs Paged Mode Toggle for Multi-page Documents */}
            {info?.kind === "document" && totalPages > 1 && (
              <div
                className="flex items-center rounded-full p-0.5 text-[11.5px]"
                style={{
                  background: "var(--glass-well)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <button
                  type="button"
                  aria-label="连续滚动"
                  aria-pressed={viewMode === "scroll"}
                  onClick={() => switchViewMode("scroll")}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-[background-color,color] duration-150 ${
                    viewMode === "scroll" ? "" : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  }`}
                  style={{
                    background:
                      viewMode === "scroll" ? "var(--glass-elevated)" : "transparent",
                    color:
                      viewMode === "scroll"
                        ? "var(--ink-primary)"
                        : "var(--ink-secondary)",
                  }}
                  title="连续向下滚动浏览"
                >
                  <Rows3 size={12} aria-hidden="true" />
                  <span className="hidden sm:inline">连续滚动</span>
                </button>
                <button
                  type="button"
                  aria-label="逐页翻页"
                  aria-pressed={viewMode === "paged"}
                  onClick={() => switchViewMode("paged")}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-[background-color,color] duration-150 ${
                    viewMode === "paged" ? "" : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  }`}
                  style={{
                    background:
                      viewMode === "paged" ? "var(--glass-elevated)" : "transparent",
                    color:
                      viewMode === "paged"
                        ? "var(--ink-primary)"
                        : "var(--ink-secondary)",
                  }}
                  title="逐页翻页浏览"
                >
                  <BookOpen size={12} aria-hidden="true" />
                  <span className="hidden sm:inline">逐页翻页</span>
                </button>
              </div>
            )}

            {info?.kind === "text" && textContent.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  void copyTextToClipboard(textContent).then((ok) => {
                    if (!ok) return;
                    setCopiedText(true);
                    window.setTimeout(() => setCopiedText(false), 2000);
                  });
                }}
                className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-medium"
              >
                {copiedText ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                <span aria-live="polite">{copiedText ? "已复制全文" : "复制全文"}</span>
              </button>
            )}

            {canCompareImage && (
              <div
                className="flex items-center rounded-full p-0.5 text-[11.5px]"
                style={{
                  background: "var(--glass-well)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <button
                  type="button"
                  aria-pressed={!imageCompare}
                  onClick={() => setImageCompare(false)}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-[background-color,color] duration-150 ${
                    !imageCompare ? "" : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  }`}
                  style={{
                    background: !imageCompare ? "var(--glass-elevated)" : "transparent",
                    color: !imageCompare ? "var(--ink-primary)" : "var(--ink-secondary)",
                  }}
                >
                  <ImageIcon size={12} aria-hidden="true" />
                  <span>成品预览</span>
                </button>
                <button
                  type="button"
                  aria-pressed={imageCompare}
                  onClick={() => setImageCompare(true)}
                  className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-[background-color,color] duration-150 ${
                    imageCompare ? "" : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  }`}
                  style={{
                    background: imageCompare ? "var(--glass-elevated)" : "transparent",
                    color: imageCompare ? "var(--ink-primary)" : "var(--ink-secondary)",
                  }}
                >
                  <Columns2 size={12} aria-hidden="true" />
                  <span>原图对比</span>
                </button>
              </div>
            )}

            {(info?.kind === "document" || (info?.kind === "image" && !imageCompare)) && (
              <div
                className="flex items-center gap-0.5 rounded-full px-1.5 py-1"
                style={{ background: "var(--glass-well)" }}
              >
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(50, z - 15))}
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-secondary)" }}
                  title="缩小"
                  aria-label="缩小"
                >
                  <ZoomOut size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(100)}
                  className="tabular-nums w-11 cursor-pointer rounded-full py-0.5 text-center text-[11.5px] font-medium transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-primary)" }}
                  title="点击恢复 100% 适配"
                  aria-label={`当前缩放 ${zoom}%，点击恢复 100% 适配`}
                >
                  {zoom}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(220, z + 15))}
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-secondary)" }}
                  title="放大"
                  aria-label="放大"
                >
                  <ZoomIn size={14} aria-hidden="true" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="btn-ghost-glass flex h-9 w-9 cursor-pointer items-center justify-center rounded-full"
              title="关闭预览 (Esc)"
              aria-label="关闭预览"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Preview Stage Viewport */}
        <div
          className="relative min-h-0 flex-1 overflow-hidden"
          style={{ background: "var(--glass-subsurface)" }}
          onWheel={(e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            if (info?.kind !== "document" && info?.kind !== "image") return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 15 : -15;
            setZoom((z) => Math.max(50, Math.min(220, z + delta)));
          }}
        >
          {/* Pinned Prev / Next Arrows for Paged Document Mode */}
          {!loading && !error && info?.kind === "document" && viewMode === "paged" && (
            <>
              {page > 1 && (
                <button
                  type="button"
                  onClick={() => goPage(page - 1)}
                  className="glass-floating absolute top-1/2 left-4 z-20 flex h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 hover:scale-[1.04] active:scale-[0.96] sm:left-6"
                  style={{
                    color: "var(--ink-primary)",
                    transitionTimingFunction: "var(--ease-out)",
                  }}
                  title="上一页 (←)"
                  aria-label="上一页"
                >
                  <ChevronLeft size={20} aria-hidden="true" />
                </button>
              )}

              {page < totalPages && (
                <button
                  type="button"
                  onClick={() => goPage(page + 1)}
                  className="glass-floating absolute top-1/2 right-4 z-20 flex h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 hover:scale-[1.04] active:scale-[0.96] sm:right-6"
                  style={{
                    color: "var(--ink-primary)",
                    transitionTimingFunction: "var(--ease-out)",
                  }}
                  title="下一页 (→)"
                  aria-label="下一页"
                >
                  <ChevronRight size={20} aria-hidden="true" />
                </button>
              )}
            </>
          )}

          <div
            ref={scrollViewportRef}
            className="h-full w-full overflow-auto overscroll-contain"
          >
            {isEncryptedTarget && (
              <div className="flex h-full items-center justify-center p-6">
                <div
                  className="flex max-w-md flex-col items-center gap-3 rounded-[22px] px-7 py-6 text-center"
                  style={{
                    background: "var(--glass-elevated)",
                    border: "1px solid var(--hairline-strong)",
                  }}
                >
                  <span
                    className="flex h-12 w-12 items-center justify-center rounded-2xl"
                    style={{
                      background: "var(--zone-accent-soft)",
                      color: "var(--zone-accent)",
                    }}
                  >
                    <Lock size={22} strokeWidth={1.9} aria-hidden="true" />
                  </span>
                  <div
                    className="text-[15px] font-semibold"
                    style={{ color: "var(--ink-primary)" }}
                  >
                    该 PDF 受打开密码加密保护
                  </div>
                  <p
                    className="text-[12.5px] leading-relaxed"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    为保护文档内容安全，加密 PDF 不会触发服务端页面渲染。请先在「PDF 专区 → 加密与解密」或工作流「PDF 加密/解密」节点输入密码解锁后再预览。
                  </p>
                </div>
              </div>
            )}

            {!isEncryptedTarget && loading && (
              <div
                role="status"
                aria-live="polite"
                className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"
              >
                <Loader2
                  size={26}
                  aria-hidden="true"
                  className="animate-spin"
                  style={{ color: "var(--ink-primary)" }}
                />
                <div className="text-[13.5px] font-medium" style={{ color: "var(--ink-primary)" }}>
                  正在生成高清文档预览…
                </div>
                <div className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
                  大型 Word / PPT 首次预览需数秒渲染排版，后续浏览即时加载
                </div>
              </div>
            )}

            {error && (
              <div className="flex h-full items-center justify-center p-6">
                <div
                  role="alert"
                  aria-live="assertive"
                  className="max-w-md rounded-2xl border border-red-500/20 bg-red-500/8 px-5 py-4 text-center text-[13px] text-red-700 dark:text-red-300"
                >
                  {error}
                </div>
              </div>
            )}

            {/* Continuous Vertical Scroll Document Mode (PDF & Word default) */}
            {!loading && !error && info?.kind === "document" && viewMode === "scroll" && (
              <div className="inline-flex min-w-full flex-col items-center gap-7 px-4 py-6 pb-8 sm:px-8">
                {pageNumbers.map((pNum) => (
                  <div
                    key={`${targetKey}-scroll-${pNum}`}
                    ref={(el) => {
                      pageNodeRefs.current[pNum] = el;
                    }}
                    data-page={pNum}
                    className="flex shrink-0 flex-col items-center gap-2.5 [content-visibility:auto] [contain-intrinsic-size:auto_720px]"
                  >
                    <img
                      src={pageUrl(pNum)}
                      alt={`${displayName} 第 ${pNum} 页`}
                      width={800}
                      height={1131}
                      loading="lazy"
                      className={`block h-auto rounded-[12px] bg-white object-contain transition-opacity duration-200 dark:brightness-[0.92] ${
                        zoom <= 100 ? "max-w-full" : "max-w-none"
                      }`}
                      style={{
                        width: `${Math.round(zoom * 6.8)}px`,
                        boxShadow:
                          "0 18px 46px -16px rgba(38, 29, 20, 0.22), 0 2px 6px rgba(0, 0, 0, 0.05)",
                      }}
                    />
                    <span
                      className="tabular-nums text-[11px] font-medium"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      {pNum} / {totalPages}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Single-Page Slide Flip Mode (PPT default) */}
            {!loading && !error && info?.kind === "document" && viewMode === "paged" && (
              <div
                className={
                  zoom === 100
                    ? "flex h-full w-full items-center justify-center p-6"
                    : "inline-flex min-h-full min-w-full items-center justify-center p-6"
                }
              >
                <div className="relative flex shrink-0 items-center justify-center">
                  {pageLoading && (
                    <div
                      role="status"
                      aria-live="polite"
                      aria-label="正在加载页面"
                      className="absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-black/5 backdrop-blur-[2px]"
                    >
                      <Loader2
                        size={22}
                        aria-hidden="true"
                        className="animate-spin"
                        style={{ color: "var(--ink-primary)" }}
                      />
                    </div>
                  )}
                  <img
                    key={`${targetKey}-paged-${page}`}
                    src={pageUrl(page)}
                    alt={`${displayName} 第 ${page} 页`}
                    width={800}
                    height={1131}
                    onLoad={() => setPageLoading(false)}
                    onError={() => setPageLoading(false)}
                    className={`block shrink-0 rounded-[14px] bg-white object-contain transition-opacity duration-200 ${
                      zoom === 100
                        ? "max-h-[calc(88vh-156px)] max-w-full w-auto h-auto"
                        : "max-w-none h-auto"
                    }`}
                    style={{
                      width: zoom === 100 ? undefined : `${Math.round(zoom * 7.2)}px`,
                      boxShadow:
                        "0 24px 60px -18px rgba(38, 29, 20, 0.24), 0 2px 8px rgba(0, 0, 0, 0.06)",
                    }}
                  />
                </div>
              </div>
            )}

            {/* Plain Text Preview (OCR .txt results) */}
            {!loading && !error && info?.kind === "text" && (
              <div className="flex h-full w-full items-center justify-center p-6">
                <div className="flex h-full w-full max-w-[820px] flex-col">
                  <pre
                    className="h-full w-full overflow-auto overscroll-contain whitespace-pre-wrap break-words rounded-[20px] p-6 font-sans text-[14px] leading-7 select-text"
                    style={{
                      background: "var(--glass-elevated)",
                      color: "var(--ink-primary)",
                      border: "1px solid var(--hairline)",
                      boxShadow: "0 18px 46px -16px rgba(38, 29, 20, 0.16)",
                    }}
                  >
                    {textContent ||
                      (isOcrNoTextTask
                        ? "未识别到文字（导出文件为空白文本）"
                        : "（文件内容为空）")}
                  </pre>
                </div>
              </div>
            )}

            {/* Image Preview (supports Before/After Split Comparison when source_file_id is available) */}
            {!loading && !error && info?.kind === "image" && (
              imageCompare && effectiveCompareSourceId ? (
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-5 sm:p-6">
                  <div
                    ref={compareContainerRef}
                    role="slider"
                    tabIndex={0}
                    aria-label="原图与成品对比分割位置"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(compareSplit)}
                    aria-valuetext={`${Math.round(compareSplit)}%`}
                    onPointerDown={(e) => {
                      e.currentTarget.setPointerCapture(e.pointerId);
                      const rect = e.currentTarget.getBoundingClientRect();
                      const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
                      setCompareSplit(pct);
                    }}
                    onPointerMove={(e) => {
                      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const pct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
                      setCompareSplit(pct);
                    }}
                    onPointerUp={(e) => {
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    }}
                    onPointerCancel={(e) => {
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    }}
                    onKeyDown={(e) => {
                      const step = e.shiftKey ? 10 : 2;
                      if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        setCompareSplit((v) => Math.max(0, v - step));
                      } else if (e.key === "ArrowRight") {
                        e.preventDefault();
                        setCompareSplit((v) => Math.min(100, v + step));
                      } else if (e.key === "Home") {
                        e.preventDefault();
                        setCompareSplit(0);
                      } else if (e.key === "End") {
                        e.preventDefault();
                        setCompareSplit(100);
                      }
                    }}
                    className="focus-ring-outline relative flex max-h-[calc(88vh-180px)] max-w-full cursor-ew-resize select-none overflow-hidden rounded-[16px] touch-none"
                    style={{
                      boxShadow: "0 24px 60px -18px rgba(38, 29, 20, 0.24)",
                      border: "1px solid var(--hairline-strong)",
                    }}
                  >
                    <img
                      src={rawUrl}
                      alt="处理后成品"
                      width={imgIntrinsicW}
                      height={imgIntrinsicH}
                      draggable={false}
                      className="block max-h-[calc(88vh-180px)] max-w-full h-auto w-auto object-contain"
                    />
                    <img
                      src={getRawFileUrl(effectiveCompareSourceId)}
                      alt="处理前原图"
                      width={imgIntrinsicW}
                      height={imgIntrinsicH}
                      draggable={false}
                      className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                      style={{
                        clipPath: `inset(0 ${100 - compareSplit}% 0 0)`,
                      }}
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-white shadow-[0_0_8px_rgba(0,0,0,0.45)]"
                      style={{ left: `${compareSplit}%` }}
                    >
                      <span className="absolute top-1/2 left-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-[11px] font-bold text-stone-800 shadow-md">
                        ↔
                      </span>
                    </div>
                    <span className="pointer-events-none absolute top-3 left-3 rounded-full bg-black/60 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                      原图
                    </span>
                    <span className="pointer-events-none absolute top-3 right-3 rounded-full bg-black/60 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                      处理后
                    </span>
                  </div>
                  <span className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                    左右拖拽滑块对比处理前后画质与细节
                  </span>
                </div>
              ) : (
                <div
                  className={
                    zoom === 100
                      ? "flex h-full w-full items-center justify-center p-6"
                      : "inline-flex min-h-full min-w-full items-center justify-center p-6"
                  }
                >
                  <img
                    src={rawUrl}
                    alt={displayName}
                    width={imgIntrinsicW}
                    height={imgIntrinsicH}
                    className={`block shrink-0 rounded-[16px] object-contain transition-opacity duration-200 ${
                      zoom === 100
                        ? "max-h-full max-w-full h-auto w-auto"
                        : "max-w-none h-auto"
                    }`}
                    style={{
                      width: zoom === 100 ? undefined : `${Math.round(zoom * 7.2)}px`,
                      boxShadow: "0 24px 60px -18px rgba(38, 29, 20, 0.24)",
                    }}
                  />
                </div>
              )
            )}

            {/* Custom Minimalist Video Preview */}
            {!loading && !error && info?.kind === "video" && (
              <div className="flex h-full w-full items-center justify-center p-6">
                <div className="flex h-full w-full max-w-[820px] flex-col items-center justify-center gap-4">
                  <div
                    className="relative flex max-h-[calc(100%-74px)] w-full items-center justify-center overflow-hidden rounded-[22px] bg-black"
                    style={{ boxShadow: "0 24px 56px -16px rgba(0, 0, 0, 0.42)" }}
                  >
                    <video
                      ref={videoRef}
                      src={rawUrl}
                      className="max-h-[58vh] w-full object-contain"
                      onLoadedMetadata={(e) => {
                        const d = e.currentTarget.duration;
                        if (Number.isFinite(d) && d > 0) setDuration(d);
                      }}
                      onTimeUpdate={(e) => {
                        if (!dragging) setCurrentTime(e.currentTarget.currentTime);
                      }}
                      onPlay={() => setPlaying(true)}
                      onPause={() => setPlaying(false)}
                      onEnded={() => setPlaying(false)}
                    />
                    <button
                      type="button"
                      onClick={toggleVideoPlay}
                      aria-label={playing ? "暂停视频" : "播放视频"}
                      className="focus-ring-outline absolute inset-0 cursor-pointer rounded-[22px] bg-transparent"
                    />
                  </div>

                  <div className="glass-floating flex w-full items-center gap-4 rounded-full px-4 py-2.5">
                    <button
                      type="button"
                      onClick={toggleVideoPlay}
                      aria-label={playing ? "暂停视频" : "播放视频"}
                      title={playing ? "暂停 (Space)" : "播放 (Space)"}
                      className="btn-espresso flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full"
                    >
                      {playing ? (
                        <Pause size={14} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                      ) : (
                        <Play size={14} fill="currentColor" strokeWidth={0} aria-hidden="true" className="translate-x-[1px]" />
                      )}
                    </button>

                    <span
                      className="tabular-nums w-11 text-[11.5px] font-medium"
                      style={{ color: "var(--ink-primary)" }}
                    >
                      {fmtTime(currentTime)}
                    </span>

                    <div
                      ref={trackRef}
                      role="slider"
                      tabIndex={0}
                      aria-label="视频播放进度"
                      aria-valuemin={0}
                      aria-valuemax={Math.round(duration)}
                      aria-valuenow={Math.round(currentTime)}
                      aria-valuetext={`${fmtTime(currentTime)} / ${fmtTime(duration)}`}
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setDragging(true);
                        seekVideo(e.clientX);
                      }}
                      onPointerMove={(e) => {
                        if (dragging) seekVideo(e.clientX);
                      }}
                      onPointerUp={(e) => {
                        if (dragging) {
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                            e.currentTarget.releasePointerCapture(e.pointerId);
                          }
                          setDragging(false);
                        }
                      }}
                      onPointerCancel={(e) => {
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        }
                        setDragging(false);
                      }}
                      onKeyDown={(e) => {
                        const step = e.shiftKey ? 15 : 5;
                        if (e.key === "ArrowLeft") {
                          e.preventDefault();
                          e.stopPropagation();
                          seekVideoTo(currentTime - step);
                        } else if (e.key === "ArrowRight") {
                          e.preventDefault();
                          e.stopPropagation();
                          seekVideoTo(currentTime + step);
                        } else if (e.key === "Home") {
                          e.preventDefault();
                          e.stopPropagation();
                          seekVideoTo(0);
                        } else if (e.key === "End") {
                          e.preventDefault();
                          e.stopPropagation();
                          seekVideoTo(duration);
                        }
                      }}
                      className="group/vtrack relative flex h-6 flex-1 cursor-pointer items-center rounded-full select-none touch-none"
                    >
                      <div
                        className="h-[5px] w-full overflow-hidden rounded-full"
                        style={{ background: "var(--glass-well)" }}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{ width: `${progressPct}%`, background: "var(--ink-primary)" }}
                        />
                      </div>
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
                        style={{
                          left: `${progressPct}%`,
                          background: "var(--ink-primary)",
                        }}
                      />
                    </div>

                    <span
                      className="tabular-nums w-11 text-right text-[11.5px]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      {fmtTime(duration)}
                    </span>

                    <button
                      type="button"
                      onClick={() => {
                        const next = (rateIdx + 1) % RATES.length;
                        setRateIdx(next);
                        if (videoRef.current) videoRef.current.playbackRate = RATES[next];
                      }}
                      aria-label={`播放倍速：当前 ${RATES[rateIdx]} 倍，点击切换`}
                      title="切换播放倍速"
                      className="tabular-nums cursor-pointer rounded-full px-2 py-1 text-[11px] font-medium transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                      style={{ color: "var(--ink-secondary)" }}
                    >
                      {RATES[rateIdx]}×
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (!videoRef.current) return;
                        videoRef.current.muted = !videoRef.current.muted;
                        setMuted(videoRef.current.muted);
                      }}
                      aria-label={muted ? "取消静音" : "静音"}
                      title={muted ? "取消静音 (M)" : "静音 (M)"}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                      style={{ color: "var(--ink-secondary)" }}
                    >
                      {muted ? <VolumeX size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Document Footer Bar (Live Scroll Page Indicator + Smooth Jump) */}
        {!loading && !error && info?.kind === "document" && (
          <div
            className="flex items-center justify-center gap-4 px-6 py-3"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => goPage(page - 1)}
              className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1 rounded-full px-3.5 py-1.5 text-[12px] font-medium disabled:opacity-35"
            >
              <ChevronLeft size={14} aria-hidden="true" />
              上一页
            </button>

            <span
              className="tabular-nums text-[12.5px] font-medium"
              style={{ color: "var(--ink-primary)" }}
            >
              第 {page} / {totalPages} 页
            </span>

            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => goPage(page + 1)}
              className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1 rounded-full px-3.5 py-1.5 text-[12px] font-medium disabled:opacity-35"
            >
              下一页
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};
