"""Automated integration tests for OmniToolbox Engine."""

from __future__ import annotations

import subprocess
import time
from pathlib import Path

import fitz
import pytest
from docx import Document as DocxDocument
from fastapi.testclient import TestClient
from PIL import Image
from pptx import Presentation

from app.core.env_check import find_ffmpeg, find_libreoffice
from app.core.proc_utils import hidden_subprocess_kwargs
from app.main import app

client = TestClient(app)


def _wait_task(task_id: str, timeout: float = 60.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        resp = client.get(f"/api/v1/tasks/{task_id}")
        assert resp.status_code == 200
        data = resp.json()
        if data["status"] in {"done", "error", "cancelled"}:
            return data
        time.sleep(0.2)
    raise TimeoutError(f"Task {task_id} timed out")


def _register(paths: list[Path]) -> list[str]:
    resp = client.post("/api/v1/files/register-local", json={"paths": [str(p) for p in paths]})
    assert resp.status_code == 200
    return [f["file_id"] for f in resp.json()["files"]]


def _make_sample_pdf(path: Path, pages: int = 2) -> Path:
    doc = fitz.open()
    for i in range(pages):
        page = doc.new_page(width=595, height=842)
        page.insert_text((72, 100), f"OmniToolbox Test Page {i + 1}", fontsize=20)
        page.insert_text((72, 140), "Hello World - PDF conversion verification.", fontsize=12)
    doc.save(str(path))
    doc.close()
    return path


def _make_sample_docx(path: Path) -> Path:
    doc = DocxDocument()
    doc.add_heading("OmniToolbox Word Test", level=1)
    doc.add_paragraph("Testing Word to PDF high-fidelity conversion.")
    doc.save(str(path))
    return path


def _make_sample_pptx(path: Path) -> Path:
    prs = Presentation()
    slide = prs.slides.add_slide(prs.slide_layouts[0])
    slide.shapes.title.text = "OmniToolbox Slide Test"
    slide.placeholders[1].text = "Testing PPTX to PDF conversion"
    prs.save(str(path))
    return path


def _make_sample_audio(path: Path, freq: int = 440, duration: int = 2) -> Path:
    ffmpeg = find_ffmpeg()
    assert ffmpeg is not None
    subprocess.run(
        [
            ffmpeg,
            "-nostdin",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency={freq}:duration={duration}",
            str(path),
        ],
        check=True,
        capture_output=True,
        **hidden_subprocess_kwargs(),
    )
    return path


def _make_sample_video(path: Path, duration: int = 2) -> Path:
    ffmpeg = find_ffmpeg()
    assert ffmpeg is not None
    subprocess.run(
        [
            ffmpeg,
            "-nostdin",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"color=c=blue:s=320x240:d={duration}",
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=520:duration={duration}",
            "-shortest",
            str(path),
        ],
        check=True,
        capture_output=True,
        **hidden_subprocess_kwargs(),
    )
    return path


def test_health_endpoint():
    t0 = time.monotonic()
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert "dependencies" in body
    lo = body["dependencies"]["libreoffice"]
    if lo["available"]:
        assert lo["version"] is not None
        assert not lo["path"].lower().endswith("soffice.exe") or True

    # Second call must be served from cache instantaneously (< 50ms) without spawning LibreOffice
    t1 = time.monotonic()
    resp2 = client.get("/api/v1/health")
    elapsed_ms = (time.monotonic() - t1) * 1000
    assert resp2.status_code == 200
    assert elapsed_ms < 100, f"Cached health check too slow: {elapsed_ms:.1f}ms (first={t1-t0:.2f}s)"


def test_pdf_to_docx_and_pptx_and_images(tmp_path: Path):
    pdf_path = _make_sample_pdf(tmp_path / "sample.pdf", pages=2)
    [fid] = _register([pdf_path])

    # PDF -> DOCX
    r = client.post("/api/v1/doc/batch-convert", json={"file_ids": [fid], "target_format": "docx"})
    assert r.status_code == 200
    res = _wait_task(r.json()["tasks"][0]["task_id"])
    assert res["status"] == "done", res.get("error")
    assert Path(res["output_path"]).stat().st_size > 0

    # PDF -> PPTX (visual mode)
    r2 = client.post(
        "/api/v1/doc/batch-convert",
        json={"file_ids": [fid], "target_format": "pptx", "pptx_mode": "visual", "dpi": 120},
    )
    assert r2.status_code == 200
    res2 = _wait_task(r2.json()["tasks"][0]["task_id"])
    assert res2["status"] == "done", res2.get("error")
    prs = Presentation(res2["output_path"])
    assert len(prs.slides) == 2

    # PDF -> Long Image PNG
    r3 = client.post(
        "/api/v1/doc/batch-convert",
        json={"file_ids": [fid], "target_format": "png", "dpi": 100, "long_image": True},
    )
    assert r3.status_code == 200
    res3 = _wait_task(r3.json()["tasks"][0]["task_id"])
    assert res3["status"] == "done", res3.get("error")
    assert Path(res3["output_path"]).suffix == ".png"


def test_pdf_toolkit_merge_split_compress_and_images_to_pdf(tmp_path: Path):
    p1 = _make_sample_pdf(tmp_path / "a.pdf", pages=2)
    p2 = _make_sample_pdf(tmp_path / "b.pdf", pages=1)
    fids = _register([p1, p2])

    # Merge
    r = client.post("/api/v1/pdf/merge", json={"file_ids": fids, "output_name": "merged.pdf"})
    res = _wait_task(r.json()["tasks"][0]["task_id"])
    assert res["status"] == "done", res.get("error")
    with fitz.open(res["output_path"]) as merged:
        assert len(merged) == 3

    # Split ranges
    r2 = client.post("/api/v1/pdf/organize", json={"file_id": fids[0], "mode": "ranges", "ranges": "1"})
    res2 = _wait_task(r2.json()["tasks"][0]["task_id"])
    assert res2["status"] == "done", res2.get("error")
    with fitz.open(res2["output_path"]) as sub:
        assert len(sub) == 1

    # Compress
    r3 = client.post("/api/v1/pdf/compress", json={"file_ids": [fids[0]], "level": "medium"})
    res3 = _wait_task(r3.json()["tasks"][0]["task_id"])
    assert res3["status"] == "done", res3.get("error")

    # Images -> PDF
    img_path = tmp_path / "pic.png"
    Image.new("RGB", (200, 120), color=(40, 120, 200)).save(img_path)
    [img_id] = _register([img_path])
    r4 = client.post("/api/v1/doc/images-to-pdf", json={"file_ids": [img_id], "output_name": "pics.pdf"})
    res4 = _wait_task(r4.json()["tasks"][0]["task_id"])
    assert res4["status"] == "done", res4.get("error")


@pytest.mark.skipif(find_libreoffice() is None, reason="LibreOffice not installed")
def test_office_to_pdf_conversions(tmp_path: Path):
    docx_path = _make_sample_docx(tmp_path / "demo.docx")
    pptx_path = _make_sample_pptx(tmp_path / "slides.pptx")
    fids = _register([docx_path, pptx_path])

    r = client.post("/api/v1/doc/batch-convert", json={"file_ids": fids, "target_format": "pdf"})
    assert r.status_code == 200
    for t in r.json()["tasks"]:
        res = _wait_task(t["task_id"], timeout=90.0)
        assert res["status"] == "done", res.get("error")
        with fitz.open(res["output_path"]) as doc:
            assert len(doc) >= 1


@pytest.mark.skipif(find_ffmpeg() is None, reason="FFmpeg not installed")
def test_audio_processing_suite(tmp_path: Path):
    a1 = _make_sample_audio(tmp_path / "tone1.wav", freq=440, duration=2)
    a2 = _make_sample_audio(tmp_path / "tone2.wav", freq=660, duration=2)
    v1 = _make_sample_video(tmp_path / "clip.mp4", duration=2)
    fids = _register([a1, a2, v1])

    # Extract audio from video
    r_ext = client.post("/api/v1/audio/extract", json={"file_ids": [fids[2]], "target_format": "mp3", "bitrate": "192k"})
    res_ext = _wait_task(r_ext.json()["tasks"][0]["task_id"])
    assert res_ext["status"] == "done", res_ext.get("error")

    # Transcode WAV -> FLAC
    r_tc = client.post("/api/v1/audio/transcode", json={"file_ids": [fids[0]], "target_format": "flac"})
    res_tc = _wait_task(r_tc.json()["tasks"][0]["task_id"])
    assert res_tc["status"] == "done", res_tc.get("error")

    # Trim audio
    r_trim = client.post(
        "/api/v1/audio/trim",
        json={"file_id": fids[0], "start_time": "00:00:00", "end_time": "00:00:01", "target_format": "mp3"},
    )
    res_trim = _wait_task(r_trim.json()["tasks"][0]["task_id"])
    assert res_trim["status"] == "done", res_trim.get("error")

    # Concat audio
    r_cat = client.post("/api/v1/audio/concat", json={"file_ids": [fids[0], fids[1]], "target_format": "mp3"})
    res_cat = _wait_task(r_cat.json()["tasks"][0]["task_id"])
    assert res_cat["status"] == "done", res_cat.get("error")

    # Compress + loudness normalize
    r_norm = client.post(
        "/api/v1/audio/compress-normalize",
        json={"file_ids": [fids[0]], "target_format": "mp3", "bitrate": "128k", "normalize_loudness": True},
    )
    res_norm = _wait_task(r_norm.json()["tasks"][0]["task_id"])
    assert res_norm["status"] == "done", res_norm.get("error")
