import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption {
  value: string | number;
  label: string;
}

interface MacSelectProps {
  label?: string;
  value: string | number;
  onChange: (value: string) => void;
  options: SelectOption[];
  className?: string;
  variant?: "pill" | "field";
  disabled?: boolean;
}

/**
 * Custom frosted-glass Popover select replacing browser-native <select>
 * so Light & Dark modes stay crisp on Windows/macOS with zero stark white OS popups.
 */
export const MacSelect: React.FC<MacSelectProps> = ({
  label,
  value,
  onChange,
  options,
  className = "",
  variant = "pill",
  disabled = false,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    minWidth: number;
    maxHeight: number;
    openUp: boolean;
  }>({ top: 0, left: 0, minWidth: 160, maxHeight: 260, openUp: false });

  const selectedIndex = options.findIndex((o) => String(o.value) === String(value));
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : options[0];

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const estimatedH = Math.min(280, options.length * 34 + 14);
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    // Prefer opening downward whenever reasonable room (>=108px) exists, avoiding upward popups over players/content
    const openUp = spaceBelow < Math.min(108, estimatedH) && spaceAbove > spaceBelow + 40;
    const maxHeight = Math.max(100, Math.min(280, openUp ? spaceAbove - 6 : spaceBelow - 6));
    const minWidth = Math.max(rect.width, variant === "field" ? rect.width : 156);
    const left = Math.max(10, Math.min(rect.left, viewportW - minWidth - 10));
    const top = openUp ? rect.top - 6 : rect.bottom + 6;
    setPos({ top, left, minWidth, maxHeight, openUp });
  }, [options.length, variant]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    setHighlightIdx(selectedIndex >= 0 ? selectedIndex : 0);

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlightIdx((i) => (i + 1) % Math.max(1, options.length));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlightIdx((i) => (i - 1 + options.length) % Math.max(1, options.length));
      } else if (e.key === "Home") {
        e.preventDefault();
        setHighlightIdx(0);
      } else if (e.key === "End") {
        e.preventDefault();
        setHighlightIdx(Math.max(0, options.length - 1));
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setHighlightIdx((curr) => {
          const picked = options[curr];
          if (picked) {
            onChange(String(picked.value));
            setOpen(false);
            triggerRef.current?.focus();
          }
          return curr;
        });
      }
    };
    const onResizeOrScroll = () => updatePosition();

    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
    };
  }, [open, options, onChange, selectedIndex, updatePosition]);

  const handleSelect = (opt: SelectOption) => {
    onChange(String(opt.value));
    setOpen(false);
    triggerRef.current?.focus();
  };

  const isField = variant === "field";

  return (
    <div
      className={
        isField
          ? `block w-full min-w-0 ${className}`
          : `inline-flex min-w-0 max-w-full items-center gap-2 text-[13px] ${className}`
      }
    >
      {label && (
        <span
          className={
            isField
              ? "mb-1 block text-[11px]"
              : "shrink-0 font-medium whitespace-nowrap"
          }
          style={{ color: isField ? "var(--mac-ink-2, var(--ink-secondary))" : "var(--ink-secondary)" }}
        >
          {label}
        </span>
      )}

      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        onClick={() => !disabled && setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={
          isField
            ? "mac-field flex h-[30px] w-full min-w-0 cursor-pointer items-center justify-between gap-2 px-2.5 text-left text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
            : "mac-select inline-flex min-w-0 max-w-full cursor-pointer items-center justify-between gap-2 rounded-full py-1.5 pr-3 pl-3.5 text-left text-[12.5px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
        }
      >
        <span className="truncate">{selectedOption?.label ?? ""}</span>
        <ChevronDown
          size={isField ? 12.5 : 13}
          className={`shrink-0 opacity-65 transition-transform duration-150 ${
            open ? "rotate-180" : ""
          }`}
          style={{ color: isField ? "var(--mac-ink-2, var(--ink-primary))" : "var(--ink-primary)" }}
        />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            className="glass-floating fixed z-[220] overflow-y-auto p-1.5"
            style={{
              top: pos.top,
              left: pos.left,
              minWidth: pos.minWidth,
              maxWidth: "min(320px, calc(100vw - 20px))",
              maxHeight: pos.maxHeight,
              transform: pos.openUp ? "translateY(-100%)" : undefined,
              borderRadius: isField ? "10px" : "14px",
            }}
          >
            {options.map((opt, idx) => {
              const selected = String(opt.value) === String(value);
              const highlighted = idx === highlightIdx;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onClick={() => handleSelect(opt)}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2.5 py-1.5 text-left text-[12.5px] transition-colors duration-100"
                  style={{
                    background: selected
                      ? "var(--zone-accent-soft)"
                      : highlighted
                        ? "var(--glass-hover)"
                        : "transparent",
                    color: selected ? "var(--zone-accent)" : "var(--ink-primary)",
                    fontWeight: selected ? 600 : 450,
                  }}
                >
                  <span className="truncate">{opt.label}</span>
                  {selected && (
                    <Check
                      size={13}
                      strokeWidth={2.3}
                      className="shrink-0"
                      style={{ color: "var(--zone-accent)" }}
                    />
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
};
