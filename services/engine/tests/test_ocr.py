"""End-to-end regression tests for offline RapidOCR (images, scanned PDFs, searchable PDF, guards)."""

from __future__ import annotations

import io
import time
from pathlib import Path

import pymupdf
import pytest
from docx import Document as DocxDocument
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.core.config import config
from app.core.task_queue import TaskQueue
from app.main import app
from app.services import ocr_service
from app.services.image_processor import load_cjk_font


def _auth_client() -> TestClient:
    return TestClient(
        app,
        base_url="http://127.0.0.1",
        client=("127.0.0.1", 50010),
        headers={
            "Origin": "http://localhost:1420",
            "X-Omni-Session": config.session_token,
        },
    )


def _wait_task(client: TestClient, task_id: str, timeout: float = 60.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        resp = client.get(f"/api/v1/tasks/{task_id}")
        assert resp.status_code == 200
        data = resp.json()
        if data["status"] in {"done", "error", "cancelled"}:
            return data
        time.sleep(0.15)
    raise TimeoutError(f"OCR task {task_id} timed out")


def _make_text_image(path: Path, lines: list[str], fmt: str = "PNG") -> Path:
    img = Image.new("RGB", (760, 120 + 75 * len(lines)), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    font = load_cjk_font(36)
    y = 45
    for line in lines:
        draw.text((40, y), line, fill=(18, 18, 18), font=font)
        y += 75
    img.save(path, format=fmt)
    return path


def _register(client: TestClient, paths: list[Path]) -> list[str]:
    resp = client.post(
        "/api/v1/files/register-local",
        json={"paths": [str(p) for p in paths]},
    )
    assert resp.status_code == 200, resp.text
    return [f["file_id"] for f in resp.json()["files"]]


def test_ocr_health_check_fast_and_available():
    client = _auth_client()
    # Warm once, then assert fast cached response and ocr.available == True
    r1 = client.get("/api/v1/health")
    assert r1.status_code == 200
    body = r1.json()
    ocr_dep = body["dependencies"].get("ocr")
    assert ocr_dep is not None
    assert ocr_dep["available"] is True
    assert "RapidOCR" in (ocr_dep.get("version") or "")

    t0 = time.monotonic()
    r2 = client.get("/api/v1/health")
    assert r2.status_code == 200
    assert (time.monotonic() - t0) * 1000 < 100


def test_ocr_image_extract_txt_docx_searchable_pdf_and_merge(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    img1 = _make_text_image(tmp_path / "shot1.png", ["OmniToolbox 离线识字", "单号 2026001"], fmt="PNG")
    img2 = _make_text_image(tmp_path / "wechat_pic.jfif", ["微信截图文字测试", "Hello World"], fmt="JPEG")
    [id1, id2] = _register(client, [img1, img2])

    # 1. Single image -> TXT + inline meta preview + QuickLook kind="text"
    r_txt = client.post(
        "/api/v1/ocr/extract",
        json={"file_ids": [id1], "output_format": "txt"},
    )
    assert r_txt.status_code == 200, r_txt.text
    t_txt = _wait_task(client, r_txt.json()["tasks"][0]["task_id"])
    assert t_txt["status"] == "done", t_txt.get("error")
    assert t_txt["output_name"].endswith("_ocr.txt")
    txt_body = Path(t_txt["output_path"]).read_text(encoding="utf-8")
    assert "OmniToolbox" in txt_body
    assert "离线" in txt_body or "识字" in txt_body
    assert "2026001" in txt_body
    assert t_txt["meta"]["ocr_char_count"] >= 10
    assert "OmniToolbox" in t_txt["meta"]["ocr_text"]

    pv_info = client.get(f"/api/v1/tasks/{t_txt['task_id']}/preview-info")
    assert pv_info.status_code == 200
    assert pv_info.json()["kind"] == "text"
    raw_txt = client.get(f"/api/v1/tasks/{t_txt['task_id']}/raw")
    assert raw_txt.status_code == 200
    assert raw_txt.headers["content-type"].startswith("text/plain")
    assert "OmniToolbox" in raw_txt.text
    dl_txt = client.get(f"/api/v1/tasks/{t_txt['task_id']}/download")
    assert dl_txt.status_code == 200
    assert dl_txt.headers["content-type"].startswith("text/plain")
    assert "OmniToolbox" in dl_txt.content.decode("utf-8")

    # 2. Single image (.jfif) -> DOCX
    r_docx = client.post(
        "/api/v1/ocr/extract",
        json={"file_ids": [id2], "output_format": "docx"},
    )
    assert r_docx.status_code == 200
    t_docx = _wait_task(client, r_docx.json()["tasks"][0]["task_id"])
    assert t_docx["status"] == "done", t_docx.get("error")
    assert t_docx["output_name"].endswith("_ocr.docx")
    doc = DocxDocument(t_docx["output_path"])
    doc_text = "\n".join(p.text for p in doc.paragraphs)
    assert "Hello" in doc_text or "截图" in doc_text or "文字" in doc_text
    assert t_docx["meta"]["ocr_char_count"] > 0

    # 3. Two images merged -> single 2-page dual-layer searchable PDF
    r_merged_pdf = client.post(
        "/api/v1/ocr/extract",
        json={
            "file_ids": [id1, id2],
            "output_format": "searchable_pdf",
            "merge_output": True,
            "output_name": "scans_merged",
        },
    )
    assert r_merged_pdf.status_code == 200
    assert len(r_merged_pdf.json()["tasks"]) == 1
    t_pdf = _wait_task(client, r_merged_pdf.json()["tasks"][0]["task_id"])
    assert t_pdf["status"] == "done", t_pdf.get("error")
    assert t_pdf["output_name"] == "scans_merged.pdf"
    with pymupdf.open(t_pdf["output_path"]) as pdf:
        assert len(pdf) == 2
        p1_text = pdf[0].get_text()
        p2_text = pdf[1].get_text()
        assert "OmniToolbox" in p1_text and "2026001" in p1_text
        assert "Hello" in p2_text or "截图" in p2_text


def test_ocr_scanned_pdf_auto_vs_force_and_searchable_pdf(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    # Build a hybrid 2-page PDF:
    # Page 1: image-only scanned page (no native text layer)
    # Page 2: native digital text page (>= 15 non-whitespace chars)
    scan_img = _make_text_image(tmp_path / "scan_p1.png", ["扫描合同首页", "金额 8800 元"])
    hybrid_pdf = tmp_path / "hybrid.pdf"
    with pymupdf.open() as d:
        p1 = d.new_page(width=595.28, height=841.89)
        p1.insert_image(pymupdf.Rect(40, 80, 555, 360), filename=str(scan_img), keep_proportion=True)
        p2 = d.new_page(width=595.28, height=841.89)
        p2.insert_text((72, 120), "Digital Native Page Content 2026 OK", fontsize=20)
        d.save(str(hybrid_pdf))

    [pdf_id] = _register(client, [hybrid_pdf])

    # Auto mode: skips OCR on native page 2, runs OCR on scanned page 1, outputs searchable PDF
    r_auto = client.post(
        "/api/v1/ocr/extract",
        json={"file_ids": [pdf_id], "output_format": "searchable_pdf", "pdf_mode": "auto"},
    )
    assert r_auto.status_code == 200
    t_auto = _wait_task(client, r_auto.json()["tasks"][0]["task_id"])
    assert t_auto["status"] == "done", t_auto.get("error")
    assert t_auto["meta"]["ocr_page_count"] == 2
    assert t_auto["meta"]["ocr_ocr_pages"] == 1
    assert len(t_auto["meta"]["ocr_pages"]) == 2
    assert t_auto["meta"]["ocr_pages"][0]["file_id"] == pdf_id
    assert t_auto["meta"]["ocr_pages"][0]["kind"] == "pdf"
    assert t_auto["meta"]["ocr_pages"][0]["page"] == 1
    assert t_auto["meta"]["ocr_pages"][1]["page"] == 2

    detail_resp = client.get(f"/api/v1/tasks/{t_auto['task_id']}/ocr-detail")
    assert detail_resp.status_code == 200, detail_resp.text
    detail_json = detail_resp.json()
    assert detail_json["page_count"] == 2
    assert len(detail_json["pages"]) == 2
    assert "8800" in detail_json["pages"][0]["text"] or "合同" in detail_json["pages"][0]["text"]
    assert "Digital Native Page Content" in detail_json["pages"][1]["text"]

    with pymupdf.open(t_auto["output_path"]) as out_pdf:
        assert len(out_pdf) == 2
        assert "8800" in out_pdf[0].get_text() or "合同" in out_pdf[0].get_text()
        assert "Digital Native Page Content" in out_pdf[1].get_text()

    # Force mode: runs OCR on BOTH pages and exports TXT
    r_force = client.post(
        "/api/v1/ocr/extract",
        json={"file_ids": [pdf_id], "output_format": "txt", "pdf_mode": "force"},
    )
    assert r_force.status_code == 200
    t_force = _wait_task(client, r_force.json()["tasks"][0]["task_id"])
    assert t_force["status"] == "done", t_force.get("error")
    assert t_force["meta"]["ocr_ocr_pages"] == 2
    txt = Path(t_force["output_path"]).read_text(encoding="utf-8")
    assert "第 1 页" in txt and "第 2 页" in txt


def test_ocr_guards_encrypted_pdf_animated_gif_and_unsupported_ext(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    # 1. Encrypted PDF fails cleanly
    enc_pdf = tmp_path / "locked.pdf"
    with pymupdf.open() as d:
        d.new_page().insert_text((72, 72), "Secret")
        d.save(str(enc_pdf), encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="pass123", owner_pw="owner123")
    [enc_id] = _register(client, [enc_pdf])
    r_enc = client.post("/api/v1/ocr/extract", json={"file_ids": [enc_id], "output_format": "txt"})
    assert r_enc.status_code == 200
    t_enc = _wait_task(client, r_enc.json()["tasks"][0]["task_id"])
    assert t_enc["status"] == "error"
    assert "密码" in (t_enc.get("error") or "")

    # 2. Animated GIF rejected cleanly
    anim_gif = tmp_path / "anim.gif"
    Image.new("RGB", (80, 80), (255, 0, 0)).save(
        anim_gif, format="GIF", save_all=True, append_images=[Image.new("RGB", (80, 80), (0, 0, 255))], duration=100, loop=0
    )
    [gif_id] = _register(client, [anim_gif])
    r_gif = client.post("/api/v1/ocr/extract", json={"file_ids": [gif_id], "output_format": "txt"})
    t_gif = _wait_task(client, r_gif.json()["tasks"][0]["task_id"])
    assert t_gif["status"] == "error"
    assert "动图" in (t_gif.get("error") or "")

    # 3. Unsupported extension rejected at HTTP 422 before submitting any task
    bad_txt = tmp_path / "audio.mp3"
    bad_txt.write_bytes(b"ID3fake")
    [bad_id] = _register(client, [bad_txt])
    r_bad = client.post("/api/v1/ocr/extract", json={"file_ids": [bad_id], "output_format": "txt"})
    assert r_bad.status_code == 422


def _make_blank_image(path: Path, size: tuple[int, int] = (480, 320), fmt: str = "PNG") -> Path:
    Image.new("RGB", size, (255, 255, 255)).save(path, format=fmt)
    return path


def _wait_queue_task(queue: TaskQueue, task_id: str, timeout: float = 10.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        rec = queue.get_task(task_id)
        assert rec is not None
        if rec.status in {"done", "error", "cancelled"}:
            return rec.to_dict()
        time.sleep(0.02)
    raise TimeoutError(f"Queue task {task_id} timed out")


def test_ocr_blank_image_txt_succeeds_empty_and_downloadable(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    blank1 = _make_blank_image(tmp_path / "blank_page.png")
    blank2 = _make_blank_image(tmp_path / "blank_page_2.png")
    [blank_id, blank2_id] = _register(client, [blank1, blank2])

    # 1. Single blank PNG -> TXT completes cleanly with explicit no-text notice and strictly 0-byte TXT
    resp = client.post("/api/v1/ocr/extract", json={"file_ids": [blank_id], "output_format": "txt"})
    assert resp.status_code == 200, resp.text
    task = _wait_task(client, resp.json()["tasks"][0]["task_id"])
    assert task["status"] == "done", task.get("error")
    assert task["error"] is None
    assert "未识别到文字" in task["message"]
    assert task["output_size_bytes"] == 0
    assert task["meta"]["ocr_no_text"] is True
    assert task["meta"]["ocr_char_count"] == 0
    assert task["meta"]["ocr_text"] == ""

    out_path = Path(task["output_path"])
    assert out_path.is_file()
    assert out_path.read_bytes() == b""

    dl = client.get(f"/api/v1/tasks/{task['task_id']}/download")
    assert dl.status_code == 200
    assert dl.headers["content-type"].startswith("text/plain")
    assert dl.content == b""

    raw = client.get(f"/api/v1/tasks/{task['task_id']}/raw")
    assert raw.status_code == 200
    assert raw.content == b""

    pv = client.get(f"/api/v1/tasks/{task['task_id']}/preview-info")
    assert pv.status_code == 200
    assert pv.json()["kind"] == "text"

    detail = client.get(f"/api/v1/tasks/{task['task_id']}/ocr-detail")
    assert detail.status_code == 200
    assert detail.json()["full_text"] == ""
    assert detail.json()["char_count"] == 0
    assert detail.json()["no_text"] is True

    # 2. All-blank merged batch -> TXT also stays strictly 0 bytes (never fabricates notice into TXT body)
    resp_merged = client.post(
        "/api/v1/ocr/extract",
        json={
            "file_ids": [blank_id, blank2_id],
            "output_format": "txt",
            "merge_output": True,
            "output_name": "all_blank",
        },
    )
    assert resp_merged.status_code == 200, resp_merged.text
    t_merged = _wait_task(client, resp_merged.json()["tasks"][0]["task_id"])
    assert t_merged["status"] == "done", t_merged.get("error")
    assert "未识别到文字" in t_merged["message"]
    assert t_merged["output_size_bytes"] == 0
    assert t_merged["meta"]["ocr_no_text"] is True
    dl_merged = client.get(f"/api/v1/tasks/{t_merged['task_id']}/download")
    assert dl_merged.status_code == 200
    assert dl_merged.content == b""


def test_ocr_mixed_batch_blank_and_text_images_txt(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    blank = _make_blank_image(tmp_path / "empty_shot.png")
    text_img = _make_text_image(tmp_path / "real_shot.png", ["OmniToolbox 混合批次测试", "编号 2026999"])
    [blank_id, text_id] = _register(client, [blank, text_img])

    # 1. Unmerged batch: both tasks succeed; blank produces 0-byte TXT, text image preserves real text
    r_batch = client.post(
        "/api/v1/ocr/extract",
        json={"file_ids": [blank_id, text_id], "output_format": "txt", "merge_output": False},
    )
    assert r_batch.status_code == 200, r_batch.text
    submitted = r_batch.json()["tasks"]
    assert len(submitted) == 2

    t_blank = _wait_task(client, submitted[0]["task_id"])
    t_text = _wait_task(client, submitted[1]["task_id"])

    assert t_blank["status"] == "done", t_blank.get("error")
    assert "未识别到文字" in t_blank["message"]
    assert t_blank["meta"]["ocr_no_text"] is True
    dl_blank = client.get(f"/api/v1/tasks/{t_blank['task_id']}/download")
    assert dl_blank.status_code == 200
    assert dl_blank.content == b""

    assert t_text["status"] == "done", t_text.get("error")
    assert t_text["meta"]["ocr_no_text"] is False
    dl_text = client.get(f"/api/v1/tasks/{t_text['task_id']}/download")
    assert dl_text.status_code == 200
    decoded_text = dl_text.content.decode("utf-8")
    assert "OmniToolbox" in decoded_text
    assert "2026999" in decoded_text

    # 2. Merged batch: succeeds, preserves recognized text, and does not inject fake placeholder into TXT
    r_merged = client.post(
        "/api/v1/ocr/extract",
        json={
            "file_ids": [blank_id, text_id],
            "output_format": "txt",
            "merge_output": True,
            "output_name": "mixed_merged",
        },
    )
    assert r_merged.status_code == 200, r_merged.text
    t_merged = _wait_task(client, r_merged.json()["tasks"][0]["task_id"])
    assert t_merged["status"] == "done", t_merged.get("error")
    assert t_merged["meta"]["ocr_no_text"] is False
    assert t_merged["meta"]["ocr_page_count"] == 2
    dl_merged = client.get(f"/api/v1/tasks/{t_merged['task_id']}/download")
    assert dl_merged.status_code == 200
    merged_text = dl_merged.content.decode("utf-8")
    assert "OmniToolbox" in merged_text
    assert "2026999" in merged_text
    assert "未识别到文字" not in merged_text


def test_ocr_blank_and_text_docx_and_searchable_pdf_no_regression(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    blank = _make_blank_image(tmp_path / "blank_doc.png")
    text_img = _make_text_image(tmp_path / "text_doc.png", ["OmniToolbox 格式无回归", "Code 778899"])
    [blank_id, text_id] = _register(client, [blank, text_img])

    # Blank -> DOCX
    r_b_docx = client.post("/api/v1/ocr/extract", json={"file_ids": [blank_id], "output_format": "docx"})
    assert r_b_docx.status_code == 200
    t_b_docx = _wait_task(client, r_b_docx.json()["tasks"][0]["task_id"])
    assert t_b_docx["status"] == "done", t_b_docx.get("error")
    assert "未识别到文字" in t_b_docx["message"]
    assert t_b_docx["meta"]["ocr_no_text"] is True
    assert t_b_docx["output_size_bytes"] > 0
    dl_b_docx = client.get(f"/api/v1/tasks/{t_b_docx['task_id']}/download")
    assert dl_b_docx.status_code == 200
    assert len(dl_b_docx.content) > 0
    DocxDocument(io.BytesIO(dl_b_docx.content))

    # Blank -> Searchable PDF
    r_b_pdf = client.post("/api/v1/ocr/extract", json={"file_ids": [blank_id], "output_format": "searchable_pdf"})
    assert r_b_pdf.status_code == 200
    t_b_pdf = _wait_task(client, r_b_pdf.json()["tasks"][0]["task_id"])
    assert t_b_pdf["status"] == "done", t_b_pdf.get("error")
    assert "未识别到文字" in t_b_pdf["message"]
    assert t_b_pdf["meta"]["ocr_no_text"] is True
    assert t_b_pdf["output_size_bytes"] > 0
    dl_b_pdf = client.get(f"/api/v1/tasks/{t_b_pdf['task_id']}/download")
    assert dl_b_pdf.status_code == 200
    with pymupdf.open(stream=dl_b_pdf.content, filetype="pdf") as pdf_doc:
        assert len(pdf_doc) == 1

    # Normal text -> DOCX
    r_t_docx = client.post("/api/v1/ocr/extract", json={"file_ids": [text_id], "output_format": "docx"})
    assert r_t_docx.status_code == 200
    t_t_docx = _wait_task(client, r_t_docx.json()["tasks"][0]["task_id"])
    assert t_t_docx["status"] == "done", t_t_docx.get("error")
    assert t_t_docx["meta"]["ocr_no_text"] is False
    dl_t_docx = client.get(f"/api/v1/tasks/{t_t_docx['task_id']}/download")
    assert dl_t_docx.status_code == 200
    doc_text = "\n".join(p.text for p in DocxDocument(io.BytesIO(dl_t_docx.content)).paragraphs)
    assert "OmniToolbox" in doc_text and "778899" in doc_text

    # Normal text -> Searchable PDF
    r_t_pdf = client.post("/api/v1/ocr/extract", json={"file_ids": [text_id], "output_format": "searchable_pdf"})
    assert r_t_pdf.status_code == 200
    t_t_pdf = _wait_task(client, r_t_pdf.json()["tasks"][0]["task_id"])
    assert t_t_pdf["status"] == "done", t_t_pdf.get("error")
    assert t_t_pdf["meta"]["ocr_no_text"] is False
    dl_t_pdf = client.get(f"/api/v1/tasks/{t_t_pdf['task_id']}/download")
    assert dl_t_pdf.status_code == 200
    with pymupdf.open(stream=dl_t_pdf.content, filetype="pdf") as pdf_doc:
        assert len(pdf_doc) == 1
        extracted = pdf_doc[0].get_text()
        assert "OmniToolbox" in extracted and "778899" in extracted


def test_ocr_corrupt_inputs_and_engine_error_still_fail(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    # 1. Corrupt PNG bytes still fail cleanly
    corrupt_png = tmp_path / "corrupt.png"
    corrupt_png.write_bytes(b"\x89PNG\r\n\x1a\nnot-a-valid-png-stream")
    [corrupt_png_id] = _register(client, [corrupt_png])
    r_png = client.post("/api/v1/ocr/extract", json={"file_ids": [corrupt_png_id], "output_format": "txt"})
    assert r_png.status_code == 200
    t_png = _wait_task(client, r_png.json()["tasks"][0]["task_id"])
    assert t_png["status"] == "error"
    assert t_png.get("error")
    assert not Path(t_png["output_path"]).exists()
    assert client.get(f"/api/v1/tasks/{t_png['task_id']}/download").status_code == 404

    # 2. Corrupt PDF bytes still fail cleanly
    corrupt_pdf = tmp_path / "corrupt.pdf"
    corrupt_pdf.write_bytes(b"%PDF-1.4\ncorrupted-payload")
    [corrupt_pdf_id] = _register(client, [corrupt_pdf])
    r_pdf = client.post("/api/v1/ocr/extract", json={"file_ids": [corrupt_pdf_id], "output_format": "txt"})
    assert r_pdf.status_code == 200
    t_pdf = _wait_task(client, r_pdf.json()["tasks"][0]["task_id"])
    assert t_pdf["status"] == "error"
    assert t_pdf.get("error")
    assert not Path(t_pdf["output_path"]).exists()

    # 3. Runtime OCR engine failure is never swallowed as empty text
    valid_blank = _make_blank_image(tmp_path / "valid_blank.png")
    [valid_id] = _register(client, [valid_blank])

    def _boom(_rgb):
        raise RuntimeError("simulated OCR engine crash")

    with monkeypatch.context() as mp:
        mp.setattr(ocr_service, "_run_ocr_on_rgb", _boom)
        r_boom = client.post("/api/v1/ocr/extract", json={"file_ids": [valid_id], "output_format": "txt"})
        assert r_boom.status_code == 200
        t_boom = _wait_task(client, r_boom.json()["tasks"][0]["task_id"])
        assert t_boom["status"] == "error"
        assert "simulated OCR engine crash" in (t_boom.get("error") or "")
        assert not Path(t_boom["output_path"]).exists()

    # 4. Output write I/O error is never swallowed as a valid empty file
    def _write_fail(_output_path, _sections):
        raise OSError("simulated disk write failure")

    with monkeypatch.context() as mp:
        mp.setattr(ocr_service, "_write_text_output", _write_fail)
        r_io = client.post("/api/v1/ocr/extract", json={"file_ids": [valid_id], "output_format": "txt"})
        assert r_io.status_code == 200
        t_io = _wait_task(client, r_io.json()["tasks"][0]["task_id"])
        assert t_io["status"] == "error"
        assert "simulated disk write failure" in (t_io.get("error") or "")
        assert not Path(t_io["output_path"]).exists()


def test_task_queue_still_rejects_non_whitelisted_empty_or_missing_outputs(tmp_path: Path):
    queue = TaskQueue(max_workers=1)
    try:
        # 1. Ordinary task producing a 0-byte output file must still fail
        out_zero = tmp_path / "ordinary_zero.txt"
        t_zero = queue.prepare_task("ordinary_job", "Ordinary zero-byte output", out_zero, out_zero.name)
        queue.submit(t_zero, lambda _task, staged: staged.write_bytes(b""))
        res_zero = _wait_queue_task(queue, t_zero.task_id)
        assert res_zero["status"] == "error"
        assert res_zero["error"] == "处理未生成有效文件"
        assert not out_zero.exists()

        # 2. Even an allow-listed task must fail if the staged output file does not actually exist
        out_missing = tmp_path / "missing_output.txt"
        t_missing = queue.prepare_task("ocr_extract", "Missing staged output", out_missing, out_missing.name)

        def _delete_staged(task, staged: Path) -> None:
            staged.unlink(missing_ok=True)
            queue.mark_empty_output_allowed(task)

        queue.submit(t_missing, _delete_staged)
        res_missing = _wait_queue_task(queue, t_missing.task_id)
        assert res_missing["status"] == "error"
        assert res_missing["error"] == "处理未生成有效文件"
        assert not out_missing.exists()
    finally:
        queue._executor.shutdown()


def test_ocr_auto_detects_hybrid_image_page_and_supports_page_range(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    scan_img = _make_text_image(tmp_path / "hybrid_scan.png", ["发票编号 9527", "测试金额 1280 元"])
    pdf_path = tmp_path / "hybrid_mixed.pdf"
    with pymupdf.open() as d:
        p1 = d.new_page(width=595, height=842)
        p1.insert_text((72, 100), "Pure Native Digital Page One Content 2026", fontsize=18)
        p2 = d.new_page(width=595, height=842)
        # Hybrid page: has >= 15 native chars AND a prominent embedded scanned image
        p2.insert_text((72, 80), "Page 2 - Scanned Attachment Header", fontsize=16)
        p2.insert_image(pymupdf.Rect(50, 130, 545, 440), filename=str(scan_img), keep_proportion=False)
        d.save(str(pdf_path))

    [pdf_id] = _register(client, [pdf_path])

    # Auto mode must extract Page 1 natively AND run OCR on hybrid Page 2 instead of skipping it
    r_auto = client.post(
        "/api/v1/ocr/extract",
        json={"file_ids": [pdf_id], "output_format": "txt", "pdf_mode": "auto"},
    )
    assert r_auto.status_code == 200
    t_auto = _wait_task(client, r_auto.json()["tasks"][0]["task_id"])
    assert t_auto["status"] == "done", t_auto.get("error")
    assert t_auto["meta"]["ocr_page_count"] == 2
    assert t_auto["meta"]["ocr_ocr_pages"] == 1
    assert t_auto["meta"]["ocr_native_pages"] == 1
    full_txt = Path(t_auto["output_path"]).read_text(encoding="utf-8")
    assert "Pure Native Digital Page One" in full_txt
    assert "9527" in full_txt or "1280" in full_txt

    # Page range: OCR only Page 2
    r_p2 = client.post(
        "/api/v1/ocr/extract",
        json={"file_ids": [pdf_id], "output_format": "txt", "pdf_mode": "auto", "page_range": "2"},
    )
    assert r_p2.status_code == 200
    t_p2 = _wait_task(client, r_p2.json()["tasks"][0]["task_id"])
    assert t_p2["status"] == "done", t_p2.get("error")
    assert t_p2["meta"]["ocr_page_count"] == 1
    p2_txt = Path(t_p2["output_path"]).read_text(encoding="utf-8")
    assert "Pure Native Digital Page One" not in p2_txt
    assert "9527" in p2_txt or "1280" in p2_txt
