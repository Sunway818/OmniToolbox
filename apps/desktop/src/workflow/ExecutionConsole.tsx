import React, { useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  Eye,
  FileOutput,
  History,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  RotateCw,
  SkipForward,
  Terminal,
  Trash2,
} from "lucide-react";
import {
  getFileDownloadUrl,
  type UploadedFile,
} from "../api/client";
import type {
  ExecutionLogEntry,
  NodeExecutionRuntime,
  ValidationIssue,
  WorkflowNode,
  WorkflowOutputArtifact,
} from "./types";

export type ConsoleTab = "logs" | "history" | "errors" | "outputs";

export interface WorkflowRunSummary {
  status: "idle" | "running" | "success" | "failed" | "cancelled";
  totalElapsedSec?: number;
  completed: number;
  failed: number;
  skipped: number;
}

interface ExecutionConsoleProps {
  open: boolean;
  activeTab: ConsoleTab;
  onTabChange: (tab: ConsoleTab) => void;
  onClose: () => void;
  onClearLogs: () => void;
  runSummary: WorkflowRunSummary;
  logs: ExecutionLogEntry[];
  nodes: WorkflowNode[];
  runtimeMap: Record<string, NodeExecutionRuntime>;
  validationIssues: ValidationIssue[];
  artifacts: WorkflowOutputArtifact[];
  onFocusNode: (nodeId: string) => void;
  onRetryNode: (nodeId: string) => void;
  onPreviewFile: (file: UploadedFile) => void;
  onHeightSettled?: () => void;
}

const DEFAULT_HEIGHT = 228;
const MIN_HEIGHT = 152;
const MAX_HEIGHT = 500;

function fmtClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

function fmtBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtDuration(sec?: number): string {
  if (!sec || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

const STATE_LABEL: Record<string, { text: string; color: string; bg: string }> = {
  idle: { text: "空闲", color: "var(--mac-ink-3)", bg: "var(--mac-control-bg)" },
  waiting: { text: "等待中", color: "var(--mac-ink-2)", bg: "var(--mac-control-bg)" },
  running: { text: "运行中", color: "var(--mac-blue)", bg: "var(--mac-blue-soft)" },
  success: { text: "成功", color: "var(--mac-green)", bg: "var(--mac-green-soft)" },
  failed: { text: "失败", color: "var(--mac-red)", bg: "var(--mac-red-soft)" },
  skipped: { text: "已跳过", color: "var(--mac-ink-3)", bg: "var(--mac-control-bg)" },
  disabled: { text: "已禁用", color: "var(--mac-ink-3)", bg: "var(--mac-control-bg)" },
};

/**
 * First-class Resizable IDE Execution Console docked beneath the workflow canvas.
 * Distinct header/body surfaces, unmistakable interactive tabs, drag-to-resize handle,
 * maximize/restore toggle, and full logs/history/errors/outputs tooling.
 */
export const ExecutionConsole: React.FC<ExecutionConsoleProps> = ({
  open,
  activeTab,
  onTabChange,
  onClose,
  onClearLogs,
  runSummary,
  logs,
  nodes,
  runtimeMap,
  validationIssues,
  artifacts,
  onFocusNode,
  onRetryNode,
  onPreviewFile,
  onHeightSettled,
}) => {
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const [maximized, setMaximized] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [outputScope, setOutputScope] = useState<"final" | "all">("final");
  const dragStartRef = useRef<{ startY: number; startH: number } | null>(null);

  const finalArtifacts = artifacts.filter((a) => a.isFinalOutput);
  const effectiveOutputScope =
    outputScope === "final" && finalArtifacts.length > 0 ? "final" : "all";
  const visibleArtifacts =
    effectiveOutputScope === "final" ? finalArtifacts : artifacts;

  const handleBatchDownload = (list: WorkflowOutputArtifact[]) => {
    list.forEach((art, idx) => {
      const deliveryName = art.downloadName || art.file.name;
      const url = getFileDownloadUrl(art.file.file_id, deliveryName);
      window.setTimeout(() => {
        const a = document.createElement("a");
        a.href = url;
        a.download = deliveryName;
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, idx * 160);
    });
  };

  const runtimeErrors = nodes
    .filter((n) => runtimeMap[n.id]?.state === "failed")
    .map((n) => ({
      id: `rt-err-${n.id}`,
      nodeId: n.id,
      nodeLabel: n.data.label,
      message: runtimeMap[n.id]?.error || "节点执行失败",
      isRuntime: true,
    }));

  const errorCount =
    runtimeErrors.length +
    validationIssues.filter((i) => i.severity === "error").length;

  const historyRows = nodes.filter((n) => {
    const st = runtimeMap[n.id]?.state;
    return st && st !== "idle";
  });

  const tabs: {
    id: ConsoleTab;
    label: string;
    icon: React.ReactNode;
    count?: number;
    alert?: boolean;
  }[] = [
    {
      id: "logs",
      label: "执行日志",
      icon: <Terminal size={12.5} strokeWidth={1.75} />,
      count: logs.length,
    },
    {
      id: "history",
      label: "节点历史",
      icon: <History size={12.5} strokeWidth={1.75} />,
      count: historyRows.length,
    },
    {
      id: "errors",
      label: "错误与校验",
      icon: <AlertCircle size={12.5} strokeWidth={1.75} />,
      count: runtimeErrors.length + validationIssues.length,
      alert: errorCount > 0,
    },
    {
      id: "outputs",
      label: "输出文件",
      icon: <FileOutput size={12.5} strokeWidth={1.75} />,
      count: artifacts.length,
    },
  ];

  const runBadge =
    runSummary.status === "running"
      ? { text: "执行中", color: "var(--mac-blue)", bg: "var(--mac-blue-soft)" }
      : runSummary.status === "success"
        ? { text: "已完成", color: "var(--mac-green)", bg: "var(--mac-green-soft)" }
        : runSummary.status === "failed"
          ? { text: "执行失败", color: "var(--mac-red)", bg: "var(--mac-red-soft)" }
          : runSummary.status === "cancelled"
            ? { text: "已停止", color: "var(--mac-orange)", bg: "var(--mac-orange-soft)" }
            : { text: "就绪", color: "var(--mac-ink-2)", bg: "var(--mac-control-bg)" };

  const effectiveHeight = open
    ? maximized
      ? Math.min(MAX_HEIGHT, Math.max(360, Math.round(window.innerHeight * 0.48)))
      : height
    : 0;

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setResizing(true);
    setMaximized(false);
    dragStartRef.current = { startY: e.clientY, startH: effectiveHeight };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizing || !dragStartRef.current) return;
    const delta = dragStartRef.current.startY - e.clientY;
    const maxCap = Math.min(
      MAX_HEIGHT,
      Math.max(300, Math.round(window.innerHeight * 0.62)),
    );
    const next = Math.max(
      MIN_HEIGHT,
      Math.min(maxCap, dragStartRef.current.startH + delta),
    );
    setHeight(next);
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resizing) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      setResizing(false);
      dragStartRef.current = null;
      onHeightSettled?.();
    }
  };

  return (
    <section
      aria-label="执行控制台"
      className={`@container shrink-0 overflow-hidden ${
        resizing ? "" : "transition-[height,opacity] duration-200 ease-out"
      }`}
      style={{
        height: effectiveHeight,
        opacity: open ? 1 : 0,
        background: "var(--mac-console-body)",
      }}
      aria-hidden={!open}
    >
      <div className="flex h-full flex-col">
        {/* Visible Top Drag-Resize Handle */}
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="拖拽调节控制台高度"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerUp}
          onPointerCancel={handleResizePointerUp}
          onDoubleClick={() => {
            setMaximized(false);
            setHeight(DEFAULT_HEIGHT);
            window.setTimeout(() => onHeightSettled?.(), 220);
          }}
          className={`mac-resize-handle flex shrink-0 items-center justify-center ${
            resizing ? "is-dragging" : ""
          }`}
          title="上下拖拽调节控制台高度（双击重置）"
        >
          <span
            className="h-[2.5px] w-9 rounded-full opacity-55"
            style={{ background: "var(--mac-border-strong)" }}
          />
        </div>

        {/* Distinct IDE Console Header Bar (#E9ECF1) */}
        <div
          className="flex h-[38px] shrink-0 items-center justify-between gap-1.5 px-2 select-none @min-[580px]:gap-2 @min-[580px]:px-3"
          style={{
            background: "var(--mac-console-header)",
            borderBottom: "1px solid var(--mac-divider)",
          }}
        >
          {/* Left: Panel Title + Real Tab Bar */}
          <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto no-scrollbar @min-[580px]:gap-2">
            <div
              className="hidden shrink-0 items-center gap-1.5 pr-1 text-[11.5px] font-semibold tracking-[0.01em] @min-[820px]:flex"
              style={{ color: "var(--mac-ink-1)" }}
            >
              <Terminal
                size={13}
                strokeWidth={1.9}
                style={{ color: "var(--mac-ink-2)" }}
              />
              <span>执行控制台</span>
            </div>

            <span
              className="hidden h-4 w-px shrink-0 @min-[820px]:block"
              style={{ background: "var(--mac-border)" }}
            />

            <div
              role="tablist"
              aria-label="控制台视图切换"
              className="flex items-center gap-0.5 @min-[580px]:gap-1"
            >
              {tabs.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => onTabChange(tab.id)}
                    className={`mac-console-tab relative inline-flex h-[28px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap px-1.5 text-[11.5px] @min-[580px]:gap-1.5 @min-[580px]:px-2 @min-[580px]:text-[12px] @min-[680px]:px-2.5 ${
                      active ? "is-active font-semibold" : "font-medium"
                    }`}
                  >
                    <span
                      className="hidden @min-[580px]:inline-flex"
                      style={{
                        color: tab.alert
                          ? "var(--mac-red)"
                          : active
                            ? "var(--mac-blue)"
                            : "var(--mac-ink-2)",
                      }}
                    >
                      {tab.icon}
                    </span>
                    <span>{tab.label}</span>
                    {tab.count !== undefined && tab.count > 0 && (
                      <span
                        className="tabular-nums rounded-full px-1 py-[1px] text-[10px] leading-tight font-semibold @min-[580px]:px-1.5 @min-[580px]:text-[10.5px]"
                        style={{
                          background: tab.alert
                            ? "var(--mac-red-soft)"
                            : "var(--mac-control-bg)",
                          color: tab.alert
                            ? "var(--mac-red)"
                            : "var(--mac-ink-2)",
                        }}
                      >
                        {tab.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Run Status Pill + Clearly Identifiable Console Window Actions */}
          <div className="tabular-nums flex shrink-0 items-center gap-1.5 text-[11.5px] @min-[680px]:gap-2">
            <span
              className="hidden items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium @min-[680px]:inline-flex"
              style={{
                background: runBadge.bg,
                color: runBadge.color,
              }}
            >
              {runSummary.status === "running" ? (
                <Loader2 size={11} className="animate-spin" />
              ) : (
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: runBadge.color }}
                />
              )}
              <span>{runBadge.text}</span>
              {runSummary.status !== "idle" && (
                <span className="hidden opacity-85 @min-[960px]:inline">
                  · 完成 {runSummary.completed}
                  {runSummary.failed > 0 ? ` / 失败 ${runSummary.failed}` : ""}
                  {runSummary.totalElapsedSec !== undefined
                    ? ` · ${runSummary.totalElapsedSec}s`
                    : ""}
                </span>
              )}
            </span>

            <span
              className="hidden h-4 w-px @min-[680px]:block"
              style={{ background: "var(--mac-border)" }}
            />

            <div className="flex items-center gap-0.5 @min-[580px]:gap-1">
              <button
                type="button"
                onClick={onClearLogs}
                className="mac-icon-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center @min-[580px]:h-[28px] @min-[580px]:w-[28px]"
                title="清空执行日志"
                aria-label="清空执行日志"
              >
                <Trash2 size={13} strokeWidth={1.7} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMaximized((v) => !v);
                  window.setTimeout(() => onHeightSettled?.(), 230);
                }}
                className="mac-icon-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center @min-[580px]:h-[28px] @min-[580px]:w-[28px]"
                title={maximized ? "还原控制台高度" : "最大化控制台"}
                aria-label={maximized ? "还原控制台高度" : "最大化控制台"}
              >
                {maximized ? (
                  <Minimize2 size={13} strokeWidth={1.75} />
                ) : (
                  <Maximize2 size={13} strokeWidth={1.75} />
                )}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="mac-icon-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center @min-[580px]:h-[28px] @min-[580px]:w-[28px]"
                title="收起控制台"
                aria-label="收起控制台"
              >
                <ChevronDown size={15} strokeWidth={1.85} />
              </button>
            </div>
          </div>
        </div>

        {/* Distinct Console Body (#F6F7F9) */}
        <div
          className="min-h-0 flex-1 overflow-y-auto px-3.5 py-2.5 text-[12px]"
          style={{ background: "var(--mac-console-body)" }}
        >
          {activeTab === "logs" && (
            <>
              {logs.length === 0 ? (
                <div
                  className="flex h-full items-center justify-center text-[12px]"
                  style={{ color: "var(--mac-ink-3)" }}
                >
                  尚无执行日志。上传输入文件后点击顶栏「运行」即可查看实时处理日志。
                </div>
              ) : (
                <div className="space-y-1 font-mono text-[11.5px]">
                  {logs.map((entry) => {
                    const color =
                      entry.level === "error"
                        ? "var(--mac-red)"
                        : entry.level === "warn"
                          ? "var(--mac-orange)"
                          : entry.level === "success"
                            ? "var(--mac-green)"
                            : "var(--mac-ink-2)";
                    return (
                      <div
                        key={entry.id}
                        className="flex items-start gap-2.5 rounded-[5px] px-2 py-1 hover:bg-[var(--mac-hover)]"
                      >
                        <span
                          className="tabular-nums shrink-0"
                          style={{ color: "var(--mac-ink-3)" }}
                        >
                          {fmtClock(entry.timestamp)}
                        </span>
                        <span
                          className="w-12 shrink-0 font-semibold uppercase"
                          style={{ color }}
                        >
                          {entry.level}
                        </span>
                        {entry.nodeId && entry.nodeLabel && (
                          <button
                            type="button"
                            onClick={() => onFocusNode(entry.nodeId!)}
                            className="shrink-0 cursor-pointer rounded-[4px] px-1.5 py-[1px] font-sans text-[11px] font-medium transition-colors hover:underline"
                            style={{
                              background: "var(--mac-blue-soft)",
                              color: "var(--mac-blue)",
                            }}
                            title={`定位并选中节点「${entry.nodeLabel}」`}
                          >
                            {entry.nodeLabel}
                          </button>
                        )}
                        <span
                          className="font-sans leading-snug"
                          style={{ color: "var(--mac-ink-1)" }}
                        >
                          {entry.message}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {activeTab === "history" && (
            <>
              {historyRows.length === 0 ? (
                <div
                  className="flex h-full items-center justify-center text-[12px]"
                  style={{ color: "var(--mac-ink-3)" }}
                >
                  尚未运行工作流，运行后将在此展示每个节点的真实执行记录与耗时。
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead>
                    <tr
                      className="text-[11px]"
                      style={{
                        color: "var(--mac-ink-2)",
                        borderBottom: "1px solid var(--mac-divider)",
                      }}
                    >
                      <th className="py-1.5 pr-3 font-semibold">节点</th>
                      <th className="py-1.5 pr-3 font-semibold">状态</th>
                      <th className="py-1.5 pr-3 font-semibold">数据流</th>
                      <th className="py-1.5 pr-3 font-semibold">耗时</th>
                      <th className="py-1.5 text-right font-semibold">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyRows.map((n) => {
                      const rt = runtimeMap[n.id];
                      const st = rt?.state || "idle";
                      const badge = STATE_LABEL[st] || STATE_LABEL.idle;
                      return (
                        <tr
                          key={n.id}
                          style={{
                            borderBottom: "1px solid var(--mac-divider)",
                          }}
                          className="hover:bg-[var(--mac-hover)]"
                        >
                          <td
                            className="py-2 pr-3 font-medium"
                            style={{ color: "var(--mac-ink-1)" }}
                          >
                            {n.data.label}
                          </td>
                          <td className="py-2 pr-3">
                            <span
                              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                              style={{
                                background: badge.bg,
                                color: badge.color,
                              }}
                            >
                              {st === "running" && (
                                <Loader2 size={11} className="animate-spin" />
                              )}
                              {st === "success" && <CheckCircle2 size={11} />}
                              {st === "failed" && <AlertCircle size={11} />}
                              {st === "waiting" && <Clock size={11} />}
                              {st === "skipped" && <SkipForward size={11} />}
                              {badge.text}
                            </span>
                          </td>
                          <td
                            className="tabular-nums py-2 pr-3"
                            style={{ color: "var(--mac-ink-2)" }}
                          >
                            入 {rt?.inputs?.length ?? 0} → 出{" "}
                            {rt?.outputs?.length ?? 0}
                          </td>
                          <td
                            className="tabular-nums py-2 pr-3 font-medium"
                            style={{ color: "var(--mac-ink-1)" }}
                          >
                            {rt?.elapsedSec !== undefined
                              ? `${rt.elapsedSec}s`
                              : "—"}
                          </td>
                          <td className="py-2 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onFocusNode(n.id)}
                                className="mac-push-btn h-[26px] cursor-pointer px-2.5 text-[11px] font-medium"
                              >
                                检查节点
                              </button>
                              {st === "failed" && (
                                <button
                                  type="button"
                                  onClick={() => onRetryNode(n.id)}
                                  className="mac-push-btn inline-flex h-[26px] cursor-pointer items-center gap-1 px-2.5 text-[11px] font-medium"
                                  style={{ color: "var(--mac-blue)" }}
                                >
                                  <RotateCw size={11} />
                                  重试
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </>
          )}

          {activeTab === "errors" && (
            <>
              {runtimeErrors.length === 0 && validationIssues.length === 0 ? (
                <div
                  className="flex h-full items-center justify-center gap-2 text-[12px] font-medium"
                  style={{ color: "var(--mac-green)" }}
                >
                  <CheckCircle2 size={14.5} />
                  <span>当前工作流无校验错误或执行异常</span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {runtimeErrors.map((err) => (
                    <div
                      key={err.id}
                      className="flex items-center justify-between gap-3 rounded-[7px] px-2.5 py-2"
                      style={{
                        background: "var(--mac-red-soft)",
                        border: "1px solid rgba(229, 72, 77, 0.25)",
                      }}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <AlertCircle
                          size={14}
                          className="shrink-0"
                          style={{ color: "var(--mac-red)" }}
                        />
                        <span
                          className="shrink-0 font-semibold"
                          style={{ color: "var(--mac-ink-1)" }}
                        >
                          {err.nodeLabel}
                        </span>
                        <span
                          className="truncate"
                          style={{ color: "var(--mac-ink-2)" }}
                          title={err.message}
                        >
                          {err.message}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onFocusNode(err.nodeId)}
                          className="mac-push-btn h-[26px] cursor-pointer px-2.5 text-[11px] font-medium"
                        >
                          定位节点
                        </button>
                        <button
                          type="button"
                          onClick={() => onRetryNode(err.nodeId)}
                          className="mac-push-btn inline-flex h-[26px] cursor-pointer items-center gap-1 px-2.5 text-[11px] font-medium"
                          style={{ color: "var(--mac-blue)" }}
                        >
                          <RotateCw size={11} />
                          重试
                        </button>
                      </div>
                    </div>
                  ))}

                  {validationIssues.map((issue) => (
                    <div
                      key={issue.id}
                      className="flex items-center justify-between gap-3 rounded-[7px] px-2.5 py-2"
                      style={{
                        background: "var(--mac-surface)",
                        border: "1px solid var(--mac-divider)",
                      }}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {issue.severity === "error" ? (
                          <AlertCircle
                            size={14}
                            className="shrink-0"
                            style={{ color: "var(--mac-red)" }}
                          />
                        ) : (
                          <AlertTriangle
                            size={14}
                            className="shrink-0"
                            style={{ color: "var(--mac-orange)" }}
                          />
                        )}
                        <span
                          className="truncate"
                          style={{ color: "var(--mac-ink-1)" }}
                          title={issue.message}
                        >
                          {issue.message}
                        </span>
                      </div>
                      {issue.nodeId && (
                        <button
                          type="button"
                          onClick={() => onFocusNode(issue.nodeId!)}
                          className="mac-push-btn h-[26px] shrink-0 cursor-pointer px-2.5 text-[11px] font-medium"
                          style={{ color: "var(--mac-blue)" }}
                        >
                          定位节点
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {activeTab === "outputs" && (
            <>
              {artifacts.length === 0 ? (
                <div
                  className="flex h-full items-center justify-center text-[12px]"
                  style={{ color: "var(--mac-ink-3)" }}
                >
                  运行工作流后，各节点产出的真实中间文件与最终成果会汇总于此，支持一键预览与下载。
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Final vs All Artifacts Filter & Batch Download Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="mac-segmented inline-flex items-center">
                      {finalArtifacts.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setOutputScope("final")}
                          className={`mac-segmented-item h-[24px] cursor-pointer px-2.5 text-[11px] ${
                            effectiveOutputScope === "final"
                              ? "is-active font-semibold"
                              : "font-medium"
                          }`}
                        >
                          仅看最终成果 ({finalArtifacts.length})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setOutputScope("all")}
                        className={`mac-segmented-item h-[24px] cursor-pointer px-2.5 text-[11px] ${
                          effectiveOutputScope === "all"
                            ? "is-active font-semibold"
                            : "font-medium"
                        }`}
                      >
                        全部节点产物 ({artifacts.length})
                      </button>
                    </div>

                    {visibleArtifacts.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleBatchDownload(visibleArtifacts)}
                        className="mac-push-btn inline-flex h-[26px] cursor-pointer items-center gap-1.5 px-2.5 text-[11px] font-medium"
                        style={{ color: "var(--mac-blue)" }}
                        title="按序依次下载当前列表中的全部文件"
                      >
                        <Download size={11.5} strokeWidth={1.85} />
                        <span>批量下载 ({visibleArtifacts.length})</span>
                      </button>
                    )}
                  </div>

                  <div className="space-y-1.5">
                  {visibleArtifacts.map((art) => {
                    const deliveryName = art.downloadName || art.file.name;
                    const isEncryptedPdf =
                      art.file.meta.ext.toLowerCase() === ".pdf" &&
                      Boolean(art.file.meta.encrypted || art.file.meta.needs_password);
                    return (
                    <div
                      key={art.id}
                      className="flex items-center justify-between gap-3 rounded-[7px] px-2.5 py-2"
                      style={{
                        background: "var(--mac-surface)",
                        border: "1px solid var(--mac-divider)",
                      }}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className="shrink-0 rounded-[5px] px-2 py-0.5 text-[10.5px] font-semibold"
                          style={{
                            background: art.isFinalOutput
                              ? "var(--mac-green-soft)"
                              : "var(--mac-control-bg)",
                            color: art.isFinalOutput
                              ? "var(--mac-green)"
                              : "var(--mac-ink-2)",
                          }}
                        >
                          {art.isFinalOutput ? "最终输出" : art.nodeLabel}
                        </span>
                        <span
                          className="truncate font-medium"
                          style={{ color: "var(--mac-ink-1)" }}
                          title={deliveryName}
                        >
                          {deliveryName}
                        </span>
                        <span
                          className="tabular-nums shrink-0 text-[11px]"
                          style={{ color: "var(--mac-ink-3)" }}
                        >
                          {[
                            fmtBytes(art.file.meta.size_bytes),
                            isEncryptedPdf ? "AES-256 已加密" : "",
                            art.file.meta.pages
                              ? `${art.file.meta.pages} 页`
                              : "",
                            art.file.meta.media?.duration
                              ? fmtDuration(art.file.meta.media.duration)
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {isEncryptedPdf ? (
                          <span
                            className="inline-flex h-[26px] items-center gap-1 rounded-[5px] px-2 text-[10.5px]"
                            style={{
                              background: "var(--mac-control-bg)",
                              color: "var(--mac-ink-3)",
                            }}
                            title="AES-256 加密 PDF 无法直接预览，请下载后输入密码查看"
                          >
                            <Lock size={10.5} strokeWidth={1.85} />
                            已加密 · 请下载查看
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onPreviewFile(art.file)}
                            className="mac-push-btn inline-flex h-[26px] cursor-pointer items-center gap-1 px-2.5 text-[11px] font-medium"
                          >
                            <Eye size={12} />
                            预览
                          </button>
                        )}
                        <a
                          href={getFileDownloadUrl(art.file.file_id, deliveryName)}
                          download={deliveryName}
                          className="mac-primary-btn inline-flex h-[26px] items-center gap-1 px-2.5 text-[11px] font-medium"
                        >
                          <Download size={11.5} />
                          下载
                        </a>
                      </div>
                    </div>
                    );
                  })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
};
