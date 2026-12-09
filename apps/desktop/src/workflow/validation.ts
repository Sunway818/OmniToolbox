import type { UploadedFile } from "../api/client";
import { parseTimeToSec } from "../components/preview/InlineAudioPlayer";
import {
  getEffectiveOutputType,
  isPortCompatible,
  MEDIA_LABELS,
  NODE_DEF_MAP,
} from "./nodeRegistry";
import type {
  NodeExecutionRuntime,
  NodeStatusInfo,
  ValidationIssue,
  WorkflowEdge,
  WorkflowNode,
} from "./types";

export function getUploadedFilesFromNode(node: WorkflowNode): UploadedFile[] {
  const raw = node.data.params?.uploadedFiles;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is UploadedFile =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as UploadedFile).file_id === "string" &&
      typeof (item as UploadedFile).name === "string",
  );
}

export function detectCycleNodeIds(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): string[] {
  const activeIds = new Set(
    nodes.filter((n) => !n.data.disabled).map((n) => n.id),
  );
  const inDeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const id of activeIds) {
    inDeg.set(id, 0);
    adj.set(id, []);
  }
  for (const e of edges) {
    if (activeIds.has(e.source) && activeIds.has(e.target)) {
      adj.get(e.source)!.push(e.target);
      inDeg.set(e.target, (inDeg.get(e.target) || 0) + 1);
    }
  }
  const queue: string[] = [];
  for (const [id, deg] of inDeg.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visited = 0;
  while (queue.length > 0) {
    const u = queue.shift()!;
    visited++;
    for (const v of adj.get(u) || []) {
      const next = (inDeg.get(v) || 1) - 1;
      inDeg.set(v, next);
      if (next === 0) queue.push(v);
    }
  }
  if (visited === activeIds.size) return [];
  return Array.from(inDeg.entries())
    .filter(([, deg]) => deg > 0)
    .map(([id]) => id);
}

/**
 * Comprehensive non-destructive pre-execution workflow validator.
 * Checks types, required ports, cycles, missing source files, invalid parameters,
 * disabled blockers, and unreachable outputs without modifying user edges.
 */
export function validateWorkflow(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const activeNodes = nodes.filter((n) => !n.data.disabled);
  const activeIds = new Set(activeNodes.map((n) => n.id));

  if (nodes.length === 0) {
    issues.push({
      id: "empty-graph",
      severity: "error",
      code: "EMPTY_GRAPH",
      message: "工作流画布为空，请先从左侧工具库添加节点",
    });
    return issues;
  }

  if (activeNodes.length === 0) {
    issues.push({
      id: "all-disabled",
      severity: "error",
      code: "ALL_DISABLED",
      message: "所有节点均已禁用，请至少启用一条处理链",
    });
    return issues;
  }

  // 1. Edge port compatibility
  for (const e of edges) {
    const src = nodeMap.get(e.source);
    const tgt = nodeMap.get(e.target);
    if (!src || !tgt) continue;
    const srcDef = NODE_DEF_MAP[src.data.kind];
    const tgtDef = NODE_DEF_MAP[tgt.data.kind];
    if (!srcDef || !tgtDef) continue;
    const srcOut = getEffectiveOutputType(srcDef, src.data.params || {});
    const tgtIn = tgtDef.inputType;
    if (!isPortCompatible(srcOut, tgtIn)) {
      issues.push({
        id: `compat-${e.id}`,
        severity: "error",
        nodeId: tgt.id,
        edgeId: e.id,
        code: "INCOMPATIBLE_TYPES",
        message: `连线类型不兼容：「${src.data.label}」(${srcOut ? MEDIA_LABELS[srcOut] : "无"}) → 「${tgt.data.label}」(${tgtIn ? MEDIA_LABELS[tgtIn] : "无"})`,
      });
    }
  }

  // 2. Circular dependency check
  const cycleIds = detectCycleNodeIds(nodes, edges);
  for (const cid of cycleIds) {
    const n = nodeMap.get(cid);
    issues.push({
      id: `cycle-${cid}`,
      severity: "error",
      nodeId: cid,
      code: "CIRCULAR_DEPENDENCY",
      message: `节点「${n?.data.label || cid}」存在循环依赖连线`,
    });
  }

  // 3. Disabled nodes warning when connected in a chain
  for (const n of nodes) {
    if (!n.data.disabled) continue;
    const hasEdges = edges.some((e) => e.source === n.id || e.target === n.id);
    if (hasEdges) {
      issues.push({
        id: `disabled-${n.id}`,
        severity: "warning",
        nodeId: n.id,
        code: "DISABLED_NODE",
        message: `节点「${n.data.label}」已禁用，运行时将被跳过并阻断其下游`,
      });
    }
  }

  // 4. Per-node port & parameter checks
  for (const n of activeNodes) {
    const def = NODE_DEF_MAP[n.data.kind];
    if (!def) continue;
    const params = n.data.params || {};

    const activeIncoming = edges.filter(
      (e) => e.target === n.id && activeIds.has(e.source),
    );
    const activeOutgoing = edges.filter(
      (e) => e.source === n.id && activeIds.has(e.target),
    );

    if (def.inputType && activeIncoming.length === 0) {
      issues.push({
        id: `no-input-${n.id}`,
        severity: "error",
        nodeId: n.id,
        code: "MISSING_INPUT_CONNECTION",
        message: `节点「${n.data.label}」缺少已启用的上游输入连接`,
      });
    }

    if (def.outputType && activeOutgoing.length === 0) {
      issues.push({
        id: `no-output-${n.id}`,
        severity: "warning",
        nodeId: n.id,
        code: "UNCONNECTED_OUTPUT",
        message: `节点「${n.data.label}」的输出端口尚未连接到下游节点`,
      });
    }

    // Node-specific parameter validation
    if (n.data.kind === "file_input") {
      const uploaded = getUploadedFilesFromNode(n);
      if (uploaded.length === 0) {
        issues.push({
          id: `missing-file-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "MISSING_SOURCE_FILE",
          message: `「${n.data.label}」尚未上传真实本地文件（请在右侧检查器点击「选择并上传」）`,
        });
      }
    }

    if (
      n.data.kind === "audio_trim" ||
      n.data.kind === "video_trim" ||
      n.data.kind === "video_gif"
    ) {
      const startStr = String(params.startTime || "").trim();
      const endStr = String(params.endTime || "").trim();
      const startSec = parseTimeToSec(startStr);
      const endSec = endStr ? parseTimeToSec(endStr) : null;
      if (startSec === null) {
        issues.push({
          id: `trim-start-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "INVALID_CONFIG",
          message: `「${n.data.label}」起点时间格式无效（应为 HH:MM:SS）`,
        });
      } else if (endStr && endSec === null) {
        issues.push({
          id: `trim-end-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "INVALID_CONFIG",
          message: `「${n.data.label}」终点时间格式无效（应为 HH:MM:SS）`,
        });
      } else if (endSec !== null && endSec <= startSec) {
        issues.push({
          id: `trim-range-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "INVALID_CONFIG",
          message: `「${n.data.label}」终点时间必须大于起点时间`,
        });
      }
    }

    if (n.data.kind === "pdf_security") {
      const mode = String(params.mode || "encrypt");
      const pwd = String(params.password || "").trim();
      const ownerPwd = String(params.ownerPassword || "").trim();
      if (mode === "encrypt" && !pwd && !ownerPwd) {
        issues.push({
          id: `pdf-enc-pwd-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "INVALID_CONFIG",
          message: `「${n.data.label}」加密模式请先在右侧设置打开密码或权限密码`,
        });
      }
    }

    if (n.data.kind === "image_watermark" || n.data.kind === "pdf_watermark") {
      const mode = String(params.mode || "text");
      if (mode === "image") {
        const logo = params.watermarkLogo as UploadedFile | undefined;
        if (!logo || !logo.file_id) {
          issues.push({
            id: `wm-logo-${n.id}`,
            severity: "error",
            nodeId: n.id,
            code: "INVALID_CONFIG",
            message: `「${n.data.label}」Logo 水印模式请先上传水印图片`,
          });
        }
      } else if (!String(params.text || "").trim()) {
        issues.push({
          id: `wm-text-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "INVALID_CONFIG",
          message: `「${n.data.label}」文字水印不能为空`,
        });
      }
    }

    if (n.data.kind === "pdf_organize") {
      const mode = String(params.mode || "ranges");
      const ranges = String(params.ranges || "").trim();
      if ((mode === "ranges" || mode === "delete") && !ranges) {
        issues.push({
          id: `pdf-range-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "INVALID_CONFIG",
          message: `「${n.data.label}」需要填写页码范围（例如 1-3, 5）`,
        });
      }
    }

    if (
      (n.data.kind === "audio_concat" ||
        n.data.kind === "pdf_merge" ||
        n.data.kind === "images_to_pdf") &&
      !String(params.outputName || "").trim()
    ) {
      issues.push({
        id: `out-name-${n.id}`,
        severity: "warning",
        nodeId: n.id,
        code: "EMPTY_OUTPUT_NAME",
        message: `「${n.data.label}」未填写输出文件名，将使用默认命名`,
      });
    }
  }

  // 5. Unreachable output nodes (BFS forward from active file_input roots)
  const reachableFromInput = new Set<string>();
  const bfsQueue = activeNodes
    .filter((n) => n.data.kind === "file_input")
    .map((n) => n.id);
  for (const id of bfsQueue) reachableFromInput.add(id);

  while (bfsQueue.length > 0) {
    const u = bfsQueue.shift()!;
    for (const e of edges) {
      if (e.source === u && activeIds.has(e.target) && !reachableFromInput.has(e.target)) {
        reachableFromInput.add(e.target);
        bfsQueue.push(e.target);
      }
    }
  }

  for (const n of activeNodes) {
    if (n.data.kind === "file_output" && !reachableFromInput.has(n.id)) {
      issues.push({
        id: `unreachable-${n.id}`,
        severity: "error",
        nodeId: n.id,
        code: "UNREACHABLE_OUTPUT",
        message: `输出节点「${n.data.label}」不可达（上游没有已启用的文件导入源）`,
      });
    }
  }

  return issues;
}

export function groupIssuesByNode(
  issues: ValidationIssue[],
): Record<string, ValidationIssue[]> {
  const map: Record<string, ValidationIssue[]> = {};
  for (const issue of issues) {
    if (!issue.nodeId) continue;
    if (!map[issue.nodeId]) map[issue.nodeId] = [];
    map[issue.nodeId].push(issue);
  }
  return map;
}

/**
 * Compute unified 8-state node status bound strictly to real configuration
 * and real backend execution runtime (never fabricated).
 */
export function computeNodeStatusMap(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  runtimeMap: Record<string, NodeExecutionRuntime>,
  issues: ValidationIssue[],
): Record<string, NodeStatusInfo> {
  const byNode = groupIssuesByNode(issues);
  const directErrorMap = new Map<string, ValidationIssue>();
  for (const [nid, list] of Object.entries(byNode)) {
    const firstErr = list.find((i) => i.severity === "error");
    if (firstErr) directErrorMap.set(nid, firstErr);
  }

  // Propagate upstream unconfigured/disabled status downstream via BFS
  const upstreamBlocked = new Set<string>();
  const seedQueue: string[] = [];
  for (const n of nodes) {
    if (n.data.disabled || directErrorMap.has(n.id)) {
      seedQueue.push(n.id);
    }
  }
  const visitedPropagate = new Set<string>(seedQueue);
  while (seedQueue.length > 0) {
    const u = seedQueue.shift()!;
    for (const e of edges) {
      if (e.source === u && !visitedPropagate.has(e.target)) {
        visitedPropagate.add(e.target);
        upstreamBlocked.add(e.target);
        seedQueue.push(e.target);
      }
    }
  }

  const result: Record<string, NodeStatusInfo> = {};
  for (const n of nodes) {
    if (n.data.disabled) {
      result[n.id] = { state: "disabled", label: "已禁用" };
      continue;
    }

    const rt = runtimeMap[n.id];
    if (rt && rt.state !== "idle") {
      if (rt.state === "running") {
        result[n.id] = {
          state: "running",
          label: "正在执行",
          detail: rt.message,
        };
        continue;
      }
      if (rt.state === "success") {
        result[n.id] = {
          state: "success",
          label: "执行成功",
          detail:
            rt.elapsedSec !== undefined ? `${rt.elapsedSec}s` : undefined,
        };
        continue;
      }
      if (rt.state === "failed") {
        result[n.id] = {
          state: "failed",
          label: "执行失败",
          detail: rt.error || "节点执行失败",
        };
        continue;
      }
      if (rt.state === "skipped") {
        result[n.id] = {
          state: "skipped",
          label: "已跳过",
          detail: rt.message,
        };
        continue;
      }
      if (rt.state === "waiting") {
        result[n.id] = {
          state: "idle",
          label: "等待运行",
          detail: rt.message || "等待上游完成",
        };
        continue;
      }
    }

    const directErr = directErrorMap.get(n.id);
    if (directErr) {
      result[n.id] = {
        state: "unconfigured",
        label: "未配置",
        detail: directErr.message,
      };
      continue;
    }

    if (upstreamBlocked.has(n.id)) {
      result[n.id] = {
        state: "idle",
        label: "等待运行",
        detail: "待上游节点配置完成",
      };
      continue;
    }

    result[n.id] = {
      state: "ready",
      label: "配置完成",
      detail: "已就绪",
    };
  }

  return result;
}
