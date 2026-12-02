"""Task queue status, SSE progress stream, cancellation, and file download."""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, StreamingResponse

from app.core.task_queue import task_queue

router = APIRouter(prefix="/api/v1/tasks", tags=["tasks"])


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
    return StreamingResponse(
        task_queue.stream_task(task_id),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/{task_id}/cancel")
def cancel_task(task_id: str):
    if not task_queue.cancel_task(task_id):
        raise HTTPException(status_code=404, detail="任务不存在")
    return {"ok": True}


@router.post("/clear-finished")
def clear_finished_tasks():
    removed = task_queue.clear_finished()
    return {"removed": removed}


@router.get("/{task_id}/download")
def download_output(task_id: str):
    rec = task_queue.get_task(task_id)
    if not rec or rec.status != "done" or not rec.output_path:
        raise HTTPException(status_code=404, detail="输出文件尚未就绪")
    path = Path(rec.output_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail="输出文件不存在")
    return FileResponse(path, filename=rec.output_name or path.name)
