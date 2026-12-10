"""Thread-safe batch task queue with real-time SSE progress streaming, real metrics, and cancellation."""

from __future__ import annotations

import asyncio
import json
import subprocess
import tempfile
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
    cancel_cleanup: Optional[Callable[[], None]] = field(default=None, repr=False)
    ocr_detail: Optional[Dict[str, Any]] = field(default=None, repr=False)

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

    @staticmethod
    def prepare_task(
        kind: str,
        title: str,
        output_path: Optional[Path] = None,
        output_name: Optional[str] = None,
        input_size_bytes: Optional[int] = None,
    ) -> TaskRecord:
        task_id = uuid.uuid4().hex[:12]
        return TaskRecord(
            task_id=task_id,
            kind=kind,
            title=title,
            output_path=str(output_path) if output_path else None,
            output_name=output_name,
            input_size_bytes=input_size_bytes,
        )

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
            if rec.cancel_event.is_set() and "status" not in kwargs:
                return rec
            for k, v in kwargs.items():
                if hasattr(rec, k):
                    setattr(rec, k, v)
            rec.updated_at = time.time()
            self._version += 1
            return rec

    def check_cancelled(self, task: TaskRecord) -> None:
        if task.cancel_event.is_set():
            raise TaskCancelledError("任务已被用户取消")

    def attach_process(
        self,
        task: TaskRecord,
        proc: Optional[subprocess.Popen],
        cancel_cleanup: Optional[Callable[[], None]] = None,
    ) -> None:
        with self._lock:
            task.active_process = proc
            task.cancel_cleanup = cancel_cleanup
            cancelled = task.cancel_event.is_set()
        if cancelled:
            if proc is not None:
                kill_process_tree(proc)
            if cancel_cleanup is not None:
                try:
                    cancel_cleanup()
                except Exception:  # noqa: BLE001
                    pass

    def cancel_task(self, task_id: str) -> bool:
        with self._lock:
            rec = self._tasks.get(task_id)
            if not rec:
                return False
            if rec.status in {"done", "error", "cancelled"} or rec.cancel_event.is_set():
                return True
            rec.cancel_event.set()
            if rec.status == "queued":
                self.update(task_id, status="cancelled", message="已取消", finished_at=time.time())
                return True
            rec.message = "正在取消并清理临时文件..."
            rec.updated_at = time.time()
            proc = rec.active_process
            cleanup_cb = rec.cancel_cleanup
            self._version += 1

        if proc and proc.poll() is None:
            kill_process_tree(proc)
        if cleanup_cb is not None:
            try:
                cleanup_cb()
            except Exception:  # noqa: BLE001
                pass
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

    def submit(self, task: TaskRecord, fn: Callable[[TaskRecord, Path], None]) -> None:
        if task.output_path is None:
            raise ValueError("任务缺少输出路径")
        output = Path(task.output_path)

        def _runner() -> None:
            with self._lock:
                if task.cancel_event.is_set():
                    return
                self.update(
                    task.task_id,
                    status="running",
                    progress=5.0,
                    message="正在启动处理引擎...",
                    started_at=time.time(),
                )
            temporary = None
            try:
                self.check_cancelled(task)
                with tempfile.NamedTemporaryFile(
                    dir=output.parent, prefix=".omni-", suffix=output.suffix, delete=False
                ) as staged:
                    temporary = Path(staged.name)
                fn(task, temporary)
                output_size = temporary.stat().st_size
                if not output_size:
                    raise ValueError("处理未生成有效文件")
                with self._lock:
                    self.check_cancelled(task)
                    temporary.replace(output)
                    self.update(
                        task.task_id,
                        status="done",
                        progress=100.0,
                        message="处理完成",
                        output_size_bytes=output_size,
                        finished_at=time.time(),
                    )
                return
            except Exception as exc:  # noqa: BLE001
                cancelled = isinstance(exc, TaskCancelledError)
                error = str(exc)

            if temporary is not None:
                try:
                    temporary.unlink(missing_ok=True)
                except OSError:
                    with self._lock:
                        self.update(
                            task.task_id, status="error", error="临时文件清理失败",
                            message="临时文件清理失败，请检查输出目录权限或占用情况", finished_at=time.time(),
                        )
                    return

            with self._lock:
                if task.cancel_event.is_set() or cancelled:
                    self.update(task.task_id, status="cancelled", message="已取消", finished_at=time.time())
                else:
                    self.update(
                        task.task_id, status="error", error=error,
                        message=f"处理失败: {error}", finished_at=time.time(),
                    )

        with self._lock:
            self._executor.submit(_runner)
            self._tasks[task.task_id] = task
            self._version += 1

    def submit_batch(self, jobs: list[tuple[TaskRecord, Callable[[TaskRecord, Path], None]]]) -> list[dict]:
        with self._lock:
            # Workers acquire this lock before starting, so a scheduling failure
            # can discard the whole batch before any worker touches a file.
            try:
                for task, job in jobs:
                    self.submit(task, job)
            except Exception:
                for task, _ in jobs:
                    task.cancel_event.set()
                    self._tasks.pop(task.task_id, None)
                raise
            return [task.to_dict() for task, _ in jobs]

    async def stream_task(self, task_id: str) -> AsyncGenerator[str, None]:
        last_payload = ""
        while True:
            with self._lock:
                rec = self._tasks.get(task_id)
                snapshot = rec.to_dict() if rec is not None else None
            if snapshot is None:
                yield f"data: {json.dumps({'error': 'not_found'}, ensure_ascii=False)}\n\n"
                return
            payload = json.dumps(snapshot, ensure_ascii=False)
            if payload != last_payload:
                yield f"data: {payload}\n\n"
                last_payload = payload
            if snapshot["status"] in {"done", "error", "cancelled"}:
                return
            await asyncio.sleep(0.25)


task_queue = TaskQueue()
