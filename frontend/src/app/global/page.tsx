"use client";

import React, { useEffect, useState } from "react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type GlobalOverviewResponse,
  type InstrumentItem,
  type MarketChartResponse,
} from "@/lib/api";
import { CandlestickMaChart } from "@/components/charts/CandlestickMaChart";
import { DualSmoothCurveChart } from "@/components/charts/DualSmoothCurveChart";
import { GlobalSituationRadarCard } from "@/components/charts/GlobalSituationRadarCard";
import { StateBadge } from "@/components/ui/StatePrimitives";
import { SkeletonBlock } from "@/components/ui/V3Primitives";
import { formatPrice, formatSignedPct } from "@/lib/format";

const TIMEFRAMES = ["3M", "6M", "1Y"] as const;

function QuoteSparkline({ values, stroke }: { values?: number[]; stroke: string }) {
  if (!values || values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1e-6, max - min);
  const W = 48;
  const H = 18;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * W;
      const y = H - 2 - ((v - min) / span) * (H - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-12 h-[18px] shrink-0 opacity-65">
      <polyline fill="none" stroke={stroke} strokeWidth="1.35" strokeLinecap="round" points={pts} />
    </svg>
  );
}

function formatGlobalQuotePrice(sym: string, price: number | null | undefined): string {
  if (price == null || !Number.isFinite(price)) return "—";
  if (sym === "^TNX") return `${formatPrice(price, 2)}%`;
  return formatPrice(price, 2);
}

function getGlobalChangeStyle(q: InstrumentItem): { cls: string; sparkColor: string; note?: string } {
  const chg = q.change_pct ?? 0;
  // Risk / FX indicators: VIX up = higher fear (amber warning, not bullish coral), TWD=X down = TWD strengthening
  if (q.symbol === "^VIX") {
    if (chg > 0) return { cls: "text-amber-300", sparkColor: "#fbbf24", note: "波動升" };
    if (chg < 0) return { cls: "text-sky-300", sparkColor: "#38bdf8", note: "恐慌降" };
    return { cls: "text-[var(--text-muted)]", sparkColor: "#94a3b8" };
  }
  if (q.symbol === "TWD=X") {
    if (chg > 0) return { cls: "text-amber-300", sparkColor: "#fbbf24", note: "台幣貶" };
    if (chg < 0) return { cls: "text-sky-300", sparkColor: "#38bdf8", note: "台幣升" };
    return { cls: "text-[var(--text-muted)]", sparkColor: "#94a3b8" };
  }
  if (chg > 0) return { cls: "mkt-up-text", sparkColor: "#F43F5E" };
  if (chg < 0) return { cls: "mkt-down-text", sparkColor: "#10B981" };
  return { cls: "text-[var(--text-muted)]", sparkColor: "#64748B" };
}

function adaptiveGridCols(count: number): string {
  if (count <= 4) return "grid-cols-2 lg:grid-cols-4";
  if (count === 6 || count === 12) return "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6";
  if (count === 8) return "grid-cols-2 sm:grid-cols-4 lg:grid-cols-4";
  return "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6";
}

export default function GlobalMonitorPage() {
  const [overview, setOverview] = useState<GlobalOverviewResponse | null>(() =>
    readSwrCache<GlobalOverviewResponse>("global_overview_v2")
  );
  const [loadingOverview, setLoadingOverview] = useState<boolean>(() => !readSwrCache("global_overview_v2"));
  const [selectedSymbol, setSelectedSymbol] = useState<string>("^SOX");
  const [mobileGroupIdx, setMobileGroupIdx] = useState<number>(0);
  const [timeframe, setTimeframe] = useState<string>("6M");
  const [chart, setChart] = useState<MarketChartResponse | null>(null);
  const [loadingChart, setLoadingChart] = useState<boolean>(true);

  useEffect(() => {
    fetchApi<GlobalOverviewResponse>("/global/overview")
      .then((res) => {
        setOverview(res);
        writeSwrCache("global_overview_v2", res);
      })
      .catch(() => null)
      .finally(() => setLoadingOverview(false));
  }, []);

  useEffect(() => {
    let active = true;
    const key = `global_chart:${selectedSymbol}:${timeframe}`;
    const cached = readSwrCache<MarketChartResponse>(key);
    if (cached) {
      setChart(cached);
      setLoadingChart(false);
    } else {
      setLoadingChart(true);
    }
    fetchApi<MarketChartResponse>(
      `/market/chart/${encodeURIComponent(selectedSymbol)}?timeframe=${timeframe}`
    )
      .then((res) => {
        if (!active) return;
        setChart(res);
        writeSwrCache(key, res);
      })
      .catch(() => null)
      .finally(() => {
        if (active) setLoadingChart(false);
      });
    return () => {
      active = false;
    };
  }, [selectedSymbol, timeframe]);

  const quotes = overview?.quotes ?? [];
  const adrPrem = overview?.live_adr_premium_pct;
  const isReady = !loadingOverview && quotes.length > 0;

  return (
    <div className="space-y-4">
      <GlobalSituationRadarCard />

      {/* Symmetric Grouped Global Quote Grid with 5D Sparklines */}
      <section className="terminal-card p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-sm sm:text-base font-bold text-[var(--text-primary)]">
              跨市場核心指數、匯債與台積電 ADR 報價
            </h1>
            {adrPrem != null && (
              <span
                title="以最新 TSM 美股價格 × USD/TWD 匯率 ÷ 5 股換算對比 2330 台股現貨溢價率"
                className="num-mono text-xs px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-300 font-semibold cursor-help"
              >
                TSM ADR 即時溢價 {formatSignedPct(adrPrem, 2)}
              </span>
            )}
          </div>
          {isReady ? (
            <StateBadge
              code="NORMAL"
              customLabel={overview?.clock.us_session_label ?? "國際行情已同步"}
            />
          ) : (
            <StateBadge code="LOADING" customLabel="跨市場行情同步中…" />
          )}
        </div>

        {!isReady ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {Array.from({ length: 8 }).map((_, idx) => (
              <SkeletonBlock key={idx} className="h-20 w-full rounded-xl" />
            ))}
          </div>
        ) : (
          (() => {
            const isMacro = (sym: string) =>
              ["TWD=X", "^TNX", "^VIX", "CL=F", "GC=F", "DX-Y.NYB", "00679B"].includes(sym);
            const isAsia = (sym: string) =>
              ["^TWII", "^TWOII", "^N225", "^KS11", "^HSI", "0050", "2330"].includes(sym);
            const groups = [
              {
                shortTitle: "台亞指數",
                title: "台股與亞洲主要指數",
                items: quotes.filter((q) => isAsia(q.symbol)).slice(0, 4),
              },
              {
                shortTitle: "美股半導體",
                title: "美股與半導體核心權值",
                // Converge 9 items to symmetric 8 items so zero orphan cells appear in row 2
                items: quotes.filter((q) => !isMacro(q.symbol) && !isAsia(q.symbol)).slice(0, 8),
              },
              {
                shortTitle: "匯債避險",
                title: "匯率・美債殖利率・恐慌與避險商品",
                items: quotes.filter((q) => isMacro(q.symbol)).slice(0, 6),
              },
            ].filter((g) => g.items.length > 0);

            return (
              <div className="space-y-3.5">
                {/* Mobile Category Switcher (Shows 1 group at a time on mobile to prevent 18-card scroll overload) */}
                <div className="sm:hidden flex items-center gap-1.5 bg-[var(--bg-surface-2)] p-1 rounded-xl border border-[var(--border-subtle)] text-xs">
                  {groups.map((grp, gIdx) => (
                    <button
                      key={grp.shortTitle}
                      type="button"
                      onClick={() => setMobileGroupIdx(gIdx)}
                      className={`flex-1 py-1.5 rounded-lg font-medium transition cursor-pointer ${
                        mobileGroupIdx === gIdx
                          ? "bg-teal-400/12 text-teal-300 border border-teal-400/30 font-semibold"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {grp.shortTitle}
                    </button>
                  ))}
                </div>

                {groups.map((grp, gIdx) => (
                  <div
                    key={grp.title}
                    className={`${mobileGroupIdx === gIdx ? "block" : "hidden sm:block"} space-y-1.5`}
                  >
                    <div className="hidden sm:block text-[11px] font-bold text-[var(--text-muted)]">
                      {grp.title}
                    </div>
                    <div className={`grid gap-2.5 ${adaptiveGridCols(grp.items.length)}`}>
                      {grp.items.map((q) => {
                        const chg = q.change_pct ?? 0;
                        const active = q.symbol === selectedSymbol;
                        const style = getGlobalChangeStyle(q);
                        return (
                          <button
                            key={q.symbol}
                            type="button"
                            onClick={() => setSelectedSymbol(q.symbol)}
                            className={`p-3 rounded-xl text-left transition cursor-pointer flex flex-col justify-between gap-1.5 border ${
                              active
                                ? "bg-teal-400/12 text-teal-300 border-teal-400/30"
                                : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] hover:border-white/[0.14]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="num-mono text-[11px] font-bold text-teal-300 whitespace-nowrap">
                                {q.symbol}
                              </span>
                              <span className="text-[11px] text-[var(--text-secondary)] truncate">
                                {q.name_zh}
                              </span>
                            </div>

                            <div className="flex items-end justify-between gap-2 pt-0.5">
                              <div>
                                <div className="num-mono tabular-nums tracking-tight text-sm font-extrabold text-[var(--text-primary)]">
                                  {formatGlobalQuotePrice(q.symbol, q.price)}
                                </div>
                                <div className={`num-mono tabular-nums tracking-tight text-[11px] font-semibold ${style.cls}`}>
                                  {formatSignedPct(chg, 2)}
                                  {style.note ? ` · ${style.note}` : ""}
                                </div>
                              </div>
                              <QuoteSparkline values={q.sparkline} stroke={style.sparkColor} />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            );
          })()
        )}
      </section>

      {/* Main Global K-Line + Right Cross-Market Spread Curves */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <section className="xl:col-span-7 terminal-card p-5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <span className="num-mono text-sm font-bold text-teal-300">{selectedSymbol}</span>
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                {chart?.instrument.name_zh ?? ""}
              </span>
              {chart?.quote && (
                <span className="num-mono text-sm font-extrabold ml-1 text-[var(--text-primary)]">
                  {formatGlobalQuotePrice(selectedSymbol, chart.quote.price)}
                </span>
              )}
            </div>

            <div className="flex rounded-lg bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)] text-[11px] num-mono">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`px-2.5 py-0.5 rounded-md cursor-pointer transition ${
                    timeframe === tf
                      ? "bg-slate-800/95 text-teal-300 border border-teal-400/40 font-bold"
                      : "text-[var(--text-muted)] hover:text-slate-200"
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          {loadingChart && (chart?.series?.length ?? 0) === 0 ? (
            <SkeletonBlock className="h-[415px] w-full rounded-xl" />
          ) : (
            <CandlestickMaChart
              bars={chart?.series ?? []}
              visibleBarsCount={chart?.visible_bars ?? 130}
              height={415}
              showVolume={selectedSymbol !== "^TNX" && selectedSymbol !== "TWD=X" && selectedSymbol !== "^VIX"}
              showMAs
            />
          )}
        </section>

        <div className="xl:col-span-5 flex flex-col gap-4">
          <div className="flex-1 min-h-[196px]">
            <DualSmoothCurveChart
              symbol="ADR溢價"
              title="TSM ADR 換算台幣溢價率曲線 (60D)"
              benchmarkLabel="平價基準"
              variant="spread"
              data={overview?.adr_spread_curve ?? []}
            />
          </div>

          <div className="flex-1 min-h-[196px]">
            <DualSmoothCurveChart
              symbol="^SOX"
              title="費城半導體 (^SOX) vs 0050 累積強弱 (60D)"
              benchmarkLabel="0050"
              variant="relative"
              data={overview?.sox_0050_curve ?? []}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
