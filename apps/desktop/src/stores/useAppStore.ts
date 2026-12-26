import { create } from "zustand";
import {
  ApiHttpError,
  cancelTask,
  clearFinishedTasks,
  deleteTask,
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
  groups?: unknown[];
}

export type StudioDomain = "docs" | "image" | "audio" | "workflow";

export type ZoneId =
  | "doc-pdf"
  | "doc-pdf-enhance"
  | "doc-word"
  | "doc-ppt"
  | "doc-images"
  | "img-compress"
  | "img-convert"
  | "img-resize"
  | "img-crop"
  | "img-watermark"
  | "img-pdf"
  | "img-ocr"
  | "img-scan"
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

function syncThemeColorMeta(isDark: boolean): void {
  if (typeof document === "undefined") return;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
  }
  meta.content = isDark ? "#1c1c1e" : "#f3efe8";
}

function getInitialDarkMode(): boolean {
  if (typeof window === "undefined") return false;
  const saved = localStorage.getItem("omni_theme");
  if (saved === "dark") {
    document.documentElement.classList.add("dark");
    syncThemeColorMeta(true);
    return true;
  }
  document.documentElement.classList.remove("dark");
  syncThemeColorMeta(false);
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

export type HealthStatusKind = "unknown" | "ok" | "unpaired" | "offline";

interface AppState {
  domain: StudioDomain;
  activeZone: ZoneId;
  previousZoneBeforeSettings: ZoneId | null;
  pendingAction: string | null;
  lastZoneByDomain: Record<StudioDomain, ZoneId>;
  darkMode: boolean;
  spotlightOpen: boolean;
  mobileNavOpen: boolean;
  health: HealthStatus | null;
  healthLoading: boolean;
  healthError: string | null;
  healthStatusKind: HealthStatusKind;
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
  exitSettings: () => void;
  jumpToTool: (zone: ZoneId, subAction?: string) => void;
  handoffFileToTool: (
    file: UploadedFile,
    targetZone: ZoneId,
    subAction?: string,
    singleFileMode?: boolean,
  ) => void;
  consumePendingAction: () => string | null;
  setSpotlightOpen: (open: boolean) => void;
  setMobileNavOpen: (open: boolean) => void;
  toggleDarkMode: () => void;
  refreshHealth: () => Promise<void>;
  loadTasks: () => Promise<void>;
  enqueueTasks: (newTasks: TaskRecord[]) => void;
  cancelTaskById: (taskId: string) => Promise<void>;
  removeTaskById: (taskId: string) => Promise<void>;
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
    previousZoneBeforeSettings: null,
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
    healthStatusKind: "unknown",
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
        previousZoneBeforeSettings: null,
        pendingAction: null,
      })),

    setActiveZone: (zone) =>
      set((state) => {
        if (zone === "settings") {
          if (state.activeZone === "settings") {
            const back =
              state.previousZoneBeforeSettings ||
              state.lastZoneByDomain[state.domain] ||
              "doc-pdf";
            return {
              activeZone: back,
              previousZoneBeforeSettings: null,
              pendingAction: null,
              mobileNavOpen: false,
            };
          }
          return {
            activeZone: "settings",
            previousZoneBeforeSettings: state.activeZone,
            pendingAction: null,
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
          previousZoneBeforeSettings: null,
          pendingAction: null,
          mobileNavOpen: false,
          lastZoneByDomain: {
            ...state.lastZoneByDomain,
            [nextDomain]: zone,
          },
        };
      }),

    exitSettings: () =>
      set((state) => {
        if (state.activeZone !== "settings") return {};
        const back =
          state.previousZoneBeforeSettings ||
          state.lastZoneByDomain[state.domain] ||
          "doc-pdf";
        const nextDomain: StudioDomain =
          back.startsWith("audio-") || back.startsWith("video-")
            ? "audio"
            : back.startsWith("img-")
              ? "image"
              : back === "workflow-studio"
                ? "workflow"
                : "docs";
        return {
          domain: nextDomain,
          activeZone: back,
          previousZoneBeforeSettings: null,
          pendingAction: null,
          mobileNavOpen: false,
        };
      }),

    jumpToTool: (zone, subAction) =>
      set((state) => {
        if (zone === "settings") {
          return {
            activeZone: "settings",
            previousZoneBeforeSettings:
              state.activeZone === "settings"
                ? state.previousZoneBeforeSettings
                : state.activeZone,
            pendingAction: null,
            spotlightOpen: false,
            mobileNavOpen: false,
          };
        }
        const normalizedZone: ZoneId =
          zone === "doc-pdf" &&
          subAction &&
          ["pdf-watermark", "pdf-ocr", "pdf-scan"].includes(subAction)
            ? "doc-pdf-enhance"
            : zone;
        const nextDomain: StudioDomain =
          normalizedZone.startsWith("audio-") || normalizedZone.startsWith("video-")
            ? "audio"
            : normalizedZone.startsWith("img-")
              ? "image"
              : normalizedZone === "workflow-studio"
                ? "workflow"
                : "docs";
        return {
          domain: nextDomain,
          activeZone: normalizedZone,
          previousZoneBeforeSettings: null,
          pendingAction: subAction ?? null,
          spotlightOpen: false,
          mobileNavOpen: false,
          lastZoneByDomain: {
            ...state.lastZoneByDomain,
            [nextDomain]: normalizedZone,
          },
        };
      }),

    handoffFileToTool: (file, targetZone, subAction, singleFileMode = false) =>
      set((state) => {
        const normalizedZone: ZoneId =
          targetZone === "doc-pdf" &&
          subAction &&
          ["pdf-watermark", "pdf-ocr", "pdf-scan"].includes(subAction)
            ? "doc-pdf-enhance"
            : targetZone;
        const nextDomain: StudioDomain =
          normalizedZone.startsWith("audio-") || normalizedZone.startsWith("video-")
            ? "audio"
            : normalizedZone.startsWith("img-")
              ? "image"
              : normalizedZone === "workflow-studio"
                ? "workflow"
                : "docs";

        let bucket = "";
        if (normalizedZone.startsWith("doc-")) {
          const act =
            subAction ||
            (normalizedZone === "doc-word"
              ? "pdf-to-word"
              : normalizedZone === "doc-ppt"
                ? "pdf-to-ppt"
                : normalizedZone === "doc-images"
                  ? "pdf-to-images"
                  : normalizedZone === "doc-pdf-enhance"
                    ? "pdf-watermark"
                    : "pdf-compress");
          bucket = `doc:${act}`;
        } else if (normalizedZone.startsWith("img-")) {
          bucket = `img:${normalizedZone}`;
        } else if (normalizedZone === "audio-edit") {
          bucket = `audio:audio-edit:${subAction === "concat" ? "concat" : "trim"}`;
        } else if (normalizedZone.startsWith("audio-")) {
          bucket = `audio:${normalizedZone}`;
        } else if (normalizedZone.startsWith("video-")) {
          bucket = `video:${normalizedZone}`;
        }

        const prevFiles = bucket ? (state.zoneFiles[bucket] ?? []) : [];
        const nextFiles = singleFileMode
          ? [file]
          : [file, ...prevFiles.filter((f) => f.file_id !== file.file_id)];

        return {
          domain: nextDomain,
          activeZone: normalizedZone,
          previousZoneBeforeSettings: null,
          pendingAction: subAction ?? null,
          spotlightOpen: false,
          mobileNavOpen: false,
          zoneSubAction: subAction
            ? { ...state.zoneSubAction, [normalizedZone]: subAction }
            : state.zoneSubAction,
          zoneFiles: bucket
            ? { ...state.zoneFiles, [bucket]: nextFiles }
            : state.zoneFiles,
          lastZoneByDomain: {
            ...state.lastZoneByDomain,
            [nextDomain]: normalizedZone,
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
        const root = document.documentElement;
        root.classList.add("theme-switching");
        root.classList.toggle("dark", next);
        syncThemeColorMeta(next);
        // Force synchronous style flush so CSS variables update in one atomic frame (no white-on-white flash)
        void root.offsetHeight;
        window.requestAnimationFrame(() => {
          root.classList.remove("theme-switching");
        });
        localStorage.setItem("omni_theme", next ? "dark" : "light");
        return { darkMode: next };
      }),

    refreshHealth: async () => {
      set({ healthLoading: true });
      try {
        await ensureDesktopSession();
        const health = await fetchHealth();
        set({
          health,
          healthError: null,
          healthStatusKind: "ok",
          healthLoading: false,
        });
      } catch (err) {
        const isUnpaired = err instanceof ApiHttpError && err.status === 401;
        set({
          health: null,
          healthError: err instanceof Error ? err.message : "无法连接到本地引擎",
          healthStatusKind: isUnpaired ? "unpaired" : "offline",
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

    removeTaskById: async (taskId) => {
      try {
        await deleteTask(taskId);
      } catch {
        // If already cleaned on backend (e.g. after engine restart), still remove local snapshot
      }
      const unsub = activeSubscriptions.get(taskId);
      if (unsub) {
        activeSubscriptions.delete(taskId);
        unsub();
      }
      set((state) => ({
        tasks: state.tasks.filter((t) => t.task_id !== taskId),
      }));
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
