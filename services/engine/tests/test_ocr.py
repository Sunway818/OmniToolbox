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
from app.main import app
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
