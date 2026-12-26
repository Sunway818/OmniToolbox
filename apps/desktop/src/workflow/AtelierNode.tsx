import React, { useContext, useEffect, useState } from "react";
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
  Plus,
  Power,
  SkipForward,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useAppStore } from "../stores/useAppStore";
import { extractFilesFromDataTransfer } from "../utils/fileDropHelpers";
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
const AtelierNodeImpl: React.FC<NodeProps<WorkflowNode>> = ({
  id,
  data,
  selected,
}) => {
  const isDark = useAppStore((s) => s.darkMode);
  const ctx = useContext(NodeActionsContext);
  const updateNodeInternals = useUpdateNodeInternals();
  const [fileDropHover, setFileDropHover] = useState(false);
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

  const isAwaitingSourceFile =
    data.kind === "file_input" &&
    uploadedFiles.length === 0 &&
    !isDisabled &&
    visualState === "unconfigured";

  const borderStyle = fileDropHover
    ? "2px dashed var(--mac-blue)"
    : isWireCompatible
      ? "1.75px dashed var(--mac-blue)"
      : selected
        ? "1.75px solid var(--mac-blue)"
        : visualState === "running"
          ? "1.75px solid var(--mac-blue)"
          : visualState === "failed" || Boolean(firstErrorIssue)
            ? "1.5px solid var(--mac-red)"
            : isAwaitingSourceFile
              ? "1.25px dashed var(--mac-orange-border)"
              : visualState === "unconfigured"
                ? "1.25px solid var(--mac-orange-border)"
                : visualState === "success"
                  ? "1.25px solid var(--mac-green-border)"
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
          role="status"
          aria-live="polite"
          className="tabular-nums inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-[1px] text-[11px] font-semibold"
          style={{
            background: "var(--mac-blue-soft)",
            color: "var(--mac-blue)",
          }}
        >
          <Loader2 size={11} strokeWidth={2.2} className="animate-spin" aria-hidden="true" />
          {typeof runtime?.progress === "number" && runtime.progress > 0
            ? `${Math.round(runtime.progress)}%`
            : "运行"}
        </span>
      );
    }
    if (visualState === "success") {
      return (
        <span
          role="status"
          aria-live="polite"
          className="tabular-nums inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-[1px] text-[11px] font-semibold"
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
          <CheckCircle2 size={11.5} strokeWidth={2} aria-hidden="true" />
          {runtime?.elapsedSec !== undefined ? `${runtime.elapsedSec}s` : "完成"}
        </span>
      );
    }
    if (visualState === "failed") {
      return (
        <span
          role="status"
          aria-live="polite"
          className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[11px] font-semibold"
          style={{
            background: "var(--mac-red-soft)",
            color: "var(--mac-red)",
          }}
          title={errorText || "执行失败，点击查看错误信息"}
        >
          <AlertCircle size={11} strokeWidth={2} aria-hidden="true" />
          失败
        </span>
      );
    }
    if (visualState === "unconfigured") {
      if (isAwaitingSourceFile) {
        return (
          <span
            className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[11px] font-medium"
            style={{
              background: "var(--mac-orange-soft)",
              color: "var(--mac-orange)",
            }}
            title="点击底部导入区、双击卡片或拖入文件即可导入"
          >
            <Upload size={10.5} strokeWidth={2.1} aria-hidden="true" />
            待导入
          </span>
        );
      }
      return (
        <span
          className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[11px] font-medium"
          style={{
            background: "var(--mac-orange-soft)",
            color: "var(--mac-orange)",
          }}
          title={statusInfo?.detail || "缺少必要配置，点击在右侧检查器中设置"}
        >
          <AlertTriangle size={10.5} strokeWidth={2} aria-hidden="true" />
          未配置
        </span>
      );
    }
    if (visualState === "idle") {
      return (
        <span
          role="img"
          aria-label={statusInfo?.detail || "等待运行"}
          className="inline-flex shrink-0 items-center gap-0.5 text-[11px]"
          style={{ color: "var(--mac-ink-3)" }}
          title={statusInfo?.detail || "等待运行"}
        >
          <Clock size={11} strokeWidth={1.8} aria-hidden="true" />
        </span>
      );
    }
    if (visualState === "skipped") {
      return (
        <span
          className="inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[11px]"
          style={{
            background: "var(--mac-control-bg)",
            color: "var(--mac-ink-3)",
          }}
        >
          <SkipForward size={10.5} strokeWidth={1.8} aria-hidden="true" />
          跳过
        </span>
      );
    }
    if (visualState === "disabled") {
      return (
        <span
          className="shrink-0 rounded-full px-1.5 py-[1px] text-[11px]"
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
        <span
          role="img"
          aria-label={firstWarnIssue.message || "节点配置警告"}
          title={firstWarnIssue.message || "节点配置警告"}
          className="inline-flex shrink-0 items-center"
        >
          <AlertTriangle
            size={12}
            strokeWidth={1.85}
            aria-hidden="true"
            style={{ color: "var(--mac-orange)" }}
          />
        </span>
      );
    }
    // Ready state: clean normal node without extra decoration
    return null;
  };

  const portCompatBadgePos = isVertical
    ? "top-[-22px] left-1/2 -translate-x-1/2"
    : "left-[-74px] top-1/2 -translate-y-1/2";

  const handleNodeDragOver = (e: React.DragEvent) => {
    if (data.kind !== "file_input" || isDisabled) return;
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!fileDropHover) setFileDropHover(true);
  };

  const handleNodeDragLeave = (e: React.DragEvent) => {
    if (!fileDropHover) return;
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setFileDropHover(false);
    }
  };

  const handleNodeDrop = (e: React.DragEvent) => {
    if (data.kind !== "file_input" || isDisabled) return;
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    setFileDropHover(false);
    const dropped = extractFilesFromDataTransfer(e.dataTransfer);
    if (dropped.length > 0) {
      ctx.onDropFilesToNode(id, dropped);
    }
  };

  const hasOutgoingEdges = (ctx.outgoingCountMap[id] ?? 0) > 0;
  const idleFlowLabel =
    def.inputType && outType
      ? `${def.multiInput ? "多路" : ""}${MEDIA_LABELS[def.inputType]} → ${MEDIA_LABELS[outType]}`
      : def.inputType
        ? `${MEDIA_LABELS[def.inputType]} → 导出交付`
        : `输出 ${outType ? MEDIA_LABELS[outType] : "文件"}`;
  const omitRedundantCategory = idleFlowLabel.includes(catStyle.label);

  return (
    <div
      onDragOver={handleNodeDragOver}
      onDragLeave={handleNodeDragLeave}
      onDrop={handleNodeDrop}
      onDoubleClick={(e) => {
        if (data.kind === "file_input" && !isDisabled) {
          e.stopPropagation();
          ctx.onPickFilesForNode(id);
        }
      }}
      className="group relative flex h-[82px] w-[224px] flex-col rounded-[13px] transition-[border-color,box-shadow,opacity] duration-150 select-none"
      style={{
        background: fileDropHover ? "var(--mac-blue-soft)" : "var(--mac-surface)",
        border: borderStyle,
        opacity: cardOpacity,
        boxShadow:
          fileDropHover || isWireCompatible
            ? "0 0 0 3px var(--mac-blue-soft)"
            : selected
              ? "var(--mac-node-selected)"
              : "var(--mac-node-shadow)",
      }}
    >
      {fileDropHover && (
        <div
          className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center rounded-[12px] text-[11.5px] font-semibold backdrop-blur-[2px]"
          style={{
            background: "var(--mac-blue-soft)",
            color: "var(--mac-blue)",
          }}
        >
          松手导入到此节点
        </div>
      )}
      {/* Floating Edge Quick-Action Pill (≥24px targets; GPU-light without nested backdrop-filter) */}
      <div className="mac-node-float pointer-events-none absolute -top-3.5 right-2 z-20 flex origin-bottom scale-95 items-center gap-0.5 rounded-full px-1 py-0.5 opacity-0 transition-[opacity,transform] duration-150 group-hover:pointer-events-auto group-hover:scale-100 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:scale-100 group-focus-within:opacity-100">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            ctx.onDuplicate(id);
          }}
          className="nodrag mac-tb-btn flex h-[24px] w-[24px] cursor-pointer items-center justify-center rounded-full"
          title="复制节点 (Ctrl+D)"
          aria-label="复制节点"
        >
          <Copy size={11.5} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            ctx.onToggleDisable(id);
          }}
          className="nodrag mac-tb-btn flex h-[24px] w-[24px] cursor-pointer items-center justify-center rounded-full"
          style={{
            color: isDisabled ? "var(--mac-orange)" : undefined,
          }}
          title={isDisabled ? "启用节点" : "禁用节点"}
          aria-label={isDisabled ? "启用节点" : "禁用节点"}
        >
          <Power size={11.5} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            ctx.onDelete(id);
          }}
          className="nodrag mac-tb-btn flex h-[24px] w-[24px] cursor-pointer items-center justify-center rounded-full hover:!bg-[var(--mac-red-soft)] hover:!text-[var(--mac-red)]"
          title="删除节点 (Delete)"
          aria-label="删除节点"
        >
          <Trash2 size={11.5} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      {/* Non-Color-Only Live Wire Compatibility Pill */}
      {isWireCompatible && (
        <div
          className={`pointer-events-none absolute z-30 inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap shadow-sm ${portCompatBadgePos}`}
          style={{
            background: "var(--mac-blue)",
            color: "#ffffff",
          }}
        >
          <Check size={10.5} strokeWidth={2.5} aria-hidden="true" />
          <span>可连接</span>
        </div>
      )}
      {isWireIncompatible && def.inputType && !isDisabled && (
        <div
          className={`pointer-events-none absolute z-30 inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap shadow-sm ${portCompatBadgePos}`}
          style={{
            background: "var(--mac-surface)",
            border: "1px solid var(--mac-red)",
            color: "var(--mac-red)",
          }}
        >
          <X size={10.5} strokeWidth={2.5} aria-hidden="true" />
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

      {/* Apple Shortcuts-Style Action Block Body (Locked 56px height for uniform 224×82px footprint) */}
      <div className="relative flex h-[56px] shrink-0 items-center gap-2.5 px-3">
        <span
          aria-hidden="true"
          className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[7px]"
          style={{
            background: accentColor,
            color: "#ffffff",
            boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.24)",
          }}
        >
          <NodeIcon name={def.iconName} size={14} />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <span
              className="truncate text-[13px] leading-tight font-semibold tracking-[-0.01em]"
              style={{ color: "var(--mac-ink-1)" }}
            >
              {data.label || def.title}
            </span>
            {renderStatusBadge()}
          </div>

          <div
            aria-live="polite"
            className="tabular-nums mt-0.5 truncate text-[11px] leading-snug"
            style={{
              color: errorText
                ? "var(--mac-red)"
                : visualState === "running" && runtime?.message
                  ? "var(--mac-blue)"
                  : "var(--mac-ink-2)",
            }}
            title={errorText || (visualState === "running" ? runtime?.message : undefined) || summaryText}
          >
            {errorText
              ? errorText
              : visualState === "running" && runtime?.message
                ? runtime.message
                : summaryText}
          </div>
        </div>
      </div>

      {/* Uniform 24px Recessed Footer Strip (Zero-friction direct canvas import for file_input) */}
      {data.kind === "file_input" && !isDisabled ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            ctx.onPickFilesForNode(id);
          }}
          className="nodrag nopan relative flex h-[24px] w-full shrink-0 cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-b-[12px] px-3 text-left text-[11px] transition-colors hover:bg-[var(--mac-blue-soft)]"
          style={{
            background: "var(--mac-surface-subtle)",
            borderTop: "1px solid var(--mac-divider)",
            color: uploadedFiles.length > 0 ? "var(--mac-ink-2)" : "var(--mac-blue)",
          }}
          title={uploadedFiles.length > 0 ? "点击继续添加或更换本地文件" : "点击选择本地文件，或直接将文件拖到此节点上"}
          aria-label={uploadedFiles.length > 0 ? `更换或追加 ${data.label} 的本地文件` : `为 ${data.label} 导入本地文件`}
        >
          <span className="tabular-nums truncate font-medium">
            {uploadedFiles.length > 0
              ? `已选 ${uploadedFiles.length} 个文件`
              : "点击导入或拖入文件"}
          </span>
          <span
            className="tabular-nums shrink-0 font-semibold"
            style={{
              color: uploadedFiles.length > 0 ? "var(--mac-blue)" : "var(--mac-orange)",
            }}
          >
            {uploadedFiles.length > 0 ? "追加" : "待导入"}
          </span>
        </button>
      ) : (
        <div
          className="relative flex h-[24px] shrink-0 items-center justify-between gap-2 overflow-hidden rounded-b-[12px] px-3 text-[11px]"
          style={{
            background: "var(--mac-surface-subtle)",
            borderTop: "1px solid var(--mac-divider)",
            color: "var(--mac-ink-3)",
          }}
        >
          <span
            className="tabular-nums truncate"
            style={{
              color:
                visualState === "running"
                  ? "var(--mac-blue)"
                  : visualState === "failed"
                    ? "var(--mac-red)"
                    : runtime?.outputs && runtime.outputs.length > 0
                      ? "var(--mac-ink-2)"
                      : "var(--mac-ink-3)",
            }}
          >
            {visualState === "running"
              ? "正在执行…"
              : visualState === "failed"
                ? "执行异常"
                : runtime?.outputs && runtime.outputs.length > 0
                  ? `已产出 ${runtime.outputs.length} 个文件`
                  : idleFlowLabel}
          </span>

          {runtime?.outputs && runtime.outputs.length > 0 ? (
            <span
              className="tabular-nums shrink-0 font-medium"
              style={{ color: "var(--mac-green)" }}
            >
              可预览
            </span>
          ) : !omitRedundantCategory ? (
            <span className="shrink-0 font-medium">
              {catStyle.label}
            </span>
          ) : null}

          {/* Thin 2px real SSE execution progress strip while running */}
          {visualState === "running" && (
            <div
              role="progressbar"
              aria-label="节点执行进度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(Math.max(0, Math.min(100, runtime?.progress || 0)))}
              className="absolute right-0 bottom-0 left-0 h-[2px]"
              style={{ background: "var(--mac-blue-soft)" }}
            >
              <div
                className="h-full w-full origin-left transition-transform duration-200"
                style={{
                  background: "var(--mac-blue)",
                  transform: `scaleX(${Math.max(8, Math.min(100, runtime?.progress || 12)) / 100})`,
                }}
              />
            </div>
          )}
        </div>
      )}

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

      {/* Quick-Append Compatible Downstream Node Trigger (≥24px target; offset when node has outgoing edges so it never sits on top of the wire) */}
      {outType && !isDisabled && !ctx.connectingFrom && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            ctx.onOpenQuickAppend(id, {
              x: isVertical ? rect.left + rect.width / 2 : rect.right + 8,
              y: isVertical ? rect.bottom + 6 : rect.top + rect.height / 2,
            });
          }}
          className={`nodrag nopan mac-node-float absolute z-20 flex h-[24px] w-[24px] cursor-pointer items-center justify-center rounded-full transition-[opacity,transform] duration-150 hover:scale-110 active:scale-95 ${
            selected
              ? "opacity-100"
              : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100"
          } ${
            isVertical
              ? hasOutgoingEdges
                ? "bottom-[-28px] left-[calc(50%+26px)] -translate-x-1/2"
                : "bottom-[-28px] left-1/2 -translate-x-1/2"
              : hasOutgoingEdges
                ? "right-[-28px] top-[calc(50%+24px)] -translate-y-1/2"
                : "right-[-28px] top-1/2 -translate-y-1/2"
          }`}
          style={{
            borderColor: "var(--mac-blue)",
            color: "var(--mac-blue)",
          }}
          title="快捷接入兼容的下一步节点"
          aria-label="快捷接入兼容的下一步节点"
        >
          <Plus size={12.5} strokeWidth={2.4} aria-hidden="true" />
        </button>
      )}
    </div>
  );
};

export const AtelierNode = React.memo(AtelierNodeImpl);
