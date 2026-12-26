import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  HelpCircle,
  Image as ImageIcon,
  LayoutGrid,
  Map as MapIcon,
  Maximize2,
  Minus,
  Moon,
  MoreHorizontal,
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
import {
  isTauriRuntime,
  registerLocalPaths,
  type UploadedFile,
  uploadFiles,
} from "../api/client";
import { QuickLookModal } from "../components/preview/QuickLookModal";
import { TaskDrawer } from "../components/TaskDrawer";
import { type StudioDomain, useAppStore } from "../stores/useAppStore";
import { getEngineStatusSummary } from "../utils/engineStatus";
import {
  extractFilesFromDataTransfer,
  normalizeDroppedFile,
} from "../utils/fileDropHelpers";
import {
  prefersReducedMotion,
  useDialogFocusTrap,
} from "../utils/modalA11y";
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

const DEFAULT_EDGE_OPTIONS = {
  type: "default",
};

const PRO_OPTIONS = {
  hideAttribution: true,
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
    animated: active && !prefersReducedMotion(),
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
    icon: <FileText size={13} strokeWidth={1.65} aria-hidden="true" />,
  },
  {
    id: "image",
    label: "图片工作室",
    shortLabel: "图片",
    icon: <ImageIcon size={13} strokeWidth={1.65} aria-hidden="true" />,
  },
  {
    id: "audio",
    label: "音视频工作室",
    shortLabel: "音视频",
    icon: <AudioLines size={13} strokeWidth={1.65} aria-hidden="true" />,
  },
  {
    id: "workflow",
    label: "工作流工作室",
    shortLabel: "工作流",
    icon: <Workflow size={13} strokeWidth={1.65} aria-hidden="true" />,
  },
];

const WorkflowCanvasInner: React.FC = () => {
  const rf = useReactFlow<WorkflowNode, WorkflowEdge>();
  const canvasWrapRef = useRef<HTMLElement>(null);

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
  const [confirmDeleteWfId, setConfirmDeleteWfId] = useState<string | null>(null);
  const [docPopoverPos, setDocPopoverPos] = useState<{ left: number; top: number }>({
    left: 16,
    top: 56,
  });
  const docTitleBtnRef = useRef<HTMLButtonElement>(null);
  const docMenuRef = useRef<HTMLDivElement>(null);
  const docNameInputRef = useRef<HTMLInputElement>(null);
  const navTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const handleSaveWorkflowRef = useRef<() => void>(() => {});
  const executePipelineRef = useRef<() => void>(() => {});
  const docMenuIdPrefix = useId();
  const [quickAppendTarget, setQuickAppendTarget] = useState<{
    sourceNodeId: string;
    x: number;
    y: number;
  } | null>(null);
  const [canvasFileDragActive, setCanvasFileDragActive] = useState(false);
  const jsonImportInputRef = useRef<HTMLInputElement>(null);
  const canvasFilePickerRef = useRef<HTMLInputElement>(null);
  const canvasPickNodeIdRef = useRef<string | null>(null);
  const [canvasPickAccept, setCanvasPickAccept] = useState<string | undefined>(undefined);
  const [pendingSwitchAction, setPendingSwitchAction] = useState<{
    label: string;
    isRunning: boolean;
    run: () => void;
  } | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const mobileMoreBtnRef = useRef<HTMLButtonElement>(null);
  const shortcutsBtnRef = useRef<HTMLButtonElement>(null);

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

  // Warn before unloading window if workflow has unsaved changes
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  // Auto-dismiss quiet info/success banners so they never linger over the canvas
  useEffect(() => {
    if (!banner) return;
    if (banner.tone === "error" || banner.tone === "warning") return;
    const timer = window.setTimeout(() => setBanner(null), 4500);
    return () => window.clearTimeout(timer);
  }, [banner]);

  // Structural semantic node projection: stays reference-stable across position/drag/selection ticks
  // so 60fps dragging never re-runs DAG validation, status recomputation, or inspector/console renders.
  const semanticNodesRef = useRef<WorkflowNode[]>(nodes);
  const semanticNodes = useMemo(() => {
    const prev = semanticNodesRef.current;
    if (
      prev.length === nodes.length &&
      prev.every((n, i) => n.id === nodes[i].id && n.data === nodes[i].data)
    ) {
      return prev;
    }
    semanticNodesRef.current = nodes;
    return nodes;
  }, [nodes]);

  // Live pre-execution validation (non-destructive, includes real upstream duration check) & unified 8-state status model
  const validationIssues = useMemo(
    () => validateWorkflow(semanticNodes, edges, { runtimeMap }),
    [semanticNodes, edges, runtimeMap],
  );
  const validationByNode = useMemo(
    () => (showValidationOnNodes ? groupIssuesByNode(validationIssues) : {}),
    [showValidationOnNodes, validationIssues],
  );
  const statusMap = useMemo(
    () => computeNodeStatusMap(semanticNodes, edges, runtimeMap, validationIssues),
    [edges, semanticNodes, runtimeMap, validationIssues],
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
        extraTopPadding: 34,
        bottomLeftObstacle: { width: 196, height: 52 },
        bottomRightObstacle: minimapOpenRef.current
          ? { width: 178, height: 142 }
          : { width: 100, height: 48 },
      });
      rf.setViewport(vp, { duration: prefersReducedMotion() ? 0 : duration });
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
      () => fitGraphToCanvas(220, undefined, { minZoom: 0.45 }),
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
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSaveWorkflowRef.current();
        return;
      }
      if (mod && e.key === "Enter") {
        e.preventDefault();
        executePipelineRef.current();
        return;
      }
      if (mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setConsoleOpen((v) => !v);
        return;
      }

      if (isTypingTarget(e.target)) return;

      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "!" || e.code === "Digit1")) {
        e.preventDefault();
        fitGraphToCanvas(200);
        return;
      }
      if (e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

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
      showBanner("info", `正在向「${target.data.label}」导入 ${normalized.length} 个文件…`);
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
        showBanner("info", `正在创建输入节点并导入 ${normalized.length} 个文件…`);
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
          duration: prefersReducedMotion() ? 0 : 220,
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
  handleSaveWorkflowRef.current = handleSaveWorkflow;

  const stopActiveRun = useCallback(() => {
    const running = activeRunRef.current;
    if (!running) return;
    running.ctx.abort();
  }, []);

  const performSwitchWorkflow = useCallback(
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
      setPendingSwitchAction(null);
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

  const requestGuardedSwitch = useCallback(
    (label: string, action: () => void) => {
      const runningNow = Boolean(activeRunRef.current);
      if (!dirtyRef.current && !runningNow) {
        action();
        return;
      }
      setWfDropdownOpen(false);
      setPendingSwitchAction({
        label,
        isRunning: runningNow,
        run: action,
      });
    },
    [],
  );

  const handleSwitchWorkflow = useCallback(
    (wf: SavedWorkflow) => {
      if (wf.id === activeWorkflowIdRef.current) {
        setWfDropdownOpen(false);
        return;
      }
      requestGuardedSwitch(`切换到「${wf.name}」`, () =>
        performSwitchWorkflow(wf),
      );
    },
    [performSwitchWorkflow, requestGuardedSwitch],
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
    performSwitchWorkflow(copy);
    showBanner("success", `已另存为独立副本「${copy.name}」`);
  }, [performSwitchWorkflow, showBanner, workflowDesc]);

  const handleUseBuiltinTemplate = useCallback(
    (tpl: SavedWorkflow) => {
      const existing = savedListRef.current.find((w) => w.id === tpl.id);
      if (existing) {
        handleSwitchWorkflow(existing);
        return;
      }
      requestGuardedSwitch(`创建模板「${tpl.name}」`, () => {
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
          ...(tpl.groups
            ? { groups: tpl.groups.map((g) => ({ ...g, nodeIds: [...g.nodeIds] })) }
            : {}),
        };
        const sanitized = saveWorkflowsToStorage(localStorage, [
          fresh,
          ...savedListRef.current,
        ]);
        setSavedList(sanitized);
        performSwitchWorkflow(fresh);
        showBanner("info", `已从模板创建「${fresh.name}」`);
      });
    },
    [handleSwitchWorkflow, performSwitchWorkflow, requestGuardedSwitch, showBanner],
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
    requestGuardedSwitch("新建空白工作流", () => {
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
      performSwitchWorkflow(blank);
      showBanner("info", "已新建空白竖向工作流");
    });
  }, [performSwitchWorkflow, requestGuardedSwitch, showBanner]);

  const handleDeleteWorkflow = useCallback(
    (id: string) => {
      const prev = savedListRef.current;
      if (prev.length <= 1) return;
      const next = prev.filter((w) => w.id !== id);
      const sanitized = saveWorkflowsToStorage(localStorage, next);
      setSavedList(sanitized);
      if (id === activeWorkflowIdRef.current && sanitized[0]) {
        performSwitchWorkflow(sanitized[0]);
      }
    },
    [performSwitchWorkflow],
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
          duration: prefersReducedMotion() ? 0 : 240,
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
            message: "正在单步测试…",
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

  // Defer history setState until node drag finishes to prevent frame-0 grab stutter
  const dragStartRef = useRef<{
    snap: HistorySnapshot;
    positions: Map<string, { x: number; y: number }>;
  } | null>(null);

  const handleNodeDragStart = useCallback(() => {
    const curNodes = nodesRef.current;
    const positions = new Map<string, { x: number; y: number }>();
    for (const n of curNodes) {
      positions.set(n.id, { x: n.position.x, y: n.position.y });
    }
    dragStartRef.current = {
      snap: cloneSnapshot(
        curNodes,
        edgesRef.current,
        dirRef.current,
        groupsRef.current,
      ),
      positions,
    };
  }, []);

  const handleNodeDragStop = useCallback(() => {
    const pending = dragStartRef.current;
    dragStartRef.current = null;
    if (!pending) return;
    let moved = false;
    for (const n of nodesRef.current) {
      const prevPos = pending.positions.get(n.id);
      if (
        prevPos &&
        (Math.abs(n.position.x - prevPos.x) > 0.5 ||
          Math.abs(n.position.y - prevPos.y) > 0.5)
      ) {
        moved = true;
        break;
      }
    }
    if (!moved) return;
    const nextPast = [...pastRef.current.slice(-39), pending.snap];
    pastRef.current = nextPast;
    futureRef.current = [];
    setPast(nextPast);
    setFuture([]);
    setDirty(true);
  }, []);

  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      const removed = changes.getByType("remove").map((c) => c.id);
      if (removed.length > 0) {
        invalidateNodesAndDescendants(removed, edgesRef.current);
      }
      onNodesChange(changes);
    },
    [invalidateNodesAndDescendants, onNodesChange],
  );

  const handleEdgesChange = useCallback(
    (changes: Parameters<typeof onEdgesChange>[0]) => {
      const removedTargets: string[] = [];
      for (const c of changes.getByType("remove")) {
        const edge = edgesRef.current.find((e) => e.id === c.id);
        if (edge) removedTargets.push(edge.target);
      }
      if (removedTargets.length > 0) {
        invalidateNodesAndDescendants(removedTargets, edgesRef.current);
      }
      onEdgesChange(changes);
    },
    [invalidateNodesAndDescendants, onEdgesChange],
  );

  const handleNodeClick = useCallback((_: React.MouseEvent, node: WorkflowNode) => {
    setSelectedNodeId(node.id);
    setRightOpen(true);
    setQuickAppendTarget(null);
  }, []);

  const handlePaneClick = useCallback(() => {
    setSelectedNodeId(null);
    setWfDropdownOpen(false);
    setQuickAppendTarget(null);
  }, []);

  const handleMove = useCallback((_: unknown, viewport: Viewport) => {
    const nextPct = Math.round(viewport.zoom * 100);
    setZoomPct((prev) => (prev === nextPct ? prev : nextPct));
  }, []);

  const minimapNodeColor = useCallback(
    (n: WorkflowNode) => {
      const def = NODE_DEF_MAP[String(n.data?.kind || "")];
      if (!def) return "#C7C7CC";
      const style = CATEGORY_STYLES[def.category];
      return darkMode ? style.darkMinimapColor : style.minimapColor;
    },
    [darkMode],
  );

  const handleDragToolChange = useCallback((def: typeof draggingTool) => {
    setDraggingTool(def);
    if (!def) setDragCursorPos(null);
  }, []);

  const handleImportClick = useCallback(() => {
    jsonImportInputRef.current?.click();
  }, []);

  const handleCloseConsole = useCallback(() => setConsoleOpen(false), []);
  const handleClearLogs = useCallback(() => setLogs([]), []);
  const handleRetryNode = useCallback(
    (id: string) => {
      void executePipeline(id);
    },
    [executePipeline],
  );
  const handlePreviewFile = useCallback((file: UploadedFile) => {
    setQuickLookFile(file);
  }, []);
  const handleConsoleHeightSettled = useCallback(() => {
    fitGraphToCanvas(180, undefined, { minZoom: 0.45 });
  }, [fitGraphToCanvas]);
  executePipelineRef.current = () => {
    void executePipeline();
  };

  const handlePickFilesForNode = useCallback(
    async (nodeId: string) => {
      const targetNode = nodesRef.current.find((n) => n.id === nodeId);
      if (!targetNode || targetNode.data.kind !== "file_input") return;
      setSelectedNodeId(nodeId);
      const mediaType = String(targetNode.data.params?.mediaType || "any");

      if (isTauriRuntime()) {
        try {
          const { open } = await import("@tauri-apps/plugin-dialog");
          const filterMap: Record<string, { name: string; extensions: string[] }[]> = {
            video: [{ name: "视频文件", extensions: ["mp4", "mkv", "mov", "avi", "webm", "flv"] }],
            audio: [{ name: "音频文件", extensions: ["mp3", "wav", "flac", "aac", "m4a", "ogg"] }],
            pdf: [{ name: "PDF 文档", extensions: ["pdf"] }],
            office: [{ name: "Office 文档", extensions: ["doc", "docx", "ppt", "pptx", "xls", "xlsx"] }],
            image: [{ name: "图片文件", extensions: ["png", "jpg", "jpeg", "jfif", "webp", "bmp", "gif", "ico"] }],
          };
          const picked = await open({
            multiple: true,
            title: "选择本地输入文件",
            filters: filterMap[mediaType],
          });
          if (!picked) return;
          const paths = Array.isArray(picked) ? picked : [picked];
          if (paths.length === 0) return;
          const uploaded = await registerLocalPaths(paths);
          const existing = getUploadedFilesFromNode(targetNode);
          const merged = [
            ...existing,
            ...uploaded.filter((u) => !existing.some((e) => e.file_id === u.file_id)),
          ];
          handleUpdateParamsBatch(nodeId, {
            uploadedFiles: merged,
            sampleFiles: merged.map((f) => f.name).join(", "),
          });
          showBanner("success", `已向「${targetNode.data.label}」导入 ${uploaded.length} 个本地文件`);
        } catch (err) {
          showBanner("error", err instanceof Error ? err.message : "选择文件失败");
        }
        return;
      }

      const acceptMap: Record<string, string> = {
        video: ".mp4,.mkv,.mov,.avi,.webm,.flv",
        audio: ".mp3,.wav,.flac,.aac,.m4a,.ogg",
        pdf: ".pdf",
        office: ".doc,.docx,.ppt,.pptx,.xls,.xlsx",
        image: ".png,.jpg,.jpeg,.jfif,.webp,.bmp,.gif,.ico",
      };
      canvasPickNodeIdRef.current = nodeId;
      setCanvasPickAccept(acceptMap[mediaType]);
      window.requestAnimationFrame(() => {
        canvasFilePickerRef.current?.click();
      });
    },
    [handleUpdateParamsBatch, showBanner],
  );

  const handleConnectNodesById = useCallback(
    (sourceId: string, targetId: string) => {
      onConnect({
        source: sourceId,
        target: targetId,
        sourceHandle: null,
        targetHandle: null,
      });
    },
    [onConnect],
  );

  const handleDisconnectEdgeById = useCallback(
    (edgeId: string) => {
      const edge = edgesRef.current.find((e) => e.id === edgeId);
      if (!edge) return;
      pushHistory();
      invalidateNodesAndDescendants([edge.target], edgesRef.current);
      setEdges((curr) => curr.filter((e) => e.id !== edgeId));
    },
    [invalidateNodesAndDescendants, pushHistory, setEdges],
  );
  const handleChangeWorkflowName = useCallback((val: string) => {
    setWorkflowName(val);
    setDirty(true);
  }, []);
  const handleChangeWorkflowDesc = useCallback((val: string) => {
    setWorkflowDesc(val);
    setDirty(true);
  }, []);
  const handleOpenTrimModal = useCallback(
    (nodeId: string, file: UploadedFile, sourceHint?: string) => {
      setTrimModalTarget({ nodeId, file, sourceHint });
    },
    [],
  );
  const handleDuplicateById = useCallback(
    (id: string) => handleDuplicate(id),
    [handleDuplicate],
  );
  const handleTestSingleNodeById = useCallback(
    (id: string) => {
      void handleTestSingleNode(id);
    },
    [handleTestSingleNode],
  );
  const handleRunUpstreamById = useCallback(
    (id: string) => {
      void handleRunUpstream(id);
    },
    [handleRunUpstream],
  );

  const selectedNode = useMemo(
    () => semanticNodes.find((n) => n.id === selectedNodeId) || null,
    [semanticNodes, selectedNodeId],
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

  const outgoingCountMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of edges) {
      map[e.source] = (map[e.source] ?? 0) + 1;
    }
    return map;
  }, [edges]);

  const nodeActions = useMemo(
    () => ({
      layoutDirection,
      runtimeMap,
      statusMap,
      validationMap: validationByNode,
      outgoingCountMap,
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
      onPickFilesForNode: (nodeId: string) => {
        void handlePickFilesForNode(nodeId);
      },
    }),
    [
      connectingFrom,
      handleDeleteNode,
      handleDropFilesToNode,
      handleDuplicate,
      handlePickFilesForNode,
      handleToggleDisable,
      layoutDirection,
      outgoingCountMap,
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

  const toggleDocPopover = useCallback(() => {
    setWfDropdownOpen((prev) => {
      if (!prev && docTitleBtnRef.current) {
        const rect = docTitleBtnRef.current.getBoundingClientRect();
        const popoverW = 304;
        const left = Math.max(12, Math.min(rect.left, window.innerWidth - popoverW - 12));
        setDocPopoverPos({ left, top: rect.bottom + 8 });
      }
      return !prev;
    });
  }, []);

  useDialogFocusTrap(wfDropdownOpen, docMenuRef, {
    initialFocusRef: docNameInputRef,
    restoreFocus: true,
    trapTab: false,
  });

  useEffect(() => {
    if (!wfDropdownOpen) {
      setConfirmDeleteWfId(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setWfDropdownOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [wfDropdownOpen]);

  useEffect(() => {
    if (!mobileMoreOpen && !shortcutsOpen && !pendingSwitchAction) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMobileMoreOpen(false);
        setShortcutsOpen(false);
        setPendingSwitchAction(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileMoreOpen, shortcutsOpen, pendingSwitchAction]);

  useEffect(() => {
    if (!confirmDeleteWfId) return;
    const timer = window.setTimeout(() => setConfirmDeleteWfId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmDeleteWfId]);

  return (
    <div
      data-zone-theme="workflow"
      className="wf-mac flex h-screen w-screen overflow-hidden"
    >
      {/* =================================================================
          macOS Full-Height Translucent Sidebar (Top-to-Bottom, Finder Style)
          ================================================================= */}
      <WorkflowPalette
        open={leftOpen}
        onQuickAdd={handleQuickAdd}
        onDragToolChange={handleDragToolChange}
        savedList={savedList}
        activeWorkflowId={activeWorkflowId}
        onSwitchWorkflow={handleSwitchWorkflow}
        onCreateBlank={handleCreateBlank}
        onImportWorkflow={handleImportClick}
        onDeleteWorkflow={handleDeleteWorkflow}
      />

      {/* =================================================================
          Right Primary Window Column: Unified 56px Toolbar + Canvas/Inspector + Statusbar
          ================================================================= */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Single-Row Unified macOS Sequoia Toolbar (56px — aligned with Atelier topbar) */}
        <header
          className="mac-vibrant-bar z-30 flex h-[56px] shrink-0 items-center justify-between gap-1.5 px-2.5 select-none md:gap-2 md:px-3 lg:px-4"
          style={{
            background: "var(--mac-toolbar-bg)",
            borderBottom: "1px solid var(--mac-divider)",
          }}
        >
          {/* Left: Sidebar Toggle + macOS Document Title Popover Trigger */}
          <div className="flex min-w-0 flex-1 items-center gap-1 md:flex-initial md:shrink xl:flex-1">
            <button
              type="button"
              onClick={() => setLeftOpen((v) => !v)}
              className={`mac-icon-btn flex h-[30px] w-[30px] shrink-0 cursor-pointer items-center justify-center ${
                leftOpen ? "is-active" : ""
              }`}
              title={leftOpen ? "隐藏左侧工具库 ([)" : "显示左侧工具库 ([)"}
              aria-label={leftOpen ? "隐藏左侧工具库" : "显示左侧工具库"}
            >
              <PanelLeft size={15.5} strokeWidth={1.75} aria-hidden="true" />
            </button>

            <span
              aria-hidden="true"
              className="mx-0.5 hidden h-4 w-px shrink-0 lg:block"
              style={{ background: "var(--mac-divider)" }}
            />

            {/* Authentic macOS Document Title Bar Trigger (Click opens frosted Document Popover) */}
            <button
              ref={docTitleBtnRef}
              type="button"
              onClick={toggleDocPopover}
              className={`mac-tb-btn flex h-[30px] min-w-0 flex-1 cursor-pointer items-center gap-1 px-2 text-left transition-colors md:flex-initial md:max-w-[220px] ${
                wfDropdownOpen ? "is-active" : ""
              }`}
              title={`重命名、切换、导入导出或新建工作流（当前：${workflowName}）`}
              aria-expanded={wfDropdownOpen}
              aria-haspopup="dialog"
            >
              <span
                className="truncate text-[13px] font-semibold tracking-[-0.01em]"
                style={{ color: "var(--mac-ink-1)" }}
              >
                {workflowName}
              </span>
              {dirty && (
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ background: "var(--mac-orange)" }}
                  title="有未保存的更改"
                />
              )}
              <ChevronDown
                size={12.5}
                strokeWidth={2}
                aria-hidden="true"
                className={`shrink-0 opacity-65 transition-transform duration-150 ${
                  wfDropdownOpen ? "rotate-180" : ""
                }`}
              />
            </button>
          </div>

          {/* Center: Compact Native macOS Toolbar Studio Switcher (Hidden <md and moved into Doc/Nav Popover to prevent 390px collision) */}
          <div className="hidden shrink-0 items-center justify-center md:flex">
            <div
              role="tablist"
              aria-label="工作室切换"
              className="mac-segmented inline-flex h-[30px] items-center rounded-[8px] p-[2px]"
            >
              {NAV_TABS.map((tab, tabIdx) => {
                const active = domain === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      navTabRefs.current[tabIdx] = el;
                    }}
                    type="button"
                    role="tab"
                    tabIndex={active ? 0 : -1}
                    aria-selected={active}
                    onClick={() => setDomain(tab.id)}
                    onKeyDown={(e) => {
                      let nextIdx = -1;
                      if (e.key === "ArrowRight") {
                        nextIdx = (tabIdx + 1) % NAV_TABS.length;
                      } else if (e.key === "ArrowLeft") {
                        nextIdx = (tabIdx - 1 + NAV_TABS.length) % NAV_TABS.length;
                      } else if (e.key === "Home") {
                        nextIdx = 0;
                      } else if (e.key === "End") {
                        nextIdx = NAV_TABS.length - 1;
                      }
                      if (nextIdx >= 0) {
                        e.preventDefault();
                        setDomain(NAV_TABS[nextIdx].id);
                        navTabRefs.current[nextIdx]?.focus();
                      }
                    }}
                    className={`mac-segmented-item inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] px-2 text-[12px] whitespace-nowrap lg:px-2.5 ${
                      active ? "is-active font-semibold" : "font-medium"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="hidden shrink-0 items-center lg:inline-flex"
                    >
                      {tab.icon}
                    </span>
                    <span className="hidden xl:inline">{tab.label}</span>
                    <span className="xl:hidden">{tab.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: 3 Disciplined macOS Toolbar Groups (Edit | Action | View) + Compact <md Overflow */}
          <div className="flex shrink-0 items-center justify-end gap-1 lg:gap-1.5 xl:flex-1">
            {/* Group 1: TaskDrawer + Search + Undo/Redo */}
            <div className="hidden items-center gap-0.5 md:flex">
              <TaskDrawer variant="workflow" />
              <button
                type="button"
                onClick={() => setSpotlightOpen(true)}
                className="mac-icon-btn flex h-[30px] w-[30px] cursor-pointer items-center justify-center"
                title="全局搜索 (Ctrl + K)"
                aria-label="全局搜索"
              >
                <Search size={14.5} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={past.length === 0 || isRunning}
                onClick={handleUndo}
                className="mac-icon-btn hidden h-[30px] w-[28px] cursor-pointer items-center justify-center min-[940px]:flex lg:w-[30px]"
                title="撤销 (Ctrl + Z)"
                aria-label="撤销"
              >
                <Undo2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={future.length === 0 || isRunning}
                onClick={handleRedo}
                className="mac-icon-btn hidden h-[30px] w-[28px] cursor-pointer items-center justify-center min-[940px]:flex lg:w-[30px]"
                title="重做 (Ctrl + Shift + Z)"
                aria-label="重做"
              >
                <Redo2 size={14.5} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            <span
              aria-hidden="true"
              className="hidden h-4 w-px lg:block"
              style={{ background: "var(--mac-divider)" }}
            />

            {/* Group 2: Save + Primary Run/Stop */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleSaveWorkflow}
                className="mac-push-btn hidden h-[30px] cursor-pointer items-center gap-1.5 px-2.5 text-[12px] font-medium whitespace-nowrap md:inline-flex"
                title="保存当前工作流 (Ctrl + S)"
                aria-label="保存当前工作流"
              >
                <Save size={13} strokeWidth={1.75} aria-hidden="true" />
                <span className="hidden xl:inline">保存</span>
                {dirty && (
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ background: "var(--mac-orange)" }}
                  />
                )}
              </button>

              <button
                type="button"
                onClick={() => void executePipeline()}
                className="mac-primary-btn focus-ring-outline inline-flex h-[30px] cursor-pointer items-center gap-1.5 px-2.5 text-[12px] font-semibold whitespace-nowrap md:px-3 lg:px-3.5"
                style={
                  isRunning
                    ? {
                        background: "var(--mac-red)",
                        borderColor: "var(--mac-red)",
                        color: "#ffffff",
                        boxShadow: "0 2px 8px -2px var(--mac-red-border)",
                      }
                    : undefined
                }
                title={isRunning ? "停止当前执行 (Ctrl + Enter)" : "校验并运行工作流 (Ctrl + Enter)"}
              >
                {isRunning ? (
                  <>
                    <Square size={10} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                    <span>停止</span>
                  </>
                ) : (
                  <>
                    <Play size={11} fill="currentColor" strokeWidth={0} aria-hidden="true" />
                    <span>运行</span>
                  </>
                )}
              </button>
            </div>

            <span
              aria-hidden="true"
              className="hidden h-4 w-px md:block"
              style={{ background: "var(--mac-divider)" }}
            />

            {/* Group 3: Theme, Settings, <md More Overflow & Inspector Toggle */}
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={toggleDarkMode}
                className="mac-icon-btn hidden h-[30px] w-[30px] cursor-pointer items-center justify-center md:flex"
                title={darkMode ? "切换为浅色模式" : "切换为深色模式"}
                aria-label={darkMode ? "切换为浅色模式" : "切换为深色模式"}
              >
                {darkMode ? (
                  <Sun size={14.5} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Moon size={14.5} strokeWidth={1.75} aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveZone("settings")}
                className="mac-icon-btn hidden h-[30px] w-[30px] cursor-pointer items-center justify-center md:flex"
                title="偏好与引擎设置"
                aria-label="偏好与引擎设置"
              >
                <SlidersHorizontal size={14.5} strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button
                ref={mobileMoreBtnRef}
                type="button"
                onClick={() => setMobileMoreOpen((v) => !v)}
                className={`mac-icon-btn flex h-[30px] w-[30px] cursor-pointer items-center justify-center md:hidden ${
                  mobileMoreOpen ? "is-active" : ""
                }`}
                title="更多操作（保存、搜索、主题、设置）"
                aria-label="更多操作"
                aria-expanded={mobileMoreOpen}
                aria-haspopup="menu"
              >
                <MoreHorizontal size={15.5} strokeWidth={1.85} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setRightOpen((v) => !v)}
                className={`mac-icon-btn flex h-[30px] w-[30px] cursor-pointer items-center justify-center ${
                  rightOpen ? "is-active" : ""
                }`}
                title={rightOpen ? "隐藏右侧检查器 (])" : "显示右侧检查器 (])"}
                aria-label={rightOpen ? "隐藏右侧检查器" : "显示右侧检查器"}
              >
                <PanelRight size={15.5} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>

        {/* F2 Guard: Unsaved edits / Active run confirmation bar before switching workflows */}
        {pendingSwitchAction && (
          <div
            role="alertdialog"
            aria-label="切换工作流确认"
            className="z-30 flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12px]"
            style={{
              background: "var(--mac-orange-soft)",
              borderBottom: "1px solid var(--mac-orange-border)",
              color: "var(--mac-ink-1)",
            }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle
                size={14}
                aria-hidden="true"
                className="shrink-0"
                style={{ color: "var(--mac-orange)" }}
              />
              <span className="truncate font-medium">
                当前工作流「{workflowName}」
                {pendingSwitchAction.isRunning
                  ? "正在运行中"
                  : "有未保存的更改"}
                ，{pendingSwitchAction.label}前如何处理？
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  handleSaveWorkflow();
                  const fn = pendingSwitchAction.run;
                  setPendingSwitchAction(null);
                  fn();
                }}
                className="mac-primary-btn h-[26px] cursor-pointer px-2.5 text-[11.5px] font-semibold"
              >
                保存并切换
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = pendingSwitchAction.run;
                  setPendingSwitchAction(null);
                  fn();
                }}
                className="mac-push-btn h-[26px] cursor-pointer px-2.5 text-[11.5px] font-medium hover:!border-[var(--mac-red-border)] hover:!text-[var(--mac-red)]"
              >
                {pendingSwitchAction.isRunning ? "中止并切换" : "放弃更改"}
              </button>
              <button
                type="button"
                onClick={() => setPendingSwitchAction(null)}
                className="mac-tb-btn h-[26px] cursor-pointer px-2.5 text-[11.5px] font-medium"
              >
                取消
              </button>
            </div>
          </div>
        )}

        {/* =================================================================
            Workspace Body: Expansive Canvas + Floating HUD + Console | Inspector
            ================================================================= */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <main
              ref={canvasWrapRef}
              aria-label="工作流画布"
              className="wf-canvas-shell relative min-h-0 flex-1 overflow-hidden"
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
            >
              <h1 className="sr-only">工作流工作室</h1>
              {/* Floating Top-Center macOS Glass Canvas HUD (Replaces 40px Opaque Subbar) */}
              <div className="pointer-events-none absolute top-3 right-3 left-3 z-20 flex items-center justify-center gap-2 select-none">
                <div className="mac-vibrant-hud mac-hud-enter no-scrollbar pointer-events-auto flex h-[36px] max-w-full items-center gap-1.5 overflow-x-auto rounded-[11px] px-1.5">
                  {/* Layout Direction Segmented Control */}
                  <div
                    role="group"
                    aria-label="流程方向切换"
                    className="mac-segmented flex shrink-0 items-center"
                  >
                    <button
                      type="button"
                      aria-pressed={layoutDirection === "TB"}
                      onClick={() => handleAutoLayout("TB")}
                      className={`mac-segmented-item inline-flex h-[24px] shrink-0 cursor-pointer items-center gap-1 px-2 text-[11.5px] whitespace-nowrap ${
                        layoutDirection === "TB"
                          ? "is-active font-semibold"
                          : "font-medium"
                      }`}
                      title="切换为竖向流程布局（自上而下）"
                    >
                      <ArrowDown
                        size={11.5}
                        strokeWidth={2}
                        aria-hidden="true"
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
                      aria-pressed={layoutDirection === "LR"}
                      onClick={() => handleAutoLayout("LR")}
                      className={`mac-segmented-item inline-flex h-[24px] shrink-0 cursor-pointer items-center gap-1 px-2 text-[11.5px] whitespace-nowrap ${
                        layoutDirection === "LR"
                          ? "is-active font-semibold"
                          : "font-medium"
                      }`}
                      title="切换为横向流程布局（自左而右）"
                    >
                      <ArrowRight
                        size={11.5}
                        strokeWidth={2}
                        aria-hidden="true"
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
                    aria-hidden="true"
                    className="h-4 w-px shrink-0"
                    style={{ background: "var(--mac-divider)" }}
                  />

                  <button
                    type="button"
                    onClick={() => handleAutoLayout()}
                    className="mac-tb-btn inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1.5 px-2 text-[11.5px] font-medium whitespace-nowrap"
                    title="按图谱关系自动整理节点位置"
                  >
                    <LayoutGrid size={12.5} strokeWidth={1.8} aria-hidden="true" />
                    <span>自动排版</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fitGraphToCanvas(200)}
                    className="mac-tb-btn inline-flex h-[26px] shrink-0 cursor-pointer items-center gap-1.5 px-2 text-[11.5px] font-medium whitespace-nowrap"
                    title="适配画布视野"
                    aria-label="适配画布视野"
                  >
                    <Maximize2 size={12} strokeWidth={1.8} aria-hidden="true" />
                    <span className="hidden sm:inline">适配视野</span>
                  </button>

                  {/* Contextual Multi-Selection Extension (Progressive Disclosure) */}
                  {selectedCount >= 2 && (
                    <>
                      <span
                        aria-hidden="true"
                        className="h-4 w-px shrink-0"
                        style={{ background: "var(--mac-divider)" }}
                      />
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => handleAlignNodes("align-left")}
                          className="mac-tb-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center"
                          title="左对齐选中节点"
                          aria-label="左对齐选中节点"
                        >
                          <AlignStartVertical size={13} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAlignNodes("align-center-x")}
                          className="mac-tb-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center"
                          title="水平居中对齐"
                          aria-label="水平居中对齐"
                        >
                          <AlignCenterVertical size={13} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAlignNodes("align-top")}
                          className="mac-tb-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center"
                          title="顶端对齐"
                          aria-label="顶端对齐"
                        >
                          <AlignStartHorizontal size={13} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                        {selectedCount >= 3 && (
                          <button
                            type="button"
                            onClick={() => handleAlignNodes("distribute-v")}
                            className="mac-tb-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center"
                            title="垂直等距分布"
                            aria-label="垂直等距分布"
                          >
                            <AlignVerticalSpaceAround size={13} strokeWidth={1.75} aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleCreateGroupFromSelection}
                          className="mac-tb-btn ml-0.5 inline-flex h-[26px] cursor-pointer items-center gap-1 px-2 text-[11.5px] font-semibold whitespace-nowrap"
                          style={{
                            color: "var(--mac-blue)",
                            background: "var(--mac-blue-soft)",
                          }}
                          title="将当前选中的节点编入一个阶段视觉分组"
                        >
                          <FolderKanban size={12.5} strokeWidth={1.85} aria-hidden="true" />
                          <span>编为分组</span>
                        </button>
                        <span
                          className="tabular-nums ml-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-medium"
                          style={{
                            background: "var(--mac-control-bg)",
                            color: "var(--mac-ink-2)",
                          }}
                        >
                          {selectedCount}
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {/* Contextual Status Pills alongside the Floating HUD */}
                {showValidationOnNodes && errorCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setConsoleTab("errors");
                      setConsoleOpen(true);
                    }}
                    className="mac-vibrant-hud tabular-nums pointer-events-auto inline-flex h-[32px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11.5px] font-semibold transition-[transform,filter] hover:brightness-[0.97] dark:hover:brightness-110 active:scale-97"
                    style={{
                      color: "var(--mac-red)",
                      borderColor: "var(--mac-red-border)",
                    }}
                    title="在底部控制台中查看并定位问题"
                  >
                    <AlertCircle size={13} strokeWidth={2} aria-hidden="true" />
                    <span className="tabular-nums">{errorCount} 项待修复</span>
                  </button>
                )}

                {runSummary.status === "success" && (
                  <button
                    type="button"
                    onClick={() => {
                      setConsoleTab("outputs");
                      setConsoleOpen(true);
                    }}
                    className="mac-vibrant-hud tabular-nums pointer-events-auto inline-flex h-[32px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11.5px] font-semibold transition-[transform,filter] hover:brightness-[0.97] dark:hover:brightness-110 active:scale-97"
                    style={{
                      color: "var(--mac-green)",
                      borderColor: "var(--mac-green-border)",
                    }}
                    title="查看本次执行输出文件"
                  >
                    <CheckCircle2 size={13} strokeWidth={2} aria-hidden="true" />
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

              {/* Active Drag-Over Drop Zone Highlight + Live Placement Node Silhouette */}
              {(draggingTool || dragCursorPos) && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-2.5 z-20 rounded-[14px] transition-opacity duration-150"
                  style={{
                    border: "1.5px dashed var(--mac-blue)",
                    background: "var(--mac-blue-soft)",
                    opacity: 0.42,
                  }}
                >
                  {dragCursorPos && (
                    <div
                      className="mac-vibrant-hud absolute flex h-[82px] w-[224px] -translate-x-1/2 -translate-y-1/2 flex-col justify-between rounded-[13px] p-3"
                      style={{
                        left: dragCursorPos.x - 10,
                        top: dragCursorPos.y - 10,
                        border: "1.5px dashed var(--mac-blue)",
                        opacity: 1,
                      }}
                    >
                      <div
                        className="truncate text-[12.5px] font-semibold"
                        style={{ color: "var(--mac-blue)" }}
                      >
                        {draggingTool ? `放置「${draggingTool.title}」` : "松开鼠标放置节点"}
                      </div>
                      <div
                        className="truncate text-[11px]"
                        style={{ color: "var(--mac-ink-2)" }}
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
                  className="pointer-events-none absolute inset-2.5 z-20 flex items-center justify-center rounded-[14px] transition-opacity duration-150"
                  style={{
                    border: "2px dashed var(--mac-blue)",
                    background: "var(--mac-blue-soft)",
                  }}
                >
                  <div
                    className="mac-vibrant-hud inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-semibold"
                    style={{
                      borderColor: "var(--mac-blue)",
                      color: "var(--mac-blue)",
                    }}
                  >
                    <Upload size={14} strokeWidth={2} aria-hidden="true" />
                    <span>松手将文件直接导入工作流（自动匹配空输入节点或新建输入节点）</span>
                  </div>
                </div>
              )}

              {/* Empty-Canvas First-Time Onboarding Prompt (only when 0 nodes) */}
              {nodes.length === 0 && (
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-6">
                  <div className="mac-vibrant-hud flex max-w-[340px] flex-col items-center gap-2.5 rounded-[16px] px-7 py-6 text-center">
                    <span
                      aria-hidden="true"
                      className="flex h-10 w-10 items-center justify-center rounded-[11px]"
                      style={{
                        background: "var(--mac-blue-soft)",
                        color: "var(--mac-blue)",
                      }}
                    >
                      <Workflow size={20} strokeWidth={1.75} aria-hidden="true" />
                    </span>
                    <div
                      className="text-[13.5px] font-semibold tracking-[-0.01em]"
                      style={{ color: "var(--mac-ink-1)" }}
                    >
                      从左侧工具库拖入动作，开始编排工作流
                    </div>
                    <div
                      className="text-[11.5px] leading-relaxed"
                      style={{ color: "var(--mac-ink-2)" }}
                    >
                      拖拽节点到画布任意位置，或单击节点快速追加；也可直接把本地文件拖入画布。
                    </div>
                  </div>
                </div>
              )}

              {/* Quiet Non-Occluding Frosted Action / Validation Banner */}
              {banner && (
                <div
                  role={banner.tone === "error" ? "alert" : "status"}
                  aria-live={banner.tone === "error" ? "assertive" : "polite"}
                  className="mac-vibrant-hud mac-hud-enter absolute bottom-14 left-1/2 z-30 flex max-w-[min(520px,calc(100%-32px))] -translate-x-1/2 items-center gap-2 rounded-full px-3.5 py-1.5 text-[12px]"
                  style={{ color: "var(--mac-ink-1)" }}
                >
                  {banner.tone === "error" || banner.tone === "warning" ? (
                    <AlertCircle
                      size={13.5}
                      strokeWidth={1.9}
                      aria-hidden="true"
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
                      strokeWidth={1.9}
                      aria-hidden="true"
                      className="shrink-0"
                      style={{
                        color:
                          banner.tone === "success"
                            ? "var(--mac-green)"
                            : "var(--mac-blue)",
                      }}
                    />
                  )}
                  <span className="min-w-0 leading-snug break-words">{banner.text}</span>
                  <button
                    type="button"
                    onClick={() => setBanner(null)}
                    className="mac-tb-btn ml-1 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full"
                    title="关闭提示"
                    aria-label="关闭提示"
                  >
                    <X size={12} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                </div>
              )}

              {/* Bottom-Left Translucent macOS Zoom HUD */}
              <div className="mac-vibrant-hud absolute bottom-3 left-3 z-20 flex h-[34px] items-center gap-0.5 rounded-[10px] px-1.5 select-none">
                <button
                  type="button"
                  onClick={() =>
                    rf.zoomOut({ duration: prefersReducedMotion() ? 0 : 150 })
                  }
                  className="mac-tb-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center"
                  title="缩小画布"
                  aria-label="缩小画布"
                >
                  <Minus size={13} strokeWidth={1.8} aria-hidden="true" />
                </button>
                <span
                  className="tabular-nums min-w-[40px] text-center text-[11.5px] font-semibold"
                  style={{ color: "var(--mac-ink-1)" }}
                >
                  {zoomPct}%
                </span>
                <button
                  type="button"
                  onClick={() =>
                    rf.zoomIn({ duration: prefersReducedMotion() ? 0 : 150 })
                  }
                  className="mac-tb-btn flex h-[26px] w-[26px] cursor-pointer items-center justify-center"
                  title="放大画布"
                  aria-label="放大画布"
                >
                  <Plus size={13} strokeWidth={1.8} aria-hidden="true" />
                </button>

                <span
                  aria-hidden="true"
                  className="mx-0.5 h-3.5 w-px"
                  style={{ background: "var(--mac-divider)" }}
                />

                <button
                  type="button"
                  onClick={() => {
                    rf.setViewport(
                      { x: 80, y: 56, zoom: 1 },
                      { duration: prefersReducedMotion() ? 0 : 180 },
                    );
                    setZoomPct(100);
                  }}
                  className="mac-tb-btn inline-flex h-[26px] cursor-pointer items-center gap-1 px-2 text-[11px] font-medium"
                  title="重置缩放为 100%"
                  aria-label="重置缩放为 100%"
                >
                  <RotateCcw size={11} strokeWidth={1.75} aria-hidden="true" />
                  <span>100%</span>
                </button>
              </div>

              {/* React Flow Calm Vertical-First Visual Canvas */}
              <NodeActionsContext.Provider value={nodeActions}>
                <ReactFlow
                  nodes={nodes}
                  edges={displayEdges}
                  nodeTypes={NODE_TYPES}
                  onNodesChange={handleNodesChange}
                  onEdgesChange={handleEdgesChange}
                  onConnect={onConnect}
                  onReconnect={onReconnect}
                  edgesReconnectable
                  onConnectStart={onConnectStart}
                  onConnectEnd={onConnectEnd}
                  onNodeDragStart={handleNodeDragStart}
                  onNodeDragStop={handleNodeDragStop}
                  onNodeClick={handleNodeClick}
                  onPaneClick={handlePaneClick}
                  onMove={handleMove}
                  minZoom={0.25}
                  maxZoom={2.0}
                  zoomOnScroll
                  panOnScroll={false}
                  panOnDrag
                  selectionOnDrag={false}
                  selectionKeyCode="Shift"
                  deleteKeyCode={null}
                  proOptions={PRO_OPTIONS}
                  defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
                >
                  <Background
                    variant={BackgroundVariant.Dots}
                    gap={32}
                    size={1.25}
                    color="var(--mac-grid-dot)"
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

                  {/* Translucent Collapsible & Hover-Peek Navigable MiniMap */}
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
                        className="mac-vibrant-hud overflow-hidden rounded-[11px]"
                        style={{
                          marginBottom: minimapOpen ? 0 : 6,
                        }}
                      >
                        <div
                          className="flex h-[24px] items-center justify-between px-2.5 text-[11px] select-none"
                          style={{
                            borderBottom: "1px solid var(--mac-divider)",
                            color: "var(--mac-ink-2)",
                          }}
                        >
                          <span className="inline-flex items-center gap-1 font-medium">
                            <MapIcon size={11} strokeWidth={1.8} aria-hidden="true" />
                            <span>小地图</span>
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
                              aria-hidden="true"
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
                          bgColor="var(--mac-minimap-bg)"
                          maskColor="var(--mac-minimap-mask)"
                          maskStrokeColor="var(--mac-blue)"
                          maskStrokeWidth={2}
                          nodeColor={minimapNodeColor}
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
                        className="mac-vibrant-hud inline-flex h-[32px] cursor-pointer items-center gap-1.5 rounded-[10px] px-2.5 text-[11px] font-medium transition-[transform,filter] hover:brightness-[0.97] dark:hover:brightness-110 active:scale-97"
                        style={{ color: "var(--mac-ink-1)" }}
                        title="展开画布小地图（悬停可快速预览）"
                      >
                        <MapIcon size={12.5} strokeWidth={1.8} aria-hidden="true" />
                        <span>小地图</span>
                      </button>
                    )}
                  </div>
                </ReactFlow>
              </NodeActionsContext.Provider>
            </main>

            {/* Collapsible Bottom Execution Console */}
            <ExecutionConsole
              open={consoleOpen}
              activeTab={consoleTab}
              onTabChange={setConsoleTab}
              onClose={handleCloseConsole}
              onClearLogs={handleClearLogs}
              runSummary={runSummary}
              logs={logs}
              nodes={semanticNodes}
              runtimeMap={runtimeMap}
              validationIssues={validationIssues}
              artifacts={artifacts}
              onFocusNode={focusNode}
              onRetryNode={handleRetryNode}
              onPreviewFile={handlePreviewFile}
              onHeightSettled={handleConsoleHeightSettled}
              healthStatusKind={healthStatusKind}
              onOpenSettings={() => setActiveZone("settings")}
            />
          </div>

          {/* Right: Xcode-Style Translucent Property Inspector */}
          <WorkflowInspector
            open={rightOpen}
            node={selectedNode}
            allNodes={semanticNodes}
            edges={edges}
            runtimeMap={runtimeMap}
            statusMap={statusMap}
            validationIssues={validationIssues}
            layoutDirection={layoutDirection}
            onChangeLayoutDirection={handleAutoLayout}
            workflowName={workflowName}
            workflowDesc={workflowDesc}
            onChangeWorkflowName={handleChangeWorkflowName}
            onChangeWorkflowDesc={handleChangeWorkflowDesc}
            onSelectNode={focusNode}
            onUpdateLabel={handleUpdateLabel}
            onUpdateParam={handleUpdateParam}
            onUpdateParamsBatch={handleUpdateParamsBatch}
            onUpdateNotes={handleUpdateNotes}
            onToggleDisable={handleToggleDisable}
            onDuplicate={handleDuplicateById}
            onDelete={handleDeleteNode}
            onTestSingleNode={handleTestSingleNodeById}
            onRunUpstream={handleRunUpstreamById}
            onOpenTrimModal={handleOpenTrimModal}
            isWorkflowRunning={isRunning}
            onReorderIncomingEdge={handleReorderIncomingEdge}
            onQuickLookFile={handlePreviewFile}
            onExportWorkflow={handleExportWorkflow}
            onImportWorkflow={handleImportClick}
            onDuplicateWorkflow={handleDuplicateWorkflow}
            onConnectNodes={handleConnectNodesById}
            onDisconnectEdge={handleDisconnectEdgeById}
          />
        </div>

        {/* Minimalist Native macOS Status Bar (28px — accommodates >=24px interactive targets cleanly) */}
        <footer
          className="flex h-[28px] shrink-0 items-center justify-between gap-3 px-3 text-[11px] select-none"
          style={{
            background: "var(--mac-statusbar-bg)",
            borderTop: "1px solid var(--mac-divider)",
            color: "var(--mac-ink-2)",
          }}
        >
        <div className="tabular-nums flex items-center gap-2.5">
          {/* 1. Clickable Unified Local Engine Status */}
          {(() => {
            const st = getEngineStatusSummary(healthStatusKind, health);
            const toneColor =
              st.tone === "ok"
                ? "var(--mac-green)"
                : st.tone === "warn"
                  ? "var(--mac-orange)"
                  : "var(--mac-red)";
            return (
              <button
                type="button"
                onClick={() => setActiveZone("settings")}
                className="focus-ring-outline inline-flex h-[24px] cursor-pointer items-center gap-1.5 rounded-[5px] px-1.5 font-medium transition-colors hover:bg-[var(--mac-hover)]"
                style={{ color: toneColor }}
                title={`${st.title}：${st.detail}（点击前往偏好与引擎设置）`}
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full"
                  style={{ background: toneColor }}
                />
                <span>{st.shortLabel}</span>
              </button>
            );
          })()}

          <span
            aria-hidden="true"
            className="h-3.5 w-px"
            style={{ background: "var(--mac-divider)" }}
          />

          {/* 2. Console Toggle */}
          <button
            type="button"
            aria-expanded={consoleOpen}
            onClick={() => setConsoleOpen((v) => !v)}
            className="focus-ring-outline inline-flex h-[24px] cursor-pointer items-center gap-1.5 rounded-[5px] px-2 text-[11.5px] font-medium transition-[background-color,border-color,color,filter] hover:brightness-[0.96] dark:hover:brightness-115"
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
            title={consoleOpen ? "收起底部执行控制台 (Ctrl + J)" : "展开底部执行控制台 (Ctrl + J)"}
          >
            <Terminal size={11.5} strokeWidth={1.85} aria-hidden="true" />
            <span>控制台</span>
            {(realErrorCount > 0 || (showValidationOnNodes && errorCount > 0)) && (
              <span
                className="rounded-full px-1.5 text-[11px] font-semibold"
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
                  className="rounded-full px-1.5 text-[11px] font-medium"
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
                  className="rounded-full px-1.5 text-[11px] font-semibold"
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
                aria-hidden="true"
                className="hidden h-3.5 w-px md:block"
                style={{ background: "var(--mac-divider)" }}
              />
              <span
                role="status"
                aria-live="polite"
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
                  ? "正在执行…"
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
            aria-hidden="true"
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
                aria-hidden="true"
                className="h-1.5 w-1.5 rounded-full"
                style={{ background: "var(--mac-orange)" }}
              />
            )}
            {dirty ? "未保存" : "已保存"}
          </span>

          <span
            aria-hidden="true"
            className="hidden h-3.5 w-px sm:block"
            style={{ background: "var(--mac-divider)" }}
          />

          {/* 5. Node & Connection Counts */}
          <div className="hidden items-center gap-1.5 sm:flex">
            <span>{nodes.length} 节点</span>
            <span aria-hidden="true" style={{ color: "var(--mac-ink-3)" }}>·</span>
            <span>{edges.length} 连接</span>
          </div>
        </div>

        {/* Right: Layout Direction | Shortcuts (?) | Zoom % */}
        <div className="tabular-nums flex items-center gap-2">
          <span
            className="hidden font-medium md:inline"
            style={{ color: "var(--mac-ink-3)" }}
          >
            {layoutDirection === "TB" ? "竖向流" : "横向流"}
          </span>
          <span
            aria-hidden="true"
            className="hidden h-3 w-px md:block"
            style={{ background: "var(--mac-divider)" }}
          />
          <button
            ref={shortcutsBtnRef}
            type="button"
            onClick={() => setShortcutsOpen((v) => !v)}
            className={`mac-tb-btn inline-flex h-[24px] cursor-pointer items-center gap-1 px-1.5 text-[11px] font-medium ${
              shortcutsOpen ? "is-active" : ""
            }`}
            title="快捷键速查 (?)"
            aria-label="快捷键速查"
            aria-expanded={shortcutsOpen}
            aria-haspopup="dialog"
          >
            <HelpCircle size={12.5} strokeWidth={1.85} aria-hidden="true" />
            <span className="hidden sm:inline">快捷键</span>
          </button>
          <span
            aria-hidden="true"
            className="h-3 w-px"
            style={{ background: "var(--mac-divider)" }}
          />
          <span className="font-semibold" style={{ color: "var(--mac-ink-1)" }}>
            {zoomPct}%
          </span>
        </div>
      </footer>
      </div>

      {/* macOS Portal Document Title Popover (Origin-Aware Frosted Menu) */}
      {wfDropdownOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="wf-mac">
            <div
              aria-hidden="true"
              className="fixed inset-0 z-[180]"
              onClick={() => setWfDropdownOpen(false)}
            />
            <div
              ref={docMenuRef}
              role="dialog"
              aria-label="工作流文档菜单"
              className="mac-vibrant-popover fixed z-[190] flex max-h-[min(480px,calc(100vh-76px))] w-[min(304px,calc(100vw-24px))] flex-col overflow-hidden rounded-[12px] p-2"
              style={{
                left: docPopoverPos.left,
                top: docPopoverPos.top,
                transformOrigin: "top left",
              }}
            >
              {/* Compact Studio Switcher inside Document/Nav Popover on <md viewports (F1) */}
              <div
                className="mb-2 shrink-0 pb-2 md:hidden"
                style={{ borderBottom: "1px solid var(--mac-divider)" }}
              >
                <div
                  className="mb-1 px-0.5 text-[11px] font-medium"
                  style={{ color: "var(--mac-ink-3)" }}
                >
                  切换工作室
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {NAV_TABS.map((tab) => {
                    const active = domain === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setWfDropdownOpen(false);
                          setDomain(tab.id);
                        }}
                        className="flex h-[28px] cursor-pointer items-center justify-center rounded-[7px] text-[11.5px] font-medium transition-colors"
                        style={{
                          background: active ? "var(--mac-selection-bg)" : "var(--mac-control-bg)",
                          color: active ? "var(--mac-blue)" : "var(--mac-ink-1)",
                          fontWeight: active ? 600 : 500,
                        }}
                      >
                        {tab.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Inline Document Rename (Authentic macOS Document Title Popover) */}
              <div className="mb-2 shrink-0 px-0.5">
                <label
                  htmlFor={`${docMenuIdPrefix}-wf-name`}
                  className="mb-1 block text-[11px] font-medium"
                  style={{ color: "var(--mac-ink-3)" }}
                >
                  工作流名称
                </label>
                <input
                  ref={docNameInputRef}
                  id={`${docMenuIdPrefix}-wf-name`}
                  name="workflow-doc-name"
                  type="text"
                  autoComplete="off"
                  value={workflowName}
                  onChange={(e) => {
                    setWorkflowName(e.target.value);
                    setDirty(true);
                  }}
                  className="mac-field h-[30px] w-full px-2.5 text-[12.5px] font-medium"
                />
              </div>

              <div className="grid shrink-0 grid-cols-2 gap-1">
                <button
                  type="button"
                  onClick={handleCreateBlank}
                  className="flex cursor-pointer items-center gap-1.5 rounded-[7px] px-2.5 py-1.5 text-left text-[11.5px] font-medium transition-colors hover:bg-[var(--mac-blue-soft)] active:scale-[0.98]"
                  style={{ color: "var(--mac-blue)" }}
                >
                  <Plus size={13} strokeWidth={2} aria-hidden="true" />
                  新建空白流
                </button>
                <button
                  type="button"
                  onClick={handleDuplicateWorkflow}
                  className="flex cursor-pointer items-center gap-1.5 rounded-[7px] px-2.5 py-1.5 text-left text-[11.5px] font-medium transition-colors hover:bg-[var(--mac-hover)] active:scale-[0.98]"
                  style={{ color: "var(--mac-ink-1)" }}
                >
                  <CopyPlus size={12.5} strokeWidth={1.85} aria-hidden="true" />
                  另存为副本
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWfDropdownOpen(false);
                    jsonImportInputRef.current?.click();
                  }}
                  className="flex cursor-pointer items-center gap-1.5 rounded-[7px] px-2.5 py-1.5 text-left text-[11.5px] font-medium transition-colors hover:bg-[var(--mac-hover)] active:scale-[0.98]"
                  style={{ color: "var(--mac-ink-1)" }}
                >
                  <FileUp size={12.5} strokeWidth={1.85} aria-hidden="true" />
                  导入 JSON
                </button>
                <button
                  type="button"
                  onClick={handleExportWorkflow}
                  className="flex cursor-pointer items-center gap-1.5 rounded-[7px] px-2.5 py-1.5 text-left text-[11.5px] font-medium transition-colors hover:bg-[var(--mac-hover)] active:scale-[0.98]"
                  style={{ color: "var(--mac-ink-1)" }}
                >
                  <FileDown size={12.5} strokeWidth={1.85} aria-hidden="true" />
                  导出分享
                </button>
              </div>

              <div
                aria-hidden="true"
                className="my-2 h-px shrink-0"
                style={{ background: "var(--mac-divider)" }}
              />
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5">
                <div
                  className="tabular-nums px-2 pb-1 text-[11px] font-semibold tracking-[0.015em]"
                  style={{ color: "var(--mac-ink-3)" }}
                >
                  已保存工作流 ({savedList.length})
                </div>
                <div className="space-y-0.5">
                  {savedList.map((wf) => {
                    const isCur = wf.id === activeWorkflowId;
                    const isConfirming = confirmDeleteWfId === wf.id;
                    return (
                      <div
                        key={wf.id}
                        className="group flex items-center justify-between gap-1 rounded-[7px] px-2 py-1.5 transition-colors hover:bg-[var(--mac-hover)]"
                        style={{
                          background: isCur ? "var(--mac-selection-bg)" : undefined,
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteWfId(null);
                            handleSwitchWorkflow(wf);
                          }}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-[4px] text-left"
                        >
                          <span className="w-3.5 shrink-0" aria-hidden="true">
                            {isCur && (
                              <Check
                                size={12.5}
                                strokeWidth={2.2}
                                aria-hidden="true"
                                style={{ color: "var(--mac-blue)" }}
                              />
                            )}
                          </span>
                          <span
                            className="truncate text-[12px]"
                            style={{
                              color: isCur ? "var(--mac-blue)" : "var(--mac-ink-1)",
                              fontWeight: isCur ? 600 : 450,
                            }}
                          >
                            {wf.name}
                          </span>
                          {!isConfirming && (
                            <span
                              className="tabular-nums ml-auto shrink-0 text-[11px]"
                              style={{ color: "var(--mac-ink-3)" }}
                            >
                              {wf.nodes.length} 步
                            </span>
                          )}
                        </button>
                        {savedList.length > 1 &&
                          (isConfirming ? (
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteWfId(null);
                                  handleDeleteWorkflow(wf.id);
                                }}
                                className="h-6 cursor-pointer rounded-[5px] px-1.5 text-[11px] font-semibold transition-colors"
                                style={{
                                  background: "var(--mac-red)",
                                  color: "#ffffff",
                                }}
                                aria-label={`确认删除工作流 ${wf.name}`}
                              >
                                确认删除?
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteWfId(null);
                                }}
                                className="mac-tb-btn flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px]"
                                title="取消删除"
                                aria-label="取消删除"
                              >
                                <X size={11} strokeWidth={2} aria-hidden="true" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteWfId(wf.id);
                              }}
                              className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[5px] opacity-0 transition-opacity hover:bg-[var(--mac-red-soft)] group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                              style={{ color: "var(--mac-red)" }}
                              title={`删除工作流 ${wf.name}`}
                              aria-label={`删除工作流 ${wf.name}`}
                            >
                              <Trash2 size={11.5} strokeWidth={1.7} aria-hidden="true" />
                            </button>
                          ))}
                      </div>
                    );
                  })}
                </div>

                <div
                  className="my-2 h-px"
                  style={{ background: "var(--mac-divider)" }}
                />
                <div
                  className="px-2 pb-1 text-[11px] font-semibold tracking-[0.015em]"
                  style={{ color: "var(--mac-ink-3)" }}
                >
                  内置模板库
                </div>
                <div className="space-y-0.5">
                  {BUILTIN_WORKFLOWS.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleUseBuiltinTemplate(tpl)}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--mac-hover)]"
                      title={tpl.description}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {tpl.starter && (
                          <span
                            className="shrink-0 rounded-full px-1.5 py-[0.5px] text-[11px] font-semibold"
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
                        className="tabular-nums shrink-0 text-[11px]"
                        style={{ color: "var(--mac-ink-3)" }}
                      >
                        {tpl.nodes.length} 节点
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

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

      {/* Hidden Direct-Canvas File Input Picker (Decision 3 + F5) */}
      <input
        ref={canvasFilePickerRef}
        type="file"
        multiple
        accept={canvasPickAccept}
        className="hidden"
        onChange={(e) => {
          const targetId = canvasPickNodeIdRef.current;
          const picked = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          if (targetId && picked.length > 0) {
            void handleDropFilesToNode(targetId, picked);
          }
        }}
      />

      {/* <md Narrow Viewport Overflow Popover (F1) */}
      {mobileMoreOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="wf-mac">
            <div
              aria-hidden="true"
              className="fixed inset-0 z-[180]"
              onClick={() => setMobileMoreOpen(false)}
            />
            <div
              role="menu"
              aria-label="更多工作流操作"
              className="mac-vibrant-popover fixed top-[60px] right-3 z-[190] w-[196px] rounded-[12px] p-1.5"
              style={{ transformOrigin: "top right" }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMobileMoreOpen(false);
                  handleSaveWorkflow();
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12px] font-medium hover:bg-[var(--mac-hover)]"
                style={{ color: "var(--mac-ink-1)" }}
              >
                <span className="inline-flex items-center gap-2">
                  <Save size={13.5} aria-hidden="true" />
                  保存工作流
                </span>
                {dirty && (
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: "var(--mac-orange)" }} />
                )}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setSpotlightOpen(true);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12px] font-medium hover:bg-[var(--mac-hover)]"
                style={{ color: "var(--mac-ink-1)" }}
              >
                <Search size={13.5} aria-hidden="true" />
                全局搜索 (Ctrl+K)
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMobileMoreOpen(false);
                  toggleDarkMode();
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12px] font-medium hover:bg-[var(--mac-hover)]"
                style={{ color: "var(--mac-ink-1)" }}
              >
                {darkMode ? <Sun size={13.5} aria-hidden="true" /> : <Moon size={13.5} aria-hidden="true" />}
                {darkMode ? "切换为浅色模式" : "切换为深色模式"}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setShortcutsOpen(true);
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12px] font-medium hover:bg-[var(--mac-hover)]"
                style={{ color: "var(--mac-ink-1)" }}
              >
                <HelpCircle size={13.5} aria-hidden="true" />
                快捷键速查 (?)
              </button>
              <div className="my-1 h-px" style={{ background: "var(--mac-divider)" }} />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setActiveZone("settings");
                }}
                className="flex w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12px] font-medium hover:bg-[var(--mac-hover)]"
                style={{ color: "var(--mac-ink-1)" }}
              >
                <SlidersHorizontal size={13.5} aria-hidden="true" />
                偏好与引擎设置
              </button>
            </div>
          </div>,
          document.body,
        )}

      {/* Always-Accessible Workflow Shortcuts Popover (F17) */}
      {shortcutsOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="wf-mac">
            <div
              aria-hidden="true"
              className="fixed inset-0 z-[180]"
              onClick={() => setShortcutsOpen(false)}
            />
            <div
              role="dialog"
              aria-label="工作流快捷键速查"
              className="mac-vibrant-popover fixed right-3 bottom-[36px] z-[190] w-[264px] rounded-[12px] p-3"
              style={{ transformOrigin: "bottom right" }}
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[12.5px] font-semibold" style={{ color: "var(--mac-ink-1)" }}>
                  工作流快捷键
                </span>
                <button
                  type="button"
                  onClick={() => setShortcutsOpen(false)}
                  className="mac-tb-btn flex h-6 w-6 cursor-pointer items-center justify-center"
                  aria-label="关闭快捷键速查"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
              <div className="space-y-1.5 text-[11.5px]">
                {[
                  ["运行 / 停止", "Ctrl + Enter"],
                  ["保存工作流", "Ctrl + S"],
                  ["适配画布视野", "Shift + 1"],
                  ["开关控制台", "Ctrl + J"],
                  ["全局搜索", "Ctrl + K"],
                  ["撤销 / 重做", "Ctrl + Z / Shift + Z"],
                  ["复制节点", "Ctrl + D"],
                  ["删除选中", "Delete"],
                  ["折叠左右侧栏", "[ / ]"],
                  ["框选多节点", "Shift + 拖拽"],
                ].map(([label, keys]) => (
                  <div key={label} className="flex items-center justify-between gap-2">
                    <span style={{ color: "var(--mac-ink-2)" }}>{label}</span>
                    <kbd
                      className="tabular-nums rounded px-1.5 py-0.5 font-mono text-[11px]"
                      style={{
                        background: "var(--mac-control-bg)",
                        color: "var(--mac-ink-1)",
                      }}
                    >
                      {keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          </div>,
          document.body,
        )}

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
