"""OmniToolbox modular plugin package."""

from app.plugins.audio_ext import AudioAdapterRegistry, AudioFormatAdapter, AudioFormatProbeResult, audio_adapter_registry
from app.plugins.base import PLUGIN_API_VERSION, PluginBase, PluginContext, PluginManifest, PluginWorkflowNodeSpec
from app.plugins.manager import plugin_manager

__all__ = [
    "PLUGIN_API_VERSION",
    "AudioAdapterRegistry",
    "AudioFormatAdapter",
    "AudioFormatProbeResult",
    "PluginBase",
    "PluginContext",
    "PluginManifest",
    "PluginWorkflowNodeSpec",
    "audio_adapter_registry",
    "plugin_manager",
]
