import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Columns2, Forward, ImagePlus, Loader2 } from "lucide-react";
import {
  compressImages,
  convertImages,
  cropImages,
  imagesToPdf,
  ocrExtract,
  OcrOutputFormat,
  PdfPageSizeMode,
  processScan,
  resizeRotateImages,
  ScanColorMode,
  ScanMode,
  ScanOutputFormat,
  ScanPageSize,
  ScanParams,
  UploadedFile,
  uploadFiles,
  watermarkImages,
} from "../api/client";
import { FileDropzone, type FilesStateUpdate } from "../components/FileDropzone";
import { JobStatusPanel } from "../components/JobStatusPanel";
import {
  ImageCropCanvas,
  type NormalizedCropRect,
} from "../components/preview/ImageCropCanvas";
import { ImageWatermarkPreview } from "../components/preview/ImageWatermarkPreview";
import { ScanPreviewModal } from "../components/preview/ScanPreviewModal";
import { GlassStage } from "../components/ui/GlassStage";
import { ColorSwatchPicker } from "../components/ui/ColorSwatchPicker";
import { MacSelect } from "../components/ui/MacSelect";
import { MacToggle } from "../components/ui/MacToggle";
import { useAppStore } from "../stores/useAppStore";
import { validateExactResize } from "../utils/validators";

const EMPTY_FILES: UploadedFile[] = [];
const EMPTY_TASK_IDS: string[] = [];

export type ImageZoneId =
  | "img-compress"
  | "img-convert"
  | "img-resize"
  | "img-crop"
  | "img-watermark"
  | "img-pdf"
  | "img-ocr"
  | "img-scan";

const IMAGE_BUCKET_LABELS: { bucket: string; label: string }[] = [
  { bucket: "img:img-compress", label: "图片压缩" },
  { bucket: "img:img-convert", label: "格式互转" },
  { bucket: "img:img-resize", label: "缩放与旋转" },
  { bucket: "img:img-crop", label: "图片裁剪" },
  { bucket: "img:img-watermark", label: "图片水印" },
  { bucket: "img:img-scan", label: "扫描件处理" },
  { bucket: "img:img-ocr", label: "离线 OCR" },
  { bucket: "img:img-pdf", label: "图片合成 PDF" },
  { bucket: "doc:images-to-pdf", label: "图片与 PDF" },
];

const DEFAULT_CROP_RECT: NormalizedCropRect = {
  x: 0.1,
  y: 0.1,
  width: 0.8,
  height: 0.8,
};

interface ImageZoneProps {
  zone: ImageZoneId;
}

export const ImageZone: React.FC<ImageZoneProps> = ({ zone }) => {
  const bucket = `img:${zone}`;
  const enqueueTasks = useAppStore((s) => s.enqueueTasks);
  const health = useAppStore((s) => s.health);
  const zoneFiles = useAppStore((s) => s.zoneFiles);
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
  const [cropRect, setCropRect] = useState<NormalizedCropRect>(DEFAULT_CROP_RECT);
  const lastCropFileIdRef = useRef<string | null>(files[0]?.file_id ?? null);

  useEffect(() => {
    const currentId = files[0]?.file_id ?? null;
    if (zone === "img-crop" && currentId && currentId !== lastCropFileIdRef.current) {
      setCropRect(DEFAULT_CROP_RECT);
    }
    lastCropFileIdRef.current = currentId;
  }, [zone, files]);

  const carryOverSource = useMemo(() => {
    if (files.length > 0) return null;
    for (const candidate of IMAGE_BUCKET_LABELS) {
      if (candidate.bucket === bucket) continue;
      const list = zoneFiles[candidate.bucket];
      if (list && list.length > 0) {
        return { label: candidate.label, files: list };
      }
    }
    return null;
  }, [files.length, bucket, zoneFiles]);

  const estimatedResizeOutput = useMemo(() => {
    if (zone !== "img-resize" || !files[0]?.meta.width || !files[0]?.meta.height) {
      return null;
    }
    const baseW = files[0].meta.width;
    const baseH = files[0].meta.height;
    const rotated = Math.abs(rotateAngle) % 180 === 90;
    const origW = rotated ? baseH : baseW;
    const origH = rotated ? baseW : baseH;
    let outW = origW;
    let outH = origH;
    if (resizeMode === "percent") {
      outW = Math.max(1, Math.round((origW * percent) / 100));
      outH = Math.max(1, Math.round((origH * percent) / 100));
    } else {
      const reqW = targetWidth.trim() ? Number(targetWidth) : 0;
      const reqH = targetHeight.trim() ? Number(targetHeight) : 0;
      if (reqW > 0 && reqH > 0) {
        if (keepAspect) {
          const scale = Math.min(reqW / origW, reqH / origH);
          outW = Math.max(1, Math.round(origW * scale));
          outH = Math.max(1, Math.round(origH * scale));
        } else {
          outW = Math.round(reqW);
          outH = Math.round(reqH);
        }
      } else if (reqW > 0) {
        outW = Math.round(reqW);
        outH = Math.max(1, Math.round((origH * reqW) / origW));
      } else if (reqH > 0) {
        outH = Math.round(reqH);
        outW = Math.max(1, Math.round((origW * reqH) / origH));
      }
    }
    return { baseW, baseH, outW, outH };
  }, [zone, files, rotateAngle, resizeMode, percent, targetWidth, targetHeight, keepAspect]);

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

  // Document Scan params
  const [scanMode, setScanMode] = useState<ScanMode>(
    (savedParams?.scanMode as ScanMode) || "enhance",
  );
  const [scanColorMode, setScanColorMode] = useState<ScanColorMode>(
    (savedParams?.scanColorMode as ScanColorMode) || "color",
  );
  const [scanStrength, setScanStrength] = useState<number>(
    typeof savedParams?.scanStrength === "number" ? savedParams.scanStrength : 0.65,
  );
  const [scanAutoDeskew, setScanAutoDeskew] = useState<boolean>(
    typeof savedParams?.scanAutoDeskew === "boolean"
      ? savedParams.scanAutoDeskew
      : true,
  );
  const [scanSharpen, setScanSharpen] = useState<boolean>(
    typeof savedParams?.scanSharpen === "boolean" ? savedParams.scanSharpen : true,
  );
  const [scanTiltDeg, setScanTiltDeg] = useState<number>(
    typeof savedParams?.scanTiltDeg === "number" ? savedParams.scanTiltDeg : 0.7,
  );
  const [scanPaperTexture, setScanPaperTexture] = useState<boolean>(
    typeof savedParams?.scanPaperTexture === "boolean"
      ? savedParams.scanPaperTexture
      : true,
  );
  const [scanInkGrain, setScanInkGrain] = useState<boolean>(
    typeof savedParams?.scanInkGrain === "boolean" ? savedParams.scanInkGrain : true,
  );
  const [scanSeed, setScanSeed] = useState<number>(
    typeof savedParams?.scanSeed === "number" ? savedParams.scanSeed : 42,
  );
  const [scanOutputFormat, setScanOutputFormat] = useState<ScanOutputFormat>(
    (savedParams?.scanOutputFormat as ScanOutputFormat) || "jpg",
  );
  const [scanMergePdf, setScanMergePdf] = useState<boolean>(
    typeof savedParams?.scanMergePdf === "boolean" ? savedParams.scanMergePdf : true,
  );
  const [scanPageSize, setScanPageSize] = useState<ScanPageSize>(
    (savedParams?.scanPageSize as ScanPageSize) || "a4",
  );
  const [scanOutputName, setScanOutputName] = useState<string>(
    typeof savedParams?.scanOutputName === "string"
      ? savedParams.scanOutputName
      : "scanned_document",
  );
  const [scanPreviewOpen, setScanPreviewOpen] = useState(false);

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
      scanMode,
      scanColorMode,
      scanStrength,
      scanAutoDeskew,
      scanSharpen,
      scanTiltDeg,
      scanPaperTexture,
      scanInkGrain,
      scanSeed,
      scanOutputFormat,
      scanMergePdf,
      scanPageSize,
      scanOutputName,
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
    scanMode,
    scanColorMode,
    scanStrength,
    scanAutoDeskew,
    scanSharpen,
    scanTiltDeg,
    scanPaperTexture,
    scanInkGrain,
    scanSeed,
    scanOutputFormat,
    scanMergePdf,
    scanPageSize,
    scanOutputName,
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

  const currentScanParams: ScanParams = {
    mode: scanMode,
    color_mode: scanColorMode,
    strength: scanStrength,
    auto_deskew: scanAutoDeskew,
    sharpen: scanSharpen,
    tilt_deg: scanTiltDeg,
    paper_texture: scanPaperTexture,
    ink_grain: scanInkGrain,
    seed: scanSeed,
  };

  const applyScanParams = (next: ScanParams) => {
    setScanMode(next.mode);
    setScanColorMode(next.color_mode);
    setScanStrength(next.strength);
    setScanAutoDeskew(next.auto_deskew);
    setScanSharpen(next.sharpen);
    setScanTiltDeg(next.tilt_deg);
    setScanPaperTexture(next.paper_texture);
    setScanInkGrain(next.ink_grain);
    if (typeof next.seed === "number") setScanSeed(next.seed);
  };

  const handleScanModeSwitch = (nextMode: ScanMode) => {
    const untouchedEnhance =
      scanMode === "enhance" && Math.abs(scanStrength - 0.65) < 0.005;
    const untouchedSim =
      scanMode === "simulate" && Math.abs(scanStrength - 0.55) < 0.005;
    if (nextMode === "simulate" && untouchedEnhance) setScanStrength(0.55);
    else if (nextMode === "enhance" && untouchedSim) setScanStrength(0.65);
    setScanMode(nextMode);
  };

  const handleStart = async (overrideScan?: ScanParams) => {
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
      } else if (zone === "img-crop") {
        tasks = await cropImages({
          file_ids: fileIds,
          x: cropRect.x,
          y: cropRect.y,
          width: cropRect.width,
          height: cropRect.height,
          normalized: true,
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
      } else if (zone === "img-scan") {
        const eff = overrideScan ?? currentScanParams;
        tasks = await processScan({
          file_ids: fileIds,
          ...eff,
          output_format: scanOutputFormat,
          merge_pdf: scanOutputFormat === "pdf" && scanMergePdf && fileIds.length > 1,
          page_size: scanPageSize,
          output_name: scanOutputName,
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

  const resizeValidation = useMemo(
    () =>
      zone === "img-resize" && resizeMode === "exact"
        ? validateExactResize(targetWidth, targetHeight)
        : {},
    [zone, resizeMode, targetWidth, targetHeight],
  );
  const resizeInvalid = Boolean(resizeValidation.message);
  const imgWmLogoMissing = zone === "img-watermark" && wmMode === "image" && !wmLogoFile;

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
    "img-crop": {
      label: "点击或拖入需要裁剪的图片",
      hint: "支持在画布上自由拖拽裁剪选区、锁定常用比例（1:1 / 4:3 / 16:9 / 3:4）并实时显示输出像素",
      cta: "导出裁剪图片",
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
    "img-scan": {
      label: "点击、拖入或按 Ctrl+V 粘贴文档照片 / 电子截图",
      hint: "支持拍照去阴影清底（保留红章）与电子件仿真扫描，可先打开「样张前后对比」实时微调，再批量出图或合并 A4 扫描 PDF",
      cta: `生成扫描件 (${files.length})`,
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
        <div
          role="status"
          aria-live="polite"
          className="animate-float-in rounded-2xl border border-amber-700/20 bg-amber-500/10 px-4 py-3 text-[12.5px] text-amber-900 dark:text-amber-200"
        >
          未检测到离线 OCR 引擎（RapidOCR ONNX），请确认后端环境依赖已完整安装。
        </div>
      )}
      <GlassStage className="p-5 sm:p-6">
        {carryOverSource && (
          <div
            className="animate-float-in mb-3.5 flex flex-wrap items-center justify-between gap-2.5 rounded-[14px] px-3.5 py-2"
            style={{
              background: "var(--zone-accent-soft)",
              border: "1px solid var(--zone-accent-border)",
            }}
          >
            <span className="text-[12px] font-medium" style={{ color: "var(--ink-primary)" }}>
              刚才在「{carryOverSource.label}」导入了 {carryOverSource.files.length} 张图片
              {zone === "img-crop" && carryOverSource.files.length > 1
                ? "（单图裁剪将带入第 1 张）"
                : ""}
            </span>
            <button
              type="button"
              onClick={() =>
                setFiles(
                  zone === "img-crop"
                    ? [carryOverSource.files[0]]
                    : carryOverSource.files.slice(0, 50),
                )
              }
              className="btn-ghost-glass inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11.5px] font-medium"
              style={{
                background: "var(--glass-elevated)",
                color: "var(--zone-accent)",
              }}
            >
              <Forward size={12} aria-hidden="true" />
              一键带入当前工具
            </button>
          </div>
        )}

        <FileDropzone
          accept={
            zone === "img-convert"
              ? ".png,.jpg,.jpeg,.jfif,.webp,.bmp,.gif,.ico"
              : ".png,.jpg,.jpeg,.jfif,.webp,.bmp,.gif"
          }
          extensions={
            zone === "img-convert"
              ? ["png", "jpg", "jpeg", "jfif", "webp", "bmp", "gif", "ico"]
              : ["png", "jpg", "jpeg", "jfif", "webp", "bmp", "gif"]
          }
          multiple={zone !== "img-crop"}
          reorderable={dropCfg.reorderable}
          maxFiles={zone === "img-crop" ? 1 : 50}
          maxFileSizeMB={100}
          compact={zone === "img-watermark" || zone === "img-scan" || zone === "img-crop"}
          emblemKind="images"
          label={dropCfg.label}
          hint={dropCfg.hint}
          formatTags={
            zone === "img-convert"
              ? ["PNG", "JPG", "WEBP", "BMP", "ICO"]
              : ["PNG", "JPG", "WEBP", "BMP"]
          }
          files={files}
          onFilesChange={setFiles}
        />

        {zone === "img-crop" && files[0] && (
          <div className="mt-4">
            <ImageCropCanvas
              file={files[0]}
              rect={cropRect}
              onChange={setCropRect}
            />
          </div>
        )}

        {zone === "img-watermark" && files[0] && (
          <div className="mt-4">
            <ImageWatermarkPreview
              file={files[0]}
              mode={wmMode}
              text={wmText}
              logoFile={wmLogoFile}
              position={wmPosition}
              opacity={wmOpacity}
              fontSize={wmFontSize}
              angle={wmAngle}
              color={wmColor}
            />
          </div>
        )}

        {/* Always-Visible Parameter & Action Deck (Pre-configurable before file drop) */}
        <div
          className="mt-5 space-y-3.5 pt-4"
          style={{ borderTop: "1px solid var(--hairline)" }}
        >
          {files.length === 0 && (
            <div className="flex items-center justify-between px-0.5">
              <span
                className="text-[11.5px] font-medium"
                style={{ color: "var(--ink-muted)" }}
              >
                处理参数 · 导入文件前可预先设定
              </span>
            </div>
          )}

          <div
            className={
              zone === "img-watermark" || zone === "img-scan"
                ? "flex flex-col gap-4"
                : "flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between"
            }
          >
            <div className="min-w-0 flex-1">
              {zone === "img-watermark" ? (
                <div className="grid gap-3 md:grid-cols-2">
                  <div
                    className="min-w-0 space-y-2.5 overflow-hidden rounded-[16px] p-3.5"
                    style={{
                      background: "var(--glass-subsurface)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    <h2
                      className="text-[11px] font-semibold tracking-[0.06em]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      水印内容与样式
                    </h2>
                    <div className="flex flex-wrap items-center gap-3">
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
                          <label className="inline-flex shrink-0 items-center gap-1.5 text-[13px]">
                            <span style={{ color: "var(--ink-secondary)" }}>字号</span>
                            <input
                              type="number"
                              name="img-watermark-font-size"
                              inputMode="numeric"
                              autoComplete="off"
                              min={12}
                              max={160}
                              value={wmFontSize}
                              onChange={(e) => setWmFontSize(Number(e.target.value))}
                              className="mac-input tabular-nums w-20 rounded-full px-3 py-1.5 text-[12.5px]"
                            />
                          </label>
                          <label className="inline-flex basis-full items-center gap-2 text-[13px]">
                            <span className="shrink-0 whitespace-nowrap" style={{ color: "var(--ink-secondary)" }}>
                              内容
                            </span>
                            <input
                              type="text"
                              name="img-watermark-text"
                              autoComplete="off"
                              value={wmText}
                              onChange={(e) => setWmText(e.target.value)}
                              className="mac-input min-w-0 flex-1 rounded-full px-3.5 py-1.5 text-[12.5px]"
                            />
                          </label>
                          <ColorSwatchPicker
                            label="颜色"
                            value={wmColor}
                            onChange={setWmColor}
                          />
                        </>
                      ) : (
                        <div className="inline-flex min-w-0 max-w-full items-center gap-2">
                          <button
                            type="button"
                            disabled={logoUploading}
                            onClick={() => logoInputRef.current?.click()}
                            className="btn-ghost-glass inline-flex h-8 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium"
                          >
                            {logoUploading ? (
                              <Loader2 size={13} className="shrink-0 animate-spin" aria-hidden="true" />
                            ) : (
                              <ImagePlus size={13} className="shrink-0" aria-hidden="true" />
                            )}
                            <span className="truncate" title={wmLogoFile ? wmLogoFile.name : undefined}>
                              {wmLogoFile ? wmLogoFile.name : "上传 Logo 图片"}
                            </span>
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
                    </div>
                  </div>

                  <div
                    className="min-w-0 space-y-2.5 overflow-hidden rounded-[16px] p-3.5"
                    style={{
                      background: "var(--glass-subsurface)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    <h2
                      className="text-[11px] font-semibold tracking-[0.06em]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      位置与透明度
                    </h2>
                    <div className="flex flex-wrap items-center gap-3">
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
                        <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                          透明度 {Math.round(wmOpacity * 100)}%
                        </span>
                        <input
                          type="range"
                          name="img-watermark-opacity"
                          min={10}
                          max={100}
                          value={Math.round(wmOpacity * 100)}
                          onChange={(e) => setWmOpacity(Number(e.target.value) / 100)}
                          className="w-20 accent-[var(--zone-accent)]"
                        />
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-[13px]">
                        <span style={{ color: "var(--ink-secondary)" }}>角度</span>
                        <input
                          type="number"
                          name="img-watermark-angle"
                          inputMode="numeric"
                          autoComplete="off"
                          min={-180}
                          max={180}
                          value={wmAngle}
                          onChange={(e) => setWmAngle(Number(e.target.value))}
                          className="mac-input tabular-nums w-20 rounded-full px-3 py-1.5 text-[12.5px]"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              ) : zone === "img-scan" ? (
                <div className="grid gap-3 md:grid-cols-2">
                  <div
                    className="min-w-0 space-y-2.5 overflow-hidden rounded-[16px] p-3.5"
                    style={{
                      background: "var(--glass-subsurface)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    <h2
                      className="text-[11px] font-semibold tracking-[0.06em]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      扫描模式与输出格式
                    </h2>
                    <div className="flex flex-wrap items-center gap-3">
                      <MacSelect
                        label="扫描模式"
                        value={scanMode}
                        onChange={(v) => handleScanModeSwitch(v as ScanMode)}
                        options={[
                          { value: "enhance", label: "拍照扫描增强（去阴影清底）" },
                          { value: "simulate", label: "电子件仿真扫描（纸质质感）" },
                        ]}
                      />
                      <MacSelect
                        label="色彩风格"
                        value={scanColorMode}
                        onChange={(v) => setScanColorMode(v as ScanColorMode)}
                        options={
                          scanMode === "enhance"
                            ? [
                                { value: "color", label: "彩色增强（保留红章）" },
                                { value: "gray", label: "灰度扫描" },
                                { value: "bw", label: "黑白高对比" },
                              ]
                            : [
                                { value: "color", label: "彩色扫描仪" },
                                { value: "gray", label: "黑白扫描仪" },
                                { value: "bw", label: "高对比复印" },
                              ]
                        }
                      />
                      <MacSelect
                        label="输出格式"
                        value={scanOutputFormat}
                        onChange={(v) => setScanOutputFormat(v as ScanOutputFormat)}
                        options={[
                          { value: "jpg", label: "扫描图片 (.jpg)" },
                          { value: "png", label: "无损扫描图 (.png)" },
                          { value: "pdf", label: "扫描件 PDF (.pdf)" },
                        ]}
                      />
                      {scanOutputFormat === "pdf" && (
                        <>
                          <MacSelect
                            label="页面排版"
                            value={scanPageSize}
                            onChange={(v) => setScanPageSize(v as ScanPageSize)}
                            options={[
                              { value: "a4", label: "标准 A4 统一页面" },
                              { value: "a4_auto", label: "A4 自动横竖屏" },
                              { value: "original", label: "原图尺寸" },
                            ]}
                          />
                          {files.length > 1 && (
                            <>
                              <MacToggle
                                checked={scanMergePdf}
                                onChange={setScanMergePdf}
                                label="多图合并为单份 PDF"
                              />
                              {scanMergePdf && (
                                <label className="inline-flex items-center gap-2 text-[13px]">
                                  <span style={{ color: "var(--ink-secondary)" }}>
                                    输出名称
                                  </span>
                                  <input
                                    type="text"
                                    name="img-scan-output-name"
                                    autoComplete="off"
                                    spellCheck={false}
                                    value={scanOutputName}
                                    onChange={(e) =>
                                      setScanOutputName(e.target.value)
                                    }
                                    className="mac-input w-40 rounded-full px-3.5 py-1.5 text-[12.5px]"
                                  />
                                </label>
                              )}
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div
                    className="min-w-0 space-y-2.5 overflow-hidden rounded-[16px] p-3.5"
                    style={{
                      background: "var(--glass-subsurface)",
                      border: "1px solid var(--hairline)",
                    }}
                  >
                    <h2
                      className="text-[11px] font-semibold tracking-[0.06em]"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      纸面与细节调优
                    </h2>
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <label className="inline-flex items-center gap-2 text-[13px]">
                          <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                            强度 {Math.round(scanStrength * 100)}%
                          </span>
                          <input
                            type="range"
                            name="img-scan-strength"
                            min={0}
                            max={100}
                            value={Math.round(scanStrength * 100)}
                            onChange={(e) =>
                              setScanStrength(Number(e.target.value) / 100)
                            }
                            className="w-24 accent-[var(--zone-accent)]"
                          />
                        </label>
                        {scanMode !== "enhance" && (
                          <label className="inline-flex items-center gap-2 text-[13px]">
                            <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                              倾斜幅度 {scanTiltDeg.toFixed(1)}°
                            </span>
                            <input
                              type="range"
                              name="img-scan-tilt"
                              min={0}
                              max={25}
                              step={1}
                              value={Math.round(scanTiltDeg * 10)}
                              onChange={(e) =>
                                setScanTiltDeg(Number(e.target.value) / 10)
                              }
                              className="w-24 accent-[var(--zone-accent)]"
                            />
                          </label>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        {scanMode === "enhance" ? (
                          <>
                            <MacToggle
                              checked={scanAutoDeskew}
                              onChange={setScanAutoDeskew}
                              label="自动小角度纠偏"
                            />
                            <MacToggle
                              checked={scanSharpen}
                              onChange={setScanSharpen}
                              label="字迹锐化"
                            />
                          </>
                        ) : (
                          <>
                            <MacToggle
                              checked={scanPaperTexture}
                              onChange={setScanPaperTexture}
                              label="纸张底纹与边影"
                            />
                            <MacToggle
                              checked={scanInkGrain}
                              onChange={setScanInkGrain}
                              label="墨迹噪点"
                            />
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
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
                        <>
                          <label className="inline-flex items-center gap-2 text-[13px]">
                            <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                              质量 {quality}%
                            </span>
                            <input
                              type="range"
                              name="img-compress-quality"
                              min={15}
                              max={98}
                              value={quality}
                              onChange={(e) => setQuality(Number(e.target.value))}
                              className="w-28 accent-[var(--zone-accent)]"
                            />
                          </label>
                          <span className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                            推荐 70%–85% 兼顾清晰与体积；越低体积越小、细节损失越明显
                          </span>
                        </>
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
                          <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                            质量 {quality}%
                          </span>
                          <input
                            type="range"
                            name="img-convert-quality"
                            min={20}
                            max={100}
                            value={quality}
                            onChange={(e) => setQuality(Number(e.target.value))}
                            className="w-24 accent-[var(--zone-accent)]"
                          />
                        </label>
                      )}
                      {(targetFormat === "jpg" || targetFormat === "bmp") && (
                        <ColorSwatchPicker
                          label="透明底色"
                          value={bgColor}
                          onChange={setBgColor}
                        />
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
                          <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                            比例 {percent}%
                          </span>
                          <input
                            type="range"
                            name="img-resize-percent"
                            min={10}
                            max={200}
                            step={5}
                            value={percent}
                            onChange={(e) => setPercent(Number(e.target.value))}
                            className="w-28 accent-[var(--zone-accent)]"
                          />
                        </label>
                      ) : (
                        <>
                          <label className="inline-flex items-center gap-1.5 text-[13px]">
                            <span style={{ color: "var(--ink-secondary)" }}>宽</span>
                            <input
                              type="number"
                              name="img-resize-width"
                              min={1}
                              max={20000}
                              inputMode="numeric"
                              autoComplete="off"
                              aria-invalid={Boolean(resizeValidation.widthError)}
                              value={targetWidth}
                              onChange={(e) => setTargetWidth(e.target.value)}
                              placeholder="自动"
                              className="mac-input tabular-nums w-24 rounded-full px-3 py-1.5 text-[12.5px]"
                              style={
                                resizeValidation.widthError
                                  ? { borderColor: "var(--status-err)" }
                                  : undefined
                              }
                            />
                          </label>
                          <label className="inline-flex items-center gap-1.5 text-[13px]">
                            <span style={{ color: "var(--ink-secondary)" }}>高</span>
                            <input
                              type="number"
                              name="img-resize-height"
                              min={1}
                              max={20000}
                              inputMode="numeric"
                              autoComplete="off"
                              aria-invalid={Boolean(resizeValidation.heightError)}
                              value={targetHeight}
                              onChange={(e) => setTargetHeight(e.target.value)}
                              placeholder="自动"
                              className="mac-input tabular-nums w-24 rounded-full px-3 py-1.5 text-[12.5px]"
                              style={
                                resizeValidation.heightError
                                  ? { borderColor: "var(--status-err)" }
                                  : undefined
                              }
                            />
                          </label>
                          <MacToggle
                            checked={keepAspect}
                            onChange={setKeepAspect}
                            label="保持宽高比"
                          />
                          {resizeValidation.message && (
                            <span
                              role="alert"
                              className="basis-full text-[11.5px] font-medium"
                              style={{ color: "var(--status-err)" }}
                            >
                              {resizeValidation.message}
                            </span>
                          )}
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
                      {estimatedResizeOutput && (
                        <span
                          className="tabular-nums rounded-full px-3 py-1 text-[11.5px] font-medium"
                          style={{
                            background: "var(--glass-well)",
                            color: "var(--ink-secondary)",
                            border: "1px solid var(--hairline)",
                          }}
                        >
                          首图预估：{estimatedResizeOutput.baseW}×{estimatedResizeOutput.baseH} →{" "}
                          <strong style={{ color: "var(--ink-primary)" }}>
                            {estimatedResizeOutput.outW}×{estimatedResizeOutput.outH} px
                          </strong>
                        </span>
                      )}
                    </>
                  )}

                  {zone === "img-crop" && (
                    <span className="text-[12.5px]" style={{ color: "var(--ink-secondary)" }}>
                      {files[0]
                        ? "拖拽上方选框或调整像素数值后，点击右侧导出裁剪成品"
                        : "导入图片后将自动展开可视化裁剪画布"}
                    </span>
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
                          name="img-pdf-output-name"
                          autoComplete="off"
                          spellCheck={false}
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
                            name="img-ocr-output-name"
                            autoComplete="off"
                            spellCheck={false}
                            value={ocrOutputName}
                            onChange={(e) => setOcrOutputName(e.target.value)}
                            className="mac-input w-40 rounded-full px-3.5 py-1.5 text-[12.5px]"
                          />
                        </label>
                      )}
                      <span className="basis-full text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                        说明：由 RapidOCR ONNX 本地离线识别，支持微信截图 Ctrl+V 粘贴，识别后可直接一键复制或导出文档。
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>

            <div
              className={`flex w-full shrink-0 flex-col gap-2 sm:flex-row sm:items-center ${
                zone === "img-watermark" || zone === "img-scan"
                  ? "sm:justify-end"
                  : "sm:w-auto"
              }`}
            >
              {zone === "img-scan" && (
                <button
                  type="button"
                  disabled={busy || files.length === 0}
                  onClick={() => setScanPreviewOpen(true)}
                  className="btn-ghost-glass inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
                >
                  <Columns2 size={14} aria-hidden="true" />
                  <span>样张前后对比</span>
                </button>
              )}

              <button
                type="button"
                disabled={files.length === 0 || resizeInvalid || imgWmLogoMissing || busy}
                onClick={() => void handleStart()}
                className="btn-espresso inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full px-6 py-2.5 text-[13.5px] font-medium sm:w-auto"
              >
                <span>
                  {busy
                    ? "正在提交…"
                    : files.length === 0
                      ? "导入文件后开始"
                      : imgWmLogoMissing
                        ? "请先上传 Logo 图片"
                        : resizeInvalid
                          ? "请修正目标尺寸"
                          : dropCfg.cta}
                </span>
                {busy ? (
                  <Loader2 size={15} className="animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowRight size={15} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>

        {errMsg && (
          <div
            role="alert"
            aria-live="polite"
            className="mt-4 rounded-2xl border border-red-500/20 bg-red-500/8 px-4 py-2.5 text-[12.5px] text-red-700 dark:text-red-300"
          >
            {errMsg}
          </div>
        )}

        <JobStatusPanel
          taskIds={recentTaskIds}
          onReprocess={() => void handleStart()}
          onDismiss={() => setRecentTaskIds([])}
        />
      </GlassStage>

      {zone === "img-scan" && (
        <ScanPreviewModal
          open={scanPreviewOpen}
          files={files}
          initialParams={currentScanParams}
          sourceKind="image"
          onClose={() => setScanPreviewOpen(false)}
          onApply={applyScanParams}
          onApplyAndProcess={(next) => {
            applyScanParams(next);
            void handleStart(next);
          }}
        />
      )}
    </div>
  );
};
