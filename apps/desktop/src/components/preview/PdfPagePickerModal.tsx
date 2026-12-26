import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Grid2x2,
  Loader2,
  Lock,
  RotateCw,
  Trash2,
  X,
} from "lucide-react";
import {
  fetchPreviewInfo,
  getPreviewPageUrl,
  UploadedFile,
} from "../../api/client";
import { useDialogFocusTrap } from "../../utils/modalA11y";

export type PdfOrganizePickMode = "ranges" | "delete" | "rotate";

interface PdfPagePickerModalProps {
  open: boolean;
  file: UploadedFile | null;
  mode: PdfOrganizePickMode;
  rotateAngle: number;
  initialRanges: string;
  onClose: () => void;
  onApply: (rangesExpr: string) => void;
}

/** Parse range expressions like "1-3, 5, 8-10" into a bounded set of 1-based page numbers. */
export function parsePageRangeExpression(expr: string, totalPages: number): Set<number> {
  const result = new Set<number>();
  if (!expr || totalPages <= 0) return result;
  for (const rawPart of expr.split(/[,，\s]+/)) {
    const part = rawPart.trim();
    if (!part) continue;
    const match = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (match) {
      const a = Math.max(1, Math.min(totalPages, Number(match[1])));
      const b = Math.max(1, Math.min(totalPages, Number(match[2])));
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      for (let p = lo; p <= hi; p += 1) result.add(p);
    } else if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (p >= 1 && p <= totalPages) result.add(p);
    }
  }
  return result;
}

/** Format a set of 1-based page numbers into concise sorted range syntax (e.g. "1-3, 5, 8-10"). */
export function formatPageRangeExpression(pages: Set<number>): string {
  const sorted = Array.from(pages)
    .filter((n) => Number.isInteger(n) && n >= 1)
    .sort((a, b) => a - b);
  if (sorted.length === 0) return "";
  const chunks: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i += 1) {
    const curr = sorted[i];
    if (curr === prev + 1) {
      prev = curr;
    } else {
      chunks.push(start === prev ? String(start) : `${start}-${prev}`);
      start = curr;
      prev = curr;
    }
  }
  chunks.push(start === prev ? String(start) : `${start}-${prev}`);
  return chunks.join(", ");
}

/**
 * Visual PDF page thumbnail picker for Extract / Delete / Rotate operations.
 * Renders real page thumbnails from the local engine and supports Shift+Click range selection.
 */
export const PdfPagePickerModal: React.FC<PdfPagePickerModalProps> = ({
  open,
  file,
  mode,
  rotateAngle,
  initialRanges,
  onClose,
  onApply,
}) => {
  const [totalPages, setTotalPages] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedPages, setSelectedPages] = useState<Set<number>>(new Set());
  const lastClickedRef = useRef<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const isEncrypted = Boolean(file?.meta?.encrypted || file?.meta?.needs_password);

  useDialogFocusTrap(open && Boolean(file), dialogRef);

  useEffect(() => {
    if (!open || !file) return;
    setError(null);
    lastClickedRef.current = null;

    if (isEncrypted) {
      setTotalPages(0);
      setSelectedPages(new Set());
      return;
    }

    const knownPages = typeof file.meta?.pages === "number" ? file.meta.pages : 0;
    if (knownPages > 0) {
      setTotalPages(knownPages);
      setSelectedPages(parsePageRangeExpression(initialRanges, knownPages));
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    void fetchPreviewInfo(file.file_id)
      .then((info) => {
        if (cancelled) return;
        const count = Math.max(0, info.page_count || 0);
        setTotalPages(count);
        setSelectedPages(parsePageRangeExpression(initialRanges, count));
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "读取 PDF 页数失败");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, file, initialRanges, isEncrypted]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const pageNumbers = useMemo(
    () => Array.from({ length: totalPages }, (_, i) => i + 1),
    [totalPages],
  );
  const rangeExpr = useMemo(
    () => formatPageRangeExpression(selectedPages),
    [selectedPages],
  );

  if (!open || !file) return null;

  const togglePage = (pageNum: number, shiftKey: boolean) => {
    setSelectedPages((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedRef.current !== null) {
        const lo = Math.min(lastClickedRef.current, pageNum);
        const hi = Math.max(lastClickedRef.current, pageNum);
        const targetSelect = !prev.has(pageNum);
        for (let p = lo; p <= hi; p += 1) {
          if (targetSelect) next.add(p);
          else next.delete(p);
        }
      } else if (next.has(pageNum)) {
        next.delete(pageNum);
      } else {
        next.add(pageNum);
      }
      lastClickedRef.current = pageNum;
      return next;
    });
  };

  const selectAll = () => setSelectedPages(new Set(pageNumbers));
  const selectOdd = () =>
    setSelectedPages(new Set(pageNumbers.filter((p) => p % 2 === 1)));
  const selectEven = () =>
    setSelectedPages(new Set(pageNumbers.filter((p) => p % 2 === 0)));
  const clearSelection = () => setSelectedPages(new Set());

  const modeTitle =
    mode === "delete"
      ? "点选要删除的页面"
      : mode === "rotate"
        ? `点选要旋转 ${rotateAngle}° 的页面`
        : "点选要提取保留的页面";

  const isDangerMode = mode === "delete";

  return createPortal(
    <div
      className="mac-backdrop fixed inset-0 z-[106] flex items-center justify-center overscroll-contain p-2.5 sm:p-5"
      style={{
        background: "rgba(24, 20, 16, 0.44)",
        backdropFilter: "blur(12px)",
        WebkitBackdropFilter: "blur(12px)",
      }}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`PDF 可视化选页：${file.name}`}
        tabIndex={-1}
        className="glass-floating animate-spring-pop flex h-[88vh] w-[94vw] max-w-[1160px] flex-col overflow-hidden rounded-[24px] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 sm:px-6"
          style={{ borderBottom: "1px solid var(--hairline)" }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold tracking-wider"
              style={{
                background: "var(--zone-accent-soft)",
                color: "var(--zone-accent)",
              }}
            >
              <Grid2x2 size={12} aria-hidden="true" />
              可视化选页
            </span>
            <h3
              className="truncate text-[14px] font-semibold sm:text-[15px]"
              style={{ color: "var(--ink-primary)" }}
            >
              {modeTitle}
            </h3>
            <span
              className="tabular-nums hidden min-w-0 truncate text-[12px] md:inline"
              style={{ color: "var(--ink-muted)" }}
              title={file.name}
            >
              {file.name}
              {totalPages > 0 ? ` · 共 ${totalPages} 页` : ""}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {totalPages > 0 && (
              <>
                <button
                  type="button"
                  onClick={selectAll}
                  className="btn-ghost-glass h-7 cursor-pointer rounded-full px-2.5 text-[11.5px] font-medium"
                >
                  全选
                </button>
                <button
                  type="button"
                  onClick={selectOdd}
                  className="btn-ghost-glass h-7 cursor-pointer rounded-full px-2.5 text-[11.5px] font-medium"
                >
                  奇数页
                </button>
                <button
                  type="button"
                  onClick={selectEven}
                  className="btn-ghost-glass h-7 cursor-pointer rounded-full px-2.5 text-[11.5px] font-medium"
                >
                  偶数页
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="btn-ghost-glass h-7 cursor-pointer rounded-full px-2.5 text-[11.5px] font-medium"
                >
                  清空
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="btn-ghost-glass ml-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full"
              title="关闭选页窗口 (Esc)"
              aria-label="关闭选页窗口"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Thumbnail Grid */}
        <div
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6"
          style={{ background: "var(--glass-subsurface)" }}
        >
          {isEncrypted ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <span
                className="flex h-12 w-12 items-center justify-center rounded-2xl"
                style={{
                  background: "var(--glass-well)",
                  color: "var(--ink-secondary)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <Lock size={22} aria-hidden="true" />
              </span>
              <div className="text-[14px] font-medium" style={{ color: "var(--ink-primary)" }}>
                该 PDF 受打开密码保护，无法渲染页面缩略图
              </div>
              <div className="text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
                请先在「加密与解密」中解密，再使用可视化选页。
              </div>
            </div>
          ) : loading ? (
            <div
              role="status"
              aria-live="polite"
              className="flex h-full flex-col items-center justify-center gap-2.5"
            >
              <Loader2 size={22} aria-hidden="true" className="animate-spin" style={{ color: "var(--ink-secondary)" }} />
              <span className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
                正在读取 PDF 页面…
              </span>
            </div>
          ) : error ? (
            <div
              role="alert"
              aria-live="assertive"
              className="flex h-full items-center justify-center text-[13px] text-rose-700 dark:text-rose-300"
            >
              {error}
            </div>
          ) : totalPages === 0 ? (
            <div
              role="status"
              aria-live="polite"
              className="flex h-full flex-col items-center justify-center gap-2 text-center"
            >
              <div className="text-[14px] font-medium" style={{ color: "var(--ink-primary)" }}>
                该 PDF 暂无可选择页面
              </div>
              <div className="text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
                请确认文件完整无损后重试。
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {pageNumbers.map((pNum) => {
                const isSelected = selectedPages.has(pNum);
                const ringColor = isDangerMode ? "#b4533c" : "var(--zone-accent)";
                return (
                  <button
                    key={pNum}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={(e) => togglePage(pNum, e.shiftKey)}
                    className={`focus-ring-outline group relative flex cursor-pointer flex-col items-center rounded-[16px] p-2.5 text-left transition-[background-color,border-color,box-shadow,transform] duration-150 [content-visibility:auto] [contain-intrinsic-size:auto_220px] ${
                      isSelected
                        ? "border-2"
                        : "border border-[var(--hairline)] hover:-translate-y-[1px] hover:border-[var(--hairline-strong)]"
                    }`}
                    style={{
                      background: isSelected
                        ? isDangerMode
                          ? "rgba(180, 83, 60, 0.12)"
                          : "var(--zone-accent-soft)"
                        : "var(--glass-elevated)",
                      borderColor: isSelected ? ringColor : undefined,
                      boxShadow: isSelected
                        ? "0 10px 24px -10px rgba(42, 32, 22, 0.22)"
                        : "0 2px 6px rgba(42, 32, 22, 0.05)",
                    }}
                  >
                    {/* Top-right status pill */}
                    <span
                      aria-hidden="true"
                      className="absolute top-3.5 right-3.5 z-10 flex h-6 w-6 items-center justify-center rounded-full text-white shadow-sm transition-transform duration-150"
                      style={{
                        background: isSelected ? ringColor : "rgba(38, 33, 28, 0.28)",
                        transform: isSelected ? "scale(1)" : "scale(0.88)",
                        opacity: isSelected ? 1 : 0.65,
                      }}
                    >
                      {isSelected ? (
                        isDangerMode ? (
                          <Trash2 size={12} aria-hidden="true" />
                        ) : mode === "rotate" ? (
                          <RotateCw size={12} aria-hidden="true" />
                        ) : (
                          <Check size={13} strokeWidth={2.5} aria-hidden="true" />
                        )
                      ) : (
                        <span className="h-2.5 w-2.5 rounded-full border border-white/80" />
                      )}
                    </span>

                    <div className="flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-[10px] bg-white p-1.5">
                      <img
                        src={getPreviewPageUrl(file.file_id, pNum, 96)}
                        alt={`第 ${pNum} 页`}
                        width={240}
                        height={320}
                        loading="lazy"
                        className="max-h-full max-w-full h-auto w-auto object-contain transition-transform duration-200"
                        style={{
                          transform:
                            isSelected && mode === "rotate"
                              ? `rotate(${rotateAngle}deg) scale(0.84)`
                              : undefined,
                          opacity: isSelected && isDangerMode ? 0.55 : 1,
                        }}
                      />
                    </div>

                    <div className="mt-2 flex w-full items-center justify-between px-1">
                      <span
                        className="tabular-nums text-[12px] font-semibold"
                        style={{ color: "var(--ink-primary)" }}
                      >
                        第 {pNum} 页
                      </span>
                      {isSelected && (
                        <span
                          className="text-[11px] font-medium"
                          style={{ color: ringColor }}
                        >
                          {isDangerMode
                            ? "将删除"
                            : mode === "rotate"
                              ? `旋转 ${rotateAngle}°`
                              : "已选中"}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6"
          style={{
            background: "var(--glass-well)",
            borderTop: "1px solid var(--hairline)",
          }}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[12px]">
            <span className="tabular-nums font-semibold" style={{ color: "var(--ink-primary)" }}>
              已选 {selectedPages.size} 页
            </span>
            {rangeExpr ? (
              <span
                className="tabular-nums truncate rounded-full px-2.5 py-0.5 text-[11.5px]"
                style={{
                  background: "var(--glass-elevated)",
                  color: "var(--ink-secondary)",
                  border: "1px solid var(--hairline)",
                }}
              >
                页码范围：{rangeExpr}
              </span>
            ) : (
              <span style={{ color: "var(--ink-muted)" }}>
                点击页面即可勾选，按住 Shift 点击可连选区间
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-ghost-glass h-8 cursor-pointer rounded-full px-4 text-[12.5px] font-medium"
            >
              取消
            </button>
            <button
              type="button"
              disabled={selectedPages.size === 0}
              onClick={() => {
                onApply(rangeExpr);
                onClose();
              }}
              className="btn-espresso inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-4.5 text-[12.5px] font-medium"
            >
              <Check size={13.5} aria-hidden="true" />
              应用所选页码
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
