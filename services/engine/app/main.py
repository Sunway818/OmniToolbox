"""OmniToolbox Engine — FastAPI entry point (dual-mode: local desktop sidecar or cloud server)."""

from __future__ import annotations

from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.core.config import config
from app.core.env_check import get_environment_status, invalidate_env_cache
from app.routers import audio, documents, files, pdf, tasks

app = FastAPI(
    title="OmniToolbox Engine API",
    version="0.1.0",
    description="Dual-mode local/cloud document and audio processing engine",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(files.router)
app.include_router(documents.router)
app.include_router(pdf.router)
app.include_router(audio.router)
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

    uvicorn.run("app.main:app", host=config.host, port=config.port, reload=False)
