import React, { useEffect } from "react";
import {
  ArrowLeftRight,
  AudioLines,
  FileImage,
  FileText,
  FileType2,
  Film,
  Layers,
  Moon,
  Presentation,
  Scissors,
  SlidersHorizontal,
  Sun,
  Volume2,
} from "lucide-react";
import { TaskDrawer } from "./components/TaskDrawer";
import { SegmentedControl, SegmentOption } from "./components/ui/SegmentedControl";
import { AudioZone, AudioZoneId } from "./pages/AudioZone";
import { DocZone, DocZoneId } from "./pages/DocZone";
import { Settings } from "./pages/Settings";
import { StudioDomain, useAppStore, ZoneId } from "./stores/useAppStore";

interface ZoneMeta {
  id: ZoneId;
  domain: StudioDomain;
  label: string;
  brief: string;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
}

const DOMAIN_OPTIONS: SegmentOption<StudioDomain>[] = [
  { id: "docs", label: "文档工作室", icon: <FileText size={15} strokeWidth={1.85} /> },
  { id: "audio", label: "音频工作室", icon: <AudioLines size={15} strokeWidth={1.85} /> },
];

const ZONES: ZoneMeta[] = [
  {
    id: "doc-pdf",
    domain: "docs",
    label: "PDF 专区",
    brief: "合并 · 拆分 · 体积压缩",
    title: "PDF 专区",
    subtitle: "针对 PDF 文档的多文件合并、页面整理与智能瘦身压缩",
    icon: <Layers size={17} strokeWidth={1.8} />,
  },
  {
    id: "doc-word",
    domain: "docs",
    label: "Word 专区",
    brief: "Word ↔ PDF 高保真互转",
    title: "Word 专区",
    subtitle: "Word 文档与 PDF 双向转换，完整还原段落、表格与内嵌图片",
    icon: <FileType2 size={17} strokeWidth={1.8} />,
  },
  {
    id: "doc-ppt",
    domain: "docs",
    label: "PPT 专区",
    brief: "PPT ↔ PDF 演示互转",
    title: "PPT 专区",
    subtitle: "幻灯片演示文稿与 PDF 双向高保真转换，支持高清视图与图文重建",
    icon: <Presentation size={17} strokeWidth={1.8} />,
  },
  {
    id: "doc-images",
    domain: "docs",
    label: "图片与 PDF",
    brief: "多图合成 · 导出长图",
    title: "图片与 PDF",
    subtitle: "将多张图片合成归档 PDF，或将 PDF 逐页导出为高清图片与长图",
    icon: <FileImage size={17} strokeWidth={1.8} />,
  },
  {
    id: "audio-extract",
    domain: "audio",
    label: "视频提音",
    brief: "剥离视频无损音轨",
    title: "视频提音",
    subtitle: "从 MP4 / MKV / MOV 等视频中一键剥离纯净音轨，支持批量导出",
    icon: <Film size={17} strokeWidth={1.8} />,
  },
  {
    id: "audio-transcode",
    domain: "audio",
    label: "格式互转",
    brief: "MP3 / WAV / FLAC / AAC",
    title: "音频格式互转",
    subtitle: "主流无损与有损音频格式自由互转，支持自定义码率与采样率",
    icon: <ArrowLeftRight size={17} strokeWidth={1.8} />,
  },
  {
    id: "audio-edit",
    domain: "audio",
    label: "裁剪与拼接",
    brief: "精准截取 · 多段合并",
    title: "裁剪与拼接",
    subtitle: "按起止时间精准截取音频片段，或将多段不同格式音频无缝衔接",
    icon: <Scissors size={17} strokeWidth={1.8} />,
  },
  {
    id: "audio-enhance",
    domain: "audio",
    label: "压缩与响度",
    brief: "体积瘦身 · LUFS 标准化",
    title: "压缩与响度标准化",
    subtitle: "按 EBU R128 广电与流媒体标准统一音轨响度，同时灵活控制体积",
    icon: <Volume2 size={17} strokeWidth={1.8} />,
  },
];

export default function App() {
  const {
    domain,
    activeZone,
    setDomain,
    setActiveZone,
    darkMode,
    toggleDarkMode,
    health,
    refreshHealth,
    loadTasks,
  } = useAppStore();

  useEffect(() => {
    void refreshHealth();
    void loadTasks();
  }, [refreshHealth, loadTasks]);

  const domainZones = ZONES.filter((z) => z.domain === domain);
  const currentMeta =
    activeZone === "settings"
      ? {
          title: "引擎与偏好",
          subtitle: "本地依赖自检、默认输出目录与云端 API 模式配置",
        }
      : ZONES.find((z) => z.id === activeZone) || domainZones[0];

  const allReady = Boolean(
    health?.dependencies.ffmpeg.available &&
      health?.dependencies.libreoffice.available,
  );

  return (
    <div className="flex h-screen overflow-hidden">
      {/* Context-Aware Translucent Frosted Sidebar */}
      <aside className="glass-sidebar flex w-[256px] shrink-0 flex-col justify-between px-4 py-6 select-none">
        <div>
          {/* Architectural Brand Lockup */}
          <div className="mb-8 flex items-center gap-3 px-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-[12px] transition-transform duration-300 hover:scale-105"
              style={{
                background:
                  "linear-gradient(180deg, var(--cta-bg-top), var(--cta-bg-bottom))",
                boxShadow:
                  "inset 0 1px 0 var(--cta-highlight), 0 6px 14px -4px var(--cta-shadow)",
                transitionTimingFunction: "var(--spring-snappy)",
              }}
            >
              <span
                className="h-3.5 w-3.5 rounded-full border-[2.2px]"
                style={{ borderColor: "var(--cta-text)" }}
              />
            </div>
            <div>
              <div
                className="text-[15px] font-semibold tracking-[-0.02em]"
                style={{ color: "var(--ink-primary)" }}
              >
                OmniToolbox
              </div>
              <div
                className="text-[10.5px] tracking-[0.14em] uppercase"
                style={{ color: "var(--ink-muted)" }}
              >
                Atelier
              </div>
            </div>
          </div>

          {/* Domain Section Header */}
          <div
            className="mb-3 px-3 text-[11px] font-medium tracking-[0.08em]"
            style={{ color: "var(--ink-muted)" }}
          >
            {domain === "docs" ? "文档专区" : "音频专区"}
          </div>

          {/* Staggered Spring Zone List */}
          <nav key={domain} className="space-y-1.5">
            {domainZones.map((item, idx) => {
              const active = activeZone === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveZone(item.id)}
                  className="animate-nav-in group flex w-full cursor-pointer items-center gap-3.5 rounded-[16px] px-3.5 py-3 text-left transition-all duration-260 active:scale-[0.98]"
                  style={{
                    animationDelay: `${idx * 48}ms`,
                    background: active ? "var(--glass-elevated)" : "transparent",
                    boxShadow: active
                      ? "0 6px 18px -6px rgba(52, 40, 26, 0.12), inset 0 1px 0 rgba(255,255,255,0.8)"
                      : "none",
                  }}
                >
                  <span
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] transition-transform duration-320 group-hover:scale-108"
                    style={{
                      background: active ? "var(--glass-well)" : "transparent",
                      color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
                      transitionTimingFunction: "var(--spring-snappy)",
                    }}
                  >
                    {item.icon}
                  </span>
                  <div className="min-w-0">
                    <div
                      className="truncate text-[13.5px] transition-colors"
                      style={{
                        color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
                        fontWeight: active ? 600 : 500,
                      }}
                    >
                      {item.label}
                    </div>
                    <div
                      className="mt-0.5 truncate text-[11px]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      {item.brief}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Quiet Engine Readiness Pill */}
        <button
          type="button"
          onClick={() => setActiveZone("settings")}
          className="flex w-full cursor-pointer items-center justify-between rounded-[14px] px-3.5 py-2.5 text-left text-[12px] transition-all duration-200 hover:bg-black/[0.03] active:scale-[0.98] dark:hover:bg-white/[0.04]"
          style={{
            background: activeZone === "settings" ? "var(--glass-elevated)" : "transparent",
            color: "var(--ink-secondary)",
          }}
        >
          <span className="flex items-center gap-2.5 truncate">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                !health
                  ? "bg-rose-500"
                  : allReady
                    ? "bg-emerald-600 dark:bg-emerald-400"
                    : "bg-amber-500"
              }`}
            />
            <span className="truncate">
              {!health
                ? "引擎未连接"
                : allReady
                  ? "本地引擎就绪"
                  : "部分依赖待配置"}
            </span>
          </span>
          <SlidersHorizontal size={13} className="shrink-0 opacity-60" />
        </button>
      </aside>

      {/* Main Open Architectural Workspace */}
      <main className="relative flex flex-1 flex-col overflow-y-auto">
        {/* Top Domain Bar: Centered Grand Glass Capsule + Right Utilities */}
        <div className="sticky top-0 z-20 flex items-center justify-between px-8 pt-6 pb-4 sm:px-12">
          <div className="w-28 shrink-0" aria-hidden="true" />

          <SegmentedControl
            size="lg"
            options={DOMAIN_OPTIONS}
            value={domain}
            onChange={(nextDomain) => setDomain(nextDomain)}
          />

          <div className="flex w-28 shrink-0 items-center justify-end gap-2">
            <button
              type="button"
              onClick={toggleDarkMode}
              className="btn-ghost-glass flex h-9 w-9 cursor-pointer items-center justify-center rounded-full"
              title={darkMode ? "切换为暖沙浅色" : "切换为曜石深色"}
            >
              {darkMode ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button
              type="button"
              onClick={() => setActiveZone("settings")}
              className="btn-ghost-glass flex h-9 w-9 cursor-pointer items-center justify-center rounded-full"
              style={{
                background:
                  activeZone === "settings" ? "var(--glass-elevated)" : undefined,
              }}
              title="引擎与偏好"
            >
              <SlidersHorizontal size={15} />
            </button>
          </div>
        </div>

        {/* Expansive Centered Stage Column */}
        <div className="mx-auto flex w-full max-w-[980px] flex-1 flex-col px-8 pt-4 pb-28 sm:px-12">
          <header key={`hdr-${activeZone}`} className="animate-float-in mb-7">
            <h1
              className="text-[28px] font-semibold tracking-[-0.03em]"
              style={{ color: "var(--ink-primary)" }}
            >
              {currentMeta.title}
            </h1>
            <p
              className="mt-1.5 text-[14px]"
              style={{ color: "var(--ink-secondary)" }}
            >
              {currentMeta.subtitle}
            </p>
          </header>

          <div key={activeZone} className="animate-stage-morph flex-1">
            {activeZone.startsWith("doc-") && (
              <DocZone zone={activeZone as DocZoneId} />
            )}
            {activeZone.startsWith("audio-") && (
              <AudioZone zone={activeZone as AudioZoneId} />
            )}
            {activeZone === "settings" && <Settings />}
          </div>
        </div>
      </main>

      {/* Bottom-Right Floating Task Pill & Drawer */}
      <TaskDrawer />
    </div>
  );
}
