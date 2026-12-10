"""Video processing routes: compress, trim, transcode/mute, and video-to-GIF."""

from __future__ import annotations

from typing import List, Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.core.config import config, derived_filename
from app.core.task_queue import TaskRecord, task_queue
from app.routers.files import clean_stem, resolve_file
from app.services import audio_processor, video_processor

router = APIRouter(prefix="/api/v1/video", tags=["video"])


class CompressVideoReq(BaseModel):
    file_ids: List[str]
    preset: Literal["wechat", "light", "balanced", "high", "custom"] = "balanced"
    crf: Optional[int] = Field(default=None, ge=16, le=38)
    resolution: Literal["original", "1080p", "720p", "480p"] = "original"


@router.post("/compress")
def compress_videos(req: CompressVideoReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 个视频文件")
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        out_name = derived_filename(stem, "_compressed.mp4")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("video_compress", f"压缩视频: {stem}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, o, s=src):
            video_processor.compress_video(
                task_queue,
                t,
                s,
                o,
                preset=req.preset,
                crf=req.crf if req.preset == "custom" else None,
                resolution=req.resolution,
            )

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}


class TrimVideoReq(BaseModel):
    file_id: str
    start_time: str = "00:00:00"
    end_time: str = ""
    lossless: bool = False


@router.post("/trim")
def trim_video(req: TrimVideoReq):
    src = resolve_file(req.file_id)
    try:
        video_processor.validate_video_trim(src, req.start_time, req.end_time)
    except audio_processor.InvalidTrimRange as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    stem = clean_stem(src, req.file_id)
    ext = src.suffix.lower().lstrip(".") if req.lossless and src.suffix.lower() in {".mp4", ".mov", ".mkv"} else "mp4"
    out_name = derived_filename(stem, f"_trimmed.{ext}")
    out_path = config.output_file(out_name)
    task = task_queue.prepare_task("video_trim", f"裁剪视频: {stem}", out_path, out_name, src.stat().st_size)

    def _job(t: TaskRecord, o):
        video_processor.trim_video(
            task_queue,
            t,
            src,
            o,
            start_time=req.start_time,
            end_time=req.end_time,
            lossless=req.lossless,
        )

    task_queue.submit(task, _job)
    return {"tasks": [task.to_dict()]}


class ConvertVideoReq(BaseModel):
    file_ids: List[str]
    target_format: Literal["mp4", "mov", "mkv", "webm"] = "mp4"
    mute: bool = False


@router.post("/convert")
def convert_videos(req: ConvertVideoReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 个视频文件")
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        suffix_tag = "_muted" if req.mute else ""
        out_name = derived_filename(stem, f"{suffix_tag}.{req.target_format}")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task(
            "video_convert",
            f"视频转换: {stem} → {req.target_format.upper()}",
            out_path,
            out_name,
            src.stat().st_size,
        )

        def _job(t: TaskRecord, o, s=src):
            video_processor.convert_video(
                task_queue,
                t,
                s,
                o,
                target_format=req.target_format,
                mute=req.mute,
            )

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}


class VideoToGifReq(BaseModel):
    file_id: str
    start_time: str = "00:00:00"
    end_time: str = ""
    fps: int = Field(default=12, ge=4, le=24)
    width: int = Field(default=480, ge=160, le=960)


@router.post("/to-gif")
def video_to_gif(req: VideoToGifReq):
    src = resolve_file(req.file_id)
    try:
        video_processor.validate_video_trim(src, req.start_time, req.end_time)
    except audio_processor.InvalidTrimRange as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    stem = clean_stem(src, req.file_id)
    out_name = derived_filename(stem, ".gif")
    out_path = config.output_file(out_name)
    task = task_queue.prepare_task("video_gif", f"视频转 GIF: {stem}", out_path, out_name, src.stat().st_size)

    def _job(t: TaskRecord, o):
        video_processor.video_to_gif(
            task_queue,
            t,
            src,
            o,
            start_time=req.start_time,
            end_time=req.end_time,
            fps=req.fps,
            width=req.width,
        )

    task_queue.submit(task, _job)
    return {"tasks": [task.to_dict()]}
