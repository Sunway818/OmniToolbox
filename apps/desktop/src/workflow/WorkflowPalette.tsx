import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileUp,
  GripVertical,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useAppStore } from "../stores/useAppStore";
import { usePluginStore } from "../plugins/usePluginStore";
import { useDialogFocusTrap } from "../utils/modalA11y";
import { NodeIcon } from "./NodeIcon";
import {
  CATEGORY_STYLES,
  getAllNodeDefinitions,
  MEDIA_LABELS,
} from "./nodeRegistry";
import type { NodeCategory, NodeDefinition, SavedWorkflow } from "./types";

interface WorkflowPaletteProps {
  open: boolean;
  onQuickAdd: (kind: string) => void;
  onDragToolChange?: (def: NodeDefinition | null) => void;
  savedList: SavedWorkflow[];
  activeWorkflowId: string;
  onSwitchWorkflow: (wf: SavedWorkflow) => void;
  onCreateBlank: () => void;
  onImportWorkflow?: () => void;
  onDeleteWorkflow: (id: string) => void;
}

const CATEGORY_FILTERS: { id: "all" | NodeCategory; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "video", label: "视频" },
  { id: "audio", label: "音频" },
  { id: "image", label: "图片" },
  { id: "doc", label: "文档" },
  { id: "plugin", label: "插件" },
  { id: "io", label: "I/O" },
];

const CATEGORY_ORDER: NodeCategory[] = ["io", "video", "audio", "image", "doc", "plugin"];

/**
 * Region 2: macOS Finder-inspired Functional Tool Library (#F1F2F5).
 * Distinct panel header aligned to the 40px workspace datum line, clearly bounded
 * search field, segmented category filter, tactile drag-and-drop items, and
 * clearly highlighted saved workflow navigation.
 */
const WorkflowPaletteImpl: React.FC<WorkflowPaletteProps> = ({
  open,
  onQuickAdd,
  onDragToolChange,
  savedList,
  activeWorkflowId,
  onSwitchWorkflow,
  onCreateBlank,
  onImportWorkflow,
  onDeleteWorkflow,
}) => {
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState<"all" | NodeCategory>("all");
  const [savedOpen, setSavedOpen] = useState(
    () => typeof window === "undefined" || window.innerHeight >= 800,
  );
  const [previewTarget, setPreviewTarget] = useState<{
    def: NodeDefinition;
    top: number;
    left: number;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const catTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pluginWorkflowNodes = usePluginStore((s) => s.workflowNodes);
  const isDark = useAppStore((s) => s.darkMode);

  useDialogFocusTrap(Boolean(previewTarget), popoverRef, {
    restoreFocus: true,
    trapTab: false,
  });

  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteId]);

  // Close node preview popover and delete confirmation when sidebar closes
  useEffect(() => {
    if (!open) {
      if (previewTarget) setPreviewTarget(null);
      if (confirmDeleteId) setConfirmDeleteId(null);
    }
  }, [open, previewTarget, confirmDeleteId]);

  useEffect(() => {
    if (!previewTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewTarget(null);
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if (sidebarRef.current?.contains(target)) return;
      setPreviewTarget(null);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [previewTarget]);

  const handlePreviewToggle = (def: NodeDefinition, rowEl: HTMLElement) => {
    if (previewTarget?.def.kind === def.kind) {
      setPreviewTarget(null);
      return;
    }
    const rowRect = rowEl.getBoundingClientRect();
    const sidebarRect = sidebarRef.current?.getBoundingClientRect();
    const popoverW = 292;
    const estPopoverH = 340;
    const rawLeft = (sidebarRect ? sidebarRect.right : rowRect.right) + 10;
    const left = Math.max(12, Math.min(rawLeft, window.innerWidth - popoverW - 12));
    const top = Math.max(
      58,
      Math.min(rowRect.top - 8, window.innerHeight - estPopoverH - 16),
    );
    setPreviewTarget({ def, left, top });
  };

  const visibleFilters = useMemo(
    () =>
      pluginWorkflowNodes.length > 0
        ? CATEGORY_FILTERS
        : CATEGORY_FILTERS.filter((f) => f.id !== "plugin"),
    [pluginWorkflowNodes.length],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return getAllNodeDefinitions().filter((d) => {
      if (catFilter !== "all" && d.category !== catFilter) return false;
      if (!q) return true;
      const catLabel = CATEGORY_STYLES[d.category].label.toLowerCase();
      return (
        d.title.toLowerCase().includes(q) ||
        d.shortDesc.toLowerCase().includes(q) ||
        d.kind.toLowerCase().includes(q) ||
        catLabel.includes(q)
      );
    });
  }, [query, catFilter, pluginWorkflowNodes]);

  const onDragStart = (e: React.DragEvent, def: NodeDefinition) => {
    setPreviewTarget(null);
    e.dataTransfer.setData("application/omni-workflow-node", def.kind);
    e.dataTransfer.effectAllowed = "copyMove";
    onDragToolChange?.(def);

    // Render sleek Apple Shortcuts-style node ghost preview matching exact 224×82px footprint
    const catStyle = CATEGORY_STYLES[def.category];
    const darkActive = document.documentElement.classList.contains("dark");
    const ghost = document.createElement("div");
    ghost.style.position = "fixed";
    ghost.style.top = "-9999px";
    ghost.style.left = "-9999px";
    ghost.style.width = "224px";
    ghost.style.height = "82px";
    ghost.style.boxSizing = "border-box";
    ghost.style.padding = "10px 12px";
    ghost.style.borderRadius = "13px";
    ghost.style.background = darkActive
      ? "rgba(38, 38, 42, 0.94)"
      : "rgba(255, 255, 255, 0.96)";
    ghost.style.border = `1.5px solid ${darkActive ? "#64A6F0" : "#2E6BB5"}`;
    ghost.style.boxShadow = "0 12px 28px rgba(29, 27, 24, 0.18)";
    ghost.style.color = darkActive ? "#F3F2EF" : "#1D1B18";
    ghost.style.fontFamily =
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
    ghost.style.display = "flex";
    ghost.style.alignItems = "center";
    ghost.style.gap = "10px";
    ghost.style.opacity = "0.94";

    const badge = document.createElement("span");
    badge.style.width = "24px";
    badge.style.height = "24px";
    badge.style.borderRadius = "6px";
    badge.style.background = darkActive ? catStyle.darkAccent : catStyle.accent;
    badge.style.flexShrink = "0";
    ghost.appendChild(badge);

    const textWrap = document.createElement("div");
    textWrap.style.minWidth = "0";
    const titleEl = document.createElement("div");
    titleEl.textContent = def.title;
    titleEl.style.fontSize = "13px";
    titleEl.style.fontWeight = "600";
    titleEl.style.lineHeight = "1.2";
    const subEl = document.createElement("div");
    subEl.textContent = def.shortDesc;
    subEl.style.fontSize = "11px";
    subEl.style.opacity = "0.7";
    subEl.style.marginTop = "2px";
    subEl.style.whiteSpace = "nowrap";
    subEl.style.overflow = "hidden";
    subEl.style.textOverflow = "ellipsis";
    textWrap.appendChild(titleEl);
    textWrap.appendChild(subEl);
    ghost.appendChild(textWrap);

    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, 112, 41);
    requestAnimationFrame(() => ghost.remove());
  };

  const onDragEnd = () => {
    onDragToolChange?.(null);
  };

  return (
    <div
      className="shrink-0 overflow-hidden transition-[width,opacity] duration-250"
      style={{
        width: open ? 252 : 0,
        opacity: open ? 1 : 0,
        transitionTimingFunction: "var(--mac-spring)",
      }}
      aria-hidden={!open}
      inert={!open}
    >
      <aside
        ref={sidebarRef}
        aria-label="左侧工具库"
        className="mac-vibrant-bar flex h-full w-[252px] flex-col overflow-hidden select-none"
        style={{
          background: "var(--mac-sidebar-bg)",
          borderRight: "1px solid var(--mac-divider)",
        }}
      >
        {/* Top-to-Bottom Full-Height Sidebar Header (Aligned to Unified 56px Toolbar) */}
        <div className="flex h-[56px] shrink-0 items-center justify-between px-3.5">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-[24px] w-[24px] items-center justify-center rounded-[7px]"
              style={{
                background:
                  "linear-gradient(180deg, var(--cta-bg-top), var(--cta-bg-bottom))",
                color: "var(--cta-text)",
                boxShadow: "inset 0 1px 0 var(--cta-highlight)",
              }}
            >
              <span
                className="h-2.5 w-2.5 rounded-full border-[1.8px]"
                style={{ borderColor: "currentColor" }}
              />
            </span>
            <div className="leading-tight">
              <div
                translate="no"
                className="text-[13px] font-semibold tracking-[-0.015em]"
                style={{ color: "var(--mac-ink-1)" }}
              >
                OmniToolbox
              </div>
              <div
                className="tabular-nums text-[11px] tracking-[0.01em]"
                style={{ color: "var(--mac-ink-3)" }}
              >
                动作库 · {filtered.length} 项
              </div>
            </div>
          </div>
        </div>

        {/* Search Field & Breathable Horizontal Scrollable Filter Pills */}
        <div
          className="shrink-0 space-y-2 px-3 pb-2.5"
          style={{ borderBottom: "1px solid var(--mac-divider)" }}
        >
          <div className="relative">
            <Search
              size={13}
              strokeWidth={1.8}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
              style={{ color: "var(--mac-ink-3)" }}
            />
            <input
              type="search"
              name="workflow-palette-search"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索动作节点…"
              aria-label="搜索工具节点"
              className="mac-search h-[30px] w-full pr-7 pl-7.5 text-[12px]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="mac-tb-btn absolute top-1/2 right-1 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center"
                title="清空搜索"
                aria-label="清空搜索"
              >
                <X size={12} strokeWidth={1.8} aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Single-row Compact Filter Pills (≥24px tall, zero orphaned I/O pill) */}
          <div
            role="tablist"
            aria-label="工具分类筛选"
            className="flex flex-wrap items-center gap-0.5 py-0.5"
          >
            {visibleFilters.map((tab, tabIdx) => {
              const active = catFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    catTabRefs.current[tabIdx] = el;
                  }}
                  role="tab"
                  type="button"
                  tabIndex={active ? 0 : -1}
                  aria-selected={active}
                  onClick={() => setCatFilter(tab.id)}
                  onKeyDown={(e) => {
                    let nextIdx = -1;
                    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                      nextIdx = (tabIdx + 1) % visibleFilters.length;
                    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                      nextIdx = (tabIdx - 1 + visibleFilters.length) % visibleFilters.length;
                    } else if (e.key === "Home") {
                      nextIdx = 0;
                    } else if (e.key === "End") {
                      nextIdx = visibleFilters.length - 1;
                    }
                    if (nextIdx >= 0) {
                      e.preventDefault();
                      setCatFilter(visibleFilters[nextIdx].id);
                      catTabRefs.current[nextIdx]?.focus();
                    }
                  }}
                  className={`inline-flex h-[24px] shrink-0 cursor-pointer items-center rounded-full px-1.5 text-[11px] whitespace-nowrap transition-[background-color,color,transform] duration-120 active:scale-[0.96] ${
                    active
                      ? ""
                      : "hover:bg-[var(--mac-hover)] hover:text-[var(--mac-ink-1)]"
                  }`}
                  style={{
                    background: active
                      ? "var(--mac-selection-bg)"
                      : undefined,
                    color: active ? "var(--mac-blue)" : "var(--mac-ink-2)",
                    fontWeight: active ? 600 : 500,
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Finder-Style Draggable Action Library List */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-2.5 py-3">
          {CATEGORY_ORDER.map((catId) => {
            const items = filtered.filter((d) => d.category === catId);
            if (items.length === 0) return null;
            const catStyle = CATEGORY_STYLES[catId];
            const badgeColor = isDark ? catStyle.darkAccent : catStyle.accent;

            return (
              <div key={catId}>
                <div className="mb-1.5 flex items-center justify-between px-2">
                  <span
                    className="text-[11px] font-semibold tracking-[0.015em]"
                    style={{ color: "var(--mac-ink-3)" }}
                  >
                    {catStyle.label}
                  </span>
                  <span
                    className="tabular-nums text-[11px]"
                    style={{ color: "var(--mac-ink-3)" }}
                  >
                    {items.length}
                  </span>
                </div>

                <div className="space-y-0.5">
                  {items.map((def) => {
                    const isPreviewing = previewTarget?.def.kind === def.kind;
                    return (
                      <div
                        key={def.kind}
                        draggable
                        onDragStart={(e) => onDragStart(e, def)}
                        onDragEnd={onDragEnd}
                        className="group flex items-center gap-1 rounded-[8px] px-1.5 py-1 transition-colors duration-120 hover:bg-[var(--mac-hover)]"
                        style={{
                          background: isPreviewing
                            ? "var(--mac-selection-bg)"
                            : undefined,
                        }}
                      >
                        <button
                          type="button"
                          onClick={(e) =>
                            handlePreviewToggle(
                              def,
                              e.currentTarget.parentElement || e.currentTarget,
                            )
                          }
                          aria-expanded={isPreviewing}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[6px] px-0.5 py-0.5 text-left"
                          title={`${def.title}：点击预览功能说明，拖拽或点击右侧「+」添加到画布`}
                        >
                          <span
                            aria-hidden="true"
                            className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px]"
                            style={{
                              background: badgeColor,
                              color: "#ffffff",
                              boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.22)",
                            }}
                          >
                            <NodeIcon name={def.iconName} size={12.5} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div
                              className="truncate text-[12.5px] leading-tight font-medium"
                              style={{
                                color: isPreviewing
                                  ? "var(--mac-blue)"
                                  : "var(--mac-ink-1)",
                                fontWeight: isPreviewing ? 600 : 500,
                              }}
                            >
                              {def.title}
                            </div>
                            <div
                              className="mt-0.5 truncate text-[11px] leading-snug"
                              style={{ color: "var(--mac-ink-3)" }}
                            >
                              {def.shortDesc}
                            </div>
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <span
                            className="pointer-events-none hidden items-center opacity-0 transition-opacity duration-120 group-hover:flex group-hover:opacity-60"
                            style={{ color: "var(--mac-ink-3)" }}
                            aria-hidden="true"
                          >
                            <GripVertical size={11.5} strokeWidth={1.7} />
                          </span>
                          <button
                            type="button"
                            draggable={false}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onQuickAdd(def.kind);
                            }}
                            className={`flex h-[24px] w-[24px] cursor-pointer items-center justify-center rounded-[6px] transition-[background-color,color,opacity,transform] duration-120 hover:bg-[var(--mac-blue-soft)] active:scale-[0.94] focus-visible:opacity-100 ${
                              isPreviewing
                                ? "opacity-100"
                                : "opacity-55 group-hover:opacity-100 group-focus-within:opacity-100"
                            }`}
                            style={{
                              color: isPreviewing
                                ? "var(--mac-blue)"
                                : "var(--mac-ink-2)",
                            }}
                            title={`添加「${def.title}」到画布`}
                            aria-label={`添加「${def.title}」到画布`}
                          >
                            <Plus size={13} strokeWidth={2.1} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {filtered.length === 0 && (
            <div
              className="py-8 text-center text-[11.5px]"
              style={{ color: "var(--mac-ink-3)" }}
            >
              未找到匹配「{query}」的动作
            </div>
          )}
        </div>

        {/* Native Finder-Style Saved Workflows Footer Section */}
        <div
          className="shrink-0"
          style={{ borderTop: "1px solid var(--mac-divider)" }}
        >
          <div className="flex h-[34px] items-center justify-between px-3">
            <button
              type="button"
              aria-expanded={savedOpen}
              onClick={() => {
                setSavedOpen((v) => !v);
                setConfirmDeleteId(null);
              }}
              className="flex cursor-pointer items-center gap-1 rounded-[5px] px-0.5 text-[11px] font-semibold tracking-[0.015em]"
              style={{ color: "var(--mac-ink-2)" }}
            >
              {savedOpen ? (
                <ChevronDown size={12} strokeWidth={2} aria-hidden="true" />
              ) : (
                <ChevronRight size={12} strokeWidth={2} aria-hidden="true" />
              )}
              <span>我的工作流</span>
              <span
                className="tabular-nums ml-0.5 text-[11px] font-normal"
                style={{ color: "var(--mac-ink-3)" }}
              >
                ({savedList.length})
              </span>
            </button>
            <div className="flex items-center gap-1">
              {onImportWorkflow && (
                <button
                  type="button"
                  onClick={onImportWorkflow}
                  className="mac-tb-btn flex h-[24px] w-[24px] cursor-pointer items-center justify-center"
                  title="导入 JSON 工作流"
                  aria-label="导入 JSON 工作流"
                >
                  <FileUp size={12} strokeWidth={1.9} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={onCreateBlank}
                className="mac-tb-btn flex h-[24px] w-[24px] cursor-pointer items-center justify-center"
                title="新建空白工作流"
                aria-label="新建空白工作流"
              >
                <Plus size={13} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          </div>

          {savedOpen && (
            <div className="max-h-[164px] space-y-0.5 overflow-y-auto overscroll-contain px-2 pb-2.5">
              {savedList.map((wf) => {
                const isCur = wf.id === activeWorkflowId;
                const isConfirming = confirmDeleteId === wf.id;
                return (
                  <div
                    key={wf.id}
                    className="group relative flex items-center justify-between gap-1 rounded-[7px] px-2 py-1.5 transition-colors duration-120 hover:bg-[var(--mac-hover)]"
                    style={{
                      background: isCur ? "var(--mac-selection-bg)" : undefined,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteId(null);
                        onSwitchWorkflow(wf);
                      }}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[4px] text-left"
                    >
                      <FileCode2
                        size={13.5}
                        strokeWidth={1.75}
                        aria-hidden="true"
                        className="shrink-0"
                        style={{
                          color: isCur ? "var(--mac-blue)" : "var(--mac-ink-3)",
                        }}
                      />
                      <span
                        className="truncate text-[12px]"
                        style={{
                          color: isCur ? "var(--mac-blue)" : "var(--mac-ink-1)",
                          fontWeight: isCur ? 600 : 450,
                        }}
                      >
                        {wf.name}
                      </span>
                      {wf.starter && !isConfirming && (
                        <span
                          className="shrink-0 rounded-full px-1.5 py-[0.5px] text-[11px] font-semibold"
                          style={{
                            background: "var(--mac-green-soft)",
                            color: "var(--mac-green)",
                          }}
                        >
                          入门
                        </span>
                      )}
                    </button>

                    {savedList.length > 1 && isConfirming ? (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(null);
                            onDeleteWorkflow(wf.id);
                          }}
                          className="h-6 cursor-pointer rounded-[5px] px-2 text-[11px] font-semibold transition-colors"
                          style={{
                            background: "var(--mac-red)",
                            color: "#ffffff",
                          }}
                          aria-label={`确认删除工作流 ${wf.name}`}
                        >
                          确认删
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(null);
                          }}
                          className="mac-tb-btn flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px]"
                          title="取消删除"
                          aria-label="取消删除"
                        >
                          <X size={11} strokeWidth={2} aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <div className="relative flex shrink-0 items-center justify-end">
                        <span
                          className={`tabular-nums rounded-full px-1.5 text-[11px] font-medium transition-opacity duration-120 ${
                            savedList.length > 1
                              ? "group-hover:opacity-0 group-focus-within:opacity-0"
                              : ""
                          }`}
                          style={{
                            color: isCur ? "var(--mac-blue)" : "var(--mac-ink-3)",
                          }}
                        >
                          {wf.nodes.length}
                        </span>

                        {savedList.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(wf.id);
                            }}
                            className="absolute right-0 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[5px] opacity-0 transition-opacity duration-120 hover:bg-[var(--mac-red-soft)] group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                            style={{ color: "var(--mac-red)" }}
                            title={`删除工作流 ${wf.name}`}
                            aria-label={`删除工作流 ${wf.name}`}
                          >
                            <Trash2 size={12} strokeWidth={1.75} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      {/* macOS Xcode/Shortcuts-Style Node Capability Preview Popover (Triggered on Card Click) */}
      {previewTarget &&
        typeof document !== "undefined" &&
        createPortal(
          (() => {
            const pDef = previewTarget.def;
            const pCat = CATEGORY_STYLES[pDef.category];
            const pBadge = isDark ? pCat.darkAccent : pCat.accent;
            const defaultKv = pDef.summarizeKv(pDef.defaultParams || {});
            const fieldLabels = pDef.fields
              .filter((f) => f.type !== "files")
              .map((f) => f.label)
              .slice(0, 6);

            return (
              <div className="wf-mac">
                <div
                  ref={popoverRef}
                  role="dialog"
                  aria-label={`${pDef.title} 节点功能预览`}
                  className="mac-vibrant-popover fixed z-[185] w-[292px] overflow-hidden rounded-[12px] p-3 select-none"
                  style={{
                    left: previewTarget.left,
                    top: previewTarget.top,
                    transformOrigin: "left top",
                  }}
                >
                  {/* Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px]"
                        style={{
                          background: pBadge,
                          color: "#ffffff",
                          boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.24)",
                        }}
                      >
                        <NodeIcon name={pDef.iconName} size={15.5} />
                      </span>
                      <div className="min-w-0">
                        <div
                          className="truncate text-[13.5px] leading-tight font-semibold tracking-[-0.01em]"
                          style={{ color: "var(--mac-ink-1)" }}
                        >
                          {pDef.title}
                        </div>
                        <div
                          className="mt-0.5 text-[11px] font-medium"
                          style={{ color: "var(--mac-ink-3)" }}
                        >
                          {pCat.label}
                          {pDef.multiInput ? " · 支持多路汇入" : ""}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreviewTarget(null)}
                      className="mac-tb-btn flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center"
                      title="关闭预览 (Esc)"
                      aria-label="关闭节点功能预览"
                    >
                      <X size={13} strokeWidth={1.85} aria-hidden="true" />
                    </button>
                  </div>

                  {/* Full Description */}
                  <p
                    className="mt-2.5 text-[12px] leading-relaxed"
                    style={{ color: "var(--mac-ink-2)" }}
                  >
                    {pDef.shortDesc}
                  </p>

                  {/* Input / Output Contract Card */}
                  <div className="mac-inspector-group mt-2.5 px-2.5 py-2">
                    <div
                      className="mb-1 text-[11px] font-semibold tracking-[0.02em]"
                      style={{ color: "var(--mac-ink-3)" }}
                    >
                      数据流端口
                    </div>
                    <div className="flex items-center gap-2 text-[11.5px]">
                      <span
                        className="rounded-[6px] px-2 py-0.5 font-medium"
                        style={{
                          background: "var(--mac-control-bg)",
                          color: "var(--mac-ink-1)",
                        }}
                      >
                        {pDef.inputType
                          ? `${pDef.multiInput ? "多路 " : ""}${MEDIA_LABELS[pDef.inputType]}`
                          : "本地文件入口"}
                      </span>
                      <ArrowRight
                        size={12}
                        strokeWidth={2}
                        aria-hidden="true"
                        style={{ color: "var(--mac-ink-3)" }}
                      />
                      <span
                        className="rounded-[6px] px-2 py-0.5 font-medium"
                        style={{
                          background: "var(--mac-selection-bg)",
                          color: "var(--mac-blue)",
                        }}
                      >
                        {pDef.outputType
                          ? MEDIA_LABELS[pDef.outputType]
                          : "交付导出"}
                      </span>
                    </div>
                  </div>

                  {/* Default Config & Configurable Capabilities */}
                  {(defaultKv.length > 0 || fieldLabels.length > 0) && (
                    <div className="mac-inspector-group mt-2 px-2.5 py-2">
                      <div
                        className="mb-1.5 text-[11px] font-semibold tracking-[0.02em]"
                        style={{ color: "var(--mac-ink-3)" }}
                      >
                        默认参数与可配置项
                      </div>
                      {defaultKv.length > 0 && (
                        <div className="space-y-1">
                          {defaultKv.slice(0, 3).map((row) => (
                            <div
                              key={row.label}
                              className="flex items-center justify-between gap-2 text-[11px]"
                            >
                              <span className="shrink-0" style={{ color: "var(--mac-ink-3)" }}>
                                {row.label}
                              </span>
                              <span
                                className="tabular-nums truncate font-medium"
                                style={{ color: "var(--mac-ink-1)" }}
                              >
                                {row.value}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      {fieldLabels.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {fieldLabels.map((lbl) => (
                            <span
                              key={lbl}
                              className="rounded-full px-1.5 py-[1px] text-[11px]"
                              style={{
                                background: "var(--mac-control-bg)",
                                color: "var(--mac-ink-2)",
                              }}
                            >
                              {lbl}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Footer CTA */}
                  <div
                    className="mt-3 flex items-center justify-between gap-2 pt-2.5"
                    style={{ borderTop: "1px solid var(--mac-divider)" }}
                  >
                    <span
                      className="text-[11px]"
                      style={{ color: "var(--mac-ink-3)" }}
                    >
                      拖拽卡片或点击添加
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onQuickAdd(pDef.kind);
                        setPreviewTarget(null);
                      }}
                      className="inline-flex h-[28px] cursor-pointer items-center gap-1 rounded-[7px] px-2.5 text-[11.5px] font-semibold text-white transition-[filter,transform] duration-120 hover:brightness-110 active:scale-[0.97]"
                      style={{
                        background: "var(--mac-blue)",
                      }}
                    >
                      <Plus size={12.5} strokeWidth={2.2} aria-hidden="true" />
                      <span>添加到画布</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })(),
          document.body,
        )}
    </div>
  );
};

export const WorkflowPalette = React.memo(WorkflowPaletteImpl);
