"use client";

import { sanitizeEngineerTextZh } from "@/lib/format";

import React, { useEffect, useRef, useState } from "react";
import { Clock } from "lucide-react";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import type { FactorItem, UIStateCode } from "@/lib/api";

export function CountUpNumber({
  value,
  decimals = 2,
  prefix = "",
  suffix = "",
  fallback = "—",
  className = "",
  formatThousands = false,
}: {
  value: number | null | undefined;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  fallback?: string;
  className?: string;
  formatThousands?: boolean;
}) {
  const { reducedMotion } = useTerminalPreferences();
  const [displayVal, setDisplayVal] = useState<number | null>(
    typeof value === "number" && !Number.isNaN(value) ? value : null
  );
  const prevRef = useRef<number>(
    typeof value === "number" && !Number.isNaN(value) ? value : 0
  );

  useEffect(() => {
    if (value == null || Number.isNaN(value)) {
      setDisplayVal(null);
      return;
    }
    if (reducedMotion) {
      prevRef.current = value;
      setDisplayVal(value);
      return;
    }
    const startVal = prevRef.current;
    const targetVal = value;
    if (Math.abs(targetVal - startVal) < 1e-6) {
      setDisplayVal(targetVal);
      return;
    }
    const duration = 560;
    const t0 = performance.now();
    let rafId = 0;

    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const cur = startVal + (targetVal - startVal) * eased;
      setDisplayVal(cur);
      if (p < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        prevRef.current = targetVal;
        setDisplayVal(targetVal);
      }
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [value, reducedMotion]);

  if (displayVal == null) {
    return <span className={className}>{fallback}</span>;
  }

  const formatted = formatThousands
    ? displayVal.toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : displayVal.toFixed(decimals);

  return (
    <span className={`num-mono ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

export function SkeletonBlock({ className = "h-5 w-24" }: { className?: string }) {
  return <div aria-hidden="true" className={`skeleton-shimmer rounded-lg ${className}`} />;
}

export function ChartLegend({
  showForecast = true,
  showSupportResistance = false,
}: {
  showForecast?: boolean;
  showSupportResistance?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--text-secondary)] pt-1">
      <span className="inline-flex items-center gap-1.5">
        <span className="w-4 h-0.5 bg-slate-100 inline-block rounded-full" />
        <span>實際走勢</span>
      </span>
      {showForecast && (
        <>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0 border-t-2 border-dashed border-[#c4b5fd] inline-block" />
            <span>預測中位數</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 h-2 rounded-xs bg-[#818cf8]/30 border border-[#a78bfa]/50 inline-block" />
            <span>預測區間 (80%)</span>
          </span>
        </>
      )}
      {showSupportResistance && (
        <>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 h-0 border-t border-dotted border-emerald-400 inline-block" />
            <span>支撐</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 h-0 border-t border-dotted border-rose-400 inline-block" />
            <span>壓力</span>
          </span>
        </>
      )}
    </div>
  );
}

const COMMON_HORIZONS = [
  { code: "1D", label: "1 日" },
  { code: "5D", label: "5 日" },
  { code: "20D", label: "20 日" },
] as const;

export function HorizonPicker({
  value,
  onChange,
  compact = false,
}: {
  value: string;
  onChange: (h: string) => void;
  compact?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label="選擇預測期限"
      className="inline-flex items-center gap-0.5 bg-[var(--bg-surface-2)]/90 p-1 rounded-xl border border-[var(--border-subtle)] text-xs"
    >
      {COMMON_HORIZONS.map((h) => {
        const active = value === h.code;
        return (
          <button
            key={h.code}
            type="button"
            onClick={() => onChange(h.code)}
            className={`${
              compact ? "px-2.5 py-1" : "px-3 py-1.5"
            } rounded-lg font-bold transition cursor-pointer whitespace-nowrap ${
              active
                ? "bg-teal-500/20 border border-teal-400/45 text-teal-200"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            {h.label}
          </button>
        );
      })}
    </div>
  );
}

export type UnifiedDataStatus =
  | "LOADING"
  | "REVALIDATING"
  | "FRESH"
  | "CACHED"
  | "DELAYED"
  | "MARKET_CLOSED"
  | "PARTIAL_SUCCESS"
  | "INSUFFICIENT_DATA"
  | "UPDATE_FAILED"
  | "UNKNOWN";

export function FreshnessBadge({
  timeText,
  isRealtime,
  qualityState,
  isLoading = false,
  isRevalidating = false,
  isCached = false,
  hasError = false,
  hasData = true,
  sourceName,
}: {
  timeText?: string | null;
  isRealtime?: boolean | null;
  qualityState?: UIStateCode | string | null;
  isLoading?: boolean;
  isRevalidating?: boolean;
  isCached?: boolean;
  hasError?: boolean;
  hasData?: boolean;
  sourceName?: string | null;
}) {
  const cleanTime =
    timeText && timeText !== "--" && timeText !== "—"
      ? timeText.replace("T", " ").slice(5, 16)
      : null;

  // P0 3.3: Unified 10-State Data Status Resolution — NEVER claim sync complete before data arrives!
  let statusZh = "狀態未知";
  let dotClass = "bg-slate-500";

  if (isLoading && !hasData) {
    statusZh = "載入中";
    dotClass = "bg-teal-300 animate-pulse";
  } else if (hasError && !hasData) {
    statusZh = "更新失敗";
    dotClass = "bg-rose-400";
  } else if (!hasData) {
    statusZh = "狀態未知";
    dotClass = "bg-slate-500";
  } else if (isRevalidating) {
    statusZh = "背景更新中";
    dotClass = "bg-cyan-300 animate-pulse";
  } else if (qualityState === "UPDATE_FAILED") {
    statusZh = "更新失敗";
    dotClass = "bg-rose-400";
  } else if (qualityState === "INSUFFICIENT_DATA") {
    statusZh = "資料不足";
    dotClass = "bg-amber-400";
  } else if (qualityState === "PARTIAL_SUCCESS") {
    statusZh = "部分資料缺失";
    dotClass = "bg-amber-400";
  } else if (isCached) {
    statusZh = "快取資料";
    dotClass = "bg-amber-300";
  } else if (isRealtime) {
    statusZh = "最新有效資料";
    dotClass = "bg-emerald-400 live-beacon";
  } else if (qualityState === "MARKET_CLOSED") {
    statusZh = "市場休市";
    dotClass = "bg-slate-400";
  } else if (qualityState === "DELAYED" || qualityState === "STALE") {
    statusZh = "資料延遲";
    dotClass = "bg-amber-400";
  } else if (cleanTime) {
    statusZh = "最新有效資料";
    dotClass = "bg-emerald-400";
  } else {
    statusZh = "狀態未知";
    dotClass = "bg-slate-500";
  }

  return (
    <span
      title={sourceName ? `資料來源：${sourceName}` : undefined}
      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[var(--bg-surface-2)]/90 border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] num-mono"
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
      <span className="font-sans font-semibold">{statusZh}</span>
      {cleanTime && hasData && (
        <span className="text-[var(--text-muted)] inline-flex items-center gap-0.5">
          <Clock className="w-2.5 h-2.5" />
          {cleanTime}
        </span>
      )}
    </span>
  );
}

export function FactorWaterfallBars({
  factors,
  prevFactors,
}: {
  factors: FactorItem[];
  prevFactors?: FactorItem[];
}) {
  if (!factors.length) {
    return <div className="text-xs text-[var(--text-muted)]">尚無因子貢獻明細資料。</div>;
  }

  const sorted = [...factors].sort((a, b) => b.contribution - a.contribution);
  const posDrivers = sorted.filter((f) => f.contribution > 0).slice(0, 2);
  const negDrivers = [...sorted]
    .reverse()
    .filter((f) => f.contribution < 0)
    .slice(0, 2);

  // Compute top factor deltas vs previous snapshot if available
  const prevMap = new Map((prevFactors ?? []).map((f) => [f.factor_key, f]));
  const deltas = factors
    .map((f) => {
      const p = prevMap.get(f.factor_key);
      if (!p) return null;
      return {
        name: f.factor_name_zh,
        deltaScore: f.score - p.score,
        deltaContrib: f.contribution - p.contribution,
      };
    })
    .filter((d): d is NonNullable<typeof d> => d !== null && Math.abs(d.deltaScore) >= 1.0)
    .sort((a, b) => Math.abs(b.deltaContrib) - Math.abs(a.deltaContrib))
    .slice(0, 3);

  return (
    <div className="space-y-2.5 text-xs">
      {/* Plain-language Positive vs Negative Summary */}
      <div className="terminal-subcard px-3 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="space-x-1.5">
          <span className="font-bold mkt-up-text">主要正向加分：</span>
          <span className="text-[var(--text-primary)]">
            {posDrivers.length
              ? posDrivers.map((f) => `${f.factor_name_zh}(+${f.contribution.toFixed(1)})`).join("、")
              : "目前無明顯單一加分"}
          </span>
        </div>
        <div className="space-x-1.5">
          <span className="font-bold mkt-down-text">主要負向拖累：</span>
          <span className="text-[var(--text-primary)]">
            {negDrivers.length
              ? negDrivers.map((f) => `${f.factor_name_zh}(${f.contribution.toFixed(1)})`).join("、")
              : "目前無明顯逆風拖累"}
          </span>
        </div>
      </div>

      {deltas.length > 0 && (
        <div className="px-3 py-1.5 rounded-lg bg-teal-500/10 border border-teal-400/25 text-[11px] text-teal-200 flex flex-wrap items-center gap-2">
          <span className="font-extrabold">較前次變動原因：</span>
          {deltas.map((d) => (
            <span key={d.name} className="num-mono">
              {d.name} {d.deltaScore > 0 ? `+${d.deltaScore.toFixed(0)}` : d.deltaScore.toFixed(0)}分
            </span>
          ))}
        </div>
      )}

      {/* Bidirectional Contribution Waterfall Bars (Left: Positive Bullish | Right: Negative/Neutral) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
        {[
          sorted.filter((f) => f.contribution >= 0),
          sorted.filter((f) => f.contribution < 0),
        ].map((colItems, colIdx) => (
          <div key={colIdx} className="space-y-2">
            {colItems.map((f) => {
              const pct = Math.min(50, Math.max(2, Math.abs(f.score) / 2));
              const isPos = f.contribution >= 0;
              const cleanRat = sanitizeEngineerTextZh(f.rationale);
              return (
                <div key={f.factor_key} className="terminal-subcard p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[var(--text-primary)]">{f.factor_name_zh}</span>
                    <span
                      className={`num-mono font-extrabold ${
                        f.contribution > 0.2
                          ? "mkt-up-text"
                          : f.contribution < -0.2
                            ? "mkt-down-text"
                            : "text-[var(--text-muted)]"
                      }`}
                    >
                      加權 {f.contribution > 0 ? "+" : ""}
                      {f.contribution.toFixed(1)}
                      <span className="text-[10px] text-[var(--text-muted)] font-normal ml-1">
                        (原始{f.score > 0 ? `+${Math.round(f.score)}` : Math.round(f.score)} · 權重{f.weight_pct}%)
                      </span>
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--bg-canvas)]/80 relative overflow-hidden">
                    <div className="absolute left-1/2 top-0 bottom-0 w-[1.5px] bg-slate-400/75 z-10" />
                    <div
                      style={{
                        width: `${pct}%`,
                        left: isPos ? "50%" : `${50 - pct}%`,
                        transformOrigin: isPos ? "left center" : "right center",
                      }}
                      className={`factor-bar-grow absolute top-0 bottom-0 rounded-full ${
                        isPos
                          ? "bg-gradient-to-r from-rose-400/90 to-rose-300"
                          : "bg-gradient-to-l from-emerald-400/90 to-emerald-300"
                      }`}
                    />
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                    {cleanRat}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
