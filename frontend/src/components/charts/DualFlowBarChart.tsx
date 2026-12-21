"use client";

import React, { useState } from "react";
import { formatInt, formatSignedInt } from "@/lib/format";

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
    ? flows.slice(-15).map((f) => {
        const totalInt = Math.round(f.total_lots);
        const foreignInt = Math.round(f.foreign_lots);
        const trustInt = Math.round(f.trust_lots);
        const dealerInt = totalInt - foreignInt - trustInt;
        return {
          label: f.date.slice(5),
          total: totalInt,
          foreign: foreignInt,
          trust: trustInt,
          dealer: dealerInt,
          summary: `${f.date.slice(5)}｜三大法人合計 ${formatSignedInt(totalInt)} 張（外資 ${formatSignedInt(
            foreignInt
          )} · 投信 ${formatSignedInt(trustInt)} · 自營 ${formatSignedInt(dealerInt)}）`,
        };
      })
    : (fallbackVolumes ?? []).slice(-15).map((b) => {
        const dir = b.close >= b.open ? 1 : -1;
        const lots = Math.round(b.volume / 1000);
        return {
          label: b.date.slice(5, 10),
          total: lots * dir,
          foreign: lots * dir,
          trust: 0,
          dealer: 0,
          summary: `${b.date.slice(5, 10)}｜成交量 ${formatInt(lots)} 張`,
        };
      });

  const absVals = items.flatMap((i) => [Math.abs(i.total), Math.abs(i.trust)]).filter((v) => v > 0);
  const maxAbs = Math.max(1, ...absVals);

  // Dampened sqrt scale prevents 1 extreme spike day from squashing 14 normal trading days into 2px dots
  const scaleHeight = (val: number, maxPx = 70) => {
    const a = Math.abs(val);
    if (a <= 0) return 0;
    const ratio = Math.min(1, a / maxAbs);
    return Math.max(5, Math.round(Math.pow(ratio, 0.58) * maxPx));
  };

  const activeItem = hoverIdx !== null ? items[hoverIdx] : items[items.length - 1];
  const midLabel1 = items.length >= 4 ? items[Math.floor((items.length - 1) / 3)]?.label : null;
  const midLabel2 = items.length >= 4 ? items[Math.floor(((items.length - 1) * 2) / 3)]?.label : null;

  return (
    <div className="terminal-card p-4 flex flex-col justify-between h-full select-none">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-xs font-bold text-[var(--text-primary)]">
          {hasFlows ? "三大法人買賣超柱狀圖 (張)" : "日成交量能動能 (張)"}
        </span>
        <div className="flex items-center gap-2.5 text-[11px] text-[var(--text-secondary)]">
          <span className="flex items-center gap-1" title="三大法人當日合計淨買超">
            <i className="w-2.5 h-2.5 rounded-xs bg-[var(--mkt-up)] inline-block" />
            合計買超
          </span>
          <span className="flex items-center gap-1" title="三大法人當日合計淨賣超">
            <i className="w-2.5 h-2.5 rounded-xs bg-[var(--mkt-down)] inline-block" />
            合計賣超
          </span>
          {hasFlows && (
            <span className="flex items-center gap-1" title="投信單項買賣超方向（上為買超、下為賣超）">
              <i className="w-2 h-2.5 rounded-xs bg-amber-400 inline-block" />
              投信動向
            </span>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="h-[180px] flex items-center justify-center text-xs text-[var(--text-muted)]">
          暫無籌碼序列
        </div>
      ) : (
        <div className="flex items-stretch gap-1.5 h-[180px]">
          {/* Y-Axis Scale Column */}
          <div className="w-13 shrink-0 flex flex-col justify-between py-1 text-[11px] num-mono tabular-nums text-[#64748B] text-right pr-1.5">
            <span>+{formatInt(maxAbs)}</span>
            <span>0</span>
            <span>-{formatInt(maxAbs)}</span>
          </div>

          {/* Plot Area with 10% Faint Horizontal Dashed Gridlines & Zero Axis */}
          <div className="relative flex-1 flex items-stretch justify-between gap-1 px-1">
            <div
              style={{ borderColor: "rgba(148,163,184,0.10)" }}
              className="absolute left-0 right-0 top-[20%] border-t border-dashed pointer-events-none"
            />
            <div className="absolute left-0 right-0 top-1/2 h-px bg-white/15 pointer-events-none" />
            <div
              style={{ borderColor: "rgba(148,163,184,0.10)" }}
              className="absolute left-0 right-0 bottom-[20%] border-t border-dashed pointer-events-none"
            />

            {items.map((it, idx) => {
              const hTotal = scaleHeight(it.total, 72);
              const hTrust = scaleHeight(it.trust, 66);
              const isHot = hoverIdx === idx;
              return (
                <div
                  key={`${it.label}-${idx}`}
                  onMouseEnter={() => setHoverIdx(idx)}
                  onMouseLeave={() => setHoverIdx(null)}
                  title={it.summary}
                  className={`flex-1 flex flex-col cursor-pointer rounded-md transition ${
                    isHot ? "bg-slate-800/75" : ""
                  }`}
                >
                  {/* Upper Half (Net Buy > 0) */}
                  <div className="flex-1 flex items-end justify-center gap-0.5 pb-[1px]">
                    {it.total > 0 && (
                      <div
                        style={{ height: `${hTotal}px`, backgroundColor: "var(--mkt-up)" }}
                        className="w-2.5 sm:w-3 rounded-t-xs bar-grow-up opacity-90"
                      />
                    )}
                    {hasFlows && it.trust > 0 && (
                      <div
                        style={{ height: `${hTrust}px` }}
                        className="w-1.5 rounded-t-xs bg-amber-400 bar-grow-up"
                      />
                    )}
                  </div>

                  {/* Lower Half (Net Sell < 0) */}
                  <div className="flex-1 flex items-start justify-center gap-0.5 pt-[1px]">
                    {it.total < 0 && (
                      <div
                        style={{ height: `${hTotal}px`, backgroundColor: "var(--mkt-down)" }}
                        className="w-2.5 sm:w-3 rounded-b-xs bar-grow-down opacity-90"
                      />
                    )}
                    {hasFlows && it.trust < 0 && (
                      <div
                        style={{ height: `${hTrust}px` }}
                        className="w-1.5 rounded-b-xs bg-amber-500/75 bar-grow-down"
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="pt-1.5 space-y-0.5">
        <div className="flex items-center justify-between text-[10.5px] num-mono tabular-nums text-[#64748B] pl-14 pr-1">
          <span>{items[0]?.label ?? ""}</span>
          {midLabel1 && <span>{midLabel1}</span>}
          {midLabel2 && <span>{midLabel2}</span>}
          <span>{items[items.length - 1]?.label ?? ""}</span>
        </div>
        <div className="text-[11px] num-mono text-[var(--text-secondary)] truncate font-medium">
          {activeItem?.summary ?? "—"}
        </div>
      </div>
    </div>
  );
}
