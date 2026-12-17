import { create } from "zustand";
import { EDITION_BUNDLE } from "virtual:omni-edition-plugins";
import {
  AppEdition,
  AudioAdapterRecord,
  BackendPluginRecord,
  disablePlugin,
  enablePlugin,
  fetchPlugins,
  PluginWorkflowNodeDescriptor,
  reloadLocalPlugins,
} from "../api/client";
import { syncPluginWorkflowNodes } from "../workflow/nodeRegistry";
import { BUILD_EDITION } from "./edition";
import type { FrontendPluginModule } from "./types";

interface PluginStoreState {
  buildEdition: AppEdition;
  engineEdition: AppEdition | null;
  editionLocked: boolean;
  allowLocalPlugins: boolean;
  allowDevTools: boolean;
  apiVersion: string;
  localPluginsDir: string | null;
  plugins: BackendPluginRecord[];
  audioAdapters: AudioAdapterRecord[];
  workflowNodes: PluginWorkflowNodeDescriptor[];
  frontendPlugins: FrontendPluginModule[];
  loading: boolean;
  reloadingLocal: boolean;
  busyPluginId: string | null;
  error: string | null;
  refreshPlugins: () => Promise<void>;
  togglePlugin: (pluginId: string, enable: boolean) => Promise<void>;
  reloadLocal: () => Promise<void>;
}

// Register compile-time edition frontend plugins with fault isolation
function initFrontendPlugins(): FrontendPluginModule[] {
  const registered: FrontendPluginModule[] = [];
  for (const mod of EDITION_BUNDLE.frontendPlugins) {
    try {
      mod.onRegister?.();
      registered.push(mod);
    } catch (err) {
      console.warn(`[OmniToolbox Plugin] Frontend plugin ${mod.id} isolated:`, err);
    }
  }
  return registered;
}

const INITIAL_FRONTEND_PLUGINS = initFrontendPlugins();

export const usePluginStore = create<PluginStoreState>((set, get) => ({
  buildEdition: BUILD_EDITION,
  engineEdition: null,
  editionLocked: false,
  allowLocalPlugins: false,
  allowDevTools: BUILD_EDITION === "dev",
  apiVersion: "1.0",
  localPluginsDir: null,
  plugins: [],
  audioAdapters: [],
  workflowNodes: [],
  frontendPlugins: INITIAL_FRONTEND_PLUGINS,
  loading: false,
  reloadingLocal: false,
  busyPluginId: null,
  error: null,

  refreshPlugins: async () => {
    set({ loading: true, error: null });
    try {
      const snap = await fetchPlugins();
      syncPluginWorkflowNodes(snap.workflow_nodes);
      set({
        engineEdition: snap.edition,
        editionLocked: snap.locked,
        allowLocalPlugins: snap.allow_local_plugins,
        allowDevTools: BUILD_EDITION === "dev" && snap.allow_dev_tools,
        apiVersion: snap.api_version,
        localPluginsDir: snap.local_plugins_dir,
        plugins: snap.plugins,
        audioAdapters: snap.audio_adapters,
        workflowNodes: snap.workflow_nodes,
        loading: false,
      });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : "读取插件状态失败",
      });
    }
  },

  togglePlugin: async (pluginId, enable) => {
    set({ busyPluginId: pluginId, error: null });
    try {
      const res = enable
        ? await enablePlugin(pluginId)
        : await disablePlugin(pluginId);
      syncPluginWorkflowNodes(res.workflow_nodes);
      set({
        plugins: get().plugins.map((p) => (p.id === pluginId ? res.plugin : p)),
        audioAdapters: res.audio_adapters,
        workflowNodes: res.workflow_nodes,
        busyPluginId: null,
      });
    } catch (err) {
      set({
        busyPluginId: null,
        error: err instanceof Error ? err.message : "切换插件状态失败",
      });
    }
  },

  reloadLocal: async () => {
    set({ reloadingLocal: true, error: null });
    try {
      const res = await reloadLocalPlugins();
      syncPluginWorkflowNodes(res.workflow_nodes);
      set({
        plugins: res.plugins,
        audioAdapters: res.audio_adapters,
        workflowNodes: res.workflow_nodes,
        reloadingLocal: false,
      });
    } catch (err) {
      set({
        reloadingLocal: false,
        error: err instanceof Error ? err.message : "重载本地插件失败",
      });
    }
  },
}));
