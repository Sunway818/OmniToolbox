import {
  batchConvertDocs,
  cancelTask,
  compressImages,
  compressNormalizeAudio,
  compressPdfs,
  compressVideos,
  concatAudio,
  convertImages,
  convertVideos,
  decryptPdf,
  encryptPdf,
  extractAudio,
  getApiBase,
  imagesToPdf,
  mergePdfs,
  organizePdf,
  registerLocalPaths,
  resizeRotateImages,
  subscribeTaskEvents,
  type TaskRecord,
  transcodeAudio,
  trimAudio,
  trimVideo,
  type UploadedFile,
  videoToGif,
  watermarkImages,
  watermarkPdf,
} from "../api/client";
import type {
  ExecutionLogEntry,
  NodeExecutionRuntime,
  WorkflowEdge,
  WorkflowNode,
  WorkflowOutputArtifact,
} from "./types";
import { getUploadedFilesFromNode } from "./validation";

export interface RunnerCallbacks {
  onNodeUpdate: (nodeId: string, patch: Partial<NodeExecutionRuntime>) => void;
  onLog: (entry: Omit<ExecutionLogEntry, "id" | "timestamp">) => void;
  onArtifact: (artifact: WorkflowOutputArtifact) => void;
  onActiveTaskChange?: (taskId: string | null) => void;
}

/** Wait for a single backend TaskRecord to finish using SSE + safe polling fallback. */
async function awaitTaskCompletion(
  initialTask: TaskRecord,
  onProgress: (task: TaskRecord) => void,
  signal: AbortSignal,
): Promise<TaskRecord> {
  if (["done", "error", "cancelled"].includes(initialTask.status)) {
    return initialTask;
  }

  return new Promise<TaskRecord>((resolve, reject) => {
    let settled = false;
    let pollTimer: number | null = null;
    let unsubSse: (() => void) | null = null;

    const cleanup = () => {
      if (pollTimer !== null) window.clearInterval(pollTimer);
      unsubSse?.();
      signal.removeEventListener("abort", onAbort);
    };

    const finish = (task: TaskRecord) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (task.status === "done") {
        resolve(task);
      } else if (task.status === "cancelled") {
        reject(new Error("任务已取消"));
      } else {
        reject(new Error(task.error || task.message || "后端处理失败"));
      }
    };

    const onAbort = () => {
      void cancelTask(initialTask.task_id).catch(() => {});
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error("用户已停止执行"));
      }
    };

    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort);

    unsubSse = subscribeTaskEvents(initialTask.task_id, (updated) => {
      onProgress(updated);
      if (["done", "error", "cancelled"].includes(updated.status)) {
        finish(updated);
      }
    });

    // Safety fallback poll in case SSE drops before terminal event
    pollTimer = window.setInterval(async () => {
      if (settled) return;
      try {
        const res = await fetch(
          `${getApiBase()}/api/v1/tasks/${initialTask.task_id}`,
        );
        if (!res.ok) return;
        const data = (await res.json()) as TaskRecord;
        onProgress(data);
        if (["done", "error", "cancelled"].includes(data.status)) {
          finish(data);
        }
      } catch {
        // ignore transient poll errors
      }
    }, 1200);
  });
}

async function runTasksAndRegisterOutputs(
  tasks: TaskRecord[],
  nodeId: string,
  callbacks: RunnerCallbacks,
  signal: AbortSignal,
): Promise<{ files: UploadedFile[]; lastTaskId?: string }> {
  const outputPaths: string[] = [];
  let lastTaskId: string | undefined;

  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    lastTaskId = t.task_id;
    callbacks.onActiveTaskChange?.(t.task_id);
    const done = await awaitTaskCompletion(
      t,
      (upd) => {
        const overall =
          ((i + Math.min(100, Math.max(0, upd.progress)) / 100) /
            tasks.length) *
          100;
        callbacks.onNodeUpdate(nodeId, {
          progress: Math.round(overall),
          message: upd.message,
        });
      },
      signal,
    );
    callbacks.onActiveTaskChange?.(null);
    if (done.output_path) {
      outputPaths.push(done.output_path);
    }
  }

  if (outputPaths.length === 0) {
    return { files: [], lastTaskId };
  }
  const registered = await registerLocalPaths(outputPaths);
  return { files: registered, lastTaskId };
}

/** Execute a single node against the real local FastAPI engine given its upstream files. */
export async function executeSingleNode(
  node: WorkflowNode,
  upstreamFiles: UploadedFile[],
  callbacks: RunnerCallbacks,
  signal: AbortSignal,
): Promise<{ outputs: UploadedFile[]; taskId?: string }> {
  const kind = node.data.kind;
  const params = node.data.params || {};
  const label = node.data.label || kind;

  if (kind === "file_input") {
    const files = getUploadedFilesFromNode(node);
    if (files.length === 0) {
      throw new Error("未选择本地输入文件，请在右侧检查器上传文件");
    }
    callbacks.onLog({
      level: "info",
      nodeId: node.id,
      nodeLabel: label,
      message: `加载 ${files.length} 个输入文件：${files.map((f) => f.name).join("、")}`,
    });
    return { outputs: files };
  }

  if (upstreamFiles.length === 0) {
    throw new Error("未收到上游节点的输出文件");
  }

  if (kind === "file_output") {
    callbacks.onLog({
      level: "success",
      nodeId: node.id,
      nodeLabel: label,
      message: `汇集完成，共输出 ${upstreamFiles.length} 个最终成果文件`,
    });
    return { outputs: upstreamFiles };
  }

  const fileIds = upstreamFiles.map((f) => f.file_id);
  let tasks: TaskRecord[] = [];

  switch (kind) {
    case "audio_extract":
      tasks = await extractAudio({
        file_ids: fileIds,
        target_format: String(params.targetFormat || "wav"),
        bitrate: String(params.bitrate || "192k"),
        sample_rate: params.sampleRate ? Number(params.sampleRate) : null,
      });
      break;

    case "audio_trim":
      for (const fid of fileIds) {
        const res = await trimAudio({
          file_id: fid,
          start_time: String(params.startTime || "00:00:00"),
          end_time: String(params.endTime || ""),
          target_format: String(params.targetFormat || "wav"),
        });
        tasks.push(...res);
      }
      break;

    case "audio_concat":
      if (fileIds.length < 2) {
        throw new Error("多段拼接至少需要 2 段音频输入");
      }
      tasks = await concatAudio({
        file_ids: fileIds,
        target_format: String(params.targetFormat || "mp3"),
        bitrate: String(params.bitrate || "192k"),
        output_name: String(params.outputName || "merged_audio"),
      });
      break;

    case "audio_transcode":
      tasks = await transcodeAudio({
        file_ids: fileIds,
        target_format: String(params.targetFormat || "mp3"),
        bitrate: String(params.bitrate || "192k"),
      });
      break;

    case "audio_enhance":
      tasks = await compressNormalizeAudio({
        file_ids: fileIds,
        target_format: "mp3",
        bitrate: String(params.bitrate || "192k"),
        normalize_loudness: Boolean(params.normalize ?? true),
        target_lufs: Number(params.targetLufs || -16),
      });
      break;

    case "office_to_pdf":
      tasks = await batchConvertDocs({
        file_ids: fileIds,
        target_format: "pdf",
      });
      break;

    case "images_to_pdf":
      tasks = await imagesToPdf({
        file_ids: fileIds,
        output_name: String(params.outputName || "images_combined"),
      });
      break;

    case "pdf_merge":
      if (fileIds.length < 2) {
        throw new Error("PDF 合并至少需要 2 份 PDF 输入");
      }
      tasks = await mergePdfs({
        file_ids: fileIds,
        output_name: String(params.outputName || "merged_document"),
      });
      break;

    case "pdf_organize":
      for (const fid of fileIds) {
        const res = await organizePdf({
          file_id: fid,
          mode: (String(params.mode || "ranges") as
            | "every_page"
            | "ranges"
            | "delete"
            | "rotate"),
          ranges: String(params.ranges || ""),
          rotate_angle: Number(params.rotateAngle || 90),
        });
        tasks.push(...res);
      }
      break;

    case "pdf_compress":
      tasks = await compressPdfs({
        file_ids: fileIds,
        level: (String(params.level || "medium") as "low" | "medium" | "high"),
      });
      break;

    case "pdf_export": {
      const fmt = String(params.targetFormat || "docx");
      tasks = await batchConvertDocs({
        file_ids: fileIds,
        target_format: fmt,
        dpi: Number(params.dpi || 200),
        long_image: fmt === "png" || fmt === "jpg",
      });
      break;
    }

    case "pdf_watermark": {
      const logo = params.watermarkLogo as UploadedFile | undefined;
      tasks = await watermarkPdf({
        file_ids: fileIds,
        mode: (String(params.mode || "text") as "text" | "image"),
        text: String(params.text || "机密文档 · 仅供内部使用"),
        watermark_file_id: logo?.file_id ?? null,
        position: String(params.position || "tile") as
          | "tile"
          | "center"
          | "top_left"
          | "top_right"
          | "bottom_left"
          | "bottom_right",
        opacity: Number(params.opacity || 0.22),
        font_size: Number(params.fontSize || 28),
        angle: Number(params.angle ?? -35),
        pages_scope: (String(params.pagesScope || "all") as "all" | "first"),
      });
      break;
    }

    case "pdf_security": {
      const mode = String(params.mode || "encrypt");
      const pwd = String(params.password || "");
      if (mode === "decrypt") {
        tasks = await decryptPdf({
          file_ids: fileIds,
          password: pwd,
        });
      } else {
        tasks = await encryptPdf({
          file_ids: fileIds,
          user_password: pwd,
          owner_password: String(params.ownerPassword || ""),
          allow_print: Boolean(params.allowPrint ?? true),
          allow_copy: Boolean(params.allowCopy ?? false),
        });
      }
      break;
    }

    case "video_compress":
      tasks = await compressVideos({
        file_ids: fileIds,
        preset: String(params.preset || "balanced") as
          | "wechat"
          | "light"
          | "balanced"
          | "high",
        resolution: String(params.resolution || "720p") as
          | "original"
          | "1080p"
          | "720p"
          | "480p",
      });
      break;

    case "video_trim":
      for (const fid of fileIds) {
        const res = await trimVideo({
          file_id: fid,
          start_time: String(params.startTime || "00:00:00"),
          end_time: String(params.endTime || ""),
          lossless: Boolean(params.lossless ?? false),
        });
        tasks.push(...res);
      }
      break;

    case "video_convert":
      tasks = await convertVideos({
        file_ids: fileIds,
        target_format: String(params.targetFormat || "mp4") as
          | "mp4"
          | "mov"
          | "mkv"
          | "webm",
        mute: Boolean(params.mute ?? false),
      });
      break;

    case "video_gif":
      for (const fid of fileIds) {
        const res = await videoToGif({
          file_id: fid,
          start_time: String(params.startTime || "00:00:00"),
          end_time: String(params.endTime || ""),
          fps: Number(params.fps || 12),
          width: Number(params.width || 480),
        });
        tasks.push(...res);
      }
      break;

    case "image_compress":
      tasks = await compressImages({
        file_ids: fileIds,
        preset: String(params.preset || "balanced") as
          | "light"
          | "balanced"
          | "extreme"
          | "custom",
        quality: Number(params.quality || 80),
        strip_exif: Boolean(params.stripExif ?? true),
      });
      break;

    case "image_convert":
      tasks = await convertImages({
        file_ids: fileIds,
        target_format: String(params.targetFormat || "webp") as
          | "jpg"
          | "png"
          | "webp"
          | "bmp"
          | "ico",
        quality: Number(params.quality || 90),
      });
      break;

    case "image_resize":
      tasks = await resizeRotateImages({
        file_ids: fileIds,
        mode: String(params.mode || "percent") as "percent" | "exact",
        percent: Number(params.percent || 80),
        width: String(params.width || "").trim() ? Number(params.width) : null,
        height: String(params.height || "").trim() ? Number(params.height) : null,
        keep_aspect: Boolean(params.keepAspect ?? true),
        rotate_angle: Number(params.rotateAngle || 0),
      });
      break;

    case "image_watermark": {
      const logo = params.watermarkLogo as UploadedFile | undefined;
      tasks = await watermarkImages({
        file_ids: fileIds,
        mode: (String(params.mode || "text") as "text" | "image"),
        text: String(params.text || "OmniToolbox"),
        watermark_file_id: logo?.file_id ?? null,
        position: String(params.position || "tile") as
          | "tile"
          | "center"
          | "top_left"
          | "top_right"
          | "bottom_left"
          | "bottom_right",
        opacity: Number(params.opacity || 0.28),
        font_size: Number(params.fontSize || 32),
        angle: Number(params.angle ?? -30),
      });
      break;
    }

    default:
      throw new Error(`暂不支持的节点类型：${kind}`);
  }

  callbacks.onLog({
    level: "info",
    nodeId: node.id,
    nodeLabel: label,
    message: `已提交 ${tasks.length} 个后端处理任务`,
  });

  const { files, lastTaskId } = await runTasksAndRegisterOutputs(
    tasks,
    node.id,
    callbacks,
    signal,
  );
  return { outputs: files, taskId: lastTaskId };
}

export function topologicalOrder(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): string[] {
  const idSet = new Set(nodes.map((n) => n.id));
  const inDeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) {
    inDeg.set(n.id, 0);
    adj.set(n.id, []);
  }
  for (const e of edges) {
    if (idSet.has(e.source) && idSet.has(e.target)) {
      adj.get(e.source)!.push(e.target);
      inDeg.set(e.target, (inDeg.get(e.target) || 0) + 1);
    }
  }
  const queue = nodes
    .filter((n) => (inDeg.get(n.id) || 0) === 0)
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
    .map((n) => n.id);

  const order: string[] = [];
  while (queue.length > 0) {
    const u = queue.shift()!;
    order.push(u);
    for (const v of adj.get(u) || []) {
      const next = (inDeg.get(v) || 1) - 1;
      inDeg.set(v, next);
      if (next === 0) queue.push(v);
    }
  }
  return order;
}

/**
 * Run the entire workflow DAG sequentially in topological order against the real local engine.
 * Supports optional starting subset (for retrying a failed node and its downstream).
 */
export async function runWorkflowPipeline(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  callbacks: RunnerCallbacks,
  signal: AbortSignal,
  existingOutputs?: Map<string, UploadedFile[]>,
  startFromNodeId?: string,
  onlyNodeIds?: Set<string>,
): Promise<{
  status: "success" | "failed" | "cancelled";
  completed: number;
  failed: number;
  skipped: number;
  totalElapsedSec: number;
}> {
  const tStart = performance.now();
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const order = topologicalOrder(nodes, edges);

  // Determine target set if running a strict subset (ancestor pre-run or retry from failed node)
  let targetSet: Set<string> | null = null;
  if (onlyNodeIds && onlyNodeIds.size > 0) {
    targetSet = new Set<string>(onlyNodeIds);
  } else if (startFromNodeId && nodeMap.has(startFromNodeId)) {
    targetSet = new Set<string>([startFromNodeId]);
    const q = [startFromNodeId];
    while (q.length > 0) {
      const u = q.shift()!;
      for (const e of edges) {
        if (e.source === u && !targetSet.has(e.target)) {
          targetSet.add(e.target);
          q.push(e.target);
        }
      }
    }
  }

  const outputsByNode = new Map<string, UploadedFile[]>(
    existingOutputs ? Array.from(existingOutputs.entries()) : [],
  );
  const lastTaskByNode = new Map<string, string>();
  const blockedNodes = new Set<string>();

  // Initialize node visual states
  for (const id of order) {
    const n = nodeMap.get(id)!;
    if (targetSet && !targetSet.has(id)) continue;
    if (n.data.disabled) {
      callbacks.onNodeUpdate(id, { state: "disabled", error: undefined });
      blockedNodes.add(id);
    } else {
      callbacks.onNodeUpdate(id, {
        state: "waiting",
        progress: 0,
        message: "等待上游完成...",
        error: undefined,
        elapsedSec: undefined,
      });
    }
  }

  let completed = 0;
  let failed = 0;
  let skipped = 0;

  for (const id of order) {
    if (targetSet && !targetSet.has(id)) continue;
    const node = nodeMap.get(id)!;
    if (node.data.disabled) continue;

    if (signal.aborted) {
      callbacks.onNodeUpdate(id, { state: "skipped", message: "已停止" });
      skipped++;
      continue;
    }

    const incomingEdges = edges.filter((e) => e.target === id);
    const hasBlockedParent = incomingEdges.some((e) =>
      blockedNodes.has(e.source),
    );
    if (hasBlockedParent && incomingEdges.length > 0) {
      const anyUsableParent = incomingEdges.some(
        (e) => !blockedNodes.has(e.source) && (outputsByNode.get(e.source)?.length || 0) > 0,
      );
      if (!anyUsableParent) {
        blockedNodes.add(id);
        skipped++;
        callbacks.onNodeUpdate(id, {
          state: "skipped",
          message: "因上游失败或禁用已跳过",
        });
        callbacks.onLog({
          level: "warn",
          nodeId: id,
          nodeLabel: node.data.label,
          message: "上游节点未产出有效文件，当前节点已跳过",
        });
        continue;
      }
    }

    // Gather ordered upstream outputs
    const upstreamFiles: UploadedFile[] = [];
    let inheritedTaskId: string | undefined;
    for (const e of incomingEdges) {
      const files = outputsByNode.get(e.source) || [];
      upstreamFiles.push(...files);
      if (lastTaskByNode.has(e.source)) {
        inheritedTaskId = lastTaskByNode.get(e.source);
      }
    }

    const nodeStart = performance.now();
    callbacks.onNodeUpdate(id, {
      state: "running",
      progress: 5,
      message: "正在处理...",
      startedAt: Date.now(),
      inputs: upstreamFiles,
    });
    callbacks.onLog({
      level: "info",
      nodeId: id,
      nodeLabel: node.data.label,
      message: `开始执行「${node.data.label}」`,
    });

    try {
      const res = await executeSingleNode(node, upstreamFiles, callbacks, signal);
      const elapsedSec = Number(
        Math.max(0.01, (performance.now() - nodeStart) / 1000).toFixed(2),
      );
      outputsByNode.set(id, res.outputs);
      const taskId = res.taskId || inheritedTaskId;
      if (taskId) lastTaskByNode.set(id, taskId);

      callbacks.onNodeUpdate(id, {
        state: "success",
        progress: 100,
        message: `完成 · 产出 ${res.outputs.length} 项`,
        finishedAt: Date.now(),
        elapsedSec,
        outputs: res.outputs,
        downloadTaskId: taskId,
      });
      callbacks.onLog({
        level: "success",
        nodeId: id,
        nodeLabel: node.data.label,
        message: `执行成功（${elapsedSec}s），产出 ${res.outputs.length} 个文件`,
      });

      const isFinal = node.data.kind === "file_output";
      for (const file of res.outputs) {
        callbacks.onArtifact({
          id: `${id}_${file.file_id}`,
          nodeId: id,
          nodeLabel: node.data.label,
          file,
          taskId,
          isFinalOutput: isFinal,
        });
      }
      completed++;
    } catch (err) {
      const elapsedSec = Number(
        Math.max(0.01, (performance.now() - nodeStart) / 1000).toFixed(2),
      );
      const errMsg = err instanceof Error ? err.message : String(err);
      blockedNodes.add(id);
      if (signal.aborted) {
        callbacks.onNodeUpdate(id, {
          state: "skipped",
          message: "已取消",
          elapsedSec,
        });
        skipped++;
      } else {
        failed++;
        callbacks.onNodeUpdate(id, {
          state: "failed",
          error: errMsg,
          message: errMsg,
          finishedAt: Date.now(),
          elapsedSec,
        });
        callbacks.onLog({
          level: "error",
          nodeId: id,
          nodeLabel: node.data.label,
          message: `执行失败：${errMsg}`,
        });
      }
    }
  }

  const totalElapsedSec = Number(
    Math.max(0.01, (performance.now() - tStart) / 1000).toFixed(2),
  );
  const status = signal.aborted
    ? "cancelled"
    : failed > 0
      ? "failed"
      : "success";

  return { status, completed, failed, skipped, totalElapsedSec };
}
