"""OmniToolbox Engine — FastAPI entry point (dual-mode: local desktop sidecar or cloud server)."""

from __future__ import annotations

import asyncio
import os
import re
from contextlib import asynccontextmanager
from http.cookies import SimpleCookie
from urllib.parse import parse_qs, urlparse

from fastapi import FastAPI, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.core.auth import (
    CLOUD_COOKIE_TTL_SECONDS,
    CLOUD_SESSION_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    SESSION_HEADER_NAME,
    auth_manager,
    cloud_auth,
    cloud_rate_limiter,
)
from app.core.config import InvalidFilenameError, config, is_loopback_host
from app.core.context import DEFAULT_DESKTOP_OWNER, current_owner_id, get_current_owner_id
from app.core.env_check import get_environment_status, invalidate_env_cache
from app.core.pdf_input import DocumentInputError
from app.core.storage_gc import run_auto_gc
from app.core.task_queue import TaskLimitExceededError, task_queue
from app.plugins.manager import plugin_manager
from app.routers import audio, documents, files, image, ocr, pdf, plugins, scan, storage, tasks, video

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


def _normalized_origin_host_port(raw_origin: str) -> tuple[str, int] | None:
    try:
        parsed = urlparse(raw_origin.strip())
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return None
    port = parsed.port
    if port is None:
        port = 443 if parsed.scheme == "https" else 80
    return parsed.hostname.lower(), port


def _is_cloud_origin_allowed(origin: str, raw_host: str | None, is_https: bool) -> bool:
    cleaned = origin.strip().rstrip("/")
    if cleaned in config.allowed_origins:
        return True
    if not raw_host:
        return False
    origin_hp = _normalized_origin_host_port(cleaned)
    if origin_hp is None:
        return False
    scheme = "https" if is_https else "http"
    host_hp = _normalized_origin_host_port(f"{scheme}://{raw_host.strip()}")
    if host_hp is None:
        return False
    # Exact host+port match, or exact hostname match when proxy terminates TLS/port cleanly
    return origin_hp == host_hp or (origin_hp[0] == host_hp[0] and origin_hp[1] in (80, 443))


def _is_secure_request(scope: dict) -> bool:
    if config.cookie_secure == "true":
        return True
    if config.cookie_secure == "false":
        return False
    if (scope.get("scheme") or "").lower() == "https":
        return True
    xfp = _header_value(scope, b"x-forwarded-proto")
    if xfp:
        first_proto = xfp.split(",", 1)[0].strip().lower()
        if first_proto == "https":
            return True
    return False


def _client_ip_for_rate_limit(scope: dict) -> str:
    if config.proxy_headers:
        xff = _header_value(scope, b"x-forwarded-for")
        if xff:
            first = xff.split(",", 1)[0].strip()
            if first:
                return first
        xri = _header_value(scope, b"x-real-ip")
        if xri and xri.strip():
            return xri.strip()
    client = scope.get("client")
    return client[0] if client and client[0] else "unknown"


def _upload_limit_detail() -> str:
    if config.is_cloud_mode:
        limits = config.cloud_limits_snapshot()
        return f"单文件不得超过 {limits['max_file_mb']} MB，一批上传不得超过 {limits['max_batch_mb']} MB"
    return "单文件不得超过 1 GB，一批上传不得超过 2 GB"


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
                    {"detail": _upload_limit_detail()},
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
                {"detail": _upload_limit_detail()},
            )


class AccessControlMiddleware:
    """Dual-mode access middleware: strict desktop loopback auth or cloud signed-cookie guest isolation."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)

        if config.is_cloud_mode:
            return await self._handle_cloud(scope, receive, send)
        return await self._handle_desktop(scope, receive, send)

    async def _handle_desktop(self, scope, receive, send):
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

        ctx_token = current_owner_id.set(DEFAULT_DESKTOP_OWNER)
        try:
            return await self.app(scope, receive, send)
        finally:
            current_owner_id.reset(ctx_token)

    async def _handle_cloud(self, scope, receive, send):
        path = scope.get("path") or ""
        method = (scope.get("method") or "").upper()

        if method == "OPTIONS" or path == "/healthz":
            return await self.app(scope, receive, send)

        raw_host = _header_value(scope, b"host")
        origin = _header_value(scope, b"origin")
        is_https = _is_secure_request(scope)

        if origin is not None and not _is_cloud_origin_allowed(origin, raw_host, is_https):
            return await _send_json(scope, receive, send, 403, {"detail": "不允许的跨站来源请求"})

        cookie_val = _parse_cookie(_header_value(scope, b"cookie"), CLOUD_SESSION_COOKIE_NAME)
        verified = cloud_auth.verify_token(cookie_val)
        token_to_set: str | None = None
        if verified is not None:
            owner_id, should_refresh = verified
            if should_refresh:
                owner_id, token_to_set = cloud_auth.issue_token(owner_id)
        else:
            owner_id, token_to_set = cloud_auth.issue_token()

        if path.startswith("/api/v1/") and method not in ("GET", "HEAD", "OPTIONS"):
            rl_key = f"{_client_ip_for_rate_limit(scope)}:{owner_id}"
            if not cloud_rate_limiter.allow(rl_key, config.cloud_rate_limit_rpm):
                return await _send_json(
                    scope,
                    receive,
                    send,
                    429,
                    {"detail": "请求过于频繁，请稍后再试"},
                )

        async def send_with_cookie(message):
            if token_to_set and message.get("type") == "http.response.start":
                headers = list(message.get("headers") or [])
                cookie_parts = [
                    f"{CLOUD_SESSION_COOKIE_NAME}={token_to_set}",
                    "Path=/api/v1",
                    "HttpOnly",
                    "SameSite=Lax",
                    f"Max-Age={CLOUD_COOKIE_TTL_SECONDS}",
                ]
                if is_https:
                    cookie_parts.append("Secure")
                headers.append((b"set-cookie", "; ".join(cookie_parts).encode("ascii")))
                message = {**message, "headers": headers}
            await send(message)

        ctx_token = current_owner_id.set(owner_id)
        try:
            return await self.app(scope, receive, send_with_cookie)
        finally:
            current_owner_id.reset(ctx_token)


DesktopAccessMiddleware = AccessControlMiddleware


_AUTO_GC_INTERVAL_SECONDS = 1800.0
_CLOUD_GC_INTERVAL_SECONDS = 300.0


async def _periodic_storage_gc_loop() -> None:
    """Run startup TTL cleanup and repeat periodically without blocking the event loop."""
    trigger = "startup"
    while True:
        try:
            protected = [
                *task_queue.active_protected_paths(),
                *files.active_registered_paths(),
            ]
            await asyncio.to_thread(
                run_auto_gc,
                protected_paths=protected,
                trigger=trigger,
                on_cleanup_done=lambda _cleaned: files.prune_missing_registry_entries(),
            )
            if config.is_cloud_mode:
                task_queue.prune_expired_cloud_tasks(config.cloud_retention_minutes * 60)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            pass
        trigger = "periodic"
        interval = _CLOUD_GC_INTERVAL_SECONDS if config.is_cloud_mode else _AUTO_GC_INTERVAL_SECONDS
        await asyncio.sleep(interval)


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    if not config.is_cloud_mode:
        config.load_persisted_settings()
    else:
        config.effective_cloud_secret()
    invalidate_env_cache()
    if not config.is_cloud_mode:
        task_queue.load_history()
    plugin_manager.discover_and_load_all()
    gc_task = asyncio.create_task(_periodic_storage_gc_loop())
    try:
        yield
    finally:
        gc_task.cancel()
        try:
            await gc_task
        except asyncio.CancelledError:
            pass
        plugin_manager.shutdown_all()
        auth_manager.clear_all()
        cloud_rate_limiter.clear()


app = FastAPI(
    title="OmniToolbox Engine API",
    version="0.1.0",
    description="Dual-mode local/cloud document and audio processing engine",
    lifespan=_lifespan,
)

# Starlette executes middlewares in LIFO order:
# 1. CORSMiddleware (outermost — attaches CORS headers even on 401/403/413)
# 2. AccessControlMiddleware (desktop loopback auth or cloud signed guest cookie BEFORE body read)
# 3. UploadLimitMiddleware (innermost — streaming byte cap BEFORE multipart parsing)
_CORS_ORIGINS = list(dict.fromkeys([*_DESKTOP_ORIGINS, *config.allowed_origins]))
app.add_middleware(UploadLimitMiddleware)
app.add_middleware(AccessControlMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(InvalidFilenameError)
@app.exception_handler(DocumentInputError)
async def invalid_input(_request: Request, exc: ValueError):
    return JSONResponse({"detail": str(exc)}, status_code=422)


@app.exception_handler(TaskLimitExceededError)
async def task_limit_exceeded(_request: Request, exc: TaskLimitExceededError):
    return JSONResponse({"detail": str(exc)}, status_code=429)


app.include_router(files.router)
app.include_router(documents.router)
app.include_router(pdf.router)
app.include_router(image.router)
app.include_router(audio.router)
app.include_router(video.router)
app.include_router(ocr.router)
app.include_router(scan.router)
app.include_router(tasks.router)
app.include_router(plugins.router)
app.include_router(storage.router)


@app.get("/healthz")
def healthz():
    return JSONResponse(
        {"status": "ok", "deploy_mode": "cloud" if config.is_cloud_mode else "desktop"},
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/v1/auth/status")
def desktop_session_status():
    if config.is_cloud_mode:
        owner = get_current_owner_id()
        return JSONResponse(
            {
                "authenticated": True,
                "deploy_mode": "cloud",
                "owner_kind": owner.split(":", 1)[0],
            },
            headers={"Cache-Control": "no-store"},
        )
    return JSONResponse(
        {"authenticated": True, "deploy_mode": "desktop"},
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/v1/auth/session")
def create_desktop_session(request: Request):
    """Exchange a valid X-Omni-Session header for an HttpOnly session cookie for native media/SSE/downloads."""
    if config.is_cloud_mode:
        return JSONResponse({"authenticated": True, "deploy_mode": "cloud"})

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
    if config.is_cloud_mode:
        return JSONResponse({"detail": "云端模式使用自动会话 Cookie，无需临时票据"}, status_code=403)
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
    custom_output_dir: str | None = None
    custom_libreoffice_path: str | None = None
    custom_ffmpeg_path: str | None = None
    auto_cleanup_enabled: bool | None = None
    upload_retention_hours: int | None = Field(default=None, ge=1, le=720)
    temp_retention_hours: int | None = Field(default=None, ge=1, le=168)
    output_retention_days: int | None = Field(default=None, ge=0, le=365)
    task_history_limit: int | None = Field(default=None, ge=20, le=1000)


@app.get("/api/v1/settings")
def get_settings():
    if config.is_cloud_mode:
        return JSONResponse({"detail": "云端部署模式禁止读取服务端运行配置"}, status_code=403)
    return config.settings_snapshot()


@app.post("/api/v1/settings")
def update_settings(req: EngineSettingsReq):
    if config.is_cloud_mode:
        return JSONResponse({"detail": "云端部署模式禁止修改服务端运行配置"}, status_code=403)
    config.update_settings(
        custom_output_dir=req.custom_output_dir,
        custom_libreoffice_path=req.custom_libreoffice_path,
        custom_ffmpeg_path=req.custom_ffmpeg_path,
        auto_cleanup_enabled=req.auto_cleanup_enabled,
        upload_retention_hours=req.upload_retention_hours,
        temp_retention_hours=req.temp_retention_hours,
        output_retention_days=req.output_retention_days,
        task_history_limit=req.task_history_limit,
        persist=True,
    )
    task_queue.enforce_history_limit()
    invalidate_env_cache()
    return get_environment_status(force_refresh=True)


if __name__ == "__main__":
    import uvicorn

    if not config.is_cloud_mode and not is_loopback_host(config.host):
        raise SystemExit("当前引擎仅支持本机监听，请将 OMNI_HOST 设为 127.0.0.1、localhost 或 ::1。")
    uvicorn_kwargs = {
        "host": config.host,
        "port": config.port,
        "reload": False,
        "proxy_headers": bool(config.proxy_headers),
    }
    if config.proxy_headers:
        uvicorn_kwargs["forwarded_allow_ips"] = "*"
    uvicorn.run("app.main:app", **uvicorn_kwargs)
