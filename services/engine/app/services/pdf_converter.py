"""PDF conversion & toolkit service: PDF<->Word, PDF->PPTX, PDF<->Images, Merge, Split, Compress."""

from __future__ import annotations

import io
import warnings
import zipfile
from contextlib import closing
from pathlib import Path
from typing import List, Tuple

import pymupdf
from docx import Document as DocxDocument
from PIL import Image
from pptx import Presentation
from pptx.util import Emu, Pt
from pypdf import PdfReader, PdfWriter
from pypdf.errors import PdfReadError

from app.core.pdf_input import (
    DocumentInputError,
    bounded_preview_matrix,
    open_pdf,
    raster_size,
    render_pdf_page,
)
from app.core.task_queue import TaskCancelledError, TaskQueue, TaskRecord
from app.services.image_processor import (
    _flatten_alpha,
    _open_image,
    build_watermark_overlay,
)


def _read_pdf(path: Path) -> PdfReader:
    # Pre-verify with PyMuPDF so AES-256 encrypted PDFs report a clean error even without cryptography
    with open_pdf(path):
        pass
    try:
        reader = PdfReader(path)
        if reader.is_encrypted and not reader.decrypt(""):
            raise DocumentInputError("PDF 受密码保护，请解密后重试")
        if not reader.pages:
            raise DocumentInputError("PDF 不包含任何页面")
    except DocumentInputError:
        raise
    except PdfReadError as exc:
        raise DocumentInputError("无法读取 PDF，文件可能已损坏或格式不正确") from exc
    except Exception as exc:  # noqa: BLE001
        raise DocumentInputError("PDF 受密码保护或加密算法不兼容，请先解密后重试") from exc
    return reader


# ---------------------------------------------------------------------------
# PDF -> Word (.docx)
# ---------------------------------------------------------------------------


def convert_pdf_to_docx(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
) -> Path:
    """Convert PDF to editable Word (.docx) using pdf2docx with PyMuPDF fallback."""
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=15.0, message="正在解析 PDF 排版结构...")
    output_path.parent.mkdir(parents=True, exist_ok=True)

    with open_pdf(input_path):
        pass
    try:
        # pdf2docx internally imports legacy `fitz`; scope warning suppression tightly to that import.
        with warnings.catch_warnings():
            warnings.filterwarnings("ignore", category=FutureWarning, module=r"^fitz(\.|$)")
            from pdf2docx import Converter

        cv = Converter(str(input_path))
        try:
            queue.update(task.task_id, progress=45.0, message="正在重建 Word 段落、表格与图片...")
            cv.convert(str(output_path), start=0, end=None)
        finally:
            cv.close()
        queue.check_cancelled(task)
        if output_path.exists() and output_path.stat().st_size > 0:
            queue.update(task.task_id, progress=92.0, message="Word 文档已生成")
            return output_path
    except TaskCancelledError:
        raise
    except Exception as primary_err:  # noqa: BLE001
        queue.update(
            task.task_id,
            progress=55.0,
            message=f"深度排版转换异常，切换为兼容提取模式 ({primary_err})...",
        )

    # Fallback: PyMuPDF text extraction -> python-docx
    doc = DocxDocument()
    with open_pdf(input_path) as pdf:
        total = max(len(pdf), 1)
        for idx, page in enumerate(pdf):
            queue.check_cancelled(task)
            text = page.get_text("text").strip()
            for para in text.splitlines():
                if para.strip():
                    doc.add_paragraph(para.strip())
            if idx < total - 1:
                doc.add_page_break()
            queue.update(task.task_id, progress=55.0 + 35.0 * (idx + 1) / total)
    doc.save(str(output_path))
    return output_path


# ---------------------------------------------------------------------------
# PDF -> PPTX (Visual high-fidelity mode & Editable text+image mode)
# ---------------------------------------------------------------------------


def convert_pdf_to_pptx(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    mode: str = "visual",  # "visual" | "editable"
    dpi: int = 200,
) -> Path:
    """Convert PDF to PowerPoint (.pptx)."""
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=10.0, message="正在读取 PDF 页面尺寸...")

    prs = Presentation()
    blank_layout = prs.slide_layouts[6]

    with open_pdf(input_path) as pdf:
        total = len(pdf)

        first_rect = pdf[0].rect
        # Clamp extreme source dimensions proportionally so slides stay within PowerPoint limits
        max_slide_pt = 1440.0
        base_scale = (
            min(1.0, max_slide_pt / max(first_rect.width, first_rect.height))
            if max(first_rect.width, first_rect.height) > 0
            else 1.0
        )
        # 1 PDF point = 12700 EMU
        prs.slide_width = Emu(max(12700, int(round(first_rect.width * base_scale * 12700))))
        prs.slide_height = Emu(max(12700, int(round(first_rect.height * base_scale * 12700))))

        for idx, page in enumerate(pdf):
            queue.check_cancelled(task)
            slide = prs.slides.add_slide(blank_layout)

            if mode == "editable":
                # Reconstruct text blocks and embedded images scaled & centered cleanly onto the slide
                page_w_emu = max(1.0, page.rect.width * 12700.0)
                page_h_emu = max(1.0, page.rect.height * 12700.0)
                fit_scale = min(prs.slide_width / page_w_emu, prs.slide_height / page_h_emu)
                off_x = (prs.slide_width - page_w_emu * fit_scale) / 2.0
                off_y = (prs.slide_height - page_h_emu * fit_scale) / 2.0

                page_dict = page.get_text("dict")
                for block in page_dict.get("blocks", []):
                    bbox = block.get("bbox", (0, 0, 0, 0))
                    left = Emu(int(round(off_x + bbox[0] * 12700.0 * fit_scale)))
                    top = Emu(int(round(off_y + bbox[1] * 12700.0 * fit_scale)))
                    width = max(Emu(int(round((bbox[2] - bbox[0]) * 12700.0 * fit_scale))), Emu(12700))
                    height = max(Emu(int(round((bbox[3] - bbox[1]) * 12700.0 * fit_scale))), Emu(12700))

                    if block.get("type") == 0:  # text block
                        tx_box = slide.shapes.add_textbox(left, top, width, height)
                        tf = tx_box.text_frame
                        tf.word_wrap = True
                        first_line = True
                        for line in block.get("lines", []):
                            p = tf.paragraphs[0] if first_line else tf.add_paragraph()
                            first_line = False
                            spans = line.get("spans", [])
                            p.text = "".join(s.get("text", "") for s in spans)
                            if spans:
                                size = max(6.0, min(72.0, float(spans[0].get("size", 12.0)) * fit_scale))
                                p.font.size = Pt(size)
                    elif block.get("type") == 1 and block.get("image"):  # image block
                        img_stream = io.BytesIO(block["image"])
                        try:
                            slide.shapes.add_picture(img_stream, left, top, width, height)
                        except Exception:  # noqa: BLE001
                            pass
            else:
                # High-fidelity visual rendering mode
                zoom = dpi / 72.0
                pix = render_pdf_page(page, pymupdf.Matrix(zoom, zoom))
                img_stream = io.BytesIO(pix.tobytes("png"))
                scale = min(prs.slide_width / pix.width, prs.slide_height / pix.height)
                width, height = round(pix.width * scale), round(pix.height * scale)
                slide.shapes.add_picture(
                    img_stream,
                    (prs.slide_width - width) // 2,
                    (prs.slide_height - height) // 2,
                    width=width,
                    height=height,
                )

            pct = 15.0 + 75.0 * (idx + 1) / total
            queue.update(
                task.task_id,
                progress=pct,
                message=f"正在转换幻灯片 {idx + 1}/{total}...",
            )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    prs.save(str(output_path))
    return output_path


# ---------------------------------------------------------------------------
# PDF <-> Images
# ---------------------------------------------------------------------------


def convert_pdf_to_images(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    image_format: str = "png",  # png | jpg
    dpi: int = 180,
    long_image: bool = False,
) -> Path:
    """Render PDF pages to PNG/JPG zip archive or a single stitched long image."""
    queue.check_cancelled(task)
    fmt = "jpeg" if image_format.lower() in {"jpg", "jpeg"} else "png"
    ext = "jpg" if fmt == "jpeg" else "png"
    matrix = pymupdf.Matrix(dpi / 72.0, dpi / 72.0)

    output_path.parent.mkdir(parents=True, exist_ok=True)

    with open_pdf(input_path) as pdf:
        total = len(pdf)

        if long_image:
            max_w = total_h = 0
            for page in pdf:
                queue.check_cancelled(task)
                width, height = raster_size(page, matrix)
                max_w = max(max_w, width)
                total_h += height
                if max_w * total_h > 40_000_000 or (fmt == "jpeg" and max(max_w, total_h) > 65_500):
                    raise DocumentInputError("长图尺寸过大，请降低分辨率，或关闭长图并按页导出")

            with closing(Image.new("RGB", (max_w, total_h), "white")) as canvas:
                y_offset = 0
                for idx, page in enumerate(pdf):
                    queue.check_cancelled(task)
                    pix = render_pdf_page(page, matrix)
                    with closing(Image.frombytes("RGB", (pix.width, pix.height), pix.samples)) as image:
                        canvas.paste(image, ((max_w - image.width) // 2, y_offset))
                        y_offset += image.height
                    del pix
                    queue.update(
                        task.task_id, progress=10.0 + 78.0 * (idx + 1) / total,
                        message=f"正在拼接第 {idx + 1}/{total} 页...",
                    )
                queue.check_cancelled(task)
                queue.update(task.task_id, progress=92.0, message="正在保存长图...")
                canvas.save(str(output_path), format="JPEG" if fmt == "jpeg" else "PNG", quality=92)
            return output_path

        with zipfile.ZipFile(output_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for idx, page in enumerate(pdf):
                queue.check_cancelled(task)
                pix = render_pdf_page(page, matrix)
                if fmt == "jpeg":
                    img = Image.open(io.BytesIO(pix.tobytes("png"))).convert("RGB")
                    buf = io.BytesIO()
                    img.save(buf, format="JPEG", quality=92)
                    data = buf.getvalue()
                else:
                    data = pix.tobytes("png")
                zf.writestr(f"page_{idx + 1:03d}.{ext}", data)
                queue.update(
                    task.task_id,
                    progress=10.0 + 85.0 * (idx + 1) / total,
                    message=f"正在导出图片 {idx + 1}/{total}...",
                )
    return output_path


A4_WIDTH_PT = 595.28
A4_HEIGHT_PT = 841.89
A4_MARGIN_PT = 24.0
MAX_PDF_PAGE_PT = 14400.0


def _encode_image_for_pdf(rgb: Image.Image, src_suffix: str) -> bytes:
    """Encode RGB image cleanly for PDF embedding (preserve exact colors for small/lossless inputs)."""
    buf = io.BytesIO()
    is_large_jpeg = (
        src_suffix.lower() in {".jpg", ".jpeg", ".jfif"}
        and (rgb.width * rgb.height) > 1_000_000
    )
    if is_large_jpeg:
        rgb.save(buf, format="JPEG", quality=94, subsampling=0, optimize=True)
    else:
        rgb.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def convert_images_to_pdf(
    queue: TaskQueue,
    task: TaskRecord,
    image_paths: List[Path],
    output_path: Path,
    page_size: str = "a4",  # a4 | a4_auto | fit_width | original
) -> Path:
    """Combine multiple images (PNG/JPG/JFIF/WebP/BMP) into a single well-proportioned PDF."""
    if not image_paths:
        raise ValueError("请至少选择 1 张图片")
    if page_size not in {"a4", "a4_auto", "fit_width", "original"}:
        raise ValueError(f"不支持的页面排版模式: {page_size}")

    queue.check_cancelled(task)
    total = len(image_paths)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with pymupdf.open() as combined:
        for idx, img_path in enumerate(image_paths):
            queue.check_cancelled(task)
            im = _open_image(img_path)
            try:
                rgb = _flatten_alpha(im)
                img_w, img_h = rgb.size
                img_bytes = _encode_image_for_pdf(rgb, img_path.suffix)
            finally:
                im.close()

            if page_size == "a4":
                page_w, page_h = A4_WIDTH_PT, A4_HEIGHT_PT
                target_rect = pymupdf.Rect(
                    A4_MARGIN_PT,
                    A4_MARGIN_PT,
                    page_w - A4_MARGIN_PT,
                    page_h - A4_MARGIN_PT,
                )
            elif page_size == "a4_auto":
                if img_w > img_h:
                    page_w, page_h = A4_HEIGHT_PT, A4_WIDTH_PT
                else:
                    page_w, page_h = A4_WIDTH_PT, A4_HEIGHT_PT
                target_rect = pymupdf.Rect(
                    A4_MARGIN_PT,
                    A4_MARGIN_PT,
                    page_w - A4_MARGIN_PT,
                    page_h - A4_MARGIN_PT,
                )
            elif page_size == "fit_width":
                page_w = A4_WIDTH_PT
                raw_h = page_w * (img_h / max(1, img_w))
                page_h = max(72.0, min(MAX_PDF_PAGE_PT, raw_h))
                target_rect = pymupdf.Rect(0, 0, page_w, page_h)
            else:
                # original: preserve exact 150 DPI proportional dimensions (bounded by PDF spec max)
                page_w = max(1.0, img_w * 72.0 / 150.0)
                page_h = max(1.0, img_h * 72.0 / 150.0)
                if max(page_w, page_h) > MAX_PDF_PAGE_PT:
                    shrink = MAX_PDF_PAGE_PT / max(page_w, page_h)
                    page_w *= shrink
                    page_h *= shrink
                target_rect = pymupdf.Rect(0, 0, page_w, page_h)

            page = combined.new_page(width=page_w, height=page_h)
            page.insert_image(target_rect, stream=img_bytes, keep_proportion=True)
            queue.update(
                task.task_id,
                progress=15.0 + 65.0 * (idx + 1) / total,
                message=f"正在合并图片 {idx + 1}/{total}...",
            )
        queue.check_cancelled(task)
        combined.save(str(output_path), garbage=3, deflate=True)
    return output_path


# ---------------------------------------------------------------------------
# PDF Utilities: Merge, Split/Organize, Compress
# ---------------------------------------------------------------------------


def merge_pdfs(
    queue: TaskQueue,
    task: TaskRecord,
    input_paths: List[Path],
    output_path: Path,
    normalize_a4: bool = False,
) -> Path:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    total = len(input_paths)

    if normalize_a4:
        with pymupdf.open() as combined:
            for idx, path in enumerate(input_paths):
                queue.check_cancelled(task)
                with open_pdf(path) as src_doc:
                    for p_idx in range(len(src_doc)):
                        queue.check_cancelled(task)
                        src_rect = src_doc[p_idx].rect
                        is_landscape = src_rect.width > src_rect.height
                        page_w, page_h = (
                            (A4_HEIGHT_PT, A4_WIDTH_PT)
                            if is_landscape
                            else (A4_WIDTH_PT, A4_HEIGHT_PT)
                        )
                        out_page = combined.new_page(width=page_w, height=page_h)
                        out_page.show_pdf_page(
                            out_page.rect,
                            src_doc,
                            p_idx,
                            keep_proportion=True,
                        )
                queue.update(
                    task.task_id,
                    progress=10.0 + 80.0 * (idx + 1) / total,
                    message=f"正在统一排版并合并第 {idx + 1}/{total} 个文件...",
                )
            combined.save(str(output_path), garbage=3, deflate=True)
        return output_path

    writer = PdfWriter()
    for idx, path in enumerate(input_paths):
        queue.check_cancelled(task)
        reader = _read_pdf(path)
        for page in reader.pages:
            queue.check_cancelled(task)
            writer.add_page(page)
        queue.update(
            task.task_id,
            progress=10.0 + 80.0 * (idx + 1) / total,
            message=f"正在合并第 {idx + 1}/{total} 个文件...",
        )
    with open(output_path, "wb") as f:
        writer.write(f)
    return output_path


def _parse_page_ranges(ranges_str: str, total_pages: int) -> List[int]:
    """Parse 1-based range string like '1-3, 5, 7-9' into 0-based page indices."""
    indices: List[int] = []
    for part in ranges_str.replace("，", ",").split(","):
        part = part.strip()
        if not part:
            continue
        if "-" in part:
            start_s, end_s = part.split("-", 1)
            start = max(1, int(start_s.strip()))
            end = min(total_pages, int(end_s.strip()))
            if start <= end:
                indices.extend(range(start - 1, end))
        else:
            p = int(part)
            if 1 <= p <= total_pages:
                indices.append(p - 1)
    return indices


def split_or_organize_pdf(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    mode: str = "every_page",  # every_page | ranges | delete | rotate
    ranges: str = "",
    rotate_angle: int = 90,
) -> Tuple[Path, str]:
    """Split PDF or delete/rotate specific pages. Returns (actual_path, suffix)."""
    reader = _read_pdf(input_path)
    total = len(reader.pages)

    output_path.parent.mkdir(parents=True, exist_ok=True)

    if mode == "every_page":
        zip_path = output_path.with_suffix(".zip")
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for idx, page in enumerate(reader.pages):
                queue.check_cancelled(task)
                w = PdfWriter()
                w.add_page(page)
                buf = io.BytesIO()
                w.write(buf)
                zf.writestr(f"page_{idx + 1:03d}.pdf", buf.getvalue())
                queue.update(
                    task.task_id,
                    progress=10.0 + 85.0 * (idx + 1) / total,
                    message=f"正在拆分第 {idx + 1}/{total} 页...",
                )
        return zip_path, ".zip"

    target_indices = _parse_page_ranges(ranges, total) if ranges.strip() else list(range(total))
    writer = PdfWriter()

    if mode == "ranges":
        if not target_indices:
            raise ValueError("未匹配到有效页码范围，请检查输入（如 1-3, 5）")
        for idx in target_indices:
            writer.add_page(reader.pages[idx])
    elif mode == "delete":
        delete_set = set(target_indices)
        kept = [i for i in range(total) if i not in delete_set]
        if not kept:
            raise ValueError("不能删除所有页面")
        for idx in kept:
            writer.add_page(reader.pages[idx])
    elif mode == "rotate":
        rotate_set = set(target_indices)
        for idx in range(total):
            page = reader.pages[idx]
            if idx in rotate_set:
                page.rotate(rotate_angle)
            writer.add_page(page)
    else:
        raise ValueError(f"不支持的 PDF 操作模式: {mode}")

    pdf_path = output_path.with_suffix(".pdf")
    queue.update(task.task_id, progress=85.0, message="正在写入输出 PDF...")
    with open(pdf_path, "wb") as f:
        writer.write(f)
    return pdf_path, ".pdf"


def compress_pdf(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    level: str = "medium",  # low | medium | high
) -> Path:
    """Compress PDF by downsampling embedded images and garbage-collecting objects."""
    dpi_map = {"low": 150, "medium": 110, "high": 75}
    quality_map = {"low": 82, "medium": 65, "high": 45}
    target_dpi = dpi_map.get(level, 110)
    jpeg_quality = quality_map.get(level, 65)

    queue.check_cancelled(task)
    queue.update(task.task_id, progress=15.0, message="正在分析 PDF 内嵌图片...")

    with open_pdf(input_path) as doc:
        total = max(len(doc), 1)
        processed_xrefs: set[int] = set()

        for p_idx, page in enumerate(doc):
            queue.check_cancelled(task)
            for img_info in page.get_images(full=True):
                xref = img_info[0]
                if xref in processed_xrefs:
                    continue
                processed_xrefs.add(xref)
                try:
                    base = doc.extract_image(xref)
                    img_bytes = base.get("image")
                    if not img_bytes:
                        continue
                    with Image.open(io.BytesIO(img_bytes)) as im:
                        rgb = im.convert("RGB")
                        max_dim = int(target_dpi * 11)
                        if max(rgb.size) > max_dim:
                            rgb.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
                        buf = io.BytesIO()
                        rgb.save(buf, format="JPEG", quality=jpeg_quality, optimize=True)
                        new_bytes = buf.getvalue()
                        if len(new_bytes) < len(img_bytes):
                            page.replace_image(xref, stream=new_bytes)
                except Exception:  # noqa: BLE001
                    continue

            queue.update(
                task.task_id,
                progress=15.0 + 70.0 * (p_idx + 1) / total,
                message=f"正在压缩第 {p_idx + 1}/{total} 页...",
            )

        queue.update(task.task_id, progress=90.0, message="正在优化文档结构...")
        output_path.parent.mkdir(parents=True, exist_ok=True)
        doc.save(str(output_path), garbage=4, deflate=True, clean=True)

    return output_path


# ---------------------------------------------------------------------------
# PDF Watermark (Chinese Text & Logo Image via Crisp Transparent PNG Overlay)
# ---------------------------------------------------------------------------


def watermark_pdf(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    mode: str = "text",
    text: str = "机密文档 · 仅供内部使用",
    watermark_image_path: Path | None = None,
    position: str = "tile",
    opacity: float = 0.22,
    font_size: int = 28,
    angle: float = -35.0,
    color: str = "#1D1D1F",
    scale_ratio: float = 0.2,
    pages_scope: str = "all",  # all | first
) -> Path:
    """Stamp a Chinese-safe text or image watermark onto PDF pages while preserving selectable text."""
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=12.0, message="正在读取 PDF 页面尺寸...")

    with open_pdf(input_path) as doc:
        total = max(len(doc), 1)
        overlay_cache: dict[tuple[int, int], bytes] = {}
        dpi_scale = 2.0  # 144 DPI crisp overlay

        for idx, page in enumerate(doc):
            queue.check_cancelled(task)
            if pages_scope == "first" and idx > 0:
                continue
            rect = page.rect
            px_w = max(120, min(3200, int(round(rect.width * dpi_scale))))
            px_h = max(120, min(3200, int(round(rect.height * dpi_scale))))
            cache_key = (px_w, px_h)
            if cache_key not in overlay_cache:
                overlay = build_watermark_overlay(
                    (px_w, px_h),
                    mode=mode,
                    text=text,
                    watermark_image_path=watermark_image_path,
                    position=position,
                    opacity=opacity,
                    font_size=int(round(font_size * dpi_scale)),
                    angle=angle,
                    color=color,
                    scale_ratio=scale_ratio,
                )
                buf = io.BytesIO()
                overlay.save(buf, format="PNG", optimize=True)
                overlay_cache[cache_key] = buf.getvalue()

            page.insert_image(rect, stream=overlay_cache[cache_key], overlay=True)
            queue.update(
                task.task_id,
                progress=15.0 + 75.0 * (idx + 1) / total,
                message=f"正在为第 {idx + 1}/{total} 页添加水印...",
            )

        output_path.parent.mkdir(parents=True, exist_ok=True)
        doc.save(str(output_path), garbage=3, deflate=True)

    queue.update(task.task_id, progress=96.0, message="PDF 水印添加完成")
    return output_path


def render_pdf_watermark_preview(
    input_path: Path,
    *,
    page_num: int = 1,
    mode: str = "text",
    text: str = "机密文档 · 仅供内部使用",
    watermark_image_path: Path | None = None,
    position: str = "tile",
    opacity: float = 0.22,
    font_size: int = 28,
    angle: float = -35.0,
    color: str = "#1D1D1F",
    scale_ratio: float = 0.2,
) -> bytes:
    """Render a real single-page PDF watermark preview using the exact production overlay engine."""
    with open_pdf(input_path) as doc:
        total = len(doc)
        if total == 0:
            raise DocumentInputError("PDF 不包含任何页面")
        idx = min(max(0, page_num - 1), total - 1)
        page = doc[idx]
        rect = page.rect
        matrix = bounded_preview_matrix(page, dpi=144)
        pix = render_pdf_page(page, matrix)
        base = Image.open(io.BytesIO(pix.tobytes("png"))).convert("RGBA")
        scale_factor = base.width / max(1.0, float(rect.width))
        overlay = build_watermark_overlay(
            base.size,
            mode=mode,
            text=text,
            watermark_image_path=watermark_image_path,
            position=position,
            opacity=opacity,
            font_size=max(8, int(round(font_size * scale_factor))),
            angle=angle,
            color=color,
            scale_ratio=scale_ratio,
        )
        composited = Image.alpha_composite(base, overlay).convert("RGB")
        buf = io.BytesIO()
        composited.save(buf, format="PNG", optimize=True)
        return buf.getvalue()


# ---------------------------------------------------------------------------
# PDF Encrypt (AES-256 + Permissions) & Decrypt (Known Password Only)
# ---------------------------------------------------------------------------


def encrypt_pdf(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    user_password: str = "",
    owner_password: str = "",
    allow_print: bool = True,
    allow_copy: bool = True,
) -> Path:
    """Encrypt PDF using AES-256 with verbatim user/owner passwords and distinct permission semantics."""
    has_user = bool(user_password and user_password.strip())
    has_owner = bool(owner_password and owner_password.strip())
    if not has_user and not has_owner:
        raise DocumentInputError("请至少设置打开密码或权限管理密码")

    # Separate blank check from exact password bytes (preserve leading/trailing spaces verbatim)
    u_pwd = user_password if has_user else ""
    o_pwd = owner_password if has_owner else u_pwd

    queue.check_cancelled(task)
    queue.update(task.task_id, progress=25.0, message="正在验证并准备 AES-256 加密...")

    perms = int(pymupdf.PDF_PERM_ACCESSIBILITY)
    if allow_print:
        perms |= int(pymupdf.PDF_PERM_PRINT)
    if allow_copy:
        perms |= int(pymupdf.PDF_PERM_COPY)

    with open_pdf(input_path) as doc:
        queue.check_cancelled(task)
        queue.update(task.task_id, progress=70.0, message="正在写入 AES-256 加密文档...")
        output_path.parent.mkdir(parents=True, exist_ok=True)
        doc.save(
            str(output_path),
            encryption=pymupdf.PDF_ENCRYPT_AES_256,
            user_pw=u_pwd,
            owner_pw=o_pwd,
            permissions=perms,
            garbage=3,
            deflate=True,
        )

    task.meta["encrypted"] = has_user
    task.meta["needs_password"] = has_user
    task.meta["permissions_locked"] = (not has_user) and has_owner
    queue.update(task.task_id, progress=96.0, message="PDF 加密完成")
    return output_path


def decrypt_pdf(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    password: str = "",
) -> Path:
    """Remove password/permission protection from a PDF only after owner-level authentication."""
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=25.0, message="正在验证 PDF 密码...")

    try:
        doc = pymupdf.open(str(input_path), filetype="pdf")
    except Exception as exc:  # noqa: BLE001
        raise DocumentInputError("无法打开 PDF 文件，文件可能已损坏") from exc

    try:
        needs_open_pw = bool(doc.needs_pass)
        # Do NOT rely on needs_pass alone: owner-only permission-locked PDFs have needs_pass == 0
        # while metadata["encryption"] is populated.
        has_encryption = (
            needs_open_pw
            or bool(doc.is_encrypted)
            or bool((doc.metadata or {}).get("encryption"))
        )

        if has_encryption:
            if password == "":
                if needs_open_pw:
                    raise DocumentInputError("该 PDF 受打开密码保护，请输入密码")
                raise DocumentInputError("该 PDF 受权限密码保护，请输入权限密码以移除限制")

            auth = doc.authenticate(password)
            if auth == 0:
                if needs_open_pw:
                    raise DocumentInputError("密码不正确，无法解密该 PDF")
                raise DocumentInputError("权限密码不正确，无法移除该 PDF 的权限保护")
            if not (auth & 4):
                # auth == 2 means user-level read access only (not authorized to strip owner restrictions)
                raise DocumentInputError("该 PDF 设有独立的权限管理密码，请输入权限密码以移除保护")

        if len(doc) == 0:
            raise DocumentInputError("PDF 不包含任何页面")

        queue.check_cancelled(task)
        queue.update(task.task_id, progress=75.0, message="正在导出无密码 PDF...")
        output_path.parent.mkdir(parents=True, exist_ok=True)
        doc.save(
            str(output_path),
            encryption=pymupdf.PDF_ENCRYPT_NONE,
            garbage=3,
            deflate=True,
        )
    finally:
        doc.close()

    queue.update(task.task_id, progress=96.0, message="PDF 解密完成")
    return output_path
