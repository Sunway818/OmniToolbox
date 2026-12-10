"""Comprehensive security, resource-boundary, and regression tests for OmniToolbox Engine."""

from __future__ import annotations

import io
import subprocess
import sys
import time
import threading
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pymupdf
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.core.auth import SESSION_COOKIE_NAME, SESSION_HEADER_NAME, auth_manager
from app.core.config import config
from app.core.env_check import find_ffmpeg
from app.core.pdf_input import DocumentInputError
from app.core.proc_utils import hidden_subprocess_kwargs
from app.main import app
from app.routers import files as file_routes
from app.services import image_processor, office_converter, video_processor
from app.services.audio_processor import probe_media


def _auth_client(port: int = 50010) -> TestClient:
    return TestClient(
        app,
        base_url="http://127.0.0.1",
        client=("127.0.0.1", port),
        headers={SESSION_HEADER_NAME: config.session_token},
    )


def _anon_client(port: int = 50011) -> TestClient:
    return TestClient(
        app,
        base_url="http://127.0.0.1",
        client=("127.0.0.1", port),
    )


def _wait_task(client: TestClient, task_id: str, timeout: float = 45.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        r = client.get(f"/api/v1/tasks/{task_id}")
        assert r.status_code == 200
        rec = r.json()
        if rec["status"] in ("done", "error", "cancelled"):
            return rec
        time.sleep(0.1)
    raise TimeoutError(f"Task {task_id} timed out")


def _make_pdf(path: Path, text: str = "Sample PDF") -> Path:
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    page.insert_text((72, 90), text, fontsize=16)
    doc.save(str(path))
    doc.close()
    return path


def _make_video(
    path: Path,
    *,
    width: int = 320,
    height: int = 240,
    duration: float = 2.0,
    with_audio: bool = True,
    codec: str = "libx264",
    pix_fmt: str = "yuv420p",
) -> Path:
    ffmpeg = find_ffmpeg()
    assert ffmpeg, "FFmpeg required"
    cmd = [
        ffmpeg,
        "-nostdin",
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"testsrc2=size={width}x{height}:duration={duration}:rate=20",
    ]
    if with_audio:
        cmd.extend(["-f", "lavfi", "-i", f"sine=frequency=440:duration={duration}"])
    cmd.extend(["-c:v", codec, "-pix_fmt", pix_fmt])
    if with_audio:
        cmd.extend(["-c:a", "aac", "-shortest"])
    else:
        cmd.append("-an")
    cmd.append(str(path))
    subprocess.run(
        cmd,
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        **hidden_subprocess_kwargs(),
    )
    return path


# ---------------------------------------------------------------------------
# II.1 Desktop Session Auth (Loopback + Origin + Header + HttpOnly Cookie + Scoped Ticket)
# ---------------------------------------------------------------------------


def test_desktop_session_auth_enforcement_and_cookie_media_range(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    auth_client = _auth_client()
    anon = _anon_client()

    # Prepare one sample image and one finished task for media/download/SSE tests
    img_path = tmp_path / "photo.png"
    Image.new("RGB", (64, 48), (20, 140, 210)).save(img_path, format="PNG")
    reg = auth_client.post("/api/v1/files/register-local", json={"paths": [str(img_path)]})
    assert reg.status_code == 200
    fid = reg.json()["files"][0]["file_id"]

    t_resp = auth_client.post("/api/v1/image/convert", json={"file_ids": [fid], "target_format": "webp"})
    assert t_resp.status_code == 200
    tid = t_resp.json()["tasks"][0]["task_id"]
    done = _wait_task(auth_client, tid)
    assert done["status"] == "done"

    valid_origin = {"Origin": "http://localhost:1420"}

    # 1. Unauthenticated loopback requests (even with trusted Origin) MUST be rejected with 401
    for method, url, kwargs in [
        ("GET", "/api/v1/health", {"headers": valid_origin}),
        ("POST", "/api/v1/settings", {"headers": valid_origin, "json": {}}),
        ("POST", "/api/v1/files/register-local", {"headers": valid_origin, "json": {"paths": [str(img_path)]}}),
        ("POST", "/api/v1/files/upload", {"headers": valid_origin, "files": {"files": ("a.txt", b"abc")}}),
        ("POST", "/api/v1/files/verify", {"headers": valid_origin, "json": {"file_ids": [fid]}}),
        ("GET", "/api/v1/tasks", {"headers": valid_origin}),
        ("GET", f"/api/v1/tasks/{tid}/download", {"headers": valid_origin}),
        ("GET", f"/api/v1/tasks/{tid}/raw", {"headers": valid_origin}),
        ("GET", f"/api/v1/tasks/{tid}/events", {"headers": valid_origin}),
        ("GET", f"/api/v1/files/{fid}/raw", {"headers": valid_origin}),
        ("GET", f"/api/v1/files/{fid}/download", {"headers": valid_origin}),
        ("GET", f"/api/v1/files/{fid}/thumbnail", {"headers": valid_origin}),
        ("POST", "/api/v1/auth/session", {"headers": valid_origin}),
    ]:
        r = anon.request(method, url, **kwargs)
        assert r.status_code == 401, f"Expected 401 for unauthenticated {method} {url}, got {r.status_code}"

    # 2. Wrong header token & passing long-term session_token in URL query param MUST be rejected
    assert anon.get("/api/v1/health", headers={SESSION_HEADER_NAME: "wrong-token"}).status_code == 401
    assert anon.get(f"/api/v1/files/{fid}/raw?ticket={config.session_token}").status_code == 401
    assert anon.get(f"/api/v1/tasks/{tid}/download?token={config.session_token}").status_code == 401

    # 3. Trusted session exchange sets HttpOnly cookie and NEVER leaks session_token in response body
    session_client = _anon_client(50012)
    sess_resp = session_client.post(
        "/api/v1/auth/session",
        headers={
            SESSION_HEADER_NAME: config.session_token,
            "Origin": "http://localhost:1420",
            "X-Omni-Proxy": "vite",
        },
    )
    assert sess_resp.status_code == 200
    assert sess_resp.json() == {"authenticated": True}
    assert config.session_token not in sess_resp.text
    set_cookie = sess_resp.headers.get("set-cookie", "")
    assert SESSION_COOKIE_NAME in set_cookie
    assert "httponly" in set_cookie.lower()
    assert "samesite=strict" in set_cookie.lower()

    # Cross-site desktop origin receives SameSite=None; Secure cookie
    cross_resp = auth_client.post(
        "/api/v1/auth/session",
        headers={"Origin": "http://tauri.localhost"},
    )
    assert cross_resp.status_code == 200
    cross_cookie = cross_resp.headers.get("set-cookie", "").lower()
    assert "httponly" in cross_cookie and "samesite=none" in cross_cookie and "secure" in cross_cookie

    # 4. With ONLY the HttpOnly cookie: native GET media, Range (206), download, thumbnail, SSE all work
    r_range = session_client.get(f"/api/v1/files/{fid}/raw", headers={"Range": "bytes=0-15"})
    assert r_range.status_code == 206
    assert len(r_range.content) == 16
    assert r_range.content == img_path.read_bytes()[:16]

    r_thumb = session_client.get(f"/api/v1/files/{fid}/thumbnail")
    assert r_thumb.status_code == 200
    assert r_thumb.headers["content-type"].startswith("image/png")

    r_dl = session_client.get(f"/api/v1/files/{fid}/download", params={"filename": "custom_delivery.png"})
    assert r_dl.status_code == 200
    assert r_dl.content == img_path.read_bytes()
    assert "custom_delivery.png" in r_dl.headers.get("content-disposition", "")

    r_sse = session_client.get(f"/api/v1/tasks/{tid}/events")
    assert r_sse.status_code == 200
    assert "text/event-stream" in r_sse.headers.get("content-type", "")
    assert tid in r_sse.text

    # 5. CSRF protection: cookie-only mutating POSTs MUST still be rejected with 401
    assert session_client.post("/api/v1/settings", json={}).status_code == 401
    assert session_client.post("/api/v1/files/register-local", json={"paths": [str(img_path)]}).status_code == 401
    assert session_client.post("/api/v1/tasks/clear-finished").status_code == 401

    # 6. Scoped short-lived ticket works ONLY for its exact GET path prefix
    tk_resp = auth_client.post(
        "/api/v1/auth/ticket",
        json={"path_prefix": f"/api/v1/files/{fid}/raw", "ttl_seconds": 60},
    )
    assert tk_resp.status_code == 200
    ticket = tk_resp.json()["ticket"]
    assert ticket != config.session_token
    assert anon.get(f"/api/v1/files/{fid}/raw", params={"ticket": ticket}).status_code == 200
    assert anon.get(f"/api/v1/tasks/{tid}/download", params={"ticket": ticket}).status_code == 401
    assert anon.post("/api/v1/settings", params={"ticket": ticket}, json={}).status_code == 401


# ---------------------------------------------------------------------------
# II.2 Streaming Upload Limit Enforcement Before Multipart Buffering
# ---------------------------------------------------------------------------


def test_streaming_upload_limits_and_cleanup(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    # Use small thresholds so tests verify real streaming cutoffs without writing GBs
    monkeypatch.setattr(file_routes, "_MAX_FILE_BYTES", 1024)
    monkeypatch.setattr(file_routes, "MAX_UPLOAD_BYTES", 2048)
    monkeypatch.setattr(file_routes, "MAX_MULTIPART_OVERHEAD_BYTES", 768)
    auth_client = _auth_client()

    # 1. Valid batch near quota (2 x 900B = 1800B payload + multipart headers <= 2816B total) succeeds
    r_ok = auth_client.post(
        "/api/v1/files/upload",
        files=[
            ("files", ("part1.bin", b"A" * 900)),
            ("files", ("part2.bin", b"B" * 900)),
        ],
    )
    assert r_ok.status_code == 200, r_ok.text
    existing_uploads = {p.name for p in config.uploads_dir.iterdir()}
    assert len(existing_uploads) == 2

    # 2. Single file > _MAX_FILE_BYTES (1200B > 1024B) rejected with 413 and leaves zero stray temp files
    r_single_big = auth_client.post(
        "/api/v1/files/upload",
        files=[("files", ("too_big.bin", b"X" * 1200))],
    )
    assert r_single_big.status_code == 413
    assert {p.name for p in config.uploads_dir.iterdir()} == existing_uploads

    # 3. Streaming body WITHOUT Content-Length exceeding max_upload_request_bytes() cut off in ASGI middleware (413)
    boundary = "----OmniTestBoundary"
    chunked_parts = [
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"stream.bin\"\r\nContent-Type: application/octet-stream\r\n\r\n".encode(),
        *(b"Z" * 512 for _ in range(8)),  # 4096 bytes > 2816 max request bytes
        f"\r\n--{boundary}--\r\n".encode(),
    ]

    def _chunk_gen():
        for part in chunked_parts:
            yield part

    r_stream = auth_client.post(
        "/api/v1/files/upload",
        content=_chunk_gen(),
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    assert r_stream.status_code == 413
    assert {p.name for p in config.uploads_dir.iterdir()} == existing_uploads


# ---------------------------------------------------------------------------
# II.3 Office / WPS Macro Security & Per-Instance Cancellation Isolation
# ---------------------------------------------------------------------------


def test_office_security_profile_and_controlled_fallback(tmp_path: Path, monkeypatch):
    # 1. LibreOffice isolated profile explicitly disables macros and external links
    xcu = office_converter._write_safe_libreoffice_profile(tmp_path / "lo_profile")
    xml = xcu.read_text(encoding="utf-8")
    assert "MacroSecurityLevel" in xml and "<value>3</value>" in xml
    assert "DisableMacrosExecution" in xml and "<value>true</value>" in xml
    assert "BlockUntrustedRefererLinks" in xml
    assert "org.openoffice.Office.Calc/Content/Update" in xml
    assert "org.openoffice.Office.Writer/Content/Update" in xml

    # 2. PowerShell COM script verifies AutomationSecurity = 3 readback & never kills by process image name
    ps = office_converter._PS_CONVERT_SCRIPT
    assert "AutomationSecurity = 3" in ps
    assert "SECURITY_UNVERIFIED" in ps
    assert "EXISTING_SESSION" in ps
    assert "/IM" not in ps

    # 3. Controlled fallback reports explicit reason when COM cannot verify security and LibreOffice is missing
    dummy_doc = tmp_path / "macro_risk.docx"
    dummy_doc.write_bytes(b"PK\x03\x04dummy")
    monkeypatch.setattr(
        office_converter,
        "_convert_via_windows_com",
        lambda *_args, **_kwargs: (False, "SECURITY_UNVERIFIED:KWPS.Application(unsupported)"),
    )
    monkeypatch.setattr(office_converter, "find_libreoffice", lambda: None)

    with pytest.raises(RuntimeError, match="SECURITY_UNVERIFIED"):
        office_converter.convert_office_to_pdf_sync(dummy_doc, tmp_path / "preview.pdf")

    # The provider must identify its own launched process before changing COM settings.
    assert "OfficeJob]::OwnsWindow" in ps
    assert ps.index("$owned = [OfficeJob]::OwnsWindow") < ps.index("if (-not (Assert-MacroSecurity")
    assert "if ($owned -and $app)" in ps
    assert "Get-Process -Name" not in ps


@pytest.mark.skipif(sys.platform != "win32", reason="Windows kernel job isolation")
def test_helper_exit_reaps_only_private_job(tmp_path):
    # Exercise the same job setup as the converter with harmless sleeping processes.
    setup = office_converter._PS_CONVERT_SCRIPT.split("Add-Type -TypeDefinition", 1)[1]
    setup = "Add-Type -TypeDefinition" + setup.split("function Start-PrivateServer", 1)[0]
    worker = tmp_path / "worker.ps1"
    worker.write_text(setup + """
$child = Start-Process powershell -ArgumentList '-NoProfile -Command Start-Sleep 60' -WindowStyle Hidden -PassThru
[Console]::WriteLine($child.Id)
Start-Sleep 60
""", encoding="utf-8")
    import ctypes
    from ctypes import wintypes
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    with subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"],
                          **hidden_subprocess_kwargs()) as unrelated:
        try:
            with subprocess.Popen(["powershell", "-NoProfile", "-NonInteractive", "-File", str(worker)],
                                  stdout=subprocess.PIPE, text=True, **hidden_subprocess_kwargs()) as helper:
                try:
                    child_pid = int(helper.stdout.readline())
                    handle = kernel.OpenProcess(0x100000, False, child_pid)
                    assert handle
                finally:
                    helper.kill()
                    helper.wait(timeout=5)
            try:
                assert kernel.WaitForSingleObject(handle, 5000) == 0
                assert unrelated.poll() is None
            finally:
                kernel.CloseHandle(handle)
        finally:
            unrelated.terminate()


def test_session_does_not_write_secrets_and_expired_cookie_recovers(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path)
    with _anon_client() as browser:
        assert browser.get("/api/v1/auth/status").status_code == 401
        for _ in range(2):
            assert browser.post("/api/v1/auth/session",
                                headers={SESSION_HEADER_NAME: config.session_token}).status_code == 200
            assert browser.get("/api/v1/auth/status").status_code == 200
            auth_manager.clear_all()
            assert browser.get("/api/v1/auth/status").status_code == 401
        assert not (tmp_path / ".session_token").exists()


# ---------------------------------------------------------------------------
# II.4 Image Format Consistency, Animated GIF Policy, ICO & Pixel Memory Budgets
# ---------------------------------------------------------------------------


def test_image_bmp_format_animated_gif_ico_and_pixel_budgets(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    auth_client = _auth_client()

    # 1. BMP compress: extension, encoded bytes, and download MIME MUST all be JPEG (.jpg / image/jpeg)
    bmp_path = tmp_path / "photo.bmp"
    Image.new("RGB", (120, 80), (180, 90, 40)).save(bmp_path, format="BMP")
    [bmp_id] = [f["file_id"] for f in auth_client.post("/api/v1/files/register-local", json={"paths": [str(bmp_path)]}).json()["files"]]

    r_bmp = auth_client.post("/api/v1/image/compress", json={"file_ids": [bmp_id], "preset": "balanced"})
    assert r_bmp.status_code == 200
    t_bmp = _wait_task(auth_client, r_bmp.json()["tasks"][0]["task_id"])
    assert t_bmp["status"] == "done"
    assert t_bmp["output_name"].endswith(".jpg")
    assert Path(t_bmp["output_path"]).suffix.lower() == ".jpg"
    with Image.open(t_bmp["output_path"]) as im_out:
        assert im_out.format == "JPEG"
    dl_bmp = auth_client.get(f"/api/v1/tasks/{t_bmp['task_id']}/download")
    assert dl_bmp.status_code == 200
    assert dl_bmp.headers["content-type"].startswith("image/jpeg")

    # 2. Animated GIF must NOT silently drop frames and report success
    anim_gif = tmp_path / "animated.gif"
    f1 = Image.new("RGB", (60, 60), (255, 0, 0))
    f2 = Image.new("RGB", (60, 60), (0, 0, 255))
    f1.save(anim_gif, format="GIF", save_all=True, append_images=[f2], duration=100, loop=0)
    [gif_id] = [f["file_id"] for f in auth_client.post("/api/v1/files/register-local", json={"paths": [str(anim_gif)]}).json()["files"]]

    for route, payload in [
        ("/api/v1/image/compress", {"file_ids": [gif_id], "preset": "balanced"}),
        ("/api/v1/image/convert", {"file_ids": [gif_id], "target_format": "png"}),
        ("/api/v1/image/resize-rotate", {"file_ids": [gif_id], "mode": "percent", "percent": 50}),
        ("/api/v1/image/watermark", {"file_ids": [gif_id], "mode": "text", "text": "TEST"}),
        ("/api/v1/doc/images-to-pdf", {"file_ids": [gif_id]}),
    ]:
        resp = auth_client.post(route, json=payload)
        assert resp.status_code == 200
        t_gif = _wait_task(auth_client, resp.json()["tasks"][0]["task_id"])
        assert t_gif["status"] == "error", f"{route} should reject animated GIF, got {t_gif}"
        assert "动图" in (t_gif.get("error") or "")

    # 3. ICO conversion on wide banner scales proportionally BEFORE square padding (no huge square canvas!)
    wide_banner = tmp_path / "banner.png"
    Image.new("RGBA", (2400, 40), (40, 120, 220, 200)).save(wide_banner, format="PNG")
    allocated_sizes: list[tuple[int, int]] = []
    real_image_new = Image.new

    def _spy_new(mode, size, *args, **kwargs):
        allocated_sizes.append((int(size[0]), int(size[1])))
        return real_image_new(mode, size, *args, **kwargs)

    monkeypatch.setattr(image_processor.Image, "new", _spy_new)
    [banner_id] = [f["file_id"] for f in auth_client.post("/api/v1/files/register-local", json={"paths": [str(wide_banner)]}).json()["files"]]
    r_ico = auth_client.post("/api/v1/image/convert", json={"file_ids": [banner_id], "target_format": "ico"})
    t_ico = _wait_task(auth_client, r_ico.json()["tasks"][0]["task_id"])
    assert t_ico["status"] == "done", t_ico.get("error")
    assert allocated_sizes, "Expected ICO square canvas allocation"
    assert max(max(w, h) for w, h in allocated_sizes) <= 256, f"ICO allocated oversized canvas: {allocated_sizes}"
    monkeypatch.setattr(image_processor.Image, "new", real_image_new)

    # 4. Slender logo watermark stays bounded inside canvas height too (no vertical OOM explosion)
    slender_logo = tmp_path / "slender.png"
    Image.new("RGBA", (8, 1200), (220, 40, 40, 220)).save(slender_logo, format="PNG")
    overlay = image_processor.build_watermark_overlay(
        (600, 400),
        mode="image",
        watermark_image_path=slender_logo,
        position="center",
        scale_ratio=0.25,
    )
    assert overlay.size == (600, 400)

    # 5. Pixel budget guards reject oversized source / resize / rotation BEFORE allocation
    monkeypatch.setattr(image_processor, "MAX_SOURCE_PIXELS", 40_000)
    monkeypatch.setattr(image_processor, "MAX_CANVAS_PIXELS", 40_000)
    oversized_src = tmp_path / "big_src.png"
    real_image_new("RGB", (300, 200), (10, 20, 30)).save(oversized_src, format="PNG")  # 60k px > 40k
    with pytest.raises(DocumentInputError, match="像素总量超出安全内存预算"):
        image_processor._open_image(oversized_src)

    small_src = tmp_path / "small_src.png"
    real_image_new("RGB", (180, 180), (10, 20, 30)).save(small_src, format="PNG")  # 32.4k px <= 40k
    [small_id] = [f["file_id"] for f in auth_client.post("/api/v1/files/register-local", json={"paths": [str(small_src)]}).json()["files"]]

    # 45-degree rotation expands 180x180 -> 255x255 = 65k px > 40k budget -> rejected before rotate!
    r_rot = auth_client.post("/api/v1/image/resize-rotate", json={"file_ids": [small_id], "rotate_angle": 45})
    t_rot = _wait_task(auth_client, r_rot.json()["tasks"][0]["task_id"])
    assert t_rot["status"] == "error"
    assert "预算" in (t_rot.get("error") or "")


# ---------------------------------------------------------------------------
# II.5 PDF Password Semantics (Whitespace, User-Only, Owner-Only, Dual, Wrong/Empty)
# ---------------------------------------------------------------------------


def test_pdf_password_semantics_and_whitespace_preservation(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    auth_client = _auth_client()
    src_pdf = _make_pdf(tmp_path / "doc.pdf", "Confidential Contract")
    [src_id] = [f["file_id"] for f in auth_client.post("/api/v1/files/register-local", json={"paths": [str(src_pdf)]}).json()["files"]]

    # 1. Whitespace-only passwords rejected with 422
    r_blank = auth_client.post("/api/v1/pdf/encrypt", json={"file_ids": [src_id], "user_password": "   ", "owner_password": "  "})
    assert r_blank.status_code == 422

    # 2. Password with leading/trailing spaces is preserved verbatim (NOT stripped!)
    spaced_pw = "  open pass  "
    r_sp = auth_client.post("/api/v1/pdf/encrypt", json={"file_ids": [src_id], "user_password": spaced_pw})
    assert r_sp.status_code == 200
    t_sp = _wait_task(auth_client, r_sp.json()["tasks"][0]["task_id"])
    assert t_sp["status"] == "done"
    assert t_sp["meta"].get("encrypted") is True
    with pymupdf.open(t_sp["output_path"]) as doc:
        assert bool(doc.needs_pass) is True
        assert doc.authenticate(spaced_pw.strip()) == 0
        assert doc.authenticate(spaced_pw) > 0

    [sp_id] = [f["file_id"] for f in auth_client.post("/api/v1/files/register-local", json={"paths": [t_sp["output_path"]]}).json()["files"]]
    # Stripped password MUST fail decrypt; exact spaced password MUST succeed
    t_sp_bad = _wait_task(auth_client, auth_client.post("/api/v1/pdf/decrypt", json={"file_ids": [sp_id], "password": spaced_pw.strip()}).json()["tasks"][0]["task_id"])
    assert t_sp_bad["status"] == "error"
    t_sp_ok = _wait_task(auth_client, auth_client.post("/api/v1/pdf/decrypt", json={"file_ids": [sp_id], "password": spaced_pw}).json()["tasks"][0]["task_id"])
    assert t_sp_ok["status"] == "done"
    with pymupdf.open(t_sp_ok["output_path"]) as dec_doc:
        assert not dec_doc.needs_pass
        assert not (dec_doc.metadata or {}).get("encryption")

    # 3. Owner-password ONLY (permission-locked PDF: opens freely, needs_pass == False, MUST still require owner password to strip!)
    owner_only_pw = " owner 99 "
    r_own = auth_client.post(
        "/api/v1/pdf/encrypt",
        json={"file_ids": [src_id], "user_password": "", "owner_password": owner_only_pw, "allow_print": False, "allow_copy": False},
    )
    assert r_own.status_code == 200
    t_own = _wait_task(auth_client, r_own.json()["tasks"][0]["task_id"])
    assert t_own["status"] == "done"
    assert t_own["meta"].get("encrypted") is False
    assert t_own["meta"].get("permissions_locked") is True
    with pymupdf.open(t_own["output_path"]) as odoc:
        assert bool(odoc.needs_pass) is False
        assert bool((odoc.metadata or {}).get("encryption")) is True

    reg_own = auth_client.post("/api/v1/files/register-local", json={"paths": [t_own["output_path"]]}).json()["files"][0]
    assert reg_own["meta"].get("permissions_locked") is True
    assert not reg_own["meta"].get("encrypted")
    own_id = reg_own["file_id"]

    # Empty and wrong password MUST fail to remove owner permission protection
    for bad_pw in ("", "wrong", owner_only_pw.strip()):
        t_fail = _wait_task(auth_client, auth_client.post("/api/v1/pdf/decrypt", json={"file_ids": [own_id], "password": bad_pw}).json()["tasks"][0]["task_id"])
        assert t_fail["status"] == "error", f"Owner-only PDF should reject decrypt with {bad_pw!r}"
    # Exact owner password removes protection
    t_own_ok = _wait_task(auth_client, auth_client.post("/api/v1/pdf/decrypt", json={"file_ids": [own_id], "password": owner_only_pw}).json()["tasks"][0]["task_id"])
    assert t_own_ok["status"] == "done"
    with pymupdf.open(t_own_ok["output_path"]) as clear_doc:
        assert not (clear_doc.metadata or {}).get("encryption")

    # 4. Distinct user_password & owner_password: user_password alone cannot strip owner restrictions
    r_dual = auth_client.post(
        "/api/v1/pdf/encrypt",
        json={"file_ids": [src_id], "user_password": "user_read", "owner_password": "owner_admin", "allow_print": False, "allow_copy": False},
    )
    t_dual = _wait_task(auth_client, r_dual.json()["tasks"][0]["task_id"])
    assert t_dual["status"] == "done"
    [dual_id] = [f["file_id"] for f in auth_client.post("/api/v1/files/register-local", json={"paths": [t_dual["output_path"]]}).json()["files"]]

    t_dual_user = _wait_task(auth_client, auth_client.post("/api/v1/pdf/decrypt", json={"file_ids": [dual_id], "password": "user_read"}).json()["tasks"][0]["task_id"])
    assert t_dual_user["status"] == "error"
    assert "权限" in (t_dual_user.get("error") or "")

    t_dual_owner = _wait_task(auth_client, auth_client.post("/api/v1/pdf/decrypt", json={"file_ids": [dual_id], "password": "owner_admin"}).json()["tasks"][0]["task_id"])
    assert t_dual_owner["status"] == "done"


# ---------------------------------------------------------------------------
# II.6 Video Trim Bounds, Odd Dimensions, Audio-Less Videos & Stream Validation
# ---------------------------------------------------------------------------


@pytest.mark.skipif(not find_ffmpeg(), reason="FFmpeg not available")
def test_video_trim_bounds_odd_dimensions_and_silent_video(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    auth_client = _auth_client()

    # 1. Audio-less video (2.0s)
    silent_vid = _make_video(tmp_path / "silent.mp4", width=320, height=240, duration=2.0, with_audio=False)
    # 2. Odd-dimension video (321x241, yuv444p in mkv so source itself is odd)
    odd_vid = _make_video(
        tmp_path / "odd.mkv",
        width=321,
        height=241,
        duration=2.0,
        with_audio=False,
        codec="libx264",
        pix_fmt="yuv444p",
    )
    reg = auth_client.post("/api/v1/files/register-local", json={"paths": [str(silent_vid), str(odd_vid)]}).json()["files"]
    silent_id, odd_id = reg[0]["file_id"], reg[1]["file_id"]

    # Start >= duration rejected with 422
    for bad_start, end_t in [("00:00:02", "00:00:04"), ("00:00:05", ""), ("00:00:01.98", "")]:
        r_bad = auth_client.post(
            "/api/v1/video/trim",
            json={"file_id": silent_id, "start_time": bad_start, "end_time": end_t, "lossless": False},
        )
        assert r_bad.status_code == 422, f"Expected 422 for start={bad_start} on 2s video"

    # End > duration clamps cleanly to clip end on BOTH lossless and precise trim (silent video)
    for lossless in (True, False):
        r_trim = auth_client.post(
            "/api/v1/video/trim",
            json={"file_id": silent_id, "start_time": "00:00:00.5", "end_time": "00:00:10", "lossless": lossless},
        )
        assert r_trim.status_code == 200
        t_trim = _wait_task(auth_client, r_trim.json()["tasks"][0]["task_id"])
        assert t_trim["status"] == "done", t_trim.get("error")
        out_meta = probe_media(Path(t_trim["output_path"]))
        assert out_meta["has_video"] is True
        assert out_meta["width"] > 0 and out_meta["height"] > 0
        assert out_meta["audio_codec"] == ""

    # Odd-dimension video: precise trim + compress both produce valid even-dimension yuv420p MP4
    r_odd_trim = auth_client.post(
        "/api/v1/video/trim",
        json={"file_id": odd_id, "start_time": "00:00:00", "end_time": "00:00:01", "lossless": False},
    )
    t_odd_trim = _wait_task(auth_client, r_odd_trim.json()["tasks"][0]["task_id"])
    assert t_odd_trim["status"] == "done", t_odd_trim.get("error")
    odd_out = probe_media(Path(t_odd_trim["output_path"]))
    assert odd_out["has_video"] is True
    assert odd_out["width"] % 2 == 0 and odd_out["height"] % 2 == 0

    r_odd_comp = auth_client.post(
        "/api/v1/video/compress",
        json={"file_ids": [odd_id], "preset": "wechat", "resolution": "original"},
    )
    t_odd_comp = _wait_task(auth_client, r_odd_comp.json()["tasks"][0]["task_id"])
    assert t_odd_comp["status"] == "done", t_odd_comp.get("error")
    assert probe_media(Path(t_odd_comp["output_path"]))["has_video"] is True

    # Output stream validation rejects non-empty audio-only file masquerading as video output
    fake_vid = tmp_path / "audio_only.mp4"
    subprocess.run(
        [
            find_ffmpeg(),
            "-nostdin",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1",
            "-c:a",
            "aac",
            str(fake_vid),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        **hidden_subprocess_kwargs(),
    )
    with pytest.raises(RuntimeError, match="有效视频流"):
        video_processor._verify_video_output(fake_vid)


# ---------------------------------------------------------------------------
# III.1 + III.6 File Verify & Exact Per-File Download Endpoint
# ---------------------------------------------------------------------------


def test_file_verify_and_distinct_per_file_downloads(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    auth_client = _auth_client()

    f_a = tmp_path / "alpha.txt"
    f_b = tmp_path / "beta.txt"
    f_a.write_bytes(b"ALPHA_UNIQUE_BYTES_11111")
    f_b.write_bytes(b"BETA_UNIQUE_BYTES_22222")

    reg = auth_client.post("/api/v1/files/register-local", json={"paths": [str(f_a), str(f_b)]}).json()["files"]
    id_a, id_b = reg[0]["file_id"], reg[1]["file_id"]

    vr = auth_client.post("/api/v1/files/verify", json={"file_ids": [id_a, id_b, "deadbeef00"]})
    assert vr.status_code == 200
    assert vr.json() == {"existing": [id_a, id_b], "missing": ["deadbeef00"]}

    dl_a = auth_client.get(f"/api/v1/files/{id_a}/download", params={"filename": "deliver_01.txt"})
    dl_b = auth_client.get(f"/api/v1/files/{id_b}/download", params={"filename": "deliver_02.txt"})
    assert dl_a.status_code == 200 and dl_b.status_code == 200
    assert dl_a.content == b"ALPHA_UNIQUE_BYTES_11111"
    assert dl_b.content == b"BETA_UNIQUE_BYTES_22222"
    assert dl_a.content != dl_b.content

@pytest.mark.parametrize("limit,value", [
    ("_MAX_REPAIR_DIRECTORY_BYTES", 10),
    ("_MAX_REPAIR_ENTRIES", 1),
    ("_MAX_REPAIR_ENTRY_BYTES", 2),
    ("_MAX_REPAIR_TOTAL_BYTES", 5),
])
def test_office_repair_limits_remove_partial_archive(tmp_path, monkeypatch, limit, value):
    src = tmp_path / "input.docx"
    dest = tmp_path / "repair.docx"
    with zipfile.ZipFile(src, "w") as archive:
        archive.writestr("a", b"abc")
        archive.writestr("b", b"def")
    monkeypatch.setattr(office_converter, limit, value)
    with pytest.raises(DocumentInputError):
        office_converter._repair_ooxml_zip(src, dest)
    assert not dest.exists()


def test_office_repair_checks_cancellation_between_chunks(tmp_path):
    src = tmp_path / "input.docx"
    dest = tmp_path / "repair.docx"
    with zipfile.ZipFile(src, "w") as archive:
        archive.writestr("document", b"x" * (300 * 1024))

    class CancellingQueue:
        checks = 0

        def check_cancelled(self, task):
            self.checks += 1
            if self.checks == 2:
                raise office_converter.TaskCancelledError()

    with pytest.raises(office_converter.TaskCancelledError):
        office_converter._repair_ooxml_zip(src, dest, CancellingQueue(), object())
    assert not dest.exists()


def test_office_preview_shared_limit_and_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path)
    paths = [tmp_path / f"{i}.docx" for i in range(3)]
    for path in paths:
        path.touch()
    monkeypatch.setattr(file_routes, "resolve_file", lambda fid: paths[int(fid)])
    # Render once up front so the stub only copies bytes across worker threads.
    sample = _make_pdf(tmp_path / "sample.pdf").read_bytes()
    lock = threading.Lock()
    active = peak = 0
    calls = []

    def convert(src, dest):
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
            calls.append(src)
        time.sleep(0.08)
        dest.write_bytes(sample)
        with lock:
            active -= 1

    monkeypatch.setattr(file_routes, "convert_office_to_pdf_sync", convert)
    with ThreadPoolExecutor(4) as pool:
        jobs = [
            pool.submit(file_routes.render_cover_thumbnail, "0", 120),
            pool.submit(file_routes.get_preview_info, "1"),
            pool.submit(file_routes.render_preview_page, "2", 1, 72),
            pool.submit(file_routes.get_preview_info, "0"),
        ]
        for job in jobs:
            job.result(timeout=5)
    assert peak == 2
    assert sorted(calls) == paths


def test_long_unicode_batch_output_names(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path)
    client = _auth_client()
    pdf = _make_pdf(tmp_path / "source.pdf").read_bytes()
    names = ["短.pdf", "甲" * 70 + ".pdf", "甲" * 70 + ".pdf"]
    response = client.post("/api/v1/files/upload", files=[
        ("files", (name, pdf, "application/pdf")) for name in names
    ])
    assert response.status_code == 200, response.text
    ids = [f["file_id"] for f in response.json()["files"]]
    response = client.post("/api/v1/pdf/compress", json={"file_ids": ids})
    assert response.status_code == 200, response.text
    tasks = [_wait_task(client, t["task_id"]) for t in response.json()["tasks"]]
    assert all(t["status"] == "done" for t in tasks)
    assert all(t["output_name"].endswith("_compressed.pdf") for t in tasks)
    assert all(len(t["output_name"].encode()) <= 220 for t in tasks)
    assert len({t["output_path"] for t in tasks}) == len(names)

def test_office_repair_keeps_readable_members(tmp_path):
    src = tmp_path / "document.docx"
    dest = tmp_path / "repair.docx"
    with zipfile.ZipFile(src, "w", zipfile.ZIP_STORED) as archive:
        archive.writestr("document.xml", b"<doc/>")
        archive.writestr("font.bin", b"font fixture")
    src.write_bytes(src.read_bytes().replace(b"font fixture", b"bad! fixture"))
    assert office_converter._repair_ooxml_zip(src, dest)
    with zipfile.ZipFile(dest) as result:
        assert result.namelist() == ["document.xml"]
        assert result.read("document.xml") == b"<doc/>"


def test_images_to_pdf_page_size_modes_jfif_and_mixed_resolutions(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    auth_client = _auth_client()

    # Mix wildly mismatched image sizes (giant landscape JFIF, tiny PNG, tall portrait, small BMP)
    p_giant = tmp_path / "wechat_photo.jfif"
    Image.new("RGB", (2400, 1800), (220, 40, 40)).save(p_giant, format="JPEG")
    p_tiny = tmp_path / "thumb.png"
    Image.new("RGB", (320, 240), (40, 200, 40)).save(p_tiny, format="PNG")
    p_tall = tmp_path / "phone_shot.png"
    Image.new("RGB", (600, 1200), (40, 60, 220)).save(p_tall, format="PNG")
    p_small_bmp = tmp_path / "card.bmp"
    Image.new("RGB", (180, 120), (200, 160, 20)).save(p_small_bmp, format="BMP")

    reg = auth_client.post(
        "/api/v1/files/register-local",
        json={"paths": [str(p) for p in (p_giant, p_tiny, p_tall, p_small_bmp)]},
    )
    assert reg.status_code == 200, reg.text
    fids = [f["file_id"] for f in reg.json()["files"]]

    # 1. Default mode ("a4"): ALL pages share identical standard A4 dimensions (595.28 x 841.89 pt)
    r_a4 = auth_client.post("/api/v1/doc/images-to-pdf", json={"file_ids": fids, "output_name": "uniform_a4.pdf"})
    assert r_a4.status_code == 200
    t_a4 = _wait_task(auth_client, r_a4.json()["tasks"][0]["task_id"])
    assert t_a4["status"] == "done", t_a4.get("error")
    with pymupdf.open(t_a4["output_path"]) as pdf:
        assert len(pdf) == 4
        for page in pdf:
            assert page.rect.width == pytest.approx(595.28, abs=0.5)
            assert page.rect.height == pytest.approx(841.89, abs=0.5)
        # Center of page 1 must contain red image content (not blank)
        pix0 = pdf[0].get_pixmap()
        r_ch, g_ch, b_ch = pix0.pixel(pix0.width // 2, pix0.height // 2)
        assert r_ch > 180 and g_ch < 80 and b_ch < 80

    # 2. "a4_auto": landscape images -> landscape A4, portrait images -> portrait A4
    r_auto = auth_client.post(
        "/api/v1/doc/images-to-pdf",
        json={"file_ids": fids, "output_name": "auto_a4.pdf", "page_size": "a4_auto"},
    )
    t_auto = _wait_task(auth_client, r_auto.json()["tasks"][0]["task_id"])
    assert t_auto["status"] == "done", t_auto.get("error")
    with pymupdf.open(t_auto["output_path"]) as pdf:
        assert pdf[0].rect.width > pdf[0].rect.height  # 2400x1800 landscape
        assert pdf[2].rect.height > pdf[2].rect.width  # 600x1200 portrait
        assert pdf[0].rect.width == pytest.approx(841.89, abs=0.5)
        assert pdf[2].rect.height == pytest.approx(841.89, abs=0.5)

    # 3. "fit_width": all pages have identical A4 width (595.28 pt), heights match image aspect ratios
    r_fw = auth_client.post(
        "/api/v1/doc/images-to-pdf",
        json={"file_ids": fids, "output_name": "fit_w.pdf", "page_size": "fit_width"},
    )
    t_fw = _wait_task(auth_client, r_fw.json()["tasks"][0]["task_id"])
    assert t_fw["status"] == "done", t_fw.get("error")
    with pymupdf.open(t_fw["output_path"]) as pdf:
        for page in pdf:
            assert page.rect.width == pytest.approx(595.28, abs=0.5)
        # 2400x1800 and 320x240 share identical 4:3 aspect ratio -> identical page height!
        assert pdf[0].rect.height == pytest.approx(pdf[1].rect.height, abs=1.0)
        # 600x1200 portrait -> height ~= 2x width
        assert pdf[2].rect.height == pytest.approx(595.28 * 2, abs=1.5)


def test_pdf_merge_normalize_a4_pptx_editable_fit_and_huge_preview(tmp_path: Path, monkeypatch):
    from pptx import Presentation

    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    auth_client = _auth_client()

    # Build two PDFs with vastly different page sizes: small 300x400 and huge 3600x2400
    small_pdf = tmp_path / "small.pdf"
    with pymupdf.open() as d:
        p = d.new_page(width=300, height=400)
        p.insert_text((30, 80), "Small Page", fontsize=16)
        d.save(str(small_pdf))

    huge_pdf = tmp_path / "huge.pdf"
    with pymupdf.open() as d:
        p = d.new_page(width=3600, height=2400)
        p.insert_text((200, 400), "Huge Poster Page", fontsize=48)
        d.save(str(huge_pdf))

    fids = [
        f["file_id"]
        for f in auth_client.post(
            "/api/v1/files/register-local",
            json={"paths": [str(small_pdf), str(huge_pdf)]},
        ).json()["files"]
    ]

    # 1. Huge PDF page online preview must stay within safe pixel bounds (HTTP 200, not 422!)
    pv = auth_client.get(f"/api/v1/files/{fids[1]}/preview-page/1?dpi=160")
    assert pv.status_code == 200, pv.text
    with Image.open(io.BytesIO(pv.content)) as im_pv:
        assert max(im_pv.size) <= 2405

    # 2. PDF merge with normalize_a4=True scales both into uniform A4 portrait / landscape pages
    r_merge = auth_client.post(
        "/api/v1/pdf/merge",
        json={"file_ids": fids, "output_name": "norm_a4.pdf", "normalize_a4": True},
    )
    assert r_merge.status_code == 200
    t_merge = _wait_task(auth_client, r_merge.json()["tasks"][0]["task_id"])
    assert t_merge["status"] == "done", t_merge.get("error")
    with pymupdf.open(t_merge["output_path"]) as merged:
        assert len(merged) == 2
        assert merged[0].rect.width == pytest.approx(595.28, abs=0.5)
        assert merged[0].rect.height == pytest.approx(841.89, abs=0.5)
        assert merged[1].rect.width == pytest.approx(841.89, abs=0.5)
        assert merged[1].rect.height == pytest.approx(595.28, abs=0.5)

    # 3. PDF -> PPTX (editable) on mixed-size PDF keeps slide <= 1440pt and all shapes inside slide bounds
    mixed_pdf = tmp_path / "mixed.pdf"
    with pymupdf.open() as d:
        p1 = d.new_page(width=2400, height=1800)
        p1.insert_text((100, 120), "Slide One", fontsize=30)
        p2 = d.new_page(width=4000, height=3000)
        p2.insert_text((2800, 2200), "Bottom Right Text", fontsize=36)
        d.save(str(mixed_pdf))
    [mixed_id] = [
        f["file_id"]
        for f in auth_client.post("/api/v1/files/register-local", json={"paths": [str(mixed_pdf)]}).json()["files"]
    ]
    r_ppt = auth_client.post(
        "/api/v1/doc/batch-convert",
        json={"file_ids": [mixed_id], "target_format": "pptx", "pptx_mode": "editable"},
    )
    t_ppt = _wait_task(auth_client, r_ppt.json()["tasks"][0]["task_id"])
    assert t_ppt["status"] == "done", t_ppt.get("error")
    prs = Presentation(t_ppt["output_path"])
    assert len(prs.slides) == 2
    assert prs.slide_width <= int(1440 * 12700) + 12700
    for slide in prs.slides:
        for shape in slide.shapes:
            assert shape.left >= 0 and shape.top >= 0
            assert shape.left < prs.slide_width
            assert shape.top < prs.slide_height
