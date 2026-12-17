"""Audio processing routes: extract from video, transcode, trim, concat, compress & normalize."""

from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core.config import config, derived_filename, validate_filename
from app.core.task_queue import TaskRecord, task_queue
from app.routers.files import clean_stem, resolve_file
from app.services import audio_processor

router = APIRouter(prefix="/api/v1/audio", tags=["audio"])


@router.get("/adapters")
def list_audio_adapters():
    """Return currently registered audio format recognition & custom adapter extensions."""
    from app.plugins.audio_ext import audio_adapter_registry
    from app.plugins.manager import plugin_manager

    plugin_manager.discover_and_load_all()
    return {"adapters": audio_adapter_registry.list_adapters()}


def _audio_format(value: str) -> str:
    fmt = value.lower().lstrip(".")
    if fmt not in audio_processor.AUDIO_CODEC_MAP:
        raise HTTPException(status_code=422, detail="不支持所选音频格式")
    return fmt


class ExtractAudioReq(BaseModel):
    file_ids: List[str]
    target_format: str = "mp3"
    bitrate: str = "192k"
    sample_rate: Optional[int] = None


@router.post("/extract")
def extract_audio(req: ExtractAudioReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 个视频文件")
    fmt = _audio_format(req.target_format)
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        out_name = derived_filename(stem, f"_audio.{fmt}")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("audio_extract", f"提取音频: {stem} → {fmt.upper()}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, o, s=src):
            audio_processor.extract_audio_from_video(
                task_queue, t, s, o, target_format=fmt, bitrate=req.bitrate, sample_rate=req.sample_rate
            )

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}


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
    fmt = _audio_format(req.target_format)
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        out_name = derived_filename(stem, f"_converted.{fmt}")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("audio_transcode", f"音频互转: {stem} → {fmt.upper()}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, o, s=src):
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

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}


class TrimAudioReq(BaseModel):
    file_id: str
    start_time: str = "00:00:00"
    end_time: str = ""
    target_format: Optional[str] = None
    lossless: bool = False


@router.post("/trim")
def trim_audio(req: TrimAudioReq):
    try:
        audio_processor.parse_trim_range(req.start_time, req.end_time)
    except audio_processor.InvalidTrimRange as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    src = resolve_file(req.file_id)
    stem = clean_stem(src, req.file_id)
    fmt = _audio_format(req.target_format or src.suffix or "mp3")
    out_name = derived_filename(stem, f"_trimmed.{fmt}")
    out_path = config.output_file(out_name)
    task = task_queue.prepare_task("audio_trim", f"音频裁剪: {stem}", out_path, out_name, src.stat().st_size)

    def _job(t: TaskRecord, o):
        audio_processor.trim_audio(
            task_queue, t, src, o, req.start_time, req.end_time, fmt, req.lossless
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
    fmt = _audio_format(req.target_format)
    name = validate_filename(req.output_name or "merged_audio")
    base = name.rsplit(".", 1)[0] if "." in name else name
    out_name = f"{base}.{fmt}"
    out_path = config.output_file(out_name)
    in_size = sum(s.stat().st_size for s in srcs)
    task = task_queue.prepare_task("audio_concat", f"拼接 {len(srcs)} 段音频", out_path, out_name, in_size)

    def _job(t: TaskRecord, o):
        audio_processor.concat_audio(task_queue, t, srcs, o, target_format=fmt, bitrate=req.bitrate)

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
    fmt = _audio_format(req.target_format)
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        out_name = derived_filename(stem, f"_enhanced.{fmt}")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("audio_enhance", f"压缩/响度统一: {stem}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, o, s=src):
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

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}
