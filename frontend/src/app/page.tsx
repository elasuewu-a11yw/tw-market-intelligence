"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Plus, Sparkles } from "lucide-react";
import {
  fetchApi,
  type MarketChartResponse,
  type MarketOverviewResponse,
} from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import { CandlestickMaChart } from "@/components/charts/CandlestickMaChart";
import { ForecastConeChart } from "@/components/charts/ForecastConeChart";
import { NeuralTopologyGraph } from "@/components/charts/NeuralTopologyGraph";
import { DualFlowBarChart } from "@/components/charts/DualFlowBarChart";
import {
  DualSmoothCurveChart,
  RadialDonutGauge,
} from "@/components/charts/DualSmoothCurveChart";
import { ActionBadge, ActionStanceCard } from "@/components/ui/ActionStanceCard";

const TIMEFRAMES = ["60m", "3M", "6M", "1Y", "2Y"] as const;

export default function DashboardPage() {
  const { openAiWithPrompt } = useTerminalPreferences();
  const [overview, setOverview] = useState<MarketOverviewResponse | null>(null);
  const [selectedSymbol, setSelectedSymbol] = useState<string>("0050");
  const [timeframe, setTimeframe] = useState<string>("6M");
  const [priceTrack, setPriceTrack] = useState<"split" | "tr" | "raw">("split");
  const [bottomTab, setBottomTab] = useState<"forecast" | "twii">("forecast");
  const [mainChart, setMainChart] = useState<MarketChartResponse | null>(null);
  const [indexChart, setIndexChart] = useState<MarketChartResponse | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const [ov, idx] = await Promise.all([
        fetchApi<MarketOverviewResponse>("/market/overview"),
        fetchApi<MarketChartResponse>("/market/chart/%5ETWII?timeframe=6M"),
      ]);
      setOverview(ov);
      setIndexChart(idx);
    } catch {
      // Handled gracefully
    }
  }, []);

  const loadMainChart = useCallback(async (sym: string, tf: string) => {
    try {
      const res = await fetchApi<MarketChartResponse>(
        `/market/chart/${encodeURIComponent(sym)}?timeframe=${tf}`
      );
      setMainChart(res);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    loadOverview();
    const handler = () => {
      loadOverview();
      loadMainChart(selectedSymbol, timeframe);
    };
    window.addEventListener("twmi-quotes-refreshed", handler);
    return () => window.removeEventListener("twmi-quotes-refreshed", handler);
  }, [loadOverview, loadMainChart, selectedSymbol, timeframe]);

  useEffect(() => {
    loadMainChart(selectedSymbol, timeframe);
  }, [selectedSymbol, timeframe, loadMainChart]);

  const universeQuotes = (overview?.quotes ?? []).filter(
    (q) => q.is_initial_20 || q.is_custom
  );
  const twiiQuote = (overview?.quotes ?? []).find((q) => q.symbol === "^TWII");
  const activeQuote = mainChart?.quote;
  const fc5d = (mainChart?.forecasts ?? []).find((f) => f.horizon === "5D");

  return (
    <div className="space-y-3.5 xl:space-y-0">
      {/* Mobile Quick Stock Switcher Pills (< 1280px) for instant 1-tap switching */}
      <div className="xl:hidden flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {universeQuotes.map((q) => {
          const active = q.symbol === selectedSymbol;
          return (
            <button
              key={q.symbol}
              type="button"
              onClick={() => setSelectedSymbol(q.symbol)}
              className={`shrink-0 px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                active
                  ? "bg-[var(--accent-cyan-soft)] border-[var(--border-strong)] text-[var(--accent-cyan)]"
                  : "bg-[var(--bg-surface-1)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
              }`}
            >
              <span className="num-mono">{q.symbol}</span>
              <span>{q.name_zh}</span>
            </button>
          );
        })}
        <Link
          href="/radar"
          className="shrink-0 px-3 py-1.5 rounded-xl border border-dashed border-[var(--border-strong)] text-xs font-bold text-[var(--accent-cyan)] inline-flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" /> 新增股票
        </Link>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* LEFT COLUMN (Desktop Order 1, Mobile Order 2 so Charts appear right at the top on phones!) */}
        <div className="xl:col-span-3 order-2 xl:order-1 flex flex-col gap-4">
          <section className="terminal-card p-3.5 flex flex-col">
            <div className="flex items-center justify-between px-1 pb-2.5 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm sm:text-xs font-bold tracking-wide">
                Symbols &amp; 5D Forecast
              </h2>
              <Link
                href="/radar"
                className="text-xs sm:text-[11px] text-[var(--accent-cyan)] hover:underline num-mono font-semibold"
              >
                +新增/比較 ({universeQuotes.length}) →
              </Link>
            </div>

            <div className="grid grid-cols-12 text-xs sm:text-[10px] text-[var(--text-muted)] px-1.5 py-1.5">
              <span className="col-span-4">標的</span>
              <span className="col-span-3 text-right">現價</span>
              <span className="col-span-2 text-right">5D</span>
              <span className="col-span-3 text-right">評級</span>
            </div>

            <div className="divide-y divide-[var(--border-subtle)] max-h-[310px] overflow-y-auto pr-0.5">
              {universeQuotes.slice(0, 16).map((q) => {
                const p5 = q.pred_5d_pct ?? 0;
                const dir = q.pred_5d_direction ?? "FLAT";
                const isSelected = q.symbol === selectedSymbol;
                return (
                  <button
                    key={q.symbol}
                    type="button"
                    onClick={() => setSelectedSymbol(q.symbol)}
                    className={`w-full grid grid-cols-12 items-center py-2.5 sm:py-2 px-1.5 text-sm sm:text-xs transition cursor-pointer rounded ${
                      isSelected
                        ? "bg-[var(--accent-cyan-soft)]"
                        : "hover:bg-[var(--bg-surface-2)]"
                    }`}
                  >
                    <div className="col-span-4 text-left truncate">
                      <span className="num-mono font-bold text-[var(--text-primary)] mr-1">
                        {q.symbol}
                      </span>
                      <span className="text-xs sm:text-[11px] text-[var(--text-secondary)]">
                        {q.name_zh}
                      </span>
                    </div>
                    <div className="col-span-3 text-right num-mono font-semibold">
                      {q.price != null ? q.price.toFixed(1) : "--"}
                    </div>
                    <div
                      className={`col-span-2 text-right num-mono text-xs sm:text-[11px] font-semibold ${
                        dir === "UP"
                          ? "mkt-up-text"
                          : dir === "DOWN"
                            ? "mkt-down-text"
                            : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {q.pred_5d_pct != null ? `${p5 > 0 ? "+" : ""}${p5.toFixed(1)}%` : "--"}
                    </div>
                    <div className="col-span-3 flex justify-end">
                      <ActionBadge
                        code={q.action_signal?.code}
                        label={q.action_signal?.label_zh}
                        compact
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Market Overview + Dual Radial Donut Rings */}
          <section className="terminal-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm sm:text-xs font-bold tracking-wide">Market Overview</h2>
              <span className="num-mono text-xs sm:text-[10px] text-[var(--text-muted)]">
                {universeQuotes.length} Tickers
              </span>
            </div>

            <div className="space-y-2 text-sm sm:text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-secondary)]">漲 / 跌 / 平盤家數</span>
                <span className="num-mono font-semibold">
                  <em className="not-italic mkt-up-text">
                    {overview?.metrics.up_count ?? 0}
                  </em>{" "}
                  /{" "}
                  <em className="not-italic mkt-down-text">
                    {overview?.metrics.down_count ?? 0}
                  </em>{" "}
                  / {overview?.metrics.flat_count ?? 0}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-secondary)]">TSM ADR 溢價 / 費半</span>
                <span className="num-mono font-semibold text-[var(--accent-cyan)]">
                  {overview?.metrics.tsm_adr_premium_pct != null
                    ? `${overview.metrics.tsm_adr_premium_pct > 0 ? "+" : ""}${overview.metrics.tsm_adr_premium_pct}%`
                    : "--"}{" "}
                  /{" "}
                  {overview?.metrics.sox_change_pct != null
                    ? `${overview.metrics.sox_change_pct > 0 ? "+" : ""}${overview.metrics.sox_change_pct}%`
                    : "--"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-secondary)]">八因子綜合多空分</span>
                <span className="num-mono font-bold text-[var(--accent-cyan)]">
                  {mainChart?.factors
                    ? `${mainChart.factors.composite_score > 0 ? "+" : ""}${mainChart.factors.composite_score}`
                    : "--"}
                </span>
              </div>
            </div>

            <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-around">
              <RadialDonutGauge
                valuePct={overview?.metrics.up_ratio_pct ?? 50}
                label="多方廣度"
                gradId="donutBreadth"
              />
              <RadialDonutGauge
                valuePct={fc5d?.prob_up_pct ?? 50}
                label={`${selectedSymbol} 5D看漲率`}
                gradId="donutUpProb"
              />
            </div>
          </section>

          {/* Compact Neon AI Action Signal & Reasons Card */}
          <ActionStanceCard
            symbol={selectedSymbol}
            signal={mainChart?.action_signal}
            extraAction={
              <Link
                href={`/stock/${encodeURIComponent(selectedSymbol)}`}
                className="inline-flex items-center gap-0.5 text-[var(--accent-cyan)] font-semibold shrink-0 hover:underline"
              >
                詳情 <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            }
          />
        </div>

        {/* CENTER COLUMN (Mobile Order 1 -> Live Charts & Forecast Cone appear immediately above fold!) */}
        <div className="xl:col-span-6 order-1 xl:order-2 flex flex-col gap-4">
          <section className="terminal-card p-3.5 sm:p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-baseline gap-2.5">
                <h1 className="text-base sm:text-lg font-extrabold tracking-tight">
                  <span className="num-mono text-[var(--accent-cyan)] mr-1.5">
                    {selectedSymbol}
                  </span>
                  {mainChart?.instrument.name_zh ?? "元大台灣50"}
                </h1>
                {activeQuote && (
                  <div className="flex items-baseline gap-1.5 num-mono">
                    <span className="text-lg font-extrabold">
                      {activeQuote.price.toFixed(2)}
                    </span>
                    <span
                      className={`text-sm sm:text-xs font-bold ${
                        (activeQuote.change_pct ?? 0) >= 0
                          ? "mkt-up-text"
                          : "mkt-down-text"
                      }`}
                    >
                      {(activeQuote.change_pct ?? 0) >= 0 ? "+" : ""}
                      {(activeQuote.change_pct ?? 0).toFixed(2)}%
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() =>
                    openAiWithPrompt(`${selectedSymbol} 現在建議買入還是觀望？防守支撐與目標價在哪？`)
                  }
                  className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-cyan-500/15 to-purple-500/20 border border-[var(--border-strong)] text-xs font-bold text-[var(--accent-cyan)] inline-flex items-center gap-1 cursor-pointer hover:opacity-90"
                >
                  <Sparkles className="w-3.5 h-3.5" /> AI 診斷
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex rounded-lg bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)] text-xs sm:text-[11px]">
                  {(
                    [
                      ["split", "分割還原"],
                      ["tr", "總報酬"],
                      ["raw", "原始價"],
                    ] as const
                  ).map(([code, lbl]) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setPriceTrack(code)}
                      className={`px-2.5 py-1 sm:px-2 sm:py-0.5 rounded-md cursor-pointer transition ${
                        priceTrack === code
                          ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-semibold"
                          : "text-[var(--text-muted)]"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                <div className="flex rounded-lg bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)] text-xs num-mono">
                  {TIMEFRAMES.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => setTimeframe(tf)}
                      className={`px-2.5 py-1 sm:px-2 sm:py-0.5 rounded-md cursor-pointer transition ${
                        timeframe === tf
                          ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <CandlestickMaChart
              bars={mainChart?.series ?? []}
              visibleBarsCount={mainChart?.visible_bars}
              height={315}
              showVolume
              showMAs
              priceTrack={priceTrack}
            />
          </section>

          {/* Bottom Visual Chart: Default = AI Stock Trend Forecast Cone (1D-20D) | Switchable to ^TWII */}
          <section className="terminal-card p-3.5 sm:p-4 space-y-2.5 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)] text-xs">
                <button
                  type="button"
                  onClick={() => setBottomTab("forecast")}
                  className={`px-3 py-1.5 sm:py-1 rounded-md font-semibold cursor-pointer transition ${
                    bottomTab === "forecast"
                      ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  AI 預測趨勢扇形圖 (1D–20D)
                </button>
                <button
                  type="button"
                  onClick={() => setBottomTab("twii")}
                  className={`px-3 py-1.5 sm:py-1 rounded-md font-medium cursor-pointer transition ${
                    bottomTab === "twii"
                      ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  加權指數 ({twiiQuote?.price?.toLocaleString() ?? "^TWII"})
                </button>
              </div>

              <Link
                href="/forecast"
                className="text-xs sm:text-[11px] text-[var(--accent-cyan)] hover:underline num-mono font-semibold"
              >
                開啟預測中心 →
              </Link>
            </div>

            {bottomTab === "forecast" ? (
              <ForecastConeChart
                symbol={selectedSymbol}
                historyBars={mainChart?.series ?? []}
                forecasts={mainChart?.forecasts ?? []}
                support1={mainChart?.technical?.support_1}
                resistance1={mainChart?.technical?.resistance_1}
                height={205}
              />
            ) : (
              <CandlestickMaChart
                bars={indexChart?.series ?? []}
                visibleBarsCount={indexChart?.visible_bars ?? 130}
                height={205}
                showVolume={false}
                showMAs
              />
            )}
          </section>
        </div>

        {/* RIGHT COLUMN */}
        <div className="xl:col-span-3 order-3 flex flex-col gap-4">
          <NeuralTopologyGraph
            symbol={selectedSymbol}
            price={activeQuote?.price}
            hv20={mainChart?.hv20_annualized_pct}
            ma20={mainChart?.latest_mas?.MA20}
            whalePct={mainChart?.tdcc?.whale_400_pct}
            etfPremPct={activeQuote?.etf_premium_discount_pct}
            factors={mainChart?.factors?.items}
            forecasts={mainChart?.forecasts}
          />

          <div className="flex-1 min-h-[185px]">
            <DualFlowBarChart
              flows={mainChart?.institutional_flows ?? []}
              fallbackVolumes={mainChart?.series}
            />
          </div>

          <div className="flex-1 min-h-[185px]">
            <DualSmoothCurveChart
              symbol={selectedSymbol}
              data={mainChart?.relative_curve ?? []}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
