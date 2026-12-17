import React, { lazy, Suspense, useEffect, useRef } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  AudioLines,
  Clapperboard,
  Crop,
  FileImage,
  FileText,
  FileType2,
  Film,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Menu,
  Minimize2,
  Moon,
  Presentation,
  RefreshCw,
  ScanLine,
  ScanText,
  Scissors,
  Search,
  SlidersHorizontal,
  Sparkles,
  Stamp,
  Sun,
  Volume2,
  Workflow,
  X,
} from "lucide-react";
import { SpotlightSearch } from "./components/SpotlightSearch";
import { TaskDrawer } from "./components/TaskDrawer";
import { SegmentedControl, SegmentOption } from "./components/ui/SegmentedControl";
import { StudioErrorBoundary } from "./components/ui/StudioErrorBoundary";
import type { AudioZoneId } from "./pages/AudioZone";
import type { DocZoneId } from "./pages/DocZone";
import type { ImageZoneId } from "./pages/ImageZone";
import type { VideoZoneId } from "./pages/VideoZone";
import { StudioDomain, useAppStore, ZoneId } from "./stores/useAppStore";
import { usePluginStore } from "./plugins/usePluginStore";

const DocZone = lazy(() =>
  import("./pages/DocZone").then((m) => ({ default: m.DocZone })),
);
const ImageZone = lazy(() =>
  import("./pages/ImageZone").then((m) => ({ default: m.ImageZone })),
);
const AudioZone = lazy(() =>
  import("./pages/AudioZone").then((m) => ({ default: m.AudioZone })),
);
const VideoZone = lazy(() =>
  import("./pages/VideoZone").then((m) => ({ default: m.VideoZone })),
);
const WorkflowZone = lazy(() =>
  import("./pages/WorkflowZone").then((m) => ({ default: m.WorkflowZone })),
);
const Settings = lazy(() =>
  import("./pages/Settings").then((m) => ({ default: m.Settings })),
);

interface ZoneMeta {
  id: ZoneId;
  domain: StudioDomain;
  theme: "pdf" | "word" | "ppt" | "images" | "audio";
  group?: string;
  eyebrow: string;
  label: string;
  brief: string;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
}

function DomainSegmentLabel({
  full,
  compact,
}: {
  full: string;
  compact: string;
}) {
  return (
    <>
      <span className="hidden min-[960px]:max-[1023px]:inline min-[1240px]:inline">
        {full}
      </span>
      <span className="inline min-[960px]:max-[1023px]:hidden min-[1240px]:hidden">
        {compact}
      </span>
    </>
  );
}

const DOMAIN_OPTIONS: SegmentOption<StudioDomain>[] = [
  {
    id: "docs",
    label: <DomainSegmentLabel full="文档工作室" compact="文档" />,
    icon: <FileText size={15} strokeWidth={1.85} />,
  },
  {
    id: "image",
    label: <DomainSegmentLabel full="图片工作室" compact="图片" />,
    icon: <ImageIcon size={15} strokeWidth={1.85} />,
  },
  {
    id: "audio",
    label: <DomainSegmentLabel full="音视频工作室" compact="音视频" />,
    icon: <AudioLines size={15} strokeWidth={1.85} />,
  },
  {
    id: "workflow",
    label: <DomainSegmentLabel full="工作流工作室" compact="工作流" />,
    icon: <Workflow size={15} strokeWidth={1.85} />,
  },
];

const ZONES: ZoneMeta[] = [
  {
    id: "doc-pdf",
    domain: "docs",
    theme: "pdf",
    eyebrow: "01 · PDF ATELIER",
    label: "PDF 专区",
    brief: "合并 · 压缩 · OCR · 扫描件",
    title: "PDF 专区",
    subtitle: "针对 PDF 文档的合并、拆分旋转、体积压缩、中文/Logo 水印、AES-256 加密解密、离线 OCR 识别与扫描件处理",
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
  // Image Studio Zones
  {
    id: "img-compress",
    domain: "image",
    theme: "images",
    eyebrow: "01 · IMAGE COMPRESS",
    label: "图片压缩",
    brief: "批量瘦身 · 去 EXIF",
    title: "图片压缩与瘦身",
    subtitle: "按画质档位批量压缩图片体积，并可一键清除 EXIF 拍摄隐私信息",
    icon: <Minimize2 size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-convert",
    domain: "image",
    theme: "images",
    eyebrow: "02 · IMAGE FORMAT",
    label: "格式互转",
    brief: "WebP / JPG / PNG / ICO",
    title: "图片格式互转",
    subtitle: "主流图片格式批量互转，透明底转 JPG 自动填充背景色，支持多尺寸 ICO 图标",
    icon: <ArrowLeftRight size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-resize",
    domain: "image",
    theme: "images",
    eyebrow: "03 · IMAGE RESIZE",
    label: "缩放与旋转",
    brief: "按比例 · 像素 · 旋转",
    title: "批量缩放与旋转",
    subtitle: "按比例或目标像素精准调整尺寸，自动修正手机方向并支持顺/逆时针旋转",
    icon: <Maximize2 size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-crop",
    domain: "image",
    theme: "images",
    eyebrow: "04 · IMAGE CROP",
    label: "图片裁剪",
    brief: "自由框选 · 常用比例",
    title: "图片可视化裁剪",
    subtitle: "直观拖拽画布选区并支持 1:1 / 4:3 / 16:9 / 3:4 等常用比例与实时像素坐标微调",
    icon: <Crop size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-watermark",
    domain: "image",
    theme: "images",
    eyebrow: "05 · IMAGE WATERMARK",
    label: "图片水印",
    brief: "中文平铺 · 实时预览",
    title: "图片加水印",
    subtitle: "支持中文字体斜向平铺/定位水印与自定义透明 Logo 图片水印，所见即所得实时预览",
    icon: <Stamp size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-pdf",
    domain: "image",
    theme: "images",
    eyebrow: "06 · IMAGE TO PDF",
    label: "图片合成 PDF",
    brief: "拖拽排序 · 无损合成",
    title: "图片合成 PDF",
    subtitle: "将多张图片按拖拽顺序无损合成为单份高清 PDF 文档",
    icon: <FileImage size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-ocr",
    domain: "image",
    theme: "images",
    eyebrow: "07 · IMAGE OCR",
    label: "图片识字 (OCR)",
    brief: "离线提字 · 一键复制",
    title: "图片离线识字 (OCR)",
    subtitle: "纯本地中英文文字识别，支持微信截图粘贴与批量扫描照片，识别后直接复制或导出 TXT / Word / 双层 PDF",
    icon: <ScanText size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-scan",
    domain: "image",
    theme: "images",
    eyebrow: "08 · DOC SCAN",
    label: "扫描件制作",
    brief: "去阴影增强 · 仿真扫描",
    title: "扫描件制作与仿真扫描",
    subtitle: "手机拍文档一键去阴影清底增强（保留红章），或将电子图/截图转为逼真纸质扫描件并支持样张实时对比",
    icon: <ScanLine size={16} strokeWidth={1.8} />,
  },
  // Audio + Video Studio Zones (Grouped clearly into Audio vs Video)
  {
    id: "audio-extract",
    domain: "audio",
    theme: "audio",
    group: "音频工具",
    eyebrow: "01 · AUDIO EXTRACT",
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
    group: "音频工具",
    eyebrow: "02 · AUDIO FORMAT",
    label: "音频格式互转",
    brief: "MP3 / WAV / FLAC",
    title: "音频格式互转",
    subtitle: "主流无损与有损音频格式自由互转，支持自定义码率与采样率",
    icon: <ArrowLeftRight size={16} strokeWidth={1.8} />,
  },
  {
    id: "audio-edit",
    domain: "audio",
    theme: "audio",
    group: "音频工具",
    eyebrow: "03 · AUDIO EDIT",
    label: "音频裁剪拼接",
    brief: "片段截取 · 多段合并",
    title: "音频裁剪与拼接",
    subtitle: "按时间精准截取音频片段，或将多段音频无缝衔接合并",
    icon: <Scissors size={16} strokeWidth={1.8} />,
  },
  {
    id: "audio-enhance",
    domain: "audio",
    theme: "audio",
    group: "音频工具",
    eyebrow: "04 · AUDIO MASTER",
    label: "压缩与响度",
    brief: "体积瘦身 · 响度统一",
    title: "压缩与响度标准化",
    subtitle: "按 EBU R128 标准统一音频响度，同时灵活压缩文件体积",
    icon: <Volume2 size={16} strokeWidth={1.8} />,
  },
  {
    id: "video-compress",
    domain: "audio",
    theme: "audio",
    group: "视频工具",
    eyebrow: "05 · VIDEO COMPRESS",
    label: "视频压缩瘦身",
    brief: "微信分享 · 1080p / 720p",
    title: "视频压缩瘦身",
    subtitle: "通过画质预设与目标分辨率大幅缩小视频体积，保持主流设备流畅播放",
    icon: <Clapperboard size={16} strokeWidth={1.8} />,
  },
  {
    id: "video-trim",
    domain: "audio",
    theme: "audio",
    group: "视频工具",
    eyebrow: "06 · VIDEO TRIM",
    label: "视频精准裁剪",
    brief: "时间轴精裁 · 无损快剪",
    title: "视频精准裁剪",
    subtitle: "音画同步波形时间轴直观拖拽起止点，支持无损关键帧快剪与帧级精准剪辑",
    icon: <Scissors size={16} strokeWidth={1.8} />,
  },
  {
    id: "video-convert",
    domain: "audio",
    theme: "audio",
    group: "视频工具",
    eyebrow: "07 · VIDEO FORMAT",
    label: "视频格式互转",
    brief: "MP4 / MOV / MKV · 静音",
    title: "视频格式互转",
    subtitle: "主流视频封装与编码互转，支持一键去除音轨导出静音视频",
    icon: <ArrowLeftRight size={16} strokeWidth={1.8} />,
  },
  {
    id: "video-gif",
    domain: "audio",
    theme: "audio",
    group: "视频工具",
    eyebrow: "08 · VIDEO TO GIF",
    label: "视频转高清 GIF",
    brief: "双通道调色板高清动图",
    title: "视频转高清 GIF",
    subtitle: "截取精彩片段并自由设定帧率与宽度，生成高画质小体积循环动图",
    icon: <Sparkles size={16} strokeWidth={1.8} />,
  },
];

export default function App() {
  const {
    domain,
    activeZone,
    setDomain,
    setActiveZone,
    exitSettings,
    darkMode,
    toggleDarkMode,
    spotlightOpen,
    setSpotlightOpen,
    mobileNavOpen,
    setMobileNavOpen,
    health,
    healthLoading,
    healthStatusKind,
    refreshHealth,
    loadTasks,
  } = useAppStore();

  const mainScrollRef = useRef<HTMLElement>(null);

  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [activeZone]);

  useEffect(() => {
    void refreshHealth();
    void loadTasks();
    void usePluginStore.getState().refreshPlugins();
    const onPaired = () => {
      void refreshHealth();
      void loadTasks();
      void usePluginStore.getState().refreshPlugins();
    };
    window.addEventListener("omni:paired", onPaired);
    return () => window.removeEventListener("omni:paired", onPaired);
  }, [refreshHealth, loadTasks]);

  // Prevent browser tab navigation when a file drop lands slightly outside a dropzone
  useEffect(() => {
    const onWindowDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }
    };
    const onWindowDrop = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
      }
    };
    window.addEventListener("dragover", onWindowDragOver);
    window.addEventListener("drop", onWindowDrop);
    return () => {
      window.removeEventListener("dragover", onWindowDragOver);
      window.removeEventListener("drop", onWindowDrop);
    };
  }, []);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileNavOpen, setMobileNavOpen]);

  useEffect(() => {
    if (activeZone !== "settings" || spotlightOpen || mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      exitSettings();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeZone, spotlightOpen, mobileNavOpen, exitSettings]);

  const isWorkflowCanvas =
    domain === "workflow" && activeZone !== "settings";
  const domainZones = ZONES.filter((z) => z.domain === domain);
  const currentMeta =
    activeZone === "settings"
      ? {
          theme: "settings" as const,
          eyebrow: "00 · PREFERENCES",
          title: "偏好与引擎设置",
          subtitle: "本地依赖自检、默认输出目录与服务地址配置",
        }
      : isWorkflowCanvas
        ? {
            theme: "workflow" as const,
            eyebrow: "09 · WORKFLOW ATELIER",
            title: "工作流工作室",
            subtitle: "自由编排文档、图片与音视频处理节点，保存你的常用流水线",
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
        <div className="min-h-0 flex-1 overflow-y-auto pr-0.5 pb-4">
          {domain !== "audio" && (
            <div
              className="mb-2.5 px-3 text-[11px] font-medium tracking-[0.08em]"
              style={{ color: "var(--ink-muted)" }}
            >
              {domain === "docs"
                ? "文档专区"
                : domain === "image"
                  ? "图片专区"
                  : "工作流工作室"}
            </div>
          )}

          <nav key={domain} className="space-y-1.5">
            {domain === "workflow" ? (
              <button
                type="button"
                onClick={() => setActiveZone("workflow-studio")}
                className="nav-zone-item animate-nav-in group flex w-full cursor-pointer items-center gap-3 rounded-[15px] px-3 py-2.5 text-left active:scale-[0.985]"
              >
                <span
                  className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]"
                  style={{
                    background: "var(--zone-accent-soft)",
                    color: "var(--zone-accent)",
                  }}
                >
                  <Workflow size={16} strokeWidth={1.8} />
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className="truncate text-[13.5px] leading-tight font-semibold"
                    style={{ color: "var(--ink-primary)" }}
                  >
                    返回工作流画布
                  </div>
                  <div
                    className="mt-1 truncate text-[11px] leading-tight"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    继续编排与运行自动化流水线
                  </div>
                </div>
              </button>
            ) : (
              domainZones.map((item, idx) => {
                const active = activeZone === item.id;
                const prevGroup = idx > 0 ? domainZones[idx - 1].group : undefined;
                const showGroupHeader = Boolean(item.group && item.group !== prevGroup);
                return (
                  <React.Fragment key={item.id}>
                    {showGroupHeader && (
                      <div
                        className={`${idx > 0 ? "mt-4 pt-3" : ""} mb-2 px-3 text-[11px] font-semibold tracking-[0.08em]`}
                        style={{
                          color: "var(--ink-muted)",
                          borderTop: idx > 0 ? "1px solid var(--hairline)" : undefined,
                        }}
                      >
                        {item.group}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveZone(item.id)}
                      className={`nav-zone-item animate-nav-in group flex w-full cursor-pointer items-center gap-3 rounded-[15px] px-3 py-2.5 text-left active:scale-[0.985] ${
                        active ? "is-active" : ""
                      }`}
                      style={{ animationDelay: `${Math.min(idx * 16, 112)}ms` }}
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
                  </React.Fragment>
                );
              })
            )}
          </nav>
        </div>
      </div>

      {/* Bottom Engine Status Card (Distinct from Topbar Settings — In-place Health Check) */}
      <div
        className="mt-3 shrink-0 rounded-[15px] px-3.5 py-3"
        style={{
          background: "var(--glass-subsurface)",
          border: "1px solid var(--hairline)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                healthStatusKind === "unpaired"
                  ? "bg-amber-500"
                  : !health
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
              {healthStatusKind === "unpaired"
                ? "浏览器预览未配对"
                : !health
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
          {healthStatusKind === "unpaired" ? (
            <span className="truncate" title="请在启动器终端输入 p 并回车打开配对页面">
              请在终端按 p 回车配对
            </span>
          ) : (
            <>
              <span>FFmpeg {ffmpegOk ? "✓" : "✗"}</span>
              <span>·</span>
              <span>LibreOffice {loOk ? "✓" : "✗"}</span>
            </>
          )}
        </div>
      </div>
    </div>
  );

  if (isWorkflowCanvas) {
    return (
      <>
        <StudioErrorBoundary
          variant="workflow"
          resetKey={activeZone}
          onFallbackHome={() => setDomain("docs")}
        >
          <Suspense
            fallback={
              <div
                className="wf-mac flex h-screen w-screen items-center justify-center"
                style={{
                  background: "var(--mac-canvas-bg)",
                  color: "var(--mac-ink-3)",
                }}
              >
                <div className="flex items-center gap-2.5 text-[13px] font-medium">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[#2D6652] dark:bg-[#6DB39A]" />
                  <span>正在载入工作流工作室…</span>
                </div>
              </div>
            }
          >
            <WorkflowZone />
          </Suspense>
        </StudioErrorBoundary>
        <SpotlightSearch />
      </>
    );
  }

  return (
    <div data-zone-theme={currentMeta.theme} className="flex h-screen overflow-hidden">
      {/* Desktop Persistent Sidebar */}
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
      <main
        ref={mainScrollRef}
        className="relative flex min-w-0 flex-1 flex-col overflow-y-auto"
      >
        {/* Top Bar: Mobile Drawer Trigger + Centered Domain Switcher + Right Utilities */}
        <header className="glass-topbar sticky top-0 z-20 flex items-center justify-between gap-2 px-4 py-3 sm:gap-3 sm:px-6 sm:py-4 xl:px-8">
          {/* Left slot: Drawer menu button + compact engine status dot on <lg (hidden on Settings) */}
          <div className="flex shrink-0 items-center gap-2 lg:hidden">
            {activeZone !== "settings" && (
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="btn-ghost-glass relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-full"
                title={
                  healthStatusKind === "unpaired"
                    ? "打开工具导航（浏览器预览未配对）"
                    : !health
                      ? "打开工具导航（本地引擎未连接）"
                      : allReady
                        ? "打开工具导航（本地引擎就绪）"
                        : "打开工具导航（部分引擎待配置）"
                }
                aria-label="打开工具导航"
              >
                <Menu size={16} />
                <span
                  aria-hidden="true"
                  className={`absolute right-1.5 bottom-1.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-canvas-start)] ${
                    healthStatusKind === "unpaired"
                      ? "bg-amber-500"
                      : !health
                        ? "bg-rose-500"
                        : allReady
                          ? "bg-emerald-600 dark:bg-emerald-400"
                          : "bg-amber-500"
                  }`}
                />
              </button>
            )}
          </div>

          {/* Desktop left centering balancer: shrinks cleanly to 0 before colliding with center/right */}
          <div
            aria-hidden="true"
            className="hidden min-w-0 shrink grow-0 lg:block lg:basis-[168px] xl:basis-[218px]"
          />

          {/* Center Domain Switcher (deselects cleanly when viewing Settings) */}
          <div className="flex min-w-0 flex-1 justify-center lg:grow lg:shrink-0 lg:basis-auto">
            <SegmentedControl
              size="lg"
              options={DOMAIN_OPTIONS}
              value={activeZone === "settings" ? null : domain}
              onChange={(nextDomain) => setDomain(nextDomain)}
            />
          </div>

          {/* Right Utilities: Task History + Spotlight Search (Ctrl+K) + Dark Mode + Settings */}
          <div className="flex shrink-0 items-center justify-end gap-2">
            <TaskDrawer />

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
              title={darkMode ? "切换为浅色模式" : "切换为深色模式"}
              aria-label={darkMode ? "切换为浅色模式" : "切换为深色模式"}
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
              title={activeZone === "settings" ? "返回工作区 (Esc)" : "偏好与引擎设置"}
            >
              <SlidersHorizontal size={15} />
            </button>
          </div>
        </header>

        {/* Centered Balanced Stage Column (max-w-[920px] for optimal ultrawide proportions) */}
        <div className="mx-auto flex w-full max-w-[920px] flex-1 flex-col px-4 pt-2 pb-24 sm:px-8 lg:px-10">
          <div
            key={`hdr-${activeZone}`}
            className="animate-float-in mb-4 flex flex-wrap items-start justify-between gap-3"
          >
            <div>
              <div className="mb-1 inline-flex items-center gap-2">
                <span
                  className="h-[6px] w-[6px] rounded-full"
                  style={{ background: "var(--zone-accent)" }}
                />
                <span
                  className="tabular-nums text-[10.5px] font-semibold tracking-[0.14em] uppercase"
                  style={{ color: "var(--zone-accent)" }}
                >
                  {currentMeta.eyebrow}
                </span>
              </div>
              <h1
                className="text-[22px] font-semibold tracking-[-0.03em] sm:text-[26px]"
                style={{ color: "var(--ink-primary)" }}
              >
                {currentMeta.title}
              </h1>
              <p
                className="mt-1 text-[13px] sm:text-[13.5px]"
                style={{ color: "var(--ink-secondary)" }}
              >
                {currentMeta.subtitle}
              </p>
            </div>

            {activeZone === "settings" && (
              <button
                type="button"
                onClick={exitSettings}
                className="btn-ghost-glass mt-1 inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium"
                title="返回上一个工作区 (Esc)"
              >
                <ArrowLeft size={14} />
                <span>返回工作区</span>
                <kbd
                  className="ml-0.5 hidden rounded px-1.5 py-0.5 text-[10px] font-medium sm:inline-block"
                  style={{
                    background: "var(--glass-well)",
                    color: "var(--ink-muted)",
                  }}
                >
                  Esc
                </kbd>
              </button>
            )}
          </div>

          {/* Compact inline sub-tool strip on <lg screens when left sidebar is collapsed */}
          {activeZone !== "settings" && domainZones.length > 1 && (
            <div className="mb-4 flex min-w-0 items-center lg:hidden">
              <SegmentedControl
                options={domainZones.map((z) => ({
                  id: z.id,
                  label: z.label,
                }))}
                value={activeZone}
                onChange={(nextZone) => setActiveZone(nextZone)}
              />
            </div>
          )}

          <div key={activeZone} className="animate-stage-morph min-w-0 flex-1">
            <StudioErrorBoundary variant="atelier" resetKey={activeZone}>
              <Suspense
                fallback={
                  <div
                    className="flex min-h-[260px] items-center justify-center rounded-[26px] border text-[13px]"
                    style={{
                      background: "var(--glass-stage)",
                      borderColor: "var(--hairline)",
                      color: "var(--ink-muted)",
                    }}
                  >
                    正在加载工作室模块…
                  </div>
                }
              >
                {activeZone.startsWith("doc-") && (
                  <DocZone zone={activeZone as DocZoneId} />
                )}
                {activeZone.startsWith("img-") && (
                  <ImageZone zone={activeZone as ImageZoneId} />
                )}
                {activeZone.startsWith("audio-") && (
                  <AudioZone zone={activeZone as AudioZoneId} />
                )}
                {activeZone.startsWith("video-") && (
                  <VideoZone zone={activeZone as VideoZoneId} />
                )}
                {activeZone === "settings" && <Settings />}
              </Suspense>
            </StudioErrorBoundary>
          </div>
        </div>
      </main>

      {/* macOS Spotlight Global Search Modal (Ctrl + K) */}
      <SpotlightSearch />
    </div>
  );
}
