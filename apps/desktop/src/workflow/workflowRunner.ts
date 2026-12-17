import {
  ApiHttpError,
  batchConvertDocs,
  cancelTask,
  compressImages,
  compressNormalizeAudio,
  compressPdfs,
  compressVideos,
  concatAudio,
  convertImages,
  convertVideos,
  cropImages,
  decryptPdf,
  encryptPdf,
  executePluginWorkflowNode,
  extractAudio,
  getTask,
  imagesToPdf,
  isTerminalTaskStatus,
  mergePdfs,
  ocrExtract,
  organizePdf,
  processScan,
  registerLocalPaths,
  resizeRotateImages,
  subscribeTaskEvents,
  type TaskRecord,
  transcodeAudio,
  trimAudio,
  trimVideo,
  type UploadedFile,
  verifyFiles,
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
import {
  analyzeWorkflowGraph,
  getOrderedIncomingEdges,
} from "./workflowGraph";

export interface RunnerCallbacks {
  onNodeUpdate: (nodeId: string, patch: Partial<NodeExecutionRuntime>) => void;
  onLog: (entry: Omit<ExecutionLogEntry, "id" | "timestamp">) => void;
  onArtifact: (artifact: WorkflowOutputArtifact) => void;
  onActiveTaskChange?: (taskId: string | null) => void;
}

/** Injectable API adapter (defaults to real client functions; enables deterministic regression tests). */
export interface WorkflowRunnerApi {
  batchConvertDocs: typeof batchConvertDocs;
  cancelTask: typeof cancelTask;
  compressImages: typeof compressImages;
  compressNormalizeAudio: typeof compressNormalizeAudio;
  compressPdfs: typeof compressPdfs;
  compressVideos: typeof compressVideos;
  concatAudio: typeof concatAudio;
  convertImages: typeof convertImages;
  convertVideos: typeof convertVideos;
  cropImages?: typeof cropImages;
  decryptPdf: typeof decryptPdf;
  encryptPdf: typeof encryptPdf;
  executePluginWorkflowNode?: typeof executePluginWorkflowNode;
  extractAudio: typeof extractAudio;
  getTask: typeof getTask;
  imagesToPdf: typeof imagesToPdf;
  mergePdfs: typeof mergePdfs;
  ocrExtract: typeof ocrExtract;
  organizePdf: typeof organizePdf;
  processScan: typeof processScan;
  registerLocalPaths: typeof registerLocalPaths;
  resizeRotateImages: typeof resizeRotateImages;
  subscribeTaskEvents: typeof subscribeTaskEvents;
  transcodeAudio: typeof transcodeAudio;
  trimAudio: typeof trimAudio;
  trimVideo: typeof trimVideo;
  verifyFiles: typeof verifyFiles;
  videoToGif: typeof videoToGif;
  watermarkImages: typeof watermarkImages;
  watermarkPdf: typeof watermarkPdf;
}

export const DEFAULT_WORKFLOW_API: WorkflowRunnerApi = {
  batchConvertDocs,
  cancelTask,
  compressImages,
  compressNormalizeAudio,
  compressPdfs,
  compressVideos,
  concatAudio,
  convertImages,
  convertVideos,
  cropImages,
  decryptPdf,
  encryptPdf,
  executePluginWorkflowNode,
  extractAudio,
  getTask,
  imagesToPdf,
  mergePdfs,
  ocrExtract,
  organizePdf,
  processScan,
  registerLocalPaths,
  resizeRotateImages,
  subscribeTaskEvents,
  transcodeAudio,
  trimAudio,
  trimVideo,
  verifyFiles,
  videoToGif,
  watermarkImages,
  watermarkPdf,
};

/**
 * Per-run cancellation & task registry coordinator shared across full runs,
 * single-node tests, and upstream pre-runs. Guarantees every submitted task
 * (including tasks whose POST response returns after Stop was clicked) gets cancelled.
 */
export class RunExecutionContext {
  readonly runId: number;
  readonly controller: AbortController;
  readonly signal: AbortSignal;
  private readonly api: Pick<WorkflowRunnerApi, "cancelTask" | "getTask">;
  private readonly activeTasks = new Set<string>();
  private readonly outcomes = new Map<string, TaskRecord["status"] | "missing">();
  private readonly cancelAttempts = new Map<string, number>();
  private readonly cancelRequests = new Map<string, Promise<void>>();

  constructor(
    runId: number,
    api: Pick<WorkflowRunnerApi, "cancelTask" | "getTask"> = DEFAULT_WORKFLOW_API,
    externalController?: AbortController,
  ) {
    this.runId = runId;
    this.api = api;
    this.controller = externalController ?? new AbortController();
    this.signal = this.controller.signal;
    this.signal.addEventListener("abort", () => {
      void this.cancelAllTracked();
    });
  }

  get aborted(): boolean {
    return this.signal.aborted;
  }

  registerTasks(tasks: TaskRecord[]): void {
    for (const t of tasks) {
      if (!t?.task_id) continue;
      if (isTerminalTaskStatus(t.status)) {
        this.markTaskFinished(t.task_id, t.status);
        continue;
      }
      this.activeTasks.add(t.task_id);
      if (this.signal.aborted) {
        void this.cancelOne(t.task_id);
      }
    }
  }

  markTaskFinished(taskId: string, status: TaskRecord["status"] | "missing"): void {
    this.outcomes.set(taskId, status);
    this.activeTasks.delete(taskId);
  }

  private cancelOne(taskId: string): Promise<void> {
    const existing = this.cancelRequests.get(taskId);
    if (existing) return existing;
    const attempts = this.cancelAttempts.get(taskId) ?? 0;
    if (attempts >= 3) return Promise.resolve();
    this.cancelAttempts.set(taskId, attempts + 1);
    const req = this.api.cancelTask(taskId).catch((err) => {
      this.cancelRequests.delete(taskId);
      if (err instanceof ApiHttpError && err.status === 404) {
        this.markTaskFinished(taskId, "missing");
      }
    });
    this.cancelRequests.set(taskId, req);
    return req;
  }

  async cancelAllTracked(): Promise<void> {
    const ids = Array.from(this.activeTasks);
    if (ids.length === 0) return;
    await Promise.allSettled(ids.map((id) => this.cancelOne(id)));
  }

  abort(): void {
    if (!this.signal.aborted) {
      this.controller.abort();
    } else {
      void this.cancelAllTracked();
    }
  }

  get pendingCount(): number { return this.activeTasks.size; }

  describeTasks(tasks: TaskRecord[]): string {
    const totals = { done: 0, cancelled: 0, error: 0, missing: 0, pending: 0 };
    for (const task of tasks) {
      const status = this.outcomes.get(task.task_id) ?? task.status;
      if (status === "queued" || status === "running") totals.pending++;
      else totals[status]++;
    }
    return `已完成 ${totals.done}，已取消 ${totals.cancelled}，失败 ${totals.error}，已失效 ${totals.missing}，待确认 ${totals.pending}`;
  }

  async waitForConvergence(timeoutMs = 5000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.activeTasks.size && Date.now() < deadline) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<void>(resolve => {
        timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
      });
      try {
        await Promise.race([timedOut, Promise.all([...this.activeTasks].map(async id => {
          await this.cancelOne(id);
          try {
            const task = await this.api.getTask(id);
            if (isTerminalTaskStatus(task.status)) this.markTaskFinished(id, task.status);
          } catch (err) {
            if (err instanceof ApiHttpError && err.status === 404) this.markTaskFinished(id, "missing");
          }
        }))]);
      } finally {
        clearTimeout(timer);
      }
      if (this.activeTasks.size && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, Math.min(200, deadline - Date.now())));
      }
    }
  }

}

/** Build sanitized, collision-free delivery filenames for file_output nodes. */
export function buildDeliveryFileNames(
  files: UploadedFile[],
  rawPrefix?: string,
): string[] {
  const cleanPrefix = (rawPrefix || "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .trim()
    .replace(/[. ]+$/, "");

  const splitName = (f: UploadedFile): { stem: string; ext: string } => {
    const rawName = (f.name || "output").trim();
    const dot = rawName.lastIndexOf(".");
    const metaExt = f.meta?.ext ? (f.meta.ext.startsWith(".") ? f.meta.ext : `.${f.meta.ext}`) : "";
    if (dot > 0) {
      return { stem: rawName.slice(0, dot), ext: rawName.slice(dot) };
    }
    return { stem: rawName || "output", ext: metaExt };
  };

  const extCounts = new Map<string, number>();
  const parts = files.map((f) => {
    const sp = splitName(f);
    const key = sp.ext.toLowerCase();
    extCounts.set(key, (extCounts.get(key) || 0) + 1);
    return sp;
  });

  const used = new Set<string>();
  const ensureUnique = (base: string, ext: string): string => {
    const safeBase =
      base
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
        .trim()
        .replace(/[. ]+$/, "")
        .slice(0, 180) || "output";
    let candidate = `${safeBase}${ext}`;
    let seq = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = `${safeBase}_${String(seq).padStart(2, "0")}${ext}`;
      seq += 1;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  };

  return files.map((_, idx) => {
    const { stem, ext } = parts[idx];
    if (!cleanPrefix) {
      return ensureUnique(stem, ext);
    }
    if (files.length === 1) {
      return ensureUnique(cleanPrefix, ext);
    }
    const sameExtCount = extCounts.get(ext.toLowerCase()) || 0;
    if (sameExtCount === 1) {
      return ensureUnique(cleanPrefix, ext);
    }
    const tag = String(idx + 1).padStart(2, "0");
    return ensureUnique(`${cleanPrefix}_${tag}_${stem}`, ext);
  });
}

export interface ReconcileFilesResult {
  ok: boolean;
  updatedNodes: WorkflowNode[];
  recoveredCount: number;
  missingEntries: { nodeId: string; nodeLabel: string; fileName: string; reason: string }[];
}

/**
 * Pre-flight verification of input files & watermark logos after potential backend restarts.
 * Automatically re-registers still-accessible desktop local files (with `.path`) and reports
 * any unrecoverable missing files with exact node attribution.
 */
export async function reconcileWorkflowFiles(
  nodes: WorkflowNode[],
  targetIds: Set<string>,
  api: Pick<WorkflowRunnerApi, "verifyFiles" | "registerLocalPaths"> = DEFAULT_WORKFLOW_API,
): Promise<ReconcileFilesResult> {
  const referencedIds = new Set<string>();
  for (const n of nodes) {
    if (!targetIds.has(n.id) || n.data.disabled) continue;
    if (n.data.kind === "file_input") {
      for (const f of getUploadedFilesFromNode(n)) {
        referencedIds.add(f.file_id);
      }
    }
    if (n.data.kind === "image_watermark" || n.data.kind === "pdf_watermark") {
      if (String(n.data.params?.mode || "text") === "image") {
        const logo = n.data.params?.watermarkLogo as UploadedFile | undefined;
        if (logo?.file_id) referencedIds.add(logo.file_id);
      }
    }
  }

  if (referencedIds.size === 0) {
    return { ok: true, updatedNodes: nodes, recoveredCount: 0, missingEntries: [] };
  }

  const verified = await api.verifyFiles(Array.from(referencedIds));
  const missingSet = new Set(verified.missing);
  if (missingSet.size === 0) {
    return { ok: true, updatedNodes: nodes, recoveredCount: 0, missingEntries: [] };
  }

  const missingEntries: ReconcileFilesResult["missingEntries"] = [];
  let recoveredCount = 0;
  const refreshedCache = new Map<string, UploadedFile>();

  const tryRecover = async (
    node: WorkflowNode,
    file: UploadedFile,
  ): Promise<UploadedFile | null> => {
    if (!missingSet.has(file.file_id)) return file;
    if (file.path) {
      const cached = refreshedCache.get(file.path);
      if (cached) return cached;
      try {
        const [reRegistered] = await api.registerLocalPaths([file.path]);
        if (reRegistered) {
          refreshedCache.set(file.path, reRegistered);
          recoveredCount += 1;
          return reRegistered;
        }
      } catch (err) {
        missingEntries.push({
          nodeId: node.id,
          nodeLabel: node.data.label,
          fileName: file.name,
          reason:
            err instanceof Error
              ? err.message
              : "本地文件重新注册失败，请重新选择文件",
        });
        return null;
      }
    }
    missingEntries.push({
      nodeId: node.id,
      nodeLabel: node.data.label,
      fileName: file.name,
      reason: "后端重启后该文件已失效，请在右侧检查器重新选择上传",
    });
    return null;
  };

  const updatedNodes: WorkflowNode[] = [];
  for (const n of nodes) {
    if (!targetIds.has(n.id) || n.data.disabled) {
      updatedNodes.push(n);
      continue;
    }

    let nextParams = n.data.params || {};
    let nodeMutated = false;

    if (n.data.kind === "file_input") {
      const files = getUploadedFilesFromNode(n);
      if (files.some((f) => missingSet.has(f.file_id))) {
        const nextFiles: UploadedFile[] = [];
        for (const f of files) {
          const rec = await tryRecover(n, f);
          nextFiles.push(rec || f);
          if (rec && rec.file_id !== f.file_id) nodeMutated = true;
        }
        if (nodeMutated) {
          nextParams = { ...nextParams, uploadedFiles: nextFiles };
        }
      }
    }

    if (n.data.kind === "image_watermark" || n.data.kind === "pdf_watermark") {
      if (String(n.data.params?.mode || "text") === "image") {
        const logo = n.data.params?.watermarkLogo as UploadedFile | undefined;
        if (logo && missingSet.has(logo.file_id)) {
          const rec = await tryRecover(n, logo);
          if (rec && rec.file_id !== logo.file_id) {
            nextParams = { ...nextParams, watermarkLogo: rec };
            nodeMutated = true;
          }
        }
      }
    }

    updatedNodes.push(
      nodeMutated ? { ...n, data: { ...n.data, params: nextParams } } : n,
    );
  }

  return {
    ok: missingEntries.length === 0,
    updatedNodes,
    recoveredCount,
    missingEntries,
  };
}

/** Wait for a single backend TaskRecord to finish using resilient SSE + bounded 404/network convergence. */
async function awaitTaskCompletion(
  initialTask: TaskRecord,
  onProgress: (task: TaskRecord) => void,
  runCtx: RunExecutionContext,
  api: WorkflowRunnerApi,
): Promise<TaskRecord> {
  if (isTerminalTaskStatus(initialTask.status)) {
    runCtx.markTaskFinished(initialTask.task_id, initialTask.status);
    if (initialTask.status === "done") return initialTask;
    if (initialTask.status === "cancelled") throw new Error("任务已取消");
    throw new Error(initialTask.error || initialTask.message || "后端处理失败");
  }

  return new Promise<TaskRecord>((resolve, reject) => {
    let settled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let unsubSse: (() => void) | null = null;
    let consecutiveNetErrors = 0;

    const cleanup = () => {
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      unsubSse?.();
      unsubSse = null;
      runCtx.signal.removeEventListener("abort", onAbort);
    };

    const finishSuccess = (task: TaskRecord) => {
      if (settled) return;
      settled = true;
      runCtx.markTaskFinished(task.task_id, task.status);
      cleanup();
      resolve(task);
    };

    const finishError = (err: Error, outcome?: "error" | "cancelled" | "missing") => {
      if (settled) return;
      settled = true;
      if (outcome) runCtx.markTaskFinished(initialTask.task_id, outcome);
      cleanup();
      reject(err);
    };

    const handleSnapshot = (task: TaskRecord) => {
      consecutiveNetErrors = 0;
      onProgress(task);
      if (task.status === "done") {
        finishSuccess(task);
      } else if (task.status === "cancelled") {
        finishError(new Error("任务已取消"), "cancelled");
      } else if (task.status === "error") {
        finishError(new Error(task.error || task.message || "后端处理失败"), "error");
      }
    };

    const onAbort = () => {
      void runCtx.cancelAllTracked();
      finishError(new Error("用户已停止执行"));
    };

    if (runCtx.aborted) {
      onAbort();
      return;
    }
    runCtx.signal.addEventListener("abort", onAbort);

    unsubSse = api.subscribeTaskEvents(initialTask.task_id, handleSnapshot, {
      onNotFound: () => {
        finishError(new Error("任务在后端已不存在（引擎可能已重启），请重新运行"), "missing");
      },
      onError: (err) => {
        finishError(err);
      },
    });

    // Safety fallback poll distinguishing 404 (immediate convergence) from transient disconnects
    pollTimer = setInterval(async () => {
      if (settled) return;
      try {
        const data = await api.getTask(initialTask.task_id);
        handleSnapshot(data);
      } catch (err) {
        if (settled) return;
        if (err instanceof ApiHttpError && err.status === 404) {
          finishError(new Error("任务在后端已不存在（引擎可能已重启），请重新运行"), "missing");
          return;
        }
        consecutiveNetErrors += 1;
        if (consecutiveNetErrors >= 8) {
          finishError(new Error("与本地引擎连接中断，请确认引擎运行后重试"));
        }
      }
    }, 1200);
  });
}

export interface NodeExecutionResult {
  outputs: UploadedFile[];
  outputTaskMap: Record<string, string>;
  outputNameMap: Record<string, string>;
  taskIds: string[];
  autoPreview?: boolean;
}

async function runTasksAndRegisterOutputs(
  tasks: TaskRecord[],
  nodeId: string,
  nodeLabel: string,
  callbacks: RunnerCallbacks,
  runCtx: RunExecutionContext,
  api: WorkflowRunnerApi,
): Promise<NodeExecutionResult> {
  // Register ALL submitted tasks upfront so Stop cancels queued/parallel sibling tasks too
  runCtx.registerTasks(tasks);
  if (runCtx.aborted) {
    await runCtx.waitForConvergence();
    throw new Error("用户已停止执行");
  }

  const completedPairs: { task: TaskRecord; outputPath: string }[] = [];
  const taskIds = tasks.map((t) => t.task_id);
  let succeededCount = 0;
  let failedCount = 0;
  let firstError: Error | null = null;

  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    if (runCtx.aborted) {
      break;
    }
    callbacks.onActiveTaskChange?.(t.task_id);
    try {
      const done = await awaitTaskCompletion(
        t,
        (upd) => {
          const overall =
            ((i + Math.min(100, Math.max(0, upd.progress)) / 100) /
              tasks.length) *
            100;
          callbacks.onNodeUpdate(nodeId, {
            progress: Math.round(overall),
            message:
              tasks.length > 1
                ? `[${i + 1}/${tasks.length}] ${upd.message}`
                : upd.message,
          });
        },
        runCtx,
        api,
      );
      succeededCount += 1;
      if (done.output_path) {
        completedPairs.push({ task: done, outputPath: done.output_path });
      }
    } catch (err) {
      if (runCtx.aborted) {
        break;
      }
      failedCount += 1;
      if (!firstError) {
        firstError = err instanceof Error ? err : new Error(String(err));
      }
      // Cancel remaining queued sibling tasks in this failed batch so no orphan work continues
      await runCtx.waitForConvergence();
      break;
    } finally {
      callbacks.onActiveTaskChange?.(null);
    }
  }

  if (runCtx.aborted) {
    await runCtx.waitForConvergence();
    const message = `已停止提交（${runCtx.describeTasks(tasks)}）`;
    callbacks.onLog({ level: "warn", nodeId, nodeLabel, message });
    throw new Error(message);
  }

  if (firstError) {
    callbacks.onLog({
      level: "error",
      nodeId,
      nodeLabel,
      message: `批量执行中断（成功 ${succeededCount} 项，失败 ${failedCount} 项）：${firstError.message}`,
    });
    throw new Error(`${firstError.message}（${runCtx.describeTasks(tasks)}）`);
  }

  if (completedPairs.length === 0) {
    return { outputs: [], outputTaskMap: {}, outputNameMap: {}, taskIds };
  }

  const registered = await api.registerLocalPaths(
    completedPairs.map((p) => p.outputPath),
  );
  if (runCtx.aborted) {
    throw new Error("用户已停止执行");
  }

  const outputTaskMap: Record<string, string> = {};
  const outputNameMap: Record<string, string> = {};
  const outputs: UploadedFile[] = registered.map((file, idx) => {
    const pair = completedPairs[idx];
    const cleanDisplayName = pair?.task.output_name || file.name;
    const normalized: UploadedFile = {
      ...file,
      name: cleanDisplayName,
    };
    if (pair?.task.task_id) {
      outputTaskMap[normalized.file_id] = pair.task.task_id;
    }
    outputNameMap[normalized.file_id] = cleanDisplayName;
    return normalized;
  });

  return { outputs, outputTaskMap, outputNameMap, taskIds };
}

/** Execute a single node against the real local FastAPI engine given its upstream files. */
export async function executeSingleNode(
  node: WorkflowNode,
  upstreamFiles: UploadedFile[],
  callbacks: RunnerCallbacks,
  signalOrCtx: AbortSignal | RunExecutionContext,
  options?: {
    upstreamTaskMap?: Record<string, string>;
    api?: WorkflowRunnerApi;
  },
): Promise<NodeExecutionResult> {
  const api = options?.api ?? DEFAULT_WORKFLOW_API;
  const runCtx =
    signalOrCtx instanceof RunExecutionContext
      ? signalOrCtx
      : new RunExecutionContext(
          0,
          api,
          (() => {
            const c = new AbortController();
            if (signalOrCtx.aborted) c.abort();
            else signalOrCtx.addEventListener("abort", () => c.abort(), { once: true });
            return c;
          })(),
        );

  const kind = node.data.kind;
  const params = node.data.params || {};
  const label = node.data.label || kind;

  if (runCtx.aborted) {
    throw new Error("用户已停止执行");
  }

  if (kind === "file_input") {
    const files = getUploadedFilesFromNode(node);
    if (files.length === 0) {
      throw new Error("未选择本地输入文件，请在右侧检查器上传文件");
    }
    const outputNameMap: Record<string, string> = {};
    for (const f of files) outputNameMap[f.file_id] = f.name;
    callbacks.onLog({
      level: "info",
      nodeId: node.id,
      nodeLabel: label,
      message: `加载 ${files.length} 个输入文件：${files.map((f) => f.name).join("、")}`,
    });
    return { outputs: files, outputTaskMap: {}, outputNameMap, taskIds: [] };
  }

  if (upstreamFiles.length === 0) {
    throw new Error("未收到上游节点的输出文件");
  }

  if (kind === "file_output") {
    const rawPrefix = String(params.outputName || "").trim();
    const deliveryNames = buildDeliveryFileNames(upstreamFiles, rawPrefix);
    const outputTaskMap: Record<string, string> = {};
    const outputNameMap: Record<string, string> = {};
    const outputs: UploadedFile[] = upstreamFiles.map((f, idx) => {
      const deliveryName = deliveryNames[idx] || f.name;
      const inheritedTaskId = options?.upstreamTaskMap?.[f.file_id];
      if (inheritedTaskId) outputTaskMap[f.file_id] = inheritedTaskId;
      outputNameMap[f.file_id] = deliveryName;
      return {
        ...f,
        name: deliveryName,
      };
    });
    callbacks.onLog({
      level: "success",
      nodeId: node.id,
      nodeLabel: label,
      message: `汇集完成，共输出 ${outputs.length} 个最终成果：${outputs.map((f) => f.name).join("、")}`,
    });
    return {
      outputs,
      outputTaskMap,
      outputNameMap,
      taskIds: Object.values(outputTaskMap),
      autoPreview: params.autoPreview !== false,
    };
  }

  const fileIds = upstreamFiles.map((f) => f.file_id);
  const tasks: TaskRecord[] = [];

  const submitBatchOrSingle = async (fn: () => Promise<TaskRecord[]>): Promise<void> => {
    if (runCtx.aborted) {
      await runCtx.waitForConvergence();
      throw new Error("用户已停止执行");
    }
    let submitted: TaskRecord[];
    try {
      submitted = await fn();
    } catch (err) {
      await runCtx.waitForConvergence();
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`${reason}（之前提交的任务：${runCtx.describeTasks(tasks)}）`);
    }
    // Register IMMEDIATELY even if user clicked Stop while the POST request was in flight
    runCtx.registerTasks(submitted);
    tasks.push(...submitted);
    if (runCtx.aborted) {
      await runCtx.waitForConvergence();
      throw new Error(`已停止提交（${runCtx.describeTasks(tasks)}）`);
    }
  };

  switch (kind) {
    case "audio_extract":
      await submitBatchOrSingle(() =>
        api.extractAudio({
          file_ids: fileIds,
          target_format: String(params.targetFormat || "wav"),
          bitrate: String(params.bitrate || "192k"),
          sample_rate: params.sampleRate ? Number(params.sampleRate) : null,
        }),
      );
      break;

    case "audio_trim":
      for (const fid of fileIds) {
        await submitBatchOrSingle(() =>
          api.trimAudio({
            file_id: fid,
            start_time: String(params.startTime || "00:00:00"),
            end_time: String(params.endTime || ""),
            target_format: String(params.targetFormat || "wav"),
          }),
        );
      }
      break;

    case "audio_concat":
      if (fileIds.length < 2) {
        throw new Error("多段拼接至少需要 2 段音频输入");
      }
      await submitBatchOrSingle(() =>
        api.concatAudio({
          file_ids: fileIds,
          target_format: String(params.targetFormat || "mp3"),
          bitrate: String(params.bitrate || "192k"),
          output_name: String(params.outputName || "merged_audio"),
        }),
      );
      break;

    case "audio_transcode":
      await submitBatchOrSingle(() =>
        api.transcodeAudio({
          file_ids: fileIds,
          target_format: String(params.targetFormat || "mp3"),
          bitrate: String(params.bitrate || "192k"),
        }),
      );
      break;

    case "audio_enhance":
      await submitBatchOrSingle(() =>
        api.compressNormalizeAudio({
          file_ids: fileIds,
          target_format: "mp3",
          bitrate: String(params.bitrate || "192k"),
          normalize_loudness: Boolean(params.normalize ?? true),
          target_lufs: Number(params.targetLufs || -16),
        }),
      );
      break;

    case "office_to_pdf":
      await submitBatchOrSingle(() =>
        api.batchConvertDocs({
          file_ids: fileIds,
          target_format: "pdf",
        }),
      );
      break;

    case "images_to_pdf":
      await submitBatchOrSingle(() =>
        api.imagesToPdf({
          file_ids: fileIds,
          output_name: String(params.outputName || "images_combined"),
          page_size: String(params.pageSize || "a4") as
            | "a4"
            | "a4_auto"
            | "fit_width"
            | "original",
        }),
      );
      break;

    case "pdf_merge":
      if (fileIds.length < 2) {
        throw new Error("PDF 合并至少需要 2 份 PDF 输入");
      }
      await submitBatchOrSingle(() =>
        api.mergePdfs({
          file_ids: fileIds,
          output_name: String(params.outputName || "merged_document"),
          normalize_a4: Boolean(params.normalizeA4 ?? false),
        }),
      );
      break;

    case "pdf_organize":
      for (const fid of fileIds) {
        await submitBatchOrSingle(() =>
          api.organizePdf({
            file_id: fid,
            mode: String(params.mode || "ranges") as
              | "every_page"
              | "ranges"
              | "delete"
              | "rotate",
            ranges: String(params.ranges || ""),
            rotate_angle: Number(params.rotateAngle || 90),
          }),
        );
      }
      break;

    case "pdf_compress":
      await submitBatchOrSingle(() =>
        api.compressPdfs({
          file_ids: fileIds,
          level: String(params.level || "medium") as "low" | "medium" | "high",
        }),
      );
      break;

    case "pdf_export": {
      const fmt = String(params.targetFormat || "docx");
      await submitBatchOrSingle(() =>
        api.batchConvertDocs({
          file_ids: fileIds,
          target_format: fmt,
          dpi: Number(params.dpi || 200),
          long_image: fmt === "png" || fmt === "jpg",
        }),
      );
      break;
    }

    case "pdf_watermark": {
      const logo = params.watermarkLogo as UploadedFile | undefined;
      await submitBatchOrSingle(() =>
        api.watermarkPdf({
          file_ids: fileIds,
          mode: String(params.mode || "text") as "text" | "image",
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
          pages_scope: String(params.pagesScope || "all") as "all" | "first",
        }),
      );
      break;
    }

    case "pdf_security": {
      const mode = String(params.mode || "encrypt");
      // Preserve password characters verbatim (including leading/trailing spaces)
      const pwd = String(params.password ?? "");
      if (mode === "decrypt") {
        await submitBatchOrSingle(() =>
          api.decryptPdf({
            file_ids: fileIds,
            password: pwd,
          }),
        );
      } else {
        await submitBatchOrSingle(() =>
          api.encryptPdf({
            file_ids: fileIds,
            user_password: pwd,
            owner_password: String(params.ownerPassword ?? ""),
            allow_print: Boolean(params.allowPrint ?? true),
            allow_copy: Boolean(params.allowCopy ?? false),
          }),
        );
      }
      break;
    }

    case "ocr_extract": {
      const fmt = String(params.outputFormat || "searchable_pdf") as
        | "txt"
        | "docx"
        | "searchable_pdf";
      const pdfMode = String(params.pdfMode || "auto") as "auto" | "force";
      const pageRange = String(params.pageRanges || "").trim();
      await submitBatchOrSingle(() =>
        api.ocrExtract({
          file_ids: fileIds,
          output_format: fmt,
          pdf_mode: pdfMode,
          dpi: Number(params.dpi || 200),
          merge_output: Boolean(params.mergeOutput ?? false) && fileIds.length > 1,
          output_name: String(params.outputName || "ocr_result"),
          ...(pageRange ? { page_range: pageRange } : {}),
        }),
      );
      break;
    }

    case "doc_scan": {
      const scanMode = String(params.mode || "enhance") as "enhance" | "simulate";
      const colorMode = String(params.colorMode || "color") as "color" | "gray" | "bw";
      const rawStrength = Number(params.strength ?? 65);
      const strength = Math.max(
        0,
        Math.min(1, Number.isFinite(rawStrength) ? (rawStrength > 1 ? rawStrength / 100 : rawStrength) : 0.65),
      );
      const rawTilt = Number(params.tiltDeg ?? 0.7);
      const tiltDeg = Math.max(0, Math.min(2.5, Number.isFinite(rawTilt) ? rawTilt : 0.7));
      const outFmt = String(params.outputFormat || "pdf") as "jpg" | "png" | "pdf";
      const dpiVal = Math.max(120, Math.min(300, Number(params.dpi || 200)));
      await submitBatchOrSingle(() =>
        api.processScan({
          file_ids: fileIds,
          mode: scanMode,
          color_mode: colorMode,
          strength,
          auto_deskew: Boolean(params.autoDeskew ?? true),
          sharpen: Boolean(params.sharpen ?? true),
          tilt_deg: tiltDeg,
          paper_texture: Boolean(params.paperTexture ?? true),
          ink_grain: Boolean(params.inkGrain ?? true),
          output_format: outFmt,
          merge_pdf: outFmt === "pdf" && Boolean(params.mergePdf ?? true) && fileIds.length > 1,
          page_size: String(params.pageSize || "a4") as "a4" | "a4_auto" | "original",
          dpi: dpiVal,
          output_name: String(params.outputName || "scanned_document"),
        }),
      );
      break;
    }

    case "video_compress":
      await submitBatchOrSingle(() =>
        api.compressVideos({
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
        }),
      );
      break;

    case "video_trim":
      for (const fid of fileIds) {
        await submitBatchOrSingle(() =>
          api.trimVideo({
            file_id: fid,
            start_time: String(params.startTime || "00:00:00"),
            end_time: String(params.endTime || ""),
            lossless: Boolean(params.lossless ?? false),
          }),
        );
      }
      break;

    case "video_convert":
      await submitBatchOrSingle(() =>
        api.convertVideos({
          file_ids: fileIds,
          target_format: String(params.targetFormat || "mp4") as
            | "mp4"
            | "mov"
            | "mkv"
            | "webm",
          mute: Boolean(params.mute ?? false),
        }),
      );
      break;

    case "video_gif":
      for (const fid of fileIds) {
        await submitBatchOrSingle(() =>
          api.videoToGif({
            file_id: fid,
            start_time: String(params.startTime || "00:00:00"),
            end_time: String(params.endTime || ""),
            fps: Number(params.fps || 12),
            width: Number(params.width || 480),
          }),
        );
      }
      break;

    case "image_compress":
      await submitBatchOrSingle(() =>
        api.compressImages({
          file_ids: fileIds,
          preset: String(params.preset || "balanced") as
            | "light"
            | "balanced"
            | "extreme"
            | "custom",
          quality: Number(params.quality || 80),
          strip_exif: Boolean(params.stripExif ?? true),
        }),
      );
      break;

    case "image_convert":
      await submitBatchOrSingle(() =>
        api.convertImages({
          file_ids: fileIds,
          target_format: String(params.targetFormat || "webp") as
            | "jpg"
            | "png"
            | "webp"
            | "bmp"
            | "ico",
          quality: Number(params.quality || 90),
        }),
      );
      break;

    case "image_resize":
      await submitBatchOrSingle(() =>
        api.resizeRotateImages({
          file_ids: fileIds,
          mode: String(params.mode || "percent") as "percent" | "exact",
          percent: Number(params.percent || 80),
          width: String(params.width || "").trim() ? Number(params.width) : null,
          height: String(params.height || "").trim() ? Number(params.height) : null,
          keep_aspect: Boolean(params.keepAspect ?? true),
          rotate_angle: Number(params.rotateAngle || 0),
        }),
      );
      break;

    case "image_crop": {
      const cropFn = api.cropImages ?? cropImages;
      const preset = String(params.aspectPreset || "1:1");
      const quality = Math.max(10, Math.min(100, Number(params.quality || 92)));
      const ratioMap: Record<string, number> = {
        "1:1": 1,
        "16:9": 16 / 9,
        "9:16": 9 / 16,
        "4:3": 4 / 3,
        "3:4": 3 / 4,
      };
      if (preset === "custom" || !ratioMap[preset]) {
        const xPct = Math.max(0, Math.min(99, Number(params.x ?? 10)));
        const yPct = Math.max(0, Math.min(99, Number(params.y ?? 10)));
        const wPct = Math.max(1, Math.min(100 - xPct, Number(params.width ?? 80)));
        const hPct = Math.max(1, Math.min(100 - yPct, Number(params.height ?? 80)));
        await submitBatchOrSingle(() =>
          cropFn({
            file_ids: fileIds,
            x: Number((xPct / 100).toFixed(4)),
            y: Number((yPct / 100).toFixed(4)),
            width: Number((wPct / 100).toFixed(4)),
            height: Number((hPct / 100).toFixed(4)),
            normalized: true,
            quality,
          }),
        );
      } else {
        const targetRatio = ratioMap[preset];
        for (const f of upstreamFiles) {
          const imgW = f.meta.width;
          const imgH = f.meta.height;
          if (imgW && imgH && imgW > 0 && imgH > 0) {
            const curRatio = imgW / imgH;
            let cropW = imgW;
            let cropH = imgH;
            if (curRatio > targetRatio) {
              cropW = Math.max(1, Math.round(imgH * targetRatio));
            } else {
              cropH = Math.max(1, Math.round(imgW / targetRatio));
            }
            const cropX = Math.max(0, Math.round((imgW - cropW) / 2));
            const cropY = Math.max(0, Math.round((imgH - cropH) / 2));
            await submitBatchOrSingle(() =>
              cropFn({
                file_ids: [f.file_id],
                x: cropX,
                y: cropY,
                width: cropW,
                height: cropH,
                normalized: false,
                quality,
              }),
            );
          } else {
            // Fallback centered normalized crop when pixel dimensions are unavailable
            const nw = targetRatio >= 1 ? 1 : Number(Math.max(0.1, targetRatio).toFixed(4));
            const nh = targetRatio >= 1 ? Number(Math.max(0.1, 1 / targetRatio).toFixed(4)) : 1;
            const nx = Number(((1 - nw) / 2).toFixed(4));
            const ny = Number(((1 - nh) / 2).toFixed(4));
            await submitBatchOrSingle(() =>
              cropFn({
                file_ids: [f.file_id],
                x: nx,
                y: ny,
                width: nw,
                height: nh,
                normalized: true,
                quality,
              }),
            );
          }
        }
      }
      break;
    }

    case "image_watermark": {
      const logo = params.watermarkLogo as UploadedFile | undefined;
      await submitBatchOrSingle(() =>
        api.watermarkImages({
          file_ids: fileIds,
          mode: String(params.mode || "text") as "text" | "image",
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
        }),
      );
      break;
    }

    default:
      if (kind.startsWith("plugin:")) {
        const execPlugin = api.executePluginWorkflowNode ?? executePluginWorkflowNode;
        await submitBatchOrSingle(() =>
          execPlugin({
            node_kind: kind,
            file_ids: fileIds,
            params,
          }),
        );
        break;
      }
      throw new Error(`暂不支持的节点类型：${kind}`);
  }

  callbacks.onLog({
    level: "info",
    nodeId: node.id,
    nodeLabel: label,
    message: `已提交 ${tasks.length} 个后端处理任务`,
  });

  return runTasksAndRegisterOutputs(tasks, node.id, label, callbacks, runCtx, api);
}

export function topologicalOrder(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): string[] {
  return analyzeWorkflowGraph(nodes, edges).order;
}

export interface PipelineRunResult {
  status: "success" | "failed" | "cancelled";
  completed: number;
  failed: number;
  skipped: number;
  totalElapsedSec: number;
  /** First final artifact eligible for automatic preview (only when file_output.autoPreview !== false). */
  autoPreviewArtifact?: WorkflowOutputArtifact;
}

/**
 * Run the workflow DAG sequentially in deterministic topological order against the real local engine.
 * - Shares `analyzeWorkflowGraph` with validator; fails immediately if topological sort cannot cover all targets.
 * - Strictly purges stale outputs for every node inside the target subgraph before executing.
 * - Blocks downstream nodes (especially merges & outputs) whenever ANY required upstream branch fails or is disabled.
 */
export async function runWorkflowPipeline(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  callbacks: RunnerCallbacks,
  signalOrCtx: AbortSignal | RunExecutionContext,
  existingOutputs?: Map<string, UploadedFile[]>,
  startFromNodeId?: string,
  onlyNodeIds?: Set<string>,
  options?: {
    existingTaskMaps?: Map<string, Record<string, string>>;
    api?: WorkflowRunnerApi;
  },
): Promise<PipelineRunResult> {
  const tStart = performance.now();
  const api = options?.api ?? DEFAULT_WORKFLOW_API;
  const runCtx =
    signalOrCtx instanceof RunExecutionContext
      ? signalOrCtx
      : new RunExecutionContext(
          0,
          api,
          (() => {
            const c = new AbortController();
            if (signalOrCtx.aborted) c.abort();
            else signalOrCtx.addEventListener("abort", () => c.abort(), { once: true });
            return c;
          })(),
        );

  const analysis = analyzeWorkflowGraph(nodes, edges, {
    startFromNodeId,
    onlyNodeIds,
  });
  const {
    nodeMap,
    validEdges,
    disabledNodeIds,
    targetNodeIds,
    targetActiveNodeIds,
    order,
    uncoveredNodeIds,
  } = analysis;

  // Hard DAG invariant: never report success if topological sort cannot cover every active target node!
  if (uncoveredNodeIds.length > 0 || order.length < targetActiveNodeIds.size) {
    for (const cid of uncoveredNodeIds) {
      const cn = nodeMap.get(cid);
      const errMsg = "存在循环依赖，无法完成拓扑排序";
      callbacks.onNodeUpdate(cid, {
        state: "failed",
        error: errMsg,
        message: errMsg,
      });
      callbacks.onLog({
        level: "error",
        nodeId: cid,
        nodeLabel: cn?.data.label || cid,
        message: `执行中止：${errMsg}`,
      });
    }
    return {
      status: "failed",
      completed: 0,
      failed: Math.max(1, uncoveredNodeIds.length),
      skipped: 0,
      totalElapsedSec: Number(Math.max(0.01, (performance.now() - tStart) / 1000).toFixed(2)),
    };
  }

  // Copy preserved outputs from untouched upstream nodes, and STRICTLY purge every target node's stale outputs
  const outputsByNode = new Map<string, UploadedFile[]>();
  const taskMapByNode = new Map<string, Record<string, string>>();
  if (existingOutputs) {
    for (const [nid, files] of existingOutputs.entries()) {
      if (!targetNodeIds.has(nid)) {
        outputsByNode.set(nid, files);
      }
    }
  }
  if (options?.existingTaskMaps) {
    for (const [nid, tmap] of options.existingTaskMaps.entries()) {
      if (!targetNodeIds.has(nid)) {
        taskMapByNode.set(nid, { ...tmap });
      }
    }
  }

  const blockedNodes = new Set<string>();
  const blockedReasons = new Map<string, string>();

  for (const id of disabledNodeIds) {
    blockedNodes.add(id);
    const label = nodeMap.get(id)?.data.label || id;
    blockedReasons.set(id, `上游节点「${label}」已禁用`);
    if (targetNodeIds.has(id)) {
      callbacks.onNodeUpdate(id, {
        state: "disabled",
        error: undefined,
        outputs: undefined,
        outputTaskMap: undefined,
        outputNameMap: undefined,
      });
    }
  }

  // Reset visual & runtime state for all active target nodes upfront (no stale outputs survive)
  for (const id of order) {
    callbacks.onNodeUpdate(id, {
      state: "waiting",
      progress: 0,
      message: "等待上游完成...",
      error: undefined,
      elapsedSec: undefined,
      inputs: undefined,
      outputs: undefined,
      outputTaskMap: undefined,
      outputNameMap: undefined,
      downloadTaskId: undefined,
      taskIds: undefined,
    });
  }

  let completed = 0;
  let failed = 0;
  let skipped = 0;
  let autoPreviewArtifact: WorkflowOutputArtifact | undefined;

  for (const id of order) {
    const node = nodeMap.get(id)!;
    if (node.data.disabled) continue;

    if (runCtx.aborted) {
      callbacks.onNodeUpdate(id, { state: "skipped", message: "已停止" });
      skipped += 1;
      continue;
    }

    const incomingEdges = getOrderedIncomingEdges(id, validEdges, nodeMap);

    // Strict required-branch check: if ANY incoming branch failed/was skipped/disabled or produced no output,
    // block this node instead of silently running with partial/stale inputs.
    if (incomingEdges.length > 0) {
      const failedParents = incomingEdges.filter((e) => blockedNodes.has(e.source));
      if (failedParents.length > 0) {
        const names = failedParents
          .map((e) => nodeMap.get(e.source)?.data.label || e.source)
          .join("、");
        const reason = `必需上游分支「${names}」未成功产出，已跳过以防交付缺项成果`;
        blockedNodes.add(id);
        blockedReasons.set(id, reason);
        skipped += 1;
        callbacks.onNodeUpdate(id, {
          state: "skipped",
          message: reason,
        });
        callbacks.onLog({
          level: "warn",
          nodeId: id,
          nodeLabel: node.data.label,
          message: reason,
        });
        continue;
      }

      const emptyParents = incomingEdges.filter(
        (e) => (outputsByNode.get(e.source)?.length || 0) === 0,
      );
      if (emptyParents.length > 0) {
        const names = emptyParents
          .map((e) => nodeMap.get(e.source)?.data.label || e.source)
          .join("、");
        const reason = `上游节点「${names}」未产出可用文件，当前节点无法继续`;
        blockedNodes.add(id);
        blockedReasons.set(id, reason);
        skipped += 1;
        callbacks.onNodeUpdate(id, {
          state: "skipped",
          message: reason,
        });
        callbacks.onLog({
          level: "warn",
          nodeId: id,
          nodeLabel: node.data.label,
          message: reason,
        });
        continue;
      }
    }

    // Gather deterministically ordered upstream outputs & exact per-file task mapping
    const upstreamFiles: UploadedFile[] = [];
    const mergedUpstreamTaskMap: Record<string, string> = {};
    for (const e of incomingEdges) {
      const files = outputsByNode.get(e.source) || [];
      const srcTaskMap = taskMapByNode.get(e.source) || {};
      for (const f of files) {
        upstreamFiles.push(f);
        if (srcTaskMap[f.file_id]) {
          mergedUpstreamTaskMap[f.file_id] = srcTaskMap[f.file_id];
        }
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
      const res = await executeSingleNode(node, upstreamFiles, callbacks, runCtx, {
        upstreamTaskMap: mergedUpstreamTaskMap,
        api,
      });
      const elapsedSec = Number(
        Math.max(0.01, (performance.now() - nodeStart) / 1000).toFixed(2),
      );
      outputsByNode.set(id, res.outputs);
      taskMapByNode.set(id, res.outputTaskMap);

      const firstTaskId =
        res.outputs.length === 1 ? res.outputTaskMap[res.outputs[0].file_id] : undefined;

      callbacks.onNodeUpdate(id, {
        state: "success",
        progress: 100,
        message: `完成 · 产出 ${res.outputs.length} 项`,
        finishedAt: Date.now(),
        elapsedSec,
        taskIds: res.taskIds,
        outputs: res.outputs,
        outputTaskMap: res.outputTaskMap,
        outputNameMap: res.outputNameMap,
        downloadTaskId: firstTaskId,
      });
      callbacks.onLog({
        level: "success",
        nodeId: id,
        nodeLabel: node.data.label,
        message: `执行成功（${elapsedSec}s），产出 ${res.outputs.length} 个文件`,
      });

      const isFinal = node.data.kind === "file_output";
      for (const file of res.outputs) {
        const artifact: WorkflowOutputArtifact = {
          id: `${id}_${file.file_id}`,
          nodeId: id,
          nodeLabel: node.data.label,
          file,
          taskId: res.outputTaskMap[file.file_id],
          downloadName: res.outputNameMap[file.file_id] || file.name,
          isFinalOutput: isFinal,
        };
        callbacks.onArtifact(artifact);
        if (isFinal && res.autoPreview !== false && !autoPreviewArtifact) {
          autoPreviewArtifact = artifact;
        }
      }
      completed += 1;
    } catch (err) {
      const elapsedSec = Number(
        Math.max(0.01, (performance.now() - nodeStart) / 1000).toFixed(2),
      );
      const errMsg = err instanceof Error ? err.message : String(err);
      blockedNodes.add(id);
      blockedReasons.set(id, errMsg);
      if (runCtx.aborted) {
        callbacks.onNodeUpdate(id, {
          state: "skipped",
          message: errMsg || "已取消",
          elapsedSec,
        });
        skipped += 1;
      } else {
        failed += 1;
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
  const status = runCtx.aborted
    ? "cancelled"
    : failed > 0
      ? "failed"
      : "success";

  return {
    status,
    completed,
    failed,
    skipped,
    totalElapsedSec,
    autoPreviewArtifact: status === "success" ? autoPreviewArtifact : undefined,
  };
}
