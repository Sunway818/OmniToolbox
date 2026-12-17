"""Modular plugin contracts, manifest schemas, and lifecycle interfaces."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any, Dict, List, Literal, Optional

if TYPE_CHECKING:
    from app.core.task_queue import TaskQueue, TaskRecord
    from app.plugins.audio_ext import AudioAdapterRegistry

PLUGIN_API_VERSION = "1.0"

PluginTier = Literal["standard", "dev", "local"]
PluginStatus = Literal["loaded", "disabled", "error", "incompatible"]


def parse_semver_major_minor(version: str) -> tuple[int, int]:
    parts = version.strip().split(".")
    try:
        major = int(parts[0])
        minor = int(parts[1]) if len(parts) > 1 else 0
        return major, minor
    except (ValueError, IndexError):
        return -1, -1


def is_api_compatible(plugin_api_version: str, host_api_version: str = PLUGIN_API_VERSION) -> bool:
    """Require matching major version and plugin minor <= host minor."""
    p_maj, p_min = parse_semver_major_minor(plugin_api_version)
    h_maj, h_min = parse_semver_major_minor(host_api_version)
    if p_maj < 0 or h_maj < 0:
        return False
    return p_maj == h_maj and p_min <= h_min


@dataclass(frozen=True)
class PluginWorkflowNodeSpec:
    """Serializable workflow node declaration exposed by a plugin to Workflow Studio."""

    node_key: str  # Short unique key within the plugin (e.g. "audio_spec_report")
    title: str
    short_desc: str
    input_type: Literal["any", "video", "audio", "pdf", "office", "image"] = "any"
    output_type: Literal["any", "video", "audio", "pdf", "office", "image"] = "any"
    multi_input: bool = False
    icon_name: str = "plug"
    default_params: Dict[str, Any] = field(default_factory=dict)
    fields: List[Dict[str, Any]] = field(default_factory=list)

    def full_kind(self, plugin_id: str) -> str:
        return f"plugin:{plugin_id}:{self.node_key}"

    def to_dict(self, plugin_id: str, plugin_name: str, plugin_version: str) -> Dict[str, Any]:
        return {
            "kind": self.full_kind(plugin_id),
            "plugin_id": plugin_id,
            "plugin_name": plugin_name,
            "plugin_version": plugin_version,
            "node_key": self.node_key,
            "title": self.title,
            "short_desc": self.short_desc,
            "category": "plugin",
            "icon_name": self.icon_name,
            "input_type": self.input_type,
            "output_type": self.output_type,
            "multi_input": self.multi_input,
            "default_params": dict(self.default_params),
            "fields": list(self.fields),
        }


@dataclass(frozen=True)
class PluginManifest:
    id: str
    name: str
    version: str
    description: str
    author: str = "OmniToolbox"
    api_version: str = PLUGIN_API_VERSION
    tier: PluginTier = "standard"
    capabilities: tuple[str, ...] = ()
    workflow_nodes: tuple[PluginWorkflowNodeSpec, ...] = ()


@dataclass
class PluginContext:
    """Controlled host capability surface handed to plugins on load/unload."""

    plugin_id: str
    audio_adapters: "AudioAdapterRegistry"
    workspace_dir: Path


class PluginBase(ABC):
    """Base contract for all built-in, dev, and local OmniToolbox plugins."""

    manifest: PluginManifest

    @abstractmethod
    def on_load(self, ctx: PluginContext) -> None:
        """Register adapters or initialize lightweight plugin state."""

    def on_unload(self, ctx: PluginContext) -> None:
        """Release resources; audio adapters bound to plugin_id are auto-unregistered by the host."""

    def execute_workflow_node(
        self,
        node_key: str,
        queue: "TaskQueue",
        task: "TaskRecord",
        input_paths: List[Path],
        params: Dict[str, Any],
        output_path: Path,
    ) -> Path:
        """Execute a workflow node declared in `manifest.workflow_nodes`."""
        raise NotImplementedError(f"插件 {self.manifest.id} 未实现节点 {node_key}")
