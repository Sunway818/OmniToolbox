import React, { useRef } from "react";

interface GlassStageProps {
  children: React.ReactNode;
  className?: string;
}

/** Expansive frosted alabaster glass container with subtle cursor-tracking daylight sheen. */
export const GlassStage: React.FC<GlassStageProps> = ({ children, className = "" }) => {
  const ref = useRef<HTMLDivElement>(null);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - rect.left}px`);
    el.style.setProperty("--my", `${e.clientY - rect.top}px`);
  };

  return (
    <div
      ref={ref}
      onMouseMove={handleMouseMove}
      className={`glass-stage overflow-hidden rounded-[32px] ${className}`}
    >
      <div className="glass-sheen" aria-hidden="true" />
      <div className="relative z-10">{children}</div>
    </div>
  );
};
