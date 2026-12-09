import { create } from "zustand";
import {
  cancelTask,
  clearFinishedTasks,
  fetchHealth,
  HealthStatus,
  listTasks,
  subscribeTaskEvents,
  TaskRecord,
} from "../api/client";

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

export const useAppStore = create<AppState>((set, get) => ({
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
      const tasks = await listTasks();
      set({ tasks });
    } catch {
      // ignore if engine offline
    }
  },

  enqueueTasks: (newTasks) => {
    set((state) => {
      const existingIds = new Set(newTasks.map((t) => t.task_id));
      const merged = [
        ...newTasks,
        ...state.tasks.filter((t) => !existingIds.has(t.task_id)),
      ];
      return { tasks: merged };
    });

    newTasks.forEach((task) => {
      activeSubscriptions.get(task.task_id)?.();
      const unsub = subscribeTaskEvents(task.task_id, (updated) => {
        set((state) => ({
          tasks: state.tasks.map((t) =>
            t.task_id === updated.task_id ? updated : t,
          ),
        }));
        if (["done", "error", "cancelled"].includes(updated.status)) {
          activeSubscriptions.delete(task.task_id);
        }
      });
      activeSubscriptions.set(task.task_id, unsub);
    });
  },

  cancelTaskById: async (taskId) => {
    await cancelTask(taskId);
  },

  clearDoneTasks: async () => {
    await clearFinishedTasks();
    set((state) => ({
      tasks: state.tasks.filter(
        (t) => !["done", "error", "cancelled"].includes(t.status),
      ),
    }));
  },
}));
