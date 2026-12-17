import React, { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { getRawFileUrl, UploadedFile } from "../../api/client";

export interface NormalizedCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type AspectPreset = {
  id: string;
  label: string;
  ratio: number | null; // width / height, null = free
};

const ASPECT_PRESETS: AspectPreset[] = [
  { id: "free", label: "自由比例", ratio: null },
  { id: "1:1", label: "1:1 头像", ratio: 1 },
  { id: "4:3", label: "4:3 通用", ratio: 4 / 3 },
  { id: "16:9", label: "16:9 宽屏", ratio: 16 / 9 },
  { id: "3:4", label: "3:4 竖版", ratio: 3 / 4 },
  { id: "9:16", label: "9:16 手机", ratio: 9 / 16 },
];

type DragKind = "move" | "nw" | "ne" | "sw" | "se" | null;

interface ImageCropCanvasProps {
  file: UploadedFile;
  rect: NormalizedCropRect;
  onChange: (next: NormalizedCropRect) => void;
}

const MIN_NORM = 0.05;

function clampRect(r: NormalizedCropRect): NormalizedCropRect {
  const width = Math.max(MIN_NORM, Math.min(1, r.width));
  const height = Math.max(MIN_NORM, Math.min(1, r.height));
  const x = Math.max(0, Math.min(1 - width, r.x));
  const y = Math.max(0, Math.min(1 - height, r.y));
  return { x, y, width, height };
}

export const ImageCropCanvas: React.FC<ImageCropCanvasProps> = ({
  file,
  rect,
  onChange,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({
    w: file.meta.width || 0,
    h: file.meta.height || 0,
  });
  const [aspectId, setAspectId] = useState<string>("free");
  const dragRef = useRef<{
    kind: DragKind;
    startClientX: number;
    startClientY: number;
    startRect: NormalizedCropRect;
    stageW: number;
    stageH: number;
  } | null>(null);

  useEffect(() => {
    setNaturalSize({
      w: file.meta.width || 0,
      h: file.meta.height || 0,
    });
    setAspectId("free");
  }, [file.file_id, file.meta.width, file.meta.height]);

  const activeRatio =
    ASPECT_PRESETS.find((p) => p.id === aspectId)?.ratio ?? null;

  const imgW = naturalSize.w || 1;
  const imgH = naturalSize.h || 1;
  const pxX = Math.round(rect.x * imgW);
  const pxY = Math.round(rect.y * imgH);
  const pxW = Math.max(1, Math.round(rect.width * imgW));
  const pxH = Math.max(1, Math.round(rect.height * imgH));

  const applyAspectPreset = (preset: AspectPreset) => {
    setAspectId(preset.id);
    if (!preset.ratio || !naturalSize.w || !naturalSize.h) return;
    const imgAspect = naturalSize.w / naturalSize.h;
    // Normalized ratio = (cropW / imgW) / (cropH / imgH) = preset.ratio / imgAspect
    const normRatio = preset.ratio / imgAspect;
    let nextW = 0.84;
    let nextH = nextW / normRatio;
    if (nextH > 0.84) {
      nextH = 0.84;
      nextW = nextH * normRatio;
    }
    nextW = Math.min(1, Math.max(MIN_NORM, nextW));
    nextH = Math.min(1, Math.max(MIN_NORM, nextH));
    onChange({
      x: (1 - nextW) / 2,
      y: (1 - nextH) / 2,
      width: nextW,
      height: nextH,
    });
  };

  const beginDrag = (e: React.PointerEvent, kind: DragKind) => {
    e.preventDefault();
    e.stopPropagation();
    const box = stageRef.current?.getBoundingClientRect();
    if (!box || box.width < 10 || box.height < 10) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      kind,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRect: { ...rect },
      stageW: box.width,
      stageH: box.height,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || !d.kind) return;
    const dx = (e.clientX - d.startClientX) / d.stageW;
    const dy = (e.clientY - d.startClientY) / d.stageH;
    const sr = d.startRect;

    if (d.kind === "move") {
      onChange(
        clampRect({
          x: sr.x + dx,
          y: sr.y + dy,
          width: sr.width,
          height: sr.height,
        }),
      );
      return;
    }

    let left = sr.x;
    let top = sr.y;
    let right = sr.x + sr.width;
    let bottom = sr.y + sr.height;

    if (d.kind.includes("w")) left = Math.max(0, Math.min(right - MIN_NORM, sr.x + dx));
    if (d.kind.includes("e")) right = Math.min(1, Math.max(left + MIN_NORM, sr.x + sr.width + dx));
    if (d.kind.includes("n")) top = Math.max(0, Math.min(bottom - MIN_NORM, sr.y + dy));
    if (d.kind.includes("s")) bottom = Math.min(1, Math.max(top + MIN_NORM, sr.y + sr.height + dy));

    if (activeRatio && naturalSize.w > 0 && naturalSize.h > 0) {
      const normRatio = activeRatio / (naturalSize.w / naturalSize.h);
      let w = right - left;
      let h = w / normRatio;
      if (d.kind.includes("n")) {
        top = bottom - h;
        if (top < 0) {
          top = 0;
          h = bottom;
          w = h * normRatio;
          if (d.kind.includes("w")) left = Math.max(0, right - w);
          else right = Math.min(1, left + w);
        }
      } else {
        bottom = top + h;
        if (bottom > 1) {
          bottom = 1;
          h = 1 - top;
          w = h * normRatio;
          if (d.kind.includes("w")) left = Math.max(0, right - w);
          else right = Math.min(1, left + w);
        }
      }
    }

    onChange(
      clampRect({
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      }),
    );
  };

  const endDrag = (e: React.PointerEvent) => {
    if (dragRef.current) {
      if ((e.currentTarget as HTMLElement).hasPointerCapture?.(e.pointerId)) {
        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
      }
      dragRef.current = null;
    }
  };

  const updatePxField = (field: "x" | "y" | "w" | "h", rawVal: number) => {
    if (!Number.isFinite(rawVal) || !naturalSize.w || !naturalSize.h) return;
    setAspectId("free");
    const next = { ...rect };
    if (field === "x") next.x = Math.max(0, rawVal) / naturalSize.w;
    else if (field === "y") next.y = Math.max(0, rawVal) / naturalSize.h;
    else if (field === "w") next.width = Math.max(1, rawVal) / naturalSize.w;
    else if (field === "h") next.height = Math.max(1, rawVal) / naturalSize.h;
    onChange(clampRect(next));
  };

  return (
    <div
      className="space-y-3 rounded-[18px] p-4"
      style={{
        background: "var(--glass-subsurface)",
        border: "1px solid var(--hairline)",
      }}
    >
      {/* Aspect Ratio Presets + Live Dimension Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {ASPECT_PRESETS.map((preset) => {
            const active = aspectId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyAspectPreset(preset)}
                className="cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors"
                style={{
                  background: active ? "var(--zone-accent-soft)" : "var(--glass-well)",
                  color: active ? "var(--zone-accent)" : "var(--ink-secondary)",
                  border: active
                    ? "1px solid var(--zone-accent-border)"
                    : "1px solid transparent",
                }}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => {
            setAspectId("free");
            onChange({ x: 0, y: 0, width: 1, height: 1 });
          }}
          className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium"
        >
          <RotateCcw size={11.5} />
          重置全图
        </button>
      </div>

      {/* Interactive Crop Canvas */}
      <div
        className="flex items-center justify-center overflow-hidden rounded-[14px] p-3 select-none"
        style={{
          background: "var(--glass-well)",
          border: "1px solid var(--hairline)",
        }}
      >
        <div
          ref={stageRef}
          className="relative inline-block max-h-[340px] max-w-full overflow-hidden rounded-[8px]"
        >
          <img
            src={getRawFileUrl(file.file_id)}
            alt={file.name}
            draggable={false}
            onLoad={(e) => {
              const nw = e.currentTarget.naturalWidth;
              const nh = e.currentTarget.naturalHeight;
              if (nw > 0 && nh > 0) setNaturalSize({ w: nw, h: nh });
            }}
            className="block max-h-[340px] max-w-full object-contain"
          />

          {/* Outside Darkened Mask (4 regions around crop box) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 right-0 left-0 bg-black/52"
            style={{ height: `${rect.y * 100}%` }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-0 bottom-0 left-0 bg-black/52"
            style={{ height: `${Math.max(0, (1 - rect.y - rect.height) * 100)}%` }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-0 bg-black/52"
            style={{
              top: `${rect.y * 100}%`,
              height: `${rect.height * 100}%`,
              width: `${rect.x * 100}%`,
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-0 bg-black/52"
            style={{
              top: `${rect.y * 100}%`,
              height: `${rect.height * 100}%`,
              width: `${Math.max(0, (1 - rect.x - rect.width) * 100)}%`,
            }}
          />

          {/* Interactive Crop Selection Box */}
          <div
            onPointerDown={(e) => beginDrag(e, "move")}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            className="absolute cursor-move touch-none border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]"
            style={{
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.width * 100}%`,
              height: `${rect.height * 100}%`,
            }}
          >
            {/* Rule-of-Thirds Grid */}
            <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
              {Array.from({ length: 9 }).map((_, idx) => (
                <span
                  key={idx}
                  className="border border-white/25"
                />
              ))}
            </div>

            {/* 4 Corner Handles */}
            {(["nw", "ne", "sw", "se"] as const).map((corner) => (
              <div
                key={corner}
                onPointerDown={(e) => beginDrag(e, corner)}
                onPointerMove={handlePointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                className={`absolute h-4 w-4 touch-none rounded-full border-2 border-white shadow ${
                  corner === "nw"
                    ? "-top-2 -left-2 cursor-nwse-resize"
                    : corner === "ne"
                      ? "-top-2 -right-2 cursor-nesw-resize"
                      : corner === "sw"
                        ? "-bottom-2 -left-2 cursor-nesw-resize"
                        : "-right-2 -bottom-2 cursor-nwse-resize"
                }`}
                style={{ background: "var(--zone-accent)" }}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Exact Pixel Readout & Manual Fine-Tuning */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 text-[12px]">
        <span className="tabular-nums font-medium" style={{ color: "var(--ink-secondary)" }}>
          {naturalSize.w > 0
            ? `原图 ${naturalSize.w} × ${naturalSize.h} px → 裁剪后 ${pxW} × ${pxH} px`
            : "拖拽选框或四角手柄调整裁剪区域"}
        </span>

        {naturalSize.w > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1">
              <span style={{ color: "var(--ink-muted)" }}>X</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, naturalSize.w - 1)}
                value={pxX}
                onChange={(e) => updatePxField("x", Number(e.target.value))}
                className="mac-input tabular-nums w-16 rounded-full px-2.5 py-1 text-[11.5px]"
              />
            </label>
            <label className="inline-flex items-center gap-1">
              <span style={{ color: "var(--ink-muted)" }}>Y</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, naturalSize.h - 1)}
                value={pxY}
                onChange={(e) => updatePxField("y", Number(e.target.value))}
                className="mac-input tabular-nums w-16 rounded-full px-2.5 py-1 text-[11.5px]"
              />
            </label>
            <label className="inline-flex items-center gap-1">
              <span style={{ color: "var(--ink-muted)" }}>宽</span>
              <input
                type="number"
                min={1}
                max={naturalSize.w}
                value={pxW}
                onChange={(e) => updatePxField("w", Number(e.target.value))}
                className="mac-input tabular-nums w-18 rounded-full px-2.5 py-1 text-[11.5px]"
              />
            </label>
            <label className="inline-flex items-center gap-1">
              <span style={{ color: "var(--ink-muted)" }}>高</span>
              <input
                type="number"
                min={1}
                max={naturalSize.h}
                value={pxH}
                onChange={(e) => updatePxField("h", Number(e.target.value))}
                className="mac-input tabular-nums w-18 rounded-full px-2.5 py-1 text-[11.5px]"
              />
            </label>
          </div>
        )}
      </div>
    </div>
  );
};
