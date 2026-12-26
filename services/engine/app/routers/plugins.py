"""Plugin management, audio adapter inspection, and plugin workflow node execution routes."""

from __future__ import annotations

from typing import Any, Dict, List

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.core.config import config, derived_filename
from app.core.task_queue import TaskRecord, task_queue
from app.plugins.audio_ext import audio_adapter_registry
from app.plugins.base import PLUGIN_API_VERSION
from app.plugins.manager import plugin_manager
from app.routers.files import clean_stem, resolve_file

router = APIRouter(prefix="/api/v1/plugins", tags=["plugins"])


@router.get("")
def list_plugins():
    plugins = plugin_manager.list_plugins()
    ed = plugin_manager.edition
    if config.is_cloud_mode:
        return {
            "edition": "cloud",
            "locked": True,
            "allow_local_plugins": False,
            "allow_dev_tools": False,
            "api_version": PLUGIN_API_VERSION,
            "local_plugins_dir": None,
            "plugins": plugins,
            "audio_adapters": audio_adapter_registry.list_adapters(),
            "workflow_nodes": plugin_manager.list_active_workflow_nodes(),
        }
    return {
        "edition": ed.edition,
        "locked": ed.locked,
        "allow_local_plugins": ed.allow_local_plugins,
        "allow_dev_tools": ed.allow_dev_tools,
        "api_version": PLUGIN_API_VERSION,
        "local_plugins_dir": str(plugin_manager.local_plugins_dir) if ed.allow_local_plugins else None,
        "plugins": plugins,
        "audio_adapters": audio_adapter_registry.list_adapters(),
        "workflow_nodes": plugin_manager.list_active_workflow_nodes(),
    }


@router.post("/{plugin_id}/enable")
def enable_plugin(plugin_id: str):
    if config.is_cloud_mode:
        raise HTTPException(status_code=403, detail="云端部署模式禁止修改服务端插件状态")
    try:
        entry = plugin_manager.load_plugin(plugin_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {
        "plugin": entry.to_dict(),
        "audio_adapters": audio_adapter_registry.list_adapters(),
        "workflow_nodes": plugin_manager.list_active_workflow_nodes(),
    }


@router.post("/{plugin_id}/disable")
def disable_plugin(plugin_id: str):
    if config.is_cloud_mode:
        raise HTTPException(status_code=403, detail="云端部署模式禁止修改服务端插件状态")
    try:
        entry = plugin_manager.unload_plugin(plugin_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {
        "plugin": entry.to_dict(),
        "audio_adapters": audio_adapter_registry.list_adapters(),
        "workflow_nodes": plugin_manager.list_active_workflow_nodes(),
    }


@router.post("/reload")
def reload_local_plugins():
    if config.is_cloud_mode:
        raise HTTPException(status_code=403, detail="云端部署模式禁止重载本地插件")
    try:
        plugins = plugin_manager.reload_local_plugins()
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    return {
        "plugins": plugins,
        "audio_adapters": audio_adapter_registry.list_adapters(),
        "workflow_nodes": plugin_manager.list_active_workflow_nodes(),
    }


@router.get("/diagnostics")
def plugin_diagnostics():
    if config.is_cloud_mode:
        raise HTTPException(status_code=403, detail="云端部署模式不开放服务端插件诊断接口")
    try:
        return plugin_manager.get_diagnostics_snapshot()
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc


class ExecutePluginWorkflowNodeReq(BaseModel):
    node_kind: str
    file_ids: List[str] = Field(default_factory=list)
    params: Dict[str, Any] = Field(default_factory=dict)


@router.post("/workflow/execute")
def execute_plugin_workflow_node(req: ExecutePluginWorkflowNodeReq):
    if not req.file_ids:
        raise HTTPException(status_code=400, detail="请至少提供 1 个输入文件")
    try:
        entry, spec = plugin_manager.resolve_workflow_node(req.node_kind)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    srcs = [resolve_file(fid) for fid in req.file_ids]
    in_size = sum(s.stat().st_size for s in srcs)
    first_stem = clean_stem(srcs[0], req.file_ids[0])
    out_name = derived_filename(first_stem, f"_{spec.node_key}.txt")
    out_path = config.output_file(out_name)
    task = task_queue.prepare_task(
        f"plugin_{spec.node_key}",
        f"{spec.title}: {first_stem}",
        out_path,
        out_name,
        in_size,
    )
    task.meta["plugin_id"] = entry.manifest.id
    task.meta["plugin_version"] = entry.manifest.version

    def _job(t: TaskRecord, o):
        plugin_manager.execute_workflow_node_isolated(
            req.node_kind,
            task_queue,
            t,
            srcs,
            req.params,
            o,
        )

    task_queue.submit(task, _job)
    return {"tasks": [task.to_dict()]}
