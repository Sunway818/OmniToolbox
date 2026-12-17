r"""Build a self-contained x64 NSIS candidate without copying the venv or workspace.

From the repository root, run services\engine\.venv\Scripts\python.exe
services/engine/windows/build.py. Use --stage-only to test the runtime first,
then --reuse <stage name> to package the same verified engine with a fresh UI.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import importlib.metadata as metadata
import json
import os
import shutil
import subprocess
import sys
import tomllib
import urllib.request
import zipfile
from datetime import datetime
from pathlib import Path

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ENGINE = Path(__file__).resolve().parents[1]
UI = ENGINE.parents[1] / "apps/desktop"
TAURI = UI / "src-tauri"
OUT = TAURI / "target/omni-win"
PYTHON = "python-3.12.10-embed-amd64.zip"
PYTHON_SHA = "4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3"


def sha(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def inventory(root: Path) -> dict[str, str]:
    return {p.relative_to(root).as_posix(): sha(p) for p in sorted(root.rglob("*")) if p.is_file()}


def write_json(file: Path, obj: object) -> None:
    file.write_text(json.dumps(obj, ensure_ascii=False, sort_keys=True, indent=2) + "\n", "utf-8")


def frontend_inputs() -> dict[str, str]:
    files = {"src/" + k: v for k, v in inventory(UI / "src").items()}
    files.update({"public/" + k: v for k, v in inventory(UI / "public").items()})
    for name in ("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml",
                 "vite.config.ts", "tsconfig.json", "index.html"):
        files[name] = sha(UI / name)
    return files


def runtime_packages() -> dict[str, metadata.Distribution]:
    """Resolve only runtime requirements and active markers from installed wheel records."""
    project = tomllib.loads((ENGINE / "pyproject.toml").read_text("utf-8"))["project"]
    pending = list(project["dependencies"])
    packages = {}
    seen = set()
    while pending:
        req = Requirement(pending.pop())
        name = canonicalize_name(req.name)
        # RapidOCR asks for opencv-python. This project supplies the same cv2 module
        # via the headless wheel used by pdf2docx and scan. Never overlay both wheels.
        if name == "opencv-python":
            name = "opencv-python-headless"
        package = metadata.distribution(name)
        if not req.specifier.contains(package.version):
            raise RuntimeError(f"{req} is incompatible with {package.version}")
        packages[name] = package
        for extra in req.extras | {""}:
            if (name, extra) in seen:
                continue
            seen.add((name, extra))
            for dependency in package.requires or ():
                child = Requirement(dependency)
                if not child.marker or child.marker.evaluate({"extra": extra}):
                    pending.append(dependency)
    return packages


def copy_packages(destination: Path) -> None:
    site = (ENGINE / ".venv/Lib/site-packages").resolve()
    versions = {}
    for name, package in sorted(runtime_packages().items()):
        versions[name] = package.version
        if not package.files or Path(package.locate_file("")).resolve() != site:
            raise RuntimeError(f"{name} must be installed in {site}")
        for record in package.files:
            if (".." in record.parts or "__pycache__" in record.parts or "tests" in record.parts
                    or record.suffix in {".pyc", ".pth", ".lib"} or record.name in {"direct_url.json", "RECORD"}):
                continue
            src = record.locate().resolve()
            if not src.is_relative_to(site) or record.is_absolute() or not record.hash:
                raise RuntimeError(f"Untrusted wheel entry {record}")
            digest = base64.urlsafe_b64encode(bytes.fromhex(sha(src))).decode().rstrip("=")
            if record.hash.mode != "sha256" or record.hash.value != digest:
                raise RuntimeError(f"Wheel RECORD mismatch: {record}")
            dest = destination / "packages" / record
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dest)
    write_json(destination / "versions.json", versions)


def _engine_app_sources(edition: str) -> list[Path]:
    """Return engine .py sources for the requested edition, physically excluding dev plugins in public builds."""
    sources: list[Path] = []
    dev_plugins_root = (ENGINE / "app" / "plugins" / "dev").resolve()
    for src in sorted((ENGINE / "app").rglob("*.py")):
        if edition == "public" and src.resolve().is_relative_to(dev_plugins_root):
            continue
        sources.append(src)
    return sources


def stage_runtime(stage: Path, edition: str = "public") -> None:
    archive = OUT / PYTHON
    if not archive.exists():
        url = "https://www.python.org/ftp/python/3.12.10/" + PYTHON
        with urllib.request.urlopen(url, timeout=90) as response:
            payload = response.read()
        if hashlib.sha256(payload).hexdigest() != PYTHON_SHA:
            raise RuntimeError("Embedded Python download failed validation")
        archive.write_bytes(payload)
    if sha(archive) != PYTHON_SHA:
        raise RuntimeError(f"Invalid embedded Python archive: {archive}")
    root = stage / "engine"
    with zipfile.ZipFile(archive) as package:
        package.extractall(root)
    (root / "python312._pth").write_text("python312.zip\n.\npackages\n", encoding="ascii")
    vswhere = Path(os.environ["ProgramFiles(x86)"]) / "Microsoft Visual Studio/Installer/vswhere.exe"
    vs = subprocess.check_output([vswhere, "-latest", "-products", "*", "-property", "installationPath",
                                  "-utf8"], encoding="utf-8").strip()
    redist = sorted(Path(vs).glob("VC/Redist/MSVC/*/x64/Microsoft.VC*.CRT"))
    if not redist:
        raise RuntimeError("Visual C++ x64 app-local runtime not found")
    for dll in redist[-1].glob("*.dll"):
        shutil.copyfile(dll, root / dll.name)
    copy_packages(root)
    for src in _engine_app_sources(edition):
        dest = root / src.relative_to(ENGINE)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dest)
    write_json(
        root / "edition.json",
        {
            "edition": edition,
            "locked": True,
            "allow_local_plugins": edition == "dev",
            "allow_dev_tools": edition == "dev",
        },
    )
    media = root / "media"
    media.mkdir()
    binary = shutil.which("ffmpeg.exe")
    if not binary:
        raise RuntimeError("FFmpeg distribution not found on the build machine")
    bin_dir = Path(binary).resolve().parent
    for src in [bin_dir / "ffmpeg.exe", bin_dir / "ffprobe.exe",
                bin_dir.parent / "LICENSE", bin_dir.parent / "README.txt", *bin_dir.glob("*.dll")]:
        shutil.copyfile(src, media / src.name)
    packages = root / "packages"
    models = packages / "rapidocr_onnxruntime/models"
    if len(list(models.glob("*.onnx"))) < 3 or not (models.parent / "config.yaml").is_file():
        raise RuntimeError("Offline OCR assets missing")
    edition_probe = (
        "import app.main, rapidocr_onnxruntime, cv2, pdf2docx, pptx, docx, onnxruntime; "
        "from app.core.edition import resolve_edition; "
        f"ed = resolve_edition(); assert ed.edition == {edition!r}, ed; "
    )
    if edition == "public":
        edition_probe += (
            "assert not ed.dev_modules_present and not ed.allow_local_plugins; "
            "import importlib.util; assert importlib.util.find_spec('app.plugins.dev') is None"
        )
    else:
        edition_probe += "assert ed.allow_local_plugins and ed.allow_dev_tools"
    subprocess.run([root / "python.exe", "-I", "-B", "-X", "utf8", "-c", edition_probe],
                   cwd=root, check=True, env={**os.environ, "OMNI_WORKSPACE_DIR": str(stage / "probe"),
                                               "PATH": str(Path(os.environ["SystemRoot"]) / "System32")})
    write_json(stage / "resources.json", inventory(root))


def bundle(stage: Path, edition: str = "public") -> None:
    root = stage / "engine"
    resources = json.loads((stage / "resources.json").read_text("utf-8"))
    if resources != inventory(root) or inventory(root / "app") != {
        p.relative_to(ENGINE / "app").as_posix(): sha(p) for p in _engine_app_sources(edition)
    }:
        raise RuntimeError("Engine changed or edition mismatch. Build a new stage.")
    candidate = stage / datetime.now().strftime(f"rc-{edition}-%Y%m%d-%H%M%S")
    candidate.mkdir()
    print(f"Candidate ({edition}): {candidate}", flush=True)
    pnpm = shutil.which("pnpm.cmd")
    if not pnpm:
        raise RuntimeError("Missing pnpm on the build machine")
    inputs = frontend_inputs()
    write_json(candidate / "frontend.json", inputs)
    print(f"Frontend SHA256: {sha(candidate / 'frontend.json')}", flush=True)
    dist = candidate / "dist"
    build_env = {**os.environ, "VITE_APP_EDITION": edition}
    subprocess.run([pnpm, "exec", "tsc", "--noEmit", "-p", "tsconfig.json"], cwd=UI, check=True, env=build_env)
    subprocess.run(
        [pnpm, "exec", "vite", "build", "--mode", edition, "--outDir", dist.relative_to(UI)],
        cwd=UI,
        check=True,
        env=build_env,
    )
    if edition == "public":
        for js_file in dist.rglob("*.js"):
            text = js_file.read_text("utf-8", errors="ignore")
            if "DevDiagnosticsPanel" in text or "dev.frontend.diagnostics" in text:
                raise RuntimeError(f"Public build leaked private dev module into {js_file.name}")
    if frontend_inputs() != inputs:
        raise RuntimeError("Frontend changed during bundling. Retry with --reuse " + stage.name)
    write_json(candidate / "dist.json", inventory(dist))
    overlay = candidate / "tauri.candidate.json"
    config = json.loads((TAURI / "tauri.conf.json").read_text("utf-8"))
    product_name = config["productName"] if edition == "public" else f"{config['productName']}-Dev"
    write_json(overlay, {
        "productName": product_name,
        "build": {"beforeBuildCommand": None, "frontendDist": dist.relative_to(TAURI).as_posix()},
        "bundle": {"resources": {root.relative_to(TAURI).as_posix() + "/": "engine/"}},
    })
    subprocess.run([pnpm, "tauri", "build", "--bundles", "nsis", "--config", overlay],
                   cwd=UI, check=True, env=build_env)
    release = TAURI / "target/release"
    name = f"{product_name}_{config['version']}_x64-setup.exe"
    installer = candidate / name
    shutil.copyfile(release / "bundle/nsis" / name, installer)
    result = {"edition": edition, "installer": name, "sha256": sha(installer), "bytes": installer.stat().st_size,
              "desktop_sha256": sha(release / "omnitoolbox-desktop.exe"),
              "frontend_sha256": sha(candidate / "frontend.json"), "dist_sha256": sha(candidate / "dist.json"),
              "resources_sha256": sha(stage / "resources.json"), "resource_count": len(resources)}
    write_json(candidate / "build.json", result)
    print(json.dumps(result, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--edition", choices=["public", "dev"], default="public",
                        help="Build edition: 'public' (audited release, excludes dev modules) or 'dev' (private dev build)")
    parser.add_argument("--stage-only", action="store_true")
    parser.add_argument("--reuse", help="Existing stage directory name below target/omni-win")
    args = parser.parse_args()
    if sys.platform != "win32" or sys.version_info[:2] != (3, 12) or sys.maxsize <= 2**32:
        parser.error("Use the project's Windows x64 Python 3.12 venv")
    if args.reuse and (OUT / args.reuse).resolve().parent != OUT.resolve():
        parser.error("Invalid stage")
    stage = OUT / (args.reuse or datetime.now().strftime(f"stage-{args.edition}-%Y%m%d-%H%M%S"))
    print(f"Stage ({args.edition}): {stage}", flush=True)
    if not args.reuse:
        stage.mkdir(parents=True)
        stage_runtime(stage, edition=args.edition)
    if not args.stage_only:
        bundle(stage, edition=args.edition)


if __name__ == "__main__":
    main()
