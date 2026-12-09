import React, { useEffect, useRef, useState } from "react";
import { useAppStore } from "../stores/useAppStore";

interface MiniWaveformBarProps {
  src: string;
  sizeBytes?: number;
}

const MAX_DECODE_BYTES = 30 * 1024 * 1024;
const BARS = 64;

/**
 * Lightweight, real Web Audio API waveform bar preview for Inspector audio outputs.
 * Gracefully hides if the file exceeds 30 MB or cannot be decoded by AudioContext.
 */
export const MiniWaveformBar: React.FC<MiniWaveformBarProps> = ({
  src,
  sizeBytes = 0,
}) => {
  const isDark = useAppStore((s) => s.darkMode);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[] | null>(null);

  useEffect(() => {
    if (!src || sizeBytes > MAX_DECODE_BYTES) {
      setPeaks(null);
      return;
    }
    const controller = new AbortController();
    let ctx: AudioContext | null = null;

    (async () => {
      try {
        const res = await fetch(src, { signal: controller.signal });
        if (!res.ok) return;
        const buf = await res.arrayBuffer();
        if (controller.signal.aborted) return;
        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (!Ctor) return;
        ctx = new Ctor();
        const decoded = await ctx.decodeAudioData(buf);
        if (controller.signal.aborted) return;
        const ch = decoded.getChannelData(0);
        const block = Math.max(1, Math.floor(ch.length / BARS));
        const raw: number[] = [];
        let maxP = 0.001;
        for (let i = 0; i < BARS; i++) {
          const offset = i * block;
          const step = Math.max(1, Math.floor(block / 32));
          let peak = 0;
          for (let j = 0; j < block && offset + j < ch.length; j += step) {
            const v = Math.abs(ch[offset + j]);
            if (v > peak) peak = v;
          }
          raw.push(peak);
          if (peak > maxP) maxP = peak;
        }
        setPeaks(raw.map((v) => Math.max(0.1, Math.min(1, v / maxP))));
      } catch {
        if (!controller.signal.aborted) setPeaks(null);
      } finally {
        if (ctx) void ctx.close().catch(() => {});
      }
    })();

    return () => {
      controller.abort();
      if (ctx) void ctx.close().catch(() => {});
    };
  }, [src, sizeBytes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const c = canvas.getContext("2d");
    if (!c) return;
    c.scale(dpr, dpr);
    c.clearRect(0, 0, w, h);

    const gap = w / peaks.length;
    const bw = Math.max(1.5, Math.min(2.6, gap * 0.6));
    c.fillStyle = isDark
      ? "rgba(10, 132, 255, 0.72)"
      : "rgba(0, 122, 255, 0.65)";

    for (let i = 0; i < peaks.length; i++) {
      const bh = Math.max(3, peaks[i] * (h - 4));
      const x = i * gap + (gap - bw) / 2;
      const y = (h - bh) / 2;
      c.beginPath();
      c.roundRect(x, y, bw, bh, 1);
      c.fill();
    }
  }, [peaks, isDark]);

  if (!peaks) return null;

  return (
    <div
      className="h-[30px] w-full overflow-hidden rounded-[6px] px-1.5 py-0.5"
      style={{
        background: "var(--mac-surface-subtle)",
        border: "1px solid var(--mac-divider)",
      }}
      title="真实音频波形预览"
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
};
