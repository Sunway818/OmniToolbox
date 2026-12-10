# OmniToolbox 项目状态与接续开发指南 (`PROJECT_STATUS.md`)

> **最后更新**：2026-12-10  
> **项目根目录**：`D:\万能工具箱`  
> **文档用途**：为新的 Agent 会话提供完整、准确的上下文交接，确保无需回溯历史即可直接续接开发，且不破坏现有架构与用户偏好。

---

## 1. 当前开发进度总览

OmniToolbox 是一款本地优先、macOS 桌面应用风格的跨媒体文件处理与自动化工作流工具箱（文档 + 图片 + 音视频 + 可视化工作流）。

### 里程碑完成情况

| 阶段 | 内容概要 | 状态 |
|---|---|---|
| Phase 1 MVP | Warm Alabaster（Atelier）主界面、Word/PPT/PDF/音频基础引擎与任务队列 | 已完成（基线提交 `12bb254`） |
| 后端安全与稳定性加固 | 仅本机回环访问限制、上传体积/文件名校验、静默子进程、真实任务耗时与体积统计、健康检查缓存 | 已完成（已提交 `3aae86b`） |
| Workflow Studio V3–V5 | 默认**竖向（TB）**流向与自动排版、五区 macOS 视觉体系、确定性 `Fit to View`、8 态节点状态、IDE 底部控制台、真实多格式预览、可点击拖拽小地图、`TrimTimelineModal` | 已完成（已提交 `59a8076`） |
| 四大工作室与 10 项新工具 | 顶栏升级为 **文档 / 图片 / 音视频 / 工作流** 四大工作室；新增图片工作室（5 专区）、视频处理（4 专区）、PDF 水印与 AES-256 加密解密；工作流 23 节点 + 4 竖向模板 | 已完成并端到端实测（已提交 `3aae86b` / `59a8076` / `0623ccc`） |
| P0 · 工程收口与交付基线 | 前端 `React.lazy` + Vite `manualChunks` 路由级分包、消除 `pytest` 警告、分模块整理 Git 提交 | 已完成（已提交 `0623ccc` / `807cdc2`） |
| 安全审查修复、体验打磨与全功能验收 | 本机可信桌面会话鉴权与配对预览（支持活跃滑动续期）、流式上传 413 限流、Office/WPS 禁宏与 PID 回收、图片像素预算/格式统一、PDF 密码原样语义与视频裁剪校验；工作流可靠性全闭环；全工作室状态持久化、连续拖拽粘贴与图片转 PDF 统一 A4 排版 | 已完成并验收（已提交 `b1558eb`–`dbb2af0`） |
| **P1 · 离线 OCR 文字识别（最新）** | 基于 RapidOCR ONNX（PP-OCRv4 轻量化中英文模型，约 15 MB 复用既有 `onnxruntime`/`opencv-python-headless`）；新增 `POST /api/v1/ocr/extract`、图片工作室「图片识字 (OCR)」、PDF 专区「OCR 识别」、卡片内文字预览一键复制、QuickLook 纯文本预览、工作流第 24 个节点 `ocr_extract` 与第 5 套内置模板、设置页 OCR 自检；后端 **42/42** + 前端 **16/16** + 实机截屏零报错验收 | **已完成并验收通过** |

### Git 工作区现状
- 最近代码提交：
  - `3aae86b` `feat(engine): harden local security and add image, video & PDF security APIs`
  - `59a8076` `feat(workflow): build Workflow Studio V3-V5 visual DAG editor and trim modal`
  - `0623ccc` `feat(desktop): launch four-studio UI, new tools, and lazy studio code-splitting`
- 工作区已清理收口，具备干净的基线与回滚点，可直接推进 P1 功能开发。

---

## 2. 开发环境启动与验证速查

### 本地服务端口
- **Python 后端引擎（FastAPI）**：`http://127.0.0.1:18765`
- **前端 Web 预览（Vite）**：`http://localhost:1420/`

### 常用命令（Windows PowerShell）

```powershell
# 桌面开发：启动器为本次引擎和 Tauri 进程创建会话，凭据通过原生 IPC 交付
.\start-dev.ps1

# 浏览器开发预览（与上面二选一）：使用启动器自动打开的一次性配对标签页
.\start-dev.ps1 -BrowserPreview
# 配对链接 2 分钟内有效，浏览器会话支持 2 小时空闲滑动续期（最长 12 小时）；到期后在终端按 p 回车或重启启动器。

# 4. 前端 TypeScript 类型检查 + 生产构建（零报错要求）
pnpm --dir "D:\万能工具箱\apps\desktop" run build

# 5. 前端回归测试（当前 16/16 通过）
pnpm --dir "D:\万能工具箱\apps\desktop" run test

# 6. 后端 Pytest 全套自动化测试（当前 42/42 通过）
& "D:\万能工具箱\services\engine\.venv\Scripts\python.exe" -m pytest "D:\万能工具箱\services\engine\tests" -v
```

### Windows 沙箱运行注意事项（给 Agent）
- `pnpm run build` 等纯构建命令可在沙箱内直接执行。
- **需要回环网络的命令**（如 `pytest` 中的 Starlette `TestClient`、`uvicorn` 引擎服务、Vite 开发服务器、Edge CDP 自动化截图脚本）在 Windows 沙箱中会因 loopback socketpair / 本地端口受限而挂起或被拒，必须使用非沙箱模式运行；`pnpm install/add` 同样需在沙箱外运行。
- 本机已安装依赖：Python 3.12（`.venv`）、FFmpeg、LibreOffice、Pillow、PyMuPDF (`fitz`)、`pypdf`、`python-docx`、`python-pptx`、`pdf2docx`、Node/pnpm、Rust/Cargo（Tauri 2.0）。

---

## 3. 技术架构与代码地图

### 技术栈
- **前端桌面/Web**：React 19 + TypeScript 5.7 + Vite 6 + Tailwind CSS v4 + Zustand 5 + `@xyflow/react` v13 + `lucide-react` + Tauri 2.0（`@tauri-apps/api`、`plugin-dialog`、`plugin-opener`）
- **后端本地引擎**：Python 3.12 + FastAPI + Uvicorn + Pydantic v2 + 自建后台线程池任务队列（SSE 实时事件流 + 取消信号 + 真实耗时/体积指标）

### 核心目录与文件职责

```text
D:\万能工具箱\
├── start-dev.ps1                         # 一键启动 Python 引擎 + Tauri 开发窗口
├── docs\superpowers\specs\               # 早期 UI 设计文档（2026-12-02）
├── apps\desktop\src\
│   ├── App.tsx                           # 主壳层、4 工作室导航、侧栏专区路由与顶部控制栏
│   ├── index.css                         # 双主题变量：Atelier 暖瓷风格 + .wf-mac 专业 macOS 工作流风格
│   ├── api\client.ts                     # 全量类型化 REST API 客户端与 SSE 监听封装
│   ├── stores\useAppStore.ts             # 全局状态（domain、activeZone、tasks、health、darkMode 等）
│   ├── pages\
│   │   ├── DocZone.tsx                   # 文档工作室（PDF 含水印/加密解密、Word、PPT、图↔PDF）
│   │   ├── ImageZone.tsx                 # 图片工作室（压缩去 EXIF、格式互转、缩放旋转、水印、合 PDF）
│   │   ├── AudioZone.tsx                 # 音视频工作室 · 音频 4 专区
│   │   ├── VideoZone.tsx                 # 音视频工作室 · 视频 4 专区（复用 TrimTimelineModal）
│   │   ├── WorkflowZone.tsx              # 工作流工作室主页面（画布、工具栏、撤销重做、状态栏、存档）
│   │   └── Settings.tsx                  # 输出目录、FFmpeg/LibreOffice 路径与引擎健康设置
│   ├── components\
│   │   ├── FileDropzone.tsx              # 拖拽导入、文件缩略图/元数据列表、拖拽排序
│   │   ├── JobStatusPanel.tsx            # 实时进度、体积对比、耗时、成品预览/试听/下载
│   │   ├── SpotlightSearch.tsx           # Ctrl+K 全局快捷搜索（已索引 4 工作室全部工具）
│   │   ├── TaskDrawer.tsx                # 底部全局任务历史抽屉
│   │   ├── preview\QuickLookModal.tsx    # PDF 分页/滚动、图片、视频大图预览弹窗
│   │   ├── preview\InlineAudioPlayer.tsx # 紧凑音频播放器与时间格式工具
│   │   └── ui\                           # GlassStage, MacSelect, MacToggle, SegmentedControl, ZoneEmblem
│   └── workflow\
│       ├── types.ts                      # 节点、连线、8 态状态、日志、产出物等核心类型
│       ├── nodeRegistry.ts               # 23 个节点定义、端口兼容性校验、4 套内置竖向模板
│       ├── workflowRunner.ts             # DAG 拓扑调度、单节点测试、上游运行、真实 API 调用执行器
│       ├── validation.ts                 # 执行前静态校验（类型/必填输入/环检测/密码/Logo/时间区间）
│       ├── layoutEngine.ts               # 竖向 TB / 横向 LR 图自动排版与多节点对齐引擎
│       ├── viewportFit.ts                # 确定性 Bounding-Box 自动适配算法（零裁切核心）
│       ├── mediaTypes.ts                 # 轻量零依赖音视频扩展名与类型判断工具（供 VideoZone 与工作流共用）
│       ├── upstreamMedia.ts              # 沿上游链路智能回溯可播放原片/音轨（用于精裁预览）
│       ├── AtelierNode.tsx               # 工作流节点卡片（8 态视觉、端口兼容反馈、快捷操作）
│       ├── WorkflowPalette.tsx           # 左侧工具库（6 分类筛选、搜索、拖拽预览、存档切换）
│       ├── WorkflowInspector.tsx         # 右侧检查器（条件显隐参数、实时预览、加密 PDF 锁态）
│       ├── InspectorTrimPreview.tsx      # 检查器内嵌紧凑音/视频试听与 I/O 打点器
│       ├── TrimTimelineModal.tsx         # 全屏音画同步波形精裁弹窗（createPortal 挂载）
│       ├── MiniWaveformBar.tsx           # 真实 WebAudio 解码波形条
│       ├── ExecutionConsole.tsx          # 底部 IDE 控制台（日志/历史/错误校验/输出文件 + 拖高/最大化）
│       ├── NodeActionsContext.tsx        # 节点上下文操作与连线高亮状态
│       └── NodeIcon.tsx                  # 统一节点图标映射
└── services\engine\
    ├── pyproject.toml
    ├── app\
    │   ├── main.py                       # FastAPI 入口、本机回环安全中间件、路由注册、健康与设置接口
    │   ├── core\                         # config.py, env_check.py, task_queue.py, pdf_input.py, proc_utils.py
    │   ├── routers\                      # files.py, documents.py, pdf.py, image.py, audio.py, video.py, tasks.py
    │   └── services\                     # office_converter.py, pdf_converter.py, image_processor.py, audio_processor.py, video_processor.py
    └── tests\
        ├── test_engine.py                # 原有 16 项引擎与安全测试
        └── test_new_tools.py             # 新增 11 个图片/视频/PDF 接口全链路测试
```

### 后端 REST API 路由清单（均以 `/api/v1` 开头）
- **系统与设置**：`GET /health`、`POST /settings`
- **文件管理**：`POST /files/upload`、`POST /files/register-local`、`GET /files/{id}/raw`、`GET /files/{id}/preview-info`、`GET /files/{id}/preview-page/{page}`、`GET /files/{id}/thumbnail`
- **任务队列**：`GET /tasks`、`GET /tasks/{id}`、`GET /tasks/{id}/events` (SSE)、`POST /tasks/{id}/cancel`、`POST /tasks/clear-finished`、`GET /tasks/{id}/download`、`GET /tasks/{id}/raw`、`GET /tasks/{id}/preview-info`、`GET /tasks/{id}/preview-page/{page}`
- **文档与 PDF**：`POST /doc/batch-convert`、`POST /doc/images-to-pdf`、`POST /pdf/merge`、`POST /pdf/organize`、`POST /pdf/compress`、`POST /pdf/watermark`、`POST /pdf/encrypt`、`POST /pdf/decrypt`
- **图片处理**：`POST /image/compress`、`POST /image/convert`、`POST /image/resize-rotate`、`POST /image/watermark`
- **离线 OCR**：`POST /ocr/extract`（支持图片与扫描版 PDF，导出 `.txt` / `.docx` / 双层可搜索 `.pdf`）
- **音频处理**：`POST /audio/extract`、`POST /audio/transcode`、`POST /audio/trim`、`POST /audio/concat`、`POST /audio/compress-normalize`
- **视频处理**：`POST /video/compress`、`POST /video/trim`、`POST /video/convert`、`POST /video/to-gif`

---

## 4. 已完成功能清单

### 4.1 四大独立工作室
1. **文档工作室 (`docs`)**
   - **PDF 专区**：多 PDF 合并、按页码拆分/删除/旋转、轻/中/强体积压缩、**中文文字平铺/定位 & Logo 水印（保留可选中文字）**、**AES-256 加密保护（打开/权限密码 + 打印/复制权限）与已知密码解密**。
   - **Word 专区**：Word ↔ PDF 双向转换（Office/WPS COM + LibreOffice 双引擎高保真）。
   - **PPT 专区**：PPT ↔ PDF 双向转换（高保真视图 / 可编辑图文双模式）。
   - **图片与 PDF**：多图排序合 PDF、PDF 逐页导出图片或拼接长图。
2. **图片工作室 (`image`)**
   - **图片压缩**：轻度/均衡/极限/自定义质量，支持一键清除 EXIF 隐私信息。
   - **格式互转**：WebP / JPG / PNG / BMP / 多尺寸 ICO 批量互转，透明底转 JPG 自动填充背景色。
   - **缩放与旋转**：按百分比或目标像素（含保持宽高比）、自动 EXIF 方向矫正、90°/180°/270° 旋转。
   - **图片水印**：Windows/macOS/Linux 中文字体自动加载，支持满屏斜向平铺/五方位定位与透明 PNG Logo 水印。
   - **图片合成 PDF**：拖拽排序无损合成单份 PDF。
3. **音视频工作室 (`audio`)**
   - **音频 4 专区**：视频提音、音频互转（MP3/WAV/FLAC/AAC/OGG）、音频精准裁剪与多段拼接、压缩与 EBU R128 响度标准化。
   - **视频 4 专区**：视频压缩瘦身（微信社交/均衡/轻度/高清预设 + 1080p/720p/480p）、视频精准裁剪（复用 `TrimTimelineModal` 音画波形同步精裁 + 无损关键帧 Copy / 帧级精准双模式）、视频格式互转（MP4/MOV/MKV/WebM + 一键静音）、视频转高清 GIF（FFmpeg 双通道 `palettegen/paletteuse`）。

### 4.2 工作流工作室 (`workflow`)
- **23 个真实可执行节点**（全链路对接后端引擎）：
  - 输入/输出 (2)：`file_input`、`file_output`
  - 视频 (4)：`video_compress`、`video_trim`、`video_convert`、`video_gif`
  - 音频 (5)：`video_extract_audio`、`audio_trim`、`audio_concat`、`audio_transcode`、`audio_enhance`
  - 图片 (5)：`image_compress`、`image_convert`、`image_resize`、`image_watermark`、`images_to_pdf`
  - 文档 (7)：`office_to_pdf`、`pdf_merge`、`pdf_organize`、`pdf_compress`、`pdf_export`、`pdf_watermark`、`pdf_security`
- **4 套内置竖向模板**：
  1. `tpl_audio_video_concat`：视频音频裁剪后拼接（8 节点双分支汇合）
  2. `tpl_doc_archive_pdf`：多文档转 PDF 合并压缩（7 节点双分支汇合）
  3. `tpl_video_trim_compress_gif`：视频剪辑压缩并出 GIF 封面（5 节点一分二并行再汇合）
  4. `tpl_image_wm_encrypt_pdf`：图片批量加水印合成加密 PDF（6 节点防泄密交付流）
- **核心专业交互**：
  - 默认竖向布局（TB）+ 可选横向（LR）+ 一键自动排版 + 记住每个工作流的布局方向；
  - 确定性 `computeFitViewport` 自动适配视野（打开工作流、切模板、开关左右栏/控制台、窗口 Resize 时自动居中防裁切）；
  - 8 态统一节点状态（未配置 / 等待 / 就绪 / 执行中 / 成功 / 失败 / 跳过 / 已禁用）实时绑定后端状态；
  - 支持单节点测试、运行上游链路、拖拽工具半透明预览、连线兼容性非纯色提示、多节点对齐、撤销重做；
  - 节点输出预览：音频真波形+播放、视频抽帧封面+内嵌播放、图片处理前后对比、GIF 直接动图播放、PDF 多页缩略图条、加密 PDF 锁态提示；
  - 底部 IDE 控制台（执行日志 / 节点历史 / 错误与校验 / 输出文件，支持点击日志跳转节点、拖拽改高度、最大化、清空）与可点击/拖拽视口导航的小地图。

---

## 5. 关键设计决策与技术约定

1. **双视觉体系共存（严禁混改）**：
   - 独立工作室（文档 / 图片 / 音视频）沿用暖瓷磨砂玻璃风格（Atelier `GlassStage` + `FileDropzone` + `JobStatusPanel` + 暖色主题变量）。
   - 工作流工作室独享 `.wf-mac` 作用域下的克制原生 macOS 桌面风格（五区浅灰白分层色板 + 系统蓝 `#007AFF` 主强调色，贴近 Finder / Xcode / VS Code）。
2. **弹窗门户挂载**：`TrimTimelineModal` 与 `QuickLookModal` 均通过 `createPortal(..., document.body)` 渲染，避免被页面动画容器的 `transform` 截断 `fixed` 遮罩；`TrimTimelineModal` 外层自带 `.wf-mac` 类名以便跨工作室复用 macOS token。
3. **绝对真实原则（严禁伪造）**：禁止任何假进度条、装饰性假缩略图、虚构耗时或模拟输出；每个按钮和状态必须绑定真实后端执行或真实文件元数据。
4. **向后兼容的数据迁移**：工作流本地存档使用 `localStorage` 键 `omni_saved_workflows_v7`，自动从 `v6 / v5 / v4` 迁移用户自定义工作流并补齐最新内置模板。修改工作流数据结构时必须保留原有节点 ID、连接 ID 并提供迁移逻辑。
5. **加密 PDF 安全降级**：`files.py` 检测 `bool(doc.needs_pass)`（注意 PyMuPDF 返回 `1/0` 而非严格 `bool`）并写入 `meta.encrypted = True`；前端遇到加密 PDF 时禁止请求 `/thumbnail`，改展示 AES-256 锁定提示卡片，确保零 422 报错。
6. **PDF 中文水印技术选型**：使用 Pillow 绘制透明高分 PNG 水印叠加层（自动探测系统微软雅黑/黑体/PingFang/Noto CJK 字体）再由 PyMuPDF 贴合到 PDF 页面，完美解决中文字符集与任意旋转角度问题，同时保持原 PDF 文字可选中/可复制。
7. **安全边界**：`main.py` 强制限制仅本机回环（`127.0.0.1 / localhost / ::1`）及桌面应用 Origin 访问，上传单批上限 2 GB，文件名严格清洗防路径穿越。

---

## 6. 用户需求与偏好

- **沟通语言与风格**：中文交流、简洁直接；引用文件需给可点击路径链接；不推翻既有成熟设计，强调渐进式演进。
- **视觉审美偏好**：克制的 macOS 专业桌面软件质感，重视**清晰的区域层级、按钮可点击感、排版精准对齐与信息可读性**；反感花哨渐变、过多彩色大圆角浮卡、重阴影、霓虹连线与廉价 Demo 感。
- **工程质量偏好**：
  - 改动后必须**实际编译 + 跑测试 + 真实启动服务并截屏目视检查**，不要只口头汇报代码已写完。
  - 新功能应尽量在「独立工作室」与「工作流节点」双向闭环，做到单步可用、流水线可编排。
  - **严格控制体积与依赖克制**：本轮明确约定**暂不引入重量级 AI / OCR 模型**（OCR 留待下一轮单独规划与选型）。
  - **工作流体验重点**：画布不可裁切节点、剪辑类节点必须能直接在检查器试听/看画面并拉起时间轴精裁、错误与校验要能一键定位问题节点。

---

## 7. 尚未解决的问题与已知局限

1. **工作流大型画布分组能力（V5 P2）尚未实现**：目前仅完成了架构兼容性评估，尚未开发视觉分组（自定义组名/颜色、折叠展开、整组移动选择）。当前 `@xyflow/react` v13 原生支持 `parentId` + `group` 节点类型，后续可直接以纯视觉父节点扩展，不影响 `workflowRunner.ts` 的 DAG 拓扑语义。
2. **桌面端打包与 Sidecar 托管未完成端到端发行验证**：`start-dev.ps1` 开发启动可用，但尚未完成 Tauri 生产安装包构建（如将 Python 引擎用 PyInstaller/Nuitka 打包为 Tauri sidecar 二进制并随主窗口自动启停）。
3. **非关键运行时日志噪声**：
   - Windows 下视频 `206 Partial Content` 拖拽快进中断连接时，`uvicorn` 偶发 `asyncio` `ConnectionResetError [WinError 10054]` 回调日志（不影响功能，属 Windows Proactor 已知行为）。
4. **PDF 解密边界**：仅支持已知密码解密（合规设计，不提供暴力破解）；解密/加密均依赖 `pypdf`/`pymupdf` 标准支持。
5. **视频裁剪时长边界提示**：在工作流中如果手工填入超出视频总时长的终点，FFmpeg 会自动截到片尾但校验器目前未结合真实上传视频时长做上限预警（仅校验起止时间格式与 `end > start`）。

---

## 8. 下一步开发计划（建议优先级）

### P0 · 工程整理与交付基线（已完成）
- [x] Review 工作区 diff，按清晰主题拆分为 3 个规范代码 commit（`3aae86b` 后端引擎与安全加固、`59a8076` Workflow Studio V3–V5、`0623ccc` 四大工作室与代码分包）。
- [x] 精准收口第三方测试警告（`pdf2docx` 内部 `fitz` 导入在 `pdf_converter.py` 局部屏蔽 + `pyproject.toml` 精准过滤上游 `StarletteDeprecationWarning`，`pytest` 达 **19 passed, 0 warnings**）。
- [x] 完成前端 `React.lazy` 工作室按需加载 + `Vite manualChunks` 分包 + `mediaTypes.ts` 解耦（入口 chunk 由 `838 kB` 降至 `45.4 kB`，文档首屏 JS 体积下降约 59%，`@xyflow/react` 仅进入工作流时加载，零 500 kB 警告）；补充 `index.html` SVG Favicon 消除浏览器 404，并通过生产预览四工作室实机截屏零报错验证。

### P1 · 下一轮高价值功能（此前需求访谈中明确排入下一轮）
- [x] **离线 OCR 文字识别与文档智能化**（RapidOCR ONNX PP-OCRv4 轻量化离线方案，设计稿见 `docs/superpowers/specs/2026-12-10-offline-ocr-design.md`）：
  - 扫描版 PDF → 可搜索双层 PDF / 纯文本 / Word（支持智能跳过已有文字页与强制全页重识别）
  - 图片文字提取（单张/批量，支持多图合并导出及卡片内一键复制全文）
  - 对应封装为工作流第 24 个节点 `ocr_extract` 及「扫描件 OCR 转双层 PDF 压缩归档」模板。
- [ ] **工作流工作室增强（P2 延展）**：
  - 大型工作流**视觉分组（Group Node）**：支持框选建组、组名与颜色标签、整组拖拽、折叠/展开且不改变执行语义。
  - 工作流 JSON **导入 / 导出分享**（导出剥离本机绝对路径与临时 `file_id`，导入时兼容校验）。
  - 节点参数支持动态读取上游视频总时长做越界校验提示。

### P2 · 桌面端产品化发布
- [ ] 完善 Tauri 2.0 生产打包流程：Python 引擎 sidecar 打包、启动探活、关闭回收与安装包（`.msi` / `.exe`）实机验证。
- [ ] 补充深色模式（Dark Mode）下新增的「图片工作室」「视频专区」「PDF 水印/加密」全页面视觉回归截图检查。
