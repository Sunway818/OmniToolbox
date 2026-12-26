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
    lightBg: "rgba(46, 107, 181, 0.045)",
    lightBorder: "rgba(46, 107, 181, 0.28)",
    lightText: "#255A9C",
    lightDot: "#2E6BB5",
    darkBg: "rgba(100, 166, 240, 0.075)",
    darkBorder: "rgba(100, 166, 240, 0.34)",
    darkText: "#97C3F6",
    darkDot: "#64A6F0",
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
const StageGroupsOverlayImpl: React.FC<StageGroupsOverlayProps> = ({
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
          const w = n.measured?.width ?? n.width ?? 224;
          const h = n.measured?.height ?? n.height ?? 82;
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
            className="pointer-events-none absolute top-0 left-0 rounded-[14px]"
            style={{
              transform: `translate3d(${x}px, ${y}px, 0)`,
              width,
              height,
              background: bg,
              border: `1.25px dashed ${border}`,
              zIndex: -1,
            }}
          >
            {/* Interactive Crisp Group Header Strip (No backdrop-filter inside transformed viewport) */}
            <div
              className="nodrag nopan mac-node-float pointer-events-auto absolute top-1.5 left-2 flex max-w-[calc(100%-16px)] items-center gap-1 rounded-full px-2 py-[1px] text-[11px]"
              style={{
                borderColor: border,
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
                    name="stage-group-name"
                    aria-label="分组名称"
                    autoComplete="off"
                    autoFocus
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    onBlur={() => commitRename(group.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") commitRename(group.id);
                      if (e.key === "Escape") setEditingId(null);
                    }}
                    className="w-[120px] rounded bg-transparent px-1 text-[11px] font-semibold focus-visible:ring-2 focus-visible:ring-[var(--mac-blue)]"
                    style={{ color: "var(--mac-ink-1)" }}
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => commitRename(group.id)}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full hover:bg-[var(--mac-hover)]"
                    title="保存分组名称"
                    aria-label="保存分组名称"
                  >
                    <Check size={11.5} strokeWidth={2.2} aria-hidden="true" />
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
                className="tabular-nums rounded-full px-1.5 text-[11px] font-medium"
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
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full opacity-75 transition-opacity hover:bg-[var(--mac-hover)] hover:opacity-100"
                    title="重命名阶段分组"
                    aria-label="重命名阶段分组"
                  >
                    <Pencil size={11} strokeWidth={1.9} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveGroup(group.id);
                    }}
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full opacity-75 transition-opacity hover:bg-[var(--mac-red-soft)] hover:text-[var(--mac-red)] hover:opacity-100"
                    title="解散此视觉分组（保留节点）"
                    aria-label="解散分组"
                  >
                    <Ungroup size={11.5} strokeWidth={1.9} aria-hidden="true" />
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

export const StageGroupsOverlay = React.memo(StageGroupsOverlayImpl);
