import type { Viewport } from "@xyflow/react";
import type { WorkflowNode } from "./types";

const DEFAULT_NODE_WIDTH = 212;
const DEFAULT_NODE_HEIGHT = 112;

export const COMPACT_WORKFLOW_WINDOW_WIDTH = 1120;
export const COMPACT_MINIMAP_WINDOW_WIDTH = 1024;
export const COMPACT_MINIMAP_WINDOW_HEIGHT = 680;
export const COMPACT_MINIMAP_CANVAS_WIDTH = 620;
export const COMPACT_MINIMAP_CANVAS_HEIGHT = 440;

export function shouldAutoCollapseInspector(windowWidth: number): boolean {
  return windowWidth < COMPACT_WORKFLOW_WINDOW_WIDTH;
}

export function shouldAutoCollapseMinimapForWindow(
  windowWidth: number,
  windowHeight: number,
): boolean {
  return (
    windowWidth < COMPACT_MINIMAP_WINDOW_WIDTH ||
    windowHeight < COMPACT_MINIMAP_WINDOW_HEIGHT
  );
}

export function shouldAutoCollapseMinimapForCanvas(
  canvasWidth: number,
  canvasHeight: number,
): boolean {
  return (
    canvasWidth < COMPACT_MINIMAP_CANVAS_WIDTH ||
    canvasHeight < COMPACT_MINIMAP_CANVAS_HEIGHT
  );
}

export interface OverlayFootprint {
  width: number;
  height: number;
}

export interface FitViewportOptions {
  /** Extra clearance reserved at the top (e.g., for the floating glass canvas HUD) */
  extraTopPadding?: number;
  /** Extra clearance reserved at the bottom (e.g., for zoom bar / minimap) */
  extraBottomPadding?: number;
  /** Optional bottom-right overlay footprint (e.g., expanded or collapsed minimap) to keep clear of all nodes */
  bottomRightObstacle?: OverlayFootprint;
  /** Optional bottom-left overlay footprint (e.g., zoom controls) to keep clear of all nodes */
  bottomLeftObstacle?: OverlayFootprint;
  minZoom?: number;
  maxZoomSmallGraph?: number;
  maxZoomNormal?: number;
}

interface Box2D {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function rectsOverlap(a: Box2D, b: Box2D): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function hasAnyObstacleCollision(
  nodeBoxes: Box2D[],
  vp: Viewport,
  obstacles: Box2D[],
): boolean {
  if (obstacles.length === 0) return false;
  for (const nb of nodeBoxes) {
    const rendered: Box2D = {
      left: vp.x + nb.left * vp.zoom,
      top: vp.y + nb.top * vp.zoom,
      right: vp.x + nb.right * vp.zoom,
      bottom: vp.y + nb.bottom * vp.zoom,
    };
    for (const obs of obstacles) {
      if (rectsOverlap(rendered, obs)) return true;
    }
  }
  return false;
}

/**
 * Deterministic Bounding-Box Fit-to-View calculator.
 * Computes the exact bounding box across all nodes (using measured DOM sizes when
 * available, falling back to stable card dimensions) and centers the entire workflow
 * cleanly inside the visible central canvas while guaranteeing clearance from bottom
 * corner overlays (zoom controls and minimap).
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
  const nodeBoxes: Box2D[] = [];

  for (const n of nodes) {
    const w = n.measured?.width ?? n.width ?? DEFAULT_NODE_WIDTH;
    const h = n.measured?.height ?? n.height ?? DEFAULT_NODE_HEIGHT;
    const x1 = n.position.x;
    const y1 = n.position.y;
    const x2 = x1 + w;
    const y2 = y1 + h;
    nodeBoxes.push({ left: x1, top: y1, right: x2, bottom: y2 });
    if (x1 < minX) minX = x1;
    if (y1 < minY) minY = y1;
    if (x2 > maxX) maxX = x2;
    if (y2 > maxY) maxY = y2;
  }

  const boxW = Math.max(1, maxX - minX);
  const boxH = Math.max(1, maxY - minY);

  // Adaptive margins scaled cleanly on compact viewports so nodes never clip or hit bottom controls
  const padX = Math.max(
    24,
    Math.min(72, Math.round(canvasWidth * 0.065), Math.floor(canvasWidth * 0.14)),
  );
  const baseTop = Math.max(
    24,
    Math.min(64, Math.round(canvasHeight * 0.08), Math.floor(canvasHeight * 0.16)),
  );
  const padTop = Math.min(
    Math.floor(canvasHeight * 0.28),
    baseTop + (options.extraTopPadding ?? 0),
  );
  const minClearBottom = canvasHeight >= 220 ? 54 : 36;
  const baseBottom = Math.max(
    minClearBottom,
    Math.min(72, Math.round(canvasHeight * 0.095)),
  );
  const padBottom = Math.min(
    Math.floor(canvasHeight * 0.3),
    baseBottom + (options.extraBottomPadding ?? 8),
  );

  const minZoom = options.minZoom ?? 0.26;
  const maxZoom =
    nodes.length <= 3
      ? (options.maxZoomSmallGraph ?? 1.12)
      : (options.maxZoomNormal ?? 1.0);

  const fitInsideBox = (
    availLeft: number,
    availTop: number,
    availRight: number,
    availBottom: number,
  ): Viewport => {
    const availW = Math.max(80, availRight - availLeft);
    const availH = Math.max(80, availBottom - availTop);
    const rawZoom = Math.min(availW / boxW, availH / boxH);
    const zoom = Number(
      Math.max(minZoom, Math.min(maxZoom, rawZoom)).toFixed(4),
    );
    const renderedW = boxW * zoom;
    const renderedH = boxH * zoom;
    const x = Math.round(availLeft + (availW - renderedW) / 2 - minX * zoom);
    const y = Math.round(availTop + (availH - renderedH) / 2 - minY * zoom);
    return { x, y, zoom };
  };

  const baseVp = fitInsideBox(
    padX,
    padTop,
    canvasWidth - padX,
    canvasHeight - padBottom,
  );

  const obstacles: Box2D[] = [];
  let brObs: Box2D | null = null;
  if (
    options.bottomRightObstacle &&
    options.bottomRightObstacle.width > 0 &&
    options.bottomRightObstacle.height > 0
  ) {
    brObs = {
      left: canvasWidth - options.bottomRightObstacle.width,
      top: canvasHeight - options.bottomRightObstacle.height,
      right: canvasWidth,
      bottom: canvasHeight,
    };
    obstacles.push(brObs);
  }
  if (
    options.bottomLeftObstacle &&
    options.bottomLeftObstacle.width > 0 &&
    options.bottomLeftObstacle.height > 0
  ) {
    obstacles.push({
      left: 0,
      top: canvasHeight - options.bottomLeftObstacle.height,
      right: options.bottomLeftObstacle.width,
      bottom: canvasHeight,
    });
  }

  if (!hasAnyObstacleCollision(nodeBoxes, baseVp, obstacles)) {
    return baseVp;
  }

  const candidates: Viewport[] = [];

  if (brObs) {
    // Candidate A: Shift horizontally left at base zoom to clear bottom-right obstacle without shrinking
    let maxOverlapRight = -Infinity;
    for (const nb of nodeBoxes) {
      const sy1 = baseVp.y + nb.top * baseVp.zoom;
      const sy2 = baseVp.y + nb.bottom * baseVp.zoom;
      const sx2 = baseVp.x + nb.right * baseVp.zoom;
      if (sy2 > brObs.top && sy1 < brObs.bottom && sx2 > brObs.left) {
        if (sx2 > maxOverlapRight) maxOverlapRight = sx2;
      }
    }
    if (maxOverlapRight > brObs.left) {
      const shiftX = Math.ceil(maxOverlapRight - brObs.left + 8);
      const minRenderedX = baseVp.x + minX * baseVp.zoom;
      if (minRenderedX - shiftX >= 16) {
        const shiftedLeft: Viewport = {
          x: baseVp.x - shiftX,
          y: baseVp.y,
          zoom: baseVp.zoom,
        };
        if (!hasAnyObstacleCollision(nodeBoxes, shiftedLeft, obstacles)) {
          candidates.push(shiftedLeft);
        }
      }
    }

    // Candidate B: Shift vertically up at base zoom to clear bottom-right obstacle without shrinking
    let maxOverlapBottom = -Infinity;
    for (const nb of nodeBoxes) {
      const sx1 = baseVp.x + nb.left * baseVp.zoom;
      const sx2 = baseVp.x + nb.right * baseVp.zoom;
      const sy2 = baseVp.y + nb.bottom * baseVp.zoom;
      if (sx2 > brObs.left && sx1 < brObs.right && sy2 > brObs.top) {
        if (sy2 > maxOverlapBottom) maxOverlapBottom = sy2;
      }
    }
    if (maxOverlapBottom > brObs.top) {
      const shiftY = Math.ceil(maxOverlapBottom - brObs.top + 8);
      const minRenderedY = baseVp.y + minY * baseVp.zoom;
      if (minRenderedY - shiftY >= 16) {
        const shiftedUp: Viewport = {
          x: baseVp.x,
          y: baseVp.y - shiftY,
          zoom: baseVp.zoom,
        };
        if (!hasAnyObstacleCollision(nodeBoxes, shiftedUp, obstacles)) {
          candidates.push(shiftedUp);
        }
      }
    }

    // Candidate C: Fit cleanly above the bottom-right obstacle (keeps horizontal centering)
    const aboveBottom = Math.min(
      canvasHeight - padBottom,
      brObs.top - 8,
    );
    if (aboveBottom - padTop >= 80) {
      const aboveVp = fitInsideBox(padX, padTop, canvasWidth - padX, aboveBottom);
      if (!hasAnyObstacleCollision(nodeBoxes, aboveVp, obstacles)) {
        candidates.push(aboveVp);
      }
    }

    // Candidate D: Fit cleanly to the left of the bottom-right obstacle (preserves vertical scale)
    const leftRight = Math.min(canvasWidth - padX, brObs.left - 8);
    if (leftRight - padX >= 100) {
      const leftVp = fitInsideBox(padX, padTop, leftRight, canvasHeight - padBottom);
      if (!hasAnyObstacleCollision(nodeBoxes, leftVp, obstacles)) {
        candidates.push(leftVp);
      }
    }
  }

  // Fallback candidate: reserve full height of largest obstacle at the bottom
  const maxObsH = obstacles.reduce(
    (acc, obs) => Math.max(acc, canvasHeight - obs.top),
    0,
  );
  const safeBottom = Math.max(padTop + 80, canvasHeight - Math.max(padBottom, maxObsH + 8));
  const fallbackVp = fitInsideBox(padX, padTop, canvasWidth - padX, safeBottom);
  if (!hasAnyObstacleCollision(nodeBoxes, fallbackVp, obstacles)) {
    candidates.push(fallbackVp);
  }

  if (candidates.length > 0) {
    // Prefer the highest zoom among collision-free candidates (preserving natural order on ties)
    let best = candidates[0];
    for (let i = 1; i < candidates.length; i += 1) {
      if (candidates[i].zoom > best.zoom + 0.001) {
        best = candidates[i];
      }
    }
    return best;
  }

  return fallbackVp;
}
