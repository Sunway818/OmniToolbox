"""OmniToolbox Engine — FastAPI entry point (dual-mode: local desktop sidecar or cloud server)."""

from __future__ import annotations

from fastapi import FastAPI, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.core.config import InvalidFilenameError, config, is_loopback_host
from app.core.env_check import get_environment_status, invalidate_env_cache
from app.core.pdf_input import DocumentInputError
from app.routers import audio, documents, files, image, pdf, tasks, video

app = FastAPI(
    title="OmniToolbox Engine API",
    version="0.1.0",
    description="Dual-mode local/cloud document and audio processing engine",
)

_DESKTOP_ORIGINS = (
    "http://localhost:1420",
    "http://127.0.0.1:1420",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_DESKTOP_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def desktop_access(request: Request, call_next):
    try:
        host = request.url.hostname or ""
    except ValueError:
        host = ""
    origin = request.headers.get("origin")
    if (
        not is_loopback_host(config.host)
        or not is_loopback_host(host)
        or request.client is None
        or not is_loopback_host(request.client.host)
        or (origin is not None and origin not in _DESKTOP_ORIGINS)
    ):
        return JSONResponse({"detail": "当前引擎仅供本机桌面应用使用"}, status_code=403)
    if request.url.path == "/api/v1/files/upload":
        length = request.headers.get("content-length", "0")
        if length.isascii() and length.isdecimal() and int(length) > files.MAX_UPLOAD_BYTES + 16 * 1024**2:
            return JSONResponse({"detail": "一批上传不得超过 2 GB"}, status_code=413)
    return await call_next(request)


@app.exception_handler(InvalidFilenameError)
@app.exception_handler(DocumentInputError)
async def invalid_input(_request: Request, exc: ValueError):
    return JSONResponse({"detail": str(exc)}, status_code=422)

app.include_router(files.router)
app.include_router(documents.router)
app.include_router(pdf.router)
app.include_router(image.router)
app.include_router(audio.router)
app.include_router(video.router)
app.include_router(tasks.router)


@app.get("/api/v1/health")
def health(refresh: bool = Query(default=False)):
    return get_environment_status(force_refresh=refresh)


class EngineSettingsReq(BaseModel):
    custom_output_dir: str = ""
    custom_libreoffice_path: str = ""
    custom_ffmpeg_path: str = ""


@app.post("/api/v1/settings")
def update_settings(req: EngineSettingsReq):
    config.custom_output_dir = req.custom_output_dir.strip()
    config.custom_libreoffice_path = req.custom_libreoffice_path.strip()
    config.custom_ffmpeg_path = req.custom_ffmpeg_path.strip()
    invalidate_env_cache()
    return get_environment_status(force_refresh=True)


if __name__ == "__main__":
    import uvicorn

    if not is_loopback_host(config.host):
        raise SystemExit("当前引擎仅支持本机监听，请将 OMNI_HOST 设为 127.0.0.1、localhost 或 ::1。")
    uvicorn.run("app.main:app", host=config.host, port=config.port, reload=False, proxy_headers=False)
