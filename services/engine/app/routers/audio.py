"""Audio processing routes: extract from video, transcode, trim, concat, compress & normalize."""

from __future__ import annotations

import uuid
from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core.config import config
from app.core.task_queue import TaskRecord, task_queue
from app.routers.files import clean_stem, resolve_file
from app.services import audio_processor

router = APIRouter(prefix="/api/v1/audio", tags=["audio"])


class ExtractAudioReq(BaseModel):
    file_ids: List[str]
    target_format: str = "mp3"
    bitrate: str = "192k"
    sample_rate: Optional[int] = None


@router.post("/extract")
def extract_audio(req: ExtractAudioReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 个视频文件")
    fmt = req.target_format.lower().lstrip(".")
    created = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src)
        out_name = f"{stem}_audio.{fmt}"
        out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
        task = task_queue.create_task("audio_extract", f"提取音频: {stem} → {fmt.upper()}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, s=src, o=out_path):
            audio_processor.extract_audio_from_video(
                task_queue, t, s, o, target_format=fmt, bitrate=req.bitrate, sample_rate=req.sample_rate
            )

        task_queue.submit(task, _job)
        created.append(task.to_dict())
    return {"tasks": created}


class TranscodeAudioReq(BaseModel):
    file_ids: List[str]
    target_format: str = "mp3"
    bitrate: str = "192k"
    sample_rate: Optional[int] = None
    channels: Optional[int] = None


@router.post("/transcode")
def transcode_audio(req: TranscodeAudioReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 个音频文件")
    fmt = req.target_format.lower().lstrip(".")
    created = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src)
        out_name = f"{stem}_converted.{fmt}"
        out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
        task = task_queue.create_task("audio_transcode", f"音频互转: {stem} → {fmt.upper()}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, s=src, o=out_path):
            audio_processor.transcode_audio(
                task_queue,
                t,
                s,
                o,
                target_format=fmt,
                bitrate=req.bitrate,
                sample_rate=req.sample_rate,
                channels=req.channels,
            )

        task_queue.submit(task, _job)
        created.append(task.to_dict())
    return {"tasks": created}


class TrimAudioReq(BaseModel):
    file_id: str
    start_time: str = "00:00:00"
    end_time: str = ""
    target_format: Optional[str] = None
    lossless: bool = False


@router.post("/trim")
def trim_audio(req: TrimAudioReq):
    src = resolve_file(req.file_id)
    stem = clean_stem(src)
    fmt = (req.target_format or src.suffix.lstrip(".") or "mp3").lower()
    out_name = f"{stem}_trimmed.{fmt}"
    out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
    task = task_queue.create_task("audio_trim", f"音频裁剪: {stem}", out_path, out_name, src.stat().st_size)

    def _job(t: TaskRecord):
        audio_processor.trim_audio(
            task_queue, t, src, out_path, req.start_time, req.end_time, fmt, req.lossless
        )

    task_queue.submit(task, _job)
    return {"tasks": [task.to_dict()]}


class ConcatAudioReq(BaseModel):
    file_ids: List[str]
    target_format: str = "mp3"
    bitrate: str = "192k"
    output_name: str = "merged_audio"


@router.post("/concat")
def concat_audio(req: ConcatAudioReq):
    if len(req.file_ids) < 2:
        raise HTTPException(status_code=400, detail="请至少选择 2 个音频文件进行拼接")
    srcs = [resolve_file(fid) for fid in req.file_ids]
    fmt = req.target_format.lower().lstrip(".")
    base = req.output_name.rsplit(".", 1)[0] if "." in req.output_name else req.output_name
    out_name = f"{base}.{fmt}"
    out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
    in_size = sum(s.stat().st_size for s in srcs)
    task = task_queue.create_task("audio_concat", f"拼接 {len(srcs)} 段音频", out_path, out_name, in_size)

    def _job(t: TaskRecord):
        audio_processor.concat_audio(task_queue, t, srcs, out_path, target_format=fmt, bitrate=req.bitrate)

    task_queue.submit(task, _job)
    return {"tasks": [task.to_dict()]}


class CompressAudioReq(BaseModel):
    file_ids: List[str]
    target_format: str = "mp3"
    bitrate: str = "128k"
    normalize_loudness: bool = True
    target_lufs: float = -16.0


@router.post("/compress-normalize")
def compress_normalize_audio(req: CompressAudioReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 个音频文件")
    fmt = req.target_format.lower().lstrip(".")
    created = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src)
        out_name = f"{stem}_enhanced.{fmt}"
        out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
        task = task_queue.create_task("audio_enhance", f"压缩/响度统一: {stem}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, s=src, o=out_path):
            audio_processor.compress_and_normalize_audio(
                task_queue,
                t,
                s,
                o,
                target_format=fmt,
                bitrate=req.bitrate,
                normalize_loudness=req.normalize_loudness,
                target_lufs=req.target_lufs,
            )

        task_queue.submit(task, _job)
        created.append(task.to_dict())
    return {"tasks": created}
