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
  const { enqueueTasks, health } = useAppStore();
  const segments = ZONE_ACTIONS[zone];
  const [action, setAction] = useState<ActionId>(segments[0].id);
  const [files, setFiles] = useState<UploadedFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Action-specific options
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

  useEffect(() => {
    setAction(ZONE_ACTIONS[zone][0].id);
    setFiles([]);
    setErrMsg(null);
    if (zone === "doc-images") setOutputName("images_combined.pdf");
    if (zone === "doc-pdf") setOutputName("merged_document.pdf");
  }, [zone]);

  const switchAction = (next: ActionId) => {
    setAction(next);
    setFiles([]);
    setErrMsg(null);
  };

  const handleStart = async () => {
    if (files.length === 0) return;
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
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "提交任务失败");
    } finally {
      setBusy(false);
    }
  };

  const dropCfg = {
    "pdf-merge": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      label: "拖入多个 PDF 文档，按顺序合二为一",
      hint: "至少选择 2 份 PDF，支持批量载入与无损合并",
      tags: ["PDF", "多文件合并"],
    },
    "pdf-split": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: false,
      label: "拖入单个 PDF 文档，进行页面整理",
      hint: "支持逐页拆分打包、按页码范围提取、剔除多余页或旋转方向",
      tags: ["逐页拆分", "提取页码", "删除/旋转"],
    },
    "pdf-compress": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      label: "拖入 PDF 文档，智能瘦身压缩体积",
      hint: "重采样内嵌图片并清理冗余对象，显著降低文件大小",
      tags: ["PDF", "三档压缩强度"],
    },
    "word-to-pdf": {
      accept: ".doc,.docx",
      extensions: ["doc", "docx"],
      multiple: true,
      label: "拖入 Word 文档，转换为高保真 PDF",
      hint: "基于 LibreOffice 渲染管线，完整保留字体、段落、页眉页脚与表格样式",
      tags: ["DOCX", "DOC", "批量并发"],
    },
    "pdf-to-word": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      label: "拖入 PDF 文档，还原为可编辑 Word",
      hint: "智能识别版面结构、表格边框与内嵌插图，输出标准 .docx 文档",
      tags: ["PDF → DOCX", "保留图文排版"],
    },
    "ppt-to-pdf": {
      accept: ".ppt,.pptx",
      extensions: ["ppt", "pptx"],
      multiple: true,
      label: "拖入 PPT 演示文稿，导出高保真 PDF",
      hint: "精准还原幻灯片画幅比例、矢量图形与中文字体，支持批量转换",
      tags: ["PPTX", "PPT", "原版画幅"],
    },
    "pdf-to-ppt": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      label: "拖入 PDF 文档，转换为 PowerPoint 幻灯片",
      hint: "可选 100% 不跑版高清视图模式，或可编辑图文重建模式",
      tags: ["PDF → PPTX", "200/300 DPI"],
    },
    "images-to-pdf": {
      accept: ".png,.jpg,.jpeg,.webp,.bmp",
      extensions: ["png", "jpg", "jpeg", "webp", "bmp"],
      multiple: true,
      label: "拖入多张图片，按顺序合成为 PDF",
      hint: "自动适配画幅并保持高清画质，适合扫描件与作品集归档",
      tags: ["PNG", "JPG", "WEBP", "BMP"],
    },
    "pdf-to-images": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      label: "拖入 PDF 文档，导出高清逐页图或长图",
      hint: "支持无损 PNG / 轻量 JPG，可一键纵向拼接为整页长图",
      tags: ["PNG", "JPG", "长图拼接"],
    },
  }[action];

  const needsLibreOffice =
    (action === "word-to-pdf" || action === "ppt-to-pdf") &&
    health &&
    !health.dependencies.libreoffice.available;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <SegmentedControl options={segments} value={action} onChange={switchAction} />
      </div>

      {needsLibreOffice && (
        <div className="animate-float-in rounded-2xl border border-amber-700/20 bg-amber-500/10 px-5 py-3.5 text-[13px] text-amber-900 dark:text-amber-200">
          未检测到 LibreOffice：Word / PPT 转 PDF 需要 LibreOffice 渲染引擎，请在右上角「引擎与偏好」中检查路径。
        </div>
      )}

      <GlassStage className="p-7 sm:p-9">
        <div key={action} className="animate-stage-morph">
          <FileDropzone
            accept={dropCfg.accept}
            extensions={dropCfg.extensions}
            multiple={dropCfg.multiple}
            label={dropCfg.label}
            hint={dropCfg.hint}
            formatTags={dropCfg.tags}
            files={files}
            onFilesChange={setFiles}
          />
        </div>

        {/* Progressive Disclosure Control Bar */}
        {files.length > 0 && (
          <div
            className="animate-float-in mt-7 flex flex-wrap items-center justify-between gap-4 pt-6"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            <div className="flex flex-wrap items-center gap-4">
              {(action === "pdf-merge" || action === "images-to-pdf") && (
                <label className="inline-flex items-center gap-2.5 text-[13px]">
                  <span style={{ color: "var(--ink-secondary)" }}>输出文件名</span>
                  <input
                    type="text"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    className="mac-input w-56 rounded-full px-4 py-1.5 text-[12.5px]"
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
                      { value: "visual", label: "高保真视图（不跑版）" },
                      { value: "editable", label: "可编辑图文重建" },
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
                <span className="text-[13px]" style={{ color: "var(--ink-secondary)" }}>
                  本地并发引擎就绪 · 保持原始版式输出
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={(action === "pdf-merge" && files.length < 2) || busy}
              onClick={() => void handleStart()}
              className="btn-espresso inline-flex cursor-pointer items-center gap-2 rounded-full px-7 py-2.5 text-[13.5px] font-medium"
            >
              <span>{busy ? "正在提交..." : `开始处理 (${files.length})`}</span>
              <ArrowRight size={15} />
            </button>
          </div>
        )}

        {errMsg && (
          <div className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/8 px-4 py-2.5 text-[12.5px] text-red-700 dark:text-red-300">
            {errMsg}
          </div>
        )}
      </GlassStage>
    </div>
  );
};
