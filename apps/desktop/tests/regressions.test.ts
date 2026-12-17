import test from "node:test";
import assert from "node:assert/strict";

import {
  ApiHttpError,
  getFileDownloadUrl,
  fetchHealth,
  ensureDesktopSession,
  setApiBase,
  setInMemorySessionToken,
  subscribeTaskEvents,
  type TaskRecord,
  type UploadedFile,
} from "../src/api/client";
import {
  cleanupAllTaskSubscriptions,
  getActiveTaskSubscriptionCount,
  mergeTaskRecord,
  useAppStore,
} from "../src/stores/useAppStore";
import {
  extractFilesFromDataTransfer,
  getCanonicalFileExtension,
  isExtensionAllowed,
  normalizeDroppedFile,
} from "../src/utils/fileDropHelpers";
import {
  BUILTIN_WORKFLOWS,
  createWorkflowNode,
  getCompatibleNextNodes,
  getEffectiveOutputType,
  isPortCompatible,
  NODE_DEF_MAP,
} from "../src/workflow/nodeRegistry";
import type { SavedWorkflow, WorkflowEdge, WorkflowNode, WorkflowOutputArtifact } from "../src/workflow/types";
import { validateWorkflow } from "../src/workflow/validation";
import {
  computeFitViewport,
  shouldAutoCollapseInspector,
  shouldAutoCollapseMinimapForCanvas,
  shouldAutoCollapseMinimapForWindow,
} from "../src/workflow/viewportFit";
import { evaluateWaveformBudget } from "../src/workflow/waveformBudget";
import { analyzeWorkflowGraph } from "../src/workflow/workflowGraph";
import {
  buildDeliveryFileNames,
  DEFAULT_WORKFLOW_API,
  reconcileWorkflowFiles,
  RunExecutionContext,
  runWorkflowPipeline,
  type WorkflowRunnerApi,
} from "../src/workflow/workflowRunner";
import {
  exportWorkflowToJson,
  importWorkflowFromJson,
  loadAndMigrateWorkflows,
  saveWorkflowsToStorage,
  WORKFLOW_STORAGE_KEY,
} from "../src/workflow/workflowStorage";

function makeMemoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function makeFile(fileId: string, name: string, ext: string, path?: string): UploadedFile {
  return {
    file_id: fileId,
    name,
    ...(path ? { path } : {}),
    meta: { size_bytes: 1024, ext },
  };
}

function makeTask(
  taskId: string,
  status: TaskRecord["status"],
  extra: Partial<TaskRecord> = {},
): TaskRecord {
  const now = Date.now() / 1000;
  return {
    task_id: taskId,
    kind: "test",
    title: `Task ${taskId}`,
    status,
    progress: status === "done" ? 100 : 10,
    message: status,
    created_at: now,
    updated_at: now,
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// 1. Multi-File Per-Item Delivery (Exact file_id, taskId, collision-free naming & distinct content)
// ---------------------------------------------------------------------------
test("multi-file workflow node delivers distinct file_ids, taskIds, and collision-free download URLs", async () => {
  const fileContents = new Map<string, string>([
    ["out_file_a", "UNIQUE_BYTES_OF_ALPHA_DOCUMENT"],
    ["out_file_b", "UNIQUE_BYTES_OF_BETA_DOCUMENT"],
  ]);

  const inputA = makeFile("in_aaa0001", "alpha.pdf", ".pdf");
  const inputB = makeFile("in_bbb0002", "beta.pdf", ".pdf");
  const nIn = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "n_in",
    label: "导入 PDF",
    params: { mediaType: "pdf", uploadedFiles: [inputA, inputB] },
  });
  const nComp = createWorkflowNode("pdf_compress", { x: 0, y: 120 }, {
    id: "n_comp",
    label: "批量压缩",
    params: { level: "medium" },
  });
  const nOut = createWorkflowNode("file_output", { x: 0, y: 240 }, {
    id: "n_out",
    label: "导出成果",
    params: { outputName: "交付稿", autoPreview: true },
  });
  const edges: WorkflowEdge[] = [
    { id: "e1", source: "n_in", target: "n_comp" },
    { id: "e2", source: "n_comp", target: "n_out" },
  ];

  const fakeApi: WorkflowRunnerApi = {
    ...DEFAULT_WORKFLOW_API,
    compressPdfs: async () => [
      makeTask("task_alpha", "done", { output_path: "/tmp/a_comp.pdf", output_name: "alpha_compressed.pdf" }),
      makeTask("task_beta", "done", { output_path: "/tmp/b_comp.pdf", output_name: "beta_compressed.pdf" }),
    ],
    registerLocalPaths: async (paths) =>
      paths.map((p) =>
        p.includes("a_comp")
          ? makeFile("out_file_a", "alpha_compressed.pdf", ".pdf", p)
          : makeFile("out_file_b", "beta_compressed.pdf", ".pdf", p),
      ),
  };

  const artifacts: WorkflowOutputArtifact[] = [];
  const runtime: Record<string, Record<string, unknown>> = {};
  const ctx = new RunExecutionContext(1, fakeApi);

  const res = await runWorkflowPipeline(
    [nIn, nComp, nOut],
    edges,
    {
      onNodeUpdate: (id, patch) => {
        runtime[id] = { ...(runtime[id] || {}), ...patch };
      },
      onLog: () => {},
      onArtifact: (art) => artifacts.push(art),
    },
    ctx,
    undefined,
    undefined,
    undefined,
    { api: fakeApi },
  );

  assert.equal(res.status, "success");
  const finalArts = artifacts.filter((a) => a.isFinalOutput);
  assert.equal(finalArts.length, 2);
  assert.notEqual(finalArts[0].file.file_id, finalArts[1].file.file_id);
  assert.equal(finalArts[0].taskId, "task_alpha");
  assert.equal(finalArts[1].taskId, "task_beta");
  assert.notEqual(finalArts[0].downloadName, finalArts[1].downloadName);
  assert.ok(finalArts[0].downloadName?.startsWith("交付稿_01_"));
  assert.ok(finalArts[1].downloadName?.startsWith("交付稿_02_"));

  const urlA = getFileDownloadUrl(finalArts[0].file.file_id, finalArts[0].downloadName);
  const urlB = getFileDownloadUrl(finalArts[1].file.file_id, finalArts[1].downloadName);
  assert.notEqual(urlA, urlB);
  assert.notEqual(
    fileContents.get(finalArts[0].file.file_id),
    fileContents.get(finalArts[1].file.file_id),
  );
  // Honor autoPreview flag
  assert.equal(res.autoPreviewArtifact?.file.file_id, finalArts[0].file.file_id);
});

test("buildDeliveryFileNames avoids filename collisions across identical basenames", () => {
  const names = buildDeliveryFileNames(
    [
      makeFile("f1", "clip.mp4", ".mp4"),
      makeFile("f2", "clip.mp4", ".mp4"),
    ],
    "成片",
  );
  assert.equal(new Set(names).size, 2);
});

// ---------------------------------------------------------------------------
// 2. Batch Cancellation Race (In-flight POST + All Queued Sibling Tasks Cancelled)
// ---------------------------------------------------------------------------
test("batch cancellation cancels ALL queued sibling tasks and in-flight POST returning after abort", async () => {
  const cancelledIds: string[] = [];
  const submittedFids: string[] = [];
  let resolveInFlightPost!: (tasks: TaskRecord[]) => void;

  const nIn = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "n_in",
    params: {
      mediaType: "video",
      uploadedFiles: [
        makeFile("vid_1", "v1.mp4", ".mp4"),
        makeFile("vid_2", "v2.mp4", ".mp4"),
        makeFile("vid_3", "v3.mp4", ".mp4"),
      ],
    },
  });
  const nTrim = createWorkflowNode("video_trim", { x: 0, y: 120 }, {
    id: "n_trim",
    params: { startTime: "00:00:00", endTime: "00:00:02", lossless: false },
  });

  const fakeApi: WorkflowRunnerApi = {
    ...DEFAULT_WORKFLOW_API,
    trimVideo: (payload) => {
      submittedFids.push(payload.file_id);
      return new Promise<TaskRecord[]>((resolve) => {
        resolveInFlightPost = resolve;
      });
    },
    cancelTask: async (tid) => {
      cancelledIds.push(tid);
    },
    getTask: async (tid) => makeTask(tid, "cancelled"),
  };

  const ctx = new RunExecutionContext(2, fakeApi);
  const runPromise = runWorkflowPipeline(
    [nIn, nTrim],
    [{ id: "e1", source: "n_in", target: "n_trim" }],
    { onNodeUpdate: () => {}, onLog: () => {}, onArtifact: () => {} },
    ctx,
    undefined,
    undefined,
    undefined,
    { api: fakeApi },
  );

  // Wait a tick for file 1 POST to go in-flight, then abort BEFORE server responds
  await new Promise((r) => setTimeout(r, 15));
  assert.deepEqual(submittedFids, ["vid_1"]);
  ctx.abort();

  // Now server responds with task_in_flight AFTER abort was already requested
  resolveInFlightPost([makeTask("task_in_flight", "running")]);
  const result = await runPromise;

  assert.equal(result.status, "cancelled");
  assert.deepEqual(submittedFids, ["vid_1"], "Must NOT submit files 2 and 3 after cancel");
  assert.ok(cancelledIds.includes("task_in_flight"), "Must retroactively cancel task returned after abort");

  // Also verify multi-task batch registers and cancels all 3 queued siblings
  const batchCancelled: string[] = [];
  const batchApi: WorkflowRunnerApi = {
    ...DEFAULT_WORKFLOW_API,
    compressImages: async () => [
      makeTask("b_t1", "running"),
      makeTask("b_t2", "queued"),
      makeTask("b_t3", "queued"),
    ],
    subscribeTaskEvents: () => () => {},
    cancelTask: async (tid) => {
      batchCancelled.push(tid);
    },
    getTask: async (tid) => makeTask(tid, "cancelled"),
  };
  const ctx2 = new RunExecutionContext(3, batchApi);
  const imgIn = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "img_in",
    params: {
      mediaType: "image",
      uploadedFiles: [
        makeFile("i1", "1.png", ".png"),
        makeFile("i2", "2.png", ".png"),
        makeFile("i3", "3.png", ".png"),
      ],
    },
  });
  const imgComp = createWorkflowNode("image_compress", { x: 0, y: 120 }, {
    id: "img_comp",
    params: { preset: "balanced" },
  });
  const p2 = runWorkflowPipeline(
    [imgIn, imgComp],
    [{ id: "ei1", source: "img_in", target: "img_comp" }],
    { onNodeUpdate: () => {}, onLog: () => {}, onArtifact: () => {} },
    ctx2,
    undefined,
    undefined,
    undefined,
    { api: batchApi },
  );
  await new Promise((r) => setTimeout(r, 15));
  ctx2.abort();
  const r2 = await p2;
  assert.equal(r2.status, "cancelled");
  assert.deepEqual(new Set(batchCancelled), new Set(["b_t1", "b_t2", "b_t3"]));
});

// ---------------------------------------------------------------------------
// 3. Run Isolation Guard (Old Run Promise Cannot Write Into New Run State or Clear New Controller)
// ---------------------------------------------------------------------------
test("runId isolation blocks stale run callbacks and prevents clobbering active controller", async () => {
  let activeRun: { runId: number; workflowId: string; ctx: RunExecutionContext } | null = null;
  let seq = 0;
  let activeWorkflowId = "wf_1";
  const writtenStates: string[] = [];

  const isCurrent = (runId: number) =>
    activeRun !== null &&
    activeRun.runId === runId &&
    activeRun.workflowId === activeWorkflowId;

  // Start Run 1 with a delayed backend call
  const run1Id = ++seq;
  const ctx1 = new RunExecutionContext(run1Id);
  activeRun = { runId: run1Id, workflowId: activeWorkflowId, ctx: ctx1 };

  let resolveRun1!: () => void;
  const run1Promise = (async () => {
    try {
      await new Promise<void>((r) => {
        resolveRun1 = r;
      });
      if (isCurrent(run1Id)) {
        writtenStates.push("run1_mutated");
      }
    } finally {
      if (activeRun?.runId === run1Id) {
        activeRun = null;
      }
    }
  })();

  // Switch workflow and immediately start Run 2
  activeWorkflowId = "wf_2";
  ctx1.abort();
  const run2Id = ++seq;
  const ctx2 = new RunExecutionContext(run2Id);
  activeRun = { runId: run2Id, workflowId: activeWorkflowId, ctx: ctx2 };

  // Old Run 1 finishes late
  resolveRun1();
  await run1Promise;

  assert.deepEqual(writtenStates, [], "Old Run 1 must NOT write into Run 2 state");
  assert.equal(activeRun?.runId, run2Id, "Old Run 1 finally must NOT null out Run 2 controller");
  assert.equal(ctx2.aborted, false);
});

// ---------------------------------------------------------------------------
// 4. Two-Branch Fail/Retry Regression ("Run 1 ok -> Run 2 A fails, B succeeds -> Merge blocked, no stale A")
// ---------------------------------------------------------------------------
test("two-branch merge blocks when branch A fails on retry and never reuses stale Run 1 output", async () => {
  const nInA = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "in_a",
    label: "分支 A 输入",
    params: { mediaType: "pdf", uploadedFiles: [makeFile("fa_in", "a.pdf", ".pdf")] },
  });
  const nInB = createWorkflowNode("file_input", { x: 240, y: 0 }, {
    id: "in_b",
    label: "分支 B 输入",
    params: { mediaType: "pdf", uploadedFiles: [makeFile("fb_in", "b.pdf", ".pdf")] },
  });
  const nCompA = createWorkflowNode("pdf_compress", { x: 0, y: 120 }, {
    id: "comp_a",
    label: "分支 A 压缩",
    params: { level: "medium" },
  });
  const nCompB = createWorkflowNode("pdf_compress", { x: 240, y: 120 }, {
    id: "comp_b",
    label: "分支 B 压缩",
    params: { level: "medium" },
  });
  const nMerge = createWorkflowNode("pdf_merge", { x: 120, y: 240 }, {
    id: "merge",
    label: "合并 PDF",
    params: { outputName: "combined" },
  });
  const nOut = createWorkflowNode("file_output", { x: 120, y: 360 }, {
    id: "out",
    label: "导出",
    params: { outputName: "final" },
  });
  const nodes: WorkflowNode[] = [nInA, nInB, nCompA, nCompB, nMerge, nOut];
  const edges: WorkflowEdge[] = [
    { id: "e1", source: "in_a", target: "comp_a" },
    { id: "e2", source: "in_b", target: "comp_b" },
    { id: "e3", source: "comp_a", target: "merge" },
    { id: "e4", source: "comp_b", target: "merge" },
    { id: "e5", source: "merge", target: "out" },
  ];

  let failBranchA = false;
  let mergeCalledWith: string[][] = [];

  const fakeApi: WorkflowRunnerApi = {
    ...DEFAULT_WORKFLOW_API,
    compressPdfs: async ({ file_ids }) => {
      if (failBranchA && file_ids.includes("fa_in")) {
        return [makeTask("t_a_fail", "error", { error: "分支 A 模拟损坏" })];
      }
      const isA = file_ids.includes("fa_in");
      return [
        makeTask(isA ? "t_a_ok" : "t_b_ok", "done", {
          output_path: isA ? "/tmp/a_ok.pdf" : "/tmp/b_ok.pdf",
          output_name: isA ? "a_ok.pdf" : "b_ok.pdf",
        }),
      ];
    },
    mergePdfs: async ({ file_ids }) => {
      mergeCalledWith.push([...file_ids]);
      return [
        makeTask("t_merge_ok", "done", {
          output_path: "/tmp/merged.pdf",
          output_name: "combined.pdf",
        }),
      ];
    },
    registerLocalPaths: async (paths) =>
      paths.map((p) => {
        if (p.includes("a_ok")) return makeFile("fa_v1", "a_ok.pdf", ".pdf", p);
        if (p.includes("b_ok")) return makeFile("fb_v1", "b_ok.pdf", ".pdf", p);
        return makeFile("f_merged", "combined.pdf", ".pdf", p);
      }),
  };

  // Run 1: both branches succeed, verify deterministic input order [A, B]
  const run1Outputs = new Map<string, UploadedFile[]>();
  const r1 = await runWorkflowPipeline(
    nodes,
    edges,
    {
      onNodeUpdate: (id, patch) => {
        if (patch.outputs) run1Outputs.set(id, patch.outputs);
      },
      onLog: () => {},
      onArtifact: () => {},
    },
    new RunExecutionContext(10, fakeApi),
    undefined,
    undefined,
    undefined,
    { api: fakeApi },
  );
  assert.equal(r1.status, "success");
  assert.deepEqual(mergeCalledWith, [["fa_v1", "fb_v1"]]);

  // Run 2: Pass Run 1 outputs as existingOutputs, now Branch A fails & Branch B succeeds
  failBranchA = true;
  mergeCalledWith = [];
  const run2States: Record<string, string> = {};
  const run2FinalArtifacts: WorkflowOutputArtifact[] = [];

  const r2 = await runWorkflowPipeline(
    nodes,
    edges,
    {
      onNodeUpdate: (id, patch) => {
        if (patch.state) run2States[id] = patch.state;
      },
      onLog: () => {},
      onArtifact: (art) => {
        if (art.isFinalOutput) run2FinalArtifacts.push(art);
      },
    },
    new RunExecutionContext(11, fakeApi),
    run1Outputs,
    undefined,
    undefined,
    { api: fakeApi },
  );

  assert.equal(r2.status, "failed");
  assert.equal(run2States["comp_a"], "failed");
  assert.equal(run2States["comp_b"], "success");
  assert.equal(run2States["merge"], "skipped", "Merge must be skipped when Branch A fails");
  assert.equal(run2States["out"], "skipped", "Output must be skipped when Merge is skipped");
  assert.equal(mergeCalledWith.length, 0, "Merge API must NOT be invoked with partial/stale files");
  assert.equal(run2FinalArtifacts.length, 0, "No partial/stale final output may be delivered");
});

// ---------------------------------------------------------------------------
// 5. Shared DAG Validation & Execution Invariant (Cycles & Dangling Edges)
// ---------------------------------------------------------------------------
test("cycle and dangling edge are caught consistently by validator and runner never reports success", async () => {
  const n1 = createWorkflowNode("pdf_compress", { x: 0, y: 0 }, { id: "c1" });
  const n2 = createWorkflowNode("pdf_compress", { x: 0, y: 120 }, { id: "c2" });
  const cycleEdges: WorkflowEdge[] = [
    { id: "ce1", source: "c1", target: "c2" },
    { id: "ce2", source: "c2", target: "c1" },
    { id: "dangling1", source: "c2", target: "ghost_node" },
  ];

  const analysis = analyzeWorkflowGraph([n1, n2], cycleEdges);
  assert.equal(analysis.danglingEdges.length, 1);
  assert.equal(analysis.uncoveredNodeIds.length, 2);

  const issues = validateWorkflow([n1, n2], cycleEdges);
  assert.ok(issues.some((i) => i.code === "DANGLING_EDGE"));
  assert.ok(issues.some((i) => i.code === "CIRCULAR_DEPENDENCY"));

  const runRes = await runWorkflowPipeline(
    [n1, n2],
    cycleEdges,
    { onNodeUpdate: () => {}, onLog: () => {}, onArtifact: () => {} },
    new RunExecutionContext(20),
  );
  assert.equal(runRes.status, "failed");
  assert.ok(runRes.failed >= 2);
});

// ---------------------------------------------------------------------------
// 6. Restart File Reconciliation & 404 Task Convergence
// ---------------------------------------------------------------------------
test("reconcileWorkflowFiles re-registers local desktop paths and flags lost uploads; 404 converges cleanly", async () => {
  const nLocal = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "n_local",
    label: "本地导入",
    params: {
      mediaType: "pdf",
      uploadedFiles: [makeFile("old_local1", "contract.pdf", ".pdf", "D:\\docs\\contract.pdf")],
    },
  });
  const nUpload = createWorkflowNode("file_input", { x: 0, y: 120 }, {
    id: "n_upload",
    label: "上传导入",
    params: {
      mediaType: "pdf",
      uploadedFiles: [makeFile("old_up0002", "lost.pdf", ".pdf")],
    },
  });

  const rec = await reconcileWorkflowFiles(
    [nLocal, nUpload],
    new Set(["n_local", "n_upload"]),
    {
      verifyFiles: async () => ({ existing: [], missing: ["old_local1", "old_up0002"] }),
      registerLocalPaths: async (paths) => [
        makeFile("new_local9", "contract.pdf", ".pdf", paths[0]),
      ],
    },
  );

  assert.equal(rec.ok, false);
  assert.equal(rec.recoveredCount, 1);
  const updatedLocal = rec.updatedNodes.find((n) => n.id === "n_local")!;
  assert.equal(
    (updatedLocal.data.params.uploadedFiles as UploadedFile[])[0].file_id,
    "new_local9",
  );
  assert.equal(rec.missingEntries.length, 1);
  assert.equal(rec.missingEntries[0].nodeId, "n_upload");

  // 404 convergence during task execution (never hangs)
  const nIn = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "f_in",
    params: { mediaType: "pdf", uploadedFiles: [makeFile("ok1", "ok.pdf", ".pdf")] },
  });
  const nComp = createWorkflowNode("pdf_compress", { x: 0, y: 100 }, {
    id: "f_comp",
    params: { level: "medium" },
  });
  const api404: WorkflowRunnerApi = {
    ...DEFAULT_WORKFLOW_API,
    compressPdfs: async () => [makeTask("vanished_tid", "running")],
    subscribeTaskEvents: (_tid, _onUpdate, opts) => {
      setTimeout(() => opts?.onNotFound?.("vanished_tid"), 10);
      return () => {};
    },
    getTask: async () => {
      throw new ApiHttpError(404, "任务不存在");
    },
  };
  let failedMsg = "";
  const r404 = await runWorkflowPipeline(
    [nIn, nComp],
    [{ id: "e404", source: "f_in", target: "f_comp" }],
    {
      onNodeUpdate: (id, patch) => {
        if (id === "f_comp" && patch.error) failedMsg = patch.error;
      },
      onLog: () => {},
      onArtifact: () => {},
    },
    new RunExecutionContext(21, api404),
    undefined,
    undefined,
    undefined,
    { api: api404 },
  );
  assert.equal(r404.status, "failed");
  assert.ok(failedMsg.includes("已不存在"));
});

// ---------------------------------------------------------------------------
// 7. Persistence Secret Scrubbing & Resilient v4-v7 Migration
// ---------------------------------------------------------------------------
test("workflow storage strips plaintext passwords on save & scrubs+rewrites dirty v7 / corrupt legacy keys", () => {
  const secNode = createWorkflowNode("pdf_security", { x: 10, y: 20 }, {
    id: "sec_1",
    params: {
      mode: "encrypt",
      password: "  top secret  ",
      ownerPassword: "  admin secret  ",
      allowPrint: false,
      allowCopy: false,
      injectedUnknownField: "should_be_dropped",
    },
  });
  const wf: SavedWorkflow = {
    id: "wf_user_1",
    name: "我的加密流程",
    layoutDirection: "TB",
    updatedAt: 1700000000000,
    nodes: [secNode],
    edges: [],
  };

  // 1. Saving strips password, ownerPassword, and non-whitelisted keys
  const storage = makeMemoryStorage();
  saveWorkflowsToStorage(storage, [wf]);
  const rawSaved = storage.getItem(WORKFLOW_STORAGE_KEY)!;
  assert.ok(!rawSaved.includes("top secret"), "password MUST NOT be written to storage");
  assert.ok(!rawSaved.includes("admin secret"), "ownerPassword MUST NOT be written to storage");
  assert.ok(!rawSaved.includes("injectedUnknownField"), "Non-whitelisted keys must be dropped");

  // 2. Loading dirty v7 containing plaintext secret + 1 broken record scrubs AND rewrites v7 cleanly
  const dirtyStorage = makeMemoryStorage({
    [WORKFLOW_STORAGE_KEY]: JSON.stringify([
      { broken: true, nodes: "not-an-array" },
      wf,
    ]),
  });
  const loaded = loadAndMigrateWorkflows(dirtyStorage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].id, "wf_user_1");
  assert.equal(loaded[0].nodes[0].data.params.password, undefined);
  assert.equal(loaded[0].nodes[0].data.params.ownerPassword, undefined);
  const rewritten = dirtyStorage.getItem(WORKFLOW_STORAGE_KEY)!;
  assert.ok(!rewritten.includes("top secret"), "Dirty v7 must be scrubbed and rewritten in place");
  assert.ok(!rewritten.includes("admin secret"));

  // 3. Corrupt v6 JSON still recovers valid custom workflow from v5 while isolating broken records
  const legacyStorage = makeMemoryStorage({
    omni_saved_workflows_v6: "{invalid json!!!",
    omni_saved_workflows_v5: JSON.stringify([
      { id: "bad_rec", name: "Broken", nodes: [], edges: [] },
      { ...wf, id: "wf_from_v5", name: "来自 v5 的自定义流" },
    ]),
  });
  const migrated = loadAndMigrateWorkflows(legacyStorage);
  assert.ok(migrated.some((w) => w.id === "wf_from_v5"), "Valid v5 custom workflow must be recovered");
  const migratedRaw = legacyStorage.getItem(WORKFLOW_STORAGE_KEY)!;
  assert.ok(!migratedRaw.includes("top secret"), "Migrated secrets must be stripped");
  assert.ok(!legacyStorage.getItem("omni_saved_workflows_v5")!.includes("top secret"));
  legacyStorage.setItem("omni_saved_workflows_v4", JSON.stringify([wf]));
  loadAndMigrateWorkflows(legacyStorage);
  assert.ok(!legacyStorage.getItem("omni_saved_workflows_v4")!.includes("admin secret"));

  const backup = JSON.stringify([wf]);
  const fullStorage = makeMemoryStorage({ omni_saved_workflows_v6: backup });
  loadAndMigrateWorkflows({
    getItem: fullStorage.getItem,
    setItem(key, value) {
      if (key === WORKFLOW_STORAGE_KEY) throw new Error("quota");
      fullStorage.setItem(key, value);
    },
  });
  assert.equal(fullStorage.getItem("omni_saved_workflows_v6"), backup);
});

// ---------------------------------------------------------------------------
// 8. SSE Drop Recovery (Fallback Poll), Monotonic Merge & Refresh Re-Subscription
// ---------------------------------------------------------------------------
test("mergeTaskRecord never regresses terminal tasks; SSE drop falls back to poll and cleans up", async () => {
  const doneTask = makeTask("t_mono", "done", { progress: 100, updated_at: 200 });
  const staleRunning = makeTask("t_mono", "running", { progress: 50, updated_at: 250 });
  assert.equal(mergeTaskRecord(doneTask, staleRunning).status, "done");

  // Mock EventSource that fails immediately + fetch that serves task polling -> done
  const origES = globalThis.EventSource;
  const origFetch = globalThis.fetch;
  let closedCount = 0;

  class FakeBrokenEventSource {
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    constructor(_url: string, _init?: EventSourceInit) {
      setTimeout(() => {
        this.onerror?.(new Event("error"));
      }, 5);
    }
    close() {
      closedCount += 1;
    }
  }

  let pollCalls = 0;
  setInMemorySessionToken("test-token");
  globalThis.EventSource = FakeBrokenEventSource as unknown as typeof EventSource;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/v1/auth/session")) {
      return new Response(JSON.stringify({ authenticated: true }), { status: 200 });
    }
    if (url.includes("/api/v1/tasks/t_sse_recover")) {
      pollCalls += 1;
      const body =
        pollCalls >= 2
          ? makeTask("t_sse_recover", "done", { progress: 100 })
          : makeTask("t_sse_recover", "running", { progress: 45 });
      return new Response(JSON.stringify(body), { status: 200 });
    }
    if (url.endsWith("/api/v1/tasks")) {
      return new Response(
        JSON.stringify({
          tasks: [makeTask("t_sse_recover", "running", { progress: 20 })],
        }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;

  try {
    // 1. Direct subscribeTaskEvents recovers via polling after SSE error
    const seenStatuses: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("SSE recovery timed out")), 3000);
      subscribeTaskEvents(
        "t_sse_recover",
        (t) => {
          seenStatuses.push(t.status);
          if (t.status === "done") {
            clearTimeout(timeout);
            resolve();
          }
        },
        { pollIntervalMs: 30, maxReconnects: 0 },
      );
    });
    assert.ok(seenStatuses.includes("done"));
    assert.ok(closedCount >= 1);

    // 2. loadTasks() after refresh re-subscribes active tasks & cleans up once done
    pollCalls = 0;
    useAppStore.setState({ tasks: [] });
    cleanupAllTaskSubscriptions();
    await useAppStore.getState().loadTasks();
    assert.equal(getActiveTaskSubscriptionCount(), 1, "loadTasks must re-subscribe active running tasks");
    // Wait for fallback poll to settle to done and clean up subscription
    await new Promise((r) => setTimeout(r, 1400));
    const finalRec = useAppStore.getState().tasks.find((t) => t.task_id === "t_sse_recover");
    assert.equal(finalRec?.status, "done");
    assert.equal(getActiveTaskSubscriptionCount(), 0, "Terminal task must clean up subscription");
  } finally {
    cleanupAllTaskSubscriptions();
    globalThis.EventSource = origES;
    globalThis.fetch = origFetch;
    setInMemorySessionToken(null);
  }
});

// ---------------------------------------------------------------------------
// 9. Waveform Decode Budget Guard (Compressed Bytes + Decoded Duration & PCM Samples)
// ---------------------------------------------------------------------------
test("evaluateWaveformBudget rejects oversized files AND long low-bitrate audio before PCM decode", () => {
  assert.equal(
    evaluateWaveformBudget({ sizeBytes: 5 * 1024 * 1024, durationSec: 120, sampleRate: 44100, channels: 2 }).allowed,
    true,
  );
  // 10 MB compressed 64kbps MP3 lasting 25 minutes would explode decoded PCM -> blocked before decode!
  const longLowBitrate = evaluateWaveformBudget({
    sizeBytes: 10 * 1024 * 1024,
    durationSec: 1500,
    sampleRate: 48000,
    channels: 2,
  });
  assert.equal(longLowBitrate.allowed, false);

  // Oversized compressed file -> blocked before fetch!
  const hugeCompressed = evaluateWaveformBudget({
    sizeBytes: 40 * 1024 * 1024,
    durationSec: 60,
  });
  assert.equal(hugeCompressed.allowed, false);
});


test("later submission failure settles an accepted task and retries a transient cancellation", async () => {
  const files = ["a", "b"].map(id => makeFile(id, id + ".mp4", ".mp4"));
  const input = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "in", params: { uploadedFiles: files, mediaType: "video" },
  });
  const trim = createWorkflowNode("video_trim", { x: 0, y: 100 }, { id: "trim" });
  let submitted = 0;
  let cancellations = 0;
  const api: WorkflowRunnerApi = {
    ...DEFAULT_WORKFLOW_API,
    trimVideo: async () => {
      if (++submitted === 2) throw new Error("second POST failed");
      return [makeTask("first", "running")];
    },
    cancelTask: async id => {
      assert.equal(id, "first");
      if (++cancellations === 1) throw new Error("connection interrupted");
    },
    getTask: async id => makeTask(id, cancellations < 2 ? "running" : "cancelled"),
  };
  const messages: string[] = [];
  const ctx = new RunExecutionContext(9, api);
  const result = await runWorkflowPipeline([input, trim], [{ id: "e", source: "in", target: "trim" }],
    { onNodeUpdate() {}, onLog(entry) { messages.push(entry.message); }, onArtifact() {} },
    ctx, undefined, undefined, undefined, { api });
  assert.equal(result.status, "failed");
  assert.equal(cancellations, 2);
  assert.equal(ctx.pendingCount, 0);
  assert.ok(messages.some(message => message.includes("second POST failed") && message.includes("已取消 1")));
});

test("unconfirmed cancellation remains pending after the deadline", async () => {
  const task = makeTask("slow", "running");
  const ctx = new RunExecutionContext(8, {
    cancelTask: async () => {}, getTask: async () => task,
  });
  ctx.registerTasks([task]);
  await ctx.waitForConvergence(20);
  assert.equal(ctx.pendingCount, 1);
  assert.match(ctx.describeTasks([task]), /已取消 0.*待确认 1/);
});

test("local token is origin-bound and an expired media cookie is exchanged again", async () => {
  const oldFetch = globalThis.fetch;
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: makeMemoryStorage() });
  let validCookie = false;
  let exchanges = 0;
  let remoteRequests = 0;
  const token = "session-for-local-tests";
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const credential = new Headers(init?.headers).get("X-Omni-Session");
    if (url.origin === "https://remote.invalid") {
      remoteRequests++;
      assert.equal(credential, null);
      assert.equal(init?.credentials, "omit");
      assert.equal(url.pathname, "/api/v1/health");
    } else if (url.pathname.endsWith("/auth/status")) {
      return new Response("{}", { status: validCookie ? 200 : 401 });
    } else if (url.pathname.endsWith("/auth/session")) {
      assert.equal(credential, token);
      validCookie = true;
      exchanges++;
    }
    return new Response("{}");
  };
  try {
    setInMemorySessionToken(token);
    await ensureDesktopSession();
    await ensureDesktopSession();
    validCookie = false;
    await ensureDesktopSession();
    assert.equal(exchanges, 2);
    setApiBase("https://remote.invalid");
    await fetchHealth();
    assert.equal(remoteRequests, 1);
  } finally {
    globalThis.fetch = oldFetch;
    setInMemorySessionToken(null);
    if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

// ---------------------------------------------------------------------------
// 11. Workspace State Persistence Across Studio / Sub-Zone Switches & Atomic Appends
// ---------------------------------------------------------------------------
test("useAppStore preserves per-zone files, sub-tabs, params, and workflow draft across studio switches", () => {
  const store = useAppStore.getState();
  const imgA = makeFile("img_a", "wechat_1.jpg", ".jpg");
  const imgB = makeFile("img_b", "wechat_2.jpg", ".jpg");
  const imgC = makeFile("img_c", "wechat_3.jpg", ".jpg");
  const pdf1 = makeFile("pdf_1", "doc1.pdf", ".pdf");

  // Drop images into img-pdf, switch away to doc-pdf -> audio -> workflow -> back to img-pdf
  store.setActiveZone("img-pdf");
  store.setZoneFiles("img:img-pdf", [imgA]);
  // Simulate two rapid consecutive drops appending atomically via functional updaters
  store.setZoneFiles("img:img-pdf", (prev) => [...prev, imgB]);
  store.setZoneFiles("img:img-pdf", (prev) => [...prev, imgC]);
  store.patchZoneParams("img:img-pdf", { pdfPageSize: "a4_auto", outputName: "album.pdf" });

  // Switch to docs studio and add PDFs there too
  store.setActiveZone("doc-pdf");
  store.setZoneSubAction("doc-pdf", "pdf-merge");
  store.setZoneFiles("doc:pdf-merge", [pdf1]);
  store.setWorkflowSessionDraft({
    activeWorkflowId: "wf_unsaved",
    workflowName: "草稿流",
    layoutDirection: "TB",
    dirty: true,
    selectedNodeId: "n1",
    nodes: [{ id: "n1" }],
    edges: [],
  });

  // Switch back to img-pdf and verify all 3 images & params are intact
  store.setActiveZone("img-pdf");
  const latest = useAppStore.getState();
  assert.deepEqual(
    latest.zoneFiles["img:img-pdf"].map((f) => f.file_id),
    ["img_a", "img_b", "img_c"],
  );
  assert.equal(latest.zoneParams["img:img-pdf"]?.pdfPageSize, "a4_auto");
  assert.equal(latest.zoneFiles["doc:pdf-merge"][0].file_id, "pdf_1");
  assert.equal(latest.zoneSubAction["doc-pdf"], "pdf-merge");
  assert.equal(latest.workflowSessionDraft?.activeWorkflowId, "wf_unsaved");
});

// ---------------------------------------------------------------------------
// 12. WeChat .jfif, Extensionless MIME & DataTransferItem Fallback Normalization
// ---------------------------------------------------------------------------
test("fileDropHelpers normalizes WeChat .jfif, extensionless MIME images, and DataTransferItem fallback", () => {
  const jfif = new File([new Uint8Array([1, 2, 3])], "wx_pic.jfif", { type: "image/jpeg" });
  const normalizedJfif = normalizeDroppedFile(jfif);
  assert.equal(normalizedJfif.name, "wx_pic.jpg");
  assert.equal(getCanonicalFileExtension(jfif), "jpg");
  assert.equal(isExtensionAllowed("jfif", new Set(["png", "jpg", "webp"])), true);

  const rawClipboardPng = new File([new Uint8Array([9, 8, 7])], "image", { type: "image/png" });
  const normalizedPng = normalizeDroppedFile(rawClipboardPng);
  assert.ok(normalizedPng.name.endsWith(".png"));

  // DataTransferItem fallback when dataTransfer.files is empty (common in virtual/clipboard drops)
  const fakeItemFile = new File([new Uint8Array([4, 5])], "wx_drag.jfif", { type: "image/jpeg" });
  const extracted = extractFilesFromDataTransfer({
    files: [] as unknown as FileList,
    items: [
      { kind: "string", getAsFile: () => null },
      { kind: "file", getAsFile: () => fakeItemFile },
    ] as unknown as DataTransferItemList,
  });
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].name, "wx_drag.jpg");
});

// ---------------------------------------------------------------------------
// 13. Offline OCR Workflow Node Port Derivation & Pipeline Execution
// ---------------------------------------------------------------------------
test("ocr_extract node derives effective output type and runs OCR -> PDF compress pipeline", async () => {
  const ocrDef = NODE_DEF_MAP["ocr_extract"];
  assert.ok(ocrDef, "ocr_extract node must be registered");
  assert.equal(getEffectiveOutputType(ocrDef, { outputFormat: "searchable_pdf" }), "pdf");
  assert.equal(getEffectiveOutputType(ocrDef, { outputFormat: "docx" }), "office");
  assert.equal(getEffectiveOutputType(ocrDef, { outputFormat: "txt" }), "any");
  assert.equal(isPortCompatible("pdf", NODE_DEF_MAP["pdf_compress"].inputType), true);

  const nIn = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "scan_in",
    params: { mediaType: "pdf", uploadedFiles: [makeFile("scan_f1", "scan.pdf", ".pdf")] },
  });
  const nOcr = createWorkflowNode("ocr_extract", { x: 0, y: 120 }, {
    id: "scan_ocr",
    params: { outputFormat: "searchable_pdf", pdfMode: "auto", dpi: "200" },
  });
  const nOut = createWorkflowNode("file_output", { x: 0, y: 240 }, {
    id: "scan_out",
    params: { outputName: "可搜索归档", autoPreview: false },
  });

  let ocrPayloadSeen: Record<string, unknown> | null = null;
  const api: WorkflowRunnerApi = {
    ...DEFAULT_WORKFLOW_API,
    ocrExtract: async (payload) => {
      ocrPayloadSeen = payload as unknown as Record<string, unknown>;
      return [
        makeTask("t_ocr_1", "done", {
          output_path: "D:/tmp/scan_searchable.pdf",
          output_name: "scan_searchable.pdf",
          meta: { ocr_text: "合同测试文本", ocr_char_count: 6 },
        }),
      ];
    },
    registerLocalPaths: async () => [makeFile("out_pdf_1", "scan_searchable.pdf", ".pdf")],
  };

  const artifacts: WorkflowOutputArtifact[] = [];
  const res = await runWorkflowPipeline(
    [nIn, nOcr, nOut],
    [
      { id: "e1", source: "scan_in", target: "scan_ocr" },
      { id: "e2", source: "scan_ocr", target: "scan_out" },
    ],
    {
      onNodeUpdate: () => {},
      onLog: () => {},
      onArtifact: (a) => artifacts.push(a),
    },
    new RunExecutionContext(99, api),
    undefined,
    undefined,
    undefined,
    { api },
  );

  assert.equal(res.status, "success");
  assert.ok(ocrPayloadSeen);
  assert.equal((ocrPayloadSeen as { output_format?: string }).output_format, "searchable_pdf");
  const finalArt = artifacts.find((a) => a.isFinalOutput);
  assert.ok(finalArt);
  assert.equal(finalArt.downloadName, "可搜索归档.pdf");
});

// ---------------------------------------------------------------------------
// 14. Document Scan Workflow Node Port Derivation, Runner Integration & Store Persistence
// ---------------------------------------------------------------------------
test("doc_scan node derives output type, chains cleanly into pdf_compress/ocr_extract, and persists studio buckets", async () => {
  const scanDef = NODE_DEF_MAP["doc_scan"];
  assert.ok(scanDef, "doc_scan node must be registered");
  assert.equal(getEffectiveOutputType(scanDef, { outputFormat: "pdf" }), "pdf");
  assert.equal(getEffectiveOutputType(scanDef, { outputFormat: "jpg" }), "image");
  assert.equal(getEffectiveOutputType(scanDef, { outputFormat: "png" }), "image");
  assert.equal(isPortCompatible("pdf", NODE_DEF_MAP["pdf_compress"].inputType), true);
  assert.equal(isPortCompatible("pdf", NODE_DEF_MAP["ocr_extract"].inputType), true);
  assert.equal(isPortCompatible("image", NODE_DEF_MAP["image_watermark"].inputType), true);

  // Store persistence for img-scan & doc:pdf-scan buckets across studio switches
  const store = useAppStore.getState();
  const photo = makeFile("scan_img_1", "photo_doc.jpg", ".jpg");
  const pdfDoc = makeFile("scan_pdf_1", "contract.pdf", ".pdf");

  store.setActiveZone("img-scan");
  assert.equal(useAppStore.getState().domain, "image");
  store.setZoneFiles("img:img-scan", [photo]);
  store.patchZoneParams("img:img-scan", {
    scanMode: "enhance",
    scanColorMode: "color",
    scanStrength: 0.72,
    scanOutputFormat: "pdf",
  });

  store.jumpToTool("doc-pdf", "pdf-scan");
  assert.equal(useAppStore.getState().domain, "docs");
  assert.equal(useAppStore.getState().pendingAction, "pdf-scan");
  store.setZoneSubAction("doc-pdf", "pdf-scan");
  store.setZoneFiles("doc:pdf-scan", [pdfDoc]);
  store.patchZoneParams("doc:pdf-scan", {
    scanMode: "simulate",
    scanTiltDeg: 1.1,
    scanDpi: 200,
  });

  store.setActiveZone("img-scan");
  const snap = useAppStore.getState();
  assert.equal(snap.zoneFiles["img:img-scan"]?.[0]?.file_id, "scan_img_1");
  assert.equal(snap.zoneParams["img:img-scan"]?.scanStrength, 0.72);
  assert.equal(snap.zoneFiles["doc:pdf-scan"]?.[0]?.file_id, "scan_pdf_1");
  assert.equal(snap.zoneParams["doc:pdf-scan"]?.scanMode, "simulate");

  // Workflow pipeline: file_input (image) -> doc_scan (enhance -> pdf) -> pdf_compress -> file_output
  const nIn = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "ds_in",
    params: { mediaType: "image", uploadedFiles: [photo] },
  });
  const nScan = createWorkflowNode("doc_scan", { x: 0, y: 120 }, {
    id: "ds_scan",
    params: {
      mode: "enhance",
      colorMode: "color",
      strength: "75",
      outputFormat: "pdf",
      dpi: "200",
      autoDeskew: true,
      sharpen: true,
    },
  });
  const nComp = createWorkflowNode("pdf_compress", { x: 0, y: 240 }, {
    id: "ds_comp",
    params: { level: "medium" },
  });
  const nOut = createWorkflowNode("file_output", { x: 0, y: 360 }, {
    id: "ds_out",
    params: { outputName: "扫描归档件", autoPreview: false },
  });
  const edges: WorkflowEdge[] = [
    { id: "dse1", source: "ds_in", target: "ds_scan" },
    { id: "dse2", source: "ds_scan", target: "ds_comp" },
    { id: "dse3", source: "ds_comp", target: "ds_out" },
  ];

  const issues = validateWorkflow([nIn, nScan, nComp, nOut], edges);
  assert.equal(
    issues.filter((i) => i.severity === "error").length,
    0,
    `Unexpected validation errors: ${JSON.stringify(issues)}`,
  );

  let scanPayloadSeen: Record<string, unknown> | null = null;
  const api: WorkflowRunnerApi = {
    ...DEFAULT_WORKFLOW_API,
    processScan: async (payload) => {
      scanPayloadSeen = payload as unknown as Record<string, unknown>;
      return [
        makeTask("t_scan_1", "done", {
          output_path: "D:/tmp/photo_doc_scan.pdf",
          output_name: "photo_doc_scan.pdf",
          meta: { scan_mode: "enhance", scan_page_count: 1 },
        }),
      ];
    },
    compressPdfs: async () => [
      makeTask("t_comp_1", "done", {
        output_path: "D:/tmp/photo_doc_scan_compressed.pdf",
        output_name: "photo_doc_scan_compressed.pdf",
      }),
    ],
    registerLocalPaths: async (paths) =>
      paths.map((p) =>
        p.includes("compressed")
          ? makeFile("out_comp_1", "photo_doc_scan_compressed.pdf", ".pdf", p)
          : makeFile("out_scan_1", "photo_doc_scan.pdf", ".pdf", p),
      ),
  };

  const artifacts: WorkflowOutputArtifact[] = [];
  const res = await runWorkflowPipeline(
    [nIn, nScan, nComp, nOut],
    edges,
    {
      onNodeUpdate: () => {},
      onLog: () => {},
      onArtifact: (a) => artifacts.push(a),
    },
    new RunExecutionContext(108, api),
    undefined,
    undefined,
    undefined,
    { api },
  );

  assert.equal(res.status, "success");
  assert.ok(scanPayloadSeen);
  assert.equal((scanPayloadSeen as { mode?: string }).mode, "enhance");
  assert.equal((scanPayloadSeen as { strength?: number }).strength, 0.75);
  assert.equal((scanPayloadSeen as { output_format?: string }).output_format, "pdf");
  const finalArt = artifacts.find((a) => a.isFinalOutput);
  assert.ok(finalArt);
  assert.equal(finalArt.downloadName, "扫描归档件.pdf");
});

// ---------------------------------------------------------------------------
// 15. Compact Viewport Layout & Obstacle-Aware Workflow Fit-to-View (P0)
// ---------------------------------------------------------------------------
test("computeFitViewport avoids expanded minimap and zoom bar across compact and wide canvases", () => {
  // Compact breakpoint helpers match desktop 960x640, 1024x768, 1240x820 expectations
  assert.equal(shouldAutoCollapseInspector(960), true);
  assert.equal(shouldAutoCollapseInspector(1024), true);
  assert.equal(shouldAutoCollapseInspector(1240), false);
  assert.equal(shouldAutoCollapseMinimapForWindow(960, 640), true);
  assert.equal(shouldAutoCollapseMinimapForWindow(1024, 768), false);
  assert.equal(shouldAutoCollapseMinimapForWindow(1240, 820), false);
  assert.equal(shouldAutoCollapseMinimapForCanvas(448, 522), true);
  assert.equal(shouldAutoCollapseMinimapForCanvas(724, 294), true);
  assert.equal(shouldAutoCollapseMinimapForCanvas(728, 702), false);

  // Build an 8-node TB graph matching the default built-in template footprint
  const tbNodes: WorkflowNode[] = [
    createWorkflowNode("file_input", { x: 0, y: 0 }, { id: "tb1" }),
    createWorkflowNode("audio_extract", { x: 0, y: 168 }, { id: "tb2" }),
    createWorkflowNode("audio_trim", { x: 0, y: 336 }, { id: "tb3" }),
    createWorkflowNode("file_input", { x: 260, y: 168 }, { id: "tb4" }),
    createWorkflowNode("audio_trim", { x: 260, y: 336 }, { id: "tb5" }),
    createWorkflowNode("audio_concat", { x: 130, y: 504 }, { id: "tb6" }),
    createWorkflowNode("audio_enhance", { x: 130, y: 672 }, { id: "tb7" }),
    createWorkflowNode("file_output", { x: 130, y: 840 }, { id: "tb8" }),
  ];

  const assertZeroObstacleIntersection = (
    nodes: WorkflowNode[],
    canvasW: number,
    canvasH: number,
    brObs: { width: number; height: number },
    blObs: { width: number; height: number },
  ) => {
    const vp = computeFitViewport(nodes, canvasW, canvasH, {
      bottomRightObstacle: brObs,
      bottomLeftObstacle: blObs,
    });
    const brRect = {
      left: canvasW - brObs.width,
      top: canvasH - brObs.height,
      right: canvasW,
      bottom: canvasH,
    };
    const blRect = {
      left: 0,
      top: canvasH - blObs.height,
      right: blObs.width,
      bottom: canvasH,
    };
    for (const n of nodes) {
      const left = vp.x + n.position.x * vp.zoom;
      const top = vp.y + n.position.y * vp.zoom;
      const right = left + 212 * vp.zoom;
      const bottom = top + 112 * vp.zoom;
      const hitsBr =
        left < brRect.right &&
        right > brRect.left &&
        top < brRect.bottom &&
        bottom > brRect.top;
      const hitsBl =
        left < blRect.right &&
        right > blRect.left &&
        top < blRect.bottom &&
        bottom > blRect.top;
      assert.equal(
        hitsBr,
        false,
        `Node ${n.id} intersects bottom-right obstacle on ${canvasW}x${canvasH}: vp=${JSON.stringify(vp)}`,
      );
      assert.equal(
        hitsBl,
        false,
        `Node ${n.id} intersects bottom-left obstacle on ${canvasW}x${canvasH}: vp=${JSON.stringify(vp)}`,
      );
    }
  };

  const expandedMinimap = { width: 178, height: 142 };
  const collapsedMinimap = { width: 100, height: 48 };
  const zoomBar = { width: 196, height: 52 };

  // 960x640 narrow canvas with BOTH side panels open AND minimap manually expanded
  assertZeroObstacleIntersection(tbNodes, 448, 522, expandedMinimap, zoomBar);
  // 960x640 with inspector collapsed and minimap collapsed (console closed & console open)
  assertZeroObstacleIntersection(tbNodes, 724, 522, collapsedMinimap, zoomBar);
  assertZeroObstacleIntersection(tbNodes, 724, 294, collapsedMinimap, zoomBar);
  // 1024x768 & 1240x820 with expanded minimap
  assertZeroObstacleIntersection(tbNodes, 788, 650, expandedMinimap, zoomBar);
  assertZeroObstacleIntersection(tbNodes, 728, 702, expandedMinimap, zoomBar);

  // Horizontal LR graph where bottom-right node sits near bottom-right corner
  const lrNodes: WorkflowNode[] = [
    createWorkflowNode("file_input", { x: 0, y: 0 }, { id: "lr1" }),
    createWorkflowNode("pdf_compress", { x: 280, y: 0 }, { id: "lr2" }),
    createWorkflowNode("pdf_watermark", { x: 560, y: 0 }, { id: "lr3" }),
    createWorkflowNode("file_output", { x: 840, y: 160 }, { id: "lr4" }),
  ];
  assertZeroObstacleIntersection(lrNodes, 728, 522, expandedMinimap, zoomBar);
});

// ---------------------------------------------------------------------------
// 16. image_crop Node Execution, Custom Bounds Validation & Missing Doc/Audio Fields
// ---------------------------------------------------------------------------
test("image_crop runs centered aspect & custom crops; ocr_extract page_range, pdf_organize rotateAngle & audio_enhance bitrate exist", async () => {
  // Verify heavy-user fields are exposed in nodeRegistry
  assert.ok(NODE_DEF_MAP.pdf_organize.fields.some((f) => f.key === "rotateAngle"));
  assert.ok(NODE_DEF_MAP.audio_enhance.fields.some((f) => f.key === "bitrate"));
  assert.ok(NODE_DEF_MAP.ocr_extract.fields.some((f) => f.key === "pageRanges"));
  assert.ok(NODE_DEF_MAP.image_crop);

  // Starter templates lead BUILTIN_WORKFLOWS cleanly
  assert.equal(BUILTIN_WORKFLOWS[0].starter, true);
  assert.equal(BUILTIN_WORKFLOWS[0].nodes.length, 3);

  // Compatible next nodes prioritize file_output and matching media type
  const pdfNext = getCompatibleNextNodes("pdf").map((d) => d.kind);
  assert.equal(pdfNext[0], "file_output");
  assert.ok(pdfNext.includes("pdf_compress"));
  assert.ok(!pdfNext.includes("video_trim"));

  // Custom crop out-of-bounds validation catches x + width > 100
  const imgFile: UploadedFile = {
    file_id: "img_800x420",
    name: "banner.png",
    meta: { size_bytes: 2048, ext: ".png", width: 800, height: 420 },
  };
  const nIn = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "ic_in",
    params: { mediaType: "image", uploadedFiles: [imgFile] },
  });
  const nCropBad = createWorkflowNode("image_crop", { x: 0, y: 120 }, {
    id: "ic_bad",
    params: { aspectPreset: "custom", x: "50", y: "10", width: "60", height: "50" },
  });
  const badIssues = validateWorkflow(
    [nIn, nCropBad],
    [{ id: "e1", source: "ic_in", target: "ic_bad" }],
  );
  assert.ok(badIssues.some((i) => i.nodeId === "ic_bad" && i.severity === "error"));

  // Centered 1:1 crop on 800x420 image computes exact pixel box (190, 0, 420, 420, normalized=false)
  const nCropSquare = createWorkflowNode("image_crop", { x: 0, y: 120 }, {
    id: "ic_sq",
    params: { aspectPreset: "1:1", quality: "90" },
  });
  const cropCalls: Array<Record<string, unknown>> = [];
  const api: WorkflowRunnerApi = {
    ...DEFAULT_WORKFLOW_API,
    cropImages: async (payload) => {
      cropCalls.push(payload as unknown as Record<string, unknown>);
      return [makeTask("t_crop_1", "done", { output_path: "/tmp/banner_cropped.png", output_name: "banner_cropped.png" })];
    },
    subscribeTaskEvents: (_tid, cb) => {
      cb(makeTask("t_crop_1", "done", { output_path: "/tmp/banner_cropped.png", output_name: "banner_cropped.png" }));
      return () => {};
    },
    registerLocalPaths: async () => [makeFile("out_crop1", "banner_cropped.png", ".png")],
  };
  const res = await runWorkflowPipeline(
    [nIn, nCropSquare],
    [{ id: "e_sq", source: "ic_in", target: "ic_sq" }],
    { onNodeUpdate: () => {}, onLog: () => {}, onArtifact: () => {} },
    new RunExecutionContext(31, api),
    undefined,
    undefined,
    undefined,
    { api },
  );
  assert.equal(res.status, "success");
  assert.equal(cropCalls.length, 1);
  assert.equal(cropCalls[0].x, 190);
  assert.equal(cropCalls[0].y, 0);
  assert.equal(cropCalls[0].width, 420);
  assert.equal(cropCalls[0].height, 420);
  assert.equal(cropCalls[0].normalized, false);

  // ocr_extract forwards page_range cleanly
  let ocrPayloadSeen: Record<string, unknown> | null = null;
  const pdfFile = makeFile("pdf_p1", "contract.pdf", ".pdf");
  const nPdfIn = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "o_in",
    params: { mediaType: "pdf", uploadedFiles: [pdfFile] },
  });
  const nOcr = createWorkflowNode("ocr_extract", { x: 0, y: 120 }, {
    id: "o_ocr",
    params: { outputFormat: "searchable_pdf", pdfMode: "auto", pageRanges: "1-3, 5" },
  });
  const ocrApi: WorkflowRunnerApi = {
    ...DEFAULT_WORKFLOW_API,
    ocrExtract: async (payload) => {
      ocrPayloadSeen = payload as unknown as Record<string, unknown>;
      return [makeTask("t_ocr_p", "done", { output_path: "/tmp/ocr.pdf", output_name: "ocr.pdf" })];
    },
    subscribeTaskEvents: (_tid, cb) => {
      cb(makeTask("t_ocr_p", "done", { output_path: "/tmp/ocr.pdf", output_name: "ocr.pdf" }));
      return () => {};
    },
    registerLocalPaths: async () => [makeFile("out_ocr1", "ocr.pdf", ".pdf")],
  };
  const ocrRes = await runWorkflowPipeline(
    [nPdfIn, nOcr],
    [{ id: "e_ocr", source: "o_in", target: "o_ocr" }],
    { onNodeUpdate: () => {}, onLog: () => {}, onArtifact: () => {} },
    new RunExecutionContext(32, ocrApi),
    undefined,
    undefined,
    undefined,
    { api: ocrApi },
  );
  assert.equal(ocrRes.status, "success");
  assert.equal(ocrPayloadSeen?.page_range, "1-3, 5");
});

// ---------------------------------------------------------------------------
// 17. Upstream Media Duration Validation on Trim Nodes
// ---------------------------------------------------------------------------
test("validateWorkflow checks audio_trim / video_trim against real upstream duration", () => {
  const shortClip: UploadedFile = {
    file_id: "vid_5s",
    name: "short_clip.mp4",
    meta: {
      size_bytes: 50000,
      ext: ".mp4",
      media: { duration: 5.0, width: 1280, height: 720, fps: 30 },
    },
  };
  const nIn = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "v_in",
    params: { mediaType: "video", uploadedFiles: [shortClip] },
  });

  // 1. Start exceeds 5s duration -> blocking error
  const nStartOver = createWorkflowNode("video_trim", { x: 0, y: 120 }, {
    id: "v_trim_err",
    params: { startTime: "00:00:08", endTime: "00:00:12" },
  });
  const errIssues = validateWorkflow(
    [nIn, nStartOver],
    [{ id: "ev1", source: "v_in", target: "v_trim_err" }],
  );
  assert.ok(
    errIssues.some(
      (i) => i.code === "TRIM_EXCEEDS_DURATION" && i.severity === "error",
    ),
  );

  // 2. End exceeds 5s duration while start is valid -> non-blocking warning
  const nEndOver = createWorkflowNode("video_trim", { x: 0, y: 120 }, {
    id: "v_trim_warn",
    params: { startTime: "00:00:00", endTime: "00:00:10" },
  });
  const warnIssues = validateWorkflow(
    [nIn, nEndOver],
    [{ id: "ev2", source: "v_in", target: "v_trim_warn" }],
  );
  assert.ok(
    warnIssues.some(
      (i) => i.code === "TRIM_END_EXCEEDS_DURATION" && i.severity === "warning",
    ),
  );

  // 3. Valid range within 5s -> no duration issues
  const nGood = createWorkflowNode("video_trim", { x: 0, y: 120 }, {
    id: "v_trim_ok",
    params: { startTime: "00:00:01", endTime: "00:00:04" },
  });
  const okIssues = validateWorkflow(
    [nIn, nGood],
    [{ id: "ev3", source: "v_in", target: "v_trim_ok" }],
  );
  assert.equal(
    okIssues.some((i) => i.code === "TRIM_EXCEEDS_DURATION" || i.code === "TRIM_END_EXCEEDS_DURATION"),
    false,
  );
});

// ---------------------------------------------------------------------------
// 18. Shareable Workflow JSON Export / Import (Secret & Local-Path Scrubbing + Stage Groups)
// ---------------------------------------------------------------------------
test("exportWorkflowToJson & importWorkflowFromJson scrub secrets/local files, preserve stage groups, and avoid ID collisions", () => {
  const nIn = createWorkflowNode("file_input", { x: 0, y: 0 }, {
    id: "n_in",
    params: {
      mediaType: "pdf",
      uploadedFiles: [makeFile("local_f1", "secret_doc.pdf", ".pdf", "C:/Users/me/Desktop/secret_doc.pdf")],
      sampleFiles: "secret_doc.pdf",
    },
  });
  const nSec = createWorkflowNode("pdf_security", { x: 0, y: 150 }, {
    id: "n_sec",
    params: { mode: "encrypt", password: "my-private-password", ownerPassword: "owner-pwd" },
  });
  const wf: SavedWorkflow = {
    id: "wf_share_src",
    name: "团队加密交付模板",
    description: "分享给同事使用",
    layoutDirection: "TB",
    updatedAt: 1700000000000,
    nodes: [nIn, nSec],
    edges: [{ id: "e_share", source: "n_in", target: "n_sec" }],
    groups: [
      { id: "grp_1", title: "输入与加密", color: "sage", nodeIds: ["n_in", "n_sec"] },
    ],
  };

  const exported = exportWorkflowToJson(wf);
  assert.ok(!exported.includes("my-private-password"), "Exported JSON must strip password");
  assert.ok(!exported.includes("owner-pwd"), "Exported JSON must strip ownerPassword");
  assert.ok(!exported.includes("C:/Users/me/Desktop"), "Exported JSON must strip local file path");
  assert.ok(!exported.includes("local_f1"), "Exported JSON must strip session file_id");
  assert.ok(exported.includes("输入与加密"), "Exported JSON must preserve stage groups");

  const imported = importWorkflowFromJson(exported, ["wf_share_src"]);
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.notEqual(imported.workflow.id, "wf_share_src");
    assert.equal(imported.workflow.name, "团队加密交付模板");
    assert.equal(imported.workflow.nodes.length, 2);
    assert.equal(imported.workflow.groups?.length, 1);
    assert.equal(imported.workflow.groups?.[0].title, "输入与加密");
    assert.equal(imported.workflow.nodes[0].data.params.uploadedFiles, undefined);
  }

  const badImport = importWorkflowFromJson("{not-json");
  assert.equal(badImport.ok, false);
});
