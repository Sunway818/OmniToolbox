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

from app.core.config import atomic_write_json, config
from app.core.context import DEFAULT_DESKTOP_OWNER, get_current_owner_id
from app.core.proc_utils import kill_process_tree

_TERMINAL_STATUSES = {"done", "error", "cancelled"}
_SENSITIVE_KEY_MARKERS = ("password", "token", "secret", "cookie", "auth")
_PERSISTED_OCR_TEXT_CAP = 4096


def _sanitize_persisted_meta(meta: Dict[str, Any]) -> Dict[str, Any]:
    """Strip secrets and bound oversized preview payloads before persisting task history."""
    cleaned: Dict[str, Any] = {}
    for k, v in (meta or {}).items():
        key_l = str(k).lower()
        if any(marker in key_l for marker in _SENSITIVE_KEY_MARKERS):
            continue
        if k == "ocr_pages":
            continue
        if k == "ocr_text" and isinstance(v, str):
            cleaned[k] = v[:_PERSISTED_OCR_TEXT_CAP]
            if len(v) > _PERSISTED_OCR_TEXT_CAP:
                cleaned["ocr_truncated"] = True
            continue
        if isinstance(v, (str, int, float, bool)) or v is None:
            cleaned[k] = v
    return cleaned


class TaskCancelledError(Exception):
    """Raised when a running task is cancelled by the user."""


class TaskLimitExceededError(Exception):
    """Raised when a cloud user exceeds the concurrent active task quota."""


@dataclass
class TaskRecord:
    task_id: str
    kind: str
    title: str
    owner_id: str = DEFAULT_DESKTOP_OWNER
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
    allow_empty_output: bool = field(default=False, repr=False)
    completion_message: Optional[str] = field(default=None, repr=False)

    def to_dict(self) -> Dict[str, Any]:
        elapsed_sec: Optional[float] = None
        if self.started_at is not None and self.finished_at is not None:
            elapsed_sec = round(max(0.01, self.finished_at - self.started_at), 2)
        output_exists: Optional[bool] = None
        if self.status == "done" and self.output_path:
            try:
                output_exists = Path(self.output_path).is_file()
            except OSError:
                output_exists = False
        hide_host_paths = config.is_cloud_mode
        return {
            "task_id": self.task_id,
            "kind": self.kind,
            "title": self.title,
            "status": self.status,
            "progress": round(float(self.progress), 1),
            "message": self.message,
            "output_path": None if hide_host_paths else self.output_path,
            "output_name": self.output_name,
            "output_dir": None if hide_host_paths else (str(Path(self.output_path).parent) if self.output_path else None),
            "output_exists": output_exists,
            "input_size_bytes": self.input_size_bytes,
            "output_size_bytes": self.output_size_bytes,
            "elapsed_sec": elapsed_sec,
            "error": self.error,
            "meta": self.meta,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }

    def to_persisted_dict(self) -> Dict[str, Any]:
        return {
            "task_id": self.task_id,
            "kind": self.kind,
            "title": self.title,
            "status": self.status,
            "progress": round(float(self.progress), 1),
            "message": self.message,
            "output_path": self.output_path,
            "output_name": self.output_name,
            "input_size_bytes": self.input_size_bytes,
            "output_size_bytes": self.output_size_bytes,
            "error": self.error,
            "meta": _sanitize_persisted_meta(self.meta),
            "created_at": self.created_at,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "updated_at": self.updated_at,
        }

    @classmethod
    def from_persisted_dict(cls, raw: Dict[str, Any]) -> Optional["TaskRecord"]:
        task_id = raw.get("task_id")
        kind = raw.get("kind")
        title = raw.get("title")
        if not isinstance(task_id, str) or not task_id.strip():
            return None
        if not isinstance(kind, str) or not isinstance(title, str):
            return None
        status = str(raw.get("status") or "error")
        error = raw.get("error") if isinstance(raw.get("error"), str) else None
        message = str(raw.get("message") or "")
        if status not in _TERMINAL_STATUSES:
            status = "error"
            error = error or "应用异常关闭，任务已中断"
            message = error
        now = time.time()
        created_at = float(raw["created_at"]) if isinstance(raw.get("created_at"), (int, float)) else now
        updated_at = float(raw["updated_at"]) if isinstance(raw.get("updated_at"), (int, float)) else created_at
        started_at = float(raw["started_at"]) if isinstance(raw.get("started_at"), (int, float)) else None
        finished_at = float(raw["finished_at"]) if isinstance(raw.get("finished_at"), (int, float)) else None
        meta = raw.get("meta") if isinstance(raw.get("meta"), dict) else {}
        return cls(
            task_id=task_id.strip(),
            kind=kind,
            title=title,
            status=status,
            progress=float(raw.get("progress") or (100.0 if status == "done" else 0.0)),
            message=message,
            output_path=raw.get("output_path") if isinstance(raw.get("output_path"), str) else None,
            output_name=raw.get("output_name") if isinstance(raw.get("output_name"), str) else None,
            input_size_bytes=int(raw["input_size_bytes"]) if isinstance(raw.get("input_size_bytes"), int) else None,
            output_size_bytes=int(raw["output_size_bytes"]) if isinstance(raw.get("output_size_bytes"), int) else None,
            error=error,
            meta=_sanitize_persisted_meta(meta),
            created_at=created_at,
            started_at=started_at,
            finished_at=finished_at,
            updated_at=updated_at,
        )


class TaskQueue:
    def __init__(self, max_workers: int | None = None, persist: bool = False) -> None:
        self._lock = threading.RLock()
        self._tasks: Dict[str, TaskRecord] = {}
        self._executor = ThreadPoolExecutor(
            max_workers=max_workers or config.max_workers,
            thread_name_prefix="omni-worker",
        )
        self._version = 0
        self._persist = persist

    @staticmethod
    def prepare_task(
        kind: str,
        title: str,
        output_path: Optional[Path] = None,
        output_name: Optional[str] = None,
        input_size_bytes: Optional[int] = None,
        owner_id: Optional[str] = None,
    ) -> TaskRecord:
        task_id = uuid.uuid4().hex[:12]
        return TaskRecord(
            task_id=task_id,
            kind=kind,
            title=title,
            owner_id=owner_id or get_current_owner_id(),
            output_path=str(output_path) if output_path else None,
            output_name=output_name,
            input_size_bytes=input_size_bytes,
        )

    @staticmethod
    def _owner_matches(rec: TaskRecord, owner_id: Optional[str]) -> bool:
        if not config.is_cloud_mode:
            return True
        effective_owner = owner_id or get_current_owner_id()
        return rec.owner_id == effective_owner

    def get_task(self, task_id: str, owner_id: Optional[str] = None) -> Optional[TaskRecord]:
        with self._lock:
            rec = self._tasks.get(task_id)
            if rec is None or not self._owner_matches(rec, owner_id):
                return None
            return rec

    def list_tasks(self, owner_id: Optional[str] = None) -> List[Dict[str, Any]]:
        with self._lock:
            ordered = sorted(
                (t for t in self._tasks.values() if self._owner_matches(t, owner_id)),
                key=lambda t: t.created_at,
                reverse=True,
            )
            return [t.to_dict() for t in ordered]

    def prune_expired_cloud_tasks(self, max_age_seconds: float) -> int:
        """Drop expired terminal task records in cloud mode to bound memory."""
        cutoff = time.time() - max(60.0, float(max_age_seconds))
        with self._lock:
            expired = [
                tid
                for tid, rec in self._tasks.items()
                if rec.status in _TERMINAL_STATUSES and (rec.finished_at or rec.updated_at) < cutoff
            ]
            for tid in expired:
                self._tasks.pop(tid, None)
            if expired:
                self._version += 1
            return len(expired)

    def active_protected_paths(self) -> List[Path]:
        """Return output paths belonging to queued/running tasks so GC never deletes them."""
        paths: List[Path] = []
        with self._lock:
            for rec in self._tasks.values():
                if rec.status not in _TERMINAL_STATUSES and rec.output_path:
                    paths.append(Path(rec.output_path))
        return paths

    def _trim_terminal_history_locked(self) -> None:
        limit = max(20, int(config.task_history_limit))
        terminal = sorted(
            (rec for rec in self._tasks.values() if rec.status in _TERMINAL_STATUSES),
            key=lambda t: t.created_at,
            reverse=True,
        )
        for overflow in terminal[limit:]:
            self._tasks.pop(overflow.task_id, None)

    def _save_history_locked(self) -> None:
        if not self._persist or config.is_cloud_mode:
            return
        self._trim_terminal_history_locked()
        terminal = sorted(
            (rec for rec in self._tasks.values() if rec.status in _TERMINAL_STATUSES),
            key=lambda t: t.created_at,
            reverse=True,
        )
        payload = {
            "version": 1,
            "saved_at": time.time(),
            "tasks": [rec.to_persisted_dict() for rec in terminal],
        }
        try:
            atomic_write_json(config.task_history_file, payload)
        except OSError:
            pass

    def load_history(self, replace: bool = False) -> int:
        """Restore persisted terminal task records from workspace_dir/tasks_history.json."""
        path = config.task_history_file
        if not path.is_file():
            if replace:
                with self._lock:
                    self._tasks = {
                        tid: rec for tid, rec in self._tasks.items() if rec.status not in _TERMINAL_STATUSES
                    }
            return 0
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            return 0
        raw_tasks = raw.get("tasks") if isinstance(raw, dict) else None
        if not isinstance(raw_tasks, list):
            return 0

        loaded = 0
        with self._lock:
            if replace:
                self._tasks = {
                    tid: rec for tid, rec in self._tasks.items() if rec.status not in _TERMINAL_STATUSES
                }
            for item in raw_tasks:
                if not isinstance(item, dict):
                    continue
                rec = TaskRecord.from_persisted_dict(item)
                if rec is None or rec.task_id in self._tasks:
                    continue
                self._tasks[rec.task_id] = rec
                loaded += 1
            self._trim_terminal_history_locked()
            self._version += 1
        return loaded

    def enforce_history_limit(self) -> None:
        with self._lock:
            self._trim_terminal_history_locked()
            self._save_history_locked()

    def update(self, task_id: str, **kwargs: Any) -> Optional[TaskRecord]:
        with self._lock:
            rec = self._tasks.get(task_id)
            if not rec:
                return None
            if rec.cancel_event.is_set() and "status" not in kwargs:
                return rec
            prev_status = rec.status
            for k, v in kwargs.items():
                if hasattr(rec, k):
                    setattr(rec, k, v)
            rec.updated_at = time.time()
            self._version += 1
            if rec.status in _TERMINAL_STATUSES and (prev_status not in _TERMINAL_STATUSES or "status" in kwargs):
                self._save_history_locked()
            return rec

    def check_cancelled(self, task: TaskRecord) -> None:
        if task.cancel_event.is_set():
            raise TaskCancelledError("任务已被用户取消")

    def mark_empty_output_allowed(self, task: TaskRecord) -> None:
        """Explicitly allow a verified 0-byte output file for this specific task only."""
        with self._lock:
            task.allow_empty_output = True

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

    def cancel_task(self, task_id: str, owner_id: Optional[str] = None) -> bool:
        with self._lock:
            rec = self._tasks.get(task_id)
            if not rec or not self._owner_matches(rec, owner_id):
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

    def delete_task(self, task_id: str, owner_id: Optional[str] = None) -> bool:
        with self._lock:
            rec = self._tasks.get(task_id)
            if not rec or not self._owner_matches(rec, owner_id) or rec.status not in {"done", "error", "cancelled"}:
                return False
            del self._tasks[task_id]
            self._version += 1
            self._save_history_locked()
            return True

    def clear_finished(self, owner_id: Optional[str] = None) -> int:
        with self._lock:
            to_delete = [
                tid
                for tid, rec in self._tasks.items()
                if rec.status in {"done", "error", "cancelled"} and self._owner_matches(rec, owner_id)
            ]
            for tid in to_delete:
                del self._tasks[tid]
            self._version += 1
            self._save_history_locked()
            return len(to_delete)

    def _active_count_for_owner_locked(self, owner_id: str) -> int:
        return sum(
            1
            for rec in self._tasks.values()
            if rec.owner_id == owner_id and rec.status not in _TERMINAL_STATUSES
        )

    def _enforce_owner_quota_locked(self, owner_id: str, adding: int) -> None:
        if not config.is_cloud_mode:
            return
        limit = max(1, int(config.cloud_max_active_tasks_per_owner))
        active = self._active_count_for_owner_locked(owner_id)
        if active + adding > limit:
            raise TaskLimitExceededError(
                f"当前同时处理任务已达上限（最多 {limit} 个），请等待现有任务完成后再试"
            )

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
                if not temporary.is_file():
                    raise ValueError("处理未生成有效文件")
                output_size = temporary.stat().st_size
                with self._lock:
                    allow_empty = task.allow_empty_output
                if output_size == 0 and not allow_empty:
                    raise ValueError("处理未生成有效文件")
                with self._lock:
                    self.check_cancelled(task)
                    temporary.replace(output)
                    self.update(
                        task.task_id,
                        status="done",
                        progress=100.0,
                        message=task.completion_message or "处理完成",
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
            self._enforce_owner_quota_locked(task.owner_id, 1)
            self._executor.submit(_runner)
            self._tasks[task.task_id] = task
            self._version += 1

    def submit_batch(self, jobs: list[tuple[TaskRecord, Callable[[TaskRecord, Path], None]]]) -> list[dict]:
        with self._lock:
            if jobs:
                self._enforce_owner_quota_locked(jobs[0][0].owner_id, len(jobs))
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

    async def stream_task(self, task_id: str, owner_id: Optional[str] = None) -> AsyncGenerator[str, None]:
        last_payload = ""
        while True:
            with self._lock:
                rec = self._tasks.get(task_id)
                if rec is not None and not self._owner_matches(rec, owner_id):
                    rec = None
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


task_queue = TaskQueue(persist=True)
