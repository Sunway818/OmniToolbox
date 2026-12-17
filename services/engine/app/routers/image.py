"""Image processing routes: compress, convert, resize/rotate, and watermark."""

from __future__ import annotations

from typing import List, Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.core.config import config, derived_filename
from app.core.task_queue import TaskRecord, task_queue
from app.routers.files import clean_stem, resolve_file
from app.services import image_processor

router = APIRouter(prefix="/api/v1/image", tags=["image"])


class CompressImageReq(BaseModel):
    file_ids: List[str]
    preset: Literal["light", "balanced", "extreme", "custom"] = "balanced"
    quality: int = Field(default=80, ge=10, le=98)
    strip_exif: bool = True


@router.post("/compress")
def compress_images(req: CompressImageReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 张图片")
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        ext, _ = image_processor.resolve_output_format("compress", src.suffix)
        out_name = derived_filename(stem, f"_compressed.{ext}")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("image_compress", f"图片压缩: {stem}", out_path, out_name, src.stat().st_size)
        task.meta["source_file_id"] = fid

        def _job(t: TaskRecord, o, s=src, out_fmt=ext):
            image_processor.compress_image(
                task_queue,
                t,
                s,
                o,
                quality=req.quality,
                strip_exif=req.strip_exif,
                preset=req.preset,
                output_format=out_fmt,
            )

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}


class ConvertImageReq(BaseModel):
    file_ids: List[str]
    target_format: Literal["jpg", "png", "webp", "bmp", "ico"] = "webp"
    quality: int = Field(default=90, ge=10, le=100)
    bg_color: str = "#FFFFFF"


@router.post("/convert")
def convert_images(req: ConvertImageReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 张图片")
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        ext, _ = image_processor.resolve_output_format("convert", src.suffix, target_format=req.target_format)
        out_name = derived_filename(stem, f".{ext}")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task(
            "image_convert",
            f"图片转换: {stem} → {ext.upper()}",
            out_path,
            out_name,
            src.stat().st_size,
        )

        def _job(t: TaskRecord, o, s=src, out_fmt=ext):
            image_processor.convert_image(
                task_queue,
                t,
                s,
                o,
                target_format=out_fmt,
                quality=req.quality,
                bg_color=req.bg_color,
            )

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}


class ResizeRotateImageReq(BaseModel):
    file_ids: List[str]
    mode: Literal["percent", "exact"] = "percent"
    percent: int = Field(default=100, ge=5, le=400)
    width: Optional[int] = Field(default=None, ge=1, le=12000)
    height: Optional[int] = Field(default=None, ge=1, le=12000)
    keep_aspect: bool = True
    rotate_angle: int = 0
    quality: int = Field(default=92, ge=10, le=100)


@router.post("/resize-rotate")
def resize_rotate_images(req: ResizeRotateImageReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 张图片")
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        ext, _ = image_processor.resolve_output_format("resize", src.suffix)
        out_name = derived_filename(stem, f"_resized.{ext}")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("image_resize", f"缩放与旋转: {stem}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, o, s=src, out_fmt=ext):
            image_processor.resize_rotate_image(
                task_queue,
                t,
                s,
                o,
                mode=req.mode,
                width=req.width,
                height=req.height,
                percent=req.percent,
                keep_aspect=req.keep_aspect,
                rotate_angle=req.rotate_angle,
                quality=req.quality,
                output_format=out_fmt,
            )

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}


class WatermarkImageReq(BaseModel):
    file_ids: List[str]
    mode: Literal["text", "image"] = "text"
    text: str = "OmniToolbox"
    watermark_file_id: Optional[str] = None
    position: Literal["tile", "center", "top_left", "top_right", "bottom_left", "bottom_right"] = "tile"
    opacity: float = Field(default=0.28, ge=0.05, le=1.0)
    font_size: int = Field(default=32, ge=10, le=200)
    angle: float = Field(default=-30.0, ge=-180.0, le=180.0)
    color: str = "#1D1D1F"
    scale_ratio: float = Field(default=0.18, ge=0.04, le=0.8)


@router.post("/watermark")
def watermark_images(req: WatermarkImageReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 张图片")
    wm_path = None
    if req.mode == "image":
        if not req.watermark_file_id:
            raise HTTPException(status_code=422, detail="请先上传水印 Logo 图片")
        wm_path = resolve_file(req.watermark_file_id)
    elif not req.text.strip():
        raise HTTPException(status_code=422, detail="请输入水印文字")

    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        ext, _ = image_processor.resolve_output_format("watermark", src.suffix)
        out_name = derived_filename(stem, f"_watermarked.{ext}")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("image_watermark", f"图片加水印: {stem}", out_path, out_name, src.stat().st_size)
        task.meta["source_file_id"] = fid

        def _job(t: TaskRecord, o, s=src, wp=wm_path, out_fmt=ext):
            image_processor.watermark_image(
                task_queue,
                t,
                s,
                o,
                mode=req.mode,
                text=req.text,
                watermark_image_path=wp,
                position=req.position,
                opacity=req.opacity,
                font_size=req.font_size,
                angle=req.angle,
                color=req.color,
                scale_ratio=req.scale_ratio,
                output_format=out_fmt,
            )

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}


class CropImageReq(BaseModel):
    file_ids: List[str]
    x: float = Field(default=0.0, ge=0.0)
    y: float = Field(default=0.0, ge=0.0)
    width: float = Field(..., gt=0.0)
    height: float = Field(..., gt=0.0)
    normalized: bool = False
    quality: int = Field(default=92, ge=10, le=100)


@router.post("/crop")
def crop_images(req: CropImageReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 张图片")
    if req.normalized and (req.x >= 1.0 or req.y >= 1.0 or req.width > 1.0001 or req.height > 1.0001):
        raise HTTPException(status_code=422, detail="归一化裁剪坐标超出范围 (0~1)")
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        ext, _ = image_processor.resolve_output_format("crop", src.suffix)
        out_name = derived_filename(stem, f"_cropped.{ext}")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("image_crop", f"图片裁剪: {stem}", out_path, out_name, src.stat().st_size)
        task.meta["source_file_id"] = fid

        def _job(t: TaskRecord, o, s=src, out_fmt=ext):
            image_processor.crop_image(
                task_queue,
                t,
                s,
                o,
                x=req.x,
                y=req.y,
                width=req.width,
                height=req.height,
                normalized=req.normalized,
                quality=req.quality,
                output_format=out_fmt,
            )

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}
