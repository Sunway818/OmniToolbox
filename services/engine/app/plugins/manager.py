"""Unified PluginManager: registration, lifecycle (load/unload), version checks, and exception isolation."""

from __future__ import annotations

import importlib
import importlib.util
import json
import sys
import threading
import time
import traceback
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.core.config import config
from app.core.edition import EditionInfo, resolve_edition
from app.core.task_queue import TaskQueue, TaskRecord
from app.plugins.audio_ext import audio_adapter_registry
from app.plugins.base import (
    PLUGIN_API_VERSION,
    PluginBase,
    PluginContext,
    PluginManifest,
    PluginStatus,
    PluginWorkflowNodeSpec,
    is_api_compatible,
)


@dataclass
class ManagedPlugin:
    manifest: PluginManifest
    instance: Optional[PluginBase]
    source: str  # "builtin" | "dev" | "local"
    status: PluginStatus = "disabled"
    enabled: bool = True
    error: Optional[str] = None
    loaded_at: Optional[float] = None
    origin_path: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.manifest.id,
            "name": self.manifest.name,
            "version": self.manifest.version,
            "api_version": self.manifest.api_version,
            "tier": self.manifest.tier,
            "source": self.source,
            "description": self.manifest.description,
            "author": self.manifest.author,
            "capabilities": list(self.manifest.capabilities),
            "status": self.status,
            "enabled": self.enabled,
            "error": self.error,
            "loaded_at": self.loaded_at,
            "workflow_nodes": [
                n.to_dict(self.manifest.id, self.manifest.name, self.manifest.version)
                for n in self.manifest.workflow_nodes
            ],
        }


class PluginManager:
    """Thread-safe host plugin manager with edition gating and fault isolation."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._plugins: Dict[str, ManagedPlugin] = {}
        self._initialized = False
        self._edition: EditionInfo = resolve_edition()

    @property
    def edition(self) -> EditionInfo:
        return self._edition

    @property
    def local_plugins_dir(self) -> Path:
        return (config.workspace_dir / "plugins_local").resolve()

    @property
    def _state_file(self) -> Path:
        return config.workspace_dir / "plugins_state.json"

    def _read_disabled_ids(self) -> set[str]:
        try:
            if self._state_file.is_file():
                data = json.loads(self._state_file.read_text(encoding="utf-8"))
                raw = data.get("disabled_plugins", [])
                if isinstance(raw, list):
                    return {str(x) for x in raw}
        except Exception:  # noqa: BLE001
            pass
        return set()

    def _write_disabled_ids(self) -> None:
        try:
            self._state_file.parent.mkdir(parents=True, exist_ok=True)
            disabled = sorted(
                pid for pid, mp in self._plugins.items() if not mp.enabled
            )
            self._state_file.write_text(
                json.dumps({"disabled_plugins": disabled}, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
        except Exception:  # noqa: BLE001
            pass

    def _make_context(self, plugin_id: str) -> PluginContext:
        return PluginContext(
            plugin_id=plugin_id,
            audio_adapters=audio_adapter_registry,
            workspace_dir=config.workspace_dir,
        )

    def register_plugin(
        self,
        plugin: PluginBase,
        *,
        source: str = "builtin",
        origin_path: Optional[str] = None,
        auto_load: bool = True,
        disabled_ids: Optional[set[str]] = None,
    ) -> ManagedPlugin:
        """Register a plugin instance with version validation and optional isolated load."""
        with self._lock:
            manifest = plugin.manifest
            pid = manifest.id
            if pid in self._plugins:
                self.unload_plugin(pid)

            disabled_set = disabled_ids if disabled_ids is not None else self._read_disabled_ids()
            is_enabled = pid not in disabled_set

            entry = ManagedPlugin(
                manifest=manifest,
                instance=plugin,
                source=source,
                status="disabled",
                enabled=is_enabled,
                error=None,
                loaded_at=None,
                origin_path=origin_path,
            )

            if not is_api_compatible(manifest.api_version, PLUGIN_API_VERSION):
                entry.status = "incompatible"
                entry.enabled = False
                entry.error = (
                    f"插件 API 版本 {manifest.api_version} 与当前宿主版本 {PLUGIN_API_VERSION} 不兼容"
                )
                self._plugins[pid] = entry
                return entry

            self._plugins[pid] = entry
            if auto_load and is_enabled:
                self._load_entry_locked(entry)
            return entry

    def _load_entry_locked(self, entry: ManagedPlugin) -> None:
        if entry.status == "incompatible" or entry.instance is None:
            return
        ctx = self._make_context(entry.manifest.id)
        try:
            entry.instance.on_load(ctx)
            entry.status = "loaded"
            entry.error = None
            entry.loaded_at = time.time()
        except Exception as exc:  # noqa: BLE001
            # Clean up any partial registrations so a failing plugin never leaks state
            audio_adapter_registry.unregister_by_plugin(entry.manifest.id)
            entry.status = "error"
            entry.error = f"加载异常已隔离: {exc}"
            entry.loaded_at = None

    def load_plugin(self, plugin_id: str) -> ManagedPlugin:
        with self._lock:
            entry = self._plugins.get(plugin_id)
            if entry is None:
                raise KeyError(f"未找到插件: {plugin_id}")
            if entry.status == "incompatible":
                return entry
            entry.enabled = True
            self._write_disabled_ids()
            if entry.status != "loaded":
                self._load_entry_locked(entry)
            return entry

    def unload_plugin(self, plugin_id: str) -> ManagedPlugin:
        with self._lock:
            entry = self._plugins.get(plugin_id)
            if entry is None:
                raise KeyError(f"未找到插件: {plugin_id}")
            if entry.status == "loaded" and entry.instance is not None:
                ctx = self._make_context(plugin_id)
                try:
                    entry.instance.on_unload(ctx)
                except Exception:  # noqa: BLE001
                    pass
            audio_adapter_registry.unregister_by_plugin(plugin_id)
            if entry.status != "incompatible":
                entry.status = "disabled"
                entry.error = None
            entry.loaded_at = None
            entry.enabled = False
            self._write_disabled_ids()
            return entry

    def shutdown_all(self) -> None:
        with self._lock:
            for pid, entry in list(self._plugins.items()):
                if entry.status == "loaded" and entry.instance is not None:
                    try:
                        entry.instance.on_unload(self._make_context(pid))
                    except Exception:  # noqa: BLE001
                        pass
                audio_adapter_registry.unregister_by_plugin(pid)
                if entry.status == "loaded":
                    entry.status = "disabled"
                    entry.loaded_at = None

    def discover_and_load_all(self, *, force_reinit: bool = False) -> None:
        with self._lock:
            if self._initialized and not force_reinit:
                return
            self._edition = resolve_edition()
            if force_reinit:
                self.shutdown_all()
                self._plugins.clear()

            disabled_ids = self._read_disabled_ids()

            # 1. Always load audited standard plugins (both Public and Dev editions)
            self._load_standard_plugins(disabled_ids)

            # 2. Load dev built-in plugins ONLY in Dev edition (physically absent in Public builds)
            if self._edition.edition == "dev" and self._edition.allow_dev_tools:
                self._load_dev_plugins(disabled_ids)

            # 3. Scan local custom plugins ONLY in Dev edition when enabled
            if self._edition.allow_local_plugins:
                self._scan_local_plugins_locked(disabled_ids)

            self._initialized = True

    def _load_standard_plugins(self, disabled_ids: set[str]) -> None:
        try:
            from app.plugins.standard.audio_inspector import StandardAudioInspectorPlugin

            self.register_plugin(
                StandardAudioInspectorPlugin(),
                source="builtin",
                disabled_ids=disabled_ids,
            )
        except Exception as exc:  # noqa: BLE001
            self._record_load_failure(
                plugin_id="std.audio.inspector",
                name="标准音频规格检测插件",
                tier="standard",
                source="builtin",
                error=str(exc),
            )

    def _load_dev_plugins(self, disabled_ids: set[str]) -> None:
        try:
            mod = importlib.import_module("app.plugins.dev.dev_toolkit")
            plugin_cls = getattr(mod, "DevDiagnosticsPlugin", None)
            if plugin_cls is not None:
                self.register_plugin(
                    plugin_cls(),
                    source="dev",
                    disabled_ids=disabled_ids,
                )
        except ModuleNotFoundError:
            # Expected when dev directory is stripped in public builds
            pass
        except Exception as exc:  # noqa: BLE001
            self._record_load_failure(
                plugin_id="dev.studio.diagnostics",
                name="开发者诊断与扩展工具",
                tier="dev",
                source="dev",
                error=str(exc),
            )

    def _scan_local_plugins_locked(self, disabled_ids: set[str]) -> None:
        local_dir = self.local_plugins_dir
        local_dir.mkdir(parents=True, exist_ok=True)
        for plugin_file in sorted(local_dir.glob("*/plugin.py")):
            folder_name = plugin_file.parent.name
            mod_name = f"omni_local_plugin_{folder_name}"
            try:
                spec = importlib.util.spec_from_file_location(mod_name, str(plugin_file))
                if spec is None or spec.loader is None:
                    raise RuntimeError("无法解析本地插件模块规范")
                module = importlib.util.module_from_spec(spec)
                sys.modules[mod_name] = module
                spec.loader.exec_module(module)
                factory = getattr(module, "create_plugin", None)
                if not callable(factory):
                    raise RuntimeError("本地插件缺少 create_plugin() 工厂函数")
                plugin_instance = factory()
                if not isinstance(plugin_instance, PluginBase):
                    raise TypeError("create_plugin() 必须返回 PluginBase 子类实例")
                self.register_plugin(
                    plugin_instance,
                    source="local",
                    origin_path=str(plugin_file),
                    disabled_ids=disabled_ids,
                )
            except Exception as exc:  # noqa: BLE001
                self._record_load_failure(
                    plugin_id=f"local.{folder_name}",
                    name=f"本地插件 ({folder_name})",
                    tier="local",
                    source="local",
                    error=f"本地加载异常已隔离: {exc}",
                    origin_path=str(plugin_file),
                )

    def reload_local_plugins(self) -> List[Dict[str, Any]]:
        with self._lock:
            if not self._edition.allow_local_plugins:
                raise PermissionError("当前为公开发行版，已禁用本地自定义插件加载")
            disabled_ids = self._read_disabled_ids()
            # Unload previous local plugins cleanly
            for pid, entry in list(self._plugins.items()):
                if entry.source == "local":
                    if entry.status == "loaded" and entry.instance is not None:
                        try:
                            entry.instance.on_unload(self._make_context(pid))
                        except Exception:  # noqa: BLE001
                            pass
                    audio_adapter_registry.unregister_by_plugin(pid)
                    self._plugins.pop(pid, None)
            self._scan_local_plugins_locked(disabled_ids)
            return self.list_plugins()

    def _record_load_failure(
        self,
        *,
        plugin_id: str,
        name: str,
        tier: str,
        source: str,
        error: str,
        origin_path: Optional[str] = None,
    ) -> None:
        manifest = PluginManifest(
            id=plugin_id,
            name=name,
            version="0.0.0",
            description="插件初始化失败，已被宿主异常隔离，不影响主程序运行。",
            tier=tier,  # type: ignore[arg-type]
        )
        self._plugins[plugin_id] = ManagedPlugin(
            manifest=manifest,
            instance=None,
            source=source,
            status="error",
            enabled=False,
            error=error,
            loaded_at=None,
            origin_path=origin_path,
        )

    def list_plugins(self) -> List[Dict[str, Any]]:
        with self._lock:
            self.discover_and_load_all()
            return [entry.to_dict() for entry in self._plugins.values()]

    def list_active_workflow_nodes(self) -> List[Dict[str, Any]]:
        with self._lock:
            self.discover_and_load_all()
            nodes: List[Dict[str, Any]] = []
            for entry in self._plugins.values():
                if entry.status != "loaded":
                    continue
                for spec in entry.manifest.workflow_nodes:
                    nodes.append(
                        spec.to_dict(
                            entry.manifest.id,
                            entry.manifest.name,
                            entry.manifest.version,
                        )
                    )
            return nodes

    def resolve_workflow_node(
        self, node_kind: str
    ) -> tuple[ManagedPlugin, PluginWorkflowNodeSpec]:
        """Resolve `plugin:<plugin_id>:<node_key>` to a currently loaded plugin & node spec."""
        with self._lock:
            self.discover_and_load_all()
            if not node_kind.startswith("plugin:"):
                raise ValueError(f"无效的插件节点标识: {node_kind}")
            parts = node_kind.split(":", 2)
            if len(parts) != 3:
                raise ValueError(f"插件节点格式错误: {node_kind}")
            _, plugin_id, node_key = parts
            entry = self._plugins.get(plugin_id)
            if entry is None:
                raise KeyError(f"未安装插件: {plugin_id}")
            if entry.status != "loaded" or entry.instance is None:
                raise RuntimeError(f"插件 {entry.manifest.name} 当前未启用或已隔离 ({entry.status})")
            spec = next(
                (n for n in entry.manifest.workflow_nodes if n.node_key == node_key),
                None,
            )
            if spec is None:
                raise KeyError(f"插件 {plugin_id} 未声明节点 {node_key}")
            return entry, spec

    def execute_workflow_node_isolated(
        self,
        node_kind: str,
        queue: TaskQueue,
        task: TaskRecord,
        input_paths: List[Path],
        params: Dict[str, Any],
        output_path: Path,
    ) -> Path:
        entry, spec = self.resolve_workflow_node(node_kind)
        assert entry.instance is not None
        try:
            return entry.instance.execute_workflow_node(
                spec.node_key,
                queue,
                task,
                input_paths,
                params,
                output_path,
            )
        except Exception as exc:  # noqa: BLE001
            # Record isolated execution diagnostic without crashing host process
            tb = traceback.format_exc(limit=3).strip()
            raise RuntimeError(f"插件节点执行失败（已隔离）: {exc}") from exc if tb else exc

    def get_diagnostics_snapshot(self) -> Dict[str, Any]:
        with self._lock:
            self.discover_and_load_all()
            if not self._edition.allow_dev_tools:
                raise PermissionError("当前为公开发行版，开发者诊断工具已排除")
            return {
                "edition": self._edition.to_dict(),
                "api_version": PLUGIN_API_VERSION,
                "local_plugins_dir": str(self.local_plugins_dir),
                "plugin_counts": {
                    "total": len(self._plugins),
                    "loaded": sum(1 for p in self._plugins.values() if p.status == "loaded"),
                    "disabled": sum(1 for p in self._plugins.values() if p.status == "disabled"),
                    "error": sum(1 for p in self._plugins.values() if p.status == "error"),
                    "incompatible": sum(1 for p in self._plugins.values() if p.status == "incompatible"),
                },
                "audio_adapter_count": len(audio_adapter_registry.list_adapters()),
                "workflow_node_count": len(self.list_active_workflow_nodes()),
            }


plugin_manager = PluginManager()
