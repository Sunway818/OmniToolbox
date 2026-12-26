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
  ink-secondary: "#685f55"
  ink-muted: "#92887d"
  ink-primary-dark: "#f2efe9"
  ink-secondary-dark: "#b0aaa1"
  ink-muted-dark: "#918b82"
  hairline-light: "rgba(74, 60, 44, 0.085)"
  hairline-strong-light: "rgba(74, 60, 44, 0.16)"
  hairline-dark: "rgba(255, 250, 244, 0.085)"
  mineral-terracotta: "#b4533c"
  mineral-terracotta-dark: "#df846e"
  mineral-slate: "#365b78"
  mineral-slate-dark: "#7aa9cc"
  mineral-ochre: "#b3762a"
  mineral-ochre-dark: "#e0a960"
  mineral-plum: "#7e5a68"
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
  wf-ink-2-dark: "#b9b7b2"
  wf-ink-3-dark: "#8c8a86"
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
  wf-topbar-height: "52px"
  wf-hud-height: "36px"
  wf-statusbar-height: "26px"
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

## Overview

**Creative North Star: "Warm Porcelain Workbench & Native macOS Sequoia Canvas"（暖瓷案台与原生 macOS 工作流画布）**

OmniToolbox 定位于 **Operate 模式（专业本地桌面效率工具）**。在此模式下，界面设计的唯一职责是让用户以最低认知摩擦完成真实的高频文件处理与流水线编排任务——工具退居幕后，信息层级、物理阻尼反馈、对齐精度与真实状态退无可退地站在台前。我们主动拒绝一切营销式视觉表演：不使用花哨多色渐变、不堆砌高饱和度彩色浮卡、不使用沉重弥散阴影或发光霓虹连线，也绝不为制造“好看的 Demo 感”而伪造任何进度条、缩略图或耗时数据。

为同时胜任“单步沉浸式文件处理”与“高密度 DAG 自动化编排”两类桌面工作场景，本系统在代码层明确锁定并隔离了两套视觉体系（均完整支持浅色与深色双主题，**严禁混改**），并通过**低暖微调中性色温与统一意式浓缩主按钮**实现跨工作室切换零割裂：

1. **体系 A · 独立工作室（Warm Alabaster / Atelier 暖瓷磨砂体系）**：覆盖文档工作室、图片工作室、音视频工作室、设置页与通用预览弹窗。以温润石膏暖沙画布（浅色）与深曜石暖炭灰（深色）为底，配合经帧率校准的磨砂玻璃容器（`GlassStage`）、深意式浓缩咖黑主按钮（`.btn-espresso`）与不超过 5% 视觉面积的矿物色专区标识，提供从容、专注的单任务操作台。
2. **体系 B · 工作流工作室（`.wf-mac` Tinted macOS Vibrancy 原生 macOS Sequoia 体系）**：以 `.wf-mac` 为严格 CSS 作用域，完整遵循 Apple HIG（macOS Sequoia / Finder / Shortcuts / Xcode）的原生窗口结构——**全高半透明左侧栏（Full-Height Translucent Sidebar）**贯穿窗口顶底、**单行 `52px` 统一工具栏（Unified Toolbar）**配备 Portal 文档标题弹出菜单与原生紧凑工作室分段器、**画布顶部悬浮毛玻璃 HUD（Floating Glass Canvas HUD）**取代传统不透明子栏、**Apple Shortcuts 风格的 `224px / 13px` 圆角图标徽章节点卡**、**macOS 系统设置式分组内嵌检查器（`280px` Inset Grouped Cards）**、带 `1px` 细线与弹性橡皮筋阻尼的底部控制台与 `26px` 极简状态栏。色彩采用 **Tinted macOS Vibrancy（1%–2% 微暖白纸/中性曜石暗灰）** 配 **矿物石板蓝（Mineral Slate Blue `#2e6bb5` / Dark `#64a6f0`）**，既纯正 macOS 又与独立工作室的暖瓷基调无缝衔接。

**Key Characteristics:**
- **Operate 模式优先**：熟悉感高于新奇感；固定像素字阶、等宽数字（`tabular-nums`）、清晰 `1px` 发丝边界与即刻 `90ms` 按压回弹反馈，绝不拖慢操作流。
- **双视觉体系严格边界 + 温和桥接**：独立工作室独享 Atelier 暖瓷磨砂语汇（`--glass-*` / `GlassStage` / `rounded-[28px]` / `.btn-espresso`）；工作流工作室独享 `.wf-mac` 作用域（`--mac-*` / `.mac-vibrant-*` 轻量半透明原生材质 / `rounded-[7px..13px]` / 三级 `.mac-*` 按钮）。两者通过共享色温微调、顶栏工作室切换锚点与意式浓缩主运行钮自然融洽。
- **克制色彩与 Apple Shortcuts 识别度**：大面积背景保持极低饱和度中性材质；功能色彩收敛在 `26×26px` / `22×22px` 图标徽章、选中环与真实语义状态上。
- **绝对真实与三信号无障碍**：零装饰性霓虹、零廉价浮卡、零虚构状态；完整响应 `prefers-reduced-motion`、`prefers-reduced-transparency` 与 `prefers-contrast: more`。

## Colors

整体色盘以低饱和中性基底承担 95% 视觉面积，独立工作室保持暖瓷温度，工作流工作室采用 1%–2% 极微暖中性 macOS 材质，确保在浅色与深色双主题下切换工作室无白平衡突变。

### Primary
- **Espresso CTA Surface**（Light `#3b322a` → `#231e19` 配 `#fbf8f3` 象牙字；Dark `#f2eee6` → `#e2dcd1` 配 `#1c1a18` 深炭字）：全站主操作按键（Atelier `.btn-espresso` 与 `.wf-mac .mac-primary-btn`）的唯一高对比焦点击穿色，仅用于单页/工具栏最高优先级动作（如“开始处理”、“运行”），禁止滥用于次要按钮。
- **Mineral Slate Blue（`.wf-mac` 原生主交互蓝）**（Light `#2e6bb5` / Hover `#255a9c` / Active `#1e4b83` / Soft `rgba(46, 107, 181, 0.115)`；Dark `#64a6f0` / Hover `#7bb4f4` / Active `#4c91e2` / Soft `rgba(100, 166, 240, 0.18)`）：`.wf-mac` 工作流体系的焦点、选中态描边、活跃连线、Toggle 开启态、侧栏选中胶囊、可连接端口提示与波形/时间轴主色。相比高饱和原生电光蓝 `#007AFF`，矿物石板蓝与 Word 专区 `#365b78` 处于同一低彩度矿物质感家族，视觉融合自然克制。

### Secondary
- **Per-Zone 5% Mineral Pigments（独立工作室 `[data-zone-theme]`）**：
  - **Mineral Terracotta（PDF 专区 / 失败与错误态）**：Light `#b4533c`（Soft `rgba(180, 83, 60, 0.11)`）；Dark `#df846e`（Soft `rgba(223, 132, 110, 0.16)`）。`.wf-mac` 语义红（`--mac-red`）为相近克制砖红 `#c44536` / Dark `#ee7464`。
  - **Mineral Slate Blue（Word 专区 / 文档类工作流节点）**：Light `#365b78`；Dark `#7aa9cc`（工作流文档徽章 `#365b78` / Dark `#6e9ec4`）。
  - **Mineral Ochre（PPT 专区 / 待配置与警告态）**：Light `#b3762a`（Soft `rgba(179, 118, 42, 0.12)`）；Dark `#e0a960`（Soft `rgba(224, 169, 96, 0.16)`）。`.wf-mac` 语义橙（`--mac-orange`）为 `#c0741c` / Dark `#f0ad4e`。
  - **Mineral Forest Sage（音频专区 / 工作流成功态）**：Light `#2d6652`；Dark `#6db39a`。`.wf-mac` 语义绿（`--mac-green`）为 `#2d7a5e` / Dark `#5dc29c`。
  - **Mineral Mauve Plum（图片专区 / 图像类工作流节点）**：Light `#7e5a68`（Soft `rgba(126, 90, 104, 0.12)`）；Dark `#c099a8`（Soft `rgba(192, 153, 168, 0.16)`）。
  - **Warm Espresso Bar（设置专区 / 焦点边框）**：Light `#6b5845`（`--accent-bar`）；Dark `#c9bca9`。

### Tertiary
- **Workflow Shortcuts Icon Badges & Stage Group Accents（严格收敛在节点 `26×26px` / 侧栏 `22×22px` 图标徽章、小地图色块与阶段分组低透明底膜）**：
  - 节点分类图标徽章（Light / Dark）：`io`（`#2E6BB5` / `#5B9BF0`）、`video`（`#C86A28` / `#E8924A`）、`doc`（`#365B78` / `#6E9EC4`）、`audio`（`#2D7A5E` / `#5DC29C`）、`image`（`#8B5A78` / `#C58CB0`）、`plugin`（`#6B6560` / `#9E9790`）。
  - 逻辑阶段分组（`StageGroupsOverlay` 四色低透明度底膜，4.5%–8% 不透明度）：`sage`（`rgba(45,102,82,0.045)`）、`amber`（`rgba(179,118,42,0.05)`）、`slate`（`rgba(46,107,181,0.05)` / Dark `#64A6F0`）、`plum`（`rgba(137,68,171,0.045)`）。

### Neutral
- **Atelier 暖瓷磨砂基底（Light / Dark，严格锁定不变）**：
  - 背景画布：`#f3efe8` → `#e7e1d7` 极微弱暖沙自然过渡（Dark `#1c1c1e` → `#141416`）。
  - 侧栏 / 顶栏 / 主舞台 / 浮层：`--glass-sidebar` `rgba(247,244,238,0.64)`、`--glass-topbar` `rgba(243,239,232,0.86)`、`--glass-stage` `rgba(255,253,249,0.72)`、`--glass-elevated` `rgba(255,254,251,0.92)`（Dark 对应 `rgba(28,28,30,0.78)`、`rgba(28,28,30,0.86)`、`rgba(36,36,39,0.78)`、`rgba(48,48,52,0.92)`）。
  - 文本阶梯：`--ink-primary` `#26211c` / `--ink-secondary` `#685f55` / `--ink-muted` `#92887d`（Dark `#f2efe9` / `#b0aaa1` / `#918b82`）。
  - 结构线：`--hairline` `rgba(74,60,44,0.085)`、`--hairline-strong` `rgba(74,60,44,0.16)`（Dark `rgba(255,250,244,0.085)` / `0.16`）。
- **`.wf-mac` Tinted macOS Vibrancy 中性材质（Light 1%–2% 微暖 / Dark 纯净曜石）**：
  - 窗口底 `#f6f4f0`（Dark `#18181a`）→ 画布底 `#fcfbf9`（Dark `#151517`）→ 顶栏 `rgba(249,248,245,0.78)`（Dark `rgba(28,28,31,0.78)`）→ 全高左侧栏 `rgba(244,242,238,0.78)`（Dark `rgba(29,29,32,0.80)`）→ 右侧检查器 `rgba(247,245,242,0.86)`（Dark `rgba(30,30,34,0.86)`）→ 悬浮玻璃 HUD/弹出层 `rgba(255,255,255,0.78)`（Dark `rgba(38,38,43,0.80)`）→ 节点与内嵌分组卡 `#ffffff`（Dark `#26262a` 配顶边 `inset 0 1px 0 rgba(255,255,255,0.07)` 微镜面高光）→ 控制台体 `#faf9f7`（Dark `#19191c`）→ 状态栏 `rgba(245,243,239,0.92)`（Dark `rgba(28,28,31,0.92)`）。
  - 节点连线与网格点：`--mac-wire` `#b9b4ac`（Dark `#6f6f77`）、`--mac-grid-dot` `rgba(29,27,24,0.105)`（Dark `rgba(255,255,255,0.085)`）。

### Named Rules
- **The Dual-System Boundary Rule.** 独立工作室与工作流工作室通过色温微调与意式浓缩主按钮保持品牌连续性，但严格隔离渲染语汇：独立工作室仅消费 `:root` 的 `--glass-*`、`--ink-*`、`--zone-accent*` 与 Atelier 组件；工作流工作室必须全部落在 `.wf-mac` 容器内并消费 `--mac-*` 变量与 `.mac-vibrant-*` 原生 macOS 材质。唯一受控的跨区桥接是 `TrimTimelineModal`（被音频/视频工作室复用时，其 Portal 根节点显式包裹 `.wf-mac` 类名以自洽渲染）。审核标准：除 `TrimTimelineModal` 外，任何独立工作室文件不得引用 `--mac-*`，任何工作流面板内部不得出现 `.glass-stage` 或 `rounded-[28px]`。
- **The 5% Mineral Pigment Rule.** 彩色颜料在独立工作室严格受限于 ≤5% 功能点缀（`3px` 竖条、`6px` 眉标圆点、`11%–16%` 透明托底）；在工作流工作室严格收束于 `26×26px` / `22×22px` Shortcuts 图标徽章、选中描边与真实语义徽章，严禁大面积高饱和卡片背景或彩虹渐变。
- **The Semantic State Honesty Rule.** 绿（Forest Sage）、橙（Ochre）、红（Terracotta）三种语义色只能绑定真实引擎健康、节点校验、任务执行或文件加密状态；禁止在静止空闲状态下使用高饱和色块博取注意力。

## Typography

**Display / Body / Label-Mono Fonts:** 独立工作室使用 `-apple-system, BlinkMacSystemFont, "SF Pro Display", "PingFang SC", "Microsoft YaHei UI", "Segoe UI", sans-serif`；工作流工作室（`.wf-mac`）使用光学尺寸自适应的 `-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei UI", "Segoe UI", sans-serif` 配合 `font-optical-sizing: auto` 与 `-webkit-font-smoothing: antialiased`。日志时间戳、本机文件路径、哈希清单与技术指标统一采用系统等宽栈 `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`。遵循 Operate 模式约束：放弃展示型艺术字体与 `clamp()` 剧烈流式字号，坚持稳定像素字阶。

### Hierarchy
- **Page Title（独立工作室主标题）**（`600` weight, `22px` mobile / `26px` `sm+`, `1.25` line-height, `-0.03em` tracking）：每个工作室单页唯一 `<h1>`，位于居中工作台顶部。
- **Brand & Modal Title（品牌名 / 弹窗与设置区块标题）**（`600` weight, `15px–16px`, `1.3` line-height, `-0.02em` tracking）：用于侧栏品牌 `OmniToolbox`、`QuickLookModal` / `ScanPreviewModal` 标题及设置分组标题。
- **Studio Body & Navigation Label（常规正文 / 导航项 / 分段标签）**（`500–600` weight, `13px–13.5px`, `1.45` line-height, `0em` tracking）：侧栏专区名（选中 `600`、未选中 `500`）、工作室副标题、按钮与 `SegmentedControl` 文案。
- **Workbench Control & Node Title（工作流顶栏 / 文档标题 / 节点主标题 / 检查器控件）**（`500–600` weight, `12px–13px`, `1.35` line-height, `-0.01em` tracking）：高密度 Operate 操控区主力字号，保障 `252px` 侧栏、`280px` 检查器与 `224px` 节点卡片内扫描清晰。
- **Meta, Caption, Statusbar & Badge（说明副文 / 状态栏 / 节点摘要 / 徽章）**（`450–600` weight, `10px–11.5px`, `1.2`–`1.4` line-height）：用于工具副文（`11px`）、极简状态栏（`11px`）、节点状态胶囊（`10px`）、分组内嵌头标（`11px`）与专区眉标（`10.5px`, `0.14em` uppercase tracking）。

### Named Rules
- **The Tabular Precision Rule.** 所有会随状态变化或纵向成列对齐的数字（文件大小、页数、时长、码率、百分比进度、耗时、节点与连线计数、缩放比例、快捷键眉标编号）必须添加 `.tabular-nums`（`font-variant-numeric: tabular-nums`），杜绝进度跳动时的水平抖动。

## Layout

系统按工作形态采用两套严格区分的桌面布局架构，响应式变化以结构折叠与紧凑排版实现，而非破坏字号比例：

### 独立工作室布局（Atelier Shell — `App.tsx`）
- **双栏呼吸工作台**：`flex h-screen overflow-hidden`。
  - **左侧持久化导航栏**：桌面端（`lg: ≥1024px`）固定宽度 `252px`（`.glass-sidebar`），内置品牌头、可滚专区列表与底部实时引擎状态卡；窄屏（`<1024px`）自动收起为抽屉按钮触发的 `272px`（`max-w-[82vw]`）磨砂滑出侧栏，并在主区顶部补充单行可横滚子工具条。
  - **顶部粘性控制栏（`.glass-topbar`）**：`sticky top-0 z-20`，`px-4 py-3`（`sm:px-6 sm:py-4 xl:px-8`）。左侧平衡占位（`lg:basis-[168px] xl:basis-[218px]`），正中为四大工作室 `SegmentedControl`，右侧为任务抽屉、Spotlight 搜索（`Ctrl K`）、主题切换与设置入口。
  - **居中受限主舞台列**：`max-w-[920px] mx-auto w-full`，内边距 `px-4 pt-2 pb-24 sm:px-8 lg:px-10`，锁死超宽屏下的阅读与拖拽视野跨度。

### 工作流工作室布局（`.wf-mac` 原生 macOS Sequoia 架构 — `WorkflowZone.tsx`）
采用 `h-screen w-screen flex overflow-hidden` 的 **Finder / Shortcuts 顶底贯穿分栏架构**（废除传统的双层不透明顶部横条）：
1. **Region 1 · 全高半透明左侧栏（`WorkflowPalette`，`252px` 可折叠，从 `y=0` 贯穿到底部）**：顶部 `52px` 品牌头与右侧统一工具栏精准对齐；内置搜索框、双行自适应不裁切的 7 项分类胶囊（`全部 / 视频 / 音频 / 图片 / 文档 / 插件 / I/O`）、`22×22px` 彩色图标动作库列表（单击卡片仅在侧栏旁经 Portal 弹出 `292px` `.mac-vibrant-popover` 节点能力预览卡，展示完整描述、输入输出端口与默认/可配参数；仅点击显式 `+` 按钮、预览卡「添加到画布」或拖拽到画布才新增节点），以及底部带纯圆角选中态的“我的工作流”抽屉。
2. **Region 2 · 单行 `52px` 统一工具栏（Unified macOS Toolbar，`.mac-vibrant-bar`）**：位于右侧主列顶部，依次排布侧栏开关 + **macOS 文档标题触发按钮**（点击经 Portal 展开 `304px` 宽、限高 `456px` 的 `.mac-vibrant-popover` 文档菜单，内含名称就地编辑、新建/复制/导入导出、已保存列表与内置模板库，支持 `Escape` 关闭）+ 居中紧凑原生 `30px` 高度工作室分段控件（`文档 | 图片 | 音视频 | 工作流`，窄宽零裁切、无 `< >` 滚动箭头）+ 3 组克制右侧工具簇（搜索与撤销/重做 | 保存与意式浓缩“运行”主按钮 | 主题/设置/检查器开关）。
3. **Region 3 · 无界画布与悬浮玻璃 HUD（`flex-1 min-w-0`）**：
   - 顶部中央悬浮 `36px` 高 `.mac-vibrant-hud.mac-hud-enter` 毛玻璃画布工具条（`[竖向 | 横向]` 方向分段、`自动排版`、`适配视野`，以及仅在多选 `>=2` 节点时渐进披露的对齐与`编为分组`操作），搭配上下文校验/完成状态胶囊。
   - 下方为无限点阵画布（`--mac-canvas-bg` + `StageGroupsOverlay` 非侵入分组层 + 底部左侧 `34px` 悬浮磨砂缩放 HUD + 底部右侧悬浮磨砂可折叠小地图），由 `computeFitViewport`（含 `extraTopPadding: 34` 避让顶部悬浮 HUD）确定性计算最佳视野。
4. **Region 4 · 右侧分组内嵌检查器（`WorkflowInspector`，`280px` 可折叠，`.mac-vibrant-bar`）**：`48px` 面板头配与画布节点一致的 `26×26px` 彩色图标徽章，下方采用 macOS 系统设置 / Xcode 风格的 **Inset Grouped Cards（`.mac-inspector-group`，`10px` 圆角纯白/暗灰卡片）**组织常规、输入输出、参数与高级选项。
5. **Region 5 · 底部弹性执行控制台 + `26px` 极简状态栏**：`ExecutionConsole` 顶部采用 `1px` 发丝线（内含 `9px` 隐形热区 `.mac-resize-handle`）与居中的 `32×3px` macOS Grabber 滑条，拖拽超越上下限时触发 Apple 物理橡皮筋阻尼（`rubberband`）并于松手时平滑回弹；最底端固定 `26px` 极简原生状态栏（仅呈现真实引擎状态、控制台开关、执行摘要、节点计数与缩放比，剔除静态操作提示噪音）。

### Spacing Rhythm & Breakpoints
- **基础间距节奏**：基于 `4px` 网格；工作流内部采用紧凑步进 `4px / 8px / 10px / 12px`；独立工作室采用从容步进 `8px / 12px / 16px / 24px`。
- **代码实测断点**：`sm: 640px`、`md: 768px`、`940px`（工作流顶栏撤销/重做显隐）、`960px`（Atelier 顶栏全称回弹）、`lg: 1024px`（侧栏持久化分界）、`1100px–1140px`（工作流顶栏搜索图标与工作室图标展开）、`1240px`（Atelier 顶栏全称完全展开）、`xl: 1280px`（工作流保存文案与平衡三段居中）、`1460px`（工作流顶栏切换器全称展开）。

## Elevation & Depth

两套体系各自保持清晰材质层级：独立工作室以**暖瓷单舞台毛玻璃（`.glass-stage`）**承载单任务；工作流工作室以**轻量 macOS Vibrancy 磨砂材质（`.mac-vibrant-bar` / `.mac-vibrant-hud` / `.mac-vibrant-popover`）配微镜面顶边内高光**区分工具层与画布层，同时在 `prefers-reduced-transparency: reduce` 下自动平滑退化为高对比不透明实底。严禁重弥散阴影与彩色霓虹外发光。

### Shadow & Material Vocabulary
| Token / Class | Value（Light / Dark） | Usage |
|---|---|---|
| `.glass-stage` | Light: `inset 0 1px 0 rgba(255,255,255,0.78), 0 18px 46px -20px rgba(62,48,34,0.13), 0 2px 6px rgba(62,48,34,0.035)`<br>Dark: `inset 0 1px 0 rgba(255,250,244,0.08), 0 24px 56px -22px rgba(0,0,0,0.58), 0 2px 8px rgba(0,0,0,0.28)` | 独立工作室主舞台唯一容器（配 `blur(16px) saturate(142%)` 与 rAF 节流 `.glass-sheen` 柔光） |
| `.glass-floating` | Light: `inset 0 1px 0 rgba(255,255,255,0.75), 0 18px 44px -12px rgba(42,32,22,0.18), 0 4px 12px -2px rgba(42,32,22,0.07)`<br>Dark: `inset 0 1px 0 rgba(255,250,244,0.09), 0 26px 60px -12px rgba(0,0,0,0.72), 0 4px 14px rgba(0,0,0,0.36)` | `MacSelect` 下拉弹层、任务抽屉浮层、跨工具接力菜单（配 `blur(20px) saturate(148%)`） |
| `.mac-vibrant-bar` | `backdrop-filter: blur(22px) saturate(165%)` | `.wf-mac` 顶栏、全高左侧栏与右侧检查器的原生半透明底材 |
| `.mac-vibrant-hud` | Light: `inset 0 1px 0 rgba(255,255,255,0.88), 0 4px 16px -4px rgba(29,27,24,0.10), 0 1px 3px rgba(29,27,24,0.05)`<br>Dark: `inset 0 1px 0 rgba(255,255,255,0.095), 0 6px 20px -4px rgba(0,0,0,0.46), 0 1px 3px rgba(0,0,0,0.28)` | 画布外层顶部悬浮工具条、缩放 HUD 与小地图外框（`blur(14px) saturate(160%)` + `contain: layout style`；入场动画由 `.mac-hud-enter` 按需附加）。位于 ReactFlow 变换视口内部的节点悬浮快捷条、`+` 按钮与阶段分组胶囊改用零模糊 `.mac-node-float`，彻底避免拖拽期间 GPU 逐帧重绘 |
| `.mac-vibrant-popover` | Light: `inset 0 1px 0 rgba(255,255,255,0.88), 0 14px 36px -8px rgba(29,27,24,0.15), 0 2px 6px rgba(29,27,24,0.06)`<br>Dark: `inset 0 1px 0 rgba(255,255,255,0.095), 0 18px 42px -8px rgba(0,0,0,0.68), 0 2px 8px rgba(0,0,0,0.35)` | Portal 文档标题菜单与 `QuickAppendMenu` 上下文弹层（`blur(24px) saturate(185%)` + `macPopoverIn` `180ms` 源点微缩动效） |
| `--mac-node-shadow` | Light: `0 1px 2px rgba(29,27,24,0.05), 0 4px 12px -4px rgba(29,27,24,0.08)`<br>Dark: `inset 0 1px 0 rgba(255,255,255,0.07), 0 2px 5px rgba(0,0,0,0.36), 0 8px 18px -6px rgba(0,0,0,0.44)` | 工作流 `AtelierNode` 卡片的贴地轻影（暗色附 1px 顶部镜面高光） |
| `--mac-node-selected` | Light: `0 0 0 2.5px rgba(46,107,181,0.24), 0 6px 18px -6px rgba(46,107,181,0.20)`<br>Dark: `0 0 0 2.5px rgba(100,166,240,0.34), 0 8px 22px -4px rgba(0,0,0,0.54)` | 节点选中环（克制 `2.5px` 矿物石板蓝焦点环，非霓虹发光） |

### Named Rules
- **The Quiet Horizon Rule.** 独立工作室坚持“每页一个 `GlassStage` 主舞台”，不在舞台内嵌套厚重浮卡；工作流工作室的半透明材质仅用于顶栏、侧栏、悬浮 HUD 与 Portal 弹层，主画布（`--mac-canvas-bg`）与控制台正文保持纯实底以维持 60fps 缩放拖拽与文字锐利度。
- **The Portal Escape Rule.** 所有全屏预览弹窗、下拉列表与上下文弹层（`QuickLookModal`、`OcrCompareModal`、`ScanPreviewModal`、`PdfWatermarkPreviewModal`、`PdfPagePickerModal`、`TrimTimelineModal`、`MacSelect` 列表、`SpotlightSearch`、`TaskDrawer`、`WorkflowZone` 文档标题弹出菜单、`QuickAppendMenu`）必须经 `createPortal(..., document.body)` 挂载（工作流弹层外包 `.wf-mac`），防止被 `overflow: hidden` 或 `transform` 裁切；同时禁止在可横滚的 `SegmentedControl` 轨道上开启 `backdrop-filter`。
- **The Animation Separation Rule.** 纯材质类（`.mac-vibrant-hud`）绝不绑定带 `animation-fill-mode: both` 的入场动画，以免覆写依赖 `opacity-0 group-hover:opacity-100` 显隐的悬浮快捷条；入场动画统一通过显式修饰类 `.mac-hud-enter` 按需启用。

## Shapes

圆角与线型作为两套视觉体系的清晰身份锚点，且各自内部高度统一：

- **Atelier 独立工作室（温润有机圆角 + 胶囊交互）**：
  - 主舞台 `GlassStage`：`28px` 大圆角（`rounded-[28px]`）。
  - 侧栏导航项与引擎状态卡：`15px`；拖拽追加区与 `MacSelect` 胶囊弹层：`14px`；图标托底方块：`10px`；真实封面缩略图：`8px`。
  - 独立工作室按钮、输入胶囊、分段控制器（`SegmentedControl`）与开关（`MacToggle`）统一使用 `9999px` 全圆胶囊。
- **`.wf-mac` 工作流工作室（统一 macOS Sequoia 桌面几何）**：
  - 节点卡片 `AtelierNode`：`13px` 圆角（`rounded-[13px]`），固定宽度 `224px`，内置 `26×26px` `rounded-[7px]` 彩色图标徽章（废除旧式左侧 2.5px 竖条）。
  - Portal 弹层（文档标题菜单 / `QuickAppendMenu`）：`12px`；画布悬浮玻璃 HUD 与小地图：`11px`；检查器分组内嵌卡（`.mac-inspector-group`）与缩放 HUD：`10px`；主“运行”按钮（`.mac-primary-btn`）、顶栏分段槽与搜索框：`8px`；二级/三级按钮（`.mac-push-btn` / `.mac-tb-btn` / `.mac-icon-btn`）与表单输入框（`.mac-field`）：`7px`；分段选中滑块：`6px`；仅状态徽章、分类筛选胶囊、悬浮快捷胶囊与 `30×17px` 开关采用 `9999px`。
- **端口与连线语汇**：
  - 输入端口（`.mac-handle-in`）为 `9px` 空心环（`--mac-surface` 填底 + `1.75px` `--mac-wire` 描边），输出端口（`.mac-handle-out`）为 `9px` 实心点（`--mac-wire` 填心 + `1.75px` 亮边隔离），悬停或类型兼容时平滑放大至 `1.3x` 并切换为 `--mac-blue`。
  - 连线默认为克制单色细线（`--mac-wire`），悬停/选中时加粗至 `2px` 并切换为 `--mac-wire-active`（矿物石板蓝）；拖拽新连线使用 `5 3` 虚线，绝不使用发光滤镜或霓虹渐变。

## Components

所有核心交互组件均在明暗双主题下完备定义了默认、悬停、聚焦（`:focus-visible`）、按压（`:active`）、错误与禁用态；动效遵循 Apple Fluid Interfaces 与 Emil Kowalski Design Engineering 准则：
- **核心缓动曲线**：`--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`（弹出层/按压回弹/常规响应）、`--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)`（弹窗/抽屉/侧栏/滑块零过冲减速）、`--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)`（同屏位移）。
- **频率分级纪律**：高频键盘快捷键触发的 `SpotlightSearch`（`Ctrl+K`）采用 **零入场动画瞬开**；常规 UI 交互严格控制在 `100ms–280ms`；所有 Popover（`MacSelect`、`TaskDrawer`、`QuickAppendMenu`、文档标题菜单、节点预览卡）均绑定触发源 `transform-origin`，居中模态框保持 `transform-origin: center` 并附带 `160ms` `.mac-backdrop` 淡入。
- **GPU 性能与无障碍**：全站清零 `transition-all`，`GlassStage` 光泽通过叶子节点 `translate3d` 更新（零父级变量重算），悬停浮起包裹于 `@media (hover: hover) and (pointer: fine)`，并全局支持 `html.theme-switching` 与 `prefers-reduced-motion`（降级为柔和 `150ms` 透明度交叉淡入）/ `prefers-reduced-transparency` / `prefers-contrast: more`。

### Atelier 独立工作室组件

- **Primary Tactile Button（`.btn-espresso`）**：深意式浓缩咖黑实体按钮，承担单页唯一主执行指令。全圆胶囊（`9999px`），纵向微渐变 `--cta-bg-top` → `--cta-bg-bottom` + `1px` 顶边内高光，Hover 微升并划过单次柔和扫光，Active `scale(0.965)`，Disabled `opacity: 0.38`。
- **Secondary Ghost Pill（`.btn-ghost-glass`）**：克制半透明次级操作钮，底色 `--glass-well`、`1px solid var(--hairline)`，Hover 切至 `--glass-elevated` 与 `--hairline-strong`。
- **Frosted Stage Container（`GlassStage`）**：独立工作室核心画布容器，`rounded-[28px]`、`.glass-stage`（`blur(16px) saturate(142%)`），rAF 节流微光（`.glass-sheen`）在 `prefers-reduced-motion` 下自动关闭。
- **Pill Segmented Control（`SegmentedControl`）**：物理滑块单行分段控制器，用于独立工作室顶栏与专区子操作切换，内置实测宽度滑块与溢出回滚箭头。
- **Portal Popover Select（`MacSelect`）**：经 `createPortal` 挂载的毛玻璃弹出选择器，提供 `pill`（Atelier）与 `field`（工作流检查器）两种变体，完整支持键盘导航。
- **Spring Toggle（`MacToggle`）**：`40×22px` 全圆轨道 + `18px` 滑珠，`200ms var(--ease-drawer)` 零过冲利落滑动，按压 `scale(0.96)` 即刻反馈。
- **Progressive File Dropzone（`FileDropzone` + `ZoneEmblem`）**：空态微雕徽标 + 导入后真实缩略图列表 + 底部 `14px` 虚线拖拽追加区。
- **Job Status Panel & Global Overlays（`JobStatusPanel` / `TaskDrawer` / `SpotlightSearch` / 预览弹窗群）**：行内实时任务结果卡严格展示引擎真实进度、体积变化、耗时与跨工具 `promote` 接力；弹窗统一经 Portal 挂载并响应 `Escape`。

### `.wf-mac` 工作流工作室组件

- **Three-Tier Standardized macOS Button System（统一 `7px–8px` 几何的三级按钮体系）**：
  - **Level 1 · `.mac-primary-btn`**：顶栏“运行”主按钮，`h-[30px]`、`8px` 圆角，桥接 Atelier 意式浓缩咖黑渐变以保持全站主 CTA 识别度；执行中即时转为 `--mac-red` 实底“停止”按钮；Active `scale(0.97)`（`90ms`）；Disabled `opacity: 0.42`。
  - **Level 2 · `.mac-push-btn`**：工具栏/检查器常规按钮（保存、自动排版、适配视野、复制、禁用、删除），`h-[30px]`、`7px` 圆角，`--mac-surface` 实底 + `1px solid var(--mac-border)` + 轻接触影；Active `scale(0.97)`（`90ms`）。
  - **Level 3 · `.mac-tb-btn` & `.mac-icon-btn`**：轻量工具栏图标按钮（`30×30px`、`7px` 圆角），静止透明融入顶栏，悬停显 `--mac-hover` 轻底，`.is-active` 切至 `--mac-surface` + `--mac-divider` + `--mac-blue` 图标高亮；Focus-visible 统一 `0 0 0 2.5px var(--mac-blue-soft), 0 0 0 1px var(--mac-blue)`。
- **Compact Native Toolbar Segmented Control（顶栏工作室切换器）**：位于 `52px` 统一工具栏正中，`h-[30px]`、`rounded-[8px]` `.mac-segmented` 凹槽 + `h-[26px]` `rounded-[6px]` 浮起白/暗灰选中滑块，确保四大工作室切换在 `862px` 紧凑视口与展开 `252px` 侧栏时仍全部完整可见、无任何裁切或滚动箭头。
- **Portal macOS Document Title Popover（工作流文档菜单）**：点击顶栏工作流标题经 `createPortal` 锚定弹出，`w-[304px] max-h-[min(456px,calc(100vh-76px))]`、`.mac-vibrant-popover`（`12px` 圆角、`transformOrigin: "top left"`），整合名称就地编辑、新建/副本/导入导出 2×2 动作格、已保存工作流选中列表与内置模板库，按 `Escape` 即刻关闭。
- **Inspector Inset Grouped Cards & Inputs（`.mac-inspector-group` / `.mac-field` / `.mac-search` / `.mac-switch`）**：
  - `WorkflowInspector`（`280px`）中每个参数分组封装在 `.mac-inspector-group`（`10px` 圆角卡片）内，对齐 macOS 系统设置与 Xcode 检视器习惯。
  - `.mac-field`（`h-[30px]`、`7px` 圆角）与 `.mac-search`（`8px` 圆角）使用明显可编辑的 `--mac-surface` 实底 + `1px solid var(--mac-border)`；Focus 切换至 `border-color: var(--mac-blue)` 与 `2.5px` `--mac-blue-soft` 柔环；`.mac-switch` 为 `30×17px` 开关（开启态 `--mac-blue`）。
- **Apple Shortcuts-Style Workflow Node Card（`AtelierNode`）**：严格锁定统一外部尺寸 `224 × 82px`（`56px` 主体 + `24px` 统一浅底元信息/状态条）、`13px` 圆角、`--mac-surface` 实底卡片，以 `26×26px rounded-[7px]` 彩色图标徽章标识功能域（与左侧动作库 1:1 映射），保证输入/处理/导出与 8 种状态卡片大小完全一致。快捷操作条（复制/禁用/删除）默认隐藏（`opacity-0`），悬停时以零模糊 `.mac-node-float` 胶囊浮现，拖拽过程配合 `semanticNodes` 语义投影与 `React.memo` 保持 0 冗余重渲染。支持完整 **8 态真实视觉反馈**与**非纯色连线兼容性胶囊**：

| Visual State | Border & Opacity | Badge & Indicator |
|---|---|---|
| `ready` | `1px solid var(--mac-border)`, opacity `1` | 保持洁净，无多余装饰徽章 |
| `unconfigured` | `1.25px solid/dashed var(--mac-orange-border)` | 橙色待导入/待配置提示（支持直接拖文件到输入节点） |
| `idle` | `1px solid var(--mac-border)` | 紧凑时钟图标等待态 |
| `running` | `1.75px solid var(--mac-blue)` | `--mac-blue-soft` 旋转加载器 + 实时整数百分比 + `2px` 底部真实进度条 |
| `success` | `1.25px solid var(--mac-green-border)` | `--mac-green-soft` 对勾 + 真实耗时（如 `1.4s`） |
| `failed` | `1.5px solid var(--mac-red)` | 红色错误图标与真实报错摘要 |
| `skipped` | `1px solid var(--mac-border)`, opacity `0.64` | 中性灰“跳过”胶囊 |
| `disabled` | `1px dashed var(--mac-border-strong)`, opacity `0.48` | 中性灰“禁用”胶囊 |

- **Stage Groups Overlay（`StageGroupsOverlay`）**：挂载于 React Flow `ViewportPortal` 的非侵入视觉分组层，依据成员节点实测包围盒绘制低透明底膜与虚线框，顶部标题采用 `.mac-vibrant-hud` 胶囊支持组名就地编辑、4 色轮换（`sage`/`amber`/`slate`/`plum`）、全选组员与解组。
- **Quick Append Menu（`QuickAppendMenu`）**：点击节点输出 `+` 按钮经 `createPortal` 挂载至 `document.body` 的 `264px` 宽（最大高 `340px`）`.mac-vibrant-popover` 浮层（`12px` 圆角），内置 `22×22px` 图标徽章与即时搜索，仅列出与当前输出端口兼容的下一步动作。
- **Rubberband Resizable Execution Console（`ExecutionConsole`）**：停靠于画布底部的专业控制台，顶部采用 `1px` 发丝边界（含 `9px` 隐形拖拽热区 `.mac-resize-handle`）与居中 `32×3px` macOS Grabber，拖拽超界时启用平滑橡皮筋阻尼（`rubberband`）并在松手时弹性回位，支持 4 标签切换与日志点击一键聚焦节点。

## Do's and Don'ts

### Do:
- **Do** 严格锁定双视觉体系边界：独立工作室（文档 / 图片 / 音视频 / 设置）只使用 Atelier 暖瓷磨砂语汇（`--glass-*`、`GlassStage`、`rounded-[28px]`、`.btn-espresso`、`.btn-ghost-glass`）；工作流工作室全部封装在 `.wf-mac` 作用域内并使用 `--mac-*`、`.mac-vibrant-*`、`7px–13px` 圆角与三级 `.mac-*` 按钮。
- **Do** 保持 Operate 模式的清晰区域层级与即刻触感反馈：可编辑输入与次级推按按钮（`.mac-field`、`.mac-push-btn`、`.mac-input`）保留清晰 `1px` 边框与对比底面，点击给予 `90ms` 轻压缩放，焦点统一 `:focus-visible` 柔环。
- **Do** 将高饱和色彩严控在独立工作室 ≤5% 标识区与工作流 `26×26px` / `22×22px` Shortcuts 图标徽章及真实状态徽章内，并在明暗两套主题下同步校对对比度。
- **Do** 在所有文件体积、页数、分辨率、音视频时长、进度百分比、耗时、节点数与缩放比例上使用 `.tabular-nums`，并严格绑定后端引擎真实返回值。
- **Do** 将所有弹窗、下拉选单、文档标题菜单与快捷追加菜单通过 `createPortal(..., document.body)` 挂载（工作流弹层外包 `.wf-mac`），并完整提供 `Escape` 关闭与键盘导航；跨工作室复用 `TrimTimelineModal` 时保留其外层 `.wf-mac` 容器。
- **Do** 将材质类（`.mac-vibrant-hud`）与入场动画类（`.mac-hud-enter`）严格分离，并完整支持 `prefers-reduced-motion`、`prefers-reduced-transparency`、`prefers-contrast: more` 与 `html.theme-switching` 零闪烁切换。

### Don't:
- **Don't** 混改两套视觉体系：禁止把 `.glass-stage` 或 `28px` 大圆角浮卡塞进 `.wf-mac` 工作流面板，也禁止把工作流 `--mac-*` 变量暴露到独立工作室主舞台中破坏暖瓷一体感。
- **Don't** 在 `.wf-mac` 工作流组件中硬编码 `#007AFF`、`#2D6652`、`#E5484D` 等旧色值，一切交互与语义色必须消费 `--mac-blue`、`--mac-green`、`--mac-orange`、`--mac-red` CSS 变量。
- **Don't** 使用花哨多色渐变、大面积饱和色块浮卡、沉重弥散阴影、霓虹发光节点边框或炫彩动画连线；也不要在节点卡片上堆砌常驻的“入/出”页脚噪音或常显的悬浮快捷条。
- **Don't** 在独立工作室 `GlassStage` 内层层嵌套浮卡，也不要在可横滚 `SegmentedControl` 容器上开启 `backdrop-filter`（防 Chromium 合成闪影）。
- **Don't** 伪造假进度条、假缩略图、虚构耗时或对加密 PDF 强行请求 `/thumbnail`。
- **Don't** 仅凭颜色区分端口兼容性或校验状态：连线兼容性必须保留非纯色的文字胶囊/虚线框提示，状态标签必须配以明确图标或中文状态文案。
