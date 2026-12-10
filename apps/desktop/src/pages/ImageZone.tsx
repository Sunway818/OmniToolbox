import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, ImagePlus, Loader2 } from "lucide-react";
import {
  compressImages,
  convertImages,
  imagesToPdf,
  ocrExtract,
  OcrOutputFormat,
  PdfPageSizeMode,
  resizeRotateImages,
  UploadedFile,
  uploadFiles,
  watermarkImages,
} from "../api/client";
import { FileDropzone, type FilesStateUpdate } from "../components/FileDropzone";
import { JobStatusPanel } from "../components/JobStatusPanel";
import { GlassStage } from "../components/ui/GlassStage";
import { MacSelect } from "../components/ui/MacSelect";
import { MacToggle } from "../components/ui/MacToggle";
import { useAppStore } from "../stores/useAppStore";

const EMPTY_FILES: UploadedFile[] = [];
const EMPTY_TASK_IDS: string[] = [];

export type ImageZoneId =
  | "img-compress"
  | "img-convert"
  | "img-resize"
  | "img-watermark"
  | "img-pdf"
  | "img-ocr";

interface ImageZoneProps {
  zone: ImageZoneId;
}

export const ImageZone: React.FC<ImageZoneProps> = ({ zone }) => {
  const bucket = `img:${zone}`;
  const enqueueTasks = useAppStore((s) => s.enqueueTasks);
  const health = useAppStore((s) => s.health);
  const files = useAppStore((s) => s.zoneFiles[bucket] ?? EMPTY_FILES);
  const recentTaskIds = useAppStore(
    (s) => s.zoneRecentTaskIds[bucket] ?? EMPTY_TASK_IDS,
  );
  const wmLogoFile = useAppStore(
    (s) => s.zoneLogos["img:img-watermark:logo"] ?? null,
  );
  const savedParams = useAppStore((s) => s.zoneParams[bucket]);
  const setZoneFiles = useAppStore((s) => s.setZoneFiles);
  const setZoneRecentTaskIds = useAppStore((s) => s.setZoneRecentTaskIds);
  const setZoneLogo = useAppStore((s) => s.setZoneLogo);
  const patchZoneParams = useAppStore((s) => s.patchZoneParams);

  const setFiles = useCallback(
    (next: FilesStateUpdate) => setZoneFiles(bucket, next),
    [bucket, setZoneFiles],
  );
  const setRecentTaskIds = useCallback(
    (ids: string[]) => setZoneRecentTaskIds(bucket, ids),
    [bucket, setZoneRecentTaskIds],
  );

  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Compress params
  const [compressPreset, setCompressPreset] = useState<
    "light" | "balanced" | "extreme" | "custom"
  >((savedParams?.compressPreset as "light" | "balanced" | "extreme" | "custom") || "balanced");
  const [quality, setQuality] = useState(
    typeof savedParams?.quality === "number" ? savedParams.quality : 80,
  );
  const [stripExif, setStripExif] = useState(
    typeof savedParams?.stripExif === "boolean" ? savedParams.stripExif : true,
  );

  // Convert params
  const [targetFormat, setTargetFormat] = useState<
    "jpg" | "png" | "webp" | "bmp" | "ico"
  >((savedParams?.targetFormat as "jpg" | "png" | "webp" | "bmp" | "ico") || "webp");
  const [bgColor, setBgColor] = useState(
    typeof savedParams?.bgColor === "string" ? savedParams.bgColor : "#FFFFFF",
  );

  // Resize & Rotate params
  const [resizeMode, setResizeMode] = useState<"percent" | "exact">(
    (savedParams?.resizeMode as "percent" | "exact") || "percent",
  );
  const [percent, setPercent] = useState(
    typeof savedParams?.percent === "number" ? savedParams.percent : 50,
  );
  const [targetWidth, setTargetWidth] = useState<string>(
    typeof savedParams?.targetWidth === "string" ? savedParams.targetWidth : "1920",
  );
  const [targetHeight, setTargetHeight] = useState<string>(
    typeof savedParams?.targetHeight === "string" ? savedParams.targetHeight : "",
  );
  const [keepAspect, setKeepAspect] = useState(
    typeof savedParams?.keepAspect === "boolean" ? savedParams.keepAspect : true,
  );
  const [rotateAngle, setRotateAngle] = useState(
    typeof savedParams?.rotateAngle === "number" ? savedParams.rotateAngle : 0,
  );

  // Watermark params
  const [wmMode, setWmMode] = useState<"text" | "image">(
    (savedParams?.wmMode as "text" | "image") || "text",
  );
  const [wmText, setWmText] = useState(
    typeof savedParams?.wmText === "string"
      ? savedParams.wmText
      : "OmniToolbox · 仅供内部使用",
  );
  const [wmPosition, setWmPosition] = useState<
    "tile" | "center" | "top_left" | "top_right" | "bottom_left" | "bottom_right"
  >(
    (savedParams?.wmPosition as
      | "tile"
      | "center"
      | "top_left"
      | "top_right"
      | "bottom_left"
      | "bottom_right") || "tile",
  );
  const [wmOpacity, setWmOpacity] = useState(
    typeof savedParams?.wmOpacity === "number" ? savedParams.wmOpacity : 0.28,
  );
  const [wmFontSize, setWmFontSize] = useState(
    typeof savedParams?.wmFontSize === "number" ? savedParams.wmFontSize : 32,
  );
  const [wmAngle, setWmAngle] = useState(
    typeof savedParams?.wmAngle === "number" ? savedParams.wmAngle : -30,
  );
  const [wmColor, setWmColor] = useState(
    typeof savedParams?.wmColor === "string" ? savedParams.wmColor : "#1D1D1F",
  );
  const [logoUploading, setLogoUploading] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  // Images -> PDF params
  const [outputName, setOutputName] = useState(
    typeof savedParams?.outputName === "string"
      ? savedParams.outputName
      : "images_combined.pdf",
  );
  const [pdfPageSize, setPdfPageSize] = useState<PdfPageSizeMode>(
    (savedParams?.pdfPageSize as PdfPageSizeMode) || "a4",
  );

  // Image OCR params
  const [ocrFormat, setOcrFormat] = useState<OcrOutputFormat>(
    (savedParams?.ocrFormat as OcrOutputFormat) || "txt",
  );
  const [ocrMerge, setOcrMerge] = useState<boolean>(
    typeof savedParams?.ocrMerge === "boolean" ? savedParams.ocrMerge : false,
  );
  const [ocrOutputName, setOcrOutputName] = useState<string>(
    typeof savedParams?.ocrOutputName === "string"
      ? savedParams.ocrOutputName
      : "ocr_result",
  );

  // Save non-secret params back to session store so switching zones/studios preserves choices
  useEffect(() => {
    patchZoneParams(bucket, {
      compressPreset,
      quality,
      stripExif,
      targetFormat,
      bgColor,
      resizeMode,
      percent,
      targetWidth,
      targetHeight,
      keepAspect,
      rotateAngle,
      wmMode,
      wmText,
      wmPosition,
      wmOpacity,
      wmFontSize,
      wmAngle,
      wmColor,
      outputName,
      pdfPageSize,
      ocrFormat,
      ocrMerge,
      ocrOutputName,
    });
  }, [
    bucket,
    patchZoneParams,
    compressPreset,
    quality,
    stripExif,
    targetFormat,
    bgColor,
    resizeMode,
    percent,
    targetWidth,
    targetHeight,
    keepAspect,
    rotateAngle,
    wmMode,
    wmText,
    wmPosition,
    wmOpacity,
    wmFontSize,
    wmAngle,
    wmColor,
    outputName,
    pdfPageSize,
    ocrFormat,
    ocrMerge,
    ocrOutputName,
  ]);

  useEffect(() => {
    setErrMsg(null);
  }, [zone]);

  const handleUploadLogo = async (raw: FileList | null) => {
    if (!raw || raw.length === 0) return;
    setLogoUploading(true);
    setErrMsg(null);
    try {
      const uploaded = await uploadFiles([raw[0]]);
      if (uploaded[0]) setZoneLogo("img:img-watermark:logo", uploaded[0]);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "上传 Logo 图片失败");
    } finally {
      setLogoUploading(false);
    }
  };

  const handleStart = async () => {
    if (files.length === 0) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const fileIds = files.map((f) => f.file_id);
      let tasks;
      if (zone === "img-compress") {
        tasks = await compressImages({
          file_ids: fileIds,
          preset: compressPreset,
          quality,
          strip_exif: stripExif,
        });
      } else if (zone === "img-convert") {
        tasks = await convertImages({
          file_ids: fileIds,
          target_format: targetFormat,
          quality,
          bg_color: bgColor,
        });
      } else if (zone === "img-resize") {
        tasks = await resizeRotateImages({
          file_ids: fileIds,
          mode: resizeMode,
          percent,
          width: targetWidth.trim() ? Number(targetWidth) : null,
          height: targetHeight.trim() ? Number(targetHeight) : null,
          keep_aspect: keepAspect,
          rotate_angle: rotateAngle,
        });
      } else if (zone === "img-watermark") {
        if (wmMode === "image" && !wmLogoFile) {
          setErrMsg("请先上传水印 Logo 图片");
          setBusy(false);
          return;
        }
        tasks = await watermarkImages({
          file_ids: fileIds,
          mode: wmMode,
          text: wmText,
          watermark_file_id: wmLogoFile?.file_id ?? null,
          position: wmPosition,
          opacity: wmOpacity,
          font_size: wmFontSize,
          angle: wmAngle,
          color: wmColor,
        });
      } else if (zone === "img-ocr") {
        tasks = await ocrExtract({
          file_ids: fileIds,
          output_format: ocrFormat,
          merge_output: ocrMerge && fileIds.length > 1,
          output_name: ocrOutputName,
        });
      } else {
        tasks = await imagesToPdf({
          file_ids: fileIds,
          output_name: outputName,
          page_size: pdfPageSize,
        });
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
    "img-compress": {
      label: "点击或拖入需要压缩瘦身的图片",
      hint: "支持多张图片批量压缩，可一键清除 EXIF 拍摄设备与定位隐私信息",
      cta: `批量压缩 (${files.length})`,
      reorderable: false,
    },
    "img-convert": {
      label: "点击或拖入需要转换格式的图片",
      hint: "支持 JPG / PNG / WebP / BMP / ICO 批量互转，透明底转 JPG 自动补白底",
      cta: `转为 ${targetFormat.toUpperCase()} (${files.length})`,
      reorderable: false,
    },
    "img-resize": {
      label: "点击或拖入需要缩放或旋转的图片",
      hint: "支持按百分比或目标像素等比缩放，同时支持顺时针 90°/180°/270° 旋转",
      cta: `开始缩放与旋转 (${files.length})`,
      reorderable: false,
    },
    "img-watermark": {
      label: "点击或拖入需要加水印的图片",
      hint: "支持中文文字斜向平铺/定位水印与自定义透明 Logo 图片水印",
      cta: `添加水印 (${files.length})`,
      reorderable: false,
    },
    "img-pdf": {
      label: "点击或拖入多张图片合成 PDF",
      hint: "支持拖拽调整顺序与 Ctrl+V 粘贴，默认自动统一标准 A4 页面尺寸并居中适配",
      cta: `合成 PDF (${files.length})`,
      reorderable: true,
    },
    "img-ocr": {
      label: "点击、拖入或按 Ctrl+V 粘贴截图/照片",
      hint: "纯本地离线中英文文字识别，完成后可直接在卡片中一键复制全文或导出文档",
      cta: `开始识字 (${files.length})`,
      reorderable: true,
    },
  }[zone];

  const ocrMissing =
    zone === "img-ocr" &&
    health?.dependencies.ocr &&
    !health.dependencies.ocr.available;

  return (
    <div className="space-y-5">
      {ocrMissing && (
        <div className="animate-float-in rounded-2xl border border-amber-700/20 bg-amber-500/10 px-4 py-3 text-[12.5px] text-amber-900 dark:text-amber-200">
          未检测到离线 OCR 引擎（RapidOCR ONNX），请确认后端环境依赖已完整安装。
        </div>
      )}
      <GlassStage className="p-5 sm:p-8">
        <FileDropzone
          accept=".png,.jpg,.jpeg,.jfif,.webp,.bmp,.gif"
          extensions={["png", "jpg", "jpeg", "jfif", "webp", "bmp", "gif"]}
          multiple
          reorderable={dropCfg.reorderable}
          maxFiles={50}
          maxFileSizeMB={100}
          emblemKind="images"
          label={dropCfg.label}
          hint={dropCfg.hint}
          formatTags={["PNG", "JPG", "WEBP", "BMP"]}
          files={files}
          onFilesChange={setFiles}
        />

        {files.length > 0 && (
          <div
            className="animate-float-in mt-6 flex flex-col gap-4 pt-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
            style={{ borderTop: "1px solid var(--hairline)" }}
          >
            <div className="flex flex-wrap items-center gap-3.5">
              {zone === "img-compress" && (
                <>
                  <MacSelect
                    label="压缩档位"
                    value={compressPreset}
                    onChange={(v) =>
                      setCompressPreset(
                        v as "light" | "balanced" | "extreme" | "custom",
                      )
                    }
                    options={[
                      { value: "light", label: "轻度压缩 (画质优先)" },
                      { value: "balanced", label: "均衡压缩 (推荐)" },
                      { value: "extreme", label: "极限瘦身 (体积最小)" },
                      { value: "custom", label: "自定义质量" },
                    ]}
                  />
                  {compressPreset === "custom" && (
                    <label className="inline-flex items-center gap-2 text-[13px]">
                      <span style={{ color: "var(--ink-secondary)" }}>
                        质量 {quality}%
                      </span>
                      <input
                        type="range"
                        min={15}
                        max={98}
                        value={quality}
                        onChange={(e) => setQuality(Number(e.target.value))}
                        className="w-28 accent-[#007AFF]"
                      />
                    </label>
                  )}
                  <MacToggle
                    checked={stripExif}
                    onChange={setStripExif}
                    label="清除 EXIF 隐私信息"
                  />
                </>
              )}

              {zone === "img-convert" && (
                <>
                  <MacSelect
                    label="目标格式"
                    value={targetFormat}
                    onChange={(v) =>
                      setTargetFormat(v as "jpg" | "png" | "webp" | "bmp" | "ico")
                    }
                    options={[
                      { value: "webp", label: "WebP (现代网页高压缩)" },
                      { value: "jpg", label: "JPG (通用照片)" },
                      { value: "png", label: "PNG (无损透明)" },
                      { value: "ico", label: "ICO (Windows 多尺寸图标)" },
                      { value: "bmp", label: "BMP (无压缩位图)" },
                    ]}
                  />
                  {(targetFormat === "jpg" || targetFormat === "webp") && (
                    <label className="inline-flex items-center gap-2 text-[13px]">
                      <span style={{ color: "var(--ink-secondary)" }}>
                        质量 {quality}%
                      </span>
                      <input
                        type="range"
                        min={20}
                        max={100}
                        value={quality}
                        onChange={(e) => setQuality(Number(e.target.value))}
                        className="w-24 accent-[#007AFF]"
                      />
                    </label>
                  )}
                  {(targetFormat === "jpg" || targetFormat === "bmp") && (
                    <label className="inline-flex items-center gap-2 text-[13px]">
                      <span style={{ color: "var(--ink-secondary)" }}>透明底色</span>
                      <input
                        type="color"
                        value={bgColor}
                        onChange={(e) => setBgColor(e.target.value)}
                        className="h-7 w-7 cursor-pointer rounded-full border-0 bg-transparent"
                      />
                    </label>
                  )}
                </>
              )}

              {zone === "img-resize" && (
                <>
                  <MacSelect
                    label="缩放方式"
                    value={resizeMode}
                    onChange={(v) => setResizeMode(v as "percent" | "exact")}
                    options={[
                      { value: "percent", label: "按比例百分比" },
                      { value: "exact", label: "指定像素宽高" },
                    ]}
                  />
                  {resizeMode === "percent" ? (
                    <label className="inline-flex items-center gap-2 text-[13px]">
                      <span style={{ color: "var(--ink-secondary)" }}>
                        比例 {percent}%
                      </span>
                      <input
                        type="range"
                        min={10}
                        max={200}
                        step={5}
                        value={percent}
                        onChange={(e) => setPercent(Number(e.target.value))}
                        className="w-28 accent-[#007AFF]"
                      />
                    </label>
                  ) : (
                    <>
                      <label className="inline-flex items-center gap-1.5 text-[13px]">
                        <span style={{ color: "var(--ink-secondary)" }}>宽</span>
                        <input
                          type="number"
                          value={targetWidth}
                          onChange={(e) => setTargetWidth(e.target.value)}
                          placeholder="自动"
                          className="mac-input tabular-nums w-24 rounded-full px-3 py-1.5 text-[12.5px]"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-[13px]">
                        <span style={{ color: "var(--ink-secondary)" }}>高</span>
                        <input
                          type="number"
                          value={targetHeight}
                          onChange={(e) => setTargetHeight(e.target.value)}
                          placeholder="自动"
                          className="mac-input tabular-nums w-24 rounded-full px-3 py-1.5 text-[12.5px]"
                        />
                      </label>
                      <MacToggle
                        checked={keepAspect}
                        onChange={setKeepAspect}
                        label="保持宽高比"
                      />
                    </>
                  )}
                  <MacSelect
                    label="旋转"
                    value={rotateAngle}
                    onChange={(v) => setRotateAngle(Number(v))}
                    options={[
                      { value: 0, label: "不旋转 (0°)" },
                      { value: 90, label: "顺时针 90°" },
                      { value: 180, label: "旋转 180°" },
                      { value: 270, label: "逆时针 90° (270°)" },
                    ]}
                  />
                </>
              )}

              {zone === "img-watermark" && (
                <>
                  <MacSelect
                    label="水印类型"
                    value={wmMode}
                    onChange={(v) => setWmMode(v as "text" | "image")}
                    options={[
                      { value: "text", label: "文字水印" },
                      { value: "image", label: "Logo 图片水印" },
                    ]}
                  />
                  {wmMode === "text" ? (
                    <>
                      <label className="inline-flex items-center gap-2 text-[13px]">
                        <span style={{ color: "var(--ink-secondary)" }}>内容</span>
                        <input
                          type="text"
                          value={wmText}
                          onChange={(e) => setWmText(e.target.value)}
                          className="mac-input w-56 rounded-full px-3.5 py-1.5 text-[12.5px]"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-[13px]">
                        <span style={{ color: "var(--ink-secondary)" }}>字号</span>
                        <input
                          type="number"
                          min={12}
                          max={160}
                          value={wmFontSize}
                          onChange={(e) => setWmFontSize(Number(e.target.value))}
                          className="mac-input tabular-nums w-20 rounded-full px-3 py-1.5 text-[12.5px]"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-[13px]">
                        <span style={{ color: "var(--ink-secondary)" }}>颜色</span>
                        <input
                          type="color"
                          value={wmColor}
                          onChange={(e) => setWmColor(e.target.value)}
                          className="h-7 w-7 cursor-pointer rounded-full border-0 bg-transparent"
                        />
                      </label>
                    </>
                  ) : (
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={logoUploading}
                        onClick={() => logoInputRef.current?.click()}
                        className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium"
                      >
                        {logoUploading ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <ImagePlus size={13} />
                        )}
                        <span>{wmLogoFile ? wmLogoFile.name : "上传 Logo 图片"}</span>
                      </button>
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept=".png,.jpg,.jpeg,.webp"
                        className="hidden"
                        onChange={(e) => {
                          void handleUploadLogo(e.target.files);
                          e.target.value = "";
                        }}
                      />
                    </div>
                  )}

                  <MacSelect
                    label="位置"
                    value={wmPosition}
                    onChange={(v) =>
                      setWmPosition(
                        v as
                          | "tile"
                          | "center"
                          | "top_left"
                          | "top_right"
                          | "bottom_left"
                          | "bottom_right",
                      )
                    }
                    options={[
                      { value: "tile", label: "满屏斜向平铺" },
                      { value: "center", label: "正中央" },
                      { value: "bottom_right", label: "右下角" },
                      { value: "bottom_left", label: "左下角" },
                      { value: "top_right", label: "右上角" },
                      { value: "top_left", label: "左上角" },
                    ]}
                  />

                  <label className="inline-flex items-center gap-2 text-[13px]">
                    <span style={{ color: "var(--ink-secondary)" }}>
                      透明度 {Math.round(wmOpacity * 100)}%
                    </span>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={Math.round(wmOpacity * 100)}
                      onChange={(e) => setWmOpacity(Number(e.target.value) / 100)}
                      className="w-20 accent-[#007AFF]"
                    />
                  </label>

                  <label className="inline-flex items-center gap-1.5 text-[13px]">
                    <span style={{ color: "var(--ink-secondary)" }}>角度</span>
                    <input
                      type="number"
                      min={-180}
                      max={180}
                      value={wmAngle}
                      onChange={(e) => setWmAngle(Number(e.target.value))}
                      className="mac-input tabular-nums w-20 rounded-full px-3 py-1.5 text-[12.5px]"
                    />
                  </label>
                </>
              )}

              {zone === "img-pdf" && (
                <>
                  <MacSelect
                    label="页面排版"
                    value={pdfPageSize}
                    onChange={(v) => setPdfPageSize(v as PdfPageSizeMode)}
                    options={[
                      { value: "a4", label: "标准 A4 统一页面 (推荐)" },
                      { value: "a4_auto", label: "A4 自动适配横竖屏" },
                      { value: "fit_width", label: "统一页宽铺满 (适合长图)" },
                      { value: "original", label: "保留原图像素尺寸" },
                    ]}
                  />
                  <label className="inline-flex items-center gap-2 text-[13px]">
                    <span style={{ color: "var(--ink-secondary)" }}>输出名称</span>
                    <input
                      type="text"
                      value={outputName}
                      onChange={(e) => setOutputName(e.target.value)}
                      className="mac-input w-48 rounded-full px-3.5 py-1.5 text-[12.5px] sm:w-56"
                    />
                  </label>
                </>
              )}

              {zone === "img-ocr" && (
                <>
                  <MacSelect
                    label="导出格式"
                    value={ocrFormat}
                    onChange={(v) => setOcrFormat(v as OcrOutputFormat)}
                    options={[
                      { value: "txt", label: "纯文本 (.txt · 推荐)" },
                      { value: "docx", label: "可编辑 Word (.docx)" },
                      {
                        value: "searchable_pdf",
                        label: "双层可搜索 PDF（保留原画面+透明文字层）",
                      },
                    ]}
                  />
                  {files.length > 1 && (
                    <MacToggle
                      checked={ocrMerge}
                      onChange={setOcrMerge}
                      label="多图合并为单份文档"
                    />
                  )}
                  {files.length > 1 && ocrMerge && (
                    <label className="inline-flex items-center gap-2 text-[13px]">
                      <span style={{ color: "var(--ink-secondary)" }}>文件名</span>
                      <input
                        type="text"
                        value={ocrOutputName}
                        onChange={(e) => setOcrOutputName(e.target.value)}
                        className="mac-input w-40 rounded-full px-3.5 py-1.5 text-[12.5px]"
                      />
                    </label>
                  )}
                </>
              )}
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStart()}
              className="btn-espresso inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full px-6 py-2.5 text-[13.5px] font-medium sm:w-auto"
            >
              <span>{busy ? "正在提交..." : dropCfg.cta}</span>
              <ArrowRight size={15} />
            </button>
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
