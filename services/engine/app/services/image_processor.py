"""Image processing service powered by Pillow: compress, convert, resize/rotate, and watermark."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Optional, Tuple

from PIL import Image, ImageColor, ImageDraw, ImageFont, ImageOps

from app.core.pdf_input import DocumentInputError
from app.core.task_queue import TaskQueue, TaskRecord

SUPPORTED_IMAGE_FORMATS = {"jpg", "jpeg", "png", "webp", "bmp", "ico"}

_CJK_FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
    r"C:\Windows\Fonts\simsun.ttc",
    r"C:\Windows\Fonts\arial.ttf",
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]


def load_cjk_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    clamped = max(10, min(240, int(size)))
    for candidate in _CJK_FONT_CANDIDATES:
        if Path(candidate).is_file():
            try:
                return ImageFont.truetype(candidate, clamped)
            except OSError:
                continue
    return ImageFont.load_default()


def parse_hex_color(color_str: str, fallback: Tuple[int, int, int] = (29, 29, 31)) -> Tuple[int, int, int]:
    try:
        rgb = ImageColor.getrgb(color_str.strip() or "#1D1D1F")
        return (int(rgb[0]), int(rgb[1]), int(rgb[2]))
    except ValueError:
        return fallback


def _open_image(path: Path) -> Image.Image:
    try:
        im = Image.open(path)
        im.load()
        return ImageOps.exif_transpose(im)
    except (OSError, Image.DecompressionBombError) as exc:
        raise DocumentInputError("无法读取图片，文件可能已损坏或尺寸过大") from exc


def _flatten_alpha(im: Image.Image, bg_hex: str = "#FFFFFF") -> Image.Image:
    if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
        rgba = im.convert("RGBA")
        bg = Image.new("RGBA", rgba.size, (*parse_hex_color(bg_hex, (255, 255, 255)), 255))
        return Image.alpha_composite(bg, rgba).convert("RGB")
    return im.convert("RGB")


def _save_image_by_format(
    im: Image.Image,
    output_path: Path,
    fmt: str,
    quality: int = 90,
    exif_bytes: Optional[bytes] = None,
    bg_color: str = "#FFFFFF",
) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    clean_fmt = fmt.lower().lstrip(".")
    q = max(10, min(100, int(quality)))

    if clean_fmt in ("jpg", "jpeg"):
        rgb = _flatten_alpha(im, bg_color)
        save_kwargs: dict = {"format": "JPEG", "quality": q, "optimize": True}
        if exif_bytes:
            save_kwargs["exif"] = exif_bytes
        rgb.save(output_path, **save_kwargs)
    elif clean_fmt == "webp":
        target = im.convert("RGBA") if im.mode in ("RGBA", "LA", "P") else im.convert("RGB")
        save_kwargs = {"format": "WEBP", "quality": q, "method": 4}
        if exif_bytes:
            save_kwargs["exif"] = exif_bytes
        target.save(output_path, **save_kwargs)
    elif clean_fmt == "png":
        target = im.convert("RGBA") if im.mode in ("RGBA", "LA", "P") else im.convert("RGB")
        target.save(output_path, format="PNG", optimize=True, compress_level=9)
    elif clean_fmt == "bmp":
        _flatten_alpha(im, bg_color).save(output_path, format="BMP")
    elif clean_fmt == "ico":
        rgba = im.convert("RGBA")
        # Pad into a centered transparent square so ICO never stretches
        side = max(rgba.width, rgba.height)
        square = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        square.paste(rgba, ((side - rgba.width) // 2, (side - rgba.height) // 2))
        sizes = [(s, s) for s in (256, 128, 64, 48, 32, 16) if s <= max(side, 32)]
        square.save(output_path, format="ICO", sizes=sizes or [(64, 64)])
    else:
        raise DocumentInputError(f"不支持的目标图片格式: {fmt}")


def build_watermark_overlay(
    canvas_size: Tuple[int, int],
    mode: str = "text",
    text: str = "",
    watermark_image_path: Optional[Path] = None,
    position: str = "tile",  # tile | center | top_left | top_right | bottom_left | bottom_right
    opacity: float = 0.28,
    font_size: int = 32,
    angle: float = -30.0,
    color: str = "#1D1D1F",
    scale_ratio: float = 0.18,
) -> Image.Image:
    """Render an RGBA transparent watermark overlay of exact canvas_size (reused for both Images & PDF)."""
    w, h = max(1, int(canvas_size[0])), max(1, int(canvas_size[1]))
    alpha = max(0.05, min(1.0, float(opacity)))
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))

    if mode == "image" and watermark_image_path is not None:
        logo = _open_image(watermark_image_path).convert("RGBA")
        ratio = max(0.04, min(0.8, float(scale_ratio)))
        target_w = max(24, int(w * ratio))
        scale = target_w / max(1, logo.width)
        target_h = max(16, int(logo.height * scale))
        stamp = logo.resize((target_w, target_h), Image.Resampling.LANCZOS)
        # Apply requested opacity to alpha channel
        r_ch, g_ch, b_ch, a_ch = stamp.split()
        a_ch = a_ch.point(lambda px: int(px * alpha))
        stamp = Image.merge("RGBA", (r_ch, g_ch, b_ch, a_ch))
        if abs(angle) > 0.5:
            stamp = stamp.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
    else:
        label = (text or "").strip()
        if not label:
            raise DocumentInputError("请输入水印文字内容")
        font = load_cjk_font(font_size)
        dummy = ImageDraw.Draw(overlay)
        bbox = dummy.textbbox((0, 0), label, font=font)
        tw = max(1, int(bbox[2] - bbox[0]))
        th = max(1, int(bbox[3] - bbox[1]))
        pad = max(8, int(font_size * 0.25))
        stamp = Image.new("RGBA", (tw + pad * 2, th + pad * 2), (0, 0, 0, 0))
        rgb = parse_hex_color(color)
        draw = ImageDraw.Draw(stamp)
        draw.text((pad - bbox[0], pad - bbox[1]), label, font=font, fill=(*rgb, int(255 * alpha)))
        if abs(angle) > 0.5:
            stamp = stamp.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)

    sw, sh = stamp.size
    margin = max(16, int(min(w, h) * 0.04))

    if position == "tile":
        step_x = max(sw + max(36, int(w * 0.08)), int(sw * 1.35))
        step_y = max(sh + max(36, int(h * 0.08)), int(sh * 1.45))
        rows = int(math.ceil(h / step_y)) + 2
        cols = int(math.ceil(w / step_x)) + 2
        for row in range(-1, rows):
            offset_x = (step_x // 2) if (row % 2 == 1) else 0
            for col in range(-1, cols):
                px = col * step_x + offset_x
                py = row * step_y
                overlay.alpha_composite(stamp, (px, py))
    else:
        pos_map = {
            "center": ((w - sw) // 2, (h - sh) // 2),
            "top_left": (margin, margin),
            "top_right": (max(0, w - sw - margin), margin),
            "bottom_left": (margin, max(0, h - sh - margin)),
            "bottom_right": (max(0, w - sw - margin), max(0, h - sh - margin)),
        }
        px, py = pos_map.get(position, pos_map["bottom_right"])
        overlay.alpha_composite(stamp, (px, py))

    return overlay


def compress_image(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    quality: int = 80,
    strip_exif: bool = True,
    preset: str = "balanced",  # light | balanced | extreme | custom
) -> Path:
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=20.0, message="正在读取图片并分析像素...")
    im = _open_image(input_path)
    exif_bytes = None if strip_exif else im.info.get("exif")

    preset_q = {"light": 90, "balanced": 78, "extreme": 58}.get(preset, quality)
    eff_q = max(10, min(98, int(quality if preset == "custom" else preset_q)))
    ext = input_path.suffix.lower().lstrip(".") or "jpg"
    if ext not in {"jpg", "jpeg", "png", "webp"}:
        ext = "jpg"

    queue.check_cancelled(task)
    queue.update(task.task_id, progress=60.0, message=f"正在压缩图片（质量 {eff_q}%）...")

    # For PNG extreme compression, quantize colors smoothly to shrink file size noticeably
    if ext == "png" and eff_q <= 72:
        colors = 128 if eff_q <= 60 else 256
        quant = im.convert("RGBA").quantize(colors=colors, method=Image.Quantize.FASTOCTREE)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        quant.save(output_path, format="PNG", optimize=True, compress_level=9)
    else:
        _save_image_by_format(im, output_path, ext, quality=eff_q, exif_bytes=exif_bytes)

    queue.update(task.task_id, progress=95.0, message="图片压缩完成")
    return output_path


def convert_image(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    target_format: str = "webp",
    quality: int = 90,
    bg_color: str = "#FFFFFF",
) -> Path:
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=25.0, message=f"正在读取图片并转换为 {target_format.upper()}...")
    im = _open_image(input_path)
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=70.0, message="正在编码输出文件...")
    _save_image_by_format(im, output_path, target_format, quality=quality, bg_color=bg_color)
    queue.update(task.task_id, progress=95.0, message="格式转换完成")
    return output_path


def resize_rotate_image(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    mode: str = "percent",  # percent | exact
    width: Optional[int] = None,
    height: Optional[int] = None,
    percent: int = 100,
    keep_aspect: bool = True,
    rotate_angle: int = 0,
    quality: int = 92,
) -> Path:
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=20.0, message="正在加载图片...")
    im = _open_image(input_path)

    # 1. Rotation (clockwise)
    norm_angle = int(rotate_angle) % 360
    if norm_angle == 90:
        im = im.transpose(Image.Transpose.ROTATE_270)
    elif norm_angle == 180:
        im = im.transpose(Image.Transpose.ROTATE_180)
    elif norm_angle == 270:
        im = im.transpose(Image.Transpose.ROTATE_90)
    elif norm_angle != 0:
        im = im.rotate(-norm_angle, resample=Image.Resampling.BICUBIC, expand=True)

    # 2. Resizing
    orig_w, orig_h = im.size
    new_w, new_h = orig_w, orig_h
    if mode == "percent":
        pct = max(5, min(400, int(percent or 100)))
        if pct != 100:
            new_w = max(1, round(orig_w * pct / 100))
            new_h = max(1, round(orig_h * pct / 100))
    else:
        req_w = int(width) if width and width > 0 else None
        req_h = int(height) if height and height > 0 else None
        if req_w and req_h:
            if keep_aspect:
                scale = min(req_w / orig_w, req_h / orig_h)
                new_w = max(1, round(orig_w * scale))
                new_h = max(1, round(orig_h * scale))
            else:
                new_w, new_h = req_w, req_h
        elif req_w:
            scale = req_w / orig_w
            new_w = req_w
            new_h = max(1, round(orig_h * scale))
        elif req_h:
            scale = req_h / orig_h
            new_h = req_h
            new_w = max(1, round(orig_w * scale))

    if new_w > 12000 or new_h > 12000:
        raise DocumentInputError("目标尺寸过大（宽高不得超过 12000 像素）")

    queue.check_cancelled(task)
    if (new_w, new_h) != (orig_w, orig_h):
        queue.update(task.task_id, progress=60.0, message=f"正在缩放至 {new_w}×{new_h}...")
        im = im.resize((new_w, new_h), Image.Resampling.LANCZOS)

    ext = input_path.suffix.lower().lstrip(".") or "png"
    if ext not in SUPPORTED_IMAGE_FORMATS:
        ext = "png"
    _save_image_by_format(im, output_path, ext, quality=quality)
    queue.update(task.task_id, progress=95.0, message="缩放与旋转完成")
    return output_path


def watermark_image(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    mode: str = "text",
    text: str = "OmniToolbox",
    watermark_image_path: Optional[Path] = None,
    position: str = "tile",
    opacity: float = 0.28,
    font_size: int = 32,
    angle: float = -30.0,
    color: str = "#1D1D1F",
    scale_ratio: float = 0.18,
    quality: int = 92,
) -> Path:
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=20.0, message="正在生成水印图层...")
    base = _open_image(input_path).convert("RGBA")
    overlay = build_watermark_overlay(
        base.size,
        mode=mode,
        text=text,
        watermark_image_path=watermark_image_path,
        position=position,
        opacity=opacity,
        font_size=font_size,
        angle=angle,
        color=color,
        scale_ratio=scale_ratio,
    )
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=70.0, message="正在合成水印图片...")
    merged = Image.alpha_composite(base, overlay)
    ext = input_path.suffix.lower().lstrip(".") or "png"
    if ext not in SUPPORTED_IMAGE_FORMATS:
        ext = "png"
    _save_image_by_format(merged, output_path, ext, quality=quality)
    queue.update(task.task_id, progress=95.0, message="水印添加完成")
    return output_path
