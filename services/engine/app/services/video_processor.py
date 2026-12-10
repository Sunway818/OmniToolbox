"""Video processing service powered by silent FFmpeg with real SSE progress, stream checks & cancellation."""

from __future__ import annotations

from pathlib import Path
from typing import Dict, List, Optional

from PIL import Image

from app.core.pdf_input import DocumentInputError
from app.core.task_queue import TaskQueue, TaskRecord
from app.services.audio_processor import (
    InvalidTrimRange,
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

_EVEN_SCALE_FILTER = "scale=trunc(iw/2)*2:trunc(ih/2)*2"


def _even_downscale_filter(max_height: int) -> str:
    # Guarantees even width AND even height even when input ih < max_height and ih is odd
    return (
        f"scale=trunc(iw*min(1\\,{max_height}/ih)/2)*2:"
        f"trunc(min(ih\\,{max_height})/2)*2"
    )


def _needs_even_scale(meta: Dict) -> bool:
    w = int(meta.get("width") or 0)
    h = int(meta.get("height") or 0)
    return (w > 0 and w % 2 != 0) or (h > 0 and h % 2 != 0)


def validate_video_trim(
    input_path: Path,
    start_time: str,
    end_time: str,
) -> tuple[float, Optional[float], Dict, bool]:
    """Validate video trim range against probed duration.

    Rules:
    - Always requires a valid video stream when probed metadata is available.
    - When reliable duration > 0: rejects start_sec >= total_dur (or remaining < 0.05s).
    - Unified end-overrun rule: clamps end_sec to total_dur when end_sec > total_dur.
    """
    start_sec, end_sec = parse_trim_range(start_time, end_time)
    meta = probe_media(input_path)
    if meta and not meta.get("has_video"):
        raise DocumentInputError("输入文件不包含有效视频流")

    total_dur = float(meta.get("duration") or 0.0)
    clamped = False
    if total_dur > 0:
        if start_sec >= total_dur or (total_dur - start_sec) < 0.05:
            raise InvalidTrimRange(
                f"裁剪起点 ({start_time.strip()}) 不能达到或超过视频总时长 ({total_dur:.2f}s)"
            )
        if end_sec is not None and end_sec > total_dur:
            end_sec = total_dur
            clamped = True
        if end_sec is not None and (end_sec - start_sec) < 0.05:
            raise InvalidTrimRange("裁剪片段时长过短（至少需 0.05 秒）")
    return start_sec, end_sec, meta, clamped


def _verify_video_output(output_path: Path) -> None:
    if not output_path.is_file() or output_path.stat().st_size == 0:
        raise RuntimeError("视频处理未生成有效输出文件")
    out_meta = probe_media(output_path)
    if not out_meta:
        return
    if (
        not out_meta.get("has_video")
        or int(out_meta.get("width") or 0) <= 0
        or int(out_meta.get("height") or 0) <= 0
        or float(out_meta.get("duration") or 0.0) <= 0.0
    ):
        raise RuntimeError("输出视频未包含有效视频流（可能起点超出有效关键帧或区间无效），请尝试精准裁剪模式")


def _verify_gif_output(output_path: Path) -> None:
    if not output_path.is_file() or output_path.stat().st_size == 0:
        raise RuntimeError("GIF 转换未生成有效输出文件")
    try:
        with Image.open(output_path) as im:
            if (im.format or "").upper() != "GIF" or im.width <= 0 or im.height <= 0:
                raise RuntimeError("输出的 GIF 文件无效")
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError(f"输出的 GIF 文件校验失败: {exc}") from exc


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
    if meta and not meta.get("has_video"):
        raise DocumentInputError("输入文件不包含有效视频流")
    duration = float(meta.get("duration") or 0.0)
    has_audio = bool(meta.get("audio_codec"))
    output_path.parent.mkdir(parents=True, exist_ok=True)

    preset_crf, preset_h, audio_br = _COMPRESS_PRESETS.get(preset, (26, None, "128k"))
    eff_crf = max(16, min(38, int(crf))) if crf is not None else preset_crf
    target_h = _RES_HEIGHT_MAP.get(resolution, preset_h)
    if resolution == "original" and preset == "wechat":
        target_h = preset_h

    args: List[str] = ["-i", str(input_path), "-map", "0:v:0"]
    if has_audio:
        args.extend(["-map", "0:a:0"])
    if target_h:
        args.extend(["-vf", _even_downscale_filter(target_h)])
    elif _needs_even_scale(meta):
        args.extend(["-vf", _EVEN_SCALE_FILTER])
    args.extend([
        "-c:v", "libx264",
        "-preset", "fast",
        "-crf", str(eff_crf),
        "-pix_fmt", "yuv420p",
    ])
    if has_audio:
        args.extend(["-c:a", "aac", "-b:a", audio_br])
    else:
        args.append("-an")
    args.extend(["-movflags", "+faststart", str(output_path)])
    _run_ffmpeg_with_progress(queue, task, args, duration, f"正在压缩视频 (CRF {eff_crf})")
    _verify_video_output(output_path)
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
    start_sec, end_sec, meta, clamped = validate_video_trim(input_path, start_time, end_time)
    total_dur = float(meta.get("duration") or 0.0)
    has_audio = bool(meta.get("audio_codec"))
    clip_dur = (end_sec - start_sec) if end_sec is not None else max(0.0, total_dur - start_sec)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    clamp_note = "（终点已自动对齐至片尾）" if clamped else ""

    if lossless:
        args = ["-ss", f"{start_sec:.3f}", "-i", str(input_path)]
        if end_sec is not None:
            args.extend(["-t", f"{max(0.05, end_sec - start_sec):.3f}"])
        args.extend([
            "-map", "0:v:0",
            "-map", "0:a?",
            "-c", "copy",
            "-avoid_negative_ts", "make_zero",
            "-movflags", "+faststart",
            str(output_path),
        ])
        _run_ffmpeg_with_progress(
            queue, task, args, clip_dur or total_dur, f"正在无损极速裁剪视频{clamp_note}"
        )
    else:
        args = ["-i", str(input_path), "-ss", f"{start_sec:.3f}"]
        if end_sec is not None:
            args.extend(["-t", f"{max(0.05, end_sec - start_sec):.3f}"])
        args.extend(["-map", "0:v:0"])
        if has_audio:
            args.extend(["-map", "0:a:0"])
        if _needs_even_scale(meta):
            args.extend(["-vf", _EVEN_SCALE_FILTER])
        args.extend([
            "-c:v", "libx264",
            "-preset", "fast",
            "-crf", "20",
            "-pix_fmt", "yuv420p",
        ])
        if has_audio:
            args.extend(["-c:a", "aac", "-b:a", "192k"])
        else:
            args.append("-an")
        args.extend(["-movflags", "+faststart", str(output_path)])
        _run_ffmpeg_with_progress(
            queue, task, args, clip_dur or total_dur, f"正在精准裁剪视频{clamp_note}"
        )
    _verify_video_output(output_path)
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
    if meta and not meta.get("has_video"):
        raise DocumentInputError("输入文件不包含有效视频流")
    duration = float(meta.get("duration") or 0.0)
    has_audio = bool(meta.get("audio_codec"))
    output_path.parent.mkdir(parents=True, exist_ok=True)

    args = ["-i", str(input_path), "-map", "0:v:0"]
    if not mute and has_audio:
        args.extend(["-map", "0:a:0"])
    if fmt in {"mp4", "mov", "mkv"} and _needs_even_scale(meta):
        args.extend(["-vf", _EVEN_SCALE_FILTER])
    args.extend(VIDEO_FORMAT_CODECS[fmt])
    if mute or not has_audio:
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
    _verify_video_output(output_path)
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
    start_sec, end_sec, meta, clamped = validate_video_trim(input_path, start_time, end_time)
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

    args = ["-ss", f"{start_sec:.3f}", "-i", str(input_path)]
    if end_sec is not None:
        args.extend(["-t", f"{max(0.1, end_sec - start_sec):.3f}"])
    args.extend(["-filter_complex", vf, "-loop", "0", str(output_path)])
    clamp_note = " · 终点已对齐片尾" if clamped else ""
    _run_ffmpeg_with_progress(
        queue, task, args, clip_dur or total_dur, f"正在生成高清 GIF ({eff_fps}fps · {eff_w}px{clamp_note})"
    )
    _verify_gif_output(output_path)
    return output_path
