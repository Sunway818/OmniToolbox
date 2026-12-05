import React, { useEffect } from "react";
import {
  ArrowLeftRight,
  AudioLines,
  FileImage,
  FileText,
  FileType2,
  Film,
  Layers,
  Menu,
  Moon,
  Presentation,
  RefreshCw,
  Scissors,
  Search,
  SlidersHorizontal,
  Sun,
  Volume2,
  X,
} from "lucide-react";
import { SpotlightSearch } from "./components/SpotlightSearch";
import { TaskDrawer } from "./components/TaskDrawer";
import { SegmentedControl, SegmentOption } from "./components/ui/SegmentedControl";
import { AudioZone, AudioZoneId } from "./pages/AudioZone";
import { DocZone, DocZoneId } from "./pages/DocZone";
import { Settings } from "./pages/Settings";
import { StudioDomain, useAppStore, ZoneId } from "./stores/useAppStore";

interface ZoneMeta {
  id: ZoneId;
  domain: StudioDomain;
  theme: "pdf" | "word" | "ppt" | "images" | "audio";
  eyebrow: string;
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

const MOBILE_DOMAIN_OPTIONS: SegmentOption<StudioDomain>[] = [
  { id: "docs", label: "文档", icon: <FileText size={14} strokeWidth={1.85} /> },
  { id: "audio", label: "音频", icon: <AudioLines size={14} strokeWidth={1.85} /> },
];

const ZONES: ZoneMeta[] = [
  {
    id: "doc-pdf",
    domain: "docs",
    theme: "pdf",
    eyebrow: "01 · PDF ATELIER",
    label: "PDF 专区",
    brief: "合并 · 拆分 · 压缩",
    title: "PDF 专区",
    subtitle: "针对 PDF 文档的多文件合并、页面整理与体积压缩",
    icon: <Layers size={16} strokeWidth={1.8} />,
  },
  {
    id: "doc-word",
    domain: "docs",
    theme: "word",
    eyebrow: "02 · WORD ATELIER",
    label: "Word 专区",
    brief: "Word ↔ PDF 互转",
    title: "Word 专区",
    subtitle: "Word 文档与 PDF 高保真双向转换，保留原有段落与排版",
    icon: <FileType2 size={16} strokeWidth={1.8} />,
  },
  {
    id: "doc-ppt",
    domain: "docs",
    theme: "ppt",
    eyebrow: "03 · SLIDE ATELIER",
    label: "PPT 专区",
    brief: "PPT ↔ PDF 互转",
    title: "PPT 专区",
    subtitle: "演示文稿与 PDF 双向转换，支持高清视图与可编辑图文模式",
    icon: <Presentation size={16} strokeWidth={1.8} />,
  },
  {
    id: "doc-images",
    domain: "docs",
    theme: "images",
    eyebrow: "04 · PRINT ATELIER",
    label: "图片与 PDF",
    brief: "多图合成 · 导出长图",
    title: "图片与 PDF",
    subtitle: "多张图片按序合成 PDF，或将 PDF 逐页导出为高清图片与长图",
    icon: <FileImage size={16} strokeWidth={1.8} />,
  },
  {
    id: "audio-extract",
    domain: "audio",
    theme: "audio",
    eyebrow: "05 · AUDIO EXTRACT",
    label: "视频提音",
    brief: "提取视频纯净音轨",
    title: "视频提音",
    subtitle: "从常见视频格式中快速剥离无损或高码率音轨",
    icon: <Film size={16} strokeWidth={1.8} />,
  },
  {
    id: "audio-transcode",
    domain: "audio",
    theme: "audio",
    eyebrow: "06 · AUDIO FORMAT",
    label: "格式互转",
    brief: "MP3 / WAV / FLAC",
    title: "音频格式互转",
    subtitle: "主流无损与有损音频格式自由互转，支持自定义码率与采样率",
    icon: <ArrowLeftRight size={16} strokeWidth={1.8} />,
  },
  {
    id: "audio-edit",
    domain: "audio",
    theme: "audio",
    eyebrow: "07 · AUDIO EDIT",
    label: "裁剪与拼接",
    brief: "片段截取 · 多段合并",
    title: "裁剪与拼接",
    subtitle: "按时间精准截取音频片段，或将多段音频无缝衔接合并",
    icon: <Scissors size={16} strokeWidth={1.8} />,
  },
  {
    id: "audio-enhance",
    domain: "audio",
    theme: "audio",
    eyebrow: "08 · AUDIO MASTER",
    label: "压缩与响度",
    brief: "体积瘦身 · 响度统一",
    title: "压缩与响度标准化",
    subtitle: "按 EBU R128 标准统一音频响度，同时灵活压缩文件体积",
    icon: <Volume2 size={16} strokeWidth={1.8} />,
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
    setSpotlightOpen,
    mobileNavOpen,
    setMobileNavOpen,
    health,
    healthLoading,
    refreshHealth,
    loadTasks,
  } = useAppStore();

  useEffect(() => {
    void refreshHealth();
    void loadTasks();
  }, [refreshHealth, loadTasks]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen, setMobileNavOpen]);

  const domainZones = ZONES.filter((z) => z.domain === domain);
  const currentMeta =
    activeZone === "settings"
      ? {
          theme: "settings" as const,
          eyebrow: "00 · PREFERENCES",
          title: "偏好与引擎设置",
          subtitle: "本地依赖自检、默认输出目录与服务地址配置",
        }
      : ZONES.find((z) => z.id === activeZone) || domainZones[0];

  const ffmpegOk = Boolean(health?.dependencies.ffmpeg.available);
  const loOk = Boolean(health?.dependencies.libreoffice.available);
  const allReady = ffmpegOk && loOk;

  const renderSidebarBody = (isDrawer = false) => (
    <div className="flex h-full flex-col justify-between px-4 py-6 select-none">
      {/* Top Brand + Scrollable Tool Categories (reserved room for future expansion) */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="mb-7 flex items-center justify-between px-2">
          <div className="flex items-center gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] transition-transform duration-300 hover:scale-105"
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
                className="text-[10px] tracking-[0.15em] uppercase"
                style={{ color: "var(--ink-muted)" }}
              >
                Atelier
              </div>
            </div>
          </div>

          {isDrawer && (
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="btn-ghost-glass flex h-8 w-8 cursor-pointer items-center justify-center rounded-full"
              title="关闭导航"
            >
              <X size={15} />
            </button>
          )}
        </div>

        {/* Scrollable Navigation Region */}
        <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
          <div
            className="mb-2.5 px-3 text-[11px] font-medium tracking-[0.08em]"
            style={{ color: "var(--ink-muted)" }}
          >
            {domain === "docs" ? "文档专区" : "音频专区"}
          </div>

          <nav key={domain} className="space-y-1.5">
            {domainZones.map((item, idx) => {
              const active = activeZone === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveZone(item.id)}
                  className={`nav-zone-item animate-nav-in group flex w-full cursor-pointer items-center gap-3 rounded-[15px] px-3 py-2.5 text-left active:scale-[0.985] ${
                    active ? "is-active" : ""
                  }`}
                  style={{ animationDelay: `${idx * 42}ms` }}
                >
                  {/* Soft 5% mineral vertical accent bar when active */}
                  <span
                    aria-hidden="true"
                    className="absolute top-1/2 left-1.5 h-5 w-[3px] -translate-y-1/2 rounded-full transition-all duration-260"
                    style={{
                      background: "var(--zone-accent)",
                      opacity: active ? 0.9 : 0,
                      transform: active
                        ? "translateY(-50%) scaleY(1)"
                        : "translateY(-50%) scaleY(0.4)",
                    }}
                  />

                  <span
                    className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] transition-all duration-240 group-hover:scale-105"
                    style={{
                      background: active ? "var(--zone-accent-soft)" : "transparent",
                      color: active ? "var(--zone-accent)" : "var(--ink-secondary)",
                      transitionTimingFunction: "var(--spring-snappy)",
                    }}
                  >
                    {item.icon}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div
                      className="truncate text-[13.5px] leading-tight transition-colors"
                      style={{
                        color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
                        fontWeight: active ? 600 : 500,
                      }}
                    >
                      {item.label}
                    </div>
                    <div
                      className="mt-1 truncate text-[11px] leading-tight"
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
      </div>

      {/* Bottom Engine Status Card (Distinct from Topbar Settings — In-place Health Check) */}
      <div
        className="mt-4 rounded-[15px] px-3.5 py-3"
        style={{
          background: "var(--glass-subsurface)",
          border: "1px solid var(--hairline)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                !health
                  ? "bg-rose-500"
                  : allReady
                    ? "bg-emerald-600 dark:bg-emerald-400"
                    : "bg-amber-500"
              }`}
            />
            <span
              className="truncate text-[12px] font-medium"
              style={{ color: "var(--ink-primary)" }}
            >
              {!health
                ? "本地引擎未连接"
                : allReady
                  ? "本地引擎就绪"
                  : "部分引擎待配置"}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void refreshHealth()}
            disabled={healthLoading}
            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] disabled:opacity-50 dark:hover:bg-white/[0.08]"
            style={{ color: "var(--ink-secondary)" }}
            title="刷新引擎状态"
          >
            <RefreshCw size={12} className={healthLoading ? "animate-spin" : ""} />
          </button>
        </div>

        <div
          className="tabular-nums mt-1.5 flex items-center gap-2 text-[10.5px]"
          style={{ color: "var(--ink-muted)" }}
        >
          <span>FFmpeg {ffmpegOk ? "✓" : "✗"}</span>
          <span>·</span>
          <span>LibreOffice {loOk ? "✓" : "✗"}</span>
        </div>
      </div>
    </div>
  );

  return (
    <div data-zone-theme={currentMeta.theme} className="flex h-screen overflow-hidden">
      {/* Desktop Persistent Sidebar (lg and above) */}
      <aside className="glass-sidebar hidden w-[252px] shrink-0 lg:block">
        {renderSidebarBody(false)}
      </aside>

      {/* Mobile & Portrait Tablet Slide-out Frosted Drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-[90] flex lg:hidden"
          style={{
            background: "rgba(22, 19, 16, 0.32)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
          }}
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            className="glass-sidebar animate-nav-in h-full w-[272px] max-w-[82vw] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarBody(true)}
          </aside>
        </div>
      )}

      {/* Main Architectural Workspace */}
      <main className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
        {/* Top Bar: Mobile Drawer Trigger + Centered Domain Switcher + Distinct Right Utilities */}
        <header className="sticky top-0 z-20 flex items-center justify-between gap-2 px-4 pt-4 pb-3 sm:px-8 sm:pt-6 sm:pb-4 lg:px-10">
          {/* Left slot: Drawer menu button on <lg, balanced spacer on lg+ */}
          <div className="flex shrink-0 items-center gap-2 lg:w-[240px]">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="btn-ghost-glass flex h-9 w-9 cursor-pointer items-center justify-center rounded-full lg:hidden"
              title="打开工具导航"
            >
              <Menu size={16} />
            </button>
          </div>

          {/* Center Domain Switcher (compact labels on narrow phones, full labels on sm+) */}
          <div className="flex min-w-0 flex-1 justify-center">
            <div className="sm:hidden">
              <SegmentedControl
                size="md"
                options={MOBILE_DOMAIN_OPTIONS}
                value={domain}
                onChange={(nextDomain) => setDomain(nextDomain)}
              />
            </div>
            <div className="hidden sm:block">
              <SegmentedControl
                size="lg"
                options={DOMAIN_OPTIONS}
                value={domain}
                onChange={(nextDomain) => setDomain(nextDomain)}
              />
            </div>
          </div>

          {/* Right Utilities: Spotlight Search (Ctrl+K) + Dark Mode + Settings */}
          <div className="flex shrink-0 items-center justify-end gap-2 lg:w-[240px]">
            <button
              type="button"
              onClick={() => setSpotlightOpen(true)}
              className="btn-ghost-glass inline-flex h-9 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-full px-2.5 text-[12px] sm:px-3.5"
              title="全局工具搜索 (Ctrl + K)"
            >
              <Search size={14} className="shrink-0" />
              <span
                className="hidden whitespace-nowrap sm:inline"
                style={{ color: "var(--ink-secondary)" }}
              >
                搜索
              </span>
              <kbd
                className="hidden whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium xl:inline-block"
                style={{
                  background: "var(--glass-well)",
                  color: "var(--ink-muted)",
                }}
              >
                Ctrl K
              </kbd>
            </button>

            <button
              type="button"
              onClick={toggleDarkMode}
              className="btn-ghost-glass flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full"
              title={darkMode ? "切换为浅色模式" : "切换为暗色模式"}
            >
              {darkMode ? <Sun size={15} /> : <Moon size={15} />}
            </button>

            <button
              type="button"
              onClick={() => setActiveZone("settings")}
              className="btn-ghost-glass flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full"
              style={{
                background:
                  activeZone === "settings" ? "var(--glass-elevated)" : undefined,
                borderColor:
                  activeZone === "settings" ? "var(--hairline-strong)" : undefined,
              }}
              title="偏好与引擎设置"
            >
              <SlidersHorizontal size={15} />
            </button>
          </div>
        </header>

        {/* Centered Balanced Stage Column (max-w-[920px] for optimal ultrawide proportions) */}
        <div className="mx-auto flex w-full max-w-[920px] flex-1 flex-col px-4 pt-3 pb-28 sm:px-8 lg:px-10">
          <div key={`hdr-${activeZone}`} className="animate-float-in mb-6">
            <div className="mb-2 inline-flex items-center gap-2">
              <span
                className="h-[6px] w-[6px] rounded-full"
                style={{ background: "var(--zone-accent)" }}
              />
              <span
                className="tabular-nums text-[11px] font-semibold tracking-[0.14em] uppercase"
                style={{ color: "var(--zone-accent)" }}
              >
                {currentMeta.eyebrow}
              </span>
            </div>
            <h1
              className="text-[24px] font-semibold tracking-[-0.03em] sm:text-[28px]"
              style={{ color: "var(--ink-primary)" }}
            >
              {currentMeta.title}
            </h1>
            <p
              className="mt-1.5 text-[13.5px] sm:text-[14px]"
              style={{ color: "var(--ink-secondary)" }}
            >
              {currentMeta.subtitle}
            </p>
          </div>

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

      {/* macOS Spotlight Global Search Modal (Ctrl + K) */}
      <SpotlightSearch />

      {/* Bottom-Right Floating Task History Pill */}
      <TaskDrawer />
    </div>
  );
}
