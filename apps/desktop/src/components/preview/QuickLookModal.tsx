import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pause,
  Play,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  fetchPreviewInfo,
  fetchTaskPreviewInfo,
  getPreviewPageUrl,
  getRawFileUrl,
  getTaskPreviewPageUrl,
  getTaskRawUrl,
  PreviewInfo,
  TaskRecord,
  UploadedFile,
} from "../../api/client";

interface QuickLookModalProps {
  file?: UploadedFile | null;
  task?: TaskRecord | null;
  onClose: () => void;
}

const RATES = [1, 1.25, 1.5, 2, 0.75];

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const QuickLookModal: React.FC<QuickLookModalProps> = ({
  file = null,
  task = null,
  onClose,
}) => {
  const [info, setInfo] = useState<PreviewInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Document & image state
  const [page, setPage] = useState(1);
  const [pageLoading, setPageLoading] = useState(false);
  const [zoom, setZoom] = useState(100);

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
  const targetKey = file ? `f-${file.file_id}` : task ? `t-${task.task_id}` : "";

  useEffect(() => {
    if (!file && !task) return;
    let active = true;
    setLoading(true);
    setError(null);
    setInfo(null);
    setPage(1);
    setZoom(100);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(file?.meta.media?.duration || 0);

    const req = file
      ? fetchPreviewInfo(file.file_id)
      : fetchTaskPreviewInfo(task!.task_id);

    req
      .then((res) => {
        if (!active) return;
        setInfo(res);
        if (res.kind === "document") setPageLoading(true);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "预览加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [targetKey, file, task]);

  // Keyboard navigation (Esc, Left, Right)
  useEffect(() => {
    if (!file && !task) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      } else if (info?.kind === "document" && info.page_count) {
        if (e.key === "ArrowLeft" && page > 1) {
          setPageLoading(true);
          setPage((p) => p - 1);
        } else if (e.key === "ArrowRight" && page < info.page_count) {
          setPageLoading(true);
          setPage((p) => p + 1);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [file, task, info, page, onClose]);

  if (!file && !task) return null;

  const displayName = file ? file.name : task?.output_name || task?.title || "成品预览";
  const rawExt = file
    ? file.meta.ext
    : displayName.includes(".")
      ? `.${displayName.split(".").pop()}`
      : "";
  const extBadge = rawExt.replace(".", "").toUpperCase() || "FILE";
  const totalPages = info?.page_count || 1;

  const pageUrl = (p: number) =>
    isTaskMode && task
      ? getTaskPreviewPageUrl(task.task_id, p, 160)
      : getPreviewPageUrl(file!.file_id, p, 160);

  const rawUrl =
    isTaskMode && task ? getTaskRawUrl(task.task_id) : getRawFileUrl(file!.file_id);

  const goPage = (next: number) => {
    const clamped = Math.min(totalPages, Math.max(1, next));
    if (clamped !== page) {
      setPageLoading(true);
      setPage(clamped);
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

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-5 sm:p-8"
      style={{
        background: "rgba(24, 20, 16, 0.36)",
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
      }}
      onClick={onClose}
    >
      <div
        className="glass-floating animate-spring-pop flex h-[86vh] w-[94vw] max-w-[1000px] flex-col overflow-hidden rounded-[30px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Minimalist Quick Look Header */}
        <div
          className="flex items-center justify-between gap-4 px-6 py-4"
          style={{ borderBottom: "1px solid var(--hairline)" }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="tabular-nums rounded-lg px-2.5 py-1 text-[10.5px] font-semibold tracking-wider"
              style={{
                background: "var(--zone-accent-soft)",
                color: "var(--zone-accent)",
              }}
            >
              {extBadge}
            </span>
            <h3
              className="truncate text-[14.5px] font-semibold"
              style={{ color: "var(--ink-primary)" }}
            >
              {displayName}
            </h3>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {(info?.kind === "document" || info?.kind === "image") && (
              <div
                className="flex items-center gap-1 rounded-full px-2 py-1"
                style={{ background: "var(--glass-well)" }}
              >
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(60, z - 15))}
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-secondary)" }}
                  title="缩小"
                >
                  <ZoomOut size={14} />
                </button>
                <span
                  className="tabular-nums w-11 text-center text-[11.5px] font-medium"
                  style={{ color: "var(--ink-primary)" }}
                >
                  {zoom}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(190, z + 15))}
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-secondary)" }}
                  title="放大"
                >
                  <ZoomIn size={14} />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="btn-ghost-glass flex h-9 w-9 cursor-pointer items-center justify-center rounded-full"
              title="关闭预览 (Esc)"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Preview Stage Viewport */}
        <div
          className="relative flex flex-1 items-center justify-center overflow-auto p-6"
          style={{ background: "var(--glass-subsurface)" }}
        >
          {loading && (
            <div className="flex flex-col items-center gap-3 text-center">
              <Loader2
                size={26}
                className="animate-spin"
                style={{ color: "var(--ink-primary)" }}
              />
              <div className="text-[13.5px] font-medium" style={{ color: "var(--ink-primary)" }}>
                正在生成高清文档预览...
              </div>
              <div className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
                大型 Word / PPT 首次预览需数秒渲染排版，后续翻页即时加载
              </div>
            </div>
          )}

          {error && (
            <div className="max-w-md rounded-2xl border border-red-500/20 bg-red-500/8 px-5 py-4 text-center text-[13px] text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Document High-Res Page Canvas */}
          {!loading && !error && info?.kind === "document" && (
            <>
              {page > 1 && (
                <button
                  type="button"
                  onClick={() => goPage(page - 1)}
                  className="glass-floating fixed left-10 z-20 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-108 active:scale-95"
                  style={{
                    color: "var(--ink-primary)",
                    transitionTimingFunction: "var(--spring-snappy)",
                  }}
                  title="上一页 (←)"
                >
                  <ChevronLeft size={20} />
                </button>
              )}

              <div className="relative my-auto flex items-center justify-center">
                {pageLoading && (
                  <div className="absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-black/5 backdrop-blur-[2px]">
                    <Loader2
                      size={22}
                      className="animate-spin"
                      style={{ color: "var(--ink-primary)" }}
                    />
                  </div>
                )}
                <img
                  key={`${targetKey}-${page}`}
                  src={pageUrl(page)}
                  alt={`${displayName} 第 ${page} 页`}
                  onLoad={() => setPageLoading(false)}
                  onError={() => setPageLoading(false)}
                  className="max-w-none rounded-[14px] bg-white transition-all duration-260"
                  style={{
                    width: `${zoom * 7.2}px`,
                    boxShadow:
                      "0 24px 60px -18px rgba(38, 29, 20, 0.24), 0 2px 8px rgba(0, 0, 0, 0.06)",
                  }}
                />
              </div>

              {page < totalPages && (
                <button
                  type="button"
                  onClick={() => goPage(page + 1)}
                  className="glass-floating fixed right-10 z-20 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-108 active:scale-95"
                  style={{
                    color: "var(--ink-primary)",
                    transitionTimingFunction: "var(--spring-snappy)",
                  }}
                  title="下一页 (→)"
                >
                  <ChevronRight size={20} />
                </button>
              )}
            </>
          )}

          {/* Image Preview */}
          {!loading && !error && info?.kind === "image" && (
            <img
              src={rawUrl}
              alt={displayName}
              className="max-h-full rounded-[16px] object-contain transition-transform duration-240"
              style={{
                transform: `scale(${zoom / 100})`,
                boxShadow: "0 24px 60px -18px rgba(38, 29, 20, 0.24)",
              }}
            />
          )}

          {/* Custom Minimalist Video Preview */}
          {!loading && !error && info?.kind === "video" && (
            <div className="flex h-full w-full max-w-[820px] flex-col items-center justify-center gap-4">
              <div
                className="relative flex max-h-[calc(100%-74px)] w-full items-center justify-center overflow-hidden rounded-[22px] bg-black"
                style={{ boxShadow: "0 24px 56px -16px rgba(0, 0, 0, 0.42)" }}
                onClick={toggleVideoPlay}
              >
                <video
                  ref={videoRef}
                  src={rawUrl}
                  className="max-h-[58vh] w-full cursor-pointer object-contain"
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
              </div>

              <div className="glass-floating flex w-full items-center gap-4 rounded-full px-4 py-2.5">
                <button
                  type="button"
                  onClick={toggleVideoPlay}
                  className="btn-espresso flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full"
                >
                  {playing ? (
                    <Pause size={14} fill="currentColor" strokeWidth={0} />
                  ) : (
                    <Play size={14} fill="currentColor" strokeWidth={0} className="translate-x-[1px]" />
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
                      e.currentTarget.releasePointerCapture(e.pointerId);
                      setDragging(false);
                    }
                  }}
                  className="group/vtrack relative flex h-6 flex-1 cursor-pointer items-center select-none touch-none"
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
                  className="tabular-nums cursor-pointer rounded-full px-2 py-1 text-[11px] font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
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
                  className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Document Footer Pagination Bar */}
        {!loading && !error && info?.kind === "document" && (
          <div
            className="flex items-center justify-center gap-4 px-6 py-3.5"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => goPage(page - 1)}
              className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1 rounded-full px-3.5 py-1.5 text-[12px] font-medium disabled:opacity-35"
            >
              <ChevronLeft size={14} />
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
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};
