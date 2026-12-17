"""Workspace storage overview and safe cleanup routes."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.core.storage_gc import (
    StorageBucketName,
    get_storage_summary,
    run_storage_cleanup,
)
from app.core.task_queue import task_queue
from app.routers.files import prune_missing_registry_entries

router = APIRouter(prefix="/api/v1/storage", tags=["storage"])


@router.get("/summary")
def storage_summary():
    return get_storage_summary()


class StorageCleanupReq(BaseModel):
    targets: List[StorageBucketName] = Field(default_factory=lambda: ["temp", "uploads"])
    older_than_hours: float = Field(default=0.0, ge=0.0, le=8760.0)


@router.post("/cleanup")
def storage_cleanup(req: StorageCleanupReq):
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
