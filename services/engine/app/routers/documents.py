"""Document conversion routes: PPT<->PDF, Word<->PDF, Images<->PDF (supports batch)."""

from __future__ import annotations

import uuid
from typing import List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core.config import config
from app.core.task_queue import TaskRecord, task_queue
from app.routers.files import clean_stem, resolve_file
from app.services import office_converter, pdf_converter

router = APIRouter(prefix="/api/v1/doc", tags=["documents"])


class BatchConvertReq(BaseModel):
    file_ids: List[str]
    target_format: str  # pdf | docx | pptx | png | jpg
    pptx_mode: str = "visual"  # visual | editable
    dpi: int = 200
    long_image: bool = False


@router.post("/batch-convert")
def batch_convert(req: BatchConvertReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择一个文件")

    target = req.target_format.lower().lstrip(".")
    created_tasks = []

    for fid in req.file_ids:
        src = resolve_file(fid)
        src_ext = src.suffix.lower().lstrip(".")
        stem = clean_stem(src)
        in_size = src.stat().st_size

        if target == "pdf" and src_ext in {"ppt", "pptx", "doc", "docx", "xls", "xlsx"}:
            out_name = f"{stem}.pdf"
            out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
            task = task_queue.create_task("office_to_pdf", f"{src_ext.upper()} → PDF: {stem}", out_path, out_name, in_size)

            def _job(t: TaskRecord, s=src, o=out_path):
                office_converter.convert_office_to_pdf(task_queue, t, s, o)

            task_queue.submit(task, _job)
            created_tasks.append(task.to_dict())

        elif src_ext == "pdf" and target == "docx":
            out_name = f"{stem}.docx"
            out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
            task = task_queue.create_task("pdf_to_docx", f"PDF → Word: {stem}", out_path, out_name, in_size)

            def _job(t: TaskRecord, s=src, o=out_path):
                pdf_converter.convert_pdf_to_docx(task_queue, t, s, o)

            task_queue.submit(task, _job)
            created_tasks.append(task.to_dict())

        elif src_ext == "pdf" and target == "pptx":
            out_name = f"{stem}.pptx"
            out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
            task = task_queue.create_task("pdf_to_pptx", f"PDF → PPT: {stem}", out_path, out_name, in_size)

            def _job(t: TaskRecord, s=src, o=out_path, m=req.pptx_mode, d=req.dpi):
                pdf_converter.convert_pdf_to_pptx(task_queue, t, s, o, mode=m, dpi=d)

            task_queue.submit(task, _job)
            created_tasks.append(task.to_dict())

        elif src_ext == "pdf" and target in {"png", "jpg", "jpeg"}:
            ext = "jpg" if target in {"jpg", "jpeg"} else "png"
            out_name = f"{stem}_long.{ext}" if req.long_image else f"{stem}_images.zip"
            out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
            task = task_queue.create_task("pdf_to_images", f"PDF → 图片: {stem}", out_path, out_name, in_size)

            def _job(t: TaskRecord, s=src, o=out_path, fmt=ext, d=req.dpi, li=req.long_image):
                pdf_converter.convert_pdf_to_images(task_queue, t, s, o, image_format=fmt, dpi=d, long_image=li)

            task_queue.submit(task, _job)
            created_tasks.append(task.to_dict())

        else:
            raise HTTPException(
                status_code=400,
                detail=f"暂不支持从 .{src_ext} 转换为 .{target}",
            )

    return {"tasks": created_tasks}


class ImagesToPdfReq(BaseModel):
    file_ids: List[str]
    output_name: str = "images_combined.pdf"


@router.post("/images-to-pdf")
def images_to_pdf(req: ImagesToPdfReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择 1 张图片")
    srcs = [resolve_file(fid) for fid in req.file_ids]
    in_size = sum(s.stat().st_size for s in srcs)
    out_name = req.output_name if req.output_name.lower().endswith(".pdf") else f"{req.output_name}.pdf"
    out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
    task = task_queue.create_task("images_to_pdf", f"图片合成 PDF ({len(srcs)} 张)", out_path, out_name, in_size)

    def _job(t: TaskRecord):
        pdf_converter.convert_images_to_pdf(task_queue, t, srcs, out_path)

    task_queue.submit(task, _job)
    return {"tasks": [task.to_dict()]}
