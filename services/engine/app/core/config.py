"""Core configuration for OmniToolbox Engine."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _default_workspace() -> Path:
    env_dir = os.environ.get("OMNI_WORKSPACE_DIR")
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return (Path(__file__).resolve().parent.parent.parent / "workspace").resolve()


@dataclass
class EngineConfig:
    workspace_dir: Path = field(default_factory=_default_workspace)
    max_workers: int = int(os.environ.get("OMNI_MAX_WORKERS", "3"))
    host: str = os.environ.get("OMNI_HOST", "127.0.0.1")
    port: int = int(os.environ.get("OMNI_PORT", "18765"))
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

    @property
    def temp_dir(self) -> Path:
        p = self.workspace_dir / "temp"
        p.mkdir(parents=True, exist_ok=True)
        return p


config = EngineConfig()
