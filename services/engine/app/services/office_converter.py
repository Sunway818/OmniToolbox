"""High-fidelity Office (PPT/Word/Excel) -> PDF converter.

Dual-engine strategy:
1. On Windows: prefers native WPS / Microsoft Office COM automation (100% Chinese font fidelity,
   handles complex slides & corrupted embedded font blobs gracefully).
2. Cross-platform fallback (and Linux cloud Docker engine): LibreOffice --headless with ASCII
   temp staging, automatic corrupted-ZIP-entry repair, strict timeouts, and process-tree cleanup.
"""

from __future__ import annotations

import platform
import shutil
import subprocess
import tempfile
import uuid
import zipfile
from pathlib import Path
from typing import Optional

from app.core.env_check import find_libreoffice
from app.core.pdf_input import DocumentInputError
from app.core.proc_utils import hidden_subprocess_kwargs, kill_process_tree
from app.core.task_queue import TaskQueue, TaskRecord

_PS_CONVERT_SCRIPT = r"""
param(
    [string]$InputPath,
    [string]$OutputPath,
    [string]$Ext
)
$ErrorActionPreference = "Stop"

function Convert-Ppt($inFile, $outFile) {
    $progIds = @("KWPP.Application", "PowerPoint.Application")
    foreach ($pidName in $progIds) {
        $app = $null
        $pres = $null
        try {
            $app = New-Object -ComObject $pidName
            $pres = $app.Presentations.Open($inFile, $true, $false, $false)
            # 32 = ppSaveAsPDF
            $pres.SaveAs($outFile, 32)
            $pres.Close()
            $pres = $null
            if (Test-Path $outFile) { return $true }
        } catch {
            # try next provider
        } finally {
            if ($pres) { try { $pres.Close() } catch {} }
            if ($app) { try { $app.Quit() } catch {} }
        }
    }
    return $false
}

function Convert-Word($inFile, $outFile) {
    $progIds = @("KWPS.Application", "Word.Application")
    foreach ($pidName in $progIds) {
        $app = $null
        $doc = $null
        try {
            $app = New-Object -ComObject $pidName
            try { $app.Visible = $false } catch {}
            $doc = $app.Documents.Open($inFile, $false, $true)
            # 17 = wdFormatPDF
            $doc.SaveAs([ref]$outFile, [ref]17)
            $doc.Close($false)
            $doc = $null
            if (Test-Path $outFile) { return $true }
        } catch {
            # try next provider
        } finally {
            if ($doc) { try { $doc.Close($false) } catch {} }
            if ($app) { try { $app.Quit($false) } catch {} }
        }
    }
    return $false
}

function Convert-Excel($inFile, $outFile) {
    $progIds = @("KET.Application", "Excel.Application")
    foreach ($pidName in $progIds) {
        $app = $null
        $wb = $null
        try {
            $app = New-Object -ComObject $pidName
            try { $app.Visible = $false; $app.DisplayAlerts = $false } catch {}
            $wb = $app.Workbooks.Open($inFile, 0, $true)
            # 0 = xlTypePDF
            $wb.ExportAsFixedFormat(0, $outFile)
            $wb.Close($false)
            $wb = $null
            if (Test-Path $outFile) { return $true }
        } catch {
            # try next provider
        } finally {
            if ($wb) { try { $wb.Close($false) } catch {} }
            if ($app) { try { $app.Quit() } catch {} }
        }
    }
    return $false
}

$ok = $false
if ($Ext -in @(".ppt", ".pptx")) {
    $ok = Convert-Ppt $InputPath $OutputPath
} elseif ($Ext -in @(".doc", ".docx")) {
    $ok = Convert-Word $InputPath $OutputPath
} elseif ($Ext -in @(".xls", ".xlsx")) {
    $ok = Convert-Excel $InputPath $OutputPath
}

if ($ok) { exit 0 } else { exit 2 }
"""


def _convert_via_windows_com(
    input_path: Path,
    output_path: Path,
    queue: Optional[TaskQueue] = None,
    task: Optional[TaskRecord] = None,
) -> bool:
    """Try converting Office files silently via native Windows WPS/MS Office COM."""
    if platform.system() != "Windows":
        return False

    ext = input_path.suffix.lower()
    if ext not in {".ppt", ".pptx", ".doc", ".docx", ".xls", ".xlsx"}:
        return False
    if queue and task:
        queue.check_cancelled(task)

    with tempfile.TemporaryDirectory(prefix="omni_com_") as tmp_dir:
        tmp = Path(tmp_dir)
        script_path = tmp / "convert.ps1"
        script_path.write_text(_PS_CONVERT_SCRIPT, encoding="utf-8")

        staged_in = tmp / f"input{ext}"
        staged_out = tmp / "output.pdf"
        shutil.copy2(input_path, staged_in)

        cmd = [
            "powershell",
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-WindowStyle",
            "Hidden",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(script_path),
            "-InputPath",
            str(staged_in),
            "-OutputPath",
            str(staged_out),
            "-Ext",
            ext,
        ]
        if queue and task:
            queue.check_cancelled(task)
        with subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            **hidden_subprocess_kwargs(),
        ) as proc:
            if queue and task:
                queue.attach_process(task, proc)
            try:
                proc.communicate(timeout=240)
            except subprocess.TimeoutExpired:
                kill_process_tree(proc)
                return False
            except Exception:
                kill_process_tree(proc)
                raise
            finally:
                if queue and task:
                    queue.attach_process(task, None)

        if queue and task:
            queue.check_cancelled(task)

        if proc.returncode == 0 and staged_out.exists() and staged_out.stat().st_size > 0:
            output_path.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(str(staged_out), str(output_path))
            return True

    return False


def _repair_ooxml_zip(src: Path, dest: Path) -> bool:
    """Repack an OOXML file skipping corrupted CRC-32 entries (e.g. broken embedded fonts)."""
    if src.suffix.lower() not in {".pptx", ".docx", ".xlsx"}:
        return False
    skipped = 0
    try:
        with zipfile.ZipFile(src, "r") as zin, zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as zout:
            for info in zin.infolist():
                try:
                    data = zin.read(info.filename)
                    zout.writestr(info, data)
                except Exception:  # noqa: BLE001
                    skipped += 1
        return skipped > 0
    except Exception:  # noqa: BLE001
        return False


def _resolve_soffice_console(soffice: str) -> str:
    """On Windows, always prefer soffice.com over soffice.exe so zero console windows pop up."""
    if platform.system() == "Windows" and soffice.lower().endswith("soffice.exe"):
        com_sibling = Path(soffice).with_name("soffice.com")
        if com_sibling.is_file():
            return str(com_sibling)
    return soffice


def _convert_via_libreoffice(
    input_path: Path,
    output_path: Path,
    queue: Optional[TaskQueue] = None,
    task: Optional[TaskRecord] = None,
) -> Path:
    soffice_raw = find_libreoffice()
    if not soffice_raw:
        raise RuntimeError(
            "未检测到 LibreOffice 或本地 Office/WPS，无法执行 Office 转 PDF。请安装 LibreOffice 或在设置中指定路径。"
        )
    soffice = _resolve_soffice_console(soffice_raw)
    if queue and task:
        queue.check_cancelled(task)

    with tempfile.TemporaryDirectory(prefix="omni_lo_") as tmp_dir:
        tmp_path = Path(tmp_dir)
        ext = input_path.suffix.lower()
        staged_in = tmp_path / f"doc_input{ext}"
        shutil.copy2(input_path, staged_in)

        out_dir = tmp_path / "out"
        out_dir.mkdir(parents=True, exist_ok=True)

        def _run_once(src_file: Path) -> Optional[Path]:
            if queue and task:
                queue.check_cancelled(task)
            profile_dir = tmp_path / f"profile_{uuid.uuid4().hex[:8]}"
            profile_uri = profile_dir.resolve().as_uri()
            cmd = [
                soffice,
                f"-env:UserInstallation={profile_uri}",
                "--headless",
                "--nologo",
                "--nodefault",
                "--norestore",
                "--nofirststartwizard",
                "--convert-to",
                "pdf",
                "--outdir",
                str(out_dir),
                str(src_file),
            ]
            with subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
                **hidden_subprocess_kwargs(),
            ) as proc:
                if queue and task:
                    queue.attach_process(task, proc)
                try:
                    proc.communicate(timeout=180)
                except subprocess.TimeoutExpired as exc:
                    kill_process_tree(proc)
                    raise RuntimeError("LibreOffice 转换超时，请重试或换用较小的文件") from exc
                except Exception:
                    kill_process_tree(proc)
                    raise
                finally:
                    if queue and task:
                        queue.attach_process(task, None)

            if queue and task:
                queue.check_cancelled(task)

            result = out_dir / f"{src_file.stem}.pdf"
            if proc.returncode == 0 and result.is_file() and result.stat().st_size > 0:
                return result
            return None

        generated = _run_once(staged_in)
        if not generated:
            repaired = tmp_path / f"doc_repaired{ext}"
            if _repair_ooxml_zip(staged_in, repaired):
                generated = _run_once(repaired)

        if not generated:
            raise DocumentInputError("无法转换 Office 文档，文件可能已加密或损坏，请检查原文件后重试")

        output_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(generated), str(output_path))
        return output_path


def convert_office_to_pdf_sync(input_path: Path, output_path: Path) -> Path:
    """Synchronous dual-engine helper (used for on-demand document preview caching)."""
    if _convert_via_windows_com(input_path, output_path):
        return output_path
    return _convert_via_libreoffice(input_path, output_path)


def convert_office_to_pdf(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
) -> Path:
    """Convert PPT/PPTX/DOC/DOCX/XLS/XLSX to PDF using dual-engine strategy."""
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=20.0, message=f"正在高保真渲染 {input_path.name}...")

    if platform.system() == "Windows":
        if _convert_via_windows_com(input_path, output_path, queue, task):
            queue.update(task.task_id, progress=92.0, message="原生引擎渲染完成，正在保存...")
            return output_path
        queue.update(task.task_id, progress=45.0, message="正在使用 LibreOffice 渲染引擎...")

    result = _convert_via_libreoffice(input_path, output_path, queue, task)
    queue.update(task.task_id, progress=92.0, message="正在保存输出文件...")
    return result
