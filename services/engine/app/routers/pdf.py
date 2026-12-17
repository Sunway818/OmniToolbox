"""PDF toolkit routes: merge, split/delete/rotate, compress, watermark, security."""

from __future__ import annotations

from typing import List, Literal, Optional

from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.core.config import config, derived_filename
from app.core.pdf_input import DocumentInputError
from app.core.task_queue import TaskRecord, task_queue
from app.routers.files import clean_stem, resolve_file
from app.services import pdf_converter

router = APIRouter(prefix="/api/v1/pdf", tags=["pdf"])


class PdfMergeReq(BaseModel):
    file_ids: List[str]
    output_name: str = "merged_document.pdf"
    normalize_a4: bool = False


@router.post("/merge")
def pdf_merge(req: PdfMergeReq):
    if len(req.file_ids) < 2:
        raise HTTPException(status_code=400, detail="请至少选择 2 个 PDF 文件进行合并")
    srcs = [resolve_file(fid) for fid in req.file_ids]
    in_size = sum(s.stat().st_size for s in srcs)
    out_name = req.output_name if req.output_name.lower().endswith(".pdf") else f"{req.output_name}.pdf"
    out_path = config.output_file(out_name)
    task = task_queue.prepare_task("pdf_merge", f"合并 {len(srcs)} 个 PDF", out_path, out_name, in_size)

    def _job(t: TaskRecord, o, norm=req.normalize_a4):
        pdf_converter.merge_pdfs(task_queue, t, srcs, o, normalize_a4=norm)

    task_queue.submit(task, _job)
    return {"tasks": [task.to_dict()]}


class PdfOrganizeReq(BaseModel):
    file_id: str
    mode: Literal["every_page", "ranges", "delete", "rotate"] = "every_page"
    ranges: str = ""
    rotate_angle: int = 90


@router.post("/organize")
def pdf_organize(req: PdfOrganizeReq):
    src = resolve_file(req.file_id)
    stem = clean_stem(src, req.file_id)
    suffix = ".zip" if req.mode == "every_page" else ".pdf"
    out_name = derived_filename(stem, f"_{req.mode}{suffix}")
    out_path = config.output_file(out_name)
    label_map = {
        "every_page": "逐页拆分",
        "ranges": "按范围提取",
        "delete": "删除指定页",
        "rotate": f"旋转页面 {req.rotate_angle}°",
    }
    task = task_queue.prepare_task(
        "pdf_organize",
        f"PDF {label_map.get(req.mode, req.mode)}: {stem}",
        out_path, out_name, src.stat().st_size,
    )

    def _job(t: TaskRecord, o):
        pdf_converter.split_or_organize_pdf(
            task_queue, t, src, o, req.mode, req.ranges, req.rotate_angle
        )

    task_queue.submit(task, _job)
    return {"tasks": [task.to_dict()]}


class PdfCompressReq(BaseModel):
    file_ids: List[str]
    level: str = "medium"  # low | medium | high


@router.post("/compress")
def pdf_compress(req: PdfCompressReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 个 PDF 文件")
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        out_name = derived_filename(stem, "_compressed.pdf")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("pdf_compress", f"压缩 PDF: {stem}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, o, s=src, lvl=req.level):
            pdf_converter.compress_pdf(task_queue, t, s, o, level=lvl)

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}


class PdfWatermarkReq(BaseModel):
    file_ids: List[str]
    mode: Literal["text", "image"] = "text"
    text: str = "机密文档 · 仅供内部使用"
    watermark_file_id: Optional[str] = None
    position: Literal["tile", "center", "top_left", "top_right", "bottom_left", "bottom_right"] = "tile"
    opacity: float = Field(default=0.22, ge=0.05, le=1.0)
    font_size: int = Field(default=28, ge=10, le=140)
    angle: float = Field(default=-35.0, ge=-180.0, le=180.0)
    color: str = "#1D1D1F"
    scale_ratio: float = Field(default=0.2, ge=0.04, le=0.8)
    pages_scope: Literal["all", "first"] = "all"


@router.post("/watermark")
def pdf_watermark(req: PdfWatermarkReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 个 PDF 文件")
    wm_path = None
    if req.mode == "image":
        if not req.watermark_file_id:
            raise HTTPException(status_code=422, detail="请先上传水印 Logo 图片")
        wm_path = resolve_file(req.watermark_file_id)
    elif not req.text.strip():
        raise HTTPException(status_code=422, detail="请输入水印文字")

    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        out_name = derived_filename(stem, "_watermarked.pdf")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("pdf_watermark", f"PDF 水印: {stem}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, o, s=src, wp=wm_path):
            pdf_converter.watermark_pdf(
                task_queue,
                t,
                s,
                o,
                mode=req.mode,
                text=req.text,
                watermark_image_path=wp,
                position=req.position,
                opacity=req.opacity,
                font_size=req.font_size,
                angle=req.angle,
                color=req.color,
                scale_ratio=req.scale_ratio,
                pages_scope=req.pages_scope,
            )

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}


class PdfWatermarkPreviewReq(BaseModel):
    file_id: str
    page: int = Field(default=1, ge=1)
    mode: Literal["text", "image"] = "text"
    text: str = "机密文档 · 仅供内部使用"
    watermark_file_id: Optional[str] = None
    position: Literal["tile", "center", "top_left", "top_right", "bottom_left", "bottom_right"] = "tile"
    opacity: float = Field(default=0.22, ge=0.05, le=1.0)
    font_size: int = Field(default=28, ge=10, le=140)
    angle: float = Field(default=-35.0, ge=-180.0, le=180.0)
    color: str = "#1D1D1F"
    scale_ratio: float = Field(default=0.2, ge=0.04, le=0.8)


@router.post("/watermark/preview")
async def pdf_watermark_preview(req: PdfWatermarkPreviewReq):
    src = resolve_file(req.file_id)
    wm_path = None
    if req.mode == "image":
        if not req.watermark_file_id:
            raise HTTPException(status_code=422, detail="请先上传水印 Logo 图片")
        wm_path = resolve_file(req.watermark_file_id)
    elif not req.text.strip():
        raise HTTPException(status_code=422, detail="请输入水印文字")

    try:
        png_bytes = await run_in_threadpool(
            pdf_converter.render_pdf_watermark_preview,
            src,
            page_num=req.page,
            mode=req.mode,
            text=req.text,
            watermark_image_path=wm_path,
            position=req.position,
            opacity=req.opacity,
            font_size=req.font_size,
            angle=req.angle,
            color=req.color,
            scale_ratio=req.scale_ratio,
        )
    except DocumentInputError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Cache-Control": "no-store"},
    )


class PdfEncryptReq(BaseModel):
    file_ids: List[str]
    user_password: str = ""
    owner_password: str = ""
    allow_print: bool = True
    allow_copy: bool = True


@router.post("/encrypt")
def pdf_encrypt(req: PdfEncryptReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 个 PDF 文件")
    has_user = bool(req.user_password and req.user_password.strip())
    has_owner = bool(req.owner_password and req.owner_password.strip())
    if not has_user and not has_owner:
        raise HTTPException(status_code=422, detail="请至少设置打开密码或权限密码")
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        out_name = derived_filename(stem, "_encrypted.pdf")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("pdf_encrypt", f"PDF 加密: {stem}", out_path, out_name, src.stat().st_size)
        task.meta["encrypted"] = has_user
        task.meta["needs_password"] = has_user
        task.meta["permissions_locked"] = (not has_user) and has_owner

        def _job(t: TaskRecord, o, s=src):
            pdf_converter.encrypt_pdf(
                task_queue,
                t,
                s,
                o,
                user_password=req.user_password,
                owner_password=req.owner_password,
                allow_print=req.allow_print,
                allow_copy=req.allow_copy,
            )

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}


class PdfDecryptReq(BaseModel):
    file_ids: List[str]
    password: str = ""


@router.post("/decrypt")
def pdf_decrypt(req: PdfDecryptReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 个 PDF 文件")
    jobs = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src, fid)
        out_name = derived_filename(stem, "_decrypted.pdf")
        out_path = config.output_file(out_name)
        task = task_queue.prepare_task("pdf_decrypt", f"PDF 解密: {stem}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, o, s=src):
            pdf_converter.decrypt_pdf(task_queue, t, s, o, password=req.password)

        jobs.append((task, _job))
    return {"tasks": task_queue.submit_batch(jobs)}
