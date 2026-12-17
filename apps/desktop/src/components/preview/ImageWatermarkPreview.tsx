import React, { useEffect, useRef, useState } from "react";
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
  const [logoImg, setLogoImg] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    let active = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (active) setBaseImg(img);
    };
    img.src = getRawFileUrl(file.file_id);
    return () => {
      active = false;
    };
  }, [file.file_id]);

  useEffect(() => {
    if (mode !== "image" || !logoFile) {
      setLogoImg(null);
      return;
    }
    let active = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (active) setLogoImg(img);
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
          className="text-[11px] font-semibold tracking-[0.06em]"
          style={{ color: "var(--ink-muted)" }}
        >
          实时水印效果预览（首张样图）
        </span>
        <span className="tabular-nums text-[11px]" style={{ color: "var(--ink-muted)" }}>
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
        <canvas
          ref={canvasRef}
          className="block max-w-full rounded-[8px] shadow-sm"
        />
      </div>
    </div>
  );
};
