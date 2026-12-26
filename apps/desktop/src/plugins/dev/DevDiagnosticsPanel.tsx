import React, { useEffect, useState } from "react";
import { Bug, FolderCode, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import {
  fetchPluginDiagnostics,
  PluginDiagnosticsSnapshot,
} from "../../api/client";
import { GlassStage } from "../../components/ui/GlassStage";
import { BUILD_EDITION } from "../edition";
import { usePluginStore } from "../usePluginStore";

/**
 * Dev-only Developer Diagnostics & Local Plugin Guide panel.
 * Physically excluded from Public release bundles by Vite's `editionBoundary` plugin.
 */
export const DevDiagnosticsPanel: React.FC = () => {
  const { reloadLocal, reloadingLocal, localPluginsDir, plugins } = usePluginStore();
  const [diag, setDiag] = useState<PluginDiagnosticsSnapshot | null>(null);
  const [diagErr, setDiagErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadDiag = async () => {
    setLoading(true);
    setDiagErr(null);
    try {
      const snap = await fetchPluginDiagnostics();
      setDiag(snap);
    } catch (err) {
      setDiagErr(err instanceof Error ? err.message : "读取开发者诊断失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDiag();
  }, [plugins.length]);

  return (
    <div className="space-y-5">
      <GlassStage className="p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-[10px]"
              style={{
                background: "var(--zone-accent-soft)",
                color: "var(--zone-accent)",
              }}
            >
              <Bug size={16} aria-hidden="true" />
            </span>
            <div>
              <h2
                className="text-balance text-[15px] font-semibold"
                style={{ color: "var(--ink-primary)" }}
              >
                私人开发版 · 运行时诊断工具
              </h2>
              <p className="text-[12px]" style={{ color: "var(--ink-secondary)" }}>
                此模块仅编译进 Private Dev 构建，公开发行包构建阶段会被物理剥离
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={reloadingLocal}
              onClick={() => void reloadLocal().then(() => loadDiag())}
              className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw
                size={12.5}
                className={reloadingLocal ? "animate-spin" : ""}
                aria-hidden="true"
              />
              {reloadingLocal ? "重载中…" : "重载本地插件"}
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadDiag()}
              className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? (
                <Loader2 size={12.5} className="animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck size={12.5} aria-hidden="true" />
              )}
              {loading ? "诊断中…" : "刷新诊断"}
            </button>
          </div>
        </div>

        {diagErr && (
          <div
            role="alert"
            aria-live="polite"
            className="mb-4 break-words rounded-2xl border border-amber-700/20 bg-amber-500/10 px-4 py-2.5 text-[12.5px] text-amber-900 dark:text-amber-200"
          >
            {diagErr}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <div
            className="rounded-[16px] p-3.5"
            style={{
              background: "var(--glass-subsurface)",
              border: "1px solid var(--hairline)",
            }}
          >
            <div className="text-[11px] font-medium" style={{ color: "var(--ink-muted)" }}>
              构建配置 (前 / 后端)
            </div>
            <div
              className="tabular-nums mt-1 text-[14px] font-semibold"
              style={{ color: "var(--ink-primary)" }}
            >
              {BUILD_EDITION.toUpperCase()} /{" "}
              {diag?.edition.edition ? diag.edition.edition.toUpperCase() : "检测中…"}
            </div>
          </div>

          <div
            className="rounded-[16px] p-3.5"
            style={{
              background: "var(--glass-subsurface)",
              border: "1px solid var(--hairline)",
            }}
          >
            <div className="text-[11px] font-medium" style={{ color: "var(--ink-muted)" }}>
              插件健康统计
            </div>
            <div
              className="tabular-nums mt-1 text-[14px] font-semibold"
              style={{ color: "var(--ink-primary)" }}
            >
              已加载 {diag?.plugin_counts.loaded ?? 0} · 异常隔离{" "}
              {diag?.plugin_counts.error ?? 0}
            </div>
          </div>

          <div
            className="rounded-[16px] p-3.5"
            style={{
              background: "var(--glass-subsurface)",
              border: "1px solid var(--hairline)",
            }}
          >
            <div className="text-[11px] font-medium" style={{ color: "var(--ink-muted)" }}>
              扩展挂点统计
            </div>
            <div
              className="tabular-nums mt-1 text-[14px] font-semibold"
              style={{ color: "var(--ink-primary)" }}
            >
              音频适配 {diag?.audio_adapter_count ?? 0} · 节点 {diag?.workflow_node_count ?? 0}
            </div>
          </div>
        </div>
      </GlassStage>

      <GlassStage className="p-5 sm:p-6">
        <div className="mb-3 flex items-center gap-2">
          <FolderCode size={15} style={{ color: "var(--zone-accent)" }} aria-hidden="true" />
          <h3 className="text-balance text-[14px] font-semibold" style={{ color: "var(--ink-primary)" }}>
            本地自定义插件目录 (仅 Dev 版生效)
          </h3>
        </div>
        <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
          将自定义插件目录放入下方路径，并导出 <code>create_plugin()</code> 返回{" "}
          <code>PluginBase</code> 实例，点击「重载本地插件」即可热载入工作流与音频适配器，单插件异常自动隔离：
        </p>
        <div
          className="mt-3 select-all overflow-x-auto rounded-[12px] px-3.5 py-2.5 font-mono text-[12px]"
          style={{
            background: "var(--glass-subsurface)",
            color: "var(--ink-primary)",
            border: "1px solid var(--hairline)",
          }}
        >
          {localPluginsDir || diag?.local_plugins_dir || "workspace/plugins_local/<your_plugin>/plugin.py"}
        </div>
      </GlassStage>
    </div>
  );
};
