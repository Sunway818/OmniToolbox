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
  FileText,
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
  Workflow,
  X,
} from "lucide-react";
import type { UploadedFile } from "../api/client";
import { QuickLookModal } from "../components/preview/QuickLookModal";
import { type StudioDomain, useAppStore } from "../stores/useAppStore";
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
import type {
  ExecutionLogEntry,
  LayoutDirection,
  NodeDefinition,
  NodeExecutionRuntime,
  SavedWorkflow,
  WorkflowEdge,
  WorkflowNode,
  WorkflowOutputArtifact,
} from "../workflow/types";
import {
  computeNodeStatusMap,
  getUploadedFilesFromNode,
  groupIssuesByNode,
  validateWorkflow,
} from "../workflow/validation";
import { TrimTimelineModal } from "../workflow/TrimTimelineModal";
import { getAncestorNodeIds } from "../workflow/upstreamMedia";
import { computeFitViewport } from "../workflow/viewportFit";
import { WorkflowInspector } from "../workflow/WorkflowInspector";
import { WorkflowPalette } from "../workflow/WorkflowPalette";
import {
  executeSingleNode,
  runWorkflowPipeline,
} from "../workflow/workflowRunner";

const STORAGE_KEY = "omni_saved_workflows_v7";
const LEGACY_KEYS = [
  "omni_saved_workflows_v6",
  "omni_saved_workflows_v5",
  "omni_saved_workflows_v4",
];

const NODE_TYPES = {
  atelier: AtelierNode,
};

interface HistorySnapshot {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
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
    layoutDirection,
  };
}

function loadSavedWorkflows(): SavedWorkflow[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedWorkflow[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
    // Preserve custom user workflows created in previous versions
    for (const legacyKey of LEGACY_KEYS) {
      const legacyRaw = localStorage.getItem(legacyKey);
      if (legacyRaw) {
        const legacyParsed = JSON.parse(legacyRaw) as SavedWorkflow[];
        const customOnly = legacyParsed
          .filter((w) => !w.builtIn)
          .map((w) => ({
            ...w,
            layoutDirection: (w.layoutDirection || "TB") as LayoutDirection,
            nodes: w.layoutDirection
              ? w.nodes
              : computeAutoLayout(w.nodes, w.edges, "TB"),
          }));
        if (customOnly.length > 0) {
          return [...BUILTIN_WORKFLOWS, ...customOnly];
        }
      }
    }
  } catch {
    // fallback to built-ins
  }
  return BUILTIN_WORKFLOWS;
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
  } = useAppStore();

  const initialList = useMemo(() => loadSavedWorkflows(), []);
  const initialWf = initialList[0];

  const [savedList, setSavedList] = useState<SavedWorkflow[]>(initialList);
  const [activeWorkflowId, setActiveWorkflowId] = useState<string>(
    initialWf.id,
  );
  const [workflowName, setWorkflowName] = useState<string>(initialWf.name);
  const [workflowDesc, setWorkflowDesc] = useState<string>(
    initialWf.description || "",
  );
  const [layoutDirection, setLayoutDirection] = useState<LayoutDirection>(
    initialWf.layoutDirection || "TB",
  );
  const [dirty, setDirty] = useState(false);

  const [nodes, setNodes, onNodesChange] = useNodesState<WorkflowNode>(
    initialWf.nodes.map((n, idx) => (idx === 2 ? { ...n, selected: true } : n)),
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState<WorkflowEdge>(
    initialWf.edges.map((e) => makeNeutralEdge(e)),
  );

  const [leftOpen, setLeftOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 960,
  );
  const [rightOpen, setRightOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 1120,
  );
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>("logs");
  const [wfDropdownOpen, setWfDropdownOpen] = useState(false);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    initialWf.nodes[2]?.id || null,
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
  const [minimapOpen, setMinimapOpen] = useState(true);
  const [minimapPeek, setMinimapPeek] = useState(false);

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

  const abortRef = useRef<AbortController | null>(null);

  const [past, setPast] = useState<HistorySnapshot[]>([]);
  const [future, setFuture] = useState<HistorySnapshot[]>([]);

  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const dirRef = useRef(layoutDirection);
  const runtimeRef = useRef(runtimeMap);
  nodesRef.current = nodes;
  edgesRef.current = edges;
  dirRef.current = layoutDirection;
  runtimeRef.current = runtimeMap;

  // Live pre-execution validation (non-destructive) & unified 8-state status model
  const validationIssues = useMemo(
    () => validateWorkflow(nodes, edges),
    [nodes, edges],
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

  // P0: Deterministic Bounding-Box Auto-Fit inside actual central canvas bounds
  const fitGraphToCanvas = useCallback(
    (duration = 200, overrideNodes?: WorkflowNode[]) => {
      const targetNodes = overrideNodes ?? nodesRef.current;
      const el = canvasWrapRef.current;
      if (!el || targetNodes.length === 0) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 60 || rect.height < 60) return;
      const vp = computeFitViewport(targetNodes, rect.width, rect.height);
      rf.setViewport(vp, { duration });
      setZoomPct(Math.round(vp.zoom * 100));
    },
    [rf],
  );

  // Auto-fit on initial mount & workflow switch (after nodes measure)
  useEffect(() => {
    const t1 = window.setTimeout(() => fitGraphToCanvas(0), 50);
    const t2 = window.setTimeout(() => fitGraphToCanvas(160), 180);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [activeWorkflowId, fitGraphToCanvas]);

  // Auto-fit when panels or bottom console open/close (after 200ms slide transition)
  const panelMountedRef = useRef(false);
  useEffect(() => {
    if (!panelMountedRef.current) {
      panelMountedRef.current = true;
      return;
    }
    const t = window.setTimeout(() => fitGraphToCanvas(220), 230);
    return () => window.clearTimeout(t);
  }, [leftOpen, rightOpen, consoleOpen, fitGraphToCanvas]);

  // Auto-fit on browser window / canvas container resize (debounced, ignores < 8px noise)
  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastW = Math.round(el.getBoundingClientRect().width);
    let lastH = Math.round(el.getBoundingClientRect().height);
    let timer: number | null = null;

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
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

  const pushHistory = useCallback(() => {
    setPast((prev) => [
      ...prev.slice(-39),
      cloneSnapshot(nodesRef.current, edgesRef.current, dirRef.current),
    ]);
    setFuture([]);
    setDirty(true);
  }, []);

  const handleUndo = useCallback(() => {
    setPast((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setFuture((f) => [
        ...f.slice(-39),
        cloneSnapshot(nodesRef.current, edgesRef.current, dirRef.current),
      ]);
      setLayoutDirection(last.layoutDirection);
      setNodes(last.nodes);
      setEdges(last.edges.map((e) => makeNeutralEdge(e)));
      setDirty(true);
      showBanner("info", "已撤销上一步操作");
      return prev.slice(0, -1);
    });
  }, [setEdges, setNodes, showBanner]);

  const handleRedo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      setPast((p) => [
        ...p.slice(-39),
        cloneSnapshot(nodesRef.current, edgesRef.current, dirRef.current),
      ]);
      setLayoutDirection(next.layoutDirection);
      setNodes(next.nodes);
      setEdges(next.edges.map((e) => makeNeutralEdge(e)));
      setDirty(true);
      showBanner("info", "已重做操作");
      return prev.slice(0, -1);
    });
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
      setNodes((curr) =>
        curr.map((n) =>
          n.id === nodeId
            ? { ...n, data: { ...n.data, disabled: !n.data.disabled } }
            : n,
        ),
      );
    },
    [pushHistory, setNodes],
  );

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      pushHistory();
      setNodes((curr) => curr.filter((n) => n.id !== nodeId));
      setEdges((curr) =>
        curr.filter((e) => e.source !== nodeId && e.target !== nodeId),
      );
      if (selectedNodeId === nodeId) setSelectedNodeId(null);
    },
    [pushHistory, selectedNodeId, setEdges, setNodes],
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
        setNodes((curr) => curr.filter((n) => !delIds.has(n.id)));
        setEdges((curr) =>
          curr.filter(
            (ed) =>
              !delEdgeIds.has(ed.id) &&
              !delIds.has(ed.source) &&
              !delIds.has(ed.target),
          ),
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
    [pushHistory, setEdges, showBanner],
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
      setEdges((curr) =>
        reconnectEdge(oldEdge, newConn, curr).map((e) => makeNeutralEdge(e)),
      );
    },
    [pushHistory, setEdges, showBanner],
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

  // Drag Tool from Sidebar onto Canvas (with live drop-zone & placement outline)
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
    }
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      const kind = e.dataTransfer.getData("application/omni-workflow-node");
      setDragCursorPos(null);
      setDraggingTool(null);
      if (!kind || !NODE_DEF_MAP[kind]) return;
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
    },
    [pushHistory, rf, setNodes],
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

  // Inspector Updaters
  const handleUpdateLabel = useCallback(
    (nodeId: string, label: string) => {
      setDirty(true);
      setNodes((curr) =>
        curr.map((n) =>
          n.id === nodeId ? { ...n, data: { ...n.data, label } } : n,
        ),
      );
    },
    [setNodes],
  );

  const handleUpdateParam = useCallback(
    (nodeId: string, key: string, value: unknown) => {
      pushHistory();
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
    [pushHistory, setNodes],
  );

  const handleUpdateParamsBatch = useCallback(
    (nodeId: string, patch: Record<string, unknown>) => {
      pushHistory();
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
    [pushHistory, setNodes],
  );

  const handleUpdateNotes = useCallback(
    (nodeId: string, notes: string) => {
      setDirty(true);
      setNodes((curr) =>
        curr.map((n) =>
          n.id === nodeId ? { ...n, data: { ...n.data, notes } } : n,
        ),
      );
    },
    [setNodes],
  );

  const handleReorderIncomingEdge = useCallback(
    (targetId: string, edgeId: string, dir: -1 | 1) => {
      pushHistory();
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
    [pushHistory, setEdges],
  );

  // Save / Switch / Create / Delete Saved Workflows (preserves layoutDirection!)
  const handleSaveWorkflow = useCallback(() => {
    const cleanName = workflowName.trim() || "未命名工作流";
    const snapshot = cloneSnapshot(
      nodesRef.current,
      edgesRef.current,
      dirRef.current,
    );
    const updated: SavedWorkflow = {
      id: activeWorkflowId,
      name: cleanName,
      description: workflowDesc.trim(),
      layoutDirection: snapshot.layoutDirection,
      updatedAt: Date.now(),
      nodes: snapshot.nodes,
      edges: snapshot.edges,
    };
    setSavedList((prev) => {
      const exists = prev.some((w) => w.id === activeWorkflowId);
      const next = exists
        ? prev.map((w) => (w.id === activeWorkflowId ? updated : w))
        : [updated, ...prev];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
    setDirty(false);
    showBanner("success", `已保存「${cleanName}」`);
  }, [activeWorkflowId, showBanner, workflowDesc, workflowName]);

  const handleSwitchWorkflow = useCallback(
    (wf: SavedWorkflow) => {
      abortRef.current?.abort();
      setActiveWorkflowId(wf.id);
      setWorkflowName(wf.name);
      setWorkflowDesc(wf.description || "");
      const dir = wf.layoutDirection || "TB";
      setLayoutDirection(dir);
      setNodes(wf.nodes);
      setEdges(wf.edges.map((e) => makeNeutralEdge(e)));
      setPast([]);
      setFuture([]);
      setDirty(false);
      setSelectedNodeId(null);
      setWfDropdownOpen(false);
      setBanner(null);
      setShowValidationOnNodes(false);
      setRuntimeMap({});
      setRunSummary({ status: "idle", completed: 0, failed: 0, skipped: 0 });
      setArtifacts([]);
      window.setTimeout(() => fitGraphToCanvas(200, wf.nodes), 60);
    },
    [fitGraphToCanvas, setEdges, setNodes],
  );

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
      name: `未命名工作流 ${savedList.length + 1}`,
      description: "",
      layoutDirection: "TB",
      updatedAt: Date.now(),
      nodes: starterNodes,
      edges: [],
    };
    setSavedList((prev) => {
      const next = [blank, ...prev];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
    handleSwitchWorkflow(blank);
    showBanner("info", "已新建空白竖向工作流");
  }, [handleSwitchWorkflow, savedList.length, showBanner]);

  const handleDeleteWorkflow = useCallback(
    (id: string) => {
      setSavedList((prev) => {
        if (prev.length <= 1) return prev;
        const next = prev.filter((w) => w.id !== id);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        if (id === activeWorkflowId && next[0]) {
          handleSwitchWorkflow(next[0]);
        }
        return next;
      });
    },
    [activeWorkflowId, handleSwitchWorkflow],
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

  // Real Workflow Execution (with Pre-Execution Validation + Real Backend Engine Calls)
  const executePipeline = useCallback(
    async (startFromNodeId?: string) => {
      if (runSummary.status === "running") {
        abortRef.current?.abort();
        return;
      }

      setShowValidationOnNodes(true);
      const issues = validateWorkflow(nodesRef.current, edgesRef.current);
      const errors = issues.filter((i) => i.severity === "error");

      if (!startFromNodeId && errors.length > 0) {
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

      const controller = new AbortController();
      abortRef.current = controller;

      setConsoleOpen(true);
      setConsoleTab("logs");
      setBanner(null);

      // Prepare existing outputs when retrying from a failed node
      const existingOutputs = new Map<string, UploadedFile[]>();
      if (startFromNodeId) {
        for (const [nid, rt] of Object.entries(runtimeRef.current)) {
          if (rt.outputs && rt.outputs.length > 0) {
            existingOutputs.set(nid, rt.outputs);
          }
        }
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
      appendLog({
        level: "info",
        message: startFromNodeId
          ? "开始从失败节点重试执行工作流"
          : `开始执行工作流「${workflowName}」`,
      });

      const result = await runWorkflowPipeline(
        nodesRef.current,
        edgesRef.current,
        {
          onNodeUpdate: (nodeId, patch) => {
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
          onLog: appendLog,
          onArtifact: (art) => {
            setArtifacts((prev) => {
              const filtered = prev.filter((a) => a.id !== art.id);
              return [...filtered, art];
            });
          },
        },
        controller.signal,
        startFromNodeId ? existingOutputs : undefined,
        startFromNodeId,
      );

      setEdges((curr) => curr.map((e) => makeNeutralEdge(e, false)));
      abortRef.current = null;
      setRunSummary(result);

      if (result.status === "success") {
        setConsoleTab("outputs");
        showBanner(
          "success",
          `工作流执行完成：成功 ${result.completed} 个节点，总耗时 ${result.totalElapsedSec}s`,
        );
      } else if (result.status === "failed") {
        setConsoleTab("errors");
        showBanner(
          "error",
          `工作流执行中断：${result.failed} 个节点失败，请在底部控制台查看详情或重试`,
        );
      } else {
        showBanner("warning", "已停止工作流执行");
      }
    },
    [
      appendLog,
      focusNode,
      health,
      runSummary.status,
      setEdges,
      showBanner,
      workflowName,
    ],
  );

  // Single-Node Real Test Execution
  const handleTestSingleNode = useCallback(
    async (nodeId: string) => {
      const node = nodesRef.current.find((n) => n.id === nodeId);
      if (!node || runSummary.status === "running") return;
      if (!health) {
        showBanner("error", "本地处理引擎未连接，无法测试节点");
        return;
      }

      const incoming = edgesRef.current.filter((e) => e.target === nodeId);
      const upstreamFiles: UploadedFile[] = [];
      for (const e of incoming) {
        const rtOuts = runtimeRef.current[e.source]?.outputs;
        if (rtOuts && rtOuts.length > 0) {
          upstreamFiles.push(...rtOuts);
        } else {
          const srcNode = nodesRef.current.find((n) => n.id === e.source);
          if (srcNode && srcNode.data.kind === "file_input") {
            upstreamFiles.push(...getUploadedFilesFromNode(srcNode));
          }
        }
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setConsoleOpen(true);
      setConsoleTab("logs");

      const t0 = performance.now();
      setRuntimeMap((prev) => ({
        ...prev,
        [nodeId]: {
          ...(prev[nodeId] || { state: "idle" }),
          state: "running",
          progress: 5,
          message: "正在单步测试...",
          error: undefined,
          inputs: upstreamFiles,
        },
      }));
      appendLog({
        level: "info",
        nodeId,
        nodeLabel: node.data.label,
        message: `单步测试节点「${node.data.label}」`,
      });

      try {
        const res = await executeSingleNode(
          node,
          upstreamFiles,
          {
            onNodeUpdate: (id, patch) =>
              setRuntimeMap((prev) => ({
                ...prev,
                [id]: { ...(prev[id] || { state: "idle" }), ...patch },
              })),
            onLog: appendLog,
            onArtifact: () => {},
          },
          controller.signal,
        );
        const elapsedSec = Number(
          Math.max(0.01, (performance.now() - t0) / 1000).toFixed(2),
        );
        setRuntimeMap((prev) => ({
          ...prev,
          [nodeId]: {
            ...(prev[nodeId] || { state: "idle" }),
            state: "success",
            progress: 100,
            elapsedSec,
            outputs: res.outputs,
            downloadTaskId: res.taskId,
          },
        }));
        for (const f of res.outputs) {
          setArtifacts((prev) => [
            ...prev.filter((a) => a.id !== `${nodeId}_${f.file_id}`),
            {
              id: `${nodeId}_${f.file_id}`,
              nodeId,
              nodeLabel: node.data.label,
              file: f,
              taskId: res.taskId,
              isFinalOutput: node.data.kind === "file_output",
            },
          ]);
        }
        appendLog({
          level: "success",
          nodeId,
          nodeLabel: node.data.label,
          message: `单步测试成功（${elapsedSec}s），产出 ${res.outputs.length} 个文件`,
        });
        showBanner("success", `「${node.data.label}」测试成功（${elapsedSec}s）`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setRuntimeMap((prev) => ({
          ...prev,
          [nodeId]: {
            ...(prev[nodeId] || { state: "idle" }),
            state: "failed",
            error: msg,
          },
        }));
        appendLog({
          level: "error",
          nodeId,
          nodeLabel: node.data.label,
          message: `单步测试失败：${msg}`,
        });
        showBanner("error", `「${node.data.label}」测试失败：${msg}`);
      } finally {
        abortRef.current = null;
      }
    },
    [appendLog, health, runSummary.status, showBanner],
  );

  // Pre-Run Strict Upstream Ancestor Subgraph (for accurate timeline trimming)
  const handleRunUpstream = useCallback(
    async (targetNodeId: string) => {
      const targetNode = nodesRef.current.find((n) => n.id === targetNodeId);
      if (!targetNode || runSummary.status === "running") return;
      if (!health) {
        setConsoleOpen(true);
        setConsoleTab("errors");
        showBanner("error", "本地处理引擎未连接，无法执行上游节点");
        return;
      }

      const ancestors = getAncestorNodeIds(targetNodeId, edgesRef.current);
      if (ancestors.size === 0) return;

      // Ensure every active upstream file_input has uploaded files
      for (const aid of ancestors) {
        const an = nodesRef.current.find((n) => n.id === aid);
        if (an && !an.data.disabled && an.data.kind === "file_input") {
          if (getUploadedFilesFromNode(an).length === 0) {
            focusNode(an.id);
            showBanner(
              "error",
              `上游「${an.data.label}」尚未上传源文件，请先导入文件`,
            );
            return;
          }
        }
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setConsoleOpen(true);
      setConsoleTab("logs");
      setBanner(null);

      const existingOutputs = new Map<string, UploadedFile[]>();
      for (const [nid, rt] of Object.entries(runtimeRef.current)) {
        if (!ancestors.has(nid) && rt.outputs && rt.outputs.length > 0) {
          existingOutputs.set(nid, rt.outputs);
        }
      }

      setRunSummary({
        status: "running",
        completed: 0,
        failed: 0,
        skipped: 0,
      });
      appendLog({
        level: "info",
        nodeId: targetNodeId,
        nodeLabel: targetNode.data.label,
        message: `为「${targetNode.data.label}」预执行 ${ancestors.size} 个上游节点以获取准确音频`,
      });

      const result = await runWorkflowPipeline(
        nodesRef.current,
        edgesRef.current,
        {
          onNodeUpdate: (nodeId, patch) => {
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
          onLog: appendLog,
          onArtifact: (art) => {
            setArtifacts((prev) => [
              ...prev.filter((a) => a.id !== art.id),
              art,
            ]);
          },
        },
        controller.signal,
        existingOutputs,
        undefined,
        ancestors,
      );

      setEdges((curr) => curr.map((e) => makeNeutralEdge(e, false)));
      abortRef.current = null;
      setRunSummary(result);

      if (result.status === "success") {
        showBanner(
          "success",
          `上游节点执行完成（${result.totalElapsedSec}s），已加载准确音频供精准裁剪`,
        );
      } else if (result.status === "failed") {
        setConsoleTab("errors");
        showBanner("error", "上游预执行失败，请在控制台查看具体错误");
      } else {
        showBanner("warning", "已停止上游预执行");
      }
    },
    [appendLog, focusNode, health, runSummary.status, setEdges, showBanner],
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
    }),
    [
      connectingFrom,
      handleDeleteNode,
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
  const errorCount =
    validationIssues.filter((i) => i.severity === "error").length +
    Object.values(runtimeMap).filter((r) => r.state === "failed").length;

  return (
    <div className="wf-mac flex h-screen w-screen flex-col overflow-hidden">
      {/* =================================================================
          Region 1: Top Application Toolbar (48px Control Center)
          ================================================================= */}
      <header
        className="z-30 flex h-[48px] shrink-0 items-center justify-between gap-3 px-3 select-none"
        style={{
          background: "var(--mac-toolbar-bg)",
          borderBottom: "1px solid var(--mac-divider)",
        }}
      >
        {/* Left: Sidebar Toggle + OmniToolbox Identity + Workflow Breadcrumb */}
        <div className="flex min-w-0 items-center gap-1.5">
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
            className="mx-1 h-4 w-px shrink-0"
            style={{ background: "var(--mac-divider)" }}
          />

          <div className="flex shrink-0 items-center gap-2 px-0.5">
            <span
              className="flex h-[22px] w-[22px] items-center justify-center rounded-[6px]"
              style={{
                background: "var(--mac-ink-1)",
                color: "var(--mac-surface)",
              }}
            >
              <span
                className="h-2 w-2 rounded-full border-[1.7px]"
                style={{ borderColor: "currentColor" }}
              />
            </span>
            <span
              className="hidden text-[13.5px] font-semibold tracking-[-0.015em] md:inline"
              style={{ color: "var(--mac-ink-1)" }}
            >
              OmniToolbox
            </span>
          </div>

          <span
            className="hidden text-[12px] md:inline"
            style={{ color: "var(--mac-ink-3)" }}
          >
            /
          </span>

          {/* Workflow Name & Switcher */}
          <div className="relative flex min-w-0 items-center gap-1">
            <input
              type="text"
              value={workflowName}
              onChange={(e) => {
                setWorkflowName(e.target.value);
                setDirty(true);
              }}
              aria-label="当前工作流名称"
              className="h-[30px] w-[124px] truncate rounded-[6px] border border-transparent bg-transparent px-2 text-[13px] font-semibold transition-colors hover:border-[var(--mac-divider)] hover:bg-[var(--mac-surface)] focus:border-[var(--mac-blue)] focus:bg-[var(--mac-surface)] focus:outline-none sm:w-[152px]"
              style={{ color: "var(--mac-ink-1)" }}
            />

            <button
              type="button"
              onClick={() => setWfDropdownOpen((v) => !v)}
              className="mac-icon-btn flex h-[28px] w-[28px] shrink-0 cursor-pointer items-center justify-center"
              title="切换或新建工作流"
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
                  className="absolute top-[36px] left-0 z-40 w-[248px] overflow-hidden rounded-[9px] p-1.5"
                  style={{
                    background: "var(--mac-surface)",
                    border: "1px solid var(--mac-border)",
                    boxShadow: "var(--mac-popover-shadow)",
                  }}
                >
                  <button
                    type="button"
                    onClick={handleCreateBlank}
                    className="flex w-full cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 py-2 text-left text-[12px] font-medium transition-colors hover:bg-[var(--mac-blue-soft)]"
                    style={{ color: "var(--mac-blue)" }}
                  >
                    <Plus size={13.5} strokeWidth={1.9} />
                    新建空白工作流
                  </button>
                  <div
                    className="my-1.5 h-px"
                    style={{ background: "var(--mac-divider)" }}
                  />
                  <div className="max-h-[220px] space-y-0.5 overflow-y-auto">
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
                </div>
              </>
            )}
          </div>
        </div>

        {/* Center: Recessed Native macOS Segmented Workspace Switcher */}
        <nav
          aria-label="工作室切换"
          className="mac-segmented flex shrink-0 items-center"
        >
          {NAV_TABS.map((tab) => {
            const active = domain === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setDomain(tab.id)}
                className={`mac-segmented-item inline-flex h-[26px] cursor-pointer items-center gap-1.5 px-2.5 text-[12px] whitespace-nowrap ${
                  active ? "is-active font-semibold" : "font-medium"
                }`}
              >
                <span
                  style={{
                    color: active ? "var(--mac-blue)" : "var(--mac-ink-2)",
                  }}
                >
                  {tab.icon}
                </span>
                <span className="hidden xl:inline">{tab.label}</span>
                <span className="xl:hidden">{tab.shortLabel}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Clearly Grouped Toolbar Controls (Edit | Save & Run | View) */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Edit & Search Group */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSpotlightOpen(true)}
              className="mac-icon-btn inline-flex h-[32px] cursor-pointer items-center gap-1.5 px-2.5 text-[12px] font-medium"
              title="全局搜索 (Ctrl + K)"
              aria-label="全局搜索"
            >
              <Search size={14} strokeWidth={1.75} />
              <span className="hidden xl:inline">搜索</span>
            </button>

            <button
              type="button"
              disabled={past.length === 0 || isRunning}
              onClick={handleUndo}
              className="mac-icon-btn flex h-[32px] w-[32px] cursor-pointer items-center justify-center"
              title="撤销 (Ctrl + Z)"
              aria-label="撤销"
            >
              <Undo2 size={14.5} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              disabled={future.length === 0 || isRunning}
              onClick={handleRedo}
              className="mac-icon-btn flex h-[32px] w-[32px] cursor-pointer items-center justify-center"
              title="重做 (Ctrl + Shift + Z)"
              aria-label="重做"
            >
              <Redo2 size={14.5} strokeWidth={1.75} />
            </button>
          </div>

          <span
            className="mx-0.5 h-4 w-px"
            style={{ background: "var(--mac-divider)" }}
          />

          {/* Primary & Secondary Action Group */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleSaveWorkflow}
              className="mac-push-btn inline-flex h-[32px] cursor-pointer items-center gap-1.5 px-3 text-[12px] font-medium"
              title="保存当前工作流"
            >
              <Save size={13.5} strokeWidth={1.75} />
              <span className="hidden sm:inline">保存</span>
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
              className="mac-primary-btn inline-flex h-[32px] cursor-pointer items-center gap-1.5 px-3.5 text-[12.5px] font-semibold"
              style={
                isRunning
                  ? {
                      background: "var(--mac-red)",
                      borderColor: "var(--mac-red)",
                      boxShadow: "0 1px 3px rgba(229, 72, 77, 0.3)",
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
              title={darkMode ? "切换浅色外观" : "切换深色外观"}
              aria-label={darkMode ? "切换浅色外观" : "切换深色外观"}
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
          onDeleteWorkflow={handleDeleteWorkflow}
        />

        {/* Center Column: Docked Canvas Toolbar + Calm Canvas + Resizable Bottom Execution Console */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Canvas Control Toolbar (Segmented Layout Direction + Secondary Buttons) */}
          <div
            className="flex h-[40px] shrink-0 items-center justify-between gap-2 px-3 select-none"
            style={{
              background: "var(--mac-subbar-bg)",
              borderBottom: "1px solid var(--mac-divider)",
            }}
          >
            <div className="flex items-center gap-2">
              {/* Segmented Control for Layout Direction */}
              <div
                role="group"
                aria-label="流程方向切换"
                className="mac-segmented flex items-center"
              >
                <button
                  type="button"
                  onClick={() => handleAutoLayout("TB")}
                  className={`mac-segmented-item inline-flex h-[24px] cursor-pointer items-center gap-1 px-2.5 text-[11.5px] ${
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
                  className={`mac-segmented-item inline-flex h-[24px] cursor-pointer items-center gap-1 px-2.5 text-[11.5px] ${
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
                className="h-4 w-px"
                style={{ background: "var(--mac-divider)" }}
              />

              {/* Distinct Secondary Buttons for Auto Layout & Fit to View */}
              <button
                type="button"
                onClick={() => handleAutoLayout()}
                className="mac-push-btn inline-flex h-[28px] cursor-pointer items-center gap-1.5 px-2.5 text-[11.5px] font-medium"
                title="按图谱关系自动整理节点位置"
              >
                <LayoutGrid size={12.5} strokeWidth={1.8} />
                <span>自动排版</span>
              </button>

              <button
                type="button"
                onClick={() => fitGraphToCanvas(200)}
                className="mac-push-btn inline-flex h-[28px] cursor-pointer items-center gap-1.5 px-2.5 text-[11.5px] font-medium"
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
            {/* Quiet Action / Validation Banner */}
            {banner && (
              <div
                className="absolute top-2.5 right-3 z-30 flex max-w-[min(420px,calc(100%-24px))] items-center gap-2 rounded-[7px] px-3 py-1.5 text-[12px]"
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
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                onReconnect={onReconnect}
                edgesReconnectable
                onConnectStart={onConnectStart}
                onConnectEnd={onConnectEnd}
                onNodeDragStart={() => pushHistory()}
                onNodeClick={(_, node) => {
                  setSelectedNodeId(node.id);
                }}
                onPaneClick={() => {
                  setSelectedNodeId(null);
                  setWfDropdownOpen(false);
                }}
                onMove={(_, viewport: Viewport) => {
                  setZoomPct(Math.round(viewport.zoom * 100));
                }}
                minZoom={0.35}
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

                {/* P1: Enhanced Collapsible & Hover-Peek Navigable MiniMap */}
                <div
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
                        maskStrokeColor={darkMode ? "#0A84FF" : "#007AFF"}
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
            onHeightSettled={() => fitGraphToCanvas(180)}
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
              color: engineOnline ? "var(--mac-green)" : "var(--mac-orange)",
            }}
          >
            <span
              className="h-2 w-2 rounded-full"
              style={{
                background: engineOnline
                  ? "var(--mac-green)"
                  : "var(--mac-orange)",
              }}
            />
            <span>{engineOnline ? "引擎已连接" : "引擎离线"}</span>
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
            {errorCount > 0 && (
              <span
                className="rounded-full px-1.5 text-[10px] font-semibold"
                style={{
                  background: "var(--mac-red-soft)",
                  color: "var(--mac-red)",
                }}
              >
                {errorCount}
              </span>
            )}
            {errorCount === 0 && artifacts.length > 0 && (
              <span
                className="rounded-full px-1.5 text-[10px] font-semibold"
                style={{
                  background: "var(--mac-control-bg)",
                  color: "var(--mac-ink-2)",
                }}
              >
                {artifacts.length}
              </span>
            )}
          </button>

          <span
            className="hidden h-3.5 w-px md:block"
            style={{ background: "var(--mac-divider)" }}
          />

          {/* 3. Execution State */}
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
