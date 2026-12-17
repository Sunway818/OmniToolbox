"""Shared pytest fixtures ensuring tests never pollute the real engine workspace."""

from __future__ import annotations

import pytest

from app.core.config import (
    DEFAULT_AUTO_CLEANUP_ENABLED,
    DEFAULT_OUTPUT_RETENTION_DAYS,
    DEFAULT_TASK_HISTORY_LIMIT,
    DEFAULT_TEMP_RETENTION_HOURS,
    DEFAULT_UPLOAD_RETENTION_HOURS,
    config,
)


@pytest.fixture(autouse=True)
def _isolate_engine_workspace(tmp_path_factory: pytest.TempPathFactory, monkeypatch: pytest.MonkeyPatch):
    """Redirect config.workspace_dir to a separate per-test temporary folder by default."""
    ws = tmp_path_factory.mktemp("omni_workspace")
    monkeypatch.setattr(config, "workspace_dir", ws)
    monkeypatch.setattr(config, "custom_output_dir", "")
    monkeypatch.setattr(config, "custom_libreoffice_path", "")
    monkeypatch.setattr(config, "custom_ffmpeg_path", "")
    monkeypatch.setattr(config, "auto_cleanup_enabled", DEFAULT_AUTO_CLEANUP_ENABLED)
    monkeypatch.setattr(config, "upload_retention_hours", DEFAULT_UPLOAD_RETENTION_HOURS)
    monkeypatch.setattr(config, "temp_retention_hours", DEFAULT_TEMP_RETENTION_HOURS)
    monkeypatch.setattr(config, "output_retention_days", DEFAULT_OUTPUT_RETENTION_DAYS)
    monkeypatch.setattr(config, "task_history_limit", DEFAULT_TASK_HISTORY_LIMIT)
    yield ws
