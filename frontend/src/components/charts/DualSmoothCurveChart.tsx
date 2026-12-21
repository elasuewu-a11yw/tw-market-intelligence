"use client";

import React, { useState } from "react";
import { formatPrice, formatSignedPct } from "@/lib/format";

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
  benchmarkLabel = "大盤基準",
  data,
  height = 180,
  variant,
}: {
  symbol: string;
  title?: string;
  benchmarkLabel?: string;
  data: RelPoint[];
  height?: number;
  variant?: "relative" | "spread";
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const isSpread = variant === "spread" || symbol === "ADR溢價" || benchmarkLabel.includes("平價");
  const W = 400;
  const H = height;
  const padL = 44;
  const padR = 10;
  const padY = 16;
  const plotW = W - padL - padR;

  const vals = data.flatMap((d) => [d.symbol_ret_pct, d.benchmark_ret_pct]);
  const rawMin = vals.length ? Math.min(...vals, 0) : -5;
  const rawMax = vals.length ? Math.max(...vals, 0) : 5;
  const padSpan = Math.max(0.5, (rawMax - rawMin) * 0.08);
  const minV = rawMin - padSpan;
  const maxV = rawMax + padSpan;
  const range = Math.max(0.5, maxV - minV);

  const toXY = (idx: number, v: number) => {
    const x = padL + (data.length <= 1 ? plotW / 2 : (idx / (data.length - 1)) * plotW);
    const y = H - padY - ((v - minV) / range) * (H - padY * 2);
    return { x, y };
  };

  const symPts = data.map((d, idx) => toXY(idx, d.symbol_ret_pct));
  const idxPts = data.map((d, idx) => toXY(idx, d.benchmark_ret_pct));

  const symLine = buildSmoothPath(symPts);
  const idxLine = buildSmoothPath(idxPts);

  const symArea =
    symPts.length > 1
      ? `${symLine} L ${symPts[symPts.length - 1].x.toFixed(1)} ${H - padY} L ${symPts[0].x.toFixed(1)} ${H - padY} Z`
      : "";

  const active =
    hoverIdx !== null && data[hoverIdx]
      ? data[hoverIdx]
      : data[data.length - 1] ?? null;

  const spreadDiff =
    active != null ? Number((active.symbol_ret_pct - active.benchmark_ret_pct).toFixed(2)) : null;

  const primaryStroke = isSpread ? "#f59e0b" : "#38bdf8";
  const gradId = `curveFill-${symbol.replace(/[^a-zA-Z0-9]/g, "")}`;

  const yTicks = [
    rawMax,
    rawMin + ((rawMax - rawMin) * 2) / 3,
    rawMin + (rawMax - rawMin) / 3,
    rawMin,
  ];
  const zeroInRange = 0 >= minV && 0 <= maxV;
  const zeroY = H - padY - ((0 - minV) / range) * (H - padY * 2);
  const midDate1 = data.length >= 4 ? data[Math.floor((data.length - 1) / 3)]?.date : null;
  const midDate2 = data.length >= 4 ? data[Math.floor(((data.length - 1) * 2) / 3)]?.date : null;

  return (
    <div className="terminal-card p-4 flex flex-col justify-between h-full select-none">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
        <span className="text-xs font-bold text-[var(--text-primary)] truncate">{title}</span>
        <div className="flex flex-wrap items-center gap-2 text-[11px] num-mono shrink-0">
          <span style={{ color: primaryStroke }} className="font-bold">
            {symbol} {active ? formatSignedPct(active.symbol_ret_pct, 2) : "--"}
          </span>
          {!isSpread && (
            <>
              <span className="text-slate-400">
                {benchmarkLabel} {active ? formatSignedPct(active.benchmark_ret_pct, 2) : "--"}
              </span>
              {spreadDiff != null && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                    spreadDiff > 0
                      ? "bg-rose-500/15 text-rose-300"
                      : spreadDiff < 0
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-slate-700/60 text-slate-300"
                  }`}
                >
                  相對差 {formatSignedPct(spreadDiff, 2)}
                </span>
              )}
            </>
          )}
          {isSpread && (
            <span className="text-slate-400 text-[10.5px]">虛線 0% 平價基準</span>
          )}
        </div>
      </div>

      {data.length < 2 ? (
        <div style={{ height: H }} className="flex items-center justify-center text-xs text-[var(--text-muted)]">
          載入歷史序列中…
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          style={{ height: H }}
          className="w-full cursor-crosshair block overflow-visible"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * W - padL;
            const ratio = Math.min(1, Math.max(0, relX / Math.max(1, plotW)));
            setHoverIdx(Math.round(ratio * (data.length - 1)));
          }}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={primaryStroke} stopOpacity="0.17" />
              <stop offset="100%" stopColor={primaryStroke} stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* 4 Y-Axis Ticks & 10% Opacity Horizontal Dashed Gridlines */}
          {yTicks.map((tv, idx) => {
            const y = H - padY - ((tv - minV) / range) * (H - padY * 2);
            return (
              <g key={`yt-${idx}`}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  stroke="rgba(148, 163, 184, 0.10)"
                  strokeDasharray="3 3"
                />
                <text
                  x={padL - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="#64748B"
                  fontSize="11"
                  fontFamily="var(--font-mono)"
                  className="tabular-nums"
                >
                  {tv > 0 ? `+${formatPrice(tv, 1)}%` : `${formatPrice(tv, 1)}%`}
                </text>
              </g>
            );
          })}

          {/* Explicit 0% Parity / Baseline (#64748B 1.25px 4 4) */}
          {zeroInRange && (
            <line
              x1={padL}
              y1={zeroY}
              x2={W - padR}
              y2={zeroY}
              stroke="#64748B"
              strokeWidth={1.25}
              strokeDasharray="4 4"
            />
          )}

          <path d={symArea} fill={`url(#${gradId})`} className="svg-smooth-morph" />

          {/* Benchmark Curve: #64748B 1.25px Dashed 4 4 */}
          {!isSpread && (
            <path
              d={idxLine}
              fill="none"
              stroke="#64748B"
              strokeWidth={1.25}
              strokeDasharray="4 4"
              className="svg-smooth-morph"
            />
          )}

          {/* Primary Curve */}
          <path
            d={symLine}
            fill="none"
            stroke={primaryStroke}
            strokeWidth={2.2}
            className="svg-smooth-morph"
          />

          {symPts.length > 0 && (
            <circle
              cx={symPts[symPts.length - 1].x}
              cy={symPts[symPts.length - 1].y}
              r={3.2}
              fill={primaryStroke}
            />
          )}

          {hoverIdx !== null && symPts[hoverIdx] && idxPts[hoverIdx] && (
            <g>
              <line
                x1={symPts[hoverIdx].x}
                y1={padY / 2}
                x2={symPts[hoverIdx].x}
                y2={H - padY}
                stroke="rgba(148, 163, 184, 0.45)"
                strokeDasharray="2 2"
                strokeWidth={1.1}
              />
              <circle cx={symPts[hoverIdx].x} cy={symPts[hoverIdx].y} r={4} fill={primaryStroke} />
              {!isSpread && (
                <circle cx={idxPts[hoverIdx].x} cy={idxPts[hoverIdx].y} r={3.5} fill="#cbd5e1" />
              )}
            </g>
          )}
        </svg>
      )}

      <div className="flex items-center justify-between text-[10.5px] num-mono tabular-nums text-[#64748B] pt-1 pl-9 pr-2">
        <span>{data[0]?.date?.slice(5) ?? ""}</span>
        {midDate1 && <span>{midDate1.slice(5)}</span>}
        {midDate2 && <span>{midDate2.slice(5)}</span>}
        <span>{(active?.date ?? data[data.length - 1]?.date ?? "").slice(5)}</span>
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
              <stop offset="0%" stopColor="#2dd4bf" />
              <stop offset="100%" stopColor="#38bdf8" />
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
