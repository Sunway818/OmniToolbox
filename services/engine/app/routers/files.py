"""Shared upload file registry, local desktop registration, and high-craft preview endpoints."""

from __future__ import annotations

import io
import mimetypes
import re
import tempfile
import threading
import uuid
from pathlib import Path
from typing import Dict, List

import pymupdf
from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, Response
from PIL import Image, ImageOps
from pydantic import BaseModel

from app.core.config import config, validate_filename
from app.core.context import DEFAULT_DESKTOP_OWNER, get_current_owner_id
from app.core.env_check import find_ffmpeg
from app.core.pdf_input import (
    DocumentInputError,
    bounded_preview_matrix,
    open_pdf,
    render_pdf_page,
)
from app.core.proc_utils import run_silent
from app.services.audio_processor import probe_media
from app.services.image_processor import MAX_SOURCE_PIXELS, check_pixel_budget, guess_media_type
from app.services.office_converter import convert_office_to_pdf_sync

router = APIRouter(prefix="/api/v1/files", tags=["files"])

_FILE_REGISTRY: Dict[str, Path] = {}
_FILE_DISPLAY_NAMES: Dict[str, str] = {}
_FILE_OWNERS: Dict[str, str] = {}
_PREVIEW_LOCKS: Dict[str, threading.Lock] = {}
_LOCK_GUARD = threading.Lock()
_OFFICE_PREVIEW_SEM = threading.Semaphore(2)
_FILE_ID = re.compile(r"[0-9a-f]{10}")
_OUTPUT_HEX_PREFIX = re.compile(r"^(?:[0-9a-f]{12}_)+")
_MAX_FILE_BYTES = 1024**3
MAX_UPLOAD_BYTES = 2 * _MAX_FILE_BYTES
MAX_MULTIPART_OVERHEAD_BYTES = 16 * 1024**2


def _effective_max_file_bytes() -> int:
    return config.max_file_bytes if config.is_cloud_mode else _MAX_FILE_BYTES


def _effective_max_batch_bytes() -> int:
    return config.max_batch_bytes if config.is_cloud_mode else MAX_UPLOAD_BYTES


def _upload_limit_error_text() -> str:
    if config.is_cloud_mode:
        limits = config.cloud_limits_snapshot()
        return f"单文件不得超过 {limits['max_file_mb']} MB，一批上传不得超过 {limits['max_batch_mb']} MB"
    return "单文件不得超过 1 GB，一批上传不得超过 2 GB"


def max_upload_request_bytes() -> int:
    """Upper bound for the raw HTTP multipart body (payload quota + bounded protocol overhead)."""
    return _effective_max_batch_bytes() + MAX_MULTIPART_OVERHEAD_BYTES


def _cache_control(max_age: int) -> str:
    scope = "private" if config.is_cloud_mode else "public"
    return f"{scope}, max-age={max_age}"

AUDIO_EXTS = {".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg"}
VIDEO_EXTS = {".mp4", ".mkv", ".mov", ".avi", ".webm", ".flv"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".jfif", ".webp", ".bmp", ".gif", ".ico"}
OFFICE_EXTS = {".ppt", ".pptx", ".doc", ".docx", ".xls", ".xlsx"}
MEDIA_EXTS = AUDIO_EXTS | VIDEO_EXTS


def active_registered_paths() -> list[Path]:
    """Return paths currently referenced in the live file registry (protected from auto-GC in desktop mode)."""
    if config.is_cloud_mode:
        # In cloud mode, idle uploaded files must expire via cloud_retention_minutes TTL;
        # only files referenced by actively running/queued tasks remain protected.
        return []
    with _LOCK_GUARD:
        return [p for p in _FILE_REGISTRY.values() if isinstance(p, Path)]


def prune_missing_registry_entries() -> int:
    """Drop stale in-memory file registry entries whose backing file was cleaned up."""
    removed = 0
    with _LOCK_GUARD:
        dead_ids = [fid for fid, path in list(_FILE_REGISTRY.items()) if not path.is_file()]
        for fid in dead_ids:
            _FILE_REGISTRY.pop(fid, None)
            _FILE_DISPLAY_NAMES.pop(fid, None)
            _FILE_OWNERS.pop(fid, None)
            removed += 1
    return removed


def drop_owner_registry_entries(owner_id: str) -> int:
    """Remove in-memory registry entries belonging to a specific owner whose backing files are gone."""
    removed = 0
    with _LOCK_GUARD:
        target_ids = [
            fid
            for fid, owner in list(_FILE_OWNERS.items())
            if owner == owner_id and (fid not in _FILE_REGISTRY or not _FILE_REGISTRY[fid].is_file())
        ]
        for fid in target_ids:
            _FILE_REGISTRY.pop(fid, None)
            _FILE_DISPLAY_NAMES.pop(fid, None)
            _FILE_OWNERS.pop(fid, None)
            removed += 1
    return removed


def register_managed_file(path: Path, display_name: str | None = None, owner_id: str | None = None) -> dict:
    """Register an existing engine-managed file (e.g. a completed task output) as an input file."""
    resolved = path.resolve(strict=True)
    if not resolved.is_file():
        raise HTTPException(status_code=404, detail="输出文件不存在")
    file_id = uuid.uuid4().hex[:10]
    effective_owner = owner_id or get_current_owner_id()
    meta = _inspect_file(resolved)
    raw_name = validate_filename(display_name) if display_name else resolved.name
    cleaned_name = _OUTPUT_HEX_PREFIX.sub("", raw_name) or raw_name
    with _LOCK_GUARD:
        _FILE_REGISTRY[file_id] = resolved
        _FILE_DISPLAY_NAMES[file_id] = cleaned_name
        _FILE_OWNERS[file_id] = effective_owner
    return {"file_id": file_id, "name": cleaned_name, "meta": meta}


def resolve_file(file_id: str, owner_id: str | None = None) -> Path:
    """Resolve an opaque ID issued for an upload or a desktop file selection (owner-isolated in cloud mode)."""
    if _FILE_ID.fullmatch(file_id):
        effective_owner = owner_id or get_current_owner_id()
        with _LOCK_GUARD:
            registered = _FILE_REGISTRY.get(file_id)
            registered_owner = _FILE_OWNERS.get(file_id, DEFAULT_DESKTOP_OWNER)

        if registered is not None:
            if config.is_cloud_mode and registered_owner != effective_owner:
                raise HTTPException(status_code=404, detail="找不到指定文件，请重新选择文件")
            candidates = [registered]
        else:
            search_root = config.uploads_dir_for(effective_owner).resolve()
            candidates = search_root.glob(f"{file_id}_*")

        for path in candidates:
            try:
                if path.is_file() and path.resolve(strict=True) == path:
                    return path
            except OSError:
                continue
    raise HTTPException(status_code=404, detail="找不到指定文件，请重新选择文件")


def clean_stem(path: Path, file_id: str) -> str:
    registered_name = _FILE_DISPLAY_NAMES.get(file_id)
    if registered_name:
        cleaned = _OUTPUT_HEX_PREFIX.sub("", registered_name) or registered_name
        return Path(cleaned).stem
    prefix = f"{file_id}_"
    if path.name.startswith(prefix) and (
        path.parent == config.uploads_dir.resolve()
        or path.parent == config.uploads_dir_for().resolve()
    ):
        stripped = path.name[len(prefix):]
        return Path(_OUTPUT_HEX_PREFIX.sub("", stripped) or stripped).stem
    if (
        path.parent == config.outputs_dir.resolve()
        or path.parent == config.outputs_dir_for().resolve()
    ):
        stripped = _OUTPUT_HEX_PREFIX.sub("", path.name) or path.name
        return Path(stripped).stem
    return path.stem


def _inspect_file(path: Path) -> dict:
    ext = path.suffix.lower()
    meta: dict = {"size_bytes": path.stat().st_size, "ext": ext}
    if ext == ".pdf":
        try:
            with pymupdf.open(str(path), filetype="pdf") as doc:
                if doc.needs_pass:
                    meta["encrypted"] = True
                    meta["needs_password"] = True
                else:
                    meta["pages"] = len(doc)
                    if bool((doc.metadata or {}).get("encryption")):
                        meta["permissions_locked"] = True
        except Exception:  # noqa: BLE001
            pass
    elif ext in IMAGE_EXTS:
        try:
            with Image.open(path) as im:
                w, h = im.size
                if getattr(im, "is_animated", False) and getattr(im, "n_frames", 1) > 1:
                    meta["animated"] = True
                    meta["frames"] = int(getattr(im, "n_frames", 1))
                # Respect EXIF orientation without decoding huge pixel buffers into memory
                exif = im.getexif()
                orientation = exif.get(274) if exif else None
                if orientation in (5, 6, 7, 8):
                    w, h = h, w
                meta["width"], meta["height"] = w, h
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


def _source_version(src: Path) -> str:
    info = src.stat()
    return f"{info.st_mtime_ns:x}-{info.st_size:x}"


def _cache_bytes(target: Path, data: bytes) -> None:
    with tempfile.NamedTemporaryFile(dir=target.parent, prefix=".cache-", delete=False) as out:
        temporary = Path(out.name)
        try:
            out.write(data)
            out.close()
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)


def _ensure_preview_pdf(file_id: str, src: Path) -> Path:
    ext = src.suffix.lower()
    if ext == ".pdf":
        return src
    if ext not in OFFICE_EXTS:
        raise HTTPException(status_code=400, detail=f"文件类型 {ext} 不支持分页文档预览")

    cache_dir = config.temp_dir / "preview_cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    cached_pdf = cache_dir / f"{file_id}_{_source_version(src)}.pdf"

    with _preview_lock(file_id):
        if cached_pdf.exists() and cached_pdf.stat().st_size > 0:
            return cached_pdf
        try:
            with tempfile.TemporaryDirectory(dir=cache_dir) as folder:
                staged = Path(folder) / "preview.pdf"
                with _OFFICE_PREVIEW_SEM:
                    convert_office_to_pdf_sync(src, staged)
                with open_pdf(staged):
                    pass
                staged.replace(cached_pdf)
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
    return cached_pdf


@router.post("/upload")
async def upload_files(files: List[UploadFile] = File(...)):
    results = []
    staged: list[tuple[str, Path, Path]] = []
    committed: list[Path] = []
    owner_id = get_current_owner_id()
    uploads_dir = config.uploads_dir_for(owner_id).resolve()
    max_file_bytes = _effective_max_file_bytes()
    max_batch_bytes = _effective_max_batch_bytes()
    total = 0
    complete = False
    try:
        for uf in files:
            file_id = uuid.uuid4().hex[:10]
            safe_name = validate_filename((uf.filename or "file").replace("\\", "/").rsplit("/", 1)[-1])
            dest = uploads_dir / f"{file_id}_{safe_name}"
            size = 0
            with tempfile.NamedTemporaryFile(dir=uploads_dir, prefix=".upload-", suffix=dest.suffix, delete=False) as out:
                temporary = Path(out.name)
                staged.append((file_id, temporary, dest))
                while chunk := await uf.read(1024 * 1024):
                    size += len(chunk)
                    total += len(chunk)
                    if size > max_file_bytes or total > max_batch_bytes:
                        raise HTTPException(status_code=413, detail=_upload_limit_error_text())
                    out.write(chunk)
            if size == 0:
                raise HTTPException(status_code=422, detail="不能上传空文件")
            meta = await run_in_threadpool(_inspect_file, temporary)
            results.append({"file_id": file_id, "name": safe_name, "meta": meta})
        for _, temporary, dest in staged:
            temporary.replace(dest)
            committed.append(dest)
        with _LOCK_GUARD:
            for file_id, _, dest in staged:
                _FILE_REGISTRY[file_id] = dest
                _FILE_OWNERS[file_id] = owner_id
        complete = True
    except OSError as exc:
        raise HTTPException(status_code=500, detail="上传未完成，请检查磁盘空间或文件权限") from exc
    finally:
        for uf in files:
            try:
                await uf.close()
            except Exception:  # noqa: BLE001
                pass
        if not complete:
            for path in [*(temporary for _, temporary, _ in staged), *committed]:
                path.unlink(missing_ok=True)
    return {"files": results}


class VerifyFilesReq(BaseModel):
    file_ids: List[str]


@router.post("/verify")
def verify_files(req: VerifyFilesReq):
    """Check which file_ids are currently resolvable (used by workflow restart recovery)."""
    existing: List[str] = []
    missing: List[str] = []
    for fid in req.file_ids:
        try:
            resolve_file(fid)
            existing.append(fid)
        except HTTPException:
            missing.append(fid)
    return {"existing": existing, "missing": missing}


class LocalRegisterReq(BaseModel):
    paths: List[str]


@router.post("/register-local")
def register_local_files(req: LocalRegisterReq):
    """Desktop fast-path: register local file paths directly without copying gigabytes over HTTP."""
    if config.is_cloud_mode:
        raise HTTPException(status_code=403, detail="云端部署模式禁止读取服务器本地文件路径")
    results = []
    registered = {}
    for p_str in req.paths:
        path = Path(p_str)
        if not path.is_absolute():
            raise HTTPException(status_code=400, detail="请选择一个本机文件")
        try:
            path = path.resolve(strict=True)
            if not path.is_file():
                raise HTTPException(status_code=404, detail="所选路径不是文件")
            with path.open("rb") as source:
                source.read(1)
            meta = _inspect_file(path)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail="本地文件不存在") from exc
        except OSError as exc:
            raise HTTPException(status_code=403, detail="无法读取所选文件，请检查文件权限或关闭占用该文件的程序") from exc
        file_id = uuid.uuid4().hex[:10]
        registered[file_id] = path
        results.append({"file_id": file_id, "name": path.name, "path": str(path), "meta": meta})
    with _LOCK_GUARD:
        for file_id, path in registered.items():
            _FILE_REGISTRY[file_id] = path
            _FILE_OWNERS[file_id] = DEFAULT_DESKTOP_OWNER
    return {"files": results}


@router.get("/{file_id}/raw")
def stream_raw_file(file_id: str):
    """Stream raw audio/video/image file with HTTP Range support for smooth seeking."""
    src = resolve_file(file_id)
    if src.suffix.lower() in MEDIA_EXTS | IMAGE_EXTS | {".pdf", ".txt"}:
        return FileResponse(src, media_type=guess_media_type(src))
    return FileResponse(src, media_type="application/octet-stream", filename=src.name)


@router.get("/{file_id}/download")
def download_registered_file(
    file_id: str,
    filename: str | None = Query(default=None),
):
    """Download a registered/uploaded file by exact file_id with optional validated delivery filename."""
    src = resolve_file(file_id)
    default_name = clean_stem(src, file_id) + src.suffix
    delivery_name = validate_filename(filename.strip()) if filename and filename.strip() else default_name
    return FileResponse(src, media_type=guess_media_type(src), filename=delivery_name)


@router.get("/{file_id}/preview-info")
def get_preview_info(file_id: str):
    """Prepare and return preview metadata (renders Office files to cached preview PDF on demand)."""
    src = resolve_file(file_id)
    ext = src.suffix.lower()

    if ext in AUDIO_EXTS:
        return {"kind": "audio", "ext": ext, "name": clean_stem(src, file_id) + ext}
    if ext in VIDEO_EXTS:
        return {"kind": "video", "ext": ext, "name": clean_stem(src, file_id) + ext}
    if ext in IMAGE_EXTS:
        return {"kind": "image", "ext": ext, "name": clean_stem(src, file_id) + ext}
    if ext == ".txt":
        return {"kind": "text", "ext": ext, "name": clean_stem(src, file_id) + ext}
    if ext == ".pdf" or ext in OFFICE_EXTS:
        pdf_path = _ensure_preview_pdf(file_id, src)
        with open_pdf(pdf_path) as doc:
            pages = len(doc)
        return {
            "kind": "document",
            "ext": ext,
            "name": clean_stem(src, file_id) + ext,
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

    with open_pdf(pdf_path) as doc:
        if page_num < 1 or page_num > len(doc):
            raise HTTPException(status_code=404, detail="页码超出范围")
        page = doc[page_num - 1]
        pix = render_pdf_page(page, bounded_preview_matrix(page, dpi))
        png_bytes = pix.tobytes("png")

    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Cache-Control": _cache_control(3600)},
    )


@router.get("/{file_id}/thumbnail")
def render_cover_thumbnail(
    file_id: str,
    width: int = Query(default=220, ge=80, le=480),
):
    """Render & cache a crisp first-page cover thumbnail for PDF, Word, PPT, Excel, or Image files."""
    src = resolve_file(file_id)
    ext = src.suffix.lower()

    thumb_dir = config.temp_dir / "thumb_cache"
    thumb_dir.mkdir(parents=True, exist_ok=True)
    cached_thumb = thumb_dir / f"{file_id}_{_source_version(src)}_{width}.png"

    if cached_thumb.is_file() and cached_thumb.stat().st_size > 0:
        return Response(
            content=cached_thumb.read_bytes(),
            media_type="image/png",
            headers={"Cache-Control": _cache_control(86400)},
        )

    if ext in IMAGE_EXTS:
        try:
            with Image.open(src) as im:
                check_pixel_budget(im.width, im.height, MAX_SOURCE_PIXELS, "源图片")
                im = ImageOps.exif_transpose(im).convert("RGB")
                im.thumbnail((width, width * 2), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                im.save(buf, format="PNG", optimize=True)
                data = buf.getvalue()
            _cache_bytes(cached_thumb, data)
            return Response(
                content=data,
                media_type="image/png",
                headers={"Cache-Control": _cache_control(86400)},
            )
        except DocumentInputError:
            raise
        except (OSError, Image.DecompressionBombError) as exc:
            raise DocumentInputError("无法预览图片，文件可能已损坏或尺寸过大") from exc

    if ext == ".pdf" or ext in OFFICE_EXTS:
        if ext in OFFICE_EXTS:
            pdf_path = _ensure_preview_pdf(file_id, src)
        else:
            pdf_path = src

        with open_pdf(pdf_path) as doc:
            page = doc[0]
            scale = min(2.0, width / max(page.rect.width, 1.0), width * 2 / max(page.rect.height, 1.0))
            pix = render_pdf_page(page, pymupdf.Matrix(scale, scale))
            data = pix.tobytes("png")
        _cache_bytes(cached_thumb, data)
        return Response(
            content=data,
            media_type="image/png",
            headers={"Cache-Control": _cache_control(86400)},
        )

    if ext in VIDEO_EXTS:
        ffmpeg = find_ffmpeg()
        if not ffmpeg:
            raise HTTPException(status_code=503, detail="未检测到 FFmpeg，无法生成视频缩略图")
        with tempfile.TemporaryDirectory(dir=thumb_dir) as folder:
            frame_path = Path(folder) / "thumb.png"
            cmd = [
                ffmpeg,
                "-nostdin",
                "-y",
                "-ss",
                "0.3",
                "-i",
                str(src),
                "-frames:v",
                "1",
                "-vf",
                f"scale={width}:-2",
                str(frame_path),
            ]
            rc, _, _ = run_silent(cmd, timeout=15.0)
            if rc != 0 or not frame_path.is_file():
                cmd[4] = "0"
                rc, _, _ = run_silent(cmd, timeout=15.0)
            if rc != 0 or not frame_path.is_file():
                raise HTTPException(status_code=500, detail="视频缩略图提取失败")
            data = frame_path.read_bytes()
        _cache_bytes(cached_thumb, data)
        return Response(
            content=data,
            media_type="image/png",
            headers={"Cache-Control": _cache_control(86400)},
        )

    raise HTTPException(status_code=400, detail=f"文件类型 {ext} 不支持封面缩略图")
