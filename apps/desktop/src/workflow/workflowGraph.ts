import type { WorkflowEdge, WorkflowNode } from "./types";

export interface GraphAnalysisOptions {
  startFromNodeId?: string;
  onlyNodeIds?: Set<string>;
}

export interface WorkflowGraphAnalysis {
  nodeMap: Map<string, WorkflowNode>;
  danglingEdges: WorkflowEdge[];
  validEdges: WorkflowEdge[];
  activeNodeIds: Set<string>;
  disabledNodeIds: Set<string>;
  targetNodeIds: Set<string>;
  targetActiveNodeIds: Set<string>;
  /** Deterministic topological execution order over targetActiveNodeIds. */
  order: string[];
  /** Target active nodes that could NOT be scheduled because of cycles or cycle dependencies. */
  uncoveredNodeIds: string[];
  /** Active nodes across the full graph participating in or blocked by a cycle. */
  cycleNodeIds: string[];
}

function compareNodePosition(a: WorkflowNode, b: WorkflowNode): number {
  const dy = (a.position?.y ?? 0) - (b.position?.y ?? 0);
  if (dy !== 0) return dy;
  const dx = (a.position?.x ?? 0) - (b.position?.x ?? 0);
  if (dx !== 0) return dx;
  return a.id.localeCompare(b.id);
}

/** Return valid (non-dangling) incoming edges for nodeId in their explicit deterministic order. */
export function getOrderedIncomingEdges(
  nodeId: string,
  edges: WorkflowEdge[],
  nodeMap: Map<string, WorkflowNode>,
): WorkflowEdge[] {
  return edges.filter((e) => e.target === nodeId && nodeMap.has(e.source));
}

/** Collect all strict downstream descendant node IDs reachable from seedIds. */
export function getDescendantNodeIds(
  seedIds: Iterable<string>,
  edges: WorkflowEdge[],
): Set<string> {
  const descendants = new Set<string>();
  const seedSet = new Set(seedIds);
  const queue = Array.from(seedSet);
  const visited = new Set<string>(seedSet);

  while (queue.length > 0) {
    const u = queue.shift()!;
    for (const e of edges) {
      if (e.source === u && !visited.has(e.target)) {
        visited.add(e.target);
        descendants.add(e.target);
        queue.push(e.target);
      }
    }
  }
  return descendants;
}

/** Compute deterministic topological order and uncovered (cycle-blocked) nodes over a node subset. */
function topoSortSubset(
  subsetIds: Set<string>,
  nodeMap: Map<string, WorkflowNode>,
  validEdges: WorkflowEdge[],
): { order: string[]; uncovered: string[] } {
  const inDeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const id of subsetIds) {
    inDeg.set(id, 0);
    adj.set(id, []);
  }
  for (const e of validEdges) {
    if (subsetIds.has(e.source) && subsetIds.has(e.target)) {
      adj.get(e.source)!.push(e.target);
      inDeg.set(e.target, (inDeg.get(e.target) || 0) + 1);
    }
  }

  const ready: WorkflowNode[] = [];
  for (const [id, deg] of inDeg.entries()) {
    if (deg === 0) {
      const n = nodeMap.get(id);
      if (n) ready.push(n);
    }
  }
  ready.sort(compareNodePosition);

  const order: string[] = [];
  while (ready.length > 0) {
    const current = ready.shift()!;
    order.push(current.id);
    for (const nextId of adj.get(current.id) || []) {
      const deg = (inDeg.get(nextId) || 1) - 1;
      inDeg.set(nextId, deg);
      if (deg === 0) {
        const nextNode = nodeMap.get(nextId);
        if (nextNode) {
          ready.push(nextNode);
          ready.sort(compareNodePosition);
        }
      }
    }
  }

  const visitedSet = new Set(order);
  const uncovered = Array.from(subsetIds).filter((id) => !visitedSet.has(id));
  return { order, uncovered };
}

/**
 * Single shared DAG analysis used by BOTH pre-execution validation and workflowRunner
 * so disabled nodes, dangling edges, target subgraphs, and cycles follow identical semantics.
 */
export function analyzeWorkflowGraph(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  options?: GraphAnalysisOptions,
): WorkflowGraphAnalysis {
  const nodeMap = new Map<string, WorkflowNode>(nodes.map((n) => [n.id, n]));
  const danglingEdges: WorkflowEdge[] = [];
  const validEdges: WorkflowEdge[] = [];

  for (const e of edges) {
    if (!e || typeof e.source !== "string" || typeof e.target !== "string" || !nodeMap.has(e.source) || !nodeMap.has(e.target)) {
      danglingEdges.push(e);
    } else {
      validEdges.push(e);
    }
  }

  const activeNodeIds = new Set<string>();
  const disabledNodeIds = new Set<string>();
  for (const n of nodes) {
    if (n.data?.disabled) disabledNodeIds.add(n.id);
    else activeNodeIds.add(n.id);
  }

  let targetNodeIds: Set<string>;
  if (options?.onlyNodeIds && options.onlyNodeIds.size > 0) {
    targetNodeIds = new Set(
      Array.from(options.onlyNodeIds).filter((id) => nodeMap.has(id)),
    );
  } else if (options?.startFromNodeId && nodeMap.has(options.startFromNodeId)) {
    const desc = getDescendantNodeIds([options.startFromNodeId], validEdges);
    targetNodeIds = new Set([options.startFromNodeId, ...desc]);
  } else {
    targetNodeIds = new Set(nodes.map((n) => n.id));
  }

  const targetActiveNodeIds = new Set(
    Array.from(targetNodeIds).filter((id) => activeNodeIds.has(id)),
  );

  const fullSort = topoSortSubset(activeNodeIds, nodeMap, validEdges);
  const targetSort =
    targetActiveNodeIds.size === activeNodeIds.size
      ? fullSort
      : topoSortSubset(targetActiveNodeIds, nodeMap, validEdges);

  return {
    nodeMap,
    danglingEdges,
    validEdges,
    activeNodeIds,
    disabledNodeIds,
    targetNodeIds,
    targetActiveNodeIds,
    order: targetSort.order,
    uncoveredNodeIds: targetSort.uncovered,
    cycleNodeIds: fullSort.uncovered,
  };
}
