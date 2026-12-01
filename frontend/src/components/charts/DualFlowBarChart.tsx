"use client";

import React, { useState } from "react";

export interface FlowPoint {
  date: string;
  foreign_lots: number;
  trust_lots: number;
  total_lots: number;
}

export function DualFlowBarChart({
  flows,
  fallbackVolumes,
}: {
  flows: FlowPoint[];
  fallbackVolumes?: Array<{ date: string; volume: number; close: number; open: number }>;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const hasFlows = flows.length > 0;
  const items = hasFlows
    ? flows.slice(-10).map((f) => ({
        label: f.date.slice(5),
        v1: f.foreign_lots,
        v2: f.trust_lots,
        summary: `${f.date.slice(5)} 外資 ${f.foreign_lots > 0 ? "+" : ""}${f.foreign_lots}張 · 投信 ${
          f.trust_lots > 0 ? "+" : ""
        }${f.trust_lots}張`,
      }))
    : (fallbackVolumes ?? []).slice(-10).map((b) => ({
        label: b.date.slice(5, 10),
        v1: Math.round(b.volume / 1000),
        v2: Math.round((Math.abs(b.close - b.open) / Math.max(b.open, 1)) * 10000),
        summary: `${b.date.slice(5, 10)} 成交量 ${Math.round(b.volume / 1000).toLocaleString()} 張`,
      }));

  const maxAbs = Math.max(
    1,
    ...items.flatMap((i) => [Math.abs(i.v1), Math.abs(i.v2)])
  );

  const activeItem = hoverIdx !== null ? items[hoverIdx] : items[items.length - 1];

  return (
    <div className="terminal-card p-4 flex flex-col justify-between h-full">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-semibold">
          {hasFlows ? "法人籌碼動能 (外資 / 投信)" : "量能與振幅動能"}
        </span>
        <div className="flex items-center gap-2 text-[10px] text-[var(--text-secondary)]">
          <span className="flex items-center gap-1">
            <i className="w-2 h-2 rounded-full bg-cyan-400 inline-block" />
            {hasFlows ? "外資" : "量能"}
          </span>
          <span className="flex items-center gap-1">
            <i className="w-2 h-2 rounded-full bg-purple-400 inline-block" />
            {hasFlows ? "投信" : "波動"}
          </span>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="h-[132px] flex items-center justify-center text-xs text-[var(--text-muted)]">
          無籌碼序列
        </div>
      ) : (
        <div className="h-[132px] flex items-end justify-between gap-1.5 pt-2 px-1 border-b border-[var(--border-subtle)]">
          {items.map((it, idx) => {
            const h1 = Math.max(8, Math.round((Math.abs(it.v1) / maxAbs) * 108));
            const h2 = Math.max(6, Math.round((Math.abs(it.v2) / maxAbs) * 108));
            return (
              <div
                key={`${it.label}-${idx}`}
                onMouseEnter={() => setHoverIdx(idx)}
                className="flex-1 flex flex-col items-center gap-1 cursor-pointer group"
              >
                <div className="w-full flex items-end justify-center gap-0.5 h-[112px]">
                  <div
                    style={{ height: `${h1}px` }}
                    className={`w-2 rounded-t-sm transition-all ${
                      it.v1 >= 0
                        ? "bg-gradient-to-t from-cyan-600 to-cyan-300"
                        : "bg-gradient-to-t from-slate-600 to-cyan-500/60"
                    } group-hover:brightness-125`}
                  />
                  <div
                    style={{ height: `${h2}px` }}
                    className={`w-2 rounded-t-sm transition-all ${
                      it.v2 >= 0
                        ? "bg-gradient-to-t from-purple-700 to-fuchsia-400"
                        : "bg-gradient-to-t from-slate-700 to-purple-500/60"
                    } group-hover:brightness-125`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="pt-2 flex items-center justify-between text-[11px] num-mono text-[var(--text-secondary)]">
        <span className="truncate">{activeItem?.summary ?? "--"}</span>
      </div>
    </div>
  );
}
