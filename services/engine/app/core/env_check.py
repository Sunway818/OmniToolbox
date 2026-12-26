"""Runtime dependency detector for FFmpeg, FFprobe, and LibreOffice with caching and zero popups."""

from __future__ import annotations

import configparser
import importlib.metadata
import importlib.util
import os
import platform
import shutil
import sys
import threading
import time
from pathlib import Path
from typing import Any, Dict, Optional

from app.core.config import config
from app.core.proc_utils import run_silent

_CACHE_LOCK = threading.RLock()
_CACHED_DEPS: Optional[Dict[str, Any]] = None
_CACHE_KEY: Optional[tuple[str, str]] = None
_CACHE_TIMESTAMP: float = 0.0
_CACHE_TTL_SECONDS: float = 300.0


def invalidate_env_cache() -> None:
    """Clear cached dependency probe results (called when settings change)."""
    global _CACHED_DEPS, _CACHE_KEY, _CACHE_TIMESTAMP
    with _CACHE_LOCK:
        _CACHED_DEPS = None
        _CACHE_KEY = None
        _CACHE_TIMESTAMP = 0.0


def find_ffmpeg() -> Optional[str]:
    if config.custom_ffmpeg_path and Path(config.custom_ffmpeg_path).is_file():
        return config.custom_ffmpeg_path
    return shutil.which("ffmpeg")


def find_ffprobe() -> Optional[str]:
    if config.custom_ffmpeg_path:
        sibling = Path(config.custom_ffmpeg_path).with_name(
            "ffprobe.exe" if platform.system() == "Windows" else "ffprobe"
        )
        if sibling.is_file():
            return str(sibling)
    return shutil.which("ffprobe")


def _prefer_soffice_console(path: Path) -> str:
    """On Windows, always prefer soffice.com over GUI soffice.exe to avoid console popups."""
    if platform.system() == "Windows" and path.name.lower() == "soffice.exe":
        com_sibling = path.with_name("soffice.com")
        if com_sibling.is_file():
            return str(com_sibling)
    return str(path)


def find_libreoffice() -> Optional[str]:
    if config.custom_libreoffice_path and Path(config.custom_libreoffice_path).is_file():
        return _prefer_soffice_console(Path(config.custom_libreoffice_path))

    for cmd in ("soffice", "libreoffice"):
        found = shutil.which(cmd)
        if found:
            return _prefer_soffice_console(Path(found))

    if platform.system() == "Windows":
        roots = [
            Path(r"C:\Program Files\LibreOffice\program"),
            Path(r"C:\Program Files (x86)\LibreOffice\program"),
            Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "LibreOffice" / "program",
        ]
        for program_dir in roots:
            for binary in ("soffice.com", "soffice.exe"):
                candidate = program_dir / binary
                if candidate.is_file():
                    return _prefer_soffice_console(candidate)
    elif platform.system() == "Darwin":
        mac_path = Path("/Applications/LibreOffice.app/Contents/MacOS/soffice")
        if mac_path.is_file():
            return str(mac_path)

    return None


def _read_libreoffice_version_from_ini(soffice_path: str) -> Optional[str]:
    """Read LibreOffice version directly from bootstrap.ini / version.ini with ZERO subprocess launch.

    Critical on Windows: invoking `soffice.exe --version` spawns a visible console window
    showing "Press Enter to continue...". Reading INI files is instant and 100% silent.
    """
    program_dir = Path(soffice_path).resolve().parent
    product_key: Optional[str] = None
    build_id: Optional[str] = None

    bootstrap_ini = program_dir / "bootstrap.ini"
    if bootstrap_ini.is_file():
        try:
            cp = configparser.ConfigParser(interpolation=None)
            cp.read_string(bootstrap_ini.read_text(encoding="utf-8", errors="ignore"))
            product_key = cp.get("Bootstrap", "ProductKey", fallback=None)
        except Exception:  # noqa: BLE001
            pass

    version_ini = program_dir / "version.ini"
    if version_ini.is_file():
        try:
            cp = configparser.ConfigParser(interpolation=None)
            cp.read_string(version_ini.read_text(encoding="utf-8", errors="ignore"))
            build_id = cp.get("Version", "buildid", fallback=None)
        except Exception:  # noqa: BLE001
            pass

    if product_key:
        return f"{product_key} ({build_id[:8]})" if build_id else product_key
    if build_id:
        return f"LibreOffice ({build_id[:8]})"
    return None


def _get_cli_version(executable: Optional[str], args: list[str]) -> Optional[str]:
    if not executable:
        return None
    try:
        rc, stdout, stderr = run_silent([executable, *args], timeout=5.0)
        if rc != 0:
            return None
        out = (stdout or stderr).strip()
        return out.splitlines()[0] if out else None
    except Exception:  # noqa: BLE001
        return None


def _get_libreoffice_version(soffice_path: Optional[str]) -> Optional[str]:
    if not soffice_path:
        return None
    ini_version = _read_libreoffice_version_from_ini(soffice_path)
    if ini_version:
        return ini_version
    # On Windows, never fall back to GUI soffice.exe --version (which triggers AllocConsole + Press Enter)
    if platform.system() == "Windows" and Path(soffice_path).name.lower() == "soffice.exe":
        return "LibreOffice (installed)"
    return _get_cli_version(soffice_path, ["--version"])


def find_ocr_engine() -> Dict[str, Any]:
    """Fast spec-only probe for offline RapidOCR ONNX (never imports or loads models)."""
    spec = importlib.util.find_spec("rapidocr_onnxruntime")
    if spec is None:
        return {"available": False, "engine": "RapidOCR (ONNX)", "version": None}
    try:
        ver = importlib.metadata.version("rapidocr-onnxruntime")
    except importlib.metadata.PackageNotFoundError:
        ver = "installed"
    return {
        "available": True,
        "engine": "RapidOCR (ONNX)",
        "version": f"RapidOCR {ver}",
    }


def _probe_dependencies() -> Dict[str, Any]:
    ffmpeg = find_ffmpeg()
    ffprobe = find_ffprobe()
    soffice = find_libreoffice()
    ocr = find_ocr_engine()

    return {
        "ffmpeg": {
            "available": ffmpeg is not None,
            "path": ffmpeg,
            "version": _get_cli_version(ffmpeg, ["-version"]),
        },
        "ffprobe": {
            "available": ffprobe is not None,
            "path": ffprobe,
        },
        "libreoffice": {
            "available": soffice is not None,
            "path": soffice,
            "version": _get_libreoffice_version(soffice),
        },
        "ocr": ocr,
    }


def get_environment_status(force_refresh: bool = False) -> dict:
    global _CACHED_DEPS, _CACHE_KEY, _CACHE_TIMESTAMP

    cache_key = (config.custom_ffmpeg_path, config.custom_libreoffice_path)
    now = time.monotonic()

    with _CACHE_LOCK:
        cache_valid = (
            not force_refresh
            and _CACHED_DEPS is not None
            and _CACHE_KEY == cache_key
            and (now - _CACHE_TIMESTAMP) < _CACHE_TTL_SECONDS
        )
        if not cache_valid:
            _CACHED_DEPS = _probe_dependencies()
            _CACHE_KEY = cache_key
            _CACHE_TIMESTAMP = now
        deps = _CACHED_DEPS

    if config.is_cloud_mode:
        safe_deps = {
            "ffmpeg": {
                "available": bool(deps["ffmpeg"]["available"]),
                "path": None,
                "version": deps["ffmpeg"].get("version"),
            },
            "ffprobe": {
                "available": bool(deps["ffprobe"]["available"]),
                "path": None,
            },
            "libreoffice": {
                "available": bool(deps["libreoffice"]["available"]),
                "path": None,
                "version": deps["libreoffice"].get("version"),
            },
            "ocr": deps["ocr"],
        }
        return {
            "status": "ok",
            "version": "0.1.0",
            "deploy_mode": "cloud",
            "platform": platform.system(),
            "python_version": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
            "output_dir": "",
            "cloud_limits": config.cloud_limits_snapshot(),
            "dependencies": safe_deps,
        }

    return {
        "status": "ok",
        "version": "0.1.0",
        "deploy_mode": "desktop",
        "platform": platform.system(),
        "python_version": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        "output_dir": str(config.outputs_dir),
        "settings": config.settings_snapshot(),
        "dependencies": deps,
    }
