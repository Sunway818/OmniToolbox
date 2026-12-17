"""Private Dev Plugin: Developer Diagnostics, Custom Audio Adapter Hook & SHA-256 Manifest Node.

Physically excluded from Public release bundles by `services/engine/windows/build.py --edition public`.
Contains zero DRM decryption logic.
"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.core.task_queue import TaskQueue, TaskRecord
from app.plugins.audio_ext import AudioFormatAdapter, AudioFormatProbeResult
from app.plugins.base import (
    PLUGIN_API_VERSION,
    PluginBase,
    PluginContext,
    PluginManifest,
    PluginWorkflowNodeSpec,
)


class DevRawPcmAudioAdapter(AudioFormatAdapter):
    """Example custom audio format adapter for developer raw PCM testing (no DRM)."""

    adapter_id = "dev.audio.raw_pcm_stub"
    display_name = "自定义 PCM 格式适配示例 (Dev)"
    extensions = (".pcm",)
    priority = 60
    is_authorized_decoder = False
    description = "私人开发版内置的自定义音频适配接口参考实现（仅识别未压缩 .pcm 样本）"

    def can_handle(self, path: Path) -> bool:
        return path.suffix.lower() == ".pcm"

    def probe(self, path: Path) -> Optional[AudioFormatProbeResult]:
        if not self.can_handle(path):
            return None
        size = path.stat().st_size if path.exists() else 0
        # Assume standard 16-bit stereo 44.1kHz PCM for developer stub preview
        est_duration = round(size / (44100 * 2 * 2), 2) if size > 0 else 0.0
        return AudioFormatProbeResult(
            recognized=True,
            format_id="pcm_s16le",
            display_name="Raw PCM (Dev Stub)",
            container="raw_pcm",
            codec="pcm_s16le",
            sample_rate=44100,
            channels=2,
            bitrate=1411200,
            duration=est_duration,
            requires_authorized_decoder=False,
            adapter_id=self.adapter_id,
            metadata={"experimental": True},
        )


class DevDiagnosticsPlugin(PluginBase):
    manifest = PluginManifest(
        id="dev.studio.diagnostics",
        name="开发者调试与校验扩展",
        version="0.9.0-dev",
        api_version=PLUGIN_API_VERSION,
        tier="dev",
        author="OmniToolbox Dev",
        description="仅包含在私人开发版中：提供自定义音频适配器示例、SHA-256 校验清单工作流节点及运行时诊断视图。",
        capabilities=("audio_adapter", "workflow_node", "dev_diagnostics"),
        workflow_nodes=(
            PluginWorkflowNodeSpec(
                node_key="file_hash_manifest",
                title="文件校验清单 (SHA-256)",
                short_desc="开发版实验节点：计算输入文件的 SHA-256 哈希与字节大小清单",
                input_type="any",
                output_type="any",
                multi_input=True,
                icon_name="plug",
                default_params={
                    "uppercase": False,
                },
                fields=[
                    {
                        "key": "uppercase",
                        "label": "使用大写十六进制哈希",
                        "type": "toggle",
                    }
                ],
            ),
        ),
    )

    def on_load(self, ctx: PluginContext) -> None:
        ctx.audio_adapters.register(self.manifest.id, DevRawPcmAudioAdapter())

    def execute_workflow_node(
        self,
        node_key: str,
        queue: TaskQueue,
        task: TaskRecord,
        input_paths: List[Path],
        params: Dict[str, Any],
        output_path: Path,
    ) -> Path:
        if node_key != "file_hash_manifest":
            raise ValueError(f"未知开发版节点: {node_key}")
        uppercase = bool(params.get("uppercase", False))
        lines: List[str] = [
            "=== OmniToolbox Dev · SHA-256 文件校验清单 ===",
            f"文件数量：{len(input_paths)}",
            "",
        ]
        total = max(len(input_paths), 1)
        for idx, path in enumerate(input_paths):
            queue.check_cancelled(task)
            h = hashlib.sha256()
            size = 0
            with path.open("rb") as fh:
                while chunk := fh.read(1024 * 1024):
                    queue.check_cancelled(task)
                    h.update(chunk)
                    size += len(chunk)
            digest = h.hexdigest().upper() if uppercase else h.hexdigest()
            lines.append(f"{digest}  {size:>12d}  {path.name}")
            queue.update(
                task.task_id,
                progress=15.0 + 75.0 * (idx + 1) / total,
                message=f"正在计算校验和 {idx + 1}/{total}...",
            )

        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text("\n".join(lines).strip() + "\n", encoding="utf-8")
        queue.update(task.task_id, progress=96.0, message="校验清单生成完成")
        return output_path
