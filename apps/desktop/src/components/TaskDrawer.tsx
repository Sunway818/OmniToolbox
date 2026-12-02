import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  Trash2,
  X,
} from "lucide-react";
import { getDownloadUrl, isTauriRuntime, TaskRecord } from "../api/client";
import { useAppStore } from "../stores/useAppStore";

/** Floating bottom-right frosted task pill that expands into a serene glass drawer on demand. */
export const TaskDrawer: React.FC = () => {
  const { tasks, cancelTaskById, clearDoneTasks } = useAppStore();
  const [expanded, setExpanded] = useState(false);
  const prevCountRef = useRef(0);

  // Auto-expand smoothly whenever a new task batch arrives
  useEffect(() => {
    if (tasks.length > prevCountRef.current) {
      setExpanded(true);
    }
    prevCountRef.current = tasks.length;
  }, [tasks.length]);

  if (tasks.length === 0) return null;

  const activeTasks = tasks.filter((t) => t.status === "queued" || t.status === "running");
  const doneCount = tasks.filter((t) => t.status === "done").length;
  const avgProgress =
    activeTasks.length > 0
      ? Math.round(
          activeTasks.reduce((acc, t) => acc + t.progress, 0) / activeTasks.length,
        )
      : 100;

  const openInFolder = async (task: TaskRecord) => {
    if (!task.output_path) return;
    if (isTauriRuntime()) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("open_in_folder", { path: task.output_path });
    }
  };

  // Circular SVG progress ring math
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const strokeOffset = circumference - (avgProgress / 100) * circumference;

  return (
    <div className="fixed right-7 bottom-7 z-50 flex flex-col items-end gap-3">
      {expanded && (
        <div className="glass-floating animate-spring-pop w-[396px] max-w-[calc(100vw-3rem)] overflow-hidden rounded-[22px]">
          <div
            className="flex items-center justify-between px-5 py-3.5"
            style={{ borderBottom: "1px solid var(--hairline)" }}
          >
            <div className="flex items-center gap-2">
              <span
                className="text-[13px] font-semibold"
                style={{ color: "var(--ink-primary)" }}
              >
                任务队列
              </span>
              <span
                className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium"
                style={{
                  background: "var(--glass-well)",
                  color: "var(--ink-secondary)",
                }}
              >
                {tasks.length}
              </span>
            </div>

            <div className="flex items-center gap-1">
              {doneCount > 0 && (
                <button
                  type="button"
                  onClick={() => void clearDoneTasks()}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  <Trash2 size={12} />
                  清理已完成
                </button>
              )}
              <button
                type="button"
                onClick={() => setExpanded(false)}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                style={{ color: "var(--ink-secondary)" }}
                title="收起"
              >
                <ChevronDown size={15} />
              </button>
            </div>
          </div>

          <div
            className="max-h-[320px] divide-y overflow-y-auto"
            style={{ borderColor: "var(--hairline)" }}
          >
            {tasks.map((t) => (
              <div
                key={t.task_id}
                className="px-5 py-3.5"
                style={{ borderColor: "var(--hairline)" }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div
                      className="truncate text-[13px] font-medium"
                      style={{ color: "var(--ink-primary)" }}
                    >
                      {t.title}
                    </div>
                    <div
                      className="mt-0.5 truncate text-[11.5px]"
                      style={{
                        color:
                          t.status === "error"
                            ? "#b91c1c"
                            : "var(--ink-secondary)",
                      }}
                    >
                      {t.error ? t.error : t.message}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {(t.status === "queued" || t.status === "running") && (
                      <button
                        type="button"
                        onClick={() => void cancelTaskById(t.task_id)}
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
                        style={{ color: "var(--ink-secondary)" }}
                        title="取消任务"
                      >
                        <X size={13} />
                      </button>
                    )}

                    {t.status === "done" && (
                      <>
                        {isTauriRuntime() && t.output_path && (
                          <button
                            type="button"
                            onClick={() => void openInFolder(t)}
                            className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium"
                          >
                            <FolderOpen size={12} />
                            目录
                          </button>
                        )}
                        <a
                          href={getDownloadUrl(t.task_id)}
                          download={t.output_name || undefined}
                          className="btn-espresso inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11.5px] font-medium"
                        >
                          <Download size={12} />
                          下载
                        </a>
                      </>
                    )}
                  </div>
                </div>

                {(t.status === "queued" || t.status === "running") && (
                  <div
                    className="mt-2.5 h-[3px] w-full overflow-hidden rounded-full"
                    style={{ background: "var(--glass-well)" }}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(6, t.progress)}%`,
                        background: "var(--ink-primary)",
                      }}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Collapsed / Toggle Pill */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="glass-floating animate-spring-pop inline-flex cursor-pointer items-center gap-3 rounded-full py-2.5 pr-4 pl-3.5 text-[12.5px] font-medium transition-transform duration-300 hover:-translate-y-0.5 active:scale-95"
        style={{
          color: "var(--ink-primary)",
          transitionTimingFunction: "var(--spring-snappy)",
        }}
      >
        {activeTasks.length > 0 ? (
          <svg className="h-5 w-5 -rotate-90" viewBox="0 0 20 20">
            <circle
              cx="10"
              cy="10"
              r={radius}
              fill="none"
              stroke="var(--hairline-strong)"
              strokeWidth="2"
            />
            <circle
              cx="10"
              cy="10"
              r={radius}
              fill="none"
              stroke="var(--ink-primary)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={strokeOffset}
              style={{ transition: "stroke-dashoffset 280ms ease" }}
            />
          </svg>
        ) : (
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600/15 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300">
            <Check size={12} strokeWidth={2.5} />
          </span>
        )}

        <span className="tabular-nums">
          {activeTasks.length > 0
            ? `正在处理 ${activeTasks.length} 项 · ${avgProgress}%`
            : `已完成 ${doneCount} 项任务`}
        </span>

        {expanded ? (
          <ChevronDown size={14} style={{ color: "var(--ink-secondary)" }} />
        ) : (
          <ChevronUp size={14} style={{ color: "var(--ink-secondary)" }} />
        )}
      </button>
    </div>
  );
};
