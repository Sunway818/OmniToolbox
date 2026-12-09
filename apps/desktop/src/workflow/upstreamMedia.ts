import type { UploadedFile } from "../api/client";
import type {
  NodeExecutionRuntime,
  WorkflowEdge,
  WorkflowNode,
} from "./types";
import {
  AUDIO_MEDIA_EXTS,
  isPlayableAudioOrVideo,
  isVideoFile,
  VIDEO_MEDIA_EXTS,
} from "./mediaTypes";
import { getUploadedFilesFromNode } from "./validation";

export {
  AUDIO_MEDIA_EXTS,
  isPlayableAudioOrVideo,
  isVideoFile,
  VIDEO_MEDIA_EXTS,
};

/** Node kinds that keep 1:1 timestamps relative to their upstream media source. */
const TIMELINE_PRESERVING_KINDS = new Set([
  "audio_extract",
  "audio_convert",
  "audio_transcode",
  "audio_compress",
  "audio_enhance",
  "video_compress",
  "video_convert",
]);

/** Node kinds that alter total duration or timestamps relative to their upstream input. */
const TIMELINE_ALTERING_KINDS = new Set([
  "audio_concat",
  "audio_trim",
  "video_trim",
]);

export interface UpstreamMediaResolution {
  files: UploadedFile[];
  sourceNodeId?: string;
  sourceNodeLabel?: string;
  /**
   * - "direct": direct upstream already produced real audio/media (or is a file_input with uploaded files)
   * - "ancestor-same-timeline": backtracked past unexecuted timeline-preserving node(s) (e.g. audio_extract) to uploaded video/audio
   * - "ancestor-altered": unexecuted timeline-altering node(s) (e.g. audio_concat/audio_trim) sit in between; exact audio requires running upstream
   * - "none": no playable upstream media has been uploaded yet
   */
  mode: "direct" | "ancestor-same-timeline" | "ancestor-altered" | "none";
  /** Unexecuted ancestor node IDs that sit strictly before targetNodeId */
  pendingUpstreamIds: string[];
  /** True when every ancestor file_input has at least one uploaded file */
  canRunUpstream: boolean;
  /** Helpful name of the timeline-altering node if mode === "ancestor-altered" */
  alteringNodeLabel?: string;
  /** First upstream file_input missing files, so the user can jump straight to it */
  missingInputNodeId?: string;
  missingInputNodeLabel?: string;
}

/** Collect all strict upstream ancestor node IDs feeding into targetNodeId. */
export function getAncestorNodeIds(
  targetNodeId: string,
  edges: WorkflowEdge[],
): Set<string> {
  const ancestors = new Set<string>();
  const queue = [targetNodeId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const e of edges) {
      if (e.target === curr && !ancestors.has(e.source) && e.source !== targetNodeId) {
        ancestors.add(e.source);
        queue.push(e.source);
      }
    }
  }
  return ancestors;
}

/**
 * Resolve the best playable upstream audio/video media for a trim/audio node,
 * supporting direct upstream outputs, ancestor backtracking across timeline-preserving
 * nodes (like Video -> Extract Audio -> Trim), and detection of unexecuted timeline-altering
 * nodes (like Concat -> Trim) that warrant pre-running upstream.
 */
export function resolveUpstreamPlayableMedia(
  targetNodeId: string,
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  runtimeMap: Record<string, NodeExecutionRuntime>,
): UpstreamMediaResolution {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const ancestors = getAncestorNodeIds(targetNodeId, edges);

  // Check ancestor file_inputs to know if upstream can be pre-run
  let missingInputNodeId: string | undefined;
  let missingInputNodeLabel: string | undefined;
  let hasAnyInputRoot = false;
  const pendingUpstreamIds: string[] = [];

  for (const aid of ancestors) {
    const an = nodeMap.get(aid);
    if (!an || an.data.disabled) continue;
    if (an.data.kind === "file_input") {
      hasAnyInputRoot = true;
      const uploaded = getUploadedFilesFromNode(an);
      if (uploaded.length === 0 && !missingInputNodeId) {
        missingInputNodeId = an.id;
        missingInputNodeLabel = an.data.label || "文件导入";
      }
    }
    const rt = runtimeMap[aid];
    if (!rt || rt.state !== "success" || !rt.outputs || rt.outputs.length === 0) {
      pendingUpstreamIds.push(aid);
    }
  }

  const canRunUpstream =
    hasAnyInputRoot && !missingInputNodeId && pendingUpstreamIds.length > 0;

  // 1. Direct incoming edges first
  const directEdges = edges.filter((e) => e.target === targetNodeId);
  const directFiles: UploadedFile[] = [];
  let directSourceId: string | undefined;
  let directSourceLabel: string | undefined;

  for (const e of directEdges) {
    const src = nodeMap.get(e.source);
    if (!src || src.data.disabled) continue;
    const rtOuts = (runtimeMap[e.source]?.outputs || []).filter(
      isPlayableAudioOrVideo,
    );
    if (rtOuts.length > 0) {
      directFiles.push(...rtOuts);
      if (!directSourceId) {
        directSourceId = src.id;
        directSourceLabel = src.data.label || src.id;
      }
      continue;
    }
    if (src.data.kind === "file_input") {
      const uploaded = getUploadedFilesFromNode(src).filter(
        isPlayableAudioOrVideo,
      );
      if (uploaded.length > 0) {
        directFiles.push(...uploaded);
        if (!directSourceId) {
          directSourceId = src.id;
          directSourceLabel = src.data.label || "文件导入";
        }
      }
    }
  }

  if (directFiles.length > 0) {
    return {
      files: directFiles,
      sourceNodeId: directSourceId,
      sourceNodeLabel: directSourceLabel,
      mode: "direct",
      pendingUpstreamIds: [],
      canRunUpstream: false,
      missingInputNodeId,
      missingInputNodeLabel,
    };
  }

  // 2. Backtrack upstream via BFS, tracking whether we crossed any unexecuted timeline-altering node
  interface QueueItem {
    nodeId: string;
    alteredBy?: string;
  }
  const visited = new Set<string>([targetNodeId]);
  const queue: QueueItem[] = [];
  for (const e of directEdges) {
    const src = nodeMap.get(e.source);
    if (!src || src.data.disabled || visited.has(src.id)) continue;
    visited.add(src.id);
    const alteredBy = TIMELINE_ALTERING_KINDS.has(src.data.kind)
      ? src.data.label || src.id
      : undefined;
    queue.push({ nodeId: src.id, alteredBy });
  }

  let bestAlteredMatch: {
    files: UploadedFile[];
    sourceNodeId: string;
    sourceNodeLabel: string;
    alteringNodeLabel: string;
  } | null = null;

  while (queue.length > 0) {
    const { nodeId, alteredBy } = queue.shift()!;
    const curr = nodeMap.get(nodeId);
    if (!curr || curr.data.disabled) continue;

    // Check if this ancestor already has usable media
    let playable: UploadedFile[] = (runtimeMap[nodeId]?.outputs || []).filter(
      isPlayableAudioOrVideo,
    );
    if (playable.length === 0 && curr.data.kind === "file_input") {
      playable = getUploadedFilesFromNode(curr).filter(isPlayableAudioOrVideo);
    }

    if (playable.length > 0) {
      if (!alteredBy) {
        return {
          files: playable,
          sourceNodeId: curr.id,
          sourceNodeLabel: curr.data.label || curr.id,
          mode: "ancestor-same-timeline",
          pendingUpstreamIds,
          canRunUpstream,
          missingInputNodeId,
          missingInputNodeLabel,
        };
      }
      if (!bestAlteredMatch) {
        bestAlteredMatch = {
          files: playable,
          sourceNodeId: curr.id,
          sourceNodeLabel: curr.data.label || curr.id,
          alteringNodeLabel: alteredBy,
        };
      }
      continue;
    }

    // Keep traversing further upstream
    const nextAltered =
      alteredBy ||
      (TIMELINE_ALTERING_KINDS.has(curr.data.kind)
        ? curr.data.label || curr.id
        : !TIMELINE_PRESERVING_KINDS.has(curr.data.kind) &&
            curr.data.kind !== "file_input"
          ? curr.data.label || curr.id
          : undefined);

    for (const e of edges) {
      if (e.target === nodeId && !visited.has(e.source)) {
        visited.add(e.source);
        queue.push({ nodeId: e.source, alteredBy: nextAltered });
      }
    }
  }

  if (bestAlteredMatch) {
    return {
      files: bestAlteredMatch.files,
      sourceNodeId: bestAlteredMatch.sourceNodeId,
      sourceNodeLabel: bestAlteredMatch.sourceNodeLabel,
      mode: "ancestor-altered",
      alteringNodeLabel: bestAlteredMatch.alteringNodeLabel,
      pendingUpstreamIds,
      canRunUpstream,
      missingInputNodeId,
      missingInputNodeLabel,
    };
  }

  return {
    files: [],
    mode: "none",
    pendingUpstreamIds,
    canRunUpstream,
    missingInputNodeId,
    missingInputNodeLabel,
  };
}
