"""Core configuration and atomic persistent settings for OmniToolbox Engine."""

from __future__ import annotations

import ipaddress
import json
import os
import re
import secrets
import tempfile
import threading
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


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

DEFAULT_AUTO_CLEANUP_ENABLED = True
DEFAULT_UPLOAD_RETENTION_HOURS = 24
DEFAULT_TEMP_RETENTION_HOURS = 6
DEFAULT_OUTPUT_RETENTION_DAYS = 0  # 0 = never auto-delete finished outputs
DEFAULT_TASK_HISTORY_LIMIT = 200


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


def atomic_write_json(target: Path, payload: Any) -> None:
    """Atomically write UTF-8 JSON via same-directory temp file + replace."""
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=target.parent,
            prefix=f".{target.stem}-",
            suffix=".tmp",
            delete=False,
        ) as fh:
            tmp_path = Path(fh.name)
            json.dump(payload, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
            fh.flush()
            os.fsync(fh.fileno())
        tmp_path.replace(target)
        tmp_path = None
    finally:
        if tmp_path is not None:
            try:
                tmp_path.unlink(missing_ok=True)
            except OSError:
                pass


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


def _clamp_int(value: Any, default: int, lo: int, hi: int) -> int:
    try:
        num = int(value)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, num))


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
    auto_cleanup_enabled: bool = DEFAULT_AUTO_CLEANUP_ENABLED
    upload_retention_hours: int = DEFAULT_UPLOAD_RETENTION_HOURS
    temp_retention_hours: int = DEFAULT_TEMP_RETENTION_HOURS
    output_retention_days: int = DEFAULT_OUTPUT_RETENTION_DAYS
    task_history_limit: int = DEFAULT_TASK_HISTORY_LIMIT
    _settings_lock: threading.RLock = field(default_factory=threading.RLock, init=False, repr=False)

    @property
    def settings_file(self) -> Path:
        return self.workspace_dir / "settings.json"

    @property
    def task_history_file(self) -> Path:
        return self.workspace_dir / "tasks_history.json"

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

    def settings_snapshot(self) -> dict[str, Any]:
        with self._settings_lock:
            return {
                "version": 1,
                "custom_output_dir": self.custom_output_dir,
                "custom_libreoffice_path": self.custom_libreoffice_path,
                "custom_ffmpeg_path": self.custom_ffmpeg_path,
                "auto_cleanup_enabled": bool(self.auto_cleanup_enabled),
                "upload_retention_hours": int(self.upload_retention_hours),
                "temp_retention_hours": int(self.temp_retention_hours),
                "output_retention_days": int(self.output_retention_days),
                "task_history_limit": int(self.task_history_limit),
            }

    def save_persisted_settings(self) -> dict[str, Any]:
        with self._settings_lock:
            payload = self.settings_snapshot()
            atomic_write_json(self.settings_file, payload)
            return payload

    def load_persisted_settings(self) -> dict[str, Any]:
        """Load settings.json from workspace_dir; explicit env vars still override path defaults."""
        with self._settings_lock:
            path = self.settings_file
            data: dict[str, Any] = {}
            if path.is_file():
                try:
                    raw = json.loads(path.read_text(encoding="utf-8"))
                    if isinstance(raw, dict):
                        data = raw
                except Exception:  # noqa: BLE001
                    data = {}

            if isinstance(data.get("custom_output_dir"), str):
                self.custom_output_dir = data["custom_output_dir"].strip()
            if isinstance(data.get("custom_libreoffice_path"), str):
                self.custom_libreoffice_path = data["custom_libreoffice_path"].strip()
            if isinstance(data.get("custom_ffmpeg_path"), str):
                self.custom_ffmpeg_path = data["custom_ffmpeg_path"].strip()
            if isinstance(data.get("auto_cleanup_enabled"), bool):
                self.auto_cleanup_enabled = data["auto_cleanup_enabled"]
            self.upload_retention_hours = _clamp_int(
                data.get("upload_retention_hours"),
                DEFAULT_UPLOAD_RETENTION_HOURS,
                1,
                720,
            )
            self.temp_retention_hours = _clamp_int(
                data.get("temp_retention_hours"),
                DEFAULT_TEMP_RETENTION_HOURS,
                1,
                168,
            )
            self.output_retention_days = _clamp_int(
                data.get("output_retention_days"),
                DEFAULT_OUTPUT_RETENTION_DAYS,
                0,
                365,
            )
            self.task_history_limit = _clamp_int(
                data.get("task_history_limit"),
                DEFAULT_TASK_HISTORY_LIMIT,
                20,
                1000,
            )

            # Respect explicit process env overrides when set by launcher/CLI
            if os.environ.get("OMNI_OUTPUT_DIR", "").strip():
                self.custom_output_dir = os.environ["OMNI_OUTPUT_DIR"].strip()
            if os.environ.get("OMNI_LIBREOFFICE_PATH", "").strip():
                self.custom_libreoffice_path = os.environ["OMNI_LIBREOFFICE_PATH"].strip()
            if os.environ.get("OMNI_FFMPEG_PATH", "").strip():
                self.custom_ffmpeg_path = os.environ["OMNI_FFMPEG_PATH"].strip()

            return self.settings_snapshot()

    def update_settings(
        self,
        *,
        custom_output_dir: str | None = None,
        custom_libreoffice_path: str | None = None,
        custom_ffmpeg_path: str | None = None,
        auto_cleanup_enabled: bool | None = None,
        upload_retention_hours: int | None = None,
        temp_retention_hours: int | None = None,
        output_retention_days: int | None = None,
        task_history_limit: int | None = None,
        persist: bool = True,
    ) -> dict[str, Any]:
        with self._settings_lock:
            if custom_output_dir is not None:
                self.custom_output_dir = custom_output_dir.strip()
            if custom_libreoffice_path is not None:
                self.custom_libreoffice_path = custom_libreoffice_path.strip()
            if custom_ffmpeg_path is not None:
                self.custom_ffmpeg_path = custom_ffmpeg_path.strip()
            if auto_cleanup_enabled is not None:
                self.auto_cleanup_enabled = bool(auto_cleanup_enabled)
            if upload_retention_hours is not None:
                self.upload_retention_hours = _clamp_int(
                    upload_retention_hours, self.upload_retention_hours, 1, 720
                )
            if temp_retention_hours is not None:
                self.temp_retention_hours = _clamp_int(
                    temp_retention_hours, self.temp_retention_hours, 1, 168
                )
            if output_retention_days is not None:
                self.output_retention_days = _clamp_int(
                    output_retention_days, self.output_retention_days, 0, 365
                )
            if task_history_limit is not None:
                self.task_history_limit = _clamp_int(
                    task_history_limit, self.task_history_limit, 20, 1000
                )
            if persist:
                return self.save_persisted_settings()
            return self.settings_snapshot()


config = EngineConfig()
