"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2, Hand } from "lucide-react";
import { fetchApi, type FactorItem } from "@/lib/api";
import { FactorWaterfallBars, SkeletonBlock } from "@/components/ui/V3Primitives";

interface FactorMatrixItem {
  symbol: string;
  name_zh: string;
  sector_zh: string;
  archetype_label: string;
  composite_score: number;
  signal_conflict_index: number;
  top_driver_summary: string;
  factors: FactorItem[];
}

interface FactorMatrixResponse {
  count: number;
  factor_names: string[];
  correlation_matrix: number[][];
  items: FactorMatrixItem[];
}

export default function MultiFactorCenterPage() {
  const [matrix, setMatrix] = useState<FactorMatrixResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedSymbol, setSelectedSymbol] = useState<string>("0050");
  const [activeFactorKey, setActiveFactorKey] = useState<string | null>(null);

  useEffect(() => {
    fetchApi<FactorMatrixResponse>("/factors/matrix")
      .then((res) => {
        setMatrix(res);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const activeItem =
    matrix?.items.find((i) => i.symbol === selectedSymbol) ??
    matrix?.items[0] ??
    null;

  const factors = activeItem?.factors ?? [];
  const focusedFactor =
    factors.find((f) => f.factor_key === activeFactorKey) ?? factors[0] ?? null;
  const totalWeight = Math.round(
    factors.reduce((acc, f) => acc + f.weight_pct, 0) || 100
  );

  const cx = 140;
  const cy = 140;
  const maxR = 96;
  const polyPathD = factors.length
    ? factors
        .map((f, i) => {
          const angle = (Math.PI * 2 * i) / Math.max(1, factors.length) - Math.PI / 2;
          const r = 56 + (f.score / 100) * 40;
          return `${i === 0 ? "M" : "L"} ${(cx + Math.cos(angle) * r).toFixed(1)},${(
            cy +
            Math.sin(angle) * r
          ).toFixed(1)}`;
        })
        .join(" ") + " Z"
    : "";

  return (
    <div className="space-y-4">
      <section className="terminal-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-base font-extrabold text-white">
            AI 八大面向評分拆解（白話正負貢獻與獨立性檢核）
          </h1>
          <select
            aria-label="選擇分析標的"
            value={selectedSymbol}
            onChange={(e) => {
              setSelectedSymbol(e.target.value);
              setActiveFactorKey(null);
            }}
            className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
          >
            {(matrix?.items ?? [{ symbol: "0050", name_zh: "元大台灣50", composite_score: 0 }]).map(
              (it) => (
                <option key={it.symbol} value={it.symbol}>
                  {it.symbol} {it.name_zh} (總分 {it.composite_score > 0 ? "+" : ""}
                  {it.composite_score})
                </option>
              )
            )}
          </select>
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300">
          <CheckCircle2 className="w-4 h-4" />
          動態權重總和：{totalWeight}%
        </span>
      </section>

      {loading && !matrix ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <SkeletonBlock className="lg:col-span-5 h-80 w-full" />
          <SkeletonBlock className="lg:col-span-7 h-80 w-full" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Interactive Click/Tap + Hover Radar Polygon */}
          <div className="lg:col-span-5 terminal-card neon-gradient-card p-4 flex flex-col items-center justify-between gap-2">
            <div className="w-full flex items-center justify-between text-xs">
              <span className="font-extrabold text-white">
                {activeItem?.symbol ?? "0050"} {activeItem?.name_zh ?? ""}
              </span>
              <span className="num-mono font-black text-teal-300">
                綜合背景分{" "}
                {activeItem
                  ? `${activeItem.composite_score > 0 ? "+" : ""}${activeItem.composite_score}`
                  : "—"}
              </span>
            </div>

            <div className="text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
              <Hand className="w-3 h-3 text-teal-300" />
              <span>手機與電腦皆可「點擊」雷達頂點或文字展開該面向白話說明</span>
            </div>

            <svg viewBox="0 0 280 280" className="w-full max-w-[275px] h-auto select-none">
              {[18, 56, 96].map((r, idx) => (
                <circle
                  key={r}
                  cx={cx}
                  cy={cy}
                  r={r}
                  fill="none"
                  stroke={idx === 1 ? "rgba(45,212,191,0.38)" : "var(--border-subtle)"}
                  strokeDasharray={idx === 1 ? "4 2" : "2 3"}
                />
              ))}
              {factors.map((f, i) => {
                const angle = (Math.PI * 2 * i) / factors.length - Math.PI / 2;
                const x2 = cx + Math.cos(angle) * maxR;
                const y2 = cy + Math.sin(angle) * maxR;
                const lx = cx + Math.cos(angle) * (maxR + 23);
                const ly = cy + Math.sin(angle) * (maxR + 16);
                const isSelected = focusedFactor?.factor_key === f.factor_key;
                return (
                  <g
                    key={f.factor_key}
                    onClick={() => setActiveFactorKey(f.factor_key)}
                    className="cursor-pointer"
                  >
                    <line x1={cx} y1={cy} x2={x2} y2={y2} stroke="var(--border-subtle)" />
                    <text
                      x={lx}
                      y={ly}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fill={isSelected ? "#2dd4bf" : "var(--text-secondary)"}
                      fontWeight={isSelected ? "800" : "500"}
                      fontSize="10.5"
                    >
                      {f.factor_name_zh}
                    </text>
                  </g>
                );
              })}
              {polyPathD && (
                <path
                  d={polyPathD}
                  fill="rgba(45, 212, 191, 0.24)"
                  stroke="#2dd4bf"
                  strokeWidth="2.3"
                  strokeLinejoin="round"
                  className="svg-smooth-morph"
                />
              )}
              {factors.map((f, i) => {
                const angle = (Math.PI * 2 * i) / Math.max(1, factors.length) - Math.PI / 2;
                const r = 56 + (f.score / 100) * 40;
                const vx = cx + Math.cos(angle) * r;
                const vy = cy + Math.sin(angle) * r;
                const isHot = focusedFactor?.factor_key === f.factor_key;
                return (
                  <g
                    key={`vertex-${f.factor_key}`}
                    onClick={() => setActiveFactorKey(f.factor_key)}
                    onMouseEnter={() => setActiveFactorKey(f.factor_key)}
                    className="cursor-pointer"
                  >
                    <circle cx={vx} cy={vy} r={18} fill="transparent" />
                    <circle
                      cx={vx}
                      cy={vy}
                      r={isHot ? 6 : 3.8}
                      fill={isHot ? "#2dd4bf" : "var(--bg-surface-1)"}
                      stroke="#2dd4bf"
                      strokeWidth="2.2"
                    />
                  </g>
                );
              })}
            </svg>

            {/* Always-Visible Expanded Factor Detail Card (Touch-friendly!) */}
            {focusedFactor && (
              <div className="w-full terminal-subcard p-3 text-xs space-y-1 border border-teal-400/35">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-teal-300">
                    {focusedFactor.factor_name_zh}（權重 {focusedFactor.weight_pct}%）
                  </span>
                  <span className="num-mono font-black text-white">
                    分數 {focusedFactor.score > 0 ? "+" : ""}
                    {focusedFactor.score} · 貢獻{" "}
                    {focusedFactor.contribution > 0 ? "+" : ""}
                    {focusedFactor.contribution.toFixed(1)}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  {focusedFactor.rationale}
                </p>
              </div>
            )}
          </div>

          {/* Right Plain-Language Summary + 8 Bidirectional Waterfall Bars */}
          <div className="lg:col-span-7 terminal-card p-4 flex flex-col justify-center">
            <FactorWaterfallBars factors={factors} />
          </div>
        </div>
      )}

      {/* 8x8 Cross-Sectional Factor Correlation Heatmap */}
      {(matrix?.correlation_matrix?.length ?? 0) === 8 && (
        <section className="terminal-card p-4 space-y-2.5 overflow-x-auto">
          <div className="text-xs font-bold text-white">
            八大面向彼此關聯度檢查表（數字越接近 0 代表越獨立、不重複計分）
          </div>
          <table className="w-full text-center border-collapse text-[11px] num-mono min-w-[540px]">
            <thead>
              <tr>
                <th className="p-1.5 text-left text-[var(--text-muted)]">因子</th>
                {matrix?.factor_names.map((n) => (
                  <th key={n} className="p-1.5 text-[var(--text-secondary)]">
                    {n}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix?.correlation_matrix.map((row, rIdx) => (
                <tr key={matrix.factor_names[rIdx]}>
                  <td className="p-1.5 text-left font-sans font-medium text-[var(--text-secondary)]">
                    {matrix.factor_names[rIdx]}
                  </td>
                  {row.map((val, cIdx) => {
                    const alpha = Math.min(0.45, Math.abs(val) * 0.45);
                    const bg =
                      val >= 0
                        ? `rgba(45, 212, 191, ${alpha.toFixed(2)})`
                        : `rgba(251, 113, 133, ${alpha.toFixed(2)})`;
                    return (
                      <td
                        key={`${rIdx}-${cIdx}`}
                        style={{ backgroundColor: bg }}
                        className="p-1.5 rounded border border-[var(--bg-surface-1)] text-white"
                      >
                        {val.toFixed(2)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
