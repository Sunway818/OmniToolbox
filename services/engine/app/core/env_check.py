"""Runtime dependency detector for FFmpeg, FFprobe, and LibreOffice."""

from __future__ import annotations

import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Optional

from app.core.config import config


def find_ffmpeg() -> Optional[str]:
    if config.custom_ffmpeg_path and Path(config.custom_ffmpeg_path).is_file():
        return config.custom_ffmpeg_path
    found = shutil.which("ffmpeg")
    if found:
        return found
    return None


def find_ffprobe() -> Optional[str]:
    if config.custom_ffmpeg_path:
        sibling = Path(config.custom_ffmpeg_path).with_name(
            "ffprobe.exe" if platform.system() == "Windows" else "ffprobe"
        )
        if sibling.is_file():
            return str(sibling)
    return shutil.which("ffprobe")


def find_libreoffice() -> Optional[str]:
    if config.custom_libreoffice_path and Path(config.custom_libreoffice_path).is_file():
        return config.custom_libreoffice_path

    for cmd in ("soffice", "libreoffice"):
        found = shutil.which(cmd)
        if found:
            return found

    if platform.system() == "Windows":
        candidates = [
            Path(r"C:\Program Files\LibreOffice\program\soffice.exe"),
            Path(r"C:\Program Files (x86)\LibreOffice\program\soffice.exe"),
            Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "LibreOffice" / "program" / "soffice.exe",
        ]
        for path in candidates:
            if path.is_file():
                return str(path)
    elif platform.system() == "Darwin":
        mac_path = Path("/Applications/LibreOffice.app/Contents/MacOS/soffice")
        if mac_path.is_file():
            return str(mac_path)

    return None


def _get_version(executable: Optional[str], args: list[str]) -> Optional[str]:
    if not executable:
        return None
    try:
        proc = subprocess.run(
            [executable, *args],
            capture_output=True,
            text=True,
            timeout=5,
            creationflags=subprocess.CREATE_NO_WINDOW if platform.system() == "Windows" else 0,
        )
        out = (proc.stdout or proc.stderr or "").strip()
        return out.splitlines()[0] if out else None
    except Exception:  # noqa: BLE001
        return None


def get_environment_status() -> dict:
    ffmpeg = find_ffmpeg()
    ffprobe = find_ffprobe()
    soffice = find_libreoffice()

    return {
        "status": "ok",
        "version": "0.1.0",
        "platform": platform.system(),
        "python_version": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        "output_dir": str(config.outputs_dir),
        "dependencies": {
            "ffmpeg": {
                "available": ffmpeg is not None,
                "path": ffmpeg,
                "version": _get_version(ffmpeg, ["-version"]),
            },
            "ffprobe": {
                "available": ffprobe is not None,
                "path": ffprobe,
            },
            "libreoffice": {
                "available": soffice is not None,
                "path": soffice,
                "version": _get_version(soffice, ["--version"]),
            },
        },
    }
