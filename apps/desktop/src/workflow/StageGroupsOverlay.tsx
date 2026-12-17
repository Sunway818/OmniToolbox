import React, { useState } from "react";
import { ViewportPortal } from "@xyflow/react";
import { Check, Pencil, Ungroup } from "lucide-react";
import type { StageGroupColor, WorkflowNode, WorkflowStageGroup } from "./types";

interface StageGroupsOverlayProps {
  groups: WorkflowStageGroup[];
  nodes: WorkflowNode[];
  darkMode: boolean;
  onSelectGroupNodes: (nodeIds: string[]) => void;
  onRenameGroup: (groupId: string, title: string) => void;
  onCycleGroupColor: (groupId: string) => void;
  onRemoveGroup: (groupId: string) => void;
}

const GROUP_PALETTE: Record<
  StageGroupColor,
  {
    lightBg: string;
    lightBorder: string;
    lightText: string;
    lightDot: string;
    darkBg: string;
    darkBorder: string;
    darkText: string;
    darkDot: string;
  }
> = {
  sage: {
    lightBg: "rgba(45, 102, 82, 0.045)",
    lightBorder: "rgba(45, 102, 82, 0.28)",
    lightText: "#245342",
    lightDot: "#2D6652",
    darkBg: "rgba(109, 179, 154, 0.07)",
    darkBorder: "rgba(109, 179, 154, 0.34)",
    darkText: "#8FD0B9",
    darkDot: "#6DB39A",
  },
  amber: {
    lightBg: "rgba(179, 118, 42, 0.05)",
    lightBorder: "rgba(179, 118, 42, 0.30)",
    lightText: "#8F5A18",
    lightDot: "#B3762A",
    darkBg: "rgba(224, 169, 96, 0.075)",
    darkBorder: "rgba(224, 169, 96, 0.34)",
    darkText: "#EAC186",
    darkDot: "#E0A960",
  },
  slate: {
    lightBg: "rgba(74, 114, 152, 0.05)",
    lightBorder: "rgba(74, 114, 152, 0.30)",
    lightText: "#365878",
    lightDot: "#4A7298",
    darkBg: "rgba(114, 160, 204, 0.075)",
    darkBorder: "rgba(114, 160, 204, 0.34)",
    darkText: "#9BC2E6",
    darkDot: "#72A0CC",
  },
  plum: {
    lightBg: "rgba(137, 68, 171, 0.045)",
    lightBorder: "rgba(137, 68, 171, 0.28)",
    lightText: "#6E338C",
    lightDot: "#8944AB",
    darkBg: "rgba(191, 90, 242, 0.075)",
    darkBorder: "rgba(191, 90, 242, 0.32)",
    darkText: "#D49CF2",
    darkDot: "#BF5AF2",
  },
};

export const STAGE_GROUP_COLOR_ORDER: StageGroupColor[] = [
  "sage",
  "amber",
  "slate",
  "plum",
];

/**
 * Non-invasive React Flow ViewportPortal layer that visually frames logical stage groups
 * around their member nodes and automatically follows dragging, auto-layout, and TB/LR switches.
 */
export const StageGroupsOverlay: React.FC<StageGroupsOverlayProps> = ({
  groups,
  nodes,
  darkMode,
  onSelectGroupNodes,
  onRenameGroup,
  onCycleGroupColor,
  onRemoveGroup,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");

  if (groups.length === 0) return null;

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  const commitRename = (groupId: string) => {
    const clean = draftTitle.trim();
    if (clean) {
      onRenameGroup(groupId, clean);
    }
    setEditingId(null);
  };

  return (
    <ViewportPortal>
      {groups.map((group) => {
        const members = group.nodeIds
          .map((id) => nodeMap.get(id))
          .filter((n): n is WorkflowNode => Boolean(n));
        if (members.length === 0) return null;

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const n of members) {
          const w = n.measured?.width ?? n.width ?? 212;
          const h = n.measured?.height ?? n.height ?? 108;
          if (n.position.x < minX) minX = n.position.x;
          if (n.position.y < minY) minY = n.position.y;
          if (n.position.x + w > maxX) maxX = n.position.x + w;
          if (n.position.y + h > maxY) maxY = n.position.y + h;
        }

        const padX = 18;
        const padTop = 30;
        const padBottom = 12;
        const x = minX - padX;
        const y = minY - padTop;
        const width = maxX - minX + padX * 2;
        const height = maxY - minY + padTop + padBottom;

        const pal = GROUP_PALETTE[group.color] || GROUP_PALETTE.sage;
        const bg = darkMode ? pal.darkBg : pal.lightBg;
        const border = darkMode ? pal.darkBorder : pal.lightBorder;
        const text = darkMode ? pal.darkText : pal.lightText;
        const dot = darkMode ? pal.darkDot : pal.lightDot;
        const isEditing = editingId === group.id;

        return (
          <div
            key={group.id}
            data-stage-group={group.id}
            className="pointer-events-none absolute rounded-[14px] transition-[left,top,width,height] duration-150"
            style={{
              left: x,
              top: y,
              width,
              height,
              background: bg,
              border: `1.25px dashed ${border}`,
              zIndex: -1,
            }}
          >
            {/* Interactive Group Header Strip */}
            <div
              className="nodrag nopan pointer-events-auto absolute top-1.5 left-2 flex max-w-[calc(100%-16px)] items-center gap-1 rounded-full px-2 py-[1px] text-[10.5px] shadow-xs"
              style={{
                background: "var(--mac-surface)",
                border: `1px solid ${border}`,
                color: text,
              }}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCycleGroupColor(group.id);
                }}
                className="h-2.5 w-2.5 shrink-0 cursor-pointer rounded-full transition-transform hover:scale-125"
                style={{ background: dot }}
                title="点击切换分组色标"
                aria-label="切换分组色标"
              />

              {isEditing ? (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    autoFocus
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    onBlur={() => commitRename(group.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename(group.id);
                      if (e.key === "Escape") setEditingId(null);
                    }}
                    className="w-[120px] bg-transparent text-[11px] font-semibold focus:outline-none"
                    style={{ color: "var(--mac-ink-1)" }}
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => commitRename(group.id)}
                    className="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--mac-hover)]"
                    title="保存分组名称"
                  >
                    <Check size={10.5} strokeWidth={2.2} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectGroupNodes(members.map((m) => m.id));
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setDraftTitle(group.title);
                    setEditingId(group.id);
                  }}
                  className="max-w-[160px] cursor-pointer truncate font-semibold hover:underline"
                  title={`点击全选「${group.title}」内 ${members.length} 个节点（双击重命名）`}
                >
                  {group.title}
                </button>
              )}

              <span
                className="tabular-nums rounded-full px-1 text-[9.5px] font-medium opacity-75"
                style={{ background: bg }}
              >
                {members.length}
              </span>

              {!isEditing && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDraftTitle(group.title);
                      setEditingId(group.id);
                    }}
                    className="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full opacity-65 transition-opacity hover:bg-[var(--mac-hover)] hover:opacity-100"
                    title="重命名阶段分组"
                    aria-label="重命名阶段分组"
                  >
                    <Pencil size={10} strokeWidth={1.9} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveGroup(group.id);
                    }}
                    className="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full opacity-65 transition-opacity hover:bg-[var(--mac-red-soft)] hover:text-[#E5484D] hover:opacity-100"
                    title="解散此视觉分组（保留节点）"
                    aria-label="解散分组"
                  >
                    <Ungroup size={10.5} strokeWidth={1.9} />
                  </button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </ViewportPortal>
  );
};
