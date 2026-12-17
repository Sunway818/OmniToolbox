"""Tests for real single-page PDF watermark preview endpoint."""

from __future__ import annotations

import io
from pathlib import Path

import pymupdf
from fastapi.testclient import TestClient
from PIL import Image

from app.core.auth import SESSION_HEADER_NAME
from app.core.config import config
from app.main import app

client = TestClient(
    app,
    base_url="http://127.0.0.1",
    client=("127.0.0.1", 50000),
    headers={SESSION_HEADER_NAME: config.session_token},
)


def _make_sample_pdf(tmp_path: Path) -> bytes:
    pdf_path = tmp_path / "sample.pdf"
    doc = pymupdf.open()
    for i in range(2):
        page = doc.new_page(width=595, height=842)
        page.insert_text((72, 100), f"Sample Page {i + 1}", fontsize=18)
    doc.save(str(pdf_path))
    doc.close()
    return pdf_path.read_bytes()


def test_pdf_watermark_preview_returns_valid_png(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    pdf_bytes = _make_sample_pdf(tmp_path)
    up = client.post(
        "/api/v1/files/upload",
        files={"files": ("sample.pdf", pdf_bytes, "application/pdf")},
    )
    assert up.status_code == 200
    file_id = up.json()["files"][0]["file_id"]

    res = client.post(
        "/api/v1/pdf/watermark/preview",
        json={
            "file_id": file_id,
            "page": 1,
            "mode": "text",
            "text": "内部样张",
            "position": "tile",
            "opacity": 0.25,
            "font_size": 28,
            "angle": -35,
            "color": "#B4533C",
        },
    )
    assert res.status_code == 200
    assert res.headers["content-type"] == "image/png"
    with Image.open(io.BytesIO(res.content)) as im:
        assert im.width > 100 and im.height > 100


def test_pdf_watermark_preview_rejects_empty_text(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    pdf_bytes = _make_sample_pdf(tmp_path)
    up = client.post(
        "/api/v1/files/upload",
        files={"files": ("sample.pdf", pdf_bytes, "application/pdf")},
    )
    assert up.status_code == 200
    file_id = up.json()["files"][0]["file_id"]

    res = client.post(
        "/api/v1/pdf/watermark/preview",
        json={
            "file_id": file_id,
            "page": 1,
            "mode": "text",
            "text": "   ",
            "position": "center",
        },
    )
    assert res.status_code == 422
