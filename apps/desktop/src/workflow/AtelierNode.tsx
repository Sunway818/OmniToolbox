import React, { useContext, useEffect } from "react";
import {
  Handle,
  Position,
  type NodeProps,
  useUpdateNodeInternals,
} from "@xyflow/react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  Power,
  SkipForward,
  Trash2,
  X,
} from "lucide-react";
import { useAppStore } from "../stores/useAppStore";
import { NodeActionsContext } from "./NodeActionsContext";
import { NodeIcon } from "./NodeIcon";
import {
  CATEGORY_STYLES,
  getEffectiveOutputType,
  isPortCompatible,
  MEDIA_LABELS,
  NODE_DEF_MAP,
} from "./nodeRegistry";
import type { NodeVisualState, WorkflowNode } from "./types";
import { getUploadedFilesFromNode } from "./validation";

/**
 * Apple Shortcuts-inspired Workflow Action Block with:
 * - Vertical (TB) & Horizontal (LR) direction-aware ports
 * - Unified 8-state visual feedback (unconfigured, idle, ready, running, success, failed, skipped, disabled)
 * - Non-color-only live port compatibility indicators during wire dragging
 */
export const AtelierNode: React.FC<NodeProps<WorkflowNode>> = ({
  id,
  data,
  selected,
}) => {
  const isDark = useAppStore((s) => s.darkMode);
  const ctx = useContext(NodeActionsContext);
  const updateNodeInternals = useUpdateNodeInternals();
  const def = NODE_DEF_MAP[data.kind];

  useEffect(() => {
    updateNodeInternals(id);
  }, [id, ctx.layoutDirection, updateNodeInternals]);

  if (!def) return null;

  const isVertical = ctx.layoutDirection === "TB";
  const runtime = ctx.runtimeMap[id];
  const statusInfo = ctx.statusMap[id];
  const nodeIssues = ctx.validationMap[id] || [];
  const firstErrorIssue = nodeIssues.find((i) => i.severity === "error");
  const firstWarnIssue = nodeIssues.find((i) => i.severity === "warning");

  const isDisabled = Boolean(data.disabled);
  const visualState: NodeVisualState =
    statusInfo?.state || (isDisabled ? "disabled" : "ready");

  const catStyle = CATEGORY_STYLES[def.category];
  const accentColor = isDark ? catStyle.darkAccent : catStyle.accent;
  const summaryText = def.summarizeInline(data.params || {});
  const outType = getEffectiveOutputType(def, data.params || {});
  const uploadedFiles =
    data.kind === "file_input" ? getUploadedFilesFromNode({ id, data } as WorkflowNode) : [];

  // Live wire-drag port compatibility calculation
  const isConnectingOther =
    Boolean(ctx.connectingFrom) && ctx.connectingFrom!.nodeId !== id;
  const canReceiveWire = Boolean(def.inputType) && !isDisabled;
  const isWireCompatible =
    isConnectingOther &&
    canReceiveWire &&
    isPortCompatible(ctx.connectingFrom!.outType, def.inputType);
  const isWireIncompatible =
    isConnectingOther && (!canReceiveWire || !isWireCompatible);

  const errorText =
    visualState === "failed"
      ? runtime?.error || statusInfo?.detail || "节点执行失败"
      : firstErrorIssue?.message;

  const borderStyle = isWireCompatible
    ? "1.75px dashed var(--mac-blue)"
    : selected
      ? "1.75px solid var(--mac-blue)"
      : visualState === "running"
        ? "1.75px solid var(--mac-blue)"
        : visualState === "failed" || Boolean(firstErrorIssue)
          ? "1.5px solid var(--mac-red)"
          : visualState === "unconfigured"
            ? "1.25px solid rgba(217, 130, 0, 0.58)"
            : visualState === "success"
              ? "1.25px solid rgba(48, 164, 108, 0.55)"
              : visualState === "disabled"
                ? "1px dashed var(--mac-border-strong)"
                : "1px solid var(--mac-border)";

  const cardOpacity = isWireIncompatible
    ? 0.45
    : visualState === "disabled"
      ? 0.48
      : visualState === "skipped"
        ? 0.64
        : 1;

  const renderStatusBadge = () => {
    if (visualState === "running") {
      return (
        <span
          className="tabular-nums inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-[1px] text-[10px] font-semibold"
          style={{
            background: "var(--mac-blue-soft)",
            color: "var(--mac-blue)",
          }}
        >
          <Loader2 size={11} strokeWidth={2.2} className="animate-spin" />
          {typeof runtime?.progress === "number" && runtime.progress > 0
            ? `${Math.round(runtime.progress)}%`
            : "运行"}
        </span>
      );
    }
    if (visualState === "success") {
      return (
        <span
          className="tabular-nums inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-[1px] text-[10px] font-semibold"
          style={{
            background: "var(--mac-green-soft)",
            color: "var(--mac-green)",
          }}
          title={
            runtime?.elapsedSec !== undefined
              ? `执行成功 · 用时 ${runtime.elapsedSec}s`
              : "执行成功"
          }
        >
          <CheckCircle2 size={11.5} strokeWidth={2} />
          {runtime?.elapsedSec !== undefined ? `${runtime.elapsedSec}s` : "完成"}
        </span>
      );
    }
    if (visualState === "failed") {
      return (
        <span
          className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[10px] font-semibold"
          style={{
            background: "var(--mac-red-soft)",
            color: "var(--mac-red)",
          }}
          title={errorText || "执行失败，点击查看错误信息"}
        >
          <AlertCircle size={11} strokeWidth={2} />
          失败
        </span>
      );
    }
    if (visualState === "unconfigured") {
      return (
        <span
          className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[10px] font-medium"
          style={{
            background: "var(--mac-orange-soft)",
            color: "var(--mac-orange)",
          }}
          title={statusInfo?.detail || "缺少必要配置，点击在右侧检查器中设置"}
        >
          <AlertTriangle size={10.5} strokeWidth={2} />
          未配置
        </span>
      );
    }
    if (visualState === "idle") {
      return (
        <span
          className="inline-flex shrink-0 items-center gap-0.5 text-[10px]"
          style={{ color: "var(--mac-ink-3)" }}
          title={statusInfo?.detail || "等待运行"}
        >
          <Clock size={11} strokeWidth={1.8} />
        </span>
      );
    }
    if (visualState === "skipped") {
      return (
        <span
          className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[10px]"
          style={{
            background: "var(--mac-control-bg)",
            color: "var(--mac-ink-3)",
          }}
        >
          <SkipForward size={10.5} strokeWidth={1.8} />
          跳过
        </span>
      );
    }
    if (visualState === "disabled") {
      return (
        <span
          className="shrink-0 rounded-full px-1.5 py-[1px] text-[10px]"
          style={{
            background: "var(--mac-control-bg)",
            color: "var(--mac-ink-3)",
          }}
        >
          禁用
        </span>
      );
    }
    if (firstWarnIssue) {
      return (
        <AlertTriangle
          size={12}
          strokeWidth={1.85}
          className="shrink-0"
          style={{ color: "var(--mac-orange)" }}
        />
      );
    }
    // Ready state: clean normal node without extra decoration
    return null;
  };

  const portCompatBadgePos = isVertical
    ? "top-[-22px] left-1/2 -translate-x-1/2"
    : "left-[-74px] top-1/2 -translate-y-1/2";

  return (
    <div
      className="group relative w-[212px] rounded-[9px] transition-[border-color,box-shadow,opacity] duration-120 select-none"
      style={{
        background: "var(--mac-surface)",
        border: borderStyle,
        opacity: cardOpacity,
        boxShadow: isWireCompatible
          ? "0 0 0 3px var(--mac-blue-soft)"
          : selected
            ? "var(--mac-node-selected)"
            : "var(--mac-node-shadow)",
      }}
    >
      {/* Non-Color-Only Live Wire Compatibility Pill */}
      {isWireCompatible && (
        <div
          className={`pointer-events-none absolute z-30 inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap shadow-sm ${portCompatBadgePos}`}
          style={{
            background: "var(--mac-blue)",
            color: "#ffffff",
          }}
        >
          <Check size={10} strokeWidth={2.5} />
          <span>可连接</span>
        </div>
      )}
      {isWireIncompatible && def.inputType && !isDisabled && (
        <div
          className={`pointer-events-none absolute z-30 inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap shadow-sm ${portCompatBadgePos}`}
          style={{
            background: "var(--mac-surface)",
            border: "1px solid var(--mac-red)",
            color: "var(--mac-red)",
          }}
        >
          <X size={10} strokeWidth={2.5} />
          <span>类型不兼容</span>
        </div>
      )}

      {/* Top Input Port (Vertical TB mode) */}
      {def.inputType && isVertical && (
        <Handle
          type="target"
          position={Position.Top}
          className={`mac-handle-in ${isWireCompatible ? "is-compatible" : ""}`}
          style={{ top: -5, left: "50%" }}
          title={`输入端口：接收 ${MEDIA_LABELS[def.inputType]}${def.multiInput ? "（支持多路汇入）" : ""}`}
        />
      )}

      {/* Left Input Port (Horizontal LR mode) */}
      {def.inputType && !isVertical && (
        <Handle
          type="target"
          position={Position.Left}
          className={`mac-handle-in ${isWireCompatible ? "is-compatible" : ""}`}
          style={{ left: -5, top: "50%" }}
          title={`输入端口：接收 ${MEDIA_LABELS[def.inputType]}${def.multiInput ? "（支持多路汇入）" : ""}`}
        />
      )}

      {/* Action Block Header */}
      <div className="relative flex items-center justify-between gap-1.5 px-3 pt-2.5 pb-1">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            aria-hidden="true"
            className="h-3.5 w-[2.5px] shrink-0 rounded-full"
            style={{ background: accentColor, opacity: 0.9 }}
          />
          <span
            className="flex shrink-0 items-center justify-center"
            style={{ color: accentColor }}
          >
            <NodeIcon name={def.iconName} size={14} />
          </span>
          <span
            className="truncate text-[13px] leading-tight font-medium tracking-[-0.01em]"
            style={{ color: "var(--mac-ink-1)" }}
          >
            {data.label || def.title}
          </span>
        </div>

        {renderStatusBadge()}

        {/* Hover Actions Overlay */}
        <div
          className="pointer-events-none absolute top-1.5 right-2 flex items-center gap-0.5 rounded-[5px] px-0.5 py-0.5 opacity-0 transition-opacity duration-120 group-hover:pointer-events-auto group-hover:opacity-100"
          style={{
            background: "var(--mac-surface)",
            boxShadow: "-6px 0 10px var(--mac-surface)",
          }}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              ctx.onDuplicate(id);
            }}
            className="nodrag mac-tb-btn flex h-5 w-5 cursor-pointer items-center justify-center"
            title="复制节点 (Ctrl+D)"
          >
            <Copy size={11.5} strokeWidth={1.65} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              ctx.onToggleDisable(id);
            }}
            className="nodrag mac-tb-btn flex h-5 w-5 cursor-pointer items-center justify-center"
            style={{
              color: isDisabled ? "var(--mac-orange)" : undefined,
            }}
            title={isDisabled ? "启用节点" : "禁用节点"}
          >
            <Power size={11.5} strokeWidth={1.65} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              ctx.onDelete(id);
            }}
            className="nodrag mac-tb-btn flex h-5 w-5 cursor-pointer items-center justify-center hover:!text-[#E5484D]"
            title="删除节点 (Delete)"
          >
            <Trash2 size={11.5} strokeWidth={1.65} />
          </button>
        </div>
      </div>

      {/* Essential Compact Body Summary */}
      <div className="px-3 pt-0.5 pb-2">
        <div
          className="tabular-nums truncate pl-[10.5px] text-[11.5px] leading-snug"
          style={{ color: "var(--mac-ink-2)" }}
          title={summaryText}
        >
          {summaryText}
        </div>

        {visualState === "running" && runtime?.message && (
          <div
            className="mt-1 truncate pl-[10.5px] text-[10.5px]"
            style={{ color: "var(--mac-blue)" }}
            title={runtime.message}
          >
            {runtime.message}
          </div>
        )}

        {errorText && (
          <div
            className="mt-1 truncate pl-[10.5px] text-[10.5px] font-medium"
            style={{ color: "var(--mac-red)" }}
            title={errorText}
          >
            {errorText}
          </div>
        )}
      </div>

      {/* Endpoint & File Count Metadata Row */}
      <div
        className="relative flex h-[25px] items-center justify-between overflow-hidden rounded-b-[8px] px-3 text-[10.5px]"
        style={{
          background: "var(--mac-surface-subtle)",
          borderTop: "1px solid var(--mac-divider)",
          color: "var(--mac-ink-2)",
        }}
      >
        <span className="truncate">
          {data.kind === "file_input"
            ? uploadedFiles.length > 0
              ? `已选 ${uploadedFiles.length} 文件`
              : "输入起点"
            : def.inputType
              ? `入 ${MEDIA_LABELS[def.inputType]}${def.multiInput ? "+" : ""}`
              : "输入起点"}
        </span>
        <span className="tabular-nums truncate">
          {runtime?.outputs && runtime.outputs.length > 0
            ? `产物 ${runtime.outputs.length}`
            : outType
              ? `出 ${MEDIA_LABELS[outType]}`
              : "输出终点"}
        </span>

        {/* Thin 2px real SSE execution progress strip while running */}
        {visualState === "running" && (
          <div
            className="absolute right-0 bottom-0 left-0 h-[2px]"
            style={{ background: "var(--mac-blue-soft)" }}
          >
            <div
              className="h-full transition-[width] duration-200"
              style={{
                background: "var(--mac-blue)",
                width: `${Math.max(8, Math.min(100, runtime?.progress || 12))}%`,
              }}
            />
          </div>
        )}
      </div>

      {/* Bottom Output Port (Vertical TB mode) */}
      {outType && isVertical && (
        <Handle
          type="source"
          position={Position.Bottom}
          className="mac-handle-out"
          style={{ bottom: -5, left: "50%" }}
          title={`输出端口：产出 ${MEDIA_LABELS[outType]}（拖拽连线到目标节点）`}
        />
      )}

      {/* Right Output Port (Horizontal LR mode) */}
      {outType && !isVertical && (
        <Handle
          type="source"
          position={Position.Right}
          className="mac-handle-out"
          style={{ right: -5, top: "50%" }}
          title={`输出端口：产出 ${MEDIA_LABELS[outType]}（拖拽连线到目标节点）`}
        />
      )}
    </div>
  );
};
