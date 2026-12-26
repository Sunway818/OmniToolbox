import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Columns2, Eye, Forward, Grid2x2, ImagePlus, Loader2 } from "lucide-react";
import {
  batchConvertDocs,
  compressPdfs,
  decryptPdf,
  encryptPdf,
  imagesToPdf,
  mergePdfs,
  ocrExtract,
  OcrOutputFormat,
  OcrPdfMode,
  organizePdf,
  PdfPageSizeMode,
  processScan,
  ScanColorMode,
  ScanMode,
  ScanParams,
  UploadedFile,
  uploadFiles,
  watermarkPdf,
} from "../api/client";
import { FileDropzone, type FilesStateUpdate } from "../components/FileDropzone";
import { JobStatusPanel } from "../components/JobStatusPanel";
import { PdfPagePickerModal } from "../components/preview/PdfPagePickerModal";
import {
  PdfWatermarkParams,
  PdfWatermarkPreviewModal,
} from "../components/preview/PdfWatermarkPreviewModal";
import { ScanPreviewModal } from "../components/preview/ScanPreviewModal";
import { GlassStage } from "../components/ui/GlassStage";
import { ColorSwatchPicker } from "../components/ui/ColorSwatchPicker";
import { MacSelect } from "../components/ui/MacSelect";
import { MacToggle } from "../components/ui/MacToggle";
import { SegmentedControl, SegmentOption } from "../components/ui/SegmentedControl";
import { useAppStore } from "../stores/useAppStore";
import { validatePageRanges } from "../utils/validators";

const EMPTY_FILES: UploadedFile[] = [];
const EMPTY_TASK_IDS: string[] = [];

export type DocZoneId = "doc-pdf" | "doc-pdf-enhance" | "doc-word" | "doc-ppt" | "doc-images";

type ActionId =
  | "pdf-merge"
  | "pdf-split"
  | "pdf-compress"
  | "pdf-watermark"
  | "pdf-security"
  | "pdf-ocr"
  | "pdf-scan"
  | "word-to-pdf"
  | "pdf-to-word"
  | "ppt-to-pdf"
  | "pdf-to-ppt"
  | "images-to-pdf"
  | "pdf-to-images";

const ZONE_ACTIONS: Record<DocZoneId, SegmentOption<ActionId>[]> = {
  "doc-pdf": [
    { id: "pdf-merge", label: "合并 PDF" },
    { id: "pdf-split", label: "拆分 · 旋转" },
    { id: "pdf-compress", label: "体积压缩" },
    { id: "pdf-security", label: "加密解密" },
  ],
  "doc-pdf-enhance": [
    { id: "pdf-watermark", label: "添加水印" },
    { id: "pdf-ocr", label: "离线 OCR" },
    { id: "pdf-scan", label: "扫描件处理" },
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
    { id: "images-to-pdf", label: "图片合成 PDF" },
    { id: "pdf-to-images", label: "PDF → 高清图片 / 长图" },
  ],
};

interface DocZoneProps {
  zone: DocZoneId;
}

function countSelectedPdfPages(spec: string, totalPages: number): number {
  if (!spec.trim() || totalPages <= 0) return 0;
  const picked = new Set<number>();
  for (const rawPart of spec.replace(/，/g, ",").split(",")) {
    const part = rawPart.trim();
    if (!part) continue;
    if (part.includes("-")) {
      const [aRaw, bRaw] = part.split("-", 2);
      const a = Number.parseInt(aRaw.trim(), 10);
      const b = Number.parseInt(bRaw.trim(), 10);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        const lo = Math.max(1, Math.min(a, b));
        const hi = Math.min(totalPages, Math.max(a, b));
        for (let p = lo; p <= hi; p += 1) picked.add(p);
      }
    } else {
      const p = Number.parseInt(part, 10);
      if (Number.isFinite(p) && p >= 1 && p <= totalPages) {
        picked.add(p);
      }
    }
  }
  return picked.size;
}

export const DocZone: React.FC<DocZoneProps> = ({ zone }) => {
  const enqueueTasks = useAppStore((s) => s.enqueueTasks);
  const health = useAppStore((s) => s.health);
  const pendingAction = useAppStore((s) => s.pendingAction);
  const consumePendingAction = useAppStore((s) => s.consumePendingAction);
  const savedZoneAction = useAppStore((s) => s.zoneSubAction[zone]);
  const setZoneSubAction = useAppStore((s) => s.setZoneSubAction);
  const setZoneFiles = useAppStore((s) => s.setZoneFiles);
  const setZoneRecentTaskIds = useAppStore((s) => s.setZoneRecentTaskIds);
  const setZoneLogo = useAppStore((s) => s.setZoneLogo);
  const patchZoneParams = useAppStore((s) => s.patchZoneParams);

  const segments = ZONE_ACTIONS[zone];
  const validActionIds = new Set(segments.map((s) => s.id));
  const action: ActionId =
    savedZoneAction && validActionIds.has(savedZoneAction as ActionId)
      ? (savedZoneAction as ActionId)
      : segments[0].id;

  const bucket = `doc:${action}`;
  const allZoneFiles = useAppStore((s) => s.zoneFiles);
  const files = allZoneFiles[bucket] ?? EMPTY_FILES;
  const recentTaskIds = useAppStore(
    (s) => s.zoneRecentTaskIds[bucket] ?? EMPTY_TASK_IDS,
  );
  const wmLogoFile = useAppStore(
    (s) => s.zoneLogos["doc:pdf-watermark:logo"] ?? null,
  );
  const savedParams = useAppStore((s) => s.zoneParams[bucket]);

  // Same-zone PDF carry-over: if user already imported PDF(s) in another PDF tab, allow 1-click import here
  const carryOverSource = useMemo(() => {
    if ((zone !== "doc-pdf" && zone !== "doc-pdf-enhance") || files.length > 0) return null;
    const allPdfSegs = [...ZONE_ACTIONS["doc-pdf"], ...ZONE_ACTIONS["doc-pdf-enhance"]];
    for (const seg of allPdfSegs) {
      if (seg.id === action) continue;
      const otherFiles = allZoneFiles[`doc:${seg.id}`];
      if (otherFiles && otherFiles.length > 0) {
        return {
          label: String(seg.label),
          files: otherFiles,
        };
      }
    }
    return null;
  }, [zone, action, files.length, allZoneFiles]);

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
  const [fieldError, setFieldError] = useState<"ranges" | "password" | null>(null);
  const rangesInputRef = useRef<HTMLInputElement>(null);
  const userPasswordInputRef = useRef<HTMLInputElement>(null);

  const defaultOutputForAction = (act: ActionId) =>
    act === "images-to-pdf" ? "images_combined.pdf" : "merged_document.pdf";

  // Action-specific non-secret parameters
  const [outputName, setOutputName] = useState(
    typeof savedParams?.outputName === "string"
      ? savedParams.outputName
      : defaultOutputForAction(action),
  );
  const [pdfPageSize, setPdfPageSize] = useState<PdfPageSizeMode>(
    (savedParams?.pdfPageSize as PdfPageSizeMode) || "a4",
  );
  const [normalizeMergeA4, setNormalizeMergeA4] = useState<boolean>(
    typeof savedParams?.normalizeMergeA4 === "boolean"
      ? savedParams.normalizeMergeA4
      : false,
  );
  const [ocrFormat, setOcrFormat] = useState<OcrOutputFormat>(
    (savedParams?.ocrFormat as OcrOutputFormat) || "txt",
  );
  const [ocrPdfMode, setOcrPdfMode] = useState<OcrPdfMode>(
    (savedParams?.ocrPdfMode as OcrPdfMode) || "auto",
  );
  const [ocrPageRange, setOcrPageRange] = useState<string>(
    typeof savedParams?.ocrPageRange === "string" ? savedParams.ocrPageRange : "",
  );
  // PDF Document Scan params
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
  const [scanDpi, setScanDpi] = useState<number>(
    typeof savedParams?.scanDpi === "number" ? savedParams.scanDpi : 200,
  );
  const [scanPreviewOpen, setScanPreviewOpen] = useState(false);
  const [wmPreviewOpen, setWmPreviewOpen] = useState(false);
  const [pagePickerOpen, setPagePickerOpen] = useState(false);
  const [orgMode, setOrgMode] = useState<"every_page" | "ranges" | "delete" | "rotate">(
    (savedParams?.orgMode as "every_page" | "ranges" | "delete" | "rotate") ||
      "every_page",
  );
  const [ranges, setRanges] = useState(
    typeof savedParams?.ranges === "string"
      ? savedParams.ranges
      : savedParams?.orgMode === "delete"
        ? ""
        : "1-3",
  );
  const [rotateAngle, setRotateAngle] = useState(
    typeof savedParams?.rotateAngle === "number" ? savedParams.rotateAngle : 90,
  );
  const [compressLevel, setCompressLevel] = useState<"low" | "medium" | "high">(
    (savedParams?.compressLevel as "low" | "medium" | "high") || "medium",
  );
  const [pptxMode, setPptxMode] = useState<"visual" | "editable">(
    (savedParams?.pptxMode as "visual" | "editable") || "visual",
  );
  const [imgFormat, setImgFormat] = useState<"png" | "jpg">(
    (savedParams?.imgFormat as "png" | "jpg") || "png",
  );
  const [dpi, setDpi] = useState<number>(
    typeof savedParams?.dpi === "number" ? savedParams.dpi : 200,
  );
  const [longImage, setLongImage] = useState<boolean>(
    typeof savedParams?.longImage === "boolean" ? savedParams.longImage : false,
  );

  // PDF Watermark params
  const [wmMode, setWmMode] = useState<"text" | "image">(
    (savedParams?.wmMode as "text" | "image") || "text",
  );
  const [wmText, setWmText] = useState(
    typeof savedParams?.wmText === "string"
      ? savedParams.wmText
      : "机密文档 · 仅供内部使用",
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
    typeof savedParams?.wmOpacity === "number" ? savedParams.wmOpacity : 0.22,
  );
  const [wmFontSize, setWmFontSize] = useState(
    typeof savedParams?.wmFontSize === "number" ? savedParams.wmFontSize : 28,
  );
  const [wmAngle, setWmAngle] = useState(
    typeof savedParams?.wmAngle === "number" ? savedParams.wmAngle : -35,
  );
  const [wmColor, setWmColor] = useState(
    typeof savedParams?.wmColor === "string" ? savedParams.wmColor : "#1D1D1F",
  );
  const [wmPagesScope, setWmPagesScope] = useState<"all" | "first">(
    (savedParams?.wmPagesScope as "all" | "first") || "all",
  );
  const [wmLogoUploading, setWmLogoUploading] = useState(false);
  const wmLogoInputRef = useRef<HTMLInputElement>(null);

  // PDF Encrypt / Decrypt params (strictly ephemeral in local state — never persisted!)
  const [secMode, setSecMode] = useState<"encrypt" | "decrypt">("encrypt");
  const [userPassword, setUserPassword] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [allowPrint, setAllowPrint] = useState(true);
  const [allowCopy, setAllowCopy] = useState(true);
  const [decryptPassword, setDecryptPassword] = useState("");

  const paramsBucketRef = useRef(bucket);

  // Reload non-secret parameters when switching sub-actions inside the same DocZone
  useEffect(() => {
    if (paramsBucketRef.current === bucket) return;
    paramsBucketRef.current = bucket;
    const p = useAppStore.getState().zoneParams[bucket];
    setOutputName(
      typeof p?.outputName === "string"
        ? p.outputName
        : defaultOutputForAction(action),
    );
    setPdfPageSize((p?.pdfPageSize as PdfPageSizeMode) || "a4");
    setNormalizeMergeA4(
      typeof p?.normalizeMergeA4 === "boolean" ? p.normalizeMergeA4 : false,
    );
    setOcrFormat((p?.ocrFormat as OcrOutputFormat) || "txt");
    setOcrPdfMode((p?.ocrPdfMode as OcrPdfMode) || "auto");
    setOcrPageRange(typeof p?.ocrPageRange === "string" ? p.ocrPageRange : "");
    setScanMode((p?.scanMode as ScanMode) || "enhance");
    setScanColorMode((p?.scanColorMode as ScanColorMode) || "color");
    setScanStrength(typeof p?.scanStrength === "number" ? p.scanStrength : 0.65);
    setScanAutoDeskew(typeof p?.scanAutoDeskew === "boolean" ? p.scanAutoDeskew : true);
    setScanSharpen(typeof p?.scanSharpen === "boolean" ? p.scanSharpen : true);
    setScanTiltDeg(typeof p?.scanTiltDeg === "number" ? p.scanTiltDeg : 0.7);
    setScanPaperTexture(typeof p?.scanPaperTexture === "boolean" ? p.scanPaperTexture : true);
    setScanInkGrain(typeof p?.scanInkGrain === "boolean" ? p.scanInkGrain : true);
    setScanSeed(typeof p?.scanSeed === "number" ? p.scanSeed : 42);
    setScanDpi(typeof p?.scanDpi === "number" ? p.scanDpi : 200);
    setScanPreviewOpen(false);
    setOrgMode(
      (p?.orgMode as "every_page" | "ranges" | "delete" | "rotate") ||
        "every_page",
    );
    setRanges(
      typeof p?.ranges === "string"
        ? p.ranges
        : p?.orgMode === "delete"
          ? ""
          : "1-3",
    );
    setRotateAngle(typeof p?.rotateAngle === "number" ? p.rotateAngle : 90);
    setCompressLevel(
      (p?.compressLevel as "low" | "medium" | "high") || "medium",
    );
    setPptxMode((p?.pptxMode as "visual" | "editable") || "visual");
    setImgFormat((p?.imgFormat as "png" | "jpg") || "png");
    setDpi(typeof p?.dpi === "number" ? p.dpi : 200);
    setLongImage(typeof p?.longImage === "boolean" ? p.longImage : false);
    setWmMode((p?.wmMode as "text" | "image") || "text");
    setWmText(
      typeof p?.wmText === "string" ? p.wmText : "机密文档 · 仅供内部使用",
    );
    setWmPosition(
      (p?.wmPosition as
        | "tile"
        | "center"
        | "top_left"
        | "top_right"
        | "bottom_left"
        | "bottom_right") || "tile",
    );
    setWmOpacity(typeof p?.wmOpacity === "number" ? p.wmOpacity : 0.22);
    setWmFontSize(typeof p?.wmFontSize === "number" ? p.wmFontSize : 28);
    setWmAngle(typeof p?.wmAngle === "number" ? p.wmAngle : -35);
    setWmColor(typeof p?.wmColor === "string" ? p.wmColor : "#1D1D1F");
    setWmPagesScope((p?.wmPagesScope as "all" | "first") || "all");
  }, [bucket, action]);

  useEffect(() => {
    if (paramsBucketRef.current !== bucket) return;
    patchZoneParams(bucket, {
      outputName,
      pdfPageSize,
      normalizeMergeA4,
      ocrFormat,
      ocrPdfMode,
      ocrPageRange,
      scanMode,
      scanColorMode,
      scanStrength,
      scanAutoDeskew,
      scanSharpen,
      scanTiltDeg,
      scanPaperTexture,
      scanInkGrain,
      scanSeed,
      scanDpi,
      orgMode,
      ranges,
      rotateAngle,
      compressLevel,
      pptxMode,
      imgFormat,
      dpi,
      longImage,
      wmMode,
      wmText,
      wmPosition,
      wmOpacity,
      wmFontSize,
      wmAngle,
      wmColor,
      wmPagesScope,
    });
  }, [
    bucket,
    patchZoneParams,
    outputName,
    pdfPageSize,
    normalizeMergeA4,
    ocrFormat,
    ocrPdfMode,
    ocrPageRange,
    scanMode,
    scanColorMode,
    scanStrength,
    scanAutoDeskew,
    scanSharpen,
    scanTiltDeg,
    scanPaperTexture,
    scanInkGrain,
    scanSeed,
    scanDpi,
    orgMode,
    ranges,
    rotateAngle,
    compressLevel,
    pptxMode,
    imgFormat,
    dpi,
    longImage,
    wmMode,
    wmText,
    wmPosition,
    wmOpacity,
    wmFontSize,
    wmAngle,
    wmColor,
    wmPagesScope,
  ]);

  const handleUploadWmLogo = async (raw: FileList | null) => {
    if (!raw || raw.length === 0) return;
    setWmLogoUploading(true);
    setErrMsg(null);
    try {
      const uploaded = await uploadFiles([raw[0]]);
      if (uploaded[0]) setZoneLogo("doc:pdf-watermark:logo", uploaded[0]);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "上传 Logo 图片失败");
    } finally {
      setWmLogoUploading(false);
    }
  };

  // Sync Spotlight direct-jump sub-actions without wiping saved workspace files
  useEffect(() => {
    const validIds = new Set(ZONE_ACTIONS[zone].map((s) => s.id));
    const target = consumePendingAction();
    if (target && validIds.has(target as ActionId)) {
      setZoneSubAction(zone, target);
    }
    setErrMsg(null);
    setFieldError(null);
  }, [zone, pendingAction, consumePendingAction, setZoneSubAction]);

  const switchAction = (next: ActionId) => {
    setZoneSubAction(zone, next);
    setErrMsg(null);
    setFieldError(null);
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

  const currentWmParams: PdfWatermarkParams = {
    mode: wmMode,
    text: wmText,
    position: wmPosition,
    opacity: wmOpacity,
    fontSize: wmFontSize,
    angle: wmAngle,
    color: wmColor,
    pagesScope: wmPagesScope,
  };

  const applyWmParams = (next: PdfWatermarkParams) => {
    setWmMode(next.mode);
    setWmText(next.text);
    setWmPosition(next.position);
    setWmOpacity(next.opacity);
    setWmFontSize(next.fontSize);
    setWmAngle(next.angle);
    setWmColor(next.color);
    setWmPagesScope(next.pagesScope);
  };

  const handleStart = async (
    overrideScan?: ScanParams,
    overrideWm?: PdfWatermarkParams,
    overrideOcrMode?: OcrPdfMode,
  ) => {
    if (files.length === 0) return;
    if (action === "pdf-merge" && files.length < 2) {
      setErrMsg("合并 PDF 需要至少导入 2 个文件");
      return;
    }
    if (action === "pdf-split" && orgMode === "delete") {
      const total = files[0]?.meta.pages || 0;
      const picked = countSelectedPdfPages(ranges, total);
      if (!ranges.trim() || (total > 0 && picked === 0)) {
        setErrMsg("请先输入或通过「可视化选页」勾选要删除的页码");
        setFieldError("ranges");
        rangesInputRef.current?.focus();
        return;
      }
      if (total > 0 && picked >= total) {
        setErrMsg("不能删除全部页面，至少需要保留 1 页");
        setFieldError("ranges");
        rangesInputRef.current?.focus();
        return;
      }
    }
    setBusy(true);
    setErrMsg(null);
    setFieldError(null);
    try {
      const fileIds = files.map((f) => f.file_id);
      let tasks;
      if (action === "pdf-merge") {
        tasks = await mergePdfs({
          file_ids: fileIds,
          output_name: outputName,
          normalize_a4: normalizeMergeA4,
        });
      } else if (action === "pdf-split") {
        tasks = await organizePdf({
          file_id: files[0].file_id,
          mode: orgMode,
          ranges,
          rotate_angle: rotateAngle,
        });
      } else if (action === "pdf-compress") {
        tasks = await compressPdfs({ file_ids: fileIds, level: compressLevel });
      } else if (action === "pdf-watermark") {
        const effWm = overrideWm ?? currentWmParams;
        if (effWm.mode === "image" && !wmLogoFile) {
          setErrMsg("请先上传水印 Logo 图片");
          setBusy(false);
          return;
        }
        tasks = await watermarkPdf({
          file_ids: fileIds,
          mode: effWm.mode,
          text: effWm.text,
          watermark_file_id: wmLogoFile?.file_id ?? null,
          position: effWm.position,
          opacity: effWm.opacity,
          font_size: effWm.fontSize,
          angle: effWm.angle,
          color: effWm.color,
          pages_scope: effWm.pagesScope,
        });
      } else if (action === "pdf-security") {
        if (secMode === "encrypt") {
          if (!userPassword.trim() && !ownerPassword.trim()) {
            setErrMsg("请至少输入打开密码或权限管理密码");
            setFieldError("password");
            setBusy(false);
            userPasswordInputRef.current?.focus();
            return;
          }
          tasks = await encryptPdf({
            file_ids: fileIds,
            user_password: userPassword,
            owner_password: ownerPassword,
            allow_print: allowPrint,
            allow_copy: allowCopy,
          });
        } else {
          tasks = await decryptPdf({
            file_ids: fileIds,
            password: decryptPassword,
          });
        }
      } else if (action === "pdf-ocr") {
        tasks = await ocrExtract({
          file_ids: fileIds,
          output_format: ocrFormat,
          pdf_mode: overrideOcrMode ?? ocrPdfMode,
          dpi: 200,
          page_range: ocrPageRange.trim(),
        });
      } else if (action === "pdf-scan") {
        const eff = overrideScan ?? currentScanParams;
        tasks = await processScan({
          file_ids: fileIds,
          ...eff,
          output_format: "pdf",
          dpi: scanDpi,
        });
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

  const ocrRangeValidation = useMemo(
    () =>
      action === "pdf-ocr"
        ? validatePageRanges(
            ocrPageRange,
            files.length === 1 ? files[0]?.meta.pages : undefined,
          )
        : { valid: true },
    [action, ocrPageRange, files],
  );
  const ocrRangeInvalid = !ocrRangeValidation.valid;
  const pdfWmLogoMissing = action === "pdf-watermark" && wmMode === "image" && !wmLogoFile;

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
    "pdf-watermark": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      reorderable: false,
      maxFiles: 20,
      maxFileSizeMB: 200,
      label: "点击或拖入需要添加水印的 PDF 文档",
      hint: "支持中文斜向平铺文字水印与自定义 Logo 图片水印，保留正文可选中",
      tags: ["PDF"],
      cta: `添加水印 (${files.length})`,
    },
    "pdf-security": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      reorderable: false,
      maxFiles: 20,
      maxFileSizeMB: 200,
      label:
        secMode === "encrypt"
          ? "点击或拖入需要加密保护的 PDF 文档"
          : "点击或拖入需要移除密码的 PDF 文档",
      hint:
        secMode === "encrypt"
          ? "采用 AES-256 强加密，可设置阅读密码并限制打印与复制文字"
          : "输入已知密码一键移除 PDF 打开密码，导出无密码文档",
      tags: ["PDF"],
      cta:
        secMode === "encrypt"
          ? `加密保护 (${files.length})`
          : `移除密码 (${files.length})`,
    },
    "pdf-ocr": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      reorderable: false,
      maxFiles: 10,
      maxFileSizeMB: 200,
      label: "点击或拖入扫描版 PDF 文档",
      hint: "纯本地离线 OCR，默认提取为纯文本 (.txt)，也可导出可编辑 Word 或保留原画面的双层可搜索 PDF",
      tags: ["PDF", "OCR"],
      cta: `开始 OCR 识别 (${files.length})`,
    },
    "pdf-scan": {
      accept: ".pdf",
      extensions: ["pdf"],
      multiple: true,
      reorderable: false,
      maxFiles: 10,
      maxFileSizeMB: 200,
      label: "点击或拖入需要增强或仿真扫描的 PDF 文档",
      hint: "暗淡扫描件一键去阴影清底（保留红章），或将电子 PDF 全页仿真为真实纸质扫描件，支持样张逐页实时对比",
      tags: ["PDF", "SCAN"],
      cta: `生成扫描 PDF (${files.length})`,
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
      accept: ".png,.jpg,.jpeg,.jfif,.webp,.bmp",
      extensions: ["png", "jpg", "jpeg", "jfif", "webp", "bmp"],
      multiple: true,
      reorderable: true,
      maxFiles: 50,
      maxFileSizeMB: 50,
      label: "点击或拖入多张图片",
      hint: "支持拖拽排序与 Ctrl+V 粘贴，默认自动统一标准 A4 页面尺寸并居中适配",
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

  const deletePageTotal = files[0]?.meta.pages || 0;
  const deletePicked =
    action === "pdf-split" && orgMode === "delete"
      ? countSelectedPdfPages(ranges, deletePageTotal)
      : 0;
  const deleteAllSelected =
    action === "pdf-split" &&
    orgMode === "delete" &&
    files.length > 0 &&
    deletePageTotal > 0 &&
    deletePicked >= deletePageTotal;
  const deleteInvalid =
    action === "pdf-split" &&
    orgMode === "delete" &&
    files.length > 0 &&
    (!ranges.trim() ||
      (deletePageTotal > 0 &&
        (deletePicked === 0 || deletePicked >= deletePageTotal)));
  const rangesAriaInvalid =
    deleteAllSelected ||
    fieldError === "ranges" ||
    (action === "pdf-split" &&
      orgMode === "delete" &&
      files.length > 0 &&
      Boolean(ranges.trim()) &&
      deletePageTotal > 0 &&
      deletePicked === 0);
  const rangesDescribedBy =
    [
      deleteAllSelected ? "doc-delete-all-warning" : null,
      fieldError === "ranges" && errMsg ? "doc-error-banner" : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <div className="space-y-5">
      <div className="flex min-w-0 items-center justify-between gap-4">
        <SegmentedControl options={segments} value={action} onChange={switchAction} />
      </div>

      {needsLibreOffice && (
        <div
          role="status"
          aria-live="polite"
          className="animate-float-in rounded-2xl border border-amber-700/20 bg-amber-500/10 px-4 py-3 text-[12.5px] text-amber-900 dark:text-amber-200"
        >
          未检测到 LibreOffice：若本机未安装 Office / WPS，请前往右上角「偏好与引擎设置」配置 LibreOffice 路径。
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
              刚才在「{carryOverSource.label}」导入了 {carryOverSource.files.length} 个 PDF
              {!dropCfg.multiple && carryOverSource.files.length > 1 ? "（单文件模式将带入第 1 个）" : ""}
            </span>
            <button
              type="button"
              onClick={() =>
                setFiles(
                  dropCfg.multiple
                    ? carryOverSource.files.slice(0, dropCfg.maxFiles)
                    : [carryOverSource.files[0]],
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
          accept={dropCfg.accept}
          extensions={dropCfg.extensions}
          multiple={dropCfg.multiple}
          reorderable={dropCfg.reorderable}
          maxFiles={dropCfg.maxFiles}
          maxFileSizeMB={dropCfg.maxFileSizeMB}
          compact={action === "pdf-watermark" || action === "pdf-scan"}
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
              action === "pdf-watermark" || action === "pdf-scan"
                ? "flex flex-col gap-4"
                : "flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between"
            }
          >
            <div className="min-w-0 flex-1">
              {action === "pdf-watermark" ? (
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
                        label="类型"
                        value={wmMode}
                        onChange={(v) => setWmMode(v as "text" | "image")}
                        options={[
                          { value: "text", label: "文字水印" },
                          { value: "image", label: "Logo 图片" },
                        ]}
                      />
                      {wmMode === "text" ? (
                        <>
                          <label className="inline-flex shrink-0 items-center gap-1.5 text-[13px]">
                            <span style={{ color: "var(--ink-secondary)" }}>字号</span>
                            <input
                              type="number"
                              name="pdf-watermark-font-size"
                              inputMode="numeric"
                              autoComplete="off"
                              min={12}
                              max={120}
                              value={wmFontSize}
                              onChange={(e) => setWmFontSize(Number(e.target.value))}
                              className="mac-input tabular-nums w-20 rounded-full px-3 py-1.5 text-[12.5px]"
                            />
                          </label>
                          <label className="inline-flex basis-full items-center gap-2 text-[13px]">
                            <span className="shrink-0 whitespace-nowrap" style={{ color: "var(--ink-secondary)" }}>
                              文字
                            </span>
                            <input
                              type="text"
                              name="pdf-watermark-text"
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
                            disabled={wmLogoUploading}
                            onClick={() => wmLogoInputRef.current?.click()}
                            className="btn-ghost-glass inline-flex h-8 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-medium"
                          >
                            {wmLogoUploading ? (
                              <Loader2 size={13} className="shrink-0 animate-spin" aria-hidden="true" />
                            ) : (
                              <ImagePlus size={13} className="shrink-0" aria-hidden="true" />
                            )}
                            <span className="truncate" title={wmLogoFile ? wmLogoFile.name : undefined}>
                              {wmLogoFile ? wmLogoFile.name : "上传 Logo 图片"}
                            </span>
                          </button>
                          <input
                            ref={wmLogoInputRef}
                            type="file"
                            accept=".png,.jpg,.jpeg,.webp"
                            className="hidden"
                            onChange={(e) => {
                              void handleUploadWmLogo(e.target.files);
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
                      排布与透明度
                    </h2>
                    <div className="flex flex-wrap items-center gap-3">
                      <MacSelect
                        label="排布"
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
                          { value: "tile", label: "满页斜向平铺" },
                          { value: "center", label: "页面中央" },
                          { value: "bottom_right", label: "右下角" },
                          { value: "top_right", label: "右上角" },
                          { value: "bottom_left", label: "左下角" },
                          { value: "top_left", label: "左上角" },
                        ]}
                      />
                      <MacSelect
                        label="应用页面"
                        value={wmPagesScope}
                        onChange={(v) => setWmPagesScope(v as "all" | "first")}
                        options={[
                          { value: "all", label: "全部页面" },
                          { value: "first", label: "仅首页" },
                        ]}
                      />
                      <label className="inline-flex items-center gap-1.5 text-[13px]">
                        <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                          透明度 {Math.round(wmOpacity * 100)}%
                        </span>
                        <input
                          type="range"
                          name="pdf-watermark-opacity"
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
                          name="pdf-watermark-angle"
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
              ) : action === "pdf-scan" ? (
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
                      扫描模式与风格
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
                        label="清晰度"
                        value={scanDpi}
                        onChange={(v) => setScanDpi(Number(v))}
                        options={[
                          { value: 150, label: "150 DPI 轻量" },
                          { value: 200, label: "200 DPI 推荐" },
                          { value: 300, label: "300 DPI 印刷级" },
                        ]}
                      />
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
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-2 text-[13px]">
                        <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                          强度 {Math.round(scanStrength * 100)}%
                        </span>
                        <input
                          type="range"
                          name="pdf-scan-strength"
                          min={0}
                          max={100}
                          value={Math.round(scanStrength * 100)}
                          onChange={(e) =>
                            setScanStrength(Number(e.target.value) / 100)
                          }
                          className="w-24 accent-[var(--zone-accent)]"
                        />
                      </label>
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
                          <label className="inline-flex items-center gap-2 text-[13px]">
                            <span className="tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                              倾斜幅度 {scanTiltDeg.toFixed(1)}°
                            </span>
                            <input
                              type="range"
                              name="pdf-scan-tilt"
                              min={0}
                              max={25}
                              step={1}
                              value={Math.round(scanTiltDeg * 10)}
                              onChange={(e) =>
                                setScanTiltDeg(Number(e.target.value) / 10)
                              }
                              className="w-20 accent-[var(--zone-accent)]"
                            />
                          </label>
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
              ) : (
                <div className="flex flex-wrap items-center gap-3.5">
                  {action === "images-to-pdf" && (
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
                  )}

                  {action === "pdf-merge" && (
                    <MacToggle
                      checked={normalizeMergeA4}
                      onChange={setNormalizeMergeA4}
                      label="统一缩放至 A4 页面"
                    />
                  )}

                  {(action === "pdf-merge" || action === "images-to-pdf") && (
                    <label className="inline-flex items-center gap-2 text-[13px]">
                      <span style={{ color: "var(--ink-secondary)" }}>输出名称</span>
                      <input
                        type="text"
                        name="doc-output-name"
                        autoComplete="off"
                        spellCheck={false}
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
                        onChange={(v) => {
                          const nextMode = v as "every_page" | "ranges" | "delete" | "rotate";
                          setOrgMode(nextMode);
                          if (fieldError === "ranges") {
                            setFieldError(null);
                            setErrMsg(null);
                          }
                          if (nextMode === "delete" && ranges.trim() === "1-3") {
                            setRanges("");
                          }
                        }}
                        options={[
                          { value: "every_page", label: "逐页拆分 (ZIP)" },
                          { value: "ranges", label: "按页码范围提取" },
                          { value: "delete", label: "删除指定页码" },
                          { value: "rotate", label: "旋转指定页码" },
                        ]}
                      />
                      {orgMode !== "every_page" && (
                        <>
                          <label className="inline-flex items-center gap-2 text-[13px]">
                            <span style={{ color: "var(--ink-secondary)" }}>页码</span>
                            <input
                              ref={rangesInputRef}
                              id="doc-pdf-split-ranges"
                              name="pdf-split-ranges"
                              type="text"
                              autoComplete="off"
                              spellCheck={false}
                              value={ranges}
                              onChange={(e) => {
                                setRanges(e.target.value);
                                if (fieldError === "ranges") {
                                  setFieldError(null);
                                  setErrMsg(null);
                                }
                              }}
                              aria-invalid={rangesAriaInvalid || undefined}
                              aria-describedby={rangesDescribedBy}
                              placeholder={orgMode === "delete" ? "如 2, 4（勿全选）…" : "如 1-3, 5…"}
                              className="mac-input tabular-nums w-36 rounded-full px-3.5 py-1.5 text-[12.5px]"
                            />
                          </label>
                          <button
                            type="button"
                            disabled={files.length === 0}
                            onClick={() => setPagePickerOpen(true)}
                            className="btn-ghost-glass inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-medium disabled:cursor-not-allowed disabled:opacity-45"
                            title={
                              files.length === 0
                                ? "请先导入 PDF 文档"
                                : "打开页面缩略图直观勾选页码"
                            }
                          >
                            <Grid2x2 size={13} aria-hidden="true" />
                            可视化选页
                          </button>
                        </>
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

                  {action === "pdf-security" && (
                    <>
                      <MacSelect
                        label="模式"
                        value={secMode}
                        onChange={(v) => {
                          setSecMode(v as "encrypt" | "decrypt");
                          if (fieldError === "password") {
                            setFieldError(null);
                            setErrMsg(null);
                          }
                        }}
                        options={[
                          { value: "encrypt", label: "AES-256 加密保护" },
                          { value: "decrypt", label: "输入已知密码解密" },
                        ]}
                      />
                      {secMode === "encrypt" ? (
                        <>
                          <label className="inline-flex items-center gap-2 text-[13px]">
                            <span style={{ color: "var(--ink-secondary)" }}>打开密码</span>
                            <input
                              ref={userPasswordInputRef}
                              id="doc-pdf-user-password"
                              name="pdf-user-password"
                              type="password"
                              autoComplete="new-password"
                              spellCheck={false}
                              value={userPassword}
                              onChange={(e) => {
                                setUserPassword(e.target.value);
                                if (fieldError === "password") {
                                  setFieldError(null);
                                  setErrMsg(null);
                                }
                              }}
                              aria-invalid={fieldError === "password" || undefined}
                              aria-describedby={
                                fieldError === "password" && errMsg
                                  ? "doc-error-banner"
                                  : undefined
                              }
                              placeholder="阅读时需输入…"
                              className="mac-input w-36 rounded-full px-3.5 py-1.5 text-[12.5px]"
                            />
                          </label>
                          <label className="inline-flex items-center gap-2 text-[13px]">
                            <span style={{ color: "var(--ink-secondary)" }}>权限密码</span>
                            <input
                              id="doc-pdf-owner-password"
                              name="pdf-owner-password"
                              type="password"
                              autoComplete="new-password"
                              spellCheck={false}
                              value={ownerPassword}
                              onChange={(e) => {
                                setOwnerPassword(e.target.value);
                                if (fieldError === "password") {
                                  setFieldError(null);
                                  setErrMsg(null);
                                }
                              }}
                              aria-invalid={fieldError === "password" || undefined}
                              aria-describedby={
                                fieldError === "password" && errMsg
                                  ? "doc-error-banner"
                                  : undefined
                              }
                              placeholder="可选，默认同上…"
                              className="mac-input w-36 rounded-full px-3.5 py-1.5 text-[12.5px]"
                            />
                          </label>
                          <MacToggle
                            checked={allowPrint}
                            onChange={setAllowPrint}
                            label="允许打印"
                          />
                          <MacToggle
                            checked={allowCopy}
                            onChange={setAllowCopy}
                            label="允许复制文字"
                          />
                        </>
                      ) : (
                        <label className="inline-flex items-center gap-2 text-[13px]">
                          <span style={{ color: "var(--ink-secondary)" }}>当前密码</span>
                          <input
                            id="doc-pdf-decrypt-password"
                            name="pdf-decrypt-password"
                            type="password"
                            autoComplete="off"
                            spellCheck={false}
                            value={decryptPassword}
                            onChange={(e) => setDecryptPassword(e.target.value)}
                            placeholder="输入打开或权限密码…"
                            className="mac-input w-44 rounded-full px-3.5 py-1.5 text-[12.5px]"
                          />
                        </label>
                      )}
                    </>
                  )}

                  {action === "pdf-ocr" && (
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
                      <MacSelect
                        label="识别策略"
                        value={ocrPdfMode}
                        onChange={(v) => setOcrPdfMode(v as OcrPdfMode)}
                        options={[
                          { value: "auto", label: "智能识别（自动识别扫描页与图文混排页）" },
                          { value: "force", label: "强制全部页面重新识别" },
                        ]}
                      />
                      <label className="inline-flex items-center gap-2 text-[13px]">
                        <span style={{ color: "var(--ink-secondary)" }}>页码范围</span>
                        <input
                          type="text"
                          name="pdf-ocr-page-range"
                          autoComplete="off"
                          spellCheck={false}
                          aria-invalid={ocrRangeInvalid}
                          value={ocrPageRange}
                          onChange={(e) => setOcrPageRange(e.target.value)}
                          placeholder="留空为全部，如 2 或 1-3…"
                          className="mac-input tabular-nums w-44 rounded-full px-3.5 py-1.5 text-[12.5px]"
                          style={
                            ocrRangeInvalid
                              ? { borderColor: "var(--status-err)" }
                              : undefined
                          }
                        />
                      </label>
                      {ocrRangeValidation.error ? (
                        <span
                          role="alert"
                          className="basis-full text-[11.5px] font-medium"
                          style={{ color: "var(--status-err)" }}
                        >
                          {ocrRangeValidation.error}
                        </span>
                      ) : (
                        <span className="basis-full text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
                          说明：由 RapidOCR ONNX 本地离线识别，隐私文档不上传云端；「双层可搜索 PDF」保留原版面并叠加透明文字层。
                        </span>
                      )}
                    </>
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
              )}
            </div>

            <div
              className={`flex w-full shrink-0 flex-col gap-2 sm:flex-row sm:items-center ${
                action === "pdf-watermark" || action === "pdf-scan"
                  ? "sm:justify-end"
                  : "sm:w-auto"
              }`}
            >
              {action === "pdf-watermark" && (
                <button
                  type="button"
                  disabled={busy || files.length === 0}
                  onClick={() => setWmPreviewOpen(true)}
                  className="btn-ghost-glass inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
                >
                  <Eye size={14} aria-hidden="true" />
                  <span>水印样张预览</span>
                </button>
              )}

              {action === "pdf-scan" && (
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
                disabled={
                  files.length === 0 ||
                  (action === "pdf-merge" && files.length < 2) ||
                  deleteInvalid ||
                  ocrRangeInvalid ||
                  pdfWmLogoMissing ||
                  busy
                }
                onClick={() => void handleStart()}
                className="btn-espresso inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full px-6 py-2.5 text-[13.5px] font-medium sm:w-auto"
              >
                <span>
                  {busy
                    ? "正在提交…"
                    : files.length === 0
                      ? "导入文件后开始"
                      : pdfWmLogoMissing
                        ? "请先上传 Logo 图片"
                        : ocrRangeInvalid
                          ? "页码格式无效"
                          : deleteInvalid
                            ? deletePageTotal > 0 && deletePicked >= deletePageTotal
                              ? "至少保留 1 页"
                              : "请选择要删除的页码"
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

        {deleteAllSelected && (
          <div
            id="doc-delete-all-warning"
            role="alert"
            aria-live="polite"
            className="mt-3 rounded-2xl border border-amber-700/20 bg-amber-500/10 px-3.5 py-2 text-[12px] text-amber-900 dark:border-amber-400/25 dark:text-amber-200"
          >
            当前已选中全部 {files[0].meta.pages} 页，不能删除整份文档，请至少保留 1 页。
          </div>
        )}

        {action === "pdf-merge" && files.length === 1 && (
          <div
            role="status"
            aria-live="polite"
            className="mt-3 text-[12px]"
            style={{ color: "var(--ink-muted)" }}
          >
            再添加至少 1 个 PDF 文件即可开始合并。
          </div>
        )}

        {errMsg && (
          <div
            id="doc-error-banner"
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
          onForceOcr={
            action === "pdf-ocr"
              ? () => {
                  setOcrPdfMode("force");
                  void handleStart(undefined, undefined, "force");
                }
              : undefined
          }
        />
      </GlassStage>

      {action === "pdf-scan" && (
        <ScanPreviewModal
          open={scanPreviewOpen}
          files={files}
          initialParams={currentScanParams}
          sourceKind="pdf"
          onClose={() => setScanPreviewOpen(false)}
          onApply={applyScanParams}
          onApplyAndProcess={(next) => {
            applyScanParams(next);
            void handleStart(next);
          }}
        />
      )}

      {action === "pdf-watermark" && (
        <PdfWatermarkPreviewModal
          open={wmPreviewOpen}
          files={files}
          logoFile={wmLogoFile}
          initialParams={currentWmParams}
          onClose={() => setWmPreviewOpen(false)}
          onApply={applyWmParams}
          onApplyAndProcess={(next) => {
            applyWmParams(next);
            void handleStart(undefined, next);
          }}
        />
      )}

      {action === "pdf-split" && orgMode !== "every_page" && (
        <PdfPagePickerModal
          open={pagePickerOpen}
          file={files[0] ?? null}
          mode={orgMode}
          rotateAngle={rotateAngle}
          initialRanges={ranges}
          onClose={() => setPagePickerOpen(false)}
          onApply={(nextRanges) => {
            setRanges(nextRanges);
            if (fieldError === "ranges") {
              setFieldError(null);
              setErrMsg(null);
            }
          }}
        />
      )}
    </div>
  );
};
