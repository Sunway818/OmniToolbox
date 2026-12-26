import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  Lock,
  SlidersHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  fetchPdfWatermarkPreview,
  fetchPreviewInfo,
  UploadedFile,
} from "../../api/client";
import { ColorSwatchPicker } from "../ui/ColorSwatchPicker";
import { MacSelect } from "../ui/MacSelect";
import { useDialogFocusTrap } from "../../utils/modalA11y";

export interface PdfWatermarkParams {
  mode: "text" | "image";
  text: string;
  position: "tile" | "center" | "top_left" | "top_right" | "bottom_left" | "bottom_right";
  opacity: number;
  fontSize: number;
  angle: number;
  color: string;
  pagesScope: "all" | "first";
}

interface PdfWatermarkPreviewModalProps {
  open: boolean;
  files: UploadedFile[];
  logoFile: UploadedFile | null;
  initialParams: PdfWatermarkParams;
  onClose: () => void;
  onApply: (next: PdfWatermarkParams) => void;
  onApplyAndProcess: (next: PdfWatermarkParams) => void;
}

/**
 * Live single-page PDF watermark preview modal backed by the real PyMuPDF overlay renderer.
 * Eliminates blind parameter guessing before batch watermarking.
 */
export const PdfWatermarkPreviewModal: React.FC<PdfWatermarkPreviewModalProps> = ({
  open,
  files,
  logoFile,
  initialParams,
  onClose,
  onApply,
  onApplyAndProcess,
}) => {
  const [params, setParams] = useState<PdfWatermarkParams>(initialParams);
  const [fileIdx, setFileIdx] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [imgFit, setImgFit] = useState(true);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const previewUrlRef = useRef<string | null>(null);

  const safeFileIdx = files.length > 0 ? Math.min(fileIdx, files.length - 1) : 0;
  const activeFile = files[safeFileIdx] ?? null;
  const isEncrypted = Boolean(
    activeFile?.meta?.encrypted || activeFile?.meta?.needs_password,
  );

  useDialogFocusTrap(open && Boolean(activeFile), dialogRef);

  useEffect(() => {
    if (!open) return;
    setParams(initialParams);
    setFileIdx(0);
    setPage(1);
    setZoom(100);
    setImgFit(true);
    setError(null);
  }, [open, initialParams]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Resolve page count for active PDF
  useEffect(() => {
    if (!open || !activeFile || isEncrypted) return;
    const known = typeof activeFile.meta?.pages === "number" ? activeFile.meta.pages : 0;
    if (known > 0) {
      setTotalPages(known);
      setPage((p) => Math.min(Math.max(1, p), known));
      return;
    }
    let cancelled = false;
    void fetchPreviewInfo(activeFile.file_id)
      .then((info) => {
        if (cancelled) return;
        const count = Math.max(1, info.page_count || 1);
        setTotalPages(count);
        setPage((p) => Math.min(Math.max(1, p), count));
      })
      .catch(() => {
        if (!cancelled) setTotalPages(1);
      });
    return () => {
      cancelled = true;
    };
  }, [open, activeFile, isEncrypted]);

  // Debounced real PyMuPDF watermark preview render
  useEffect(() => {
    if (!open || !activeFile || isEncrypted) return;
    if (params.mode === "image" && !logoFile) {
      setError("请先在主界面上传水印 Logo 图片");
      return;
    }
    if (params.mode === "text" && !params.text.trim()) {
      setError("请输入水印文字后再预览");
      return;
    }

    const abort = new AbortController();
    setError(null);
    const timer = window.setTimeout(() => {
      setRendering(true);
      void fetchPdfWatermarkPreview(
        {
          file_id: activeFile.file_id,
          page,
          mode: params.mode,
          text: params.text,
          watermark_file_id: logoFile?.file_id ?? null,
          position: params.position,
          opacity: params.opacity,
          font_size: params.fontSize,
          angle: params.angle,
          color: params.color,
          scale_ratio: 0.22,
        },
        abort.signal,
      )
        .then((blob) => {
          if (abort.signal.aborted) return;
          const nextUrl = URL.createObjectURL(blob);
          if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
          previewUrlRef.current = nextUrl;
          setPreviewUrl(nextUrl);
        })
        .catch((err) => {
          if (abort.signal.aborted) return;
          setError(err instanceof Error ? err.message : "水印样张渲染失败");
        })
        .finally(() => {
          if (!abort.signal.aborted) setRendering(false);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [open, activeFile, isEncrypted, page, params, logoFile]);

  if (!open || !activeFile) return null;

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
        aria-label={`PDF 水印样张预览：${activeFile.name}`}
        tabIndex={-1}
        className="glass-floating animate-spring-pop flex h-[92vh] w-[95vw] max-w-[1260px] flex-col overflow-hidden rounded-[24px] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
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
              <Eye size={12} aria-hidden="true" />
              水印实时样张
            </span>
            {files.length > 1 ? (
              <MacSelect
                ariaLabel="选择预览 PDF 文件"
                value={safeFileIdx}
                onChange={(v) => {
                  setFileIdx(Number(v));
                  setPage(1);
                }}
                options={files.map((f, idx) => ({
                  value: idx,
                  label: `${idx + 1}. ${f.name}`,
                }))}
              />
            ) : (
              <h3
                className="truncate text-[14px] font-semibold sm:text-[15px]"
                style={{ color: "var(--ink-primary)" }}
              >
                {activeFile.name}
              </h3>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {totalPages > 1 && !isEncrypted && (
              <div
                className="flex items-center gap-1 rounded-full px-1.5 py-1"
                style={{
                  background: "var(--glass-well)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-primary)" }}
                  title="上一页"
                  aria-label="上一页"
                >
                  <ChevronLeft size={14} aria-hidden="true" />
                </button>
                <span
                  className="tabular-nums min-w-[60px] text-center text-[11.5px] font-medium"
                  style={{ color: "var(--ink-primary)" }}
                >
                  {page} / {totalPages} 页
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-primary)" }}
                  title="下一页"
                  aria-label="下一页"
                >
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              </div>
            )}

            {!isEncrypted && (
              <div
                className="flex items-center gap-1 rounded-full px-1.5 py-1"
                style={{
                  background: "var(--glass-well)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <button
                  type="button"
                  aria-pressed={imgFit}
                  onClick={() => {
                    setImgFit(true);
                    setZoom(100);
                  }}
                  className={`cursor-pointer rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    imgFit ? "" : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  }`}
                  style={{
                    background: imgFit ? "var(--glass-elevated)" : "transparent",
                    color: "var(--ink-primary)",
                  }}
                  title="整页适配"
                >
                  适配
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImgFit(false);
                    setZoom((z) => Math.max(40, (imgFit ? 100 : z) - 20));
                  }}
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-secondary)" }}
                  title="缩小"
                  aria-label="缩小"
                >
                  <ZoomOut size={13} aria-hidden="true" />
                </button>
                <span
                  className="tabular-nums w-10 text-center text-[11px] font-medium"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {imgFit ? "自动" : `${zoom}%`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setImgFit(false);
                    setZoom((z) => Math.min(240, (imgFit ? 100 : z) + 20));
                  }}
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-secondary)" }}
                  title="放大"
                  aria-label="放大"
                >
                  <ZoomIn size={13} aria-hidden="true" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="btn-ghost-glass flex h-8 w-8 cursor-pointer items-center justify-center rounded-full"
              title="关闭预览 (Esc)"
              aria-label="关闭预览"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Live Parameter Bar */}
        <div
          className="flex flex-wrap items-center gap-x-3.5 gap-y-2 px-5 py-2.5 sm:px-6"
          style={{
            background: "var(--glass-well)",
            borderBottom: "1px solid var(--hairline)",
          }}
        >
          <span
            className="hidden items-center gap-1.5 text-[11.5px] font-medium xl:inline-flex"
            style={{ color: "var(--ink-muted)" }}
          >
            <SlidersHorizontal size={12.5} aria-hidden="true" />
            实时调参
          </span>

          {params.mode === "text" && (
            <>
              <input
                type="text"
                name="pdf-watermark-text"
                aria-label="水印文字"
                autoComplete="off"
                value={params.text}
                onChange={(e) => setParams((p) => ({ ...p, text: e.target.value }))}
                placeholder="输入水印文字，如：内部资料…"
                className="mac-input w-44 rounded-full px-3 py-1 text-[12px]"
              />
              <label className="inline-flex items-center gap-1.5 text-[12px]">
                <span style={{ color: "var(--ink-secondary)" }}>字号</span>
                <input
                  type="number"
                  name="pdf-watermark-font-size"
                  aria-label="水印字号"
                  inputMode="numeric"
                  autoComplete="off"
                  min={10}
                  max={120}
                  value={params.fontSize}
                  onChange={(e) =>
                    setParams((p) => ({
                      ...p,
                      fontSize: Math.max(10, Math.min(120, Number(e.target.value) || 10)),
                    }))
                  }
                  className="mac-input tabular-nums w-16 rounded-full px-2.5 py-1 text-[12px]"
                />
              </label>
              <ColorSwatchPicker
                label="颜色"
                value={params.color}
                onChange={(c) => setParams((p) => ({ ...p, color: c }))}
              />
            </>
          )}

          <MacSelect
            label="布局"
            value={params.position}
            onChange={(v) =>
              setParams((p) => ({
                ...p,
                position: v as PdfWatermarkParams["position"],
              }))
            }
            options={[
              { value: "tile", label: "斜向平铺" },
              { value: "center", label: "居中" },
              { value: "top_left", label: "左上" },
              { value: "top_right", label: "右上" },
              { value: "bottom_left", label: "左下" },
              { value: "bottom_right", label: "右下" },
            ]}
          />

          <label className="inline-flex items-center gap-1.5 text-[12px]">
            <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
              透明度 {Math.round(params.opacity * 100)}%
            </span>
            <input
              type="range"
              name="pdf-watermark-opacity"
              min={5}
              max={100}
              value={Math.round(params.opacity * 100)}
              onChange={(e) =>
                setParams((p) => ({ ...p, opacity: Number(e.target.value) / 100 }))
              }
              className="w-20 accent-[var(--zone-accent)]"
            />
          </label>

          <label className="inline-flex items-center gap-1.5 text-[12px]">
            <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
              角度 {params.angle}°
            </span>
            <input
              type="range"
              name="pdf-watermark-angle"
              min={-90}
              max={90}
              value={params.angle}
              onChange={(e) => setParams((p) => ({ ...p, angle: Number(e.target.value) }))}
              className="w-20 accent-[var(--zone-accent)]"
            />
          </label>
        </div>

        {/* Preview Stage */}
        <div
          className="relative min-h-0 flex-1 overflow-hidden"
          style={{ background: "var(--glass-subsurface)" }}
          onWheel={(e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            const delta = e.deltaY < 0 ? 15 : -15;
            setImgFit(false);
            setZoom((z) => Math.max(40, Math.min(240, (imgFit ? 100 : z) + delta)));
          }}
        >
          {rendering && !isEncrypted && !error && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-none absolute top-4 right-5 z-20 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium shadow-sm"
              style={{
                background: "var(--glass-elevated)",
                color: "var(--ink-secondary)",
                border: "1px solid var(--hairline)",
              }}
            >
              <Loader2 size={12} aria-hidden="true" className="animate-spin" />
              实时渲染中…
            </div>
          )}

          <div className="h-full w-full overflow-auto overscroll-contain">
            {isEncrypted ? (
              <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-5 text-center">
                <Lock size={24} aria-hidden="true" style={{ color: "var(--ink-secondary)" }} />
                <div className="text-[14px] font-medium" style={{ color: "var(--ink-primary)" }}>
                  该 PDF 受密码保护，无法直接预览水印样张
                </div>
              </div>
            ) : error ? (
              <div className="flex h-full w-full items-center justify-center p-5">
                <div
                  role="alert"
                  aria-live="assertive"
                  className="rounded-2xl border border-rose-500/20 bg-rose-500/8 px-5 py-3.5 text-[13px] text-rose-700 dark:text-rose-300"
                >
                  {error}
                </div>
              </div>
            ) : previewUrl ? (
              <div
                className={
                  imgFit
                    ? "flex h-full w-full items-center justify-center p-5"
                    : "inline-flex min-h-full min-w-full items-center justify-center p-5"
                }
              >
                <img
                  src={previewUrl}
                  alt="PDF 水印实时样张"
                  width={800}
                  height={1131}
                  className={`block shrink-0 rounded-[12px] bg-white object-contain transition-opacity duration-150 ${
                    imgFit ? "max-h-full max-w-full h-auto w-auto" : "max-w-none h-auto"
                  }`}
                  style={{
                    width: imgFit ? undefined : `${Math.round(zoom * 6.8)}px`,
                    opacity: rendering ? 0.72 : 1,
                    boxShadow:
                      "0 22px 54px -18px rgba(38, 29, 20, 0.24), 0 2px 8px rgba(0, 0, 0, 0.06)",
                  }}
                />
              </div>
            ) : (
              <div
                role="status"
                aria-live="polite"
                className="flex h-full w-full flex-col items-center justify-center gap-2.5 p-5"
              >
                <Loader2 size={22} aria-hidden="true" className="animate-spin" style={{ color: "var(--ink-secondary)" }} />
                <span className="text-[13px]" style={{ color: "var(--ink-muted)" }}>
                  正在渲染水印样张…
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6"
          style={{
            background: "var(--glass-well)",
            borderTop: "1px solid var(--hairline)",
          }}
        >
          <span className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
            样张由本地 PyMuPDF 引擎实时合成，与导出成品 1:1 一致
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onApply(params);
                onClose();
              }}
              className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium"
            >
              <Check size={13.5} aria-hidden="true" />
              仅应用参数
            </button>
            <button
              type="button"
              onClick={() => {
                onApplyAndProcess(params);
                onClose();
              }}
              className="btn-espresso inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-4.5 text-[12.5px] font-medium"
            >
              <span className="tabular-nums">应用并立即添加 ({files.length})</span>
              <ArrowRight size={13.5} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
