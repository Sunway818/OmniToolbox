import { isTauriRuntime, type HealthStatus } from "../api/client";
import type { HealthStatusKind } from "../stores/useAppStore";

export interface EngineStatusSummary {
  tone: "ok" | "warn" | "error";
  shortLabel: string;
  title: string;
  detail: string;
  actionHint: string;
  needsAttention: boolean;
}

function isPublicWebHost(): boolean {
  if (typeof window === "undefined" || isTauriRuntime()) return false;
  const { hostname, protocol } = window.location;
  if (protocol !== "http:" && protocol !== "https:") return false;
  return hostname !== "localhost" && hostname !== "127.0.0.1";
}

export function getEngineStatusSummary(
  healthStatusKind: HealthStatusKind,
  health: HealthStatus | null,
): EngineStatusSummary {
  const cloudLike = health?.deploy_mode === "cloud" || isPublicWebHost();

  if (healthStatusKind === "unpaired") {
    return {
      tone: "warn",
      shortLabel: "未配对",
      title: "本地引擎未配对",
      detail: "浏览器预览尚未完成桌面配对，请在启动器终端按 p 回车打开配对页，或前往设置检查地址。",
      actionHint: "前往设置配对",
      needsAttention: true,
    };
  }

  if (healthStatusKind === "offline" || (!health && healthStatusKind !== "unknown")) {
    if (cloudLike) {
      return {
        tone: "error",
        shortLabel: "服务离线",
        title: "云端服务暂时不可用",
        detail: "未能连接到在线处理服务，请稍后刷新页面或点击重新检测。",
        actionHint: "查看服务状态",
        needsAttention: true,
      };
    }
    return {
      tone: "error",
      shortLabel: "引擎离线",
      title: "本地引擎未连接",
      detail: "未能连接到本地处理服务，请确认 OmniToolbox 引擎已启动，或前往设置检查服务地址。",
      actionHint: "前往设置检查",
      needsAttention: true,
    };
  }

  if (!health) {
    return {
      tone: "warn",
      shortLabel: "检测中",
      title: cloudLike ? "正在连接云端引擎…" : "正在检测本地引擎…",
      detail: cloudLike
        ? "正在检测在线处理服务与隐私会话状态。"
        : "正在检查 FFmpeg 与 LibreOffice 本地依赖状态。",
      actionHint: "查看设置",
      needsAttention: false,
    };
  }

  const ffmpegOk = Boolean(health.dependencies.ffmpeg.available);
  const loOk = Boolean(health.dependencies.libreoffice.available);

  if (health.deploy_mode === "cloud") {
    const limits = health.cloud_limits;
    if (ffmpegOk && loOk) {
      return {
        tone: "ok",
        shortLabel: "云端就绪",
        title: "云端引擎就绪",
        detail: limits
          ? `文件 ${limits.retention_minutes} 分钟后自动清理 · 单文件上限 ${limits.max_file_mb} MB`
          : "FFmpeg ✓ · LibreOffice ✓",
        actionHint: "云端状态与隐私清理",
        needsAttention: false,
      };
    }
    return {
      tone: "warn",
      shortLabel: "部分功能受限",
      title: "云端部分引擎未启用",
      detail: `FFmpeg ${ffmpegOk ? "✓" : "✗"} · LibreOffice ${loOk ? "✓" : "✗"}`,
      actionHint: "查看云端状态",
      needsAttention: true,
    };
  }

  if (ffmpegOk && loOk) {
    return {
      tone: "ok",
      shortLabel: "引擎就绪",
      title: "本地引擎就绪",
      detail: "FFmpeg ✓ · LibreOffice ✓",
      actionHint: "引擎与偏好设置",
      needsAttention: false,
    };
  }

  return {
    tone: "warn",
    shortLabel: "部分依赖缺失",
    title: "部分引擎依赖待配置",
    detail: `FFmpeg ${ffmpegOk ? "✓" : "✗"} · LibreOffice ${loOk ? "✓" : "✗"}`,
    actionHint: "前往设置配置",
    needsAttention: true,
  };
}
