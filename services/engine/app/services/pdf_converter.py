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

from app.core.pdf_input import DocumentInputError, open_pdf, raster_size, render_pdf_page
from app.core.task_queue import TaskCancelledError, TaskQueue, TaskRecord
from app.services.image_processor import build_watermark_overlay


def _read_pdf(path: Path) -> PdfReader:
    try:
        reader = PdfReader(path)
        if reader.is_encrypted and not reader.decrypt(""):
            raise DocumentInputError("PDF 受密码保护，请解密后重试")
        if not reader.pages:
            raise DocumentInputError("PDF 不包含任何页面")
    except PdfReadError as exc:
        raise DocumentInputError("无法读取 PDF，文件可能已损坏或格式不正确") from exc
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
    total = len(image_paths)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with pymupdf.open() as combined:
        for idx, img_path in enumerate(image_paths):
            queue.check_cancelled(task)
            with io.BytesIO() as encoded:
                with Image.open(img_path) as image, image.convert("RGB") as rgb:
                    rgb.save(encoded, "PDF", resolution=150.0)
                with pymupdf.open(stream=encoded, filetype="pdf") as page:
                    combined.insert_pdf(page)
            queue.update(
                task.task_id,
                progress=15.0 + 65.0 * (idx + 1) / total,
                message=f"正在合并图片 {idx + 1}/{total}...",
            )
        queue.check_cancelled(task)
        combined.save(str(output_path))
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
        reader = _read_pdf(path)
        for page in reader.pages:
            queue.check_cancelled(task)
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
    """Encrypt PDF using AES-256 with optional print/copy permission restrictions."""
    u_pwd = user_password.strip()
    o_pwd = owner_password.strip() or u_pwd
    if not u_pwd and not o_pwd:
        raise DocumentInputError("请至少设置打开密码或权限管理密码")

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

    queue.update(task.task_id, progress=96.0, message="PDF 加密完成")
    return output_path


def decrypt_pdf(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    password: str = "",
) -> Path:
    """Remove password protection from a PDF given the user's known password."""
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=25.0, message="正在验证 PDF 密码...")

    try:
        doc = pymupdf.open(str(input_path))
    except Exception as exc:  # noqa: BLE001
        raise DocumentInputError("无法打开 PDF 文件，文件可能已损坏") from exc

    try:
        if doc.needs_pass:
            ok = doc.authenticate(password)
            if not ok:
                raise DocumentInputError("密码不正确，无法解密该 PDF")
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
