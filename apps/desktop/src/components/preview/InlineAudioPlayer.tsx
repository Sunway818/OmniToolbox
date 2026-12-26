import React, { useEffect, useRef, useState } from "react";
import { Flag, Pause, Play, Scissors, Volume2, VolumeX } from "lucide-react";

export interface AudioTrimControl {
  startTime: string;
  endTime: string;
  onSetStart: (hms: string) => void;
  onSetEnd: (hms: string) => void;
}

interface InlineAudioPlayerProps {
  src: string;
  initialDuration?: number;
  autoPlay?: boolean;
  trimControl?: AudioTrimControl;
  compact?: boolean;
}

const RATES = [1, 1.25, 1.5, 2, 0.75];
const WAVEFORM_BAR_COUNT = 52;
const WAVEFORM_CACHE = new Map<string, number[]>();

async function decodeMiniWaveform(url: string, signal: AbortSignal): Promise<number[] | null> {
  if (WAVEFORM_CACHE.has(url)) return WAVEFORM_CACHE.get(url)!;
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    const res = await fetch(url, { credentials: "include", signal });
    if (!res.ok) return null;
    const lenHeader = Number(res.headers.get("content-length") || 0);
    if (lenHeader > 35 * 1024 * 1024) return null;
    const buf = await res.arrayBuffer();
    if (signal.aborted || buf.byteLength === 0 || buf.byteLength > 35 * 1024 * 1024) return null;
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(buf.slice(0));
      const ch = decoded.getChannelData(0);
      const step = Math.max(1, Math.floor(ch.length / WAVEFORM_BAR_COUNT));
      const peaks: number[] = [];
      let maxVal = 0.01;
      for (let i = 0; i < WAVEFORM_BAR_COUNT; i += 1) {
        const start = i * step;
        const end = Math.min(ch.length, start + step);
        let peak = 0;
        const stride = Math.max(1, Math.floor((end - start) / 64));
        for (let j = start; j < end; j += stride) {
          const v = Math.abs(ch[j]);
          if (v > peak) peak = v;
        }
        if (peak > maxVal) maxVal = peak;
        peaks.push(peak);
      }
      const norm = peaks.map((p) => Math.max(0.14, Math.min(1, p / maxVal)));
      WAVEFORM_CACHE.set(url, norm);
      return norm;
    } finally {
      void ctx.close().catch(() => {});
    }
  } catch {
    return null;
  }
}

export function formatSecToHms(sec: number, precise = false): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00:00";
  const milliseconds = precise ? Math.round(sec * 1000) : Math.floor(sec) * 1000;
  const rounded = Math.floor(milliseconds / 1000);
  const h = Math.floor(rounded / 3600);
  const m = Math.floor((rounded % 3600) / 60);
  const s = rounded % 60;
  const fraction = milliseconds % 1000;
  const suffix = fraction ? `.${String(fraction).padStart(3, "0")}` : "";
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${suffix}`;
}

export function parseTimeToSec(str: string): number | null {
  const trimmed = str.trim();
  if (!trimmed) return null;
  const fields = trimmed.split(":");
  if (
    fields.length > 3 ||
    !/^[0-9]{1,9}(?:\.[0-9]{1,6})?$/.test(fields[fields.length - 1]) ||
    fields.slice(0, -1).some((field) => !/^[0-9]{1,9}$/.test(field))
  ) return null;
  const parts = fields.map(Number);
  if (parts.slice(1).some((n) => n >= 60)) return null;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function fmtShort(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const InlineAudioPlayer: React.FC<InlineAudioPlayerProps> = ({
  src,
  initialDuration = 0,
  autoPlay = true,
  trimControl,
  compact = false,
}) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const [playing, setPlaying] = useState(false);
  const [auditioningSlice, setAuditioningSlice] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration);
  const [muted, setMuted] = useState(false);
  const [rateIdx, setRateIdx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPct, setHoverPct] = useState(0);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [waveBars, setWaveBars] = useState<number[] | null>(() => WAVEFORM_CACHE.get(src) ?? null);

  useEffect(() => {
    if (compact) return;
    const ac = new AbortController();
    setWaveBars(WAVEFORM_CACHE.get(src) ?? null);
    void decodeMiniWaveform(src, ac.signal).then((bars) => {
      if (!ac.signal.aborted && bars) setWaveBars(bars);
    });
    return () => ac.abort();
  }, [src, compact]);

  useEffect(() => {
    setAudioError(null);
    const audio = audioRef.current;
    if (!audio) return;
    if (autoPlay) {
      audio.play().catch(() => {
        // Ignore browser autoplay block
      });
    }
    return () => {
      audio.pause();
    };
  }, [src, autoPlay]);

  const trimStartSec = trimControl
    ? Math.max(0, parseTimeToSec(trimControl.startTime) ?? 0)
    : 0;
  const rawTrimEnd = trimControl ? parseTimeToSec(trimControl.endTime) : null;
  const trimEndSec =
    rawTrimEnd !== null && duration > 0
      ? Math.min(duration, rawTrimEnd)
      : rawTrimEnd ?? duration;
  const hasValidTrimRange =
    Boolean(trimControl) && duration > 0 && trimEndSec > trimStartSec;

  const trimLeftPct = hasValidTrimRange ? (trimStartSec / duration) * 100 : 0;
  const trimWidthPct = hasValidTrimRange
    ? Math.max(0.5, ((trimEndSec - trimStartSec) / duration) * 100)
    : 0;
  const trimSpanSec = hasValidTrimRange ? Math.round((trimEndSec - trimStartSec) * 1000) / 1000 : 0;

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    setAuditioningSlice(false);
    if (audio.paused) {
      void audio.play();
    } else {
      audio.pause();
    }
  };

  const handleSetStart = () => {
    if (!trimControl) return;
    const t = audioRef.current?.currentTime ?? currentTime;
    if (duration > 0 && t >= duration) return;
    trimControl.onSetStart(formatSecToHms(t, true));
    if (rawTrimEnd !== null && t >= rawTrimEnd) {
      const fallbackEnd = duration > 0 ? Math.min(duration, t + 5) : t + 5;
      trimControl.onSetEnd(formatSecToHms(fallbackEnd, true));
    }
  };

  const handleSetEnd = () => {
    if (!trimControl) return;
    const t = audioRef.current?.currentTime ?? currentTime;
    if (t <= 0) return;
    trimControl.onSetEnd(formatSecToHms(t, true));
    if (t <= trimStartSec) {
      trimControl.onSetStart(formatSecToHms(Math.max(0, t - 5), true));
    }
  };

  const handleAuditionSlice = () => {
    const audio = audioRef.current;
    if (!audio || !trimControl) return;
    if (auditioningSlice && !audio.paused) {
      audio.pause();
      setAuditioningSlice(false);
      return;
    }
    audio.currentTime = trimStartSec;
    setCurrentTime(trimStartSec);
    setAuditioningSlice(true);
    void audio.play();
  };

  const toggleMute = () => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = !audio.muted;
    setMuted(audio.muted);
  };

  const cycleRate = () => {
    const next = (rateIdx + 1) % RATES.length;
    setRateIdx(next);
    if (audioRef.current) {
      audioRef.current.playbackRate = RATES[next];
    }
  };

  const seekByClientX = (clientX: number) => {
    const track = trackRef.current;
    const audio = audioRef.current;
    if (!track || !audio || !duration) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const nextTime = ratio * duration;
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    setAuditioningSlice(false);
    seekByClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const track = trackRef.current;
    if (track && duration > 0) {
      const rect = track.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      setHoverPct(ratio * 100);
      setHoverTime(ratio * duration);
    }
    if (dragging) {
      seekByClientX(e.clientX);
    }
  };

  const seekByTime = (targetSec: number) => {
    const audio = audioRef.current;
    if (!audio || duration <= 0) return;
    const clamped = Math.max(0, Math.min(duration, targetSec));
    audio.currentTime = clamped;
    setCurrentTime(clamped);
    setAuditioningSlice(false);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setDragging(false);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
  };

  const handleTrackKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 15 : 5;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      seekByTime(currentTime - step);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      seekByTime(currentTime + step);
    } else if (e.key === "Home") {
      e.preventDefault();
      seekByTime(0);
    } else if (e.key === "End") {
      e.preventDefault();
      seekByTime(duration);
    }
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      className={
        compact
          ? "space-y-2 rounded-[8px] px-2.5 py-2"
          : "animate-float-in mx-3 mb-3.5 space-y-3 rounded-[16px] px-4 py-3 sm:mx-4"
      }
      style={
        compact
          ? {
              background: "var(--mac-surface)",
              border: "1px solid var(--mac-border)",
            }
          : {
              background: "var(--glass-elevated)",
              border: "1px solid var(--hairline)",
              boxShadow: "0 8px 22px -10px rgba(42, 32, 22, 0.12)",
            }
      }
      onClick={(e) => e.stopPropagation()}
    >
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onCanPlay={() => setAudioError(null)}
        onError={() => {
          setPlaying(false);
          setAuditioningSlice(false);
          setAudioError("音频加载或解码失败，请确认文件完整且本地引擎运行正常");
        }}
        onTimeUpdate={(e) => {
          const now = e.currentTarget.currentTime;
          if (!dragging) setCurrentTime(now);
          if (auditioningSlice && hasValidTrimRange && now >= trimEndSec) {
            e.currentTarget.pause();
            e.currentTarget.currentTime = trimEndSec;
            setCurrentTime(trimEndSec);
            setAuditioningSlice(false);
          }
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          setPlaying(false);
          setAuditioningSlice(false);
        }}
        onEnded={() => {
          setPlaying(false);
          setAuditioningSlice(false);
        }}
      />

      {audioError && (
        <div
          role="alert"
          aria-live="polite"
          className="rounded-lg border border-rose-500/20 bg-rose-500/8 px-2.5 py-1.5 text-[11.5px] text-rose-700 dark:text-rose-300"
        >
          {audioError}
        </div>
      )}

      {/* Row 1: Main Playback & Scrubbable Track */}
      <div className={`flex items-center ${compact ? "gap-2" : "gap-3.5"}`}>
        <button
          type="button"
          onClick={togglePlay}
          className={
            compact
              ? "mac-primary-btn flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center !rounded-full"
              : "btn-espresso flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full"
          }
          title={playing ? "暂停" : "播放"}
          aria-label={playing ? "暂停音频" : "播放音频"}
        >
          {playing ? (
            <Pause size={compact ? 11 : 14} fill="currentColor" strokeWidth={0} aria-hidden="true" />
          ) : (
            <Play
              size={compact ? 11 : 14}
              fill="currentColor"
              strokeWidth={0}
              aria-hidden="true"
              className="translate-x-[1px]"
            />
          )}
        </button>

        <span
          className={`tabular-nums shrink-0 font-medium ${
            compact ? "w-8 text-[11px]" : "w-11 text-[11.5px]"
          }`}
          style={{ color: compact ? "var(--mac-ink-1)" : "var(--ink-primary)" }}
        >
          {fmtShort(currentTime)}
        </span>

        {/* Custom Scrubbable Track + Optional Highlighted Trim Region */}
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label="音频播放进度"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(currentTime)}
          aria-valuetext={`${fmtShort(currentTime)} / ${fmtShort(duration)}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onKeyDown={handleTrackKeyDown}
          onPointerLeave={() => {
            if (!dragging) setHoverTime(null);
          }}
          className="group/track relative flex h-7 flex-1 cursor-pointer items-center rounded-full select-none touch-none"
        >
          {hoverTime !== null && (
            <div
              className="pointer-events-none absolute -top-6 -translate-x-1/2 rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums shadow-sm"
              style={{
                left: `${hoverPct}%`,
                background: "var(--ink-primary)",
                color: "var(--cta-text)",
              }}
            >
              {fmtShort(hoverTime)}
            </div>
          )}

          {/* Base Rail or Decoded Mini Waveform */}
          {waveBars && !compact ? (
            <div className="relative flex h-7 w-full items-center gap-[2px] overflow-hidden rounded-md px-0.5">
              {hasValidTrimRange && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 bottom-0 rounded-sm"
                  style={{
                    left: `${trimLeftPct}%`,
                    width: `${trimWidthPct}%`,
                    background: "var(--zone-accent)",
                    opacity: 0.16,
                  }}
                />
              )}
              {waveBars.map((amp, idx) => {
                const barPct = ((idx + 0.5) / waveBars.length) * 100;
                const played = barPct <= progressPct;
                return (
                  <span
                    key={idx}
                    aria-hidden="true"
                    className="relative z-10 flex-1 rounded-full transition-colors duration-75"
                    style={{
                      height: `${Math.max(18, Math.round(amp * 100))}%`,
                      background: played
                        ? trimControl
                          ? "var(--zone-accent)"
                          : "var(--ink-primary)"
                        : "var(--hairline-strong)",
                      opacity: played ? 0.92 : 0.72,
                    }}
                  />
                );
              })}
            </div>
          ) : (
            <div
              className="relative h-[6px] w-full overflow-hidden rounded-full transition-transform duration-150 group-hover/track:scale-y-[1.18]"
              style={{ background: "var(--glass-well)" }}
            >
              {/* Pine-Sage Highlighted Trim Slice */}
              {hasValidTrimRange && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 bottom-0"
                  style={{
                    left: `${trimLeftPct}%`,
                    width: `${trimWidthPct}%`,
                    background: "var(--zone-accent)",
                    opacity: 0.32,
                  }}
                />
              )}

              {/* Played Progress */}
              <div
                className="relative z-10 h-full rounded-full"
                style={{
                  width: `${progressPct}%`,
                  background: trimControl ? "var(--zone-accent)" : "var(--ink-primary)",
                  opacity: trimControl ? 0.85 : 1,
                }}
              />
            </div>
          )}

          {/* Trim Start / End Vertical Marker Ticks */}
          {hasValidTrimRange && (
            <>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 h-3.5 w-[2.5px] -translate-x-1/2 -translate-y-1/2 rounded-full"
                style={{ left: `${trimLeftPct}%`, background: "var(--zone-accent)" }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 h-3.5 w-[2.5px] -translate-x-1/2 -translate-y-1/2 rounded-full"
                style={{
                  left: `${Math.min(100, trimLeftPct + trimWidthPct)}%`,
                  background: "var(--zone-accent)",
                }}
              />
            </>
          )}

          {/* Playhead Thumb */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute top-1/2 z-20 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform duration-150 ${
              dragging
                ? "scale-115 opacity-100"
                : "scale-85 opacity-90 group-hover/track:scale-105 group-hover/track:opacity-100"
            }`}
            style={{
              left: `${progressPct}%`,
              background: "var(--ink-primary)",
              boxShadow: "0 2px 8px rgba(0, 0, 0, 0.25)",
            }}
          />
        </div>

        <span
          className={`tabular-nums shrink-0 text-right ${
            compact ? "w-8 text-[11px]" : "w-11 text-[11.5px]"
          }`}
          style={{ color: compact ? "var(--mac-ink-3)" : "var(--ink-muted)" }}
        >
          {fmtShort(duration)}
        </span>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={cycleRate}
            className={`tabular-nums cursor-pointer rounded-full font-medium transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08] ${
              compact ? "px-1 py-0.5 text-[11px]" : "px-2 py-1 text-[11px]"
            }`}
            style={{ color: compact ? "var(--mac-ink-2)" : "var(--ink-secondary)" }}
            title="切换播放倍速"
            aria-label={`播放倍速：当前 ${RATES[rateIdx]} 倍，点击切换`}
          >
            {RATES[rateIdx]}×
          </button>

          <button
            type="button"
            onClick={toggleMute}
            className={`flex cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08] ${
              compact ? "h-6 w-6" : "h-7 w-7"
            }`}
            style={{ color: compact ? "var(--mac-ink-2)" : "var(--ink-secondary)" }}
            title={muted ? "取消静音" : "静音"}
            aria-label={muted ? "取消静音" : "静音"}
          >
            {muted ? (
              <VolumeX size={compact ? 12.5 : 14} aria-hidden="true" />
            ) : (
              <Volume2 size={compact ? 12.5 : 14} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Row 2: Trim Start / End Markers & Clip Audition (Only in Audio Trim Mode) */}
      {trimControl && (
        <div
          className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5"
          style={{ borderTop: "1px solid var(--hairline)" }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSetStart}
              className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium"
              title="将当前播放位置设为裁剪起点"
            >
              <Flag size={11.5} aria-hidden="true" style={{ color: "var(--zone-accent)" }} />
              设为起点
            </button>

            <button
              type="button"
              onClick={handleSetEnd}
              className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium"
              title="将当前播放位置设为裁剪终点"
            >
              <Scissors size={11.5} aria-hidden="true" style={{ color: "var(--zone-accent)" }} />
              设为终点
            </button>

            {hasValidTrimRange && (
              <span
                className="tabular-nums rounded-full px-2.5 py-1 text-[11px] font-medium"
                style={{
                  background: "var(--zone-accent-soft)",
                  color: "var(--zone-accent)",
                }}
              >
                {fmtShort(trimStartSec)} — {fmtShort(trimEndSec)} · {trimSpanSec}s
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={!hasValidTrimRange}
            onClick={handleAuditionSlice}
            className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium disabled:opacity-40"
            style={{
              color: auditioningSlice ? "var(--zone-accent)" : "var(--ink-primary)",
              borderColor: auditioningSlice ? "var(--zone-accent-border)" : undefined,
            }}
          >
            {auditioningSlice ? (
              <>
                <Pause size={11} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                停止试听
              </>
            ) : (
              <>
                <Play size={11} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                试听裁剪段
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
};
