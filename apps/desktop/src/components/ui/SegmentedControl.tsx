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

  const pad = size === "lg" ? 5 : 4;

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
      className={`relative inline-flex max-w-full items-center overflow-x-auto rounded-full ${
        size === "lg" ? "p-[5px]" : "p-1"
      } ${className}`}
      style={{
        background: "var(--glass-well)",
        backdropFilter: "blur(20px)",
        WebkitBackdropFilter: "blur(20px)",
        border: "1px solid var(--hairline)",
        boxShadow: "inset 0 1px 2px rgba(52, 40, 26, 0.06)",
      }}
    >
      {thumb.ready && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-full"
          style={{
            top: `${pad}px`,
            bottom: `${pad}px`,
            left: `${pad}px`,
            transform: `translateX(${thumb.left - pad}px)`,
            width: `${thumb.width}px`,
            background: "var(--glass-elevated)",
            boxShadow:
              "0 4px 14px -2px rgba(42, 32, 22, 0.11), 0 1px 2px rgba(42, 32, 22, 0.05), inset 0 1px 0 rgba(255,255,255,0.88)",
            transition:
              "transform 460ms var(--spring-snappy), width 460ms var(--spring-snappy)",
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
            className={`relative z-10 inline-flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-full transition-all duration-200 select-none active:scale-[0.96] ${
              size === "lg"
                ? "px-5 py-2 text-[13.5px]"
                : "px-4 py-1.5 text-[13px]"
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
                  transform: active ? "scale(1.06)" : "scale(1)",
                  opacity: active ? 1 : 0.72,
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
