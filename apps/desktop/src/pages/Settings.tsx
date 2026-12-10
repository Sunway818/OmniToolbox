import React, { useState } from "react";
import { Check, RefreshCw, X } from "lucide-react";
import { getApiBase, setApiBase, updateEngineSettings } from "../api/client";
import { GlassStage } from "../components/ui/GlassStage";
import { useAppStore } from "../stores/useAppStore";

export const Settings: React.FC = () => {
  const { health, healthError, refreshHealth } = useAppStore();
  const [apiUrl, setApiUrl] = useState(getApiBase());
  const [outputDir, setOutputDir] = useState(health?.output_dir || "");
  const [loPath, setLoPath] = useState(health?.dependencies.libreoffice.path || "");
  const [ffmpegPath, setFfmpegPath] = useState(health?.dependencies.ffmpeg.path || "");
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const handleSave = async () => {
    setSavedMsg(null);
    setApiBase(apiUrl);
    try {
      await updateEngineSettings({
        custom_output_dir: outputDir,
        custom_libreoffice_path: loPath,
        custom_ffmpeg_path: ffmpegPath,
      });
      await refreshHealth();
      setSavedMsg("配置已保存");
      setTimeout(() => setSavedMsg(null), 2600);
    } catch (err) {
      setSavedMsg(err instanceof Error ? err.message : "保存失败，请确认引擎已启动");
    }
  };

  const deps = [
    {
      name: "Python 核心引擎",
      ok: Boolean(health),
      detail: health ? `Python ${health.python_version} · ${health.platform}` : "未连接",
    },
    {
      name: "FFmpeg 音频管线",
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

  return (
    <div className="space-y-6">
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

          <button
            type="button"
            onClick={() => void refreshHealth()}
            className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-medium"
          >
            <RefreshCw size={13} />
            重新检测
          </button>
        </div>

        {healthError && (
          <div className="mb-5 rounded-2xl border border-red-500/20 bg-red-500/8 px-4 py-3 text-[12.5px] text-red-700 dark:text-red-300">
            未连接到处理引擎：{healthError}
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
                  {d.ok ? <Check size={12} strokeWidth={2.5} /> : <X size={12} strokeWidth={2.5} />}
                </span>
              </div>
              <div
                className="tabular-nums mt-2 truncate text-[11.5px]"
                style={{ color: "var(--ink-muted)" }}
                title={d.detail}
              >
                {d.detail}
              </div>
            </div>
          ))}
        </div>
      </GlassStage>

      <GlassStage className="p-6 sm:p-7">
        <h2
          className="mb-5 text-[15px] font-semibold"
          style={{ color: "var(--ink-primary)" }}
        >
          路径与服务配置
        </h2>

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
            <input
              type="text"
              value={outputDir}
              onChange={(e) => setOutputDir(e.target.value)}
              placeholder="留空则保存在工作区 outputs 目录"
              className="mac-input w-full rounded-[14px] px-4 py-2.5 text-[13px]"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                className="mb-1.5 block text-[12px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                LibreOffice 路径
              </label>
              <input
                type="text"
                value={loPath}
                onChange={(e) => setLoPath(e.target.value)}
                placeholder="自动检测"
                className="mac-input w-full rounded-[14px] px-4 py-2.5 text-[13px]"
              />
            </div>
            <div>
              <label
                className="mb-1.5 block text-[12px] font-medium"
                style={{ color: "var(--ink-secondary)" }}
              >
                FFmpeg 路径
              </label>
              <input
                type="text"
                value={ffmpegPath}
                onChange={(e) => setFfmpegPath(e.target.value)}
                placeholder="自动检测"
                className="mac-input w-full rounded-[14px] px-4 py-2.5 text-[13px]"
              />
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
              onClick={() => void handleSave()}
              className="btn-espresso inline-flex cursor-pointer items-center gap-2 rounded-full px-6 py-2.5 text-[13px] font-medium"
            >
              保存配置
            </button>
          </div>
        </div>
      </GlassStage>
    </div>
  );
};
