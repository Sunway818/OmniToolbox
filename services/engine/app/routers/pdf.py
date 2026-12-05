"""PDF toolkit routes: merge, split/delete/rotate, compress."""

from __future__ import annotations

import uuid
from typing import List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core.config import config
from app.core.task_queue import TaskRecord, task_queue
from app.routers.files import clean_stem, resolve_file
from app.services import pdf_converter

router = APIRouter(prefix="/api/v1/pdf", tags=["pdf"])


class PdfMergeReq(BaseModel):
    file_ids: List[str]
    output_name: str = "merged_document.pdf"


@router.post("/merge")
def pdf_merge(req: PdfMergeReq):
    if len(req.file_ids) < 2:
        raise HTTPException(status_code=400, detail="请至少选择 2 个 PDF 文件进行合并")
    srcs = [resolve_file(fid) for fid in req.file_ids]
    in_size = sum(s.stat().st_size for s in srcs)
    out_name = req.output_name if req.output_name.lower().endswith(".pdf") else f"{req.output_name}.pdf"
    out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
    task = task_queue.create_task("pdf_merge", f"合并 {len(srcs)} 个 PDF", out_path, out_name, in_size)

    def _job(t: TaskRecord):
        pdf_converter.merge_pdfs(task_queue, t, srcs, out_path)

    task_queue.submit(task, _job)
    return {"tasks": [task.to_dict()]}


class PdfOrganizeReq(BaseModel):
    file_id: str
    mode: str = "every_page"  # every_page | ranges | delete | rotate
    ranges: str = ""
    rotate_angle: int = 90


@router.post("/organize")
def pdf_organize(req: PdfOrganizeReq):
    src = resolve_file(req.file_id)
    stem = clean_stem(src)
    base_out = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{stem}_{req.mode}"
    label_map = {
        "every_page": "逐页拆分",
        "ranges": "按范围提取",
        "delete": "删除指定页",
        "rotate": f"旋转页面 {req.rotate_angle}°",
    }
    task = task_queue.create_task(
        "pdf_organize",
        f"PDF {label_map.get(req.mode, req.mode)}: {stem}",
        input_size_bytes=src.stat().st_size,
    )

    def _job(t: TaskRecord):
        actual_path, suffix = pdf_converter.split_or_organize_pdf(
            task_queue, t, src, base_out, req.mode, req.ranges, req.rotate_angle
        )
        task_queue.update(
            t.task_id,
            output_path=str(actual_path),
            output_name=f"{stem}_{req.mode}{suffix}",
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
    created = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        stem = clean_stem(src)
        out_name = f"{stem}_compressed.pdf"
        out_path = config.outputs_dir / f"{uuid.uuid4().hex[:6]}_{out_name}"
        task = task_queue.create_task("pdf_compress", f"压缩 PDF: {stem}", out_path, out_name, src.stat().st_size)

        def _job(t: TaskRecord, s=src, o=out_path, lvl=req.level):
            pdf_converter.compress_pdf(task_queue, t, s, o, level=lvl)

        task_queue.submit(task, _job)
        created.append(task.to_dict())
    return {"tasks": created}
