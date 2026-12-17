"""Standard Built-in Plugin: Audio Spec Inspector & Standard Container Adapter.

Included in both Public and Dev editions.
- Registers a standard audio format recognition adapter into AudioAdapterRegistry.
- Exposes a Workflow Studio node (`audio_spec_report`) that inspects real audio metadata
  and outputs a clean technical specification report (.txt).
"""

from __future__ import annotations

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
from app.services.audio_processor import probe_media

STANDARD_AUDIO_EXTS = (".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg", ".opus", ".aiff")


class StandardAudioFormatAdapter(AudioFormatAdapter):
    adapter_id = "std.audio.ffmpeg_container"
    display_name = "标准音频容器识别器 (FFprobe)"
    extensions = STANDARD_AUDIO_EXTS
    priority = 10
    is_authorized_decoder = False
    description = "识别 MP3 / WAV / FLAC / AAC / M4A / OGG / OPUS / AIFF 等常见未加密标准音频容器与编码规格"

    def can_handle(self, path: Path) -> bool:
        return path.suffix.lower() in self.extensions

    def probe(self, path: Path) -> Optional[AudioFormatProbeResult]:
        info = probe_media(path)
        ext = path.suffix.lower().lstrip(".")
        if not info and not self.can_handle(path):
            return None
        return AudioFormatProbeResult(
            recognized=True,
            format_id=ext or "audio",
            display_name=f"{ext.upper()} 标准音频",
            container=str(info.get("format") or ext),
            codec=str(info.get("audio_codec") or ext),
            sample_rate=int(info.get("sample_rate") or 0),
            channels=int(info.get("channels") or 0),
            bitrate=int(info.get("bitrate") or 0),
            duration=float(info.get("duration") or 0.0),
            requires_authorized_decoder=False,
            adapter_id=self.adapter_id,
            metadata={"standard_container": True},
        )


class StandardAudioInspectorPlugin(PluginBase):
    manifest = PluginManifest(
        id="std.audio.inspector",
        name="音频规格与标准适配",
        version="1.0.0",
        api_version=PLUGIN_API_VERSION,
        tier="standard",
        author="OmniToolbox Official",
        description="提供标准音频格式识别适配器，并向工作流工作室注册「音频规格检测报告」扩展节点。",
        capabilities=("audio_adapter", "workflow_node"),
        workflow_nodes=(
            PluginWorkflowNodeSpec(
                node_key="audio_spec_report",
                title="音频规格检测报告",
                short_desc="分析采样率、声道、码率与容器格式并生成规格报告",
                input_type="audio",
                output_type="any",
                multi_input=True,
                icon_name="plug",
                default_params={
                    "includeFileSize": True,
                },
                fields=[
                    {
                        "key": "includeFileSize",
                        "label": "包含文件体积统计",
                        "type": "toggle",
                    }
                ],
            ),
        ),
    )

    def on_load(self, ctx: PluginContext) -> None:
        ctx.audio_adapters.register(self.manifest.id, StandardAudioFormatAdapter())

    def execute_workflow_node(
        self,
        node_key: str,
        queue: TaskQueue,
        task: TaskRecord,
        input_paths: List[Path],
        params: Dict[str, Any],
        output_path: Path,
    ) -> Path:
        if node_key != "audio_spec_report":
            raise ValueError(f"未知插件节点: {node_key}")
        include_size = bool(params.get("includeFileSize", True))
        lines: List[str] = [
            "=== OmniToolbox 音频规格检测报告 ===",
            f"检测文件数：{len(input_paths)}",
            "",
        ]
        total = max(len(input_paths), 1)
        for idx, path in enumerate(input_paths):
            queue.check_cancelled(task)
            info = probe_media(path)
            lines.append(f"[{idx + 1}] {path.name}")
            if include_size and path.exists():
                mb = path.stat().st_size / (1024 * 1024)
                lines.append(f"  文件体积：{mb:.2f} MB ({path.stat().st_size} bytes)")
            lines.append(f"  封装格式：{info.get('format') or path.suffix.lstrip('.') or '未知'}")
            lines.append(f"  音频编码：{info.get('audio_codec') or '未知'}")
            lines.append(f"  采样率：{info.get('sample_rate') or 0} Hz")
            lines.append(f"  声道数：{info.get('channels') or 0}")
            kbps = round(int(info.get("bitrate") or 0) / 1000)
            lines.append(f"  码率：{kbps} kbps")
            dur = float(info.get("duration") or 0.0)
            lines.append(f"  时长：{dur:.2f} 秒")
            lines.append("")
            queue.update(
                task.task_id,
                progress=15.0 + 75.0 * (idx + 1) / total,
                message=f"正在分析音频规格 {idx + 1}/{total}...",
            )

        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text("\n".join(lines).strip() + "\n", encoding="utf-8")
        queue.update(task.task_id, progress=96.0, message="音频规格检测报告生成完成")
        return output_path
