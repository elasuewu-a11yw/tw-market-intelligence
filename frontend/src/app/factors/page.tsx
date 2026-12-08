"use client";

import React, { useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { fetchApi, type FactorItem } from "@/lib/api";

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
  const [selectedSymbol, setSelectedSymbol] = useState<string>("0050");
  const [hoveredFactorKey, setHoveredFactorKey] = useState<string | null>(null);

  useEffect(() => {
    fetchApi<FactorMatrixResponse>("/factors/matrix")
      .then(setMatrix)
      .catch(() => null);
  }, []);

  const activeItem =
    matrix?.items.find((i) => i.symbol === selectedSymbol) ??
    matrix?.items[0] ??
    null;

  const factors = activeItem?.factors ?? [];
  const hoveredFactor = factors.find((f) => f.factor_key === hoveredFactorKey) ?? null;
  const totalWeight = Math.round(
    factors.reduce((acc, f) => acc + f.weight_pct, 0) || 100
  );

  // Radar geometry: score -100..+100 mapped to radius 18..98 (0 = neutral ring 58)
  const cx = 140;
  const cy = 140;
  const maxR = 98;
  const polyPathD = factors.length
    ? factors
        .map((f, i) => {
          const angle = (Math.PI * 2 * i) / Math.max(1, factors.length) - Math.PI / 2;
          const r = 58 + (f.score / 100) * 40;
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
          <h1 className="text-base font-bold">AI 八大面向評分拆解（已排除重複計分）</h1>
          <select
            aria-label="選擇分析標的"
            value={selectedSymbol}
            onChange={(e) => setSelectedSymbol(e.target.value)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--bg-surface-2)] border border-[var(--border-subtle)]"
          >
            {(matrix?.items ?? [{ symbol: "0050", name_zh: "元大台灣50", composite_score: 0 }]).map(
              (it) => (
                <option key={it.symbol} value={it.symbol}>
                  {it.symbol} {it.name_zh} (Score {it.composite_score > 0 ? "+" : ""}
                  {it.composite_score})
                </option>
              )
            )}
          </select>
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
          <CheckCircle2 className="w-4 h-4" />
          權重總和檢核：{totalWeight}%
        </span>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Live Score Radar Polygon */}
        <div className="lg:col-span-5 neon-gradient-card p-4 flex flex-col items-center justify-between">
          <div className="w-full flex items-center justify-between text-xs">
            <span className="font-semibold">
              {activeItem?.symbol ?? "0050"} {activeItem?.name_zh ?? ""}
            </span>
            <span className="num-mono font-bold text-[var(--accent-cyan)]">
              綜合分 {activeItem ? `${activeItem.composite_score > 0 ? "+" : ""}${activeItem.composite_score}` : "--"}
            </span>
          </div>

          <svg viewBox="0 0 280 280" className="w-full max-w-[270px] h-auto">
            {[18, 58, 98].map((r, idx) => (
              <circle
                key={r}
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke={idx === 1 ? "rgba(34,211,238,0.35)" : "var(--border-subtle)"}
                strokeDasharray={idx === 1 ? "4 2" : "2 3"}
              />
            ))}
            {factors.map((f, i) => {
              const angle = (Math.PI * 2 * i) / factors.length - Math.PI / 2;
              const x2 = cx + Math.cos(angle) * maxR;
              const y2 = cy + Math.sin(angle) * maxR;
              const lx = cx + Math.cos(angle) * (maxR + 22);
              const ly = cy + Math.sin(angle) * (maxR + 16);
              return (
                <g key={f.factor_key}>
                  <line x1={cx} y1={cy} x2={x2} y2={y2} stroke="var(--border-subtle)" />
                  <text
                    x={lx}
                    y={ly}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="var(--text-secondary)"
                    fontSize="10"
                  >
                    {f.factor_name_zh}
                  </text>
                </g>
              );
            })}
            {polyPathD && (
              <path
                d={polyPathD}
                fill="rgba(34, 211, 238, 0.22)"
                stroke="#22d3ee"
                strokeWidth="2.2"
                strokeLinejoin="round"
                className="svg-smooth-morph"
              />
            )}
            {factors.map((f, i) => {
              const angle = (Math.PI * 2 * i) / Math.max(1, factors.length) - Math.PI / 2;
              const r = 58 + (f.score / 100) * 40;
              const vx = cx + Math.cos(angle) * r;
              const vy = cy + Math.sin(angle) * r;
              const isHot = hoveredFactorKey === f.factor_key;
              return (
                <g
                  key={`vertex-${f.factor_key}`}
                  onMouseEnter={() => setHoveredFactorKey(f.factor_key)}
                  onMouseLeave={() => setHoveredFactorKey(null)}
                  className="cursor-pointer"
                >
                  <circle cx={vx} cy={vy} r={14} fill="transparent" />
                  <circle
                    cx={vx}
                    cy={vy}
                    r={isHot ? 5.5 : 3.4}
                    fill={isHot ? "#22d3ee" : "var(--bg-surface-1)"}
                    stroke="#22d3ee"
                    strokeWidth="2"
                  />
                </g>
              );
            })}
          </svg>

          <div className="text-[11px] text-[var(--text-secondary)] w-full text-center min-h-[32px] flex items-center justify-center px-2">
            {hoveredFactor ? (
              <span className="num-mono text-[var(--accent-cyan)] font-semibold">
                {hoveredFactor.factor_name_zh}（權重 {hoveredFactor.weight_pct}% · 分數{" "}
                {hoveredFactor.score > 0 ? "+" : ""}
                {hoveredFactor.score}）：{hoveredFactor.rationale}
              </span>
            ) : (
              <span className="truncate">{activeItem?.top_driver_summary ?? "移至雷達頂點或右側卡片查看因子細節"}</span>
            )}
          </div>
        </div>

        {/* 8 Bidirectional Factor Bars */}
        <div className="lg:col-span-7 terminal-card p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5 content-center">
          {factors.map((f) => {
            const barPct = Math.min(50, Math.abs(f.score) / 2);
            return (
              <div
                key={f.factor_key}
                onMouseEnter={() => setHoveredFactorKey(f.factor_key)}
                onMouseLeave={() => setHoveredFactorKey(null)}
                className={`terminal-subcard p-3 space-y-1.5 transition cursor-default ${
                  hoveredFactorKey === f.factor_key ? "border-[var(--border-strong)] bg-[var(--accent-cyan-soft)]/30" : ""
                }`}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">
                    {f.factor_name_zh}{" "}
                    <em className="not-italic num-mono text-[10px] text-[var(--text-muted)]">
                      ({f.weight_pct}%)
                    </em>
                  </span>
                  <span
                    className={`num-mono font-bold ${
                      f.score > 0
                        ? "text-cyan-400"
                        : f.score < 0
                          ? "text-purple-400"
                          : "text-[var(--text-muted)]"
                    }`}
                  >
                    {f.score > 0 ? "+" : ""}
                    {f.score}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-[var(--bg-surface-3)] relative overflow-hidden">
                  <div
                    style={{
                      width: `${barPct}%`,
                      left: f.score >= 0 ? "50%" : `${50 - barPct}%`,
                    }}
                    className={`absolute top-0 bottom-0 rounded-full ${
                      f.score >= 0
                        ? "bg-gradient-to-r from-cyan-500 to-cyan-300"
                        : "bg-gradient-to-l from-purple-500 to-fuchsia-400"
                    }`}
                  />
                </div>
                <div className="text-[10px] text-[var(--text-secondary)] truncate">
                  {f.rationale}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 8x8 Cross-Sectional Factor Correlation Heatmap */}
      {(matrix?.correlation_matrix?.length ?? 0) === 8 && (
        <section className="terminal-card p-4 space-y-2.5 overflow-x-auto">
          <div className="text-xs font-semibold">
            八大面向彼此關聯度檢查表（數字越接近 0 代表越獨立、不重複計分）
          </div>
          <table className="w-full text-center border-collapse text-[11px] num-mono">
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
                        ? `rgba(34, 211, 238, ${alpha.toFixed(2)})`
                        : `rgba(192, 132, 252, ${alpha.toFixed(2)})`;
                    return (
                      <td
                        key={`${rIdx}-${cIdx}`}
                        style={{ backgroundColor: bg }}
                        className="p-1.5 rounded border border-[var(--bg-surface-1)]"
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
