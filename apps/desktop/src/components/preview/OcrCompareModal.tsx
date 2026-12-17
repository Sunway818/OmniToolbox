import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  Loader2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  fetchTaskOcrDetail,
  getDownloadUrl,
  getPreviewPageUrl,
  getRawFileUrl,
  OcrPageDetail,
  OcrTaskDetail,
  TaskRecord,
} from "../../api/client";

interface OcrCompareModalProps {
  task: TaskRecord | null;
  onClose: () => void;
}

type TextScope = "page" | "all";

function parseFallbackDetail(task: TaskRecord): OcrTaskDetail {
  const meta = task.meta || {};
  const rawPages = Array.isArray(meta.ocr_pages)
    ? (meta.ocr_pages as OcrPageDetail[])
    : [];
  return {
    full_text: typeof meta.ocr_text === "string" ? meta.ocr_text : "",
    char_count: Number(meta.ocr_char_count ?? 0),
    line_count: Number(meta.ocr_line_count ?? 0),
    page_count: Number(meta.ocr_page_count ?? Math.max(1, rawPages.length)),
    ocr_pages: Number(meta.ocr_ocr_pages ?? 0),
    output_format: String(meta.ocr_format ?? "txt"),
    pages: rawPages,
  };
}

/**
 * Spacious side-by-side OCR proofreading modal:
 * Left pane renders the original PDF page or image with zoom & pagination;
 * Right pane shows synced OCR text with adjustable font size, quick typo edits, and 1-click copy.
 */
export const OcrCompareModal: React.FC<OcrCompareModalProps> = ({
  task,
  onClose,
}) => {
  const [detail, setDetail] = useState<OcrTaskDetail | null>(null);
  const [pageIdx, setPageIdx] = useState(0);
  const [textScope, setTextScope] = useState<TextScope>("page");
  const [imgZoom, setImgZoom] = useState<number>(100);
  const [imgFit, setImgFit] = useState<boolean>(true);
  const [imgLoading, setImgLoading] = useState<boolean>(false);
  const [imgError, setImgError] = useState<boolean>(false);
  const [fontSize, setFontSize] = useState<number>(14);
  const [splitPct, setSplitPct] = useState<number>(50);
  const [draggingSplit, setDraggingSplit] = useState<boolean>(false);
  const [editedMap, setEditedMap] = useState<Record<string, string>>({});
  const [exportedEdits, setExportedEdits] = useState<boolean>(false);
  const [confirmClose, setConfirmClose] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const attemptCloseRef = useRef<() => void>(onClose);

  const taskId = task?.task_id ?? "";

  // Focus management & restore on close
  useEffect(() => {
    if (!task) return;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => dialogRef.current?.focus());
    return () => {
      prevFocusRef.current?.focus?.();
      prevFocusRef.current = null;
    };
  }, [taskId, task]);

  // Load instant fallback from task.meta and hydrate full untruncated OCR detail from backend
  useEffect(() => {
    if (!task) return;
    const abort = new AbortController();
    const fallback = parseFallbackDetail(task);
    setDetail(fallback);
    setPageIdx(0);
    setTextScope(fallback.pages.length > 0 ? "page" : "all");
    setImgZoom(100);
    setImgFit(true);
    setImgError(false);
    setEditedMap({});
    setExportedEdits(false);
    setConfirmClose(false);
    setCopiedKey(null);

    void fetchTaskOcrDetail(task.task_id, abort.signal)
      .then((full) => {
        if (!abort.signal.aborted) {
          setDetail(full);
          if (full.pages.length === 0) setTextScope("all");
        }
      })
      .catch(() => {
        // Fallback already populated from task.meta
      });

    return () => abort.abort();
  }, [taskId, task]);

  const pages = detail?.pages ?? [];
  const totalPages = pages.length;
  const safeIdx = totalPages > 0 ? Math.min(pageIdx, totalPages - 1) : 0;
  const activePage: OcrPageDetail | null = pages[safeIdx] ?? null;

  const sourceImgUrl = useMemo(() => {
    if (!activePage || !activePage.file_id) return "";
    if (activePage.kind === "pdf") {
      return getPreviewPageUrl(activePage.file_id, activePage.page, 180);
    }
    return getRawFileUrl(activePage.file_id);
  }, [activePage]);

  useEffect(() => {
    if (!sourceImgUrl) {
      setImgLoading(false);
      return;
    }
    setImgLoading(true);
    setImgError(false);
  }, [sourceImgUrl]);

  // Keyboard shortcuts (Esc to close; Left/Right arrows to flip pages when not typing in textarea)
  useEffect(() => {
    if (!task) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        attemptCloseRef.current();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "TEXTAREA" || target.tagName === "INPUT")
      ) {
        return;
      }
      if (totalPages > 1) {
        if (e.key === "ArrowLeft" && safeIdx > 0) {
          setPageIdx((i) => Math.max(0, i - 1));
        } else if (e.key === "ArrowRight" && safeIdx < totalPages - 1) {
          setPageIdx((i) => Math.min(totalPages - 1, i + 1));
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [task, totalPages, safeIdx]);

  if (!task || !detail) return null;

  const editKey =
    textScope === "all" || !activePage ? "__all__" : `p_${safeIdx}`;
  const originalRightText =
    textScope === "all" || !activePage ? detail.full_text : activePage.text;
  const displayedText =
    editKey in editedMap ? editedMap[editKey] : originalRightText;
  const isEdited = editKey in editedMap && editedMap[editKey] !== originalRightText;

  const hasAnyEdits =
    ("__all__" in editedMap && editedMap.__all__ !== detail.full_text) ||
    pages.some((p, idx) => `p_${idx}` in editedMap && editedMap[`p_${idx}`] !== p.text);
  const hasUnsavedEdits = hasAnyEdits && !exportedEdits;

  attemptCloseRef.current = () => {
    if (hasUnsavedEdits) {
      setConfirmClose(true);
    } else {
      onClose();
    }
  };

  // Assemble latest full text (honoring any user typo corrections made per page)
  const buildMergedFullText = (): string => {
    if ("__all__" in editedMap) return editedMap.__all__;
    if (pages.length === 0) return detail.full_text;
    const hasPerPageEdits = pages.some((_, idx) => `p_${idx}` in editedMap);
    if (!hasPerPageEdits) return detail.full_text;
    return pages
      .map((p, idx) => {
        const body = `p_${idx}` in editedMap ? editedMap[`p_${idx}`] : p.text;
        return pages.length > 1 && p.heading
          ? `=== ${p.heading} ===\n${body.trim()}`
          : body.trim();
      })
      .join("\n\n")
      .trim();
  };

  const handleExportProofreadTxt = () => {
    const text = buildMergedFullText();
    const rawName = (task.output_name || task.title || "ocr_result").replace(/\.[^.]+$/, "");
    const fileName = `${rawName}_校对版.txt`;
    const blob = new Blob([`\uFEFF${text}`], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    setExportedEdits(true);
    setConfirmClose(false);
  };

  const handleCopy = async (key: string, text: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? null : curr));
      }, 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSplitPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingSplit || !bodyRef.current) return;
    const rect = bodyRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(30, Math.min(70, Math.round(pct * 10) / 10)));
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[105] flex items-center justify-center p-2.5 sm:p-5"
      style={{
        background: "rgba(24, 20, 16, 0.44)",
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
      }}
      onClick={() => attemptCloseRef.current()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`OCR 左右对照：${task.output_name || task.title}`}
        tabIndex={-1}
        className="glass-floating animate-spring-pop flex h-[92vh] w-[96vw] max-w-[1440px] flex-col overflow-hidden rounded-[26px] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header (stays clean single-row even during proofreading) */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:flex-nowrap sm:px-5"
          style={{ borderBottom: "1px solid var(--hairline)" }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-semibold tracking-wider"
              style={{
                background: "var(--zone-accent-soft)",
                color: "var(--zone-accent)",
              }}
            >
              <Columns2 size={12} />
              OCR 对照
            </span>
            <h3
              className="truncate text-[13.5px] font-semibold sm:text-[14.5px]"
              style={{ color: "var(--ink-primary)" }}
            >
              {task.output_name || task.title}
            </h3>
            <span
              className="tabular-nums hidden shrink-0 text-[12px] lg:inline"
              style={{ color: "var(--ink-muted)" }}
            >
              共 {detail.char_count} 字
              {detail.page_count > 1 ? ` · ${detail.page_count} 页` : ""}
            </span>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {/* Multi-page pagination controls */}
            {totalPages > 1 && (
              <div
                className="flex items-center gap-1 rounded-full px-1.5 py-1"
                style={{
                  background: "var(--glass-well)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <button
                  type="button"
                  disabled={safeIdx === 0}
                  onClick={() => setPageIdx((i) => Math.max(0, i - 1))}
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-primary)" }}
                  title="上一页 (←)"
                >
                  <ChevronLeft size={15} />
                </button>
                <span
                  className="tabular-nums min-w-[68px] text-center text-[12px] font-medium"
                  style={{ color: "var(--ink-primary)" }}
                >
                  第 {safeIdx + 1} / {totalPages} 页
                </span>
                <button
                  type="button"
                  disabled={safeIdx >= totalPages - 1}
                  onClick={() =>
                    setPageIdx((i) => Math.min(totalPages - 1, i + 1))
                  }
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-primary)" }}
                  title="下一页 (→)"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            )}

            {hasAnyEdits && (
              <button
                type="button"
                onClick={handleExportProofreadTxt}
                className="btn-espresso inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium"
                title="将你手工校对后的完整文本保存为本地 .txt 文件"
              >
                <Download size={13} />
                导出校对版 (.txt)
              </button>
            )}

            <a
              href={getDownloadUrl(task.task_id)}
              download={task.output_name || undefined}
              className={`${
                hasAnyEdits ? "btn-ghost-glass" : "btn-espresso"
              } inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium`}
              title={
                hasAnyEdits
                  ? "下载引擎原始识别成品（不含刚才的手工校对）"
                  : "下载识别成品"
              }
            >
              <Download size={13} />
              {hasAnyEdits ? "下载原成品" : "下载成品"}
            </a>

            <button
              type="button"
              onClick={() => attemptCloseRef.current()}
              className="btn-ghost-glass flex h-8 w-8 cursor-pointer items-center justify-center rounded-full"
              title="关闭对照窗口 (Esc)"
              aria-label="关闭对照窗口"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Unsaved Proofread Confirmation Banner */}
        {confirmClose && (
          <div
            className="animate-float-in flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 text-[12.5px] sm:px-6"
            style={{
              background: "rgba(179, 118, 42, 0.12)",
              borderBottom: "1px solid rgba(179, 118, 42, 0.25)",
              color: "var(--ink-primary)",
            }}
          >
            <span className="font-medium">
              你有尚未导出的手工校对修改，关闭后将不会自动保留。
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  handleExportProofreadTxt();
                  onClose();
                }}
                className="btn-espresso inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-3 text-[11.5px] font-medium"
              >
                <Download size={12} />
                导出校对版并关闭
              </button>
              <button
                type="button"
                onClick={onClose}
                className="btn-ghost-glass inline-flex h-7 cursor-pointer items-center rounded-full px-3 text-[11.5px] font-medium"
              >
                放弃修改并关闭
              </button>
              <button
                type="button"
                onClick={() => setConfirmClose(false)}
                className="cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-medium opacity-75 hover:opacity-100"
                style={{ color: "var(--ink-secondary)" }}
              >
                继续校对
              </button>
            </div>
          </div>
        )}

        {/* Main Split Comparison Body (side-by-side from md/768px upward) */}
        <div
          ref={bodyRef}
          className="flex min-h-0 flex-1 flex-col md:flex-row"
          style={{ background: "var(--glass-subsurface)" }}
        >
          {/* Left Pane: Original PDF Page / Image */}
          <section
            aria-label="原文件对照视图"
            className="flex min-h-[42%] min-w-0 flex-1 flex-col border-b md:min-h-0 md:flex-none md:border-b-0"
            style={{
              flexBasis: `${splitPct}%`,
              borderColor: "var(--hairline)",
            }}
          >
            <div
              className="flex items-center justify-between gap-2 px-4 py-2.5"
              style={{
                background: "var(--glass-well)",
                borderBottom: "1px solid var(--hairline)",
              }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className="rounded-md px-2 py-0.5 text-[10.5px] font-semibold"
                  style={{
                    background: "var(--glass-elevated)",
                    color: "var(--ink-secondary)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  {activePage?.kind === "pdf" ? "原 PDF 页面" : "原图片"}
                </span>
                <span
                  className="truncate text-[12px] font-medium"
                  style={{ color: "var(--ink-primary)" }}
                  title={activePage?.name || ""}
                >
                  {activePage
                    ? `${activePage.name}${activePage.kind === "pdf" ? ` · 第 ${activePage.page} 页` : ""}`
                    : "无源文件预览"}
                </span>
              </div>

              {/* Left image/page zoom controls */}
              {sourceImgUrl && (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setImgFit(true);
                      setImgZoom(100);
                    }}
                    className={`cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                      imgFit ? "opacity-100" : "opacity-65 hover:opacity-100"
                    }`}
                    style={{
                      background: imgFit ? "var(--glass-elevated)" : "transparent",
                      color: "var(--ink-primary)",
                    }}
                    title="整页适配左侧视图"
                  >
                    适配
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setImgFit(false);
                      setImgZoom((z) => Math.max(40, (imgFit ? 100 : z) - 20));
                    }}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                    style={{ color: "var(--ink-secondary)" }}
                    title="缩小原图"
                  >
                    <ZoomOut size={13} />
                  </button>
                  <span
                    className="tabular-nums w-10 text-center text-[11px] font-medium"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    {imgFit ? "自动" : `${imgZoom}%`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setImgFit(false);
                      setImgZoom((z) => Math.min(240, (imgFit ? 100 : z) + 20));
                    }}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                    style={{ color: "var(--ink-secondary)" }}
                    title="放大原图"
                  >
                    <ZoomIn size={13} />
                  </button>
                </div>
              )}
            </div>

            <div
              className="relative min-h-0 flex-1 overflow-hidden"
              onWheel={(e) => {
                if (!e.ctrlKey && !e.metaKey) return;
                e.preventDefault();
                const delta = e.deltaY < 0 ? 15 : -15;
                setImgFit(false);
                setImgZoom((z) => Math.max(40, Math.min(240, (imgFit ? 100 : z) + delta)));
              }}
            >
              {imgLoading && sourceImgUrl && !imgError && (
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                  <Loader2
                    size={22}
                    className="animate-spin"
                    style={{ color: "var(--ink-secondary)" }}
                  />
                </div>
              )}

              <div className="h-full w-full overflow-auto">
                {!sourceImgUrl ? (
                  <div
                    className="flex h-full w-full items-center justify-center p-4 text-center text-[13px] sm:p-5"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    未关联到原始页面文件（引擎重启后旧任务源文件可能已释放）
                  </div>
                ) : imgError ? (
                  <div
                    className="flex h-full w-full items-center justify-center p-4 text-center text-[13px] sm:p-5"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    原页面加载失败，请确认本地引擎连接正常
                  </div>
                ) : (
                  <div
                    className={
                      imgFit
                        ? "flex h-full w-full items-center justify-center p-4 sm:p-5"
                        : "inline-flex min-h-full min-w-full items-center justify-center p-4 sm:p-5"
                    }
                  >
                    <img
                      key={sourceImgUrl}
                      src={sourceImgUrl}
                      alt={activePage?.heading || "原文件页面"}
                      onLoad={() => setImgLoading(false)}
                      onError={() => {
                        setImgLoading(false);
                        setImgError(true);
                      }}
                      className={`block shrink-0 rounded-[12px] bg-white object-contain transition-all duration-150 dark:brightness-[0.94] ${
                        imgFit ? "max-h-full w-full max-w-full" : "max-w-none h-auto"
                      }`}
                      style={{
                        width: imgFit ? undefined : `${Math.round(imgZoom * 6.4)}px`,
                        boxShadow:
                          "0 18px 46px -16px rgba(38, 29, 20, 0.22), 0 2px 6px rgba(0, 0, 0, 0.05)",
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Draggable Divider (Desktop lg+) */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="左右拖拽调节对照宽度比例"
            onPointerDown={(e) => {
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              setDraggingSplit(true);
            }}
            onPointerMove={handleSplitPointerMove}
            onPointerUp={(e) => {
              if (draggingSplit) {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
                setDraggingSplit(false);
              }
            }}
            onPointerCancel={() => setDraggingSplit(false)}
            onDoubleClick={() => setSplitPct(50)}
            className="hidden w-2 shrink-0 cursor-col-resize items-center justify-center transition-colors hover:bg-black/[0.04] md:flex dark:hover:bg-white/[0.05]"
            style={{
              borderLeft: "1px solid var(--hairline)",
              borderRight: "1px solid var(--hairline)",
            }}
            title="拖拽调整左右比例（双击恢复 50:50）"
          >
            <span
              className="h-10 w-[3px] rounded-full opacity-55"
              style={{
                background: draggingSplit
                  ? "var(--zone-accent)"
                  : "var(--hairline-strong)",
              }}
            />
          </div>

          {/* Right Pane: Synced OCR Result */}
          <section
            aria-label="OCR 识别结果视图"
            className="flex min-h-[45%] min-w-0 flex-1 flex-col md:min-h-0"
          >
            <div
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
              style={{
                background: "var(--glass-well)",
                borderBottom: "1px solid var(--hairline)",
              }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="rounded-md px-2 py-0.5 text-[10.5px] font-semibold"
                  style={{
                    background: "var(--zone-accent-soft)",
                    color: "var(--zone-accent)",
                  }}
                >
                  OCR 识别结果
                </span>

                {hasAnyEdits && (
                  <span
                    className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                    style={{
                      background: exportedEdits
                        ? "rgba(45, 102, 82, 0.14)"
                        : "rgba(179, 118, 42, 0.14)",
                      color: exportedEdits ? "#2d6652" : "#b3762a",
                    }}
                  >
                    {exportedEdits ? "校对版已导出" : "已手工校对 · 未导出"}
                  </span>
                )}

                {totalPages > 1 && (
                  <div
                    className="flex items-center rounded-full p-0.5 text-[11px]"
                    style={{
                      background: "var(--glass-subsurface)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setTextScope("page")}
                      className="cursor-pointer rounded-full px-2.5 py-0.5 font-medium transition"
                      style={{
                        background:
                          textScope === "page"
                            ? "var(--glass-elevated)"
                            : "transparent",
                        color:
                          textScope === "page"
                            ? "var(--ink-primary)"
                            : "var(--ink-secondary)",
                      }}
                    >
                      当前页
                    </button>
                    <button
                      type="button"
                      onClick={() => setTextScope("all")}
                      className="cursor-pointer rounded-full px-2.5 py-0.5 font-medium transition"
                      style={{
                        background:
                          textScope === "all"
                            ? "var(--glass-elevated)"
                            : "transparent",
                        color:
                          textScope === "all"
                            ? "var(--ink-primary)"
                            : "var(--ink-secondary)",
                      }}
                    >
                      全部全文
                    </button>
                  </div>
                )}

                <span
                  className="tabular-nums text-[11.5px]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {displayedText.trim().length} 字
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {/* Font size adjuster */}
                <div
                  className="flex items-center gap-0.5 rounded-full px-1 py-0.5"
                  style={{ background: "var(--glass-subsurface)" }}
                >
                  <button
                    type="button"
                    onClick={() => setFontSize((s) => Math.max(12, s - 1))}
                    className="cursor-pointer rounded-full px-1.5 py-0.5 text-[11px] font-semibold hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                    style={{ color: "var(--ink-secondary)" }}
                    title="缩小字号"
                  >
                    A-
                  </button>
                  <span
                    className="tabular-nums w-8 text-center text-[10.5px]"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    {fontSize}
                  </span>
                  <button
                    type="button"
                    onClick={() => setFontSize((s) => Math.min(22, s + 1))}
                    className="cursor-pointer rounded-full px-1.5 py-0.5 text-[11px] font-semibold hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                    style={{ color: "var(--ink-secondary)" }}
                    title="放大字号"
                  >
                    A+
                  </button>
                </div>

                {isEdited && (
                  <button
                    type="button"
                    onClick={() =>
                      setEditedMap((prev) => {
                        const copy = { ...prev };
                        delete copy[editKey];
                        return copy;
                      })
                    }
                    className="btn-ghost-glass inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[11px] font-medium"
                    title="撤销手工校对并恢复原识别文本"
                  >
                    <RotateCcw size={11} />
                    还原
                  </button>
                )}

                {totalPages > 1 && textScope === "page" && (
                  <button
                    type="button"
                    onClick={() => void handleCopy("all", buildMergedFullText())}
                    className="btn-ghost-glass inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium"
                  >
                    {copiedKey === "all" ? <Check size={12} /> : <Copy size={12} />}
                    {copiedKey === "all" ? "已复制全文" : "复制全文"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleCopy("cur", displayedText)}
                  className="btn-ghost-glass inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-3 text-[11.5px] font-medium"
                >
                  {copiedKey === "cur" ? <Check size={12} /> : <Copy size={12} />}
                  {copiedKey === "cur"
                    ? "已复制"
                    : totalPages > 1 && textScope === "page"
                      ? "复制本页"
                      : "一键复制"}
                </button>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col p-4 sm:p-5">
              <textarea
                value={displayedText}
                onChange={(e) => {
                  setExportedEdits(false);
                  setConfirmClose(false);
                  setEditedMap((prev) => ({
                    ...prev,
                    [editKey]: e.target.value,
                  }));
                }}
                placeholder="未识别到可读文字"
                spellCheck={false}
                className="min-h-0 w-full flex-1 resize-none rounded-[16px] p-4 font-sans leading-relaxed focus:outline-none"
                style={{
                  fontSize: `${fontSize}px`,
                  lineHeight: 1.75,
                  background: "var(--glass-elevated)",
                  color: "var(--ink-primary)",
                  border: "1px solid var(--hairline)",
                  boxShadow: "inset 0 1px 2px rgba(62, 48, 34, 0.04)",
                }}
              />
              <div
                className="mt-2 flex items-center justify-between px-1 text-[11px]"
                style={{ color: "var(--ink-muted)" }}
              >
                <span>支持直接核对并手工修正错字，可一键复制或顶部导出校对版 (.txt)</span>
                {totalPages > 1 && <span>按 ← / → 键快速翻页对照</span>}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
};
