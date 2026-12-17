"""Inspect a candidate without installing it and exercise its extracted engine."""

from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import os
import secrets
import shutil
import socket
import subprocess
import time
import wave
from datetime import datetime
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation

from build import inventory, sha, write_json


def exercise(engine: Path, work: Path, *, media: bool) -> dict:
    work.mkdir()
    system = Path(os.environ["SystemRoot"])
    env = {name: os.environ[name] for name in ("SystemRoot", "WINDIR", "COMSPEC", "PATHEXT")}
    env.update(PATH=str(system / "System32"), TEMP=str(work), TMP=str(work), LOCALAPPDATA=str(work),
               USERPROFILE=str(work), OMNI_WORKSPACE_DIR=str(work / "workspace"))
    key = secrets.token_bytes(32)
    results = {}
    with socket.socket() as listener, (work / "runtime.log").open("wb") as log:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        proc = subprocess.Popen(
            [engine / "python.exe", "-I", "-B", "-X", "utf8", "-m", "app.desktop"],
            cwd=engine, env=env, stdin=subprocess.PIPE, stdout=log, stderr=log,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )

        def request(endpoint, data=None, *, expected=200, auth=True, origin="http://tauri.localhost"):
            headers = {"Origin": origin, "Content-Type": "application/json"}
            if auth:
                headers["X-Omni-Session"] = key.hex()
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=12)
            try:
                body = None if data is None else json.dumps(data)
                conn.request("GET" if body is None else "POST", "/api/v1/" + endpoint, body, headers)
                reply = conn.getresponse()
                content = reply.read()
                assert reply.status == expected, (endpoint, reply.status, content[:500])
                return json.loads(content)
            finally:
                conn.close()

        def run_task(endpoint, fid, **options):
            task = request(endpoint, {"file_ids": [fid], **options})["tasks"][0]
            deadline = time.monotonic() + 90
            while time.monotonic() < deadline:
                task = request("tasks/" + task["task_id"])
                if task["status"] in {"done", "error", "cancelled"}:
                    return task
                time.sleep(0.15)
            raise TimeoutError(endpoint)

        def output(task):
            assert task["status"] == "done", (task["kind"], task.get("error"))
            path = Path(task["output_path"])
            assert path.parent == work / "workspace/outputs" and path.stat().st_size > 0
            return path

        try:
            shared = listener.share(proc.pid)
            proc.stdin.write(key + len(shared).to_bytes(4, "little") + shared)
            proc.stdin.flush()
            start = time.monotonic()
            while proc.poll() is None and time.monotonic() < start + 45:
                try:
                    health = request("health")
                    break
                except ConnectionRefusedError:
                    time.sleep(0.1)
            else:
                raise RuntimeError(f"Engine did not become ready. See {log.name}")
            results["startup_seconds"] = round(time.monotonic() - start, 3)
            results["health"] = health
            deps = health["dependencies"]
            assert Path(health["output_dir"]) == work / "workspace/outputs"
            request("health", expected=401, auth=False)
            request("health", expected=403, auth=False, origin="https://invalid.example")
            assert request("auth/session", {})["authenticated"]
            results["auth"] = [200, 401, 403]
            for binary in ("ffmpeg", "ffprobe"):
                assert deps[binary]["available"] is media
                if media:
                    assert Path(deps[binary]["path"]) == engine / f"media/{binary}.exe"
            audio = work / "测试音频.wav"
            with wave.open(str(audio), "wb") as wav:
                wav.setparams((1, 2, 16000, 0, "NONE", "NONE"))
                wav.writeframes(b"\x00\x10\x00\xf0" * 8000)
            audio_id = request("files/register-local", {"paths": [str(audio)]})["files"][0]["file_id"]
            task = run_task("audio/transcode", audio_id, target_format="mp3")
            if media:
                mp3 = output(task)
                probe = request("files/register-local", {"paths": [str(mp3)]})["files"][0]["meta"]["media"]
                assert probe["audio_codec"] == "mp3" and probe["duration"] > 0.9
                results["audio"] = probe
                video = work / "测试视频.mp4"
                subprocess.run([engine / "media/ffmpeg.exe", "-loglevel", "error", "-nostdin",
                                "-f", "lavfi", "-i", "testsrc2=s=320x180:r=12:d=1", "-c:v",
                                "libx264", video], env=env, cwd=work, check=True, timeout=20,
                               creationflags=subprocess.CREATE_NO_WINDOW)
                video_id = request("files/register-local", {"paths": [str(video)]})["files"][0]["file_id"]
                webm = output(run_task("video/convert", video_id, target_format="webm"))
                probe = request("files/register-local", {"paths": [str(webm)]})["files"][0]["meta"]["media"]
                assert probe["has_video"] and (probe["width"], probe["height"]) == (320, 180)
                codec = subprocess.check_output(
                    [engine / "media/ffprobe.exe", "-v", "error", "-select_streams", "v:0",
                     "-show_entries", "stream=codec_name", "-of", "csv=p=0", webm],
                    env=env, timeout=15, creationflags=subprocess.CREATE_NO_WINDOW,
                ).decode().strip()
                assert codec == "vp9"
                results["video_codec"] = codec
                results["video"] = probe
            else:
                assert task["status"] == "error" and "FFmpeg" in task["error"]
                results["missing_ffmpeg"] = task["error"]

            if not deps["libreoffice"]["available"]:
                pptx = work / "isolated.pptx"
                deck = Presentation()
                deck.slides.add_slide(deck.slide_layouts[6])
                deck.save(pptx)
                fid = request("files/register-local", {"paths": [str(pptx)]})["files"][0]["file_id"]
                failed = run_task("doc/batch-convert", fid, target_format="pdf")
                assert failed["status"] == "error" and "LibreOffice" in failed["error"]
                assert not Path(failed["output_path"]).exists()
                results["missing_office"] = failed["error"]
            else:
                results["missing_office"] = "SKIP: system LibreOffice found"

            if media:
                assert deps["ocr"]["available"]
                sample = work / "离线 识别.png"
                img = Image.new("RGB", (760, 270), "white")
                draw = ImageDraw.Draw(img)
                font = ImageFont.truetype(str(system / "Fonts/msyh.ttc"), 36)
                draw.text((40, 45), "OmniToolbox 离线识字", fill="black", font=font)
                draw.text((40, 120), "单号 2026001", fill="black", font=font)
                img.save(sample)
                fid = request("files/register-local", {"paths": [str(sample)]})["files"][0]["file_id"]
                text = output(run_task("ocr/extract", fid)).read_text("utf-8")
                assert "OmniToolbox" in text and "2026001" in text and "离线" in text, text
                results["ocr"] = text
                scanned = output(run_task("scan/process", fid, mode="simulate", output_format="png"))
                with Image.open(scanned) as picture:
                    results["scan"] = picture.size
                    picture.verify()
            assert request("health")["status"] == "ok"
        finally:
            proc.stdin.close()
            try:
                proc.wait(timeout=6)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
                raise
        assert proc.returncode == 0
        results["exit"] = proc.returncode
    write_json(work / "results.json", results)
    return results


def main() -> None:
    if not __debug__:
        raise RuntimeError("Run verification with assertions enabled")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("candidate", type=Path, help="rc-* directory produced by build.py")
    args = parser.parse_args()
    candidate = args.candidate.resolve(strict=True)
    build = json.loads((candidate / "build.json").read_text("utf-8"))
    installer = candidate / build["installer"]
    assert sha(installer) == build["sha256"]
    assert sha(candidate / "frontend.json") == build["frontend_sha256"]
    assert sha(candidate / "dist.json") == build["dist_sha256"]
    assert inventory(candidate / "dist") == json.loads((candidate / "dist.json").read_text("utf-8"))
    manifest = candidate.parent / "resources.json"
    assert sha(manifest) == build["resources_sha256"]
    resources = json.loads(manifest.read_text("utf-8"))
    check = candidate / datetime.now().strftime("check-%Y%m%d-%H%M%S")
    check.mkdir()
    print(f"Evidence: {check}", flush=True)
    tool = shutil.which("7z") or Path(os.environ["ProgramFiles"]) / "7-Zip/7z.exe"
    extracted = check / "unpacked"
    subprocess.run([tool, "x", "-sccUTF-8", installer, f"-o{extracted}"], check=True)
    verify_unpacked(candidate, check, build, resources)


def verify_unpacked(candidate: Path, check: Path, build: dict, resources: dict) -> None:
    extracted = check / "unpacked"
    # Tauri patches just this three-byte tag while bundling, then restores the release PE.
    # Verify against the recorded release digest without changing either executable.
    desktop = (extracted / "omnitoolbox-desktop.exe").read_bytes()
    tag = b"__TAURI_BUNDLE_TYPE_VAR_NSS"
    assert desktop.count(tag) == 1
    original = desktop.replace(tag, b"__TAURI_BUNDLE_TYPE_VAR_UNK", 1)
    assert hashlib.sha256(original).hexdigest() == build["desktop_sha256"]
    subprocess.run(["node", Path(__file__).with_name("verify_assets.cjs"), candidate, check], check=True)
    root = extracted / "engine"
    assert inventory(root) == resources, "NSIS engine resources differ from staged bytes"
    print(f"Verified desktop and {len(resources)} engine files", flush=True)
    webview, = extracted.rglob("MicrosoftEdgeWebView2RuntimeInstaller.exe")
    run = check / datetime.now().strftime("api-%H%M%S")
    run.mkdir()
    result = {"candidate": build, "webview2_sha256": sha(webview),
              "packaged_desktop_sha256": hashlib.sha256(desktop).hexdigest(),
              "nsis_type_offset": desktop.index(tag) + len(tag) - 3,
              "runtime": exercise(root, run / "standard", media=True)}
    # Independent copy, leave the package and installed tools untouched.
    limited = run / "no-media"
    shutil.copytree(root, limited, copy_function=os.link,
                    ignore=lambda folder, names: ["media"] if Path(folder) == root else [])
    result["limited"] = exercise(limited, run / "degraded", media=False)
    assert inventory(root) == resources, "Read-only payload changed during exercise"
    write_json(check / "verified.json", result)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
