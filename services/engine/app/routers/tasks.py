"""Task queue status, SSE progress stream, cancellation, download, and finished-output preview."""

from __future__ import annotations

import mimetypes
import tempfile
import zipfile
from pathlib import Path
from typing import List

import pymupdf
from fastapi import APIRouter, BackgroundTasks, HTTPException, Query
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel

from app.core.config import config, validate_filename
from app.core.context import get_current_owner_id
from app.core.pdf_input import bounded_preview_matrix, open_pdf, render_pdf_page
from app.core.task_queue import task_queue
from app.routers.files import register_managed_file
from app.services.image_processor import guess_media_type

router = APIRouter(prefix="/api/v1/tasks", tags=["tasks"])

_AUDIO_EXTS = {".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg"}
_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".jfif", ".webp", ".bmp", ".gif", ".ico"}
_VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".flv"}
_TEXT_EXTS = {".txt"}


def _resolve_done_output(task_id: str) -> tuple[Path, str]:
    rec = task_queue.get_task(task_id)
    if not rec or rec.status != "done" or not rec.output_path:
        raise HTTPException(status_code=404, detail="输出文件尚未就绪")
    path = Path(rec.output_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="输出文件不存在")
    return path, rec.output_name or path.name


@router.get("")
def list_tasks():
    return {"tasks": task_queue.list_tasks()}


@router.get("/{task_id}")
def get_task(task_id: str):
    rec = task_queue.get_task(task_id)
    if not rec:
        raise HTTPException(status_code=404, detail="任务不存在")
    return rec.to_dict()


@router.get("/{task_id}/events")
async def stream_task_events(task_id: str):
    owner_id = get_current_owner_id()
    if config.is_cloud_mode and task_queue.get_task(task_id, owner_id=owner_id) is None:
        raise HTTPException(status_code=404, detail="任务不存在")
    return StreamingResponse(
        task_queue.stream_task(task_id, owner_id=owner_id),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/{task_id}/cancel")
def cancel_task(task_id: str):
    if not task_queue.cancel_task(task_id):
        raise HTTPException(status_code=404, detail="任务不存在")
    return {"ok": True}


@router.delete("/{task_id}")
def delete_task_record(task_id: str):
    if not task_queue.delete_task(task_id):
        raise HTTPException(status_code=404, detail="任务不存在或仍在执行中，无法移除")
    return {"ok": True}


@router.post("/clear-finished")
def clear_finished_tasks():
    removed = task_queue.clear_finished()
    return {"removed": removed}


class BatchDownloadReq(BaseModel):
    task_ids: List[str]


@router.post("/batch-download")
def batch_download_outputs(req: BatchDownloadReq, background_tasks: BackgroundTasks):
    """Bundle multiple completed task outputs into a single downloadable ZIP archive."""
    if not req.task_ids:
        raise HTTPException(status_code=400, detail="请至少选择一个已完成任务")

    items: list[tuple[Path, str]] = []
    seen_ids: set[str] = set()
    for tid in req.task_ids:
        if tid in seen_ids:
            continue
        seen_ids.add(tid)
        rec = task_queue.get_task(tid)
        if not rec or rec.status != "done" or not rec.output_path:
            continue
        path = Path(rec.output_path)
        if path.is_file():
            items.append((path, rec.output_name or path.name))

    if not items:
        raise HTTPException(status_code=404, detail="没有可供打包下载的已完成文件")

    tmp = tempfile.NamedTemporaryFile(
        dir=config.temp_dir,
        prefix="batch_",
        suffix=".zip",
        delete=False,
    )
    zip_path = Path(tmp.name)
    tmp.close()

    used_names: dict[str, int] = {}
    try:
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for src_path, raw_name in items:
                clean_name = raw_name.replace("\\", "/").rsplit("/", 1)[-1] or src_path.name
                key = clean_name.lower()
                count = used_names.get(key, 0)
                used_names[key] = count + 1
                if count > 0:
                    p = Path(clean_name)
                    arcname = f"{p.stem} ({count + 1}){p.suffix}"
                else:
                    arcname = clean_name
                zf.write(src_path, arcname=arcname)
    except Exception:
        zip_path.unlink(missing_ok=True)
        raise

    background_tasks.add_task(zip_path.unlink, True)
    return FileResponse(
        zip_path,
        media_type="application/zip",
        filename=f"OmniToolbox_outputs_{len(items)}.zip",
    )


@router.post("/{task_id}/promote")
def promote_task_output(task_id: str):
    """Promote a finished task output into the shared file registry for instant cross-tool handoff."""
    path, name = _resolve_done_output(task_id)
    return {"file": register_managed_file(path, display_name=name)}


@router.get("/{task_id}/download")
def download_output(task_id: str, filename: str | None = Query(default=None)):
    path, name = _resolve_done_output(task_id)
    delivery_name = validate_filename(filename.strip()) if filename and filename.strip() else name
    return FileResponse(path, media_type=guess_media_type(path), filename=delivery_name)


@router.get("/{task_id}/raw")
def stream_output_raw(task_id: str):
    """Stream finished audio, video, or image output inline (supports HTTP Range seeking)."""
    path, _ = _resolve_done_output(task_id)
    return FileResponse(path, media_type=guess_media_type(path))


@router.get("/{task_id}/ocr-detail")
def get_task_ocr_detail(task_id: str):
    """Return full untruncated per-page OCR text and source file/page descriptors for side-by-side compare."""
    rec = task_queue.get_task(task_id)
    if not rec or rec.status != "done":
        raise HTTPException(status_code=404, detail="OCR 任务结果尚未就绪")
    if rec.ocr_detail is not None:
        return rec.ocr_detail
    if "ocr_text" in rec.meta:
        return {
            "full_text": str(rec.meta.get("ocr_text") or ""),
            "char_count": int(rec.meta.get("ocr_char_count") or 0),
            "line_count": int(rec.meta.get("ocr_line_count") or 0),
            "page_count": int(rec.meta.get("ocr_page_count") or 1),
            "ocr_pages": int(rec.meta.get("ocr_ocr_pages") or 0),
            "output_format": str(rec.meta.get("ocr_format") or "txt"),
            "pages": rec.meta.get("ocr_pages") or [],
        }
    raise HTTPException(status_code=404, detail="该任务不包含 OCR 识别详情")


@router.get("/{task_id}/preview-info")
def preview_output_info(task_id: str):
    path, name = _resolve_done_output(task_id)
    ext = path.suffix.lower()
    if ext in _AUDIO_EXTS:
        return {"kind": "audio", "ext": ext, "name": name}
    if ext in _VIDEO_EXTS:
        return {"kind": "video", "ext": ext, "name": name}
    if ext in _IMAGE_EXTS:
        return {"kind": "image", "ext": ext, "name": name}
    if ext in _TEXT_EXTS:
        return {"kind": "text", "ext": ext, "name": name}
    if ext == ".pdf":
        with open_pdf(path) as doc:
            return {"kind": "document", "ext": ext, "name": name, "page_count": len(doc)}
    raise HTTPException(status_code=400, detail=f"该输出格式 ({ext}) 暂不支持在线预览")


@router.get("/{task_id}/preview-page/{page_num}")
def preview_output_page(
    task_id: str,
    page_num: int,
    dpi: int = Query(default=160, ge=72, le=260),
):
    path, _ = _resolve_done_output(task_id)
    if path.suffix.lower() != ".pdf":
        raise HTTPException(status_code=400, detail="仅支持 PDF 成品分页预览")
    with open_pdf(path) as doc:
        if page_num < 1 or page_num > len(doc):
            raise HTTPException(status_code=404, detail="页码超出范围")
        page = doc[page_num - 1]
        pix = render_pdf_page(page, bounded_preview_matrix(page, dpi))
        png_bytes = pix.tobytes("png")
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=3600" if config.is_cloud_mode else "public, max-age=3600"},
    )
