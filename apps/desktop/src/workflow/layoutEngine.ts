import type { LayoutDirection, WorkflowEdge, WorkflowNode } from "./types";

const NODE_W = 212;
const NODE_H = 104;

/**
 * Dependency-free Layered DAG Auto-Layout Engine (Sugiyama-style).
 * Supports Top-to-Bottom ("TB", default) and Left-to-Right ("LR") directions.
 * - Keeps parallel branches in adjacent lanes before converging at merge nodes.
 * - Pulls shorter parallel branches down/right cleanly toward their convergence layer
 *   so branch pairs sit balanced directly above/beside shared merge nodes.
 * - Minimizes edge crossings using barycenter sweeps.
 * - Preserves every node ID, edge ID, and data payload untouched.
 */
export function computeAutoLayout(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  direction: LayoutDirection = "TB",
): WorkflowNode[] {
  if (nodes.length === 0) return nodes;

  const nodeMap = new Map<string, WorkflowNode>(nodes.map((n) => [n.id, n]));
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const n of nodes) {
    parents.set(n.id, []);
    children.set(n.id, []);
    inDegree.set(n.id, 0);
  }

  for (const e of edges) {
    if (!nodeMap.has(e.source) || !nodeMap.has(e.target) || e.source === e.target) {
      continue;
    }
    const ch = children.get(e.source)!;
    if (!ch.includes(e.target)) {
      ch.push(e.target);
      parents.get(e.target)!.push(e.source);
      inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
    }
  }

  // 1. Topological longest-path layer assignment (cycle-safe fallback)
  const layer = new Map<string, number>();
  const remaining = new Map(inDegree);
  const queue: string[] = [];

  for (const n of nodes) {
    if ((remaining.get(n.id) || 0) === 0) {
      queue.push(n.id);
      layer.set(n.id, 0);
    }
  }

  const topoOrder: string[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;
    topoOrder.push(u);
    const uLayer = layer.get(u) ?? 0;
    for (const v of children.get(u) || []) {
      layer.set(v, Math.max(layer.get(v) ?? 0, uLayer + 1));
      const nextDeg = (remaining.get(v) || 1) - 1;
      remaining.set(v, nextDeg);
      if (nextDeg === 0) queue.push(v);
    }
  }

  // Handle any nodes trapped in a cycle gracefully
  if (topoOrder.length < nodes.length) {
    let fallbackLayer = 0;
    for (const val of layer.values()) {
      fallbackLayer = Math.max(fallbackLayer, val + 1);
    }
    for (const n of nodes) {
      if (!layer.has(n.id)) {
        layer.set(n.id, fallbackLayer);
        topoOrder.push(n.id);
      }
    }
  }

  // 2. Sink-pull refinement (ALAP) for shorter parallel branches converging into a merge node.
  // Example: Intro Import -> Intro Trim converging into Concat at layer 3 gets placed at layers 1 & 2,
  // sitting neatly beside Extract & Main Trim instead of dangling at layer 0!
  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const u = topoOrder[i];
    const ch = children.get(u) || [];
    if (ch.length === 0) continue;
    const minChildLayer = Math.min(...ch.map((v) => layer.get(v) ?? 0));
    const current = layer.get(u) ?? 0;
    if (minChildLayer - 1 > current) {
      layer.set(u, minChildLayer - 1);
    }
  }

  // Normalize minimum layer to 0
  const minLayer = Math.min(...Array.from(layer.values()));
  if (minLayer > 0) {
    for (const [id, lv] of layer.entries()) {
      layer.set(id, lv - minLayer);
    }
  }

  // Group into ordered layer buckets
  const maxLayer = Math.max(...Array.from(layer.values()));
  const layers: string[][] = Array.from({ length: maxLayer + 1 }, () => []);
  // Preserve deterministic original index order initially
  const origIdx = new Map(nodes.map((n, idx) => [n.id, idx]));
  for (const n of nodes) {
    layers[layer.get(n.id) ?? 0].push(n.id);
  }

  // 3. Barycenter sweeps (4 passes) to minimize wire crossings between parallel branches
  const posInLayer = new Map<string, number>();
  const syncPositions = () => {
    for (const row of layers) {
      row.forEach((id, idx) => posInLayer.set(id, idx));
    }
  };
  syncPositions();

  for (let pass = 0; pass < 4; pass++) {
    // Top-down sweep
    for (let lv = 1; lv < layers.length; lv++) {
      layers[lv].sort((a, b) => {
        const pa = parents.get(a) || [];
        const pb = parents.get(b) || [];
        const ba =
          pa.length > 0
            ? pa.reduce((s, id) => s + (posInLayer.get(id) ?? 0), 0) / pa.length
            : (posInLayer.get(a) ?? 0);
        const bb =
          pb.length > 0
            ? pb.reduce((s, id) => s + (posInLayer.get(id) ?? 0), 0) / pb.length
            : (posInLayer.get(b) ?? 0);
        if (Math.abs(ba - bb) > 1e-4) return ba - bb;
        return (origIdx.get(a) ?? 0) - (origIdx.get(b) ?? 0);
      });
      syncPositions();
    }
    // Bottom-up sweep
    for (let lv = layers.length - 2; lv >= 0; lv--) {
      layers[lv].sort((a, b) => {
        const ca = children.get(a) || [];
        const cb = children.get(b) || [];
        const ba =
          ca.length > 0
            ? ca.reduce((s, id) => s + (posInLayer.get(id) ?? 0), 0) / ca.length
            : (posInLayer.get(a) ?? 0);
        const bb =
          cb.length > 0
            ? cb.reduce((s, id) => s + (posInLayer.get(id) ?? 0), 0) / cb.length
            : (posInLayer.get(b) ?? 0);
        if (Math.abs(ba - bb) > 1e-4) return ba - bb;
        return (origIdx.get(a) ?? 0) - (origIdx.get(b) ?? 0);
      });
      syncPositions();
    }
  }

  // 4. Coordinate assignment with natural branch alignment & centered merge nodes
  const laneStep = direction === "TB" ? NODE_W + 52 : NODE_H + 46;
  const rankStep = direction === "TB" ? NODE_H + 58 : NODE_W + 56;

  // Initial symmetric lane coordinates per layer
  const laneCoord = new Map<string, number>();
  for (const row of layers) {
    const start = -((row.length - 1) * laneStep) / 2;
    row.forEach((id, idx) => {
      laneCoord.set(id, start + idx * laneStep);
    });
  }

  // Helper to resolve same-layer collisions while maintaining ordering
  const enforceSeparation = (row: string[]) => {
    for (let i = 1; i < row.length; i++) {
      const prev = laneCoord.get(row[i - 1])!;
      const curr = laneCoord.get(row[i])!;
      if (curr - prev < laneStep) {
        laneCoord.set(row[i], prev + laneStep);
      }
    }
  };

  // Refine coordinates: align children with parent barycenter (centers merge nodes naturally!),
  // then align single-child parents directly above their child lane.
  for (let iter = 0; iter < 3; iter++) {
    // Top-down: center merge / linear nodes under their parent(s)
    for (let lv = 1; lv < layers.length; lv++) {
      const row = layers[lv];
      for (const id of row) {
        const ps = parents.get(id) || [];
        if (ps.length > 0) {
          const avg = ps.reduce((s, p) => s + (laneCoord.get(p) ?? 0), 0) / ps.length;
          laneCoord.set(id, avg);
        }
      }
      enforceSeparation(row);
    }

    // Bottom-up: keep linear branch trunks cleanly aligned over their children
    for (let lv = layers.length - 2; lv >= 0; lv--) {
      const row = layers[lv];
      for (const id of row) {
        const cs = children.get(id) || [];
        if (cs.length === 1) {
          const childParents = parents.get(cs[0]) || [];
          // Only pull straight above child if child isn't a multi-parent merge node
          if (childParents.length === 1) {
            laneCoord.set(id, laneCoord.get(cs[0]) ?? 0);
          }
        } else if (cs.length > 1) {
          const avg = cs.reduce((s, c) => s + (laneCoord.get(c) ?? 0), 0) / cs.length;
          laneCoord.set(id, avg);
        }
      }
      enforceSeparation(row);
    }
  }

  // Normalize coordinates so bounding box starts cleanly around (0, 0)
  const allLaneVals = Array.from(laneCoord.values());
  const minLane = Math.min(...allLaneVals);

  return nodes.map((n) => {
    const lv = layer.get(n.id) ?? 0;
    const lane = Math.round((laneCoord.get(n.id) ?? 0) - minLane);
    const rank = lv * rankStep;
    return {
      ...n,
      position:
        direction === "TB"
          ? { x: lane, y: rank }
          : { x: rank, y: lane },
    };
  });
}

/** Alignment helper for multi-selected nodes on the canvas. */
export type NodeAlignAction =
  | "align-left"
  | "align-center-x"
  | "align-top"
  | "distribute-v";

export function alignSelectedNodes(
  nodes: WorkflowNode[],
  action: NodeAlignAction,
): WorkflowNode[] {
  const selected = nodes.filter((n) => n.selected);
  if (selected.length < 2) return nodes;

  const updates = new Map<string, { x: number; y: number }>();

  if (action === "align-left") {
    const minX = Math.min(...selected.map((n) => n.position.x));
    for (const n of selected) updates.set(n.id, { x: minX, y: n.position.y });
  } else if (action === "align-center-x") {
    const avgX =
      selected.reduce((s, n) => s + n.position.x, 0) / selected.length;
    for (const n of selected)
      updates.set(n.id, { x: Math.round(avgX), y: n.position.y });
  } else if (action === "align-top") {
    const minY = Math.min(...selected.map((n) => n.position.y));
    for (const n of selected) updates.set(n.id, { x: n.position.x, y: minY });
  } else if (action === "distribute-v" && selected.length >= 3) {
    const sorted = [...selected].sort((a, b) => a.position.y - b.position.y);
    const firstY = sorted[0].position.y;
    const lastY = sorted[sorted.length - 1].position.y;
    const step = (lastY - firstY) / (sorted.length - 1);
    sorted.forEach((n, idx) => {
      updates.set(n.id, { x: n.position.x, y: Math.round(firstY + idx * step) });
    });
  }

  return nodes.map((n) => {
    const pos = updates.get(n.id);
    return pos ? { ...n, position: pos } : n;
  });
}
