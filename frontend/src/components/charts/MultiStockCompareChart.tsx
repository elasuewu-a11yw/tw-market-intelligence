"use client";

import React, { useMemo, useState } from "react";
import type { ComparisonStockItem } from "@/lib/api";

const LINE_COLORS = ["#22d3ee", "#c084fc", "#fbbf24", "#34d399", "#fb7185"];

const FACTOR_LABELS: Array<[string, string]> = [
  ["F1_GLOBAL_MARKET", "全球市場"],
  ["F2_TW_MARKET", "台股趨勢"],
  ["F3_TECHNICAL", "技術結構"],
  ["F4_CHIP_FLOW", "籌碼資金"],
  ["F5_FUNDAMENTAL_SECTOR", "產業基本"],
  ["F6_MACRO", "總經匯率"],
  ["F7_NEWS_SENTIMENT", "新聞預期"],
  ["F8_EVENT_RISK", "事件風險"],
];

interface MultiStockCompareChartProps {
  symbols: string[];
  items: ComparisonStockItem[];
  curves: Array<Record<string, string | number>>;
  meta?: {
    common_base_date: string | null;
    data_as_of_date: string | null;
    trading_days_count: number;
    period_label_zh: string;
    return_basis_code: string;
    return_basis_zh: string;
  };
}

export function MultiStockCompareChart({
  symbols,
  items,
  curves,
  meta,
}: MultiStockCompareChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showMobileFactors, setShowMobileFactors] = useState<boolean>(false);

  const { minY, maxY, yZero } = useMemo(() => {
    let lo = -2;
    let hi = 2;
    for (const row of curves) {
      for (const sym of symbols) {
        const v = Number(row[sym] ?? 0);
        if (Number.isFinite(v)) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
    }
    const pad = Math.max(1.5, (hi - lo) * 0.12);
    const minVal = lo - pad;
    const maxVal = hi + pad;
    const h = 210;
    const zeroY = 18 + ((maxVal - 0) / Math.max(0.1, maxVal - minVal)) * (h - 36);
    return { minY: minVal, maxY: maxVal, yZero: zeroY };
  }, [curves, symbols]);

  const W = 760;
  const H = 210;
  const padL = 46;
  const padR = 54;
  const padT = 18;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const toX = (i: number) =>
    padL + (curves.length <= 1 ? 0 : (i / (curves.length - 1)) * plotW);
  const toY = (v: number) =>
    padT + ((maxY - v) / Math.max(0.1, maxY - minY)) * plotH;

  const activeIdx = hoverIdx !== null && hoverIdx < curves.length ? hoverIdx : curves.length - 1;
  const activePoint = curves[activeIdx];

  return (
    <div className="space-y-4">
      {/* Top Legend & Interactive Readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
        <div className="flex flex-wrap items-center gap-3">
          {items.map((it, idx) => {
            const color = LINE_COLORS[idx % LINE_COLORS.length];
            const curVal = activePoint ? Number(activePoint[it.symbol] ?? 0) : it.ret_60d_pct;
            return (
              <div key={it.symbol} className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: color, boxShadow: `0 0 8px ${color}` }}
                />
                <span className="num-mono font-bold">{it.symbol}</span>
                <span className="text-[var(--text-secondary)]">{it.name_zh}</span>
                <span
                  className="num-mono font-extrabold"
                  style={{ color }}
                >
                  {curVal > 0 ? "+" : ""}
                  {curVal.toFixed(2)}%
                </span>
              </div>
            );
          })}
        </div>
        {activePoint && (
          <div className="flex flex-wrap items-center gap-2 num-mono text-[11px] text-[var(--text-muted)]">
            <span className="px-2 py-0.5 rounded bg-[var(--bg-surface-2)] text-[var(--text-secondary)]">
              共同基期 {meta?.common_base_date ?? String(curves[0]?.date ?? "--")} (= 0.00%)
            </span>
            <span>期間：{meta?.period_label_zh ?? `近 ${curves.length} 交易日`}</span>
            <span>口徑：{meta?.return_basis_zh ?? "含息總報酬率"}</span>
            <span>資料日期：{String(activePoint.date)}</span>
          </div>
        )}
      </div>

      {/* Smooth Multi-Curve Normalized Return Chart */}
      <div className="terminal-subcard p-2 sm:p-3">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-[195px] sm:h-[220px] select-none touch-pan-y"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            if (curves.length < 2) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * W;
            const ratio = Math.max(0, Math.min(1, (relX - padL) / plotW));
            setHoverIdx(Math.round(ratio * (curves.length - 1)));
          }}
        >
          {/* Y Gridlines */}
          {[0, 0.25, 0.5, 0.75, 1].map((r) => {
            const val = maxY - r * (maxY - minY);
            const y = padT + r * plotH;
            return (
              <g key={r}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  stroke="rgba(148,163,184,0.1)"
                  strokeWidth="1"
                />
                <text
                  x={padL - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="var(--text-muted)"
                  fontSize="10.5"
                  fontFamily="monospace"
                >
                  {val > 0 ? "+" : ""}
                  {val.toFixed(0)}%
                </text>
              </g>
            );
          })}

          {/* Zero Baseline */}
          {yZero >= padT && yZero <= H - padB && (
            <line
              x1={padL}
              y1={yZero}
              x2={W - padR}
              y2={yZero}
              stroke="rgba(226,232,240,0.32)"
              strokeDasharray="4 4"
              strokeWidth="1"
            />
          )}

          {/* Stock Curves */}
          {symbols.map((sym, idx) => {
            if (curves.length < 2) return null;
            const color = LINE_COLORS[idx % LINE_COLORS.length];
            const pts = curves
              .map((row, i) => `${toX(i).toFixed(1)},${toY(Number(row[sym] ?? 0)).toFixed(1)}`)
              .join(" ");
            const lastVal = Number(curves[curves.length - 1][sym] ?? 0);
            const lastX = toX(curves.length - 1);
            const lastY = toY(lastVal);

            return (
              <g key={sym}>
                <polyline
                  fill="none"
                  stroke={color}
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={pts}
                />
                <circle cx={lastX} cy={lastY} r="3.8" fill={color} />
                <text
                  x={lastX + 6}
                  y={lastY + 3.5}
                  fill={color}
                  fontSize="10.5"
                  fontWeight="700"
                  fontFamily="monospace"
                >
                  {sym}
                </text>
              </g>
            );
          })}

          {/* Hover Crosshair */}
          {hoverIdx !== null && curves[hoverIdx] && (
            <line
              x1={toX(hoverIdx)}
              y1={padT}
              x2={toX(hoverIdx)}
              y2={H - padB}
              stroke="rgba(34,211,238,0.55)"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          )}
        </svg>
      </div>

      {/* Orthogonal 8-Factor Visual Comparison Matrix (Default collapsed on mobile per VNext P1) */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setShowMobileFactors((prev) => !prev)}
          className="md:hidden w-full touch-target px-3 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--accent-cyan)] flex items-center justify-between cursor-pointer"
        >
          <span>八大面向逐項比較條</span>
          <span>{showMobileFactors ? "收合 ▲" : "展開比較 ▼"}</span>
        </button>

        <div
          className={`${
            showMobileFactors ? "grid" : "hidden md:grid"
          } grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5`}
        >
          {FACTOR_LABELS.map(([fkey, fname]) => (
            <div key={fkey} className="terminal-subcard p-2.5 space-y-1.5">
              <div className="text-xs font-semibold text-[var(--text-secondary)]">{fname}</div>
              <div className="space-y-1">
                {items.map((it, idx) => {
                  const sc = Number(it.factor_scores?.[fkey] ?? 0);
                  const color = LINE_COLORS[idx % LINE_COLORS.length];
                  const widthPct = Math.min(100, Math.max(4, Math.abs(sc)));
                  return (
                    <div key={it.symbol} className="flex items-center gap-2 text-xs num-mono">
                      <span className="w-12 font-bold truncate" style={{ color }}>
                        {it.symbol}
                      </span>
                      <div className="flex-1 h-2 rounded-full bg-[var(--bg-surface-3)] overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${widthPct}%`,
                            backgroundColor: sc >= 0 ? color : "rgba(244,63,94,0.75)",
                          }}
                        />
                      </div>
                      <span className="w-10 text-right font-semibold">
                        {sc > 0 ? "+" : ""}
                        {sc.toFixed(0)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
