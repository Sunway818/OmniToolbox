"""Core configuration for OmniToolbox Engine."""

from __future__ import annotations

import ipaddress
import os
import re
import secrets
import uuid
from dataclasses import dataclass, field
from pathlib import Path


def is_loopback_host(host: str) -> bool:
    if host.lower() == "localhost":
        return True
    try:
        address = ipaddress.ip_address(host)
        return address.is_loopback or bool(getattr(address, "ipv4_mapped", None) and address.ipv4_mapped.is_loopback)
    except ValueError:
        return False


_UNSAFE_FILENAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED_FILENAME_STEMS = {
    "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$",
    *(f"{prefix}{digit}" for prefix in ("COM", "LPT") for digit in "123456789¹²³"),
}


class InvalidFilenameError(ValueError):
    pass


MAX_FILENAME_BYTES = 220


def derived_filename(stem: str, suffix: str) -> str:
    budget = MAX_FILENAME_BYTES - len(suffix.encode("utf-8"))
    if budget <= 0:
        raise InvalidFilenameError("输出文件后缀过长")
    prefix = stem.encode("utf-8")[:budget].decode("utf-8", errors="ignore")
    return validate_filename(prefix + suffix)


def validate_filename(name: str) -> str:
    """Accept a portable basename, including ordinary Unicode and spaces."""
    if (
        not name
        or name in {".", ".."}
        or name.endswith((" ", "."))
        or _UNSAFE_FILENAME.search(name)
        or len(name.encode("utf-8")) > MAX_FILENAME_BYTES
        or name.split(".", 1)[0].rstrip(" ").upper() in _RESERVED_FILENAME_STEMS
    ):
        raise InvalidFilenameError("文件名过长或含有不支持的字符，请输入普通文件名（不要包含目录）")
    return name


def _default_workspace() -> Path:
    env_dir = os.environ.get("OMNI_WORKSPACE_DIR")
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return (Path(__file__).resolve().parent.parent.parent / "workspace").resolve()


def _initial_session_token() -> str:
    env_token = os.environ.get("OMNI_SESSION_TOKEN", "").strip()
    if env_token:
        return env_token
    return secrets.token_urlsafe(32)


@dataclass
class EngineConfig:
    workspace_dir: Path = field(default_factory=_default_workspace)
    max_workers: int = int(os.environ.get("OMNI_MAX_WORKERS", "3"))
    host: str = os.environ.get("OMNI_HOST", "127.0.0.1")
    port: int = int(os.environ.get("OMNI_PORT", "18765"))
    session_token: str = field(default_factory=_initial_session_token, repr=False)
    custom_libreoffice_path: str = os.environ.get("OMNI_LIBREOFFICE_PATH", "")
    custom_ffmpeg_path: str = os.environ.get("OMNI_FFMPEG_PATH", "")
    custom_output_dir: str = os.environ.get("OMNI_OUTPUT_DIR", "")

    @property
    def uploads_dir(self) -> Path:
        p = self.workspace_dir / "uploads"
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def outputs_dir(self) -> Path:
        if self.custom_output_dir:
            p = Path(self.custom_output_dir).expanduser().resolve()
            p.mkdir(parents=True, exist_ok=True)
            return p
        p = self.workspace_dir / "outputs"
        p.mkdir(parents=True, exist_ok=True)
        return p

    def output_file(self, name: str) -> Path:
        return self.outputs_dir.resolve() / f"{uuid.uuid4().hex[:12]}_{validate_filename(name)}"

    @property
    def temp_dir(self) -> Path:
        p = self.workspace_dir / "temp"
        p.mkdir(parents=True, exist_ok=True)
        return p


config = EngineConfig()
