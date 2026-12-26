import React, { useId, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  CopyPlus,
  Download,
  Eye,
  FileDown,
  FilePlus2,
  FileUp,
  Image as ImageIcon,
  Loader2,
  Lock,
  Play,
  Power,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  getFileDownloadUrl,
  getPreviewPageUrl,
  getRawFileUrl,
  getThumbnailUrl,
  isTauriRuntime,
  registerLocalPaths,
  type UploadedFile,
  uploadFiles,
} from "../api/client";
import { MacSelect } from "../components/ui/MacSelect";
import { InlineAudioPlayer } from "../components/preview/InlineAudioPlayer";
import { useAppStore } from "../stores/useAppStore";
import { InspectorTrimPreview } from "./InspectorTrimPreview";
import { MiniWaveformBar } from "./MiniWaveformBar";
import { NodeIcon } from "./NodeIcon";
import {
  CATEGORY_STYLES,
  getEffectiveOutputType,
  isPortCompatible,
  MEDIA_LABELS,
  NODE_DEF_MAP,
} from "./nodeRegistry";
import type {
  LayoutDirection,
  NodeExecutionRuntime,
  NodeStatusInfo,
  ValidationIssue,
  WorkflowEdge,
  WorkflowNode,
} from "./types";
import { resolveUpstreamPlayableMedia } from "./upstreamMedia";
import { getUploadedFilesFromNode } from "./validation";
import {
  extractFilesFromDataTransfer,
  normalizeDroppedFile,
} from "../utils/fileDropHelpers";

const AUDIO_EXTS = new Set([".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg"]);
const VIDEO_EXTS = new Set([".mp4", ".mkv", ".mov", ".avi", ".webm", ".flv"]);
const IMAGE_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".jfif",
  ".webp",
  ".bmp",
  ".gif",
  ".ico",
]);
const DOC_EXTS = new Set([".pdf", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx"]);

function fmtBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function fmtDuration(sec?: number): string {
  if (!sec || sec <= 0) return "";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function getAcceptForMediaType(mediaType: string): string | undefined {
  switch (mediaType) {
    case "video":
      return ".mp4,.mkv,.mov,.avi,.webm,.flv";
    case "audio":
      return ".mp3,.wav,.flac,.aac,.m4a,.ogg";
    case "pdf":
      return ".pdf";
    case "office":
      return ".doc,.docx,.ppt,.pptx,.xls,.xlsx";
    case "image":
      return ".png,.jpg,.jpeg,.jfif,.webp,.bmp,.gif,.ico";
    default:
      return undefined;
  }
}

function getTauriFiltersForMediaType(
  mediaType: string,
): { name: string; extensions: string[] }[] | undefined {
  switch (mediaType) {
    case "video":
      return [{ name: "视频文件", extensions: ["mp4", "mkv", "mov", "avi", "webm", "flv"] }];
    case "audio":
      return [{ name: "音频文件", extensions: ["mp3", "wav", "flac", "aac", "m4a", "ogg"] }];
    case "pdf":
      return [{ name: "PDF 文档", extensions: ["pdf"] }];
    case "office":
      return [{ name: "Office 文档", extensions: ["doc", "docx", "ppt", "pptx", "xls", "xlsx"] }];
    case "image":
      return [{ name: "图片文件", extensions: ["png", "jpg", "jpeg", "jfif", "webp", "bmp", "gif", "ico"] }];
    default:
      return undefined;
  }
}

function formatUploadedFileMeta(uf: UploadedFile): string {
  const ext = (uf.meta?.ext || "").toLowerCase();
  const imgW = uf.meta?.width;
  const imgH = uf.meta?.height;
  const vidW = uf.meta?.media?.width;
  const vidH = uf.meta?.media?.height;
  const resolution =
    imgW && imgH ? `${imgW}×${imgH}` : vidW && vidH ? `${vidW}×${vidH}` : "";
  return [
    uf.meta?.pages ? `${uf.meta.pages} 页` : "",
    resolution,
    uf.meta?.media?.duration ? fmtDuration(uf.meta.media.duration) : "",
    !vidW && uf.meta?.media?.sample_rate
      ? `${(uf.meta.media.sample_rate / 1000).toFixed(1)} kHz`
      : "",
    fmtBytes(uf.meta?.size_bytes),
    ext === ".pdf" && (uf.meta?.encrypted || uf.meta?.needs_password)
      ? "已加密"
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

interface InspectorSectionProps {
  title: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}

const InspectorSection: React.FC<InspectorSectionProps> = ({
  title,
  defaultOpen = true,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="px-2.5 pt-2.5 pb-0.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="mb-1 flex h-[24px] w-full cursor-pointer items-center justify-between rounded-[6px] px-1.5 text-left transition-colors hover:bg-[var(--mac-hover)]"
        aria-expanded={open}
      >
        <span
          className="text-[11px] font-semibold tracking-[0.015em]"
          style={{ color: "var(--mac-ink-3)" }}
        >
          {title}
        </span>
        <span
          aria-hidden="true"
          className="flex h-4 w-4 items-center justify-center"
          style={{ color: "var(--mac-ink-3)" }}
        >
          {open ? (
            <ChevronDown size={12.5} strokeWidth={2} aria-hidden="true" />
          ) : (
            <ChevronRight size={12.5} strokeWidth={2} aria-hidden="true" />
          )}
        </span>
      </button>
      {open && (
        <div className="mac-inspector-group space-y-2.5 p-2.5">{children}</div>
      )}
    </div>
  );
};

interface FilePreviewBlockProps {
  file: UploadedFile;
  downloadName?: string;
  compareBeforeImage?: UploadedFile;
  onQuickLook: (file: UploadedFile) => void;
}

const FilePreviewBlock: React.FC<FilePreviewBlockProps> = ({
  file,
  downloadName,
  compareBeforeImage,
  onQuickLook,
}) => {
  const [videoInlinePlay, setVideoInlinePlay] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);

  const ext = file.meta.ext.toLowerCase();
  const isAudio = AUDIO_EXTS.has(ext);
  const isVideo = VIDEO_EXTS.has(ext);
  const isImage = IMAGE_EXTS.has(ext);
  const isGif = ext === ".gif";
  const isPdf = ext === ".pdf";
  const isEncryptedPdf = isPdf && Boolean(file.meta.encrypted || file.meta.needs_password);
  const isDoc = DOC_EXTS.has(ext);
  const isText = ext === ".txt";
  const resolvedName = downloadName || file.name;

  const imgW = file.meta.width;
  const imgH = file.meta.height;
  const vidW = file.meta.media?.width;
  const vidH = file.meta.media?.height;
  const vidFps = file.meta.media?.fps;
  const resolution =
    imgW && imgH
      ? `${imgW}×${imgH}`
      : vidW && vidH
        ? `${vidW}×${vidH}`
        : "";

  const metaParts = [
    ext.replace(".", "").toUpperCase(),
    fmtBytes(file.meta.size_bytes),
    isEncryptedPdf ? "已加密保护 (AES-256)" : "",
    file.meta.pages ? `${file.meta.pages} 页` : "",
    resolution,
    vidFps ? `${vidFps} fps` : "",
    file.meta.media?.duration ? fmtDuration(file.meta.media.duration) : "",
    file.meta.media?.sample_rate
      ? `${(file.meta.media.sample_rate / 1000).toFixed(1)} kHz`
      : "",
  ].filter(Boolean);

  const pdfStripPages =
    isPdf && !isEncryptedPdf && file.meta.pages && file.meta.pages > 1
      ? Array.from({ length: Math.min(4, file.meta.pages) }, (_, i) => i + 1)
      : [];

  return (
    <div className="space-y-2 py-1.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div
            className="truncate text-[12px] font-medium"
            style={{ color: "var(--mac-ink-1)" }}
            title={resolvedName}
          >
            {resolvedName}
          </div>
          <div
            className="tabular-nums mt-0.5 text-[11px]"
            style={{ color: "var(--mac-ink-2)" }}
          >
            {metaParts.join(" · ")}
          </div>
          {file.path && (
            <div
              className="mt-0.5 truncate font-mono text-[11px]"
              style={{ color: "var(--mac-ink-3)" }}
              title={file.path}
            >
              本地文件：{file.path}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {((isDoc && !isEncryptedPdf) || isText || isImage || isVideo) && (
            <button
              type="button"
              onClick={() => onQuickLook(file)}
              className="mac-icon-btn flex h-6 w-6 cursor-pointer items-center justify-center"
              title="打开大图预览窗口"
              aria-label={`预览 ${resolvedName}`}
            >
              <Eye size={12.5} strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
          <a
            href={getFileDownloadUrl(file.file_id, resolvedName)}
            download={resolvedName}
            className="mac-icon-btn flex h-6 w-6 items-center justify-center"
            title="下载文件"
            aria-label={`下载 ${resolvedName}`}
          >
            <Download size={12.5} strokeWidth={1.75} aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Audio: Real Mini Waveform + Compact Playable Controls */}
      {isAudio && (
        <div className="space-y-1.5">
          <MiniWaveformBar
            src={getRawFileUrl(file.file_id)}
            sizeBytes={file.meta.size_bytes}
            durationSec={file.meta.media?.duration}
            sampleRate={file.meta.media?.sample_rate}
            channels={file.meta.media?.channels}
          />
          <InlineAudioPlayer
            src={getRawFileUrl(file.file_id)}
            initialDuration={file.meta.media?.duration || 0}
            autoPlay={false}
            compact
          />
        </div>
      )}

      {/* Video: Real FFmpeg Frame Cover Thumbnail -> Click to Play Inline or Quick Look */}
      {isVideo && (
        <>
          {videoInlinePlay || thumbFailed ? (
            <video
              controls
              autoPlay={videoInlinePlay}
              preload="metadata"
              src={getRawFileUrl(file.file_id)}
              className="max-h-[140px] w-full rounded-[6px] bg-black"
            />
          ) : (
            <div
              className="group relative overflow-hidden rounded-[6px] bg-black"
              style={{ border: "1px solid var(--mac-border)" }}
            >
              <img
                src={getThumbnailUrl(file.file_id, 280)}
                alt={file.name}
                width={vidW || 280}
                height={vidH || 158}
                loading="lazy"
                onError={() => setThumbFailed(true)}
                className="h-auto max-h-[136px] w-full object-contain"
              />
              <button
                type="button"
                onClick={() => setVideoInlinePlay(true)}
                className="absolute inset-0 flex cursor-pointer items-center justify-center bg-black/25 transition-colors group-hover:bg-black/35"
                title="点击播放视频预览"
                aria-label={`播放视频预览 ${file.name}`}
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white backdrop-blur-sm">
                  <Play
                    size={13}
                    fill="currentColor"
                    strokeWidth={0}
                    aria-hidden="true"
                    className="translate-x-[1px]"
                  />
                </span>
              </button>
            </div>
          )}
        </>
      )}

      {/* Encrypted PDF Lock Notice */}
      {isEncryptedPdf && (
        <div
          className="flex items-center gap-2 rounded-[6px] px-2.5 py-2 text-[11px]"
          style={{
            background: "var(--mac-surface)",
            border: "1px solid var(--mac-divider)",
            color: "var(--mac-ink-2)",
          }}
        >
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px]"
            style={{
              background: "var(--mac-blue-soft)",
              color: "var(--mac-blue)",
            }}
          >
            <Lock size={12.5} strokeWidth={1.9} aria-hidden="true" />
          </span>
          <span className="leading-snug">
            已启用 AES-256 密码保护，下载后输入打开密码即可查看。
          </span>
        </div>
      )}

      {/* Image Before/After Comparison (when both input & output are images) */}
      {!isEncryptedPdf && isImage && compareBeforeImage ? (
        <div className="grid grid-cols-2 gap-1.5">
          {[
            { tag: "处理前", item: compareBeforeImage },
            { tag: "处理后", item: file },
          ].map(({ tag, item }) => (
            <button
              key={`${tag}-${item.file_id}`}
              type="button"
              onClick={() => onQuickLook(item)}
              className="group relative overflow-hidden rounded-[6px] text-left cursor-pointer"
              style={{
                border: "1px solid var(--mac-border)",
                background: "var(--mac-surface)",
              }}
              title={`点击放大预览（${tag}：${item.name}）`}
            >
              <img
                src={
                  item.meta.ext.toLowerCase() === ".gif"
                    ? getRawFileUrl(item.file_id)
                    : getThumbnailUrl(item.file_id, 180)
                }
                alt={item.name}
                width={item.meta.width || 180}
                height={item.meta.height || 120}
                loading="lazy"
                className="h-[84px] w-full object-cover transition-opacity group-hover:opacity-90"
              />
              <span
                className="absolute top-1 left-1 rounded-[4px] bg-black/65 px-1.5 py-[1px] text-[11px] font-medium text-white"
              >
                {tag}
              </span>
            </button>
          ))}
        </div>
      ) : (
        !isEncryptedPdf &&
        (isImage || isDoc) && (
          <button
            type="button"
            onClick={() => onQuickLook(file)}
            className="group relative block w-full cursor-pointer overflow-hidden rounded-[6px]"
            style={{
              border: "1px solid var(--mac-border)",
              background: "var(--mac-surface)",
            }}
            title="点击打开完整分页/大图预览"
          >
            <img
              src={
                isGif
                  ? getRawFileUrl(file.file_id)
                  : getThumbnailUrl(file.file_id, 260)
              }
              alt={file.name}
              width={imgW || 260}
              height={imgH || 180}
              loading="lazy"
              className="h-auto max-h-[144px] w-full object-contain transition-opacity duration-150 group-hover:opacity-90"
            />
          </button>
        )
      )}

      {/* Multi-Page PDF Real Thumbnail Strip */}
      {pdfStripPages.length > 0 && (
        <div className="space-y-1">
          <div
            className="flex items-center justify-between text-[11px]"
            style={{ color: "var(--mac-ink-3)" }}
          >
            <span className="tabular-nums">页面缩略图（共 {file.meta.pages} 页）</span>
            <button
              type="button"
              onClick={() => onQuickLook(file)}
              className="cursor-pointer font-medium hover:underline"
              style={{ color: "var(--mac-blue)" }}
            >
              全部预览
            </button>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {pdfStripPages.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onQuickLook(file)}
                className="group relative overflow-hidden rounded-[4px] cursor-pointer"
                style={{
                  border: "1px solid var(--mac-divider)",
                  background: "var(--mac-surface)",
                }}
                title={`第 ${p} 页（点击放大预览）`}
              >
                <img
                  src={getPreviewPageUrl(file.file_id, p, 72)}
                  alt={`${file.name} 第 ${p} 页`}
                  width={72}
                  height={96}
                  loading="lazy"
                  className="h-[52px] w-full object-cover transition-opacity group-hover:opacity-85"
                />
                <span className="tabular-nums absolute right-0.5 bottom-0.5 rounded-[3px] bg-black/70 px-1 text-[11px] leading-tight text-white">
                  {p}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

interface WorkflowInspectorProps {
  open: boolean;
  node: WorkflowNode | null;
  allNodes: WorkflowNode[];
  edges: WorkflowEdge[];
  runtimeMap: Record<string, NodeExecutionRuntime>;
  statusMap: Record<string, NodeStatusInfo>;
  validationIssues: ValidationIssue[];
  layoutDirection: LayoutDirection;
  onChangeLayoutDirection: (dir: LayoutDirection) => void;
  workflowName: string;
  workflowDesc: string;
  onChangeWorkflowName: (name: string) => void;
  onChangeWorkflowDesc: (desc: string) => void;
  onSelectNode: (nodeId: string) => void;
  onUpdateLabel: (nodeId: string, label: string) => void;
  onUpdateParam: (nodeId: string, key: string, value: unknown) => void;
  onUpdateParamsBatch?: (nodeId: string, patch: Record<string, unknown>) => void;
  onUpdateNotes: (nodeId: string, notes: string) => void;
  onToggleDisable: (nodeId: string) => void;
  onDuplicate: (nodeId: string) => void;
  onDelete: (nodeId: string) => void;
  onTestSingleNode: (nodeId: string) => void;
  onRunUpstream: (nodeId: string) => void;
  onOpenTrimModal: (
    nodeId: string,
    file: UploadedFile,
    sourceHint?: string,
  ) => void;
  isWorkflowRunning: boolean;
  onReorderIncomingEdge: (
    targetId: string,
    edgeId: string,
    dir: -1 | 1,
  ) => void;
  onQuickLookFile: (file: UploadedFile) => void;
  onExportWorkflow?: () => void;
  onImportWorkflow?: () => void;
  onDuplicateWorkflow?: () => void;
  onConnectNodes?: (sourceId: string, targetId: string) => void;
  onDisconnectEdge?: (edgeId: string) => void;
}

/**
 * Xcode-inspired Integrated Property Inspector with Real File Upload,
 * Node Preview (Audio/Video/PDF/Image), Validation Links, and Single-Node Testing.
 */
const WorkflowInspectorImpl: React.FC<WorkflowInspectorProps> = ({
  open,
  node,
  allNodes,
  edges,
  runtimeMap,
  statusMap,
  validationIssues,
  layoutDirection,
  onChangeLayoutDirection,
  workflowName,
  workflowDesc,
  onChangeWorkflowName,
  onChangeWorkflowDesc,
  onSelectNode,
  onUpdateLabel,
  onUpdateParam,
  onUpdateParamsBatch,
  onUpdateNotes,
  onToggleDisable,
  onDuplicate,
  onDelete,
  onTestSingleNode,
  onRunUpstream,
  onOpenTrimModal,
  isWorkflowRunning,
  onReorderIncomingEdge,
  onQuickLookFile,
  onExportWorkflow,
  onImportWorkflow,
  onDuplicateWorkflow,
  onConnectNodes,
  onDisconnectEdge,
}) => {
  const filePickerRef = useRef<HTMLInputElement>(null);
  const logoPickerRef = useRef<HTMLInputElement>(null);
  const idPrefix = useId();
  const [uploading, setUploading] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const isDark = useAppStore((s) => s.darkMode);

  const def = node ? NODE_DEF_MAP[node.data.kind] : null;
  const catStyle = def ? CATEGORY_STYLES[def.category] : null;
  const accentColor = catStyle
    ? isDark
      ? catStyle.darkAccent
      : catStyle.accent
    : "var(--mac-ink-2)";

  const incomingEdges = node
    ? edges.filter((e) => e.target === node.id)
    : [];
  const outType =
    node && def ? getEffectiveOutputType(def, node.data.params || {}) : null;

  const runtime = node ? runtimeMap[node.id] : undefined;
  const nodeStatus = node ? statusMap[node.id] : undefined;
  const uploadedFiles = node ? getUploadedFilesFromNode(node) : [];

  // Upstream outputs available for single-node testing
  const upstreamOutputs: UploadedFile[] = [];
  if (node) {
    for (const e of incomingEdges) {
      const srcNode = allNodes.find((n) => n.id === e.source);
      const rtOuts = runtimeMap[e.source]?.outputs;
      if (rtOuts && rtOuts.length > 0) {
        upstreamOutputs.push(...rtOuts);
      } else if (srcNode && srcNode.data.kind === "file_input") {
        upstreamOutputs.push(...getUploadedFilesFromNode(srcNode));
      }
    }
  }

  const previewFiles: UploadedFile[] =
    runtime?.outputs && runtime.outputs.length > 0
      ? runtime.outputs
      : node?.data.kind === "file_input"
        ? uploadedFiles
        : [];

  const isTrimNode =
    Boolean(node) &&
    (node?.data.kind === "audio_trim" ||
      node?.data.kind === "video_trim" ||
      node?.data.kind === "video_gif");

  const upstreamTrimMedia = useMemo(() => {
    if (!node || !isTrimNode) return null;
    return resolveUpstreamPlayableMedia(node.id, allNodes, edges, runtimeMap);
  }, [allNodes, edges, isTrimNode, node, runtimeMap]);

  const canTestNode =
    Boolean(node) &&
    !node?.data.disabled &&
    !isWorkflowRunning &&
    (node?.data.kind === "file_input"
      ? uploadedFiles.length > 0
      : upstreamOutputs.length > 0);

  const activeCount = allNodes.filter((n) => !n.data.disabled).length;
  const errorIssues = validationIssues.filter((i) => i.severity === "error");

  const [draggingFiles, setDraggingFiles] = useState(false);
  const uploadedFilesRef = useRef(uploadedFiles);
  const uploadingCountRef = useRef(0);
  uploadedFilesRef.current = uploadedFiles;

  const applyParamsPatch = (nodeId: string, patch: Record<string, unknown>) => {
    if (onUpdateParamsBatch) {
      onUpdateParamsBatch(nodeId, patch);
    } else {
      for (const [k, v] of Object.entries(patch)) {
        onUpdateParam(nodeId, k, v);
      }
    }
  };

  const handleUploadFileArray = async (incoming: File[]) => {
    if (!node || incoming.length === 0) return;
    const targetNodeId = node.id;
    const normalized = incoming.map((f, idx) => normalizeDroppedFile(f, idx));
    uploadingCountRef.current += 1;
    setUploading(true);
    setUploadErr(null);
    try {
      const uploaded = await uploadFiles(normalized);
      const latest = uploadedFilesRef.current;
      const merged = [...latest, ...uploaded];
      uploadedFilesRef.current = merged;
      applyParamsPatch(targetNodeId, {
        uploadedFiles: merged,
        sampleFiles: merged.map((f) => f.name).join(", "),
      });
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : "上传文件失败");
    } finally {
      uploadingCountRef.current = Math.max(0, uploadingCountRef.current - 1);
      if (uploadingCountRef.current === 0) setUploading(false);
    }
  };

  const handleUploadRealFiles = async (rawFiles: FileList | null) => {
    if (!rawFiles || rawFiles.length === 0) return;
    await handleUploadFileArray(Array.from(rawFiles));
  };

  const handlePickFilesClick = async () => {
    if (!node) return;
    const mediaType = String(node.data.params?.mediaType || "any");
    if (isTauriRuntime()) {
      try {
        const { open: openDialog } = await import("@tauri-apps/plugin-dialog");
        const filters = getTauriFiltersForMediaType(mediaType);
        const selected = await openDialog({
          multiple: true,
          ...(filters ? { filters } : {}),
        });
        if (!selected) return;
        const paths = Array.isArray(selected) ? selected : [selected];
        setUploading(true);
        setUploadErr(null);
        const registered = await registerLocalPaths(paths);
        const merged = [...uploadedFiles, ...registered];
        applyParamsPatch(node.id, {
          uploadedFiles: merged,
          sampleFiles: merged.map((f) => f.name).join(", "),
        });
      } catch (err) {
        setUploadErr(err instanceof Error ? err.message : "选择文件失败");
      } finally {
        setUploading(false);
      }
      return;
    }
    filePickerRef.current?.click();
  };

  const handleRemoveUploaded = (fileId: string) => {
    if (!node) return;
    const next = uploadedFiles.filter((f) => f.file_id !== fileId);
    applyParamsPatch(node.id, {
      uploadedFiles: next,
      sampleFiles: next.map((f) => f.name).join(", "),
    });
  };

  const handleMoveUploaded = (index: number, dir: -1 | 1) => {
    if (!node) return;
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= uploadedFiles.length) return;
    const next = [...uploadedFiles];
    const [moved] = next.splice(index, 1);
    next.splice(nextIdx, 0, moved);
    applyParamsPatch(node.id, {
      uploadedFiles: next,
      sampleFiles: next.map((f) => f.name).join(", "),
    });
  };

  const handleClearUploaded = () => {
    if (!node || uploadedFiles.length === 0) return;
    applyParamsPatch(node.id, {
      uploadedFiles: [],
      sampleFiles: "",
    });
  };

  const handleUploadLogoFile = async (
    fieldKey: string,
    rawFiles: FileList | null,
  ) => {
    if (!node || !rawFiles || rawFiles.length === 0) return;
    setUploadingLogo(true);
    setUploadErr(null);
    try {
      const uploaded = await uploadFiles([rawFiles[0]]);
      if (uploaded[0]) {
        onUpdateParam(node.id, fieldKey, uploaded[0]);
      }
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : "上传 Logo 图片失败");
    } finally {
      setUploadingLogo(false);
    }
  };

  return (
    <div
      className="shrink-0 overflow-hidden transition-[width,opacity] duration-250"
      style={{
        width: open ? 280 : 0,
        opacity: open ? 1 : 0,
        transitionTimingFunction: "var(--mac-spring)",
      }}
      aria-hidden={!open}
      inert={!open}
    >
      <aside
        aria-label="右侧属性检查器"
        className="mac-vibrant-bar flex h-full w-[280px] flex-col overflow-hidden"
        style={{
          background: "var(--mac-inspector-bg)",
          borderLeft: "1px solid var(--mac-divider)",
        }}
      >
        {/* Xcode / macOS Settings Clean Identity Header */}
        <div
          className="flex h-[48px] shrink-0 items-center justify-between gap-2 px-3 select-none"
          style={{
            borderBottom: "1px solid var(--mac-divider)",
          }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden="true"
              className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[7px]"
              style={
                def
                  ? {
                      background: accentColor,
                      color: "#ffffff",
                      boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.24)",
                    }
                  : {
                      background: "var(--mac-control-bg)",
                      color: "var(--mac-ink-2)",
                    }
              }
            >
              {def ? (
                <NodeIcon name={def.iconName} size={14} />
              ) : (
                <SlidersHorizontal size={13.5} strokeWidth={1.8} aria-hidden="true" />
              )}
            </span>
            <div className="min-w-0">
              <div
                className="truncate text-[12.5px] leading-tight font-semibold tracking-[-0.01em]"
                style={{ color: "var(--mac-ink-1)" }}
              >
                {node && def ? node.data.label || def.title : "工作流检查器"}
              </div>
              <div
                className="truncate text-[11px] leading-tight"
                style={{ color: "var(--mac-ink-3)" }}
              >
                {catStyle ? `${catStyle.label} · ${def?.title}` : "未选中节点"}
              </div>
            </div>
          </div>

          {node && def && (
            <button
              type="button"
              disabled={!canTestNode}
              onClick={() => onTestSingleNode(node.id)}
              className="mac-push-btn inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1 px-2.5 text-[11px] font-medium"
              title={
                canTestNode
                  ? "单独测试执行此节点"
                  : "需先上传输入文件或让上游节点产出文件"
              }
            >
              <Play size={10} fill="currentColor" strokeWidth={0} aria-hidden="true" />
              测试
            </button>
          )}
        </div>

        {/* Body */}
        {!node || !def ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <InspectorSection title="工作流设置" defaultOpen>
              <div>
                <label
                  htmlFor={`${idPrefix}-wf-name`}
                  className="mb-1 block text-[11px]"
                  style={{ color: "var(--mac-ink-2)" }}
                >
                  名称
                </label>
                <input
                  id={`${idPrefix}-wf-name`}
                  name="workflow-name"
                  type="text"
                  autoComplete="off"
                  value={workflowName}
                  onChange={(e) => onChangeWorkflowName(e.target.value)}
                  className="mac-field h-[28px] w-full px-2.5 text-[12px]"
                />
              </div>
              <div>
                <label
                  htmlFor={`${idPrefix}-wf-desc`}
                  className="mb-1 block text-[11px]"
                  style={{ color: "var(--mac-ink-2)" }}
                >
                  描述
                </label>
                <textarea
                  id={`${idPrefix}-wf-desc`}
                  name="workflow-desc"
                  autoComplete="off"
                  rows={2}
                  value={workflowDesc}
                  onChange={(e) => onChangeWorkflowDesc(e.target.value)}
                  placeholder="补充流程说明…"
                  className="mac-field w-full resize-none px-2 py-1.5 text-[12px] leading-relaxed"
                />
              </div>
              <div className="flex items-center justify-between pt-0.5">
                <span
                  className="text-[11.5px] font-medium"
                  style={{ color: "var(--mac-ink-2)" }}
                >
                  默认流向
                </span>
                <div
                  role="group"
                  aria-label="默认流向"
                  className="mac-segmented inline-flex"
                >
                  {(
                    [
                      ["TB", "竖向 ↓"],
                      ["LR", "横向 →"],
                    ] as [LayoutDirection, string][]
                  ).map(([dir, text]) => (
                    <button
                      key={dir}
                      type="button"
                      aria-pressed={layoutDirection === dir}
                      onClick={() => onChangeLayoutDirection(dir)}
                      className={`mac-segmented-item h-[23px] cursor-pointer px-2 text-[11px] ${
                        layoutDirection === dir
                          ? "is-active font-semibold"
                          : "font-medium"
                      }`}
                    >
                      {text}
                    </button>
                  ))}
                </div>
              </div>
              {(onDuplicateWorkflow || onExportWorkflow || onImportWorkflow) && (
                <div
                  className="grid grid-cols-3 gap-1.5 pt-2"
                  style={{ borderTop: "1px solid var(--mac-divider)" }}
                >
                  {onDuplicateWorkflow && (
                    <button
                      type="button"
                      onClick={onDuplicateWorkflow}
                      className="mac-push-btn inline-flex h-[26px] cursor-pointer items-center justify-center gap-1 px-1.5 text-[11px] font-medium"
                      title="基于当前画布另存为独立工作流副本"
                    >
                      <CopyPlus size={11.5} strokeWidth={1.75} aria-hidden="true" />
                      <span>另存副本</span>
                    </button>
                  )}
                  {onExportWorkflow && (
                    <button
                      type="button"
                      onClick={onExportWorkflow}
                      className="mac-push-btn inline-flex h-[26px] cursor-pointer items-center justify-center gap-1 px-1.5 text-[11px] font-medium"
                      title="导出为脱敏 JSON 模板（自动移除密码与本机文件路径）"
                    >
                      <FileDown size={11.5} strokeWidth={1.75} aria-hidden="true" />
                      <span>导出 JSON</span>
                    </button>
                  )}
                  {onImportWorkflow && (
                    <button
                      type="button"
                      onClick={onImportWorkflow}
                      className="mac-push-btn inline-flex h-[26px] cursor-pointer items-center justify-center gap-1 px-1.5 text-[11px] font-medium"
                      title="导入他人分享的工作流 JSON 文件"
                    >
                      <FileUp size={11.5} strokeWidth={1.75} aria-hidden="true" />
                      <span>导入 JSON</span>
                    </button>
                  )}
                </div>
              )}
            </InspectorSection>

            <InspectorSection title="流程信息与校验" defaultOpen>
              <div className="space-y-1.5 text-[12px]">
                <div className="flex items-center justify-between">
                  <span style={{ color: "var(--mac-ink-2)" }}>节点总数</span>
                  <span
                    className="tabular-nums font-medium"
                    style={{ color: "var(--mac-ink-1)" }}
                  >
                    {allNodes.length}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span style={{ color: "var(--mac-ink-2)" }}>连接数量</span>
                  <span
                    className="tabular-nums font-medium"
                    style={{ color: "var(--mac-ink-1)" }}
                  >
                    {edges.length}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span style={{ color: "var(--mac-ink-2)" }}>已启用</span>
                  <span
                    className="tabular-nums font-medium"
                    style={{ color: "var(--mac-ink-1)" }}
                  >
                    {activeCount}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span style={{ color: "var(--mac-ink-2)" }}>校验状态</span>
                  <span
                    className="tabular-nums font-medium"
                    style={{
                      color:
                        errorIssues.length > 0
                          ? "var(--mac-red)"
                          : validationIssues.length > 0
                            ? "var(--mac-orange)"
                            : "var(--mac-green)",
                    }}
                  >
                    {errorIssues.length > 0
                      ? `${errorIssues.length} 项错误`
                      : validationIssues.length > 0
                        ? `${validationIssues.length} 项提示`
                        : "就绪"}
                  </span>
                </div>
              </div>

              {validationIssues.length > 0 && (
                <div
                  className="mt-2 max-h-[150px] space-y-0.5 overflow-y-auto overscroll-contain pt-2"
                  style={{ borderTop: "1px solid var(--mac-divider)" }}
                >
                  {validationIssues.map((issue) => (
                    <button
                      key={issue.id}
                      type="button"
                      disabled={!issue.nodeId}
                      onClick={() => issue.nodeId && onSelectNode(issue.nodeId)}
                      className="flex w-full cursor-pointer items-start gap-1.5 rounded-[5px] px-1.5 py-1 text-left text-[11px] transition-colors hover:bg-[var(--mac-hover)] disabled:cursor-default"
                      style={{ color: "var(--mac-ink-1)" }}
                    >
                      {issue.severity === "error" ? (
                        <AlertCircle
                          size={12}
                          strokeWidth={1.8}
                          aria-hidden="true"
                          className="mt-0.5 shrink-0"
                          style={{ color: "var(--mac-red)" }}
                        />
                      ) : (
                        <AlertTriangle
                          size={12}
                          strokeWidth={1.8}
                          aria-hidden="true"
                          className="mt-0.5 shrink-0"
                          style={{ color: "var(--mac-orange)" }}
                        />
                      )}
                      <span className="leading-snug">{issue.message}</span>
                    </button>
                  ))}
                </div>
              )}
            </InspectorSection>

            <InspectorSection title="快捷键" defaultOpen>
              <div className="space-y-1.5 text-[11.5px]">
                {[
                  ["运行 / 停止", "Ctrl + Enter"],
                  ["适配画布视野", "Shift + 1"],
                  ["开关控制台", "Ctrl + J"],
                  ["保存工作流", "Ctrl + S"],
                  ["复制节点", "Ctrl + D"],
                  ["撤销 / 重做", "Ctrl + Z / Shift + Z"],
                  ["删除选中", "Delete"],
                  ["折叠侧栏", "[ / ]"],
                ].map(([label, key]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between"
                  >
                    <span style={{ color: "var(--mac-ink-2)" }}>{label}</span>
                    <span
                      className="tabular-nums font-mono text-[11px]"
                      style={{ color: "var(--mac-ink-3)" }}
                    >
                      {key}
                    </span>
                  </div>
                ))}
              </div>
            </InspectorSection>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {/* General */}
              <InspectorSection title="常规" defaultOpen>
                <div>
                  <label
                    htmlFor={`${idPrefix}-node-label`}
                    className="mb-1 block text-[11px]"
                    style={{ color: "var(--mac-ink-2)" }}
                  >
                    名称
                  </label>
                  <input
                    id={`${idPrefix}-node-label`}
                    name="node-label"
                    type="text"
                    autoComplete="off"
                    value={node.data.label || ""}
                    onChange={(e) => onUpdateLabel(node.id, e.target.value)}
                    className="mac-field h-[28px] w-full px-2.5 text-[12px]"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <label
                    htmlFor={`${idPrefix}-node-enabled`}
                    className="flex-1 cursor-pointer py-0.5 text-[12px] font-medium select-none"
                    style={{ color: "var(--mac-ink-1)" }}
                  >
                    启用节点
                  </label>
                  <button
                    id={`${idPrefix}-node-enabled`}
                    type="button"
                    role="switch"
                    aria-checked={!node.data.disabled}
                    onClick={() => onToggleDisable(node.id)}
                    className="mac-switch cursor-pointer"
                  >
                    <span className="mac-switch-thumb" />
                  </button>
                </div>

                {nodeStatus && (
                  <div
                    aria-live="polite"
                    className="space-y-1.5 pt-1.5 text-[11.5px]"
                    style={{ borderTop: "1px solid var(--mac-divider)" }}
                  >
                    <div className="flex items-center justify-between">
                      <span style={{ color: "var(--mac-ink-2)" }}>节点状态</span>
                      <span
                        role="status"
                        className="tabular-nums inline-flex items-center gap-1 rounded-full px-2 py-[1px] text-[11px] font-semibold"
                        style={{
                          background:
                            nodeStatus.state === "success"
                              ? "var(--mac-green-soft)"
                              : nodeStatus.state === "failed"
                                ? "var(--mac-red-soft)"
                                : nodeStatus.state === "running"
                                  ? "var(--mac-blue-soft)"
                                  : nodeStatus.state === "unconfigured"
                                    ? "var(--mac-orange-soft)"
                                    : "var(--mac-control-bg)",
                          color:
                            nodeStatus.state === "success"
                              ? "var(--mac-green)"
                              : nodeStatus.state === "failed"
                                ? "var(--mac-red)"
                                : nodeStatus.state === "running"
                                  ? "var(--mac-blue)"
                                  : nodeStatus.state === "unconfigured"
                                    ? "var(--mac-orange)"
                                    : nodeStatus.state === "ready"
                                      ? "var(--mac-ink-1)"
                                      : "var(--mac-ink-2)",
                        }}
                      >
                        {nodeStatus.label}
                        {nodeStatus.state === "success" &&
                          runtime?.elapsedSec !== undefined &&
                          ` (${runtime.elapsedSec}s)`}
                        {nodeStatus.state === "running" &&
                          runtime?.progress
                            ? ` ${runtime.progress}%`
                            : ""}
                      </span>
                    </div>
                    {(nodeStatus.state === "unconfigured" ||
                      nodeStatus.state === "failed") &&
                      nodeStatus.detail && (
                        <div
                          className="rounded-[5px] px-2 py-1.5 text-[11px] leading-snug"
                          style={{
                            background:
                              nodeStatus.state === "failed"
                                ? "var(--mac-red-soft)"
                                : "var(--mac-orange-soft)",
                            color:
                              nodeStatus.state === "failed"
                                ? "var(--mac-red)"
                                : "var(--mac-orange)",
                          }}
                        >
                          {nodeStatus.detail}
                        </div>
                      )}
                  </div>
                )}
              </InspectorSection>

              {/* Input / Output */}
              <InspectorSection title="输入与输出" defaultOpen>
                <div className="space-y-1.5 text-[12px]">
                  <div className="flex items-center justify-between">
                    <span style={{ color: "var(--mac-ink-2)" }}>输入类型</span>
                    <span
                      className="font-medium"
                      style={{ color: "var(--mac-ink-1)" }}
                    >
                      {def.inputType
                        ? `${MEDIA_LABELS[def.inputType]}${def.multiInput ? " (多路)" : ""}`
                        : "无 (起点)"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span style={{ color: "var(--mac-ink-2)" }}>输出类型</span>
                    <span
                      className="font-medium"
                      style={{ color: "var(--mac-ink-1)" }}
                    >
                      {outType ? MEDIA_LABELS[outType] : "无 (终点)"}
                    </span>
                  </div>
                </div>

                {def.multiInput && (
                  <div
                    className="mt-1 pt-2"
                    style={{ borderTop: "1px solid var(--mac-divider)" }}
                  >
                    <div
                      className="tabular-nums mb-1.5 text-[11px]"
                      style={{ color: "var(--mac-ink-2)" }}
                    >
                      汇入顺序 ({incomingEdges.length})
                    </div>
                    {incomingEdges.length === 0 ? (
                      <div
                        className="text-[11px]"
                        style={{ color: "var(--mac-ink-3)" }}
                      >
                        尚未连接上游节点
                      </div>
                    ) : (
                      <ul className="space-y-1">
                        {incomingEdges.map((edge, idx) => {
                          const src = allNodes.find(
                            (n) => n.id === edge.source,
                          );
                          const srcLabel = src?.data.label || edge.source;
                          return (
                            <li
                              key={edge.id}
                              className="flex items-center justify-between gap-1 rounded-[5px] px-1.5 py-1 text-[11.5px]"
                              style={{ background: "var(--mac-control-bg)" }}
                            >
                              <span
                                className="tabular-nums truncate"
                                style={{ color: "var(--mac-ink-1)" }}
                              >
                                {idx + 1}. {srcLabel}
                              </span>
                              <div className="flex shrink-0 items-center">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() =>
                                    onReorderIncomingEdge(node.id, edge.id, -1)
                                  }
                                  className="mac-tb-btn flex h-6 w-6 cursor-pointer items-center justify-center"
                                  title="上移"
                                  aria-label={`上移上游节点 ${srcLabel}`}
                                >
                                  <ArrowUp size={11.5} strokeWidth={1.7} aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === incomingEdges.length - 1}
                                  onClick={() =>
                                    onReorderIncomingEdge(node.id, edge.id, 1)
                                  }
                                  className="mac-tb-btn flex h-6 w-6 cursor-pointer items-center justify-center"
                                  title="下移"
                                  aria-label={`下移上游节点 ${srcLabel}`}
                                >
                                  <ArrowDown size={11.5} strokeWidth={1.7} aria-hidden="true" />
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}

                {/* Keyboard-Accessible Upstream / Downstream Connection Controls (F15) */}
                {(onConnectNodes || onDisconnectEdge) && (() => {
                  const connectedIncoming = edges.filter((e) => e.target === node.id);
                  const connectedOutgoing = edges.filter((e) => e.source === node.id);
                  const connectedUpstreamIds = new Set(connectedIncoming.map((e) => e.source));
                  const connectedDownstreamIds = new Set(connectedOutgoing.map((e) => e.target));

                  const compatibleUpstreams = def.inputType
                    ? allNodes.filter((candidate) => {
                        if (candidate.id === node.id || connectedUpstreamIds.has(candidate.id)) return false;
                        const cDef = NODE_DEF_MAP[candidate.data.kind];
                        if (!cDef) return false;
                        const cOut = getEffectiveOutputType(cDef, candidate.data.params || {});
                        return isPortCompatible(cOut, def.inputType);
                      })
                    : [];

                  const compatibleDownstreams = outType
                    ? allNodes.filter((candidate) => {
                        if (candidate.id === node.id || connectedDownstreamIds.has(candidate.id)) return false;
                        const cDef = NODE_DEF_MAP[candidate.data.kind];
                        if (!cDef || !cDef.inputType) return false;
                        return isPortCompatible(outType, cDef.inputType);
                      })
                    : [];

                  return (
                    <div
                      className="mt-2 space-y-2 pt-2"
                      style={{ borderTop: "1px solid var(--mac-divider)" }}
                    >
                      {def.inputType && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium" style={{ color: "var(--mac-ink-2)" }}>
                            上游连线 ({connectedIncoming.length})
                          </div>
                          {connectedIncoming.map((ed) => {
                            const src = allNodes.find((n) => n.id === ed.source);
                            return (
                              <div
                                key={ed.id}
                                className="flex items-center justify-between gap-1 rounded-[6px] px-2 py-1 text-[11.5px]"
                                style={{ background: "var(--mac-control-bg)" }}
                              >
                                <span className="truncate" style={{ color: "var(--mac-ink-1)" }}>
                                  ← {src?.data.label || ed.source}
                                </span>
                                {onDisconnectEdge && (
                                  <button
                                    type="button"
                                    onClick={() => onDisconnectEdge(ed.id)}
                                    className="mac-tb-btn flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center hover:!bg-[var(--mac-red-soft)] hover:!text-[var(--mac-red)]"
                                    title="断开此上游连接"
                                    aria-label={`断开与 ${src?.data.label || ed.source} 的连接`}
                                  >
                                    <X size={11.5} aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                          {onConnectNodes && compatibleUpstreams.length > 0 && (
                            <MacSelect
                              variant="field"
                              ariaLabel="连接上游节点"
                              value=""
                              onChange={(srcId) => {
                                if (srcId) onConnectNodes(srcId, node.id);
                              }}
                              options={[
                                { value: "", label: "+ 接入上游节点…" },
                                ...compatibleUpstreams.map((c) => ({
                                  value: c.id,
                                  label: c.data.label,
                                })),
                              ]}
                            />
                          )}
                        </div>
                      )}

                      {outType && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium" style={{ color: "var(--mac-ink-2)" }}>
                            下游连线 ({connectedOutgoing.length})
                          </div>
                          {connectedOutgoing.map((ed) => {
                            const tgt = allNodes.find((n) => n.id === ed.target);
                            return (
                              <div
                                key={ed.id}
                                className="flex items-center justify-between gap-1 rounded-[6px] px-2 py-1 text-[11.5px]"
                                style={{ background: "var(--mac-control-bg)" }}
                              >
                                <span className="truncate" style={{ color: "var(--mac-ink-1)" }}>
                                  → {tgt?.data.label || ed.target}
                                </span>
                                {onDisconnectEdge && (
                                  <button
                                    type="button"
                                    onClick={() => onDisconnectEdge(ed.id)}
                                    className="mac-tb-btn flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center hover:!bg-[var(--mac-red-soft)] hover:!text-[var(--mac-red)]"
                                    title="断开此下游连接"
                                    aria-label={`断开与 ${tgt?.data.label || ed.target} 的连接`}
                                  >
                                    <X size={11.5} aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            );
                          })}
                          {onConnectNodes && compatibleDownstreams.length > 0 && (
                            <MacSelect
                              variant="field"
                              ariaLabel="连接下游节点"
                              value=""
                              onChange={(tgtId) => {
                                if (tgtId) onConnectNodes(node.id, tgtId);
                              }}
                              options={[
                                { value: "", label: "+ 连接到下游节点…" },
                                ...compatibleDownstreams.map((c) => ({
                                  value: c.id,
                                  label: c.data.label,
                                })),
                              ]}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </InspectorSection>

              {/* Parameters */}
              <InspectorSection title="参数" defaultOpen>
                {isTrimNode && upstreamTrimMedia && (
                  <InspectorTrimPreview
                    nodeId={node.id}
                    resolution={upstreamTrimMedia}
                    startTime={String(node.data.params?.startTime || "00:00:00")}
                    endTime={String(node.data.params?.endTime || "")}
                    onSetStart={(hms) =>
                      onUpdateParam(node.id, "startTime", hms)
                    }
                    onSetEnd={(hms) => onUpdateParam(node.id, "endTime", hms)}
                    onSetRange={(startHms, endHms) =>
                      applyParamsPatch(node.id, {
                        startTime: startHms,
                        endTime: endHms,
                      })
                    }
                    onOpenTimelineModal={(file) => {
                      const hint =
                        upstreamTrimMedia.mode === "direct"
                          ? `直接上游 · ${upstreamTrimMedia.sourceNodeLabel}`
                          : upstreamTrimMedia.mode === "ancestor-same-timeline"
                            ? `回溯原片时间轴 · ${upstreamTrimMedia.sourceNodeLabel}`
                            : upstreamTrimMedia.sourceNodeLabel
                              ? `参考源 · ${upstreamTrimMedia.sourceNodeLabel}`
                              : undefined;
                      onOpenTrimModal(node.id, file, hint);
                    }}
                    onRunUpstream={onRunUpstream}
                    onSelectNode={onSelectNode}
                    isWorkflowRunning={isWorkflowRunning}
                  />
                )}
                {def.fields.map((field) => {
                  const params = node.data.params || {};
                  const val = params[field.key];

                  // Conditional field visibility to keep Inspector crisp
                  if (
                    node.data.kind === "pdf_watermark" ||
                    node.data.kind === "image_watermark"
                  ) {
                    const wmMode = String(params.mode || "text");
                    if (wmMode === "image" && (field.key === "text" || field.key === "fontSize")) {
                      return null;
                    }
                    if (wmMode !== "image" && field.key === "watermarkLogo") {
                      return null;
                    }
                  }
                  if (
                    node.data.kind === "pdf_security" &&
                    String(params.mode || "encrypt") === "decrypt" &&
                    (field.key === "ownerPassword" ||
                      field.key === "allowPrint" ||
                      field.key === "allowCopy")
                  ) {
                    return null;
                  }
                  if (
                    node.data.kind === "image_compress" &&
                    String(params.preset || "balanced") !== "custom" &&
                    field.key === "quality"
                  ) {
                    return null;
                  }
                  if (node.data.kind === "image_resize") {
                    const rMode = String(params.mode || "percent");
                    if (
                      rMode === "percent" &&
                      (field.key === "width" ||
                        field.key === "height" ||
                        field.key === "keepAspect")
                    ) {
                      return null;
                    }
                    if (rMode === "exact" && field.key === "percent") {
                      return null;
                    }
                  }
                  if (node.data.kind === "pdf_organize") {
                    const orgMode = String(params.mode || "ranges");
                    if (
                      orgMode === "every_page" &&
                      (field.key === "ranges" || field.key === "rotateAngle")
                    ) {
                      return null;
                    }
                    if (orgMode !== "rotate" && field.key === "rotateAngle") {
                      return null;
                    }
                  }
                  if (node.data.kind === "image_crop") {
                    const preset = String(params.aspectPreset || "1:1");
                    if (
                      preset !== "custom" &&
                      (field.key === "x" ||
                        field.key === "y" ||
                        field.key === "width" ||
                        field.key === "height")
                    ) {
                      return null;
                    }
                  }
                  if (
                    node.data.kind === "ocr_extract" &&
                    !Boolean(params.mergeOutput) &&
                    field.key === "outputName"
                  ) {
                    return null;
                  }
                  if (node.data.kind === "doc_scan") {
                    const sMode = String(params.mode || "enhance");
                    if (
                      sMode === "enhance" &&
                      (field.key === "tiltDeg" ||
                        field.key === "paperTexture" ||
                        field.key === "inkGrain")
                    ) {
                      return null;
                    }
                    if (
                      sMode === "simulate" &&
                      (field.key === "autoDeskew" || field.key === "sharpen")
                    ) {
                      return null;
                    }
                    const outFmt = String(params.outputFormat || "pdf");
                    if (
                      outFmt !== "pdf" &&
                      (field.key === "dpi" ||
                        field.key === "mergePdf" ||
                        field.key === "outputName")
                    ) {
                      return null;
                    }
                    if (
                      outFmt === "pdf" &&
                      !Boolean(params.mergePdf ?? true) &&
                      field.key === "outputName"
                    ) {
                      return null;
                    }
                  }

                  if (field.type === "select" && field.options) {
                    return (
                      <div key={field.key}>
                        <MacSelect
                          variant="field"
                          label={field.label}
                          value={String(val ?? "")}
                          onChange={(nextVal) =>
                            onUpdateParam(node.id, field.key, nextVal)
                          }
                          options={field.options}
                        />
                      </div>
                    );
                  }

                  if (field.type === "toggle") {
                    const checked = Boolean(val);
                    const toggleId = `${idPrefix}-toggle-${field.key}`;
                    return (
                      <div
                        key={field.key}
                        className="flex items-center justify-between gap-2 py-0.5"
                      >
                        <label
                          htmlFor={toggleId}
                          className="flex-1 cursor-pointer py-0.5 text-[12px] select-none"
                          style={{ color: "var(--mac-ink-1)" }}
                        >
                          {field.label}
                        </label>
                        <button
                          id={toggleId}
                          type="button"
                          role="switch"
                          aria-checked={checked}
                          onClick={() =>
                            onUpdateParam(node.id, field.key, !checked)
                          }
                          className="mac-switch cursor-pointer"
                        >
                          <span className="mac-switch-thumb" />
                        </button>
                      </div>
                    );
                  }

                  if (field.type === "files") {
                    const mediaType = String(params.mediaType || "any");
                    const acceptAttr = getAcceptForMediaType(mediaType);
                    return (
                      <div
                        key={field.key}
                        className="space-y-2 rounded-[7px] p-1.5 transition-colors"
                        style={{
                          border: draggingFiles
                            ? "1px dashed var(--mac-blue)"
                            : "1px dashed transparent",
                          background: draggingFiles
                            ? "var(--mac-blue-soft)"
                            : "transparent",
                        }}
                        onDragEnter={(e) => {
                          if (!e.dataTransfer.types.includes("Files")) return;
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = "copy";
                          setDraggingFiles(true);
                        }}
                        onDragOver={(e) => {
                          if (!e.dataTransfer.types.includes("Files")) return;
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = "copy";
                          if (!draggingFiles) setDraggingFiles(true);
                        }}
                        onDragLeave={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                            setDraggingFiles(false);
                          }
                        }}
                        onDrop={(e) => {
                          if (!e.dataTransfer.types.includes("Files")) return;
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = "copy";
                          setDraggingFiles(false);
                          const dropped = extractFilesFromDataTransfer(e.dataTransfer);
                          void handleUploadFileArray(dropped);
                        }}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <label
                            htmlFor={`${idPrefix}-pick-files`}
                            className="tabular-nums text-[11px]"
                            style={{ color: "var(--mac-ink-2)" }}
                          >
                            本地源文件 ({uploadedFiles.length})
                          </label>
                          <div className="flex items-center gap-1">
                            {uploadedFiles.length > 0 && (
                              <button
                                type="button"
                                onClick={handleClearUploaded}
                                className="mac-tb-btn h-[26px] cursor-pointer px-1.5 text-[11px]"
                                title="清空已选文件"
                              >
                                清空
                              </button>
                            )}
                            <button
                              id={`${idPrefix}-pick-files`}
                              type="button"
                              disabled={uploading}
                              onClick={() => void handlePickFilesClick()}
                              className="mac-push-btn inline-flex h-[26px] cursor-pointer items-center gap-1 px-2.5 text-[11px] font-medium"
                            >
                              {uploading ? (
                                <Loader2 size={11} className="animate-spin" aria-hidden="true" />
                              ) : (
                                <FilePlus2 size={11} strokeWidth={1.65} aria-hidden="true" />
                              )}
                              {uploading ? "上传中…" : "选择并上传"}
                            </button>
                          </div>
                          <input
                            ref={filePickerRef}
                            type="file"
                            multiple
                            accept={acceptAttr}
                            className="hidden"
                            onChange={(e) => {
                              void handleUploadRealFiles(e.target.files);
                              e.target.value = "";
                            }}
                          />
                        </div>

                        {uploadErr && (
                          <div
                            role="alert"
                            aria-live="polite"
                            className="text-[11px] break-words"
                            style={{ color: "var(--mac-red)" }}
                          >
                            {uploadErr}
                          </div>
                        )}

                        {uploadedFiles.length === 0 ? (
                          <button
                            type="button"
                            disabled={uploading}
                            onClick={() => void handlePickFilesClick()}
                            className="w-full cursor-pointer rounded-[7px] border border-dashed px-2.5 py-3 text-center text-[11.5px] font-medium transition-colors hover:border-[var(--mac-blue)] hover:bg-[var(--mac-blue-soft)] disabled:cursor-not-allowed disabled:opacity-55"
                            style={{
                              borderColor: "var(--mac-border)",
                              color: "var(--mac-ink-2)",
                            }}
                          >
                            {uploading ? "正在上传本地文件…" : "点击选择本地文件，或直接拖入此处"}
                          </button>
                        ) : (
                          <>
                            <ul className="space-y-1">
                              {uploadedFiles.map((uf, idx) => {
                                const ext = (uf.meta?.ext || "").toLowerCase();
                                const isEncryptedPdf =
                                  ext === ".pdf" &&
                                  Boolean(uf.meta?.encrypted || uf.meta?.needs_password);
                                const canQuickLook =
                                  !isEncryptedPdf &&
                                  (IMAGE_EXTS.has(ext) ||
                                    VIDEO_EXTS.has(ext) ||
                                    DOC_EXTS.has(ext) ||
                                    ext === ".txt");
                                const metaLine = formatUploadedFileMeta(uf);
                                return (
                                  <li
                                    key={uf.file_id}
                                    className="flex items-center justify-between gap-1 rounded-[5px] px-2 py-1.5 text-[11.5px]"
                                    style={{ background: "var(--mac-control-bg)" }}
                                  >
                                    <div className="min-w-0 flex-1">
                                      {canQuickLook ? (
                                        <button
                                          type="button"
                                          onClick={() => onQuickLookFile(uf)}
                                          className="block w-full cursor-pointer truncate text-left font-medium hover:underline"
                                          style={{ color: "var(--mac-ink-1)" }}
                                          title={`点击预览：${uf.name}`}
                                        >
                                          {uploadedFiles.length > 1 ? `${idx + 1}. ` : ""}
                                          {uf.name}
                                        </button>
                                      ) : (
                                        <div
                                          className="truncate font-medium"
                                          style={{ color: "var(--mac-ink-1)" }}
                                          title={uf.name}
                                        >
                                          {uploadedFiles.length > 1 ? `${idx + 1}. ` : ""}
                                          {uf.name}
                                        </div>
                                      )}
                                      {metaLine && (
                                        <div
                                          className="tabular-nums truncate text-[11px]"
                                          style={{ color: "var(--mac-ink-3)" }}
                                        >
                                          {metaLine}
                                        </div>
                                      )}
                                    </div>
                                    <div className="flex shrink-0 items-center gap-0.5">
                                      {uploadedFiles.length > 1 && (
                                        <>
                                          <button
                                            type="button"
                                            disabled={idx === 0}
                                            onClick={() => handleMoveUploaded(idx, -1)}
                                            className="mac-tb-btn flex h-6 w-6 cursor-pointer items-center justify-center disabled:opacity-30"
                                            title="上移顺序"
                                            aria-label={`上移文件 ${uf.name}`}
                                          >
                                            <ArrowUp size={11.5} aria-hidden="true" />
                                          </button>
                                          <button
                                            type="button"
                                            disabled={idx === uploadedFiles.length - 1}
                                            onClick={() => handleMoveUploaded(idx, 1)}
                                            className="mac-tb-btn flex h-6 w-6 cursor-pointer items-center justify-center disabled:opacity-30"
                                            title="下移顺序"
                                            aria-label={`下移文件 ${uf.name}`}
                                          >
                                            <ArrowDown size={11.5} aria-hidden="true" />
                                          </button>
                                        </>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleRemoveUploaded(uf.file_id)
                                        }
                                        className="mac-tb-btn flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center"
                                        title="移除文件"
                                        aria-label={`移除文件 ${uf.name}`}
                                      >
                                        <X size={11.5} aria-hidden="true" />
                                      </button>
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                            <div
                              className="text-[11px]"
                              style={{ color: "var(--mac-ink-3)" }}
                            >
                              {uploadedFiles.length > 1
                                ? "可上下调整处理/合并顺序，或继续拖入追加"
                                : "点击文件名可预览，也可继续拖入更多文件"}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  }

                  if (field.type === "logo_file") {
                    const logoFile =
                      val && typeof val === "object" && "file_id" in (val as object)
                        ? (val as UploadedFile)
                        : null;
                    const logoBtnId = `${idPrefix}-logo-${field.key}`;
                    return (
                      <div key={field.key} className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor={logoBtnId}
                            className="text-[11px]"
                            style={{ color: "var(--mac-ink-2)" }}
                          >
                            {field.label}
                          </label>
                          <button
                            id={logoBtnId}
                            type="button"
                            disabled={uploadingLogo}
                            onClick={() => logoPickerRef.current?.click()}
                            className="mac-push-btn inline-flex h-[24px] cursor-pointer items-center gap-1 px-2 text-[11px] font-medium"
                          >
                            {uploadingLogo ? (
                              <Loader2 size={11} className="animate-spin" aria-hidden="true" />
                            ) : (
                              <ImageIcon size={11} strokeWidth={1.7} aria-hidden="true" />
                            )}
                            {uploadingLogo
                              ? "上传中…"
                              : logoFile
                                ? "更换 Logo"
                                : "上传 Logo"}
                          </button>
                          <input
                            ref={logoPickerRef}
                            type="file"
                            accept=".png,.jpg,.jpeg,.webp"
                            className="hidden"
                            onChange={(e) => {
                              void handleUploadLogoFile(field.key, e.target.files);
                              e.target.value = "";
                            }}
                          />
                        </div>
                        {logoFile ? (
                          <div
                            className="flex items-center justify-between gap-1.5 rounded-[5px] px-2 py-1 text-[11.5px]"
                            style={{ background: "var(--mac-control-bg)" }}
                          >
                            <span
                              className="truncate"
                              style={{ color: "var(--mac-ink-1)" }}
                              title={logoFile.name}
                            >
                              {logoFile.name}
                            </span>
                            <button
                              type="button"
                              onClick={() => onUpdateParam(node.id, field.key, null)}
                              className="mac-tb-btn flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center"
                              title="移除 Logo"
                              aria-label={`移除 Logo ${logoFile.name}`}
                            >
                              <X size={11} aria-hidden="true" />
                            </button>
                          </div>
                        ) : (
                          <div
                            className="text-[11px]"
                            style={{ color: "var(--mac-ink-3)" }}
                          >
                            建议上传透明背景 PNG 图片作为 Logo 水印。
                          </div>
                        )}
                      </div>
                    );
                  }

                  const fieldId = `${idPrefix}-field-${field.key}`;
                  return (
                    <div key={field.key}>
                      <label
                        htmlFor={fieldId}
                        className="mb-1 block text-[11px]"
                        style={{ color: "var(--mac-ink-2)" }}
                      >
                        {field.label}
                      </label>
                      <input
                        id={fieldId}
                        name={field.key}
                        type={
                          field.type === "number"
                            ? "number"
                            : field.type === "password"
                              ? "password"
                              : "text"
                        }
                        autoComplete={
                          field.type === "password" ? "new-password" : "off"
                        }
                        inputMode={
                          field.type === "number" || field.type === "time"
                            ? "decimal"
                            : undefined
                        }
                        spellCheck={
                          field.type === "password" ||
                          field.type === "time" ||
                          field.type === "number"
                            ? false
                            : undefined
                        }
                        min={field.min}
                        max={field.max}
                        step={field.step}
                        value={String(val ?? "")}
                        onChange={(e) =>
                          onUpdateParam(node.id, field.key, e.target.value)
                        }
                        placeholder={field.placeholder}
                        className={`mac-field h-[28px] w-full px-2.5 text-[12px] ${
                          field.type === "time" ? "tabular-nums" : ""
                        }`}
                      />
                    </div>
                  );
                })}
              </InspectorSection>

              {/* Real Output / Input Preview Section */}
              <InspectorSection
                key={`preview-${node.id}-${previewFiles.length > 0 ? "has" : "empty"}`}
                title={
                  node.data.kind === "file_input"
                    ? "源文件预览"
                    : "节点输出预览"
                }
                defaultOpen={previewFiles.length > 0}
              >
                {previewFiles.length === 0 ? (
                  <div
                    className="text-[11px] leading-relaxed"
                    style={{ color: "var(--mac-ink-3)" }}
                  >
                    {node.data.kind === "file_input"
                      ? "上传真实文件后，将在此展示文件元数据与封面/音视频预览。"
                      : "运行工作流或测试此节点后，将在此展示该节点的真实输出文件元数据与预览。"}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {/* Real Processing I/O Summary (Inputs -> Outputs, Duration, Total Size) */}
                    {runtime && runtime.outputs && runtime.outputs.length > 0 && (
                      <div
                        className="tabular-nums space-y-1 rounded-[6px] p-2 text-[11px]"
                        style={{
                          background: "var(--mac-surface)",
                          border: "1px solid var(--mac-divider)",
                        }}
                      >
                        {runtime.inputs && runtime.inputs.length > 0 && (
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className="shrink-0"
                              style={{ color: "var(--mac-ink-3)" }}
                            >
                              输入 ({runtime.inputs.length})
                            </span>
                            <span
                              className="truncate font-medium"
                              style={{ color: "var(--mac-ink-2)" }}
                              title={runtime.inputs
                                .map((f) => f.name)
                                .join("、")}
                            >
                              {runtime.inputs.map((f) => f.name).join("、")}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="shrink-0"
                            style={{ color: "var(--mac-ink-3)" }}
                          >
                            输出 ({runtime.outputs.length})
                          </span>
                          <span
                            className="font-medium"
                            style={{ color: "var(--mac-ink-1)" }}
                          >
                            {fmtBytes(
                              runtime.outputs.reduce(
                                (sum, f) => sum + (f.meta.size_bytes || 0),
                                0,
                              ),
                            )}
                            {runtime.elapsedSec !== undefined
                              ? ` · 用时 ${runtime.elapsedSec}s`
                              : ""}
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="divide-y divide-[var(--mac-divider)]">
                      {previewFiles.map((f, idx) => {
                        const inputImg =
                          runtime?.inputs?.[idx] &&
                          IMAGE_EXTS.has(
                            runtime.inputs[idx].meta.ext.toLowerCase(),
                          ) &&
                          runtime.inputs[idx].file_id !== f.file_id
                            ? runtime.inputs[idx]
                            : undefined;
                        return (
                          <FilePreviewBlock
                            key={f.file_id}
                            file={f}
                            downloadName={runtime?.outputNameMap?.[f.file_id] || f.name}
                            compareBeforeImage={inputImg}
                            onQuickLook={onQuickLookFile}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </InspectorSection>

              {/* Advanced */}
              <InspectorSection title="高级" defaultOpen={false}>
                <div>
                  <label
                    htmlFor={`${idPrefix}-node-id`}
                    className="mb-1 block text-[11px]"
                    style={{ color: "var(--mac-ink-2)" }}
                  >
                    标识符
                  </label>
                  <input
                    id={`${idPrefix}-node-id`}
                    name="node-id"
                    type="text"
                    readOnly
                    autoComplete="off"
                    spellCheck={false}
                    value={node.id}
                    className="mac-field h-[24px] w-full px-2 font-mono text-[11px] opacity-70"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`${idPrefix}-node-notes`}
                    className="mb-1 block text-[11px]"
                    style={{ color: "var(--mac-ink-2)" }}
                  >
                    备注
                  </label>
                  <textarea
                    id={`${idPrefix}-node-notes`}
                    name="node-notes"
                    autoComplete="off"
                    rows={2}
                    value={String(node.data.notes || "")}
                    onChange={(e) => onUpdateNotes(node.id, e.target.value)}
                    placeholder="添加节点备注…"
                    className="mac-field w-full resize-none px-2 py-1 text-[11.5px]"
                  />
                </div>
              </InspectorSection>
            </div>

            {/* Bottom Action Strip */}
            <div
              className="flex shrink-0 items-center gap-1.5 px-3 py-2"
              style={{
                background: "var(--mac-inspector-header)",
                borderTop: "1px solid var(--mac-divider)",
              }}
            >
              <button
                type="button"
                onClick={() => onDuplicate(node.id)}
                className="mac-push-btn inline-flex h-[30px] flex-1 cursor-pointer items-center justify-center gap-1.5 text-[11.5px] font-medium"
                title="复制节点 (Ctrl + D)"
              >
                <Copy size={12} strokeWidth={1.75} aria-hidden="true" />
                复制
              </button>
              <button
                type="button"
                onClick={() => onToggleDisable(node.id)}
                className="mac-push-btn inline-flex h-[30px] flex-1 cursor-pointer items-center justify-center gap-1.5 text-[11.5px] font-medium"
                title={node.data.disabled ? "启用节点" : "禁用节点"}
              >
                <Power size={12} strokeWidth={1.75} aria-hidden="true" />
                {node.data.disabled ? "启用" : "禁用"}
              </button>
              <button
                type="button"
                onClick={() => onDelete(node.id)}
                className="mac-push-btn inline-flex h-[30px] cursor-pointer items-center justify-center gap-1 px-2.5 text-[11.5px] font-medium hover:!border-[var(--mac-red-border)] hover:!text-[var(--mac-red)]"
                title="删除节点 (Delete)"
              >
                <Trash2 size={12} strokeWidth={1.75} aria-hidden="true" />
                删除
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
};

export const WorkflowInspector = React.memo(WorkflowInspectorImpl);
