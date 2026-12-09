"""Video processing service powered by silent FFmpeg with real SSE progress & cancellation."""

from __future__ import annotations

from pathlib import Path
from typing import Dict, List, Optional

from app.core.task_queue import TaskQueue, TaskRecord
from app.services.audio_processor import (
    _run_ffmpeg_with_progress,
    parse_trim_range,
    probe_media,
)

VIDEO_FORMAT_CODECS: Dict[str, List[str]] = {
    "mp4": ["-c:v", "libx264", "-preset", "fast", "-crf", "22", "-pix_fmt", "yuv420p", "-movflags", "+faststart"],
    "mov": ["-c:v", "libx264", "-preset", "fast", "-crf", "22", "-pix_fmt", "yuv420p", "-movflags", "+faststart"],
    "mkv": ["-c:v", "libx264", "-preset", "fast", "-crf", "22", "-pix_fmt", "yuv420p"],
    "webm": ["-c:v", "libvpx-vp9", "-crf", "30", "-b:v", "0", "-deadline", "realtime", "-cpu-used", "4"],
}

_COMPRESS_PRESETS: Dict[str, tuple[int, Optional[int], str]] = {
    "wechat": (28, 720, "96k"),
    "light": (22, None, "160k"),
    "balanced": (26, None, "128k"),
    "high": (19, None, "192k"),
}

_RES_HEIGHT_MAP: Dict[str, Optional[int]] = {
    "original": None,
    "1080p": 1080,
    "720p": 720,
    "480p": 480,
}


def compress_video(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    preset: str = "balanced",
    crf: Optional[int] = None,
    resolution: str = "original",
) -> Path:
    meta = probe_media(input_path)
    duration = float(meta.get("duration") or 0.0)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    preset_crf, preset_h, audio_br = _COMPRESS_PRESETS.get(preset, (26, None, "128k"))
    eff_crf = max(16, min(38, int(crf))) if crf is not None else preset_crf
    target_h = _RES_HEIGHT_MAP.get(resolution, preset_h)
    if resolution == "original" and preset == "wechat":
        target_h = preset_h

    args: List[str] = ["-i", str(input_path)]
    if target_h:
        # Downscale cleanly while preserving aspect ratio and ensuring even dimensions
        args.extend(["-vf", f"scale=-2:'min(ih,{target_h})'"])
    args.extend([
        "-c:v", "libx264",
        "-preset", "fast",
        "-crf", str(eff_crf),
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", audio_br,
        "-movflags", "+faststart",
        str(output_path),
    ])
    _run_ffmpeg_with_progress(queue, task, args, duration, f"正在压缩视频 (CRF {eff_crf})")
    return output_path


def trim_video(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    start_time: str = "00:00:00",
    end_time: str = "",
    lossless: bool = False,
) -> Path:
    start_sec, end_sec = parse_trim_range(start_time, end_time)
    meta = probe_media(input_path)
    total_dur = float(meta.get("duration") or 0.0)
    clip_dur = (end_sec - start_sec) if end_sec is not None else max(0.0, total_dur - start_sec)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    if lossless:
        args = ["-ss", start_time.strip(), "-i", str(input_path)]
        if end_sec is not None:
            args.extend(["-t", f"{max(0.05, end_sec - start_sec):.3f}"])
        args.extend(["-c", "copy", "-avoid_negative_ts", "make_zero", "-movflags", "+faststart", str(output_path)])
        _run_ffmpeg_with_progress(queue, task, args, clip_dur or total_dur, "正在无损极速裁剪视频")
    else:
        args = ["-i", str(input_path), "-ss", start_time.strip()]
        if end_sec is not None:
            args.extend(["-t", f"{max(0.05, end_sec - start_sec):.3f}"])
        args.extend([
            "-c:v", "libx264",
            "-preset", "fast",
            "-crf", "20",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac",
            "-b:a", "192k",
            "-movflags", "+faststart",
            str(output_path),
        ])
        _run_ffmpeg_with_progress(queue, task, args, clip_dur or total_dur, "正在精准裁剪视频")
    return output_path


def convert_video(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    target_format: str = "mp4",
    mute: bool = False,
) -> Path:
    fmt = target_format.lower().lstrip(".")
    if fmt not in VIDEO_FORMAT_CODECS:
        raise ValueError(f"不支持的视频格式: {target_format}")

    meta = probe_media(input_path)
    duration = float(meta.get("duration") or 0.0)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    args = ["-i", str(input_path), *VIDEO_FORMAT_CODECS[fmt]]
    if mute:
        args.append("-an")
    elif fmt == "webm":
        args.extend(["-c:a", "libopus", "-b:a", "128k"])
    else:
        args.extend(["-c:a", "aac", "-b:a", "160k"])
    args.append(str(output_path))
    _run_ffmpeg_with_progress(
        queue,
        task,
        args,
        duration,
        f"正在转换为 {fmt.upper()}{'（静音）' if mute else ''}",
    )
    return output_path


def video_to_gif(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    start_time: str = "00:00:00",
    end_time: str = "",
    fps: int = 12,
    width: int = 480,
) -> Path:
    start_sec, end_sec = parse_trim_range(start_time, end_time)
    meta = probe_media(input_path)
    total_dur = float(meta.get("duration") or 0.0)
    clip_dur = (end_sec - start_sec) if end_sec is not None else max(0.0, total_dur - start_sec)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    eff_fps = max(4, min(24, int(fps)))
    eff_w = max(160, min(960, int(width)))
    vf = (
        f"fps={eff_fps},scale={eff_w}:-1:flags=lanczos,"
        f"split[s0][s1];[s0]palettegen=stats_mode=diff[p];"
        f"[s1][p]paletteuse=dither=bayer:bayer_scale=3"
    )

    args = ["-ss", start_time.strip(), "-i", str(input_path)]
    if end_sec is not None:
        args.extend(["-t", f"{max(0.1, end_sec - start_sec):.3f}"])
    args.extend(["-filter_complex", vf, "-loop", "0", str(output_path)])
    _run_ffmpeg_with_progress(queue, task, args, clip_dur or total_dur, f"正在生成高清 GIF ({eff_fps}fps · {eff_w}px)")
    return output_path
