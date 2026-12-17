"""Document Scan routes: live before/after preview & batch photo-enhance / digital-simulate processing."""

from __future__ import annotations

from typing import List, Literal

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.core.config import config, derived_filename
from app.core.task_queue import TaskRecord, task_queue
from app.routers.files import clean_stem, resolve_file
from app.services import scan_service
from app.services.scan_service import ScanParams

router = APIRouter(prefix="/api/v1/scan", tags=["scan"])


class ScanPreviewReq(BaseModel):
    file_id: str
    page: int = Field(default=1, ge=1)
    mode: Literal["enhance", "simulate"] = "enhance"
    color_mode: Literal["color", "gray", "bw"] = "color"
    strength: float = Field(default=0.65, ge=0.0, le=1.0)
    auto_deskew: bool = True
    sharpen: bool = True
    tilt_deg: float = Field(default=0.7, ge=0.0, le=2.5)
    paper_texture: bool = True
    ink_grain: bool = True
    seed: int = Field(default=42, ge=0, le=999999)


class ScanProcessReq(BaseModel):
    file_ids: List[str]
    mode: Literal["enhance", "simulate"] = "enhance"
    color_mode: Literal["color", "gray", "bw"] = "color"
    strength: float = Field(default=0.65, ge=0.0, le=1.0)
    auto_deskew: bool = True
    sharpen: bool = True
    tilt_deg: float = Field(default=0.7, ge=0.0, le=2.5)
    paper_texture: bool = True
    ink_grain: bool = True
    seed: int = Field(default=42, ge=0, le=999999)
    output_format: Literal["jpg", "png", "pdf"] = "jpg"
    merge_pdf: bool = True
    page_size: Literal["a4", "a4_auto", "original"] = "a4"
    dpi: int = Field(default=200, ge=120, le=300)
    output_name: str = "scanned_document"


def _build_params(req: ScanPreviewReq | ScanProcessReq) -> ScanParams:
    return ScanParams(
        mode=req.mode,
        color_mode=req.color_mode,
        strength=req.strength,
        auto_deskew=req.auto_deskew,
        sharpen=req.sharpen,
        tilt_deg=req.tilt_deg,
        paper_texture=req.paper_texture,
        ink_grain=req.ink_grain,
        seed=req.seed,
    )


@router.post("/preview")
def scan_preview(req: ScanPreviewReq):
    """Render a fast bounded JPEG preview for live before/after parameter tuning."""
    src = resolve_file(req.file_id)
    ext = src.suffix.lower()
    if ext not in scan_service.SCAN_SUPPORTED_EXTS:
        raise HTTPException(
            status_code=422,
            detail=f"文件「{clean_stem(src, req.file_id)}{ext}」不支持扫描件处理（支持图片与 PDF）",
        )
    params = _build_params(req)
    jpeg_bytes = scan_service.render_scan_preview(src, params, page=req.page, max_edge=1200)
    return Response(
        content=jpeg_bytes,
        media_type="image/jpeg",
        headers={"Cache-Control": "no-store"},
    )


@router.post("/process")
def scan_process(req: ScanProcessReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择一个图片或 PDF 文件")

    # Resolve & validate extensions up front before submitting any task (atomic batch invariant)
    resolved = []
    has_pdf = False
    has_image = False
    for fid in req.file_ids:
        src = resolve_file(fid)
        ext = src.suffix.lower()
        if ext not in scan_service.SCAN_SUPPORTED_EXTS:
            raise HTTPException(
                status_code=422,
                detail=f"文件「{clean_stem(src, fid)}{ext}」不支持扫描件处理（支持图片与 PDF）",
            )
        if ext == ".pdf":
            has_pdf = True
        else:
            has_image = True
        resolved.append((fid, src, clean_stem(src, fid)))

    if has_pdf and has_image:
        raise HTTPException(
            status_code=422,
            detail="请勿在同一批次中混传 PDF 与图片，请分别提交处理",
        )

    params = _build_params(req)
    mode_tag = "扫描增强" if req.mode == "enhance" else "仿真扫描"
    eff_format = "pdf" if has_pdf else req.output_format

    # Multi-image merge into a single A4 scanned PDF
    if not has_pdf and eff_format == "pdf" and req.merge_pdf and len(resolved) > 1:
        base = (req.output_name or "scanned_document").strip() or "scanned_document"
        out_name = base if base.lower().endswith(".pdf") else f"{base}.pdf"
        out_path = config.output_file(out_name)
        srcs = [src for _, src, _ in resolved]
        in_size = sum(src.stat().st_size for src in srcs)
        task = task_queue.prepare_task(
            "doc_scan",
            f"{mode_tag}合并 PDF ({len(srcs)} 张)",
            out_path,
            out_name,
            in_size,
        )

        def _merged_job(t: TaskRecord, o):
            scan_service.process_scan_files(
                task_queue,
                t,
                srcs,
                o,
                params=params,
                output_format="pdf",
                page_size=req.page_size,
                dpi=req.dpi,
            )

        task_queue.submit(task, _merged_job)
        return {"tasks": [task.to_dict()]}

    # Per-file tasks (individual PDFs or individual images)
    jobs = []
    suffix = f"_scan.{eff_format}"
    for _, src, stem in resolved:
        out_name = derived_filename(stem, suffix)
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task(
            "doc_scan",
            f"{mode_tag}: {stem}",
            out_path,
            out_name,
            src.stat().st_size,
        )

        def _job(t: TaskRecord, o, s=src, fmt=eff_format):
            scan_service.process_scan_files(
                task_queue,
                t,
                [s],
                o,
                params=params,
                output_format=fmt,
                page_size=req.page_size,
                dpi=req.dpi,
            )

        jobs.append((task, _job))

    return {"tasks": task_queue.submit_batch(jobs)}
