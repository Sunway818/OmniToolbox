import React, { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { useAppStore } from "../stores/useAppStore";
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const menuW = 264;
  const menuMaxH = 340;
  const left = Math.max(
    12,
    Math.min(
      typeof window !== "undefined" ? window.innerWidth - menuW - 12 : anchor.x,
      anchor.x - menuW / 2,
    ),
  );
  const top = Math.max(
    60,
    Math.min(
      typeof window !== "undefined" ? window.innerHeight - menuMaxH - 16 : anchor.y,
      anchor.y,
    ),
  );

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div
        role="dialog"
        aria-label="快捷接入下一步节点"
        className="fixed z-50 flex flex-col overflow-hidden rounded-[10px]"
        style={{
          left,
          top,
          width: menuW,
          maxHeight: menuMaxH,
          background: "var(--mac-surface)",
          border: "1px solid var(--mac-border)",
          boxShadow: "var(--mac-popover-shadow)",
        }}
      >
        <div
          className="flex items-center justify-between gap-2 px-3 py-2"
          style={{
            background: "var(--mac-subbar-bg)",
            borderBottom: "1px solid var(--mac-divider)",
          }}
        >
          <div className="min-w-0">
            <div
              className="truncate text-[11.5px] font-semibold"
              style={{ color: "var(--mac-ink-1)" }}
            >
              接在「{sourceLabel}」之后
            </div>
            <div
              className="text-[10px]"
              style={{ color: "var(--mac-ink-3)" }}
            >
              已自动筛选兼容「{MEDIA_LABELS[outType]}」的下一步节点
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="mac-tb-btn flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center"
            title="关闭"
          >
            <X size={12} />
          </button>
        </div>

        <div
          className="px-2.5 py-2"
          style={{ borderBottom: "1px solid var(--mac-divider)" }}
        >
          <div className="relative">
            <Search
              size={12.5}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
              style={{ color: "var(--mac-ink-3)" }}
            />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛选下一步节点..."
              className="mac-search h-[28px] w-full pr-2 pl-7 text-[11.5px]"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
          {candidates.length === 0 ? (
            <div
              className="py-6 text-center text-[11.5px]"
              style={{ color: "var(--mac-ink-3)" }}
            >
              没有匹配的兼容节点
            </div>
          ) : (
            candidates.map((def) => {
              const cat = CATEGORY_STYLES[def.category];
              const accent = isDark ? cat.darkAccent : cat.accent;
              return (
                <button
                  key={def.kind}
                  type="button"
                  onClick={() => onSelectKind(def.kind)}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-[7px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--mac-hover)]"
                >
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px]"
                    style={{
                      background: "var(--mac-control-bg)",
                      color: accent,
                    }}
                  >
                    <NodeIcon name={def.iconName} size={13.5} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className="truncate text-[12px] font-medium"
                      style={{ color: "var(--mac-ink-1)" }}
                    >
                      {def.title}
                    </div>
                    <div
                      className="truncate text-[10px]"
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
    </>
  );
};
