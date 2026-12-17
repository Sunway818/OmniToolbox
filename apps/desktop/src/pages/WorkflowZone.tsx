import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addEdge,
  Background,
  BackgroundVariant,
  type Connection,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  reconnectEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Viewport,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  AlertCircle,
  AlignCenterVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowDown,
  ArrowRight,
  AudioLines,
  Check,
  CheckCircle2,
  ChevronDown,
  CopyPlus,
  FileDown,
  FileText,
  FileUp,
  FolderKanban,
  Image as ImageIcon,
  LayoutGrid,
  Map as MapIcon,
  Maximize2,
  Minus,
  Moon,
  PanelLeft,
  PanelRight,
  Play,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Square,
  Sun,
  Terminal,
  Trash2,
  Undo2,
  Upload,
  Workflow,
  X,
} from "lucide-react";
import { type UploadedFile, uploadFiles } from "../api/client";
import { QuickLookModal } from "../components/preview/QuickLookModal";
import { SegmentedControl, type SegmentOption } from "../components/ui/SegmentedControl";
import { type StudioDomain, useAppStore } from "../stores/useAppStore";
import {
  extractFilesFromDataTransfer,
  normalizeDroppedFile,
} from "../utils/fileDropHelpers";
import { AtelierNode } from "../workflow/AtelierNode";
import {
  type ConsoleTab,
  ExecutionConsole,
  type WorkflowRunSummary,
} from "../workflow/ExecutionConsole";
import {
  alignSelectedNodes,
  computeAutoLayout,
  type NodeAlignAction,
} from "../workflow/layoutEngine";
import {
  type ConnectingSourceInfo,
  NodeActionsContext,
} from "../workflow/NodeActionsContext";
import {
  BUILTIN_WORKFLOWS,
  CATEGORY_STYLES,
  createWorkflowNode,
  getEffectiveOutputType,
  isPortCompatible,
  MEDIA_LABELS,
  NODE_DEF_MAP,
} from "../workflow/nodeRegistry";
import { QuickAppendMenu } from "../workflow/QuickAppendMenu";
import {
  STAGE_GROUP_COLOR_ORDER,
  StageGroupsOverlay,
} from "../workflow/StageGroupsOverlay";
import type {
  ExecutionLogEntry,
  LayoutDirection,
  NodeDefinition,
  NodeExecutionRuntime,
  PortMediaType,
  SavedWorkflow,
  WorkflowEdge,
  WorkflowNode,
  WorkflowOutputArtifact,
  WorkflowStageGroup,
} from "../workflow/types";
import {
  computeNodeStatusMap,
  getUploadedFilesFromNode,
  groupIssuesByNode,
  validateWorkflow,
} from "../workflow/validation";
import { TrimTimelineModal } from "../workflow/TrimTimelineModal";
import { getAncestorNodeIds } from "../workflow/upstreamMedia";
import {
  computeFitViewport,
  shouldAutoCollapseInspector,
  shouldAutoCollapseMinimapForCanvas,
  shouldAutoCollapseMinimapForWindow,
} from "../workflow/viewportFit";
import {
  analyzeWorkflowGraph,
  getDescendantNodeIds,
  getOrderedIncomingEdges,
} from "../workflow/workflowGraph";
import { WorkflowInspector } from "../workflow/WorkflowInspector";
import { WorkflowPalette } from "../workflow/WorkflowPalette";
import {
  executeSingleNode,
  reconcileWorkflowFiles,
  RunExecutionContext,
  runWorkflowPipeline,
} from "../workflow/workflowRunner";
import {
  exportWorkflowToJson,
  importWorkflowFromJson,
  loadAndMigrateWorkflows,
  saveWorkflowsToStorage,
} from "../workflow/workflowStorage";

function inferMediaTypeFromFiles(files: File[]): PortMediaType {
  const first = files[0]?.name.toLowerCase() || "";
  const ext = first.includes(".") ? `.${first.split(".").pop()}` : "";
  if ([".mp4", ".mkv", ".mov", ".avi", ".webm", ".flv"].includes(ext)) return "video";
  if ([".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg"].includes(ext)) return "audio";
  if (ext === ".pdf") return "pdf";
  if ([".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx"].includes(ext)) return "office";
  if ([".png", ".jpg", ".jpeg", ".jfif", ".webp", ".bmp", ".gif", ".ico"].includes(ext)) {
    return "image";
  }
  return "any";
}

const NODE_TYPES = {
  atelier: AtelierNode,
};

interface HistorySnapshot {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  groups: WorkflowStageGroup[];
  layoutDirection: LayoutDirection;
}

interface StatusBanner {
  tone: "info" | "success" | "warning" | "error";
  text: string;
}

function cloneSnapshot(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  layoutDirection: LayoutDirection,
  groups: WorkflowStageGroup[] = [],
): HistorySnapshot {
  return {
    nodes: nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      data: {
        ...n.data,
        params: { ...(n.data.params || {}) },
      },
    })),
    edges: edges.map((e) => ({ ...e, animated: false })),
    groups: groups.map((g) => ({ ...g, nodeIds: [...g.nodeIds] })),
    layoutDirection,
  };
}

function loadSavedWorkflows(): SavedWorkflow[] {
  return loadAndMigrateWorkflows(localStorage);
}

function wouldCreateCycle(
  edges: WorkflowEdge[],
  source: string,
  target: string,
): boolean {
  if (source === target) return true;
  const visited = new Set<string>();
  const stack = [target];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr === source) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const e of edges) {
      if (e.source === curr) stack.push(e.target);
    }
  }
  return false;
}

function makeNeutralEdge(edge: WorkflowEdge, active = false): WorkflowEdge {
  return {
    ...edge,
    type: "default",
    animated: active,
    markerEnd: {
      type: MarkerType.ArrowClosed,
      width: 13,
      height: 13,
      color: active ? "var(--mac-blue)" : "var(--mac-wire)",
    },
    style: {
      stroke: active ? "var(--mac-blue)" : "var(--mac-wire)",
      strokeWidth: active ? 1.8 : 1.4,
    },
  };
}

const NAV_TABS: {
  id: StudioDomain;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
}[] = [
  {
    id: "docs",
    label: "文档工作室",
    shortLabel: "文档",
    icon: <FileText size={13} strokeWidth={1.65} />,
  },
  {
    id: "image",
    label: "图片工作室",
    shortLabel: "图片",
    icon: <ImageIcon size={13} strokeWidth={1.65} />,
  },
  {
    id: "audio",
    label: "音视频工作室",
    shortLabel: "音视频",
    icon: <AudioLines size={13} strokeWidth={1.65} />,
  },
  {
    id: "workflow",
    label: "工作流工作室",
    shortLabel: "工作流",
    icon: <Workflow size={13} strokeWidth={1.65} />,
  },
];

const WorkflowCanvasInner: React.FC = () => {
  const rf = useReactFlow<WorkflowNode, WorkflowEdge>();
  const canvasWrapRef = useRef<HTMLDivElement>(null);

  const {
    domain,
    setDomain,
    setActiveZone,
    setSpotlightOpen,
    darkMode,
    toggleDarkMode,
    health,
    healthStatusKind,
    pendingAction,
    consumePendingAction,
  } = useAppStore();

  const initialList = useMemo(() => loadSavedWorkflows(), []);
  const initialDraft = useMemo(() => useAppStore.getState().workflowSessionDraft, []);
  const initialWf =
    (initialDraft &&
      initialList.find((w) => w.id === initialDraft.activeWorkflowId)) ||
    initialList[0];

  const [savedList, setSavedList] = useState<SavedWorkflow[]>(initialList);
  const [activeWorkflowId, setActiveWorkflowId] = useState<string>(
    initialDraft?.activeWorkflowId || initialWf.id,
  );
  const [workflowName, setWorkflowName] = useState<string>(
    initialDraft?.workflowName || initialWf.name,
  );
  const [workflowDesc, setWorkflowDesc] = useState<string>(
    initialWf.description || "",
  );
  const [layoutDirection, setLayoutDirection] = useState<LayoutDirection>(
    initialDraft?.layoutDirection || initialWf.layoutDirection || "TB",
  );
  const [dirty, setDirty] = useState(Boolean(initialDraft?.dirty));

  const initialDefaultSelectId = useMemo(
    () =>
      initialWf.nodes.find((n) => n.data.kind === "file_input")?.id ||
      initialWf.nodes[0]?.id ||
      null,
    [initialWf],
  );

  const [nodes, setNodes, onNodesChange] = useNodesState<WorkflowNode>(
    initialDraft && Array.isArray(initialDraft.nodes) && initialDraft.nodes.length > 0
      ? (initialDraft.nodes as WorkflowNode[])
      : initialWf.nodes.map((n) =>
          n.id === initialDefaultSelectId ? { ...n, selected: true } : n,
        ),
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState<WorkflowEdge>(
    initialDraft && Array.isArray(initialDraft.edges)
      ? (initialDraft.edges as WorkflowEdge[]).map((e) => makeNeutralEdge(e))
      : initialWf.edges.map((e) => makeNeutralEdge(e)),
  );
  const [groups, setGroups] = useState<WorkflowStageGroup[]>(
    initialDraft && Array.isArray(initialDraft.groups)
      ? (initialDraft.groups as WorkflowStageGroup[])
      : initialWf.groups || [],
  );

  const [leftOpen, setLeftOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 960,
  );
  const [rightOpen, setRightOpen] = useState(
    () =>
      typeof window === "undefined" ||
      !shouldAutoCollapseInspector(window.innerWidth),
  );
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>("logs");
  const [wfDropdownOpen, setWfDropdownOpen] = useState(false);
  const [quickAppendTarget, setQuickAppendTarget] = useState<{
    sourceNodeId: string;
    x: number;
    y: number;
  } | null>(null);
  const [canvasFileDragActive, setCanvasFileDragActive] = useState(false);
  const jsonImportInputRef = useRef<HTMLInputElement>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    initialDraft ? initialDraft.selectedNodeId : initialDefaultSelectId,
  );
  const [zoomPct, setZoomPct] = useState(100);
  const [banner, setBanner] = useState<StatusBanner | null>(null);
  const [quickLookFile, setQuickLookFile] = useState<UploadedFile | null>(null);
  const [trimModalTarget, setTrimModalTarget] = useState<{
    nodeId: string;
    file: UploadedFile;
    sourceHint?: string;
  } | null>(null);
  const [draggingTool, setDraggingTool] = useState<NodeDefinition | null>(null);
  const [dragCursorPos, setDragCursorPos] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [connectingFrom, setConnectingFrom] =
    useState<ConnectingSourceInfo | null>(null);
  const [minimapOpen, setMinimapOpen] = useState(
    () =>
      typeof window === "undefined" ||
      !shouldAutoCollapseMinimapForWindow(window.innerWidth, window.innerHeight),
  );
  const [minimapPeek, setMinimapPeek] = useState(false);
  const minimapOpenRef = useRef(minimapOpen);
  minimapOpenRef.current = minimapOpen;

  // Real execution runtime states (never fabricated)
  const [runtimeMap, setRuntimeMap] = useState<
    Record<string, NodeExecutionRuntime>
  >({});
  const [runSummary, setRunSummary] = useState<WorkflowRunSummary>({
    status: "idle",
    completed: 0,
    failed: 0,
    skipped: 0,
  });
  const [logs, setLogs] = useState<ExecutionLogEntry[]>([]);
  const [artifacts, setArtifacts] = useState<WorkflowOutputArtifact[]>([]);
  const [showValidationOnNodes, setShowValidationOnNodes] = useState(false);

  const activeRunRef = useRef<{
    runId: number;
    workflowId: string;
    ctx: RunExecutionContext;
  } | null>(null);
  const runSeqRef = useRef(0);
  const mountedRef = useRef(true);

  const [past, setPast] = useState<HistorySnapshot[]>([]);
  const [future, setFuture] = useState<HistorySnapshot[]>([]);

  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const groupsRef = useRef(groups);
  const dirRef = useRef(layoutDirection);
  const runtimeRef = useRef(runtimeMap);
  const savedListRef = useRef(savedList);
  const activeWorkflowIdRef = useRef(activeWorkflowId);
  const workflowNameRef = useRef(workflowName);
  const dirtyRef = useRef(dirty);
  const selectedNodeIdRef = useRef(selectedNodeId);
  const pastRef = useRef(past);
  const futureRef = useRef(future);
  const lastTextHistoryRef = useRef<{ key: string; ts: number }>({
    key: "",
    ts: 0,
  });

  nodesRef.current = nodes;
  edgesRef.current = edges;
  groupsRef.current = groups;
  dirRef.current = layoutDirection;
  runtimeRef.current = runtimeMap;
  savedListRef.current = savedList;
  activeWorkflowIdRef.current = activeWorkflowId;
  workflowNameRef.current = workflowName;
  dirtyRef.current = dirty;
  selectedNodeIdRef.current = selectedNodeId;
  pastRef.current = past;
  futureRef.current = future;

  // Cancel any active run, guard late callbacks, and keep in-memory canvas draft when leaving Workflow Studio
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const running = activeRunRef.current;
      activeRunRef.current = null;
      running?.ctx.abort();
      useAppStore.getState().setWorkflowSessionDraft({
        activeWorkflowId: activeWorkflowIdRef.current,
        workflowName: workflowNameRef.current,
        layoutDirection: dirRef.current,
        dirty: dirtyRef.current,
        selectedNodeId: selectedNodeIdRef.current,
        nodes: nodesRef.current,
        edges: edgesRef.current.map((e) => ({ ...e, animated: false })),
        groups: groupsRef.current,
      });
    };
  }, []);

  // Auto-dismiss quiet info/success banners so they never linger over the canvas
  useEffect(() => {
    if (!banner) return;
    if (banner.tone === "error" || banner.tone === "warning") return;
    const timer = window.setTimeout(() => setBanner(null), 4500);
    return () => window.clearTimeout(timer);
  }, [banner]);

  // Live pre-execution validation (non-destructive, includes real upstream duration check) & unified 8-state status model
  const validationIssues = useMemo(
    () => validateWorkflow(nodes, edges, { runtimeMap }),
    [nodes, edges, runtimeMap],
  );
  const validationByNode = useMemo(
    () => (showValidationOnNodes ? groupIssuesByNode(validationIssues) : {}),
    [showValidationOnNodes, validationIssues],
  );
  const statusMap = useMemo(
    () => computeNodeStatusMap(nodes, edges, runtimeMap, validationIssues),
    [edges, nodes, runtimeMap, validationIssues],
  );

  const selectedCount = useMemo(
    () => nodes.filter((n) => n.selected).length,
    [nodes],
  );

  // P0: Deterministic Bounding-Box Auto-Fit inside actual central canvas bounds (obstacle-aware)
  const fitGraphToCanvas = useCallback(
    (
      duration = 200,
      overrideNodes?: WorkflowNode[],
      opts?: { minZoom?: number },
    ) => {
      const targetNodes = overrideNodes ?? nodesRef.current;
      const el = canvasWrapRef.current;
      if (!el || targetNodes.length === 0) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 60 || rect.height < 60) return;
      const vp = computeFitViewport(targetNodes, rect.width, rect.height, {
        minZoom: opts?.minZoom,
        bottomLeftObstacle: { width: 196, height: 52 },
        bottomRightObstacle: minimapOpenRef.current
          ? { width: 178, height: 142 }
          : { width: 100, height: 48 },
      });
      rf.setViewport(vp, { duration });
      setZoomPct(Math.round(vp.zoom * 100));
    },
    [rf],
  );

  // Responsive auto-collapse when shrinking window dynamically (e.g. 1240×820 -> 960×640 -> 640×800)
  useEffect(() => {
    let wasCompactPalette = window.innerWidth < 960;
    let wasCompactInspector = shouldAutoCollapseInspector(window.innerWidth);
    let wasCompactMinimapWin = shouldAutoCollapseMinimapForWindow(
      window.innerWidth,
      window.innerHeight,
    );
    const onResize = () => {
      const compactPalette = window.innerWidth < 960;
      if (compactPalette && !wasCompactPalette) {
        setLeftOpen(false);
      }
      wasCompactPalette = compactPalette;

      const compactInspector = shouldAutoCollapseInspector(window.innerWidth);
      if (compactInspector && !wasCompactInspector) {
        setRightOpen(false);
      }
      wasCompactInspector = compactInspector;

      const compactMinimapWin = shouldAutoCollapseMinimapForWindow(
        window.innerWidth,
        window.innerHeight,
      );
      if (compactMinimapWin && !wasCompactMinimapWin) {
        setMinimapOpen(false);
        setMinimapPeek(false);
      }
      wasCompactMinimapWin = compactMinimapWin;
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Mutual exclusion ONLY on compact viewports (< 1120px) so wide screens enjoy dual-panel coexistence
  useEffect(() => {
    if (leftOpen && rightOpen && window.innerWidth < 1120) {
      setRightOpen(false);
    }
  }, [leftOpen]);

  useEffect(() => {
    if (rightOpen && leftOpen && window.innerWidth < 1120) {
      setLeftOpen(false);
    }
  }, [rightOpen]);

  // Auto-fit on initial mount & workflow switch (after nodes measure)
  useEffect(() => {
    const t1 = window.setTimeout(() => fitGraphToCanvas(0), 50);
    const t2 = window.setTimeout(() => fitGraphToCanvas(160), 180);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [activeWorkflowId, fitGraphToCanvas]);

  // Refit gently when side panels toggle (never crush zoom into unreadable tiny text when console opens)
  const panelMountedRef = useRef(false);
  useEffect(() => {
    if (!panelMountedRef.current) {
      panelMountedRef.current = true;
      return;
    }
    const t = window.setTimeout(
      () => fitGraphToCanvas(220, undefined, { minZoom: consoleOpen ? 0.65 : 0.45 }),
      230,
    );
    return () => window.clearTimeout(t);
  }, [leftOpen, rightOpen, consoleOpen, fitGraphToCanvas]);

  // Refit promptly if user toggles minimap expanded/collapsed so nodes stay clear of minimap
  const minimapMountedRef = useRef(false);
  useEffect(() => {
    if (!minimapMountedRef.current) {
      minimapMountedRef.current = true;
      return;
    }
    const t = window.setTimeout(() => fitGraphToCanvas(180), 40);
    return () => window.clearTimeout(t);
  }, [minimapOpen, fitGraphToCanvas]);

  // Auto-fit & compact-canvas minimap collapse on canvas container resize (debounced, ignores < 8px noise)
  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastW = Math.round(el.getBoundingClientRect().width);
    let lastH = Math.round(el.getBoundingClientRect().height);
    let wasCompactCanvas = shouldAutoCollapseMinimapForCanvas(lastW, lastH);
    let timer: number | null = null;

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
      const compactCanvas = shouldAutoCollapseMinimapForCanvas(w, h);
      if (compactCanvas && !wasCompactCanvas) {
        setMinimapOpen(false);
        setMinimapPeek(false);
      }
      wasCompactCanvas = compactCanvas;

      if (Math.abs(w - lastW) < 8 && Math.abs(h - lastH) < 8) return;
      lastW = w;
      lastH = h;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => fitGraphToCanvas(180), 150);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [fitGraphToCanvas]);

  const appendLog = useCallback(
    (entry: Omit<ExecutionLogEntry, "id" | "timestamp">) => {
      setLogs((prev) => [
        ...prev.slice(-299),
        {
          ...entry,
          id: `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: Date.now(),
        },
      ]);
    },
    [],
  );

  const showBanner = useCallback(
    (tone: StatusBanner["tone"], text: string) => {
      setBanner({ tone, text });
    },
    [],
  );

  const invalidateNodesAndDescendants = useCallback(
    (seedIds: Iterable<string>, edgesOverride?: WorkflowEdge[]) => {
      const seeds = Array.from(seedIds).filter(Boolean);
      if (seeds.length === 0) return;
      const edgeList = edgesOverride ?? edgesRef.current;
      const desc = getDescendantNodeIds(seeds, edgeList);
      const affected = new Set<string>([...seeds, ...desc]);
      setRuntimeMap((prev) => {
        let changed = false;
        const next: Record<string, NodeExecutionRuntime> = {};
        for (const [nid, rt] of Object.entries(prev)) {
          if (affected.has(nid)) {
            changed = true;
          } else {
            next[nid] = rt;
          }
        }
        return changed ? next : prev;
      });
      setArtifacts((prev) => {
        const next = prev.filter((a) => !affected.has(a.nodeId));
        return next.length === prev.length ? prev : next;
      });
    },
    [],
  );

  const pushHistory = useCallback(() => {
    const snap = cloneSnapshot(
      nodesRef.current,
      edgesRef.current,
      dirRef.current,
      groupsRef.current,
    );
    const nextPast = [...pastRef.current.slice(-39), snap];
    pastRef.current = nextPast;
    futureRef.current = [];
    setPast(nextPast);
    setFuture([]);
    setDirty(true);
  }, []);

  /** Debounced undo checkpoint for continuous typing (coalesces rapid keystrokes into 1 undo step). */
  const pushTextHistoryDebounced = useCallback(
    (burstKey: string) => {
      const now = Date.now();
      const prev = lastTextHistoryRef.current;
      if (prev.key !== burstKey || now - prev.ts > 700) {
        pushHistory();
      } else {
        setDirty(true);
      }
      lastTextHistoryRef.current = { key: burstKey, ts: now };
    },
    [pushHistory],
  );

  const handleUndo = useCallback(() => {
    const curPast = pastRef.current;
    if (curPast.length === 0) return;
    const last = curPast[curPast.length - 1];
    const nextPast = curPast.slice(0, -1);
    const nextFuture = [
      ...futureRef.current.slice(-39),
      cloneSnapshot(
        nodesRef.current,
        edgesRef.current,
        dirRef.current,
        groupsRef.current,
      ),
    ];
    pastRef.current = nextPast;
    futureRef.current = nextFuture;
    lastTextHistoryRef.current = { key: "", ts: 0 };

    setPast(nextPast);
    setFuture(nextFuture);
    setLayoutDirection(last.layoutDirection);
    setNodes(last.nodes);
    setEdges(last.edges.map((e) => makeNeutralEdge(e)));
    setGroups(last.groups || []);
    // Graph/parameter rollback invalidates prior execution outputs to prevent stale artifact reuse
    setRuntimeMap({});
    setArtifacts([]);
    if (!activeRunRef.current) {
      setRunSummary({ status: "idle", completed: 0, failed: 0, skipped: 0 });
    }
    setDirty(true);
    showBanner("info", "已撤销上一步操作");
  }, [setEdges, setNodes, showBanner]);

  const handleRedo = useCallback(() => {
    const curFuture = futureRef.current;
    if (curFuture.length === 0) return;
    const next = curFuture[curFuture.length - 1];
    const nextFuture = curFuture.slice(0, -1);
    const nextPast = [
      ...pastRef.current.slice(-39),
      cloneSnapshot(
        nodesRef.current,
        edgesRef.current,
        dirRef.current,
        groupsRef.current,
      ),
    ];
    pastRef.current = nextPast;
    futureRef.current = nextFuture;
    lastTextHistoryRef.current = { key: "", ts: 0 };

    setFuture(nextFuture);
    setPast(nextPast);
    setLayoutDirection(next.layoutDirection);
    setNodes(next.nodes);
    setEdges(next.edges.map((e) => makeNeutralEdge(e)));
    setGroups(next.groups || []);
    setRuntimeMap({});
    setArtifacts([]);
    if (!activeRunRef.current) {
      setRunSummary({ status: "idle", completed: 0, failed: 0, skipped: 0 });
    }
    setDirty(true);
    showBanner("info", "已重做操作");
  }, [setEdges, setNodes, showBanner]);

  // Automatic Layout & Layout Direction Switching
  const handleAutoLayout = useCallback(
    (overrideDir?: LayoutDirection) => {
      const targetDir = overrideDir || dirRef.current;
      pushHistory();
      setLayoutDirection(targetDir);
      const laidOut = computeAutoLayout(
        nodesRef.current,
        edgesRef.current,
        targetDir,
      );
      setNodes(laidOut);
      setEdges((curr) => curr.map((e) => makeNeutralEdge(e)));
      window.setTimeout(() => fitGraphToCanvas(220, laidOut), 50);
      showBanner(
        "info",
        targetDir === "TB"
          ? "已按竖向流程自动整理布局"
          : "已按横向流程自动整理布局",
      );
    },
    [fitGraphToCanvas, pushHistory, setEdges, setNodes, showBanner],
  );

  const handleAlignNodes = useCallback(
    (action: NodeAlignAction) => {
      pushHistory();
      setNodes((curr) => alignSelectedNodes(curr, action));
    },
    [pushHistory, setNodes],
  );

  const handleDuplicate = useCallback(
    (targetId?: string) => {
      const toCopy = targetId
        ? nodesRef.current.filter((n) => n.id === targetId)
        : nodesRef.current.filter((n) => n.selected || n.id === selectedNodeId);
      if (toCopy.length === 0) return;
      pushHistory();
      const clones = toCopy.map((n) =>
        createWorkflowNode(
          n.data.kind,
          { x: n.position.x + 32, y: n.position.y + 32 },
          {
            label: `${n.data.label} 副本`,
            params: { ...(n.data.params || {}) },
            disabled: n.data.disabled,
            notes: n.data.notes,
          },
        ),
      );
      setNodes((curr) => [
        ...curr.map((n) => ({ ...n, selected: false })),
        ...clones.map((c) => ({ ...c, selected: true })),
      ]);
      setSelectedNodeId(clones[0].id);
      setRightOpen(true);
      showBanner("info", `已复制 ${clones.length} 个节点`);
    },
    [pushHistory, selectedNodeId, setNodes, showBanner],
  );

  const handleToggleDisable = useCallback(
    (nodeId: string) => {
      pushHistory();
      invalidateNodesAndDescendants([nodeId]);
      setNodes((curr) =>
        curr.map((n) =>
          n.id === nodeId
            ? { ...n, data: { ...n.data, disabled: !n.data.disabled } }
            : n,
        ),
      );
    },
    [invalidateNodesAndDescendants, pushHistory, setNodes],
  );

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      pushHistory();
      invalidateNodesAndDescendants([nodeId], edgesRef.current);
      setNodes((curr) => curr.filter((n) => n.id !== nodeId));
      setEdges((curr) =>
        curr.filter((e) => e.source !== nodeId && e.target !== nodeId),
      );
      setGroups((curr) =>
        curr
          .map((g) => ({
            ...g,
            nodeIds: g.nodeIds.filter((id) => id !== nodeId),
          }))
          .filter((g) => g.nodeIds.length > 0),
      );
      if (selectedNodeId === nodeId) setSelectedNodeId(null);
    },
    [invalidateNodesAndDescendants, pushHistory, selectedNodeId, setEdges, setNodes],
  );

  // Visual Stage Group Actions (non-invasive, compatible with auto-layout & DAG runner)
  const handleCreateGroupFromSelection = useCallback(() => {
    const selectedIds = nodesRef.current
      .filter((n) => n.selected)
      .map((n) => n.id);
    if (selectedIds.length < 2) {
      showBanner("info", "请先按住 Shift 框选至少 2 个节点再编为阶段分组");
      return;
    }
    pushHistory();
    const selSet = new Set(selectedIds);
    const nextColor =
      STAGE_GROUP_COLOR_ORDER[
        groupsRef.current.length % STAGE_GROUP_COLOR_ORDER.length
      ];
    const newGroup: WorkflowStageGroup = {
      id: `grp_${Date.now().toString(36)}`,
      title: `阶段 ${groupsRef.current.length + 1}`,
      color: nextColor,
      nodeIds: selectedIds,
    };
    setGroups((curr) => [
      ...curr
        .map((g) => ({
          ...g,
          nodeIds: g.nodeIds.filter((id) => !selSet.has(id)),
        }))
        .filter((g) => g.nodeIds.length > 0),
      newGroup,
    ]);
    showBanner("success", `已将 ${selectedIds.length} 个节点编入「${newGroup.title}」（双击分组名可重命名）`);
  }, [pushHistory, showBanner]);

  const handleSelectGroupNodes = useCallback(
    (nodeIds: string[]) => {
      const idSet = new Set(nodeIds);
      setNodes((curr) =>
        curr.map((n) => ({ ...n, selected: idSet.has(n.id) })),
      );
      setSelectedNodeId(nodeIds[0] || null);
    },
    [setNodes],
  );

  const handleRenameGroup = useCallback(
    (groupId: string, title: string) => {
      pushHistory();
      setGroups((curr) =>
        curr.map((g) => (g.id === groupId ? { ...g, title } : g)),
      );
    },
    [pushHistory],
  );

  const handleCycleGroupColor = useCallback(
    (groupId: string) => {
      pushHistory();
      setGroups((curr) =>
        curr.map((g) => {
          if (g.id !== groupId) return g;
          const idx = STAGE_GROUP_COLOR_ORDER.indexOf(g.color);
          const next =
            STAGE_GROUP_COLOR_ORDER[(idx + 1) % STAGE_GROUP_COLOR_ORDER.length];
          return { ...g, color: next };
        }),
      );
    },
    [pushHistory],
  );

  const handleRemoveGroup = useCallback(
    (groupId: string) => {
      pushHistory();
      setGroups((curr) => curr.filter((g) => g.id !== groupId));
      showBanner("info", "已解散阶段分组（所有节点保持不变）");
    },
    [pushHistory, showBanner],
  );

  // Global Keyboard Shortcuts
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName.toLowerCase();
      return (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        el.isContentEditable
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;

      if (e.key === "[" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setLeftOpen((v) => !v);
        return;
      }
      if (e.key === "]" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setRightOpen((v) => !v);
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }
      if (
        (mod && e.key.toLowerCase() === "z" && e.shiftKey) ||
        (mod && e.key.toLowerCase() === "y")
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        handleDuplicate();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        const selNodes = nodesRef.current.filter((n) => n.selected);
        const selEdges = edgesRef.current.filter((ed) => ed.selected);
        if (selNodes.length === 0 && selEdges.length === 0) return;
        e.preventDefault();
        pushHistory();
        const delIds = new Set(selNodes.map((n) => n.id));
        const delEdgeIds = new Set(selEdges.map((ed) => ed.id));
        const affectedSeeds = new Set<string>(delIds);
        for (const ed of selEdges) {
          affectedSeeds.add(ed.target);
        }
        invalidateNodesAndDescendants(affectedSeeds, edgesRef.current);
        setNodes((curr) => curr.filter((n) => !delIds.has(n.id)));
        setEdges((curr) =>
          curr.filter(
            (ed) =>
              !delEdgeIds.has(ed.id) &&
              !delIds.has(ed.source) &&
              !delIds.has(ed.target),
          ),
        );
        setGroups((curr) =>
          curr
            .map((g) => ({
              ...g,
              nodeIds: g.nodeIds.filter((id) => !delIds.has(id)),
            }))
            .filter((g) => g.nodeIds.length > 0),
        );
        if (selectedNodeId && delIds.has(selectedNodeId)) {
          setSelectedNodeId(null);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleDuplicate,
    handleRedo,
    handleUndo,
    invalidateNodesAndDescendants,
    pushHistory,
    selectedNodeId,
    setEdges,
    setNodes,
  ]);

  // Port-to-Port Connection
  const onConnect = useCallback(
    (conn: Connection) => {
      if (!conn.source || !conn.target) return;
      const srcNode = nodesRef.current.find((n) => n.id === conn.source);
      const tgtNode = nodesRef.current.find((n) => n.id === conn.target);
      if (!srcNode || !tgtNode) return;

      const srcDef = NODE_DEF_MAP[srcNode.data.kind];
      const tgtDef = NODE_DEF_MAP[tgtNode.data.kind];
      if (!srcDef || !tgtDef) return;

      const srcOut = getEffectiveOutputType(srcDef, srcNode.data.params || {});
      const tgtIn = tgtDef.inputType;

      if (!isPortCompatible(srcOut, tgtIn)) {
        showBanner(
          "error",
          `端口类型不兼容：「${srcNode.data.label}」(${srcOut ? MEDIA_LABELS[srcOut] : "无"}) 无法接入「${tgtNode.data.label}」(${tgtIn ? MEDIA_LABELS[tgtIn] : "无"})`,
        );
        return;
      }

      if (wouldCreateCycle(edgesRef.current, conn.source, conn.target)) {
        showBanner("error", "禁止循环连线，请保持有向无环拓扑顺序");
        return;
      }

      pushHistory();
      invalidateNodesAndDescendants([conn.target], edgesRef.current);
      setEdges((curr) => {
        const cleaned = tgtDef.multiInput
          ? curr
          : curr.filter((e) => e.target !== conn.target);
        const already = cleaned.some(
          (e) => e.source === conn.source && e.target === conn.target,
        );
        if (already) return cleaned;
        return addEdge(
          makeNeutralEdge({
            id: `e_${conn.source}_${conn.target}_${Date.now().toString(36)}`,
            source: conn.source!,
            target: conn.target!,
            sourceHandle: conn.sourceHandle ?? undefined,
            targetHandle: conn.targetHandle ?? undefined,
          }),
          cleaned,
        );
      });
    },
    [invalidateNodesAndDescendants, pushHistory, setEdges, showBanner],
  );

  // Allow dragging existing edge endpoints to rewire connections cleanly
  const onReconnect = useCallback(
    (oldEdge: WorkflowEdge, newConn: Connection) => {
      if (!newConn.source || !newConn.target) return;
      const srcNode = nodesRef.current.find((n) => n.id === newConn.source);
      const tgtNode = nodesRef.current.find((n) => n.id === newConn.target);
      if (!srcNode || !tgtNode) return;
      const srcDef = NODE_DEF_MAP[srcNode.data.kind];
      const tgtDef = NODE_DEF_MAP[tgtNode.data.kind];
      if (!srcDef || !tgtDef) return;

      const remaining = edgesRef.current.filter((e) => e.id !== oldEdge.id);
      if (wouldCreateCycle(remaining, newConn.source, newConn.target)) {
        showBanner("warning", "禁止循环连接：重连目标不能形成闭环");
        return;
      }

      const srcOut = getEffectiveOutputType(srcDef, srcNode.data.params || {});
      if (!isPortCompatible(srcOut, tgtDef.inputType)) {
        showBanner(
          "error",
          `类型不兼容：无法将「${srcNode.data.label}」(${srcOut ? MEDIA_LABELS[srcOut] : "无"}) 连接到「${tgtNode.data.label}」(${tgtDef.inputType ? MEDIA_LABELS[tgtDef.inputType] : "无"})`,
        );
        return;
      }

      pushHistory();
      invalidateNodesAndDescendants([oldEdge.target, newConn.target], edgesRef.current);
      setEdges((curr) =>
        reconnectEdge(oldEdge, newConn, curr).map((e) => makeNeutralEdge(e)),
      );
    },
    [invalidateNodesAndDescendants, pushHistory, setEdges, showBanner],
  );

  const onConnectStart = useCallback(
    (
      _: MouseEvent | TouchEvent,
      params: { nodeId: string | null; handleType: "source" | "target" | null },
    ) => {
      if (!params.nodeId || params.handleType !== "source") {
        setConnectingFrom(null);
        return;
      }
      const src = nodesRef.current.find((n) => n.id === params.nodeId);
      const srcDef = src ? NODE_DEF_MAP[src.data.kind] : null;
      if (!src || !srcDef) {
        setConnectingFrom(null);
        return;
      }
      setConnectingFrom({
        nodeId: src.id,
        outType: getEffectiveOutputType(srcDef, src.data.params || {}),
      });
    },
    [],
  );

  const onConnectEnd = useCallback(() => {
    setConnectingFrom(null);
  }, []);

  // Direct OS file upload to a specific file_input node (dragged onto card or canvas)
  const handleDropFilesToNode = useCallback(
    async (nodeId: string, rawFiles: File[]) => {
      if (rawFiles.length === 0) return;
      const target = nodesRef.current.find((n) => n.id === nodeId);
      if (!target || target.data.kind !== "file_input") return;
      const normalized = rawFiles.map((f, idx) => normalizeDroppedFile(f, idx));
      showBanner("info", `正在向「${target.data.label}」导入 ${normalized.length} 个文件...`);
      try {
        const uploaded = await uploadFiles(normalized);
        pushHistory();
        invalidateNodesAndDescendants([nodeId]);
        setNodes((curr) =>
          curr.map((n) => {
            if (n.id !== nodeId) return { ...n, selected: false };
            const existing = getUploadedFilesFromNode(n);
            const merged = [...existing, ...uploaded];
            return {
              ...n,
              selected: true,
              data: {
                ...n.data,
                params: {
                  ...(n.data.params || {}),
                  uploadedFiles: merged,
                  sampleFiles: merged.map((f) => f.name).join(", "),
                },
              },
            };
          }),
        );
        setSelectedNodeId(nodeId);
        setRightOpen(true);
        showBanner(
          "success",
          `已向「${target.data.label}」导入 ${uploaded.length} 个文件`,
        );
      } catch (err) {
        showBanner(
          "error",
          err instanceof Error ? err.message : "拖入文件上传失败",
        );
      }
    },
    [invalidateNodesAndDescendants, pushHistory, setNodes, showBanner],
  );

  // Drag Tool from Sidebar OR OS Files directly onto Canvas
  const onDragOver = useCallback((e: React.DragEvent) => {
    if (e.dataTransfer.types.includes("application/omni-workflow-node")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      const rect = canvasWrapRef.current?.getBoundingClientRect();
      if (rect) {
        setDragCursorPos({
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        });
      }
      return;
    }
    if (e.dataTransfer.types.includes("Files")) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setCanvasFileDragActive(true);
    }
  }, []);

  const onDragLeave = useCallback((e: React.DragEvent) => {
    const rect = canvasWrapRef.current?.getBoundingClientRect();
    if (
      !rect ||
      e.clientX <= rect.left ||
      e.clientX >= rect.right ||
      e.clientY <= rect.top ||
      e.clientY >= rect.bottom
    ) {
      setDragCursorPos(null);
      setCanvasFileDragActive(false);
    }
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      const kind = e.dataTransfer.getData("application/omni-workflow-node");
      setDragCursorPos(null);
      setDraggingTool(null);
      setCanvasFileDragActive(false);
      if (kind && NODE_DEF_MAP[kind]) {
        e.preventDefault();
        const position = rf.screenToFlowPosition({
          x: e.clientX - 106,
          y: e.clientY - 48,
        });
        pushHistory();
        const newNode = createWorkflowNode(kind, position);
        setNodes((curr) => [
          ...curr.map((n) => ({ ...n, selected: false })),
          { ...newNode, selected: true },
        ]);
        setSelectedNodeId(newNode.id);
        setRightOpen(true);
        return;
      }

      if (e.dataTransfer.types.includes("Files")) {
        e.preventDefault();
        const dropped = extractFilesFromDataTransfer(e.dataTransfer);
        if (dropped.length === 0) return;
        const inferredType = inferMediaTypeFromFiles(dropped);
        // Smart match: populate an existing empty file_input matching this media type, else spawn a new one
        const matchingEmptyInput = nodesRef.current.find((n) => {
          if (n.data.kind !== "file_input" || n.data.disabled) return false;
          if (getUploadedFilesFromNode(n).length > 0) return false;
          const nodeType = String(n.data.params?.mediaType || "any") as PortMediaType;
          return nodeType === "any" || inferredType === "any" || nodeType === inferredType;
        });
        if (matchingEmptyInput) {
          void handleDropFilesToNode(matchingEmptyInput.id, dropped);
          return;
        }
        const position = rf.screenToFlowPosition({
          x: e.clientX - 106,
          y: e.clientY - 48,
        });
        const normalized = dropped.map((f, idx) => normalizeDroppedFile(f, idx));
        showBanner("info", `正在创建输入节点并导入 ${normalized.length} 个文件...`);
        void uploadFiles(normalized)
          .then((uploaded) => {
            pushHistory();
            const created = createWorkflowNode("file_input", position, {
              label: `${MEDIA_LABELS[inferredType]}导入`,
              params: {
                mediaType: inferredType,
                uploadedFiles: uploaded,
                sampleFiles: uploaded.map((f) => f.name).join(", "),
              },
            });
            setNodes((curr) => [
              ...curr.map((n) => ({ ...n, selected: false })),
              { ...created, selected: true },
            ]);
            setSelectedNodeId(created.id);
            setRightOpen(true);
            showBanner(
              "success",
              `已新建「${created.data.label}」并导入 ${uploaded.length} 个文件`,
            );
          })
          .catch((err) => {
            showBanner(
              "error",
              err instanceof Error ? err.message : "拖入文件上传失败",
            );
          });
      }
    },
    [handleDropFilesToNode, pushHistory, rf, setNodes, showBanner],
  );

  // Quick-Append Compatible Downstream Node from a Node's `+` Button
  const handleQuickAppendSelect = useCallback(
    (kind: string) => {
      if (!quickAppendTarget || !NODE_DEF_MAP[kind]) return;
      const src = nodesRef.current.find(
        (n) => n.id === quickAppendTarget.sourceNodeId,
      );
      setQuickAppendTarget(null);
      if (!src) return;
      const isVertical = dirRef.current === "TB";
      const existingOutCount = edgesRef.current.filter(
        (e) => e.source === src.id,
      ).length;
      const position = isVertical
        ? {
            x: src.position.x + existingOutCount * 244,
            y: src.position.y + 152,
          }
        : {
            x: src.position.x + 260,
            y: src.position.y + existingOutCount * 144,
          };
      pushHistory();
      const newNode = createWorkflowNode(kind, position);
      const newEdge = makeNeutralEdge({
        id: `e_${src.id}_${newNode.id}_${Date.now().toString(36)}`,
        source: src.id,
        target: newNode.id,
      });
      setNodes((curr) => [
        ...curr.map((n) => ({ ...n, selected: false })),
        { ...newNode, selected: true },
      ]);
      setEdges((curr) => [...curr, newEdge]);
      setSelectedNodeId(newNode.id);
      setRightOpen(true);
      window.setTimeout(() => {
        rf.setCenter(newNode.position.x + 106, newNode.position.y + 54, {
          zoom: Math.max(0.75, Math.min(1.05, rf.getZoom())),
          duration: 220,
        });
      }, 40);
      showBanner("info", `已接入「${newNode.data.label}」`);
    },
    [pushHistory, quickAppendTarget, rf, setEdges, setNodes, showBanner],
  );

  const handleQuickAdd = useCallback(
    (kind: string) => {
      if (!NODE_DEF_MAP[kind]) return;
      const rect = canvasWrapRef.current?.getBoundingClientRect();
      const center = rf.screenToFlowPosition({
        x: (rect ? rect.left + rect.width / 2 : 540) + (Math.random() * 40 - 20),
        y: (rect ? rect.top + rect.height / 2 : 340) + (Math.random() * 40 - 20),
      });
      pushHistory();
      const newNode = createWorkflowNode(kind, {
        x: Math.round(center.x - 106),
        y: Math.round(center.y - 48),
      });
      setNodes((curr) => [
        ...curr.map((n) => ({ ...n, selected: false })),
        { ...newNode, selected: true },
      ]);
      setSelectedNodeId(newNode.id);
      setRightOpen(true);
    },
    [pushHistory, rf, setNodes],
  );

  // Inspector Updaters (text edits use debounced undo checkpoints so typing is cleanly undoable)
  const handleUpdateLabel = useCallback(
    (nodeId: string, label: string) => {
      pushTextHistoryDebounced(`label:${nodeId}`);
      setNodes((curr) =>
        curr.map((n) =>
          n.id === nodeId ? { ...n, data: { ...n.data, label } } : n,
        ),
      );
    },
    [pushTextHistoryDebounced, setNodes],
  );

  const handleUpdateParam = useCallback(
    (nodeId: string, key: string, value: unknown) => {
      if (typeof value === "string") {
        pushTextHistoryDebounced(`param:${nodeId}:${key}`);
      } else {
        pushHistory();
      }
      invalidateNodesAndDescendants([nodeId]);
      setNodes((curr) =>
        curr.map((n) =>
          n.id === nodeId
            ? {
                ...n,
                data: {
                  ...n.data,
                  params: { ...(n.data.params || {}), [key]: value },
                },
              }
            : n,
        ),
      );
    },
    [invalidateNodesAndDescendants, pushHistory, pushTextHistoryDebounced, setNodes],
  );

  const handleUpdateParamsBatch = useCallback(
    (nodeId: string, patch: Record<string, unknown>) => {
      pushHistory();
      invalidateNodesAndDescendants([nodeId]);
      setNodes((curr) =>
        curr.map((n) =>
          n.id === nodeId
            ? {
                ...n,
                data: {
                  ...n.data,
                  params: { ...(n.data.params || {}), ...patch },
                },
              }
            : n,
        ),
      );
    },
    [invalidateNodesAndDescendants, pushHistory, setNodes],
  );

  const handleUpdateNotes = useCallback(
    (nodeId: string, notes: string) => {
      pushTextHistoryDebounced(`notes:${nodeId}`);
      setNodes((curr) =>
        curr.map((n) =>
          n.id === nodeId ? { ...n, data: { ...n.data, notes } } : n,
        ),
      );
    },
    [pushTextHistoryDebounced, setNodes],
  );

  const handleReorderIncomingEdge = useCallback(
    (targetId: string, edgeId: string, dir: -1 | 1) => {
      pushHistory();
      invalidateNodesAndDescendants([targetId]);
      setEdges((curr) => {
        const incoming = curr.filter((e) => e.target === targetId);
        const others = curr.filter((e) => e.target !== targetId);
        const idx = incoming.findIndex((e) => e.id === edgeId);
        const nextIdx = idx + dir;
        if (idx < 0 || nextIdx < 0 || nextIdx >= incoming.length) return curr;
        const copy = [...incoming];
        const [moved] = copy.splice(idx, 1);
        copy.splice(nextIdx, 0, moved);
        return [...others, ...copy];
      });
    },
    [invalidateNodesAndDescendants, pushHistory, setEdges],
  );

  // Save / Switch / Create / Duplicate / JSON Import & Export Saved Workflows
  const handleSaveWorkflow = useCallback(() => {
    const cleanName = workflowName.trim() || "未命名工作流";
    const snapshot = cloneSnapshot(
      nodesRef.current,
      edgesRef.current,
      dirRef.current,
      groupsRef.current,
    );
    const updated: SavedWorkflow = {
      id: activeWorkflowId,
      name: cleanName,
      description: workflowDesc.trim(),
      layoutDirection: snapshot.layoutDirection,
      updatedAt: Date.now(),
      nodes: snapshot.nodes,
      edges: snapshot.edges,
      ...(snapshot.groups.length > 0 ? { groups: snapshot.groups } : {}),
    };
    const prev = savedListRef.current;
    const exists = prev.some((w) => w.id === activeWorkflowId);
    const next = exists
      ? prev.map((w) => (w.id === activeWorkflowId ? updated : w))
      : [updated, ...prev];
    const sanitized = saveWorkflowsToStorage(localStorage, next);
    setSavedList(sanitized);
    setDirty(false);
    showBanner("success", `已保存「${cleanName}」（密码仅保留在本次会话内存）`);
  }, [activeWorkflowId, showBanner, workflowDesc, workflowName]);

  const stopActiveRun = useCallback(() => {
    const running = activeRunRef.current;
    if (!running) return;
    running.ctx.abort();
  }, []);

  const handleSwitchWorkflow = useCallback(
    (wf: SavedWorkflow) => {
      const prevRun = activeRunRef.current;
      activeRunRef.current = null;
      prevRun?.ctx.abort();
      runSeqRef.current += 1;

      setActiveWorkflowId(wf.id);
      setWorkflowName(wf.name);
      setWorkflowDesc(wf.description || "");
      const dir = wf.layoutDirection || "TB";
      setLayoutDirection(dir);
      const firstInputId =
        wf.nodes.find((n) => n.data.kind === "file_input")?.id ||
        wf.nodes[0]?.id ||
        null;
      setNodes(
        wf.nodes.map((n) => ({ ...n, selected: n.id === firstInputId })),
      );
      setEdges(wf.edges.map((e) => makeNeutralEdge(e)));
      setGroups(wf.groups || []);
      pastRef.current = [];
      futureRef.current = [];
      setPast([]);
      setFuture([]);
      setDirty(false);
      setSelectedNodeId(firstInputId);
      setWfDropdownOpen(false);
      setQuickAppendTarget(null);
      setBanner(null);
      setShowValidationOnNodes(false);
      setRuntimeMap({});
      setRunSummary({ status: "idle", completed: 0, failed: 0, skipped: 0 });
      setArtifacts([]);
      setQuickLookFile(null);
      setTrimModalTarget(null);
      window.setTimeout(() => fitGraphToCanvas(200, wf.nodes), 60);
    },
    [fitGraphToCanvas, setEdges, setNodes],
  );

  const handleDuplicateWorkflow = useCallback(() => {
    const cleanBase = workflowNameRef.current.trim() || "未命名工作流";
    const snapshot = cloneSnapshot(
      nodesRef.current,
      edgesRef.current,
      dirRef.current,
      groupsRef.current,
    );
    const copy: SavedWorkflow = {
      id: `wf_copy_${Date.now().toString(36)}`,
      name: `${cleanBase} 副本`,
      description: workflowDesc.trim(),
      layoutDirection: snapshot.layoutDirection,
      updatedAt: Date.now(),
      nodes: snapshot.nodes,
      edges: snapshot.edges,
      ...(snapshot.groups.length > 0 ? { groups: snapshot.groups } : {}),
    };
    const sanitized = saveWorkflowsToStorage(localStorage, [
      copy,
      ...savedListRef.current,
    ]);
    setSavedList(sanitized);
    handleSwitchWorkflow(copy);
    showBanner("success", `已另存为独立副本「${copy.name}」`);
  }, [handleSwitchWorkflow, showBanner, workflowDesc]);

  const handleUseBuiltinTemplate = useCallback(
    (tpl: SavedWorkflow) => {
      const existing = savedListRef.current.find((w) => w.id === tpl.id);
      if (existing) {
        handleSwitchWorkflow(existing);
        return;
      }
      const fresh: SavedWorkflow = {
        ...tpl,
        id: `wf_tpl_${Date.now().toString(36)}`,
        builtIn: false,
        updatedAt: Date.now(),
        nodes: tpl.nodes.map((n) => ({
          ...n,
          position: { ...n.position },
          data: { ...n.data, params: { ...(n.data.params || {}) } },
        })),
        edges: tpl.edges.map((e) => ({ ...e })),
        ...(tpl.groups ? { groups: tpl.groups.map((g) => ({ ...g, nodeIds: [...g.nodeIds] })) } : {}),
      };
      const sanitized = saveWorkflowsToStorage(localStorage, [
        fresh,
        ...savedListRef.current,
      ]);
      setSavedList(sanitized);
      handleSwitchWorkflow(fresh);
      showBanner("info", `已从模板创建「${fresh.name}」`);
    },
    [handleSwitchWorkflow, showBanner],
  );

  const handleExportWorkflow = useCallback(() => {
    const cleanName = workflowNameRef.current.trim() || "omni-workflow";
    const snapshot = cloneSnapshot(
      nodesRef.current,
      edgesRef.current,
      dirRef.current,
      groupsRef.current,
    );
    const currentWf: SavedWorkflow = {
      id: activeWorkflowIdRef.current,
      name: cleanName,
      description: workflowDesc.trim(),
      layoutDirection: snapshot.layoutDirection,
      updatedAt: Date.now(),
      nodes: snapshot.nodes,
      edges: snapshot.edges,
      ...(snapshot.groups.length > 0 ? { groups: snapshot.groups } : {}),
    };
    const json = exportWorkflowToJson(currentWf);
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const safeFileName =
      cleanName.replace(/[<>:"/\\|?*]+/g, "_").slice(0, 64) || "omni-workflow";
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeFileName}.omni-workflow.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setWfDropdownOpen(false);
    showBanner("success", `已导出「${cleanName}」JSON 模板（已自动剥离密码与本机文件路径）`);
  }, [showBanner, workflowDesc]);

  const handleImportWorkflowFile = useCallback(
    async (file: File | null) => {
      if (!file) return;
      try {
        const text = await file.text();
        const result = importWorkflowFromJson(
          text,
          savedListRef.current.map((w) => w.id),
        );
        if (!result.ok) {
          showBanner("error", `导入失败：${result.error}`);
          return;
        }
        const sanitized = saveWorkflowsToStorage(localStorage, [
          result.workflow,
          ...savedListRef.current,
        ]);
        setSavedList(sanitized);
        handleSwitchWorkflow(result.workflow);
        showBanner(
          "success",
          result.skippedNodes > 0
            ? `已导入「${result.workflow.name}」（忽略了 ${result.skippedNodes} 个不兼容节点）`
            : `已成功导入工作流「${result.workflow.name}」`,
        );
      } catch (err) {
        showBanner(
          "error",
          err instanceof Error ? err.message : "读取工作流 JSON 文件失败",
        );
      }
    },
    [handleSwitchWorkflow, showBanner],
  );

  // Allow Spotlight (Ctrl+K) to jump directly into a specific saved workflow ("wf:<id>")
  useEffect(() => {
    if (!pendingAction || !pendingAction.startsWith("wf:")) return;
    const consumed = consumePendingAction();
    if (!consumed || !consumed.startsWith("wf:")) return;
    const targetId = consumed.slice(3);
    const found = savedListRef.current.find((w) => w.id === targetId);
    if (found && found.id !== activeWorkflowIdRef.current) {
      handleSwitchWorkflow(found);
    }
  }, [pendingAction, consumePendingAction, handleSwitchWorkflow]);

  const handleCreateBlank = useCallback(() => {
    const newId = `wf_${Date.now().toString(36)}`;
    const starterNodes = computeAutoLayout(
      [
        createWorkflowNode("file_input", { x: 0, y: 0 }),
        createWorkflowNode("file_output", { x: 0, y: 0 }),
      ],
      [],
      "TB",
    );
    const blank: SavedWorkflow = {
      id: newId,
      name: `未命名工作流 ${savedListRef.current.length + 1}`,
      description: "",
      layoutDirection: "TB",
      updatedAt: Date.now(),
      nodes: starterNodes,
      edges: [],
    };
    const sanitized = saveWorkflowsToStorage(localStorage, [blank, ...savedListRef.current]);
    setSavedList(sanitized);
    handleSwitchWorkflow(blank);
    showBanner("info", "已新建空白竖向工作流");
  }, [handleSwitchWorkflow, showBanner]);

  const handleDeleteWorkflow = useCallback(
    (id: string) => {
      const prev = savedListRef.current;
      if (prev.length <= 1) return;
      const next = prev.filter((w) => w.id !== id);
      const sanitized = saveWorkflowsToStorage(localStorage, next);
      setSavedList(sanitized);
      if (id === activeWorkflowIdRef.current && sanitized[0]) {
        handleSwitchWorkflow(sanitized[0]);
      }
    },
    [handleSwitchWorkflow],
  );

  const focusNode = useCallback(
    (nodeId: string) => {
      const target = nodesRef.current.find((n) => n.id === nodeId);
      setSelectedNodeId(nodeId);
      setNodes((curr) =>
        curr.map((n) => ({ ...n, selected: n.id === nodeId })),
      );
      setRightOpen(true);
      if (target) {
        rf.setCenter(target.position.x + 106, target.position.y + 52, {
          zoom: Math.max(0.85, rf.getZoom()),
          duration: 240,
        });
      }
    },
    [rf, setNodes],
  );

  const isCurrentRun = useCallback((runId: number) => {
    return (
      mountedRef.current &&
      activeRunRef.current !== null &&
      activeRunRef.current.runId === runId &&
      activeRunRef.current.workflowId === activeWorkflowIdRef.current
    );
  }, []);

  const prepareTargetFilesOrFail = useCallback(
    async (
      runId: number,
      targetIds: Set<string>,
    ): Promise<WorkflowNode[] | null> => {
      const currentNodes = nodesRef.current;
      try {
        const reconciled = await reconcileWorkflowFiles(currentNodes, targetIds);
        if (!isCurrentRun(runId)) return null;
        if (reconciled.recoveredCount > 0) {
          nodesRef.current = reconciled.updatedNodes;
          setNodes(reconciled.updatedNodes);
          appendLog({
            level: "info",
            message: `已自动重新注册 ${reconciled.recoveredCount} 个本地文件（适配后端重启恢复）`,
          });
        }
        if (!reconciled.ok) {
          const first = reconciled.missingEntries[0];
          for (const item of reconciled.missingEntries) {
            setRuntimeMap((prev) => ({
              ...prev,
              [item.nodeId]: {
                ...(prev[item.nodeId] || { state: "idle" }),
                state: "failed",
                error: `${item.fileName}：${item.reason}`,
                message: `${item.fileName}：${item.reason}`,
              },
            }));
            appendLog({
              level: "error",
              nodeId: item.nodeId,
              nodeLabel: item.nodeLabel,
              message: `文件校验失败（${item.fileName}）：${item.reason}`,
            });
          }
          setConsoleOpen(true);
          setConsoleTab("errors");
          if (first) {
            focusNode(first.nodeId);
            showBanner(
              "error",
              `「${first.nodeLabel}」文件「${first.fileName}」已失效，请重新选择`,
            );
          }
          return null;
        }
        return reconciled.updatedNodes;
      } catch (err) {
        if (!isCurrentRun(runId)) return null;
        const msg = err instanceof Error ? err.message : "无法校验输入文件状态";
        setConsoleOpen(true);
        setConsoleTab("errors");
        showBanner("error", msg);
        appendLog({ level: "error", message: `运行前文件校验失败：${msg}` });
        return null;
      }
    },
    [appendLog, focusNode, isCurrentRun, setNodes, showBanner],
  );

  // Real Workflow Execution (with Pre-Execution Validation, Restart Recovery & Strict Run Isolation)
  const executePipeline = useCallback(
    async (startFromNodeId?: string) => {
      if (activeRunRef.current) {
        stopActiveRun();
        return;
      }

      setShowValidationOnNodes(true);
      const runOptions = startFromNodeId
        ? { startFromNodeId, runtimeMap: runtimeRef.current }
        : { runtimeMap: runtimeRef.current };
      const issues = validateWorkflow(nodesRef.current, edgesRef.current, runOptions);
      const errors = issues.filter((i) => i.severity === "error");

      if (errors.length > 0) {
        setConsoleOpen(true);
        setConsoleTab("errors");
        if (errors[0].nodeId) focusNode(errors[0].nodeId);
        showBanner(
          "error",
          `校验未通过（${errors.length} 项错误）：${errors[0].message}`,
        );
        appendLog({
          level: "error",
          nodeId: errors[0].nodeId,
          message: `执行前校验未通过：共 ${errors.length} 项错误`,
        });
        return;
      }

      if (!health) {
        setConsoleOpen(true);
        setConsoleTab("errors");
        showBanner("error", "本地处理引擎未连接，请先启动 Python 后端引擎");
        appendLog({
          level: "error",
          message: "本地处理引擎未连接（http://127.0.0.1:18765）",
        });
        return;
      }

      const runId = ++runSeqRef.current;
      const runCtx = new RunExecutionContext(runId);
      activeRunRef.current = {
        runId,
        workflowId: activeWorkflowIdRef.current,
        ctx: runCtx,
      };

      setConsoleOpen(true);
      setConsoleTab("logs");
      setBanner(null);

      const graphAnalysis = analyzeWorkflowGraph(
        nodesRef.current,
        edgesRef.current,
        runOptions,
      );

      // Prepare untouched upstream outputs/taskMaps for retry, while strictly purging target subgraph stale state
      const existingOutputs = new Map<string, UploadedFile[]>();
      const existingTaskMaps = new Map<string, Record<string, string>>();
      if (startFromNodeId) {
        for (const [nid, rt] of Object.entries(runtimeRef.current)) {
          if (!graphAnalysis.targetNodeIds.has(nid) && rt.outputs && rt.outputs.length > 0) {
            existingOutputs.set(nid, rt.outputs);
            if (rt.outputTaskMap) existingTaskMaps.set(nid, { ...rt.outputTaskMap });
          }
        }
        invalidateNodesAndDescendants(graphAnalysis.targetNodeIds, edgesRef.current);
      } else {
        setRuntimeMap({});
        setArtifacts([]);
      }

      setRunSummary({
        status: "running",
        completed: 0,
        failed: 0,
        skipped: 0,
      });

      try {
        const verifiedNodes = await prepareTargetFilesOrFail(
          runId,
          graphAnalysis.targetNodeIds,
        );
        if (!verifiedNodes) {
          if (isCurrentRun(runId)) {
            setRunSummary({ status: "failed", completed: 0, failed: 1, skipped: 0 });
          }
          return;
        }

        appendLog({
          level: "info",
          message: startFromNodeId
            ? "开始从失败节点重试执行工作流"
            : `开始执行工作流「${workflowName}」`,
        });

        const result = await runWorkflowPipeline(
          verifiedNodes,
          edgesRef.current,
          {
            onNodeUpdate: (nodeId, patch) => {
              if (!isCurrentRun(runId)) return;
              setRuntimeMap((prev) => ({
                ...prev,
                [nodeId]: { ...(prev[nodeId] || { state: "idle" }), ...patch },
              }));
              if (patch.state === "running") {
                setEdges((curr) =>
                  curr.map((e) => makeNeutralEdge(e, e.target === nodeId)),
                );
              }
            },
            onLog: (entry) => {
              if (!isCurrentRun(runId)) return;
              appendLog(entry);
            },
            onArtifact: (art) => {
              if (!isCurrentRun(runId)) return;
              setArtifacts((prev) => {
                const filtered = prev.filter((a) => a.id !== art.id);
                return [...filtered, art];
              });
            },
          },
          runCtx,
          startFromNodeId ? existingOutputs : undefined,
          startFromNodeId,
          undefined,
          startFromNodeId ? { existingTaskMaps } : undefined,
        );

        if (!isCurrentRun(runId)) return;
        setEdges((curr) => curr.map((e) => makeNeutralEdge(e, false)));
        setRunSummary({
          status: result.status,
          completed: result.completed,
          failed: result.failed,
          skipped: result.skipped,
          totalElapsedSec: result.totalElapsedSec,
        });

        if (result.status === "success") {
          setConsoleTab("outputs");
          showBanner(
            "success",
            `工作流执行完成：成功 ${result.completed} 个节点，总耗时 ${result.totalElapsedSec}s`,
          );
          // Honor file_output autoPreview setting cleanly (with explicit note for encrypted PDFs)
          const autoArt = result.autoPreviewArtifact;
          if (autoArt) {
            const ext = autoArt.file.meta.ext.toLowerCase();
            const isEncrypted =
              ext === ".pdf" &&
              Boolean(autoArt.file.meta.encrypted || autoArt.file.meta.needs_password);
            const isAudio = [".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg"].includes(ext);
            if (isEncrypted) {
              showBanner(
                "info",
                `工作流已完成（${result.totalElapsedSec}s）· 加密 PDF 不支持直接预览，请在底部输出列表下载后输入密码查看`,
              );
            } else if (isAudio) {
              focusNode(autoArt.nodeId);
            } else {
              setQuickLookFile(autoArt.file);
            }
          }
        } else if (result.status === "failed") {
          setConsoleTab("errors");
          showBanner(
            "error",
            `工作流执行中断：${result.failed} 个节点失败，请在底部控制台查看详情或重试`,
          );
        } else {
          showBanner("warning", runCtx.pendingCount ? `已停止提交，仍有 ${runCtx.pendingCount} 项后台任务待确认` : "已停止工作流执行");
        }
      } finally {
        if (activeRunRef.current?.runId === runId) {
          activeRunRef.current = null;
        }
      }
    },
    [
      appendLog,
      focusNode,
      health,
      invalidateNodesAndDescendants,
      isCurrentRun,
      prepareTargetFilesOrFail,
      setEdges,
      showBanner,
      stopActiveRun,
      workflowName,
    ],
  );

  // Single-Node Real Test Execution (Unified Run Coordinator + Strict Mutual Exclusion)
  const handleTestSingleNode = useCallback(
    async (nodeId: string) => {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      if (!node || activeRunRef.current) return;
      if (node.data.disabled) {
        showBanner("warning", `节点「${node.data.label}」已禁用，请先启用后再测试`);
        return;
      }
      if (!health) {
        showBanner("error", "本地处理引擎未连接，无法测试节点");
        return;
      }

      const analysis = analyzeWorkflowGraph(nodesRef.current, edgesRef.current);
      const incoming = getOrderedIncomingEdges(nodeId, analysis.validEdges, analysis.nodeMap);

      // Enforce consistent dependency semantics with full pipeline
      const disabledUpstream = incoming.find((e) => analysis.disabledNodeIds.has(e.source));
      if (disabledUpstream) {
        const label = analysis.nodeMap.get(disabledUpstream.source)?.data.label || disabledUpstream.source;
        showBanner("error", `上游节点「${label}」已禁用，请启用或断开连接后再测试`);
        return;
      }

      const upstreamFiles: UploadedFile[] = [];
      const upstreamTaskMap: Record<string, string> = {};
      for (const e of incoming) {
        const rt = runtimeRef.current[e.source];
        if (rt?.state === "failed" || rt?.state === "skipped") {
          const label = analysis.nodeMap.get(e.source)?.data.label || e.source;
          showBanner("error", `上游分支「${label}」尚未成功，请先修复上游后再单步测试`);
          return;
        }
        if (rt?.outputs && rt.outputs.length > 0) {
          upstreamFiles.push(...rt.outputs);
          if (rt.outputTaskMap) Object.assign(upstreamTaskMap, rt.outputTaskMap);
        } else {
          const srcNode = analysis.nodeMap.get(e.source);
          if (srcNode && srcNode.data.kind === "file_input") {
            const uploaded = getUploadedFilesFromNode(srcNode);
            if (uploaded.length === 0) {
              focusNode(srcNode.id);
              showBanner("error", `上游「${srcNode.data.label}」尚未上传文件`);
              return;
            }
            upstreamFiles.push(...uploaded);
          } else {
            const label = srcNode?.data.label || e.source;
            showBanner("error", `上游「${label}」暂无输出，请先运行上游链路`);
            return;
          }
        }
      }

      const runId = ++runSeqRef.current;
      const runCtx = new RunExecutionContext(runId);
      activeRunRef.current = {
        runId,
        workflowId: activeWorkflowIdRef.current,
        ctx: runCtx,
      };

      // Purge stale outputs for this node & its descendants before running
      invalidateNodesAndDescendants([nodeId], edgesRef.current);
      setConsoleOpen(true);
      setConsoleTab("logs");
      setRunSummary({ status: "running", completed: 0, failed: 0, skipped: 0 });

      const t0 = performance.now();
      try {
        const reconcileIds = new Set<string>([
          nodeId,
          ...incoming.map((e) => e.source),
        ]);
        const verifiedNodes = await prepareTargetFilesOrFail(runId, reconcileIds);
        if (!verifiedNodes) {
          if (isCurrentRun(runId)) {
            setRunSummary({ status: "failed", completed: 0, failed: 1, skipped: 0 });
          }
          return;
        }

        const freshNode = verifiedNodes.find((n) => n.id === nodeId) || node;
        // Refresh direct file_input upstream files if reconcile updated file_ids
        const freshUpstreamFiles: UploadedFile[] = [];
        for (const e of incoming) {
          const rt = runtimeRef.current[e.source];
          if (rt?.outputs && rt.outputs.length > 0) {
            freshUpstreamFiles.push(...rt.outputs);
          } else {
            const srcNode = verifiedNodes.find((n) => n.id === e.source);
            if (srcNode && srcNode.data.kind === "file_input") {
              freshUpstreamFiles.push(...getUploadedFilesFromNode(srcNode));
            }
          }
        }

        if (!isCurrentRun(runId)) return;
        setRuntimeMap((prev) => ({
          ...prev,
          [nodeId]: {
            ...(prev[nodeId] || { state: "idle" }),
            state: "running",
            progress: 5,
            message: "正在单步测试...",
            error: undefined,
            inputs: freshUpstreamFiles,
          },
        }));
        appendLog({
          level: "info",
          nodeId,
          nodeLabel: freshNode.data.label,
          message: `单步测试节点「${freshNode.data.label}」`,
        });

        const res = await executeSingleNode(
          freshNode,
          freshUpstreamFiles,
          {
            onNodeUpdate: (id, patch) => {
              if (!isCurrentRun(runId)) return;
              setRuntimeMap((prev) => ({
                ...prev,
                [id]: { ...(prev[id] || { state: "idle" }), ...patch },
              }));
            },
            onLog: (entry) => {
              if (!isCurrentRun(runId)) return;
              appendLog(entry);
            },
            onArtifact: () => {},
          },
          runCtx,
          { upstreamTaskMap },
        );

        if (!isCurrentRun(runId)) return;
        const elapsedSec = Number(
          Math.max(0.01, (performance.now() - t0) / 1000).toFixed(2),
        );
        const firstTaskId =
          res.outputs.length === 1 ? res.outputTaskMap[res.outputs[0].file_id] : undefined;

        setRuntimeMap((prev) => ({
          ...prev,
          [nodeId]: {
            ...(prev[nodeId] || { state: "idle" }),
            state: "success",
            progress: 100,
            elapsedSec,
            taskIds: res.taskIds,
            outputs: res.outputs,
            outputTaskMap: res.outputTaskMap,
            outputNameMap: res.outputNameMap,
            downloadTaskId: firstTaskId,
          },
        }));
        setArtifacts((prev) => {
          const cleaned = prev.filter((a) => a.nodeId !== nodeId);
          const added: WorkflowOutputArtifact[] = res.outputs.map((f) => ({
            id: `${nodeId}_${f.file_id}`,
            nodeId,
            nodeLabel: freshNode.data.label,
            file: f,
            taskId: res.outputTaskMap[f.file_id],
            downloadName: res.outputNameMap[f.file_id] || f.name,
            isFinalOutput: freshNode.data.kind === "file_output",
          }));
          return [...cleaned, ...added];
        });
        setRunSummary({
          status: "success",
          completed: 1,
          failed: 0,
          skipped: 0,
          totalElapsedSec: elapsedSec,
        });
        appendLog({
          level: "success",
          nodeId,
          nodeLabel: freshNode.data.label,
          message: `单步测试成功（${elapsedSec}s），产出 ${res.outputs.length} 个文件`,
        });
        showBanner("success", `「${freshNode.data.label}」测试成功（${elapsedSec}s）`);
      } catch (err) {
        if (!isCurrentRun(runId)) return;
        const elapsedSec = Number(
          Math.max(0.01, (performance.now() - t0) / 1000).toFixed(2),
        );
        const msg = err instanceof Error ? err.message : String(err);
        if (runCtx.aborted) {
          setRuntimeMap((prev) => ({
            ...prev,
            [nodeId]: {
              ...(prev[nodeId] || { state: "idle" }),
              state: "skipped",
              message: msg || "已停止",
              elapsedSec,
            },
          }));
          setRunSummary({
            status: "cancelled",
            completed: 0,
            failed: 0,
            skipped: 1,
            totalElapsedSec: elapsedSec,
          });
          showBanner("warning", msg);
        } else {
          setRuntimeMap((prev) => ({
            ...prev,
            [nodeId]: {
              ...(prev[nodeId] || { state: "idle" }),
              state: "failed",
              error: msg,
              message: msg,
              elapsedSec,
            },
          }));
          setRunSummary({
            status: "failed",
            completed: 0,
            failed: 1,
            skipped: 0,
            totalElapsedSec: elapsedSec,
          });
          appendLog({
            level: "error",
            nodeId,
            nodeLabel: node.data.label,
            message: `单步测试失败：${msg}`,
          });
          showBanner("error", `「${node.data.label}」测试失败：${msg}`);
        }
      } finally {
        if (activeRunRef.current?.runId === runId) {
          activeRunRef.current = null;
        }
      }
    },
    [
      appendLog,
      focusNode,
      health,
      invalidateNodesAndDescendants,
      isCurrentRun,
      prepareTargetFilesOrFail,
      showBanner,
    ],
  );

  // Pre-Run Strict Upstream Ancestor Subgraph (Unified Run Coordinator + Shared DAG Validation)
  const handleRunUpstream = useCallback(
    async (targetNodeId: string) => {
      const targetNode = nodesRef.current.find((n) => n.id === targetNodeId);
      if (!targetNode || activeRunRef.current) return;
      if (!health) {
        setConsoleOpen(true);
        setConsoleTab("errors");
        showBanner("error", "本地处理引擎未连接，无法执行上游节点");
        return;
      }

      const ancestors = getAncestorNodeIds(targetNodeId, edgesRef.current);
      if (ancestors.size === 0) return;

      const subIssues = validateWorkflow(nodesRef.current, edgesRef.current, {
        onlyNodeIds: ancestors,
        runtimeMap: runtimeRef.current,
      });
      const subErrors = subIssues.filter((i) => i.severity === "error");
      if (subErrors.length > 0) {
        setShowValidationOnNodes(true);
        setConsoleOpen(true);
        setConsoleTab("errors");
        if (subErrors[0].nodeId) focusNode(subErrors[0].nodeId);
        showBanner("error", `上游校验未通过：${subErrors[0].message}`);
        return;
      }

      const runId = ++runSeqRef.current;
      const runCtx = new RunExecutionContext(runId);
      activeRunRef.current = {
        runId,
        workflowId: activeWorkflowIdRef.current,
        ctx: runCtx,
      };

      // Invalidate ancestors, targetNode, and targetNode's descendants before pre-running upstream
      invalidateNodesAndDescendants([...ancestors, targetNodeId], edgesRef.current);

      setConsoleOpen(true);
      setConsoleTab("logs");
      setBanner(null);

      const existingOutputs = new Map<string, UploadedFile[]>();
      const existingTaskMaps = new Map<string, Record<string, string>>();
      for (const [nid, rt] of Object.entries(runtimeRef.current)) {
        if (!ancestors.has(nid) && nid !== targetNodeId && rt.outputs && rt.outputs.length > 0) {
          existingOutputs.set(nid, rt.outputs);
          if (rt.outputTaskMap) existingTaskMaps.set(nid, { ...rt.outputTaskMap });
        }
      }

      setRunSummary({
        status: "running",
        completed: 0,
        failed: 0,
        skipped: 0,
      });

      try {
        const verifiedNodes = await prepareTargetFilesOrFail(runId, ancestors);
        if (!verifiedNodes) {
          if (isCurrentRun(runId)) {
            setRunSummary({ status: "failed", completed: 0, failed: 1, skipped: 0 });
          }
          return;
        }

        appendLog({
          level: "info",
          nodeId: targetNodeId,
          nodeLabel: targetNode.data.label,
          message: `为「${targetNode.data.label}」预执行 ${ancestors.size} 个上游节点以获取准确音频`,
        });

        const result = await runWorkflowPipeline(
          verifiedNodes,
          edgesRef.current,
          {
            onNodeUpdate: (nodeId, patch) => {
              if (!isCurrentRun(runId)) return;
              setRuntimeMap((prev) => ({
                ...prev,
                [nodeId]: { ...(prev[nodeId] || { state: "idle" }), ...patch },
              }));
              if (patch.state === "running") {
                setEdges((curr) =>
                  curr.map((e) => makeNeutralEdge(e, e.target === nodeId)),
                );
              }
            },
            onLog: (entry) => {
              if (!isCurrentRun(runId)) return;
              appendLog(entry);
            },
            onArtifact: (art) => {
              if (!isCurrentRun(runId)) return;
              setArtifacts((prev) => [
                ...prev.filter((a) => a.id !== art.id),
                art,
              ]);
            },
          },
          runCtx,
          existingOutputs,
          undefined,
          ancestors,
          { existingTaskMaps },
        );

        if (!isCurrentRun(runId)) return;
        setEdges((curr) => curr.map((e) => makeNeutralEdge(e, false)));
        setRunSummary({
          status: result.status,
          completed: result.completed,
          failed: result.failed,
          skipped: result.skipped,
          totalElapsedSec: result.totalElapsedSec,
        });

        if (result.status === "success") {
          showBanner(
            "success",
            `上游节点执行完成（${result.totalElapsedSec}s），已加载准确音频供精准裁剪`,
          );
        } else if (result.status === "failed") {
          setConsoleTab("errors");
          showBanner("error", "上游预执行失败，请在控制台查看具体错误");
        } else {
          showBanner("warning", runCtx.pendingCount ? `已停止提交，仍有 ${runCtx.pendingCount} 项后台任务待确认` : "已停止上游预执行");
        }
      } finally {
        if (activeRunRef.current?.runId === runId) {
          activeRunRef.current = null;
        }
      }
    },
    [
      appendLog,
      focusNode,
      health,
      invalidateNodesAndDescendants,
      isCurrentRun,
      prepareTargetFilesOrFail,
      setEdges,
      showBanner,
    ],
  );

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) || null,
    [nodes, selectedNodeId],
  );

  // Highlight incoming & outgoing edges of the currently selected node
  const displayEdges = useMemo(() => {
    if (!selectedNodeId) return edges;
    return edges.map((e) => {
      if (e.animated) return e;
      const isConnected =
        e.source === selectedNodeId || e.target === selectedNodeId;
      if (!isConnected) return e;
      return {
        ...e,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 14,
          height: 14,
          color: "var(--mac-blue)",
        },
        style: {
          ...e.style,
          stroke: "var(--mac-blue)",
          strokeWidth: 2,
        },
      };
    });
  }, [edges, selectedNodeId]);

  const nodeActions = useMemo(
    () => ({
      layoutDirection,
      runtimeMap,
      statusMap,
      validationMap: validationByNode,
      connectingFrom,
      onDuplicate: (id: string) => handleDuplicate(id),
      onToggleDisable: handleToggleDisable,
      onDelete: handleDeleteNode,
      onOpenQuickAppend: (
        sourceNodeId: string,
        anchor: { x: number; y: number },
      ) => {
        setWfDropdownOpen(false);
        setQuickAppendTarget({ sourceNodeId, x: anchor.x, y: anchor.y });
      },
      onDropFilesToNode: (nodeId: string, droppedFiles: File[]) => {
        void handleDropFilesToNode(nodeId, droppedFiles);
      },
    }),
    [
      connectingFrom,
      handleDeleteNode,
      handleDropFilesToNode,
      handleDuplicate,
      handleToggleDisable,
      layoutDirection,
      runtimeMap,
      statusMap,
      validationByNode,
    ],
  );

  const isRunning = runSummary.status === "running";
  const engineOnline = Boolean(health);
  const missingFileIssues = useMemo(
    () => validationIssues.filter((i) => i.code === "MISSING_SOURCE_FILE"),
    [validationIssues],
  );
  const realErrorCount =
    validationIssues.filter(
      (i) => i.severity === "error" && i.code !== "MISSING_SOURCE_FILE",
    ).length +
    Object.values(runtimeMap).filter((r) => r.state === "failed").length;
  const errorCount =
    validationIssues.filter((i) => i.severity === "error").length +
    Object.values(runtimeMap).filter((r) => r.state === "failed").length;

  const wfDomainOptions: SegmentOption<StudioDomain>[] = useMemo(
    () =>
      NAV_TABS.map((tab) => ({
        id: tab.id,
        icon: tab.icon,
        label: (
          <>
            <span className="hidden min-[1420px]:inline">{tab.label}</span>
            <span className="min-[1420px]:hidden">{tab.shortLabel}</span>
          </>
        ),
      })),
    [],
  );

  return (
    <div
      data-zone-theme="workflow"
      className="wf-mac flex h-screen w-screen flex-col overflow-hidden"
    >
      {/* =================================================================
          Region 1: Unified Atelier Glass Topbar (Seamless with Other Studios)
          ================================================================= */}
      <header className="glass-topbar z-30 flex h-[54px] shrink-0 items-center justify-between gap-1.5 px-2 select-none sm:gap-2 sm:px-3 lg:gap-3 lg:px-4">
        {/* Left: Sidebar Toggle + OmniToolbox Identity + Workflow Breadcrumb */}
        <div className="flex min-w-0 shrink items-center gap-1.5 xl:flex-1">
          <button
            type="button"
            onClick={() => setLeftOpen((v) => !v)}
            className={`mac-icon-btn flex h-[32px] w-[32px] shrink-0 cursor-pointer items-center justify-center ${
              leftOpen ? "is-active" : ""
            }`}
            title={leftOpen ? "隐藏左侧工具库 ([)" : "显示左侧工具库 ([)"}
            aria-label={leftOpen ? "隐藏左侧工具库" : "显示左侧工具库"}
          >
            <PanelLeft size={15.5} strokeWidth={1.75} />
          </button>

          <span
            className="mx-0.5 hidden h-4 w-px shrink-0 md:block lg:mx-1"
            style={{ background: "var(--mac-divider)" }}
          />

          <div
            className="hidden shrink-0 items-center gap-2 px-0.5 lg:flex"
            title="OmniToolbox"
          >
            <span
              className="flex h-[24px] w-[24px] items-center justify-center rounded-[7px]"
              style={{
                background:
                  "linear-gradient(180deg, var(--cta-bg-top), var(--cta-bg-bottom))",
                color: "var(--cta-text)",
              }}
            >
              <span
                className="h-2.5 w-2.5 rounded-full border-[1.8px]"
                style={{ borderColor: "currentColor" }}
              />
            </span>
            <span
              className="hidden text-[13.5px] font-semibold tracking-[-0.015em] min-[1280px]:inline"
              style={{ color: "var(--mac-ink-1)" }}
            >
              OmniToolbox
            </span>
          </div>

          <span
            className="hidden text-[12px] min-[1280px]:inline"
            style={{ color: "var(--mac-ink-3)" }}
          >
            /
          </span>

          {/* Workflow Name & Switcher (never apply overflow-hidden here so dropdown popover stays unclipped) */}
          <div className="relative flex min-w-0 max-w-[268px] shrink items-center gap-1">
            <input
              type="text"
              value={workflowName}
              title={workflowName}
              onChange={(e) => {
                setWorkflowName(e.target.value);
                setDirty(true);
              }}
              aria-label="当前工作流名称"
              className="hidden h-[30px] w-[124px] min-w-[84px] max-w-full flex-1 truncate rounded-[8px] border border-transparent bg-transparent px-1.5 text-[13px] font-semibold transition-colors hover:border-[var(--mac-divider)] hover:bg-[var(--mac-surface)] focus:border-[var(--mac-blue)] focus:bg-[var(--mac-surface)] focus:outline-none md:block lg:w-[168px] lg:px-2 xl:w-[216px] min-[1440px]:w-[244px]"
              style={{ color: "var(--mac-ink-1)" }}
            />

            <button
              type="button"
              onClick={() => setWfDropdownOpen((v) => !v)}
              className="mac-icon-btn flex h-[28px] w-[28px] shrink-0 cursor-pointer items-center justify-center"
              title={`切换、导入导出或新建工作流（当前：${workflowName}）`}
              aria-label="切换或新建工作流"
            >
              <ChevronDown size={13.5} strokeWidth={1.8} />
            </button>

            {dirty && (
              <span
                className="ml-0.5 h-2 w-2 shrink-0 rounded-full"
                style={{ background: "var(--mac-orange)" }}
                title="有未保存的更改"
              />
            )}

            {wfDropdownOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setWfDropdownOpen(false)}
                />
                <div
                  className="absolute top-[36px] left-0 z-40 w-[292px] overflow-hidden rounded-[10px] p-1.5"
                  style={{
                    background: "var(--mac-surface)",
                    border: "1px solid var(--mac-border)",
                    boxShadow: "var(--mac-popover-shadow)",
                  }}
                >
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={handleCreateBlank}
                      className="flex cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-left text-[11.5px] font-medium transition-colors hover:bg-[var(--mac-blue-soft)]"
                      style={{ color: "var(--mac-blue)" }}
                    >
                      <Plus size={13} strokeWidth={2} />
                      新建空白流
                    </button>
                    <button
                      type="button"
                      onClick={handleDuplicateWorkflow}
                      className="flex cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-left text-[11.5px] font-medium transition-colors hover:bg-[var(--mac-hover)]"
                      style={{ color: "var(--mac-ink-1)" }}
                    >
                      <CopyPlus size={12.5} strokeWidth={1.85} />
                      另存为副本
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setWfDropdownOpen(false);
                        jsonImportInputRef.current?.click();
                      }}
                      className="flex cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-left text-[11.5px] font-medium transition-colors hover:bg-[var(--mac-hover)]"
                      style={{ color: "var(--mac-ink-1)" }}
                    >
                      <FileUp size={12.5} strokeWidth={1.85} />
                      导入 JSON
                    </button>
                    <button
                      type="button"
                      onClick={handleExportWorkflow}
                      className="flex cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-left text-[11.5px] font-medium transition-colors hover:bg-[var(--mac-hover)]"
                      style={{ color: "var(--mac-ink-1)" }}
                    >
                      <FileDown size={12.5} strokeWidth={1.85} />
                      导出分享
                    </button>
                  </div>

                  <div
                    className="my-1.5 h-px"
                    style={{ background: "var(--mac-divider)" }}
                  />
                  <div
                    className="px-2 pb-1 text-[10.5px] font-semibold"
                    style={{ color: "var(--mac-ink-3)" }}
                  >
                    已保存工作流 ({savedList.length})
                  </div>
                  <div className="max-h-[180px] space-y-0.5 overflow-y-auto">
                    {savedList.map((wf) => {
                      const isCur = wf.id === activeWorkflowId;
                      return (
                        <div
                          key={wf.id}
                          className="group flex items-center justify-between gap-1 rounded-[6px] px-2 py-1.5 transition-colors hover:bg-[var(--mac-hover)]"
                          style={{
                            background: isCur
                              ? "var(--mac-blue-soft)"
                              : undefined,
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => handleSwitchWorkflow(wf)}
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left"
                          >
                            <span className="w-3.5 shrink-0">
                              {isCur && (
                                <Check
                                  size={12.5}
                                  strokeWidth={2.2}
                                  style={{ color: "var(--mac-blue)" }}
                                />
                              )}
                            </span>
                            <span
                              className="truncate text-[12px]"
                              style={{
                                color: isCur
                                  ? "var(--mac-blue)"
                                  : "var(--mac-ink-1)",
                                fontWeight: isCur ? 600 : 400,
                              }}
                            >
                              {wf.name}
                            </span>
                            <span
                              className="tabular-nums ml-auto shrink-0 text-[10px]"
                              style={{ color: "var(--mac-ink-3)" }}
                            >
                              {wf.nodes.length} 步
                            </span>
                          </button>
                          {savedList.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteWorkflow(wf.id)}
                              className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[5px] opacity-0 hover:bg-[var(--mac-red-soft)] hover:text-[#E5484D] group-hover:opacity-100"
                              style={{ color: "var(--mac-ink-2)" }}
                              title="删除工作流"
                            >
                              <Trash2 size={11.5} strokeWidth={1.7} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div
                    className="my-1.5 h-px"
                    style={{ background: "var(--mac-divider)" }}
                  />
                  <div
                    className="px-2 pb-1 text-[10.5px] font-semibold"
                    style={{ color: "var(--mac-ink-3)" }}
                  >
                    从内置模板快速开始
                  </div>
                  <div className="max-h-[152px] space-y-0.5 overflow-y-auto">
                    {BUILTIN_WORKFLOWS.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleUseBuiltinTemplate(tpl)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--mac-hover)]"
                        title={tpl.description}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          {tpl.starter && (
                            <span
                              className="shrink-0 rounded-full px-1.5 py-[0.5px] text-[9.5px] font-semibold"
                              style={{
                                background: "var(--mac-green-soft)",
                                color: "var(--mac-green)",
                              }}
                            >
                              入门
                            </span>
                          )}
                          <span
                            className="truncate text-[11.5px] font-medium"
                            style={{ color: "var(--mac-ink-1)" }}
                          >
                            {tpl.name}
                          </span>
                        </span>
                        <span
                          className="tabular-nums shrink-0 text-[10px]"
                          style={{ color: "var(--mac-ink-3)" }}
                        >
                          {tpl.nodes.length} 节点
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Center: Unified Atelier Pill Workspace Switcher */}
        <div className="flex min-w-0 shrink justify-center overflow-hidden">
          <SegmentedControl
            size="md"
            options={wfDomainOptions}
            value={domain}
            onChange={(nextDomain) => setDomain(nextDomain)}
          />
        </div>

        {/* Right: Clearly Grouped Toolbar Controls (Edit | Save & Run | View) */}
        <div className="flex shrink-0 items-center justify-end gap-1 lg:gap-1.5 xl:flex-1">
          {/* Edit & Search Group */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSpotlightOpen(true)}
              className="mac-icon-btn hidden h-[32px] w-[32px] cursor-pointer items-center justify-center gap-1.5 text-[12px] font-medium sm:inline-flex min-[1460px]:w-auto min-[1460px]:px-2.5"
              title="全局搜索 (Ctrl + K)"
              aria-label="全局搜索"
            >
              <Search size={14} strokeWidth={1.75} />
              <span className="hidden min-[1460px]:inline">搜索</span>
            </button>

            <button
              type="button"
              disabled={past.length === 0 || isRunning}
              onClick={handleUndo}
              className="mac-icon-btn hidden h-[32px] w-[32px] cursor-pointer items-center justify-center md:flex"
              title="撤销 (Ctrl + Z)"
              aria-label="撤销"
            >
              <Undo2 size={14.5} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              disabled={future.length === 0 || isRunning}
              onClick={handleRedo}
              className="mac-icon-btn hidden h-[32px] w-[32px] cursor-pointer items-center justify-center md:flex"
              title="重做 (Ctrl + Shift + Z)"
              aria-label="重做"
            >
              <Redo2 size={14.5} strokeWidth={1.75} />
            </button>
          </div>

          <span
            className="mx-0.5 hidden h-4 w-px lg:block"
            style={{ background: "var(--mac-divider)" }}
          />

          {/* Primary & Secondary Action Group */}
          <div className="flex items-center gap-1 lg:gap-1.5">
            <button
              type="button"
              onClick={handleSaveWorkflow}
              className="mac-push-btn inline-flex h-[32px] cursor-pointer items-center gap-1 px-2 text-[12px] font-medium whitespace-nowrap xl:gap-1.5 xl:px-3"
              title="保存当前工作流"
            >
              <Save size={13.5} strokeWidth={1.75} />
              <span className="hidden xl:inline">保存</span>
              {dirty && (
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: "var(--mac-orange)" }}
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => void executePipeline()}
              className="mac-primary-btn inline-flex h-[32px] cursor-pointer items-center gap-1 px-2.5 text-[12px] font-semibold whitespace-nowrap sm:px-3 sm:text-[12.5px] lg:gap-1.5 lg:px-3.5"
              style={
                isRunning
                  ? {
                      background: "var(--mac-red)",
                      borderColor: "var(--mac-red)",
                      color: "#ffffff",
                      boxShadow: "0 2px 6px rgba(180, 83, 60, 0.32)",
                    }
                  : undefined
              }
              title={isRunning ? "停止当前执行" : "校验并运行工作流"}
            >
              {isRunning ? (
                <>
                  <Square size={10.5} fill="currentColor" strokeWidth={0} />
                  <span>停止</span>
                </>
              ) : (
                <>
                  <Play size={11.5} fill="currentColor" strokeWidth={0} />
                  <span>运行</span>
                </>
              )}
            </button>
          </div>

          <span
            className="mx-0.5 h-4 w-px"
            style={{ background: "var(--mac-divider)" }}
          />

          {/* Appearance, Settings & Inspector Panel Group */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleDarkMode}
              className="mac-icon-btn flex h-[32px] w-[32px] cursor-pointer items-center justify-center"
              title={darkMode ? "切换为浅色模式" : "切换为暗色模式"}
              aria-label={darkMode ? "切换为浅色模式" : "切换为暗色模式"}
            >
              {darkMode ? (
                <Sun size={15} strokeWidth={1.75} />
              ) : (
                <Moon size={15} strokeWidth={1.75} />
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveZone("settings")}
              className="mac-icon-btn flex h-[32px] w-[32px] cursor-pointer items-center justify-center"
              title="偏好与引擎设置"
              aria-label="偏好与引擎设置"
            >
              <SlidersHorizontal size={15} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => setRightOpen((v) => !v)}
              className={`mac-icon-btn flex h-[32px] w-[32px] cursor-pointer items-center justify-center ${
                rightOpen ? "is-active" : ""
              }`}
              title={rightOpen ? "隐藏右侧检查器 (])" : "显示右侧检查器 (])"}
              aria-label={rightOpen ? "隐藏右侧检查器" : "显示右侧检查器"}
            >
              <PanelRight size={15.5} strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </header>

      {/* =================================================================
          Unified Continuous 3-Column Application Body
          ================================================================= */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Finder-Style Tool Library */}
        <WorkflowPalette
          open={leftOpen}
          onQuickAdd={handleQuickAdd}
          onDragToolChange={(def) => {
            setDraggingTool(def);
            if (!def) setDragCursorPos(null);
          }}
          savedList={savedList}
          activeWorkflowId={activeWorkflowId}
          onSwitchWorkflow={handleSwitchWorkflow}
          onCreateBlank={handleCreateBlank}
          onImportWorkflow={() => jsonImportInputRef.current?.click()}
          onDeleteWorkflow={handleDeleteWorkflow}
        />

        {/* Center Column: Docked Canvas Toolbar + Calm Canvas + Resizable Bottom Execution Console */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Canvas Control Toolbar (Segmented Layout Direction + Secondary Buttons) */}
          <div
            className="no-scrollbar flex h-[40px] shrink-0 items-center justify-between gap-2 overflow-x-auto px-3 select-none"
            style={{
              background: "var(--mac-subbar-bg)",
              borderBottom: "1px solid var(--mac-divider)",
            }}
          >
            <div className="flex shrink-0 items-center gap-2">
              {/* Segmented Control for Layout Direction */}
              <div
                role="group"
                aria-label="流程方向切换"
                className="mac-segmented flex shrink-0 items-center"
              >
                <button
                  type="button"
                  onClick={() => handleAutoLayout("TB")}
                  className={`mac-segmented-item inline-flex h-[24px] shrink-0 cursor-pointer items-center gap-1 px-2.5 text-[11.5px] whitespace-nowrap ${
                    layoutDirection === "TB"
                      ? "is-active font-semibold"
                      : "font-medium"
                  }`}
                  title="切换为竖向流程布局（自上而下）"
                >
                  <ArrowDown
                    size={11.5}
                    strokeWidth={2}
                    style={{
                      color:
                        layoutDirection === "TB"
                          ? "var(--mac-blue)"
                          : "var(--mac-ink-2)",
                    }}
                  />
                  <span>竖向</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleAutoLayout("LR")}
                  className={`mac-segmented-item inline-flex h-[24px] shrink-0 cursor-pointer items-center gap-1 px-2.5 text-[11.5px] whitespace-nowrap ${
                    layoutDirection === "LR"
                      ? "is-active font-semibold"
                      : "font-medium"
                  }`}
                  title="切换为横向流程布局（自左而右）"
                >
                  <ArrowRight
                    size={11.5}
                    strokeWidth={2}
                    style={{
                      color:
                        layoutDirection === "LR"
                          ? "var(--mac-blue)"
                          : "var(--mac-ink-2)",
                    }}
                  />
                  <span>横向</span>
                </button>
              </div>

              <span
                className="h-4 w-px shrink-0"
                style={{ background: "var(--mac-divider)" }}
              />

              {/* Distinct Secondary Buttons for Auto Layout & Fit to View */}
              <button
                type="button"
                onClick={() => handleAutoLayout()}
                className="mac-push-btn inline-flex h-[28px] shrink-0 cursor-pointer items-center gap-1.5 px-2.5 text-[11.5px] font-medium whitespace-nowrap"
                title="按图谱关系自动整理节点位置"
              >
                <LayoutGrid size={12.5} strokeWidth={1.8} />
                <span>自动排版</span>
              </button>

              <button
                type="button"
                onClick={() => fitGraphToCanvas(200)}
                className="mac-push-btn inline-flex h-[28px] shrink-0 cursor-pointer items-center gap-1.5 px-2.5 text-[11.5px] font-medium whitespace-nowrap"
                title="适配画布视野"
              >
                <Maximize2 size={12} strokeWidth={1.8} />
                <span className="hidden sm:inline">适配视野</span>
              </button>

              {/* Contextual Multi-Selection Alignment Tools */}
              {selectedCount >= 2 && (
                <>
                  <span
                    className="h-4 w-px"
                    style={{ background: "var(--mac-divider)" }}
                  />
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleAlignNodes("align-left")}
                      className="mac-icon-btn flex h-[28px] w-[28px] cursor-pointer items-center justify-center"
                      title="左对齐选中节点"
                      aria-label="左对齐选中节点"
                    >
                      <AlignStartVertical size={13} strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAlignNodes("align-center-x")}
                      className="mac-icon-btn flex h-[28px] w-[28px] cursor-pointer items-center justify-center"
                      title="水平居中对齐"
                      aria-label="水平居中对齐"
                    >
                      <AlignCenterVertical size={13} strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAlignNodes("align-top")}
                      className="mac-icon-btn flex h-[28px] w-[28px] cursor-pointer items-center justify-center"
                      title="顶端对齐"
                      aria-label="顶端对齐"
                    >
                      <AlignStartHorizontal size={13} strokeWidth={1.75} />
                    </button>
                    {selectedCount >= 3 && (
                      <button
                        type="button"
                        onClick={() => handleAlignNodes("distribute-v")}
                        className="mac-icon-btn flex h-[28px] w-[28px] cursor-pointer items-center justify-center"
                        title="垂直等距分布"
                        aria-label="垂直等距分布"
                      >
                        <AlignVerticalSpaceAround size={13} strokeWidth={1.75} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleCreateGroupFromSelection}
                      className="mac-push-btn ml-1 inline-flex h-[28px] cursor-pointer items-center gap-1.5 px-2.5 text-[11.5px] font-medium whitespace-nowrap"
                      style={{ color: "var(--mac-blue)" }}
                      title="将当前选中的节点编入一个阶段视觉分组"
                    >
                      <FolderKanban size={12.5} strokeWidth={1.85} />
                      <span>编为分组</span>
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11.5px]">
              {selectedCount >= 2 && (
                <span
                  className="tabular-nums rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    background: "var(--mac-control-bg)",
                    color: "var(--mac-ink-2)",
                  }}
                >
                  已选 {selectedCount} 节点
                </span>
              )}
              {showValidationOnNodes && errorCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab("errors");
                    setConsoleOpen(true);
                  }}
                  className="inline-flex h-[26px] cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 text-[11.5px] font-semibold transition-opacity hover:opacity-85"
                  style={{
                    background: "var(--mac-red-soft)",
                    color: "var(--mac-red)",
                    border: "1px solid rgba(229, 72, 77, 0.25)",
                  }}
                  title="在底部控制台中查看并定位问题"
                >
                  <AlertCircle size={12.5} strokeWidth={1.9} />
                  <span>{errorCount} 项待修复</span>
                </button>
              )}
              {runSummary.status === "success" && (
                <button
                  type="button"
                  onClick={() => {
                    setConsoleTab("outputs");
                    setConsoleOpen(true);
                  }}
                  className="tabular-nums inline-flex h-[26px] cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 text-[11.5px] font-semibold transition-opacity hover:opacity-85"
                  style={{
                    background: "var(--mac-green-soft)",
                    color: "var(--mac-green)",
                    border: "1px solid rgba(48, 164, 108, 0.26)",
                  }}
                  title="查看本次执行输出文件"
                >
                  <CheckCircle2 size={12.5} strokeWidth={1.9} />
                  <span>
                    已完成 ({runSummary.completed} 节点
                    {runSummary.totalElapsedSec !== undefined
                      ? ` · ${runSummary.totalElapsedSec}s`
                      : ""}
                    )
                  </span>
                </button>
              )}
            </div>
          </div>

          <section
            ref={canvasWrapRef}
            className="wf-canvas-shell relative min-h-0 flex-1 overflow-hidden"
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
          >
            {/* Active Drag-Over Drop Zone Highlight + Live Placement Node Silhouette */}
            {(draggingTool || dragCursorPos) && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-2 z-20 rounded-[10px] transition-opacity duration-150"
                style={{
                  border: "1.5px dashed var(--mac-blue)",
                  background: "rgba(0, 122, 255, 0.03)",
                }}
              >
                {dragCursorPos && (
                  <div
                    className="absolute flex h-[86px] w-[212px] -translate-x-1/2 -translate-y-1/2 flex-col justify-between rounded-[9px] p-3"
                    style={{
                      left: dragCursorPos.x - 8,
                      top: dragCursorPos.y - 8,
                      background: "var(--mac-surface)",
                      border: "1.5px dashed var(--mac-blue)",
                      opacity: 0.78,
                      boxShadow: "0 8px 20px rgba(0, 122, 255, 0.14)",
                    }}
                  >
                    <div
                      className="truncate text-[12.5px] font-semibold"
                      style={{ color: "var(--mac-blue)" }}
                    >
                      {draggingTool ? `放置「${draggingTool.title}」` : "松开鼠标放置节点"}
                    </div>
                    <div
                      className="truncate text-[10.5px]"
                      style={{ color: "var(--mac-ink-3)" }}
                    >
                      {draggingTool?.shortDesc || "将在此位置创建节点"}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Active OS Local File Drop Overlay on Canvas */}
            {canvasFileDragActive && !draggingTool && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-[12px] transition-opacity duration-150"
                style={{
                  border: "2px dashed var(--mac-blue)",
                  background: "var(--mac-blue-soft)",
                }}
              >
                <div
                  className="inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-semibold shadow-sm"
                  style={{
                    background: "var(--mac-surface)",
                    border: "1px solid var(--mac-blue)",
                    color: "var(--mac-blue)",
                  }}
                >
                  <Upload size={14} strokeWidth={2} />
                  <span>松手将文件直接导入工作流（自动匹配空输入节点或新建输入节点）</span>
                </div>
              </div>
            )}

            {/* Empty-Canvas First-Time Onboarding Prompt (only when 0 nodes) */}
            {nodes.length === 0 && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
                <div
                  className="flex max-w-[360px] flex-col items-center gap-2 rounded-[10px] px-6 py-5 text-center"
                  style={{
                    background: "var(--mac-surface)",
                    border: "1px dashed var(--mac-border-strong)",
                    boxShadow: "var(--mac-node-shadow)",
                  }}
                >
                  <Workflow
                    size={22}
                    strokeWidth={1.65}
                    style={{ color: "var(--mac-blue)" }}
                  />
                  <div
                    className="text-[13px] font-semibold"
                    style={{ color: "var(--mac-ink-1)" }}
                  >
                    从左侧工具库拖入工具，开始构建工作流。
                  </div>
                  <div
                    className="text-[11.5px]"
                    style={{ color: "var(--mac-ink-3)" }}
                  >
                    拖拽节点到画布任意位置，或单击工具快速添加。
                  </div>
                </div>
              </div>
            )}
            {/* Quiet Non-Occluding Action / Validation Banner (docked cleanly at bottom-center) */}
            {banner && (
              <div
                className="animate-float-in absolute bottom-14 left-1/2 z-30 flex max-w-[min(520px,calc(100%-32px))] -translate-x-1/2 items-center gap-2 rounded-full px-3.5 py-1.5 text-[12px]"
                style={{
                  background: "var(--mac-surface)",
                  border: "1px solid var(--mac-border)",
                  boxShadow: "var(--mac-popover-shadow)",
                  color: "var(--mac-ink-1)",
                }}
              >
                {banner.tone === "error" || banner.tone === "warning" ? (
                  <AlertCircle
                    size={13.5}
                    strokeWidth={1.8}
                    className="shrink-0"
                    style={{
                      color:
                        banner.tone === "error"
                          ? "var(--mac-red)"
                          : "var(--mac-orange)",
                    }}
                  />
                ) : (
                  <CheckCircle2
                    size={13.5}
                    strokeWidth={1.8}
                    className="shrink-0"
                    style={{
                      color:
                        banner.tone === "success"
                          ? "var(--mac-green)"
                          : "var(--mac-blue)",
                    }}
                  />
                )}
                <span className="leading-snug">{banner.text}</span>
                <button
                  type="button"
                  onClick={() => setBanner(null)}
                  className="mac-tb-btn ml-1 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center"
                  title="关闭提示"
                >
                  <X size={12} strokeWidth={1.7} />
                </button>
              </div>
            )}

            {/* Bottom-Left Tactile Zoom Controls */}
            <div
              className="absolute bottom-3 left-3 z-20 flex h-[34px] items-center gap-1 rounded-[8px] px-1.5 select-none"
              style={{
                background: "var(--mac-surface)",
                border: "1px solid var(--mac-border)",
                boxShadow: "0 2px 8px rgba(15, 23, 42, 0.08)",
              }}
            >
              <button
                type="button"
                onClick={() => rf.zoomOut({ duration: 150 })}
                className="mac-tb-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center"
                title="缩小画布"
                aria-label="缩小画布"
              >
                <Minus size={13} strokeWidth={1.8} />
              </button>
              <span
                className="tabular-nums min-w-[40px] text-center text-[11.5px] font-semibold"
                style={{ color: "var(--mac-ink-1)" }}
              >
                {zoomPct}%
              </span>
              <button
                type="button"
                onClick={() => rf.zoomIn({ duration: 150 })}
                className="mac-tb-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center"
                title="放大画布"
                aria-label="放大画布"
              >
                <Plus size={13} strokeWidth={1.8} />
              </button>

              <span
                className="mx-0.5 h-3.5 w-px"
                style={{ background: "var(--mac-divider)" }}
              />

              <button
                type="button"
                onClick={() => {
                  rf.setViewport({ x: 80, y: 40, zoom: 1 }, { duration: 180 });
                  setZoomPct(100);
                }}
                className="mac-tb-btn inline-flex h-[26px] cursor-pointer items-center gap-1 px-2 text-[11px] font-medium"
                title="重置缩放为 100%"
              >
                <RotateCcw size={11} strokeWidth={1.75} />
                <span>100%</span>
              </button>
            </div>

            {/* React Flow Calm Vertical-First Visual Canvas */}
            <NodeActionsContext.Provider value={nodeActions}>
              <ReactFlow
                nodes={nodes}
                edges={displayEdges}
                nodeTypes={NODE_TYPES}
                onNodesChange={(changes) => {
                  const removed = changes.getByType("remove").map((c) => c.id);
                  if (removed.length > 0) {
                    invalidateNodesAndDescendants(removed, edgesRef.current);
                  }
                  onNodesChange(changes);
                }}
                onEdgesChange={(changes) => {
                  const removedTargets: string[] = [];
                  for (const c of changes.getByType("remove")) {
                    const edge = edgesRef.current.find((e) => e.id === c.id);
                    if (edge) removedTargets.push(edge.target);
                  }
                  if (removedTargets.length > 0) {
                    invalidateNodesAndDescendants(removedTargets, edgesRef.current);
                  }
                  onEdgesChange(changes);
                }}
                onConnect={onConnect}
                onReconnect={onReconnect}
                edgesReconnectable
                onConnectStart={onConnectStart}
                onConnectEnd={onConnectEnd}
                onNodeDragStart={() => pushHistory()}
                onNodeClick={(_, node) => {
                  setSelectedNodeId(node.id);
                  setRightOpen(true);
                  setQuickAppendTarget(null);
                }}
                onPaneClick={() => {
                  setSelectedNodeId(null);
                  setWfDropdownOpen(false);
                  setQuickAppendTarget(null);
                }}
                onMove={(_, viewport: Viewport) => {
                  setZoomPct(Math.round(viewport.zoom * 100));
                }}
                minZoom={0.25}
                maxZoom={2.0}
                zoomOnScroll
                panOnScroll={false}
                panOnDrag
                selectionOnDrag={false}
                selectionKeyCode="Shift"
                deleteKeyCode={null}
                proOptions={{ hideAttribution: true }}
                defaultEdgeOptions={{
                  type: "default",
                }}
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={36}
                  size={1.25}
                  color={
                    darkMode
                      ? "rgba(255, 255, 255, 0.09)"
                      : "rgba(15, 23, 42, 0.11)"
                  }
                />

                {/* Non-invasive Visual Stage Group Frames */}
                <StageGroupsOverlay
                  groups={groups}
                  nodes={nodes}
                  darkMode={darkMode}
                  onSelectGroupNodes={handleSelectGroupNodes}
                  onRenameGroup={handleRenameGroup}
                  onCycleGroupColor={handleCycleGroupColor}
                  onRemoveGroup={handleRemoveGroup}
                />

                {/* P1: Enhanced Collapsible & Hover-Peek Navigable MiniMap */}
                <div
                  data-workflow-minimap="true"
                  className="pointer-events-auto absolute right-3 bottom-3 z-20 flex flex-col items-end"
                  onMouseEnter={() => {
                    if (!minimapOpen) setMinimapPeek(true);
                  }}
                  onMouseLeave={() => setMinimapPeek(false)}
                >
                  {(minimapOpen || minimapPeek) && (
                    <div
                      className="overflow-hidden rounded-[8px]"
                      style={{
                        background: "var(--mac-surface)",
                        border: "1px solid var(--mac-border)",
                        boxShadow: "0 4px 14px rgba(15, 23, 42, 0.12)",
                        marginBottom: minimapOpen ? 0 : 6,
                      }}
                    >
                      <div
                        className="flex h-[24px] items-center justify-between px-2 text-[10.5px] select-none"
                        style={{
                          background: "var(--mac-subbar-bg)",
                          borderBottom: "1px solid var(--mac-divider)",
                          color: "var(--mac-ink-2)",
                        }}
                      >
                        <span className="inline-flex items-center gap-1 font-medium">
                          <MapIcon size={11} strokeWidth={1.8} />
                          <span>小地图导航</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setMinimapOpen((v) => !v);
                            setMinimapPeek(false);
                          }}
                          className="mac-tb-btn flex h-4 w-4 cursor-pointer items-center justify-center"
                          title={minimapOpen ? "折叠小地图" : "固定展开小地图"}
                          aria-label={minimapOpen ? "折叠小地图" : "固定展开小地图"}
                        >
                          <ChevronDown
                            size={12}
                            strokeWidth={2}
                            className={minimapOpen ? "" : "rotate-180"}
                          />
                        </button>
                      </div>
                      <MiniMap
                        pannable
                        zoomable
                        className="mac-minimap !static !m-0"
                        style={{
                          width: 156,
                          height: 96,
                        }}
                        bgColor={
                          darkMode
                            ? "rgba(10, 132, 255, 0.16)"
                            : "rgba(0, 122, 255, 0.11)"
                        }
                        maskColor={
                          darkMode
                            ? "rgba(22, 23, 27, 0.78)"
                            : "rgba(241, 243, 247, 0.82)"
                        }
                        maskStrokeColor={darkMode ? "#6DB39A" : "#2D6652"}
                        maskStrokeWidth={2.5}
                        nodeColor={(n) => {
                          const def = NODE_DEF_MAP[String(n.data?.kind || "")];
                          if (!def) return "#C7C7CC";
                          const style = CATEGORY_STYLES[def.category];
                          return darkMode
                            ? style.darkMinimapColor
                            : style.minimapColor;
                        }}
                      />
                    </div>
                  )}

                  {!minimapOpen && (
                    <button
                      type="button"
                      onClick={() => {
                        setMinimapOpen(true);
                        setMinimapPeek(false);
                      }}
                      className="mac-push-btn inline-flex h-[30px] cursor-pointer items-center gap-1.5 px-2.5 text-[11px] font-medium"
                      title="展开画布小地图（悬停可快速预览）"
                    >
                      <MapIcon size={12.5} strokeWidth={1.8} />
                      <span>小地图</span>
                    </button>
                  )}
                </div>
              </ReactFlow>
            </NodeActionsContext.Provider>
          </section>

          {/* Collapsible Bottom Execution Console (Xcode Debug Area / VS Code Panel) */}
          <ExecutionConsole
            open={consoleOpen}
            activeTab={consoleTab}
            onTabChange={setConsoleTab}
            onClose={() => setConsoleOpen(false)}
            onClearLogs={() => setLogs([])}
            runSummary={runSummary}
            logs={logs}
            nodes={nodes}
            runtimeMap={runtimeMap}
            validationIssues={validationIssues}
            artifacts={artifacts}
            onFocusNode={focusNode}
            onRetryNode={(id) => void executePipeline(id)}
            onPreviewFile={(file) => setQuickLookFile(file)}
            onHeightSettled={() =>
              fitGraphToCanvas(180, undefined, { minZoom: 0.65 })
            }
          />
        </div>

        {/* Right: Xcode-Style Property Inspector + Node Previews */}
        <WorkflowInspector
          open={rightOpen}
          node={selectedNode}
          allNodes={nodes}
          edges={edges}
          runtimeMap={runtimeMap}
          statusMap={statusMap}
          validationIssues={validationIssues}
          layoutDirection={layoutDirection}
          onChangeLayoutDirection={(dir) => handleAutoLayout(dir)}
          workflowName={workflowName}
          workflowDesc={workflowDesc}
          onChangeWorkflowName={(val) => {
            setWorkflowName(val);
            setDirty(true);
          }}
          onChangeWorkflowDesc={(val) => {
            setWorkflowDesc(val);
            setDirty(true);
          }}
          onSelectNode={focusNode}
          onUpdateLabel={handleUpdateLabel}
          onUpdateParam={handleUpdateParam}
          onUpdateParamsBatch={handleUpdateParamsBatch}
          onUpdateNotes={handleUpdateNotes}
          onToggleDisable={handleToggleDisable}
          onDuplicate={(id) => handleDuplicate(id)}
          onDelete={handleDeleteNode}
          onTestSingleNode={(id) => void handleTestSingleNode(id)}
          onRunUpstream={(id) => void handleRunUpstream(id)}
          onOpenTrimModal={(nodeId, file, sourceHint) =>
            setTrimModalTarget({ nodeId, file, sourceHint })
          }
          isWorkflowRunning={isRunning}
          onReorderIncomingEdge={handleReorderIncomingEdge}
          onQuickLookFile={(file) => setQuickLookFile(file)}
          onExportWorkflow={handleExportWorkflow}
          onImportWorkflow={() => jsonImportInputRef.current?.click()}
          onDuplicateWorkflow={handleDuplicateWorkflow}
        />
      </div>

      {/* =================================================================
          Logically Grouped Native macOS Status Bar (30px)
          Left: Engine | Console Toggle | Execution State | Save State | Nodes & Edges
          Right: Layout Direction | Canvas Hint | Zoom %
          ================================================================= */}
      <footer
        className="flex h-[30px] shrink-0 items-center justify-between gap-3 px-3 text-[11.5px] select-none"
        style={{
          background: "var(--mac-statusbar-bg)",
          borderTop: "1px solid var(--mac-divider)",
          color: "var(--mac-ink-2)",
        }}
      >
        <div className="tabular-nums flex items-center gap-2.5">
          {/* 1. Local Engine Status */}
          <span
            className="inline-flex items-center gap-1.5 font-medium"
            style={{
              color: engineOnline
                ? "var(--mac-green)"
                : healthStatusKind === "unpaired"
                  ? "var(--mac-orange)"
                  : "var(--mac-red)",
            }}
            title={
              healthStatusKind === "unpaired"
                ? "当前浏览器预览页未配对，请在启动器终端输入 p 并回车"
                : undefined
            }
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{
                background: engineOnline
                  ? "var(--mac-green)"
                  : healthStatusKind === "unpaired"
                    ? "var(--mac-orange)"
                    : "var(--mac-red)",
              }}
            />
            <span>
              {engineOnline
                ? "引擎已连接"
                : healthStatusKind === "unpaired"
                  ? "预览未配对（按 p）"
                  : "引擎离线"}
            </span>
          </span>

          <span
            className="h-3.5 w-px"
            style={{ background: "var(--mac-divider)" }}
          />

          {/* 2. Console Toggle */}
          <button
            type="button"
            onClick={() => setConsoleOpen((v) => !v)}
            className="inline-flex h-[22px] cursor-pointer items-center gap-1.5 rounded-[5px] px-2 text-[11.5px] font-medium transition-colors"
            style={{
              background: consoleOpen
                ? "var(--mac-surface)"
                : "var(--mac-control-bg)",
              border: consoleOpen
                ? "1px solid var(--mac-border)"
                : "1px solid transparent",
              color: consoleOpen ? "var(--mac-blue)" : "var(--mac-ink-1)",
              boxShadow: consoleOpen
                ? "0 0.5px 1.5px rgba(15, 23, 42, 0.08)"
                : "none",
            }}
            title={consoleOpen ? "收起底部执行控制台" : "展开底部执行控制台"}
          >
            <Terminal size={11.5} strokeWidth={1.85} />
            <span>控制台</span>
            {(realErrorCount > 0 || (showValidationOnNodes && errorCount > 0)) && (
              <span
                className="rounded-full px-1.5 text-[10px] font-semibold"
                style={{
                  background: "var(--mac-red-soft)",
                  color: "var(--mac-red)",
                }}
              >
                {showValidationOnNodes ? errorCount : realErrorCount}
              </span>
            )}
            {realErrorCount === 0 &&
              !showValidationOnNodes &&
              missingFileIssues.length > 0 &&
              artifacts.length === 0 && (
                <span
                  className="rounded-full px-1.5 text-[10px] font-medium"
                  style={{
                    background: "var(--mac-orange-soft)",
                    color: "var(--mac-orange)",
                  }}
                  title={`尚有 ${missingFileIssues.length} 个输入节点等待导入本地文件`}
                >
                  待导入 {missingFileIssues.length}
                </span>
              )}
            {realErrorCount === 0 &&
              !(showValidationOnNodes && errorCount > 0) &&
              artifacts.length > 0 && (
                <span
                  className="rounded-full px-1.5 text-[10px] font-semibold"
                  style={{
                    background: "var(--mac-green-soft)",
                    color: "var(--mac-green)",
                  }}
                >
                  {artifacts.length}
                </span>
              )}
          </button>

          {/* 3. Execution State (never show contradictory "就绪" when engine is offline/unpaired) */}
          {(engineOnline || runSummary.status !== "idle") && (
            <>
              <span
                className="hidden h-3.5 w-px md:block"
                style={{ background: "var(--mac-divider)" }}
              />
              <span
                className="hidden font-medium md:inline"
                style={{
                  color:
                    runSummary.status === "running"
                      ? "var(--mac-blue)"
                      : runSummary.status === "success"
                        ? "var(--mac-green)"
                        : runSummary.status === "failed"
                          ? "var(--mac-red)"
                          : runSummary.status === "cancelled"
                            ? "var(--mac-orange)"
                            : "var(--mac-ink-2)",
                }}
              >
                {runSummary.status === "running"
                  ? "正在执行"
                  : runSummary.status === "success"
                    ? `已完成 (${runSummary.totalElapsedSec ?? 0}s)`
                    : runSummary.status === "failed"
                      ? "执行失败"
                      : runSummary.status === "cancelled"
                        ? "已停止"
                        : "就绪"}
              </span>
            </>
          )}

          <span
            className="hidden h-3.5 w-px sm:block"
            style={{ background: "var(--mac-divider)" }}
          />

          {/* 4. Save State */}
          <span
            className="hidden items-center gap-1 font-medium sm:inline-flex"
            style={{
              color: dirty ? "var(--mac-orange)" : "var(--mac-ink-2)",
            }}
          >
            {dirty && (
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: "var(--mac-orange)" }}
              />
            )}
            {dirty ? "未保存" : "已保存"}
          </span>

          <span
            className="hidden h-3.5 w-px sm:block"
            style={{ background: "var(--mac-divider)" }}
          />

          {/* 5. Node & Connection Counts */}
          <div className="hidden items-center gap-1.5 sm:flex">
            <span>{nodes.length} 节点</span>
            <span style={{ color: "var(--mac-ink-3)" }}>·</span>
            <span>{edges.length} 连接</span>
          </div>
        </div>

        {/* Right: Layout Direction | Concise Hint | Zoom % */}
        <div className="tabular-nums flex items-center gap-2.5">
          <span
            className="hidden font-medium md:inline"
            style={{ color: "var(--mac-ink-2)" }}
          >
            {layoutDirection === "TB" ? "竖向布局" : "横向布局"}
          </span>
          <span
            className="hidden h-3.5 w-px lg:block"
            style={{ background: "var(--mac-divider)" }}
          />
          <span
            className="hidden lg:inline"
            style={{ color: "var(--mac-ink-3)" }}
          >
            拖拽平移 · 滚轮缩放
          </span>
          <span
            className="hidden h-3.5 w-px md:block"
            style={{ background: "var(--mac-divider)" }}
          />
          <span className="font-semibold" style={{ color: "var(--mac-ink-1)" }}>
            {zoomPct}%
          </span>
        </div>
      </footer>

      {/* Hidden JSON File Input for Workflow Import */}
      <input
        ref={jsonImportInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const picked = e.target.files?.[0] || null;
          void handleImportWorkflowFile(picked);
          e.target.value = "";
        }}
      />

      {/* Quick-Append Compatible Downstream Node Menu */}
      {(() => {
        if (!quickAppendTarget) return null;
        const srcNode = nodes.find((n) => n.id === quickAppendTarget.sourceNodeId);
        const srcDef = srcNode ? NODE_DEF_MAP[srcNode.data.kind] : null;
        const srcOut =
          srcNode && srcDef
            ? getEffectiveOutputType(srcDef, srcNode.data.params || {})
            : null;
        if (!srcNode || !srcOut) return null;
        return (
          <QuickAppendMenu
            sourceLabel={srcNode.data.label || srcDef?.title || srcNode.id}
            outType={srcOut}
            anchor={{ x: quickAppendTarget.x, y: quickAppendTarget.y }}
            onSelectKind={handleQuickAppendSelect}
            onClose={() => setQuickAppendTarget(null)}
          />
        );
      })()}

      {/* Quick Look Full Preview Modal for PDF / Word / PPT / Image / Video artifacts */}
      <QuickLookModal
        file={quickLookFile}
        onClose={() => setQuickLookFile(null)}
      />

      {/* Wide-Screen Precision Audio/Video Trim Timeline Studio Modal */}
      {(() => {
        const trimNode = trimModalTarget
          ? nodes.find((n) => n.id === trimModalTarget.nodeId)
          : null;
        return (
          <TrimTimelineModal
            open={Boolean(trimModalTarget && trimNode)}
            nodeLabel={trimNode?.data.label || "精准裁剪"}
            file={trimModalTarget?.file || null}
            sourceHint={trimModalTarget?.sourceHint}
            initialStartTime={String(
              trimNode?.data.params?.startTime || "00:00:00",
            )}
            initialEndTime={String(trimNode?.data.params?.endTime || "")}
            onApply={(startTime, endTime) => {
              if (!trimModalTarget) return;
              handleUpdateParamsBatch(trimModalTarget.nodeId, {
                startTime,
                endTime,
              });
              showBanner(
                "success",
                `已更新「${trimNode?.data.label || "精准裁剪"}」区间：${startTime} — ${endTime}`,
              );
            }}
            onClose={() => setTrimModalTarget(null)}
          />
        );
      })()}
    </div>
  );
};

export const WorkflowZone: React.FC = () => {
  return (
    <ReactFlowProvider>
      <WorkflowCanvasInner />
    </ReactFlowProvider>
  );
};
