import React from "react";
import { AlertCircle, RefreshCw, RotateCcw } from "lucide-react";

interface StudioErrorBoundaryProps {
  variant?: "atelier" | "workflow";
  resetKey?: string;
  onFallbackHome?: () => void;
  children: React.ReactNode;
}

interface StudioErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Local studio-level ErrorBoundary protecting lazy studio chunks and runtime rendering.
 * Keeps Workflow Studio strictly lazy-loaded while providing clear, actionable recovery.
 */
export class StudioErrorBoundary extends React.Component<
  StudioErrorBoundaryProps,
  StudioErrorBoundaryState
> {
  state: StudioErrorBoundaryState = {
    hasError: false,
    errorMessage: "",
  };

  static getDerivedStateFromError(error: unknown): StudioErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message
        : "模块加载或渲染异常，请重试。";
    return { hasError: true, errorMessage: message };
  }

  componentDidUpdate(prevProps: StudioErrorBoundaryProps) {
    if (
      this.state.hasError &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ hasError: false, errorMessage: "" });
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, errorMessage: "" });
  };

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isWorkflow = this.props.variant === "workflow";
    const isChunkLoadError =
      /chunk|dynamically imported module|loading css|failed to fetch/i.test(
        this.state.errorMessage,
      );

    if (isWorkflow) {
      return (
        <div
          className="wf-mac flex min-h-screen w-full items-center justify-center overflow-y-auto p-6"
          style={{
            background: "var(--mac-canvas-bg)",
            color: "var(--mac-ink-1)",
          }}
        >
          <div
            role="alert"
            className="w-full max-w-md space-y-4 rounded-[12px] p-6 text-center"
            style={{
              background: "var(--mac-surface)",
              border: "1px solid var(--mac-border)",
              boxShadow: "var(--mac-popover-shadow)",
            }}
          >
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/12 text-rose-600 dark:text-rose-400">
              <AlertCircle size={20} aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 className="text-balance text-[15px] font-semibold">
                {isChunkLoadError ? "工作流工作室模块加载失败" : "工作流工作室遇到异常"}
              </h2>
              <p
                className="break-words text-[12.5px] leading-relaxed"
                style={{ color: "var(--mac-ink-2)" }}
              >
                {this.state.errorMessage}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleRetry}
                className="mac-primary-btn inline-flex h-[32px] cursor-pointer items-center gap-1.5 px-3.5 text-[12px] font-medium"
              >
                <RotateCcw size={13} aria-hidden="true" />
                重试加载
              </button>
              <button
                type="button"
                onClick={this.handleReload}
                className="mac-push-btn inline-flex h-[32px] cursor-pointer items-center gap-1.5 px-3.5 text-[12px] font-medium"
              >
                <RefreshCw size={13} aria-hidden="true" />
                刷新应用
              </button>
              {this.props.onFallbackHome && (
                <button
                  type="button"
                  onClick={() => {
                    this.handleRetry();
                    this.props.onFallbackHome?.();
                  }}
                  className="mac-push-btn inline-flex h-[32px] cursor-pointer items-center gap-1.5 px-3.5 text-[12px] font-medium"
                >
                  返回文档工作室
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div
        role="alert"
        className="flex min-h-[280px] flex-col items-center justify-center gap-4 rounded-[26px] border p-8 text-center"
        style={{
          background: "var(--glass-stage)",
          borderColor: "var(--hairline-strong)",
          color: "var(--ink-primary)",
        }}
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-rose-500/12 text-rose-700 dark:text-rose-300">
          <AlertCircle size={20} aria-hidden="true" />
        </div>
        <div className="w-full min-w-0 max-w-md space-y-1">
          <h2 className="text-balance text-[15px] font-semibold">
            {isChunkLoadError ? "工作室模块加载失败" : "当前工作室遇到渲染异常"}
          </h2>
          <p
            className="break-words text-[12.5px] leading-relaxed"
            style={{ color: "var(--ink-secondary)" }}
          >
            {this.state.errorMessage}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={this.handleRetry}
            className="btn-espresso inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-medium"
          >
            <RotateCcw size={13} aria-hidden="true" />
            重试加载
          </button>
          <button
            type="button"
            onClick={this.handleReload}
            className="btn-ghost-glass inline-flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-medium"
          >
            <RefreshCw size={13} aria-hidden="true" />
            刷新页面
          </button>
        </div>
      </div>
    );
  }
}
