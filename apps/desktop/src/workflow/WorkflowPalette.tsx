import React, { useMemo, useState } from "react";
import {
  Blocks,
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
import { usePluginStore } from "../plugins/usePluginStore";
import { NodeIcon } from "./NodeIcon";
import { CATEGORY_STYLES, getAllNodeDefinitions } from "./nodeRegistry";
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
export const WorkflowPalette: React.FC<WorkflowPaletteProps> = ({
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
  const pluginWorkflowNodes = usePluginStore((s) => s.workflowNodes);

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
    e.dataTransfer.setData("application/omni-workflow-node", def.kind);
    e.dataTransfer.effectAllowed = "copyMove";
    onDragToolChange?.(def);

    // Render sleek semi-transparent node ghost preview attached to pointer
    const catStyle = CATEGORY_STYLES[def.category];
    const isDark = document.documentElement.classList.contains("dark");
    const ghost = document.createElement("div");
    ghost.style.position = "fixed";
    ghost.style.top = "-9999px";
    ghost.style.left = "-9999px";
    ghost.style.width = "212px";
    ghost.style.padding = "10px 12px";
    ghost.style.borderRadius = "9px";
    ghost.style.background = isDark
      ? "rgba(39, 38, 36, 0.94)"
      : "rgba(255, 253, 249, 0.95)";
    ghost.style.border = `1.5px solid ${isDark ? "#6DB39A" : "#2D6652"}`;
    ghost.style.boxShadow = "0 12px 26px rgba(38, 30, 22, 0.24)";
    ghost.style.color = isDark ? "#F2EFE9" : "#26211C";
    ghost.style.fontFamily =
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif';
    ghost.style.display = "flex";
    ghost.style.alignItems = "center";
    ghost.style.gap = "8px";
    ghost.style.opacity = "0.92";

    const bar = document.createElement("span");
    bar.style.width = "3px";
    bar.style.height = "26px";
    bar.style.borderRadius = "999px";
    bar.style.background = isDark ? catStyle.darkAccent : catStyle.accent;
    bar.style.flexShrink = "0";
    ghost.appendChild(bar);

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
    e.dataTransfer.setDragImage(ghost, 106, 28);
    requestAnimationFrame(() => ghost.remove());
  };

  const onDragEnd = () => {
    onDragToolChange?.(null);
  };

  return (
    <div
      className="shrink-0 overflow-hidden transition-[width,opacity] duration-200 ease-out"
      style={{
        width: open ? 252 : 0,
        opacity: open ? 1 : 0,
      }}
      aria-hidden={!open}
    >
      <aside
        aria-label="左侧工具库"
        className="flex h-full w-[252px] flex-col overflow-hidden select-none"
        style={{
          background: "var(--mac-sidebar-bg)",
          borderRight: "1px solid var(--mac-divider)",
        }}
      >
        {/* Aligned 40px Panel Header */}
        <div
          className="flex h-[40px] shrink-0 items-center justify-between px-3"
          style={{
            background: "var(--mac-sidebar-header)",
            borderBottom: "1px solid var(--mac-divider)",
          }}
        >
          <div className="flex items-center gap-1.5">
            <Blocks
              size={13.5}
              strokeWidth={1.85}
              style={{ color: "var(--mac-ink-2)" }}
            />
            <span
              className="text-[12px] font-semibold tracking-[0.01em]"
              style={{ color: "var(--mac-ink-1)" }}
            >
              工具库
            </span>
          </div>
          <span
            className="tabular-nums rounded-full px-1.5 py-[1px] text-[10.5px] font-medium"
            style={{
              background: "var(--mac-control-bg)",
              color: "var(--mac-ink-2)",
            }}
          >
            {filtered.length}
          </span>
        </div>

        {/* Search Field & Segmented Category Filter */}
        <div
          className="shrink-0 space-y-2 px-2.5 py-2.5"
          style={{ borderBottom: "1px solid var(--mac-divider)" }}
        >
          <div className="relative">
            <Search
              size={13}
              strokeWidth={1.8}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
              style={{ color: "var(--mac-ink-3)" }}
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索处理节点..."
              aria-label="搜索工具节点"
              className="mac-search h-[30px] w-full pr-7 pl-7.5 text-[12px]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="mac-tb-btn absolute top-1/2 right-1 flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center"
                title="清空搜索"
                aria-label="清空搜索"
              >
                <X size={11.5} strokeWidth={1.8} />
              </button>
            )}
          </div>

          {/* Recessed Segmented Scope Filter */}
          <div
            role="tablist"
            aria-label="工具分类筛选"
            className={`mac-segmented grid gap-0.5 ${
              visibleFilters.length === 7 ? "grid-cols-7" : "grid-cols-6"
            }`}
          >
            {visibleFilters.map((tab) => {
              const active = catFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => setCatFilter(tab.id)}
                  className={`mac-segmented-item h-[23px] cursor-pointer text-[11px] ${
                    active ? "is-active font-semibold" : "font-medium"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Structured Draggable Component Library List */}
        <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-2 py-2.5">
          {CATEGORY_ORDER.map((catId) => {
            const items = filtered.filter((d) => d.category === catId);
            if (items.length === 0) return null;
            const catStyle = CATEGORY_STYLES[catId];

            return (
              <div key={catId}>
                <div className="mb-1.5 flex items-center justify-between px-2">
                  <span
                    className="text-[11px] font-semibold tracking-[0.02em]"
                    style={{ color: "var(--mac-ink-2)" }}
                  >
                    {catStyle.label}
                  </span>
                  <span
                    className="tabular-nums text-[10px]"
                    style={{ color: "var(--mac-ink-3)" }}
                  >
                    {items.length}
                  </span>
                </div>

                <div className="space-y-1">
                  {items.map((def) => (
                    <div
                      key={def.kind}
                      draggable
                      onDragStart={(e) => onDragStart(e, def)}
                      onDragEnd={onDragEnd}
                      onClick={() => onQuickAdd(def.kind)}
                      className="group flex cursor-grab items-start gap-2 rounded-[7px] border border-transparent px-2 py-1.5 transition-all duration-120 hover:border-[var(--mac-divider)] hover:bg-[var(--mac-surface)] hover:shadow-[0_1px_2px_rgba(15,23,42,0.05)] active:cursor-grabbing active:scale-[0.99]"
                      title={`${def.title}：${def.shortDesc}（拖拽至画布或点击添加）`}
                    >
                      <span
                        className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] transition-colors duration-120 group-hover:bg-[var(--mac-blue-soft)] group-hover:text-[var(--mac-blue)]"
                        style={{
                          background: "var(--mac-control-bg)",
                          color: "var(--mac-ink-2)",
                        }}
                      >
                        <NodeIcon name={def.iconName} size={13.5} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div
                          className="truncate text-[12.5px] leading-tight font-medium"
                          style={{ color: "var(--mac-ink-1)" }}
                        >
                          {def.title}
                        </div>
                        <div
                          className="mt-0.5 line-clamp-2 text-[10.5px] leading-[1.35]"
                          style={{ color: "var(--mac-ink-3)" }}
                        >
                          {def.shortDesc}
                        </div>
                      </div>
                      <div className="mt-1 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-120 group-hover:opacity-100">
                        <GripVertical
                          size={12}
                          strokeWidth={1.7}
                          style={{ color: "var(--mac-ink-3)" }}
                        />
                        <Plus
                          size={12.5}
                          strokeWidth={2}
                          style={{ color: "var(--mac-blue)" }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}

          {filtered.length === 0 && (
            <div
              className="py-8 text-center text-[11.5px]"
              style={{ color: "var(--mac-ink-3)" }}
            >
              未找到匹配「{query}」的节点
            </div>
          )}
        </div>

        {/* Distinct Saved Workflows Navigation Section */}
        <div
          className="shrink-0"
          style={{ borderTop: "1px solid var(--mac-divider)" }}
        >
          <div
            className="flex h-[32px] items-center justify-between px-2.5"
            style={{
              background: "var(--mac-sidebar-header)",
              borderBottom: savedOpen ? "1px solid var(--mac-divider)" : "none",
            }}
          >
            <button
              type="button"
              onClick={() => setSavedOpen((v) => !v)}
              className="flex cursor-pointer items-center gap-1 text-[11px] font-semibold"
              style={{ color: "var(--mac-ink-2)" }}
            >
              {savedOpen ? (
                <ChevronDown size={12} strokeWidth={2} />
              ) : (
                <ChevronRight size={12} strokeWidth={2} />
              )}
              <span>已保存工作流</span>
              <span
                className="tabular-nums ml-0.5 text-[10px] font-normal"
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
                  className="mac-push-btn flex h-[22px] w-[22px] cursor-pointer items-center justify-center"
                  title="导入 JSON 工作流"
                  aria-label="导入 JSON 工作流"
                >
                  <FileUp size={11.5} strokeWidth={1.9} />
                </button>
              )}
              <button
                type="button"
                onClick={onCreateBlank}
                className="mac-push-btn flex h-[22px] w-[22px] cursor-pointer items-center justify-center"
                title="新建空白工作流"
                aria-label="新建空白工作流"
              >
                <Plus size={12.5} strokeWidth={2} />
              </button>
            </div>
          </div>

          {savedOpen && (
            <div className="max-h-[168px] space-y-1 overflow-y-auto p-2">
              {savedList.map((wf) => {
                const isCur = wf.id === activeWorkflowId;
                return (
                  <div
                    key={wf.id}
                    className="group relative flex items-center justify-between gap-1 rounded-[6px] px-2 py-1.5 transition-all duration-120"
                    style={{
                      background: isCur ? "var(--mac-surface)" : "transparent",
                      border: isCur
                        ? "1px solid var(--mac-border)"
                        : "1px solid transparent",
                      boxShadow: isCur
                        ? "0 1px 2px rgba(15, 23, 42, 0.06)"
                        : "none",
                    }}
                  >
                    {isCur && (
                      <span
                        aria-hidden="true"
                        className="absolute top-1.5 bottom-1.5 left-0 w-[2.5px] rounded-r-full"
                        style={{ background: "var(--mac-blue)" }}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => onSwitchWorkflow(wf)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                    >
                      <FileCode2
                        size={13.5}
                        strokeWidth={1.75}
                        className="shrink-0"
                        style={{
                          color: isCur ? "var(--mac-blue)" : "var(--mac-ink-2)",
                        }}
                      />
                      <span
                        className="truncate text-[12px]"
                        style={{
                          color: "var(--mac-ink-1)",
                          fontWeight: isCur ? 600 : 450,
                        }}
                      >
                        {wf.name}
                      </span>
                      {wf.starter && (
                        <span
                          className="shrink-0 rounded-full px-1.5 py-[0.5px] text-[9.5px] font-semibold"
                          style={{
                            background: "var(--mac-green-soft)",
                            color: "var(--mac-green)",
                          }}
                        >
                          入门
                        </span>
                      )}
                    </button>

                    <span
                      className="tabular-nums shrink-0 rounded-full px-1.5 text-[10px] font-semibold group-hover:hidden"
                      style={{
                        background: isCur
                          ? "var(--mac-blue-soft)"
                          : "var(--mac-control-bg)",
                        color: isCur ? "var(--mac-ink-1)" : "var(--mac-ink-2)",
                      }}
                    >
                      {wf.nodes.length}
                    </span>

                    {savedList.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteWorkflow(wf.id)}
                        className="hidden h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] hover:bg-[var(--mac-red-soft)] hover:text-[#E5484D] group-hover:flex"
                        style={{ color: "var(--mac-ink-2)" }}
                        title="删除工作流"
                        aria-label="删除工作流"
                      >
                        <Trash2 size={11.5} strokeWidth={1.75} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
