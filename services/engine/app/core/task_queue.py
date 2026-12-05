"""Thread-safe batch task queue with real-time SSE progress streaming, real metrics, and cancellation."""

from __future__ import annotations

import asyncio
import json
import subprocess
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncGenerator, Callable, Dict, List, Optional

from app.core.config import config
from app.core.proc_utils import kill_process_tree


class TaskCancelledError(Exception):
    """Raised when a running task is cancelled by the user."""


@dataclass
class TaskRecord:
    task_id: str
    kind: str
    title: str
    status: str = "queued"  # queued | running | done | error | cancelled
    progress: float = 0.0
    message: str = "等待处理..."
    output_path: Optional[str] = None
    output_name: Optional[str] = None
    input_size_bytes: Optional[int] = None
    output_size_bytes: Optional[int] = None
    error: Optional[str] = None
    meta: Dict[str, Any] = field(default_factory=dict)
    created_at: float = field(default_factory=time.time)
    started_at: Optional[float] = None
    finished_at: Optional[float] = None
    updated_at: float = field(default_factory=time.time)

    # Non-serialized runtime controls
    cancel_event: threading.Event = field(default_factory=threading.Event, repr=False)
    active_process: Optional[subprocess.Popen] = field(default=None, repr=False)

    def to_dict(self) -> Dict[str, Any]:
        elapsed_sec: Optional[float] = None
        if self.started_at is not None and self.finished_at is not None:
            elapsed_sec = round(max(0.01, self.finished_at - self.started_at), 2)
        return {
            "task_id": self.task_id,
            "kind": self.kind,
            "title": self.title,
            "status": self.status,
            "progress": round(float(self.progress), 1),
            "message": self.message,
            "output_path": self.output_path,
            "output_name": self.output_name,
            "output_dir": str(Path(self.output_path).parent) if self.output_path else None,
            "input_size_bytes": self.input_size_bytes,
            "output_size_bytes": self.output_size_bytes,
            "elapsed_sec": elapsed_sec,
            "error": self.error,
            "meta": self.meta,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }


class TaskQueue:
    def __init__(self, max_workers: int | None = None) -> None:
        self._lock = threading.RLock()
        self._tasks: Dict[str, TaskRecord] = {}
        self._executor = ThreadPoolExecutor(
            max_workers=max_workers or config.max_workers,
            thread_name_prefix="omni-worker",
        )
        self._version = 0

    def create_task(
        self,
        kind: str,
        title: str,
        output_path: Optional[Path] = None,
        output_name: Optional[str] = None,
        input_size_bytes: Optional[int] = None,
    ) -> TaskRecord:
        task_id = uuid.uuid4().hex[:12]
        rec = TaskRecord(
            task_id=task_id,
            kind=kind,
            title=title,
            output_path=str(output_path) if output_path else None,
            output_name=output_name,
            input_size_bytes=input_size_bytes,
        )
        with self._lock:
            self._tasks[task_id] = rec
            self._version += 1
        return rec

    def get_task(self, task_id: str) -> Optional[TaskRecord]:
        with self._lock:
            return self._tasks.get(task_id)

    def list_tasks(self) -> List[Dict[str, Any]]:
        with self._lock:
            ordered = sorted(self._tasks.values(), key=lambda t: t.created_at, reverse=True)
            return [t.to_dict() for t in ordered]

    def update(self, task_id: str, **kwargs: Any) -> Optional[TaskRecord]:
        with self._lock:
            rec = self._tasks.get(task_id)
            if not rec:
                return None
            for k, v in kwargs.items():
                if hasattr(rec, k):
                    setattr(rec, k, v)
            rec.updated_at = time.time()
            self._version += 1
            return rec

    def check_cancelled(self, task: TaskRecord) -> None:
        if task.cancel_event.is_set():
            raise TaskCancelledError("任务已被用户取消")

    def attach_process(self, task: TaskRecord, proc: Optional[subprocess.Popen]) -> None:
        with self._lock:
            task.active_process = proc

    def cancel_task(self, task_id: str) -> bool:
        with self._lock:
            rec = self._tasks.get(task_id)
            if not rec:
                return False
            if rec.status in {"done", "error", "cancelled"}:
                return True
            rec.cancel_event.set()
            rec.status = "cancelled"
            rec.message = "已取消"
            rec.finished_at = time.time()
            rec.updated_at = rec.finished_at
            proc = rec.active_process
            self._version += 1

        if proc and proc.poll() is None:
            kill_process_tree(proc)
        return True

    def clear_finished(self) -> int:
        with self._lock:
            to_delete = [
                tid
                for tid, rec in self._tasks.items()
                if rec.status in {"done", "error", "cancelled"}
            ]
            for tid in to_delete:
                del self._tasks[tid]
            self._version += 1
            return len(to_delete)

    def submit(self, task: TaskRecord, fn: Callable[[TaskRecord], None]) -> None:
        def _runner() -> None:
            if task.cancel_event.is_set():
                self.update(task.task_id, status="cancelled", message="已取消", finished_at=time.time())
                return
            self.update(
                task.task_id,
                status="running",
                progress=5.0,
                message="正在启动处理引擎...",
                started_at=time.time(),
            )
            try:
                fn(task)
                if task.cancel_event.is_set():
                    self.update(task.task_id, status="cancelled", message="已取消", finished_at=time.time())
                else:
                    out_size: Optional[int] = None
                    if task.output_path:
                        p = Path(task.output_path)
                        if p.is_file():
                            out_size = p.stat().st_size
                    self.update(
                        task.task_id,
                        status="done",
                        progress=100.0,
                        message="处理完成",
                        output_size_bytes=out_size,
                        finished_at=time.time(),
                    )
            except TaskCancelledError:
                self.update(task.task_id, status="cancelled", message="已取消", finished_at=time.time())
            except Exception as exc:  # noqa: BLE001
                self.update(
                    task.task_id,
                    status="error",
                    error=str(exc),
                    message=f"处理失败: {exc}",
                    finished_at=time.time(),
                )
            finally:
                self.attach_process(task, None)

        self._executor.submit(_runner)

    async def stream_task(self, task_id: str) -> AsyncGenerator[str, None]:
        last_payload = ""
        while True:
            rec = self.get_task(task_id)
            if not rec:
                yield f"data: {json.dumps({'error': 'not_found'}, ensure_ascii=False)}\n\n"
                return
            payload = json.dumps(rec.to_dict(), ensure_ascii=False)
            if payload != last_payload:
                yield f"data: {payload}\n\n"
                last_payload = payload
            if rec.status in {"done", "error", "cancelled"}:
                return
            await asyncio.sleep(0.25)


task_queue = TaskQueue()
