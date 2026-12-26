import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption {
  value: string | number;
  label: string;
}

interface MacSelectProps {
  label?: string;
  ariaLabel?: string;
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
  ariaLabel,
  value,
  onChange,
  options,
  className = "",
  variant = "pill",
  disabled = false,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();
  const labelId = useId();
  const triggerId = useId();
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const highlightIdxRef = useRef(-1);
  highlightIdxRef.current = highlightIdx;
  const typeaheadRef = useRef<{ buffer: string; timer: number | null }>({
    buffer: "",
    timer: null,
  });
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
    const initialIdx = selectedIndex >= 0 ? selectedIndex : 0;
    highlightIdxRef.current = initialIdx;
    setHighlightIdx(initialIdx);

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
        window.requestAnimationFrame(() => {
          triggerRef.current?.focus({ preventScroll: true });
        });
      } else if (e.key === "Tab") {
        setOpen(false);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = (highlightIdxRef.current + 1) % Math.max(1, options.length);
        highlightIdxRef.current = next;
        setHighlightIdx(next);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const next =
          (highlightIdxRef.current - 1 + options.length) % Math.max(1, options.length);
        highlightIdxRef.current = next;
        setHighlightIdx(next);
      } else if (e.key === "Home") {
        e.preventDefault();
        highlightIdxRef.current = 0;
        setHighlightIdx(0);
      } else if (e.key === "End") {
        e.preventDefault();
        const next = Math.max(0, options.length - 1);
        highlightIdxRef.current = next;
        setHighlightIdx(next);
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        const picked = options[highlightIdxRef.current];
        if (picked) {
          onChange(String(picked.value));
          setOpen(false);
          window.requestAnimationFrame(() => {
            triggerRef.current?.focus({ preventScroll: true });
          });
        }
      } else if (
        e.key.length === 1 &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        options.length > 0
      ) {
        // 500ms prefix typeahead search
        const ta = typeaheadRef.current;
        if (ta.timer !== null) window.clearTimeout(ta.timer);
        ta.buffer = (ta.buffer + e.key).toLowerCase();
        ta.timer = window.setTimeout(() => {
          ta.buffer = "";
          ta.timer = null;
        }, 500);
        const start = Math.max(0, highlightIdxRef.current);
        let matchIdx = -1;
        for (let offset = 0; offset < options.length; offset += 1) {
          const idx = (start + offset) % options.length;
          if (options[idx].label.toLowerCase().startsWith(ta.buffer)) {
            matchIdx = idx;
            break;
          }
        }
        if (matchIdx === -1) {
          for (let offset = 0; offset < options.length; offset += 1) {
            const idx = (start + offset) % options.length;
            if (options[idx].label.toLowerCase().includes(ta.buffer)) {
              matchIdx = idx;
              break;
            }
          }
        }
        if (matchIdx !== -1) {
          e.preventDefault();
          highlightIdxRef.current = matchIdx;
          setHighlightIdx(matchIdx);
        }
      }
    };
    const onResizeOrScroll = () => updatePosition();

    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);
    return () => {
      if (typeaheadRef.current.timer !== null) {
        window.clearTimeout(typeaheadRef.current.timer);
        typeaheadRef.current.timer = null;
      }
      typeaheadRef.current.buffer = "";
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
    };
  }, [open, options, onChange, selectedIndex, updatePosition]);

  useEffect(() => {
    if (!open || highlightIdx < 0) return;
    optionRefs.current[highlightIdx]?.scrollIntoView({ block: "nearest" });
  }, [open, highlightIdx]);

  const handleSelect = (opt: SelectOption) => {
    onChange(String(opt.value));
    setOpen(false);
    window.requestAnimationFrame(() => {
      triggerRef.current?.focus({ preventScroll: true });
    });
  };

  const isField = variant === "field";
  const portalZoneTheme =
    triggerRef.current?.closest("[data-zone-theme]")?.getAttribute("data-zone-theme") ||
    undefined;

  return (
    <div
      className={
        isField
          ? `block w-full min-w-0 ${className}`
          : `inline-flex min-w-0 max-w-full items-center gap-2 text-[13px] ${className}`
      }
    >
      {label && (
        <label
          id={labelId}
          htmlFor={triggerId}
          className={
            isField
              ? "mb-1 block cursor-pointer text-[11px]"
              : "shrink-0 cursor-pointer font-medium whitespace-nowrap"
          }
          style={{ color: isField ? "var(--mac-ink-2, var(--ink-secondary))" : "var(--ink-secondary)" }}
        >
          {label}
        </label>
      )}

      <button
        id={triggerId}
        ref={triggerRef}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        aria-labelledby={label ? labelId : undefined}
        aria-label={!label ? ariaLabel : undefined}
        aria-activedescendant={
          open && highlightIdx >= 0 && options[highlightIdx]
            ? `${listboxId}-opt-${highlightIdx}`
            : undefined
        }
        onClick={() => !disabled && setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={
          isField
            ? "mac-field flex h-[30px] w-full min-w-0 cursor-pointer items-center justify-between gap-2 px-2.5 text-left text-[12px] font-medium transition-[border-color,box-shadow,transform] duration-120 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50"
            : "mac-select inline-flex min-w-0 max-w-full cursor-pointer items-center justify-between gap-2 rounded-full py-1.5 pr-3 pl-3.5 text-left text-[12.5px] font-medium transition-[border-color,background-color,box-shadow,transform] duration-140 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        }
      >
        <span className="truncate">{selectedOption?.label ?? ""}</span>
        <ChevronDown
          size={isField ? 12.5 : 13}
          aria-hidden="true"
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
            data-zone-theme={portalZoneTheme}
            className={`${isField ? "wf-mac " : ""}fixed z-[220]`}
            style={{
              top: pos.top,
              left: pos.left,
              minWidth: pos.minWidth,
              maxWidth: "min(320px, calc(100vw - 20px))",
              transform: pos.openUp ? "translateY(-100%)" : undefined,
            }}
          >
            <div
              ref={menuRef}
              id={listboxId}
              role="listbox"
              aria-labelledby={label ? labelId : undefined}
              aria-label={!label ? ariaLabel : undefined}
              className={`${
                isField ? "mac-vibrant-popover" : "glass-floating mac-origin-pop"
              } overflow-y-auto overscroll-contain p-1.5`}
              style={{
                maxHeight: pos.maxHeight,
                borderRadius: isField ? "10px" : "14px",
                transformOrigin: pos.openUp ? "bottom center" : "top center",
              }}
            >
              {options.length === 0 ? (
                <div
                  className="px-2.5 py-2 text-center text-[12px]"
                  style={{ color: isField ? "var(--mac-ink-3)" : "var(--ink-muted)" }}
                >
                  暂无可选项
                </div>
              ) : (
                options.map((opt, idx) => {
                  const selected = String(opt.value) === String(value);
                  const highlighted = idx === highlightIdx;
                  return (
                    <button
                      key={opt.value}
                      id={`${listboxId}-opt-${idx}`}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onClick={() => handleSelect(opt)}
                      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2.5 py-1.5 text-left text-[12.5px] transition-[background-color,color,transform] duration-100 active:scale-[0.985]"
                      style={{
                        background: selected
                          ? isField
                            ? "var(--mac-selection-bg)"
                            : "var(--zone-accent-soft)"
                          : highlighted
                            ? isField
                              ? "var(--mac-hover)"
                              : "var(--glass-hover)"
                            : "transparent",
                        color: selected
                          ? isField
                            ? "var(--mac-blue)"
                            : "var(--zone-accent)"
                          : isField
                            ? "var(--mac-ink-1)"
                            : "var(--ink-primary)",
                        fontWeight: selected ? 600 : 450,
                      }}
                    >
                      <span className="truncate">{opt.label}</span>
                      {selected && (
                        <Check
                          size={13}
                          strokeWidth={2.3}
                          aria-hidden="true"
                          className="shrink-0"
                          style={{
                            color: isField ? "var(--mac-blue)" : "var(--zone-accent)",
                          }}
                        />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
};
