# Document Scan (拍照扫描增强 & 电子件仿真扫描) Design

**Date:** 2026-12-11  
**Project:** OmniToolbox (`D:\万能工具箱`)  
**Status:** Implemented & Verified (Backend 48/48 · Frontend 17/17 · Live E2E Verified)

---

## 1. Intent & Why

Users frequently need to convert images (phone photos, screenshots, WeChat images) and PDF pages into scanned-document artifacts in two opposite directions:

1. **拍照扫描增强 (Photo-to-Scan Cleanup):** Phone-captured document photos and dark/unevenly lit scanned PDFs often suffer from gray backgrounds, cast shadows, yellow lighting, mild tilt, and soft edges. Users want clean white-paper scans with crisp text while optionally preserving colored stamps/seals (red/blue).
2. **电子件仿真扫描 (Digital-to-Scan Simulation):** Born-digital PDFs and screenshots often look overtly electronic when a physical "printed-and-scanned" presentation is required. Users want realistic scanner output with subtle tilt, paper fiber texture, faint ink/toner grain, gentle edge shading, and unified whole-page rasterization.

Both pipelines must run **100% locally and offline**, reusing libraries already installed in the Python engine (`opencv-python-headless 5.1`, `numpy 2.5`, `Pillow 13`, `PyMuPDF 2.2`) with zero new runtime dependencies.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Support **both** `enhance` (拍照扫描增强) and `simulate` (电子件仿真扫描) modes for single/batch images and PDFs.
- Provide a **live before/after preview** (`样张前后对比`) so users can visually tune mode, color style, strength, and tilt/deskew on a sample image or PDF page before launching a batch job.
- Expose natural entry points in:
  - **Image Studio (`img-scan`)**: batch scan images to JPG / PNG or merge directly into a standard A4 scanned PDF.
  - **Document Studio → PDF Zone (`pdf-scan` sub-action)**: process entire PDF pages (150 / 200 / 300 DPI) into cleaned or simulated scanned PDFs.
  - **Workflow Studio (`doc_scan` node)**: chainable with `pdf_compress`, `pdf_watermark`, `pdf_security`, `ocr_extract`, and `file_output`.
  - **Spotlight Search (`Ctrl+K`)**: direct jumps to both scan entry points.
- Uphold all OmniToolbox security, memory, and reliability invariants (local session auth, pixel/page budgets, task cancellation, no secret leakage, Atelier + `.wf-mac` visual parity).

### Non-Goals
- Manual 4-corner interactive perspective-warp cropper (reserved for a future phase if needed).
- Partial PDF processing that mutates only embedded images while keeping vector text layers separate (whole-page rasterization is the default so visual texture is uniform across text, seals, and embedded graphics).
- Automatic OCR inside the scan job itself (users who want a searchable text layer on top of a cleaned scan can chain `doc_scan -> ocr_extract` in Workflow Studio or open the result in PDF OCR).

### Anti-Goals
- **Destroying red/blue seals in color enhance mode:** Grayscale/naive thresholding must not wash out colored official stamps when `color_mode = "color"`.
- **Bloated output PDFs:** Rasterized scanned PDFs must not balloon into tens of megabytes per page from uncompressed PNG embedding.
- **Unresponsive preview or OOM:** Large images or high-page-count PDFs must not hang the FastAPI worker or exceed memory budgets.
- **Stale preview race conditions:** Rapid slider adjustments must not overwrite newer previews with delayed earlier responses.

---

## 3. Constraints

- **Architecture:** Preserve FastAPI + React 19 + TypeScript + Zustand + Tauri 2.0 + lazy-loaded studios; no new third-party Python or npm packages.
- **Visual Systems:** Regular studios & preview modal use the **Atelier** light/dark theme (`var(--glass-surface)`, `var(--hairline)`, `var(--ink-*)`, `btn-espresso`, `btn-ghost-glass`); Workflow Studio node keeps `.wf-mac`.
- **Local Security:** All new endpoints under `/api/v1/scan/*` sit behind the existing loopback + Origin + `X-Omni-Session` / `HttpOnly` cookie middleware. Preview image bytes are fetched via authenticated `POST` (never placing tokens or parameters into unauthenticated URLs).
- **Resource & Input Guards:**
  - Supported inputs: `.png`, `.jpg`, `.jpeg`, `.jfif`, `.webp`, `.bmp`, static `.gif`, and `.pdf`.
  - Reject animated GIFs, password-protected PDFs, and unsupported extensions cleanly (`HTTP 422` before queuing for unsupported extensions; clear Chinese error messages for encrypted PDFs / animated GIFs).
  - Enforce `MAX_SCAN_PAGES = 100` total pages/images per job, reuse `image_processor.check_pixel_budget` / `MAX_SOURCE_PIXELS` and `pdf_input.bounded_preview_matrix`.
  - Sync preview endpoint scales inputs down to `max_edge = 1200 px` prior to OpenCV processing to guarantee sub-second interactive turnaround.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs |
|---|---|---|
| **Approach 1 (Selected)** | Unified offline OpenCV/PyMuPDF dual-mode scan engine + authenticated live before/after preview modal + Image Studio zone, PDF Zone tab, and Workflow Studio node. | Moderate scope, zero new dependencies; prevents blind trial-and-error via instant sample preview while staying fast for batch images and multi-page PDFs. |
| **Approach 2** | Same dual-mode backend and studio tabs, but no pre-run live sample preview (rely on post-run QuickLook + reprocess). | Smallest UI footprint, but tuning shadow-removal strength or scan realism requires repeated full batch runs. |
| **Approach 3** | Approach 1 plus interactive 4-corner manual perspective warp canvas per image. | Best for heavily angled tabletop phone photos, but significantly higher frontend complexity and friction during multi-image / multi-page batch runs. |

**Why Approach 1 was selected:** The user confirmed both cleanup and simulation modes are needed and approved Approach 1 as the best balance of visual control, batch speed, and maintainability.

---

## 5. Architecture & Detailed Design

### 5.1 Backend Scan Service (`services/engine/app/services/scan_service.py`)

Core entry points:
1. `apply_scan_effect(rgb: Image.Image, params: ScanParams, page_index: int = 0) -> Image.Image`
   - Pure, deterministic (for a given `page_index` and `seed`) RGB image transform executed on `uint8` NumPy arrays with OpenCV.
   - **Mode `"enhance"` (拍照扫描增强):**
     - Optional **auto-deskew** (`auto_deskew: bool = True`): estimates dominant text/border angle within `[-12°, +12°]` on a downscaled edge/binary projection; rotates only when `0.4° <= |angle| <= 12°` and confidence passes a threshold, filling borders with clean white `(255, 255, 255)`.
     - **Illumination & shadow normalization**: estimates local background field via large-scale morphological closing / Gaussian blur, normalizes each channel against the local background to whiten gray shadows without flattening foreground ink or colored stamps.
     - **Color styles (`color_mode`)**:
       - `"color"` *(default)*: preserves hue/saturation of colored stamps/highlights while pushing near-neutral paper background to clean white and darkening low-luminance ink according to `strength` (`0.0–1.0`, default `0.65`).
       - `"gray"`: clean high-contrast grayscale scan with stretched white background and crisp mid-dark ink.
       - `"bw"`: clean adaptive binarization blended with soft anti-aliased edge smoothing (avoids harsh salt-and-pepper speckle noise).
     - Optional **text sharpening** (`sharpen: bool = True`): gentle unsharp mask scaled to resolution.
   - **Mode `"simulate"` (电子件仿真扫描):**
     - **Deterministic micro-tilt** (`tilt_deg: float` in `0.0–2.5`, default `0.7`): rotates each page by a small angle derived deterministically from `(seed, page_index)` within `[-tilt_deg, +tilt_deg]` (alternating sign across pages so multi-page PDFs look naturally fed through a scanner rather than identically tilted), filling exposed wedges with subtle scanner-bed off-white/edge shadow.
     - **Paper texture & vignette** (`paper_texture: bool = True`): adds low-frequency warm/neutral paper grain, subtle edge darkening (scanner lid vignette), and faint border shadow scaled by `strength` (`0.0–1.0`, default `0.55`).
     - **Optical & toner/ink feel** (`ink_grain: bool = True`): very mild Gaussian optical softness + fine luminance grain + slight black-level lift (so blacks look like dark toner `#1d1d1f` rather than pure `#000000` digital pixels).
     - **Color styles (`color_mode`)**:
       - `"color"` *(default)*: realistic color flatbed/ADF scanner look (mild desaturation + warm paper cast).
       - `"gray"`: realistic monochrome office scanner look (grayscale with paper grain and toner tones).
       - `"bw"`: high-contrast monochrome fax/office copier scan look.

2. `render_scan_preview(src_path: Path, params: ScanParams, page: int = 1, max_edge: int = 1200) -> bytes`
   - Opens image (via `_open_image` + `_flatten_alpha` with EXIF orientation & animated-GIF guard) or renders 1-indexed PDF page (via `open_pdf` + `bounded_preview_matrix` capped at `max_edge`), scales down if larger than `max_edge`, runs `apply_scan_effect(..., page_index=page - 1)`, and returns JPEG bytes (`quality=86`).
   - Also supports returning the matching un-processed bounded source preview via existing `/files/{id}/raw` or `/files/{id}/preview-page/{page}` on the left pane, keeping preview payloads small.

3. `process_scan_files(queue, task, input_paths, output_path, params, output_format, page_size="a4", dpi=200) -> Path`
   - Upfront atomic validation of extensions, encrypted PDFs, animated GIFs, pixel budgets, and `total_units <= MAX_SCAN_PAGES` (100).
   - Cancellation checks (`queue.check_cancelled(task)`) before every image/page and before final write.
   - **Image outputs (`output_format in {"jpg", "png"}`)**: processes single image and writes real JPEG (`quality=90`, subsampling=0 for color/gray) or optimized PNG matching extension and MIME.
   - **Merged/Single PDF from images (`output_format == "pdf"` with image inputs)**: places each scanned image onto A4 (`a4`, `a4_auto`, or `original` via existing `A4_WIDTH_PT` / `A4_HEIGHT_PT` / `A4_MARGIN_PT` conventions from `pdf_converter.py`), encoding scanned pages as compact JPEG (`quality=86` for color/gray, or optimized grayscale/high-contrast JPEG/PNG) so output PDF size remains reasonable.
   - **PDF inputs (`output_format == "pdf"` with PDF input)**: opens PDF with `open_pdf`, renders every page via `bounded_preview_matrix(page, dpi=dpi, max_edge_px=3600, max_pixels=18_000_000)`, applies `apply_scan_effect(..., page_index=p_idx)`, and writes a new PDF preserving each page's exact physical dimensions (`page.rect.width × page.rect.height`) with compact JPEG image streams (`deflate=True, garbage=3`).
   - Records useful `task.meta` (`scan_mode`, `scan_color_mode`, `scan_page_count`).

### 5.2 Backend API Router (`services/engine/app/routers/scan.py` + `app/main.py`)

Register `scan.router` with prefix `/api/v1/scan`:

- **`POST /api/v1/scan/preview`**
  - Request body (`ScanPreviewReq`):
    - `file_id: str`
    - `page: int = Field(default=1, ge=1)`
    - `mode: Literal["enhance", "simulate"] = "enhance"`
    - `color_mode: Literal["color", "gray", "bw"] = "color"`
    - `strength: float = Field(default=0.65, ge=0.0, le=1.0)`
    - `auto_deskew: bool = True`
    - `sharpen: bool = True`
    - `tilt_deg: float = Field(default=0.7, ge=0.0, le=2.5)`
    - `paper_texture: bool = True`
    - `ink_grain: bool = True`
    - `seed: int = Field(default=42, ge=0, le=999999)`
  - Response: `200 OK`, `Content-Type: image/jpeg`, `Cache-Control: no-store`.
  - Runs in FastAPI's threadpool (`def`, not `async def`) so OpenCV CPU work does not block the ASGI event loop.
  - Errors: `404` missing file, `422` unsupported file / animated GIF / encrypted PDF / page out of range.

- **`POST /api/v1/scan/process`**
  - Request body (`ScanProcessReq`):
    - `file_ids: List[str]`
    - Same scan parameter fields as `ScanPreviewReq` (`mode`, `color_mode`, `strength`, `auto_deskew`, `sharpen`, `tilt_deg`, `paper_texture`, `ink_grain`, `seed`)
    - `output_format: Literal["jpg", "png", "pdf"] = "jpg"`
    - `merge_pdf: bool = True` (applies when `output_format == "pdf"` and multiple image inputs are provided)
    - `page_size: Literal["a4", "a4_auto", "original"] = "a4"` (for image → PDF packaging)
    - `dpi: int = Field(default=200, ge=120, le=300)` (for PDF page rendering)
    - `output_name: str = "scanned_document"` (used when merging multiple images into one PDF)
  - Routing rules:
    - All `file_ids` resolved and extension-validated upfront before submitting any task.
    - If inputs contain any `.pdf`, `output_format` is enforced/coerced to `"pdf"` (or `422` if a caller passes mixed PDF + non-PDF in a merged call; individual PDFs run as separate per-file tasks producing `*_scan.pdf`).
    - If inputs are images and `output_format == "pdf"` and `merge_pdf == True` and `len(file_ids) > 1`: creates 1 merged task outputting `{output_name}.pdf` (validated via `validate_filename`).
    - Otherwise creates 1 task per file via `task_queue.submit_batch(jobs)` outputting `*_scan.{jpg|png|pdf}`.
  - Response: `{"tasks": [...]}` (identical contract to `/api/v1/ocr/extract` and `/api/v1/image/*`).

### 5.3 Frontend API Client & Store

- **`apps/desktop/src/api/client.ts`**:
  - Types: `ScanMode = "enhance" | "simulate"`, `ScanColorMode = "color" | "gray" | "bw"`, `ScanOutputFormat = "jpg" | "png" | "pdf"`, `ScanParams`, `ScanProcessReq`.
  - `fetchScanPreview(req, signal?: AbortSignal): Promise<Blob>` — authenticated `POST /api/v1/scan/preview` returning image `Blob` (caller creates & revokes `ObjectURL`).
  - `processScan(req): Promise<TaskRecord[]>` — authenticated `POST /api/v1/scan/process`.
- **`apps/desktop/src/stores/useAppStore.ts`**:
  - Add `"img-scan"` to `ZoneId`. (Existing `zoneFiles`, `zoneRecentTaskIds`, `zoneParams`, and `zoneSubAction` automatically persist per-zone queues and parameters across studio switches.)

### 5.4 Frontend Studio UI & Live Preview Modal

1. **Image Studio — `img-scan` (`App.tsx`, `ImageZone.tsx`, `SpotlightSearch.tsx`)**:
   - Sidebar item: `07 · DOC SCAN` / `扫描件制作` / brief `去阴影增强 · 仿真扫描` (icon `ScanLine` or `FileScan` from `lucide-react`).
   - Dropzone: accepts `.png,.jpg,.jpeg,.jfif,.webp,.bmp,.gif`, `multiple: true`, `reorderable: true` (matters when merging into PDF), Ctrl+V paste supported via existing `FileDropzone`.
   - Action bar controls:
     - **扫描模式**: `拍照扫描增强（去阴影清底）` / `电子件仿真扫描（纸质质感）`
     - **色彩风格**: `彩色增强（保留红章）` / `灰度扫描` / `黑白高对比` (labels adapt subtly to mode: `彩色扫描仪` / `黑白扫描仪` / `高对比复印` in `simulate` mode)
     - **强度滑块**: `0%–100%` (default `65%` for enhance, `55%` for simulate; switching mode loads sensible default if untouched)
     - Mode-specific toggles:
       - `enhance`: `自动小角度纠偏` (default on) + `字迹锐化` (default on)
       - `simulate`: `倾斜幅度` (`0°–2.5°`, default `0.7°`) + `纸张底纹与边影` (default on) + `墨迹噪点` (default on)
     - **输出格式**: `扫描图片 (.jpg)` / `无损扫描图 (.png)` / `扫描件 PDF (.pdf)`
       - When `pdf` and `files.length > 1`: show `多图合并为单份 PDF` toggle (default on), `页面排版` (`标准 A4` / `A4 自动横竖屏` / `原图尺寸`), and `输出名称`.
     - Buttons: **`样张前后对比`** (`btn-ghost-glass`) + primary CTA **`生成扫描件 (N)`** (`btn-espresso`).

2. **Document Studio → PDF Zone — `pdf-scan` (`DocZone.tsx`, `SpotlightSearch.tsx`)**:
   - Add `{ id: "pdf-scan", label: "扫描件处理" }` to `ZONE_ACTIONS["doc-pdf"]` right beside `OCR 识别`.
   - Dropzone: `.pdf`, `multiple: true`, `maxFiles: 10`, `maxFileSizeMB: 200`.
   - Action bar controls: same **扫描模式**, **色彩风格**, **强度滑块**, mode-specific toggles, plus **输出清晰度** (`150 DPI 轻量` / `200 DPI 推荐` / `300 DPI 印刷级`).
   - Buttons: **`样张前后对比`** + **`生成扫描 PDF (N)`**.

3. **Live Before/After Comparison Modal (`apps/desktop/src/components/preview/ScanPreviewModal.tsx`)**:
   - Rendered via `createPortal` into `document.body` using the Atelier design tokens (`h-[92vh] w-[96vw] max-w-[1440px]`).
   - **Header**: file selector (when multiple files queued) + PDF page switcher (`上一页 / 第 X / Y 页 / 下一页` when previewing a PDF) + view mode toggle (`并排对照` / `拉帘对比` optional or clean side-by-side + zoom `适应 / - / +`) + close button (`Escape` closes and restores focus).
   - **Main Split Stage**:
     - Left pane: original image (`/api/v1/files/{file_id}/raw`) or original PDF page (`/api/v1/files/{file_id}/preview-page/{page}?dpi=160`).
     - Right pane: live processed scan preview fetched from `POST /api/v1/scan/preview` with `AbortController` + debounce (~250ms), showing a subtle non-blocking spinner overlay while updating so the previous preview doesn't flash blank.
   - **Bottom/Top Compact Parameter Bar**: mirrors the active scan controls (mode, color style, strength, deskew/tilt/texture toggles) so users adjust sliders inside the modal and immediately see the right-hand scan update.
   - **Footer actions**: `应用参数` (syncs params back to studio and closes) and `应用并开始处理` (syncs params, closes, and immediately triggers batch processing).
   - **Memory cleanup**: revokes every previous `URL.createObjectURL(blob)` immediately upon replacement and on unmount; aborts any in-flight preview request on param change, page switch, or close.

4. **Workflow Studio — `doc_scan` Node (`nodeRegistry.ts`, `workflowRunner.ts`)**:
   - Kind `"doc_scan"`, category `"doc"`, title `"扫描件处理"`, icon `"scan-line"` (map in `NodeIcon.tsx`).
   - `inputType: "any"`, dynamic `effectiveOutputType`: `"pdf"` when `outputFormat === "pdf"` else `"image"`.
   - Parameters: `mode` (`enhance`/`simulate`), `colorMode` (`color`/`gray`/`bw`), `strength` (`0–100`), `outputFormat` (`pdf`/`jpg`/`png`), `dpi` (`150`/`200`/`300`), `autoDeskew` (toggle), `tiltDeg` (`0–2.5`).
   - Executor in `workflowRunner.ts`: calls `processScan(...)` per upstream file (or merged when configured), strictly reusing the existing run-isolation, per-file delivery, and batch-cancellation machinery.

---

## 6. Verification Plan

1. **Backend Automated Tests (`services/engine/tests/test_scan.py`)**:
   - `enhance` mode on synthetic uneven-shadow document with dark text + red stamp: verifies background brightens significantly, dark text remains high-contrast, and red stamp retains red channel dominance in `color` mode vs neutral grayscale in `gray` mode.
   - `enhance` mode `auto_deskew` on a tilted synthetic document: verifies tilt angle decreases after deskew.
   - `simulate` mode on a digital native-text PDF: verifies output is a valid PDF of matching page count & page dimensions, native selectable text is removed (fully rasterized), and visual pixel variance reflects paper/tilt simulation.
   - Multi-image → merged A4 scanned PDF: verifies page count, A4 page dimensions, and clean file size.
   - `POST /api/v1/scan/preview`: verifies valid JPEG bytes returned, dimensions bounded `<= 1200px`, and `422` on invalid page/file.
   - Guards: encrypted PDF, animated GIF, unsupported extension (`422`), `MAX_SCAN_PAGES` exceeded, pixel budget exceeded, and task cancellation mid-batch.
2. **Frontend Build & Unit Tests**:
   - `pnpm --dir "D:\万能工具箱\apps\desktop" run build` (0 TS errors, lazy chunks intact).
   - `pnpm --dir "D:\万能工具箱\apps\desktop" run test` (all existing 16 tests + new tests covering `doc_scan` workflow node type/runner integration and `useAppStore` `img-scan` / `doc:pdf-scan` persistence).
3. **Live Full-Stack E2E & Visual Inspection**:
   - Run real backend + Vite preview, upload a shadowy synthetic photo and a digital PDF, open `ScanPreviewModal`, verify left/right preview loads with 0 console/network errors, run batch processing, inspect real output images/PDFs visually.

---

## 7. Left to the Builder

- Exact OpenCV kernel sizes, illumination division epsilons, CLAHE / unsharp mask constants, and paper-grain noise synthesis math (verified against realistic visual inspection during E2E).
- Debounce interval (`200–300ms`) and zoom increments in `ScanPreviewModal`.
- Internal helper decomposition within `scan_service.py` and `ScanPreviewModal.tsx`.
- Exact JPEG quality tuning per color mode (`color` vs `gray` vs `bw`) to balance clarity and compact PDF file size.
