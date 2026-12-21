"use client";

import React, { useEffect, useState } from "react";
import {
  fetchApi,
  type GlobalOverviewResponse,
  type MarketChartResponse,
} from "@/lib/api";
import { CandlestickMaChart } from "@/components/charts/CandlestickMaChart";
import { DualSmoothCurveChart } from "@/components/charts/DualSmoothCurveChart";
import { GlobalSituationRadarCard } from "@/components/charts/GlobalSituationRadarCard";
import { StateBadge } from "@/components/ui/StatePrimitives";

const TIMEFRAMES = ["3M", "6M", "1Y"] as const;

export default function GlobalMonitorPage() {
  const [overview, setOverview] = useState<GlobalOverviewResponse | null>(null);
  const [selectedSymbol, setSelectedSymbol] = useState<string>("^SOX");
  const [timeframe, setTimeframe] = useState<string>("6M");
  const [chart, setChart] = useState<MarketChartResponse | null>(null);

  useEffect(() => {
    fetchApi<GlobalOverviewResponse>("/global/overview")
      .then(setOverview)
      .catch(() => null);
  }, []);

  useEffect(() => {
    fetchApi<MarketChartResponse>(
      `/market/chart/${encodeURIComponent(selectedSymbol)}?timeframe=${timeframe}`
    )
      .then(setChart)
      .catch(() => null);
  }, [selectedSymbol, timeframe]);

  const quotes = overview?.quotes ?? [];
  const adrPrem = overview?.live_adr_premium_pct;

  return (
    <div className="space-y-4">
      <GlobalSituationRadarCard />

      {/* Top Global Heatmap Tiles (Click any global anchor to inspect dynamic curves) */}
      <section className="terminal-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <h1 className="text-sm sm:text-base font-bold">國際股市、匯率與台積電 ADR 即時監控</h1>
            {adrPrem != null && (
              <span className="num-mono text-xs px-2.5 py-0.5 rounded-full bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-semibold">
                TSM ADR 溢價率 {adrPrem > 0 ? "+" : ""}
                {adrPrem}%
              </span>
            )}
          </div>
          <StateBadge
            code="NORMAL"
            customLabel={overview?.clock.us_session_label ?? "國際行情已同步"}
          />
        </div>

        {(() => {
          const isMacro = (sym: string) =>
            ["TWD=X", "^TNX", "^VIX", "CL=F", "GC=F", "DX-Y.NYB", "00679B"].includes(sym);
          const isAsia = (sym: string) =>
            ["^TWII", "^TWOII", "^N225", "^KS11", "^HSI", "0050", "2330"].includes(sym);
          const groups = [
            { title: "美股與半導體核心", items: quotes.filter((q) => !isMacro(q.symbol) && !isAsia(q.symbol)) },
            { title: "台股與亞洲主要指數", items: quotes.filter((q) => isAsia(q.symbol)) },
            { title: "匯率・債市・避險與原物料", items: quotes.filter((q) => isMacro(q.symbol)) },
          ].filter((g) => g.items.length > 0);
          return (
            <div className="space-y-3">
              {groups.map((grp) => (
                <div key={grp.title} className="space-y-1.5">
                  <div className="text-[11px] font-bold text-[var(--text-muted)]">{grp.title}</div>
                  <div
                    className={`grid gap-2 ${
                      grp.items.length === 4
                        ? "grid-cols-2 sm:grid-cols-4"
                        : grp.items.length <= 5
                          ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5"
                          : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6"
                    }`}
                  >
                    {grp.items.map((q) => {
                      const chg = q.change_pct ?? 0;
                      const active = q.symbol === selectedSymbol;
                      return (
                        <button
                          key={q.symbol}
                          type="button"
                          onClick={() => setSelectedSymbol(q.symbol)}
                          className={`p-2.5 rounded-xl text-left transition cursor-pointer ${
                            active
                              ? "bg-[var(--accent-cyan-soft)] ring-1 ring-teal-400/50"
                              : "bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)]"
                          }`}
                        >
                          <div className="num-mono text-[11px] font-bold text-[var(--accent-cyan)] truncate">
                            {q.symbol}
                          </div>
                          <div className="text-[10.5px] text-[var(--text-secondary)] truncate">
                            {q.name_zh}
                          </div>
                          <div className="num-mono text-xs font-extrabold mt-1">
                            {q.price != null ? q.price.toLocaleString() : "--"}
                          </div>
                          <div
                            className={`num-mono text-[11px] font-semibold ${
                              chg > 0 ? "mkt-up-text" : chg < 0 ? "mkt-down-text" : "text-[var(--text-muted)]"
                            }`}
                          >
                            {chg > 0 ? "+" : ""}
                            {chg.toFixed(2)}%
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          );
        })()}
      </section>

      {/* Main Global Chart + Right Cross-Market Spread Curves */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <section className="xl:col-span-7 terminal-card p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <span className="num-mono text-sm font-bold text-[var(--accent-cyan)]">
                {selectedSymbol}
              </span>
              <span className="text-sm font-semibold">
                {chart?.instrument.name_zh ?? ""}
              </span>
              {chart?.quote && (
                <span className="num-mono text-sm font-extrabold ml-1">
                  {chart.quote.price.toLocaleString()}
                </span>
              )}
            </div>

            <div className="flex rounded-lg bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)] text-[11px] num-mono">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`px-2.5 py-0.5 rounded-md cursor-pointer ${
                    timeframe === tf
                      ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          <CandlestickMaChart
            bars={chart?.series ?? []}
            visibleBarsCount={chart?.visible_bars ?? 130}
            height={415}
            showVolume={selectedSymbol !== "^TNX" && selectedSymbol !== "TWD=X" && selectedSymbol !== "^VIX"}
            showMAs
          />
        </section>

        <div className="xl:col-span-5 flex flex-col gap-4">
          <div className="flex-1 min-h-[188px]">
            <DualSmoothCurveChart
              symbol="ADR溢價"
              title="TSM ADR 換算台幣溢價率曲線 (60D)"
              benchmarkLabel="平價基準"
              data={overview?.adr_spread_curve ?? []}
            />
          </div>

          <div className="flex-1 min-h-[188px]">
            <DualSmoothCurveChart
              symbol="^SOX"
              title="費城半導體 (^SOX) vs 0050 聯動曲線 (60D)"
              benchmarkLabel="0050"
              data={overview?.sox_0050_curve ?? []}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
