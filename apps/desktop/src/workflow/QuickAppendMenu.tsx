import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import { useAppStore } from "../stores/useAppStore";
import { useDialogFocusTrap } from "../utils/modalA11y";
import { NodeIcon } from "./NodeIcon";
import {
  CATEGORY_STYLES,
  getCompatibleNextNodes,
  MEDIA_LABELS,
} from "./nodeRegistry";
import type { PortMediaType } from "./types";

interface QuickAppendMenuProps {
  sourceLabel: string;
  outType: PortMediaType;
  anchor: { x: number; y: number };
  onSelectKind: (kind: string) => void;
  onClose: () => void;
}

/**
 * Context-aware downstream node picker triggered from a node's `+` output button.
 * Lists ONLY type-compatible next nodes so users chain workflows in one click without hunting/wiring.
 */
export const QuickAppendMenu: React.FC<QuickAppendMenuProps> = ({
  sourceLabel,
  outType,
  anchor,
  onSelectKind,
  onClose,
}) => {
  const isDark = useAppStore((s) => s.darkMode);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const listboxId = useId();

  useDialogFocusTrap(true, menuRef, {
    initialFocusRef: inputRef,
    restoreFocus: true,
    trapTab: false,
  });

  const candidates = useMemo(() => {
    const all = getCompatibleNextNodes(outType);
    const q = query.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (def) =>
        def.title.toLowerCase().includes(q) ||
        def.shortDesc.toLowerCase().includes(q) ||
        def.kind.toLowerCase().includes(q),
    );
  }, [outType, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, outType]);

  useEffect(() => {
    if (candidates.length === 0) return;
    const clamped = Math.min(activeIdx, candidates.length - 1);
    itemRefs.current[clamped]?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, candidates.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const menuW = 264;
  const menuMaxH = 340;
  const viewportW = typeof window !== "undefined" ? window.innerWidth : 1280;
  const viewportH = typeof window !== "undefined" ? window.innerHeight : 800;
  const left = Math.max(12, Math.min(viewportW - menuW - 12, anchor.x - menuW / 2));
  const opensUpward = anchor.y > viewportH - menuMaxH - 24;
  const top = Math.max(60, Math.min(viewportH - menuMaxH - 16, anchor.y));

  if (typeof document === "undefined") return null;

  const safeActiveIdx =
    candidates.length > 0 ? Math.min(activeIdx, candidates.length - 1) : -1;

  return createPortal(
    <div className="wf-mac">
      <div className="fixed inset-0 z-[180]" aria-hidden="true" onClick={onClose} />
      <div
        ref={menuRef}
        role="dialog"
        aria-label="快捷接入下一步节点"
        className="mac-vibrant-popover fixed z-[190] flex flex-col overflow-hidden rounded-[12px]"
        style={{
          left,
          top,
          width: menuW,
          maxHeight: menuMaxH,
          transformOrigin: opensUpward ? "bottom center" : "top center",
        }}
      >
        <div
          className="flex items-center justify-between gap-2 px-3 py-2"
          style={{
            borderBottom: "1px solid var(--mac-divider)",
          }}
        >
          <div className="min-w-0">
            <div
              className="truncate text-[12px] font-semibold tracking-[-0.01em]"
              style={{ color: "var(--mac-ink-1)" }}
            >
              接在「{sourceLabel}」之后
            </div>
            <div
              className="text-[11px]"
              style={{ color: "var(--mac-ink-3)" }}
            >
              已筛选兼容「{MEDIA_LABELS[outType]}」的下一步动作
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="mac-tb-btn flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center"
            title="关闭"
            aria-label="关闭"
          >
            <X size={12} aria-hidden="true" />
          </button>
        </div>

        <div
          className="px-2.5 py-2"
          style={{ borderBottom: "1px solid var(--mac-divider)" }}
        >
          <div className="relative">
            <Search
              size={12.5}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
              style={{ color: "var(--mac-ink-3)" }}
            />
            <input
              ref={inputRef}
              type="search"
              name="quick-append-search"
              aria-label="筛选下一步动作"
              aria-controls={listboxId}
              aria-activedescendant={
                safeActiveIdx >= 0 ? `${listboxId}-opt-${safeActiveIdx}` : undefined
              }
              autoComplete="off"
              spellCheck={false}
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (candidates.length === 0) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActiveIdx((prev) => (prev + 1) % candidates.length);
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveIdx(
                    (prev) => (prev - 1 + candidates.length) % candidates.length,
                  );
                } else if (e.key === "Home") {
                  e.preventDefault();
                  setActiveIdx(0);
                } else if (e.key === "End") {
                  e.preventDefault();
                  setActiveIdx(candidates.length - 1);
                } else if (e.key === "Enter") {
                  const picked = candidates[safeActiveIdx];
                  if (picked) {
                    e.preventDefault();
                    onSelectKind(picked.kind);
                  }
                }
              }}
              placeholder="筛选下一步动作…"
              className="mac-search h-[28px] w-full pr-2 pl-7 text-[11.5px]"
            />
          </div>
        </div>

        <div
          id={listboxId}
          role="listbox"
          aria-label="兼容的下一步动作"
          className="min-h-0 flex-1 space-y-0.5 overflow-y-auto overscroll-contain p-1.5"
        >
          {candidates.length === 0 ? (
            <div
              className="py-6 text-center text-[11.5px]"
              style={{ color: "var(--mac-ink-3)" }}
            >
              没有匹配的兼容动作
            </div>
          ) : (
            candidates.map((def, idx) => {
              const cat = CATEGORY_STYLES[def.category];
              const accent = isDark ? cat.darkAccent : cat.accent;
              const isHighlighted = idx === safeActiveIdx;
              return (
                <button
                  key={def.kind}
                  id={`${listboxId}-opt-${idx}`}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isHighlighted}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => onSelectKind(def.kind)}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--mac-hover)] active:scale-[0.985]"
                  style={{
                    background: isHighlighted ? "var(--mac-hover)" : undefined,
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px]"
                    style={{
                      background: accent,
                      color: "#ffffff",
                      boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.22)",
                    }}
                  >
                    <NodeIcon name={def.iconName} size={12.5} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className="truncate text-[12px] font-medium"
                      style={{ color: "var(--mac-ink-1)" }}
                    >
                      {def.title}
                    </div>
                    <div
                      className="truncate text-[11px]"
                      style={{ color: "var(--mac-ink-3)" }}
                    >
                      {def.shortDesc}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
