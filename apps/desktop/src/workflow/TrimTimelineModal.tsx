import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  Flag,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
} from "lucide-react";
import { getRawFileUrl, type UploadedFile } from "../api/client";
import {
  formatSecToHms,
  parseTimeToSec,
} from "../components/preview/InlineAudioPlayer";
import { useAppStore } from "../stores/useAppStore";
import { useDialogFocusTrap } from "../utils/modalA11y";
import { isVideoFile } from "./mediaTypes";
import {
  DEFAULT_WAVEFORM_LIMITS,
  evaluateWaveformBudget,
} from "./waveformBudget";

interface TrimTimelineModalProps {
  open: boolean;
  nodeLabel: string;
  file: UploadedFile | null;
  sourceHint?: string;
  initialStartTime: string;
  initialEndTime: string;
  onApply: (startTime: string, endTime: string) => void;
  onClose: () => void;
}

const RATES = [0.75, 1, 1.25, 1.5, 2];
const ZOOM_LEVELS = [1, 2, 4, 8];
const WAVEFORM_BARS = 320;
const MIN_SLICE_GAP = 0.1;

function fmtDisplayTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00.00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec - Math.floor(sec)) * 100);
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function fmtBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type DragMode = "none" | "playhead" | "start" | "end";

/**
 * Wide-screen macOS QuickTime / Logic Pro inspired Precision Trim Modal.
 * Features real Web Audio API waveform decoding, live synchronized video frame
 * scrubbing, dual-handle In/Out timeline range selector, timeline zoom,
 * micro-nudge fine tuning (±0.1s / ±1s), and keyboard shortcuts (Space / I / O).
 */
export const TrimTimelineModal: React.FC<TrimTimelineModalProps> = ({
  open,
  nodeLabel,
  file,
  sourceHint,
  initialStartTime,
  initialEndTime,
  onApply,
  onClose,
}) => {
  const isDark = useAppStore((s) => s.darkMode);
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const idPrefix = useId();

  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [startSec, setStartSec] = useState(0);
  const [endSec, setEndSec] = useState(0);
  const [startInput, setStartInput] = useState(initialStartTime || "00:00:00");
  const [endInput, setEndInput] = useState(initialEndTime || "");
  const [startError, setStartError] = useState<string | null>(null);
  const [endError, setEndError] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });

  useDialogFocusTrap(open && Boolean(file), dialogRef);

  const [playing, setPlaying] = useState(false);
  const [auditioning, setAuditioning] = useState(false);
  const [muted, setMuted] = useState(false);
  const [rateIdx, setRateIdx] = useState(1); // 1x
  const [zoom, setZoom] = useState(1);
  const [dragMode, setDragMode] = useState<DragMode>("none");

  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [waveformState, setWaveformState] = useState<
    "idle" | "loading" | "ready" | "fallback"
  >("idle");

  const src = file ? getRawFileUrl(file.file_id) : "";
  const isVideo = file ? isVideoFile(file) : false;

  // Initialize state whenever modal opens with a file
  useEffect(() => {
    if (!open || !file) return;
    const probedDur = file.meta?.media?.duration || 0;
    const initS = Math.max(0, parseTimeToSec(initialStartTime) ?? 0);
    const parsedE = parseTimeToSec(initialEndTime);
    const initE =
      parsedE !== null
        ? probedDur > 0
          ? Math.min(probedDur, parsedE)
          : parsedE
        : probedDur;

    setDuration(probedDur);
    setStartSec(initS);
    setEndSec(initE > initS ? initE : probedDur);
    setStartInput(formatSecToHms(initS, true));
    setEndInput(initE > initS ? formatSecToHms(initE, true) : probedDur > 0 ? formatSecToHms(probedDur, true) : "");
    setStartError(null);
    setEndError(null);
    setCurrentTime(initS);
    setPlaying(false);
    setAuditioning(false);
    setZoom(1);
  }, [open, file, initialStartTime, initialEndTime]);

  // Deterministic media element cleanup on close / file switch / unmount
  useEffect(() => {
    if (!open || !file) return;
    return () => {
      const el = mediaRef.current;
      if (el) {
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
    };
  }, [open, file?.file_id]);

  // Measure waveform canvas via ResizeObserver (avoids layout thrash on every playback tick)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!open || !file || !canvas) return;
    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(1, Math.floor(entry.contentRect.width));
      const h = Math.max(1, Math.floor(entry.contentRect.height));
      setCanvasSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [open, file?.file_id, zoom]);

  // Decode real audio waveform peaks via Web Audio API (with size + duration + PCM sample budget guard)
  useEffect(() => {
    if (!open || !file || !src) {
      setPeaks(null);
      setWaveformState("idle");
      return;
    }

    const budget = evaluateWaveformBudget({
      sizeBytes: file.meta?.size_bytes,
      durationSec: file.meta?.media?.duration,
      sampleRate: file.meta?.media?.sample_rate,
      channels: file.meta?.media?.channels,
    });
    if (!budget.allowed) {
      setPeaks(null);
      setWaveformState("fallback");
      return;
    }

    const controller = new AbortController();
    let audioCtx: AudioContext | null = null;
    const closeCtx = () => {
      if (audioCtx) {
        const toClose = audioCtx;
        audioCtx = null;
        void toClose.close().catch(() => {});
      }
    };
    setWaveformState("loading");
    setPeaks(null);

    (async () => {
      try {
        const res = await fetch(src, {
          signal: controller.signal,
          credentials: "include",
        });
        if (!res.ok) throw new Error("fetch failed");
        const contentLen = Number(res.headers.get("content-length") || "0");
        if (contentLen > DEFAULT_WAVEFORM_LIMITS.maxCompressedBytes) {
          throw new Error("waveform byte budget exceeded");
        }
        const buf = await res.arrayBuffer();
        if (
          controller.signal.aborted ||
          buf.byteLength > DEFAULT_WAVEFORM_LIMITS.maxCompressedBytes
        ) {
          throw new Error("waveform aborted or oversized");
        }

        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!Ctor) throw new Error("No AudioContext");
        audioCtx = new Ctor();
        const decoded = await audioCtx.decodeAudioData(buf);
        if (controller.signal.aborted) return;

        const ch0 = decoded.getChannelData(0);
        const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
        const barCount = WAVEFORM_BARS;
        const blockSize = Math.max(1, Math.floor(ch0.length / barCount));
        const raw: number[] = new Array(barCount).fill(0);
        let maxPeak = 0.001;

        for (let i = 0; i < barCount; i++) {
          const offset = i * blockSize;
          let sumSq = 0;
          let peak = 0;
          const step = Math.max(1, Math.floor(blockSize / 64));
          let count = 0;
          for (let j = 0; j < blockSize && offset + j < ch0.length; j += step) {
            const v0 = Math.abs(ch0[offset + j]);
            const v1 = ch1 ? Math.abs(ch1[offset + j]) : v0;
            const v = Math.max(v0, v1);
            if (v > peak) peak = v;
            sumSq += v * v;
            count++;
          }
          const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
          const val = rms * 0.65 + peak * 0.35;
          raw[i] = val;
          if (val > maxPeak) maxPeak = val;
        }

        setPeaks(raw.map((v) => Math.max(0.06, Math.min(1, v / maxPeak))));
        setWaveformState("ready");
      } catch {
        if (!controller.signal.aborted) {
          setPeaks(null);
          setWaveformState("fallback");
        }
      } finally {
        closeCtx();
      }
    })();

    return () => {
      controller.abort();
      closeCtx();
    };
  }, [open, file, src]);

  // Paint Retina Waveform or Calibrated Ruler onto <canvas> (reusing cached dimensions)
  useEffect(() => {
    const canvas = canvasRef.current;
    const { w, h } = canvasSize;
    if (!canvas || !open || w <= 0 || h <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const startRatio = duration > 0 ? startSec / duration : 0;
    const endRatio = duration > 0 ? endSec / duration : 1;
    const playRatio = duration > 0 ? currentTime / duration : 0;

    // Subtle center baseline
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    if (peaks && peaks.length > 0) {
      const n = peaks.length;
      const barGap = w / n;
      const barW = Math.max(1.5, Math.min(3.5, barGap * 0.62));
      const maxH = h * 0.82;

      for (let i = 0; i < n; i++) {
        const ratio = (i + 0.5) / n;
        const inRange = ratio >= startRatio && ratio <= endRatio;
        const played = ratio <= playRatio;

        if (inRange) {
          ctx.fillStyle = played
            ? isDark
              ? "#64A6F0"
              : "#2E6BB5"
            : isDark
              ? "rgba(100, 166, 240, 0.50)"
              : "rgba(46, 107, 181, 0.46)";
        } else {
          ctx.fillStyle = isDark
            ? "rgba(255, 255, 255, 0.16)"
            : "rgba(0, 0, 0, 0.14)";
        }

        const bh = Math.max(3, peaks[i] * maxH);
        const x = i * barGap + (barGap - barW) / 2;
        const y = (h - bh) / 2;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, bh, 1.2);
        ctx.fill();
      }
    } else {
      // Clean graduated tick ruler fallback
      const tickCount = Math.max(24, Math.floor(w / 14));
      for (let i = 0; i <= tickCount; i++) {
        const ratio = i / tickCount;
        const x = ratio * w;
        const major = i % 5 === 0;
        const th = major ? 20 : 10;
        ctx.fillStyle =
          ratio >= startRatio && ratio <= endRatio
            ? isDark
              ? "rgba(100, 166, 240, 0.56)"
              : "rgba(46, 107, 181, 0.52)"
            : isDark
              ? "rgba(255, 255, 255, 0.16)"
              : "rgba(0, 0, 0, 0.14)";
        ctx.fillRect(x, (h - th) / 2, 1.5, th);
      }
    }
  }, [open, canvasSize, peaks, duration, startSec, endSec, currentTime, isDark]);

  const clampStart = useCallback(
    (raw: number) => {
      const maxS = Math.max(0, (duration > 0 ? endSec : raw + 1) - MIN_SLICE_GAP);
      const next = Math.max(0, Math.min(maxS, raw));
      setStartSec(next);
      setStartInput(formatSecToHms(next, true));
      setStartError(null);
      return next;
    },
    [duration, endSec],
  );

  const clampEnd = useCallback(
    (raw: number) => {
      const minE = startSec + MIN_SLICE_GAP;
      const maxE = duration > 0 ? duration : Math.max(minE, raw);
      const next = Math.max(minE, Math.min(maxE, raw));
      setEndSec(next);
      setEndInput(formatSecToHms(next, true));
      setEndError(null);
      return next;
    },
    [duration, startSec],
  );

  const seekTo = useCallback((t: number) => {
    const clamped = Math.max(0, duration > 0 ? Math.min(duration, t) : t);
    setCurrentTime(clamped);
    if (mediaRef.current) {
      mediaRef.current.currentTime = clamped;
    }
  }, [duration]);

  const togglePlay = useCallback(() => {
    const el = mediaRef.current;
    if (!el) return;
    setAuditioning(false);
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, []);

  const handleAudition = useCallback(() => {
    const el = mediaRef.current;
    if (!el || endSec <= startSec) return;
    if (auditioning && !el.paused) {
      el.pause();
      setAuditioning(false);
      return;
    }
    el.currentTime = startSec;
    setCurrentTime(startSec);
    setAuditioning(true);
    void el.play().catch(() => {});
  }, [auditioning, endSec, startSec]);

  // Keyboard shortcuts while modal is open (Space, I, O, Arrows, Escape)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag =
        e.target instanceof HTMLElement ? e.target.tagName.toLowerCase() : "";
      if (e.key === "Escape") {
        e.preventDefault();
        mediaRef.current?.pause();
        onClose();
        return;
      }
      if (tag === "input" || tag === "textarea") return;

      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === "i") {
        e.preventDefault();
        clampStart(mediaRef.current?.currentTime ?? currentTime);
      } else if (e.key.toLowerCase() === "o") {
        e.preventDefault();
        clampEnd(mediaRef.current?.currentTime ?? currentTime);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekTo((mediaRef.current?.currentTime ?? currentTime) - (e.shiftKey ? 0.1 : 0.5));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekTo((mediaRef.current?.currentTime ?? currentTime) + (e.shiftKey ? 0.1 : 0.5));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, togglePlay, clampStart, clampEnd, seekTo, currentTime]);

  const timeFromClientX = (clientX: number): number => {
    const el = timelineRef.current;
    if (!el || duration <= 0) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * duration;
  };

  const handleTimelinePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragMode === "none" || duration <= 0) return;
    const t = timeFromClientX(e.clientX);
    if (dragMode === "playhead") {
      setAuditioning(false);
      seekTo(t);
    } else if (dragMode === "start") {
      const next = clampStart(t);
      seekTo(next);
    } else if (dragMode === "end") {
      const next = clampEnd(t);
      seekTo(next);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragMode !== "none") {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setDragMode("none");
    }
  };

  const rulerTicks = useMemo(() => {
    if (duration <= 0) return [];
    const count = Math.min(16, Math.max(4, Math.round(6 * zoom)));
    const showTenths = duration / count < 1.5;
    const arr: { pct: number; label: string }[] = [];
    for (let i = 0; i <= count; i++) {
      const ratio = i / count;
      const t = ratio * duration;
      const label = showTenths
        ? fmtDisplayTime(t).slice(0, -1)
        : fmtDisplayTime(t).slice(0, -3);
      arr.push({ pct: ratio * 100, label });
    }
    return arr;
  }, [duration, zoom]);

  if (!open || !file) return null;

  const startPct = duration > 0 ? (startSec / duration) * 100 : 0;
  const endPct = duration > 0 ? (endSec / duration) * 100 : 100;
  const playPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const sliceSec = Math.max(0, endSec - startSec);

  const metaParts = [
    file.meta.ext.replace(".", "").toUpperCase(),
    fmtBytes(file.meta.size_bytes),
    duration > 0 ? fmtDisplayTime(duration) : "",
    isVideo
      ? [
          file.meta.media?.width && file.meta.media?.height
            ? `${file.meta.media.width}×${file.meta.media.height}`
            : "",
          file.meta.media?.fps ? `${Math.round(file.meta.media.fps)} fps` : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : file.meta.media?.sample_rate
        ? `${(file.meta.media.sample_rate / 1000).toFixed(1)} kHz`
        : "",
  ].filter(Boolean);

  return createPortal(
    <div
      className="wf-mac mac-backdrop fixed inset-0 z-50 flex items-center justify-center overscroll-contain p-4"
      style={{
        background: isDark ? "rgba(0, 0, 0, 0.62)" : "rgba(15, 23, 42, 0.36)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
      }}
      onClick={() => {
        mediaRef.current?.pause();
        onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${idPrefix}-title`}
        tabIndex={-1}
        className="animate-spring-pop flex max-h-[92vh] w-[min(860px,94vw)] flex-col overflow-hidden rounded-[12px] focus-visible:ring-2 focus-visible:ring-[var(--mac-blue)]"
        style={{
          background: "var(--mac-surface)",
          border: "1px solid var(--mac-border)",
          boxShadow: "var(--mac-popover-shadow)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex h-[46px] shrink-0 items-center justify-between gap-3 px-4 select-none"
          style={{
            background: "var(--mac-toolbar-bg)",
            borderBottom: "1px solid var(--mac-divider)",
          }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Scissors
              size={15}
              strokeWidth={1.8}
              aria-hidden="true"
              style={{ color: "var(--mac-blue)" }}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id={`${idPrefix}-title`}
                  className="truncate text-[13px] font-semibold"
                  style={{ color: "var(--mac-ink-1)" }}
                >
                  {nodeLabel} · 精准时间轴裁剪
                </h2>
                <span
                  className="hidden truncate text-[11px] sm:inline"
                  style={{ color: "var(--mac-ink-3)" }}
                >
                  {file.name}
                </span>
              </div>
              <div
                className="tabular-nums truncate text-[11px]"
                style={{ color: "var(--mac-ink-3)" }}
              >
                {metaParts.join(" · ")}
                {sourceHint ? ` · ${sourceHint}` : ""}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span
              className="hidden text-[11px] md:inline"
              style={{ color: "var(--mac-ink-3)" }}
            >
              Space 播放 · I 起点 · O 终点
            </span>
            <button
              type="button"
              onClick={() => {
                mediaRef.current?.pause();
                onClose();
              }}
              className="mac-tb-btn flex h-7 w-7 cursor-pointer items-center justify-center"
              title="关闭 (Esc)"
              aria-label="关闭精准时间轴裁剪窗口"
            >
              <X size={14} strokeWidth={1.7} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div
          className={`min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3.5 ${
            dragMode !== "none" ? "select-none" : ""
          }`}
        >
          {/* Synchronized Video Preview Frame (when upstream is video) */}
          {isVideo ? (
            <div
              className="relative flex items-center justify-center overflow-hidden rounded-[8px] bg-black"
              style={{ border: "1px solid var(--mac-divider)" }}
            >
              <video
                ref={(el) => {
                  mediaRef.current = el;
                }}
                src={src}
                preload="metadata"
                playsInline
                onClick={togglePlay}
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) {
                    setDuration(d);
                    if (endSec <= 0 || endSec > d) {
                      setEndSec(d);
                      setEndInput(formatSecToHms(d, true));
                    }
                  }
                }}
                onTimeUpdate={(e) => {
                  const now = e.currentTarget.currentTime;
                  if (dragMode === "none") setCurrentTime(now);
                  if (auditioning && endSec > startSec && now >= endSec) {
                    e.currentTarget.pause();
                    e.currentTarget.currentTime = endSec;
                    setCurrentTime(endSec);
                    setAuditioning(false);
                  }
                }}
                onPlay={() => setPlaying(true)}
                onPause={() => {
                  setPlaying(false);
                  setAuditioning(false);
                }}
                onEnded={() => {
                  setPlaying(false);
                  setAuditioning(false);
                }}
                className="max-h-[min(200px,28vh)] w-full cursor-pointer object-contain"
              />
              <span className="tabular-nums pointer-events-none absolute right-2.5 bottom-2 rounded-[5px] bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white">
                {fmtDisplayTime(currentTime)}
              </span>
            </div>
          ) : (
            <audio
              ref={(el) => {
                mediaRef.current = el;
              }}
              src={src}
              preload="metadata"
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                if (Number.isFinite(d) && d > 0) {
                  setDuration(d);
                  if (endSec <= 0 || endSec > d) {
                    setEndSec(d);
                    setEndInput(formatSecToHms(d, true));
                  }
                }
              }}
              onTimeUpdate={(e) => {
                const now = e.currentTarget.currentTime;
                if (dragMode === "none") setCurrentTime(now);
                if (auditioning && endSec > startSec && now >= endSec) {
                  e.currentTarget.pause();
                  e.currentTarget.currentTime = endSec;
                  setCurrentTime(endSec);
                  setAuditioning(false);
                }
              }}
              onPlay={() => setPlaying(true)}
              onPause={() => {
                setPlaying(false);
                setAuditioning(false);
              }}
              onEnded={() => {
                setPlaying(false);
                setAuditioning(false);
              }}
            />
          )}

          {/* Waveform + Dual-Handle Range Selector Section */}
          <div
            className="rounded-[8px] p-3"
            style={{
              background: "var(--mac-inspector-bg)",
              border: "1px solid var(--mac-divider)",
            }}
          >
            {/* Waveform Header: Transport + Zoom */}
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="mac-primary-btn inline-flex h-[28px] cursor-pointer items-center gap-1.5 px-3 text-[12px] font-medium"
                >
                  {playing ? (
                    <Pause size={12} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                  ) : (
                    <Play size={12} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                  )}
                  <span>{playing ? "暂停" : "播放"}</span>
                </button>

                <button
                  type="button"
                  disabled={endSec <= startSec}
                  onClick={handleAudition}
                  className="mac-push-btn inline-flex h-[28px] cursor-pointer items-center gap-1.5 px-2.5 text-[12px] font-medium"
                  style={
                    auditioning
                      ? {
                          color: "var(--mac-blue)",
                          borderColor: "var(--mac-blue)",
                        }
                      : undefined
                  }
                >
                  {auditioning ? (
                    <Pause size={11} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                  ) : (
                    <Play size={11} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                  )}
                  <span>{auditioning ? "停止试听" : "试听裁剪段"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = (rateIdx + 1) % RATES.length;
                    setRateIdx(next);
                    if (mediaRef.current)
                      mediaRef.current.playbackRate = RATES[next];
                  }}
                  className="mac-push-btn tabular-nums h-[26px] cursor-pointer px-2 text-[11px]"
                  title="切换播放倍速"
                  aria-label={`切换播放倍速，当前 ${RATES[rateIdx]} 倍`}
                >
                  {RATES[rateIdx]}×
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const el = mediaRef.current;
                    if (!el) return;
                    el.muted = !el.muted;
                    setMuted(el.muted);
                  }}
                  className="mac-tb-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center"
                  title={muted ? "取消静音" : "静音"}
                  aria-label={muted ? "取消静音" : "静音"}
                >
                  {muted ? (
                    <VolumeX size={13.5} aria-hidden="true" />
                  ) : (
                    <Volume2 size={13.5} aria-hidden="true" />
                  )}
                </button>

                <span
                  className="tabular-nums ml-1 text-[12px] font-medium"
                  style={{ color: "var(--mac-ink-1)" }}
                >
                  {fmtDisplayTime(currentTime)}
                  <span style={{ color: "var(--mac-ink-3)", fontWeight: 400 }}>
                    {" "}
                    / {fmtDisplayTime(duration)}
                  </span>
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {waveformState === "loading" && (
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-1 text-[11px]"
                    style={{ color: "var(--mac-ink-3)" }}
                  >
                    <Loader2 size={11} className="animate-spin" aria-hidden="true" />
                    绘制波形…
                  </span>
                )}
                <ZoomIn
                  size={12.5}
                  aria-hidden="true"
                  style={{ color: "var(--mac-ink-3)" }}
                />
                <div
                  role="group"
                  aria-label="时间轴缩放"
                  className="flex items-center rounded-[6px] p-0.5"
                  style={{
                    background: "var(--mac-control-bg)",
                    border: "1px solid var(--mac-divider)",
                  }}
                >
                  {ZOOM_LEVELS.map((z) => {
                    const isZoomActive = zoom === z;
                    return (
                      <button
                        key={z}
                        type="button"
                        aria-pressed={isZoomActive}
                        aria-label={`时间轴缩放 ${z} 倍`}
                        onClick={() => setZoom(z)}
                        className={`tabular-nums cursor-pointer rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                          isZoomActive
                            ? ""
                            : "hover:bg-[var(--mac-hover)] hover:text-[var(--mac-ink-1)]"
                        }`}
                        style={{
                          background: isZoomActive
                            ? "var(--mac-surface)"
                            : undefined,
                          color: isZoomActive
                            ? "var(--mac-ink-1)"
                            : "var(--mac-ink-3)",
                        }}
                      >
                        {z}×
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Scrollable Interactive Waveform Timeline */}
            <div className="overflow-x-auto pb-1">
              <div style={{ width: `${zoom * 100}%`, minWidth: "100%" }}>
                {/* Ruler Ticks */}
                <div className="relative mb-1 h-4 select-none">
                  {rulerTicks.map((tk, idx) => (
                    <span
                      key={idx}
                      className="tabular-nums absolute top-0 text-[11px]"
                      style={{
                        left: `${tk.pct}%`,
                        transform:
                          idx === 0
                            ? "none"
                            : idx === rulerTicks.length - 1
                              ? "translateX(-100%)"
                              : "translateX(-50%)",
                        color: "var(--mac-ink-3)",
                      }}
                    >
                      {tk.label}
                    </span>
                  ))}
                </div>

                {/* Waveform Canvas + Selection Overlay + Draggable In/Out Handles */}
                <div
                  ref={timelineRef}
                  onPointerDown={(e) => {
                    if (dragMode !== "none") return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDragMode("playhead");
                    setAuditioning(false);
                    seekTo(timeFromClientX(e.clientX));
                  }}
                  onPointerMove={handleTimelinePointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  className="relative h-[96px] w-full cursor-crosshair overflow-hidden rounded-[7px] select-none touch-none"
                  style={{
                    background: "var(--mac-surface)",
                    border: "1px solid var(--mac-divider)",
                  }}
                >
                  <canvas
                    ref={canvasRef}
                    aria-hidden="true"
                    className="pointer-events-none block h-full w-full"
                  />

                  {/* Dimmed Outside Left */}
                  <div
                    className="pointer-events-none absolute top-0 bottom-0 left-0"
                    style={{
                      width: `${startPct}%`,
                      background: isDark
                        ? "rgba(0,0,0,0.42)"
                        : "rgba(15,23,42,0.08)",
                    }}
                  />
                  {/* Dimmed Outside Right */}
                  <div
                    className="pointer-events-none absolute top-0 right-0 bottom-0"
                    style={{
                      width: `${Math.max(0, 100 - endPct)}%`,
                      background: isDark
                        ? "rgba(0,0,0,0.42)"
                        : "rgba(15,23,42,0.08)",
                    }}
                  />

                  {/* Active Trim Window Frame */}
                  <div
                    className="pointer-events-none absolute top-0 bottom-0"
                    style={{
                      left: `${startPct}%`,
                      width: `${Math.max(0, endPct - startPct)}%`,
                      background: isDark
                        ? "rgba(100, 166, 240, 0.12)"
                        : "rgba(46, 107, 181, 0.08)",
                      borderTop: "2px solid var(--mac-blue)",
                      borderBottom: "2px solid var(--mac-blue)",
                    }}
                  />

                  {/* Left In Handle */}
                  <div
                    role="slider"
                    tabIndex={0}
                    aria-label="裁剪起点手柄"
                    aria-valuemin={0}
                    aria-valuemax={duration}
                    aria-valuenow={startSec}
                    aria-valuetext={fmtDisplayTime(startSec)}
                    onKeyDown={(e) => {
                      const step = e.shiftKey ? 1 : 0.1;
                      if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
                        e.preventDefault();
                        e.stopPropagation();
                        const next = clampStart(startSec - step);
                        seekTo(next);
                      } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
                        e.preventDefault();
                        e.stopPropagation();
                        const next = clampStart(startSec + step);
                        seekTo(next);
                      } else if (e.key === "Home") {
                        e.preventDefault();
                        e.stopPropagation();
                        const next = clampStart(0);
                        seekTo(next);
                      } else if (e.key === "End") {
                        e.preventDefault();
                        e.stopPropagation();
                        const next = clampStart(endSec - MIN_SLICE_GAP);
                        seekTo(next);
                      }
                    }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      timelineRef.current?.setPointerCapture(e.pointerId);
                      setDragMode("start");
                      setAuditioning(false);
                    }}
                    className="group absolute top-0 bottom-0 z-20 flex w-[12px] -translate-x-1/2 cursor-ew-resize items-center justify-center rounded-[3px]"
                    style={{ left: `${startPct}%` }}
                    title="左右拖拽或按方向键调整裁剪起点（按住 Shift 步进 1 秒）"
                  >
                    <div
                      className="flex h-full w-[5px] items-center justify-center rounded-l-[3px] transition-transform duration-150 group-hover:scale-x-[1.35]"
                      style={{ background: "var(--mac-blue)" }}
                    >
                      <span className="h-5 w-[1.5px] rounded-full bg-white/85" />
                    </div>
                  </div>

                  {/* Right Out Handle */}
                  <div
                    role="slider"
                    tabIndex={0}
                    aria-label="裁剪终点手柄"
                    aria-valuemin={0}
                    aria-valuemax={duration}
                    aria-valuenow={endSec}
                    aria-valuetext={fmtDisplayTime(endSec)}
                    onKeyDown={(e) => {
                      const step = e.shiftKey ? 1 : 0.1;
                      if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
                        e.preventDefault();
                        e.stopPropagation();
                        const next = clampEnd(endSec - step);
                        seekTo(next);
                      } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
                        e.preventDefault();
                        e.stopPropagation();
                        const next = clampEnd(endSec + step);
                        seekTo(next);
                      } else if (e.key === "Home") {
                        e.preventDefault();
                        e.stopPropagation();
                        const next = clampEnd(startSec + MIN_SLICE_GAP);
                        seekTo(next);
                      } else if (e.key === "End") {
                        e.preventDefault();
                        e.stopPropagation();
                        const next = clampEnd(duration > 0 ? duration : endSec);
                        seekTo(next);
                      }
                    }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      timelineRef.current?.setPointerCapture(e.pointerId);
                      setDragMode("end");
                      setAuditioning(false);
                    }}
                    className="group absolute top-0 bottom-0 z-20 flex w-[12px] -translate-x-1/2 cursor-ew-resize items-center justify-center rounded-[3px]"
                    style={{ left: `${endPct}%` }}
                    title="左右拖拽或按方向键调整裁剪终点（按住 Shift 步进 1 秒）"
                  >
                    <div
                      className="flex h-full w-[5px] items-center justify-center rounded-r-[3px] transition-transform duration-150 group-hover:scale-x-[1.35]"
                      style={{ background: "var(--mac-blue)" }}
                    >
                      <span className="h-5 w-[1.5px] rounded-full bg-white/85" />
                    </div>
                  </div>

                  {/* Playhead Cursor Line */}
                  <div
                    className="pointer-events-none absolute top-0 bottom-0 z-30 w-[1.5px]"
                    style={{
                      left: `${playPct}%`,
                      background: isDark ? "#FFFFFF" : "#1D1D1F",
                    }}
                  >
                    <span
                      className="absolute -top-0.5 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full"
                      style={{
                        background: isDark ? "#FFFFFF" : "#1D1D1F",
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Precision Start / Duration / End Fine-Tuning Controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
            {/* Start Block */}
            <div
              className="space-y-1.5 rounded-[8px] p-2.5"
              style={{
                background: "var(--mac-inspector-bg)",
                border: "1px solid var(--mac-divider)",
              }}
            >
              <div className="flex items-center justify-between">
                <label
                  htmlFor={`${idPrefix}-start-time`}
                  className="text-[11px] font-semibold"
                  style={{ color: "var(--mac-ink-2)" }}
                >
                  裁剪起点 (In)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const next = clampStart(
                      mediaRef.current?.currentTime ?? currentTime,
                    );
                    seekTo(next);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium transition-colors hover:bg-[var(--mac-hover)]"
                  style={{ color: "var(--mac-blue)" }}
                >
                  <Flag size={10} aria-hidden="true" />
                  设为当前点 (I)
                </button>
              </div>
              <input
                id={`${idPrefix}-start-time`}
                name="trim-start-time"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={Boolean(startError)}
                aria-describedby={startError ? `${idPrefix}-start-err` : undefined}
                value={startInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setStartInput(val);
                  const parsed = parseTimeToSec(val);
                  if (parsed !== null && parsed >= 0 && parsed < endSec) {
                    setStartSec(parsed);
                    setStartError(null);
                    seekTo(parsed);
                  }
                }}
                onBlur={() => {
                  const parsed = parseTimeToSec(startInput);
                  if (parsed === null || parsed < 0 || parsed >= endSec) {
                    setStartError("请输入有效时间（如 00:00:05.0）且早于终点，已恢复原值");
                  } else {
                    setStartError(null);
                  }
                  setStartInput(formatSecToHms(startSec, true));
                }}
                className="mac-field tabular-nums h-[28px] w-full px-2 text-[12.5px] font-medium"
              />
              {startError && (
                <p
                  id={`${idPrefix}-start-err`}
                  role="alert"
                  aria-live="polite"
                  className="text-[11px] leading-snug"
                  style={{ color: "var(--mac-red)" }}
                >
                  {startError}
                </p>
              )}
              <div className="grid grid-cols-4 gap-1">
                {[-1, -0.1, 0.1, 1].map((delta) => (
                  <button
                    key={delta}
                    type="button"
                    aria-label={`裁剪起点${delta > 0 ? `增加 ${delta}` : `减少 ${Math.abs(delta)}`} 秒`}
                    onClick={() => {
                      const next = clampStart(startSec + delta);
                      seekTo(next);
                    }}
                    className="mac-push-btn tabular-nums h-[22px] cursor-pointer text-[11px]"
                  >
                    {delta > 0 ? `+${delta}s` : `${delta}s`}
                  </button>
                ))}
              </div>
            </div>

            {/* Center Slice Duration Readout */}
            <div className="flex flex-col items-center justify-center px-1 text-center">
              <span
                className="text-[11px]"
                style={{ color: "var(--mac-ink-3)" }}
              >
                保留时长
              </span>
              <span
                className="tabular-nums mt-0.5 text-[15px] font-semibold"
                style={{ color: "var(--mac-blue)" }}
              >
                {fmtDisplayTime(sliceSec)}
              </span>
            </div>

            {/* End Block */}
            <div
              className="space-y-1.5 rounded-[8px] p-2.5"
              style={{
                background: "var(--mac-inspector-bg)",
                border: "1px solid var(--mac-divider)",
              }}
            >
              <div className="flex items-center justify-between">
                <label
                  htmlFor={`${idPrefix}-end-time`}
                  className="text-[11px] font-semibold"
                  style={{ color: "var(--mac-ink-2)" }}
                >
                  裁剪终点 (Out)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const next = clampEnd(
                      mediaRef.current?.currentTime ?? currentTime,
                    );
                    seekTo(next);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium transition-colors hover:bg-[var(--mac-hover)]"
                  style={{ color: "var(--mac-blue)" }}
                >
                  <Scissors size={10} aria-hidden="true" />
                  设为当前点 (O)
                </button>
              </div>
              <input
                id={`${idPrefix}-end-time`}
                name="trim-end-time"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={Boolean(endError)}
                aria-describedby={endError ? `${idPrefix}-end-err` : undefined}
                value={endInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setEndInput(val);
                  const parsed = parseTimeToSec(val);
                  if (
                    parsed !== null &&
                    parsed > startSec &&
                    (duration <= 0 || parsed <= duration)
                  ) {
                    setEndSec(parsed);
                    setEndError(null);
                    seekTo(parsed);
                  }
                }}
                onBlur={() => {
                  const parsed = parseTimeToSec(endInput);
                  if (
                    parsed === null ||
                    parsed <= startSec ||
                    (duration > 0 && parsed > duration)
                  ) {
                    setEndError("请输入有效时间且晚于起点、不超过总时长，已恢复原值");
                  } else {
                    setEndError(null);
                  }
                  setEndInput(formatSecToHms(endSec, true));
                }}
                className="mac-field tabular-nums h-[28px] w-full px-2 text-[12.5px] font-medium"
              />
              {endError && (
                <p
                  id={`${idPrefix}-end-err`}
                  role="alert"
                  aria-live="polite"
                  className="text-[11px] leading-snug"
                  style={{ color: "var(--mac-red)" }}
                >
                  {endError}
                </p>
              )}
              <div className="grid grid-cols-4 gap-1">
                {[-1, -0.1, 0.1, 1].map((delta) => (
                  <button
                    key={delta}
                    type="button"
                    aria-label={`裁剪终点${delta > 0 ? `增加 ${delta}` : `减少 ${Math.abs(delta)}`} 秒`}
                    onClick={() => {
                      const next = clampEnd(endSec + delta);
                      seekTo(next);
                    }}
                    className="mac-push-btn tabular-nums h-[22px] cursor-pointer text-[11px]"
                  >
                    {delta > 0 ? `+${delta}s` : `${delta}s`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div
          className="flex h-[48px] shrink-0 items-center justify-between gap-2 px-4 select-none"
          style={{
            background: "var(--mac-toolbar-bg)",
            borderTop: "1px solid var(--mac-divider)",
          }}
        >
          <button
            type="button"
            onClick={() => {
              setStartSec(0);
              setStartInput("00:00:00");
              setStartError(null);
              setEndError(null);
              if (duration > 0) {
                setEndSec(duration);
                setEndInput(formatSecToHms(duration, true));
              }
              seekTo(0);
            }}
            className="mac-push-btn inline-flex h-[28px] cursor-pointer items-center gap-1.5 px-2.5 text-[12px]"
          >
            <RotateCcw size={12} strokeWidth={1.7} aria-hidden="true" />
            <span>重置全长</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                mediaRef.current?.pause();
                onClose();
              }}
              className="mac-push-btn inline-flex h-[28px] cursor-pointer items-center px-3 text-[12px]"
            >
              取消
            </button>
            <button
              type="button"
              disabled={endSec <= startSec}
              onClick={() => {
                mediaRef.current?.pause();
                onApply(
                  formatSecToHms(startSec, true),
                  formatSecToHms(endSec, true),
                );
                onClose();
              }}
              className="mac-primary-btn inline-flex h-[28px] cursor-pointer items-center gap-1.5 px-3.5 text-[12px] font-medium"
            >
              <Check size={13} strokeWidth={2} aria-hidden="true" />
              <span>应用裁剪区间</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
