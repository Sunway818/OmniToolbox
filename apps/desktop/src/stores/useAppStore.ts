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

export type StudioDomain = "docs" | "audio";

export type ZoneId =
  | "doc-pdf"
  | "doc-word"
  | "doc-ppt"
  | "doc-images"
  | "audio-extract"
  | "audio-transcode"
  | "audio-edit"
  | "audio-enhance"
  | "settings";

interface AppState {
  domain: StudioDomain;
  activeZone: ZoneId;
  lastZoneByDomain: Record<StudioDomain, ZoneId>;
  darkMode: boolean;
  health: HealthStatus | null;
  healthError: string | null;
  tasks: TaskRecord[];
  setDomain: (domain: StudioDomain) => void;
  setActiveZone: (zone: ZoneId) => void;
  toggleDarkMode: () => void;
  refreshHealth: () => Promise<void>;
  loadTasks: () => Promise<void>;
  enqueueTasks: (newTasks: TaskRecord[]) => void;
  cancelTaskById: (taskId: string) => Promise<void>;
  clearDoneTasks: () => Promise<void>;
}

const activeSubscriptions = new Map<string, () => void>();

export const useAppStore = create<AppState>((set) => ({
  domain: "docs",
  activeZone: "doc-pdf",
  lastZoneByDomain: {
    docs: "doc-pdf",
    audio: "audio-extract",
  },
  darkMode: false,
  health: null,
  healthError: null,
  tasks: [],

  setDomain: (domain) =>
    set((state) => ({
      domain,
      activeZone: state.lastZoneByDomain[domain],
    })),

  setActiveZone: (zone) =>
    set((state) => {
      if (zone === "settings") {
        return { activeZone: "settings" };
      }
      const nextDomain: StudioDomain = zone.startsWith("audio-") ? "audio" : "docs";
      return {
        domain: nextDomain,
        activeZone: zone,
        lastZoneByDomain: {
          ...state.lastZoneByDomain,
          [nextDomain]: zone,
        },
      };
    }),

  toggleDarkMode: () =>
    set((state) => {
      const next = !state.darkMode;
      document.documentElement.classList.toggle("dark", next);
      return { darkMode: next };
    }),

  refreshHealth: async () => {
    try {
      const health = await fetchHealth();
      set({ health, healthError: null });
    } catch (err) {
      set({
        health: null,
        healthError: err instanceof Error ? err.message : "无法连接到本地引擎",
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
