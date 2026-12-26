---
name: OmniToolbox
description: Operate-mode local-first macOS desktop workbench locking two strictly separated yet harmonized visual systems — Warm Alabaster Atelier standalone studios and the .wf-mac Tinted macOS Vibrancy Sequoia workflow canvas.
colors:
  espresso-top: "#3b322a"
  espresso-bottom: "#231e19"
  espresso-cta-text: "#fbf8f3"
  espresso-dark-top: "#f2eee6"
  espresso-dark-bottom: "#e2dcd1"
  espresso-dark-text: "#1c1a18"
  alabaster-canvas-start: "#f3efe8"
  alabaster-canvas-end: "#e7e1d7"
  alabaster-stage: "rgba(255, 253, 249, 0.72)"
  alabaster-elevated: "rgba(255, 254, 251, 0.92)"
  alabaster-sidebar: "rgba(247, 244, 238, 0.64)"
  alabaster-topbar: "rgba(243, 239, 232, 0.86)"
  alabaster-well: "rgba(82, 68, 52, 0.058)"
  charcoal-canvas-start: "#1c1c1e"
  charcoal-canvas-end: "#141416"
  charcoal-stage: "rgba(36, 36, 39, 0.78)"
  charcoal-elevated: "rgba(48, 48, 52, 0.92)"
  ink-primary: "#26211c"
  ink-secondary: "#544c43"
  ink-muted: "#5f564c"
  ink-primary-dark: "#f2efe9"
  ink-secondary-dark: "#c0bab0"
  ink-muted-dark: "#a6a096"
  hairline-light: "rgba(74, 60, 44, 0.085)"
  hairline-strong-light: "rgba(74, 60, 44, 0.16)"
  hairline-dark: "rgba(255, 250, 244, 0.085)"
  mineral-terracotta: "#87331e"
  mineral-terracotta-dark: "#df846e"
  mineral-slate: "#365b78"
  mineral-slate-dark: "#7aa9cc"
  mineral-ochre: "#8a5310"
  mineral-ochre-dark: "#e0a960"
  mineral-plum: "#6c4957"
  mineral-plum-dark: "#c099a8"
  mineral-sage: "#2d6652"
  mineral-sage-dark: "#6db39a"
  mineral-espresso: "#6b5845"
  wf-slate-blue: "#2e6bb5"
  wf-slate-blue-dark: "#64a6f0"
  wf-window-bg: "#f6f4f0"
  wf-toolbar-bg: "rgba(249, 248, 245, 0.78)"
  wf-sidebar-bg: "rgba(244, 242, 238, 0.78)"
  wf-inspector-bg: "rgba(247, 245, 242, 0.86)"
  wf-canvas-bg: "#fcfbf9"
  wf-vibrant-bg: "rgba(255, 255, 255, 0.78)"
  wf-console-header: "rgba(246, 244, 240, 0.92)"
  wf-console-body: "#faf9f7"
  wf-statusbar-bg: "rgba(245, 243, 239, 0.92)"
  wf-surface: "#ffffff"
  wf-surface-subtle: "#f7f6f3"
  wf-wire: "#b9b4ac"
  wf-window-bg-dark: "#18181a"
  wf-canvas-bg-dark: "#151517"
  wf-sidebar-bg-dark: "rgba(29, 29, 32, 0.80)"
  wf-inspector-bg-dark: "rgba(30, 30, 34, 0.86)"
  wf-vibrant-bg-dark: "rgba(38, 38, 43, 0.80)"
  wf-surface-dark: "#26262a"
  wf-wire-dark: "#6f6f77"
  wf-ink-1-dark: "#f3f2ef"
  wf-ink-2-dark: "#c4c2bd"
  wf-ink-3-dark: "#a3a19c"
typography:
  page-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"PingFang SC\", \"Microsoft YaHei UI\", \"Segoe UI\", sans-serif"
    fontSize: "26px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.03em"
  brand-title:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"PingFang SC\", \"Microsoft YaHei UI\", \"Segoe UI\", sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.02em"
  body-studio:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"PingFang SC\", \"Microsoft YaHei UI\", \"Segoe UI\", sans-serif"
    fontSize: "13.5px"
    fontWeight: 500
    lineHeight: 1.45
    letterSpacing: "0em"
  workbench-control:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Text\", \"PingFang SC\", \"Microsoft YaHei UI\", \"Segoe UI\", sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.35
    letterSpacing: "0em"
  eyebrow:
    fontFamily: "-apple-system, BlinkMacSystemFont, \"SF Pro Display\", \"PingFang SC\", \"Microsoft YaHei UI\", \"Segoe UI\", sans-serif"
    fontSize: "10.5px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "0.14em"
    fontFeature: "\"tnum\" 1"
  metric-mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0em"
    fontFeature: "\"tnum\" 1"
rounded:
  wf-segment-item: "6px"
  wf-control: "7px"
  wf-segment-track: "8px"
  wf-search: "8px"
  wf-inspector-group: "10px"
  wf-hud: "11px"
  wf-popover: "12px"
  wf-node: "13px"
  dropzone-append: "14px"
  nav-item: "15px"
  atelier-stage: "28px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  stage-max-width: "920px"
  sidebar-width: "252px"
  wf-inspector-width: "280px"
  wf-node-width: "224px"
  wf-topbar-height: "56px"
  wf-hud-height: "36px"
  wf-statusbar-height: "28px"
components:
  atelier-button-primary:
    backgroundColor: "{colors.espresso-bottom}"
    textColor: "{colors.espresso-cta-text}"
    typography: "{typography.body-studio}"
    rounded: "{rounded.pill}"
    padding: "10px 20px"
  atelier-button-primary-hover:
    backgroundColor: "{colors.espresso-top}"
    textColor: "{colors.espresso-cta-text}"
  atelier-button-ghost:
    backgroundColor: "{colors.alabaster-well}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.workbench-control}"
    rounded: "{rounded.pill}"
    padding: "6px 14px"
  atelier-button-ghost-hover:
    backgroundColor: "{colors.alabaster-elevated}"
    textColor: "{colors.ink-primary}"
  atelier-glass-stage:
    backgroundColor: "{colors.alabaster-stage}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.atelier-stage}"
    padding: "24px"
  atelier-input:
    backgroundColor: "{colors.alabaster-elevated}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.workbench-control}"
    rounded: "{rounded.pill}"
    padding: "6px 14px"
  wf-button-primary:
    backgroundColor: "{colors.espresso-bottom}"
    textColor: "{colors.espresso-cta-text}"
    typography: "{typography.workbench-control}"
    rounded: "{rounded.wf-search}"
    height: "30px"
    padding: "0 14px"
  wf-button-push:
    backgroundColor: "{colors.wf-surface}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.workbench-control}"
    rounded: "{rounded.wf-control}"
    height: "30px"
    padding: "0 10px"
  wf-button-push-hover:
    backgroundColor: "{colors.wf-surface-subtle}"
    textColor: "{colors.ink-primary}"
  wf-button-icon:
    backgroundColor: "{colors.wf-window-bg}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.wf-control}"
    size: "30px"
  wf-field:
    backgroundColor: "{colors.wf-surface}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.workbench-control}"
    rounded: "{rounded.wf-control}"
    height: "30px"
    padding: "0 10px"
  wf-node-card:
    backgroundColor: "{colors.wf-surface}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.workbench-control}"
    rounded: "{rounded.wf-node}"
    width: "224px"
    padding: "10px 12px"
---

# Design System: OmniToolbox

<!-- impeccable:design-map -->
Name: OmniToolbox
Colors: primary: espresso-top #3b322a; secondary: mineral-terracotta #87331e; neutral: alabaster-canvas-start #f3efe8; primary: espresso-bottom #231e19; primary: espresso-cta-text #fbf8f3 (+56 more in the sidecar)
Fonts: -apple-system (page-title, brand-title, body-studio, workbench-control); ui-monospace (metric-mono)
Type sizes: page-title 26px, brand-title 15px, body-studio 13.5px, workbench-control 12px, metric-mono 11px
Spacing: xs 4px, sm 8px, md 12px, lg 16px, xl 24px, stage-max-width 920px, sidebar-width 252px, wf-inspector-width 280px, wf-node-width 224px, wf-topbar-height 56px, wf-hud-height 36px (+1 more in the frontmatter)
Radius: wf-segment-item 6px, wf-control 7px, wf-segment-track 8px, wf-search 8px, wf-inspector-group 10px, wf-hud 11px, wf-popover 12px, wf-node 13px, dropzone-append 14px, nav-item 15px (+2 more in the frontmatter)
North Star: "Warm Porcelain Workbench & Native macOS Sequoia Canvas"（暖瓷案台与原生 macOS 工作流画布）
Elevation:
- The Quiet Horizon Rule.
- The Portal Escape Rule.
- The Animation Separation Rule.
Don't:
- Don't 混改两套视觉体系：禁止把 `.glass-stage` 或 `28px` 大圆角浮卡塞进 `.wf-mac` 工作流面板，也禁止把工作流 `--mac-*` 变量暴露到独立工作室主舞台中破坏暖瓷一体感。
- Don't 在 `.wf-mac` 工作流组件中硬编码 `#007AFF`、`#2D6652`、`#E5484D` 等旧色值，一切交互与语义色必须消费 `--mac-blue`、`--mac-green`、`--mac-orange`、`--mac-red` CSS 变量。
- Don't 使用花哨多色渐变、大面积饱和色块浮卡、沉重弥散阴影、霓虹发光节点边框或炫彩动画连线；也不要在节点卡片上堆砌常驻的“入/出”页脚噪音或常显的悬浮快捷条。
- Don't 在独立工作室 `GlassStage` 内层层嵌套浮卡，也不要在可横滚 `SegmentedControl` 容器上开启 `backdrop-filter`（防 Chromium 合成闪影）。
- Don't 伪造假进度条、假缩略图、虚构耗时或对加密 PDF 强行请求 `/thumbnail`。
- Don't 仅凭颜色区分端口兼容性或校验状态：连线兼容性必须保留非纯色的文字胶囊/虚线框提示，状态标签必须配以明确图标或中文状态文案。
Do:
- Do 严格锁定双视觉体系边界：独立工作室（文档 / 图片 / 音视频 / 设置）只使用 Atelier 暖瓷磨砂语汇（`--glass-*`、`GlassStage`、`rounded-[28px]`、`.btn-espresso`、`.btn-ghost-glass`）；工作流工作室全部封装在 `.wf-mac` 作用...
- (+5 more)
Components (5): 核心缓动曲线, 频率分级纪律, GPU 性能与无障碍, Atelier 独立工作室组件, .wf-mac` 工作流工作室组件
Full: .impeccable/design-full.md (read a section when you need its detail)
