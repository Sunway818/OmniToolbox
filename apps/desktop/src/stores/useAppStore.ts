import { create } from "zustand";
import {
  cancelTask,
  clearFinishedTasks,
  ensureDesktopSession,
  fetchHealth,
  HealthStatus,
  isTerminalTaskStatus,
  listTasks,
  subscribeTaskEvents,
  TaskRecord,
  UploadedFile,
} from "../api/client";

export interface WorkflowSessionDraft {
  activeWorkflowId: string;
  workflowName: string;
  layoutDirection: "TB" | "LR";
  dirty: boolean;
  selectedNodeId: string | null;
  nodes: unknown[];
  edges: unknown[];
}

export type StudioDomain = "docs" | "image" | "audio" | "workflow";

export type ZoneId =
  | "doc-pdf"
  | "doc-word"
  | "doc-ppt"
  | "doc-images"
  | "img-compress"
  | "img-convert"
  | "img-resize"
  | "img-watermark"
  | "img-pdf"
  | "img-ocr"
  | "audio-extract"
  | "audio-transcode"
  | "audio-edit"
  | "audio-enhance"
  | "video-compress"
  | "video-trim"
  | "video-convert"
  | "video-gif"
  | "workflow-studio"
  | "settings";

function getInitialDarkMode(): boolean {
  if (typeof window === "undefined") return false;
  const saved = localStorage.getItem("omni_theme");
  if (saved === "dark") {
    document.documentElement.classList.add("dark");
    return true;
  }
  document.documentElement.classList.remove("dark");
  return false;
}

/**
 * Monotonically merge two TaskRecord snapshots so out-of-order HTTP responses
 * or stale polls can NEVER revert a terminal task (done/error/cancelled) back to queued/running.
 */
export function mergeTaskRecord(
  existing: TaskRecord | undefined,
  incoming: TaskRecord,
): TaskRecord {
  if (!existing) return incoming;
  const existingTerminal = isTerminalTaskStatus(existing.status);
  const incomingTerminal = isTerminalTaskStatus(incoming.status);
  if (existingTerminal && !incomingTerminal) {
    return existing;
  }
  if (
    !incomingTerminal &&
    typeof existing.updated_at === "number" &&
    typeof incoming.updated_at === "number" &&
    incoming.updated_at < existing.updated_at
  ) {
    return existing;
  }
  if (
    existingTerminal &&
    incomingTerminal &&
    typeof existing.updated_at === "number" &&
    typeof incoming.updated_at === "number" &&
    incoming.updated_at < existing.updated_at
  ) {
    return existing;
  }
  return incoming;
}

interface AppState {
  domain: StudioDomain;
  activeZone: ZoneId;
  pendingAction: string | null;
  lastZoneByDomain: Record<StudioDomain, ZoneId>;
  darkMode: boolean;
  spotlightOpen: boolean;
  mobileNavOpen: boolean;
  health: HealthStatus | null;
  healthLoading: boolean;
  healthError: string | null;
  tasks: TaskRecord[];
  /** Per-workspace/tool-bucket persisted file queues (survive switching studios & sub-zones). */
  zoneFiles: Record<string, UploadedFile[]>;
  zoneRecentTaskIds: Record<string, string[]>;
  zoneSubAction: Record<string, string>;
  zoneLogos: Record<string, UploadedFile | null>;
  zoneParams: Record<string, Record<string, unknown>>;
  /** In-memory only draft for Workflow Studio so unsaved edits/files survive studio switches without persisting secrets. */
  workflowSessionDraft: WorkflowSessionDraft | null;
  setZoneFiles: (
    bucket: string,
    next: UploadedFile[] | ((prev: UploadedFile[]) => UploadedFile[]),
  ) => void;
  setZoneRecentTaskIds: (bucket: string, taskIds: string[]) => void;
  setZoneSubAction: (zone: string, action: string) => void;
  setZoneLogo: (bucket: string, logo: UploadedFile | null) => void;
  patchZoneParams: (bucket: string, patch: Record<string, unknown>) => void;
  setWorkflowSessionDraft: (draft: WorkflowSessionDraft | null) => void;
  setDomain: (domain: StudioDomain) => void;
  setActiveZone: (zone: ZoneId) => void;
  jumpToTool: (zone: ZoneId, subAction?: string) => void;
  consumePendingAction: () => string | null;
  setSpotlightOpen: (open: boolean) => void;
  setMobileNavOpen: (open: boolean) => void;
  toggleDarkMode: () => void;
  refreshHealth: () => Promise<void>;
  loadTasks: () => Promise<void>;
  enqueueTasks: (newTasks: TaskRecord[]) => void;
  cancelTaskById: (taskId: string) => Promise<void>;
  clearDoneTasks: () => Promise<void>;
}

const activeSubscriptions = new Map<string, () => void>();

export function cleanupAllTaskSubscriptions(): void {
  for (const unsub of activeSubscriptions.values()) {
    try {
      unsub();
    } catch {
      // ignore
    }
  }
  activeSubscriptions.clear();
}

export function getActiveTaskSubscriptionCount(): number {
  return activeSubscriptions.size;
}

export const useAppStore = create<AppState>((set, get) => {
  const applyTaskUpdate = (updated: TaskRecord) => {
    set((state) => {
      let found = false;
      const next = state.tasks.map((t) => {
        if (t.task_id !== updated.task_id) return t;
        found = true;
        return mergeTaskRecord(t, updated);
      });
      return { tasks: found ? next : [updated, ...next] };
    });
    if (isTerminalTaskStatus(updated.status)) {
      const unsub = activeSubscriptions.get(updated.task_id);
      if (unsub) {
        activeSubscriptions.delete(updated.task_id);
        unsub();
      }
    }
  };

  const observeTaskIfActive = (task: TaskRecord) => {
    if (isTerminalTaskStatus(task.status)) {
      activeSubscriptions.get(task.task_id)?.();
      activeSubscriptions.delete(task.task_id);
      return;
    }
    if (activeSubscriptions.has(task.task_id)) return;

    const unsub = subscribeTaskEvents(task.task_id, applyTaskUpdate, {
      onNotFound: (missingId) => {
        activeSubscriptions.delete(missingId);
        set((state) => ({
          tasks: state.tasks.map((t) =>
            t.task_id === missingId && !isTerminalTaskStatus(t.status)
              ? {
                  ...t,
                  status: "error",
                  error: "任务在后端已不存在（引擎可能已重启）",
                  message: "任务在后端已不存在（引擎可能已重启）",
                  updated_at: Date.now() / 1000,
                }
              : t,
          ),
        }));
      },
      onError: (err) => {
        activeSubscriptions.delete(task.task_id);
        set((state) => ({
          tasks: state.tasks.map((t) =>
            t.task_id === task.task_id && !isTerminalTaskStatus(t.status)
              ? {
                  ...t,
                  message: err.message || "与本地引擎连接中断",
                }
              : t,
          ),
        }));
      },
    });
    activeSubscriptions.set(task.task_id, unsub);
  };

  return {
    domain: "docs",
    activeZone: "doc-pdf",
    pendingAction: null,
    lastZoneByDomain: {
      docs: "doc-pdf",
      image: "img-compress",
      audio: "audio-extract",
      workflow: "workflow-studio",
    },
    darkMode: getInitialDarkMode(),
    spotlightOpen: false,
    mobileNavOpen: false,
    health: null,
    healthLoading: false,
    healthError: null,
    tasks: [],
    zoneFiles: {},
    zoneRecentTaskIds: {},
    zoneSubAction: {},
    zoneLogos: {},
    zoneParams: {},
    workflowSessionDraft: null,

    setZoneFiles: (bucket, next) =>
      set((state) => {
        const prev = state.zoneFiles[bucket] ?? [];
        const resolved = typeof next === "function" ? next(prev) : next;
        return {
          zoneFiles: {
            ...state.zoneFiles,
            [bucket]: resolved,
          },
        };
      }),

    setZoneRecentTaskIds: (bucket, taskIds) =>
      set((state) => ({
        zoneRecentTaskIds: {
          ...state.zoneRecentTaskIds,
          [bucket]: taskIds,
        },
      })),

    setZoneSubAction: (zone, action) =>
      set((state) => ({
        zoneSubAction: {
          ...state.zoneSubAction,
          [zone]: action,
        },
      })),

    setZoneLogo: (bucket, logo) =>
      set((state) => ({
        zoneLogos: {
          ...state.zoneLogos,
          [bucket]: logo,
        },
      })),

    patchZoneParams: (bucket, patch) =>
      set((state) => ({
        zoneParams: {
          ...state.zoneParams,
          [bucket]: {
            ...(state.zoneParams[bucket] ?? {}),
            ...patch,
          },
        },
      })),

    setWorkflowSessionDraft: (workflowSessionDraft) =>
      set({ workflowSessionDraft }),

    setDomain: (domain) =>
      set((state) => ({
        domain,
        activeZone: state.lastZoneByDomain[domain],
        pendingAction: null,
      })),

    setActiveZone: (zone) =>
      set((state) => {
        if (zone === "settings") {
          return { activeZone: "settings", pendingAction: null, mobileNavOpen: false };
        }
        const nextDomain: StudioDomain =
          zone.startsWith("audio-") || zone.startsWith("video-")
            ? "audio"
            : zone.startsWith("img-")
              ? "image"
              : zone === "workflow-studio"
                ? "workflow"
                : "docs";
        return {
          domain: nextDomain,
          activeZone: zone,
          pendingAction: null,
          mobileNavOpen: false,
          lastZoneByDomain: {
            ...state.lastZoneByDomain,
            [nextDomain]: zone,
          },
        };
      }),

    jumpToTool: (zone, subAction) =>
      set((state) => {
        if (zone === "settings") {
          return {
            activeZone: "settings",
            pendingAction: null,
            spotlightOpen: false,
            mobileNavOpen: false,
          };
        }
        const nextDomain: StudioDomain =
          zone.startsWith("audio-") || zone.startsWith("video-")
            ? "audio"
            : zone.startsWith("img-")
              ? "image"
              : zone === "workflow-studio"
                ? "workflow"
                : "docs";
        return {
          domain: nextDomain,
          activeZone: zone,
          pendingAction: subAction ?? null,
          spotlightOpen: false,
          mobileNavOpen: false,
          lastZoneByDomain: {
            ...state.lastZoneByDomain,
            [nextDomain]: zone,
          },
        };
      }),

    consumePendingAction: () => {
      const val = get().pendingAction;
      if (val !== null) set({ pendingAction: null });
      return val;
    },

    setSpotlightOpen: (spotlightOpen) => set({ spotlightOpen }),
    setMobileNavOpen: (mobileNavOpen) => set({ mobileNavOpen }),

    toggleDarkMode: () =>
      set((state) => {
        const next = !state.darkMode;
        document.documentElement.classList.toggle("dark", next);
        localStorage.setItem("omni_theme", next ? "dark" : "light");
        return { darkMode: next };
      }),

    refreshHealth: async () => {
      set({ healthLoading: true });
      try {
        await ensureDesktopSession();
        const health = await fetchHealth();
        set({ health, healthError: null, healthLoading: false });
      } catch (err) {
        set({
          health: null,
          healthError: err instanceof Error ? err.message : "无法连接到本地引擎",
          healthLoading: false,
        });
      }
    },

    loadTasks: async () => {
      try {
        await ensureDesktopSession();
        const fetched = await listTasks();
        set((state) => {
          const existingById = new Map(state.tasks.map((t) => [t.task_id, t]));
          const fetchedIds = new Set(fetched.map((t) => t.task_id));
          const mergedFetched = fetched.map((incoming) =>
            mergeTaskRecord(existingById.get(incoming.task_id), incoming),
          );
          // Preserve any already-terminal local task snapshots until user clears them
          const retained = state.tasks.filter(
            (t) => !fetchedIds.has(t.task_id) && isTerminalTaskStatus(t.status),
          );
          return { tasks: [...mergedFetched, ...retained] };
        });

        // Clean subscriptions for tasks that no longer exist in backend (unless already terminal)
        const currentById = new Map(get().tasks.map((t) => [t.task_id, t]));
        for (const [subId, unsub] of Array.from(activeSubscriptions.entries())) {
          const cur = currentById.get(subId);
          if (!cur || isTerminalTaskStatus(cur.status)) {
            activeSubscriptions.delete(subId);
            unsub();
          }
        }
        // Re-attach observers for any in-flight tasks discovered after page refresh
        for (const t of get().tasks) {
          if (!isTerminalTaskStatus(t.status)) {
            observeTaskIfActive(t);
          }
        }
      } catch {
        // ignore if engine offline
      }
    },

    enqueueTasks: (newTasks) => {
      set((state) => {
        const existingById = new Map(state.tasks.map((t) => [t.task_id, t]));
        const newIds = new Set(newTasks.map((t) => t.task_id));
        const mergedNew = newTasks.map((t) =>
          mergeTaskRecord(existingById.get(t.task_id), t),
        );
        return {
          tasks: [
            ...mergedNew,
            ...state.tasks.filter((t) => !newIds.has(t.task_id)),
          ],
        };
      });

      newTasks.forEach((task) => {
        const current = get().tasks.find((t) => t.task_id === task.task_id) || task;
        observeTaskIfActive(current);
      });
    },

    cancelTaskById: async (taskId) => {
      await cancelTask(taskId);
    },

    clearDoneTasks: async () => {
      await clearFinishedTasks();
      set((state) => {
        const remaining = state.tasks.filter((t) => !isTerminalTaskStatus(t.status));
        const keepIds = new Set(remaining.map((t) => t.task_id));
        for (const [subId, unsub] of Array.from(activeSubscriptions.entries())) {
          if (!keepIds.has(subId)) {
            activeSubscriptions.delete(subId);
            unsub();
          }
        }
        return { tasks: remaining };
      });
    },
  };
});
