"""Offline document scan engine: photo-to-scan cleanup & digital-to-scan simulation."""

from __future__ import annotations

import io
import math
from dataclasses import dataclass
from pathlib import Path
from typing import List, Tuple

import cv2
import numpy as np
import pymupdf
from PIL import Image

from app.core.pdf_input import (
    DocumentInputError,
    bounded_preview_matrix,
    open_pdf,
    render_pdf_page,
)
from app.core.task_queue import TaskQueue, TaskRecord
from app.services import image_processor
from app.services.image_processor import (
    _flatten_alpha,
    _open_image,
    check_pixel_budget,
)
from app.services.pdf_converter import (
    A4_HEIGHT_PT,
    A4_MARGIN_PT,
    A4_WIDTH_PT,
    MAX_PDF_PAGE_PT,
)

SCAN_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".jfif", ".webp", ".bmp", ".gif"}
SCAN_SUPPORTED_EXTS = SCAN_IMAGE_EXTS | {".pdf"}

# Explicit page/image budget (monkeypatchable in tests to verify guard without large fixtures)
MAX_SCAN_PAGES = 100


@dataclass(frozen=True)
class ScanParams:
    mode: str = "enhance"  # "enhance" | "simulate"
    color_mode: str = "color"  # "color" | "gray" | "bw"
    strength: float = 0.65  # 0.0 .. 1.0
    auto_deskew: bool = True  # enhance mode
    sharpen: bool = True  # enhance mode
    tilt_deg: float = 0.7  # simulate mode (0.0 .. 2.5)
    paper_texture: bool = True  # simulate mode
    ink_grain: bool = True  # simulate mode
    seed: int = 42  # simulate mode (0 .. 999999)


def _clamp_float(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(value)))


# ---------------------------------------------------------------------------
# Photo-to-Scan Cleanup ("enhance")
# ---------------------------------------------------------------------------


def _projection_sharpness(mask_u8: np.ndarray, angle_deg: float) -> float:
    """Evaluate horizontal text-line alignment sharpness after rotating by angle_deg (CCW)."""
    h, w = mask_u8.shape
    if abs(angle_deg) > 1e-4:
        mat = cv2.getRotationMatrix2D((w * 0.5, h * 0.5), angle_deg, 1.0)
        rot = cv2.warpAffine(
            mask_u8,
            mat,
            (w, h),
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=0,
        )
    else:
        rot = mask_u8
    row_sums = rot.sum(axis=1, dtype=np.float64)
    if row_sums.size < 3:
        return 0.0
    diffs = np.diff(row_sums)
    # Combining projection variance and row-to-row contrast gives a crisp peak at horizontal alignment
    return float(np.var(row_sums) + 0.6 * np.mean(diffs * diffs))


def estimate_deskew_angle(rgb_u8: np.ndarray) -> float:
    """Estimate small document tilt in [-12, +12] degrees; returns CCW correction angle."""
    h, w = rgb_u8.shape[:2]
    if min(h, w) < 64:
        return 0.0

    # Downscale for fast, robust angle estimation
    max_edge = 560
    scale = min(1.0, max_edge / max(h, w))
    if scale < 1.0:
        sw, sh = max(32, int(round(w * scale))), max(32, int(round(h * scale)))
        small = cv2.resize(rgb_u8, (sw, sh), interpolation=cv2.INTER_AREA)
    else:
        small = rgb_u8

    gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY)

    # Normalize illumination locally so cast shadows do not corrupt the foreground mask
    blur_k = max(21, (min(gray.shape) // 10) | 1)
    bg = cv2.GaussianBlur(gray, (blur_k, blur_k), 0)
    bg = np.maximum(bg, 16)
    norm = np.clip((gray.astype(np.float32) / bg.astype(np.float32)) * 255.0, 0, 255).astype(np.uint8)

    # Dark ink pixels become foreground (255)
    _, fg = cv2.threshold(norm, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    # Remove isolated 1px speckles and connect characters mildly along lines
    fg = cv2.medianBlur(fg, 3)

    fg_ratio = float(np.count_nonzero(fg)) / float(fg.size)
    if fg_ratio < 0.0025 or fg_ratio > 0.65:
        return 0.0

    # Slight dilation connects adjacent characters into cohesive text-line bands
    line_kw = max(3, min(11, fg.shape[1] // 60) | 1)
    fg_band = cv2.dilate(fg, cv2.getStructuringElement(cv2.MORPH_RECT, (line_kw, 1)))

    # Mask circular inscribed region so rectangular corners do not bias projection scores
    fh, fw = fg_band.shape
    cy, cx = fh * 0.5, fw * 0.5
    rad = min(fh, fw) * 0.46
    yy, xx = np.ogrid[:fh, :fw]
    circle_mask = ((yy - cy) ** 2 + (xx - cx) ** 2) <= (rad * rad)
    fg_masked = np.where(circle_mask, fg_band, 0).astype(np.uint8)
    if np.count_nonzero(fg_masked) < 80:
        fg_masked = fg_band

    zero_score = _projection_sharpness(fg_masked, 0.0)
    if zero_score <= 1e-6:
        return 0.0

    # Coarse sweep [-12, +12] step 1.0 deg
    best_angle = 0.0
    best_score = zero_score
    for ang in range(-12, 13):
        if ang == 0:
            continue
        score = _projection_sharpness(fg_masked, float(ang))
        if score > best_score:
            best_score = score
            best_angle = float(ang)

    # Fine sweep around best_angle step 0.2 deg
    fine_start = max(-12.0, best_angle - 1.0)
    fine_end = min(12.0, best_angle + 1.0)
    angle = fine_start
    while angle <= fine_end + 1e-6:
        score = _projection_sharpness(fg_masked, angle)
        if score > best_score:
            best_score = score
            best_angle = angle
        angle += 0.2

    if abs(best_angle) < 0.4 or abs(best_angle) > 12.0:
        return 0.0
    if best_score < zero_score * 1.05:
        return 0.0
    return round(best_angle, 2)


def _deskew_rgb(rgb_u8: np.ndarray) -> np.ndarray:
    angle = estimate_deskew_angle(rgb_u8)
    if abs(angle) < 0.4:
        return rgb_u8
    h, w = rgb_u8.shape[:2]
    mat = cv2.getRotationMatrix2D((w * 0.5, h * 0.5), angle, 1.0)
    return cv2.warpAffine(
        rgb_u8,
        mat,
        (w, h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(255, 255, 255),
    )


def _estimate_illumination_bg(rgb_u8: np.ndarray) -> np.ndarray:
    """Estimate smooth local paper illumination without letting colored stamps tint/wash out channels."""
    h, w = rgb_u8.shape[:2]
    work_max = 360
    scale = min(1.0, work_max / max(h, w))
    sw = max(24, int(round(w * scale)))
    sh = max(24, int(round(h * scale)))
    small = cv2.resize(rgb_u8, (sw, sh), interpolation=cv2.INTER_AREA).astype(np.float32)

    # Neutralize vivid colored regions (red/blue stamps, markers) before closing so their absorbed
    # channels (e.g. G/B inside a large red seal) never pull down the local paper background estimate.
    ch_max = small.max(axis=2)
    ch_min = small.min(axis=2)
    chroma = ch_max - ch_min
    vivid = np.clip((chroma - 22.0) / 28.0, 0.0, 1.0)[..., np.newaxis]
    neutralized = small * (1.0 - vivid) + ch_max[..., np.newaxis] * vivid
    neutral_u8 = np.clip(neutralized, 0, 255).astype(np.uint8)

    # Large morphological closing lifts dark text/seals up to surrounding paper illumination
    k = max(21, int(round(min(sh, sw) * 0.11)) | 1)
    k = min(k, 61)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    closed = cv2.morphologyEx(neutral_u8, cv2.MORPH_CLOSE, kernel)

    blur_k = max(17, (k // 2 * 2 + 1))
    smooth_small = cv2.GaussianBlur(closed, (blur_k, blur_k), 0)
    bg = cv2.resize(smooth_small, (w, h), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    return np.maximum(bg, 24.0)


def _unsharp_mask(img_u8: np.ndarray, amount: float) -> np.ndarray:
    if amount <= 0.01:
        return img_u8
    h, w = img_u8.shape[:2]
    sigma = 0.9 if max(h, w) < 1200 else 1.25
    blurred = cv2.GaussianBlur(img_u8, (0, 0), sigmaX=sigma, sigmaY=sigma)
    sharp = cv2.addWeighted(img_u8, 1.0 + amount, blurred, -amount, 0.0)
    return np.clip(sharp, 0, 255).astype(np.uint8)


def _apply_enhance(rgb_u8: np.ndarray, params: ScanParams) -> np.ndarray:
    s = _clamp_float(params.strength, 0.0, 1.0)
    work = _deskew_rgb(rgb_u8) if params.auto_deskew else rgb_u8

    # 1. Background illumination normalization (whitens shadows & yellow lighting, preserves red/blue stamps)
    if s > 0.01:
        bg = _estimate_illumination_bg(work)
        work_f = work.astype(np.float32)
        norm = np.clip((work_f / bg) * 255.0, 0.0, 255.0)
        # Strong illumination removal removes warm yellow casts & cast shadows cleanly
        mix = min(1.0, 0.55 + 0.45 * s)
        balanced = work_f * (1.0 - mix) + norm * mix
    else:
        balanced = work.astype(np.float32)

    color_mode = params.color_mode

    if color_mode == "color":
        # Compute per-pixel chroma so colored stamps/seals/highlights are protected from neutral-paper bleaching
        ch_max = balanced.max(axis=2)
        ch_min = balanced.min(axis=2)
        chroma = ch_max - ch_min
        # Smooth mask: 0 for neutral paper/black ink, 1 for vivid colored seals (red/blue/green)
        color_weight = np.clip((chroma - 24.0) / 34.0, 0.0, 1.0)[..., np.newaxis]

        # Neutral levels stretch: pure crisp white paper + dark sharp ink
        black_cut = 16.0 + 40.0 * s
        white_cut = 248.0 - 46.0 * s
        denom = max(white_cut - black_cut, 40.0)
        neutral = np.clip((balanced - black_cut) / denom, 0.0, 1.0)
        # Gentle gamma pushes mid-dark ink crisper while pushing pale gray/yellow paper to pure white
        gamma = 1.0 + 0.16 * s
        neutral = np.power(neutral, gamma) * 255.0

        # For colored pixels (stamps/seals), keep natural hue & slightly boost contrast/saturation
        lum = (
            0.299 * balanced[..., 0]
            + 0.587 * balanced[..., 1]
            + 0.114 * balanced[..., 2]
        )[..., np.newaxis]
        sat_boost = 1.0 + 0.18 * s
        colored = np.clip(lum + (balanced - lum) * sat_boost, 0.0, 255.0)
        # Mild contrast lift for colored seals so they pop cleanly on white paper
        c_white = 252.0 - 16.0 * s
        colored = np.clip((colored - 4.0) / max(c_white - 4.0, 120.0) * 255.0, 0.0, 255.0)

        out = neutral * (1.0 - color_weight) + colored * color_weight
        out_u8 = np.clip(out, 0, 255).astype(np.uint8)
        if params.sharpen and s > 0.05:
            out_u8 = _unsharp_mask(out_u8, 0.30 + 0.45 * s)
        return out_u8

    gray = cv2.cvtColor(np.clip(balanced, 0, 255).astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)

    if color_mode == "gray":
        black_cut = 18.0 + 46.0 * s
        white_cut = 248.0 - 44.0 * s
        denom = max(white_cut - black_cut, 40.0)
        stretched = np.clip((gray - black_cut) / denom, 0.0, 1.0)
        stretched = np.power(stretched, 1.0 + 0.22 * s) * 255.0
        g_u8 = np.clip(stretched, 0, 255).astype(np.uint8)
        if params.sharpen and s > 0.05:
            g_u8 = _unsharp_mask(g_u8, 0.32 + 0.48 * s)
        return cv2.cvtColor(g_u8, cv2.COLOR_GRAY2RGB)

    # color_mode == "bw": clean adaptive binarization with soft anti-aliased edges and speckle cleanup
    g_u8 = np.clip(gray, 0, 255).astype(np.uint8)
    block = max(21, min(61, (min(g_u8.shape) // 18) | 1))
    c_val = 14.0 - 6.0 * s  # Higher strength captures fainter ink cleanly
    adaptive = cv2.adaptiveThreshold(
        g_u8,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY,
        block,
        c_val,
    )
    # Suppress salt-and-pepper noise in blank margins where pixel is clearly light paper
    white_floor = int(round(228 - 28 * s))
    adaptive = np.where(g_u8 >= white_floor, 255, adaptive).astype(np.uint8)

    # Blend slightly with high-contrast stretched grayscale along edges so strokes stay smooth (not jagged)
    bw_soft = np.clip((gray - (70.0 + 50.0 * s)) / max(95.0 - 40.0 * s, 28.0) * 255.0, 0, 255).astype(np.uint8)
    merged = np.minimum(adaptive, np.where(bw_soft < 240, bw_soft, 255)).astype(np.uint8)
    # Tiny anti-alias smoothing only on pure binary steps
    blended = cv2.addWeighted(adaptive, 0.72, merged, 0.28, 0.0)
    blended = np.where(blended > 238, 255, blended).astype(np.uint8)
    return cv2.cvtColor(blended, cv2.COLOR_GRAY2RGB)


# ---------------------------------------------------------------------------
# Digital-to-Scan Simulation ("simulate")
# ---------------------------------------------------------------------------


def _build_paper_and_vignette(
    h: int,
    w: int,
    strength: float,
    rng: np.random.Generator,
) -> Tuple[np.ndarray, np.ndarray]:
    """Build smooth low-frequency paper grain (centered at 0) and scanner-lid edge vignette (<= 1.0)."""
    # Low-frequency paper fiber texture upscaled smoothly
    gh = max(16, h // 6)
    gw = max(16, w // 6)
    coarse = rng.normal(0.0, 1.0, size=(gh, gw)).astype(np.float32)
    coarse = cv2.GaussianBlur(coarse, (0, 0), sigmaX=1.4, sigmaY=1.4)
    low_freq = cv2.resize(coarse, (w, h), interpolation=cv2.INTER_LINEAR)

    # Fine micro paper grain
    fh = max(32, h // 2)
    fw = max(32, w // 2)
    fine = rng.normal(0.0, 1.0, size=(fh, fw)).astype(np.float32)
    fine_full = cv2.resize(fine, (w, h), interpolation=cv2.INTER_LINEAR)

    paper_noise = (low_freq * 3.8 + fine_full * 2.4) * (0.35 + 0.85 * strength)

    # Smooth scanner lid vignette + subtle one-sided spine/edge shading
    yy = np.linspace(-1.0, 1.0, h, dtype=np.float32)[:, np.newaxis]
    xx = np.linspace(-1.0, 1.0, w, dtype=np.float32)[np.newaxis, :]
    edge_x = np.power(np.abs(xx), 4.0)
    edge_y = np.power(np.abs(yy), 4.0)
    radial = np.clip(edge_x * 0.65 + edge_y * 0.65, 0.0, 1.0)

    # Subtle asymmetric lid shadow along left or right edge
    side_sign = -1.0 if float(rng.random()) < 0.65 else 1.0
    spine = np.power(np.clip(side_sign * xx, 0.0, 1.0), 6.0)

    vignette = 1.0 - (0.045 * radial + 0.055 * spine) * (0.35 + 0.85 * strength)
    return paper_noise, np.clip(vignette, 0.82, 1.0)


def _apply_simulate(rgb_u8: np.ndarray, params: ScanParams, page_index: int = 0) -> np.ndarray:
    s = _clamp_float(params.strength, 0.0, 1.0)
    tilt_cap = _clamp_float(params.tilt_deg, 0.0, 2.5)
    seed_val = int(params.seed) & 0xFFFFFFFF
    rng = np.random.default_rng((seed_val * 10007 + (page_index + 1) * 7919) & 0xFFFFFFFF)

    h, w = rgb_u8.shape[:2]
    work = rgb_u8.astype(np.float32)

    # 1. Optical softness + toner black-level lift & micro ink grain
    if params.ink_grain and s > 0.02:
        sigma = 0.30 + 0.45 * s
        work = cv2.GaussianBlur(work, (0, 0), sigmaX=sigma, sigmaY=sigma)

        # Lift pure digital #000000 to realistic dark laser toner (#1c1c1e ~ #2d2d30)
        black_lift = 14.0 + 18.0 * s
        white_cap = 252.0 - 6.0 * s
        work = black_lift + (work / 255.0) * (white_cap - black_lift)

        # Subtle micro-grain concentrated on printed ink/toner areas
        lum = 0.299 * work[..., 0] + 0.587 * work[..., 1] + 0.114 * work[..., 2]
        ink_mask = np.clip((215.0 - lum) / 155.0, 0.0, 1.0)
        gh = max(32, h // 2)
        gw = max(32, w // 2)
        ink_noise_small = rng.normal(0.0, 1.0, size=(gh, gw)).astype(np.float32)
        ink_noise = cv2.resize(ink_noise_small, (w, h), interpolation=cv2.INTER_LINEAR)
        delta = (ink_noise * ink_mask * (5.5 + 7.5 * s))[..., np.newaxis]
        work = np.clip(work + delta, 0.0, 255.0)

    # 2. Color mode rendering before paper bed & micro-tilt
    if params.color_mode == "color":
        # Gentle natural scanner desaturation + subtle warm office-paper tint
        lum = (0.299 * work[..., 0] + 0.587 * work[..., 1] + 0.114 * work[..., 2])[..., np.newaxis]
        desat = 1.0 - 0.16 * s
        work = lum + (work - lum) * desat
        tint = np.array([1.0, 0.992 - 0.010 * s, 0.976 - 0.024 * s], dtype=np.float32)
        work = np.clip(work * tint, 0.0, 255.0)
    elif params.color_mode == "gray":
        g = 0.299 * work[..., 0] + 0.587 * work[..., 1] + 0.114 * work[..., 2]
        # Subtle office-scanner tonal curve
        g = np.clip((g - 6.0 * s) * (1.0 + 0.06 * s) + 6.0 * s, 0.0, 255.0)
        work = np.repeat(g[..., np.newaxis], 3, axis=2)
    else:
        # High-contrast monochrome copier/fax scan feel
        g = 0.299 * work[..., 0] + 0.587 * work[..., 1] + 0.114 * work[..., 2]
        thresh = 165.0 - 20.0 * s
        slope = 18.0 + 18.0 * (1.0 - s)
        # Smooth logistic transition keeps edges realistic rather than blocky
        bw = 255.0 / (1.0 + np.exp(-(g - thresh) / max(slope * 0.25, 4.0)))
        bw = 22.0 + (bw / 255.0) * (246.0 - 22.0)
        work = np.repeat(bw[..., np.newaxis], 3, axis=2)

    # 3. Paper fiber texture & scanner-lid edge vignette
    if params.paper_texture and s > 0.02:
        paper_noise, vignette = _build_paper_and_vignette(h, w, s, rng)
        work = work * vignette[..., np.newaxis] + paper_noise[..., np.newaxis]
        if params.color_mode != "color":
            # Keep monochrome scan strictly neutral (R == G == B)
            g = work.mean(axis=2)
            work = np.repeat(g[..., np.newaxis], 3, axis=2)
        work = np.clip(work, 0.0, 255.0)

    out_u8 = np.clip(work, 0, 255).astype(np.uint8)

    # 4. Deterministic micro-tilt with realistic scanner-bed edge shading
    if tilt_cap > 0.01:
        base_sign = 1.0 if (seed_val % 2 == 0) else -1.0
        sign = base_sign if (page_index % 2 == 0) else -base_sign
        mag = float(rng.uniform(0.55 * tilt_cap, tilt_cap))
        angle = sign * mag

        # Shrink very slightly so tilted page corners stay inside the frame without clipping text
        rad = math.radians(abs(angle))
        shrink = max(0.955, 1.0 - 0.55 * math.sin(rad) - 0.008)
        mat = cv2.getRotationMatrix2D((w * 0.5, h * 0.5), angle, shrink)

        bed_val = (232, 230, 226) if params.color_mode == "color" else (232, 232, 232)
        warped = cv2.warpAffine(
            out_u8,
            mat,
            (w, h),
            flags=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=bed_val,
        )

        # Paint a delicate 2-3px cast edge shadow where the paper sheet meets the scanner bed
        paper_mask = np.full((h, w), 255, dtype=np.uint8)
        rot_mask = cv2.warpAffine(
            paper_mask,
            mat,
            (w, h),
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=0,
        )
        # Soft drop shadow outside the rotated paper boundary
        shadow_blur = cv2.GaussianBlur(rot_mask, (9, 9), 0).astype(np.float32) / 255.0
        outside = (1.0 - (rot_mask.astype(np.float32) / 255.0))
        shadow_band = outside * shadow_blur
        shadow_dark = 1.0 - 0.24 * shadow_band
        out_u8 = np.clip(warped.astype(np.float32) * shadow_dark[..., np.newaxis], 0, 255).astype(np.uint8)

    return out_u8


# ---------------------------------------------------------------------------
# Public Entry Points
# ---------------------------------------------------------------------------


def apply_scan_effect(
    rgb: Image.Image,
    params: ScanParams,
    page_index: int = 0,
) -> Image.Image:
    """Apply deterministic enhance or simulate scan transform to an RGB Pillow image."""
    src_rgb = rgb if rgb.mode == "RGB" else rgb.convert("RGB")
    arr = np.asarray(src_rgb, dtype=np.uint8)
    if arr.ndim != 3 or arr.shape[2] != 3:
        raise DocumentInputError("输入图像色彩通道不受支持")

    if params.mode == "simulate":
        out = _apply_simulate(arr, params, page_index=page_index)
    else:
        out = _apply_enhance(arr, params)
    return Image.fromarray(out, mode="RGB")


def _encode_scanned_image_bytes(
    rgb: Image.Image,
    color_mode: str,
    fmt: str = "jpg",
) -> bytes:
    """Encode a scanned page/image compactly while preserving crisp text and stamps."""
    buf = io.BytesIO()
    if fmt == "png":
        if color_mode in {"gray", "bw"}:
            rgb.convert("L").save(buf, format="PNG", optimize=True, compress_level=7)
        else:
            rgb.save(buf, format="PNG", optimize=True, compress_level=7)
        return buf.getvalue()

    if color_mode == "bw":
        # Pick smaller of high-contrast grayscale JPEG vs compressed grayscale PNG
        gray = rgb.convert("L")
        jpg_buf = io.BytesIO()
        gray.save(jpg_buf, format="JPEG", quality=82, optimize=True)
        png_buf = io.BytesIO()
        gray.save(png_buf, format="PNG", optimize=True, compress_level=7)
        jpg_bytes = jpg_buf.getvalue()
        png_bytes = png_buf.getvalue()
        return png_bytes if len(png_bytes) < len(jpg_bytes) else jpg_bytes

    if color_mode == "gray":
        rgb.convert("L").save(buf, format="JPEG", quality=84, optimize=True)
        return buf.getvalue()

    # color: subsampling=0 keeps crisp red/blue seals & fine text without chroma bleeding
    rgb.save(buf, format="JPEG", quality=86, subsampling=0, optimize=True)
    return buf.getvalue()


def render_scan_preview(
    src_path: Path,
    params: ScanParams,
    page: int = 1,
    max_edge: int = 1200,
) -> bytes:
    """Render a bounded (<= max_edge px) live preview JPEG of a scanned image or PDF page."""
    ext = src_path.suffix.lower()
    if ext not in SCAN_SUPPORTED_EXTS:
        raise DocumentInputError(f"不支持扫描件处理的文件格式：{ext}")

    cap = max(320, min(1600, int(max_edge)))
    if ext == ".pdf":
        with open_pdf(src_path) as doc:
            if page < 1 or page > len(doc):
                raise DocumentInputError(f"页码超出范围（共 {len(doc)} 页）")
            pdf_page = doc[page - 1]
            matrix = bounded_preview_matrix(
                pdf_page,
                dpi=160,
                max_edge_px=cap,
                max_pixels=cap * cap,
            )
            pix = render_pdf_page(pdf_page, matrix)
            rgb = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
            del pix
        page_idx = page - 1
    else:
        im = _open_image(src_path)
        try:
            rgb = _flatten_alpha(im)
        finally:
            im.close()
        if max(rgb.width, rgb.height) > cap:
            rgb.thumbnail((cap, cap), Image.Resampling.LANCZOS)
        page_idx = 0

    scanned = apply_scan_effect(rgb, params, page_index=page_idx)
    out_buf = io.BytesIO()
    if params.color_mode in {"gray", "bw"}:
        scanned.convert("L").save(out_buf, format="JPEG", quality=86, optimize=True)
    else:
        scanned.save(out_buf, format="JPEG", quality=86, subsampling=0, optimize=True)
    return out_buf.getvalue()


def _page_geometry_for_image(
    img_w: int,
    img_h: int,
    page_size: str,
) -> Tuple[float, float, pymupdf.Rect]:
    if page_size == "a4":
        page_w, page_h = A4_WIDTH_PT, A4_HEIGHT_PT
        rect = pymupdf.Rect(
            A4_MARGIN_PT,
            A4_MARGIN_PT,
            page_w - A4_MARGIN_PT,
            page_h - A4_MARGIN_PT,
        )
        return page_w, page_h, rect
    if page_size == "a4_auto":
        if img_w > img_h:
            page_w, page_h = A4_HEIGHT_PT, A4_WIDTH_PT
        else:
            page_w, page_h = A4_WIDTH_PT, A4_HEIGHT_PT
        rect = pymupdf.Rect(
            A4_MARGIN_PT,
            A4_MARGIN_PT,
            page_w - A4_MARGIN_PT,
            page_h - A4_MARGIN_PT,
        )
        return page_w, page_h, rect
    # original: 150 DPI physical dimensions bounded by PDF specification limit
    page_w = max(1.0, img_w * 72.0 / 150.0)
    page_h = max(1.0, img_h * 72.0 / 150.0)
    if max(page_w, page_h) > MAX_PDF_PAGE_PT:
        shrink = MAX_PDF_PAGE_PT / max(page_w, page_h)
        page_w *= shrink
        page_h *= shrink
    return page_w, page_h, pymupdf.Rect(0, 0, page_w, page_h)


def _validate_inputs_upfront(input_paths: List[Path]) -> int:
    """Validate extensions, encrypted PDFs, animated GIFs, pixel budgets, and total page count upfront."""
    total_units = 0
    for src in input_paths:
        ext = src.suffix.lower()
        if ext not in SCAN_SUPPORTED_EXTS:
            raise DocumentInputError(f"文件「{src.name}」格式不受支持（支持图片与 PDF）")
        if ext == ".pdf":
            with open_pdf(src) as doc:
                total_units += len(doc)
        else:
            im = _open_image(src)
            try:
                check_pixel_budget(im.width, im.height, image_processor.MAX_SOURCE_PIXELS, "源图片")
            finally:
                im.close()
            total_units += 1

        if total_units > MAX_SCAN_PAGES:
            raise DocumentInputError(
                f"单次扫描件处理最多支持 {MAX_SCAN_PAGES} 页/张图片（当前超出上限），请分批处理"
            )
    return total_units


def process_scan_files(
    queue: TaskQueue,
    task: TaskRecord,
    input_paths: List[Path],
    output_path: Path,
    params: ScanParams,
    output_format: str = "jpg",  # "jpg" | "png" | "pdf"
    page_size: str = "a4",  # "a4" | "a4_auto" | "original"
    dpi: int = 200,
) -> Path:
    """Process one or more images (or a single PDF) into scanned JPG / PNG / PDF output."""
    if not input_paths:
        raise DocumentInputError("请至少选择一个图片或 PDF 文件")
    if output_format not in {"jpg", "png", "pdf"}:
        raise DocumentInputError(f"不支持的输出格式：{output_format}")
    if page_size not in {"a4", "a4_auto", "original"}:
        raise DocumentInputError(f"不支持的页面排版模式：{page_size}")

    queue.check_cancelled(task)
    queue.update(task.task_id, progress=5.0, message="正在校验文件与页数预算...")
    total_units = _validate_inputs_upfront(input_paths)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    is_pdf_input = input_paths[0].suffix.lower() == ".pdf"
    mode_label = "拍照扫描增强" if params.mode == "enhance" else "电子件仿真扫描"

    if is_pdf_input:
        src_pdf = input_paths[0]
        eff_dpi = max(120, min(300, int(dpi)))
        with open_pdf(src_pdf) as src_doc, pymupdf.open() as out_doc:
            pages_total = len(src_doc)
            for idx, page in enumerate(src_doc):
                queue.check_cancelled(task)
                queue.update(
                    task.task_id,
                    progress=8.0 + 82.0 * idx / max(1, pages_total),
                    message=f"正在{mode_label}第 {idx + 1}/{pages_total} 页...",
                )
                matrix = bounded_preview_matrix(
                    page,
                    dpi=eff_dpi,
                    max_edge_px=3600,
                    max_pixels=18_000_000,
                )
                pix = render_pdf_page(page, matrix)
                rgb = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
                del pix

                scanned = apply_scan_effect(rgb, params, page_index=idx)
                img_bytes = _encode_scanned_image_bytes(scanned, params.color_mode, fmt="jpg")
                new_page = out_doc.new_page(
                    width=page.rect.width,
                    height=page.rect.height,
                )
                new_page.insert_image(new_page.rect, stream=img_bytes)

            queue.check_cancelled(task)
            queue.update(task.task_id, progress=93.0, message="正在封装扫描件 PDF...")
            out_doc.save(str(output_path), garbage=3, deflate=True)

    elif output_format == "pdf":
        with pymupdf.open() as out_doc:
            for idx, img_path in enumerate(input_paths):
                queue.check_cancelled(task)
                queue.update(
                    task.task_id,
                    progress=8.0 + 82.0 * idx / max(1, len(input_paths)),
                    message=f"正在{mode_label}第 {idx + 1}/{len(input_paths)} 张图片...",
                )
                im = _open_image(img_path)
                try:
                    rgb = _flatten_alpha(im)
                finally:
                    im.close()
                scanned = apply_scan_effect(rgb, params, page_index=idx)
                img_bytes = _encode_scanned_image_bytes(scanned, params.color_mode, fmt="jpg")
                page_w, page_h, rect = _page_geometry_for_image(
                    scanned.width,
                    scanned.height,
                    page_size,
                )
                page = out_doc.new_page(width=page_w, height=page_h)
                page.insert_image(rect, stream=img_bytes, keep_proportion=True)

            queue.check_cancelled(task)
            queue.update(task.task_id, progress=93.0, message="正在生成扫描件 PDF...")
            out_doc.save(str(output_path), garbage=3, deflate=True)

    else:
        # Single image -> JPG or PNG
        img_path = input_paths[0]
        queue.check_cancelled(task)
        queue.update(task.task_id, progress=25.0, message=f"正在执行{mode_label}...")
        im = _open_image(img_path)
        try:
            rgb = _flatten_alpha(im)
        finally:
            im.close()
        scanned = apply_scan_effect(rgb, params, page_index=0)
        queue.check_cancelled(task)
        queue.update(task.task_id, progress=85.0, message=f"正在编码 {output_format.upper()} 扫描图...")
        if output_format == "png":
            if params.color_mode in {"gray", "bw"}:
                scanned.convert("L").save(output_path, format="PNG", optimize=True, compress_level=7)
            else:
                scanned.save(output_path, format="PNG", optimize=True, compress_level=7)
        else:
            if params.color_mode in {"gray", "bw"}:
                scanned.convert("L").save(output_path, format="JPEG", quality=90, optimize=True)
            else:
                scanned.save(output_path, format="JPEG", quality=90, subsampling=0, optimize=True)

    task.meta.update(
        {
            "scan_mode": params.mode,
            "scan_color_mode": params.color_mode,
            "scan_page_count": total_units,
            "scan_output_format": output_format,
        }
    )
    queue.update(task.task_id, progress=98.0, message="扫描件生成完成")
    return output_path
