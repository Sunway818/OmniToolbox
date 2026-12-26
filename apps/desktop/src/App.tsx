import React, { lazy, Suspense, useEffect, useRef } from "react";
import {
  AlertCircle,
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
import { getEngineStatusSummary } from "./utils/engineStatus";
import { useDialogFocusTrap } from "./utils/modalA11y";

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
      <span className="hidden xl:inline">{full}</span>
      <span className="inline xl:hidden">{compact}</span>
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
  // Docs Studio Zones (Grouped: PDF Processing + Format Conversion)
  {
    id: "doc-pdf",
    domain: "docs",
    theme: "pdf",
    group: "PDF 处理",
    eyebrow: "PDF 整理与加密",
    label: "PDF 整理与加密",
    brief: "合并 · 拆分旋转 · 压缩 · 加密",
    title: "PDF 整理与加密",
    subtitle: "针对 PDF 文档的合并、拆分旋转、体积压缩与 AES-256 加密解密",
    icon: <Layers size={16} strokeWidth={1.8} />,
  },
  {
    id: "doc-pdf-enhance",
    domain: "docs",
    theme: "pdf",
    group: "PDF 处理",
    eyebrow: "PDF 水印与识别",
    label: "PDF 水印 · OCR · 扫描",
    brief: "添加水印 · 离线 OCR · 扫描件",
    title: "PDF 水印 · OCR · 扫描",
    subtitle: "为 PDF 添加中文/Logo 水印、扫描版离线 OCR 识别与文档扫描增强/仿真扫描",
    icon: <ScanText size={16} strokeWidth={1.8} />,
  },
  {
    id: "doc-word",
    domain: "docs",
    theme: "word",
    group: "格式互转",
    eyebrow: "Word 专区",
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
    group: "格式互转",
    eyebrow: "PPT 专区",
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
    group: "格式互转",
    eyebrow: "图片与 PDF",
    label: "图片与 PDF",
    brief: "图片合成 PDF · 导出长图",
    title: "图片与 PDF",
    subtitle: "多张图片按序合成 PDF，或将 PDF 逐页导出为高清图片与长图",
    icon: <FileImage size={16} strokeWidth={1.8} />,
  },
  // Image Studio Zones (2×4 groups)
  {
    id: "img-compress",
    domain: "image",
    theme: "images",
    group: "基础编辑与瘦身",
    eyebrow: "图片压缩",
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
    group: "基础编辑与瘦身",
    eyebrow: "格式互转",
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
    group: "基础编辑与瘦身",
    eyebrow: "缩放与旋转",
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
    group: "基础编辑与瘦身",
    eyebrow: "图片裁剪",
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
    group: "水印 · OCR · 文档化",
    eyebrow: "图片水印",
    label: "图片水印",
    brief: "中文平铺 · 实时预览",
    title: "图片加水印",
    subtitle: "支持中文字体斜向平铺/定位水印与自定义透明 Logo 图片水印，所见即所得实时预览",
    icon: <Stamp size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-scan",
    domain: "image",
    theme: "images",
    group: "水印 · OCR · 文档化",
    eyebrow: "扫描件处理",
    label: "扫描件处理",
    brief: "去阴影增强 · 仿真扫描",
    title: "扫描件处理与仿真扫描",
    subtitle: "手机拍文档一键去阴影清底增强（保留红章），或将电子图/截图转为逼真纸质扫描件并支持样张实时对比",
    icon: <ScanLine size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-ocr",
    domain: "image",
    theme: "images",
    group: "水印 · OCR · 文档化",
    eyebrow: "离线 OCR",
    label: "离线 OCR",
    brief: "离线提字 · 一键复制",
    title: "图片离线 OCR 识字",
    subtitle: "纯本地中英文文字识别，支持微信截图粘贴与批量扫描照片，识别后直接复制或导出 TXT / Word / 双层 PDF",
    icon: <ScanText size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-pdf",
    domain: "image",
    theme: "images",
    group: "水印 · OCR · 文档化",
    eyebrow: "图片合成 PDF",
    label: "图片合成 PDF",
    brief: "拖拽排序 · 无损合成",
    title: "图片合成 PDF",
    subtitle: "将多张图片按拖拽顺序无损合成为单份高清 PDF 文档",
    icon: <FileImage size={16} strokeWidth={1.8} />,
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
  const mobileDrawerRef = useRef<HTMLElement>(null);

  useDialogFocusTrap(mobileNavOpen, mobileDrawerRef);

  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [activeZone]);

  useEffect(() => {
    void refreshHealth().finally(() => {
      void loadTasks();
      void usePluginStore.getState().refreshPlugins();
    });
    const onPaired = () => {
      void refreshHealth().finally(() => {
        void loadTasks();
        void usePluginStore.getState().refreshPlugins();
      });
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
  const isCloudMode = health?.deploy_mode === "cloud";
  const currentMeta =
    activeZone === "settings"
      ? {
          theme: "settings" as const,
          eyebrow: "00 · PREFERENCES",
          title: isCloudMode ? "云端状态与隐私" : "偏好与引擎设置",
          subtitle: isCloudMode
            ? "在线引擎运行状态、文件留存周期与当前会话数据清理"
            : "本地依赖自检、默认输出目录与服务地址配置",
        }
      : isWorkflowCanvas
        ? {
            theme: "workflow" as const,
            eyebrow: "09 · WORKFLOW ATELIER",
            title: "工作流工作室",
            subtitle: "自由编排文档、图片与音视频处理节点，保存你的常用流水线",
          }
        : ZONES.find((z) => z.id === activeZone) || domainZones[0];

  const engineStatus = getEngineStatusSummary(healthStatusKind, health);

  const renderSidebarBody = (isDrawer = false) => (
    <div className="flex h-full flex-col justify-between select-none">
      {/* Top Brand Header aligned to unified 56px window topbar */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div
          className="flex h-[56px] shrink-0 items-center justify-between px-5"
          style={{ borderBottom: "1px solid var(--hairline)" }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] transition-transform duration-200 hover:scale-105"
              style={{
                background:
                  "linear-gradient(180deg, var(--cta-bg-top), var(--cta-bg-bottom))",
                boxShadow:
                  "inset 0 1px 0 var(--cta-highlight), 0 6px 14px -4px var(--cta-shadow)",
                transitionTimingFunction: "var(--ease-out)",
              }}
            >
              <span
                className="h-3 w-3 rounded-full border-[2px]"
                style={{ borderColor: "var(--cta-text)" }}
              />
            </div>
            <div>
              <div
                translate="no"
                className="text-[14.5px] leading-tight font-semibold tracking-[-0.02em]"
                style={{ color: "var(--ink-primary)" }}
              >
                OmniToolbox
              </div>
              <div
                translate="no"
                className="text-[11px] leading-tight tracking-[0.1em] uppercase"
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
              aria-label="关闭导航"
            >
              <X size={15} aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Scrollable Navigation Region */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 pt-4 pb-4">
          {domain === "workflow" && (
            <div
              className="mb-2.5 px-3 text-[11px] font-medium tracking-[0.08em]"
              style={{ color: "var(--ink-muted)" }}
            >
              工作流工作室
            </div>
          )}

          <nav className="space-y-1">
            {domain === "workflow" ? (
              <button
                type="button"
                onClick={() => setActiveZone("workflow-studio")}
                className="nav-zone-item group flex w-full cursor-pointer items-center gap-3 rounded-[15px] px-3 py-2.5 text-left active:scale-[0.985]"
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
                        className={`${idx > 0 ? "mt-3.5 pt-3" : ""} mb-1.5 px-3 text-[11px] font-semibold tracking-[0.06em]`}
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
                      aria-current={active ? "page" : undefined}
                      className={`nav-zone-item group flex w-full cursor-pointer items-center gap-3 rounded-[15px] px-3 py-2 text-left active:scale-[0.985] ${
                        active ? "is-active" : ""
                      }`}
                    >
                      {/* Soft 5% mineral vertical accent bar when active */}
                      <span
                        aria-hidden="true"
                        className="absolute top-1/2 left-1.5 h-5 w-[3px] -translate-y-1/2 rounded-full transition-[opacity,transform] duration-200"
                        style={{
                          background: "var(--zone-accent)",
                          opacity: active ? 0.9 : 0,
                          transform: active
                            ? "translateY(-50%) scaleY(1)"
                            : "translateY(-50%) scaleY(0.4)",
                          transitionTimingFunction: "var(--ease-out)",
                        }}
                      />

                      <span
                        aria-hidden="true"
                        className="ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] transition-[background-color,color,transform] duration-180 group-hover:scale-[1.04]"
                        style={{
                          background: active ? "var(--zone-accent-soft)" : "transparent",
                          color: active ? "var(--zone-accent)" : "var(--ink-secondary)",
                          transitionTimingFunction: "var(--ease-out)",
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
                          className="mt-0.5 truncate text-[11px] leading-tight"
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

      {/* Bottom Engine Status Card (Clickable to open Settings; in-place refresh button) */}
      <div className="shrink-0 px-3.5 pb-4">
        <div
          role="status"
          aria-live="polite"
          className="rounded-[15px] px-3.5 py-3 transition-colors"
          style={{
            background: "var(--glass-subsurface)",
            border: "1px solid var(--hairline)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setActiveZone("settings")}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md text-left transition-opacity hover:opacity-85"
              title={`${engineStatus.title} — 点击前往偏好与引擎设置`}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{
                  background:
                    engineStatus.tone === "ok"
                      ? "var(--status-ok)"
                      : engineStatus.tone === "warn"
                        ? "var(--status-warn)"
                        : "var(--status-err)",
                }}
              />
              <span
                className="truncate text-[12px] font-medium"
                style={{ color: "var(--ink-primary)" }}
              >
                {engineStatus.title}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void refreshHealth()}
              disabled={healthLoading}
              className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/[0.06] disabled:opacity-50 dark:hover:bg-white/[0.08]"
              style={{ color: "var(--ink-secondary)" }}
              title="刷新引擎状态"
              aria-label="刷新引擎状态"
            >
              <RefreshCw size={12} aria-hidden="true" className={healthLoading ? "animate-spin" : ""} />
            </button>
          </div>

          <div
            className="tabular-nums mt-1.5 flex items-center justify-between gap-2 text-[11px]"
            style={{ color: "var(--ink-muted)" }}
          >
            <span className="truncate" title={engineStatus.detail}>
              {healthStatusKind === "unpaired"
                ? "在终端按 p 回车配对"
                : healthStatusKind === "offline"
                  ? "未检测到本地服务"
                  : engineStatus.detail}
            </span>
            {engineStatus.needsAttention && (
              <button
                type="button"
                onClick={() => setActiveZone("settings")}
                className="shrink-0 cursor-pointer font-semibold underline-offset-2 hover:underline"
                style={{ color: "var(--zone-accent)" }}
              >
                设置
              </button>
            )}
          </div>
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
                className="wf-mac flex h-screen w-full items-center justify-center"
                style={{
                  background: "var(--mac-canvas-bg)",
                  color: "var(--mac-ink-3)",
                }}
              >
                <div className="flex items-center gap-2.5 text-[13px] font-medium">
                  <span
                    className="h-2 w-2 animate-pulse rounded-full"
                    style={{ background: "var(--mac-blue)" }}
                  />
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
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[260] focus:rounded-full focus:px-4 focus:py-2 focus:text-[12.5px] focus:font-semibold"
        style={{ background: "var(--glass-elevated)", color: "var(--ink-primary)" }}
      >
        跳至主内容
      </a>

      {/* Desktop Persistent Sidebar */}
      <aside aria-label="工具导航栏" className="glass-sidebar hidden w-[252px] shrink-0 lg:block">
        {renderSidebarBody(false)}
      </aside>

      {/* Mobile & Portrait Tablet Slide-out Frosted Drawer */}
      {mobileNavOpen && (
        <div
          className="mac-backdrop fixed inset-0 z-[90] flex overscroll-contain lg:hidden"
          style={{
            background: "rgba(22, 19, 16, 0.32)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
          }}
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            ref={mobileDrawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="工具导航"
            tabIndex={-1}
            className="glass-sidebar animate-drawer-left h-full w-[272px] max-w-[82vw] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarBody(true)}
          </aside>
        </div>
      )}

      {/* Main Architectural Workspace */}
      <main
        id="main-content"
        ref={mainScrollRef}
        className="relative flex min-w-0 flex-1 flex-col overflow-y-auto"
      >
        {/* Unified 56px Top Bar: Mobile Drawer Trigger + Centered Domain Switcher + Right Utilities */}
        <header className="glass-topbar sticky top-0 z-20 flex h-[56px] shrink-0 items-center justify-between gap-1.5 px-2.5 sm:gap-3 sm:px-6 xl:px-8">
          {/* Left slot: Drawer menu button + compact engine status dot on <lg (hidden on Settings) */}
          <div className="flex shrink-0 items-center gap-1.5 lg:hidden">
            {activeZone !== "settings" && (
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="btn-ghost-glass relative flex h-8 w-8 cursor-pointer items-center justify-center rounded-full sm:h-9 sm:w-9"
                title={`打开工具导航（${engineStatus.title}）`}
                aria-label="打开工具导航"
              >
                <Menu size={15} aria-hidden="true" />
                <span
                  aria-hidden="true"
                  className="absolute right-1 bottom-1 h-2 w-2 rounded-full ring-2 ring-[var(--bg-canvas-start)]"
                  style={{
                    background:
                      engineStatus.tone === "ok"
                        ? "var(--status-ok)"
                        : engineStatus.tone === "warn"
                          ? "var(--status-warn)"
                          : "var(--status-err)",
                  }}
                />
              </button>
            )}
          </div>

          {/* Desktop left centering balancer: shrinks cleanly to 0 before colliding with center/right */}
          <div
            aria-hidden="true"
            className="hidden min-w-0 shrink grow-0 lg:block lg:basis-[156px] xl:basis-[204px]"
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
          <div className="flex shrink-0 items-center justify-end gap-1.5 sm:gap-2">
            <TaskDrawer />

            <button
              type="button"
              onClick={() => setSpotlightOpen(true)}
              className="btn-ghost-glass inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full text-[12px] sm:h-9 sm:w-auto sm:px-3.5"
              title="全局工具搜索 (Ctrl + K)"
              aria-label="全局工具搜索"
            >
              <Search size={14} aria-hidden="true" className="shrink-0" />
              <span
                className="hidden whitespace-nowrap sm:inline"
                style={{ color: "var(--ink-secondary)" }}
              >
                搜索
              </span>
              <kbd
                className="hidden whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium xl:inline-block"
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
              className="btn-ghost-glass flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full sm:h-9 sm:w-9"
              title={darkMode ? "切换为浅色模式" : "切换为深色模式"}
              aria-label={darkMode ? "切换为浅色模式" : "切换为深色模式"}
            >
              {darkMode ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
            </button>

            <button
              type="button"
              onClick={() => setActiveZone("settings")}
              className="btn-ghost-glass flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full sm:h-9 sm:w-9"
              style={{
                background:
                  activeZone === "settings" ? "var(--glass-elevated)" : undefined,
                borderColor:
                  activeZone === "settings" ? "var(--hairline-strong)" : undefined,
              }}
              title={activeZone === "settings" ? "返回工作区 (Esc)" : "偏好与引擎设置"}
              aria-label={activeZone === "settings" ? "返回工作区" : "偏好与引擎设置"}
            >
              <SlidersHorizontal size={15} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Centered Balanced Stage Column (max-w-[920px] for optimal ultrawide proportions) */}
        <div className="mx-auto flex w-full max-w-[920px] flex-1 flex-col px-4 pt-5 pb-24 sm:px-8 lg:px-10">
          {/* Quiet actionable notice when local engine is unpaired or offline (outside Settings) */}
          {activeZone !== "settings" &&
            (healthStatusKind === "unpaired" || healthStatusKind === "offline") && (
              <div
                role="status"
                className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[14px] px-3.5 py-2.5 text-[12px]"
                style={{
                  background:
                    healthStatusKind === "unpaired"
                      ? "var(--status-warn-soft)"
                      : "var(--status-err-soft)",
                  border:
                    healthStatusKind === "unpaired"
                      ? "1px solid var(--zone-accent-border)"
                      : "1px solid var(--status-err-border)",
                  color: "var(--ink-primary)",
                }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <AlertCircle
                    size={15}
                    aria-hidden="true"
                    className="shrink-0"
                    style={{
                      color:
                        healthStatusKind === "unpaired"
                          ? "var(--status-warn)"
                          : "var(--status-err)",
                    }}
                  />
                  <span className="truncate font-medium">{engineStatus.title}：</span>
                  <span className="truncate" style={{ color: "var(--ink-secondary)" }}>
                    {engineStatus.detail}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void refreshHealth()}
                    disabled={healthLoading}
                    className="btn-ghost-glass cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-medium"
                  >
                    重试连接
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveZone("settings")}
                    className="cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-semibold underline-offset-2 hover:underline"
                    style={{ color: "var(--zone-accent)" }}
                  >
                    {engineStatus.actionHint}
                  </button>
                </div>
              </div>
            )}

          <div
            key={`hdr-${activeZone}`}
            className="animate-float-in mb-4 flex flex-wrap items-start justify-between gap-3"
          >
            <div>
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ background: "var(--zone-accent)" }}
                />
                <h1
                  className="text-balance text-[22px] font-semibold tracking-[-0.03em] sm:text-[26px]"
                  style={{ color: "var(--ink-primary)" }}
                >
                  {currentMeta.title}
                </h1>
              </div>
              <p
                className="mt-1.5 text-[13px] sm:text-[13.5px]"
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
                <ArrowLeft size={14} aria-hidden="true" />
                <span>返回工作区</span>
                <kbd
                  className="ml-0.5 hidden rounded px-1.5 py-0.5 text-[11px] font-medium sm:inline-block"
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

          {/* Visually distinct hairline underline sub-zone bar on <lg screens (avoids 3 stacked pill bars) */}
          {activeZone !== "settings" && domainZones.length > 1 && (
            <nav
              aria-label="专区子工具切换"
              className="no-scrollbar mb-4 flex min-w-0 items-center gap-1 overflow-x-auto pb-1 lg:hidden"
              style={{ borderBottom: "1px solid var(--hairline)" }}
            >
              {domainZones.map((z) => {
                const active = z.id === activeZone;
                return (
                  <button
                    key={z.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => setActiveZone(z.id)}
                    className="relative shrink-0 cursor-pointer px-2.5 py-1.5 text-[12.5px] whitespace-nowrap transition-colors"
                    style={{
                      color: active ? "var(--ink-primary)" : "var(--ink-secondary)",
                      fontWeight: active ? 600 : 500,
                    }}
                  >
                    {z.label}
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute right-2 bottom-0 left-2 h-[2px] rounded-full"
                        style={{ background: "var(--zone-accent)" }}
                      />
                    )}
                  </button>
                );
              })}
            </nav>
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
