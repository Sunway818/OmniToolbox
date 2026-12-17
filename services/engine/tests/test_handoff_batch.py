"""Tests for cross-tool task output promotion (/promote) and batch ZIP download (/batch-download)."""

from __future__ import annotations

import io
import time
import zipfile
from pathlib import Path

import pymupdf as fitz
from fastapi.testclient import TestClient

from app.core.auth import SESSION_HEADER_NAME
from app.core.config import config
from app.main import app

client = TestClient(
    app,
    base_url="http://127.0.0.1",
    client=("127.0.0.1", 50000),
    headers={SESSION_HEADER_NAME: config.session_token},
)


def _make_pdf(path: Path, text: str) -> Path:
    doc = fitz.open()
    page = doc.new_page(width=400, height=500)
    page.insert_text((40, 80), text, fontsize=16)
    doc.save(path)
    doc.close()
    return path


def _wait_done(task_id: str, timeout: float = 20.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        rec = client.get(f"/api/v1/tasks/{task_id}").json()
        if rec["status"] in ("done", "error", "cancelled"):
            return rec
        time.sleep(0.1)
    raise AssertionError(f"Task {task_id} timed out")


def test_promote_task_output_and_chain_to_next_tool(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    src = _make_pdf(tmp_path / "contract.pdf", "OmniToolbox Handoff Test")

    up = client.post("/api/v1/files/upload", files={"files": (src.name, src.read_bytes())})
    assert up.status_code == 200
    fid = up.json()["files"][0]["file_id"]

    # Step 1: compress PDF
    r1 = client.post("/api/v1/pdf/compress", json={"file_ids": [fid], "level": "medium"})
    assert r1.status_code == 200
    t1 = _wait_done(r1.json()["tasks"][0]["task_id"])
    assert t1["status"] == "done"

    # Step 2: promote completed output directly into shared file registry
    promo = client.post(f"/api/v1/tasks/{t1['task_id']}/promote")
    assert promo.status_code == 200
    promoted_file = promo.json()["file"]
    assert promoted_file["name"] == "contract_compressed.pdf"
    assert promoted_file["meta"]["pages"] == 1

    # Step 3: immediately feed promoted file_id into PDF watermark
    r2 = client.post(
        "/api/v1/pdf/watermark",
        json={
            "file_ids": [promoted_file["file_id"]],
            "mode": "text",
            "text": "CONFIDENTIAL",
            "position": "center",
        },
    )
    assert r2.status_code == 200
    t2 = _wait_done(r2.json()["tasks"][0]["task_id"])
    assert t2["status"] == "done"
    # Chained output name must NOT prepend stacked 12-char hex task prefixes
    assert t2["output_name"] == "contract_compressed_watermarked.pdf"

    # Step 4: delete a single finished task record cleanly
    d1 = client.delete(f"/api/v1/tasks/{t2['task_id']}")
    assert d1.status_code == 200
    assert client.get(f"/api/v1/tasks/{t2['task_id']}").status_code == 404


def test_image_crop_endpoint_normalized_and_source_meta(tmp_path, monkeypatch):
    from PIL import Image

    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    img_path = tmp_path / "banner.png"
    Image.new("RGB", (400, 200), (45, 102, 82)).save(img_path)

    up = client.post("/api/v1/files/upload", files={"files": (img_path.name, img_path.read_bytes())})
    assert up.status_code == 200
    fid = up.json()["files"][0]["file_id"]

    res = client.post(
        "/api/v1/image/crop",
        json={"file_ids": [fid], "x": 0.25, "y": 0.1, "width": 0.5, "height": 0.5, "normalized": True},
    )
    assert res.status_code == 200
    done = _wait_done(res.json()["tasks"][0]["task_id"])
    assert done["status"] == "done", done.get("error")
    assert done["output_name"] == "banner_cropped.png"
    assert done["meta"]["source_file_id"] == fid
    assert done["meta"]["output_width"] == 200
    assert done["meta"]["output_height"] == 100
    with Image.open(done["output_path"]) as cropped:
        assert cropped.size == (200, 100)


def test_batch_download_deduplicates_and_bundles_valid_zip(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    p1 = _make_pdf(tmp_path / "report.pdf", "Report A")
    p2 = _make_pdf(tmp_path / "report_b.pdf", "Report B")

    up = client.post(
        "/api/v1/files/upload",
        files=[
            ("files", ("report.pdf", p1.read_bytes())),
            ("files", ("report.pdf", p2.read_bytes())),
        ],
    )
    assert up.status_code == 200
    fids = [f["file_id"] for f in up.json()["files"]]

    res = client.post("/api/v1/pdf/compress", json={"file_ids": fids, "level": "low"})
    assert res.status_code == 200
    done = [_wait_done(t["task_id"]) for t in res.json()["tasks"]]
    assert all(t["status"] == "done" for t in done)

    batch = client.post(
        "/api/v1/tasks/batch-download",
        json={"task_ids": [t["task_id"] for t in done]},
    )
    assert batch.status_code == 200
    assert batch.headers["content-type"] == "application/zip"

    with zipfile.ZipFile(io.BytesIO(batch.content), "r") as zf:
        names = sorted(zf.namelist())
        assert len(names) == 2
        assert "report_compressed.pdf" in names
        assert "report_compressed (2).pdf" in names
        for name in names:
            data = zf.read(name)
            assert data.startswith(b"%PDF")
