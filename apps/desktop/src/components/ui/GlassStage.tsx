import React, { useEffect, useRef } from "react";

interface GlassStageProps {
  children: React.ReactNode;
  className?: string;
}

/** Expansive frosted alabaster glass container with rAF-throttled daylight sheen (zero layout thrash). */
export const GlassStage: React.FC<GlassStageProps> = ({ children, className = "" }) => {
  const ref = useRef<HTMLDivElement>(null);
  const sheenRef = useRef<HTMLDivElement>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const invalidate = () => {
      rectRef.current = null;
    };
    window.addEventListener("resize", invalidate, { passive: true });
    window.addEventListener("scroll", invalidate, { passive: true, capture: true });
    return () => {
      window.removeEventListener("resize", invalidate);
      window.removeEventListener("scroll", invalidate, true);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const handleMouseEnter = () => {
    const el = ref.current;
    if (el) {
      rectRef.current = el.getBoundingClientRect();
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || !sheenRef.current) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const rect = rectRef.current ?? el.getBoundingClientRect();
    rectRef.current = rect;
    pendingRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const pt = pendingRef.current;
      if (!pt || !sheenRef.current) return;
      // Direct GPU transform on leaf sheen node avoids parent CSS variable style recalc across children
      sheenRef.current.style.transform = `translate3d(${pt.x - 160}px, ${pt.y - 160}px, 0)`;
    });
  };

  return (
    <div
      ref={ref}
      onMouseEnter={handleMouseEnter}
      onMouseMove={handleMouseMove}
      className={`glass-stage overflow-hidden rounded-[28px] ${className}`}
    >
      <div ref={sheenRef} className="glass-sheen" aria-hidden="true" />
      <div className="relative z-10">{children}</div>
    </div>
  );
};
