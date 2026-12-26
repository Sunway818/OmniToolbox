import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getScrollBehavior } from "../../utils/modalA11y";

export interface SegmentOption<T extends string> {
  id: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  size?: "md" | "lg";
  className?: string;
}

/**
 * macOS-grade pill segmented control with measured sliding thumb,
 * auto-centering active tab, and clean edge scroll buttons when narrow.
 * Avoids backdrop-filter on overflow-x scroll containers to prevent Chromium
 * compositing shadow flashes when clicking tabs.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "md",
  className = "",
}: SegmentedControlProps<T>) {
  const trackRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [thumb, setThumb] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });
  const [overflow, setOverflow] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });

  const pad = 4;

  const checkOverflow = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const maxScroll = track.scrollWidth - track.clientWidth;
    if (maxScroll <= 3) {
      setOverflow((prev) => (prev.left || prev.right ? { left: false, right: false } : prev));
      return;
    }
    const nextLeft = track.scrollLeft > 4;
    const nextRight = track.scrollLeft < maxScroll - 4;
    setOverflow((prev) =>
      prev.left === nextLeft && prev.right === nextRight
        ? prev
        : { left: nextLeft, right: nextRight },
    );
  }, []);

  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const activeBtn = value ? btnRefs.current[value] : null;
    if (!activeBtn) {
      setThumb((prev) => (prev.ready ? { ...prev, ready: false } : prev));
      checkOverflow();
      return;
    }
    setThumb({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: true,
    });
    checkOverflow();
  }, [value, checkOverflow]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options]);

  // Keep active tab visible inside horizontally scrollable tracks on narrow/split screens
  useEffect(() => {
    const activeBtn = value ? btnRefs.current[value] : null;
    const track = trackRef.current;
    if (!activeBtn || !track) return;
    if (track.scrollWidth > track.clientWidth + 3) {
      activeBtn.scrollIntoView({
        inline: "nearest",
        block: "nearest",
        behavior: getScrollBehavior(),
      });
    }
  }, [value]);

  useEffect(() => {
    const track = trackRef.current;
    let rafId = 0;
    const scheduleMeasure = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => measure());
    };
    window.addEventListener("resize", scheduleMeasure);
    const fontsReady =
      typeof document !== "undefined" && "fonts" in document
        ? document.fonts.ready.then(() => scheduleMeasure())
        : null;
    void fontsReady;
    if (!track || typeof ResizeObserver === "undefined") {
      return () => {
        window.removeEventListener("resize", scheduleMeasure);
        if (rafId) window.cancelAnimationFrame(rafId);
      };
    }
    const observer = new ResizeObserver(() => scheduleMeasure());
    observer.observe(track);
    Object.values(btnRefs.current).forEach((btn) => {
      if (btn) observer.observe(btn);
    });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [measure, options]);

  const nudgeScroll = (dir: -1 | 1) => {
    const track = trackRef.current;
    if (!track) return;
    const step = Math.max(180, Math.round(track.clientWidth * 0.65));
    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const nextLeft = Math.max(0, Math.min(maxScroll, track.scrollLeft + dir * step));
    track.scrollLeft = nextLeft;
    checkOverflow();
  };

  return (
    <div className={`inline-flex max-w-full min-w-0 items-center gap-1 ${className}`}>
      {overflow.left && (
        <button
          type="button"
          onClick={() => nudgeScroll(-1)}
          aria-label="向左滚动标签"
          className="btn-ghost-glass flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full"
          style={{ color: "var(--ink-primary)" }}
        >
          <ChevronLeft size={14} aria-hidden="true" />
        </button>
      )}

      <div
        ref={trackRef}
        role="tablist"
        onScroll={checkOverflow}
        onKeyDown={(e) => {
          if (options.length <= 1) return;
          const currIdx = Math.max(
            0,
            options.findIndex((o) => o.id === value),
          );
          let nextIdx: number | null = null;
          if (e.key === "ArrowRight") nextIdx = (currIdx + 1) % options.length;
          else if (e.key === "ArrowLeft") nextIdx = (currIdx - 1 + options.length) % options.length;
          else if (e.key === "Home") nextIdx = 0;
          else if (e.key === "End") nextIdx = options.length - 1;
          if (nextIdx !== null) {
            e.preventDefault();
            const nextOpt = options[nextIdx];
            onChange(nextOpt.id);
            btnRefs.current[nextOpt.id]?.focus();
          }
        }}
        className="no-scrollbar relative isolate flex min-w-0 flex-1 items-center overflow-x-auto overflow-y-hidden rounded-full p-1"
        style={{
          background: "var(--glass-well)",
          border: "1px solid var(--hairline)",
          boxShadow: "inset 0 1px 1.5px rgba(62, 48, 34, 0.04)",
          overscrollBehaviorX: "contain",
        }}
      >
        {thumb.ready && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-1 bottom-1 left-1 rounded-full"
            style={{
              transform: `translate3d(${thumb.left - pad}px, 0, 0)`,
              width: `${thumb.width}px`,
              background: "var(--glass-elevated)",
              border: "1px solid var(--hairline)",
              boxShadow:
                "0 1px 4px rgba(52, 40, 26, 0.08), 0 1px 1.5px rgba(52, 40, 26, 0.04)",
              transition:
                "transform 200ms var(--ease-drawer), width 200ms var(--ease-drawer)",
            }}
          />
        )}

        {options.map((opt, idx) => {
          const active = opt.id === value;
          const isFocusable = active || (value === null && idx === 0);
          return (
            <button
              key={opt.id}
              ref={(el) => {
                btnRefs.current[opt.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={isFocusable ? 0 : -1}
              onClick={() => onChange(opt.id)}
              className={`relative z-10 inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full font-medium transition-[color,background-color,transform] duration-150 select-none sm:gap-1.5 ${
                active ? "" : "hover:bg-black/[0.035] hover:text-[var(--ink-primary)] active:scale-[0.97] dark:hover:bg-white/[0.05]"
              } ${
                size === "lg"
                  ? "px-2 py-1 text-[12px] min-[430px]:px-2.5 sm:gap-2 sm:px-4 sm:py-1.5 sm:text-[13px]"
                  : "px-2.5 py-1.5 text-[12px] sm:px-3.5 sm:text-[12.5px]"
              }`}
              style={{
                color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
                textShadow: active ? "0 0 0.01px currentColor" : "none",
              }}
            >
              {opt.icon && (
                <span
                  aria-hidden="true"
                  className={`${size === "lg" ? "hidden min-[440px]:inline-flex" : "inline-flex"} transition-opacity duration-180`}
                  style={{
                    opacity: active ? 1 : 0.72,
                  }}
                >
                  {opt.icon}
                </span>
              )}
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>

      {overflow.right && (
        <button
          type="button"
          onClick={() => nudgeScroll(1)}
          aria-label="向右滚动标签"
          className="btn-ghost-glass flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full"
          style={{ color: "var(--ink-primary)" }}
        >
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
