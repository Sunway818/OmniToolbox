"""Extensible audio format recognition, authorized decoder, and custom format adapter registry.

Strictly provides clean extension contracts for standard/custom/authorized audio adapters.
Contains zero unauthorized DRM decryption or copyright circumvention logic.
"""

from __future__ import annotations

import threading
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


@dataclass
class AudioFormatProbeResult:
    recognized: bool
    format_id: str
    display_name: str
    container: str = ""
    codec: str = ""
    sample_rate: int = 0
    channels: int = 0
    bitrate: int = 0
    duration: float = 0.0
    requires_authorized_decoder: bool = False
    adapter_id: str = ""
    metadata: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "recognized": self.recognized,
            "format_id": self.format_id,
            "display_name": self.display_name,
            "container": self.container,
            "codec": self.codec,
            "sample_rate": self.sample_rate,
            "channels": self.channels,
            "bitrate": self.bitrate,
            "duration": self.duration,
            "requires_authorized_decoder": self.requires_authorized_decoder,
            "adapter_id": self.adapter_id,
            "metadata": dict(self.metadata),
        }


class AudioFormatAdapter(ABC):
    """Contract for pluggable audio format inspection, authorized decoding, and custom format adaptation."""

    adapter_id: str
    display_name: str
    extensions: Tuple[str, ...] = ()
    priority: int = 50  # Higher value runs earlier
    is_authorized_decoder: bool = False
    description: str = ""

    @abstractmethod
    def can_handle(self, path: Path) -> bool:
        """Return True if this adapter recognizes the given audio file by extension or header."""

    @abstractmethod
    def probe(self, path: Path) -> Optional[AudioFormatProbeResult]:
        """Inspect container/codec metadata without mutating the source file."""

    def decode_to_standard(
        self,
        path: Path,
        output_path: Path,
        options: Optional[Dict[str, Any]] = None,
    ) -> Path:
        """Optional authorized decoder / custom format adapter hook returning a standard PCM/WAV/FLAC path."""
        raise NotImplementedError(f"适配器 {self.adapter_id} 仅提供格式识别，未实现自定义解码转写")

    def to_descriptor(self, plugin_id: str) -> Dict[str, Any]:
        return {
            "adapter_id": self.adapter_id,
            "plugin_id": plugin_id,
            "display_name": self.display_name,
            "extensions": list(self.extensions),
            "priority": self.priority,
            "is_authorized_decoder": self.is_authorized_decoder,
            "description": self.description,
        }


class AudioAdapterRegistry:
    """Thread-safe registry for pluggable audio adapters with per-plugin isolation and cleanup."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._entries: Dict[str, Tuple[str, AudioFormatAdapter]] = {}

    def register(self, plugin_id: str, adapter: AudioFormatAdapter) -> None:
        with self._lock:
            self._entries[adapter.adapter_id] = (plugin_id, adapter)

    def unregister(self, adapter_id: str) -> None:
        with self._lock:
            self._entries.pop(adapter_id, None)

    def unregister_by_plugin(self, plugin_id: str) -> int:
        with self._lock:
            keys = [aid for aid, (pid, _) in self._entries.items() if pid == plugin_id]
            for aid in keys:
                self._entries.pop(aid, None)
            return len(keys)

    def list_adapters(self) -> List[Dict[str, Any]]:
        with self._lock:
            ordered = sorted(
                self._entries.values(),
                key=lambda item: (-item[1].priority, item[1].adapter_id),
            )
            return [adapter.to_descriptor(pid) for pid, adapter in ordered]

    def probe_file(self, path: Path) -> Optional[AudioFormatProbeResult]:
        """Run matching adapters in priority order with strict exception isolation."""
        with self._lock:
            candidates = sorted(
                self._entries.values(),
                key=lambda item: (-item[1].priority, item[1].adapter_id),
            )
        for _pid, adapter in candidates:
            try:
                if not adapter.can_handle(path):
                    continue
                result = adapter.probe(path)
                if result and result.recognized:
                    if not result.adapter_id:
                        result.adapter_id = adapter.adapter_id
                    return result
            except Exception:  # noqa: BLE001
                # Isolate faulty plugin adapters so core audio probing never crashes
                continue
        return None

    def resolve_decoder(self, path: Path) -> Optional[AudioFormatAdapter]:
        """Find the highest-priority adapter capable of decoding/adapting a custom format."""
        with self._lock:
            candidates = sorted(
                self._entries.values(),
                key=lambda item: (-item[1].priority, item[1].adapter_id),
            )
        for _pid, adapter in candidates:
            try:
                if adapter.can_handle(path) and (
                    type(adapter).decode_to_standard is not AudioFormatAdapter.decode_to_standard
                ):
                    return adapter
            except Exception:  # noqa: BLE001
                continue
        return None


audio_adapter_registry = AudioAdapterRegistry()
