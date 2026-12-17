"""Tests for persistent settings, workspace storage GC, and persistent task history."""

from __future__ import annotations

import json
import os
import time
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.auth import SESSION_HEADER_NAME
from app.core.config import (
    DEFAULT_AUTO_CLEANUP_ENABLED,
    DEFAULT_OUTPUT_RETENTION_DAYS,
    DEFAULT_TASK_HISTORY_LIMIT,
    DEFAULT_TEMP_RETENTION_HOURS,
    DEFAULT_UPLOAD_RETENTION_HOURS,
    config,
)
from app.core.storage_gc import get_storage_summary, run_auto_gc
from app.core.task_queue import TaskQueue, TaskRecord, task_queue
from app.main import app


def _auth_client(port: int = 50210) -> TestClient:
    return TestClient(
        app,
        base_url="http://127.0.0.1",
        client=("127.0.0.1", port),
        headers={SESSION_HEADER_NAME: config.session_token},
    )


def _anon_client(port: int = 50211) -> TestClient:
    return TestClient(
        app,
        base_url="http://127.0.0.1",
        client=("127.0.0.1", port),
    )


def _isolate_config(monkeypatch, tmp_path: Path) -> Path:
    ws = tmp_path / "workspace"
    ws.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(config, "workspace_dir", ws)
    monkeypatch.setattr(config, "custom_output_dir", "")
    monkeypatch.setattr(config, "custom_libreoffice_path", "")
    monkeypatch.setattr(config, "custom_ffmpeg_path", "")
    monkeypatch.setattr(config, "auto_cleanup_enabled", DEFAULT_AUTO_CLEANUP_ENABLED)
    monkeypatch.setattr(config, "upload_retention_hours", DEFAULT_UPLOAD_RETENTION_HOURS)
    monkeypatch.setattr(config, "temp_retention_hours", DEFAULT_TEMP_RETENTION_HOURS)
    monkeypatch.setattr(config, "output_retention_days", DEFAULT_OUTPUT_RETENTION_DAYS)
    monkeypatch.setattr(config, "task_history_limit", DEFAULT_TASK_HISTORY_LIMIT)
    monkeypatch.delenv("OMNI_OUTPUT_DIR", raising=False)
    monkeypatch.delenv("OMNI_LIBREOFFICE_PATH", raising=False)
    monkeypatch.delenv("OMNI_FFMPEG_PATH", raising=False)
    return ws


def _write_aged_file(path: Path, content: bytes, age_seconds: float) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    ts = time.time() - age_seconds
    os.utime(path, (ts, ts))
    return path


# ---------------------------------------------------------------------------
# 1. Persistent Engine Settings
# ---------------------------------------------------------------------------


def test_settings_persistence_partial_updates_and_reload(tmp_path: Path, monkeypatch):
    ws = _isolate_config(monkeypatch, tmp_path)
    custom_out = tmp_path / "custom_exports"
    client = _auth_client()

    # Save full settings via POST /api/v1/settings
    r1 = client.post(
        "/api/v1/settings",
        json={
            "custom_output_dir": str(custom_out),
            "custom_ffmpeg_path": "C:/tools/ffmpeg.exe",
            "auto_cleanup_enabled": False,
            "upload_retention_hours": 48,
            "temp_retention_hours": 12,
            "output_retention_days": 14,
            "task_history_limit": 120,
        },
    )
    assert r1.status_code == 200, r1.text
    health_payload = r1.json()
    assert health_payload["settings"]["custom_output_dir"] == str(custom_out)
    assert health_payload["settings"]["upload_retention_hours"] == 48
    assert health_payload["settings"]["output_retention_days"] == 14
    assert health_payload["settings"]["task_history_limit"] == 120

    # settings.json must exist in workspace_dir
    settings_file = ws / "settings.json"
    assert settings_file.is_file()
    persisted = json.loads(settings_file.read_text(encoding="utf-8"))
    assert persisted["custom_output_dir"] == str(custom_out)
    assert persisted["auto_cleanup_enabled"] is False

    # Empty {} POST must NOT wipe any existing setting
    r_empty = client.post("/api/v1/settings", json={})
    assert r_empty.status_code == 200
    assert r_empty.json()["settings"]["custom_output_dir"] == str(custom_out)
    assert r_empty.json()["settings"]["custom_ffmpeg_path"] == "C:/tools/ffmpeg.exe"
    assert r_empty.json()["settings"]["auto_cleanup_enabled"] is False
    assert r_empty.json()["settings"]["task_history_limit"] == 120

    # Partial update only changes specified field
    r_part = client.post("/api/v1/settings", json={"task_history_limit": 80})
    assert r_part.status_code == 200
    assert r_part.json()["settings"]["task_history_limit"] == 80
    assert r_part.json()["settings"]["custom_output_dir"] == str(custom_out)
    assert r_part.json()["settings"]["upload_retention_hours"] == 48

    # GET /api/v1/settings matches snapshot
    r_get = client.get("/api/v1/settings")
    assert r_get.status_code == 200
    assert r_get.json()["task_history_limit"] == 80
    assert r_get.json()["custom_output_dir"] == str(custom_out)

    # Simulate process restart: wipe in-memory fields and reload from disk
    config.custom_output_dir = ""
    config.custom_ffmpeg_path = ""
    config.auto_cleanup_enabled = True
    config.upload_retention_hours = 24
    config.temp_retention_hours = 6
    config.output_retention_days = 0
    config.task_history_limit = 200

    reloaded = config.load_persisted_settings()
    assert reloaded["custom_output_dir"] == str(custom_out)
    assert reloaded["custom_ffmpeg_path"] == "C:/tools/ffmpeg.exe"
    assert reloaded["auto_cleanup_enabled"] is False
    assert reloaded["upload_retention_hours"] == 48
    assert reloaded["temp_retention_hours"] == 12
    assert reloaded["output_retention_days"] == 14
    assert reloaded["task_history_limit"] == 80

    # Explicit environment variable overrides persisted path on startup load
    env_out = tmp_path / "env_override_outputs"
    monkeypatch.setenv("OMNI_OUTPUT_DIR", str(env_out))
    overridden = config.load_persisted_settings()
    assert overridden["custom_output_dir"] == str(env_out)

    # Validation rejects out-of-range fields
    r_bad = client.post("/api/v1/settings", json={"task_history_limit": 5})
    assert r_bad.status_code == 422


def test_corrupt_settings_file_degrades_safely(tmp_path: Path, monkeypatch):
    ws = _isolate_config(monkeypatch, tmp_path)
    (ws / "settings.json").write_text("{corrupt-json!!!", encoding="utf-8")
    loaded = config.load_persisted_settings()
    assert loaded["upload_retention_hours"] == DEFAULT_UPLOAD_RETENTION_HOURS
    assert loaded["temp_retention_hours"] == DEFAULT_TEMP_RETENTION_HOURS
    assert loaded["output_retention_days"] == DEFAULT_OUTPUT_RETENTION_DAYS
    assert loaded["task_history_limit"] == DEFAULT_TASK_HISTORY_LIMIT


# ---------------------------------------------------------------------------
# 2. Workspace Storage Summary & Safe TTL Garbage Collection
# ---------------------------------------------------------------------------


def test_storage_summary_and_auto_gc_safety_invariants(tmp_path: Path, monkeypatch):
    ws = _isolate_config(monkeypatch, tmp_path)

    # Protected/unmanaged files in workspace root MUST never be touched
    settings_json = ws / "settings.json"
    settings_json.write_text('{"version": 1}\n', encoding="utf-8")
    unrelated_dir = ws / "acceptance-dec10"
    unrelated_file = _write_aged_file(unrelated_dir / "keep.bin", b"U" * 512, age_seconds=3600 * 500)

    # Aged & fresh files in temp, uploads, outputs
    old_temp = _write_aged_file(ws / "temp" / "nested" / "old.png", b"T" * 1000, age_seconds=3600 * 10)
    fresh_temp = _write_aged_file(ws / "temp" / "fresh.png", b"t" * 200, age_seconds=60)

    old_upload = _write_aged_file(ws / "uploads" / "old_up.bin", b"A" * 2000, age_seconds=3600 * 30)
    protected_upload = _write_aged_file(ws / "uploads" / "active_up.bin", b"P" * 300, age_seconds=3600 * 30)
    fresh_upload = _write_aged_file(ws / "uploads" / "fresh_up.bin", b"a" * 400, age_seconds=120)

    old_output = _write_aged_file(ws / "outputs" / "old_out.pdf", b"O" * 4000, age_seconds=86400 * 15)
    fresh_output = _write_aged_file(ws / "outputs" / "fresh_out.pdf", b"o" * 500, age_seconds=300)

    summary = get_storage_summary()
    assert summary["buckets"]["temp"]["files"] == 2
    assert summary["buckets"]["temp"]["bytes"] == 1200
    assert summary["buckets"]["uploads"]["files"] == 3
    assert summary["buckets"]["uploads"]["bytes"] == 2700
    assert summary["buckets"]["outputs"]["files"] == 2
    assert summary["buckets"]["outputs"]["bytes"] == 4500
    assert summary["total_files"] == 7
    assert summary["total_bytes"] == 8400

    # Disabled auto GC performs no deletion
    config.auto_cleanup_enabled = False
    assert run_auto_gc(protected_paths=[protected_upload]) is None
    assert old_temp.exists() and old_upload.exists()

    # Enabled auto GC with default output_retention_days=0 cleans expired temp/uploads only
    config.auto_cleanup_enabled = True
    config.temp_retention_hours = 6
    config.upload_retention_hours = 24
    config.output_retention_days = 0

    rec = run_auto_gc(protected_paths=[protected_upload], trigger="test-auto")
    assert rec is not None
    assert rec["removed_files"] == 2
    assert rec["freed_bytes"] == 3000
    assert rec["skipped_files"] == 1  # protected_upload
    assert not old_temp.exists()
    assert not (ws / "temp" / "nested").exists()  # empty subdir pruned
    assert fresh_temp.exists()
    assert not old_upload.exists()
    assert protected_upload.exists()
    assert fresh_upload.exists()
    assert old_output.exists()  # outputs never auto-deleted when output_retention_days == 0
    assert fresh_output.exists()
    assert settings_json.exists()
    assert unrelated_file.exists()

    # Opt-in output_retention_days=7 deletes expired outputs while keeping fresh outputs
    config.output_retention_days = 7
    rec2 = run_auto_gc(protected_paths=[protected_upload], trigger="test-auto-outputs")
    assert rec2 is not None
    assert rec2["buckets"]["outputs"]["removed_files"] == 1
    assert rec2["buckets"]["outputs"]["freed_bytes"] == 4000
    assert not old_output.exists()
    assert fresh_output.exists()
    assert settings_json.exists()
    assert unrelated_file.exists()


def test_storage_api_routes_auth_cleanup_and_registry_pruning(tmp_path: Path, monkeypatch):
    ws = _isolate_config(monkeypatch, tmp_path)
    client = _auth_client()
    anon = _anon_client()

    # Unauthenticated access MUST be rejected with 401
    assert anon.get("/api/v1/storage/summary").status_code == 401
    assert anon.post("/api/v1/storage/cleanup", json={"targets": ["temp"]}).status_code == 401

    # Upload a real file through API so it enters _FILE_REGISTRY
    up = client.post("/api/v1/files/upload", files=[("files", ("demo.txt", b"hello storage gc"))])
    assert up.status_code == 200
    fid = up.json()["files"][0]["file_id"]

    # Also drop a temp file and an output file (simulating one active task output protected from cleanup)
    temp_file = _write_aged_file(ws / "temp" / "preview.png", b"X" * 640, age_seconds=10)
    active_out = _write_aged_file(ws / "outputs" / "in_progress.pdf", b"R" * 320, age_seconds=10)
    done_out = _write_aged_file(ws / "outputs" / "finished.pdf", b"D" * 800, age_seconds=10)

    running_rec = TaskRecord(
        task_id="activegc0001",
        kind="pdf_merge",
        title="Running Merge",
        status="running",
        output_path=str(active_out),
    )
    with task_queue._lock:
        task_queue._tasks[running_rec.task_id] = running_rec

    try:
        r_sum = client.get("/api/v1/storage/summary")
        assert r_sum.status_code == 200
        body = r_sum.json()
        assert body["buckets"]["temp"]["files"] == 1
        assert body["buckets"]["uploads"]["files"] == 1
        assert body["buckets"]["outputs"]["files"] == 2

        # Empty targets rejected with 400
        assert client.post("/api/v1/storage/cleanup", json={"targets": []}).status_code == 400

        # Clean temp + uploads
        r_clean = client.post("/api/v1/storage/cleanup", json={"targets": ["temp", "uploads"]})
        assert r_clean.status_code == 200
        res = r_clean.json()
        assert res["removed_files"] == 2
        assert res["freed_bytes"] == 640 + len(b"hello storage gc")
        assert not temp_file.exists()
        assert res["summary"]["buckets"]["temp"]["files"] == 0
        assert res["summary"]["buckets"]["uploads"]["files"] == 0

        # Dead file_id must be pruned from registry so /files/verify reports missing
        ver = client.post("/api/v1/files/verify", json={"file_ids": [fid]})
        assert ver.status_code == 200
        assert ver.json()["existing"] == []
        assert ver.json()["missing"] == [fid]

        # Clean outputs MUST skip active_out while removing done_out
        r_out_clean = client.post("/api/v1/storage/cleanup", json={"targets": ["outputs"]})
        assert r_out_clean.status_code == 200
        out_res = r_out_clean.json()
        assert out_res["removed_files"] == 1
        assert out_res["freed_bytes"] == 800
        assert out_res["skipped_files"] == 1
        assert active_out.exists()
        assert not done_out.exists()
    finally:
        with task_queue._lock:
            task_queue._tasks.pop(running_rec.task_id, None)


# ---------------------------------------------------------------------------
# 3. Persistent Task History
# ---------------------------------------------------------------------------


def test_task_history_persistence_sanitization_output_exists_and_limit(tmp_path: Path, monkeypatch):
    ws = _isolate_config(monkeypatch, tmp_path)
    config.task_history_limit = 25

    q1 = TaskQueue(max_workers=2, persist=True)
    out_file = ws / "outputs" / "result_demo.png"
    out_file.parent.mkdir(parents=True, exist_ok=True)

    # Submit a task that populates meta with sensitive keys + oversized OCR text
    t_done = TaskQueue.prepare_task("ocr", "识别发票", output_path=out_file, output_name="result_demo.png")

    def _worker(rec: TaskRecord, staged_out: Path) -> None:
        staged_out.write_bytes(b"PNGDATA12345")
        q1.update(
            rec.task_id,
            meta={
                "password": "top-secret-password",
                "api_token": "tok_123",
                "auth_header": "Bearer abc",
                "ocr_pages": [{"page": 1, "blocks": [1, 2, 3]}],
                "ocr_text": "A" * 5000,
                "pages": 3,
            },
        )

    q1.submit(t_done, _worker)

    deadline = time.time() + 10.0
    while time.time() < deadline:
        cur = q1.get_task(t_done.task_id)
        if cur and cur.status in ("done", "error", "cancelled"):
            break
        time.sleep(0.05)
    assert q1.get_task(t_done.task_id).status == "done"
    assert out_file.is_file()

    history_file = ws / "tasks_history.json"
    assert history_file.is_file()
    saved = json.loads(history_file.read_text(encoding="utf-8"))
    assert len(saved["tasks"]) == 1
    saved_item = saved["tasks"][0]
    assert saved_item["task_id"] == t_done.task_id
    assert "password" not in saved_item["meta"]
    assert "api_token" not in saved_item["meta"]
    assert "auth_header" not in saved_item["meta"]
    assert "ocr_pages" not in saved_item["meta"]
    assert len(saved_item["meta"]["ocr_text"]) == 4096
    assert saved_item["meta"]["ocr_truncated"] is True
    assert saved_item["meta"]["pages"] == 3

    # Inject a simulated crashed non-terminal task into tasks_history.json
    saved["tasks"].append(
        {
            "task_id": "crashed00001",
            "kind": "video_compress",
            "title": "未完成的视频",
            "status": "running",
            "progress": 42.0,
            "message": "转码中...",
            "created_at": time.time() - 60,
        }
    )
    history_file.write_text(json.dumps(saved, ensure_ascii=False), encoding="utf-8")

    # Reload into a brand-new queue (simulating restart)
    q2 = TaskQueue(max_workers=2, persist=True)
    loaded_count = q2.load_history()
    assert loaded_count == 2

    restored_done = q2.get_task(t_done.task_id)
    assert restored_done is not None
    assert restored_done.to_dict()["output_exists"] is True

    restored_crashed = q2.get_task("crashed00001")
    assert restored_crashed is not None
    assert restored_crashed.status == "error"
    assert "中断" in (restored_crashed.error or "")

    # Deleting the output file on disk immediately reflects output_exists=False
    out_file.unlink()
    assert restored_done.to_dict()["output_exists"] is False

    # Enforce history limit truncation (seed 30 terminal tasks, limit=20)
    config.task_history_limit = 20
    base_ts = time.time()
    with q2._lock:
        for idx in range(30):
            tid = f"hist{idx:08d}"
            q2._tasks[tid] = TaskRecord(
                task_id=tid,
                kind="image_compress",
                title=f"Item {idx}",
                status="done",
                progress=100.0,
                created_at=base_ts + idx,
            )
    q2.enforce_history_limit()
    assert len(q2.list_tasks()) == 20
    persisted_after_limit = json.loads(history_file.read_text(encoding="utf-8"))
    assert len(persisted_after_limit["tasks"]) == 20

    # delete_task updates persisted file immediately
    newest_id = q2.list_tasks()[0]["task_id"]
    assert q2.delete_task(newest_id) is True
    persisted_after_del = json.loads(history_file.read_text(encoding="utf-8"))
    assert len(persisted_after_del["tasks"]) == 19
    assert all(item["task_id"] != newest_id for item in persisted_after_del["tasks"])

    # clear_finished empties persisted terminal tasks
    cleared = q2.clear_finished()
    assert cleared == 19
    persisted_after_clear = json.loads(history_file.read_text(encoding="utf-8"))
    assert persisted_after_clear["tasks"] == []

    # Corrupt history file degrades safely
    history_file.write_text("not valid json", encoding="utf-8")
    q3 = TaskQueue(max_workers=1, persist=True)
    assert q3.load_history() == 0
