"""Audio & video-to-audio processing service powered by silent FFmpeg & FFprobe."""

from __future__ import annotations

import json
import subprocess
import threading
from pathlib import Path
from typing import Dict, List, Optional

from app.core.env_check import find_ffmpeg, find_ffprobe
from app.core.proc_utils import hidden_subprocess_kwargs, kill_process_tree, run_silent
from app.core.task_queue import TaskQueue, TaskRecord

AUDIO_CODEC_MAP: Dict[str, List[str]] = {
    "mp3": ["-c:a", "libmp3lame"],
    "wav": ["-c:a", "pcm_s16le"],
    "flac": ["-c:a", "flac"],
    "aac": ["-c:a", "aac"],
    "m4a": ["-c:a", "aac"],
    "ogg": ["-c:a", "libvorbis"],
}

_FFMPEG_TIMEOUT_SECONDS = 1800.0


def _require_ffmpeg() -> str:
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise RuntimeError("未检测到 FFmpeg，请先安装 FFmpeg 或在设置中指定路径。")
    return ffmpeg


def probe_media(path: Path) -> Dict:
    """Inspect audio/video metadata silently via ffprobe with strict timeout."""
    ffprobe = find_ffprobe()
    if not ffprobe:
        return {}
    cmd = [
        ffprobe,
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(path),
    ]
    try:
        rc, stdout, _ = run_silent(cmd, timeout=15.0)
    except Exception:  # noqa: BLE001
        return {}
    if rc != 0 or not stdout.strip():
        return {}
    data = json.loads(stdout)
    fmt = data.get("format", {})
    audio_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), {})
    video_stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    return {
        "duration": float(fmt.get("duration") or 0.0),
        "bitrate": int(fmt.get("bit_rate") or 0),
        "format": fmt.get("format_name", ""),
        "audio_codec": audio_stream.get("codec_name", ""),
        "sample_rate": int(audio_stream.get("sample_rate") or 0),
        "channels": int(audio_stream.get("channels") or 0),
        "has_video": video_stream is not None,
    }


def _run_ffmpeg_with_progress(
    queue: TaskQueue,
    task: TaskRecord,
    args: List[str],
    total_duration: float,
    status_label: str,
) -> None:
    ffmpeg = _require_ffmpeg()
    cmd = [
        ffmpeg,
        "-nostdin",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-progress",
        "pipe:1",
        *args,
    ]

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        **hidden_subprocess_kwargs(),
    )
    queue.attach_process(task, proc)
    queue.update(task.task_id, progress=10.0, message=status_label)

    timed_out = threading.Event()

    def _on_timeout() -> None:
        timed_out.set()
        kill_process_tree(proc)

    timer = threading.Timer(_FFMPEG_TIMEOUT_SECONDS, _on_timeout)
    timer.daemon = True
    timer.start()

    try:
        assert proc.stdout is not None
        for line in proc.stdout:
            queue.check_cancelled(task)
            line = line.strip()
            if line.startswith("out_time_us=") and total_duration > 0:
                val = line.split("=", 1)[1]
                if val.isdigit():
                    current_sec = int(val) / 1_000_000.0
                    pct = min(96.0, max(10.0, (current_sec / total_duration) * 95.0))
                    queue.update(task.task_id, progress=pct, message=f"{status_label} ({pct:.0f}%)")
        stderr_out = proc.stderr.read() if proc.stderr else ""
        proc.wait(timeout=30)
        if timed_out.is_set():
            raise RuntimeError("FFmpeg 处理超时，已自动终止后台进程")
        queue.check_cancelled(task)
        if proc.returncode != 0:
            raise RuntimeError(f"FFmpeg 执行失败: {stderr_out.strip() or f'exit code {proc.returncode}'}")
    except Exception:
        kill_process_tree(proc)
        raise
    finally:
        timer.cancel()
        queue.attach_process(task, None)


def _codec_args(target_format: str, bitrate: str, sample_rate: Optional[int], channels: Optional[int]) -> List[str]:
    fmt = target_format.lower().lstrip(".")
    if fmt not in AUDIO_CODEC_MAP:
        raise ValueError(f"不支持的音频格式: {fmt}")
    args = list(AUDIO_CODEC_MAP[fmt])
    if fmt not in {"wav", "flac"} and bitrate:
        args.extend(["-b:a", bitrate])
    if sample_rate and sample_rate > 0:
        args.extend(["-ar", str(sample_rate)])
    if channels and channels in {1, 2}:
        args.extend(["-ac", str(channels)])
    return args


def extract_audio_from_video(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    target_format: str = "mp3",
    bitrate: str = "192k",
    sample_rate: Optional[int] = None,
) -> Path:
    meta = probe_media(input_path)
    duration = float(meta.get("duration") or 0.0)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    args = [
        "-i",
        str(input_path),
        "-vn",
        *_codec_args(target_format, bitrate, sample_rate, None),
        str(output_path),
    ]
    _run_ffmpeg_with_progress(queue, task, args, duration, f"正在提取音频 ({target_format.upper()})")
    return output_path


def transcode_audio(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    target_format: str = "mp3",
    bitrate: str = "192k",
    sample_rate: Optional[int] = None,
    channels: Optional[int] = None,
) -> Path:
    meta = probe_media(input_path)
    duration = float(meta.get("duration") or 0.0)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    args = [
        "-i",
        str(input_path),
        "-vn",
        *_codec_args(target_format, bitrate, sample_rate, channels),
        str(output_path),
    ]
    _run_ffmpeg_with_progress(queue, task, args, duration, f"正在转换音频格式 → {target_format.upper()}")
    return output_path


def trim_audio(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    start_time: str = "00:00:00",
    end_time: str = "",
    target_format: Optional[str] = None,
    lossless: bool = False,
) -> Path:
    meta = probe_media(input_path)
    duration = float(meta.get("duration") or 0.0)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    args = ["-ss", start_time, "-i", str(input_path)]
    if end_time.strip():
        args.extend(["-to", end_time.strip()])

    fmt = (target_format or input_path.suffix.lstrip(".") or "mp3").lower()
    if lossless and fmt == input_path.suffix.lower().lstrip("."):
        args.extend(["-c", "copy"])
    else:
        args.extend(["-vn", *_codec_args(fmt, "192k", None, None)])

    args.append(str(output_path))
    _run_ffmpeg_with_progress(queue, task, args, duration, "正在裁剪音频片段")
    return output_path


def concat_audio(
    queue: TaskQueue,
    task: TaskRecord,
    input_paths: List[Path],
    output_path: Path,
    target_format: str = "mp3",
    bitrate: str = "192k",
) -> Path:
    if len(input_paths) < 2:
        raise ValueError("请至少选择 2 个音频文件进行拼接")

    total_duration = sum(float(probe_media(p).get("duration") or 0.0) for p in input_paths)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    args: List[str] = []
    filter_inputs = []
    for idx, p in enumerate(input_paths):
        args.extend(["-i", str(p)])
        filter_inputs.append(f"[{idx}:a]")

    filter_complex = f"{''.join(filter_inputs)}concat=n={len(input_paths)}:v=0:a=1[outa]"
    args.extend(
        [
            "-filter_complex",
            filter_complex,
            "-map",
            "[outa]",
            *_codec_args(target_format, bitrate, 44100, 2),
            str(output_path),
        ]
    )
    _run_ffmpeg_with_progress(queue, task, args, total_duration, f"正在拼接 {len(input_paths)} 段音频")
    return output_path


def compress_and_normalize_audio(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
    target_format: str = "mp3",
    bitrate: str = "128k",
    normalize_loudness: bool = True,
    target_lufs: float = -16.0,
) -> Path:
    meta = probe_media(input_path)
    duration = float(meta.get("duration") or 0.0)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    args = ["-i", str(input_path), "-vn"]
    if normalize_loudness:
        args.extend(["-af", f"loudnorm=I={target_lufs}:TP=-1.5:LRA=11"])
    args.extend([*_codec_args(target_format, bitrate, None, None), str(output_path)])
    label = "正在进行响度标准化与音频压缩" if normalize_loudness else "正在压缩音频体积"
    _run_ffmpeg_with_progress(queue, task, args, duration, label)
    return output_path
