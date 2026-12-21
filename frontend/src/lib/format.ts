export function formatPrice(val: number | null | undefined, decimals = 2): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  return val.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatInt(val: number | null | undefined): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  return Math.round(val).toLocaleString("en-US");
}

export function formatSignedInt(val: number | null | undefined): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  const r = Math.round(val);
  return `${r > 0 ? "+" : ""}${r.toLocaleString("en-US")}`;
}

export function formatSignedPct(val: number | null | undefined, decimals = 2): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(decimals)}%`;
}

export function formatSignedChange(val: number | null | undefined, decimals = 2): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

/**
 * Defensive compliance & consistency translator for action stances.
 * Never allows "買入" / "強力買進" / "賣出" even from legacy cached snapshots,
 * and downgrades optimistic stance when expected return is small or OOS edge is weak.
 */
export function sanitizeStanceLabel(
  code?: string | null,
  rawLabel?: string | null,
  expectedRetPct?: number | null,
  evidenceNoteZh?: string | null
): { code: string; label: string } {
  const c = (code ?? "HOLD").toUpperCase();
  const weakEdge =
    Boolean(evidenceNoteZh && (evidenceNoteZh.includes("未贏均線") || evidenceNoteZh.includes("不足"))) ||
    (typeof expectedRetPct === "number" && Math.abs(expectedRetPct) < 0.6);

  if (c === "BUY" || rawLabel === "買入" || rawLabel === "強力買進") {
    return weakEdge
      ? { code: "ACCUMULATE", label: "中性偏多（保守看待）" }
      : { code: "BUY", label: "偏多觀察" };
  }
  if (c === "ACCUMULATE" || rawLabel === "偏多布局" || rawLabel === "保守買入") {
    return { code: "ACCUMULATE", label: "中性偏多（保守看待）" };
  }
  if (c === "SELL" || rawLabel === "賣出" || rawLabel === "賣出避險") {
    return { code: "SELL", label: "偏空警戒" };
  }
  if (c === "REDUCE" || rawLabel === "逢高減碼") {
    return { code: "REDUCE", label: "防禦減碼觀察" };
  }
  return { code: "HOLD", label: "區間震盪觀察" };
}

/**
 * Cleans residual engineer tokens, English enum codes, missing commas in lot counts,
 * empty placeholder fragments like "(—%)", and double parentheses.
 */
export function sanitizeEngineerTextZh(raw: string | null | undefined): string {
  if (!raw) return "";
  let s = raw
    .replace(/HIGH_VOL_CHOP/g, "高波動區間震盪")
    .replace(/LOW_VOL_CONSOLIDATION/g, "平穩區間盤整")
    .replace(/BULL_TREND/g, "多頭上漲格局")
    .replace(/BEAR_TREND/g, "空頭回檔格局")
    .replace(/CONSOLIDATION/g, "區間盤整")
    .replace(/OLS\s*正交殘差/g, "扣除大盤後的獨立動能")
    .replace(/\(β=([+-]?\d+(?:\.\d+)?)\)/g, "（連動係數 $1）")
    .replace(/[，、·]?\s*(?:>?\s*400\s*張(?:以上)?大戶)\s*[（(][—\-]+%?[)）]/g, "")
    .replace(/）\s*\(/g, "・")
    .replace(/\)\s*\(/g, "・")
    .replace(/（([^）]+)）\s*（([^）]+)）/g, "（$1・$2）");

  // Add thousand-separators to raw 4+ digit lot counts like "-3455張" or "+54017張"
  s = s.replace(/([+-]?)(\d{4,})(\s*張)/g, (_m, sign: string, digits: string, unit: string) => {
    const formatted = Number(digits).toLocaleString("en-US");
    return `${sign}${formatted}${unit}`;
  });
  return s.trim();
}

export function formatDirectionZh(dir: string | null | undefined): string {
  const u = (dir ?? "").toUpperCase();
  if (u === "UP" || u === "BULLISH") return "看漲";
  if (u === "DOWN" || u === "BEARISH") return "看跌";
  if (u === "FLAT" || u === "NEUTRAL") return "盤整";
  return dir ?? "—";
}
