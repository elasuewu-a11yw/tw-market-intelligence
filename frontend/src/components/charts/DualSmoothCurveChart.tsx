"use client";

import React, { useState } from "react";

interface RelPoint {
  date: string;
  symbol_ret_pct: number;
  benchmark_ret_pct: number;
}

function buildSmoothPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cx = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${cx} ${p0.y.toFixed(1)}, ${cx} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

export function DualSmoothCurveChart({
  symbol,
  title = "近 60 日強弱走勢 (個股 vs 大盤)",
  benchmarkLabel = "大盤",
  data,
  height = 176,
}: {
  symbol: string;
  title?: string;
  benchmarkLabel?: string;
  data: RelPoint[];
  height?: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const W = 360;
  const H = height;
  const padY = 16;

  const vals = data.flatMap((d) => [d.symbol_ret_pct, d.benchmark_ret_pct]);
  const minV = vals.length ? Math.min(...vals, -1) : -5;
  const maxV = vals.length ? Math.max(...vals, 1) : 5;
  const range = Math.max(0.5, maxV - minV);

  const toXY = (idx: number, v: number) => {
    const x = data.length <= 1 ? W / 2 : (idx / (data.length - 1)) * W;
    const y = H - padY - ((v - minV) / range) * (H - padY * 2);
    return { x, y };
  };

  const symPts = data.map((d, idx) => toXY(idx, d.symbol_ret_pct));
  const idxPts = data.map((d, idx) => toXY(idx, d.benchmark_ret_pct));

  const symLine = buildSmoothPath(symPts);
  const idxLine = buildSmoothPath(idxPts);

  const symArea =
    symPts.length > 1
      ? `${symLine} L ${symPts[symPts.length - 1].x.toFixed(1)} ${H} L ${symPts[0].x.toFixed(1)} ${H} Z`
      : "";
  const idxArea =
    idxPts.length > 1
      ? `${idxLine} L ${idxPts[idxPts.length - 1].x.toFixed(1)} ${H} L ${idxPts[0].x.toFixed(1)} ${H} Z`
      : "";

  const active =
    hoverIdx !== null && data[hoverIdx]
      ? data[hoverIdx]
      : data[data.length - 1] ?? null;

  return (
    <div className="terminal-card p-4 flex flex-col justify-between h-full select-none">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-xs font-semibold truncate">{title}</span>
        <div className="flex items-center gap-2.5 text-[10px] num-mono shrink-0">
          <span className="text-cyan-400">
            {symbol} {active ? `${active.symbol_ret_pct >= 0 ? "+" : ""}${active.symbol_ret_pct}%` : "--"}
          </span>
          <span className="text-purple-400">
            {benchmarkLabel} {active ? `${active.benchmark_ret_pct >= 0 ? "+" : ""}${active.benchmark_ret_pct}%` : "--"}
          </span>
        </div>
      </div>

      {data.length < 2 ? (
        <div style={{ height: H }} className="flex items-center justify-center text-xs text-[var(--text-muted)]">
          累積曲線計算中
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          style={{ height: H }}
          className="w-full cursor-crosshair block overflow-visible"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
            setHoverIdx(Math.round(ratio * (data.length - 1)));
          }}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id="cyanAreaFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.38" />
              <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id="purpleAreaFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#c084fc" stopOpacity="0.26" />
              <stop offset="100%" stopColor="#c084fc" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          <line
            x1={0}
            y1={H / 2}
            x2={W}
            y2={H / 2}
            stroke="var(--border-subtle)"
            strokeDasharray="3 3"
          />

          <path d={idxArea} fill="url(#purpleAreaFill)" className="svg-smooth-morph" />
          <path d={symArea} fill="url(#cyanAreaFill)" className="svg-smooth-morph" />
          <path d={idxLine} fill="none" stroke="#c084fc" strokeWidth={2} className="svg-smooth-morph" />
          <path d={symLine} fill="none" stroke="#22d3ee" strokeWidth={2.5} className="svg-smooth-morph" />

          {symPts.length > 0 && (
            <g>
              <circle
                cx={symPts[symPts.length - 1].x}
                cy={symPts[symPts.length - 1].y}
                r={5.5}
                fill="rgba(34, 211, 238, 0.35)"
                className="live-beacon-ring"
              />
              <circle
                cx={symPts[symPts.length - 1].x}
                cy={symPts[symPts.length - 1].y}
                r={3}
                fill="#22d3ee"
              />
            </g>
          )}

          {hoverIdx !== null && symPts[hoverIdx] && idxPts[hoverIdx] && (
            <g>
              <line
                x1={symPts[hoverIdx].x}
                y1={6}
                x2={symPts[hoverIdx].x}
                y2={H}
                stroke="rgba(34,211,238,0.45)"
                strokeDasharray="2 2"
                strokeWidth={1.2}
              />
              <circle cx={symPts[hoverIdx].x} cy={symPts[hoverIdx].y} r={4.2} fill="#22d3ee" />
              <circle cx={idxPts[hoverIdx].x} cy={idxPts[hoverIdx].y} r={4} fill="#c084fc" />
            </g>
          )}
        </svg>
      )}

      <div className="flex items-center justify-between text-[10px] num-mono text-[var(--text-muted)] pt-1">
        <span>{data[0]?.date ?? ""}</span>
        <span>{active?.date ?? ""}</span>
      </div>
    </div>
  );
}

export function RadialDonutGauge({
  valuePct,
  label,
  gradId,
}: {
  valuePct: number | null | undefined;
  label: string;
  gradId: string;
}) {
  const hasValue = valuePct !== null && valuePct !== undefined && Number.isFinite(valuePct);
  const clamped = hasValue ? Math.max(0, Math.min(100, valuePct)) : 0;
  const r = 24;
  const c = 2 * Math.PI * r;
  const dashOffset = c - (clamped / 100) * c;

  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative w-16 h-16">
        <svg viewBox="0 0 64 64" className="w-full h-full -rotate-90">
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#22d3ee" />
              <stop offset="100%" stopColor="#a855f7" />
            </linearGradient>
          </defs>
          <circle
            cx="32"
            cy="32"
            r={r}
            fill="none"
            stroke="var(--bg-surface-3)"
            strokeWidth="5.5"
          />
          {hasValue && (
            <circle
              cx="32"
              cy="32"
              r={r}
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth="5.5"
              strokeLinecap="round"
              strokeDasharray={c}
              strokeDashoffset={dashOffset}
              style={{
                transition: "stroke-dashoffset 680ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
            />
          )}
        </svg>
        <div className="absolute inset-0 flex items-center justify-center num-mono text-xs font-bold">
          {hasValue ? `${Math.round(clamped)}%` : "--"}
        </div>
      </div>
      <span className="text-[11px] text-[var(--text-secondary)] text-center">{label}</span>
    </div>
  );
}
