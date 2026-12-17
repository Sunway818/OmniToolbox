"""Tests for modular plugin lifecycle, version check, fault isolation, edition gating, and workflow nodes."""

from __future__ import annotations

import importlib.util
import time
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.auth import SESSION_HEADER_NAME
from app.core.config import config
from app.main import app
from app.plugins.audio_ext import AudioFormatAdapter, AudioFormatProbeResult, audio_adapter_registry
from app.plugins.base import PluginBase, PluginContext, PluginManifest
from app.plugins.manager import plugin_manager

client = TestClient(
    app,
    base_url="http://127.0.0.1",
    client=("127.0.0.1", 50000),
    headers={SESSION_HEADER_NAME: config.session_token},
)


def _wait_task(task_id: str, timeout: float = 15.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        rec = client.get(f"/api/v1/tasks/{task_id}").json()
        if rec["status"] in ("done", "error", "cancelled"):
            return rec
        time.sleep(0.1)
    raise AssertionError(f"Task {task_id} timed out")


def test_public_edition_excludes_dev_plugins_and_blocks_local_reload(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "ws_public")
    monkeypatch.setenv("OMNI_EDITION", "public")
    plugin_manager.discover_and_load_all(force_reinit=True)

    res = client.get("/api/v1/plugins")
    assert res.status_code == 200
    data = res.json()
    assert data["edition"] == "public"
    assert data["allow_local_plugins"] is False
    assert data["allow_dev_tools"] is False
    ids = {p["id"] for p in data["plugins"]}
    assert "std.audio.inspector" in ids
    assert "dev.studio.diagnostics" not in ids

    assert client.post("/api/v1/plugins/reload").status_code == 403
    assert client.get("/api/v1/plugins/diagnostics").status_code == 403


def test_dev_edition_loads_dev_and_local_plugins_and_executes_workflow_node(tmp_path: Path, monkeypatch):
    ws = tmp_path / "ws_dev"
    monkeypatch.setattr(config, "workspace_dir", ws)
    monkeypatch.setenv("OMNI_EDITION", "dev")
    plugin_manager.discover_and_load_all(force_reinit=True)

    # Create a custom local plugin dynamically
    local_dir = ws / "plugins_local" / "hello_local"
    local_dir.mkdir(parents=True, exist_ok=True)
    (local_dir / "plugin.py").write_text(
        """
from app.plugins.base import PLUGIN_API_VERSION, PluginBase, PluginContext, PluginManifest

class HelloLocalPlugin(PluginBase):
    manifest = PluginManifest(
        id="local.hello",
        name="本地测试插件",
        version="0.1.0",
        api_version=PLUGIN_API_VERSION,
        tier="local",
        description="本地扩展验证",
        capabilities=("workflow_node",),
    )
    def on_load(self, ctx: PluginContext) -> None:
        pass

def create_plugin():
    return HelloLocalPlugin()
""",
        encoding="utf-8",
    )

    reload_res = client.post("/api/v1/plugins/reload")
    assert reload_res.status_code == 200
    ids = {p["id"] for p in reload_res.json()["plugins"]}
    assert {"std.audio.inspector", "dev.studio.diagnostics", "local.hello"} <= ids

    diag = client.get("/api/v1/plugins/diagnostics")
    assert diag.status_code == 200
    assert diag.json()["edition"]["edition"] == "dev"

    # Upload a sample file and run dev SHA-256 plugin workflow node
    up = client.post(
        "/api/v1/files/upload",
        files={"files": ("hello.txt", b"OmniToolbox plugin test payload", "text/plain")},
    )
    assert up.status_code == 200
    file_id = up.json()["files"][0]["file_id"]

    exec_res = client.post(
        "/api/v1/plugins/workflow/execute",
        json={
            "node_kind": "plugin:dev.studio.diagnostics:file_hash_manifest",
            "file_ids": [file_id],
            "params": {"uppercase": True},
        },
    )
    assert exec_res.status_code == 200
    task_id = exec_res.json()["tasks"][0]["task_id"]
    rec = _wait_task(task_id)
    assert rec["status"] == "done"
    raw = client.get(f"/api/v1/tasks/{task_id}/raw")
    assert raw.status_code == 200
    assert "SHA-256" in raw.text


def test_plugin_lifecycle_disable_enable_version_check_and_fault_isolation(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(config, "workspace_dir", tmp_path / "ws_iso")
    monkeypatch.setenv("OMNI_EDITION", "public")
    plugin_manager.discover_and_load_all(force_reinit=True)

    # Disable standard plugin -> its audio adapter and workflow node must unload cleanly
    dis = client.post("/api/v1/plugins/std.audio.inspector/disable")
    assert dis.status_code == 200
    assert dis.json()["plugin"]["status"] == "disabled"
    assert all(a["plugin_id"] != "std.audio.inspector" for a in dis.json()["audio_adapters"])
    assert all(n["plugin_id"] != "std.audio.inspector" for n in dis.json()["workflow_nodes"])

    # Re-enable standard plugin -> restores audio adapter and workflow node
    en = client.post("/api/v1/plugins/std.audio.inspector/enable")
    assert en.status_code == 200
    assert en.json()["plugin"]["status"] == "loaded"
    assert any(a["plugin_id"] == "std.audio.inspector" for a in en.json()["audio_adapters"])
    assert any(n["plugin_id"] == "std.audio.inspector" for n in en.json()["workflow_nodes"])

    # Incompatible API version plugin must be rejected cleanly
    class IncompatiblePlugin(PluginBase):
        manifest = PluginManifest(
            id="test.incompatible",
            name="不兼容插件",
            version="2.0.0",
            api_version="2.0",
            description="版本高于宿主",
        )

        def on_load(self, ctx: PluginContext) -> None:
            raise AssertionError("Should never load incompatible plugin")

    incompat = plugin_manager.register_plugin(IncompatiblePlugin(), source="local")
    assert incompat.status == "incompatible"

    # Crashing plugin on_load must be isolated & clean up any partial adapter registration
    class BrokenAdapter(AudioFormatAdapter):
        adapter_id = "test.broken.adapter"
        display_name = "Broken"
        extensions = (".broken",)

        def can_handle(self, path: Path) -> bool:
            return True

        def probe(self, path: Path) -> AudioFormatProbeResult | None:
            raise RuntimeError("boom in probe")

    class CrashingPlugin(PluginBase):
        manifest = PluginManifest(
            id="test.crashing",
            name="异常插件",
            version="0.1.0",
            description="故意抛错测试隔离",
        )

        def on_load(self, ctx: PluginContext) -> None:
            ctx.audio_adapters.register(self.manifest.id, BrokenAdapter())
            raise RuntimeError("init failed")

    broken = plugin_manager.register_plugin(CrashingPlugin(), source="local")
    assert broken.status == "error"
    assert "隔离" in (broken.error or "")
    assert all(a["adapter_id"] != "test.broken.adapter" for a in audio_adapter_registry.list_adapters())


def test_windows_build_script_physically_excludes_dev_plugins_in_public_edition():
    build_py = Path(__file__).resolve().parents[1] / "windows" / "build.py"
    spec = importlib.util.spec_from_file_location("omni_win_build", str(build_py))
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    public_sources = [p.as_posix() for p in mod._engine_app_sources("public")]
    dev_sources = [p.as_posix() for p in mod._engine_app_sources("dev")]

    assert any("plugins/standard/audio_inspector.py" in p for p in public_sources)
    assert not any("plugins/dev/" in p for p in public_sources)
    assert any("plugins/dev/dev_toolkit.py" in p for p in dev_sources)
