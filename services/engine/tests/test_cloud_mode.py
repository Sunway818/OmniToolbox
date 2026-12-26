"""Comprehensive cloud-mode multi-user isolation, security lockdown, quota, and GC tests."""

from __future__ import annotations

import io
import os
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.core.auth import CLOUD_SESSION_COOKIE_NAME, cloud_auth, cloud_rate_limiter
from app.core.config import config
from app.core.storage_gc import run_auto_gc
from app.core.task_queue import task_queue
from app.main import app


def _enable_cloud(monkeypatch: pytest.MonkeyPatch, **overrides) -> None:
    monkeypatch.setattr(config, "deploy_mode", "cloud")
    monkeypatch.setattr(config, "host", "0.0.0.0")
    monkeypatch.setattr(config, "cloud_secret", "test-cloud-secret-key-0123456789abcdef")
    monkeypatch.setattr(config, "proxy_headers", True)
    monkeypatch.setattr(config, "cloud_max_file_mb", overrides.get("max_file_mb", 100))
    monkeypatch.setattr(config, "cloud_max_batch_mb", overrides.get("max_batch_mb", 200))
    monkeypatch.setattr(
        config,
        "cloud_max_active_tasks_per_owner",
        overrides.get("max_active_tasks", 4),
    )
    monkeypatch.setattr(config, "cloud_retention_minutes", overrides.get("retention_minutes", 60))
    monkeypatch.setattr(config, "cloud_rate_limit_rpm", overrides.get("rate_limit_rpm", 120))
    cloud_rate_limiter.clear()


def _cloud_client(host: str = "tools.example.com", client_ip: str = "203.0.113.10") -> TestClient:
    return TestClient(
        app,
        base_url=f"https://{host}",
        client=(client_ip, 54321),
        headers={"X-Forwarded-Proto": "https"},
    )


def _png_bytes(color: tuple[int, int, int] = (32, 128, 220)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 48), color).save(buf, format="PNG")
    return buf.getvalue()


def _wait_task(client: TestClient, task_id: str, timeout: float = 20.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        r = client.get(f"/api/v1/tasks/{task_id}")
        assert r.status_code == 200
        rec = r.json()
        if rec["status"] in ("done", "error", "cancelled"):
            return rec
        time.sleep(0.05)
    raise TimeoutError(f"Task {task_id} timed out")


def test_cloud_health_cookie_auto_issuance_and_redaction(monkeypatch: pytest.MonkeyPatch):
    _enable_cloud(monkeypatch)
    client = _cloud_client()

    # /healthz works without minting a guest cookie
    hz = client.get("/healthz")
    assert hz.status_code == 200
    assert hz.json() == {"status": "ok", "deploy_mode": "cloud"}
    assert CLOUD_SESSION_COOKIE_NAME not in hz.cookies

    # First /api/v1/health call auto-mints an HttpOnly Secure signed guest cookie
    r = client.get("/api/v1/health")
    assert r.status_code == 200
    body = r.json()
    assert body["deploy_mode"] == "cloud"
    assert body["output_dir"] == ""
    assert "settings" not in body
    assert body["dependencies"]["ffmpeg"]["path"] is None
    assert body["dependencies"]["libreoffice"]["path"] is None
    assert body["cloud_limits"]["max_file_mb"] == 100
    assert body["cloud_limits"]["retention_minutes"] == 60

    set_cookie = r.headers.get("set-cookie") or ""
    assert f"{CLOUD_SESSION_COOKIE_NAME}=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "Secure" in set_cookie
    assert "SameSite=Lax" in set_cookie

    first_cookie = client.cookies.get(CLOUD_SESSION_COOKIE_NAME)
    assert first_cookie is not None
    verified = cloud_auth.verify_token(first_cookie)
    assert verified is not None
    assert verified[0].startswith("guest:")

    # Subsequent call reuses the exact same guest cookie without re-issuing
    r2 = client.get("/api/v1/auth/status")
    assert r2.status_code == 200
    assert r2.json() == {"authenticated": True, "deploy_mode": "cloud", "owner_kind": "guest"}
    assert "set-cookie" not in r2.headers


def test_cloud_origin_csrf_protection(monkeypatch: pytest.MonkeyPatch):
    _enable_cloud(monkeypatch)
    monkeypatch.setattr(config, "allowed_origins_raw", "https://trusted.partner.com")
    client = _cloud_client(host="tools.example.com")

    # Same-origin allowed
    ok_same = client.get("/api/v1/health", headers={"Origin": "https://tools.example.com"})
    assert ok_same.status_code == 200

    # Configured allowlisted origin allowed
    ok_partner = client.get("/api/v1/health", headers={"Origin": "https://trusted.partner.com"})
    assert ok_partner.status_code == 200

    # Foreign origin rejected with 403
    evil = client.post(
        "/api/v1/storage/clear-mine",
        headers={"Origin": "https://evil.attacker.invalid"},
    )
    assert evil.status_code == 403


def test_cloud_desktop_only_routes_blocked(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    _enable_cloud(monkeypatch)
    client = _cloud_client()
    sample = tmp_path / "secret.txt"
    sample.write_text("top-secret", encoding="utf-8")

    assert client.post("/api/v1/files/register-local", json={"paths": [str(sample)]}).status_code == 403
    assert client.get("/api/v1/settings").status_code == 403
    assert client.post("/api/v1/settings", json={"custom_output_dir": str(tmp_path)}).status_code == 403
    assert client.get("/api/v1/storage/summary").status_code == 403
    assert client.post("/api/v1/storage/cleanup", json={"targets": ["uploads"]}).status_code == 403
    assert client.post("/api/v1/plugins/reload").status_code == 403
    assert client.get("/api/v1/plugins/diagnostics").status_code == 403
    assert client.post("/api/v1/plugins/any/enable").status_code == 403
    assert client.post("/api/v1/plugins/any/disable").status_code == 403
    assert client.post("/api/v1/auth/ticket", json={"path_prefix": "/api/v1/tasks/0123456789ab/raw"}).status_code == 403


def test_cloud_strict_multi_user_isolation_and_clear_mine(monkeypatch: pytest.MonkeyPatch):
    _enable_cloud(monkeypatch)
    guest_a = _cloud_client(client_ip="198.51.100.1")
    guest_b = _cloud_client(client_ip="198.51.100.2")

    # Guest A uploads an image and runs image compression
    up_a = guest_a.post(
        "/api/v1/files/upload",
        files=[("files", ("a_photo.png", _png_bytes((10, 120, 200)), "image/png"))],
    )
    assert up_a.status_code == 200
    fid_a = up_a.json()["files"][0]["file_id"]

    # Guest B uploads its own image
    up_b = guest_b.post(
        "/api/v1/files/upload",
        files=[("files", ("b_photo.png", _png_bytes((200, 80, 30)), "image/png"))],
    )
    assert up_b.status_code == 200
    fid_b = up_b.json()["files"][0]["file_id"]

    # Guest B cannot inspect, download, verify, or process Guest A's file
    assert guest_b.get(f"/api/v1/files/{fid_a}/raw").status_code == 404
    assert guest_b.get(f"/api/v1/files/{fid_a}/download").status_code == 404
    assert guest_b.get(f"/api/v1/files/{fid_a}/preview-info").status_code == 404
    assert guest_b.get(f"/api/v1/files/{fid_a}/thumbnail").status_code == 404
    ver_b = guest_b.post("/api/v1/files/verify", json={"file_ids": [fid_a, fid_b]})
    assert ver_b.status_code == 200
    assert ver_b.json() == {"existing": [fid_b], "missing": [fid_a]}
    assert (
        guest_b.post("/api/v1/image/compress", json={"file_ids": [fid_a], "preset": "balanced"}).status_code
        == 404
    )

    # Thumbnail response uses Cache-Control: private in cloud mode
    thumb_a = guest_a.get(f"/api/v1/files/{fid_a}/thumbnail")
    assert thumb_a.status_code == 200
    assert "private" in (thumb_a.headers.get("cache-control") or "")

    # Guest A runs a task and completes it
    job_a = guest_a.post(
        "/api/v1/image/compress",
        json={"file_ids": [fid_a], "preset": "balanced"},
    )
    assert job_a.status_code == 200
    tid_a = job_a.json()["tasks"][0]["task_id"]
    rec_a = _wait_task(guest_a, tid_a)
    assert rec_a["status"] == "done"
    # Host filesystem paths must be redacted in cloud mode
    assert rec_a["output_path"] is None
    assert rec_a["output_dir"] is None

    # Guest B runs its own task
    job_b = guest_b.post(
        "/api/v1/image/compress",
        json={"file_ids": [fid_b], "preset": "balanced"},
    )
    assert job_b.status_code == 200
    tid_b = job_b.json()["tasks"][0]["task_id"]
    rec_b = _wait_task(guest_b, tid_b)
    assert rec_b["status"] == "done"

    # Task listing is strictly per-owner
    list_a_ids = {t["task_id"] for t in guest_a.get("/api/v1/tasks").json()["tasks"]}
    list_b_ids = {t["task_id"] for t in guest_b.get("/api/v1/tasks").json()["tasks"]}
    assert tid_a in list_a_ids and tid_b not in list_a_ids
    assert tid_b in list_b_ids and tid_a not in list_b_ids

    # Guest B cannot read, stream, download, promote, cancel, delete, or batch-download Guest A's task
    assert guest_b.get(f"/api/v1/tasks/{tid_a}").status_code == 404
    assert guest_b.get(f"/api/v1/tasks/{tid_a}/events").status_code == 404
    assert guest_b.get(f"/api/v1/tasks/{tid_a}/download").status_code == 404
    assert guest_b.get(f"/api/v1/tasks/{tid_a}/raw").status_code == 404
    assert guest_b.post(f"/api/v1/tasks/{tid_a}/promote").status_code == 404
    assert guest_b.post(f"/api/v1/tasks/{tid_a}/cancel").status_code == 404
    assert guest_b.delete(f"/api/v1/tasks/{tid_a}").status_code == 404
    assert guest_b.post("/api/v1/tasks/batch-download", json={"task_ids": [tid_a]}).status_code == 404

    # Guest A CAN download and promote its own task
    assert guest_a.get(f"/api/v1/tasks/{tid_a}/download").status_code == 200
    assert guest_a.post(f"/api/v1/tasks/{tid_a}/promote").status_code == 200

    # Guest A clears its own session data — Guest B's files and tasks stay 100% intact
    clear_a = guest_a.post("/api/v1/storage/clear-mine")
    assert clear_a.status_code == 200
    assert clear_a.json()["ok"] is True
    assert clear_a.json()["removed_tasks"] >= 1
    assert clear_a.json()["removed_files"] >= 2

    assert guest_a.get(f"/api/v1/files/{fid_a}/raw").status_code == 404
    assert guest_a.get("/api/v1/tasks").json()["tasks"] == []

    # Guest B is completely unaffected!
    assert guest_b.get(f"/api/v1/files/{fid_b}/raw").status_code == 200
    assert guest_b.get(f"/api/v1/tasks/{tid_b}/download").status_code == 200


def test_cloud_upload_limit_active_task_quota_and_rate_limit(monkeypatch: pytest.MonkeyPatch):
    _enable_cloud(monkeypatch, max_file_mb=1, max_batch_mb=1, max_active_tasks=1, rate_limit_rpm=5)
    client = _cloud_client(client_ip="198.51.100.55")

    # 1. Oversized file (> 1 MB) rejected with 413 and cloud MB text
    oversized = b"x" * (1024 * 1024 + 4096)
    r_big = client.post(
        "/api/v1/files/upload",
        files=[("files", ("too_big.bin", oversized, "application/octet-stream"))],
    )
    assert r_big.status_code == 413
    assert "1 MB" in r_big.json()["detail"]

    # 2. Active task quota per owner enforced with 429
    gate = threading.Event()
    up = client.post(
        "/api/v1/files/upload",
        files=[("files", ("tiny.png", _png_bytes(), "image/png"))],
    )
    assert up.status_code == 200
    owner_cookie = client.cookies.get(CLOUD_SESSION_COOKIE_NAME)
    owner_id = cloud_auth.verify_token(owner_cookie)[0]

    blocker = task_queue.prepare_task(
        "test_block",
        "blocking",
        config.output_file("block.txt", owner_id=owner_id),
        "block.txt",
        10,
        owner_id=owner_id,
    )

    def _hold(_t, out: Path):
        gate.wait(timeout=5.0)
        out.write_text("ok", encoding="utf-8")

    task_queue.submit(blocker, _hold)
    try:
        fid = up.json()["files"][0]["file_id"]
        r_quota = client.post("/api/v1/image/compress", json={"file_ids": [fid], "preset": "balanced"})
        assert r_quota.status_code == 429
    finally:
        gate.set()
        _wait_task(client, blocker.task_id)

    # 3. Rate limit returns 429 once RPM budget is exhausted
    statuses = [client.post("/api/v1/storage/clear-mine").status_code for _ in range(8)]
    assert 429 in statuses


def test_cloud_auto_gc_expires_uploads_and_outputs(monkeypatch: pytest.MonkeyPatch):
    _enable_cloud(monkeypatch, retention_minutes=10)
    client = _cloud_client(client_ip="198.51.100.77")

    up = client.post(
        "/api/v1/files/upload",
        files=[("files", ("expire_me.png", _png_bytes(), "image/png"))],
    )
    assert up.status_code == 200
    fid = up.json()["files"][0]["file_id"]

    job = client.post("/api/v1/image/compress", json={"file_ids": [fid], "preset": "balanced"})
    tid = job.json()["tasks"][0]["task_id"]
    assert _wait_task(client, tid)["status"] == "done"

    # Backdate all files in uploads and outputs by 2 hours
    old_ts = time.time() - 7200
    for root in (config.uploads_dir, config.outputs_dir):
        for path in root.rglob("*"):
            if path.is_file():
                os.utime(path, (old_ts, old_ts))

    gc_res = run_auto_gc(protected_paths=task_queue.active_protected_paths(), trigger="cloud_test")
    assert gc_res is not None
    assert gc_res["removed_files"] >= 2
    assert client.get(f"/api/v1/files/{fid}/raw").status_code == 404


def test_cloud_http_public_ip_without_domain_or_https(monkeypatch: pytest.MonkeyPatch):
    _enable_cloud(monkeypatch)
    client = TestClient(
        app,
        base_url="http://203.0.113.25",
        client=("198.51.100.88", 55111),
        headers={"X-Forwarded-Proto": "http"},
    )

    r = client.get("/api/v1/health", headers={"Origin": "http://203.0.113.25"})
    assert r.status_code == 200
    set_cookie = r.headers.get("set-cookie") or ""
    assert f"{CLOUD_SESSION_COOKIE_NAME}=" in set_cookie
    assert "HttpOnly" in set_cookie
    # Must NOT set Secure flag over plain HTTP so browsers send the guest cookie back!
    assert "Secure" not in set_cookie

    up = client.post(
        "/api/v1/files/upload",
        files=[("files", ("ip_http.png", _png_bytes(), "image/png"))],
        headers={"Origin": "http://203.0.113.25"},
    )
    assert up.status_code == 200
    fid = up.json()["files"][0]["file_id"]
    assert client.get(f"/api/v1/files/{fid}/raw").status_code == 200
