import React, { useEffect, useRef, useState } from "react";
import { Pause, Play, Volume2, VolumeX } from "lucide-react";

interface InlineAudioPlayerProps {
  src: string;
  initialDuration?: number;
  autoPlay?: boolean;
}

const RATES = [1, 1.25, 1.5, 2, 0.75];

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const InlineAudioPlayer: React.FC<InlineAudioPlayerProps> = ({
  src,
  initialDuration = 0,
  autoPlay = true,
}) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration);
  const [muted, setMuted] = useState(false);
  const [rateIdx, setRateIdx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPct, setHoverPct] = useState(0);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (autoPlay) {
      audio.play().catch(() => {
        // Autoplay policy fallback — user can click play
      });
    }
    return () => {
      audio.pause();
    };
  }, [src, autoPlay]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play();
    } else {
      audio.pause();
    }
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

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging) {
      e.currentTarget.releasePointerCapture(e.pointerId);
      setDragging(false);
    }
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      className="animate-float-in mx-4 mb-3.5 flex items-center gap-4 rounded-[16px] px-4 py-3"
      style={{
        background: "var(--glass-elevated)",
        border: "1px solid var(--hairline)",
        boxShadow: "0 8px 22px -10px rgba(42, 32, 22, 0.12)",
      }}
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
        onTimeUpdate={(e) => {
          if (!dragging) setCurrentTime(e.currentTarget.currentTime);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />

      {/* Tactile Circular Espresso Play/Pause Button */}
      <button
        type="button"
        onClick={togglePlay}
        className="btn-espresso flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full"
        title={playing ? "暂停" : "播放"}
      >
        {playing ? (
          <Pause size={14} fill="currentColor" strokeWidth={0} />
        ) : (
          <Play size={14} fill="currentColor" strokeWidth={0} className="translate-x-[1px]" />
        )}
      </button>

      {/* Elapsed Time */}
      <span
        className="tabular-nums w-11 shrink-0 text-[11.5px] font-medium"
        style={{ color: "var(--ink-primary)" }}
      >
        {fmtTime(currentTime)}
      </span>

      {/* Custom Scrubbable Track with Hover Time Bubble */}
      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          if (!dragging) setHoverTime(null);
        }}
        className="group/track relative flex h-7 flex-1 cursor-pointer items-center select-none touch-none"
      >
        {hoverTime !== null && (
          <div
            className="pointer-events-none absolute -top-6 -translate-x-1/2 rounded-md px-1.5 py-0.5 text-[10px] font-medium tabular-nums shadow-sm"
            style={{
              left: `${hoverPct}%`,
              background: "var(--ink-primary)",
              color: "var(--cta-text)",
            }}
          >
            {fmtTime(hoverTime)}
          </div>
        )}

        <div
          className="relative h-[5px] w-full overflow-hidden rounded-full transition-all duration-150 group-hover/track:h-[6px]"
          style={{ background: "var(--glass-well)" }}
        >
          <div
            className="h-full rounded-full"
            style={{
              width: `${progressPct}%`,
              background: "var(--ink-primary)",
            }}
          />
        </div>

        <div
          className={`pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform duration-150 ${
            dragging
              ? "scale-115 opacity-100"
              : "scale-75 opacity-0 group-hover/track:scale-100 group-hover/track:opacity-100"
          }`}
          style={{
            left: `${progressPct}%`,
            background: "var(--ink-primary)",
            boxShadow: "0 2px 8px rgba(0, 0, 0, 0.25)",
          }}
        />
      </div>

      {/* Total Duration */}
      <span
        className="tabular-nums w-11 shrink-0 text-right text-[11.5px]"
        style={{ color: "var(--ink-muted)" }}
      >
        {fmtTime(duration)}
      </span>

      {/* Speed & Mute Controls */}
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={cycleRate}
          className="tabular-nums cursor-pointer rounded-full px-2 py-1 text-[11px] font-medium transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
          style={{ color: "var(--ink-secondary)" }}
          title="切换播放倍速"
        >
          {RATES[rateIdx]}×
        </button>

        <button
          type="button"
          onClick={toggleMute}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
          style={{ color: "var(--ink-secondary)" }}
          title={muted ? "取消静音" : "静音"}
        >
          {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>
      </div>
    </div>
  );
};
