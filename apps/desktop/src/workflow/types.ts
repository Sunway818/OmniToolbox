import type { Edge, Node } from "@xyflow/react";
import type { UploadedFile } from "../api/client";

export type PortMediaType =
  | "any"
  | "video"
  | "audio"
  | "pdf"
  | "office"
  | "image";

export type NodeCategory = "io" | "video" | "audio" | "doc" | "image" | "plugin";

export type LayoutDirection = "TB" | "LR";

export type NodeExecutionState =
  | "idle"
  | "waiting"
  | "running"
  | "success"
  | "failed"
  | "skipped"
  | "disabled";

/** Complete 8-state unified visual status combining real configuration + real execution state. */
export type NodeVisualState =
  | "unconfigured"
  | "idle"
  | "ready"
  | "running"
  | "success"
  | "failed"
  | "skipped"
  | "disabled";

export interface NodeStatusInfo {
  state: NodeVisualState;
  label: string;
  detail?: string;
}

export interface NodeExecutionRuntime {
  state: NodeExecutionState;
  progress?: number;
  message?: string;
  error?: string;
  startedAt?: number;
  finishedAt?: number;
  elapsedSec?: number;
  taskIds?: string[];
  inputs?: UploadedFile[];
  outputs?: UploadedFile[];
  /** Exact 1-to-1 mapping from output file_id to the backend task_id that produced it. */
  outputTaskMap?: Record<string, string>;
  /** Exact 1-to-1 mapping from output file_id to its resolved delivery filename. */
  outputNameMap?: Record<string, string>;
  downloadTaskId?: string;
}

export interface ValidationIssue {
  id: string;
  severity: "error" | "warning";
  nodeId?: string;
  edgeId?: string;
  code: string;
  message: string;
}

export interface ExecutionLogEntry {
  id: string;
  timestamp: number;
  level: "info" | "success" | "warn" | "error";
  nodeId?: string;
  nodeLabel?: string;
  message: string;
}

export interface WorkflowOutputArtifact {
  id: string;
  nodeId: string;
  nodeLabel: string;
  file: UploadedFile;
  taskId?: string;
  downloadName?: string;
  isFinalOutput: boolean;
}

export interface WorkflowNodeData extends Record<string, unknown> {
  kind: string;
  label: string;
  params: Record<string, unknown>;
  disabled?: boolean;
  notes?: string;
}

export type WorkflowNode = Node<WorkflowNodeData, "atelier">;
export type WorkflowEdge = Edge;

export interface WorkflowParamField {
  key: string;
  label: string;
  type: "text" | "password" | "select" | "number" | "toggle" | "files" | "logo_file" | "time";
  placeholder?: string;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  helper?: string;
}

export interface NodeSummaryRow {
  label: string;
  value: string;
}

export interface NodeDefinition {
  kind: string;
  title: string;
  shortDesc: string;
  category: NodeCategory;
  iconName:
    | "upload"
    | "download"
    | "film"
    | "clapperboard"
    | "sparkles"
    | "scissors"
    | "crop"
    | "arrow-left-right"
    | "git-merge"
    | "volume"
    | "file-type"
    | "layers"
    | "split"
    | "minimize"
    | "maximize"
    | "stamp"
    | "lock"
    | "file-output"
    | "image"
    | "scan-text"
    | "scan-line"
    | "plug";
  inputType: PortMediaType | null;
  outputType: PortMediaType | null;
  multiInput?: boolean;
  pluginMeta?: {
    pluginId: string;
    pluginName: string;
    pluginVersion: string;
  };
  defaultParams: Record<string, unknown>;
  fields: WorkflowParamField[];
  summarizeInline: (params: Record<string, unknown>) => string;
  summarizeKv: (params: Record<string, unknown>) => NodeSummaryRow[];
}

export type StageGroupColor = "sage" | "amber" | "slate" | "plum";

export interface WorkflowStageGroup {
  id: string;
  title: string;
  color: StageGroupColor;
  nodeIds: string[];
}

export interface SavedWorkflow {
  id: string;
  name: string;
  description?: string;
  layoutDirection?: LayoutDirection;
  updatedAt: number;
  builtIn?: boolean;
  starter?: boolean;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  groups?: WorkflowStageGroup[];
}
