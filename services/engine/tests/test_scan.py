"""End-to-end automated tests for Document Scan (photo-to-scan cleanup & digital-to-scan simulation)."""

from __future__ import annotations

import io
import time
from pathlib import Path

import cv2
import numpy as np
import pymupdf
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.core.config import config
from app.core.task_queue import TaskCancelledError, task_queue
from app.main import app
from app.services import image_processor, scan_service
from app.services.image_processor import load_cjk_font
from app.services.scan_service import ScanParams, apply_scan_effect, estimate_deskew_angle


def _auth_client() -> TestClient:
    return TestClient(
        app,
        base_url="http://127.0.0.1",
        client=("127.0.0.1", 50018),
        headers={
            "Origin": "http://localhost:1420",
            "X-Omni-Session": config.session_token,
        },
    )


def _wait_task(client: TestClient, task_id: str, timeout: float = 45.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        resp = client.get(f"/api/v1/tasks/{task_id}")
        assert resp.status_code == 200
        data = resp.json()
        if data["status"] in {"done", "error", "cancelled"}:
            return data
        time.sleep(0.1)
    raise TimeoutError(f"Scan task {task_id} timed out")


def _register(client: TestClient, paths: list[Path]) -> list[str]:
    resp = client.post(
        "/api/v1/files/register-local",
        json={"paths": [str(p) for p in paths]},
    )
    assert resp.status_code == 200, resp.text
    return [f["file_id"] for f in resp.json()["files"]]


def _make_shadowy_photo_with_red_stamp(path: Path) -> Path:
    """Create a synthetic uneven-shadow yellow-lit phone photo with dark text and a red official seal."""
    w, h = 900, 640
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    # Uneven diagonal shadow & warm yellowish lighting (left-top dark ~120, right-bottom ~225)
    illum = 118.0 + 108.0 * (0.55 * (xx / w) + 0.45 * (yy / h))
    bg = np.stack(
        [
            np.clip(illum * 1.02, 0, 255),
            np.clip(illum * 0.96, 0, 255),
            np.clip(illum * 0.84, 0, 255),
        ],
        axis=2,
    ).astype(np.uint8)

    img = Image.fromarray(bg, mode="RGB")
    draw = ImageDraw.Draw(img)
    font = load_cjk_font(34)
    # Dark text lines across shadowed & bright regions
    for idx, line in enumerate(
        [
            "合同编号：OT-2026-8891",
            "甲方：星河科技有限公司",
            "乙方：本地离线办公测试单位",
            "总金额：人民币 128,000 元整",
        ]
    ):
        draw.text((70, 75 + idx * 82), line, fill=(22, 22, 24), font=font)

    # Solid & ringed red official stamp on lower-right
    cx, cy, r = 680, 460, 74
    draw.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(196, 32, 30), width=12)
    draw.ellipse((cx - 32, cy - 32, cx + 32, cy + 32), fill=(192, 34, 32))

    img.save(path, format="JPEG", quality=92)
    return path


def _make_tilted_doc_image(angle_cw_deg: float = 6.0) -> Image.Image:
    """Create a clean horizontal text document and tilt it clockwise by angle_cw_deg."""
    w, h = 900, 680
    img = Image.new("RGB", (w, h), (235, 232, 225))
    draw = ImageDraw.Draw(img)
    font = load_cjk_font(28)
    for idx in range(9):
        y = 110 + idx * 54
        draw.text(
            (130, y),
            f"Document Line {idx + 1}: OmniToolbox Offline Document Scanner Test",
            fill=(20, 20, 20),
            font=font,
        )
        draw.line((130, y + 36, 770, y + 36), fill=(60, 60, 60), width=2)

    arr = np.asarray(img, dtype=np.uint8)
    # Negative angle in OpenCV getRotationMatrix2D rotates clockwise
    mat = cv2.getRotationMatrix2D((w * 0.5, h * 0.5), -angle_cw_deg, 1.0)
    tilted = cv2.warpAffine(
        arr,
        mat,
        (w, h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(228, 224, 216),
    )
    return Image.fromarray(tilted, mode="RGB")


def _make_digital_pdf(path: Path, pages: int = 2) -> Path:
    with pymupdf.open() as doc:
        for i in range(pages):
            p = doc.new_page(width=595.28, height=841.89)
            p.insert_text((72, 100), f"OmniToolbox Digital Document Page {i + 1}", fontsize=22)
            p.insert_text((72, 150), "Confidential Contract Agreement 2026", fontsize=16)
            p.draw_rect(pymupdf.Rect(72, 190, 520, 320), color=(0.15, 0.25, 0.45), width=2)
            p.draw_circle(pymupdf.Point(430, 560), 46, color=(0.82, 0.14, 0.14), width=4)
        doc.save(str(path))
    return path


def test_scan_enhance_brightens_shadows_and_preserves_red_stamp_vs_gray_bw(tmp_path: Path):
    src_path = _make_shadowy_photo_with_red_stamp(tmp_path / "shadow_stamp.jpg")
    src_img = Image.open(src_path).convert("RGB")
    src_arr = np.asarray(src_img)

    # Shadow region on upper-left paper margin
    orig_shadow_mean = float(src_arr[15:55, 15:65].mean())
    assert orig_shadow_mean < 140.0

    # 1. Color enhance: paper brightens dramatically, dark ink stays dark, red stamp stays vivid red
    out_color = apply_scan_effect(
        src_img,
        ScanParams(mode="enhance", color_mode="color", strength=0.72, auto_deskew=False, sharpen=True),
    )
    c_arr = np.asarray(out_color)
    new_shadow_mean = float(c_arr[15:55, 15:65].mean())
    assert new_shadow_mean > orig_shadow_mean + 85.0
    assert new_shadow_mean > 235.0

    # Text region has crisp dark ink pixels
    text_patch = c_arr[70:130, 65:420]
    assert int(text_patch.min()) < 65

    # Red stamp center (680, 460) keeps strong red dominance
    stamp_patch = c_arr[445:475, 665:695].astype(np.float32)
    r_mean, g_mean, b_mean = (
        float(stamp_patch[..., 0].mean()),
        float(stamp_patch[..., 1].mean()),
        float(stamp_patch[..., 2].mean()),
    )
    assert r_mean > 150.0
    assert (r_mean - g_mean) > 80.0
    assert (r_mean - b_mean) > 80.0

    # 2. Gray enhance: neutral grayscale with white paper and crisp ink
    out_gray = apply_scan_effect(
        src_img,
        ScanParams(mode="enhance", color_mode="gray", strength=0.72, auto_deskew=False),
    )
    g_arr = np.asarray(out_gray)
    assert np.array_equal(g_arr[..., 0], g_arr[..., 1])
    assert np.array_equal(g_arr[..., 1], g_arr[..., 2])
    assert float(g_arr[15:55, 15:65].mean()) > 235.0

    # 3. B&W enhance: high-contrast white paper with dark strokes
    out_bw = apply_scan_effect(
        src_img,
        ScanParams(mode="enhance", color_mode="bw", strength=0.72, auto_deskew=False),
    )
    b_arr = np.asarray(out_bw)
    assert np.array_equal(b_arr[..., 0], b_arr[..., 1])
    assert float(b_arr[15:55, 15:65].mean()) > 248.0
    assert int(b_arr[70:130, 65:420].min()) < 40


def test_scan_enhance_auto_deskew_reduces_tilt_angle():
    tilted = _make_tilted_doc_image(angle_cw_deg=6.0)
    before_angle = estimate_deskew_angle(np.asarray(tilted))
    # Expect positive CCW correction close to +6 degrees
    assert 3.5 <= before_angle <= 8.5, f"Unexpected estimated skew angle: {before_angle}"

    deskewed = apply_scan_effect(
        tilted,
        ScanParams(mode="enhance", color_mode="color", strength=0.65, auto_deskew=True),
    )
    after_angle = estimate_deskew_angle(np.asarray(deskewed))
    assert abs(after_angle) < 1.5, f"Residual skew after deskew too large: {after_angle}"


def test_scan_simulate_digital_pdf_rasterizes_and_preserves_dimensions(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    pdf_path = _make_digital_pdf(tmp_path / "digital_contract.pdf", pages=2)
    [pdf_id] = _register(client, [pdf_path])

    resp = client.post(
        "/api/v1/scan/process",
        json={
            "file_ids": [pdf_id],
            "mode": "simulate",
            "color_mode": "color",
            "strength": 0.6,
            "tilt_deg": 1.0,
            "paper_texture": True,
            "ink_grain": True,
            "seed": 123,
            "output_format": "pdf",
            "dpi": 150,
        },
    )
    assert resp.status_code == 200, resp.text
    task = _wait_task(client, resp.json()["tasks"][0]["task_id"])
    assert task["status"] == "done", task.get("error")
    assert task["output_name"].endswith("_scan.pdf")
    assert task["meta"]["scan_mode"] == "simulate"
    assert task["meta"]["scan_page_count"] == 2

    out_pdf = Path(task["output_path"])
    assert out_pdf.is_file()
    # Compact JPEG-backed PDF should not bloat wildly for a 2-page 150 DPI doc
    assert out_pdf.stat().st_size < 3_000_000

    with pymupdf.open(out_pdf) as out_doc, pymupdf.open(pdf_path) as src_doc:
        assert len(out_doc) == len(src_doc) == 2
        for idx in range(2):
            assert abs(out_doc[idx].rect.width - src_doc[idx].rect.width) < 0.5
            assert abs(out_doc[idx].rect.height - src_doc[idx].rect.height) < 0.5
            # Whole-page rasterization removes selectable native vector text layer
            assert out_doc[idx].get_text().strip() == ""
            # Verify visual texture & paper simulation produced real non-flat pixels
            pix = out_doc[idx].get_pixmap(dpi=72)
            arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)
            assert float(arr.std()) > 5.0


def test_scan_multi_image_merge_a4_pdf_and_single_image_outputs(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    img1 = _make_shadowy_photo_with_red_stamp(tmp_path / "page1.jpg")
    img2 = _make_shadowy_photo_with_red_stamp(tmp_path / "page2.jpg")
    [id1, id2] = _register(client, [img1, img2])

    # 1. Multi-image merged into single A4 scanned PDF
    r_pdf = client.post(
        "/api/v1/scan/process",
        json={
            "file_ids": [id1, id2],
            "mode": "enhance",
            "color_mode": "color",
            "strength": 0.65,
            "output_format": "pdf",
            "merge_pdf": True,
            "page_size": "a4",
            "output_name": "contract_scans",
        },
    )
    assert r_pdf.status_code == 200, r_pdf.text
    assert len(r_pdf.json()["tasks"]) == 1
    t_pdf = _wait_task(client, r_pdf.json()["tasks"][0]["task_id"])
    assert t_pdf["status"] == "done", t_pdf.get("error")
    assert t_pdf["output_name"] == "contract_scans.pdf"
    with pymupdf.open(t_pdf["output_path"]) as doc:
        assert len(doc) == 2
        assert abs(doc[0].rect.width - 595.28) < 1.0
        assert abs(doc[0].rect.height - 841.89) < 1.0

    # 2. Single image -> PNG & JPG real format outputs
    for fmt, pil_fmt in (("jpg", "JPEG"), ("png", "PNG")):
        r_img = client.post(
            "/api/v1/scan/process",
            json={
                "file_ids": [id1],
                "mode": "enhance",
                "color_mode": "gray",
                "strength": 0.6,
                "output_format": fmt,
            },
        )
        assert r_img.status_code == 200, r_img.text
        t_img = _wait_task(client, r_img.json()["tasks"][0]["task_id"])
        assert t_img["status"] == "done", t_img.get("error")
        assert t_img["output_name"].endswith(f"_scan.{fmt}")
        with Image.open(t_img["output_path"]) as out_im:
            assert out_im.format == pil_fmt


def test_scan_preview_endpoint_bounded_dimensions_and_errors(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    # Oversized 2400x1600 image -> preview must be bounded <= 1200px
    large_img_path = tmp_path / "large_photo.png"
    Image.new("RGB", (2400, 1600), (210, 205, 195)).save(large_img_path)
    pdf_path = _make_digital_pdf(tmp_path / "two_pages.pdf", pages=2)
    [img_id, pdf_id] = _register(client, [large_img_path, pdf_path])

    r_img = client.post(
        "/api/v1/scan/preview",
        json={"file_id": img_id, "mode": "enhance", "color_mode": "color", "strength": 0.65},
    )
    assert r_img.status_code == 200
    assert r_img.headers["content-type"].startswith("image/jpeg")
    assert r_img.headers.get("cache-control") == "no-store"
    with Image.open(io.BytesIO(r_img.content)) as pv_im:
        assert pv_im.format == "JPEG"
        assert max(pv_im.size) <= 1200

    # PDF page 2 succeeds, page 3 returns 422
    r_p2 = client.post(
        "/api/v1/scan/preview",
        json={"file_id": pdf_id, "page": 2, "mode": "simulate", "color_mode": "gray"},
    )
    assert r_p2.status_code == 200
    assert r_p2.headers["content-type"].startswith("image/jpeg")

    r_p3 = client.post(
        "/api/v1/scan/preview",
        json={"file_id": pdf_id, "page": 3, "mode": "simulate"},
    )
    assert r_p3.status_code == 422

    # Missing file_id returns 404
    r_missing = client.post(
        "/api/v1/scan/preview",
        json={"file_id": "deadbeef00", "mode": "enhance"},
    )
    assert r_missing.status_code == 404


def test_scan_guards_encrypted_gif_unsupported_page_budget_pixel_budget_and_cancel(
    tmp_path: Path,
    monkeypatch,
):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "workspace")
    client = _auth_client()

    # Encrypted PDF
    enc_pdf = tmp_path / "locked.pdf"
    with pymupdf.open() as d:
        p = d.new_page()
        p.insert_text((72, 100), "Secret")
        d.save(str(enc_pdf), encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="secret123")

    # Animated GIF (2 frames)
    anim_gif = tmp_path / "anim.gif"
    f1 = Image.new("RGB", (64, 64), (255, 0, 0))
    f2 = Image.new("RGB", (64, 64), (0, 255, 0))
    f1.save(anim_gif, save_all=True, append_images=[f2], duration=100, loop=0)

    # Unsupported text file
    txt_file = tmp_path / "notes.txt"
    txt_file.write_text("hello", encoding="utf-8")

    # Normal image + normal 3-page PDF
    img_ok = _make_shadowy_photo_with_red_stamp(tmp_path / "ok.jpg")
    pdf_3p = _make_digital_pdf(tmp_path / "three_pages.pdf", pages=3)

    [enc_id, gif_id, txt_id, img_id, pdf3_id] = _register(
        client, [enc_pdf, anim_gif, txt_file, img_ok, pdf_3p]
    )

    # 1. Unsupported extension -> 422 upfront (both preview & process)
    assert client.post("/api/v1/scan/preview", json={"file_id": txt_id}).status_code == 422
    assert client.post("/api/v1/scan/process", json={"file_ids": [txt_id]}).status_code == 422

    # 2. Mixed PDF + image in single batch -> 422
    assert client.post(
        "/api/v1/scan/process",
        json={"file_ids": [pdf3_id, img_id], "output_format": "pdf"},
    ).status_code == 422

    # 3. Encrypted PDF -> 422 on preview, readable error on process
    r_enc_pv = client.post("/api/v1/scan/preview", json={"file_id": enc_id})
    assert r_enc_pv.status_code == 422
    assert "密码" in r_enc_pv.json()["detail"]

    r_enc_job = client.post("/api/v1/scan/process", json={"file_ids": [enc_id], "output_format": "pdf"})
    assert r_enc_job.status_code == 200
    t_enc = _wait_task(client, r_enc_job.json()["tasks"][0]["task_id"])
    assert t_enc["status"] == "error"
    assert "密码" in (t_enc.get("error") or "")

    # 4. Animated GIF -> 422 on preview, readable error on process
    r_gif_pv = client.post("/api/v1/scan/preview", json={"file_id": gif_id})
    assert r_gif_pv.status_code == 422
    assert "动图" in r_gif_pv.json()["detail"]

    r_gif_job = client.post("/api/v1/scan/process", json={"file_ids": [gif_id], "output_format": "jpg"})
    assert r_gif_job.status_code == 200
    t_gif = _wait_task(client, r_gif_job.json()["tasks"][0]["task_id"])
    assert t_gif["status"] == "error"
    assert "动图" in (t_gif.get("error") or "")

    # 5. MAX_SCAN_PAGES budget guard
    monkeypatch.setattr(scan_service, "MAX_SCAN_PAGES", 2)
    r_pages = client.post("/api/v1/scan/process", json={"file_ids": [pdf3_id], "output_format": "pdf"})
    assert r_pages.status_code == 200
    t_pages = _wait_task(client, r_pages.json()["tasks"][0]["task_id"])
    assert t_pages["status"] == "error"
    assert "最多支持 2 页" in (t_pages.get("error") or "")
    monkeypatch.setattr(scan_service, "MAX_SCAN_PAGES", 100)

    # 6. Pixel budget guard
    monkeypatch.setattr(image_processor, "MAX_SOURCE_PIXELS", 10_000)
    r_pix = client.post("/api/v1/scan/preview", json={"file_id": img_id})
    assert r_pix.status_code == 422
    assert "像素" in r_pix.json()["detail"]
    monkeypatch.setattr(image_processor, "MAX_SOURCE_PIXELS", 40_000_000)

    # 7. Task cancellation mid-batch
    orig_apply = scan_service.apply_scan_effect

    def _cancel_on_page_2(rgb, params, page_index=0):
        if page_index == 0:
            # Cancel active task right after first page starts
            for t in task_queue.list_tasks():
                if t["kind"] == "doc_scan" and t["status"] == "running":
                    task_queue.cancel_task(t["task_id"])
        return orig_apply(rgb, params, page_index=page_index)

    monkeypatch.setattr(scan_service, "apply_scan_effect", _cancel_on_page_2)
    r_cancel = client.post("/api/v1/scan/process", json={"file_ids": [pdf3_id], "output_format": "pdf"})
    assert r_cancel.status_code == 200
    t_cancel = _wait_task(client, r_cancel.json()["tasks"][0]["task_id"])
    assert t_cancel["status"] == "cancelled", f"Expected cancelled, got {t_cancel}"
