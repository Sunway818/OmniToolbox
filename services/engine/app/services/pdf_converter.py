"""PDF conversion & toolkit service: PDF<->Word, PDF->PPTX, PDF<->Images, Merge, Split, Compress."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path
from typing import List, Optional, Tuple

import fitz  # PyMuPDF
from docx import Document as DocxDocument
from PIL import Image
from pptx import Presentation
from pptx.util import Emu, Pt
from pypdf import PdfReader, PdfWriter

from app.core.task_queue import TaskQueue, TaskRecord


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

    try:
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
    except Exception as primary_err:  # noqa: BLE001
        queue.update(
            task.task_id,
            progress=55.0,
            message=f"深度排版转换异常，切换为兼容提取模式 ({primary_err})...",
        )

    # Fallback: PyMuPDF text extraction -> python-docx
    doc = DocxDocument()
    with fitz.open(input_path) as pdf:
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

    with fitz.open(input_path) as pdf:
        total = len(pdf)
        if total == 0:
            raise ValueError("PDF 文件不包含任何页面")

        first_rect = pdf[0].rect
        # 1 PDF point = 12700 EMU
        prs.slide_width = Emu(int(first_rect.width * 12700))
        prs.slide_height = Emu(int(first_rect.height * 12700))

        for idx, page in enumerate(pdf):
            queue.check_cancelled(task)
            slide = prs.slides.add_slide(blank_layout)

            if mode == "editable":
                # Reconstruct text blocks and embedded images as editable shapes
                page_dict = page.get_text("dict")
                for block in page_dict.get("blocks", []):
                    bbox = block.get("bbox", (0, 0, 0, 0))
                    left = Emu(int(bbox[0] * 12700))
                    top = Emu(int(bbox[1] * 12700))
                    width = max(Emu(int((bbox[2] - bbox[0]) * 12700)), Emu(12700))
                    height = max(Emu(int((bbox[3] - bbox[1]) * 12700)), Emu(12700))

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
                                size = max(6.0, min(72.0, float(spans[0].get("size", 12.0))))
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
                pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
                img_stream = io.BytesIO(pix.tobytes("png"))
                slide.shapes.add_picture(
                    img_stream,
                    Emu(0),
                    Emu(0),
                    width=prs.slide_width,
                    height=prs.slide_height,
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
    zoom = dpi / 72.0

    output_path.parent.mkdir(parents=True, exist_ok=True)

    with fitz.open(input_path) as pdf:
        total = len(pdf)
        if total == 0:
            raise ValueError("PDF 文件不包含任何页面")

        if long_image:
            images: List[Image.Image] = []
            for idx, page in enumerate(pdf):
                queue.check_cancelled(task)
                pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
                img = Image.open(io.BytesIO(pix.tobytes("png"))).convert("RGB")
                images.append(img)
                queue.update(
                    task.task_id,
                    progress=10.0 + 70.0 * (idx + 1) / total,
                    message=f"正在渲染第 {idx + 1}/{total} 页...",
                )

            queue.update(task.task_id, progress=85.0, message="正在拼接为长图...")
            max_w = max(im.width for im in images)
            total_h = sum(im.height for im in images)
            canvas = Image.new("RGB", (max_w, total_h), (255, 255, 255))
            y_offset = 0
            for im in images:
                canvas.paste(im, ((max_w - im.width) // 2, y_offset))
                y_offset += im.height
            canvas.save(str(output_path), format="JPEG" if fmt == "jpeg" else "PNG", quality=92)
            return output_path

        with zipfile.ZipFile(output_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for idx, page in enumerate(pdf):
                queue.check_cancelled(task)
                pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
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


def convert_images_to_pdf(
    queue: TaskQueue,
    task: TaskRecord,
    image_paths: List[Path],
    output_path: Path,
) -> Path:
    """Combine multiple images (PNG/JPG/WebP/BMP) into a single PDF."""
    if not image_paths:
        raise ValueError("请至少选择 1 张图片")

    queue.check_cancelled(task)
    pil_images: List[Image.Image] = []
    total = len(image_paths)

    for idx, img_path in enumerate(image_paths):
        queue.check_cancelled(task)
        with Image.open(img_path) as im:
            rgb = im.convert("RGB")
            pil_images.append(rgb.copy())
        queue.update(
            task.task_id,
            progress=15.0 + 65.0 * (idx + 1) / total,
            message=f"正在读取图片 {idx + 1}/{total}...",
        )

    queue.update(task.task_id, progress=85.0, message="正在合并生成 PDF...")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    first, rest = pil_images[0], pil_images[1:]
    first.save(str(output_path), "PDF", resolution=150.0, save_all=True, append_images=rest)
    return output_path


# ---------------------------------------------------------------------------
# PDF Utilities: Merge, Split/Organize, Compress
# ---------------------------------------------------------------------------


def merge_pdfs(
    queue: TaskQueue,
    task: TaskRecord,
    input_paths: List[Path],
    output_path: Path,
) -> Path:
    writer = PdfWriter()
    total = len(input_paths)
    for idx, path in enumerate(input_paths):
        queue.check_cancelled(task)
        reader = PdfReader(str(path))
        for page in reader.pages:
            writer.add_page(page)
        queue.update(
            task.task_id,
            progress=10.0 + 80.0 * (idx + 1) / total,
            message=f"正在合并第 {idx + 1}/{total} 个文件...",
        )
    output_path.parent.mkdir(parents=True, exist_ok=True)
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
    reader = PdfReader(str(input_path))
    total = len(reader.pages)
    if total == 0:
        raise ValueError("PDF 文件不包含任何页面")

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

    with fitz.open(input_path) as doc:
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
