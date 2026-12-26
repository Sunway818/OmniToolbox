import type { UploadedFile } from "../api/client";
import {
  formatSecToHms,
  parseTimeToSec,
} from "../components/preview/InlineAudioPlayer";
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
import { resolveUpstreamPlayableMedia } from "./upstreamMedia";
import {
  analyzeWorkflowGraph,
  getOrderedIncomingEdges,
  type GraphAnalysisOptions,
} from "./workflowGraph";

export interface ValidateWorkflowOptions extends GraphAnalysisOptions {
  runtimeMap?: Record<string, NodeExecutionRuntime>;
}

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
  return analyzeWorkflowGraph(nodes, edges).cycleNodeIds;
}

/**
 * Comprehensive non-destructive pre-execution workflow validator.
 * Shares the exact same active-subgraph & topological rules (`analyzeWorkflowGraph`)
 * as `workflowRunner.ts` so validation and execution semantics never diverge.
 */
export function validateWorkflow(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  options?: ValidateWorkflowOptions,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const analysis = analyzeWorkflowGraph(nodes, edges, options);
  const {
    nodeMap,
    danglingEdges,
    validEdges,
    activeNodeIds,
    targetNodeIds,
    targetActiveNodeIds,
    uncoveredNodeIds,
  } = analysis;

  if (nodes.length === 0) {
    issues.push({
      id: "empty-graph",
      severity: "error",
      code: "EMPTY_GRAPH",
      message: "工作流画布为空，请先从左侧工具库添加节点",
    });
    return issues;
  }

  if (targetActiveNodeIds.size === 0) {
    issues.push({
      id: "all-disabled",
      severity: "error",
      code: "ALL_DISABLED",
      message: "当前目标范围内所有节点均已禁用，请至少启用一条处理链",
    });
    return issues;
  }

  // 0. Dangling edges (source or target node missing)
  for (const e of danglingEdges) {
    issues.push({
      id: `dangling-${e?.id || Math.random().toString(36).slice(2)}`,
      severity: "error",
      edgeId: e?.id,
      nodeId: nodeMap.has(e?.target) ? e.target : nodeMap.has(e?.source) ? e.source : undefined,
      code: "DANGLING_EDGE",
      message: `检测到悬空连线（端点节点不存在）：${e?.source || "?"} → ${e?.target || "?"}`,
    });
  }

  // 1. Edge port compatibility (within valid edges touching target nodes)
  for (const e of validEdges) {
    if (!targetNodeIds.has(e.source) && !targetNodeIds.has(e.target)) continue;
    const src = nodeMap.get(e.source)!;
    const tgt = nodeMap.get(e.target)!;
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

  // 2. Circular dependency / incomplete topological coverage check
  const cycleSet = new Set([...analysis.cycleNodeIds, ...uncoveredNodeIds]);
  for (const cid of cycleSet) {
    if (!targetNodeIds.has(cid)) continue;
    const n = nodeMap.get(cid);
    issues.push({
      id: `cycle-${cid}`,
      severity: "error",
      nodeId: cid,
      code: "CIRCULAR_DEPENDENCY",
      message: `节点「${n?.data.label || cid}」存在循环依赖连线，无法确定拓扑执行顺序`,
    });
  }

  // 3. Disabled nodes warning when connected in a chain
  for (const n of nodes) {
    if (!n.data.disabled || !targetNodeIds.has(n.id)) continue;
    const hasEdges = validEdges.some((e) => e.source === n.id || e.target === n.id);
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

  // 4. Per-node port & parameter checks (for active target nodes)
  for (const nid of targetActiveNodeIds) {
    const n = nodeMap.get(nid)!;
    const def = NODE_DEF_MAP[n.data.kind];
    if (!def) continue;
    const params = n.data.params || {};

    const allIncoming = getOrderedIncomingEdges(n.id, validEdges, nodeMap);
    const activeIncoming = allIncoming.filter((e) => activeNodeIds.has(e.source));
    const disabledIncoming = allIncoming.filter((e) => !activeNodeIds.has(e.source));
    const activeOutgoing = validEdges.filter(
      (e) => e.source === n.id && activeNodeIds.has(e.target),
    );

    if (def.inputType) {
      if (activeIncoming.length === 0) {
        issues.push({
          id: `no-input-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "MISSING_INPUT_CONNECTION",
          message:
            disabledIncoming.length > 0
              ? `节点「${n.data.label}」的所有上游节点均已禁用`
              : `节点「${n.data.label}」缺少已启用的上游输入连接`,
        });
      } else if (disabledIncoming.length > 0) {
        const disabledNames = disabledIncoming
          .map((e) => nodeMap.get(e.source)?.data.label || e.source)
          .join("、");
        issues.push({
          id: `disabled-branch-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "DISABLED_UPSTREAM_BRANCH",
          message: `节点「${n.data.label}」的上游分支「${disabledNames}」已禁用，请启用或移除该连线后再运行`,
        });
      }
    }

    if (def.outputType && activeOutgoing.length === 0 && !options?.onlyNodeIds) {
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
          message: `「${n.data.label}」尚未导入本地文件：请点击画布节点或下方「本地源文件」选择上传`,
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
      } else {
        // Cross-check trim bounds against real upstream audio/video duration when timeline is aligned
        const mediaRes = resolveUpstreamPlayableMedia(
          n.id,
          nodes,
          validEdges,
          options?.runtimeMap || {},
        );
        if (
          mediaRes.mode === "direct" ||
          mediaRes.mode === "ancestor-same-timeline"
        ) {
          const durations = mediaRes.files
            .map((f) => f.meta?.media?.duration)
            .filter(
              (d): d is number =>
                typeof d === "number" && Number.isFinite(d) && d > 0,
            );
          if (durations.length > 0) {
            const minDur = Math.min(...durations);
            const durText = formatSecToHms(minDur);
            if (startSec >= minDur) {
              issues.push({
                id: `trim-start-over-${n.id}`,
                severity: "error",
                nodeId: n.id,
                code: "TRIM_EXCEEDS_DURATION",
                message: `「${n.data.label}」起点 (${startStr}) 超出上游素材总时长 (${durText})，请调整起点或适配时长`,
              });
            } else if (endSec !== null && endSec > minDur + 0.25) {
              issues.push({
                id: `trim-end-over-${n.id}`,
                severity: "warning",
                nodeId: n.id,
                code: "TRIM_END_EXCEEDS_DURATION",
                message: `「${n.data.label}」终点 (${endStr}) 超出上游素材时长 (${durText})，建议点击一键适配原片时长`,
              });
            }
          }
        }
      }
    }

    if (n.data.kind === "image_crop" && String(params.aspectPreset || "1:1") === "custom") {
      const x = Number(params.x ?? 0);
      const y = Number(params.y ?? 0);
      const w = Number(params.width ?? 0);
      const h = Number(params.height ?? 0);
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(w) ||
        !Number.isFinite(h) ||
        x < 0 ||
        y < 0 ||
        w <= 0 ||
        h <= 0 ||
        x + w > 100.1 ||
        y + h > 100.1
      ) {
        issues.push({
          id: `crop-bounds-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "INVALID_CONFIG",
          message: `「${n.data.label}」自定义裁剪区域越界（起点 + 尺寸须在 100% 内且宽高大于 0）`,
        });
      }
    }

    if (n.data.kind === "pdf_security") {
      const mode = String(params.mode || "encrypt");
      const rawPwd = String(params.password || "");
      const rawOwnerPwd = String(params.ownerPassword || "");
      if (mode === "encrypt" && !rawPwd.trim() && !rawOwnerPwd.trim()) {
        issues.push({
          id: `pdf-enc-pwd-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "INVALID_CONFIG",
          message: `「${n.data.label}」加密模式请先在右侧设置打开密码或权限密码`,
        });
      } else if (mode === "decrypt" && !rawPwd.trim()) {
        issues.push({
          id: `pdf-dec-pwd-${n.id}`,
          severity: "error",
          nodeId: n.id,
          code: "INVALID_CONFIG",
          message: `「${n.data.label}」解密模式请先输入文档密码或权限密码`,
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
  if (!options?.onlyNodeIds) {
    const reachableFromInput = new Set<string>();
    const bfsQueue = nodes
      .filter((n) => !n.data.disabled && n.data.kind === "file_input")
      .map((n) => n.id);
    for (const id of bfsQueue) reachableFromInput.add(id);

    while (bfsQueue.length > 0) {
      const u = bfsQueue.shift()!;
      for (const e of validEdges) {
        if (
          e.source === u &&
          activeNodeIds.has(e.target) &&
          !reachableFromInput.has(e.target)
        ) {
          reachableFromInput.add(e.target);
          bfsQueue.push(e.target);
        }
      }
    }

    for (const nid of targetActiveNodeIds) {
      const n = nodeMap.get(nid)!;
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
        label: directErr.code === "MISSING_SOURCE_FILE" ? "待导入" : "未配置",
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
