"""Offline OCR routes: extract text from images and scanned PDFs into TXT, Word, or Searchable PDF."""

from __future__ import annotations

from typing import List, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.core.config import config, derived_filename
from app.core.task_queue import TaskRecord, task_queue
from app.routers.files import clean_stem, resolve_file
from app.services import ocr_service

router = APIRouter(prefix="/api/v1/ocr", tags=["ocr"])


class OcrExtractReq(BaseModel):
    file_ids: List[str]
    output_format: Literal["txt", "docx", "searchable_pdf"] = "txt"
    pdf_mode: Literal["auto", "force"] = "auto"
    dpi: int = Field(default=200, ge=100, le=300)
    merge_output: bool = False
    output_name: str = "ocr_result"
    page_range: str = ""


_FORMAT_EXT = {
    "txt": ".txt",
    "docx": ".docx",
    "searchable_pdf": ".pdf",
}

_FORMAT_SUFFIX = {
    "txt": "_ocr.txt",
    "docx": "_ocr.docx",
    "searchable_pdf": "_searchable.pdf",
}


@router.post("/extract")
def ocr_extract(req: OcrExtractReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少选择一个图片或 PDF 文件")

    # Resolve & validate all inputs up front before queuing any work (atomic batch invariant)
    resolved = []
    for fid in req.file_ids:
        src = resolve_file(fid)
        ext = src.suffix.lower()
        if ext not in ocr_service.OCR_SUPPORTED_EXTS:
            raise HTTPException(
                status_code=422,
                detail=f"文件「{clean_stem(src, fid)}{ext}」不支持 OCR 识别（支持图片与 PDF）",
            )
        resolved.append((fid, src, clean_stem(src, fid)))

    if req.merge_output and len(resolved) > 1:
        ext = _FORMAT_EXT[req.output_format]
        base_name = (req.output_name or "ocr_result").strip() or "ocr_result"
        if base_name.lower().endswith(ext):
            out_name = base_name
        else:
            out_name = f"{base_name}{ext}"
        out_path = config.output_file(out_name)
        in_size = sum(src.stat().st_size for _, src, _ in resolved)
        srcs = [src for _, src, _ in resolved]
        fids = [fid for fid, _, _ in resolved]
        names = [f"{stem}{src.suffix.lower()}" for _, src, stem in resolved]
        task = task_queue.prepare_task(
            "ocr_extract",
            f"OCR 合并识别 ({len(srcs)} 个文件)",
            out_path,
            out_name,
            in_size,
        )

        def _merged_job(t: TaskRecord, o):
            ocr_service.extract_ocr_files(
                task_queue,
                t,
                srcs,
                o,
                output_format=req.output_format,
                pdf_mode=req.pdf_mode,
                dpi=req.dpi,
                display_names=names,
                source_file_ids=fids,
                page_range=req.page_range,
            )

        task_queue.submit(task, _merged_job)
        return {"tasks": [task.to_dict()]}

    jobs = []
    suffix = _FORMAT_SUFFIX[req.output_format]
    for fid, src, stem in resolved:
        out_name = derived_filename(stem, suffix)
        out_path = config.output_file(out_name)
        display_name = f"{stem}{src.suffix.lower()}"
        task = task_queue.prepare_task(
            "ocr_extract",
            f"OCR 识字: {display_name}",
            out_path,
            out_name,
            src.stat().st_size,
        )

        def _job(t: TaskRecord, o, s=src, src_fid=fid, display=display_name):
            ocr_service.extract_ocr_files(
                task_queue,
                t,
                [s],
                o,
                output_format=req.output_format,
                pdf_mode=req.pdf_mode,
                dpi=req.dpi,
                display_names=[display],
                source_file_ids=[src_fid],
                page_range=req.page_range,
            )

        jobs.append((task, _job))

    return {"tasks": task_queue.submit_batch(jobs)}
