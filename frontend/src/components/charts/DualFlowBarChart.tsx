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
    ? flows.slice(-12).map((f) => ({
        label: f.date.slice(5),
        v1: f.foreign_lots,
        v2: f.trust_lots,
        total: f.total_lots,
        summary: `${f.date.slice(5)}｜外資 ${f.foreign_lots > 0 ? "+" : ""}${f.foreign_lots.toLocaleString()} 張 · 投信 ${
          f.trust_lots > 0 ? "+" : ""
        }${f.trust_lots.toLocaleString()} 張`,
      }))
    : (fallbackVolumes ?? []).slice(-12).map((b) => {
        const dir = b.close >= b.open ? 1 : -1;
        const lots = Math.round(b.volume / 1000);
        return {
          label: b.date.slice(5, 10),
          v1: lots * dir,
          v2: 0,
          total: lots * dir,
          summary: `${b.date.slice(5, 10)}｜成交量 ${lots.toLocaleString()} 張`,
        };
      });

  const maxAbs = Math.max(
    1,
    ...items.flatMap((i) => [Math.abs(i.v1), Math.abs(i.v2)])
  );

  const activeItem = hoverIdx !== null ? items[hoverIdx] : items[items.length - 1];

  return (
    <div className="terminal-card p-4 flex flex-col justify-between h-full select-none">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-bold">
          {hasFlows ? "三大法人買賣超柱狀圖 (張)" : "量能多空動能 (張)"}
        </span>
        <div className="flex items-center gap-2.5 text-[11px] text-[var(--text-secondary)]">
          <span className="flex items-center gap-1">
            <i className="w-2.5 h-2.5 rounded-xs bg-[var(--mkt-up)] inline-block" />
            買超
          </span>
          <span className="flex items-center gap-1">
            <i className="w-2.5 h-2.5 rounded-xs bg-[var(--mkt-down)] inline-block" />
            賣超
          </span>
          {hasFlows && (
            <span className="flex items-center gap-1">
              <i className="w-2.5 h-2.5 rounded-xs bg-amber-400 inline-block" />
              投信
            </span>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="h-[176px] flex items-center justify-center text-xs text-[var(--text-muted)]">
          暫無籌碼序列
        </div>
      ) : (
        <div className="relative h-[176px] flex items-stretch justify-between gap-1 px-1">
          {/* Zero Centerline */}
          <div className="absolute left-0 right-0 top-1/2 h-px bg-[var(--border-subtle)] pointer-events-none" />

          {items.map((it, idx) => {
            const h1 = Math.max(4, Math.round((Math.abs(it.v1) / maxAbs) * 76));
            const h2 = Math.max(3, Math.round((Math.abs(it.v2) / maxAbs) * 76));
            const isHot = hoverIdx === idx;
            return (
              <div
                key={`${it.label}-${idx}`}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className={`flex-1 flex flex-col cursor-pointer rounded-md transition ${
                  isHot ? "bg-[var(--bg-surface-2)]/80" : ""
                }`}
              >
                {/* Upper Half (Net Buy > 0) */}
                <div className="flex-1 flex items-end justify-center gap-0.5 pb-[1px]">
                  {it.v1 > 0 && (
                    <div
                      style={{ height: `${h1}px`, backgroundColor: "var(--mkt-up)" }}
                      className="w-2.5 rounded-t-xs bar-grow-up opacity-90"
                    />
                  )}
                  {hasFlows && it.v2 > 0 && (
                    <div
                      style={{ height: `${h2}px` }}
                      className="w-2 rounded-t-xs bg-amber-400 bar-grow-up"
                    />
                  )}
                </div>

                {/* Lower Half (Net Sell < 0) */}
                <div className="flex-1 flex items-start justify-center gap-0.5 pt-[1px]">
                  {it.v1 < 0 && (
                    <div
                      style={{ height: `${h1}px`, backgroundColor: "var(--mkt-down)" }}
                      className="w-2.5 rounded-b-xs bar-grow-down opacity-90"
                    />
                  )}
                  {hasFlows && it.v2 < 0 && (
                    <div
                      style={{ height: `${h2}px` }}
                      className="w-2 rounded-b-xs bg-amber-500/70 bar-grow-down"
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="pt-1.5 flex items-center justify-between text-[11px] num-mono text-[var(--text-secondary)]">
        <span className="truncate font-semibold">{activeItem?.summary ?? "—"}</span>
        <span className="text-[10px] text-[var(--text-muted)] shrink-0">
          {items[0]?.label ?? ""} ~ {items[items.length - 1]?.label ?? ""}
        </span>
      </div>
    </div>
  );
}
