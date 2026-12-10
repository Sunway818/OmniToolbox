"""High-fidelity, macro-safe Office (PPT/Word/Excel) -> PDF converter.

Dual-engine strategy with strict security & per-instance isolation:
1. On Windows: uses native COM automation ONLY when the provider guarantees disabling macros
   (`AutomationSecurity = 3` verified read-back) and external links, AND creates an isolated
   instance whose exact PID is tracked (never hijacking or terminating user's existing sessions).
2. Controlled fallback (and default on non-Windows / when COM cannot guarantee security):
   LibreOffice --headless inside an isolated per-task UserInstallation profile pre-configured
   to disable all macros and external link updates (`registrymodifications.xcu`).
"""

from __future__ import annotations

import logging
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
from app.core.task_queue import TaskCancelledError, TaskQueue, TaskRecord

logger = logging.getLogger(__name__)

# LibreOffice per-task profile hardening:
# - MacroSecurityLevel = 3 (Very High) + DisableMacrosExecution = true
# - BlockUntrustedRefererLinks = true
# - Calc Link update = 2 (Never), Writer Link update = 0 (Never)
_SAFE_LO_REGISTRY_XCU = """<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop>
  </item>
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
  </item>
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
  </item>
  <item oor:path="/org.openoffice.Office.Calc/Content/Update">
    <prop oor:name="Link" oor:op="fuse"><value>2</value></prop>
  </item>
  <item oor:path="/org.openoffice.Office.Writer/Content/Update">
    <prop oor:name="Link" oor:op="fuse"><value>0</value></prop>
  </item>
</oor:items>
"""

_PS_CONVERT_SCRIPT = r"""
param(
    [string]$InputPath,
    [string]$OutputPath,
    [string]$Ext
)
$ErrorActionPreference = "Stop"

$script:FallbackReasons = New-Object System.Collections.Generic.List[string]

function Add-Reason([string]$msg) {
    if ($msg) { $script:FallbackReasons.Add($msg) }
}

# The kernel closes the private job when the helper exits (including timeout or
# cancellation). Children inherit membership at creation, before they run.
Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class OfficeJob {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr sa, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int cls, IntPtr info, uint size);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [StructLayout(LayoutKind.Sequential)] struct Limits {
        public long processTime, jobTime;
        public uint flags;
        public UIntPtr minWs, maxWs;
        public uint active;
        public UIntPtr affinity;
        public uint priority, scheduling;
    }
    [StructLayout(LayoutKind.Sequential)] struct Extended {
        public Limits limits;
        public ulong reads, writes, other, bytesRead, bytesWritten, bytesOther;
        public UIntPtr processMemory, jobMemory, peakProcess, peakJob;
    }
    // The sole handle deliberately lives until the helper process exits.
    static IntPtr job;
    public static bool Initialize() {
        job = CreateJobObject(IntPtr.Zero, null);
        var limits = new Extended();
        limits.limits.flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        int size = Marshal.SizeOf(typeof(Extended));
        IntPtr p = Marshal.AllocHGlobal(size);
        try {
            Marshal.StructureToPtr(limits, p, false);
            return job != IntPtr.Zero && SetInformationJobObject(job, 9, p, (uint)size)
                && AssignProcessToJobObject(job, Process.GetCurrentProcess().Handle);
        } finally { Marshal.FreeHGlobal(p); }
    }
    public static bool OwnsWindow(IntPtr hwnd, Process child) {
        uint pid;
        return hwnd != IntPtr.Zero && GetWindowThreadProcessId(hwnd, out pid) != 0
            && pid == child.Id && !child.HasExited;
    }
}
"@
if (-not [OfficeJob]::Initialize()) {
    [Console]::Error.WriteLine("COM_FALLBACK=ISOLATION_UNAVAILABLE")
    exit 2
}

function Start-PrivateServer($type) {
    $key = [Microsoft.Win32.Registry]::ClassesRoot.OpenSubKey(
        "CLSID\{" + $type.GUID.ToString() + "}\LocalServer32")
    if (-not $key) { return $null }
    try { $command = [Environment]::ExpandEnvironmentVariables([string]$key.GetValue("")) }
    finally { $key.Dispose() }
    if ($command -notmatch '^\s*"?([^"]+?\.exe)"?\s*(.*)$') { return $null }
    $exe = $Matches[1]
    $arguments = $Matches[2]
    if (-not [IO.Path]::IsPathRooted($exe) -or -not [IO.File]::Exists($exe)) { return $null }
    if ($arguments -notmatch '(?i)[/-](automation|embedding)') { return $null }
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = $exe
    $start.Arguments = $arguments
    $start.UseShellExecute = $false
    $start.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    return [Diagnostics.Process]::Start($start)
}

function Assert-MacroSecurity($app, [string]$progId) {
    try {
        # 3 = msoAutomationSecurityForceDisable
        $app.AutomationSecurity = 3
        $actual = [int]$app.AutomationSecurity
        if ($actual -ne 3) {
            Add-Reason "SECURITY_UNVERIFIED:${progId}(AutomationSecurity=$actual)"
            return $false
        }
        return $true
    } catch {
        Add-Reason "SECURITY_UNVERIFIED:${progId}(unsupported)"
        return $false
    }
}

# Single-instance presentation/WPS servers can route a user's documents into
# the same process. Use the isolated LibreOffice profile for those providers.
function Convert-PrivateOffice($inFile, $outFile, $ext) {
    if ($ext -in @(".ppt", ".pptx")) {
        Add-Reason "ISOLATION_UNAVAILABLE:presentation"
        return $false
    }
    $word = $ext -in @(".doc", ".docx")
    $progId = if ($word) { "Word.Application" } else { "Excel.Application" }
    $type = [Type]::GetTypeFromProgID($progId)
    if (-not $type) { Add-Reason "NOT_REGISTERED:${progId}"; return $false }
    $child = $null
    $app = $null
    $document = $null
    $owned = $false
    try {
        $child = Start-PrivateServer $type
        if (-not $child) { Add-Reason "ISOLATION_UNAVAILABLE:${progId}"; return $false }
        $null = $child.Handle
        $null = $child.WaitForInputIdle(5000)
        $app = [Activator]::CreateInstance($type)
        $owned = [OfficeJob]::OwnsWindow([IntPtr]([long]$app.Hwnd), $child)
        if (-not $owned) { Add-Reason "EXISTING_SESSION:${progId}"; return $false }
        if (-not (Assert-MacroSecurity $app $progId)) { return $false }
        $app.Visible = $false
        $app.DisplayAlerts = 0
        if ($word) {
            $app.Options.UpdateLinksAtOpen = $false
            $app.Options.UpdateFieldsAtPrint = $false
            $document = $app.Documents.Open($inFile, $false, $true, $false)
            $document.ExportAsFixedFormat($outFile, 17)
        } else {
            $app.EnableEvents = $false
            $app.AskToUpdateLinks = $false
            $document = $app.Workbooks.Open($inFile, 0, $true)
            $document.ExportAsFixedFormat(0, $outFile)
        }
        return (Test-Path -LiteralPath $outFile)
    } catch {
        Add-Reason "PROVIDER_ERROR:${progId}"
        return $false
    } finally {
        if ($document) { try { $document.Close($false) } catch {} }
        if ($owned -and $app) { try { $app.Quit() } catch {} }
        if ($app) { [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($app) }
        if ($child) { $child.Dispose() }
    }
}

$ok = Convert-PrivateOffice $InputPath $OutputPath $Ext
if ($ok) {
    exit 0
} else {
    if ($script:FallbackReasons.Count -gt 0) {
        [Console]::Error.WriteLine("COM_FALLBACK=" + ($script:FallbackReasons -join ";"))
    }
    exit 2
}
"""


def _write_safe_libreoffice_profile(profile_dir: Path) -> Path:
    """Create an isolated LibreOffice user profile with macros and external links disabled."""
    user_dir = profile_dir / "user"
    user_dir.mkdir(parents=True, exist_ok=True)
    xcu = user_dir / "registrymodifications.xcu"
    xcu.write_text(_SAFE_LO_REGISTRY_XCU, encoding="utf-8")
    return xcu


def _parse_com_fallback_reason(stderr: str) -> str:
    for line in (stderr or "").splitlines():
        if line.startswith("COM_FALLBACK="):
            return line.partition("=")[2].strip()
    return ""


def _convert_via_windows_com(
    input_path: Path,
    output_path: Path,
    queue: Optional[TaskQueue] = None,
    task: Optional[TaskRecord] = None,
) -> tuple[bool, str]:
    """Try converting Office files via macro-hardened, isolated Windows COM automation."""
    if platform.system() != "Windows":
        return False, "NON_WINDOWS"

    ext = input_path.suffix.lower()
    if ext not in {".ppt", ".pptx", ".doc", ".docx", ".xls", ".xlsx"}:
        return False, "UNSUPPORTED_EXT"
    if ext in {".ppt", ".pptx"}:
        return False, "ISOLATION_UNAVAILABLE:presentation"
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

        stderr_text = ""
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
                _, stderr_text = proc.communicate(timeout=240)
            except subprocess.TimeoutExpired:
                kill_process_tree(proc)
                return False, "COM_TIMEOUT"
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
            return True, ""

        reason = _parse_com_fallback_reason(stderr_text) or f"COM_EXIT_{proc.returncode}"
        logger.info("Office COM fallback to LibreOffice for %s: %s", input_path.name, reason)
        return False, reason


_MAX_REPAIR_DIRECTORY_BYTES = 4 * 1024 * 1024
_MAX_REPAIR_ENTRIES = 10_000
_MAX_REPAIR_ENTRY_BYTES = 128 * 1024 * 1024
_MAX_REPAIR_TOTAL_BYTES = 512 * 1024 * 1024


def _repair_ooxml_zip(
    src: Path, dest: Path, queue: Optional[TaskQueue] = None, task: Optional[TaskRecord] = None,
) -> bool:
    """Repack readable entries within bounded memory and disk budgets."""
    if src.suffix.lower() not in {".pptx", ".docx", ".xlsx"}:
        return False
    kept = 0
    skipped = 0
    total = 0
    complete = False
    try:
        # ZipFile eagerly reads the central directory. Check its ZIP/ZIP64 footer first.
        with src.open("rb") as source_file:
            footer = zipfile._EndRecData(source_file)
        if footer is None:
            return False
        if (footer[zipfile._ECD_SIZE] > _MAX_REPAIR_DIRECTORY_BYTES
                or footer[zipfile._ECD_ENTRIES_TOTAL] > _MAX_REPAIR_ENTRIES):
            raise DocumentInputError("Office 文档目录超过修复限制")
        with zipfile.ZipFile(src) as archive, zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as output:
            entries = archive.infolist()
            if len(entries) > _MAX_REPAIR_ENTRIES or sum(e.file_size for e in entries) > _MAX_REPAIR_TOTAL_BYTES:
                raise DocumentInputError("Office 文档超过修复容量限制")
            for entry in entries:
                if entry.file_size > _MAX_REPAIR_ENTRY_BYTES:
                    raise DocumentInputError("Office 文档条目过大")
                size = 0
                # Verify the CRC before adding this member to the repaired ZIP.
                with tempfile.TemporaryFile(dir=dest.parent) as staged:
                    try:
                        with archive.open(entry) as source:
                            while True:
                                if queue and task:
                                    queue.check_cancelled(task)
                                chunk = source.read(256 * 1024)
                                if not chunk:
                                    break
                                size += len(chunk)
                                total += len(chunk)
                                if size > _MAX_REPAIR_ENTRY_BYTES or total > _MAX_REPAIR_TOTAL_BYTES:
                                    raise DocumentInputError("Office 文档超过修复容量限制")
                                staged.write(chunk)
                    except zipfile.BadZipFile:
                        skipped += 1
                        continue
                    staged.seek(0)
                    with output.open(entry.filename, "w") as member:
                        while chunk := staged.read(256 * 1024):
                            if queue and task:
                                queue.check_cancelled(task)
                            member.write(chunk)
                    kept += 1
        complete = skipped > 0 and kept > 0
        return complete
    except (zipfile.BadZipFile, NotImplementedError):
        return False
    finally:
        if not complete:
            dest.unlink(missing_ok=True)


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
    com_fallback_reason: str = "",
) -> Path:
    soffice_raw = find_libreoffice()
    if not soffice_raw:
        if com_fallback_reason:
            raise RuntimeError(
                f"本地 Office/WPS 无法保证禁用宏与外部链接或会话隔离（{com_fallback_reason}），"
                "且未检测到 LibreOffice 安全回退引擎。请安装 LibreOffice 或在设置中指定路径。"
            )
        raise RuntimeError(
            "未检测到 LibreOffice，无法在安全隔离环境下执行 Office 转 PDF。请安装 LibreOffice 或在设置中指定路径。"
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
            _write_safe_libreoffice_profile(profile_dir)
            profile_uri = profile_dir.resolve().as_uri()
            cmd = [
                soffice,
                f"-env:UserInstallation={profile_uri}",
                "--headless",
                "--invisible",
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
            if _repair_ooxml_zip(staged_in, repaired, queue, task):
                generated = _run_once(repaired)

        if not generated:
            raise DocumentInputError("无法转换 Office 文档，文件可能已加密或损坏，请检查原文件后重试")

        output_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(generated), str(output_path))
        return output_path


def _human_fallback_note(reason: str) -> str:
    if "SECURITY_UNVERIFIED" in reason:
        return "原生 Office/WPS 无法确认禁用宏安全策略，已自动切换至隔离 LibreOffice 引擎..."
    if "EXISTING_SESSION" in reason:
        return "检测到用户正在使用本地 Office，已自动切换至隔离 LibreOffice 引擎以免影响现有文档..."
    if reason == "COM_TIMEOUT":
        return "原生 Office 引擎超时已安全回收，正在切换至隔离 LibreOffice 引擎..."
    return "正在使用安全隔离 LibreOffice 引擎渲染..."


def convert_office_to_pdf_sync(input_path: Path, output_path: Path) -> Path:
    """Synchronous macro-safe dual-engine helper (used for on-demand document preview caching)."""
    com_ok, reason = _convert_via_windows_com(input_path, output_path)
    if com_ok:
        return output_path
    return _convert_via_libreoffice(input_path, output_path, com_fallback_reason=reason)


def convert_office_to_pdf(
    queue: TaskQueue,
    task: TaskRecord,
    input_path: Path,
    output_path: Path,
) -> Path:
    """Convert PPT/PPTX/DOC/DOCX/XLS/XLSX to PDF using macro-safe dual-engine strategy."""
    queue.check_cancelled(task)
    queue.update(task.task_id, progress=20.0, message=f"正在安全渲染 {input_path.name}...")

    com_reason = ""
    if platform.system() == "Windows":
        try:
            com_ok, com_reason = _convert_via_windows_com(input_path, output_path, queue, task)
        except TaskCancelledError:
            raise
        if com_ok:
            queue.update(task.task_id, progress=92.0, message="原生安全引擎渲染完成，正在保存...")
            return output_path
        queue.update(task.task_id, progress=45.0, message=_human_fallback_note(com_reason))

    result = _convert_via_libreoffice(
        input_path,
        output_path,
        queue,
        task,
        com_fallback_reason=com_reason,
    )
    queue.update(task.task_id, progress=92.0, message="正在保存输出文件...")
    return result
