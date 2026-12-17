import { computeAutoLayout } from "./layoutEngine";
import type {
  NodeCategory,
  NodeDefinition,
  PortMediaType,
  SavedWorkflow,
  WorkflowEdge,
  WorkflowNode,
  WorkflowStageGroup,
} from "./types";

export const MEDIA_LABELS: Record<PortMediaType, string> = {
  any: "任意文件",
  video: "视频",
  audio: "音频",
  pdf: "PDF",
  office: "Word / PPT",
  image: "图片",
};

export interface CategoryStyle {
  label: string;
  accent: string;
  darkAccent: string;
  minimapColor: string;
  darkMinimapColor: string;
}

/** Restrained Atelier mineral category indicators (used sparingly as narrow identifiers). */
export const CATEGORY_STYLES: Record<NodeCategory, CategoryStyle> = {
  io: {
    label: "输入 / 输出",
    accent: "#2D6652",
    darkAccent: "#6DB39A",
    minimapColor: "#9AC7B6",
    darkMinimapColor: "#3E8A6E",
  },
  video: {
    label: "视频",
    accent: "#C45B2A",
    darkAccent: "#FF9F0A",
    minimapColor: "#F5B895",
    darkMinimapColor: "#D97706",
  },
  doc: {
    label: "文档",
    accent: "#4A7298",
    darkAccent: "#72A0CC",
    minimapColor: "#A5BDD6",
    darkMinimapColor: "#5C85AD",
  },
  audio: {
    label: "音频",
    accent: "#28965A",
    darkAccent: "#30D158",
    minimapColor: "#86D5A8",
    darkMinimapColor: "#2FB368",
  },
  image: {
    label: "图片",
    accent: "#8944AB",
    darkAccent: "#BF5AF2",
    minimapColor: "#C8A4DC",
    darkMinimapColor: "#9B59B6",
  },
  plugin: {
    label: "插件扩展",
    accent: "#7E5A68",
    darkAccent: "#C099A8",
    minimapColor: "#C7AEB8",
    darkMinimapColor: "#9B7484",
  },
};

export function isPortCompatible(
  sourceType: PortMediaType | null,
  targetType: PortMediaType | null,
): boolean {
  if (!sourceType || !targetType) return false;
  if (sourceType === "any" || targetType === "any") return true;
  return sourceType === targetType;
}

export function getEffectiveOutputType(
  def: NodeDefinition,
  params: Record<string, unknown>,
): PortMediaType | null {
  if (def.kind === "file_input") {
    return String(params.mediaType || "any") as PortMediaType;
  }
  if (def.kind === "pdf_export") {
    const fmt = String(params.targetFormat || "docx");
    if (fmt === "png" || fmt === "jpg") return "image";
    return "office";
  }
  if (def.kind === "ocr_extract") {
    const fmt = String(params.outputFormat || "searchable_pdf");
    if (fmt === "searchable_pdf") return "pdf";
    if (fmt === "docx") return "office";
    return "any";
  }
  if (def.kind === "doc_scan") {
    const fmt = String(params.outputFormat || "pdf");
    return fmt === "pdf" ? "pdf" : "image";
  }
  return def.outputType;
}

export const NODE_DEFINITIONS: NodeDefinition[] = [
  {
    kind: "file_input",
    title: "文件导入",
    shortDesc: "导入本地视频、音频、文档或图片",
    category: "io",
    iconName: "upload",
    inputType: null,
    outputType: "any",
    defaultParams: {
      mediaType: "video",
      sampleFiles: "访谈原片_A.mp4",
    },
    fields: [
      {
        key: "mediaType",
        label: "素材类型",
        type: "select",
        options: [
          { value: "video", label: "视频 (MP4 / MKV / MOV)" },
          { value: "audio", label: "音频 (WAV / MP3 / FLAC)" },
          { value: "office", label: "Office 文档 (Word / PPT)" },
          { value: "pdf", label: "PDF 文档" },
          { value: "image", label: "图片 (PNG / JPG / WebP)" },
          { value: "any", label: "任意文件" },
        ],
      },
      {
        key: "sampleFiles",
        label: "输入文件列表",
        type: "files",
        placeholder: "选择本地文件，多个文件以逗号分隔",
      },
    ],
    summarizeInline: (p) => {
      const uploaded = Array.isArray(p.uploadedFiles)
        ? (p.uploadedFiles as { name?: string }[])
        : [];
      if (uploaded.length > 0) {
        const first = uploaded[0]?.name || "已选文件";
        return uploaded.length > 1
          ? `${first} 等 ${uploaded.length} 项`
          : first;
      }
      const list = String(p.sampleFiles || "")
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (list.length === 0) return "点击导入或直接拖入本地文件";
      return list.length > 1 ? `${list[0]} 等 ${list.length} 项` : list[0];
    },
    summarizeKv: (p) => {
      const m = MEDIA_LABELS[(p.mediaType as PortMediaType) || "any"] || "文件";
      const list = String(p.sampleFiles || "")
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      return [
        { label: "类型", value: m },
        { label: "文件", value: list.length > 0 ? list[0] : "未选择" },
      ];
    },
  },
  {
    kind: "file_output",
    title: "导出成果",
    shortDesc: "保存最终输出文件并支持预览",
    category: "io",
    iconName: "download",
    inputType: "any",
    outputType: null,
    multiInput: true,
    defaultParams: {
      outputName: "final_output",
      autoPreview: true,
    },
    fields: [
      {
        key: "outputName",
        label: "输出文件名前缀",
        type: "text",
        placeholder: "例如：播客成片_v1",
      },
      {
        key: "autoPreview",
        label: "完成后启用快速预览",
        type: "toggle",
      },
    ],
    summarizeInline: (p) =>
      `${String(p.outputName || "final_output")}${p.autoPreview ? " · 自动预览" : ""}`,
    summarizeKv: (p) => [
      { label: "前缀", value: String(p.outputName || "final_output") },
      { label: "预览", value: p.autoPreview ? "开启" : "关闭" },
    ],
  },

  // Audio Tools
  {
    kind: "audio_extract",
    title: "视频提音",
    shortDesc: "剥离视频音轨为 WAV / MP3 / FLAC",
    category: "audio",
    iconName: "film",
    inputType: "video",
    outputType: "audio",
    defaultParams: {
      targetFormat: "wav",
      bitrate: "192k",
      sampleRate: "48000",
    },
    fields: [
      {
        key: "targetFormat",
        label: "输出格式",
        type: "select",
        options: [
          { value: "wav", label: "WAV 无损" },
          { value: "mp3", label: "MP3" },
          { value: "flac", label: "FLAC 无损" },
          { value: "aac", label: "AAC" },
        ],
      },
      {
        key: "sampleRate",
        label: "采样率",
        type: "select",
        options: [
          { value: "", label: "原采样率" },
          { value: "44100", label: "44.1 kHz" },
          { value: "48000", label: "48 kHz" },
        ],
      },
    ],
    summarizeInline: (p) =>
      `${String(p.targetFormat || "wav").toUpperCase()} · ${p.sampleRate ? `${Number(p.sampleRate) / 1000} kHz` : "原采样率"}`,
    summarizeKv: (p) => [
      { label: "格式", value: String(p.targetFormat || "wav").toUpperCase() },
      {
        label: "采样",
        value: p.sampleRate ? `${Number(p.sampleRate) / 1000} kHz` : "原始",
      },
    ],
  },
  {
    kind: "audio_trim",
    title: "精准裁剪",
    shortDesc: "按起止时间戳保留指定音频段",
    category: "audio",
    iconName: "scissors",
    inputType: "audio",
    outputType: "audio",
    defaultParams: {
      startTime: "00:00:05",
      endTime: "00:01:20",
      targetFormat: "wav",
    },
    fields: [
      {
        key: "startTime",
        label: "起点 (HH:MM:SS)",
        type: "time",
        placeholder: "00:00:00",
      },
      {
        key: "endTime",
        label: "终点 (HH:MM:SS)",
        type: "time",
        placeholder: "00:01:20",
      },
      {
        key: "targetFormat",
        label: "输出格式",
        type: "select",
        options: [
          { value: "wav", label: "WAV 无损" },
          { value: "mp3", label: "MP3" },
          { value: "flac", label: "FLAC" },
          { value: "m4a", label: "M4A" },
        ],
      },
    ],
    summarizeInline: (p) =>
      `${String(p.startTime || "00:00:00")} – ${String(p.endTime || "结尾")} · ${String(p.targetFormat || "wav").toUpperCase()}`,
    summarizeKv: (p) => [
      { label: "起点", value: String(p.startTime || "00:00:00") },
      { label: "终点", value: String(p.endTime || "结尾") },
    ],
  },
  {
    kind: "audio_concat",
    title: "多段拼接",
    shortDesc: "多路上游音频按顺序无缝合并",
    category: "audio",
    iconName: "git-merge",
    inputType: "audio",
    outputType: "audio",
    multiInput: true,
    defaultParams: {
      targetFormat: "mp3",
      bitrate: "192k",
      outputName: "merged_episode",
    },
    fields: [
      {
        key: "targetFormat",
        label: "输出格式",
        type: "select",
        options: [
          { value: "mp3", label: "MP3" },
          { value: "wav", label: "WAV 无损" },
          { value: "flac", label: "FLAC" },
          { value: "m4a", label: "M4A" },
        ],
      },
      {
        key: "bitrate",
        label: "码率",
        type: "select",
        options: [
          { value: "128k", label: "128 kbps" },
          { value: "192k", label: "192 kbps" },
          { value: "320k", label: "320 kbps" },
        ],
      },
      {
        key: "outputName",
        label: "输出文件名",
        type: "text",
        placeholder: "merged_audio",
      },
    ],
    summarizeInline: (p) =>
      `${String(p.targetFormat || "mp3").toUpperCase()} ${String(p.bitrate || "192k")} · 多路按序`,
    summarizeKv: (p) => [
      {
        label: "格式",
        value: `${String(p.targetFormat || "mp3").toUpperCase()} · ${String(p.bitrate || "192k")}`,
      },
      { label: "模式", value: "多路按序汇入" },
    ],
  },
  {
    kind: "audio_transcode",
    title: "音频互转",
    shortDesc: "MP3 / WAV / FLAC / AAC 转码",
    category: "audio",
    iconName: "arrow-left-right",
    inputType: "audio",
    outputType: "audio",
    defaultParams: {
      targetFormat: "mp3",
      bitrate: "320k",
    },
    fields: [
      {
        key: "targetFormat",
        label: "目标格式",
        type: "select",
        options: [
          { value: "mp3", label: "MP3" },
          { value: "wav", label: "WAV 无损" },
          { value: "flac", label: "FLAC 无损" },
          { value: "aac", label: "AAC" },
          { value: "ogg", label: "OGG" },
        ],
      },
      {
        key: "bitrate",
        label: "码率",
        type: "select",
        options: [
          { value: "128k", label: "128 kbps" },
          { value: "192k", label: "192 kbps" },
          { value: "320k", label: "320 kbps" },
        ],
      },
    ],
    summarizeInline: (p) =>
      `转为 ${String(p.targetFormat || "mp3").toUpperCase()} · ${String(p.bitrate || "320k")}`,
    summarizeKv: (p) => [
      { label: "格式", value: String(p.targetFormat || "mp3").toUpperCase() },
      { label: "码率", value: String(p.bitrate || "320k") },
    ],
  },
  {
    kind: "audio_enhance",
    title: "响度与压缩",
    shortDesc: "EBU R128 响度标准化与压缩",
    category: "audio",
    iconName: "volume",
    inputType: "audio",
    outputType: "audio",
    defaultParams: {
      normalize: true,
      targetLufs: "-16",
      bitrate: "192k",
    },
    fields: [
      {
        key: "normalize",
        label: "启用 EBU R128 标准化",
        type: "toggle",
      },
      {
        key: "targetLufs",
        label: "目标响度",
        type: "select",
        options: [
          { value: "-14", label: "-14 LUFS (音乐)" },
          { value: "-16", label: "-16 LUFS (播客)" },
          { value: "-23", label: "-23 LUFS (广电)" },
        ],
      },
      {
        key: "bitrate",
        label: "输出码率",
        type: "select",
        options: [
          { value: "128k", label: "128 kbps (轻巧)" },
          { value: "192k", label: "192 kbps (推荐)" },
          { value: "320k", label: "320 kbps (高音质)" },
        ],
      },
    ],
    summarizeInline: (p) =>
      p.normalize
        ? `${String(p.targetLufs || "-16")} LUFS · ${String(p.bitrate || "192k")}`
        : `仅压缩 · ${String(p.bitrate || "192k")}`,
    summarizeKv: (p) => [
      {
        label: "响度",
        value: p.normalize ? `${String(p.targetLufs || "-16")} LUFS` : "关闭",
      },
      { label: "码率", value: String(p.bitrate || "192k") },
    ],
  },

  // Document Tools
  {
    kind: "office_to_pdf",
    title: "Word / PPT 转 PDF",
    shortDesc: "双引擎高保真转为 PDF 文档",
    category: "doc",
    iconName: "file-type",
    inputType: "office",
    outputType: "pdf",
    defaultParams: {
      engine: "auto",
    },
    fields: [
      {
        key: "engine",
        label: "转换引擎",
        type: "select",
        options: [
          { value: "auto", label: "智能双引擎 (WPS / Office 优先)" },
          { value: "libreoffice", label: "LibreOffice 无头模式" },
        ],
      },
    ],
    summarizeInline: (p) =>
      p.engine === "libreoffice" ? "LibreOffice 引擎" : "智能双引擎高保真",
    summarizeKv: (p) => [
      { label: "引擎", value: p.engine === "libreoffice" ? "LibreOffice" : "双引擎自动" },
      { label: "输出", value: "PDF" },
    ],
  },
  {
    kind: "pdf_merge",
    title: "PDF 合并",
    shortDesc: "多路上游 PDF 按序合并为单文档",
    category: "doc",
    iconName: "layers",
    inputType: "pdf",
    outputType: "pdf",
    multiInput: true,
    defaultParams: {
      outputName: "merged_document",
      normalizeA4: false,
    },
    fields: [
      {
        key: "outputName",
        label: "合并文件名",
        type: "text",
        placeholder: "merged_document",
      },
      {
        key: "normalizeA4",
        label: "统一缩放至 A4 页面",
        type: "toggle",
      },
    ],
    summarizeInline: (p) =>
      `${String(p.outputName || "merged_document")}.pdf${p.normalizeA4 ? " · 统一A4" : ""}`,
    summarizeKv: (p) => [
      { label: "文件", value: `${String(p.outputName || "merged_document")}.pdf` },
      { label: "模式", value: "多路汇入" },
    ],
  },
  {
    kind: "pdf_organize",
    title: "PDF 拆分与旋转",
    shortDesc: "提取页码范围、删页或旋转方向",
    category: "doc",
    iconName: "split",
    inputType: "pdf",
    outputType: "pdf",
    defaultParams: {
      mode: "ranges",
      ranges: "1-5",
      rotateAngle: "90",
    },
    fields: [
      {
        key: "mode",
        label: "操作方式",
        type: "select",
        options: [
          { value: "ranges", label: "按范围提取页面" },
          { value: "delete", label: "删除指定页面" },
          { value: "rotate", label: "旋转页面" },
          { value: "every_page", label: "逐页拆分" },
        ],
      },
      {
        key: "ranges",
        label: "页码范围",
        type: "text",
        placeholder: "例如：1-3, 5（旋转模式留空代表全部页）",
      },
      {
        key: "rotateAngle",
        label: "旋转角度",
        type: "select",
        options: [
          { value: "90", label: "顺时针 90°" },
          { value: "180", label: "旋转 180°" },
          { value: "270", label: "逆时针 90° (270°)" },
        ],
      },
    ],
    summarizeInline: (p) => {
      const mode = String(p.mode || "ranges");
      if (mode === "every_page") return "逐页拆分 · 全部页面";
      if (mode === "rotate") {
        const rangeLabel = String(p.ranges || "").trim() || "全部页面";
        return `旋转 ${String(p.rotateAngle || "90")}° · ${rangeLabel}`;
      }
      const mMap: Record<string, string> = {
        ranges: "提取页码",
        delete: "删除页码",
      };
      return `${mMap[mode] || "提取"} · ${String(p.ranges || "全部")}`;
    },
    summarizeKv: (p) => {
      const mMap: Record<string, string> = {
        ranges: "范围提取",
        delete: "删除页码",
        rotate: "旋转页面",
        every_page: "逐页拆分",
      };
      return [
        { label: "操作", value: mMap[String(p.mode || "ranges")] || "范围提取" },
        { label: "页码", value: String(p.ranges || "全部") },
      ];
    },
  },
  {
    kind: "pdf_compress",
    title: "PDF 压缩",
    shortDesc: "优化内嵌图像与文档体积",
    category: "doc",
    iconName: "minimize",
    inputType: "pdf",
    outputType: "pdf",
    defaultParams: {
      level: "medium",
    },
    fields: [
      {
        key: "level",
        label: "压缩等级",
        type: "select",
        options: [
          { value: "low", label: "轻度 (清晰优先)" },
          { value: "medium", label: "均衡 (推荐)" },
          { value: "high", label: "强力 (最小体积)" },
        ],
      },
    ],
    summarizeInline: (p) => {
      const lMap: Record<string, string> = {
        low: "轻度压缩 · 清晰优先",
        medium: "均衡压缩",
        high: "强力压缩 · 体积最小",
      };
      return lMap[String(p.level || "medium")] || "均衡压缩";
    },
    summarizeKv: (p) => {
      const lMap: Record<string, string> = {
        low: "轻度",
        medium: "均衡",
        high: "强力",
      };
      return [
        { label: "等级", value: lMap[String(p.level || "medium")] || "均衡" },
        { label: "输出", value: "PDF" },
      ];
    },
  },
  {
    kind: "pdf_export",
    title: "PDF 转换导出",
    shortDesc: "导出为 Word / PPT 或高清长图",
    category: "doc",
    iconName: "file-output",
    inputType: "pdf",
    outputType: "office",
    defaultParams: {
      targetFormat: "docx",
      dpi: "200",
    },
    fields: [
      {
        key: "targetFormat",
        label: "目标格式",
        type: "select",
        options: [
          { value: "docx", label: "Word (.docx)" },
          { value: "pptx", label: "PPT (.pptx)" },
          { value: "png", label: "长图 (.png)" },
          { value: "jpg", label: "长图 (.jpg)" },
        ],
      },
      {
        key: "dpi",
        label: "清晰度 (DPI)",
        type: "select",
        options: [
          { value: "150", label: "150 DPI" },
          { value: "200", label: "200 DPI" },
          { value: "300", label: "300 DPI" },
        ],
      },
    ],
    summarizeInline: (p) =>
      `导出 ${String(p.targetFormat || "docx").toUpperCase()} · ${String(p.dpi || "200")} DPI`,
    summarizeKv: (p) => [
      { label: "格式", value: String(p.targetFormat || "docx").toUpperCase() },
      { label: "DPI", value: String(p.dpi || "200") },
    ],
  },
  {
    kind: "pdf_watermark",
    title: "PDF 添加水印",
    shortDesc: "中文文字斜向平铺或 Logo 图片水印",
    category: "doc",
    iconName: "stamp",
    inputType: "pdf",
    outputType: "pdf",
    defaultParams: {
      mode: "text",
      text: "机密文档 · 仅供内部使用",
      position: "tile",
      opacity: "0.22",
      fontSize: "28",
      angle: "-35",
      pagesScope: "all",
    },
    fields: [
      {
        key: "mode",
        label: "水印类型",
        type: "select",
        options: [
          { value: "text", label: "文字水印" },
          { value: "image", label: "Logo 图片水印" },
        ],
      },
      {
        key: "text",
        label: "水印文字",
        type: "text",
        placeholder: "机密文档 · 仅供内部使用",
      },
      {
        key: "watermarkLogo",
        label: "水印 Logo 图片（图片模式）",
        type: "logo_file",
      },
      {
        key: "position",
        label: "排布位置",
        type: "select",
        options: [
          { value: "tile", label: "满页斜向平铺" },
          { value: "center", label: "正中央" },
          { value: "bottom_right", label: "右下角" },
          { value: "bottom_left", label: "左下角" },
          { value: "top_right", label: "右上角" },
          { value: "top_left", label: "左上角" },
        ],
      },
      {
        key: "pagesScope",
        label: "应用页面",
        type: "select",
        options: [
          { value: "all", label: "全部页面" },
          { value: "first", label: "仅首页" },
        ],
      },
      {
        key: "opacity",
        label: "透明度 (0.05-1)",
        type: "number",
      },
      {
        key: "fontSize",
        label: "字号",
        type: "number",
      },
      {
        key: "angle",
        label: "旋转角度",
        type: "number",
      },
    ],
    summarizeInline: (p) =>
      p.mode === "image"
        ? `Logo 水印 · ${p.position === "tile" ? "平铺" : "定位"}`
        : `${String(p.text || "文字水印").slice(0, 14)} · ${p.position === "tile" ? "平铺" : "定位"}`,
    summarizeKv: (p) => [
      { label: "类型", value: p.mode === "image" ? "Logo" : "文字" },
      { label: "排布", value: String(p.position || "tile") },
    ],
  },
  {
    kind: "pdf_security",
    title: "PDF 加密与解密",
    shortDesc: "AES-256 密码权限保护或输入密码解密",
    category: "doc",
    iconName: "lock",
    inputType: "pdf",
    outputType: "pdf",
    defaultParams: {
      mode: "encrypt",
      password: "",
      ownerPassword: "",
      allowPrint: true,
      allowCopy: false,
    },
    fields: [
      {
        key: "mode",
        label: "安全模式",
        type: "select",
        options: [
          { value: "encrypt", label: "AES-256 加密保护" },
          { value: "decrypt", label: "输入已知密码解密" },
        ],
      },
      {
        key: "password",
        label: "打开 / 解密密码",
        type: "password",
        placeholder: "输入 PDF 密码",
      },
      {
        key: "ownerPassword",
        label: "权限密码（可选）",
        type: "password",
        placeholder: "加密模式留空则同上",
      },
      {
        key: "allowPrint",
        label: "允许打印（加密模式）",
        type: "toggle",
      },
      {
        key: "allowCopy",
        label: "允许复制文字（加密模式）",
        type: "toggle",
      },
    ],
    summarizeInline: (p) =>
      p.mode === "decrypt"
        ? "已知密码移除保护"
        : `AES-256 加密${p.allowCopy ? "" : " · 禁复制"}`,
    summarizeKv: (p) => [
      { label: "模式", value: p.mode === "decrypt" ? "解密" : "AES-256 加密" },
    ],
  },
  {
    kind: "ocr_extract",
    title: "离线 OCR 识字",
    shortDesc: "扫描件/PDF/截图离线提字，输出双层 PDF、Word 或纯文本",
    category: "doc",
    iconName: "scan-text",
    inputType: "any",
    outputType: "pdf",
    defaultParams: {
      outputFormat: "searchable_pdf",
      pdfMode: "auto",
      pageRanges: "",
      dpi: "200",
      mergeOutput: false,
      outputName: "ocr_result",
    },
    fields: [
      {
        key: "outputFormat",
        label: "导出格式",
        type: "select",
        options: [
          { value: "searchable_pdf", label: "双层可搜索 PDF (.pdf)" },
          { value: "txt", label: "纯文本 (.txt)" },
          { value: "docx", label: "可编辑 Word (.docx)" },
        ],
      },
      {
        key: "pdfMode",
        label: "PDF 识别策略",
        type: "select",
        options: [
          { value: "auto", label: "智能识别（跳过纯文字页，自动补识混合页）" },
          { value: "force", label: "强制全部页面重识别" },
        ],
      },
      {
        key: "pageRanges",
        label: "页码范围（可选）",
        type: "text",
        placeholder: "留空识别全部页，如 1-3, 5",
      },
      {
        key: "dpi",
        label: "渲染清晰度",
        type: "select",
        options: [
          { value: "150", label: "150 DPI（较快）" },
          { value: "200", label: "200 DPI（推荐）" },
          { value: "260", label: "260 DPI（小字清晰）" },
        ],
      },
      {
        key: "mergeOutput",
        label: "多文件合并输出",
        type: "toggle",
      },
      {
        key: "outputName",
        label: "合并输出文件名",
        type: "text",
        placeholder: "ocr_result",
      },
    ],
    summarizeInline: (p) => {
      const fMap: Record<string, string> = {
        searchable_pdf: "双层可搜索 PDF",
        txt: "纯文本 TXT",
        docx: "Word 文档",
      };
      const rangeStr = String(p.pageRanges || "").trim();
      const base = `OCR → ${fMap[String(p.outputFormat || "searchable_pdf")] || "双层 PDF"}`;
      return rangeStr ? `${base} · 第 ${rangeStr} 页` : base;
    },
    summarizeKv: (p) => [
      {
        label: "格式",
        value:
          p.outputFormat === "txt"
            ? "TXT"
            : p.outputFormat === "docx"
              ? "DOCX"
              : "双层 PDF",
      },
      {
        label: "策略",
        value: p.pdfMode === "force" ? "强制全页" : "智能识别",
      },
    ],
  },
  {
    kind: "doc_scan",
    title: "扫描件处理",
    shortDesc: "拍照去阴影增强（保留红章）或电子件仿真扫描",
    category: "doc",
    iconName: "scan-line",
    inputType: "any",
    outputType: "pdf",
    defaultParams: {
      mode: "enhance",
      colorMode: "color",
      strength: "65",
      outputFormat: "pdf",
      dpi: "200",
      autoDeskew: true,
      sharpen: true,
      tiltDeg: "0.7",
      paperTexture: true,
      inkGrain: true,
      mergePdf: true,
      pageSize: "a4",
      outputName: "scanned_document",
    },
    fields: [
      {
        key: "mode",
        label: "扫描模式",
        type: "select",
        options: [
          { value: "enhance", label: "拍照扫描增强（去阴影清底）" },
          { value: "simulate", label: "电子件仿真扫描（纸质质感）" },
        ],
      },
      {
        key: "colorMode",
        label: "色彩风格",
        type: "select",
        options: [
          { value: "color", label: "彩色（保留红章 / 彩扫）" },
          { value: "gray", label: "灰度扫描" },
          { value: "bw", label: "黑白高对比" },
        ],
      },
      {
        key: "strength",
        label: "处理强度 (0-100)",
        type: "number",
        min: 0,
        max: 100,
        step: 5,
      },
      {
        key: "outputFormat",
        label: "输出格式",
        type: "select",
        options: [
          { value: "pdf", label: "扫描件 PDF (.pdf)" },
          { value: "jpg", label: "扫描图片 (.jpg)" },
          { value: "png", label: "无损扫描图 (.png)" },
        ],
      },
      {
        key: "dpi",
        label: "PDF 渲染清晰度",
        type: "select",
        options: [
          { value: "150", label: "150 DPI（轻量）" },
          { value: "200", label: "200 DPI（推荐）" },
          { value: "300", label: "300 DPI（印刷级）" },
        ],
      },
      {
        key: "autoDeskew",
        label: "自动小角度纠偏",
        type: "toggle",
      },
      {
        key: "sharpen",
        label: "字迹锐化",
        type: "toggle",
      },
      {
        key: "tiltDeg",
        label: "仿真倾斜幅度 (0-2.5°)",
        type: "number",
        min: 0,
        max: 2.5,
        step: 0.1,
      },
      {
        key: "paperTexture",
        label: "纸张底纹与边影",
        type: "toggle",
      },
      {
        key: "inkGrain",
        label: "墨迹噪点",
        type: "toggle",
      },
      {
        key: "mergePdf",
        label: "多图合并为单份 PDF",
        type: "toggle",
      },
      {
        key: "outputName",
        label: "合并输出文件名",
        type: "text",
        placeholder: "scanned_document",
      },
    ],
    summarizeInline: (p) => {
      const mLabel = p.mode === "simulate" ? "仿真扫描" : "扫描增强";
      const cMap: Record<string, string> = {
        color: "彩色",
        gray: "灰度",
        bw: "黑白",
      };
      const fmt = String(p.outputFormat || "pdf").toUpperCase();
      return `${mLabel} · ${cMap[String(p.colorMode || "color")] || "彩色"} → ${fmt}`;
    },
    summarizeKv: (p) => [
      {
        label: "模式",
        value: p.mode === "simulate" ? "仿真扫描" : "扫描增强",
      },
      {
        label: "输出",
        value: String(p.outputFormat || "pdf").toUpperCase(),
      },
    ],
  },

  // Video Tools (4 core nodes)
  {
    kind: "video_compress",
    title: "视频压缩瘦身",
    shortDesc: "画质预设与 1080p/720p 缩放缩小体积",
    category: "video",
    iconName: "clapperboard",
    inputType: "video",
    outputType: "video",
    defaultParams: {
      preset: "balanced",
      resolution: "720p",
    },
    fields: [
      {
        key: "preset",
        label: "画质预设",
        type: "select",
        options: [
          { value: "wechat", label: "微信/社交分享 (小体积)" },
          { value: "balanced", label: "均衡压缩 (CRF 26)" },
          { value: "light", label: "轻度压缩 (CRF 22)" },
          { value: "high", label: "高清保真 (CRF 19)" },
        ],
      },
      {
        key: "resolution",
        label: "目标分辨率",
        type: "select",
        options: [
          { value: "original", label: "保持原分辨率" },
          { value: "1080p", label: "限制至 1080p" },
          { value: "720p", label: "限制至 720p" },
          { value: "480p", label: "限制至 480p" },
        ],
      },
    ],
    summarizeInline: (p) =>
      `${String(p.preset || "balanced") === "wechat" ? "社交小体积" : String(p.preset || "balanced") === "high" ? "高清保真" : "均衡压缩"} · ${String(p.resolution || "720p")}`,
    summarizeKv: (p) => [
      { label: "预设", value: String(p.preset || "balanced") },
      { label: "分辨率", value: String(p.resolution || "720p") },
    ],
  },
  {
    kind: "video_trim",
    title: "视频精准裁剪",
    shortDesc: "音画同步时间轴裁剪，支持无损快剪",
    category: "video",
    iconName: "scissors",
    inputType: "video",
    outputType: "video",
    defaultParams: {
      startTime: "00:00:00",
      endTime: "00:00:10",
      lossless: false,
    },
    fields: [
      {
        key: "startTime",
        label: "起点 (HH:MM:SS)",
        type: "time",
        placeholder: "00:00:00",
      },
      {
        key: "endTime",
        label: "终点 (HH:MM:SS)",
        type: "time",
        placeholder: "00:00:10",
      },
      {
        key: "lossless",
        label: "无损极速剪辑 (关键帧 Copy)",
        type: "toggle",
      },
    ],
    summarizeInline: (p) =>
      `${String(p.startTime || "00:00:00")} – ${String(p.endTime || "结尾")}${p.lossless ? " · 无损" : ""}`,
    summarizeKv: (p) => [
      { label: "范围", value: `${String(p.startTime || "00:00:00")} - ${String(p.endTime || "结尾")}` },
      { label: "模式", value: p.lossless ? "无损 Copy" : "帧级精准" },
    ],
  },
  {
    kind: "video_convert",
    title: "视频格式互转",
    shortDesc: "MP4 / MOV / MKV / WebM 互转与静音",
    category: "video",
    iconName: "arrow-left-right",
    inputType: "video",
    outputType: "video",
    defaultParams: {
      targetFormat: "mp4",
      mute: false,
    },
    fields: [
      {
        key: "targetFormat",
        label: "目标格式",
        type: "select",
        options: [
          { value: "mp4", label: "MP4 (全平台 H.264)" },
          { value: "mov", label: "MOV (剪辑封装)" },
          { value: "mkv", label: "MKV" },
          { value: "webm", label: "WebM (网页 VP9)" },
        ],
      },
      {
        key: "mute",
        label: "去除音轨（静音导出）",
        type: "toggle",
      },
    ],
    summarizeInline: (p) =>
      `转为 ${String(p.targetFormat || "mp4").toUpperCase()}${p.mute ? " · 静音" : ""}`,
    summarizeKv: (p) => [
      { label: "格式", value: String(p.targetFormat || "mp4").toUpperCase() },
      { label: "音轨", value: p.mute ? "已静音" : "保留" },
    ],
  },
  {
    kind: "video_gif",
    title: "视频转高清 GIF",
    shortDesc: "双通道调色板截取高清循环动图",
    category: "video",
    iconName: "sparkles",
    inputType: "video",
    outputType: "image",
    defaultParams: {
      startTime: "00:00:00",
      endTime: "00:00:05",
      fps: "12",
      width: "480",
    },
    fields: [
      {
        key: "startTime",
        label: "起点 (HH:MM:SS)",
        type: "time",
        placeholder: "00:00:00",
      },
      {
        key: "endTime",
        label: "终点 (HH:MM:SS)",
        type: "time",
        placeholder: "00:00:05",
      },
      {
        key: "fps",
        label: "帧率 (FPS)",
        type: "select",
        options: [
          { value: "8", label: "8 fps (小体积)" },
          { value: "10", label: "10 fps" },
          { value: "12", label: "12 fps (推荐)" },
          { value: "15", label: "15 fps (流畅)" },
          { value: "20", label: "20 fps" },
        ],
      },
      {
        key: "width",
        label: "宽度 (px)",
        type: "select",
        options: [
          { value: "320", label: "320 px" },
          { value: "480", label: "480 px (推荐)" },
          { value: "640", label: "640 px" },
          { value: "800", label: "800 px" },
        ],
      },
    ],
    summarizeInline: (p) =>
      `GIF · ${String(p.fps || "12")}fps · ${String(p.width || "480")}px`,
    summarizeKv: (p) => [
      { label: "帧率", value: `${String(p.fps || "12")} fps` },
      { label: "宽度", value: `${String(p.width || "480")} px` },
    ],
  },

  // Image Tools (4 new + existing images_to_pdf)
  {
    kind: "image_compress",
    title: "图片压缩瘦身",
    shortDesc: "批量画质压缩并可选清除 EXIF 隐私",
    category: "image",
    iconName: "minimize",
    inputType: "image",
    outputType: "image",
    defaultParams: {
      preset: "balanced",
      quality: "80",
      stripExif: true,
    },
    fields: [
      {
        key: "preset",
        label: "压缩档位",
        type: "select",
        options: [
          { value: "light", label: "轻度压缩 (画质优先)" },
          { value: "balanced", label: "均衡压缩 (推荐)" },
          { value: "extreme", label: "极限瘦身" },
          { value: "custom", label: "自定义质量" },
        ],
      },
      {
        key: "quality",
        label: "自定义质量 (10-98)",
        type: "number",
      },
      {
        key: "stripExif",
        label: "清除 EXIF 隐私信息",
        type: "toggle",
      },
    ],
    summarizeInline: (p) =>
      `${p.preset === "extreme" ? "极限瘦身" : p.preset === "light" ? "轻度压缩" : "均衡压缩"}${p.stripExif !== false ? " · 去EXIF" : ""}`,
    summarizeKv: (p) => [
      { label: "档位", value: String(p.preset || "balanced") },
      { label: "EXIF", value: p.stripExif !== false ? "清除" : "保留" },
    ],
  },
  {
    kind: "image_convert",
    title: "图片格式互转",
    shortDesc: "JPG / PNG / WebP / BMP / ICO 互转",
    category: "image",
    iconName: "arrow-left-right",
    inputType: "image",
    outputType: "image",
    defaultParams: {
      targetFormat: "webp",
      quality: "90",
    },
    fields: [
      {
        key: "targetFormat",
        label: "目标格式",
        type: "select",
        options: [
          { value: "webp", label: "WebP" },
          { value: "jpg", label: "JPG" },
          { value: "png", label: "PNG" },
          { value: "ico", label: "ICO 多尺寸图标" },
          { value: "bmp", label: "BMP" },
        ],
      },
      {
        key: "quality",
        label: "输出质量 (10-100)",
        type: "number",
      },
    ],
    summarizeInline: (p) =>
      `转为 ${String(p.targetFormat || "webp").toUpperCase()}`,
    summarizeKv: (p) => [
      { label: "格式", value: String(p.targetFormat || "webp").toUpperCase() },
    ],
  },
  {
    kind: "image_resize",
    title: "图片缩放与旋转",
    shortDesc: "按比例或像素批量缩放并旋转角度",
    category: "image",
    iconName: "maximize",
    inputType: "image",
    outputType: "image",
    defaultParams: {
      mode: "percent",
      percent: "80",
      width: "",
      height: "",
      keepAspect: true,
      rotateAngle: "0",
    },
    fields: [
      {
        key: "mode",
        label: "缩放方式",
        type: "select",
        options: [
          { value: "percent", label: "按比例百分比" },
          { value: "exact", label: "指定像素宽高" },
        ],
      },
      {
        key: "percent",
        label: "缩放比例 (%)",
        type: "number",
      },
      {
        key: "width",
        label: "目标宽度 (px)",
        type: "number",
        placeholder: "留空自动",
      },
      {
        key: "height",
        label: "目标高度 (px)",
        type: "number",
        placeholder: "留空自动",
      },
      {
        key: "keepAspect",
        label: "保持宽高比",
        type: "toggle",
      },
      {
        key: "rotateAngle",
        label: "旋转角度",
        type: "select",
        options: [
          { value: "0", label: "不旋转 (0°)" },
          { value: "90", label: "顺时针 90°" },
          { value: "180", label: "旋转 180°" },
          { value: "270", label: "逆时针 90°" },
        ],
      },
    ],
    summarizeInline: (p) => {
      const rot = Number(p.rotateAngle || 0);
      const sz =
        p.mode === "exact"
          ? `${String(p.width || "自动")}×${String(p.height || "自动")}`
          : `${String(p.percent || "80")}%`;
      return rot ? `${sz} · 旋转 ${rot}°` : `缩放 ${sz}`;
    },
    summarizeKv: (p) => [
      { label: "方式", value: p.mode === "exact" ? "指定像素" : "按比例" },
    ],
  },
  {
    kind: "image_crop",
    title: "图片裁剪",
    shortDesc: "按常用比例居中裁切或自定义百分比区域",
    category: "image",
    iconName: "crop",
    inputType: "image",
    outputType: "image",
    defaultParams: {
      aspectPreset: "1:1",
      x: "10",
      y: "10",
      width: "80",
      height: "80",
      quality: "92",
    },
    fields: [
      {
        key: "aspectPreset",
        label: "裁切比例 / 模式",
        type: "select",
        options: [
          { value: "1:1", label: "1:1 正方形（居中裁切）" },
          { value: "16:9", label: "16:9 宽屏封面（居中裁切）" },
          { value: "9:16", label: "9:16 竖屏封面（居中裁切）" },
          { value: "4:3", label: "4:3 传统画面（居中裁切）" },
          { value: "3:4", label: "3:4 竖版海报（居中裁切）" },
          { value: "custom", label: "自定义百分比区域" },
        ],
      },
      {
        key: "x",
        label: "左起点 (%)",
        type: "number",
        min: 0,
        max: 99,
        step: 1,
      },
      {
        key: "y",
        label: "上起点 (%)",
        type: "number",
        min: 0,
        max: 99,
        step: 1,
      },
      {
        key: "width",
        label: "裁切宽度 (%)",
        type: "number",
        min: 1,
        max: 100,
        step: 1,
      },
      {
        key: "height",
        label: "裁切高度 (%)",
        type: "number",
        min: 1,
        max: 100,
        step: 1,
      },
      {
        key: "quality",
        label: "输出质量 (10-100)",
        type: "number",
        min: 10,
        max: 100,
        step: 1,
      },
    ],
    summarizeInline: (p) => {
      const preset = String(p.aspectPreset || "1:1");
      if (preset === "custom") {
        return `自定义区域 · ${String(p.width || "80")}%×${String(p.height || "80")}%`;
      }
      return `居中裁切 · ${preset}`;
    },
    summarizeKv: (p) => [
      {
        label: "裁切",
        value:
          String(p.aspectPreset || "1:1") === "custom"
            ? `${String(p.width || "80")}%×${String(p.height || "80")}%`
            : `居中 ${String(p.aspectPreset || "1:1")}`,
      },
    ],
  },
  {
    kind: "image_watermark",
    title: "图片加水印",
    shortDesc: "中文文字斜向平铺或透明 Logo 水印",
    category: "image",
    iconName: "stamp",
    inputType: "image",
    outputType: "image",
    defaultParams: {
      mode: "text",
      text: "OmniToolbox · 仅供内部使用",
      position: "tile",
      opacity: "0.28",
      fontSize: "32",
      angle: "-30",
    },
    fields: [
      {
        key: "mode",
        label: "水印类型",
        type: "select",
        options: [
          { value: "text", label: "文字水印" },
          { value: "image", label: "Logo 图片水印" },
        ],
      },
      {
        key: "text",
        label: "水印文字",
        type: "text",
        placeholder: "输入中文或英文水印",
      },
      {
        key: "watermarkLogo",
        label: "水印 Logo 图片（图片模式）",
        type: "logo_file",
      },
      {
        key: "position",
        label: "水印位置",
        type: "select",
        options: [
          { value: "tile", label: "满屏斜向平铺" },
          { value: "center", label: "正中央" },
          { value: "bottom_right", label: "右下角" },
          { value: "bottom_left", label: "左下角" },
          { value: "top_right", label: "右上角" },
          { value: "top_left", label: "左上角" },
        ],
      },
      {
        key: "opacity",
        label: "透明度 (0.05-1)",
        type: "number",
      },
      {
        key: "fontSize",
        label: "字号",
        type: "number",
      },
      {
        key: "angle",
        label: "角度",
        type: "number",
      },
    ],
    summarizeInline: (p) =>
      p.mode === "image"
        ? `Logo 水印 · ${p.position === "tile" ? "平铺" : "定位"}`
        : `${String(p.text || "文字水印").slice(0, 14)} · ${p.position === "tile" ? "平铺" : "定位"}`,
    summarizeKv: (p) => [
      { label: "类型", value: p.mode === "image" ? "Logo" : "文字" },
      { label: "位置", value: String(p.position || "tile") },
    ],
  },

  // Existing Image -> PDF node (ID preserved)
  {
    kind: "images_to_pdf",
    title: "图片合成 PDF",
    shortDesc: "多张图片按顺序合成 PDF 文档",
    category: "image",
    iconName: "image",
    inputType: "image",
    outputType: "pdf",
    multiInput: true,
    defaultParams: {
      outputName: "images_combined",
      pageSize: "a4",
    },
    fields: [
      {
        key: "pageSize",
        label: "页面排版",
        type: "select",
        options: [
          { value: "a4", label: "标准 A4 统一页面 (推荐)" },
          { value: "a4_auto", label: "A4 自动适配横竖屏" },
          { value: "fit_width", label: "统一页宽铺满 (适合长图)" },
          { value: "original", label: "保留原图像素尺寸" },
        ],
      },
      {
        key: "outputName",
        label: "合成文件名",
        type: "text",
        placeholder: "images_combined",
      },
    ],
    summarizeInline: (p) => {
      const szMap: Record<string, string> = {
        a4: "标准A4",
        a4_auto: "A4自适应",
        fit_width: "统一页宽",
        original: "原图尺寸",
      };
      return `${String(p.outputName || "images_combined")}.pdf · ${szMap[String(p.pageSize || "a4")] || "标准A4"}`;
    },
    summarizeKv: (p) => [
      { label: "文件", value: `${String(p.outputName || "images_combined")}.pdf` },
      { label: "排版", value: String(p.pageSize || "a4").toUpperCase() },
    ],
  },
];

export const NODE_DEF_MAP: Record<string, NodeDefinition> = Object.fromEntries(
  NODE_DEFINITIONS.map((d) => [d.kind, d]),
);

const BUILTIN_NODE_KINDS = new Set(NODE_DEFINITIONS.map((d) => d.kind));
let dynamicPluginNodeDefs: NodeDefinition[] = [];

/** Dynamically register/replace active plugin workflow nodes without mutating built-in definitions. */
export function syncPluginWorkflowNodes(
  descriptors: Array<{
    kind: string;
    plugin_id: string;
    plugin_name: string;
    plugin_version: string;
    title: string;
    short_desc: string;
    icon_name?: string;
    input_type: "any" | "video" | "audio" | "pdf" | "office" | "image";
    output_type: "any" | "video" | "audio" | "pdf" | "office" | "image";
    multi_input?: boolean;
    default_params?: Record<string, unknown>;
    fields?: NodeDefinition["fields"];
  }>,
): void {
  // Remove previously registered plugin kinds from NODE_DEF_MAP
  for (const key of Object.keys(NODE_DEF_MAP)) {
    if (!BUILTIN_NODE_KINDS.has(key)) {
      delete NODE_DEF_MAP[key];
    }
  }
  const nextDefs: NodeDefinition[] = [];
  for (const d of descriptors) {
    if (!d.kind || BUILTIN_NODE_KINDS.has(d.kind)) continue;
    const def: NodeDefinition = {
      kind: d.kind,
      title: d.title,
      shortDesc: d.short_desc,
      category: "plugin",
      iconName: "plug",
      inputType: d.input_type || "any",
      outputType: d.output_type || "any",
      multiInput: Boolean(d.multi_input),
      pluginMeta: {
        pluginId: d.plugin_id,
        pluginName: d.plugin_name,
        pluginVersion: d.plugin_version,
      },
      defaultParams: { ...(d.default_params || {}) },
      fields: Array.isArray(d.fields) ? d.fields : [],
      summarizeInline: () => `${d.plugin_name} v${d.plugin_version}`,
      summarizeKv: () => [
        { label: "插件", value: d.plugin_name },
        { label: "版本", value: `v${d.plugin_version}` },
      ],
    };
    NODE_DEF_MAP[def.kind] = def;
    nextDefs.push(def);
  }
  dynamicPluginNodeDefs = nextDefs;
}

export function getAllNodeDefinitions(): NodeDefinition[] {
  return [...NODE_DEFINITIONS, ...dynamicPluginNodeDefs];
}

/** Return downstream nodes compatible with `outType`, prioritized for quick one-click chaining. */
export function getCompatibleNextNodes(
  outType: PortMediaType | null,
): NodeDefinition[] {
  if (!outType) return [];
  const candidates = getAllNodeDefinitions().filter(
    (def) => def.inputType !== null && isPortCompatible(outType, def.inputType),
  );
  const score = (def: NodeDefinition): number => {
    if (def.kind === "file_output") return 0;
    if (def.inputType === outType) return 1;
    if (def.inputType === "any" && def.category !== "plugin") return 2;
    return 3;
  };
  return candidates.sort((a, b) => score(a) - score(b));
}

export function createWorkflowNode(
  kind: string,
  position: { x: number; y: number },
  override?: Partial<{
    id: string;
    label: string;
    params: Record<string, unknown>;
    disabled?: boolean;
    notes?: string;
  }>,
): WorkflowNode {
  const def = NODE_DEF_MAP[kind];
  const id =
    override?.id || `node_${kind}_${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    type: "atelier",
    position,
    data: {
      kind,
      label: override?.label || def?.title || kind,
      params: { ...(def?.defaultParams || {}), ...(override?.params || {}) },
      disabled: override?.disabled ?? false,
      notes: override?.notes ?? "",
    },
  };
}

/** Built-in workflows laid out vertically (TB) via the graph auto-layout engine (no hardcoded coords). */
function buildTemplate(
  id: string,
  name: string,
  description: string,
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  options?: {
    starter?: boolean;
    groups?: WorkflowStageGroup[];
  },
): SavedWorkflow {
  return {
    id,
    name,
    description,
    layoutDirection: "TB",
    updatedAt: Date.now(),
    builtIn: true,
    ...(options?.starter ? { starter: true } : {}),
    nodes: computeAutoLayout(nodes, edges, "TB"),
    edges,
    ...(options?.groups && options.groups.length > 0 ? { groups: options.groups } : {}),
  };
}

export const BUILTIN_WORKFLOWS: SavedWorkflow[] = [
  buildTemplate(
    "tpl_starter_image_compress",
    "快速入门：图片一键瘦身",
    "最简 3 节点模板：导入图片、均衡压缩去 EXIF 后直接导出预览",
    [
      createWorkflowNode("file_input", { x: 0, y: 0 }, {
        id: "st_img_in",
        label: "图片素材导入",
        params: { mediaType: "image", sampleFiles: "" },
      }),
      createWorkflowNode("image_compress", { x: 0, y: 0 }, {
        id: "st_img_comp",
        label: "图片压缩瘦身",
        params: { preset: "balanced", quality: "80", stripExif: true },
      }),
      createWorkflowNode("file_output", { x: 0, y: 0 }, {
        id: "st_img_out",
        label: "导出瘦身成品",
        params: { outputName: "优化图片", autoPreview: true },
      }),
    ],
    [
      { id: "ste1", source: "st_img_in", target: "st_img_comp" },
      { id: "ste2", source: "st_img_comp", target: "st_img_out" },
    ],
    { starter: true },
  ),
  buildTemplate(
    "tpl_starter_office_pdf",
    "快速入门：文档一键转 PDF",
    "最简 3 节点模板：批量导入 Word / PPT，双引擎高保真转为 PDF 导出",
    [
      createWorkflowNode("file_input", { x: 0, y: 0 }, {
        id: "st_doc_in",
        label: "文档素材导入",
        params: { mediaType: "office", sampleFiles: "" },
      }),
      createWorkflowNode("office_to_pdf", { x: 0, y: 0 }, {
        id: "st_doc_pdf",
        label: "Word / PPT 转 PDF",
        params: { engine: "auto" },
      }),
      createWorkflowNode("file_output", { x: 0, y: 0 }, {
        id: "st_doc_out",
        label: "导出 PDF",
        params: { outputName: "交付文档", autoPreview: true },
      }),
    ],
    [
      { id: "sde1", source: "st_doc_in", target: "st_doc_pdf" },
      { id: "sde2", source: "st_doc_pdf", target: "st_doc_out" },
    ],
    { starter: true },
  ),
  buildTemplate(
    "tpl_av_trim_concat",
    "视频音频裁剪后拼接",
    "提取视频音轨并与片头音频各自裁去多余片段，汇合拼接并统一响度后导出成品",
    [
      createWorkflowNode("file_input", { x: 0, y: 0 }, {
        id: "n_vid_in",
        label: "视频素材导入",
        params: { mediaType: "video", sampleFiles: "" },
      }),
      createWorkflowNode("audio_extract", { x: 0, y: 0 }, {
        id: "n_extract",
        label: "视频提音",
        params: { targetFormat: "wav", sampleRate: "48000" },
      }),
      createWorkflowNode("audio_trim", { x: 0, y: 0 }, {
        id: "n_trim_1",
        label: "裁剪主讲段落",
        params: { startTime: "00:00:00", endTime: "00:00:30", targetFormat: "wav" },
      }),
      createWorkflowNode("file_input", { x: 0, y: 0 }, {
        id: "n_aud_in",
        label: "片头音频导入",
        params: { mediaType: "audio", sampleFiles: "" },
      }),
      createWorkflowNode("audio_trim", { x: 0, y: 0 }, {
        id: "n_trim_2",
        label: "裁剪片头",
        params: { startTime: "00:00:00", endTime: "00:00:10", targetFormat: "wav" },
      }),
      createWorkflowNode("audio_concat", { x: 0, y: 0 }, {
        id: "n_concat",
        label: "多段按序拼接",
        params: { targetFormat: "mp3", bitrate: "192k", outputName: "播客成片_完整版" },
      }),
      createWorkflowNode("audio_enhance", { x: 0, y: 0 }, {
        id: "n_enhance",
        label: "响度标准化",
        params: { normalize: true, targetLufs: "-16", bitrate: "192k" },
      }),
      createWorkflowNode("file_output", { x: 0, y: 0 }, {
        id: "n_out",
        label: "导出成片",
        params: { outputName: "播客成片_v1", autoPreview: true },
      }),
    ],
    [
      { id: "e1", source: "n_vid_in", target: "n_extract" },
      { id: "e2", source: "n_extract", target: "n_trim_1" },
      { id: "e3", source: "n_aud_in", target: "n_trim_2" },
      { id: "e4", source: "n_trim_2", target: "n_concat" },
      { id: "e5", source: "n_trim_1", target: "n_concat" },
      { id: "e6", source: "n_concat", target: "n_enhance" },
      { id: "e7", source: "n_enhance", target: "n_out" },
    ],
    {
      groups: [
        {
          id: "grp_av_prep",
          title: "素材提音与精裁",
          color: "amber",
          nodeIds: ["n_vid_in", "n_extract", "n_trim_1", "n_aud_in", "n_trim_2"],
        },
        {
          id: "grp_av_deliver",
          title: "拼接母带与交付",
          color: "sage",
          nodeIds: ["n_concat", "n_enhance", "n_out"],
        },
      ],
    },
  ),
  buildTemplate(
    "tpl_doc_archive_pdf",
    "多文档转 PDF 合并压缩",
    "将 Word / PPT 转为 PDF，并与资质图片合成的 PDF 汇合合并、压缩归档",
    [
      createWorkflowNode("file_input", { x: 0, y: 0 }, {
        id: "d_office_in",
        label: "汇报材料导入",
        params: { mediaType: "office", sampleFiles: "" },
      }),
      createWorkflowNode("office_to_pdf", { x: 0, y: 0 }, {
        id: "d_to_pdf",
        label: "转为 PDF",
        params: { engine: "auto" },
      }),
      createWorkflowNode("file_input", { x: 0, y: 0 }, {
        id: "d_img_in",
        label: "资质图片导入",
        params: { mediaType: "image", sampleFiles: "" },
      }),
      createWorkflowNode("images_to_pdf", { x: 0, y: 0 }, {
        id: "d_img_pdf",
        label: "图片合成 PDF",
        params: { outputName: "附件资质" },
      }),
      createWorkflowNode("pdf_merge", { x: 0, y: 0 }, {
        id: "d_merge",
        label: "汇总合并 PDF",
        params: { outputName: "完整交付合集" },
      }),
      createWorkflowNode("pdf_compress", { x: 0, y: 0 }, {
        id: "d_compress",
        label: "均衡压缩",
        params: { level: "medium" },
      }),
      createWorkflowNode("file_output", { x: 0, y: 0 }, {
        id: "d_out",
        label: "归档导出",
        params: { outputName: "交付合集_最终版", autoPreview: true },
      }),
    ],
    [
      { id: "de1", source: "d_office_in", target: "d_to_pdf" },
      { id: "de2", source: "d_img_in", target: "d_img_pdf" },
      { id: "de3", source: "d_to_pdf", target: "d_merge" },
      { id: "de4", source: "d_img_pdf", target: "d_merge" },
      { id: "de5", source: "d_merge", target: "d_compress" },
      { id: "de6", source: "d_compress", target: "d_out" },
    ],
    {
      groups: [
        {
          id: "grp_doc_sources",
          title: "多源格式转 PDF",
          color: "slate",
          nodeIds: ["d_office_in", "d_to_pdf", "d_img_in", "d_img_pdf"],
        },
        {
          id: "grp_doc_archive",
          title: "合并压缩归档",
          color: "sage",
          nodeIds: ["d_merge", "d_compress", "d_out"],
        },
      ],
    },
  ),
  buildTemplate(
    "tpl_video_trim_compress_gif",
    "视频剪辑压缩并出 GIF 封面",
    "先裁剪精选片段，再并行一路压缩成小体积成片、一路生成高清宣传 GIF 动图",
    [
      createWorkflowNode("file_input", { x: 0, y: 0 }, {
        id: "v_in",
        label: "原片视频导入",
        params: { mediaType: "video", sampleFiles: "" },
      }),
      createWorkflowNode("video_trim", { x: 0, y: 0 }, {
        id: "v_trim",
        label: "裁剪精选片段",
        params: { startTime: "00:00:00", endTime: "00:00:08", lossless: false },
      }),
      createWorkflowNode("video_compress", { x: 0, y: 0 }, {
        id: "v_comp",
        label: "社交分享压缩",
        params: { preset: "wechat", resolution: "720p" },
      }),
      createWorkflowNode("video_gif", { x: 0, y: 0 }, {
        id: "v_gif",
        label: "生成封面 GIF",
        params: { startTime: "00:00:00", endTime: "00:00:03", fps: "12", width: "480" },
      }),
      createWorkflowNode("file_output", { x: 0, y: 0 }, {
        id: "v_out",
        label: "汇总导出成片与动图",
        params: { outputName: "视频成片与GIF", autoPreview: true },
      }),
    ],
    [
      { id: "ve1", source: "v_in", target: "v_trim" },
      { id: "ve2", source: "v_trim", target: "v_comp" },
      { id: "ve3", source: "v_trim", target: "v_gif" },
      { id: "ve4", source: "v_comp", target: "v_out" },
      { id: "ve5", source: "v_gif", target: "v_out" },
    ],
  ),
  buildTemplate(
    "tpl_image_wm_encrypt_pdf",
    "图片批量加水印合成加密 PDF",
    "批量统一图片尺寸、盖上防泄密水印、合并为单份 PDF 并使用 AES-256 加密导出",
    [
      createWorkflowNode("file_input", { x: 0, y: 0 }, {
        id: "im_in",
        label: "素材图片导入",
        params: { mediaType: "image", sampleFiles: "" },
      }),
      createWorkflowNode("image_resize", { x: 0, y: 0 }, {
        id: "im_resize",
        label: "统一缩放尺寸",
        params: { mode: "percent", percent: "80", keepAspect: true, rotateAngle: "0" },
      }),
      createWorkflowNode("image_watermark", { x: 0, y: 0 }, {
        id: "im_wm",
        label: "图片加防泄密水印",
        params: { mode: "text", text: "内部交付资料 · 严禁外传", position: "tile", opacity: "0.24", fontSize: "28", angle: "-30" },
      }),
      createWorkflowNode("images_to_pdf", { x: 0, y: 0 }, {
        id: "im_pdf",
        label: "合成 PDF 文档",
        params: { outputName: "加密图册交付版" },
      }),
      createWorkflowNode("pdf_security", { x: 0, y: 0 }, {
        id: "im_enc",
        label: "AES-256 加密保护",
        params: { mode: "encrypt", password: "", allowPrint: true, allowCopy: false },
      }),
      createWorkflowNode("file_output", { x: 0, y: 0 }, {
        id: "im_out",
        label: "导出加密 PDF",
        params: { outputName: "加密图册交付版", autoPreview: true },
      }),
    ],
    [
      { id: "ime1", source: "im_in", target: "im_resize" },
      { id: "ime2", source: "im_resize", target: "im_wm" },
      { id: "ime3", source: "im_wm", target: "im_pdf" },
      { id: "ime4", source: "im_pdf", target: "im_enc" },
      { id: "ime5", source: "im_enc", target: "im_out" },
    ],
  ),
  buildTemplate(
    "tpl_scan_ocr_archive",
    "扫描件 OCR 转双层 PDF 压缩归档",
    "对扫描版 PDF 或拍照文档离线识别文字、生成双层可搜索 PDF、均衡压缩后归档导出",
    [
      createWorkflowNode("file_input", { x: 0, y: 0 }, {
        id: "ocr_in",
        label: "扫描件导入",
        params: { mediaType: "pdf", sampleFiles: "" },
      }),
      createWorkflowNode("ocr_extract", { x: 0, y: 0 }, {
        id: "ocr_run",
        label: "离线 OCR 转双层 PDF",
        params: { outputFormat: "searchable_pdf", pdfMode: "auto", dpi: "200" },
      }),
      createWorkflowNode("pdf_compress", { x: 0, y: 0 }, {
        id: "ocr_comp",
        label: "均衡压缩归档",
        params: { level: "medium" },
      }),
      createWorkflowNode("file_output", { x: 0, y: 0 }, {
        id: "ocr_out",
        label: "导出可搜索成品",
        params: { outputName: "可搜索归档文档", autoPreview: true },
      }),
    ],
    [
      { id: "oe1", source: "ocr_in", target: "ocr_run" },
      { id: "oe2", source: "ocr_run", target: "ocr_comp" },
      { id: "oe3", source: "ocr_comp", target: "ocr_out" },
    ],
  ),
];
