import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
}

interface SegmentedControlProps<T extends string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: "md" | "lg";
  className?: string;
}

/** macOS-grade pill segmented control with measured physical spring-sliding thumb. */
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

  const pad = size === "lg" ? 4 : 4;

  const measure = useCallback(() => {
    const track = trackRef.current;
    const activeBtn = btnRefs.current[value];
    if (!track || !activeBtn) return;
    setThumb({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: true,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(track);
    return () => observer.disconnect();
  }, [measure]);

  return (
    <div
      ref={trackRef}
      role="tablist"
      className={`no-scrollbar relative inline-flex max-w-full items-center overflow-x-auto rounded-full p-1 ${className}`}
      style={{
        background: "var(--glass-well)",
        backdropFilter: "blur(20px)",
        WebkitBackdropFilter: "blur(20px)",
        border: "1px solid var(--hairline)",
        boxShadow: "inset 0 1px 2px rgba(62, 48, 34, 0.055)",
      }}
    >
      {thumb.ready && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1 bottom-1 left-1 rounded-full"
          style={{
            transform: `translateX(${thumb.left - pad}px)`,
            width: `${thumb.width}px`,
            background: "var(--glass-elevated)",
            border: "1px solid var(--hairline)",
            boxShadow:
              "0 3px 12px -2px rgba(52, 40, 26, 0.11), 0 1px 2px rgba(52, 40, 26, 0.04)",
            transition:
              "transform 420ms var(--spring-snappy), width 420ms var(--spring-snappy)",
          }}
        />
      )}

      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            ref={(el) => {
              btnRefs.current[opt.id] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={`relative z-10 inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full transition-colors duration-200 select-none active:scale-[0.97] ${
              size === "lg"
                ? "px-4 py-1.5 text-[13px] sm:px-5 sm:py-2 sm:text-[13.5px]"
                : "px-3.5 py-1.5 text-[12.5px] sm:px-4 sm:text-[13px]"
            }`}
            style={{
              color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
              fontWeight: active ? 600 : 500,
            }}
          >
            {opt.icon && (
              <span
                className="transition-transform duration-300"
                style={{
                  transform: active ? "scale(1.05)" : "scale(1)",
                  opacity: active ? 1 : 0.68,
                  transitionTimingFunction: "var(--spring-snappy)",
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
  );
}
