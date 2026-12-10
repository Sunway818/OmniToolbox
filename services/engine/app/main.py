"""OmniToolbox Engine — FastAPI entry point (dual-mode: local desktop sidecar or cloud server)."""

from __future__ import annotations

import os
import re
from contextlib import asynccontextmanager
from http.cookies import SimpleCookie
from urllib.parse import parse_qs, urlparse

from fastapi import FastAPI, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.core.auth import SESSION_COOKIE_NAME, SESSION_HEADER_NAME, auth_manager
from app.core.config import InvalidFilenameError, config, is_loopback_host
from app.core.env_check import get_environment_status, invalidate_env_cache
from app.core.pdf_input import DocumentInputError
from app.routers import audio, documents, files, image, ocr, pdf, tasks, video

_DESKTOP_ORIGINS = (
    "http://localhost:1420",
    f"http://127.0.0.1:{int(os.environ.get('OMNI_PREVIEW_PORT', '1420'))}",
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
)

_TICKET_ALLOWED_GET_PATH = re.compile(
    r"^/api/v1/(?:"
    r"files/[0-9a-f]{10}/(?:raw|download|thumbnail|preview-page/[0-9]+)"
    r"|tasks/[0-9a-f]{12}/(?:download|raw|events|preview-page/[0-9]+)"
    r")$"
)


class _UploadPayloadTooLarge(Exception):
    """Internal signal raised when streamed upload bytes exceed the configured limit."""


async def _send_json(scope, receive, send, status_code: int, payload: dict) -> None:
    response = JSONResponse(payload, status_code=status_code)
    await response(scope, receive, send)


def _header_value(scope: dict, target: bytes) -> str | None:
    for k, v in scope.get("headers") or ():
        if k.lower() == target:
            return v.decode("latin-1")
    return None


def _host_without_port(raw_host: str | None) -> str:
    if not raw_host:
        return ""
    try:
        parsed = urlparse(f"http://{raw_host.strip()}")
        return parsed.hostname or ""
    except ValueError:
        return ""


def _parse_cookie(raw_cookie: str | None, name: str) -> str | None:
    if not raw_cookie:
        return None
    jar = SimpleCookie()
    try:
        jar.load(raw_cookie)
    except Exception:  # noqa: BLE001
        return None
    morsel = jar.get(name)
    return morsel.value if morsel is not None else None


class UploadLimitMiddleware:
    """Pure ASGI streaming body limiter that stops oversized uploads before multipart buffers them."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)

        method = (scope.get("method") or "").upper()
        path = scope.get("path") or ""
        if method != "POST" or path != "/api/v1/files/upload":
            return await self.app(scope, receive, send)

        max_body = files.max_upload_request_bytes()
        raw_cl = _header_value(scope, b"content-length")
        if raw_cl is not None:
            stripped = raw_cl.strip()
            if stripped.isascii() and stripped.isdecimal() and int(stripped) > max_body:
                return await _send_json(
                    scope,
                    receive,
                    send,
                    413,
                    {"detail": "单文件不得超过 1 GB，一批上传不得超过 2 GB"},
                )

        received_bytes = 0
        response_started = False
        limit_exceeded = False

        async def tracked_send(message):
            nonlocal response_started
            if limit_exceeded:
                # Suppress FastAPI's 400 MultiPartException fallback; middleware sends 413 cleanly.
                return
            if message.get("type") == "http.response.start":
                response_started = True
            await send(message)

        async def limited_receive():
            nonlocal received_bytes, limit_exceeded
            message = await receive()
            if message.get("type") == "http.request":
                body = message.get("body") or b""
                received_bytes += len(body)
                if received_bytes > max_body:
                    limit_exceeded = True
                    raise _UploadPayloadTooLarge()
            return message

        try:
            await self.app(scope, limited_receive, tracked_send)
        except _UploadPayloadTooLarge:
            limit_exceeded = True

        if limit_exceeded and not response_started:
            await _send_json(
                scope,
                receive,
                send,
                413,
                {"detail": "单文件不得超过 1 GB，一批上传不得超过 2 GB"},
            )


class DesktopAccessMiddleware:
    """Enforce loopback-only binding, trusted Origin allowlist, and per-launch desktop session auth."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)

        host = _host_without_port(_header_value(scope, b"host"))
        origin = _header_value(scope, b"origin")
        client = scope.get("client")
        client_host = client[0] if client else ""

        if (
            not is_loopback_host(config.host)
            or not is_loopback_host(host)
            or not client_host
            or not is_loopback_host(client_host)
            or (origin is not None and origin not in _DESKTOP_ORIGINS)
        ):
            return await _send_json(scope, receive, send, 403, {"detail": "当前引擎仅供本机桌面应用使用"})

        method = (scope.get("method") or "").upper()
        if method == "OPTIONS":
            return await self.app(scope, receive, send)

        path = scope.get("path") or ""
        if path.startswith("/api/v1/"):
            header_token = _header_value(scope, SESSION_HEADER_NAME.lower().encode("ascii"))
            token_ok = auth_manager.verify_token(header_token)

            if method != "GET":
                # All mutating requests require explicit X-Omni-Session header (CSRF-proof).
                if not token_ok:
                    return await _send_json(
                        scope,
                        receive,
                        send,
                        401,
                        {"detail": "缺少有效的桌面会话凭据，请通过 OmniToolbox 桌面端访问"},
                    )
            else:
                authorized = token_ok
                if not authorized:
                    cookie_val = _parse_cookie(_header_value(scope, b"cookie"), SESSION_COOKIE_NAME)
                    authorized = auth_manager.verify_cookie(cookie_val)
                if not authorized and _TICKET_ALLOWED_GET_PATH.fullmatch(path):
                    qs = parse_qs((scope.get("query_string") or b"").decode("latin-1"))
                    ticket = (qs.get("ticket") or [None])[0]
                    authorized = auth_manager.verify_scoped_ticket(ticket, path)
                if not authorized:
                    return await _send_json(
                        scope,
                        receive,
                        send,
                        401,
                        {"detail": "缺少有效的桌面会话凭据，请通过 OmniToolbox 桌面端访问"},
                    )

        return await self.app(scope, receive, send)


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    try:
        yield
    finally:
        auth_manager.clear_all()


app = FastAPI(
    title="OmniToolbox Engine API",
    version="0.1.0",
    description="Dual-mode local/cloud document and audio processing engine",
    lifespan=_lifespan,
)

# Starlette executes middlewares in LIFO order:
# 1. CORSMiddleware (outermost — attaches CORS headers even on 401/403/413)
# 2. DesktopAccessMiddleware (loopback + Origin + desktop session auth BEFORE body read)
# 3. UploadLimitMiddleware (innermost — streaming byte cap BEFORE multipart parsing)
app.add_middleware(UploadLimitMiddleware)
app.add_middleware(DesktopAccessMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_DESKTOP_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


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
app.include_router(ocr.router)
app.include_router(tasks.router)


@app.get("/api/v1/auth/status")
def desktop_session_status():
    return JSONResponse({"authenticated": True}, headers={"Cache-Control": "no-store"})


@app.post("/api/v1/auth/session")
def create_desktop_session(request: Request):
    """Exchange a valid X-Omni-Session header for an HttpOnly session cookie for native media/SSE/downloads."""
    cookie_id = auth_manager.issue_cookie()
    via_vite_proxy = (request.headers.get("x-omni-proxy") or "").lower() == "vite"
    origin = request.headers.get("origin") or ""
    req_host = _host_without_port(request.headers.get("host"))
    origin_host = urlparse(origin).hostname if origin else ""
    is_same_site = via_vite_proxy or not origin or (origin_host == req_host)

    resp = JSONResponse({"authenticated": True})
    if is_same_site:
        resp.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=cookie_id,
            httponly=True,
            samesite="strict",
            secure=False,
            path="/api/v1",
        )
    else:
        resp.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=cookie_id,
            httponly=True,
            samesite="none",
            secure=True,
            path="/api/v1",
        )
    return resp


class ScopedTicketReq(BaseModel):
    path_prefix: str
    ttl_seconds: int = 300


@app.post("/api/v1/auth/ticket")
def issue_scoped_ticket(req: ScopedTicketReq):
    """Issue a short-lived, path-scoped media/download ticket (never exposes the session token)."""
    if not _TICKET_ALLOWED_GET_PATH.fullmatch(req.path_prefix):
        return JSONResponse({"detail": "请选择单个媒体或下载资源"}, status_code=422)
    try:
        ticket, ttl = auth_manager.issue_scoped_ticket(req.path_prefix, req.ttl_seconds)
    except ValueError as exc:
        return JSONResponse({"detail": str(exc)}, status_code=422)
    return {"ticket": ticket, "expires_in": ttl}


@app.get("/api/v1/health")
def health(refresh: bool = Query(default=False)):
    return get_environment_status(force_refresh=refresh)


class EngineSettingsReq(BaseModel):
    custom_output_dir: str = ""
    custom_libreoffice_path: str = ""
    custom_ffmpeg_path: str = ""


@app.post("/api/v1/settings")
def update_settings(req: EngineSettingsReq):
    if req.custom_output_dir is not None:
        config.custom_output_dir = req.custom_output_dir.strip()
    if req.custom_libreoffice_path is not None:
        config.custom_libreoffice_path = req.custom_libreoffice_path.strip()
    if req.custom_ffmpeg_path is not None:
        config.custom_ffmpeg_path = req.custom_ffmpeg_path.strip()
    invalidate_env_cache()
    return get_environment_status(force_refresh=True)


if __name__ == "__main__":
    import uvicorn

    if not is_loopback_host(config.host):
        raise SystemExit("当前引擎仅支持本机监听，请将 OMNI_HOST 设为 127.0.0.1、localhost 或 ::1。")
    uvicorn.run("app.main:app", host=config.host, port=config.port, reload=False, proxy_headers=False)
