"""Shared upload file registry, local desktop registration, and high-craft preview endpoints."""

from __future__ import annotations

import mimetypes
import threading
import uuid
from pathlib import Path
from typing import Dict, List

import fitz
from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel

from app.core.config import config
from app.services.audio_processor import probe_media
from app.services.office_converter import convert_office_to_pdf_sync

router = APIRouter(prefix="/api/v1/files", tags=["files"])

_FILE_REGISTRY: Dict[str, Path] = {}
_PREVIEW_LOCKS: Dict[str, threading.Lock] = {}
_LOCK_GUARD = threading.Lock()

AUDIO_EXTS = {".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg"}
VIDEO_EXTS = {".mp4", ".mkv", ".mov", ".avi", ".webm", ".flv"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif"}
OFFICE_EXTS = {".ppt", ".pptx", ".doc", ".docx", ".xls", ".xlsx"}
MEDIA_EXTS = AUDIO_EXTS | VIDEO_EXTS


def resolve_file(file_id: str) -> Path:
    """Resolve either an uploaded file_id or an existing absolute local path (desktop mode)."""
    if file_id in _FILE_REGISTRY and _FILE_REGISTRY[file_id].exists():
        return _FILE_REGISTRY[file_id]

    matches = list(config.uploads_dir.glob(f"{file_id}_*"))
    if matches:
        _FILE_REGISTRY[file_id] = matches[0]
        return matches[0]

    candidate = Path(file_id)
    if candidate.is_file():
        return candidate

    raise HTTPException(status_code=404, detail=f"找不到指定文件: {file_id}")


def clean_stem(path: Path) -> str:
    stem = path.stem
    parts = stem.split("_", 1)
    if len(parts) == 2 and len(parts[0]) == 10:
        return parts[1]
    return stem


def _inspect_file(path: Path) -> dict:
    ext = path.suffix.lower()
    meta: dict = {"size_bytes": path.stat().st_size, "ext": ext}
    if ext == ".pdf":
        try:
            with fitz.open(path) as pdf:
                meta["pages"] = len(pdf)
        except Exception:  # noqa: BLE001
            pass
    elif ext in MEDIA_EXTS:
        try:
            meta["media"] = probe_media(path)
        except Exception:  # noqa: BLE001
            pass
    return meta


def _preview_lock(file_id: str) -> threading.Lock:
    with _LOCK_GUARD:
        if file_id not in _PREVIEW_LOCKS:
            _PREVIEW_LOCKS[file_id] = threading.Lock()
        return _PREVIEW_LOCKS[file_id]


def _ensure_preview_pdf(file_id: str, src: Path) -> Path:
    ext = src.suffix.lower()
    if ext == ".pdf":
        return src
    if ext not in OFFICE_EXTS:
        raise HTTPException(status_code=400, detail=f"文件类型 {ext} 不支持分页文档预览")

    cache_dir = config.temp_dir / "preview_cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    cached_pdf = cache_dir / f"{file_id}.pdf"

    with _preview_lock(file_id):
        if cached_pdf.exists() and cached_pdf.stat().st_size > 0:
            return cached_pdf
        try:
            convert_office_to_pdf_sync(src, cached_pdf)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=500, detail=f"生成文档预览失败: {exc}") from exc
    return cached_pdf


@router.post("/upload")
async def upload_files(files: List[UploadFile] = File(...)):
    results = []
    for uf in files:
        file_id = uuid.uuid4().hex[:10]
        safe_name = Path(uf.filename or "file").name
        dest = config.uploads_dir / f"{file_id}_{safe_name}"
        with open(dest, "wb") as out:
            while chunk := await uf.read(1024 * 1024):
                out.write(chunk)
        _FILE_REGISTRY[file_id] = dest
        results.append({"file_id": file_id, "name": safe_name, "meta": _inspect_file(dest)})
    return {"files": results}


class LocalRegisterReq(BaseModel):
    paths: List[str]


@router.post("/register-local")
def register_local_files(req: LocalRegisterReq):
    """Desktop fast-path: register local file paths directly without copying gigabytes over HTTP."""
    results = []
    for p_str in req.paths:
        path = Path(p_str)
        if not path.is_file():
            raise HTTPException(status_code=404, detail=f"本地文件不存在: {p_str}")
        file_id = uuid.uuid4().hex[:10]
        _FILE_REGISTRY[file_id] = path
        results.append({"file_id": file_id, "name": path.name, "path": str(path), "meta": _inspect_file(path)})
    return {"files": results}


@router.get("/{file_id}/raw")
def stream_raw_file(file_id: str):
    """Stream raw audio/video/image file with HTTP Range support for smooth seeking."""
    src = resolve_file(file_id)
    media_type, _ = mimetypes.guess_type(src.name)
    return FileResponse(src, media_type=media_type or "application/octet-stream")


@router.get("/{file_id}/preview-info")
def get_preview_info(file_id: str):
    """Prepare and return preview metadata (renders Office files to cached preview PDF on demand)."""
    src = resolve_file(file_id)
    ext = src.suffix.lower()

    if ext in AUDIO_EXTS:
        return {"kind": "audio", "ext": ext, "name": clean_stem(src) + ext}
    if ext in VIDEO_EXTS:
        return {"kind": "video", "ext": ext, "name": clean_stem(src) + ext}
    if ext in IMAGE_EXTS:
        return {"kind": "image", "ext": ext, "name": clean_stem(src) + ext}
    if ext == ".pdf" or ext in OFFICE_EXTS:
        pdf_path = _ensure_preview_pdf(file_id, src)
        with fitz.open(pdf_path) as doc:
            pages = len(doc)
        return {
            "kind": "document",
            "ext": ext,
            "name": clean_stem(src) + ext,
            "page_count": pages,
        }
    raise HTTPException(status_code=400, detail=f"暂不支持预览 {ext} 文件")


@router.get("/{file_id}/preview-page/{page_num}")
def render_preview_page(
    file_id: str,
    page_num: int,
    dpi: int = Query(default=150, ge=72, le=260),
):
    """Render a 1-based page from a PDF or cached Office preview PDF as crisp PNG."""
    src = resolve_file(file_id)
    pdf_path = _ensure_preview_pdf(file_id, src)

    with fitz.open(pdf_path) as doc:
        if page_num < 1 or page_num > len(doc):
            raise HTTPException(status_code=404, detail="页码超出范围")
        page = doc[page_num - 1]
        zoom = dpi / 72.0
        pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
        png_bytes = pix.tobytes("png")

    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Cache-Control": "public, max-age=3600"},
    )
