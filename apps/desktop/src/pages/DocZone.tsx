import React, { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import {
  batchConvertDocs,
  compressPdfs,
  imagesToPdf,
  mergePdfs,
  organizePdf,
  UploadedFile,
} from "../api/client";
import { FileDropzone } from "../components/FileDropzone";
import { JobStatusPanel } from "../components/JobStatusPanel";
import { GlassStage } from "../components/ui/GlassStage";
import { MacSelect } from "../components/ui/MacSelect";
import { MacToggle } from "../components/ui/MacToggle";
import { SegmentedControl, SegmentOption } from "../components/ui/SegmentedControl";
import { useAppStore } from "../stores/useAppStore";

export type DocZoneId = "doc-pdf" | "doc-word" | "doc-ppt" | "doc-images";

type ActionId =
  | "pdf-merge"
  | "pdf-split"
  | "pdf-compress"
  | "word-to-pdf"
  | "pdf-to-word"
  | "ppt-to-pdf"
  | "pdf-to-ppt"
  | "images-to-pdf"
  | "pdf-to-images";

const ZONE_ACTIONS: Record<DocZoneId, SegmentOption<ActionId>[]> = {
  "doc-pdf": [
    { id: "pdf-merge", label: "合并 PDF" },
    { id: "pdf-split", label: "拆分 · 删除 · 旋转" },
    { id: "pdf-compress", label: "体积压缩" },
  ],
  "doc-word": [
    { id: "word-to-pdf", label: "Word → PDF" },
    { id: "pdf-to-word", label: "PDF → Word" },
  ],
  "doc-ppt": [
    { id: "ppt-to-pdf", label: "PPT → PDF" },
    { id: "pdf-to-ppt", label: "PDF → PPT" },
  ],
  "doc-images": [
    { id: "images-to-pdf", label: "图片 → PDF" },
    { id: "pdf-to-images", label: "PDF → 高清图片 / 长图" },
  ],
};

interface DocZoneProps {
  zone: DocZoneId;
}

export const DocZone: React.FC<DocZoneProps> = ({ zone }) => {
  const { enqueueTasks, health, pendingAction, consumePendingAction } = useAppStore();
  const segments = ZONE_ACTIONS[zone];
  const [action, setAction] = useState<ActionId>(segments[0].id);
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [recentTaskIds, setRecentTaskIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Action-specific parameters
  const [outputName, setOutputName] = useState("merged_document.pdf");
  const [orgMode, setOrgMode] = useState<"every_page" | "ranges" | "delete" | "rotate">(
    "every_page",
  );
  const [ranges, setRanges] = useState("1-3");
  const [rotateAngle, setRotateAngle] = useState(90);
  const [compressLevel, setCompressLevel] = useState<"low" | "medium" | "high">("medium");
  const [pptxMode, setPptxMode] = useState<"visual" | "editable">("visual");
  const [imgFormat, setImgFormat] = useState<"png" | "jpg">("png");
  const [dpi, setDpi] = useState<number>(200);
  const [longImage, setLongImage] = useState<boolean>(false);

  // Sync zone changes & Spotlight direct-jump sub-actions
  useEffect(() => {
    const validIds = new Set(ZONE_ACTIONS[zone].map((s) => s.id));
    const target = consumePendingAction();
    if (target && validIds.has(target as ActionId)) {
      setAction(target as ActionId);
    } else {
      setAction(ZONE_ACTIONS[zone][0].id);
    }
    setFiles([]);
    setRecentTaskIds([]);
    setErrMsg(null);
    if (zone === "doc-images") setOutputName("images_combined.pdf");
    if (zone === "doc-pdf") setOutputName("merged_document.pdf");
  }, [zone, pendingAction, consumePendingAction]);

  const switchAction = (next: ActionId) => {
    setAction(next);
    setFiles([]);
    setRecentTaskIds([]);
    setErrMsg(null);
  };

  const handleStart = async () => {
    if (files.length === 0) return;
    if (action === "pdf-merge" && files.length < 2) {
      setErrMsg("合并 PDF 需要至少导入 2 个文件");
      return;
    }
    setBusy(true);
    setErrMsg(null);
    try {
      const fileIds = files.map((f) => f.file_id);
      let tasks;
      if (action === "pdf-merge") {
        tasks = await mergePdfs({ file_ids: fileIds, output_name: outputName });
      } else if (action === "pdf-split") {
        tasks = await organizePdf({
          file_id: files[0].file_id,
          mode: orgMode,
          ranges,
          rotate_angle: rotateAngle,
        });
      } else if (action === "pdf-compress") {
        tasks = await compressPdfs({ file_ids: fileIds, level: compressLevel });
      } else if (action === "word-to-pdf" || action === "ppt-to-pdf") {
        tasks = await batchConvertDocs({ file_ids: fileIds, target_format: "pdf" });
      } else if (action === "pdf-to-word") {
        tasks = await batchConvertDocs({ file_ids: fileIds, target_format: "docx" });
      } else if (action === "pdf-to-ppt") {
        tasks = await batchConvertDocs({
          file_ids: fileIds,
          target_format: "pptx",
          pptx_mode: pptxMode,
          dpi,
        });
      } else if (action === "pdf-to-images") {
        tasks = await batchConvertDocs({
          file_ids: fileIds,
          target_format: imgFormat,
          dpi,
          long_image: longImage,
        });
      } else {
        tasks = await imagesToPdf({ file_ids: fileIds, output_name: outputName });
      }
      enqueueTasks(tasks);
      setRecentTaskIds(tasks.map((t) => t.task_id));
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "提交任务失败，请检查文件或本地引擎状态");
    } finally {
      setBusy(false);
    }
  };

  const dropCfg = {
    "pdf-merge": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      reorderable: true,
      maxFiles: 20,
      maxFileSizeMB: 200,
      label: "点击或拖入多个 PDF 文件",
      hint: "至少选择 2 个 PDF，支持拖拽调整合并顺序与点击预览",
      tags: ["PDF"],
      cta: files.length > 0 ? `开始合并 (${files.length})` : "开始合并",
    },
    "pdf-split": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: false,
      reorderable: false,
      maxFiles: 1,
      maxFileSizeMB: 200,
      label: "点击或拖入单个 PDF 文件",
      hint: "支持逐页拆分打包、提取指定页码、删除多余页或旋转页面",
      tags: ["PDF"],
      cta: "开始处理",
    },
    "pdf-compress": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      reorderable: false,
      maxFiles: 20,
      maxFileSizeMB: 200,
      label: "点击或拖入需要压缩的 PDF 文件",
      hint: "智能重采样内嵌图片并优化结构，支持多文件批量压缩",
      tags: ["PDF"],
      cta: `开始压缩 (${files.length})`,
    },
    "word-to-pdf": {
      accept: ".doc,.docx",
      extensions: ["doc", "docx"],
      multiple: true,
      reorderable: false,
      maxFiles: 20,
      maxFileSizeMB: 150,
      label: "点击或拖入 Word 文档",
      hint: "高保真转换为 PDF，保留原有字体、表格与段落排版",
      tags: ["DOCX", "DOC"],
      cta: `转为 PDF (${files.length})`,
    },
    "pdf-to-word": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      reorderable: false,
      maxFiles: 20,
      maxFileSizeMB: 200,
      label: "点击或拖入 PDF 文档",
      hint: "智能还原段落、表格与图片，输出可编辑 Word (.docx)",
      tags: ["PDF"],
      cta: `转为 Word (${files.length})`,
    },
    "ppt-to-pdf": {
      accept: ".ppt,.pptx",
      extensions: ["ppt", "pptx"],
      multiple: true,
      reorderable: false,
      maxFiles: 20,
      maxFileSizeMB: 200,
      label: "点击或拖入 PPT 演示文稿",
      hint: "完整还原幻灯片画幅比例与中文字体，支持批量转换",
      tags: ["PPTX", "PPT"],
      cta: `转为 PDF (${files.length})`,
    },
    "pdf-to-ppt": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      reorderable: false,
      maxFiles: 20,
      maxFileSizeMB: 200,
      label: "点击或拖入 PDF 文档",
      hint: "支持高清视图不跑版模式与可编辑图文重建模式",
      tags: ["PDF"],
      cta: `转为 PPT (${files.length})`,
    },
    "images-to-pdf": {
      accept: ".png,.jpg,.jpeg,.webp,.bmp",
      extensions: ["png", "jpg", "jpeg", "webp", "bmp"],
      multiple: true,
      reorderable: true,
      maxFiles: 50,
      maxFileSizeMB: 50,
      label: "点击或拖入多张图片",
      hint: "支持拖拽调整图片顺序，一键合成为高清 PDF",
      tags: ["PNG", "JPG", "WEBP", "BMP"],
      cta: `合成 PDF (${files.length})`,
    },
    "pdf-to-images": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      reorderable: false,
      maxFiles: 10,
      maxFileSizeMB: 200,
      label: "点击或拖入 PDF 文档",
      hint: "支持逐页导出高清 PNG / JPG，或纵向拼接为单张长图",
      tags: ["PDF"],
      cta: `导出图片 (${files.length})`,
    },
  }[action];

  const needsLibreOffice =
    (action === "word-to-pdf" || action === "ppt-to-pdf") &&
    health &&
    !health.dependencies.libreoffice.available;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-4">
        <SegmentedControl options={segments} value={action} onChange={switchAction} />
      </div>

      {needsLibreOffice && (
        <div className="animate-float-in rounded-2xl border border-amber-700/20 bg-amber-500/10 px-4 py-3 text-[12.5px] text-amber-900 dark:text-amber-200">
          未检测到 LibreOffice：若本机未安装 Office / WPS，请前往右上角「偏好与引擎设置」配置 LibreOffice 路径。
        </div>
      )}

      <GlassStage className="p-5 sm:p-8">
        <div key={action} className="animate-stage-morph">
          <FileDropzone
            accept={dropCfg.accept}
            extensions={dropCfg.extensions}
            multiple={dropCfg.multiple}
            reorderable={dropCfg.reorderable}
            maxFiles={dropCfg.maxFiles}
            maxFileSizeMB={dropCfg.maxFileSizeMB}
            emblemKind={
              zone === "doc-word"
                ? "word"
                : zone === "doc-ppt"
                  ? "ppt"
                  : zone === "doc-images"
                    ? "images"
                    : "pdf"
            }
            label={dropCfg.label}
            hint={dropCfg.hint}
            formatTags={dropCfg.tags}
            files={files}
            onFilesChange={setFiles}
          />
        </div>

        {/* Progressive Disclosure Action Bar */}
        {files.length > 0 && (
          <div
            className="animate-float-in mt-6 flex flex-col gap-4 pt-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            <div className="flex flex-wrap items-center gap-3.5">
              {(action === "pdf-merge" || action === "images-to-pdf") && (
                <label className="inline-flex items-center gap-2 text-[13px]">
                  <span style={{ color: "var(--ink-secondary)" }}>输出名称</span>
                  <input
                    type="text"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    className="mac-input w-48 rounded-full px-3.5 py-1.5 text-[12.5px] sm:w-56"
                  />
                </label>
              )}

              {action === "pdf-split" && (
                <>
                  <MacSelect
                    label="操作"
                    value={orgMode}
                    onChange={(v) =>
                      setOrgMode(v as "every_page" | "ranges" | "delete" | "rotate")
                    }
                    options={[
                      { value: "every_page", label: "逐页拆分 (ZIP)" },
                      { value: "ranges", label: "按页码范围提取" },
                      { value: "delete", label: "删除指定页码" },
                      { value: "rotate", label: "旋转指定页码" },
                    ]}
                  />
                  {orgMode !== "every_page" && (
                    <label className="inline-flex items-center gap-2 text-[13px]">
                      <span style={{ color: "var(--ink-secondary)" }}>页码</span>
                      <input
                        type="text"
                        value={ranges}
                        onChange={(e) => setRanges(e.target.value)}
                        placeholder="如 1-3, 5"
                        className="mac-input tabular-nums w-32 rounded-full px-3.5 py-1.5 text-[12.5px]"
                      />
                    </label>
                  )}
                  {orgMode === "rotate" && (
                    <MacSelect
                      label="角度"
                      value={rotateAngle}
                      onChange={(v) => setRotateAngle(Number(v))}
                      options={[
                        { value: 90, label: "顺时针 90°" },
                        { value: 180, label: "180°" },
                        { value: 270, label: "逆时针 90°" },
                      ]}
                    />
                  )}
                </>
              )}

              {action === "pdf-compress" && (
                <MacSelect
                  label="压缩级别"
                  value={compressLevel}
                  onChange={(v) => setCompressLevel(v as "low" | "medium" | "high")}
                  options={[
                    { value: "low", label: "轻度 · 清晰优先" },
                    { value: "medium", label: "均衡 · 推荐" },
                    { value: "high", label: "强力 · 极致瘦身" },
                  ]}
                />
              )}

              {action === "pdf-to-ppt" && (
                <>
                  <MacSelect
                    label="模式"
                    value={pptxMode}
                    onChange={(v) => setPptxMode(v as "visual" | "editable")}
                    options={[
                      { value: "visual", label: "高保真视图" },
                      { value: "editable", label: "可编辑图文" },
                    ]}
                  />
                  <MacSelect
                    label="清晰度"
                    value={dpi}
                    onChange={(v) => setDpi(Number(v))}
                    options={[
                      { value: 150, label: "150 DPI" },
                      { value: 200, label: "200 DPI" },
                      { value: 300, label: "300 DPI" },
                    ]}
                  />
                </>
              )}

              {action === "pdf-to-images" && (
                <>
                  <MacSelect
                    label="格式"
                    value={imgFormat}
                    onChange={(v) => setImgFormat(v as "png" | "jpg")}
                    options={[
                      { value: "png", label: "PNG 无损" },
                      { value: "jpg", label: "JPG 轻量" },
                    ]}
                  />
                  <MacToggle
                    checked={longImage}
                    onChange={setLongImage}
                    label="拼接为单张长图"
                  />
                </>
              )}

              {(action === "word-to-pdf" ||
                action === "ppt-to-pdf" ||
                action === "pdf-to-word") && (
                <span className="text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
                  本地并发引擎处理 · 保留原始排版
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={(action === "pdf-merge" && files.length < 2) || busy}
              onClick={() => void handleStart()}
              className="btn-espresso inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full px-6 py-2.5 text-[13.5px] font-medium sm:w-auto"
            >
              <span>{busy ? "正在提交..." : dropCfg.cta}</span>
              <ArrowRight size={15} />
            </button>
          </div>
        )}

        {action === "pdf-merge" && files.length === 1 && (
          <div className="mt-3 text-[12px]" style={{ color: "var(--ink-muted)" }}>
            再添加至少 1 个 PDF 文件即可开始合并。
          </div>
        )}

        {errMsg && (
          <div className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/8 px-4 py-2.5 text-[12.5px] text-red-700 dark:text-red-300">
            {errMsg}
          </div>
        )}

        <JobStatusPanel
          taskIds={recentTaskIds}
          onReprocess={() => void handleStart()}
          onDismiss={() => setRecentTaskIds([])}
        />
      </GlassStage>
    </div>
  );
};
