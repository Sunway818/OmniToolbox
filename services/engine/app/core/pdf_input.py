"""Readable PDF input errors and bounded page rendering."""

from contextlib import contextmanager
from pathlib import Path

import pymupdf


class DocumentInputError(ValueError):
    pass


@contextmanager
def open_pdf(path: Path):
    try:
        doc = pymupdf.open(path, filetype="pdf")
    except (pymupdf.FileDataError, pymupdf.EmptyFileError) as exc:
        raise DocumentInputError("无法打开 PDF，文件可能已损坏或格式不正确") from exc
    with doc:
        if doc.needs_pass:
            raise DocumentInputError("PDF 受密码保护，请解密后重试")
        if len(doc) == 0:
            raise DocumentInputError("PDF 不包含任何页面")
        yield doc


def raster_size(page: pymupdf.Page, matrix: pymupdf.Matrix) -> tuple[int, int]:
    bounds = (page.rect * matrix).irect
    if bounds.width < 1 or bounds.height < 1 or bounds.width * bounds.height > 24_000_000:
        raise DocumentInputError("页面像素过多或尺寸无效，请降低分辨率后重试")
    return bounds.width, bounds.height


def bounded_preview_matrix(
    page: pymupdf.Page,
    dpi: int = 160,
    max_edge_px: int = 2400,
    max_pixels: int = 18_000_000,
) -> pymupdf.Matrix:
    """Compute a preview render matrix that keeps huge PDF pages readable without hitting 422."""
    rect = page.rect
    w = max(float(rect.width), 1.0)
    h = max(float(rect.height), 1.0)
    zoom = dpi / 72.0
    max_edge_zoom = max_edge_px / max(w, h)
    area_zoom = (max_pixels / (w * h)) ** 0.5
    safe_zoom = max(0.05, min(zoom, max_edge_zoom, area_zoom))
    return pymupdf.Matrix(safe_zoom, safe_zoom)


def render_pdf_page(page: pymupdf.Page, matrix: pymupdf.Matrix) -> pymupdf.Pixmap:
    raster_size(page, matrix)
    try:
        return page.get_pixmap(matrix=matrix, alpha=False)
    except RuntimeError as exc:
        raise DocumentInputError("无法渲染 PDF 页面，文件可能已损坏") from exc
