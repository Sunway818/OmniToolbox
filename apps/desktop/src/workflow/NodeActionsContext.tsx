import React from "react";
import type {
  LayoutDirection,
  NodeExecutionRuntime,
  NodeStatusInfo,
  PortMediaType,
  ValidationIssue,
} from "./types";

export interface ConnectingSourceInfo {
  nodeId: string;
  outType: PortMediaType | null;
}

export interface NodeActionHandlers {
  layoutDirection: LayoutDirection;
  runtimeMap: Record<string, NodeExecutionRuntime>;
  statusMap: Record<string, NodeStatusInfo>;
  validationMap: Record<string, ValidationIssue[]>;
  connectingFrom: ConnectingSourceInfo | null;
  onDuplicate: (nodeId: string) => void;
  onToggleDisable: (nodeId: string) => void;
  onDelete: (nodeId: string) => void;
}

export const NodeActionsContext = React.createContext<NodeActionHandlers>({
  layoutDirection: "TB",
  runtimeMap: {},
  statusMap: {},
  validationMap: {},
  connectingFrom: null,
  onDuplicate: () => {},
  onToggleDisable: () => {},
  onDelete: () => {},
});
