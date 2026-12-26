"""Workspace storage inspection and safe TTL garbage collection for uploads, temp cache, and outputs."""

from __future__ import annotations

import os
import threading
import time
from pathlib import Path
from typing import Any, Callable, Iterable, Literal, Sequence

from app.core.config import config

StorageBucketName = Literal["temp", "uploads", "outputs"]

_BUCKET_LABELS: dict[StorageBucketName, str] = {
    "temp": "预览与临时缓存",
    "uploads": "上传暂存区",
    "outputs": "处理成品目录",
}

_GC_LOCK = threading.RLock()
_LAST_GC_INFO: dict[str, Any] | None = None


def _resolve_bucket_dir(bucket: StorageBucketName) -> Path:
    if bucket == "temp":
        return (config.workspace_dir / "temp").resolve()
    if bucket == "uploads":
        return (config.workspace_dir / "uploads").resolve()
    if bucket == "outputs":
        if config.custom_output_dir and not config.is_cloud_mode:
            return Path(config.custom_output_dir).expanduser().resolve()
        return (config.workspace_dir / "outputs").resolve()
    raise ValueError(f"Unknown storage bucket: {bucket}")


def _is_within(child: Path, root: Path) -> bool:
    try:
        child.resolve().relative_to(root.resolve())
        return True
    except (OSError, ValueError):
        return False


def _scan_bucket_dir(root: Path) -> tuple[int, int]:
    """Return (file_count, total_bytes) safely without following symlinks outside root."""
    if not root.is_dir():
        return 0, 0
    files = 0
    total_bytes = 0
    for dirpath, _dirnames, filenames in os.walk(root, followlinks=False):
        base = Path(dirpath)
        for name in filenames:
            p = base / name
            try:
                if p.is_symlink():
                    continue
                st = p.stat()
                files += 1
                total_bytes += int(st.st_size)
            except OSError:
                continue
    return files, total_bytes


def get_storage_summary() -> dict[str, Any]:
    """Return real-time disk usage across managed workspace buckets plus active GC policy."""
    buckets: dict[str, Any] = {}
    total_files = 0
    total_bytes = 0
    for name in ("temp", "uploads", "outputs"):
        b_dir = _resolve_bucket_dir(name)
        count, size = _scan_bucket_dir(b_dir)
        buckets[name] = {
            "path": str(b_dir),
            "label": _BUCKET_LABELS[name],
            "files": count,
            "bytes": size,
        }
        total_files += count
        total_bytes += size

    with _GC_LOCK:
        last_gc = dict(_LAST_GC_INFO) if _LAST_GC_INFO is not None else None

    return {
        "workspace_dir": str(config.workspace_dir.resolve()),
        "total_files": total_files,
        "total_bytes": total_bytes,
        "buckets": buckets,
        "policy": {
            "auto_cleanup_enabled": bool(config.auto_cleanup_enabled),
            "upload_retention_hours": int(config.upload_retention_hours),
            "temp_retention_hours": int(config.temp_retention_hours),
            "output_retention_days": int(config.output_retention_days),
            "task_history_limit": int(config.task_history_limit),
        },
        "last_gc": last_gc,
    }


def _prune_empty_subdirs(root: Path) -> None:
    if not root.is_dir():
        return
    for dirpath, _dirnames, _filenames in os.walk(root, topdown=False, followlinks=False):
        p = Path(dirpath)
        if p.resolve() == root.resolve():
            continue
        try:
            if not any(p.iterdir()):
                p.rmdir()
        except OSError:
            continue


def _cleanup_directory(
    root: Path,
    *,
    older_than_seconds: float,
    protected_paths: set[Path],
    now: float,
) -> tuple[int, int, int]:
    """Delete files inside a directory root older than threshold without following symlinks."""
    if not root.is_dir():
        return 0, 0, 0

    removed = 0
    freed = 0
    skipped = 0
    cutoff = now - max(0.0, float(older_than_seconds))

    for dirpath, _dirnames, filenames in os.walk(root, topdown=False, followlinks=False):
        base = Path(dirpath)
        for name in filenames:
            candidate = base / name
            try:
                if candidate.is_symlink():
                    skipped += 1
                    continue
                resolved = candidate.resolve(strict=True)
                if not _is_within(resolved, root):
                    skipped += 1
                    continue
                if resolved in protected_paths:
                    skipped += 1
                    continue
                st = resolved.stat()
                if older_than_seconds > 0 and st.st_mtime > cutoff:
                    continue
                size = int(st.st_size)
                resolved.unlink()
                removed += 1
                freed += size
            except OSError:
                skipped += 1
                continue

    _prune_empty_subdirs(root)
    return removed, freed, skipped


def _cleanup_single_bucket(
    bucket: StorageBucketName,
    *,
    older_than_seconds: float,
    protected_paths: set[Path],
    now: float,
) -> tuple[int, int, int]:
    """Delete files in a single managed bucket older than threshold.

    Returns (removed_files, freed_bytes, skipped_files).
    """
    return _cleanup_directory(
        _resolve_bucket_dir(bucket),
        older_than_seconds=older_than_seconds,
        protected_paths=protected_paths,
        now=now,
    )


def cleanup_owner_storage(
    owner_id: str,
    *,
    protected_paths: Iterable[Path] = (),
) -> dict[str, int]:
    """Safely purge uploads and outputs belonging strictly to a single owner_id."""
    protected_set: set[Path] = set()
    for p in protected_paths:
        try:
            protected_set.add(Path(p).resolve())
        except OSError:
            continue

    now = time.time()
    total_removed = 0
    total_freed = 0
    total_skipped = 0
    roots = [
        config.uploads_dir_for(owner_id).resolve(),
        config.outputs_dir_for(owner_id).resolve(),
    ]
    with _GC_LOCK:
        for root in roots:
            rem, freed, skipped = _cleanup_directory(
                root,
                older_than_seconds=0.0,
                protected_paths=protected_set,
                now=now,
            )
            total_removed += rem
            total_freed += freed
            total_skipped += skipped
    return {
        "removed_files": total_removed,
        "freed_bytes": total_freed,
        "skipped_files": total_skipped,
    }


def run_storage_cleanup(
    targets: Sequence[StorageBucketName],
    *,
    older_than_hours: float = 0.0,
    protected_paths: Iterable[Path] = (),
    trigger: str = "manual",
    on_cleanup_done: Callable[[list[StorageBucketName]], None] | None = None,
) -> dict[str, Any]:
    """Clean one or more managed storage buckets safely and return exact reclaimed stats."""
    valid_targets: list[StorageBucketName] = []
    for t in targets:
        if t in _BUCKET_LABELS and t not in valid_targets:
            valid_targets.append(t)

    protected_set: set[Path] = set()
    for p in protected_paths:
        try:
            protected_set.add(Path(p).resolve())
        except OSError:
            continue

    now = time.time()
    older_sec = max(0.0, float(older_than_hours)) * 3600.0
    per_bucket: dict[str, dict[str, int]] = {}
    total_removed = 0
    total_freed = 0
    total_skipped = 0

    with _GC_LOCK:
        for bucket in valid_targets:
            rem, freed, skipped = _cleanup_single_bucket(
                bucket,
                older_than_seconds=older_sec,
                protected_paths=protected_set,
                now=now,
            )
            per_bucket[bucket] = {
                "removed_files": rem,
                "freed_bytes": freed,
                "skipped_files": skipped,
            }
            total_removed += rem
            total_freed += freed
            total_skipped += skipped

        if on_cleanup_done is not None and valid_targets:
            try:
                on_cleanup_done(valid_targets)
            except Exception:  # noqa: BLE001
                pass

        record = {
            "ran_at": now,
            "trigger": trigger,
            "targets": list(valid_targets),
            "removed_files": total_removed,
            "freed_bytes": total_freed,
            "skipped_files": total_skipped,
            "buckets": per_bucket,
        }
        global _LAST_GC_INFO
        _LAST_GC_INFO = record

    return {
        **record,
        "summary": get_storage_summary(),
    }


def run_auto_gc(
    *,
    protected_paths: Iterable[Path] = (),
    trigger: str = "auto",
    on_cleanup_done: Callable[[list[StorageBucketName]], None] | None = None,
) -> dict[str, Any] | None:
    """Execute policy-driven automatic TTL sweep across temp, uploads, and (if opted in / cloud) outputs."""
    if not config.is_cloud_mode and not config.auto_cleanup_enabled:
        return None

    protected_set: set[Path] = set()
    for p in protected_paths:
        try:
            protected_set.add(Path(p).resolve())
        except OSError:
            continue

    now = time.time()
    if config.is_cloud_mode:
        cloud_ttl_sec = float(config.cloud_retention_minutes) * 60.0
        plan: list[tuple[StorageBucketName, float]] = [
            ("temp", cloud_ttl_sec),
            ("uploads", cloud_ttl_sec),
            ("outputs", cloud_ttl_sec),
        ]
    else:
        plan = [
            ("temp", float(config.temp_retention_hours) * 3600.0),
            ("uploads", float(config.upload_retention_hours) * 3600.0),
        ]
        if int(config.output_retention_days) > 0:
            plan.append(("outputs", float(config.output_retention_days) * 86400.0))

    per_bucket: dict[str, dict[str, int]] = {}
    total_removed = 0
    total_freed = 0
    total_skipped = 0
    cleaned_targets: list[StorageBucketName] = []

    with _GC_LOCK:
        for bucket, ttl_sec in plan:
            rem, freed, skipped = _cleanup_single_bucket(
                bucket,
                older_than_seconds=ttl_sec,
                protected_paths=protected_set,
                now=now,
            )
            cleaned_targets.append(bucket)
            per_bucket[bucket] = {
                "removed_files": rem,
                "freed_bytes": freed,
                "skipped_files": skipped,
            }
            total_removed += rem
            total_freed += freed
            total_skipped += skipped

        if on_cleanup_done is not None and cleaned_targets:
            try:
                on_cleanup_done(cleaned_targets)
            except Exception:  # noqa: BLE001
                pass

        record = {
            "ran_at": now,
            "trigger": trigger,
            "targets": cleaned_targets,
            "removed_files": total_removed,
            "freed_bytes": total_freed,
            "skipped_files": total_skipped,
            "buckets": per_bucket,
        }
        global _LAST_GC_INFO
        _LAST_GC_INFO = record

    return record
