"""Cross-platform silent subprocess helpers with Windows window-hiding and process-tree cleanup."""

from __future__ import annotations

import platform
import subprocess
from typing import Any, Dict, List, Tuple


def hidden_subprocess_kwargs() -> Dict[str, Any]:
    """Return Popen/run kwargs that guarantee zero visible console windows and non-interactive stdin."""
    kwargs: Dict[str, Any] = {"stdin": subprocess.DEVNULL}
    if platform.system() == "Windows":
        startupinfo = subprocess.STARTUPINFO()
        startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        startupinfo.wShowWindow = subprocess.SW_HIDE
        kwargs["startupinfo"] = startupinfo
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
    return kwargs


def kill_process_tree(proc: subprocess.Popen | None) -> None:
    """Force-terminate a subprocess and all its descendants (prevents orphan soffice.bin/ffmpeg)."""
    if proc is None:
        return
    if proc.poll() is not None:
        return

    if platform.system() == "Windows":
        try:
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
                **hidden_subprocess_kwargs(),
            )
        except Exception:  # noqa: BLE001
            pass

    if proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=2)
        except Exception:  # noqa: BLE001
            try:
                proc.kill()
                proc.wait(timeout=2)
            except Exception:  # noqa: BLE001
                pass


def run_silent(
    cmd: List[str],
    timeout: float = 15.0,
) -> Tuple[int, str, str]:
    """Execute an external command silently with strict timeout and guaranteed process-tree cleanup."""
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        **hidden_subprocess_kwargs(),
    )
    try:
        stdout, stderr = proc.communicate(timeout=timeout)
        return proc.returncode, stdout or "", stderr or ""
    except subprocess.TimeoutExpired:
        kill_process_tree(proc)
        raise
    except Exception:
        kill_process_tree(proc)
        raise
