# OmniToolbox 离线 OCR 文字识别设计方案

> **日期**：2026-12-10  
> **状态**：已实现并验收通过（Backend 42/42 · Frontend 16/16 · Live E2E Verified）  
> **定位**：轻量、纯离线、开箱即用的中英文文字提取与双层可搜索 PDF 能力

---

## 1. 背景与目标

用户日常高频需求是把**扫描件、扫描版 PDF、微信/电脑截图和拍照图片**里的文字快速提取出来，用于复制编辑或归档检索，要求**流程简单、零云端上传、不引入重型大模型套件**。

### 目标（Goals）
1. **单张与批量图片识字**：支持 PNG / JPG / JPEG / JFIF / WebP / BMP（直接复用既有连续拖拽与 `Ctrl+V` 粘贴能力），在结果卡片内直接预览文本并**一键复制全文**，同时支持导出 `.txt`、`.docx` 或双层可搜索 `.pdf`。
2. **扫描版 PDF 识别**：按页离线识别，支持导出 **双层可搜索 PDF**（保留原扫描视觉画面并在对应文字坐标叠加透明可选中/可检索中文层）、**纯文本 `.txt`** 与 **可编辑 Word `.docx`**；提供「智能跳过已有可选中文字页」与「强制全部页面重识别」两种策略。
3. **独立工作室 + 工作流双向闭环**：在不增加第五个工作室、不破坏 Atelier / `.wf-mac` 双视觉体系的前提下，自然融入图片工作室、文档工作室、工作流工作室、全局搜索（`Ctrl+K`）与引擎环境自检。
4. **严格继承既有安全与资源边界**：遵循本机会话鉴权、像素/页数安全预算、多帧动图与加密 PDF 拒绝策略、每页/每图级任务取消与非阻塞懒加载模型初始化。

### 非目标与反目标（Non-Goals & Anti-Goals）
- **不做**云端 OCR API 集成（所有识别严格在本地完成，不上传任何用户文件）。
- **不做**重型复杂表格结构重建（如 Excel 还原）、手写公式 LaTeX 或大语言模型版面重构。
- **反目标**：不得引入 PyTorch / PaddlePaddle 等数百 MB 重型框架；不得在后端启动或 `/api/v1/health` 阶段同步加载 OCR 模型拖慢首屏响应；不得破坏原有懒加载分包（主入口 chunk 不拉入工作流依赖）。

---

## 2. 技术方案对比与选型

| 方案 | 原理与依赖 | 优点 | 权衡 / 淘汰原因 |
|---|---|---|---|
| **方案 A：RapidOCR ONNX（PP-OCRv4）** *(已选定)* | 复用 `.venv` 已安装的 `onnxruntime`、`opencv-python-headless`、`numpy`、`PyYAML`，仅增加轻量化 `rapidocr-onnxruntime`（或 `rapidocr` ONNX 后端）与约 15 MB PP-OCRv4 中英文模型 | 纯离线、零外部软件安装、中英混排/微信截图/轻度倾斜拍照准确率高、可随未来 Tauri Sidecar 一起分发 | 增加约 15–20 MB 模型文件；纯 CPU 耗时约 0.3–0.8 秒/截图、1–3 秒/A4 扫描页 |
| 方案 B：Windows WinRT OCR | 调用 Windows 系统内置语言包 | 零额外模型体积 | 强依赖用户是否安装中文系统语言包，微信截图小字与倾斜拍照准确率弱于 PP-OCRv4，跨环境难保证一致 |
| 方案 C：Tesseract OCR | 外部二进制 + `chi_sim` 语言包 | 老牌开源 | 主机未安装需额外引导安装外部程序，中文扫描件与截图识别率明显弱于 PP-OCRv4 |

**选定结论**：采用 **方案 A（RapidOCR ONNX）**，以线程安全的懒加载单例初始化，首次执行 OCR 任务时加载模型。

---

## 3. 系统架构与接口设计

### 3.1 后端引擎层

1. **核心服务**：新增 `services/engine/app/services/ocr_service.py`
   - **引擎懒加载与并发控制**：
     - 全局单实例 `_OCR_ENGINE` + 互斥锁 `_OCR_LOCK`（避免多线程并发初始化或 ONNX 推理争抢 CPU 导致内存飙升；`env_check.py` 仅做 `importlib.util.find_spec` 轻量探测，绝不触发模型加载）。
   - **输入校验与资源保护**：
     - 图片输入复用 `image_processor._open_image()`（强制 EXIF 方向矫正、拒绝多帧动画 GIF/WebP、执行 `MAX_SOURCE_PIXELS` 预算）。
     - PDF 输入复用 `open_pdf()`（加密/损坏 PDF 统一返回可读错误），限制单次最大页数 `MAX_OCR_PAGES = 100`，页面渲染使用有界 DPI 矩阵（默认 `200 DPI`，范围 `100–300`，受像素预算保护）。
     - 每处理一张图片或一页 PDF 前调用 `queue.check_cancelled(task)`，取消时立即中止并清理半成品。
   - **阅读顺序排版**：
     - 将 OCR 检测框按纵坐标聚类为行（纵向重叠或中心距小于半行高视为同行），行内按左到右排序、行间按上到下排序，再按合理行距拼成可读自然段落。
   - **PDF 智能策略（`pdf_mode`）**：
     - `"auto"`（默认）：若某页原生可提取文本去空白后 `>= 15` 字符，`.txt`/`.docx` 直接复用原生文字，双层 PDF 直接保留该页原生内容；否则对该页执行 OCR。
     - `"force"`：强制对所有页面渲染并执行 OCR。
   - **三种输出格式（`output_format`）**：
     - `"txt"`：UTF-8 纯文本文件（多页 PDF 带 `=== 第 N 页 ===` 分隔头）。
     - `"docx"`：通过 `python-docx` 生成可编辑 Word 文档（多页/多图合并带清晰标题与分页符）。
     - `"searchable_pdf"`：
       - PDF 输入：保留原扫描页图像与页面尺寸不变，按每个 OCR 文本框的像素坐标换算回 PDF 点坐标，使用 PyMuPDF 写入透明不可见中文文本层（`render_mode=3`，优先系统 CJK 字体/内置 `china-s`），使成品在浏览器/阅读器中保持原貌且可自由划词复制与 `Ctrl+F` 搜索。
       - 图片输入：先按标准 A4（或等比）嵌入页面，再叠加透明不可见中文文本层。
   - **结果预览元数据**：
     - 无论输出 `txt` / `docx` / `searchable_pdf`，均在 `task.meta` 写入有界预览字段：`ocr_text`（最多 16,000 字符预览）、`ocr_truncated`、`ocr_char_count`、`ocr_line_count`、`ocr_page_count`、`ocr_ocr_pages`（实际识别页数）。

2. **路由与预览支持**：
   - 新增 `services/engine/app/routers/ocr.py` 并注册到 `main.py`：
     - `POST /api/v1/ocr/extract`
       ```json
       {
         "file_ids": ["..."],
         "output_format": "txt | docx | searchable_pdf",
         "pdf_mode": "auto | force",
         "dpi": 200,
         "merge_output": false,
         "output_name": "ocr_result"
       }
       ```
     - 支持按文件逐个提交（默认，独立产出）或勾选 `merge_output=true` 将多张图片合并为单份 `.txt` / `.docx` / `.pdf`。
   - `services/engine/app/services/image_processor.py` 与 `services/engine/app/routers/tasks.py`：
     - `MEDIA_TYPE_MAP` 新增 `".txt": "text/plain; charset=utf-8"`；
     - `tasks.py` `/preview-info` 支持 `.txt` 返回 `{"kind": "text", "ext": ".txt", "name": name}`，以便 `QuickLookModal` 预览并一键复制完整文本。
   - `services/engine/app/core/env_check.py`：
     - `dependencies` 增加 `"ocr": {"available": bool, "engine": "RapidOCR (ONNX)", "version": ...}`。

---

### 3.2 前端界面与工作流集成

1. **图片工作室（`ImageZone.tsx` + `App.tsx`）**
   - 左侧导航新增第 6 项：`img-ocr`（「图片识字 OCR · 截图/照片提取文字」），支持连续拖拽、微信 `.jfif` 与 `Ctrl+V` 粘贴，复用 `useAppStore` 桶持久化。
   - 控制栏极简设计：
     - **输出格式**：`纯文本 (.txt) · 推荐` / `Word 文档 (.docx)` / `双层可搜索 PDF (.pdf)`
     - **多图合并开关**（当 `files.length > 1` 显示）：「合并为单份文档」（开启后显示输出文件名输入框）。

2. **文档工作室（`DocZone.tsx`）**
   - `doc-pdf`（PDF 专区）分段栏新增第 6 项：`pdf-ocr`（「OCR 识别」）。
   - 控制栏极简设计：
     - **输出格式**：`双层可搜索 PDF (推荐)` / `纯文本 (.txt)` / `Word 文档 (.docx)`
     - **识别模式**：`智能识别（跳过已有文字页）` / `强制全部页面重识别`

3. **识别文字即时预览与一键复制（`JobStatusPanel.tsx` + `QuickLookModal.tsx`）**
   - `JobStatusPanel`：当完成任务携带 `task.meta.ocr_text` 时，在任务卡片下方展示紧凑可滚动的文字预览框，附带字数/页数统计与 **「一键复制文字」** 按钮（若文本截断且成品为 `.txt`，复制时自动拉取 `/tasks/{id}/raw` 完整内容）。
   - `QuickLookModal`：新增 `kind === "text"` 纯文本预览视图（等宽/正文字体舒适排版 + 顶部「一键复制全文」按钮）。

4. **工作流工作室与系统联动**
   - `nodeRegistry.ts`：新增第 24 个可执行节点 `ocr_extract`（分类 `doc`，`inputType: "any"`，接受 `image` 或 `pdf` 输入；`getEffectiveOutputType` 在 `outputFormat === "searchable_pdf"` 时返回 `"pdf"`，允许直接串联下游 `pdf_compress` / `pdf_watermark` / `pdf_security` / `file_output`）。
   - 新增第 5 套内置竖向模板 `tpl_scan_ocr_archive`（「扫描件 OCR 转双层 PDF 压缩归档」）。
   - `SpotlightSearch.tsx` 索引「图片识字 OCR」和「扫描版 PDF OCR 识别」；`Settings.tsx` 依赖自检面板展示「离线 OCR 引擎」状态（调整为 2×2 网格，整齐不拥挤）。

---

## 4. 质量保障与验证计划

1. **后端回归测试**（新增 `services/engine/tests/test_ocr.py`）：
   - 自动生成带清晰中英文文字的 PNG/JPG 合成图片与图片型扫描 PDF、原生文字 PDF、加密 PDF、多帧动图 GIF。
   - 验证：图片 OCR 产出 `.txt` / `.docx` / `.pdf`（内容真实识别出样本文字）、多图 `merge_output=True` 合并、扫描 PDF 转双层可搜索 PDF（`pymupdf` `page.get_text()` 真实可检出中文文本）、`pdf_mode="auto"` 跳过原生文字页、加密 PDF 与动图 GIF 明确拒绝、任务取消正常中止、`/api/v1/health` 报告 `ocr.available == True` 且响应仍 `< 100ms`。
2. **前端构建与回归测试**：
   - 补充 `ocr_extract` 工作流节点端口类型推导、校验与执行映射测试。
   - 运行 `pnpm run build`（验证主入口 chunk 体积不膨胀、0 报错）与 `pnpm run test` 全绿。
3. **实机前后端验证**：
   - 启动真实引擎与前端，在「图片识字 OCR」与「PDF 专区 → OCR 识别」实测导入图片与扫描 PDF、识别预览、一键复制与下载成品，并检查明暗双主题视觉效果。
