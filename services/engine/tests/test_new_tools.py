"""Integration tests for OmniToolbox new Image, Video, and PDF Watermark/Encrypt/Decrypt endpoints."""

from __future__ import annotations

import subprocess
import time
from pathlib import Path

import pymupdf
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.core.auth import SESSION_HEADER_NAME
from app.core.config import config
from app.core.env_check import find_ffmpeg
from app.core.proc_utils import hidden_subprocess_kwargs
from app.main import app
from app.services.audio_processor import probe_media

client = TestClient(
    app,
    base_url="http://127.0.0.1",
    client=("127.0.0.1", 50001),
    headers={SESSION_HEADER_NAME: config.session_token},
)


def _wait_task(task_id: str, timeout: float = 45.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        r = client.get(f"/api/v1/tasks/{task_id}")
        assert r.status_code == 200
        rec = r.json()
        if rec["status"] in ("done", "error", "cancelled"):
            return rec
        time.sleep(0.1)
    raise TimeoutError(f"Task {task_id} timed out")


def _register(paths: list[Path]) -> list[dict]:
    r = client.post("/api/v1/files/register-local", json={"paths": [str(p) for p in paths]})
    assert r.status_code == 200, r.text
    return r.json()["files"]


def _make_sample_image(path: Path, size=(640, 480), color=(40, 120, 220, 255)) -> Path:
    im = Image.new("RGBA", size, color)
    draw = ImageDraw.Draw(im)
    m = max(4, min(40, size[0] // 5, size[1] // 5))
    draw.rectangle([m, m, size[0] - m, size[1] - m], outline=(255, 255, 255, 255), width=4)
    im.save(path, format="PNG")
    return path


def _make_sample_pdf(path: Path, pages: int = 2) -> Path:
    doc = pymupdf.open()
    for i in range(pages):
        p = doc.new_page(width=595, height=842)
        p.insert_text((72, 90), f"OmniToolbox Sample Page {i + 1}", fontsize=18)
    doc.save(str(path))
    doc.close()
    return path


def _make_sample_video(path: Path) -> Path:
    ffmpeg = find_ffmpeg()
    assert ffmpeg, "ffmpeg required"
    subprocess.run(
        [
            ffmpeg, "-nostdin", "-y",
            "-f", "lavfi", "-i", "testsrc2=size=320x240:duration=2:rate=20",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
            "-shortest", str(path),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        **hidden_subprocess_kwargs(),
    )
    return path


def test_image_compress_convert_resize_watermark(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    src = _make_sample_image(tmp_path / "sample.png", (640, 480))
    logo = _make_sample_image(tmp_path / "logo.png", (120, 60), (255, 60, 60, 200))
    reg_src, reg_logo = _register([src, logo])
    assert reg_src["meta"]["width"] == 640
    assert reg_src["meta"]["height"] == 480

    # 1. Compress
    r = client.post("/api/v1/image/compress", json={"file_ids": [reg_src["file_id"]], "preset": "balanced", "strip_exif": True})
    assert r.status_code == 200
    t = _wait_task(r.json()["tasks"][0]["task_id"])
    assert t["status"] == "done"
    assert Path(t["output_path"]).is_file()

    # 2. Convert to JPG & ICO
    for fmt in ("jpg", "webp", "ico"):
        r2 = client.post("/api/v1/image/convert", json={"file_ids": [reg_src["file_id"]], "target_format": fmt})
        assert r2.status_code == 200
        t2 = _wait_task(r2.json()["tasks"][0]["task_id"])
        assert t2["status"] == "done"
        assert Path(t2["output_path"]).suffix.lower() == f".{fmt}"

    # 3. Resize & Rotate 90° (640x480 rotated 90° -> 480x640, scaled 50% -> 240x320)
    r3 = client.post(
        "/api/v1/image/resize-rotate",
        json={"file_ids": [reg_src["file_id"]], "mode": "percent", "percent": 50, "rotate_angle": 90},
    )
    assert r3.status_code == 200
    t3 = _wait_task(r3.json()["tasks"][0]["task_id"])
    assert t3["status"] == "done"
    with Image.open(t3["output_path"]) as im3:
        assert im3.size == (240, 320)

    # 4. Watermark (Chinese text tiled + Logo image bottom_right)
    r4 = client.post(
        "/api/v1/image/watermark",
        json={"file_ids": [reg_src["file_id"]], "mode": "text", "text": "内部资料 · 严禁外传", "position": "tile"},
    )
    assert r4.status_code == 200
    assert _wait_task(r4.json()["tasks"][0]["task_id"])["status"] == "done"

    r5 = client.post(
        "/api/v1/image/watermark",
        json={
            "file_ids": [reg_src["file_id"]],
            "mode": "image",
            "watermark_file_id": reg_logo["file_id"],
            "position": "bottom_right",
        },
    )
    assert r5.status_code == 200
    assert _wait_task(r5.json()["tasks"][0]["task_id"])["status"] == "done"


def test_pdf_watermark_encrypt_decrypt_roundtrip(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    pdf_path = _make_sample_pdf(tmp_path / "contract.pdf", pages=2)
    logo_path = _make_sample_image(tmp_path / "seal.png", (100, 100), (220, 40, 40, 180))
    [reg_pdf, reg_logo] = _register([pdf_path, logo_path])

    # 1. PDF Chinese text watermark
    rw = client.post(
        "/api/v1/pdf/watermark",
        json={"file_ids": [reg_pdf["file_id"]], "mode": "text", "text": "机密合同 · 仅供审阅", "position": "tile"},
    )
    assert rw.status_code == 200
    tw = _wait_task(rw.json()["tasks"][0]["task_id"])
    assert tw["status"] == "done"
    with pymupdf.open(tw["output_path"]) as wdoc:
        assert len(wdoc) == 2
        assert "OmniToolbox Sample Page 1" in wdoc[0].get_text()

    # 2. PDF Image Logo watermark
    rw2 = client.post(
        "/api/v1/pdf/watermark",
        json={
            "file_ids": [reg_pdf["file_id"]],
            "mode": "image",
            "watermark_file_id": reg_logo["file_id"],
            "position": "bottom_right",
            "pages_scope": "first",
        },
    )
    assert rw2.status_code == 200
    assert _wait_task(rw2.json()["tasks"][0]["task_id"])["status"] == "done"

    # 3. Encrypt PDF with AES-256
    re_enc = client.post(
        "/api/v1/pdf/encrypt",
        json={
            "file_ids": [reg_pdf["file_id"]],
            "user_password": "secret123",
            "allow_print": False,
            "allow_copy": False,
        },
    )
    assert re_enc.status_code == 200
    te = _wait_task(re_enc.json()["tasks"][0]["task_id"])
    assert te["status"] == "done"
    enc_path = Path(te["output_path"])
    with pymupdf.open(str(enc_path)) as edoc:
        assert bool(edoc.needs_pass) is True
        assert edoc.authenticate("wrong") == 0
        assert edoc.authenticate("secret123") > 0

    [reg_enc] = _register([enc_path])
    assert reg_enc["meta"].get("encrypted") is True

    # 4. Wrong password decrypt fails cleanly
    rd_bad = client.post("/api/v1/pdf/decrypt", json={"file_ids": [reg_enc["file_id"]], "password": "wrong"})
    assert rd_bad.status_code == 200
    td_bad = _wait_task(rd_bad.json()["tasks"][0]["task_id"])
    assert td_bad["status"] == "error"
    assert "密码不正确" in (td_bad.get("error") or "")

    # 5. Correct password decrypt produces clean unprotected PDF
    rd_ok = client.post("/api/v1/pdf/decrypt", json={"file_ids": [reg_enc["file_id"]], "password": "secret123"})
    assert rd_ok.status_code == 200
    td_ok = _wait_task(rd_ok.json()["tasks"][0]["task_id"])
    assert td_ok["status"] == "done"
    with pymupdf.open(td_ok["output_path"]) as ddoc:
        assert not ddoc.needs_pass
        assert len(ddoc) == 2


@pytest.mark.skipif(not find_ffmpeg(), reason="FFmpeg not available")
def test_video_compress_trim_convert_gif(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    vid = _make_sample_video(tmp_path / "clip.mp4")
    [reg_vid] = _register([vid])
    assert reg_vid["meta"]["media"]["width"] == 320
    assert reg_vid["meta"]["media"]["height"] == 240

    # 1. Compress
    r1 = client.post(
        "/api/v1/video/compress",
        json={"file_ids": [reg_vid["file_id"]], "preset": "wechat", "resolution": "480p"},
    )
    assert r1.status_code == 200
    t1 = _wait_task(r1.json()["tasks"][0]["task_id"])
    assert t1["status"] == "done"
    assert Path(t1["output_path"]).stat().st_size > 0

    # 2. Trim (frame-accurate)
    r2 = client.post(
        "/api/v1/video/trim",
        json={"file_id": reg_vid["file_id"], "start_time": "00:00:00", "end_time": "00:00:01", "lossless": False},
    )
    assert r2.status_code == 200
    t2 = _wait_task(r2.json()["tasks"][0]["task_id"])
    assert t2["status"] == "done"
    trimmed_meta = probe_media(Path(t2["output_path"]))
    assert 0.6 <= trimmed_meta["duration"] <= 1.4

    # 3. Convert to MOV with mute=True (audio stream removed)
    r3 = client.post(
        "/api/v1/video/convert",
        json={"file_ids": [reg_vid["file_id"]], "target_format": "mov", "mute": True},
    )
    assert r3.status_code == 200
    t3 = _wait_task(r3.json()["tasks"][0]["task_id"])
    assert t3["status"] == "done"
    muted_meta = probe_media(Path(t3["output_path"]))
    assert muted_meta["audio_codec"] == ""

    # 4. Video to GIF
    r4 = client.post(
        "/api/v1/video/to-gif",
        json={"file_id": reg_vid["file_id"], "start_time": "00:00:00", "end_time": "00:00:01", "fps": 8, "width": 240},
    )
    assert r4.status_code == 200
    t4 = _wait_task(r4.json()["tasks"][0]["task_id"])
    assert t4["status"] == "done"
    with Image.open(t4["output_path"]) as gif_im:
        assert gif_im.format == "GIF"
        assert gif_im.width == 240
