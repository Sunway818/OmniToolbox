import React, { useEffect } from "react";
import {
  AlertTriangle,
  AudioLines,
  Blocks,
  CheckCircle2,
  FolderCode,
  Loader2,
  PauseCircle,
  Plug,
  RefreshCw,
  ShieldAlert,
  Workflow,
} from "lucide-react";
import type { BackendPluginRecord, PluginStatus, PluginTier } from "../api/client";
import { usePluginStore } from "../plugins/usePluginStore";
import { GlassStage } from "./ui/GlassStage";
import { MacToggle } from "./ui/MacToggle";

function tierMeta(tier: PluginTier): { label: string; className: string } {
  if (tier === "standard") {
    return {
      label: "标准插件",
      className:
        "bg-[#2d6652]/[0.12] text-[#2d6652] dark:bg-[#6db39a]/[0.16] dark:text-[#6db39a]",
    };
  }
  if (tier === "dev") {
    return {
      label: "开发版内置",
      className:
        "bg-[#b3762a]/[0.14] text-[#b3762a] dark:bg-[#e0a960]/[0.16] dark:text-[#e0a960]",
    };
  }
  return {
    label: "本地扩展",
    className:
      "bg-[#7e5a68]/[0.14] text-[#7e5a68] dark:bg-[#c099a8]/[0.16] dark:text-[#c099a8]",
  };
}

function statusMeta(status: PluginStatus): {
  label: string;
  colorClass: string;
  icon: React.ReactNode;
} {
  switch (status) {
    case "loaded":
      return {
        label: "已加载",
        colorClass: "text-[#2d6652] dark:text-[#6db39a]",
        icon: <CheckCircle2 size={12.5} aria-hidden="true" />,
      };
    case "disabled":
      return {
        label: "已停用",
        colorClass: "text-[var(--ink-muted)]",
        icon: <PauseCircle size={12.5} aria-hidden="true" />,
      };
    case "incompatible":
      return {
        label: "版本不兼容",
        colorClass: "text-[#b3762a] dark:text-[#e0a960]",
        icon: <ShieldAlert size={12.5} aria-hidden="true" />,
      };
    case "error":
      return {
        label: "异常已隔离",
        colorClass: "text-[#b4533c] dark:text-[#df846e]",
        icon: <AlertTriangle size={12.5} aria-hidden="true" />,
      };
  }
}

const CAPABILITY_LABELS: Record<string, string> = {
  audio_adapter: "音频格式适配",
  workflow_node: "工作流节点",
  dev_diagnostics: "开发诊断",
};

export const PluginManagerPanel: React.FC = () => {
  const {
    buildEdition,
    engineEdition,
    allowLocalPlugins,
    apiVersion,
    localPluginsDir,
    plugins,
    audioAdapters,
    loading,
    reloadingLocal,
    busyPluginId,
    error,
    refreshPlugins,
    togglePlugin,
    reloadLocal,
  } = usePluginStore();

  useEffect(() => {
    void refreshPlugins();
  }, [refreshPlugins]);

  const activeEdition = engineEdition ?? buildEdition;
  const loadedCount = plugins.filter((p) => p.status === "loaded").length;

  const renderPluginCard = (plugin: BackendPluginRecord) => {
    const tier = tierMeta(plugin.tier);
    const st = statusMeta(plugin.status);
    const isBusy = busyPluginId === plugin.id;
    const isToggleDisabled = isBusy || plugin.status === "incompatible";

    return (
      <div
        key={plugin.id}
        className="rounded-[18px] p-4 transition-colors"
        style={{
          background: "var(--glass-subsurface)",
          border:
            plugin.status === "error"
              ? "1px solid rgba(180, 83, 60, 0.35)"
              : "1px solid var(--hairline)",
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="text-[13.5px] font-semibold"
                style={{ color: "var(--ink-primary)" }}
              >
                {plugin.name}
              </span>
              <span
                className="tabular-nums rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                style={{
                  background: "var(--glass-well)",
                  color: "var(--ink-secondary)",
                }}
              >
                v{plugin.version}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${tier.className}`}
              >
                {tier.label}
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-medium ${st.colorClass}`}
              >
                {st.icon}
                {st.label}
              </span>
            </div>

            <p
              className="text-[12.5px] leading-relaxed"
              style={{ color: "var(--ink-secondary)" }}
            >
              {plugin.description}
            </p>

            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
              <span className="tabular-nums" style={{ color: "var(--ink-muted)" }}>
                ID: {plugin.id} · API v{plugin.api_version}
              </span>
              {plugin.capabilities.map((cap) => (
                <span
                  key={cap}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium"
                  style={{
                    background: "var(--glass-elevated)",
                    color: "var(--ink-secondary)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  {cap === "workflow_node" ? (
                    <Workflow size={10.5} aria-hidden="true" />
                  ) : cap === "audio_adapter" ? (
                    <AudioLines size={10.5} aria-hidden="true" />
                  ) : (
                    <Plug size={10.5} aria-hidden="true" />
                  )}
                  {CAPABILITY_LABELS[cap] || cap}
                </span>
              ))}
              {plugin.workflow_nodes.length > 0 && (
                <span
                  className="tabular-nums rounded-full px-2 py-0.5 font-medium"
                  style={{
                    background: "var(--zone-accent-soft)",
                    color: "var(--zone-accent)",
                  }}
                >
                  提供 {plugin.workflow_nodes.length} 个工作流节点
                </span>
              )}
            </div>

            {plugin.error && (
              <div className="mt-2 break-words rounded-[12px] border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-300">
                {plugin.error}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2 pt-0.5">
            {isBusy && (
              <Loader2
                size={14}
                className="animate-spin"
                style={{ color: "var(--ink-muted)" }}
                aria-hidden="true"
              />
            )}
            <MacToggle
              checked={plugin.enabled && plugin.status === "loaded"}
              onChange={(checked) => void togglePlugin(plugin.id, checked)}
              label={plugin.status === "loaded" ? "已启用" : "已停用"}
              disabled={isToggleDisabled}
              ariaLabel={`${plugin.name} 插件开关（${plugin.status === "loaded" ? "已启用" : "已停用"}）`}
            />
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Main Plugin Registry Stage */}
      <GlassStage className="p-5 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2
                className="text-balance text-[15px] font-semibold"
                style={{ color: "var(--ink-primary)" }}
              >
                模块化插件管理
              </h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  activeEdition === "dev"
                    ? "bg-[#b3762a]/[0.14] text-[#b3762a] dark:bg-[#e0a960]/[0.16] dark:text-[#e0a960]"
                    : "bg-[#2d6652]/[0.13] text-[#2d6652] dark:bg-[#6db39a]/[0.16] dark:text-[#6db39a]"
                }`}
              >
                {activeEdition === "dev"
                  ? "私人开发版 · 支持本地扩展"
                  : "公开发行版 · 仅标准插件"}
              </span>
              <span
                className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium"
                style={{
                  background: "var(--glass-well)",
                  color: "var(--ink-muted)",
                }}
              >
                Plugin API v{apiVersion}
              </span>
            </div>
            <p className="mt-1 text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
              统一管理插件加载、卸载与异常隔离；启用的扩展节点会自动同步至「工作流工作室」。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {allowLocalPlugins && (
              <button
                type="button"
                disabled={reloadingLocal}
                onClick={() => void reloadLocal()}
                className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FolderCode size={13} aria-hidden="true" />
                {reloadingLocal ? "重载中…" : "重载本地插件"}
              </button>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void refreshPlugins()}
              className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                size={12.5}
                className={loading ? "animate-spin" : ""}
                aria-hidden="true"
              />
              {loading ? "刷新中…" : "刷新状态"}
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            aria-live="polite"
            className="mb-4 break-words rounded-2xl border border-rose-500/25 bg-rose-500/10 px-4 py-2.5 text-[12.5px] text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        {plugins.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center gap-2 rounded-[18px] py-10 text-center"
            style={{
              background: "var(--glass-subsurface)",
              border: "1px dashed var(--drop-border)",
            }}
          >
            <Blocks size={22} style={{ color: "var(--ink-muted)" }} aria-hidden="true" />
            <div className="text-[13px] font-medium" style={{ color: "var(--ink-secondary)" }}>
              {loading ? "正在加载插件列表…" : "当前未检测到已注册插件"}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1 text-[11.5px]">
              <span className="tabular-nums" style={{ color: "var(--ink-muted)" }}>
                共 {plugins.length} 个插件 · 已加载 {loadedCount} 个
              </span>
              {allowLocalPlugins && localPluginsDir && (
                <span
                  className="hidden max-w-[380px] truncate font-mono text-[11px] sm:inline"
                  style={{ color: "var(--ink-muted)" }}
                  title={localPluginsDir}
                >
                  本地目录：{localPluginsDir}
                </span>
              )}
            </div>
            {plugins.map(renderPluginCard)}
          </div>
        )}
      </GlassStage>

      {/* Audio Format Adapter Extension Points */}
      <GlassStage className="p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2
              className="text-balance text-[15px] font-semibold"
              style={{ color: "var(--ink-primary)" }}
            >
              音频格式适配接口
            </h2>
            <p className="mt-0.5 text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
              预留格式识别、授权解码器与自定义格式适配挂点；插件停用时对应适配器自动安全卸载
            </p>
          </div>
          <span
            className="tabular-nums rounded-full px-2.5 py-0.5 text-[11px] font-medium"
            style={{
              background: "var(--glass-well)",
              color: "var(--ink-secondary)",
            }}
          >
            已激活 {audioAdapters.length} 个适配器
          </span>
        </div>

        {audioAdapters.length === 0 ? (
          <div
            className="rounded-[16px] px-4 py-6 text-center text-[12.5px]"
            style={{
              background: "var(--glass-subsurface)",
              color: "var(--ink-muted)",
              border: "1px solid var(--hairline)",
            }}
          >
            当前无已激活的音频格式适配器（启用相关插件后将自动注册）
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {audioAdapters.map((adapter) => (
              <div
                key={adapter.adapter_id}
                className="rounded-[16px] p-3.5"
                style={{
                  background: "var(--glass-subsurface)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="truncate text-[13px] font-semibold"
                    style={{ color: "var(--ink-primary)" }}
                  >
                    {adapter.display_name}
                  </span>
                  <span
                    className="tabular-nums shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium"
                    style={{
                      background: "var(--glass-well)",
                      color: "var(--ink-muted)",
                    }}
                  >
                    优先级 {adapter.priority}
                  </span>
                </div>
                <p
                  className="mt-1 text-[11.5px] leading-relaxed"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  {adapter.description}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {adapter.extensions.map((ext) => (
                    <span
                      key={ext}
                      className="rounded-full px-2 py-0.5 font-mono text-[11px] font-medium uppercase"
                      style={{
                        background: "var(--zone-accent-soft)",
                        color: "var(--zone-accent)",
                      }}
                    >
                      {ext}
                    </span>
                  ))}
                  <span
                    className="ml-auto text-[11px]"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    {adapter.is_authorized_decoder ? "授权解码接口" : "标准识别适配"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </GlassStage>
    </div>
  );
};
