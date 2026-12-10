"""Document conversion routes: PPT<->PDF, Word<->PDF, Images<->PDF (supports batch)."""

from __future__ import annotations

from typing import List, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.core.config import config, derived_filename
from app.core.task_queue import TaskRecord, task_queue
from app.routers.files import clean_stem, resolve_file
from app.services import office_converter, pdf_converter

router = APIRouter(prefix="/api/v1/doc", tags=["documents"])


class BatchConvertReq(BaseModel):
    file_ids: List[str]
    target_format: str  # pdf | docx | pptx | png | jpg
    pptx_mode: str = "visual"  # visual | editable
    dpi: int = Field(default=200, ge=72, le=600)
    long_image: bool = False


@router.post("/batch-convert")
def batch_convert(req: BatchConvertReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择一个文件")

    target = req.target_format.lower().lstrip(".")
    jobs = []

    for fid in req.file_ids:
        src = resolve_file(fid)
        src_ext = src.suffix.lower().lstrip(".")
        stem = clean_stem(src, fid)
        in_size = src.stat().st_size

        if target == "pdf" and src_ext in {"ppt", "pptx", "doc", "docx", "xls", "xlsx"}:
            out_name = derived_filename(stem, ".pdf")
            out_path = config.output_file(out_name)
            task = task_queue.prepare_task("office_to_pdf", f"{src_ext.upper()} → PDF: {stem}", out_path, out_name, in_size)

            def _job(t: TaskRecord, o, s=src):
                office_converter.convert_office_to_pdf(task_queue, t, s, o)

        elif src_ext == "pdf" and target == "docx":
            out_name = derived_filename(stem, ".docx")
            out_path = config.output_file(out_name)
            task = task_queue.prepare_task("pdf_to_docx", f"PDF → Word: {stem}", out_path, out_name, in_size)

            def _job(t: TaskRecord, o, s=src):
                pdf_converter.convert_pdf_to_docx(task_queue, t, s, o)

        elif src_ext == "pdf" and target == "pptx":
            out_name = derived_filename(stem, ".pptx")
            out_path = config.output_file(out_name)
            task = task_queue.prepare_task("pdf_to_pptx", f"PDF → PPT: {stem}", out_path, out_name, in_size)

            def _job(t: TaskRecord, o, s=src, m=req.pptx_mode, d=req.dpi):
                pdf_converter.convert_pdf_to_pptx(task_queue, t, s, o, mode=m, dpi=d)

        elif src_ext == "pdf" and target in {"png", "jpg", "jpeg"}:
            ext = "jpg" if target in {"jpg", "jpeg"} else "png"
            out_name = derived_filename(stem, f"_long.{ext}") if req.long_image else derived_filename(stem, "_images.zip")
            out_path = config.output_file(out_name)
            task = task_queue.prepare_task("pdf_to_images", f"PDF → 图片: {stem}", out_path, out_name, in_size)

            def _job(t: TaskRecord, o, s=src, fmt=ext, d=req.dpi, li=req.long_image):
                pdf_converter.convert_pdf_to_images(task_queue, t, s, o, image_format=fmt, dpi=d, long_image=li)

        else:
            raise HTTPException(
                status_code=400,
                detail=f"暂不支持从 .{src_ext} 转换为 .{target}",
            )

        jobs.append((task, _job))

    return {"tasks": task_queue.submit_batch(jobs)}


class ImagesToPdfReq(BaseModel):
    file_ids: List[str]
    output_name: str = "images_combined.pdf"
    page_size: Literal["a4", "a4_auto", "fit_width", "original"] = "a4"


@router.post("/images-to-pdf")
def images_to_pdf(req: ImagesToPdfReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 张图片")
    srcs = [resolve_file(fid) for fid in req.file_ids]
    in_size = sum(s.stat().st_size for s in srcs)
    out_name = req.output_name if req.output_name.lower().endswith(".pdf") else f"{req.output_name}.pdf"
    out_path = config.output_file(out_name)
    task = task_queue.prepare_task("images_to_pdf", f"图片合成 PDF ({len(srcs)} 张)", out_path, out_name, in_size)

    def _job(t: TaskRecord, o, ps=req.page_size):
        pdf_converter.convert_images_to_pdf(task_queue, t, srcs, o, page_size=ps)

    task_queue.submit(task, _job)
    return {"tasks": [task.to_dict()]}
