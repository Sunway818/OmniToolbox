# OmniToolbox 项目状态与接续开发指南 (`PROJECT_STATUS.md`)

> **最后更新**：2026-12-17  
> **项目根目录**：`D:\万能工具箱`  
> **文档用途**：为新的 Agent 会话提供完整、准确的上下文交接，确保无需回溯历史即可直接续接开发，且不破坏现有架构与用户偏好。

---

## 1. 当前开发进度总览

OmniToolbox 是一款本地优先、macOS 桌面应用风格的跨媒体文件处理与自动化工作流工具箱（文档 + 图片 + 音视频 + 可视化工作流），支持 **Public 发行版** 与 **Dev 开发版** 双版本物理隔离与插件化扩展。

### 里程碑完成情况

| 阶段 | 内容概要 | 状态 |
|---|---|---|
| Phase 1 MVP | Warm Alabaster（Atelier）主界面、Word/PPT/PDF/音频基础引擎与任务队列 | 已完成（基线提交 `12bb254`） |
| 后端安全与稳定性加固 | 仅本机回环访问限制、上传体积/文件名校验、静默子进程、真实任务耗时与体积统计、健康检查缓存 | 已完成（已提交 `3aae86b`） |
| Workflow Studio V3–V5 | 默认**竖向（TB）**流向与自动排版、五区 macOS 视觉体系、确定性 `Fit to View`、8 态节点状态、IDE 底部控制台、真实多格式预览、可点击拖拽小地图、`TrimTimelineModal` | 已完成（已提交 `59a8076`） |
| 四大工作室与 10 项新工具 | 顶栏升级为 **文档 / 图片 / 音视频 / 工作流** 四大工作室；新增图片工作室、视频处理（4 专区）、PDF 水印与 AES-256 加密解密；工作流 23 节点 + 4 竖向模板 | 已完成（已提交 `3aae86b` / `59a8076` / `0623ccc`） |
| P0 · 工程收口与交付基线 | 前端 `React.lazy` + Vite `manualChunks` 路由级分包、消除 `pytest` 警告、分模块整理 Git 提交 | 已完成（已提交 `0623ccc` / `807cdc2`） |
| 安全审查修复、体验打磨与全功能验收 | 本机可信桌面会话鉴权与配对预览（支持活跃滑动续期）、流式上传 413 限流、Office/WPS 禁宏与 PID 回收、图片像素预算/格式统一、PDF 密码原样语义与视频裁剪校验；工作流可靠性全闭环；全工作室状态持久化、连续拖拽粘贴与图片转 PDF 统一 A4 排版 | 已完成并验收（已提交 `b1558eb`–`dbb2af0`） |
| P1 · 离线 OCR 文字识别 | 基于 RapidOCR ONNX（PP-OCRv4 轻量化中英文模型，约 15 MB 复用既有 `onnxruntime`/`opencv-python-headless`）；新增 `POST /api/v1/ocr/extract`、图片工作室 `img-ocr`、PDF 专区 `pdf-ocr`、并排对照校对弹窗 `OcrCompareModal`、QuickLook 纯文本预览、混合页智能探测与 `page_range` 页码范围、工作流节点 `ocr_extract` 与内置模板、设置页 OCR 自检 | 已完成（已提交 `fcadc4c`–`b169baa` / `eb594f1` / `72fed8e`） |
| P1 · 扫描件制作与仿真扫描 | 零新增依赖复用 `opencv-python-headless`/`numpy`/`Pillow`/`PyMuPDF`；新增 `POST /api/v1/scan/preview` 与 `POST /api/v1/scan/process`；支持「拍照扫描增强（自动纠偏 + 护红章去阴影清底 + 锐化）」与「电子件仿真扫描（确定性微倾斜 + 纸张纤维边影 + 碳粉颗粒）」双模式；新增图片工作室 `img-scan`、PDF 专区 `pdf-scan`、`ScanPreviewModal`（并排/拉帘实时对比 + 翻页调参）、工作流节点 `doc_scan` 与 Spotlight 搜索索引 | 已完成（已提交 `eb594f1` / `72fed8e` / `899f13c`） |
| P2 · Windows 独立发行运行时与 Tauri 托管 | 新增嵌入式 Python 打包与校验管线（`services/engine/windows/build.py`、`verify.py`、`verify_assets.cjs`）、独立入口 `app/desktop.py` 与 Tauri Rust 原生宿主 `src-tauri/src/engine.rs`（独占回环端口 + Winsock 句柄共享 + Private Job 进程树回收）；升级 `start-dev.ps1` 支持 `-Edition dev|public` 与端口冲突自动避让 | 已完成代码与自测（已提交 `cfb2c87`） |
| P2 · 插件架构与 Public/Dev 双版本物理隔离 | 新增 `edition.py` 与线程安全故障隔离 `PluginManager`（内置标准音频规格插件 `std.audio.inspector`、开发版校验清单与诊断插件 `dev.studio.diagnostics` 及本地插件热重载）；前端 Vite `editionBoundary` 在 `public` 构建中物理拦截 `src/plugins/dev/*`；新增设置页 `PluginManagerPanel` 与 `DevDiagnosticsPanel` | 已完成（已提交 `eb594f1` / `72fed8e`） |
| P2 · 可视化交互预览、跨工具接力与存储 GC | 新增图片可视化裁剪（`POST /api/v1/image/crop` + `ImageCropCanvas`）、图片/PDF 实时水印预览（`ImageWatermarkPreview`、`POST /api/v1/pdf/watermark/preview` + `PdfWatermarkPreviewModal`）、PDF 可视化选页（`PdfPagePickerModal`）、`ColorSwatchPicker`；新增任务跨工具接力 `POST /api/v1/tasks/{id}/promote`、单条删除 `DELETE /api/v1/tasks/{id}` 与批量打包下载 `POST /api/v1/tasks/batch-download`；新增设置与任务历史持久化、启动/定时 TTL 存储清理（`storage_gc.py` + `/api/v1/storage/*`）与设置页存储管理面板 | 已完成（已提交 `eb594f1` / `72fed8e`） |
| **P2 · 工作流工作室 V6 升级（最新）** | 新增非侵入 `StageGroupsOverlay` 逻辑阶段视觉分组（4 色标签、改名、选组、随自动排版与 TB/LR 切换联动）；新增 `QuickAppendMenu` 输出端口 `+` 键快捷接入兼容下游节点；新增工作流 JSON 脱敏导入/导出分享（自动剥离密码与本机路径）；校验器支持读取上游真实音视频时长做裁剪越界校验；扩展至 **26 个内置可执行节点 + 动态插件节点**、**7 套内置模板**（含 2 套 3 节点快速入门模板） | **已完成并通过全量回归（已提交 `899f13c`）** |

### Git 工作区与验证基线
- **最新代码提交（2026-12-17 整理收口）**：
  - `cfb2c87` `feat(packaging): add Windows self-contained runtime, Tauri engine host, and edition launcher`
  - `eb594f1` `feat(engine): add document scan, image crop, PDF watermark preview, plugin architecture, and storage GC`
  - `72fed8e` `feat(desktop): add scan, crop, watermark/page previews, handoff, storage GC, and edition plugin UI`
  - `899f13c` `feat(workflow): add stage groups, quick append, JSON sharing, duration bounds, and scan/crop/plugin nodes`
- **当前全量验证状态（2026-12-17 实测通过）**：
  - 前端 `public` 生产构建：`pnpm run build` 通过（0 报错，入口 chunk `149.57 kB`，`@xyflow/react` 保持独立按需 chunk `252.72 kB`）
  - 前端 `dev` 生产构建：`pnpm run build:dev` 通过（0 报错）
  - 前端回归测试：`pnpm run test` **21/21 通过**
  - 后端 Pytest 全套自动化测试：**68/68 通过，0 警告**
  - Tauri Rust：`cargo check` 与 `cargo test` 编译及 `engine::tests::loopback_is_reserved_exclusively` 单测通过

---

## 2. 开发环境启动与验证速查

### 本地服务端口
- **Python 后端引擎（FastAPI）**：默认 `http://127.0.0.1:18765`（若被占用，`start-dev.ps1` 自动顺延至 `18766..18785` 并同步给 Vite/Tauri）
- **前端 Web 预览（Vite）**：`http://127.0.0.1:1420/`（或 `http://localhost:1420/`）

### 常用命令（Windows PowerShell）

```powershell
# 1. 桌面开发（默认 dev 版本；传 -Edition public 可切换公开版）
.\start-dev.ps1
.\start-dev.ps1 -Edition public

# 2. 浏览器开发预览（一次性配对链接 30 分钟内有效，浏览器会话支持 2 小时空闲滑动续期 / 最长 12 小时）
.\start-dev.ps1 -BrowserPreview
.\start-dev.ps1 -BrowserPreview -Edition public
# 配对链接过期后在终端按 p 回车即可生成新链接。

# 3. 前端 TypeScript 类型检查 + 双版本生产构建（零报错要求）
pnpm --dir "D:\万能工具箱\apps\desktop" run build        # public 版本（物理屏蔽 src/plugins/dev/*）
pnpm --dir "D:\万能工具箱\apps\desktop" run build:dev    # dev 版本

# 4. 前端回归测试（当前 21/21 通过）
pnpm --dir "D:\万能工具箱\apps\desktop" run test

# 5. 后端 Pytest 全套自动化测试（当前 68/68 通过，0 警告）
& "D:\万能工具箱\services\engine\.venv\Scripts\python.exe" -m pytest "D:\万能工具箱\services\engine\tests" -v

# 6. Tauri Rust 编译检查与单测
cargo check --manifest-path "D:\万能工具箱\apps\desktop\src-tauri\Cargo.toml"
cargo test --manifest-path "D:\万能工具箱\apps\desktop\src-tauri\Cargo.toml"

# 7. Windows 独立发行包暂存/打包与验证脚手架
& "D:\万能工具箱\services\engine\.venv\Scripts\python.exe" "D:\万能工具箱\services\engine\windows\build.py" --stage-only
```

### Windows 沙箱运行注意事项（给 Agent）
- `pnpm run build`、`pnpm run build:dev`、`pnpm run test`、`cargo check` 可在沙箱内直接执行。
- **需要回环网络、系统 COM/MSVC 链接器或 `.git` 写锁的命令**（如 `pytest`、`cargo test`、本地 `uvicorn`/Vite 服务、Edge CDP 截屏脚本、`git add/commit`、`pnpm install/add`）在 Windows 沙箱中会受限或挂起，需在非沙箱模式下执行。
- 本机已安装依赖：Python 3.12（`.venv`）、FFmpeg、LibreOffice、RapidOCR ONNX、OpenCV (`opencv-python-headless`)、Pillow、PyMuPDF (`fitz`)、`pypdf`、`python-docx`、`python-pptx`、`pdf2docx`、Node/pnpm、Rust/Cargo（Tauri 2.0 + MSVC Build Tools）。

---

## 3. 技术架构与代码地图

### 技术栈
- **前端桌面/Web**：React 19 + TypeScript 5.7 + Vite 6 + Tailwind CSS v4 + Zustand 5 + `@xyflow/react` v13 + `lucide-react` + Tauri 2.0（`@tauri-apps/api`、`plugin-dialog`、`plugin-opener`）
- **后端本地引擎**：Python 3.12 + FastAPI + Uvicorn + Pydantic v2 + RapidOCR ONNX + OpenCV/NumPy/Pillow/PyMuPDF + 自建后台线程池任务队列（SSE 实时事件流 + 取消信号 + 脱敏历史持久化 + 存储 TTL GC）

### 核心目录与文件职责

```text
D:\万能工具箱\
├── start-dev.ps1                         # 一键启动 Python 引擎 + Tauri/Vite（支持 -Edition dev|public 与端口自动避让）
├── PROJECT_STATUS.md                     # 项目状态与交接指南（本文档）
├── docs\
│   ├── 2026-12-10-功能模块验收报告.md       # 全模块与原生桌面端验收记录
│   └── superpowers\specs\                # UI / 离线 OCR / 文档扫描件设计规范
├── apps\desktop\
│   ├── vite.config.ts                    # editionBoundary 编译期物理隔离 + pairedPreview + manualChunks 分包
│   ├── src-tauri\src\
│   │   ├── lib.rs                        # Tauri 命令（open_in_folder, get_engine_session）与生命周期托管
│   │   └── engine.rs                     # Windows 发行版原生引擎宿主（独占回环口 + WSADuplicateSocketW + Private Job）
│   ├── tests\regressions.test.ts         # 21 项前端回归测试（工作流执行/隔离/存储/导入导出/时长校验/状态持久化）
│   └── src\
│       ├── App.tsx                       # 主壳层、4 工作室导航、侧栏专区路由、顶部控制栏与插件状态同步
│       ├── index.css                     # 双主题变量：Atelier 暖瓷风格 + .wf-mac 专业 macOS 工作流风格
│       ├── api\client.ts                 # 全量类型化 REST API 客户端与 SSE 监听封装
│       ├── stores\useAppStore.ts         # 全局状态（domain、activeZone、zoneFiles/Params/RecentTaskIds、tasks、health、darkMode）
│       ├── plugins\                      # 前端插件与双版本入口（edition.ts, types.ts, usePluginStore.ts, editions/{public,dev}.ts, dev/*）
│       ├── pages\
│       │   ├── DocZone.tsx               # 文档工作室（PDF 7 项操作含 OCR/扫描件、Word、PPT、图↔PDF）
│       │   ├── ImageZone.tsx             # 图片工作室（8 专区：压缩、互转、缩放旋转、裁剪、水印、合 PDF、OCR、扫描件）
│       │   ├── AudioZone.tsx             # 音视频工作室 · 音频 4 专区
│       │   ├── VideoZone.tsx             # 音视频工作室 · 视频 4 专区（复用 TrimTimelineModal）
│       │   ├── WorkflowZone.tsx          # 工作流工作室主页面（画布、阶段分组、快捷接入、JSON 分享、撤销重做、存档）
│       │   └── Settings.tsx              # 三标签设置页：环境与存储 GC / 插件管理 / 开发者调试（仅 dev 版可见）
│       ├── components\
│       │   ├── FileDropzone.tsx          # 拖拽/粘贴导入、缩略图与元数据列表、拖拽排序
│       │   ├── JobStatusPanel.tsx        # 实时进度、体积对比、OCR 预览复制、跨工具接力、批量 ZIP 下载、成品预览
│       │   ├── PluginManagerPanel.tsx    # 插件启用/禁用、音频适配器与工作流节点列表、本地插件热重载
│       │   ├── SpotlightSearch.tsx       # Ctrl+K 全局快捷搜索（覆盖全部工作室工具与工作流存档）
│       │   ├── TaskDrawer.tsx            # 底部全局任务历史抽屉（分类筛选、搜索、单条删除、预览/定位）
│       │   ├── preview\
│       │   │   ├── QuickLookModal.tsx           # PDF 分页/滚动、图片、视频、纯文本预览弹窗
│       │   │   ├── OcrCompareModal.tsx          # OCR 原图/原页与识别文字并排对照校对弹窗
│       │   │   ├── ScanPreviewModal.tsx         # 扫描件增强/仿真前后对比（并排/拉帘 + 翻页实时调参）
│       │   │   ├── PdfWatermarkPreviewModal.tsx # PDF 单页实时水印效果预览弹窗
│       │   │   ├── PdfPagePickerModal.tsx       # PDF 缩略图可视化选页弹窗（提取/删除/旋转/OCR 页码）
│       │   │   ├── ImageCropCanvas.tsx          # 图片交互式框选裁剪与比例锁定画布
│       │   │   ├── ImageWatermarkPreview.tsx    # 图片水印所见即所得实时预览画布
│       │   │   └── InlineAudioPlayer.tsx        # 紧凑音频播放器与时间格式工具
│       │   └── ui\                       # GlassStage, MacSelect, MacToggle, SegmentedControl, ZoneEmblem, ColorSwatchPicker, StudioErrorBoundary
│       └── workflow\
│           ├── types.ts                  # 节点、连线、8 态状态、阶段分组、日志、产出物等核心类型
│           ├── nodeRegistry.ts           # 26 个内置节点 + 动态插件节点注册、端口兼容性校验、7 套内置竖向模板
│           ├── workflowRunner.ts         # DAG 拓扑调度、单节点测试、上游运行、真实 API 与插件节点执行器
│           ├── workflowStorage.ts        # v7 本地持久化（v6/v5/v4 迁移）、脱敏清理与 JSON 导入/导出分享
│           ├── validation.ts             # 执行前静态校验（类型/必填/环检测/密码/Logo/上游真实时长越界）
│           ├── layoutEngine.ts           # 竖向 TB / 横向 LR 图自动排版与多节点对齐引擎
│           ├── viewportFit.ts            # 确定性 Bounding-Box 自动适配算法（避让小地图与缩放栏，零裁切）
│           ├── StageGroupsOverlay.tsx    # 非侵入 ViewportPortal 阶段分组视觉层（4 色/改名/选组/解组）
│           ├── QuickAppendMenu.tsx       # 节点输出 `+` 按钮触发的兼容下游节点快捷接入菜单
│           ├── AtelierNode.tsx           # 工作流节点卡片（8 态视觉、端口兼容反馈、快捷操作）
│           ├── WorkflowPalette.tsx       # 左侧工具库（含插件扩展分类、模板切换、搜索、拖拽预览）
│           ├── WorkflowInspector.tsx     # 右侧检查器（条件显隐参数、实时预览、加密 PDF 锁态）
│           ├── InspectorTrimPreview.tsx  # 检查器内嵌紧凑音/视频试听与 I/O 打点器
│           ├── TrimTimelineModal.tsx     # 全屏音画同步波形精裁弹窗（createPortal 挂载）
│           ├── MiniWaveformBar.tsx       # 真实 WebAudio 解码波形条
│           ├── ExecutionConsole.tsx      # 底部 IDE 控制台（日志/历史/错误校验/输出文件 + 拖高/最大化）
│           ├── NodeActionsContext.tsx    # 节点上下文操作与连线高亮状态
│           └── NodeIcon.tsx              # 统一节点图标映射
└── services\engine\
    ├── pyproject.toml
    ├── windows\                          # build.py (嵌入式 Python + NSIS 打包), verify.py, verify_assets.cjs
    ├── app\
    │   ├── main.py                       # FastAPI 入口、本机回环/会话/上传限流中间件、路由注册、周期存储 GC
    │   ├── desktop.py                    # Windows 发行版无命令行凭据入口（stdin 帧 + socket.fromshare + 父进程看门狗）
    │   ├── core\                         # auth.py, config.py, edition.py, env_check.py, pdf_input.py, proc_utils.py, storage_gc.py, task_queue.py
    │   ├── plugins\                      # base.py, audio_ext.py, manager.py, standard/audio_inspector.py, dev/dev_toolkit.py
    │   ├── routers\                      # files.py, documents.py, pdf.py, image.py, ocr.py, scan.py, audio.py, video.py, tasks.py, plugins.py, storage.py
    │   └── services\                     # office_converter.py, pdf_converter.py, image_processor.py, ocr_service.py, scan_service.py, audio_processor.py, video_processor.py
    └── tests\                            # 10 个测试模块（68 项全绿）：conftest.py, test_engine.py, test_new_tools.py, test_security_and_regressions.py, test_ocr.py, test_scan.py, test_watermark_preview.py, test_handoff_batch.py, test_plugins_architecture.py, test_persistence_and_storage_gc.py
```

### 后端 REST API 路由清单（均以 `/api/v1` 开头）
- **鉴权与系统设置**：`GET /auth/status`、`POST /auth/session`、`POST /auth/ticket`、`GET /health`、`GET /settings`、`POST /settings`
- **存储空间管理**：`GET /storage/summary`、`POST /storage/cleanup`
- **插件与版本扩展**：`GET /plugins`、`POST /plugins/{plugin_id}/enable`、`POST /plugins/{plugin_id}/disable`、`POST /plugins/reload`、`GET /plugins/diagnostics`、`POST /plugins/workflow/execute`
- **文件管理**：`POST /files/upload`、`POST /files/verify`、`POST /files/register-local`、`GET /files/{id}/raw`、`GET /files/{id}/download`、`GET /files/{id}/preview-info`、`GET /files/{id}/preview-page/{page}`、`GET /files/{id}/thumbnail`
- **任务队列与流转**：`GET /tasks`、`GET /tasks/{id}`、`GET /tasks/{id}/events` (SSE)、`POST /tasks/{id}/cancel`、`DELETE /tasks/{id}`、`POST /tasks/clear-finished`、`POST /tasks/batch-download`、`POST /tasks/{id}/promote`、`GET /tasks/{id}/download`、`GET /tasks/{id}/raw`、`GET /tasks/{id}/ocr-detail`、`GET /tasks/{id}/preview-info`、`GET /tasks/{id}/preview-page/{page}`
- **文档与 PDF**：`POST /doc/batch-convert`、`POST /doc/images-to-pdf`、`POST /pdf/merge`、`POST /pdf/organize`、`POST /pdf/compress`、`POST /pdf/watermark`、`POST /pdf/watermark/preview`、`POST /pdf/encrypt`、`POST /pdf/decrypt`
- **图片处理**：`POST /image/compress`、`POST /image/convert`、`POST /image/resize-rotate`、`POST /image/watermark`、`POST /image/crop`
- **离线 OCR**：`POST /ocr/extract`（支持图片与扫描版 PDF，含 `page_range` 页码范围与混合页自动识别，导出 `.txt` / `.docx` / 双层可搜索 `.pdf`）
- **扫描件处理**：`POST /scan/preview`（≤ 1200px 实时样张 JPEG 预览）、`POST /scan/process`（拍照扫描增强 & 电子件仿真扫描，导出 `.jpg` / `.png` / `.pdf`）
- **音频处理**：`GET /audio/adapters`、`POST /audio/extract`、`POST /audio/transcode`、`POST /audio/trim`、`POST /audio/concat`、`POST /audio/compress-normalize`
- **视频处理**：`POST /video/compress`、`POST /video/trim`、`POST /video/convert`、`POST /video/to-gif`

---

## 4. 已完成功能清单

### 4.1 四大独立工作室
1. **文档工作室 (`docs`)**
   - **PDF 专区（7 项子工具）**：多 PDF 合并（可选统一 A4）、按页码拆分/删除/旋转（支持 `PdfPagePickerModal` 缩略图点选）、轻/中/强体积压缩、中文文字平铺/定位 & Logo 水印（保留可选中文字 + `PdfWatermarkPreviewModal` 单页实时样张预览）、AES-256 加密保护与已知密码解密、离线 OCR 识别（支持 `page_range`、并排对照校对与导出 `.txt`/`.docx`/双层可搜索 `.pdf`）、扫描件处理（去阴影增强 / 电子件仿真扫描 + `ScanPreviewModal` 实时对比）。
   - **Word 专区**：Word ↔ PDF 双向转换（Office/WPS COM + LibreOffice 双引擎高保真）。
   - **PPT 专区**：PPT ↔ PDF 双向转换（高保真视图 / 可编辑图文双模式）。
   - **图片与 PDF**：多图排序合 PDF（标准 A4 / A4 自动横竖屏 / 原图尺寸）、PDF 逐页导出图片或拼接长图。
2. **图片工作室 (`image`，8 专区)**
   - **图片压缩**：轻度/均衡/极限/自定义质量，支持一键清除 EXIF 隐私信息。
   - **格式互转**：WebP / JPG / PNG / BMP / 多尺寸 ICO 批量互转，透明底转 JPG 自动填充背景色。
   - **缩放与旋转**：按百分比或目标像素（含保持宽高比）、自动 EXIF 方向矫正、90°/180°/270° 旋转。
   - **图片裁剪**：`ImageCropCanvas` 交互式拖拽框选与 1:1 / 4:3 / 16:9 / 3:4 等比例锁定 + 实时坐标微调。
   - **图片水印**：中文字体自动加载，斜向平铺/五方位定位与透明 PNG Logo 水印，`ImageWatermarkPreview` 所见即所得实时预览。
   - **图片合成 PDF**：拖拽排序无损合成单份 PDF。
   - **图片识字 (OCR)**：离线提取截图/拍照文字，支持 `Ctrl+V` 粘贴、多图合并导出与卡片内一键复制全文。
   - **扫描件制作**：拍照扫描增强（自动纠偏 + 护红章去阴影）与电子件仿真扫描（微倾斜 + 纸张纹理 + 碳粉噪点），支持 `ScanPreviewModal` 前后对比调参。
3. **音视频工作室 (`audio`)**
   - **音频 4 专区**：视频提音、音频互转（MP3/WAV/FLAC/AAC/OGG）、音频精准裁剪与多段拼接、压缩与 EBU R128 响度标准化；接入插件化音频格式适配器注册表。
   - **视频 4 专区**：视频压缩瘦身（微信社交/均衡/轻度/高清预设 + 1080p/720p/480p）、视频精准裁剪（`TrimTimelineModal` 音画波形同步精裁 + 无损关键帧 Copy / 帧级精准双模式）、视频格式互转（MP4/MOV/MKV/WebM + 一键静音）、视频转高清 GIF（FFmpeg 双通道 `palettegen/paletteuse`）。
4. **全局生产力体验**
   - **跨工具接力与批量交付**：已完成任务支持一键 `promote` 转入其他工作室继续处理（自动去除堆叠任务 ID 前缀），多任务成品支持勾选打包下载 ZIP（重名自动去重）。
   - **设置、任务持久化与存储 GC**：用户路径与清理策略持久化到 `settings.json`，任务历史脱敏持久化到 `tasks_history.json`；引擎启动与每 30 分钟后台执行 TTL 自动清理（严格保护活跃任务及已注册路径），设置页提供实时磁盘占用概览与一键安全清理。
   - **插件管理与双版本隔离**：设置页支持查看与启停插件、查看音频适配器与工作流扩展节点；仅 Dev 版本展示开发者调试面板与本地插件热重载。

### 4.2 工作流工作室 (`workflow`)
- **26 个内置真实可执行节点 + 动态插件扩展节点**：
  - 输入/输出 (2)：`file_input`、`file_output`
  - 视频 (4)：`video_compress`、`video_trim`、`video_convert`、`video_gif`
  - 音频 (5)：`audio_extract`、`audio_trim`、`audio_concat`、`audio_transcode`、`audio_enhance`
  - 图片 (6)：`image_compress`、`image_convert`、`image_resize`、`image_crop`、`image_watermark`、`images_to_pdf`
  - 文档 (9)：`office_to_pdf`、`pdf_merge`、`pdf_organize`、`pdf_compress`、`pdf_export`、`pdf_watermark`、`pdf_security`、`ocr_extract`、`doc_scan`
  - 插件扩展 (动态)：随启用插件动态注册（如标准版 `std.audio.inspector:audio_spec_report`、开发版 `dev.studio.diagnostics:file_hash_manifest`）
- **7 套内置竖向模板**：
  1. `tpl_starter_image_compress`：快速入门：图片一键瘦身（3 节点入门模板）
  2. `tpl_starter_office_pdf`：快速入门：文档一键转 PDF（3 节点入门模板）
  3. `tpl_av_trim_concat`：视频音频裁剪后拼接（8 节点双分支汇合，内置阶段分组）
  4. `tpl_doc_archive_pdf`：多文档转 PDF 合并压缩（7 节点双分支汇合，内置阶段分组）
  5. `tpl_video_trim_compress_gif`：视频剪辑压缩并出 GIF 封面（5 节点一分二并行再汇合）
  6. `tpl_image_wm_encrypt_pdf`：图片批量加水印合成加密 PDF（6 节点防泄密交付流）
  7. `tpl_scan_ocr_archive`：扫描件 OCR 转双层 PDF 压缩归档（4 节点扫描归档流）
- **核心专业交互**：
  - 默认竖向布局（TB）+ 可选横向（LR）+ 一键自动排版 + 记住每个工作流的布局方向；
  - 确定性 `computeFitViewport` 自动适配视野（精确避让小地图与缩放栏，零裁切）；
  - 逻辑阶段视觉分组（`StageGroupsOverlay`）：4 色标签、组名就地编辑、一键全选组内节点、解组，随节点拖拽/自动排版/TB-LR 切换自动贴合且不改变 DAG 执行语义；
  - 输出端口 `+` 键快捷接入（`QuickAppendMenu`）：仅列出与当前输出类型兼容的下游节点，一点即连；
  - 工作流 JSON 导入/导出分享：导出自动剥离密码与本机绝对路径/临时 `file_id`，导入自动结构校验、保留阶段分组并规避 ID 冲突；
  - 静态校验增强：结合上游真实音视频元数据时长，对 `audio_trim` / `video_trim` 越界区间给出精确预警；
  - 8 态统一节点状态、单节点测试、运行上游链路、多节点对齐、撤销重做、真实多格式预览、底部 IDE 控制台与可导航小地图。

---

## 5. 关键设计决策与技术约定

1. **双视觉体系共存（严禁混改）**：
   - 独立工作室（文档 / 图片 / 音视频）及通用预览弹窗沿用暖瓷磨砂玻璃风格（Atelier `GlassStage` + `FileDropzone` + `JobStatusPanel` + 暖色主题变量）。
   - 工作流工作室独享 `.wf-mac` 作用域下的克制原生 macOS 桌面风格（五区浅灰白分层色板 + 系统蓝 `#007AFF` 主强调色，贴近 Finder / Xcode / VS Code）。
2. **弹窗门户挂载**：`TrimTimelineModal`、`QuickLookModal`、`OcrCompareModal`、`ScanPreviewModal`、`PdfWatermarkPreviewModal`、`PdfPagePickerModal`、`TaskDrawer` 等全屏/浮层弹窗均通过 `createPortal(..., document.body)` 渲染，避免被页面动画容器的 `transform` 截断 `fixed` 遮罩。
3. **绝对真实原则（严禁伪造）**：禁止任何假进度条、装饰性假缩略图、虚构耗时或模拟输出；每个按钮、预览和状态必须绑定真实后端执行或真实文件元数据。
4. **Public / Dev 双版本物理隔离**：
   - 前端：Vite `editionBoundary` 插件在 `public` 构建期直接阻断任何指向 `src/plugins/dev/*` 或 `editions/dev.ts` 的导入。
   - 后端与打包：`services/engine/windows/build.py --edition public` 物理排除 `app/plugins/dev/` 并写入锁定态 `edition.json`；运行时 `edition.py` 优先读取锁定态 `edition.json`，且 `public` 版拒绝加载本地插件与调试接口。
5. **Windows 独立运行时安全边界**：发行版由 `engine.rs` 先用 `SO_EXCLUSIVEADDRUSE` 独占回环端口，经私有 stdin 管道向嵌入式 Python `app/desktop.py` 交付 32 字节会话密钥与 `WSADuplicateSocketW` 套接字句柄，并绑定 Private Job Object 确保主进程退出/崩溃时可靠回收整棵子进程树（无命令行/环境变量凭据暴露）。
6. **存储 GC 与持久化安全边界**：`storage_gc.py` 清理仅限于受控工作区目录，不跨符号链接且强制跳过活跃任务输出路径与已注册文件；`tasks_history.json` 持久化前强制剔除密码/凭据字段并截断超长 OCR 预览文本；`workflowStorage.ts`（`omni_saved_workflows_v7`）同样禁止持久化任何明文密码并保留向后迁移能力。
7. **测试隔离约定**：`services/engine/tests/conftest.py` 使用独立的 `tmp_path_factory.mktemp("omni_workspace")` 隔离 `config.workspace_dir`，避免污染真实引擎工作区的同时也不干扰单测对自身 `tmp_path` 的断言。
8. **加密 PDF 安全降级与中文水印**：`files.py` 检测 `bool(doc.needs_pass)` 并写入 `meta.encrypted = True`，前端遇到加密 PDF 禁止请求 `/thumbnail` 改展锁定卡片；PDF 中文水印通过 Pillow 渲染透明高分 PNG 叠加层贴合页面，兼顾中文字符集、任意旋转角度与原 PDF 文字可选中。

---

## 6. 用户需求与偏好

- **沟通语言与风格**：中文交流、简洁直接；引用文件需给可点击路径链接；不推翻既有成熟设计，强调渐进式演进。
- **视觉审美偏好**：克制的 macOS 专业桌面软件质感，重视**清晰的区域层级、按钮可点击感、排版精准对齐与信息可读性**；反感花哨渐变、过多彩色大圆角浮卡、重阴影、霓虹连线与廉价 Demo 感。
- **工程质量偏好**：
  - 改动后必须**实际编译 + 跑测试 + 真实启动服务并截屏目视检查**，不要只口头汇报代码已写完。
  - 新功能应尽量在「独立工作室」与「工作流节点」双向闭环，做到单步可用、流水线可编排。
  - **严格控制体积与依赖克制**：离线 OCR 采用轻量化 RapidOCR ONNX（~15 MB），扫描增强/仿真扫描复用既有 OpenCV/PyMuPDF 零新增依赖，不引入 PyTorch / PaddlePaddle 等数百 MB 重型框架。
  - **工作流体验重点**：画布不可裁切节点、剪辑类节点必须能直接在检查器试听/看画面并拉起时间轴精裁、错误与校验要能一键定位问题节点。

---

## 7. 尚未解决的问题与已知局限

1. **Windows 安装包实机安装/卸载验收尚未走完**：`services/engine/windows/build.py`、`verify.py` 与 `src-tauri/src/engine.rs` 已完成开发并通过单测/脚本校验，但尚未在干净 Windows 环境下完成 `.exe`（NSIS）安装、首次运行、版本升级与卸载全流程实机验收（`engine::tests::packaged_engine_lifecycle` 需传入 `OMNI_TEST_ENGINE` 指向 staged runtime 执行）。
2. **深色模式（Dark Mode）全页面视觉回归待补齐**：新增的图片裁剪、水印预览、PDF 选页、插件管理、存储清理面板与工作流阶段分组/快捷接入菜单仍需做一次系统性的深色主题全页截屏巡检。
3. **工作流阶段分组折叠能力**：当前 `StageGroupsOverlay` 支持 4 色标签、就地改名、全选组内节点、解组与随动排版；暂未实现“分组折叠为单一摘要卡”模式（按后续真实复杂画布需求决定是否引入）。
4. **非关键运行时日志噪声**：Windows 下视频 `206 Partial Content` 拖拽快进中断连接时，`uvicorn` 偶发 `asyncio` `ConnectionResetError [WinError 10054]` 回调日志（不影响功能，属 Windows Proactor 已知行为）。
5. **PDF 解密边界**：仅支持已知密码解密（合规设计，不提供暴力破解）；解密/加密均依赖 `pypdf`/`pymupdf` 标准支持。

---

## 8. 下一步开发计划（建议优先级）

### P0 · 工程整理与交付基线（已完成）
- [x] 前端 `React.lazy` 工作室按需加载 + `Vite manualChunks` 分包 + 零 `pytest` 警告收口。
- [x] 2026-12-17 全量增量收口：双版本前端构建 + 21/21 前端测试 + 68/68 后端 `pytest` + Rust `cargo test` 全绿，按 `packaging / engine / desktop / workflow / docs` 完成规范化分模块提交。

### P1 · 核心离线文档与媒体能力（已完成）
- [x] **离线 OCR 文字识别与文档智能化**（RapidOCR ONNX PP-OCRv4，设计稿见 [2026-12-10-offline-ocr-design.md](docs/superpowers/specs/2026-12-10-offline-ocr-design.md)）
- [x] **离线扫描件制作与仿真扫描**（OpenCV + PyMuPDF 双模式扫描引擎与实时对比弹窗，设计稿见 [2026-12-11-document-scan-design.md](docs/superpowers/specs/2026-12-11-document-scan-design.md)）
- [x] **交互式可视化工具与流转闭环**：图片自由/比例裁剪、图片/PDF 实时水印预览、PDF 缩略图选页、跨工具接力与批量 ZIP 下载。

### P2 · 工作流增强、插件体系与桌面端产品化发布
- [x] **工作流工作室 V6 增强**：逻辑阶段视觉分组（`StageGroupsOverlay`）、下游兼容节点快捷接入（`QuickAppendMenu`）、工作流 JSON 脱敏导入/导出分享、上游媒体时长越界校验与 2 套快速入门模板。
- [x] **插件架构、Public/Dev 双版本物理隔离与存储 GC**：标准/开发版双轨隔离、插件热启停与故障隔离、设置与任务历史持久化、启动/定时 TTL 存储自动清理。
- [x] **Windows 独立运行时与打包脚手架**：嵌入式 Python 打包脚本、Tauri 原生独占端口与 Private Job 托管。
- [ ] **Windows NSIS 发行包实机验收**：运行 `build.py` 与 `verify.py` + `OMNI_TEST_ENGINE` 跑通 `packaged_engine_lifecycle`，并在干净环境下验证安装、冷启动、全核心流程与卸载清理。
- [ ] **深色模式全页面视觉回归**：对四大工作室（含最新裁剪/水印/选页/扫描/插件/存储/工作流分组与快捷接入）执行明暗双主题实机截屏巡检并修复任何对比度或细节瑕疵。
