import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Blocks,
  Bug,
  Check,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  cleanupStorage,
  fetchStorageSummary,
  getApiBase,
  isTauriRuntime,
  setApiBase,
  StorageBucketName,
  StorageSummary,
  updateEngineSettings,
} from "../api/client";
import { PluginManagerPanel } from "../components/PluginManagerPanel";
import { GlassStage } from "../components/ui/GlassStage";
import { MacSelect } from "../components/ui/MacSelect";
import { MacToggle } from "../components/ui/MacToggle";
import { SegmentedControl, SegmentOption } from "../components/ui/SegmentedControl";
import { usePluginStore } from "../plugins/usePluginStore";
import { useAppStore } from "../stores/useAppStore";

type SettingsTab = "engine" | "plugins" | "dev";

function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatClock(epochSec?: number): string {
  if (!epochSec || !Number.isFinite(epochSec)) return "";
  const d = new Date(epochSec * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

export const Settings: React.FC = () => {
  const { health, healthLoading, healthError, healthStatusKind, refreshHealth, loadTasks } =
    useAppStore();
  const { frontendPlugins, plugins } = usePluginStore();
  const [activeTab, setActiveTab] = useState<SettingsTab>("engine");
  const [apiUrl, setApiUrl] = useState(getApiBase());
  const [outputDir, setOutputDir] = useState(health?.settings?.custom_output_dir || "");
  const [loPath, setLoPath] = useState(
    health?.settings?.custom_libreoffice_path || "",
  );
  const [ffmpegPath, setFfmpegPath] = useState(
    health?.settings?.custom_ffmpeg_path || "",
  );

  // Persistent GC & history policy state
  const [autoCleanupEnabled, setAutoCleanupEnabled] = useState<boolean>(
    health?.settings?.auto_cleanup_enabled ?? true,
  );
  const [tempRetentionHours, setTempRetentionHours] = useState<number>(
    health?.settings?.temp_retention_hours ?? 6,
  );
  const [uploadRetentionHours, setUploadRetentionHours] = useState<number>(
    health?.settings?.upload_retention_hours ?? 24,
  );
  const [outputRetentionDays, setOutputRetentionDays] = useState<number>(
    health?.settings?.output_retention_days ?? 0,
  );
  const [taskHistoryLimit, setTaskHistoryLimit] = useState<number>(
    health?.settings?.task_history_limit ?? 200,
  );

  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [policySavedMsg, setPolicySavedMsg] = useState<string | null>(null);
  const [checkedNote, setCheckedNote] = useState<string | null>(null);
  const [storage, setStorage] = useState<StorageSummary | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [cleaningTarget, setCleaningTarget] = useState<string | null>(null);
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);
  const [confirmClearOutputs, setConfirmClearOutputs] = useState(false);
  const hydratedRef = useRef(false);
  const desktopMode = isTauriRuntime();

  const devPanelPlugins = useMemo(
    () => frontendPlugins.filter((p) => Boolean(p.DevToolsPanel)),
    [frontendPlugins],
  );

  const tabOptions = useMemo<SegmentOption<SettingsTab>[]>(() => {
    const base: SegmentOption<SettingsTab>[] = [
      {
        id: "engine",
        label: "环境与存储",
        icon: <SlidersHorizontal size={13.5} />,
      },
      {
        id: "plugins",
        label: plugins.length > 0 ? `插件管理 (${plugins.length})` : "插件管理",
        icon: <Blocks size={13.5} />,
      },
    ];
    if (devPanelPlugins.length > 0) {
      base.push({
        id: "dev",
        label: "开发者调试",
        icon: <Bug size={13.5} />,
      });
    }
    return base;
  }, [plugins.length, devPanelPlugins.length]);

  const loadStorage = useCallback(async () => {
    setStorageLoading(true);
    try {
      const summary = await fetchStorageSummary();
      setStorage(summary);
    } catch {
      // engine offline or unpaired
    } finally {
      setStorageLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "engine" && health) {
      void loadStorage();
    }
  }, [activeTab, health, loadStorage]);

  useEffect(() => {
    if (!health || hydratedRef.current) return;
    hydratedRef.current = true;
    const s = health.settings;
    if (s) {
      setOutputDir(s.custom_output_dir || "");
      setLoPath(s.custom_libreoffice_path || "");
      setFfmpegPath(s.custom_ffmpeg_path || "");
      setAutoCleanupEnabled(s.auto_cleanup_enabled);
      setTempRetentionHours(s.temp_retention_hours);
      setUploadRetentionHours(s.upload_retention_hours);
      setOutputRetentionDays(s.output_retention_days);
      setTaskHistoryLimit(s.task_history_limit);
    }
  }, [health]);

  const handleBrowsePath = async (
    kind: "output" | "libreoffice" | "ffmpeg",
  ) => {
    if (!desktopMode) return;
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({
        directory: kind === "output",
        multiple: false,
        title:
          kind === "output"
            ? "选择默认输出文件夹"
            : kind === "libreoffice"
              ? "选择 LibreOffice (soffice) 可执行文件"
              : "选择 FFmpeg 可执行文件",
      });
      if (typeof picked === "string" && picked.trim()) {
        if (kind === "output") setOutputDir(picked);
        else if (kind === "libreoffice") setLoPath(picked);
        else setFfmpegPath(picked);
      }
    } catch {
      // ignore user cancellation or dialog errors
    }
  };

  const persistAllSettings = async (target: "paths" | "policy") => {
    if (target === "paths") {
      setSavedMsg(null);
      setApiBase(apiUrl);
    } else {
      setPolicySavedMsg(null);
    }
    try {
      if (target === "paths") {
        await updateEngineSettings({
          custom_output_dir: outputDir,
          custom_libreoffice_path: loPath,
          custom_ffmpeg_path: ffmpegPath,
        });
      } else {
        await updateEngineSettings({
          auto_cleanup_enabled: autoCleanupEnabled,
          temp_retention_hours: tempRetentionHours,
          upload_retention_hours: uploadRetentionHours,
          output_retention_days: outputRetentionDays,
          task_history_limit: taskHistoryLimit,
        });
      }
      await Promise.all([refreshHealth(), loadStorage(), loadTasks()]);
      if (target === "paths") {
        setSavedMsg("配置已永久保存（重启软件后仍生效）");
        setTimeout(() => setSavedMsg(null), 3200);
      } else {
        setPolicySavedMsg("清理策略已永久保存");
        setTimeout(() => setPolicySavedMsg(null), 3000);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "保存失败，请确认引擎已启动";
      if (target === "paths") setSavedMsg(msg);
      else setPolicySavedMsg(msg);
    }
  };

  const handleCleanup = async (
    targets: StorageBucketName[],
    key: string,
  ) => {
    setCleaningTarget(key);
    setCleanupNotice(null);
    setConfirmClearOutputs(false);
    try {
      const res = await cleanupStorage({ targets, older_than_hours: 0 });
      setStorage(res.summary);
      if (targets.includes("outputs")) {
        await loadTasks();
      }
      if (res.removed_files > 0) {
        setCleanupNotice(
          `已清理 ${res.removed_files} 个文件，释放 ${formatStorageBytes(res.freed_bytes)} 空间${
            res.skipped_files > 0 ? `（跳过 ${res.skipped_files} 个正在使用中的文件）` : ""
          }`,
        );
      } else {
        setCleanupNotice(
          res.skipped_files > 0
            ? `有 ${res.skipped_files} 个文件正在使用中被安全跳过`
            : "当前所选目录已很干净，没有可清理文件",
        );
      }
    } catch (err) {
      setCleanupNotice(err instanceof Error ? err.message : "清理失败，请确认引擎连接正常");
    } finally {
      setCleaningTarget(null);
    }
  };

  const handleRecheck = async () => {
    setCheckedNote(null);
    await Promise.all([refreshHealth(), loadStorage()]);
    const now = new Date();
    const stamp = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
    const latest = useAppStore.getState();
    setCheckedNote(latest.health ? `已刷新 · ${stamp}` : `检测失败 · ${stamp}`);
  };

  const deps = [
    {
      name: "Python 核心引擎",
      ok: Boolean(health),
      detail: health ? `Python ${health.python_version} · ${health.platform}` : "未连接",
    },
    {
      name: "FFmpeg 音视频管线",
      ok: Boolean(health?.dependencies.ffmpeg.available),
      detail: health?.dependencies.ffmpeg.path || "未检测到 FFmpeg",
    },
    {
      name: "LibreOffice 文档渲染",
      ok: Boolean(health?.dependencies.libreoffice.available),
      detail: health?.dependencies.libreoffice.path || "未检测到 soffice",
    },
    {
      name: "离线 OCR 引擎",
      ok: Boolean(health?.dependencies.ocr?.available),
      detail: health?.dependencies.ocr?.available
        ? health.dependencies.ocr.version || "RapidOCR (ONNX) 就绪"
        : "未检测到 RapidOCR ONNX",
    },
  ];

  const tempAndUploadsBytes =
    (storage?.buckets.temp.bytes ?? 0) + (storage?.buckets.uploads.bytes ?? 0);

  return (
    <div className="space-y-5">
      <div className="flex min-w-0 items-center justify-between gap-4">
        <SegmentedControl
          options={tabOptions}
          value={activeTab}
          onChange={setActiveTab}
        />
      </div>

      {activeTab === "plugins" ? (
        <PluginManagerPanel />
      ) : activeTab === "dev" && devPanelPlugins.length > 0 ? (
        <div className="space-y-5">
          {devPanelPlugins.map((p) => {
            const Panel = p.DevToolsPanel!;
            return <Panel key={p.id} />;
          })}
        </div>
      ) : (
        <div className="space-y-5">
          {/* 1. Environment Self-Check */}
          <GlassStage className="p-6 sm:p-7">
            <div className="mb-5 flex items-center justify-between gap-4">
              <div>
                <h2
                  className="text-[15px] font-semibold"
                  style={{ color: "var(--ink-primary)" }}
                >
                  运行环境自检
                </h2>
                <p className="mt-0.5 text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
                  本地离线处理引擎状态 · 支持随时切换至云端服务地址
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                {checkedNote && (
                  <span
                    className="tabular-nums text-[11.5px] font-medium"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    {checkedNote}
                  </span>
                )}
                <button
                  type="button"
                  disabled={healthLoading}
                  onClick={() => void handleRecheck()}
                  className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium disabled:opacity-60"
                >
                  <RefreshCw size={13} className={healthLoading ? "animate-spin" : ""} />
                  {healthLoading ? "正在检测..." : "重新检测"}
                </button>
              </div>
            </div>

            {healthError && (
              <div
                className={`mb-5 rounded-2xl border px-4 py-3 text-[12.5px] ${
                  healthStatusKind === "unpaired"
                    ? "border-amber-700/20 bg-amber-500/10 text-amber-900 dark:border-amber-400/25 dark:text-amber-200"
                    : "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                }`}
              >
                {healthStatusKind === "unpaired"
                  ? `当前浏览器标签页尚未完成安全配对：${healthError}`
                  : `未连接到处理引擎：${healthError}`}
              </div>
            )}

            <div className="grid gap-3.5 sm:grid-cols-2">
              {deps.map((d) => (
                <div
                  key={d.name}
                  className="rounded-[18px] p-4"
                  style={{
                    background: "var(--glass-subsurface)",
                    border: "1px solid var(--hairline)",
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className="text-[13px] font-semibold"
                      style={{ color: "var(--ink-primary)" }}
                    >
                      {d.name}
                    </span>
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full ${
                        d.ok
                          ? "bg-emerald-600/15 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300"
                          : "bg-rose-600/15 text-rose-700 dark:bg-rose-400/15 dark:text-rose-300"
                      }`}
                    >
                      {d.ok ? (
                        <Check size={12} strokeWidth={2.5} />
                      ) : (
                        <X size={12} strokeWidth={2.5} />
                      )}
                    </span>
                  </div>
                  <div
                    className="tabular-nums mt-2 break-all text-[11.5px] leading-relaxed"
                    style={{ color: "var(--ink-muted)" }}
                    title={d.detail}
                  >
                    {d.detail}
                  </div>
                </div>
              ))}
            </div>
          </GlassStage>

          {/* 2. Persistent Path & Service Config */}
          <GlassStage className="p-6 sm:p-7">
            <div className="mb-5">
              <h2
                className="text-[15px] font-semibold"
                style={{ color: "var(--ink-primary)" }}
              >
                路径与服务配置
              </h2>
              <p className="mt-1 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                配置会自动持久化保存到本地工作区，重启应用后保持生效。
                {!desktopMode &&
                  " 当前为浏览器预览模式，无法弹出本机目录选择框，请直接粘贴完整路径；桌面客户端支持一键浏览选择。"}
              </p>
            </div>

            <div className="space-y-4 text-[13px]">
              <div>
                <label
                  className="mb-1.5 block text-[12px] font-medium"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  引擎 API 地址（本地模式 / 云端集群）
                </label>
                <input
                  type="text"
                  value={apiUrl}
                  onChange={(e) => setApiUrl(e.target.value)}
                  placeholder="留空默认使用本地引擎（浏览器预览走同源代理 / 桌面端走 http://127.0.0.1:18765）"
                  className="mac-input tabular-nums w-full rounded-[14px] px-4 py-2.5 text-[13px]"
                />
              </div>

              <div>
                <label
                  className="mb-1.5 block text-[12px] font-medium"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  默认输出目录
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={outputDir}
                    onChange={(e) => setOutputDir(e.target.value)}
                    placeholder={
                      health?.output_dir
                        ? `留空默认使用：${health.output_dir}`
                        : "留空则保存在工作区 outputs 目录"
                    }
                    className="mac-input min-w-0 flex-1 rounded-[14px] px-4 py-2.5 text-[13px]"
                  />
                  <button
                    type="button"
                    disabled={!desktopMode}
                    onClick={() => void handleBrowsePath("output")}
                    className="btn-ghost-glass inline-flex h-[42px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[14px] px-3.5 text-[12.5px] font-medium disabled:cursor-not-allowed disabled:opacity-45"
                    title={
                      desktopMode
                        ? "浏览选择本机文件夹"
                        : "桌面客户端支持一键浏览文件夹，浏览器预览模式请直接粘贴路径"
                    }
                  >
                    <FolderOpen size={14} />
                    <span>选择目录</span>
                  </button>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    className="mb-1.5 block text-[12px] font-medium"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    LibreOffice 路径
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={loPath}
                      onChange={(e) => setLoPath(e.target.value)}
                      placeholder={
                        health?.dependencies.libreoffice.path
                          ? `留空自动检测：${health.dependencies.libreoffice.path}`
                          : "留空自动检测"
                      }
                      className="mac-input min-w-0 flex-1 rounded-[14px] px-4 py-2.5 text-[13px]"
                    />
                    <button
                      type="button"
                      disabled={!desktopMode}
                      onClick={() => void handleBrowsePath("libreoffice")}
                      className="btn-ghost-glass flex h-[42px] w-[42px] shrink-0 cursor-pointer items-center justify-center rounded-[14px] disabled:cursor-not-allowed disabled:opacity-45"
                      title={
                        desktopMode
                          ? "浏览选择 soffice 可执行文件"
                          : "桌面客户端支持浏览文件，浏览器预览请直接粘贴路径"
                      }
                      aria-label="选择 LibreOffice 路径"
                    >
                      <FolderOpen size={14} />
                    </button>
                  </div>
                </div>
                <div>
                  <label
                    className="mb-1.5 block text-[12px] font-medium"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    FFmpeg 路径
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={ffmpegPath}
                      onChange={(e) => setFfmpegPath(e.target.value)}
                      placeholder={
                        health?.dependencies.ffmpeg.path
                          ? `留空自动检测：${health.dependencies.ffmpeg.path}`
                          : "留空自动检测"
                      }
                      className="mac-input min-w-0 flex-1 rounded-[14px] px-4 py-2.5 text-[13px]"
                    />
                    <button
                      type="button"
                      disabled={!desktopMode}
                      onClick={() => void handleBrowsePath("ffmpeg")}
                      className="btn-ghost-glass flex h-[42px] w-[42px] shrink-0 cursor-pointer items-center justify-center rounded-[14px] disabled:cursor-not-allowed disabled:opacity-45"
                      title={
                        desktopMode
                          ? "浏览选择 ffmpeg 可执行文件"
                          : "桌面客户端支持浏览文件，浏览器预览请直接粘贴路径"
                      }
                      aria-label="选择 FFmpeg 路径"
                    >
                      <FolderOpen size={14} />
                    </button>
                  </div>
                </div>
              </div>

              <div
                className="flex items-center justify-between pt-4"
                style={{ borderTop: "1px solid var(--hairline)" }}
              >
                <span className="text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
                  {savedMsg || ""}
                </span>
                <button
                  type="button"
                  onClick={() => void persistAllSettings("paths")}
                  className="btn-espresso inline-flex cursor-pointer items-center gap-2 rounded-full px-6 py-2.5 text-[13px] font-medium"
                >
                  保存配置
                </button>
              </div>
            </div>
          </GlassStage>

          {/* 3. Workspace Storage & Automatic Cache GC */}
          <GlassStage className="p-6 sm:p-7">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <HardDrive size={15} style={{ color: "var(--zone-accent)" }} />
                  <h2
                    className="text-[15px] font-semibold"
                    style={{ color: "var(--ink-primary)" }}
                  >
                    存储与缓存管理
                  </h2>
                  {storage && (
                    <span
                      className="tabular-nums rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                      style={{
                        background: "var(--glass-well)",
                        color: "var(--ink-secondary)",
                      }}
                    >
                      共 {formatStorageBytes(storage.total_bytes)} · {storage.total_files} 个文件
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
                  自动回收过期的临时预览与上传暂存文件，处理成品目录默认永久保留不自动删除
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={storageLoading}
                  onClick={() => void loadStorage()}
                  className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-medium disabled:opacity-50"
                >
                  <RefreshCw size={12.5} className={storageLoading ? "animate-spin" : ""} />
                  刷新统计
                </button>
                <button
                  type="button"
                  disabled={
                    Boolean(cleaningTarget) || !storage || tempAndUploadsBytes === 0
                  }
                  onClick={() => void handleCleanup(["temp", "uploads"], "cache-all")}
                  className="btn-espresso inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {cleaningTarget === "cache-all" ? (
                    <Loader2 size={12.5} className="animate-spin" />
                  ) : (
                    <Trash2 size={12.5} />
                  )}
                  一键清理临时缓存
                </button>
              </div>
            </div>

            {/* 3 Managed Buckets Breakdown */}
            <div className="grid gap-3.5 sm:grid-cols-3">
              {(["temp", "uploads", "outputs"] as StorageBucketName[]).map((key) => {
                const info = storage?.buckets[key];
                const isOutputs = key === "outputs";
                const busyThis = cleaningTarget === key;
                return (
                  <div
                    key={key}
                    className="flex flex-col justify-between rounded-[18px] p-4"
                    style={{
                      background: "var(--glass-subsurface)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="text-[12.5px] font-semibold"
                          style={{ color: "var(--ink-primary)" }}
                        >
                          {info?.label ||
                            (key === "temp"
                              ? "预览与临时缓存"
                              : key === "uploads"
                                ? "上传暂存区"
                                : "处理成品目录")}
                        </span>
                        <span
                          className="tabular-nums text-[11px]"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          {info ? `${info.files} 个文件` : "—"}
                        </span>
                      </div>
                      <div
                        className="tabular-nums mt-2 text-[19px] font-semibold tracking-tight"
                        style={{ color: "var(--ink-primary)" }}
                      >
                        {info ? formatStorageBytes(info.bytes) : "—"}
                      </div>
                      <div
                        className="mt-1 text-[11px]"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        {key === "temp"
                          ? "缩略图与文档渲染缓存，可随时安全清理"
                          : key === "uploads"
                            ? "已上传的源文件副本，过期自动回收"
                            : "你导出的成品文件，默认永不自动清理"}
                      </div>
                    </div>

                    <div className="mt-3 pt-2.5" style={{ borderTop: "1px solid var(--hairline)" }}>
                      <button
                        type="button"
                        disabled={Boolean(cleaningTarget) || !info || info.files === 0}
                        onClick={() => {
                          if (isOutputs) {
                            setConfirmClearOutputs(true);
                          } else {
                            void handleCleanup([key], key);
                          }
                        }}
                        className="btn-ghost-glass inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-3 text-[11.5px] font-medium disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {busyThis ? (
                          <Loader2 size={11.5} className="animate-spin" />
                        ) : (
                          <Trash2 size={11.5} />
                        )}
                        {isOutputs ? "清空成品目录" : "立即清理"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Confirmation Guard Before Clearing Finished Outputs */}
            {confirmClearOutputs && (
              <div className="animate-float-in mt-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-amber-700/25 bg-amber-500/10 px-4 py-3 text-[12.5px] text-amber-900 dark:border-amber-400/25 dark:text-amber-200">
                <span>
                  确认清空「处理成品目录」内的全部已生成文件吗？请确认重要成品已另存，此操作不可撤销。
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCleanup(["outputs"], "outputs")}
                    className="btn-espresso inline-flex h-7 cursor-pointer items-center rounded-full px-3 text-[11.5px] font-medium"
                  >
                    确认清空
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearOutputs(false)}
                    className="btn-ghost-glass inline-flex h-7 cursor-pointer items-center rounded-full px-3 text-[11.5px] font-medium"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {cleanupNotice && (
              <div
                className="animate-float-in mt-3.5 rounded-2xl px-4 py-2.5 text-[12.5px]"
                style={{
                  background: "var(--zone-accent-soft)",
                  border: "1px solid var(--zone-accent-border)",
                  color: "var(--ink-primary)",
                }}
              >
                {cleanupNotice}
              </div>
            )}

            {/* Automatic GC & Task History Policy */}
            <div
              className="mt-5 space-y-3.5 pt-4"
              style={{ borderTop: "1px solid var(--hairline)" }}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <MacToggle
                  checked={autoCleanupEnabled}
                  onChange={setAutoCleanupEnabled}
                  label="启用启动与定时自动清理过期缓存（每 30 分钟巡检一次）"
                />
                {storage?.last_gc && (
                  <span
                    className="tabular-nums text-[11.5px]"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    上次清理 {formatClock(storage.last_gc.ran_at)}（释放{" "}
                    {formatStorageBytes(storage.last_gc.freed_bytes)}）
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3.5">
                {autoCleanupEnabled && (
                  <>
                    <MacSelect
                      label="预览缓存保留"
                      value={tempRetentionHours}
                      onChange={(v) => setTempRetentionHours(Number(v))}
                      options={[
                        { value: 2, label: "2 小时" },
                        { value: 6, label: "6 小时 (推荐)" },
                        { value: 24, label: "24 小时" },
                        { value: 72, label: "3 天" },
                      ]}
                    />
                    <MacSelect
                      label="上传暂存保留"
                      value={uploadRetentionHours}
                      onChange={(v) => setUploadRetentionHours(Number(v))}
                      options={[
                        { value: 6, label: "6 小时" },
                        { value: 12, label: "12 小时" },
                        { value: 24, label: "24 小时 (推荐)" },
                        { value: 72, label: "3 天" },
                        { value: 168, label: "7 天" },
                      ]}
                    />
                    <MacSelect
                      label="成品自动清理"
                      value={outputRetentionDays}
                      onChange={(v) => setOutputRetentionDays(Number(v))}
                      options={[
                        { value: 0, label: "永不自动清理 (推荐)" },
                        { value: 7, label: "保留 7 天" },
                        { value: 30, label: "保留 30 天" },
                        { value: 90, label: "保留 90 天" },
                      ]}
                    />
                  </>
                )}

                <MacSelect
                  label="任务历史上限"
                  value={taskHistoryLimit}
                  onChange={(v) => setTaskHistoryLimit(Number(v))}
                  options={[
                    { value: 50, label: "50 条" },
                    { value: 200, label: "200 条 (推荐)" },
                    { value: 500, label: "500 条" },
                  ]}
                />
              </div>

              <div
                className="flex items-center justify-between pt-3"
                style={{ borderTop: "1px solid var(--hairline)" }}
              >
                <span className="text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
                  {policySavedMsg || "任务历史已自动持久保存到本地工作区，重启后自动恢复。"}
                </span>
                <button
                  type="button"
                  onClick={() => void persistAllSettings("policy")}
                  className="btn-espresso inline-flex cursor-pointer items-center gap-2 rounded-full px-5 py-2 text-[12.5px] font-medium"
                >
                  保存清理策略
                </button>
              </div>
            </div>
          </GlassStage>
        </div>
      )}
    </div>
  );
};
