"""Offline OCR service powered by RapidOCR ONNX (PP-OCRv4 CJK/EN).

Supports single/batch images and scanned PDFs, exporting:
- Plain UTF-8 text (.txt) with reading-order grouping
- Editable Word document (.docx)
- Dual-layer searchable PDF (.pdf) with pixel-aligned invisible CJK text layer
"""

from __future__ import annotations

import io
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, List, Literal, Sequence

import numpy as np
import pymupdf
from docx import Document as DocxDocument
from PIL import Image

from app.core.pdf_input import DocumentInputError, bounded_preview_matrix, open_pdf, render_pdf_page
from app.core.task_queue import TaskQueue, TaskRecord
from app.services.image_processor import _flatten_alpha, _open_image
from app.services.pdf_converter import A4_HEIGHT_PT, A4_MARGIN_PT, A4_WIDTH_PT, _encode_image_for_pdf

OCR_SUPPORTED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".jfif", ".webp", ".bmp", ".gif"}
OCR_SUPPORTED_EXTS = OCR_SUPPORTED_IMAGE_EXTS | {".pdf"}

MAX_OCR_PAGES = 100
OCR_PREVIEW_MAX_CHARS = 16_000
NATIVE_TEXT_SKIP_THRESHOLD = 15

_ENGINE_INIT_LOCK = threading.Lock()
_INFER_LOCK = threading.Lock()
_OCR_ENGINE: Any = None


@dataclass
class OcrBoxItem:
    x_min: float
    y_min: float
    x_max: float
    y_max: float
    text: str
    score: float

    @property
    def height(self) -> float:
        return max(1.0, self.y_max - self.y_min)

    @property
    def y_center(self) -> float:
        return (self.y_min + self.y_max) / 2.0


def _get_ocr_engine():
    """Lazy-initialize the RapidOCR ONNX singleton on first OCR request (never at app startup)."""
    global _OCR_ENGINE
    if _OCR_ENGINE is not None:
        return _OCR_ENGINE
    with _ENGINE_INIT_LOCK:
        if _OCR_ENGINE is None:
            try:
                from rapidocr_onnxruntime import RapidOCR
            except ImportError as exc:
                raise DocumentInputError(
                    "离线 OCR 引擎（rapidocr-onnxruntime）尚未安装，请先在引擎环境中安装后再试"
                ) from exc
            _OCR_ENGINE = RapidOCR()
    return _OCR_ENGINE


def _run_ocr_on_rgb(rgb: Image.Image) -> List[OcrBoxItem]:
    """Run RapidOCR on a Pillow RGB image and return normalized bounding box items."""
    engine = _get_ocr_engine()
    arr = np.asarray(rgb, dtype=np.uint8)
    with _INFER_LOCK:
        raw_result, _ = engine(arr)

    items: List[OcrBoxItem] = []
    for entry in raw_result or []:
        if not entry or len(entry) < 2:
            continue
        box, raw_text = entry[0], entry[1]
        score = float(entry[2]) if len(entry) >= 3 and entry[2] is not None else 1.0
        text = str(raw_text or "").strip()
        if not text:
            continue
        xs = [float(pt[0]) for pt in box]
        ys = [float(pt[1]) for pt in box]
        items.append(
            OcrBoxItem(
                x_min=min(xs),
                y_min=min(ys),
                x_max=max(xs),
                y_max=max(ys),
                text=text,
                score=score,
            )
        )
    return items


def _needs_space_between(left_text: str, right_text: str, gap_px: float, line_h: float) -> bool:
    if not left_text or not right_text:
        return False
    if gap_px >= max(8.0, line_h * 0.45):
        return True
    last_ch = left_text[-1]
    first_ch = right_text[0]
    return last_ch.isascii() and last_ch.isalnum() and first_ch.isascii() and first_ch.isalnum()


def group_items_into_lines(items: Sequence[OcrBoxItem]) -> List[str]:
    """Sort OCR boxes in natural reading order (lines top-to-bottom, boxes left-to-right)."""
    if not items:
        return []

    ordered = sorted(items, key=lambda b: (b.y_center, b.x_min))
    rows: List[List[OcrBoxItem]] = []

    for box in ordered:
        placed = False
        for row in rows:
            avg_y = sum(r.y_center for r in row) / len(row)
            avg_h = sum(r.height for r in row) / len(row)
            tol = max(6.0, 0.55 * min(box.height, avg_h))
            if abs(box.y_center - avg_y) <= tol:
                row.append(box)
                placed = True
                break
        if not placed:
            rows.append([box])

    rows.sort(key=lambda r: min(item.y_min for item in r))
    lines: List[str] = []
    for row in rows:
        row.sort(key=lambda item: item.x_min)
        parts: List[str] = []
        prev: OcrBoxItem | None = None
        for item in row:
            if prev is not None:
                gap = item.x_min - prev.x_max
                if _needs_space_between(prev.text, item.text, gap, min(prev.height, item.height)):
                    parts.append(" ")
            parts.append(item.text)
            prev = item
        joined = "".join(parts).strip()
        if joined:
            lines.append(joined)
    return lines


def _insert_invisible_ocr_layer(
    page: pymupdf.Page,
    items: Sequence[OcrBoxItem],
    offset_x: float,
    offset_y: float,
    scale_x: float,
    scale_y: float,
) -> None:
    """Overlay invisible, selectable & searchable CJK/EN text aligned to OCR bounding boxes."""
    for item in items:
        text = item.text.strip()
        if not text:
            continue
        pdf_x = max(0.0, offset_x + item.x_min * scale_x)
        pdf_y_bottom = max(4.0, offset_y + item.y_max * scale_y)
        box_h_pt = max(4.0, item.height * scale_y)
        fontsize = max(5.0, min(72.0, box_h_pt * 0.85))
        y_baseline = max(fontsize, pdf_y_bottom - box_h_pt * 0.12)
        try:
            page.insert_text(
                (pdf_x, y_baseline),
                text,
                fontname="china-s",
                fontsize=fontsize,
                render_mode=3,
            )
        except Exception:  # noqa: BLE001
            # Fallback to default font for rare glyphs unsupported by china-s
            try:
                page.insert_text(
                    (pdf_x, y_baseline),
                    text,
                    fontsize=fontsize,
                    render_mode=3,
                )
            except Exception:  # noqa: BLE001
                continue


def _add_searchable_image_page(
    out_doc: pymupdf.Document,
    rgb: Image.Image,
    src_suffix: str,
    items: Sequence[OcrBoxItem],
) -> None:
    """Place an image cleanly onto an auto-oriented A4 page and align its invisible OCR text layer."""
    img_w, img_h = rgb.size
    is_landscape = img_w > img_h
    page_w, page_h = (A4_HEIGHT_PT, A4_WIDTH_PT) if is_landscape else (A4_WIDTH_PT, A4_HEIGHT_PT)
    avail_w = page_w - 2.0 * A4_MARGIN_PT
    avail_h = page_h - 2.0 * A4_MARGIN_PT
    scale = min(avail_w / max(1, img_w), avail_h / max(1, img_h))
    draw_w = img_w * scale
    draw_h = img_h * scale
    off_x = (page_w - draw_w) / 2.0
    off_y = (page_h - draw_h) / 2.0

    page = out_doc.new_page(width=page_w, height=page_h)
    img_bytes = _encode_image_for_pdf(rgb, src_suffix)
    exact_rect = pymupdf.Rect(off_x, off_y, off_x + draw_w, off_y + draw_h)
    page.insert_image(exact_rect, stream=img_bytes, keep_proportion=False)
    _insert_invisible_ocr_layer(page, items, off_x, off_y, scale, scale)


@dataclass
class OcrPageDetail:
    file_id: str
    name: str
    kind: Literal["pdf", "image"]
    page: int
    heading: str | None
    text: str

    def to_dict(self, max_chars: int | None = None) -> dict[str, Any]:
        body = self.text
        truncated = False
        if max_chars is not None and len(body) > max_chars:
            body = body[:max_chars]
            truncated = True
        return {
            "file_id": self.file_id,
            "name": self.name,
            "kind": self.kind,
            "page": self.page,
            "heading": self.heading,
            "text": body,
            "char_count": len(self.text),
            "truncated": truncated,
        }


def _record_ocr_meta(
    task: TaskRecord,
    full_text: str,
    page_count: int,
    ocr_pages: int,
    output_format: str,
    page_details: Sequence[OcrPageDetail] | None = None,
) -> None:
    trimmed = full_text.strip()
    truncated = len(trimmed) > OCR_PREVIEW_MAX_CHARS
    preview = trimmed[:OCR_PREVIEW_MAX_CHARS] if truncated else trimmed
    lines = [ln for ln in trimmed.splitlines() if ln.strip()]

    # Compact bounded per-page descriptors in task.meta for instant side-by-side compare;
    # keep full untruncated per-page payload on task.ocr_detail for /tasks/{id}/ocr-detail.
    compact_pages: list[dict[str, Any]] = []
    full_pages: list[dict[str, Any]] = []
    budget_left = OCR_PREVIEW_MAX_CHARS
    for detail in page_details or []:
        full_pages.append(detail.to_dict(max_chars=None))
        allowed = max(0, min(2000, budget_left))
        entry = detail.to_dict(max_chars=allowed)
        budget_left = max(0, budget_left - len(entry["text"]))
        compact_pages.append(entry)

    task.ocr_detail = {
        "full_text": trimmed,
        "char_count": len(trimmed),
        "line_count": len(lines),
        "page_count": page_count,
        "ocr_pages": ocr_pages,
        "output_format": output_format,
        "pages": full_pages,
    }
    task.meta.update(
        {
            "ocr_text": preview,
            "ocr_truncated": truncated,
            "ocr_char_count": len(trimmed),
            "ocr_line_count": len(lines),
            "ocr_page_count": page_count,
            "ocr_ocr_pages": ocr_pages,
            "ocr_format": output_format,
            "ocr_pages": compact_pages,
        }
    )


def _write_text_output(output_path: Path, sections: Sequence[tuple[str | None, str]]) -> str:
    blocks: List[str] = []
    for heading, body in sections:
        clean_body = body.strip()
        if heading:
            blocks.append(f"=== {heading} ===\n{clean_body}" if clean_body else f"=== {heading} ===\n（未识别到文字）")
        else:
            blocks.append(clean_body)
    full_text = "\n\n".join(b for b in blocks if b is not None).strip()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(full_text + ("\n" if full_text else ""), encoding="utf-8")
    return full_text


def _write_docx_output(output_path: Path, sections: Sequence[tuple[str | None, str]]) -> str:
    doc = DocxDocument()
    text_blocks: List[str] = []
    total = len(sections)
    for idx, (heading, body) in enumerate(sections):
        clean_body = body.strip()
        if heading:
            doc.add_heading(heading, level=2)
            text_blocks.append(f"=== {heading} ===\n{clean_body}" if clean_body else f"=== {heading} ===")
        elif clean_body:
            text_blocks.append(clean_body)

        if clean_body:
            for line in clean_body.splitlines():
                stripped = line.strip()
                if stripped:
                    doc.add_paragraph(stripped)
        else:
            doc.add_paragraph("（未识别到文字）")

        if idx < total - 1:
            doc.add_page_break()

    output_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(output_path))
    return "\n\n".join(text_blocks).strip()


def extract_ocr_files(
    queue: TaskQueue,
    task: TaskRecord,
    input_paths: Sequence[Path],
    output_path: Path,
    output_format: Literal["txt", "docx", "searchable_pdf"] = "txt",
    pdf_mode: Literal["auto", "force"] = "auto",
    dpi: int = 200,
    display_names: Sequence[str] | None = None,
    source_file_ids: Sequence[str] | None = None,
) -> Path:
    """Run offline OCR on one or multiple images/PDFs and write .txt, .docx, or searchable .pdf."""
    if not input_paths:
        raise DocumentInputError("请至少选择一个图片或 PDF 文件")

    queue.check_cancelled(task)
    queue.update(task.task_id, progress=5.0, message="正在初始化离线 OCR 引擎...")

    # Validate file types & total PDF page budget up front before heavy work
    total_units = 0
    for src in input_paths:
        ext = src.suffix.lower()
        if ext not in OCR_SUPPORTED_EXTS:
            raise DocumentInputError(f"暂不支持对 {ext or '未知格式'} 文件执行 OCR 识别")
        if ext == ".pdf":
            with open_pdf(src) as pdf:
                total_units += len(pdf)
        else:
            total_units += 1

    if total_units > MAX_OCR_PAGES:
        raise DocumentInputError(
            f"单次 OCR 页数超出安全上限（共 {total_units} 页，上限 {MAX_OCR_PAGES} 页），请先拆分 PDF 后分批识别"
        )

    sections: List[tuple[str | None, str]] = []
    page_details: List[OcrPageDetail] = []
    searchable_doc: pymupdf.Document | None = pymupdf.open() if output_format == "searchable_pdf" else None
    done_units = 0
    ocr_pages_run = 0
    multi_source = len(input_paths) > 1

    try:
        for file_idx, src in enumerate(input_paths):
            queue.check_cancelled(task)
            ext = src.suffix.lower()
            src_file_id = (
                source_file_ids[file_idx]
                if source_file_ids and file_idx < len(source_file_ids)
                else ""
            )
            src_label = (
                display_names[file_idx]
                if display_names and file_idx < len(display_names)
                else src.name
            )

            if ext == ".pdf":
                with open_pdf(src) as pdf:
                    page_total = len(pdf)
                    for p_idx in range(page_total):
                        queue.check_cancelled(task)
                        page = pdf[p_idx]
                        native_text = (page.get_text("text") or "").strip()
                        native_non_ws = "".join(native_text.split())
                        use_native = pdf_mode == "auto" and len(native_non_ws) >= NATIVE_TEXT_SKIP_THRESHOLD

                        if use_native:
                            page_text = native_text
                            if searchable_doc is not None:
                                searchable_doc.insert_pdf(pdf, from_page=p_idx, to_page=p_idx)
                        else:
                            mat = bounded_preview_matrix(page, dpi=dpi, max_edge_px=3000, max_pixels=18_000_000)
                            pix = render_pdf_page(page, mat)
                            rgb = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
                            try:
                                items = _run_ocr_on_rgb(rgb)
                            finally:
                                rgb.close()
                            ocr_pages_run += 1
                            page_text = "\n".join(group_items_into_lines(items))

                            if searchable_doc is not None:
                                searchable_doc.insert_pdf(pdf, from_page=p_idx, to_page=p_idx)
                                out_page = searchable_doc[-1]
                                scale_x = float(out_page.rect.width) / max(1, pix.width)
                                scale_y = float(out_page.rect.height) / max(1, pix.height)
                                _insert_invisible_ocr_layer(out_page, items, 0.0, 0.0, scale_x, scale_y)

                        heading: str | None = None
                        if multi_source:
                            heading = f"{src_label} · 第 {p_idx + 1} 页"
                        elif page_total > 1:
                            heading = f"第 {p_idx + 1} 页"
                        sections.append((heading, page_text))
                        page_details.append(
                            OcrPageDetail(
                                file_id=src_file_id,
                                name=src_label,
                                kind="pdf",
                                page=p_idx + 1,
                                heading=heading or f"第 {p_idx + 1} 页",
                                text=page_text.strip(),
                            )
                        )

                        done_units += 1
                        queue.update(
                            task.task_id,
                            progress=10.0 + 82.0 * done_units / max(1, total_units),
                            message=f"正在离线识别第 {done_units}/{total_units} 页...",
                        )
            else:
                im = _open_image(src)
                try:
                    rgb = _flatten_alpha(im)
                    items = _run_ocr_on_rgb(rgb)
                    ocr_pages_run += 1
                    img_text = "\n".join(group_items_into_lines(items))
                    if searchable_doc is not None:
                        _add_searchable_image_page(searchable_doc, rgb, src.suffix, items)
                finally:
                    im.close()

                heading = src_label if multi_source else None
                sections.append((heading, img_text))
                page_details.append(
                    OcrPageDetail(
                        file_id=src_file_id,
                        name=src_label,
                        kind="image",
                        page=1,
                        heading=heading or src_label,
                        text=img_text.strip(),
                    )
                )

                done_units += 1
                queue.update(
                    task.task_id,
                    progress=10.0 + 82.0 * done_units / max(1, total_units),
                    message=f"正在离线识别图片 {done_units}/{total_units}...",
                )

        queue.check_cancelled(task)
        queue.update(task.task_id, progress=94.0, message="正在生成识别结果文件...")

        if output_format == "txt":
            full_text = _write_text_output(output_path, sections)
        elif output_format == "docx":
            full_text = _write_docx_output(output_path, sections)
        else:
            assert searchable_doc is not None
            output_path.parent.mkdir(parents=True, exist_ok=True)
            searchable_doc.save(str(output_path), garbage=3, deflate=True)
            full_text = "\n\n".join(
                (f"=== {h} ===\n{b.strip()}" if h else b.strip())
                for h, b in sections
                if b.strip()
            ).strip()

        _record_ocr_meta(
            task,
            full_text=full_text,
            page_count=total_units,
            ocr_pages=ocr_pages_run,
            output_format=output_format,
            page_details=page_details,
        )
        queue.update(task.task_id, progress=98.0, message="离线 OCR 识别完成")
        return output_path
    finally:
        if searchable_doc is not None:
            searchable_doc.close()
