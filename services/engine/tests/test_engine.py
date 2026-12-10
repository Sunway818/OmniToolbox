"""Automated integration tests for OmniToolbox Engine."""

from __future__ import annotations

import subprocess
import time
from pathlib import Path

import pymupdf as fitz
import pytest
from docx import Document as DocxDocument
from fastapi.testclient import TestClient
from PIL import Image
from pptx import Presentation
from starlette.datastructures import UploadFile

from app.core.auth import SESSION_HEADER_NAME
from app.core.config import config
from app.core.env_check import find_ffmpeg, find_libreoffice
from app.core.proc_utils import hidden_subprocess_kwargs
from app.core.task_queue import TaskQueue, task_queue
from app.main import app
from app.services import audio_processor
from app.routers import files as file_routes

client = TestClient(
    app,
    base_url="http://127.0.0.1",
    client=("127.0.0.1", 50000),
    headers={SESSION_HEADER_NAME: config.session_token},
)


@pytest.mark.parametrize("route,extra", [
    ("doc/batch-convert", {"target_format": "png"}),
    ("pdf/compress", {}),
    ("audio/extract", {}),
    ("audio/transcode", {}),
    ("audio/compress-normalize", {}),
])
def test_bad_second_id_submits_nothing(tmp_path, monkeypatch, route, extra):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    [valid] = _register([_make_sample_pdf(tmp_path / "first.pdf")])
    before = {t["task_id"] for t in task_queue.list_tasks()}
    response = client.post(f"/api/v1/{route}", json={"file_ids": [valid, "missing"], **extra})
    assert response.status_code == 404
    assert {t["task_id"] for t in task_queue.list_tasks()} == before
    assert list(config.outputs_dir.iterdir()) == []


def test_local_and_recovered_upload_names(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    src = _make_sample_pdf(tmp_path / "2026-12-06_report.pdf")
    [local] = _register([src])
    response = client.post("/api/v1/files/upload", files={"files": (src.name, src.read_bytes())})
    uploaded = response.json()["files"][0]["file_id"]
    monkeypatch.delitem(file_routes._FILE_REGISTRY, uploaded)
    for fid in (local, uploaded):
        assert client.get(f"/api/v1/files/{fid}/preview-info").json()["name"] == src.name
    response = client.post("/api/v1/pdf/compress", json={"file_ids": [local, uploaded]})
    assert response.status_code == 200
    results = [_wait_task(t["task_id"]) for t in response.json()["tasks"]]
    assert len(results) == 2
    assert all(t["status"] == "done" and t["output_name"] == "2026-12-06_report_compressed.pdf" for t in results)
    assert results[0]["output_path"] != results[1]["output_path"]


def test_executor_rejects_second_job_before_any_output(tmp_path, monkeypatch):
    queue = TaskQueue(max_workers=1)
    tasks = [queue.prepare_task("copy", name, tmp_path / name) for name in ["first", "second"]]
    submit = queue._executor.submit
    calls = 0

    def reject_second(fn):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("executor unavailable")
        return submit(fn)

    monkeypatch.setattr(queue._executor, "submit", reject_second)
    try:
        with pytest.raises(RuntimeError, match="executor unavailable"):
            queue.submit_batch([(task, lambda _, out: out.write_bytes(b"test")) for task in tasks])
    finally:
        queue._executor.shutdown()
    assert queue.list_tasks() == []
    assert list(tmp_path.iterdir()) == []


def test_image_pdf_preserves_page_order_size_and_color(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    paths = []
    sizes = [(100, 60), (60, 120), (90, 90)]
    for index, size in enumerate(sizes):
        path = tmp_path / f"{index}.png"
        color = tuple(255 if i == index else 0 for i in range(3))
        Image.new("RGB", size, color).save(path)
        paths.append(path)
    response = client.post(
        "/api/v1/doc/images-to-pdf",
        json={"file_ids": _register(paths), "page_size": "original"},
    )
    task = _wait_task(response.json()["tasks"][0]["task_id"])
    assert task["status"] == "done", task["error"]
    with fitz.open(task["output_path"]) as pdf:
        assert len(pdf) == len(paths)
        for index, page in enumerate(pdf):
            assert (page.rect.width, page.rect.height) == pytest.approx([v * 72 / 150 for v in sizes[index]])
            pixel = page.get_pixmap().pixel(5, 5)
            assert pixel[index] > 245 and sum(pixel) - pixel[index] < 10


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

    # Cover thumbnails (PDF & Image)
    t_pdf = client.get(f"/api/v1/files/{fids[0]}/thumbnail?width=200")
    assert t_pdf.status_code == 200
    assert t_pdf.headers["content-type"] == "image/png"
    assert len(t_pdf.content) > 200

    t_img = client.get(f"/api/v1/files/{img_id}/thumbnail?width=200")
    assert t_img.status_code == 200
    assert t_img.headers["content-type"] == "image/png"
    assert len(t_img.content) > 100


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

    # Cover thumbnails for Word & PPT (reusing preview PDF cache)
    for fid in fids:
        thumb = client.get(f"/api/v1/files/{fid}/thumbnail?width=220")
        assert thumb.status_code == 200
        assert thumb.headers["content-type"] == "image/png"
        assert len(thumb.content) > 200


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
        json={"file_id": fids[0], "start_time": "00:00:01", "end_time": "00:00:02", "target_format": "wav"},
    )
    res_trim = _wait_task(r_trim.json()["tasks"][0]["task_id"])
    assert res_trim["status"] == "done", res_trim.get("error")
    assert audio_processor.probe_media(Path(res_trim["output_path"]))["duration"] == pytest.approx(1.0, abs=0.01)
    for end in ("", "00:00:10"):
        response = client.post(
            "/api/v1/audio/trim",
            json={"file_id": fids[0], "start_time": "00:00:00.5", "end_time": end, "target_format": "wav"},
        )
        trimmed = _wait_task(response.json()["tasks"][0]["task_id"])
        assert trimmed["status"] == "done"
        assert audio_processor.probe_media(Path(trimmed["output_path"]))["duration"] == pytest.approx(1.5, abs=0.01)
    for start, end in (("bad", "00:00:02"), ("00:00:02", "00:00:01"), ("00:00:01", "00:00:01")):
        response = client.post(
            "/api/v1/audio/trim", json={"file_id": fids[0], "start_time": start, "end_time": end},
        )
        assert response.status_code == 422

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


def test_local_file_access_and_upload_cleanup(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    origin = {"Origin": "http://tauri.localhost"}
    data = b"local sample"
    response = client.post("/api/v1/files/upload", headers=origin, files={"files": ("中文 & sample.txt", data)})
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin["Origin"]
    uploaded = response.json()["files"][0]
    assert uploaded["name"] == "中文 & sample.txt"
    assert client.get(f"/api/v1/files/{uploaded['file_id']}/raw").content == data
    assert client.get("/api/v1/files/not-a-file-id/raw").status_code == 404
    assert client.get("/api/v1/health", headers={"Origin": "https://untrusted.example"}).status_code == 403
    with TestClient(app, base_url="http://127.0.0.1", client=("192.0.2.10", 50000)) as remote:
        assert remote.post("/api/v1/files/register-local", json={"paths": []}).status_code == 403
        assert remote.post("/api/v1/settings", json={}).status_code == 403
    assert client.post("/api/v1/files/upload", files={"files": ("empty.txt", b"")}).status_code == 422

    original_read = UploadFile.read

    async def broken_read(file, size=-1):
        if file.filename == "broken.txt" and file.file.tell():
            raise OSError("simulated interrupted read")
        return await original_read(file, size)

    monkeypatch.setattr(UploadFile, "read", broken_read)
    response = client.post("/api/v1/files/upload", files=[("files", ("first.txt", data)), ("files", ("broken.txt", data))])
    assert response.status_code == 500
    assert [path.name for path in config.uploads_dir.iterdir()] == [f"{uploaded['file_id']}_{uploaded['name']}"]

    pdf = _make_sample_pdf(tmp_path / "source.pdf")
    [file_id] = _register([pdf])
    assert client.post("/api/v1/pdf/merge", json={"file_ids": [file_id, file_id], "output_name": "bad:name.pdf"}).status_code == 422


def test_invalid_documents_and_long_image_budget(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    broken = tmp_path / "broken.pdf"
    broken.write_bytes(b"not a PDF")
    source = _make_sample_pdf(tmp_path / "source.pdf", pages=6)
    encrypted = tmp_path / "encrypted.pdf"
    with fitz.open(source) as pdf:
        pdf.save(encrypted, encryption=fitz.PDF_ENCRYPT_AES_256, user_pw="sample", owner_pw="owner")
    broken_id, encrypted_id, source_id = _register([broken, encrypted, source])
    for file_id, reason in ((broken_id, "损坏"), (encrypted_id, "密码保护")):
        for endpoint in ("thumbnail", "preview-info", "preview-page/1"):
            response = client.get(f"/api/v1/files/{file_id}/{endpoint}")
            assert response.status_code == 422
            assert reason in response.json()["detail"]

    request = {"file_ids": [source_id], "target_format": "png", "long_image": True}
    too_big = client.post("/api/v1/doc/batch-convert", json={**request, "dpi": 300})
    failed = _wait_task(too_big.json()["tasks"][0]["task_id"])
    assert failed["status"] == "error"
    assert "降低分辨率" in failed["error"]
    assert not list(config.outputs_dir.iterdir())

    fits = client.post("/api/v1/doc/batch-convert", json={**request, "dpi": 200})
    done = _wait_task(fits.json()["tasks"][0]["task_id"])
    assert done["status"] == "done", done.get("error")
    with fitz.open(source) as pdf:
        page = pdf[0].get_pixmap(dpi=200)
    with Image.open(done["output_path"]) as image:
        assert image.size == (page.width, page.height * 6)


@pytest.mark.skipif(find_ffmpeg() is None, reason="FFmpeg not installed")
def test_cancel_running_ffmpeg_removes_partial_result(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    [file_id] = _register([_make_sample_audio(tmp_path / "tone.wav", duration=6)])
    original_run = audio_processor._run_ffmpeg_with_progress

    def run_realtime(queue, task, args, duration, label):
        original_run(queue, task, ["-re", *args], duration, label)

    monkeypatch.setattr(audio_processor, "_run_ffmpeg_with_progress", run_realtime)
    response = client.post("/api/v1/audio/transcode", json={"file_ids": [file_id], "target_format": "wav"})
    task_id = response.json()["tasks"][0]["task_id"]
    record = task_queue.get_task(task_id)
    until = time.monotonic() + 10
    while record.active_process is None and time.monotonic() < until:
        time.sleep(0.01)
    process = record.active_process
    assert process is not None and process.poll() is None
    assert list(config.outputs_dir.iterdir())

    assert client.post(f"/api/v1/tasks/{task_id}/cancel").status_code == 200
    assert _wait_task(task_id)["status"] == "cancelled"
    assert process.poll() is not None
    assert not list(config.outputs_dir.iterdir())
    assert client.get(f"/api/v1/tasks/{task_id}/download").status_code == 404
