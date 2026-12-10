/**
 * Helpers for reliable external file drag-and-drop and clipboard paste across
 * Windows sources (WeChat, File Explorer, screenshots, browsers).
 */

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/pjpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/bmp": "bmp",
  "image/gif": "gif",
  "image/x-icon": "ico",
  "application/pdf": "pdf",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
  "audio/aac": "aac",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/x-matroska": "mkv",
  "video/webm": "webm",
  "video/x-msvideo": "avi",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-excel": "xls",
};

/**
 * Normalize extensionless MIME files (e.g. clipboard/WeChat images) and Windows `.jfif`
 * files so downstream validation and backend encoders treat them seamlessly.
 */
export function normalizeDroppedFile(file: File, index = 0): File {
  const rawName = (file.name || "").trim();
  const hasDot = rawName.includes(".");
  const rawExt = hasDot ? (rawName.split(".").pop()?.toLowerCase() || "") : "";

  if (rawExt === "jfif") {
    const stem = rawName.slice(0, -".jfif".length) || `image_${index + 1}`;
    try {
      return new File([file], `${stem}.jpg`, {
        type: file.type || "image/jpeg",
        lastModified: file.lastModified || Date.now(),
      });
    } catch {
      return file;
    }
  }

  if (!rawExt) {
    const inferredExt = MIME_TO_EXT[(file.type || "").toLowerCase()];
    if (inferredExt) {
      const base = rawName || `pasted_${Date.now()}_${index + 1}`;
      try {
        return new File([file], `${base}.${inferredExt}`, {
          type: file.type,
          lastModified: file.lastModified || Date.now(),
        });
      } catch {
        return file;
      }
    }
  }

  return file;
}

export function extractFilesFromDataTransfer(
  dataTransfer: Pick<DataTransfer, "files" | "items"> | null | undefined,
): File[] {
  if (!dataTransfer) return [];
  const raw: File[] = [];

  if (dataTransfer.files && dataTransfer.files.length > 0) {
    for (let i = 0; i < dataTransfer.files.length; i += 1) {
      const f = dataTransfer.files[i];
      if (f) raw.push(f);
    }
  } else if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (let i = 0; i < dataTransfer.items.length; i += 1) {
      const item = dataTransfer.items[i];
      if (item && item.kind === "file") {
        const f = item.getAsFile();
        if (f) raw.push(f);
      }
    }
  }

  return raw.map((f, idx) => normalizeDroppedFile(f, idx));
}

export function getCanonicalFileExtension(file: Pick<File, "name" | "type">): string {
  const name = (file.name || "").trim();
  const ext = name.includes(".") ? (name.split(".").pop()?.toLowerCase() || "") : "";
  if (ext === "jfif") return "jpg";
  if (ext) return ext;
  return MIME_TO_EXT[(file.type || "").toLowerCase()] || "";
}

export function isExtensionAllowed(
  ext: string,
  allowedExtSet: Set<string> | null,
): boolean {
  if (!allowedExtSet) return true;
  if (allowedExtSet.has(ext)) return true;
  if (ext === "jfif" && (allowedExtSet.has("jpg") || allowedExtSet.has("jpeg"))) {
    return true;
  }
  if (ext === "jpeg" && allowedExtSet.has("jpg")) return true;
  if (ext === "jpg" && allowedExtSet.has("jpeg")) return true;
  return false;
}
