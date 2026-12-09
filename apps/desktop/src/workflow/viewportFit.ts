import type { Viewport } from "@xyflow/react";
import type { WorkflowNode } from "./types";

const DEFAULT_NODE_WIDTH = 212;
const DEFAULT_NODE_HEIGHT = 112;

export interface FitViewportOptions {
  /** Extra clearance reserved at the bottom (e.g., for zoom bar / minimap) */
  extraBottomPadding?: number;
  minZoom?: number;
  maxZoomSmallGraph?: number;
  maxZoomNormal?: number;
}

/**
 * Deterministic Bounding-Box Fit-to-View calculator.
 * Computes the exact bounding box across all nodes (using measured DOM sizes when
 * available, falling back to stable card dimensions) and centers the entire workflow
 * cleanly inside the visible central canvas with safe 48–72px margins.
 */
export function computeFitViewport(
  nodes: WorkflowNode[],
  canvasWidth: number,
  canvasHeight: number,
  options: FitViewportOptions = {},
): Viewport {
  if (nodes.length === 0 || canvasWidth <= 40 || canvasHeight <= 40) {
    return { x: 0, y: 0, zoom: 1 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    const w = n.measured?.width ?? n.width ?? DEFAULT_NODE_WIDTH;
    const h = n.measured?.height ?? n.height ?? DEFAULT_NODE_HEIGHT;
    const x1 = n.position.x;
    const y1 = n.position.y;
    const x2 = x1 + w;
    const y2 = y1 + h;
    if (x1 < minX) minX = x1;
    if (y1 < minY) minY = y1;
    if (x2 > maxX) maxX = x2;
    if (y2 > maxY) maxY = y2;
  }

  const boxW = Math.max(1, maxX - minX);
  const boxH = Math.max(1, maxY - minY);

  // Adaptive 48–72px margins scaled cleanly on compact viewports so nodes never clip
  const padX = Math.max(
    28,
    Math.min(72, Math.round(canvasWidth * 0.065), Math.floor(canvasWidth * 0.16)),
  );
  const padTop = Math.max(
    28,
    Math.min(64, Math.round(canvasHeight * 0.08), Math.floor(canvasHeight * 0.18)),
  );
  const baseBottom = Math.max(
    36,
    Math.min(72, Math.round(canvasHeight * 0.095), Math.floor(canvasHeight * 0.2)),
  );
  const padBottom = Math.min(
    Math.floor(canvasHeight * 0.26),
    baseBottom + (options.extraBottomPadding ?? 8),
  );

  const availW = Math.max(120, canvasWidth - padX * 2);
  const availH = Math.max(100, canvasHeight - padTop - padBottom);

  const minZoom = options.minZoom ?? 0.36;
  const maxZoom =
    nodes.length <= 3
      ? (options.maxZoomSmallGraph ?? 1.12)
      : (options.maxZoomNormal ?? 1.0);

  const rawZoom = Math.min(availW / boxW, availH / boxH);
  const zoom = Number(
    Math.max(minZoom, Math.min(maxZoom, rawZoom)).toFixed(4),
  );

  const renderedW = boxW * zoom;
  const renderedH = boxH * zoom;

  const x = Math.round(
    padX + (availW - renderedW) / 2 - minX * zoom,
  );
  const y = Math.round(
    padTop + (availH - renderedH) / 2 - minY * zoom,
  );

  return { x, y, zoom };
}
