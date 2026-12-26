/**
 * Shared client-side inline validation helpers for timecodes, page ranges, and pixel dimensions.
 */

export function parseTimecodeSec(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  // Pure seconds (e.g. "90" or "12.5")
  if (/^\d+(\.\d+)?$/.test(s)) {
    const val = Number.parseFloat(s);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }
  const parts = s.split(":");
  if (parts.length !== 2 && parts.length !== 3) return null;
  if (!parts.every((p, idx) => (idx === parts.length - 1 ? /^\d{1,2}(\.\d+)?$/.test(p) : /^\d{1,3}$/.test(p)))) {
    return null;
  }
  const nums = parts.map((p) => Number.parseFloat(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    const [m, sec] = nums;
    if (sec >= 60) return null;
    return m * 60 + sec;
  }
  const [h, m, sec] = nums;
  if (m >= 60 || sec >= 60) return null;
  return h * 3600 + m * 60 + sec;
}

export function validateTimeRange(
  startRaw: string,
  endRaw: string,
): { startError?: string; endError?: string; message?: string } {
  const sTrim = startRaw.trim();
  const eTrim = endRaw.trim();
  const startSec = sTrim ? parseTimecodeSec(sTrim) : 0;
  if (sTrim && startSec === null) {
    return {
      startError: "格式须为 HH:MM:SS 或 MM:SS",
      message: "起点时间格式无效（示例：00:00:15 或 01:30）",
    };
  }
  if (!eTrim) return {};
  const endSec = parseTimecodeSec(eTrim);
  if (endSec === null) {
    return {
      endError: "格式须为 HH:MM:SS 或 MM:SS",
      message: "终点时间格式无效（示例：00:01:30，留空表示至结尾）",
    };
  }
  if ((startSec ?? 0) >= endSec) {
    return {
      endError: "终点须晚于起点",
      message: "终点时间必须晚于起点时间",
    };
  }
  return {};
}

export function validatePageRanges(
  spec: string,
  totalPages?: number,
): { valid: boolean; error?: string } {
  const trimmed = spec.trim();
  if (!trimmed) return { valid: true };
  const parts = trimmed.replace(/，/g, ",").split(",");
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    if (part.includes("-")) {
      const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (!m) {
        return { valid: false, error: `页码区间「${part}」格式无效，请使用如 1-3, 5` };
      }
      const a = Number.parseInt(m[1], 10);
      const b = Number.parseInt(m[2], 10);
      if (a < 1 || b < 1) {
        return { valid: false, error: "页码必须从 1 开始" };
      }
      if (a > b) {
        return { valid: false, error: `页码区间「${part}」起始页不能大于结束页` };
      }
      if (totalPages && totalPages > 0 && b > totalPages) {
        return { valid: false, error: `页码 ${b} 超出当前文档总页数（共 ${totalPages} 页）` };
      }
    } else {
      if (!/^\d+$/.test(part)) {
        return { valid: false, error: `页码「${part}」格式无效，请输入数字或区间如 1-3, 5` };
      }
      const p = Number.parseInt(part, 10);
      if (p < 1) {
        return { valid: false, error: "页码必须从 1 开始" };
      }
      if (totalPages && totalPages > 0 && p > totalPages) {
        return { valid: false, error: `页码 ${p} 超出当前文档总页数（共 ${totalPages} 页）` };
      }
    }
  }
  return { valid: true };
}

export function validateExactResize(
  widthRaw: string,
  heightRaw: string,
): { widthError?: string; heightError?: string; message?: string } {
  const wTrim = widthRaw.trim();
  const hTrim = heightRaw.trim();
  if (!wTrim && !hTrim) {
    return {
      widthError: "请至少填写宽或高",
      message: "指定像素模式请至少输入目标宽度或高度（1–20000 px）",
    };
  }
  if (wTrim) {
    const w = Number(wTrim);
    if (!Number.isInteger(w) || w < 1 || w > 20000) {
      return {
        widthError: "需为 1–20000 整数",
        message: "目标宽度需为 1 到 20000 之间的正整数",
      };
    }
  }
  if (hTrim) {
    const h = Number(hTrim);
    if (!Number.isInteger(h) || h < 1 || h > 20000) {
      return {
        heightError: "需为 1–20000 整数",
        message: "目标高度需为 1 到 20000 之间的正整数",
      };
    }
  }
  return {};
}
