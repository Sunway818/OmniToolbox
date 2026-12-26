import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Dices,
  Loader2,
  Lock,
  ScanLine,
  SlidersHorizontal,
  SplitSquareHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  fetchScanPreview,
  getPreviewPageUrl,
  getRawFileUrl,
  ScanColorMode,
  ScanMode,
  ScanParams,
  UploadedFile,
} from "../../api/client";
import { MacSelect } from "../ui/MacSelect";
import { MacToggle } from "../ui/MacToggle";
import { useDialogFocusTrap } from "../../utils/modalA11y";

export interface ScanPreviewModalProps {
  open: boolean;
  files: UploadedFile[];
  initialParams: ScanParams;
  sourceKind: "image" | "pdf";
  onClose: () => void;
  onApply: (params: ScanParams) => void;
  onApplyAndProcess: (params: ScanParams) => void;
}

type CompareViewMode = "split" | "curtain";

/**
 * Interactive before/after live sample preview modal for Document Scan:
 * - Supports both side-by-side comparison (with draggable divider) and wipe-curtain overlay
 * - Authenticated POST /api/v1/scan/preview with 240ms debounce + AbortController race guard
 * - Immediate ObjectURL revocation on replacement and unmount (zero blob leaks)
 */
export const ScanPreviewModal: React.FC<ScanPreviewModalProps> = ({
  open,
  files,
  initialParams,
  sourceKind,
  onClose,
  onApply,
  onApplyAndProcess,
}) => {
  const [params, setParams] = useState<ScanParams>(initialParams);
  const [fileIdx, setFileIdx] = useState<number>(0);
  const [pageNum, setPageNum] = useState<number>(1);
  const [viewMode, setViewMode] = useState<CompareViewMode>("split");
  const [splitPct, setSplitPct] = useState<number>(50);
  const [draggingSplit, setDraggingSplit] = useState<boolean>(false);
  const [curtainPct, setCurtainPct] = useState<number>(52);
  const [draggingCurtain, setDraggingCurtain] = useState<boolean>(false);
  const [imgFit, setImgFit] = useState<boolean>(true);
  const [imgZoom, setImgZoom] = useState<number>(100);

  const [previewUrl, setPreviewUrl] = useState<string>("");
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [origError, setOrigError] = useState<boolean>(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const curtainStageRef = useRef<HTMLDivElement>(null);
  const objectUrlRef = useRef<string>("");

  const safeFileIdx = files.length > 0 ? Math.min(fileIdx, files.length - 1) : 0;
  const activeFile: UploadedFile | null = files[safeFileIdx] ?? null;
  const isPdf =
    sourceKind === "pdf" || activeFile?.meta.ext.toLowerCase() === ".pdf";
  const isEncryptedPdf = Boolean(
    isPdf && (activeFile?.meta.encrypted || activeFile?.meta.needs_password),
  );
  const totalPages = isPdf ? Math.max(1, activeFile?.meta.pages || 1) : 1;
  const safePage = Math.max(1, Math.min(pageNum, totalPages));

  const revokePreviewUrl = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = "";
    }
  };

  useDialogFocusTrap(open && Boolean(activeFile), dialogRef);

  // Sync initialParams when modal opens
  useEffect(() => {
    if (!open) return;
    setParams(initialParams);
    setFileIdx(0);
    setPageNum(1);
    setImgFit(true);
    setImgZoom(100);
    setPreviewError(null);
    setOrigError(false);
    // Only reset when modal transitions open -> closed -> open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Revoke any retained ObjectURL when closing or unmounting
  useEffect(() => {
    if (!open) {
      revokePreviewUrl();
      setPreviewUrl("");
    }
    return () => {
      revokePreviewUrl();
    };
  }, [open]);

  // Reset page when switching sample file
  useEffect(() => {
    setPageNum(1);
    setOrigError(false);
  }, [activeFile?.file_id]);

  // Keyboard navigation: Escape closes; ArrowLeft/ArrowRight flips PDF pages
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "SELECT" ||
          target.tagName === "TEXTAREA" ||
          target.getAttribute("role") === "separator" ||
          target.getAttribute("role") === "slider")
      ) {
        return;
      }
      if (isPdf && totalPages > 1) {
        if (e.key === "ArrowLeft" && safePage > 1) {
          setPageNum((p) => Math.max(1, p - 1));
        } else if (e.key === "ArrowRight" && safePage < totalPages) {
          setPageNum((p) => Math.min(totalPages, p + 1));
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, isPdf, totalPages, safePage, onClose]);

  const origUrl = useMemo(() => {
    if (!activeFile || isEncryptedPdf) return "";
    if (isPdf) {
      return getPreviewPageUrl(activeFile.file_id, safePage, 160);
    }
    return getRawFileUrl(activeFile.file_id);
  }, [activeFile, isPdf, isEncryptedPdf, safePage]);

  const activeFileId = activeFile?.file_id ?? "";

  // Debounced live scan preview fetch with AbortController stale-response guard
  useEffect(() => {
    if (!open || !activeFileId) return;
    if (isEncryptedPdf) {
      setPreviewLoading(false);
      setPreviewError("该 PDF 受密码保护，请先在「加密与解密」中移除密码后再预览");
      return;
    }

    const controller = new AbortController();
    setPreviewLoading(true);
    setPreviewError(null);

    const timer = window.setTimeout(() => {
      void fetchScanPreview(
        {
          file_id: activeFileId,
          page: isPdf ? safePage : 1,
          ...params,
        },
        controller.signal,
      )
        .then((blob) => {
          if (controller.signal.aborted) return;
          const nextUrl = URL.createObjectURL(blob);
          revokePreviewUrl();
          objectUrlRef.current = nextUrl;
          setPreviewUrl(nextUrl);
          setPreviewError(null);
          setPreviewLoading(false);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          if (err instanceof DOMException && err.name === "AbortError") return;
          setPreviewLoading(false);
          setPreviewError(
            err instanceof Error ? err.message : "样张预览生成失败，请重试",
          );
        });
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, activeFileId, isPdf, isEncryptedPdf, safePage, params]);

  if (!open || !activeFile) return null;

  const handleModeChange = (nextMode: ScanMode) => {
    setParams((prev) => {
      const untouchedEnhance = prev.mode === "enhance" && Math.abs(prev.strength - 0.65) < 0.005;
      const untouchedSim = prev.mode === "simulate" && Math.abs(prev.strength - 0.55) < 0.005;
      const nextStrength =
        nextMode === "simulate" && untouchedEnhance
          ? 0.55
          : nextMode === "enhance" && untouchedSim
            ? 0.65
            : prev.strength;
      return { ...prev, mode: nextMode, strength: nextStrength };
    });
  };

  const handleSplitPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingSplit || !bodyRef.current) return;
    const rect = bodyRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((e.clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(28, Math.min(72, Math.round(pct * 10) / 10)));
  };

  const updateCurtainFromClientX = (clientX: number) => {
    const el = curtainStageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setCurtainPct(Math.max(0, Math.min(100, Math.round(pct * 10) / 10)));
  };

  const colorOptions: { value: ScanColorMode; label: string }[] =
    params.mode === "enhance"
      ? [
          { value: "color", label: "彩色增强（保留红章）" },
          { value: "gray", label: "灰度扫描" },
          { value: "bw", label: "黑白高对比" },
        ]
      : [
          { value: "color", label: "彩色扫描仪" },
          { value: "gray", label: "黑白扫描仪" },
          { value: "bw", label: "高对比复印" },
        ];

  const imgZoomStyle = imgFit
    ? undefined
    : { width: `${Math.round(imgZoom * 6.4)}px` };
  const imgIntrinsicW = activeFile.meta.width || 800;
  const imgIntrinsicH = activeFile.meta.height || 1131;

  return createPortal(
    <div
      className="mac-backdrop fixed inset-0 z-[105] flex items-center justify-center overscroll-contain p-2.5 sm:p-5"
      style={{
        background: "rgba(24, 20, 16, 0.44)",
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
      }}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`扫描件样张前后对比：${activeFile.name}`}
        tabIndex={-1}
        className="glass-floating animate-spring-pop flex h-[92vh] w-[96vw] max-w-[1440px] flex-col overflow-hidden rounded-[26px] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6"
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
              <ScanLine size={12} aria-hidden="true" />
              样张对比
            </span>

            {files.length > 1 ? (
              <MacSelect
                ariaLabel="选择对比样张文件"
                value={safeFileIdx}
                onChange={(v) => setFileIdx(Number(v))}
                className="max-w-[260px]"
                options={files.map((f, idx) => ({
                  value: idx,
                  label: `${idx + 1}. ${f.name}`,
                }))}
              />
            ) : (
              <h3
                className="truncate text-[14px] font-semibold sm:text-[15px]"
                style={{ color: "var(--ink-primary)" }}
                title={activeFile.name}
              >
                {activeFile.name}
              </h3>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* PDF Page Switcher */}
            {isPdf && totalPages > 1 && (
              <div
                className="flex items-center gap-1 rounded-full px-1.5 py-1"
                style={{
                  background: "var(--glass-well)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-primary)" }}
                  title="上一页 (←)"
                  aria-label="上一页"
                >
                  <ChevronLeft size={14} aria-hidden="true" />
                </button>
                <span
                  className="tabular-nums min-w-[66px] text-center text-[11.5px] font-medium"
                  style={{ color: "var(--ink-primary)" }}
                >
                  第 {safePage} / {totalPages} 页
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-primary)" }}
                  title="下一页 (→)"
                  aria-label="下一页"
                >
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Split vs Curtain View Mode Toggle */}
            <div
              className="flex items-center rounded-full p-0.5 text-[11.5px]"
              style={{
                background: "var(--glass-well)",
                border: "1px solid var(--hairline)",
              }}
            >
              <button
                type="button"
                aria-pressed={viewMode === "split"}
                onClick={() => setViewMode("split")}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors ${
                  viewMode === "split" ? "" : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                }`}
                style={{
                  background:
                    viewMode === "split" ? "var(--glass-elevated)" : "transparent",
                  color:
                    viewMode === "split"
                      ? "var(--ink-primary)"
                      : "var(--ink-secondary)",
                }}
              >
                <Columns2 size={12} aria-hidden="true" />
                并排对照
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "curtain"}
                onClick={() => setViewMode("curtain")}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors ${
                  viewMode === "curtain" ? "" : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                }`}
                style={{
                  background:
                    viewMode === "curtain"
                      ? "var(--glass-elevated)"
                      : "transparent",
                  color:
                    viewMode === "curtain"
                      ? "var(--ink-primary)"
                      : "var(--ink-secondary)",
                }}
              >
                <SplitSquareHorizontal size={12} aria-hidden="true" />
                拉帘对比
              </button>
            </div>

            {/* Zoom Controls (split view) */}
            {viewMode === "split" && (
              <div
                className="hidden items-center gap-0.5 rounded-full px-1.5 py-1 sm:flex"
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
                    setImgZoom(100);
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
                    setImgZoom((z) => Math.max(40, (imgFit ? 100 : z) - 20));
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
                  {imgFit ? "自动" : `${imgZoom}%`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setImgFit(false);
                    setImgZoom((z) => Math.min(240, (imgFit ? 100 : z) + 20));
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
              title="关闭对照窗口 (Esc)"
              aria-label="关闭对照窗口"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Live Compact Parameter Bar */}
        <div
          className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-5 py-2.5 sm:px-6"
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

          <MacSelect
            label="模式"
            value={params.mode}
            onChange={(v) => handleModeChange(v as ScanMode)}
            options={[
              { value: "enhance", label: "拍照扫描增强（去阴影清底）" },
              { value: "simulate", label: "电子件仿真扫描（纸质质感）" },
            ]}
          />

          <MacSelect
            label="色彩"
            value={params.color_mode}
            onChange={(v) =>
              setParams((prev) => ({ ...prev, color_mode: v as ScanColorMode }))
            }
            options={colorOptions}
          />

          <label className="inline-flex items-center gap-2 text-[12.5px]">
            <span style={{ color: "var(--ink-secondary)" }}>
              强度{" "}
              <span className="tabular-nums font-medium">
                {Math.round(params.strength * 100)}%
              </span>
            </span>
            <input
              type="range"
              name="scan-strength"
              min={0}
              max={100}
              value={Math.round(params.strength * 100)}
              onChange={(e) =>
                setParams((prev) => ({
                  ...prev,
                  strength: Number(e.target.value) / 100,
                }))
              }
              className="w-24 accent-[var(--zone-accent)]"
            />
          </label>

          {params.mode === "enhance" ? (
            <>
              <MacToggle
                checked={params.auto_deskew}
                onChange={(checked) =>
                  setParams((prev) => ({ ...prev, auto_deskew: checked }))
                }
                label="自动纠偏"
              />
              <MacToggle
                checked={params.sharpen}
                onChange={(checked) =>
                  setParams((prev) => ({ ...prev, sharpen: checked }))
                }
                label="字迹锐化"
              />
            </>
          ) : (
            <>
              <label className="inline-flex items-center gap-2 text-[12.5px]">
                <span style={{ color: "var(--ink-secondary)" }}>
                  倾斜{" "}
                  <span className="tabular-nums font-medium">
                    {params.tilt_deg.toFixed(1)}°
                  </span>
                </span>
                <input
                  type="range"
                  name="scan-tilt-deg"
                  min={0}
                  max={25}
                  step={1}
                  value={Math.round(params.tilt_deg * 10)}
                  onChange={(e) =>
                    setParams((prev) => ({
                      ...prev,
                      tilt_deg: Number(e.target.value) / 10,
                    }))
                  }
                  className="w-20 accent-[var(--zone-accent)]"
                />
              </label>
              <MacToggle
                checked={params.paper_texture}
                onChange={(checked) =>
                  setParams((prev) => ({ ...prev, paper_texture: checked }))
                }
                label="纸张底纹"
              />
              <MacToggle
                checked={params.ink_grain}
                onChange={(checked) =>
                  setParams((prev) => ({ ...prev, ink_grain: checked }))
                }
                label="墨迹噪点"
              />
              <button
                type="button"
                onClick={() =>
                  setParams((prev) => ({
                    ...prev,
                    seed: ((prev.seed ?? 42) + 17) % 999999,
                  }))
                }
                className="btn-ghost-glass inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium"
                title="随机切换进纸倾斜方向与纸纹种子"
              >
                <Dices size={12.5} aria-hidden="true" />
                换纹理
              </button>
            </>
          )}
        </div>

        {/* Main Preview Stage */}
        {isEncryptedPdf ? (
          <div
            className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center"
            style={{ background: "var(--glass-subsurface)" }}
          >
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
            <div
              className="text-[14px] font-medium"
              style={{ color: "var(--ink-primary)" }}
            >
              该 PDF 受密码保护，无法直接预览样张
            </div>
            <div className="text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
              请先在「PDF 专区 → 加密与解密」中移除密码，再执行扫描件处理。
            </div>
          </div>
        ) : viewMode === "split" ? (
          <div
            ref={bodyRef}
            className={`flex min-h-0 flex-1 flex-col lg:flex-row ${
              draggingSplit ? "select-none" : ""
            }`}
            style={{ background: "var(--glass-subsurface)" }}
          >
            {/* Left Pane: Original */}
            <section
              aria-label="原文件视图"
              className="flex min-h-[42%] min-w-0 flex-1 flex-col border-b lg:min-h-0 lg:flex-none lg:border-b-0"
              style={{
                flexBasis: `${splitPct}%`,
                borderColor: "var(--hairline)",
              }}
            >
              <div
                className="flex items-center justify-between gap-2 px-4 py-2"
                style={{
                  background: "var(--glass-well)",
                  borderBottom: "1px solid var(--hairline)",
                }}
              >
                <span
                  className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                  style={{
                    background: "var(--glass-elevated)",
                    color: "var(--ink-secondary)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  处理前 · 原文件
                </span>
                <span
                  className="tabular-nums text-[11px]"
                  style={{ color: "var(--ink-muted)" }}
                >
                  {isPdf
                    ? `第 ${safePage} 页`
                    : activeFile.meta.width && activeFile.meta.height
                      ? `${activeFile.meta.width} × ${activeFile.meta.height}`
                      : ""}
                </span>
              </div>

              <div className="relative min-h-0 flex-1 overflow-hidden">
                <div className="h-full w-full overflow-auto overscroll-contain">
                  {origError ? (
                    <div
                      role="alert"
                      className="flex h-full w-full items-center justify-center p-4 text-[13px] sm:p-5"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      原文件预览加载失败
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
                        key={origUrl}
                        src={origUrl}
                        alt={`原文件：${activeFile.name}`}
                        width={imgIntrinsicW}
                        height={imgIntrinsicH}
                        onError={() => setOrigError(true)}
                        className={`block shrink-0 rounded-[12px] bg-white object-contain transition-opacity duration-150 ${
                          imgFit
                            ? "max-h-full max-w-full h-auto w-auto"
                            : "max-w-none h-auto"
                        }`}
                        style={{
                          ...imgZoomStyle,
                          boxShadow:
                            "0 18px 46px -16px rgba(38, 29, 20, 0.22), 0 2px 6px rgba(0, 0, 0, 0.05)",
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Draggable Vertical Divider (Desktop lg+) */}
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-label="左右拖拽调节对照宽度"
              aria-valuemin={28}
              aria-valuemax={72}
              aria-valuenow={Math.round(splitPct)}
              aria-valuetext={`左侧宽度 ${Math.round(splitPct)}%`}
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
              onPointerCancel={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
                setDraggingSplit(false);
              }}
              onDoubleClick={() => setSplitPct(50)}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 5 : 2;
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  e.stopPropagation();
                  setSplitPct((v) => Math.max(28, Math.round((v - step) * 10) / 10));
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  e.stopPropagation();
                  setSplitPct((v) => Math.min(72, Math.round((v + step) * 10) / 10));
                } else if (e.key === "Home") {
                  e.preventDefault();
                  e.stopPropagation();
                  setSplitPct(28);
                } else if (e.key === "End") {
                  e.preventDefault();
                  e.stopPropagation();
                  setSplitPct(72);
                } else if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  setSplitPct(50);
                }
              }}
              className="hidden w-2 shrink-0 cursor-col-resize items-center justify-center touch-none transition-colors hover:bg-black/[0.04] lg:flex dark:hover:bg-white/[0.05]"
              style={{
                borderLeft: "1px solid var(--hairline)",
                borderRight: "1px solid var(--hairline)",
              }}
              title="拖拽调整左右比例（双击或按回车恢复 50:50）"
            >
              <span
                aria-hidden="true"
                className="h-10 w-[3px] rounded-full opacity-55"
                style={{
                  background: draggingSplit
                    ? "var(--zone-accent)"
                    : "var(--hairline-strong)",
                }}
              />
            </div>

            {/* Right Pane: Live Scanned Output Preview */}
            <section
              aria-label="扫描件实时效果视图"
              className="flex min-h-[45%] min-w-0 flex-1 flex-col lg:min-h-0"
            >
              <div
                className="flex items-center justify-between gap-2 px-4 py-2"
                style={{
                  background: "var(--glass-well)",
                  borderBottom: "1px solid var(--hairline)",
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      background: "var(--zone-accent-soft)",
                      color: "var(--zone-accent)",
                    }}
                  >
                    处理后 ·{" "}
                    {params.mode === "enhance" ? "扫描增强效果" : "仿真扫描效果"}
                  </span>
                  {previewLoading && (
                    <span
                      role="status"
                      aria-live="polite"
                      className="inline-flex shrink-0 items-center gap-1 text-[11px]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      <Loader2 size={11.5} aria-hidden="true" className="animate-spin" />
                      正在实时渲染…
                    </span>
                  )}
                </div>
                <span
                  className="min-w-0 truncate text-[11px]"
                  style={{ color: "var(--ink-muted)" }}
                  title="预览已限幅 ≤ 1200px · 实际输出保持高清"
                >
                  预览已限幅 ≤ 1200px · 实际输出保持高清
                </span>
              </div>

              <div className="relative min-h-0 flex-1 overflow-hidden">
                {previewLoading && previewUrl && !previewError && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="pointer-events-none absolute top-4 right-4 z-20 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium shadow-md"
                    style={{
                      background: "var(--glass-elevated)",
                      color: "var(--ink-primary)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    <Loader2 size={12} aria-hidden="true" className="animate-spin" />
                    更新中…
                  </div>
                )}

                <div className="h-full w-full overflow-auto overscroll-contain">
                  {previewError ? (
                    <div className="flex h-full w-full items-center justify-center p-4 sm:p-5">
                      <div
                        role="alert"
                        aria-live="assertive"
                        className="max-w-md rounded-2xl border border-red-500/20 bg-red-500/8 px-4 py-3 text-center text-[12.5px] text-red-700 dark:text-red-300"
                      >
                        {previewError}
                      </div>
                    </div>
                  ) : previewUrl ? (
                    <div
                      className={
                        imgFit
                          ? "flex h-full w-full items-center justify-center p-4 sm:p-5"
                          : "inline-flex min-h-full min-w-full items-center justify-center p-4 sm:p-5"
                      }
                    >
                      <img
                        src={previewUrl}
                        alt="扫描件实时效果预览"
                        width={imgIntrinsicW}
                        height={imgIntrinsicH}
                        className={`block shrink-0 rounded-[12px] bg-white object-contain transition-opacity duration-150 ${
                          imgFit
                            ? "max-h-full max-w-full h-auto w-auto"
                            : "max-w-none h-auto"
                        } ${previewLoading ? "opacity-80" : "opacity-100"}`}
                        style={{
                          ...imgZoomStyle,
                          boxShadow:
                            "0 18px 46px -16px rgba(38, 29, 20, 0.22), 0 2px 6px rgba(0, 0, 0, 0.05)",
                        }}
                      />
                    </div>
                  ) : (
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex h-full w-full items-center justify-center gap-2 p-4 text-[13px] sm:p-5"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      <Loader2 size={16} aria-hidden="true" className="animate-spin" />
                      正在渲染扫描件样张…
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        ) : (
          /* Curtain Wipe Comparison Stage */
          <div
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4 sm:p-6"
            style={{ background: "var(--glass-subsurface)" }}
          >
            {previewError ? (
              <div
                role="alert"
                aria-live="assertive"
                className="max-w-md rounded-2xl border border-red-500/20 bg-red-500/8 px-4 py-3 text-center text-[12.5px] text-red-700 dark:text-red-300"
              >
                {previewError}
              </div>
            ) : !previewUrl ? (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2 text-[13px]"
                style={{ color: "var(--ink-muted)" }}
              >
                <Loader2 size={16} aria-hidden="true" className="animate-spin" />
                正在渲染扫描件样张…
              </div>
            ) : (
              <div
                ref={curtainStageRef}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDraggingCurtain(true);
                  updateCurtainFromClientX(e.clientX);
                }}
                onPointerMove={(e) => {
                  if (!draggingCurtain) return;
                  updateCurtainFromClientX(e.clientX);
                }}
                onPointerUp={(e) => {
                  if (draggingCurtain) {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                    setDraggingCurtain(false);
                  }
                }}
                onPointerCancel={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                  setDraggingCurtain(false);
                }}
                className="relative inline-flex max-h-full max-w-full cursor-ew-resize touch-none select-none overflow-hidden rounded-[14px] bg-white"
                style={{
                  boxShadow:
                    "0 20px 54px -18px rgba(38, 29, 20, 0.28), 0 2px 8px rgba(0, 0, 0, 0.06)",
                }}
              >
                {/* Base Layer: Scanned Result (Right side visible) */}
                <img
                  src={previewUrl}
                  alt="扫描件效果"
                  width={imgIntrinsicW}
                  height={imgIntrinsicH}
                  draggable={false}
                  className="block max-h-[calc(92vh-235px)] max-w-[calc(96vw-64px)] h-auto w-auto object-contain"
                />

                {/* Top Clipped Layer: Original Source (Left side visible) */}
                <img
                  src={origUrl}
                  alt="原文件"
                  width={imgIntrinsicW}
                  height={imgIntrinsicH}
                  draggable={false}
                  className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                  style={{
                    clipPath: `inset(0 ${100 - curtainPct}% 0 0)`,
                  }}
                />

                {/* Curtain Divider Handle */}
                <div
                  className="pointer-events-none absolute inset-y-0 w-[2px]"
                  style={{
                    left: `${curtainPct}%`,
                    background: "rgba(255, 255, 255, 0.92)",
                    boxShadow: "0 0 10px rgba(0,0,0,0.35)",
                  }}
                >
                  <div
                    role="slider"
                    tabIndex={0}
                    aria-label="拉帘对比位置"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(curtainPct)}
                    aria-valuetext={`原文件占比 ${Math.round(curtainPct)}%`}
                    onKeyDown={(e) => {
                      const step = e.shiftKey ? 10 : 2;
                      if (e.key === "ArrowLeft") {
                        e.preventDefault();
                        e.stopPropagation();
                        setCurtainPct((v) => Math.max(0, Math.round((v - step) * 10) / 10));
                      } else if (e.key === "ArrowRight") {
                        e.preventDefault();
                        e.stopPropagation();
                        setCurtainPct((v) => Math.min(100, Math.round((v + step) * 10) / 10));
                      } else if (e.key === "Home") {
                        e.preventDefault();
                        e.stopPropagation();
                        setCurtainPct(0);
                      } else if (e.key === "End") {
                        e.preventDefault();
                        e.stopPropagation();
                        setCurtainPct(100);
                      }
                    }}
                    className="focus-ring-outline pointer-events-auto absolute top-1/2 left-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full shadow-lg"
                    style={{
                      background: "var(--glass-elevated)",
                      color: "var(--ink-primary)",
                      border: "1px solid var(--hairline-strong)",
                    }}
                  >
                    <SplitSquareHorizontal size={15} aria-hidden="true" />
                  </div>
                </div>

                {/* Corner Badges */}
                <span className="pointer-events-none absolute top-3 left-3 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                  原文件
                </span>
                <span className="pointer-events-none absolute top-3 right-3 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                  {params.mode === "enhance" ? "扫描增强" : "仿真扫描"}
                </span>

                {previewLoading && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="pointer-events-none absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium shadow-md"
                    style={{
                      background: "var(--glass-elevated)",
                      color: "var(--ink-primary)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    <Loader2 size={12} aria-hidden="true" className="animate-spin" />
                    更新中…
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Modal Footer */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 sm:px-6"
          style={{ borderTop: "1px solid var(--hairline)" }}
        >
          <div
            className="text-[11.5px]"
            style={{ color: "var(--ink-muted)" }}
          >
            {viewMode === "curtain"
              ? "左右拖动拉帘对比原文件与扫描件细节"
              : "调整上方参数后右侧样张自动实时更新 · ESC 关闭"}
            {isPdf && totalPages > 1 ? " · 按 ← / → 切换 PDF 页码" : ""}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                onApply(params);
                onClose();
              }}
              className="btn-ghost-glass inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium"
            >
              <Check size={14} aria-hidden="true" />
              应用参数
            </button>
            <button
              type="button"
              disabled={isEncryptedPdf}
              onClick={() => {
                onApplyAndProcess(params);
                onClose();
              }}
              className="btn-espresso inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-5 text-[12.5px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="tabular-nums">应用并开始处理 ({files.length})</span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
