import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeftRight,
  Clapperboard,
  CornerDownLeft,
  Crop,
  Download,
  FileImage,
  FileType2,
  Film,
  HelpCircle,
  Layers,
  Lock,
  Maximize2,
  Minimize2,
  Presentation,
  ScanLine,
  ScanText,
  Scissors,
  Search,
  SlidersHorizontal,
  Sparkles,
  Stamp,
  Volume2,
  Workflow,
  X,
} from "lucide-react";
import { getDownloadUrl, TaskRecord } from "../api/client";
import { useAppStore, ZoneId } from "../stores/useAppStore";
import { useDialogFocusTrap } from "../utils/modalA11y";
import type { SavedWorkflow } from "../workflow/types";
import { loadAndMigrateWorkflows } from "../workflow/workflowStorage";

interface SearchEntry {
  id: string;
  title: string;
  subtitle: string;
  category: "文档工具" | "图片工具" | "音视频工具" | "工作流" | "最近成品" | "参数说明" | "系统";
  kind?: "tool" | "workflow" | "task" | "help";
  zone?: ZoneId;
  subAction?: string;
  workflowId?: string;
  taskRecord?: TaskRecord;
  keywords: string[];
  icon: React.ReactNode;
}

/** Real implemented tools only — every entry navigates directly to its working zone & tab. */
const TOOL_CATALOG: SearchEntry[] = [
  {
    id: "pdf-merge",
    title: "合并 PDF",
    subtitle: "PDF 专区 · 将多份 PDF 按顺序合并为一个文件",
    category: "文档工具",
    zone: "doc-pdf",
    subAction: "pdf-merge",
    keywords: ["pdf", "merge", "合并", "文档", "拼接"],
    icon: <Layers size={16} strokeWidth={1.8} />,
  },
  {
    id: "pdf-split",
    title: "拆分 / 删除 / 旋转 PDF",
    subtitle: "PDF 专区 · 逐页拆分、提取页码范围、删除或旋转页面",
    category: "文档工具",
    zone: "doc-pdf",
    subAction: "pdf-split",
    keywords: ["pdf", "split", "拆分", "删除", "旋转", "页码", "提取"],
    icon: <Layers size={16} strokeWidth={1.8} />,
  },
  {
    id: "pdf-compress",
    title: "PDF 体积压缩",
    subtitle: "PDF 专区 · 重采样内嵌图片并优化文档结构",
    category: "文档工具",
    zone: "doc-pdf",
    subAction: "pdf-compress",
    keywords: ["pdf", "compress", "压缩", "瘦身", "体积"],
    icon: <Layers size={16} strokeWidth={1.8} />,
  },
  {
    id: "pdf-watermark",
    title: "PDF 添加水印",
    subtitle: "PDF 水印 · OCR · 扫描 · 中文斜向平铺文字水印与 Logo 图片水印",
    category: "文档工具",
    zone: "doc-pdf-enhance",
    subAction: "pdf-watermark",
    keywords: ["pdf", "watermark", "水印", "平铺", "logo", "防泄密"],
    icon: <Stamp size={16} strokeWidth={1.8} />,
  },
  {
    id: "pdf-security",
    title: "PDF 加密与解密",
    subtitle: "PDF 整理与加密 · AES-256 加密保护、权限控制与已知密码解密",
    category: "文档工具",
    zone: "doc-pdf",
    subAction: "pdf-security",
    keywords: ["pdf", "encrypt", "decrypt", "password", "加密", "解密", "密码"],
    icon: <Lock size={16} strokeWidth={1.8} />,
  },
  {
    id: "pdf-ocr",
    title: "扫描版 PDF 离线 OCR 识别",
    subtitle: "PDF 水印 · OCR · 扫描 · 提取纯文本/Word 或生成双层可搜索 PDF（支持一键复制）",
    category: "文档工具",
    zone: "doc-pdf-enhance",
    subAction: "pdf-ocr",
    keywords: ["pdf", "ocr", "扫描", "识字", "识别", "提取文字", "可搜索", "双层pdf"],
    icon: <ScanText size={16} strokeWidth={1.8} />,
  },
  {
    id: "pdf-scan",
    title: "PDF 扫描件处理与仿真扫描",
    subtitle: "PDF 水印 · OCR · 扫描 · 扫描 PDF 去阴影清底，或将电子 PDF 转为逼真纸质扫描件",
    category: "文档工具",
    zone: "doc-pdf-enhance",
    subAction: "pdf-scan",
    keywords: ["pdf", "scan", "扫描", "扫描件", "仿真扫描", "去阴影", "清底", "纸质", "纠偏"],
    icon: <ScanLine size={16} strokeWidth={1.8} />,
  },
  {
    id: "word-to-pdf",
    title: "Word 转 PDF",
    subtitle: "Word 专区 · DOCX / DOC 高保真转换为 PDF",
    category: "文档工具",
    zone: "doc-word",
    subAction: "word-to-pdf",
    keywords: ["word", "docx", "doc", "pdf", "转pdf", "文档转换"],
    icon: <FileType2 size={16} strokeWidth={1.8} />,
  },
  {
    id: "pdf-to-word",
    title: "PDF 转 Word",
    subtitle: "Word 专区 · 将 PDF 还原为可编辑 Word (.docx)",
    category: "文档工具",
    zone: "doc-word",
    subAction: "pdf-to-word",
    keywords: ["pdf", "word", "docx", "转word", "文档转换"],
    icon: <FileType2 size={16} strokeWidth={1.8} />,
  },
  {
    id: "ppt-to-pdf",
    title: "PPT 转 PDF",
    subtitle: "PPT 专区 · PPTX / PPT 演示文稿高保真导出 PDF",
    category: "文档工具",
    zone: "doc-ppt",
    subAction: "ppt-to-pdf",
    keywords: ["ppt", "pptx", "pdf", "幻灯片", "演示", "转pdf"],
    icon: <Presentation size={16} strokeWidth={1.8} />,
  },
  {
    id: "pdf-to-ppt",
    title: "PDF 转 PPT",
    subtitle: "PPT 专区 · 高清视图模式或可编辑图文重建",
    category: "文档工具",
    zone: "doc-ppt",
    subAction: "pdf-to-ppt",
    keywords: ["pdf", "ppt", "pptx", "转ppt", "幻灯片"],
    icon: <Presentation size={16} strokeWidth={1.8} />,
  },
  {
    id: "images-to-pdf",
    title: "图片合成 PDF",
    subtitle: "图片与 PDF · 多张 PNG / JPG / WebP 合并为 PDF",
    category: "文档工具",
    zone: "doc-images",
    subAction: "images-to-pdf",
    keywords: ["image", "png", "jpg", "webp", "pdf", "图片", "合成"],
    icon: <FileImage size={16} strokeWidth={1.8} />,
  },
  {
    id: "pdf-to-images",
    title: "PDF 导出高清图片 / 长图",
    subtitle: "图片与 PDF · 逐页导出 PNG / JPG 或纵向拼接长图",
    category: "文档工具",
    zone: "doc-images",
    subAction: "pdf-to-images",
    keywords: ["pdf", "image", "png", "jpg", "图片", "长图", "导出"],
    icon: <FileImage size={16} strokeWidth={1.8} />,
  },
  {
    id: "audio-extract",
    title: "视频提取音频",
    subtitle: "音视频工作室 · 从 MP4 / MKV / MOV 剥离纯净音轨",
    category: "音视频工具",
    zone: "audio-extract",
    keywords: ["video", "mp4", "mkv", "mov", "audio", "提取", "视频提音", "音轨"],
    icon: <Film size={16} strokeWidth={1.8} />,
  },
  {
    id: "audio-transcode",
    title: "音频格式互转",
    subtitle: "音视频工作室 · MP3 / WAV / FLAC / AAC / M4A / OGG 互转",
    category: "音视频工具",
    zone: "audio-transcode",
    keywords: ["audio", "mp3", "wav", "flac", "aac", "m4a", "ogg", "转码", "格式互转"],
    icon: <ArrowLeftRight size={16} strokeWidth={1.8} />,
  },
  {
    id: "audio-trim",
    title: "音频裁剪",
    subtitle: "音视频工作室 · 按起止时间精准截取音频片段",
    category: "音视频工具",
    zone: "audio-edit",
    subAction: "trim",
    keywords: ["audio", "trim", "cut", "裁剪", "截取", "片段"],
    icon: <Scissors size={16} strokeWidth={1.8} />,
  },
  {
    id: "audio-concat",
    title: "多段音频拼接",
    subtitle: "音视频工作室 · 自动统一采样率并无缝合并多段音频",
    category: "音视频工具",
    zone: "audio-edit",
    subAction: "concat",
    keywords: ["audio", "concat", "merge", "拼接", "合并"],
    icon: <Scissors size={16} strokeWidth={1.8} />,
  },
  {
    id: "audio-enhance",
    title: "音频压缩与响度标准化",
    subtitle: "音视频工作室 · 体积瘦身与 EBU R128 LUFS 响度统一",
    category: "音视频工具",
    zone: "audio-enhance",
    keywords: ["audio", "compress", "loudnorm", "lufs", "压缩", "响度", "标准化"],
    icon: <Volume2 size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-compress",
    title: "图片压缩与去 EXIF",
    subtitle: "图片工作室 · 批量画质压缩与隐私元数据清除",
    category: "图片工具",
    zone: "img-compress",
    keywords: ["image", "compress", "exif", "图片", "压缩", "瘦身", "隐私"],
    icon: <Minimize2 size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-ocr",
    title: "图片离线识字 (OCR)",
    subtitle: "图片工作室 · 微信截图/照片本地提字，一键复制或导出 TXT / Word / 双层 PDF",
    category: "图片工具",
    zone: "img-ocr",
    keywords: ["image", "ocr", "图片", "识字", "识别", "提取文字", "截图", "扫描件"],
    icon: <ScanText size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-scan",
    title: "图片扫描件制作（去阴影 / 仿真扫描）",
    subtitle: "图片工作室 · 手机拍文档去阴影保留红章，或仿真扫描并合并标准 A4 扫描 PDF",
    category: "图片工具",
    zone: "img-scan",
    keywords: ["image", "scan", "扫描", "扫描件", "拍照扫描", "去阴影", "仿真扫描", "红章", "纠偏"],
    icon: <ScanLine size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-convert",
    title: "图片格式互转",
    subtitle: "图片工作室 · JPG / PNG / WebP / BMP / ICO 批量互转",
    category: "图片工具",
    zone: "img-convert",
    keywords: ["image", "convert", "webp", "jpg", "png", "ico", "图片", "格式"],
    icon: <ArrowLeftRight size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-resize",
    title: "图片批量缩放与旋转",
    subtitle: "图片工作室 · 按比例/像素调整尺寸并顺逆时针旋转",
    category: "图片工具",
    zone: "img-resize",
    keywords: ["image", "resize", "rotate", "缩放", "尺寸", "旋转", "图片"],
    icon: <Maximize2 size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-crop",
    title: "图片可视化裁剪",
    subtitle: "图片工作室 · 自由拖拽选区与常用比例预设（1:1 / 4:3 / 16:9 / 3:4）",
    category: "图片工具",
    zone: "img-crop",
    keywords: ["image", "crop", "cut", "裁剪", "裁切", "截取", "构图", "比例", "图片"],
    icon: <Crop size={16} strokeWidth={1.8} />,
  },
  {
    id: "img-watermark",
    title: "图片添加水印",
    subtitle: "图片工作室 · 中文文字斜向平铺与透明 Logo 水印",
    category: "图片工具",
    zone: "img-watermark",
    keywords: ["image", "watermark", "logo", "水印", "图片"],
    icon: <Stamp size={16} strokeWidth={1.8} />,
  },
  {
    id: "video-compress",
    title: "视频压缩瘦身",
    subtitle: "音视频工作室 · 微信分享/均衡预设与 1080p/720p 分辨率缩放",
    category: "音视频工具",
    zone: "video-compress",
    keywords: ["video", "compress", "mp4", "视频", "压缩", "瘦身"],
    icon: <Clapperboard size={16} strokeWidth={1.8} />,
  },
  {
    id: "video-trim",
    title: "视频精准裁剪",
    subtitle: "音视频工作室 · 音画同步时间轴双滑块与无损快剪",
    category: "音视频工具",
    zone: "video-trim",
    keywords: ["video", "trim", "cut", "视频", "裁剪", "剪辑", "时间轴"],
    icon: <Scissors size={16} strokeWidth={1.8} />,
  },
  {
    id: "video-convert",
    title: "视频格式互转与静音",
    subtitle: "音视频工作室 · MP4 / MOV / MKV / WebM 互转与去除音轨",
    category: "音视频工具",
    zone: "video-convert",
    keywords: ["video", "convert", "mute", "mp4", "mov", "webm", "视频", "转码", "静音"],
    icon: <ArrowLeftRight size={16} strokeWidth={1.8} />,
  },
  {
    id: "video-gif",
    title: "视频转高清 GIF",
    subtitle: "音视频工作室 · 双通道调色板算法生成高清小体积动图",
    category: "音视频工具",
    zone: "video-gif",
    keywords: ["video", "gif", "动图", "表情包", "视频转gif"],
    icon: <Sparkles size={16} strokeWidth={1.8} />,
  },
  {
    id: "workflow-studio",
    title: "工作流工作室",
    subtitle: "系统 · 可视化节点画布编排文档、图片与音视频流水线",
    category: "系统",
    zone: "workflow-studio",
    keywords: ["workflow", "canvas", "node", "工作流", "画布", "节点", "流水线"],
    icon: <Workflow size={16} strokeWidth={1.8} />,
  },
  {
    id: "settings",
    title: "引擎与偏好设置",
    subtitle: "系统 · 依赖自检、输出目录与 API 服务配置",
    category: "系统",
    zone: "settings",
    keywords: ["settings", "config", "设置", "偏好", "引擎", "目录", "libreoffice", "ffmpeg"],
    icon: <SlidersHorizontal size={16} strokeWidth={1.8} />,
  },
  // Searchable technical glossary & parameter help entries (F20)
  {
    id: "help-lufs",
    kind: "help",
    title: "术语说明：EBU R128 / LUFS 响度标准化",
    subtitle: "国际广播与播客响度标准：-16 LUFS 适合播客/B站，-14 LUFS 适合音乐流媒体，-23 LUFS 为广播规范",
    category: "参数说明",
    zone: "audio-enhance",
    keywords: ["help", "帮助", "术语", "ebu", "r128", "lufs", "响度", "标准化", "音量"],
    icon: <HelpCircle size={16} strokeWidth={1.8} />,
  },
  {
    id: "help-keyframe-copy",
    kind: "help",
    title: "术语说明：关键帧 Copy（无损快剪）",
    subtitle: "直接拷贝原视频码流而不重新编码，秒级完成且零画质损失，但起止点会吸附到最近关键帧（约 0.5–2 秒误差）",
    category: "参数说明",
    zone: "video-trim",
    keywords: ["help", "帮助", "术语", "关键帧", "copy", "无损", "快剪", "精准", "重编码"],
    icon: <HelpCircle size={16} strokeWidth={1.8} />,
  },
  {
    id: "help-gif-palette",
    kind: "help",
    title: "术语说明：双通道调色板（GIF 高清算法）",
    subtitle: "先扫描整段视频生成专属 256 色调色板，再进行抖动渲染，显著减少色带与噪点",
    category: "参数说明",
    zone: "video-gif",
    keywords: ["help", "帮助", "术语", "双通道", "调色板", "palette", "gif", "动图"],
    icon: <HelpCircle size={16} strokeWidth={1.8} />,
  },
  {
    id: "help-rapidocr",
    kind: "help",
    title: "术语说明：RapidOCR ONNX 离线引擎",
    subtitle: "纯本地运行的开源中英文文字识别引擎，无需联网上传隐私文档；支持导出纯文本、Word 与双层可搜索 PDF",
    category: "参数说明",
    zone: "doc-pdf-enhance",
    subAction: "pdf-ocr",
    keywords: ["help", "帮助", "术语", "rapidocr", "onnx", "ocr", "双层pdf", "离线识字"],
    icon: <HelpCircle size={16} strokeWidth={1.8} />,
  },
];

export const SpotlightSearch: React.FC = () => {
  const { spotlightOpen, setSpotlightOpen, jumpToTool, tasks } = useAppStore();
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [savedWorkflows, setSavedWorkflows] = useState<SavedWorkflow[]>([]);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const navByKeyboardRef = useRef(false);
  const listboxId = useId();

  useDialogFocusTrap(spotlightOpen, dialogRef, { initialFocusRef: inputRef });

  // Global Ctrl+K / Cmd+K shortcut (capture phase for reliable browser/webview handling)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === "k" || e.code === "KeyK")) {
        e.preventDefault();
        e.stopPropagation();
        const curr = useAppStore.getState().spotlightOpen;
        setSpotlightOpen(!curr);
      } else if (e.key === "Escape" && useAppStore.getState().spotlightOpen) {
        e.preventDefault();
        setSpotlightOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [setSpotlightOpen]);

  useEffect(() => {
    if (spotlightOpen) {
      setQuery("");
      setSelectedIdx(0);
      try {
        setSavedWorkflows(loadAndMigrateWorkflows(localStorage));
      } catch {
        setSavedWorkflows([]);
      }
    }
  }, [spotlightOpen]);

  const allEntries = useMemo<SearchEntry[]>(() => {
    const wfEntries: SearchEntry[] = savedWorkflows.map((wf) => ({
      id: `wf:${wf.id}`,
      kind: "workflow",
      workflowId: wf.id,
      title: wf.name,
      subtitle: wf.description
        ? `已保存工作流 · ${wf.description}`
        : `已保存工作流 · ${wf.nodes.length} 个节点`,
      category: "工作流",
      keywords: ["workflow", "工作流", "流水线", wf.name, wf.description || ""],
      icon: <Workflow size={16} strokeWidth={1.8} />,
    }));

    const taskEntries: SearchEntry[] = tasks
      .filter((t) => t.status === "done" && Boolean(t.output_name) && t.output_exists !== false)
      .slice(0, 8)
      .map((t) => ({
        id: `task:${t.task_id}`,
        kind: "task",
        taskRecord: t,
        title: t.output_name || t.title,
        subtitle: `最近成品 · ${t.title}（回车直接下载）`,
        category: "最近成品",
        keywords: ["task", "任务", "成品", "下载", t.title, t.output_name || ""],
        icon: <Download size={15} strokeWidth={1.8} />,
      }));

    return [...TOOL_CATALOG, ...wfEntries, ...taskEntries];
  }, [savedWorkflows, tasks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const wfTop = allEntries.filter((e) => e.kind === "workflow").slice(0, 3);
      const taskTop = allEntries.filter((e) => e.kind === "task").slice(0, 3);
      return [...TOOL_CATALOG, ...wfTop, ...taskTop];
    }
    return allEntries.filter((item) => {
      const hay = `${item.title} ${item.subtitle} ${item.category} ${item.keywords.join(" ")}`.toLowerCase();
      return q.split(/\s+/).every((part) => hay.includes(part));
    });
  }, [query, allEntries]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    if (!spotlightOpen || !navByKeyboardRef.current) return;
    navByKeyboardRef.current = false;
    itemRefs.current[selectedIdx]?.scrollIntoView({ block: "nearest" });
  }, [selectedIdx, spotlightOpen]);

  if (!spotlightOpen) return null;

  const handleSelect = (item: SearchEntry) => {
    if (item.kind === "workflow" && item.workflowId) {
      jumpToTool("workflow-studio", `wf:${item.workflowId}`);
      return;
    }
    if (item.kind === "task" && item.taskRecord) {
      const a = document.createElement("a");
      a.href = getDownloadUrl(
        item.taskRecord.task_id,
        item.taskRecord.output_name || undefined,
      );
      a.download = item.taskRecord.output_name || "";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setSpotlightOpen(false);
      return;
    }
    if (item.zone) {
      jumpToTool(item.zone, item.subAction);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      navByKeyboardRef.current = true;
      setSelectedIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      navByKeyboardRef.current = true;
      setSelectedIdx((i) =>
        filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0,
      );
    } else if (e.key === "Enter" && filtered[selectedIdx]) {
      e.preventDefault();
      handleSelect(filtered[selectedIdx]);
    }
  };

  itemRefs.current = itemRefs.current.slice(0, filtered.length);
  const activeOptionId = filtered[selectedIdx] ? `${listboxId}-opt-${selectedIdx}` : undefined;

  return createPortal(
    <div
      className="fixed inset-0 z-[110] flex overscroll-contain items-start justify-center px-4 pt-[12vh]"
      style={{
        background: "rgba(22, 19, 16, 0.32)",
        backdropFilter: "blur(10px)",
        WebkitBackdropFilter: "blur(10px)",
      }}
      onClick={() => setSpotlightOpen(false)}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="全局工具搜索"
        tabIndex={-1}
        className="glass-floating w-full max-w-[580px] overflow-hidden rounded-[24px] outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Spotlight Input Row */}
        <div
          className="flex items-center gap-3 rounded-t-[24px] px-5 py-4 focus-within:ring-2 focus-within:ring-inset focus-within:ring-[var(--focus-ring)]"
          style={{ borderBottom: "1px solid var(--hairline)" }}
        >
          <Search
            size={18}
            strokeWidth={1.9}
            style={{ color: "var(--ink-secondary)" }}
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            name="spotlight-search"
            autoComplete="off"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            aria-label="搜索工具、工作流或最近成品"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="搜索工具、已保存工作流或最近成品，如：合并 PDF、压缩、工作流…"
            className="w-full bg-transparent text-[15px] placeholder:opacity-55 [&:focus-visible]:shadow-none"
            style={{ color: "var(--ink-primary)" }}
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.08]"
              style={{ color: "var(--ink-muted)" }}
              title="清空搜索"
              aria-label="清空搜索"
            >
              <X size={13} aria-hidden="true" />
            </button>
          ) : (
            <kbd
              className="hidden shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium sm:inline-block"
              style={{
                background: "var(--glass-well)",
                color: "var(--ink-muted)",
              }}
            >
              ESC
            </kbd>
          )}
        </div>

        {/* Results List */}
        <div
          id={listboxId}
          role="listbox"
          aria-label="搜索结果"
          className="max-h-[380px] overscroll-contain overflow-y-auto p-2"
        >
          {filtered.length === 0 ? (
            <div className="py-12 text-center">
              <div className="text-[13.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
                未找到匹配的现有工具
              </div>
              <div className="mt-1 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                试试输入「PDF」「Word」「PPT」「音频」或「压缩」
              </div>
            </div>
          ) : (
            <ul role="presentation" className="space-y-0.5">
              {filtered.map((item, idx) => {
                const active = idx === selectedIdx;
                return (
                  <li key={item.id} role="presentation">
                    <button
                      ref={(el) => {
                        itemRefs.current[idx] = el;
                      }}
                      id={`${listboxId}-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={active}
                      tabIndex={-1}
                      onMouseEnter={() => setSelectedIdx(idx)}
                      onClick={() => handleSelect(item)}
                      className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[14px] px-3.5 py-2.5 text-left"
                      style={{
                        background: active ? "var(--glass-well)" : "transparent",
                      }}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          aria-hidden="true"
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]"
                          style={{
                            background: active
                              ? "var(--glass-elevated)"
                              : "var(--glass-well)",
                            color: "var(--ink-primary)",
                            border: "1px solid var(--hairline)",
                          }}
                        >
                          {item.icon}
                        </span>
                        <div className="min-w-0">
                          <div
                            className="truncate text-[13.5px] font-medium"
                            style={{ color: "var(--ink-primary)" }}
                          >
                            {item.title}
                          </div>
                          <div
                            className="truncate text-[11.5px]"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            {item.subtitle}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className="hidden rounded-full px-2 py-0.5 text-[11px] sm:inline-block"
                          style={{
                            background: "var(--glass-well)",
                            color: "var(--ink-secondary)",
                          }}
                        >
                          {item.category}
                        </span>
                        {active && (
                          <CornerDownLeft
                            size={13}
                            style={{ color: "var(--ink-secondary)" }}
                            aria-hidden="true"
                          />
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer Hints */}
        <div
          className="flex items-center justify-between px-5 py-2.5 text-[11px]"
          style={{
            borderTop: "1px solid var(--hairline)",
            color: "var(--ink-muted)",
          }}
        >
          <span className="tabular-nums" aria-live="polite">
            共检索 {filtered.length} 项结果（工具 / 工作流 / 最近成品）
          </span>
          <span className="hidden items-center gap-3 sm:inline-flex">
            <span>↑↓ 选择</span>
            <span>↵ 直达或下载</span>
            <span>ESC 关闭</span>
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
};
