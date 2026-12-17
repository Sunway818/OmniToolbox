import type React from "react";
import type { AppEdition, PluginTier } from "../api/client";

export interface FrontendPluginModule {
  id: string;
  name: string;
  version: string;
  tier: PluginTier;
  description: string;
  /** Optional Settings developer panel component (physically excluded in public builds). */
  DevToolsPanel?: React.FC;
  onRegister?: () => void;
  onUnload?: () => void;
}

export interface EditionBundle {
  edition: AppEdition;
  frontendPlugins: FrontendPluginModule[];
}
