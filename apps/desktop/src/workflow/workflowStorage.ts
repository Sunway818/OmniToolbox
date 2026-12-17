import type { UploadedFile } from "../api/client";
import { computeAutoLayout } from "./layoutEngine";
import { BUILTIN_WORKFLOWS, NODE_DEF_MAP } from "./nodeRegistry";
import type {
  LayoutDirection,
  SavedWorkflow,
  StageGroupColor,
  WorkflowEdge,
  WorkflowNode,
  WorkflowStageGroup,
} from "./types";

const VALID_GROUP_COLORS = new Set<StageGroupColor>(["sage", "amber", "slate", "plum"]);

function sanitizeStageGroups(
  rawGroups: unknown,
  validNodeIds: Set<string>,
): WorkflowStageGroup[] {
  if (!Array.isArray(rawGroups)) return [];
  const seenIds = new Set<string>();
  const out: WorkflowStageGroup[] = [];
  for (const item of rawGroups) {
    if (!item || typeof item !== "object") continue;
    const g = item as Record<string, unknown>;
    const id = typeof g.id === "string" && g.id.trim() ? g.id.trim() : "";
    const title = typeof g.title === "string" && g.title.trim() ? g.title.trim() : "";
    const color =
      typeof g.color === "string" && VALID_GROUP_COLORS.has(g.color as StageGroupColor)
        ? (g.color as StageGroupColor)
        : "sage";
    const nodeIds = Array.isArray(g.nodeIds)
      ? Array.from(
          new Set(
            g.nodeIds.filter(
              (nid): nid is string => typeof nid === "string" && validNodeIds.has(nid),
            ),
          ),
        )
      : [];
    if (!id || !title || nodeIds.length === 0 || seenIds.has(id)) continue;
    seenIds.add(id);
    out.push({ id, title, color, nodeIds });
  }
  return out;
}

export const WORKFLOW_STORAGE_KEY = "omni_saved_workflows_v7";
export const LEGACY_WORKFLOW_STORAGE_KEYS = [
  "omni_saved_workflows_v6",
  "omni_saved_workflows_v5",
  "omni_saved_workflows_v4",
] as const;

/** Keys that MUST NEVER be persisted to localStorage (kept strictly in session memory). */
export const SECRET_PARAM_KEYS = new Set<string>([
  "password",
  "ownerPassword",
  "userPassword",
  "user_password",
  "owner_password",
]);

function getAllowedParamKeys(kind: string): Set<string> {
  const def = NODE_DEF_MAP[kind];
  const allowed = new Set<string>();
  if (!def) return allowed;
  for (const field of def.fields) {
    if (field.type === "password" || SECRET_PARAM_KEYS.has(field.key)) continue;
    allowed.add(field.key);
  }
  if (kind === "file_input") {
    allowed.add("uploadedFiles");
  }
  if (kind === "image_watermark" || kind === "pdf_watermark") {
    allowed.add("watermarkLogo");
  }
  return allowed;
}

function sanitizeUploadedFileRecord(raw: unknown): UploadedFile | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.file_id !== "string" || !obj.file_id.trim()) return null;
  if (typeof obj.name !== "string" || !obj.name.trim()) return null;
  const rawMeta =
    obj.meta && typeof obj.meta === "object"
      ? (obj.meta as Record<string, unknown>)
      : {};
  const ext =
    typeof rawMeta.ext === "string"
      ? rawMeta.ext
      : obj.name.includes(".")
        ? `.${obj.name.split(".").pop()?.toLowerCase() || ""}`
        : "";
  const cleanMeta: UploadedFile["meta"] = {
    size_bytes: typeof rawMeta.size_bytes === "number" ? rawMeta.size_bytes : 0,
    ext,
  };
  if (typeof rawMeta.pages === "number") cleanMeta.pages = rawMeta.pages;
  if (typeof rawMeta.encrypted === "boolean") cleanMeta.encrypted = rawMeta.encrypted;
  if (typeof rawMeta.needs_password === "boolean") {
    cleanMeta.needs_password = rawMeta.needs_password;
  }
  if (typeof rawMeta.permissions_locked === "boolean") {
    cleanMeta.permissions_locked = rawMeta.permissions_locked;
  }
  if (typeof rawMeta.width === "number") cleanMeta.width = rawMeta.width;
  if (typeof rawMeta.height === "number") cleanMeta.height = rawMeta.height;
  if (rawMeta.media && typeof rawMeta.media === "object") {
    cleanMeta.media = { ...(rawMeta.media as UploadedFile["meta"]["media"]) };
  }
  const clean: UploadedFile = {
    file_id: obj.file_id,
    name: obj.name,
    meta: cleanMeta,
  };
  if (typeof obj.path === "string" && obj.path.trim()) {
    clean.path = obj.path;
  }
  return clean;
}

export function sanitizeParamsForPersistence(
  kind: string,
  rawParams: unknown,
): { params: Record<string, unknown>; hadSecrets: boolean } {
  const def = NODE_DEF_MAP[kind];
  const allowedKeys = getAllowedParamKeys(kind);
  const src =
    rawParams && typeof rawParams === "object"
      ? (rawParams as Record<string, unknown>)
      : {};

  let hadSecrets = false;
  for (const key of Object.keys(src)) {
    if (SECRET_PARAM_KEYS.has(key)) {
      const val = src[key];
      if (typeof val === "string" ? val.length > 0 : val != null) {
        hadSecrets = true;
      }
    }
  }

  const out: Record<string, unknown> = {};
  if (def?.defaultParams) {
    for (const [k, v] of Object.entries(def.defaultParams)) {
      if (allowedKeys.has(k) && !SECRET_PARAM_KEYS.has(k)) {
        out[k] = v;
      }
    }
  }

  for (const [key, value] of Object.entries(src)) {
    if (SECRET_PARAM_KEYS.has(key) || !allowedKeys.has(key)) continue;
    if (key === "uploadedFiles") {
      if (Array.isArray(value)) {
        out[key] = value
          .map(sanitizeUploadedFileRecord)
          .filter((item): item is UploadedFile => item !== null);
      } else {
        out[key] = [];
      }
    } else if (key === "watermarkLogo") {
      out[key] = sanitizeUploadedFileRecord(value) ?? undefined;
    } else if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      out[key] = value;
    }
  }

  return { params: out, hadSecrets };
}

export function sanitizeNodeForPersistence(
  raw: unknown,
): { node: WorkflowNode; hadSecrets: boolean } | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || !obj.id.trim()) return null;
  if (!obj.data || typeof obj.data !== "object") return null;

  const dataObj = obj.data as Record<string, unknown>;
  const kind = typeof dataObj.kind === "string" ? dataObj.kind : "";
  const def = NODE_DEF_MAP[kind];
  if (!def) return null;

  const posObj =
    obj.position && typeof obj.position === "object"
      ? (obj.position as Record<string, unknown>)
      : {};
  const x = typeof posObj.x === "number" && Number.isFinite(posObj.x) ? posObj.x : 0;
  const y = typeof posObj.y === "number" && Number.isFinite(posObj.y) ? posObj.y : 0;

  const label =
    typeof dataObj.label === "string" && dataObj.label.trim()
      ? dataObj.label
      : def.title;

  const { params, hadSecrets } = sanitizeParamsForPersistence(kind, dataObj.params);

  const node: WorkflowNode = {
    id: obj.id,
    type: "atelier",
    position: { x, y },
    data: {
      kind,
      label,
      params,
      ...(typeof dataObj.disabled === "boolean" ? { disabled: dataObj.disabled } : {}),
      ...(typeof dataObj.notes === "string" && dataObj.notes ? { notes: dataObj.notes } : {}),
    },
  };
  return { node, hadSecrets };
}

export function sanitizeWorkflowRecord(
  raw: unknown,
  autoLayoutIfMissingDir = false,
): { workflow: SavedWorkflow; hadSecrets: boolean; changed: boolean } | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || !obj.id.trim()) return null;
  if (typeof obj.name !== "string" || !obj.name.trim()) return null;
  if (!Array.isArray(obj.nodes) || !Array.isArray(obj.edges)) return null;

  let hadSecrets = false;
  let changed = false;
  const seenNodeIds = new Set<string>();
  const validNodes: WorkflowNode[] = [];

  for (const rawNode of obj.nodes) {
    const res = sanitizeNodeForPersistence(rawNode);
    if (!res) {
      changed = true;
      continue;
    }
    if (seenNodeIds.has(res.node.id)) {
      changed = true;
      continue;
    }
    seenNodeIds.add(res.node.id);
    if (res.hadSecrets) hadSecrets = true;
    validNodes.push(res.node);
  }

  if (validNodes.length === 0) return null;

  const seenEdgeIds = new Set<string>();
  const validEdges: WorkflowEdge[] = [];
  for (const rawEdge of obj.edges) {
    if (!rawEdge || typeof rawEdge !== "object") {
      changed = true;
      continue;
    }
    const e = rawEdge as Record<string, unknown>;
    const id = typeof e.id === "string" && e.id.trim() ? e.id : "";
    const source = typeof e.source === "string" ? e.source : "";
    const target = typeof e.target === "string" ? e.target : "";
    if (!id || !seenNodeIds.has(source) || !seenNodeIds.has(target) || source === target) {
      changed = true;
      continue;
    }
    if (seenEdgeIds.has(id)) {
      changed = true;
      continue;
    }
    seenEdgeIds.add(id);
    validEdges.push({
      id,
      source,
      target,
      ...(typeof e.sourceHandle === "string" ? { sourceHandle: e.sourceHandle } : {}),
      ...(typeof e.targetHandle === "string" ? { targetHandle: e.targetHandle } : {}),
    });
  }

  const rawDir = obj.layoutDirection;
  const hasDir = rawDir === "TB" || rawDir === "LR";
  const layoutDirection: LayoutDirection = hasDir ? rawDir : "TB";
  const finalNodes =
    autoLayoutIfMissingDir && !hasDir
      ? computeAutoLayout(validNodes, validEdges, "TB")
      : validNodes;

  const validGroups = sanitizeStageGroups(obj.groups, seenNodeIds);

  const workflow: SavedWorkflow = {
    id: obj.id,
    name: obj.name.trim(),
    description: typeof obj.description === "string" ? obj.description : "",
    layoutDirection,
    updatedAt:
      typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt)
        ? obj.updatedAt
        : Date.now(),
    ...(obj.builtIn === true ? { builtIn: true } : {}),
    ...(obj.starter === true ? { starter: true } : {}),
    nodes: finalNodes,
    edges: validEdges,
    ...(validGroups.length > 0 ? { groups: validGroups } : {}),
  };

  return { workflow, hadSecrets, changed: changed || hadSecrets };
}

export const WORKFLOW_EXPORT_SCHEMA = "omni-workflow/v1";

/**
 * Serialize a workflow into a shareable JSON string.
 * Strictly strips ALL secrets (passwords) AND local machine file bindings
 * (`uploadedFiles`, `watermarkLogo` paths/file_ids) so shared templates are clean and safe.
 */
export function exportWorkflowToJson(wf: SavedWorkflow): string {
  const sanitized = sanitizeWorkflowRecord(wf, false);
  const base = sanitized ? sanitized.workflow : wf;
  const shareableNodes = base.nodes.map((node) => {
    const cleanParams = { ...(node.data.params || {}) };
    if (node.data.kind === "file_input") {
      delete cleanParams.uploadedFiles;
      cleanParams.sampleFiles = "";
    }
    if (node.data.kind === "image_watermark" || node.data.kind === "pdf_watermark") {
      delete cleanParams.watermarkLogo;
    }
    for (const secretKey of SECRET_PARAM_KEYS) {
      delete cleanParams[secretKey];
    }
    return {
      ...node,
      selected: false,
      data: {
        ...node.data,
        params: cleanParams,
      },
    };
  });

  const payload = {
    schema: WORKFLOW_EXPORT_SCHEMA,
    exportedAt: new Date().toISOString(),
    workflow: {
      name: base.name,
      description: base.description || "",
      layoutDirection: base.layoutDirection || "TB",
      nodes: shareableNodes,
      edges: base.edges,
      ...(base.groups && base.groups.length > 0 ? { groups: base.groups } : {}),
    },
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

export type WorkflowImportResult =
  | { ok: true; workflow: SavedWorkflow; skippedNodes: number }
  | { ok: false; error: string };

/**
 * Parse and validate an imported workflow JSON file (supports both wrapped
 * `omni-workflow/v1` payloads and raw `SavedWorkflow` JSON objects).
 * Strips any secrets/foreign file_ids and guarantees a collision-free workflow ID.
 */
export function importWorkflowFromJson(
  rawText: string,
  existingIds: Iterable<string> = [],
): WorkflowImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "JSON 格式无效，请检查文件内容是否完整" };
  }
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "文件内容不是有效的工作流对象" };
  }

  const root = parsed as Record<string, unknown>;
  const candidate =
    root.workflow && typeof root.workflow === "object"
      ? (root.workflow as Record<string, unknown>)
      : root;

  if (!Array.isArray(candidate.nodes) || candidate.nodes.length === 0) {
    return { ok: false, error: "导入的工作流缺少有效节点列表" };
  }

  const existingSet = new Set(existingIds);
  const rawId =
    typeof candidate.id === "string" && candidate.id.trim()
      ? candidate.id.trim()
      : `wf_imp_${Date.now().toString(36)}`;
  let finalId = rawId;
  if (existingSet.has(finalId) || finalId.startsWith("tpl_")) {
    finalId = `wf_imp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  const rawName =
    typeof candidate.name === "string" && candidate.name.trim()
      ? candidate.name.trim()
      : "导入的工作流";

  const rawNodeCount = candidate.nodes.length;
  const sanitized = sanitizeWorkflowRecord(
    {
      ...candidate,
      id: finalId,
      name: rawName,
      builtIn: false,
      starter: false,
      updatedAt: Date.now(),
      edges: Array.isArray(candidate.edges) ? candidate.edges : [],
    },
    true,
  );
  if (!sanitized) {
    return {
      ok: false,
      error: "工作流中没有当前版本支持的节点（可能来自不兼容的插件或版本）",
    };
  }

  // Strip foreign machine file_ids/paths on import so user imports fresh local files cleanly
  const cleanNodes = sanitized.workflow.nodes.map((node) => {
    const cleanParams = { ...(node.data.params || {}) };
    if (node.data.kind === "file_input") {
      delete cleanParams.uploadedFiles;
      cleanParams.sampleFiles = "";
    }
    if (node.data.kind === "image_watermark" || node.data.kind === "pdf_watermark") {
      delete cleanParams.watermarkLogo;
    }
    return {
      ...node,
      data: {
        ...node.data,
        params: cleanParams,
      },
    };
  });

  return {
    ok: true,
    workflow: {
      ...sanitized.workflow,
      builtIn: false,
      nodes: cleanNodes,
    },
    skippedNodes: Math.max(0, rawNodeCount - cleanNodes.length),
  };
}

export function sanitizeWorkflowListForStorage(list: SavedWorkflow[]): SavedWorkflow[] {
  const seenIds = new Set<string>();
  const out: SavedWorkflow[] = [];
  for (const item of list) {
    const res = sanitizeWorkflowRecord(item, false);
    if (!res || seenIds.has(res.workflow.id)) continue;
    seenIds.add(res.workflow.id);
    out.push(res.workflow);
  }
  return out;
}

export function saveWorkflowsToStorage(
  storage: Pick<Storage, "setItem">,
  workflows: SavedWorkflow[],
): SavedWorkflow[] {
  const sanitized = sanitizeWorkflowListForStorage(workflows);
  storage.setItem(WORKFLOW_STORAGE_KEY, JSON.stringify(sanitized));
  return sanitized;
}

type WorkflowStorage = Pick<Storage, "getItem" | "setItem">;

function scrubLegacyPasswords(storage: WorkflowStorage): void {
  for (const key of LEGACY_WORKFLOW_STORAGE_KEYS) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const records = JSON.parse(raw);
      if (!Array.isArray(records)) continue;
      let changed = false;
      for (const record of records) {
        if (!Array.isArray(record?.nodes)) continue;
        for (const node of record.nodes) {
          const params = node?.data?.params;
          if (!params || typeof params !== "object") continue;
          for (const secret of SECRET_PARAM_KEYS) {
            if (Object.prototype.hasOwnProperty.call(params, secret)) {
              delete params[secret];
              changed = true;
            }
          }
        }
      }
      if (changed) storage.setItem(key, JSON.stringify(records));
    } catch {
      // Keep unreadable or unwritable backups intact. Retry on the next load.
    }
  }
}

/**
 * Load workflows from v7 or migrate record-by-record from v6/v5/v4.
 * - Isolates bad JSON or corrupted individual records so valid user workflows are never lost.
 * - Immediately strips any persisted plaintext secrets and rewrites v7 storage in place.
 */
export function loadAndMigrateWorkflows(
  storage: Pick<Storage, "getItem" | "setItem">,
): SavedWorkflow[] {
  let needsRewrite = false;
  const recovered: SavedWorkflow[] = [];
  const seenIds = new Set<string>();

  // 1. Try current v7 key record-by-record
  try {
    const rawV7 = storage.getItem(WORKFLOW_STORAGE_KEY);
    if (rawV7) {
      const parsed = JSON.parse(rawV7);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          try {
            const res = sanitizeWorkflowRecord(item, false);
            if (!res) {
              needsRewrite = true;
              continue;
            }
            if (res.hadSecrets || res.changed) needsRewrite = true;
            if (!seenIds.has(res.workflow.id)) {
              seenIds.add(res.workflow.id);
              recovered.push(res.workflow);
            }
          } catch {
            needsRewrite = true;
          }
        }
      } else {
        needsRewrite = true;
      }
    }
  } catch {
    // Corrupted v7 JSON — fall through to recover from legacy keys & built-ins
    needsRewrite = true;
  }

  // 2. If no v7 workflows recovered (or migrating legacy custom workflows), scan v6/v5/v4 individually
  if (recovered.length === 0) {
    let hasLegacy = false;
    const customRecovered: SavedWorkflow[] = [];
    const customIds = new Set<string>();
    for (const legacyKey of LEGACY_WORKFLOW_STORAGE_KEYS) {
      try {
        const legacyRaw = storage.getItem(legacyKey);
        if (!legacyRaw) continue;
        hasLegacy = true;
        const legacyParsed = JSON.parse(legacyRaw);
        if (!Array.isArray(legacyParsed)) continue;
        for (const item of legacyParsed) {
          try {
            if (item && typeof item === "object" && (item as Record<string, unknown>).builtIn === true) {
              continue;
            }
            const res = sanitizeWorkflowRecord(item, true);
            if (!res) continue;
            if (!customIds.has(res.workflow.id)) {
              customIds.add(res.workflow.id);
              customRecovered.push(res.workflow);
            }
          } catch {
            // Isolate single broken legacy record
          }
        }
      } catch {
        // Isolate single broken legacy version key and keep scanning older versions
      }
    }

    const builtIns = sanitizeWorkflowListForStorage(BUILTIN_WORKFLOWS);
    const merged = [
      ...builtIns,
      ...customRecovered.filter((w) => !builtIns.some((b) => b.id === w.id)),
    ];
    if (hasLegacy || needsRewrite) {
      try {
        saveWorkflowsToStorage(storage, merged);
        scrubLegacyPasswords(storage);
      } catch {
        // ignore storage quota errors
      }
    }
    return merged;
  }

  // Ensure any scrubbed secrets or dropped broken records in v7 are persisted back cleanly
  if (needsRewrite) {
    try {
      saveWorkflowsToStorage(storage, recovered);
    } catch {
      return recovered; // Preserve backups until v7 can be written.
    }
  }
  scrubLegacyPasswords(storage);
  return recovered;
}
