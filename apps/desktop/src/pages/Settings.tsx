import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Blocks,
  Bug,
  Check,
  Cloud,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  cleanupStorage,
  clearMyCloudSessionData,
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
import { getEngineStatusSummary } from "../utils/engineStatus";

type SettingsTab = "engine" | "plugins" | "dev";

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; at: string }
  | { kind: "error"; text: string };

type PendingCleanupConfirm = {
  key: "outputs" | "uploads" | "cache-all";
  targets: StorageBucketName[];
  message: string;
  confirmLabel: string;
};

interface SettingsDraft {
  apiUrl: string;
  outputDir: string;
  loPath: string;
  ffmpegPath: string;
  autoCleanupEnabled: boolean;
  tempRetentionHours: number;
  uploadRetentionHours: number;
  outputRetentionDays: number;
  taskHistoryLimit: number;
}

const INT_FMT = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });
const ONE_DEC_FMT = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const TWO_DEC_FMT = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const CLOCK_FMT = new Intl.DateTimeFormat("zh-CN", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return `0\u00A0B`;
  if (bytes < 1024) return `${INT_FMT.format(bytes)}\u00A0B`;
  if (bytes < 1024 * 1024) return `${ONE_DEC_FMT.format(bytes / 1024)}\u00A0KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${TWO_DEC_FMT.format(bytes / (1024 * 1024))}\u00A0MB`;
  }
  return `${TWO_DEC_FMT.format(bytes / (1024 * 1024 * 1024))}\u00A0GB`;
}

function formatClock(epochSec?: number): string {
  if (!epochSec || !Number.isFinite(epochSec)) return "";
  return CLOCK_FMT.format(new Date(epochSec * 1000));
}

export const Settings: React.FC = () => {
  const { health, healthLoading, healthError, healthStatusKind, refreshHealth, loadTasks } =
    useAppStore();
  const { frontendPlugins, plugins } = usePluginStore();
  const [activeTab, setActiveTab] = useState<SettingsTab>("engine");

  const [apiUrl, setApiUrl] = useState(getApiBase());
  const [outputDir, setOutputDir] = useState(health?.settings?.custom_output_dir || "");
  const [loPath, setLoPath] = useState(health?.settings?.custom_libreoffice_path || "");
  const [ffmpegPath, setFfmpegPath] = useState(health?.settings?.custom_ffmpeg_path || "");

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

  const [saveState, setSaveState] = useState<SaveState>({ kind: "idle" });
  const [checkedNote, setCheckedNote] = useState<string | null>(null);
  const [storage, setStorage] = useState<StorageSummary | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [cleaningTarget, setCleaningTarget] = useState<string | null>(null);
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);
  const [pendingCleanupConfirm, setPendingCleanupConfirm] =
    useState<PendingCleanupConfirm | null>(null);

  const hydratedRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const savedFadeTimerRef = useRef<number | null>(null);
  const saveSeqRef = useRef(0);
  const lastSavedKeyRef = useRef<string>("");
  const desktopMode = isTauriRuntime();
  const isCloudMode = health?.deploy_mode === "cloud";
  const [confirmClearMine, setConfirmClearMine] = useState(false);

  const draftRef = useRef<SettingsDraft>({
    apiUrl,
    outputDir,
    loPath,
    ffmpegPath,
    autoCleanupEnabled,
    tempRetentionHours,
    uploadRetentionHours,
    outputRetentionDays,
    taskHistoryLimit,
  });
  draftRef.current = {
    apiUrl,
    outputDir,
    loPath,
    ffmpegPath,
    autoCleanupEnabled,
    tempRetentionHours,
    uploadRetentionHours,
    outputRetentionDays,
    taskHistoryLimit,
  };

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current);
      if (savedFadeTimerRef.current !== null) window.clearTimeout(savedFadeTimerRef.current);
    };
  }, []);

  const devPanelPlugins = useMemo(
    () => frontendPlugins.filter((p) => Boolean(p.DevToolsPanel)),
    [frontendPlugins],
  );

  const tabOptions = useMemo<SegmentOption<SettingsTab>[]>(() => {
    const base: SegmentOption<SettingsTab>[] = [
      {
        id: "engine",
        label: "环境与存储",
        icon: <SlidersHorizontal size={13.5} aria-hidden="true" />,
      },
      {
        id: "plugins",
        label: plugins.length > 0 ? `插件管理 (${plugins.length})` : "插件管理",
        icon: <Blocks size={13.5} aria-hidden="true" />,
      },
    ];
    if (devPanelPlugins.length > 0) {
      base.push({
        id: "dev",
        label: "开发者调试",
        icon: <Bug size={13.5} aria-hidden="true" />,
      });
    }
    return base;
  }, [plugins.length, devPanelPlugins.length]);

  const loadStorage = useCallback(async () => {
    if (health?.deploy_mode === "cloud") return;
    setStorageLoading(true);
    try {
      const summary = await fetchStorageSummary();
      setStorage(summary);
    } catch {
      // engine offline or unpaired
    } finally {
      setStorageLoading(false);
    }
  }, [health?.deploy_mode]);

  useEffect(() => {
    if (activeTab === "engine" && health && health.deploy_mode !== "cloud") {
      void loadStorage();
    }
  }, [activeTab, health, loadStorage]);

  useEffect(() => {
    if (!health || hydratedRef.current) return;
    hydratedRef.current = true;
    const s = health.settings;
    if (s) {
      const next: SettingsDraft = {
        apiUrl: getApiBase(),
        outputDir: s.custom_output_dir || "",
        loPath: s.custom_libreoffice_path || "",
        ffmpegPath: s.custom_ffmpeg_path || "",
        autoCleanupEnabled: s.auto_cleanup_enabled,
        tempRetentionHours: s.temp_retention_hours,
        uploadRetentionHours: s.upload_retention_hours,
        outputRetentionDays: s.output_retention_days,
        taskHistoryLimit: s.task_history_limit,
      };
      setOutputDir(next.outputDir);
      setLoPath(next.loPath);
      setFfmpegPath(next.ffmpegPath);
      setAutoCleanupEnabled(next.autoCleanupEnabled);
      setTempRetentionHours(next.tempRetentionHours);
      setUploadRetentionHours(next.uploadRetentionHours);
      setOutputRetentionDays(next.outputRetentionDays);
      setTaskHistoryLimit(next.taskHistoryLimit);
      lastSavedKeyRef.current = JSON.stringify(next);
    }
  }, [health]);

  const persistDraft = useCallback(
    async (patch?: Partial<SettingsDraft>, force = false) => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (savedFadeTimerRef.current !== null) {
        window.clearTimeout(savedFadeTimerRef.current);
        savedFadeTimerRef.current = null;
      }

      const next: SettingsDraft = { ...draftRef.current, ...patch };
      const serialized = JSON.stringify(next);
      if (!force && serialized === lastSavedKeyRef.current) return;

      const seq = ++saveSeqRef.current;
      setSaveState({ kind: "saving" });
      setApiBase(next.apiUrl);

      try {
        await updateEngineSettings({
          custom_output_dir: next.outputDir,
          custom_libreoffice_path: next.loPath,
          custom_ffmpeg_path: next.ffmpegPath,
          auto_cleanup_enabled: next.autoCleanupEnabled,
          temp_retention_hours: next.tempRetentionHours,
          upload_retention_hours: next.uploadRetentionHours,
          output_retention_days: next.outputRetentionDays,
          task_history_limit: next.taskHistoryLimit,
        });
        if (seq !== saveSeqRef.current) return;
        lastSavedKeyRef.current = serialized;
        await Promise.all([refreshHealth(), loadStorage(), loadTasks()]);
        if (seq !== saveSeqRef.current) return;
        setSaveState({ kind: "saved", at: CLOCK_FMT.format(new Date()) });
        savedFadeTimerRef.current = window.setTimeout(() => {
          setSaveState((curr) => (curr.kind === "saved" ? { kind: "idle" } : curr));
          savedFadeTimerRef.current = null;
        }, 3200);
      } catch (err) {
        if (seq !== saveSeqRef.current) return;
        const msg = err instanceof Error ? err.message : "自动保存失败，请确认引擎已启动";
        setSaveState({ kind: "error", text: msg });
      }
    },
    [refreshHealth, loadStorage, loadTasks],
  );

  const scheduleAutoSave = useCallback(
    (patch?: Partial<SettingsDraft>) => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        void persistDraft(patch);
      }, 650);
    },
    [persistDraft],
  );

  const handleBrowsePath = async (kind: "output" | "libreoffice" | "ffmpeg") => {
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
        if (kind === "output") {
          setOutputDir(picked);
          void persistDraft({ outputDir: picked });
        } else if (kind === "libreoffice") {
          setLoPath(picked);
          void persistDraft({ loPath: picked });
        } else {
          setFfmpegPath(picked);
          void persistDraft({ ffmpegPath: picked });
        }
      }
    } catch {
      // ignore user cancellation or dialog errors
    }
  };

  const handleCleanup = async (targets: StorageBucketName[], key: string) => {
    setCleaningTarget(key);
    setCleanupNotice(null);
    setPendingCleanupConfirm(null);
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

  const handleClearMine = async () => {
    setCleaningTarget("clear-mine");
    setCleanupNotice(null);
    setConfirmClearMine(false);
    try {
      const res = await clearMyCloudSessionData();
      useAppStore.setState({ zoneFiles: {}, zoneLogos: {}, zoneRecentTaskIds: {} });
      await loadTasks();
      if (res.removed_files > 0 || res.removed_tasks > 0) {
        setCleanupNotice(
          `已清理 ${res.removed_files} 个临时文件（释放 ${formatStorageBytes(res.freed_bytes)}）与 ${res.removed_tasks} 条已完成任务记录`,
        );
      } else {
        setCleanupNotice(
          res.skipped_files > 0
            ? `有 ${res.skipped_files} 个正在处理中的文件被安全跳过`
            : "当前会话很干净，没有残留的临时文件或任务记录",
        );
      }
    } catch (err) {
      setCleanupNotice(err instanceof Error ? err.message : "清理失败，请稍后重试");
    } finally {
      setCleaningTarget(null);
    }
  };

  const handleRecheck = async () => {
    setCheckedNote(null);
    await Promise.all([refreshHealth(), ...(isCloudMode ? [] : [loadStorage()])]);
    const stamp = CLOCK_FMT.format(new Date());
    const latest = useAppStore.getState();
    setCheckedNote(latest.health ? `已刷新 · ${stamp}` : `检测失败 · ${stamp}`);
  };

  const engineStatus = getEngineStatusSummary(healthStatusKind, health);

  const deps = [
    {
      name: "Python 核心引擎",
      ok: Boolean(health),
      detail: health
        ? isCloudMode
          ? `在线服务 v${health.version} · Python ${health.python_version}`
          : `Python ${health.python_version} · ${health.platform}`
        : "未连接",
    },
    {
      name: "FFmpeg 音视频管线",
      ok: Boolean(health?.dependencies.ffmpeg.available),
      detail: health?.dependencies.ffmpeg.available
        ? isCloudMode
          ? health.dependencies.ffmpeg.version || "已就绪"
          : health.dependencies.ffmpeg.path || "已就绪"
        : "未检测到 FFmpeg",
    },
    {
      name: "LibreOffice 文档渲染",
      ok: Boolean(health?.dependencies.libreoffice.available),
      detail: health?.dependencies.libreoffice.available
        ? isCloudMode
          ? health.dependencies.libreoffice.version || "已就绪"
          : health.dependencies.libreoffice.path || "已就绪"
        : "未检测到 soffice",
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

  if (isCloudMode && health) {
    const limits = health.cloud_limits;
    return (
      <div className="space-y-5">
        <GlassStage className="p-6 sm:p-7">
          {/* Section 1: Cloud Service Health */}
          <section aria-labelledby="cloud-sec-env">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Cloud size={15} style={{ color: "var(--zone-accent)" }} aria-hidden="true" />
                  <h2
                    id="cloud-sec-env"
                    className="text-balance text-[15px] font-semibold"
                    style={{ color: "var(--ink-primary)" }}
                  >
                    云端服务状态
                  </h2>
                </div>
                <p className="mt-0.5 text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
                  打开网页即可直接使用，无需本地安装 FFmpeg 或 LibreOffice
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2.5">
                {checkedNote && (
                  <span
                    role="status"
                    aria-live="polite"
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
                  className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium"
                >
                  <RefreshCw size={13} className={healthLoading ? "animate-spin" : ""} aria-hidden="true" />
                  {healthLoading ? "正在检测…" : "重新检测"}
                </button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {deps.map((d) => (
                <div
                  key={d.name}
                  className="rounded-[16px] p-3.5"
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
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                      style={{
                        background: d.ok ? "var(--status-ok-soft)" : "var(--status-err-soft)",
                        color: d.ok ? "var(--status-ok)" : "var(--status-err)",
                      }}
                    >
                      {d.ok ? (
                        <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                      ) : (
                        <X size={12} strokeWidth={2.5} aria-hidden="true" />
                      )}
                      <span className="sr-only">{d.ok ? "可用" : "未启用"}</span>
                    </span>
                  </div>
                  <div
                    className="tabular-nums mt-1.5 break-all text-[11.5px] leading-relaxed"
                    style={{ color: "var(--ink-muted)" }}
                    title={d.detail}
                  >
                    {d.detail}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 2: Cloud Quotas & Privacy */}
          <section
            aria-labelledby="cloud-sec-privacy"
            className="mt-7 pt-6"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            <div className="mb-4 flex items-center gap-2">
              <ShieldCheck size={15} style={{ color: "var(--status-ok)" }} aria-hidden="true" />
              <h2
                id="cloud-sec-privacy"
                className="text-balance text-[15px] font-semibold"
                style={{ color: "var(--ink-primary)" }}
              >
                隐私隔离与服务限额
              </h2>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div
                className="rounded-[16px] p-3.5"
                style={{
                  background: "var(--glass-subsurface)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <div className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                  单文件上传上限
                </div>
                <div
                  className="tabular-nums mt-1 text-[17px] font-semibold"
                  style={{ color: "var(--ink-primary)" }}
                >
                  {limits?.max_file_mb ?? 100} MB
                </div>
              </div>
              <div
                className="rounded-[16px] p-3.5"
                style={{
                  background: "var(--glass-subsurface)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <div className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                  单批上传 / 并发上限
                </div>
                <div
                  className="tabular-nums mt-1 text-[17px] font-semibold"
                  style={{ color: "var(--ink-primary)" }}
                >
                  {limits?.max_batch_mb ?? 200} MB · {limits?.max_active_tasks_per_owner ?? 4} 任务
                </div>
              </div>
              <div
                className="rounded-[16px] p-3.5"
                style={{
                  background: "var(--glass-subsurface)",
                  border: "1px solid var(--hairline)",
                }}
              >
                <div className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                  自动销毁周期
                </div>
                <div
                  className="tabular-nums mt-1 text-[17px] font-semibold"
                  style={{ color: "var(--ink-primary)" }}
                >
                  {limits?.retention_minutes ?? 60} 分钟
                </div>
              </div>
            </div>

            <p className="mt-3.5 text-[12.5px] leading-relaxed" style={{ color: "var(--ink-secondary)" }}>
              每个浏览器访客都会自动分配独立的签名会话，您上传的文件与处理成品仅对当前会话可见，其他访客无法访问；文件在{" "}
              <span className="tabular-nums font-semibold" style={{ color: "var(--ink-primary)" }}>
                {limits?.retention_minutes ?? 60} 分钟
              </span>{" "}
              后将由云端自动彻底清理，您也可以随时点击下方按钮立即销毁。
            </p>
          </section>

          {/* Section 3: Clear Current Visitor's Cloud Data */}
          <section
            aria-labelledby="cloud-sec-clear"
            className="mt-7 pt-6"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <h2
                  id="cloud-sec-clear"
                  className="text-balance text-[15px] font-semibold"
                  style={{ color: "var(--ink-primary)" }}
                >
                  清理我的会话数据
                </h2>
                <p className="mt-0.5 text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
                  立即删除当前会话在云端的上传缓存、处理成品与已完成任务记录（不影响正在执行中的任务）。
                </p>
              </div>

              {confirmClearMine ? (
                <div
                  role="group"
                  aria-label="确认清理我的云端数据"
                  className="inline-flex items-center gap-1.5 rounded-full px-1.5 py-1"
                  style={{
                    background: "var(--status-err-soft)",
                    border: "1px solid var(--status-err-border)",
                  }}
                >
                  <button
                    type="button"
                    disabled={cleaningTarget === "clear-mine"}
                    onClick={() => void handleClearMine()}
                    className="cursor-pointer rounded-full px-3 py-1 text-[12px] font-semibold"
                    style={{ color: "var(--status-err)" }}
                  >
                    {cleaningTarget === "clear-mine" ? "正在清理…" : "确认立即销毁"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearMine(false)}
                    className="cursor-pointer rounded-full px-2.5 py-1 text-[12px]"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={cleaningTarget === "clear-mine"}
                  onClick={() => setConfirmClearMine(true)}
                  className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-medium"
                >
                  <Trash2 size={13.5} aria-hidden="true" />
                  <span>立即清理我的云端文件</span>
                </button>
              )}
            </div>

            {cleanupNotice && (
              <div
                role="status"
                aria-live="polite"
                className="mt-3.5 rounded-[14px] px-3.5 py-2.5 text-[12.5px]"
                style={{
                  background: "var(--glass-subsurface)",
                  border: "1px solid var(--hairline)",
                  color: "var(--ink-primary)",
                }}
              >
                {cleanupNotice}
              </div>
            )}
          </section>
        </GlassStage>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          options={tabOptions}
          value={activeTab}
          onChange={setActiveTab}
        />

        {/* macOS-style quiet auto-save indicator */}
        {activeTab === "engine" && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 text-[12px]"
          >
            {saveState.kind === "saving" && (
              <span
                className="inline-flex items-center gap-1.5"
                style={{ color: "var(--ink-secondary)" }}
              >
                <Loader2 size={12.5} className="animate-spin" aria-hidden="true" />
                正在自动保存…
              </span>
            )}
            {saveState.kind === "saved" && (
              <span
                className="tabular-nums inline-flex items-center gap-1 font-medium"
                style={{ color: "var(--status-ok)" }}
              >
                <Check size={13} strokeWidth={2.5} aria-hidden="true" />
                已自动保存 · {saveState.at}
              </span>
            )}
            {saveState.kind === "error" && (
              <span
                className="inline-flex items-center gap-2 font-medium"
                style={{ color: "var(--status-err)" }}
              >
                <span>{saveState.text}</span>
                <button
                  type="button"
                  onClick={() => void persistDraft(undefined, true)}
                  className="btn-ghost-glass cursor-pointer rounded-full px-2.5 py-0.5 text-[11.5px]"
                >
                  重试保存
                </button>
              </span>
            )}
            {saveState.kind === "idle" && (
              <span style={{ color: "var(--ink-muted)" }}>
                所有配置修改后自动保存
              </span>
            )}
          </div>
        )}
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
        /* Single Consolidated GlassStage (Quiet Horizon Rule) */
        <GlassStage className="p-6 sm:p-7">
          {/* Section 1: Environment Self-Check */}
          <section aria-labelledby="settings-sec-env">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <h2
                  id="settings-sec-env"
                  className="text-balance text-[15px] font-semibold"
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
                    role="status"
                    aria-live="polite"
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
                  className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium"
                >
                  <RefreshCw size={13} className={healthLoading ? "animate-spin" : ""} aria-hidden="true" />
                  {healthLoading ? "正在检测…" : "重新检测"}
                </button>
              </div>
            </div>

            {(healthError || healthStatusKind === "unpaired" || healthStatusKind === "offline") && (
              <div
                role="alert"
                aria-live="polite"
                className="mb-4 rounded-2xl border px-4 py-3 text-[12.5px]"
                style={{
                  background:
                    healthStatusKind === "unpaired"
                      ? "var(--status-warn-soft)"
                      : "var(--status-err-soft)",
                  borderColor:
                    healthStatusKind === "unpaired"
                      ? "var(--zone-accent-border)"
                      : "var(--status-err-border)",
                  color: "var(--ink-primary)",
                }}
              >
                <div className="font-semibold">{engineStatus.title}</div>
                <div className="mt-0.5" style={{ color: "var(--ink-secondary)" }}>
                  {engineStatus.detail}
                  {healthError ? `（${healthError}）` : ""}
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              {deps.map((d) => (
                <div
                  key={d.name}
                  className="rounded-[16px] p-3.5"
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
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
                      style={{
                        background: d.ok ? "var(--status-ok-soft)" : "var(--status-err-soft)",
                        color: d.ok ? "var(--status-ok)" : "var(--status-err)",
                      }}
                    >
                      {d.ok ? (
                        <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                      ) : (
                        <X size={12} strokeWidth={2.5} aria-hidden="true" />
                      )}
                      <span className="sr-only">{d.ok ? "可用" : "未检测到"}</span>
                    </span>
                  </div>
                  <div
                    className="tabular-nums mt-1.5 break-all text-[11.5px] leading-relaxed"
                    style={{ color: "var(--ink-muted)" }}
                    title={d.detail}
                  >
                    {d.detail}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Section 2: Persistent Path & Service Config */}
          <section
            aria-labelledby="settings-sec-paths"
            className="mt-7 pt-6"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            <div className="mb-4">
              <h2
                id="settings-sec-paths"
                className="text-balance text-[15px] font-semibold"
                style={{ color: "var(--ink-primary)" }}
              >
                路径与服务配置
              </h2>
              <p className="mt-1 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                修改路径或服务地址后自动保存到本地工作区，重启应用后保持生效。
                {!desktopMode &&
                  " 当前为浏览器预览模式，请直接粘贴完整路径；桌面客户端支持一键浏览选择。"}
              </p>
            </div>

            <div className="space-y-4 text-[13px]">
              <div>
                <label
                  htmlFor="settings-api-base-url"
                  className="mb-1.5 block text-[12px] font-medium"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  引擎 API 地址（本地模式 / 云端集群）
                </label>
                <input
                  id="settings-api-base-url"
                  name="api-base-url"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiUrl}
                  onChange={(e) => {
                    const val = e.target.value;
                    setApiUrl(val);
                    scheduleAutoSave({ apiUrl: val });
                  }}
                  onBlur={() => void persistDraft()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void persistDraft();
                  }}
                  placeholder="留空默认使用本地引擎（浏览器预览走同源代理 / 桌面端走 http://127.0.0.1:18765）"
                  className="mac-input tabular-nums w-full rounded-[14px] px-4 py-2.5 text-[13px]"
                />
              </div>

              <div>
                <label
                  htmlFor="settings-output-dir"
                  className="mb-1.5 block text-[12px] font-medium"
                  style={{ color: "var(--ink-secondary)" }}
                >
                  默认输出目录
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="settings-output-dir"
                    name="custom-output-dir"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={outputDir}
                    onChange={(e) => {
                      const val = e.target.value;
                      setOutputDir(val);
                      scheduleAutoSave({ outputDir: val });
                    }}
                    onBlur={() => void persistDraft()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void persistDraft();
                    }}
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
                    className="btn-ghost-glass inline-flex h-[42px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[14px] px-3.5 text-[12.5px] font-medium"
                    title={
                      desktopMode
                        ? "浏览选择本机文件夹"
                        : "桌面客户端支持一键浏览文件夹，浏览器预览模式请直接粘贴路径"
                    }
                  >
                    <FolderOpen size={14} aria-hidden="true" />
                    <span>选择目录</span>
                  </button>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="settings-libreoffice-path"
                    className="mb-1.5 block text-[12px] font-medium"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    LibreOffice 路径
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="settings-libreoffice-path"
                      name="custom-libreoffice-path"
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={loPath}
                      onChange={(e) => {
                        const val = e.target.value;
                        setLoPath(val);
                        scheduleAutoSave({ loPath: val });
                      }}
                      onBlur={() => void persistDraft()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void persistDraft();
                      }}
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
                      className="btn-ghost-glass flex h-[42px] w-[42px] shrink-0 cursor-pointer items-center justify-center rounded-[14px]"
                      title={
                        desktopMode
                          ? "浏览选择 soffice 可执行文件"
                          : "桌面客户端支持浏览文件，浏览器预览请直接粘贴路径"
                      }
                      aria-label="选择 LibreOffice 路径"
                    >
                      <FolderOpen size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="settings-ffmpeg-path"
                    className="mb-1.5 block text-[12px] font-medium"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    FFmpeg 路径
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="settings-ffmpeg-path"
                      name="custom-ffmpeg-path"
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={ffmpegPath}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFfmpegPath(val);
                        scheduleAutoSave({ ffmpegPath: val });
                      }}
                      onBlur={() => void persistDraft()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void persistDraft();
                      }}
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
                      className="btn-ghost-glass flex h-[42px] w-[42px] shrink-0 cursor-pointer items-center justify-center rounded-[14px]"
                      title={
                        desktopMode
                          ? "浏览选择 ffmpeg 可执行文件"
                          : "桌面客户端支持浏览文件，浏览器预览请直接粘贴路径"
                      }
                      aria-label="选择 FFmpeg 路径"
                    >
                      <FolderOpen size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Section 3: Workspace Storage & Automatic Cache GC */}
          <section
            aria-labelledby="settings-sec-storage"
            className="mt-7 pt-6"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <HardDrive size={15} style={{ color: "var(--zone-accent)" }} aria-hidden="true" />
                  <h2
                    id="settings-sec-storage"
                    className="text-balance text-[15px] font-semibold"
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
                  className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-medium"
                >
                  <RefreshCw size={12.5} className={storageLoading ? "animate-spin" : ""} aria-hidden="true" />
                  刷新统计
                </button>
                <button
                  type="button"
                  disabled={Boolean(cleaningTarget) || !storage || tempAndUploadsBytes === 0}
                  onClick={() => {
                    if ((storage?.buckets.uploads.files ?? 0) > 0) {
                      setPendingCleanupConfirm({
                        key: "cache-all",
                        targets: ["temp", "uploads"],
                        message:
                          "确认清理「预览与临时缓存」及「上传暂存区」内的全部文件吗？当前已上传的源文件副本将被移除，此操作不可撤销。",
                        confirmLabel: "确认清理",
                      });
                    } else {
                      void handleCleanup(["temp", "uploads"], "cache-all");
                    }
                  }}
                  className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-medium hover:border-[var(--status-err-border)] hover:text-[var(--status-err)]"
                >
                  {cleaningTarget === "cache-all" ? (
                    <Loader2 size={12.5} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 size={12.5} aria-hidden="true" />
                  )}
                  一键清理临时缓存
                </button>
              </div>
            </div>

            {/* 3 Managed Buckets Breakdown */}
            <div className="grid gap-3 sm:grid-cols-3">
              {(["temp", "uploads", "outputs"] as StorageBucketName[]).map((key) => {
                const info = storage?.buckets[key];
                const isOutputs = key === "outputs";
                const isUploads = key === "uploads";
                const busyThis = cleaningTarget === key;
                return (
                  <div
                    key={key}
                    className="flex flex-col justify-between rounded-[16px] p-4"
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
                            setPendingCleanupConfirm({
                              key: "outputs",
                              targets: ["outputs"],
                              message:
                                "确认清空「处理成品目录」内的全部已生成文件吗？请确认重要成品已另存，此操作不可撤销。",
                              confirmLabel: "确认清空",
                            });
                          } else if (isUploads) {
                            setPendingCleanupConfirm({
                              key: "uploads",
                              targets: ["uploads"],
                              message:
                                "确认清理「上传暂存区」内的全部源文件副本吗？清理后各工作室中已导入的待处理文件需重新导入，此操作不可撤销。",
                              confirmLabel: "确认清理",
                            });
                          } else {
                            void handleCleanup([key], key);
                          }
                        }}
                        className="btn-ghost-glass inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-3 text-[11.5px] font-medium hover:border-[var(--status-err-border)] hover:text-[var(--status-err)]"
                      >
                        {busyThis ? (
                          <Loader2 size={11.5} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <Trash2 size={11.5} aria-hidden="true" />
                        )}
                        {isOutputs ? "清空成品目录" : "立即清理"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Confirmation Guard Before Clearing Uploads or Finished Outputs */}
            {pendingCleanupConfirm && (
              <div
                role="alertdialog"
                aria-live="polite"
                aria-label="清理确认"
                className="animate-float-in mt-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border px-4 py-3 text-[12.5px]"
                style={{
                  background: "var(--status-err-soft)",
                  borderColor: "var(--status-err-border)",
                  color: "var(--ink-primary)",
                }}
              >
                <span className="min-w-0 flex-1 break-words">
                  {pendingCleanupConfirm.message}
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCleanup(
                        pendingCleanupConfirm.targets,
                        pendingCleanupConfirm.key,
                      )
                    }
                    className="inline-flex h-7 cursor-pointer items-center rounded-full px-3 text-[11.5px] font-semibold text-white transition-opacity hover:opacity-90"
                    style={{ background: "var(--status-err)" }}
                  >
                    {pendingCleanupConfirm.confirmLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingCleanupConfirm(null)}
                    className="btn-ghost-glass inline-flex h-7 cursor-pointer items-center rounded-full px-3 text-[11.5px] font-medium"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {cleanupNotice && (
              <div
                role="status"
                aria-live="polite"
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

            {/* Automatic GC & Task History Policy (Instant Auto-Save) */}
            <div
              className="mt-5 space-y-3.5 pt-4"
              style={{ borderTop: "1px solid var(--hairline)" }}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <MacToggle
                  checked={autoCleanupEnabled}
                  onChange={(next) => {
                    setAutoCleanupEnabled(next);
                    void persistDraft({ autoCleanupEnabled: next });
                  }}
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
                      onChange={(v) => {
                        const num = Number(v);
                        setTempRetentionHours(num);
                        void persistDraft({ tempRetentionHours: num });
                      }}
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
                      onChange={(v) => {
                        const num = Number(v);
                        setUploadRetentionHours(num);
                        void persistDraft({ uploadRetentionHours: num });
                      }}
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
                      onChange={(v) => {
                        const num = Number(v);
                        setOutputRetentionDays(num);
                        void persistDraft({ outputRetentionDays: num });
                      }}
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
                  onChange={(v) => {
                    const num = Number(v);
                    setTaskHistoryLimit(num);
                    void persistDraft({ taskHistoryLimit: num });
                  }}
                  options={[
                    { value: 50, label: "50 条" },
                    { value: 200, label: "200 条 (推荐)" },
                    { value: 500, label: "500 条" },
                  ]}
                />
              </div>

              <p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
                任务历史与缓存策略自动持久保存到本地工作区，重启后自动恢复。
              </p>
            </div>
          </section>
        </GlassStage>
      )}
    </div>
  );
};
