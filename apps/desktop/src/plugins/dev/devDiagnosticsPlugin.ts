import type { FrontendPluginModule } from "../types";
import { DevDiagnosticsPanel } from "./DevDiagnosticsPanel";

/**
 * Private Dev-only frontend plugin module.
 * Physically excluded from Public release bundles at Vite build time.
 */
export const devDiagnosticsFrontendPlugin: FrontendPluginModule = {
  id: "dev.frontend.diagnostics",
  name: "开发者调试面板 (Dev)",
  version: "0.9.0-dev",
  tier: "dev",
  description: "提供私人开发版运行时诊断、本地插件热重载与隔离状态检查。",
  DevToolsPanel: DevDiagnosticsPanel,
};
