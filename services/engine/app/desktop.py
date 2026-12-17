"""Packaged Windows entry point. Only the owner of the stdin pipe can start it."""

from __future__ import annotations

import os
import socket
import sys
import threading
from pathlib import Path
from typing import BinaryIO


def _read_bootstrap(pipe: BinaryIO) -> tuple[str, bytes]:
    # Raw, private pipe. No credentials in environment, CLI, URLs or logs.
    key = pipe.read(32)
    length = int.from_bytes(pipe.read(4), "little")
    if len(key) != 32 or not 0 < length <= 1024:
        raise ValueError("Invalid desktop startup frame")
    info = pipe.read(length)
    if len(info) != length:
        raise ValueError("Incomplete socket descriptor")
    return key.hex(), info


def main() -> None:
    pipe = sys.stdin.buffer
    token, info = _read_bootstrap(pipe)
    listener = socket.fromshare(info)
    host, port = listener.getsockname()
    if host != "127.0.0.1" or not port:
        raise ValueError("Desktop engine requires an IPv4 loopback socket")

    # Only import the application after the parent has assigned the private job.
    media = Path(sys.executable).parent / "media"
    os.environ["PATH"] = str(media) + os.pathsep + os.environ.get("PATH", "")
    from app.core.config import config

    config.host, config.port, config.session_token = host, port, token
    if "OMNI_WORKSPACE_DIR" not in os.environ or not config.workspace_dir.is_absolute():
        raise ValueError("Missing desktop workspace")
    for directory in (config.uploads_dir, config.outputs_dir, config.temp_dir):
        if not directory.is_dir():
            raise OSError("Desktop workspace unavailable")

    import uvicorn
    from app.core.task_queue import task_queue
    from app.main import app

    server = uvicorn.Server(uvicorn.Config(
        app, host=host, port=port, workers=1, proxy_headers=False, access_log=False,
        ws="none", http="h11", log_config=None, timeout_graceful_shutdown=1,
    ))

    def watch_owner() -> None:
        os.read(pipe.fileno(), 1)  # EOF on shutdown. Job close also covers crashes.
        server.should_exit = True
        for task in task_queue.list_tasks():
            if task["status"] in ("queued", "running"):
                task_queue.cancel_task(task["task_id"])

    threading.Thread(target=watch_owner, name="desktop-owner", daemon=True).start()
    server.run(sockets=[listener])


if __name__ == "__main__":
    main()
