import React, { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { getRawFileUrl, UploadedFile } from "../../api/client";

interface ImageWatermarkPreviewProps {
  file: UploadedFile;
  mode: "text" | "image";
  text: string;
  logoFile: UploadedFile | null;
  position: "tile" | "center" | "top_left" | "top_right" | "bottom_left" | "bottom_right";
  opacity: number;
  fontSize: number;
  angle: number;
  color: string;
}

/**
 * Real-time WYSIWYG canvas watermark preview for Image Studio.
 * Mirrors backend watermark_image layout (tile / center / 4 corners, angle, opacity, color, font size).
 */
export const ImageWatermarkPreview: React.FC<ImageWatermarkPreviewProps> = ({
  file,
  mode,
  text,
  logoFile,
  position,
  opacity,
  fontSize,
  angle,
  color,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [baseImg, setBaseImg] = useState<HTMLImageElement | null>(null);
  const [baseLoading, setBaseLoading] = useState(true);
  const [baseError, setBaseError] = useState<string | null>(null);
  const [logoImg, setLogoImg] = useState<HTMLImageElement | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setBaseImg(null);
    setBaseLoading(true);
    setBaseError(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (active) {
        setBaseImg(img);
        setBaseLoading(false);
      }
    };
    img.onerror = () => {
      if (active) {
        setBaseImg(null);
        setBaseLoading(false);
        setBaseError("预览原图加载失败，请确认文件完整且引擎连接正常");
      }
    };
    img.src = getRawFileUrl(file.file_id);
    return () => {
      active = false;
    };
  }, [file.file_id]);

  useEffect(() => {
    setLogoError(null);
    if (mode !== "image" || !logoFile) {
      setLogoImg(null);
      return;
    }
    let active = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (active) {
        setLogoImg(img);
        setLogoError(null);
      }
    };
    img.onerror = () => {
      if (active) {
        setLogoImg(null);
        setLogoError("水印 Logo 图片加载失败，当前仅显示文字占位预览");
      }
    };
    img.src = getRawFileUrl(logoFile.file_id);
    return () => {
      active = false;
    };
  }, [mode, logoFile?.file_id]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !baseImg) return;
    const natW = baseImg.naturalWidth || 800;
    const natH = baseImg.naturalHeight || 500;
    const maxPreviewW = 760;
    const maxPreviewH = 260;
    const scale = Math.min(maxPreviewW / natW, maxPreviewH / natH, 1);
    const drawW = Math.max(1, Math.round(natW * scale));
    const drawH = Math.max(1, Math.round(natH * scale));

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(drawW * dpr);
    canvas.height = Math.round(drawH * dpr);
    canvas.style.width = `${drawW}px`;
    canvas.style.height = `${drawH}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, drawW, drawH);
    ctx.drawImage(baseImg, 0, 0, drawW, drawH);

    ctx.save();
    ctx.globalAlpha = Math.max(0.05, Math.min(1, opacity));
    const rad = (-angle * Math.PI) / 180;
    const margin = Math.max(10, Math.round(Math.min(drawW, drawH) * 0.04));

    const drawStampAt = (cx: number, cy: number) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rad);
      if (mode === "image" && logoImg) {
        const targetW = Math.max(18, Math.round(drawW * 0.18));
        const ratio = logoImg.naturalHeight / Math.max(1, logoImg.naturalWidth);
        const targetH = Math.max(12, Math.round(targetW * ratio));
        ctx.drawImage(logoImg, -targetW / 2, -targetH / 2, targetW, targetH);
      } else {
        const scaledFont = Math.max(8, Math.round(fontSize * scale));
        ctx.font = `600 ${scaledFont}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
        ctx.fillStyle = color || "#1D1D1F";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text || "OmniToolbox", 0, 0);
      }
      ctx.restore();
    };

    if (position === "tile") {
      const scaledFont = Math.max(8, Math.round(fontSize * scale));
      ctx.font = `600 ${scaledFont}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
      const stampW =
        mode === "image" && logoImg
          ? Math.max(24, drawW * 0.18)
          : Math.max(40, ctx.measureText(text || "OmniToolbox").width);
      const stampH = mode === "image" && logoImg ? stampW * 0.6 : scaledFont * 1.3;
      const stepX = Math.max(64, Math.round(stampW * 1.45));
      const stepY = Math.max(48, Math.round(stampH * 2.6));
      for (let y = -stepY; y < drawH + stepY; y += stepY) {
        const offset = Math.floor(y / stepY) % 2 === 0 ? 0 : stepX / 2;
        for (let x = -stepX; x < drawW + stepX; x += stepX) {
          drawStampAt(x + offset, y);
        }
      }
    } else if (position === "center") {
      drawStampAt(drawW / 2, drawH / 2);
    } else {
      const scaledFont = Math.max(8, Math.round(fontSize * scale));
      ctx.font = `600 ${scaledFont}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
      const approxHalfW =
        mode === "image" && logoImg
          ? Math.max(12, drawW * 0.09)
          : Math.min(drawW * 0.4, ctx.measureText(text || "OmniToolbox").width / 2);
      const approxHalfH =
        mode === "image" && logoImg ? approxHalfW * 0.6 : scaledFont * 0.7;
      const cx =
        position === "top_left" || position === "bottom_left"
          ? margin + approxHalfW
          : drawW - margin - approxHalfW;
      const cy =
        position === "top_left" || position === "top_right"
          ? margin + approxHalfH
          : drawH - margin - approxHalfH;
      drawStampAt(cx, cy);
    }

    ctx.restore();
  }, [baseImg, logoImg, mode, text, position, opacity, fontSize, angle, color]);

  return (
    <div
      className="space-y-2 rounded-[16px] p-3.5"
      style={{
        background: "var(--glass-subsurface)",
        border: "1px solid var(--hairline)",
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className="shrink-0 text-[11px] font-semibold tracking-[0.06em]"
          style={{ color: "var(--ink-muted)" }}
        >
          实时水印效果预览（首张样图）
        </span>
        <span
          className="tabular-nums min-w-0 truncate text-[11px]"
          style={{ color: "var(--ink-muted)" }}
          title={file.name}
        >
          {file.name}
          {file.meta.width && file.meta.height ? ` · ${file.meta.width} × ${file.meta.height}` : ""}
        </span>
      </div>
      <div
        className="flex min-h-[140px] items-center justify-center overflow-hidden rounded-[12px] p-2.5"
        style={{
          background: "var(--glass-well)",
          border: "1px solid var(--hairline)",
        }}
      >
        {baseError ? (
          <div
            role="alert"
            aria-live="polite"
            className="px-4 py-6 text-center text-[12px] text-rose-700 dark:text-rose-300"
          >
            {baseError}
          </div>
        ) : baseLoading ? (
          <div
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-2 px-4 py-6 text-[12px]"
            style={{ color: "var(--ink-muted)" }}
          >
            <Loader2 size={14} aria-hidden="true" className="animate-spin" />
            正在加载样图预览…
          </div>
        ) : null}
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={`图片水印实时预览：${file.name}`}
          className={
            baseLoading || Boolean(baseError)
              ? "hidden"
              : "block max-w-full rounded-[8px] shadow-sm"
          }
        />
      </div>
      {logoError && mode === "image" && (
        <div
          role="alert"
          aria-live="polite"
          className="rounded-lg border border-amber-500/25 bg-amber-500/8 px-3 py-1.5 text-[11.5px] text-amber-800 dark:text-amber-300"
        >
          {logoError}
        </div>
      )}
    </div>
  );
};
