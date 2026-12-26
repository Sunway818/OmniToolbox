"""Workspace storage overview and safe cleanup routes."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.core.config import config
from app.core.context import get_current_owner_id
from app.core.storage_gc import (
    StorageBucketName,
    cleanup_owner_storage,
    get_storage_summary,
    run_storage_cleanup,
)
from app.core.task_queue import task_queue
from app.routers.files import drop_owner_registry_entries, prune_missing_registry_entries

router = APIRouter(prefix="/api/v1/storage", tags=["storage"])


@router.get("/summary")
def storage_summary():
    if config.is_cloud_mode:
        raise HTTPException(status_code=403, detail="云端部署模式不开放服务端磁盘全局统计")
    return get_storage_summary()


class StorageCleanupReq(BaseModel):
    targets: List[StorageBucketName] = Field(default_factory=lambda: ["temp", "uploads"])
    older_than_hours: float = Field(default=0.0, ge=0.0, le=8760.0)


@router.post("/cleanup")
def storage_cleanup(req: StorageCleanupReq):
    if config.is_cloud_mode:
        raise HTTPException(status_code=403, detail="云端部署模式禁止清理全局存储区，请使用个人清理功能")
    if not req.targets:
        raise HTTPException(status_code=400, detail="请至少选择一个需要清理的存储区")
    protected = task_queue.active_protected_paths()
    return run_storage_cleanup(
        req.targets,
        older_than_hours=req.older_than_hours,
        protected_paths=protected,
        trigger="manual",
        on_cleanup_done=lambda _cleaned: prune_missing_registry_entries(),
    )


@router.post("/clear-mine")
def clear_my_session_data():
    """Safely wipe only the current visitor/user's own uploaded files, finished outputs, and terminal tasks."""
    owner_id = get_current_owner_id()
    protected = task_queue.active_protected_paths()
    removed_tasks = task_queue.clear_finished(owner_id=owner_id)
    stats = cleanup_owner_storage(owner_id, protected_paths=protected)
    drop_owner_registry_entries(owner_id)
    return {
        "ok": True,
        "removed_tasks": removed_tasks,
        **stats,
    }
