"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowUpRight,
  ChevronDown,
  Clock,
  GitCompare,
  History,
  Loader2,
  Share2,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import {
  fetchApi,
  prefetchSwr,
  readSwrCache,
  writeSwrCache,
  type FeaturedReplaysResponse,
  type HorizonForecastItem,
  type MarketChartResponse,
  type MarketOverviewResponse,
} from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import { CandlestickMaChart } from "@/components/charts/CandlestickMaChart";
import { ForecastConeChart } from "@/components/charts/ForecastConeChart";
import { RadialDonutGauge } from "@/components/charts/DualSmoothCurveChart";
import { StateBadge } from "@/components/ui/StatePrimitives";
import { ActionBadge } from "@/components/ui/ActionStanceCard";

const NeuralTopologyGraph = dynamic(
  () => import("@/components/charts/NeuralTopologyGraph").then((m) => m.NeuralTopologyGraph),
  { ssr: false }
);

const QUICK_HORIZONS = ["1D", "5D", "20D"] as const;
const TIMEFRAMES = ["60m", "3M", "6M", "1Y"] as const;

function buildHorizonDiff(
  curr: HorizonForecastItem | undefined,
  prev: HorizonForecastItem | undefined
) {
  if (!curr) return null;
  if (!prev) {
    return {
      hasPrev: false,
      material: false,
      sameTarget: true,
      headline: "目前為首筆基準預測快照",
      bpDeltaPct: 0,
      retDelta: 0,
      wBefore: 0,
      wAfter: ((curr.interval_high - curr.interval_low) / Math.max(0.01, curr.base_price)) * 100,
    };
  }
  const sameTarget = curr.target_time_iso.slice(0, 10) === prev.target_time_iso.slice(0, 10);
  const bpDeltaPct = ((curr.base_price / Math.max(0.01, prev.base_price)) - 1) * 100;
  const retDelta = curr.expected_return_pct - prev.expected_return_pct;
  const wBefore = ((prev.interval_high - prev.interval_low) / Math.max(0.01, prev.base_price)) * 100;
  const wAfter = ((curr.interval_high - curr.interval_low) / Math.max(0.01, curr.base_price)) * 100;
  const material =
    curr.direction !== prev.direction ||
    Math.abs(bpDeltaPct) >= 0.15 ||
    Math.abs(retDelta) >= 0.1 ||
    Math.abs(wAfter - wBefore) >= 0.25 ||
    !sameTarget;

  return {
    hasPrev: true,
    material,
    sameTarget,
    headline:
      curr.direction !== prev.direction
        ? `方向由 ${prev.direction} 轉為 ${curr.direction}`
        : material
          ? `基準價變動 ${bpDeltaPct >= 0 ? "+" : ""}${bpDeltaPct.toFixed(2)}%，區間同步校準`
          : "此次無重大變化（沿用穩定區間）",
    bpDeltaPct,
    retDelta,
    wBefore,
    wAfter,
  };
}

export default function DashboardPage() {
  const { watchlist, openAiWithPrompt, setAlertsDrawerOpen } = useTerminalPreferences();
  const [overview, setOverview] = useState<MarketOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState<boolean>(true);
  const [replays, setReplays] = useState<FeaturedReplaysResponse | null>(null);

  // VNext P1: Default to 0050; prioritize user's watchlist in the switcher strip!
  const [selectedSymbol, setSelectedSymbol] = useState<string>("0050");
  const [selectedHorizon, setSelectedHorizon] = useState<string>("5D");
  const [chartView, setChartView] = useState<"cone" | "kline">("cone");
  const [timeframe, setTimeframe] = useState<string>("6M");
  const [priceTrack, setPriceTrack] = useState<"split" | "tr" | "raw">("split");

  const [mainChart, setMainChart] = useState<MarketChartResponse | null>(null);
  const [chartLoading, setChartLoading] = useState<boolean>(true);
  const [isRevalidating, setIsRevalidating] = useState<boolean>(false);
  const [slowCloudWake, setSlowCloudWake] = useState<boolean>(false);

  const [diffOpen, setDiffOpen] = useState<boolean>(false);
  const [evidenceOpen, setEvidenceOpen] = useState<boolean>(false);
  const [advancedNetworkOpen, setAdvancedNetworkOpen] = useState<boolean>(false);

  // Race-condition guard: rapid switching between 0050/2330 or timeframes ONLY applies the latest request!
  const latestChartReqId = useRef<number>(0);

  // Instant SWR hydration on mount (<50ms first paint on return visits!)
  useEffect(() => {
    const cachedOv = readSwrCache<MarketOverviewResponse>("overview");
    if (cachedOv) {
      setOverview(cachedOv);
      setOverviewLoading(false);
    }
    const cachedRep = readSwrCache<FeaturedReplaysResponse>("featured_replays");
    if (cachedRep) {
      setReplays(cachedRep);
    }
    const cachedChart =
      readSwrCache<MarketChartResponse>("chart:0050:6M:lite") ??
      readSwrCache<MarketChartResponse>("chart:0050:6M");
    if (cachedChart) {
      setMainChart(cachedChart);
      setChartLoading(false);
    }
  }, []);

  // Show reassuring cloud wake-up banner only if cold-start takes >2.5s without cached data
  useEffect(() => {
    if (!chartLoading || mainChart) {
      setSlowCloudWake(false);
      return;
    }
    const timer = setTimeout(() => setSlowCloudWake(true), 2500);
    return () => clearTimeout(timer);
  }, [chartLoading, mainChart]);

  // Decoupled fetches: never stall /market/overview behind /predictions/featured-replays!
  const loadOverviewAndReplays = useCallback(() => {
    fetchApi<MarketOverviewResponse>("/market/overview")
      .then((ov) => {
        setOverview(ov);
        writeSwrCache("overview", ov);
      })
      .catch(() => null)
      .finally(() => setOverviewLoading(false));

    fetchApi<FeaturedReplaysResponse>("/predictions/featured-replays")
      .then((rep) => {
        setReplays(rep);
        writeSwrCache("featured_replays", rep);
      })
      .catch(() => null);
  }, []);

  const loadMainChart = useCallback(async (sym: string, tf: string, signal?: AbortSignal) => {
    const reqId = ++latestChartReqId.current;
    const cacheKey = `chart:${sym}:${tf}:lite`;
    const cached = readSwrCache<MarketChartResponse>(cacheKey) ?? readSwrCache<MarketChartResponse>(`chart:${sym}:${tf}`);
    if (cached) {
      setMainChart(cached);
      setChartLoading(false);
      setIsRevalidating(true);
    } else {
      setChartLoading(true);
    }
    try {
      const res = await fetchApi<MarketChartResponse>(
        `/market/chart/${encodeURIComponent(sym)}?timeframe=${tf}&lite=1`,
        { signal }
      );
      if (reqId === latestChartReqId.current) {
        setMainChart(res);
        writeSwrCache(cacheKey, res);
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
    } finally {
      if (reqId === latestChartReqId.current) {
        setChartLoading(false);
        setIsRevalidating(false);
      }
    }
  }, []);

  // Silent background prefetch for top watchlist tickers so clicking 2330 / 006208 / 2317 is 0ms instant!
  useEffect(() => {
    const timer = setTimeout(() => {
      const targets = Array.from(new Set([...watchlist, "0050", "006208", "2330", "2317"])).slice(0, 5);
      for (const s of targets) {
        if (s !== selectedSymbol) {
          prefetchSwr<MarketChartResponse>(
            `/market/chart/${encodeURIComponent(s)}?timeframe=6M&lite=1`,
            `chart:${s}:6M:lite`
          );
        }
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [watchlist, selectedSymbol]);

  // Auto-retry cleanly every 3.5s if cloud container is still finishing Phase 0 cold-start (<5s)
  useEffect(() => {
    if (!mainChart || (mainChart.series && mainChart.series.length > 0)) return;
    const retry = setTimeout(() => {
      loadMainChart(selectedSymbol, timeframe);
      loadOverviewAndReplays();
    }, 3500);
    return () => clearTimeout(retry);
  }, [mainChart, selectedSymbol, timeframe, loadMainChart, loadOverviewAndReplays]);

  useEffect(() => {
    loadOverviewAndReplays();
    const handler = () => {
      loadOverviewAndReplays();
      loadMainChart(selectedSymbol, timeframe);
    };
    window.addEventListener("twmi-quotes-refreshed", handler);
    return () => window.removeEventListener("twmi-quotes-refreshed", handler);
  }, [loadOverviewAndReplays, loadMainChart, selectedSymbol, timeframe]);

  useEffect(() => {
    const controller = new AbortController();
    loadMainChart(selectedSymbol, timeframe, controller.signal);
    return () => controller.abort();
  }, [selectedSymbol, timeframe, loadMainChart]);

  // Prioritize user's watchlist first (keeping 0050 as default research entry), followed by core benchmarks
  const orderedWatchStrip = useMemo(() => {
    const universe = (overview?.quotes ?? []).filter((q) => q.is_initial_20 || q.is_custom);
    if (!universe.length) return [];
    const bySym = new Map(universe.map((q) => [q.symbol, q]));
    const prioritized: typeof universe = [];
    const seeds = watchlist.length > 0 ? watchlist : ["0050", "006208", "2330", "2317", "2454"];
    if (!seeds.includes("0050") && bySym.has("0050")) {
      prioritized.push(bySym.get("0050")!);
    }
    for (const s of seeds) {
      const hit = bySym.get(s);
      if (hit && !prioritized.some((p) => p.symbol === s)) {
        prioritized.push(hit);
      }
    }
    for (const q of universe) {
      if (!prioritized.some((p) => p.symbol === q.symbol)) {
        prioritized.push(q);
      }
    }
    return prioritized;
  }, [overview, watchlist]);

  const activeQuote = mainChart?.quote;
  const priceAnchors = mainChart?.price_anchors;
  const timeAnchors = mainChart?.time_anchors;
  const forecasts = mainChart?.forecasts ?? [];
  const prevForecasts = mainChart?.previous_forecasts ?? [];

  const activeFc =
    forecasts.find((f) => f.horizon === selectedHorizon) ??
    forecasts.find((f) => f.horizon === "5D") ??
    forecasts[0];

  const prevFc = prevForecasts.find((f) => f.horizon === (activeFc?.horizon ?? selectedHorizon));
  const activeDiff = buildHorizonDiff(activeFc, prevFc);

  // One-sentence plain-language market summary (VNext P1 Step 1)
  const marketOneLiner = useMemo(() => {
    if (overviewLoading && !overview) {
      return "正在同步台股與自選最新行情（Asia/Taipei）…";
    }
    if (!overview) {
      return "目前無法連線取得市場總覽，請稍後重試或檢查網路狀態。";
    }
    const tracked = overview.breadth_meta?.tracked_count ?? 0;
    const sess = overview.clock.twse_session_label;
    if (tracked === 0) {
      return `${sess} · 目前暫無有效即時報價，顯示最後留存之收盤基準。`;
    }
    const up = overview.metrics.up_count;
    const down = overview.metrics.down_count;
    const flat = overview.metrics.flat_count;
    const sox = overview.metrics.sox_change_pct;
    const soxTxt =
      sox != null ? `，美股費半 ${sox >= 0 ? "+" : ""}${sox.toFixed(2)}%` : "";
    return `${sess}：核心 ${tracked} 檔中 ${up} 漲 · ${down} 跌 · ${flat} 平盤${soxTxt}。`;
  }, [overview, overviewLoading]);

  const recomputedRetPct =
    activeFc && activeFc.base_price > 0
      ? ((activeFc.center_price / activeFc.base_price - 1) * 100).toFixed(2)
      : null;

  const snapshotUrl = activeFc?.public_id
    ? `/snapshot/${encodeURIComponent(activeFc.public_id)}`
    : "/snapshot/replay-0050-5d-oos";

  return (
    <div className="space-y-3.5">
      {/* 1. One-Sentence Plain Market Summary + Honest Breadth Metadata */}
      <section className="terminal-card px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
        <div className="flex items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold shrink-0">
            今日摘要
          </span>
          <span className="text-[var(--text-primary)] font-medium">{marketOneLiner}</span>
          {isRevalidating && (
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-cyan)] shrink-0">
              <Loader2 className="w-3 h-3 animate-spin" /> 同步最新…
            </span>
          )}
        </div>
        {overview?.breadth_meta && (
          <span
            title={overview.breadth_meta.basis_zh}
            className="num-mono text-[11px] text-[var(--text-muted)]"
          >
            廣度口徑：{overview.breadth_meta.tracked_count}/{overview.breadth_meta.core_universe_count} 檔有效報價 (±0.05% 平盤門檻)
          </span>
        )}
      </section>

      {slowCloudWake && (
        <div className="terminal-card px-4 py-3 border border-[var(--border-strong)] bg-cyan-500/10 flex items-center gap-2.5 text-xs sm:text-sm text-[var(--accent-cyan)]">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>
            正在喚醒雲端後端引擎並載入最新行情（若雲端剛從休眠喚醒約需 15–30 秒，完成後圖表將自動呈現；後續瀏覽將使用即時快取秒開）。
          </span>
        </div>
      )}

      {/* 2. Switchable Watchlist Strip (0050 default, user's watchlist prioritized, >=44px touch targets) */}
      <nav
        aria-label="自選與研究標的快速切換列"
        className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5"
      >
        {(orderedWatchStrip.length
          ? orderedWatchStrip.slice(0, 12)
          : [{ symbol: "0050", name_zh: "元大台灣50", change_pct: null }]
        ).map((q) => {
          const active = q.symbol === selectedSymbol;
          const chg = q.change_pct;
          return (
            <button
              key={q.symbol}
              type="button"
              onClick={() => setSelectedSymbol(q.symbol)}
              className={`touch-target shrink-0 px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition duration-150 cursor-pointer relative ${
                active
                  ? "bg-[var(--accent-cyan-soft)] border-[var(--border-strong)] text-[var(--accent-cyan)]"
                  : "bg-[var(--bg-surface-1)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span className="num-mono">{q.symbol}</span>
              <span className="max-w-[6.5rem] truncate">{q.name_zh}</span>
              {chg != null && (
                <span
                  className={`num-mono text-xs ${
                    chg > 0 ? "mkt-up-text" : chg < 0 ? "mkt-down-text" : "text-[var(--text-muted)]"
                  }`}
                >
                  {chg > 0 ? "+" : ""}
                  {chg.toFixed(2)}%
                </span>
              )}
              {active && (
                <span className="absolute bottom-0.5 left-3 right-3 h-0.5 rounded-full bg-[var(--accent-cyan)]" />
              )}
            </button>
          );
        })}
        <Link
          href="/radar"
          className="touch-target shrink-0 px-3.5 py-2 rounded-xl border border-dashed border-[var(--border-strong)] text-xs sm:text-sm font-bold text-[var(--accent-cyan)] inline-flex items-center gap-1"
        >
          管理自選 / 比較 →
        </Link>
      </nav>

      {/* Main First-Screen Grid: Left/Center Hero Card + Chart | Right Desktop Diff & Replay Sidebar */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-8 space-y-4">
          {/* 3 & 4. Hero Quote + Explicit Timestamps + Plain Stance & Risk + Primary CTA "看這次改了什麼" */}
          <section
            className="neon-gradient-card p-4 sm:p-5 space-y-3.5 transition-opacity duration-150"
            style={{ opacity: chartLoading && !mainChart ? 0.72 : 1 }}
          >
            {/* Quote & Timestamp Header */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="num-mono text-base sm:text-lg font-extrabold text-[var(--accent-cyan)]">
                    {mainChart?.instrument.symbol ?? selectedSymbol}
                  </span>
                  <h1 className="text-base sm:text-lg font-extrabold tracking-tight truncate max-w-[13rem] sm:max-w-xs">
                    {mainChart?.instrument.name_zh ?? "載入標的中..."}
                  </h1>
                  <StateBadge code={activeQuote?.quality_state ?? (chartLoading ? "LOADING" : "NO_DATA")} />
                  {mainChart?.action_signal && (
                    <ActionBadge
                      code={mainChart.action_signal.code}
                      label={mainChart.action_signal.label_zh}
                    />
                  )}
                </div>

                {/* Hero Quote Price (28-32px tabular monospace) */}
                <div className="flex flex-wrap items-baseline gap-2.5 pt-0.5 num-mono">
                  {activeQuote ? (
                    <>
                      <span className="hero-quote-price">
                        {activeQuote.price.toFixed(2)}
                      </span>
                      <span
                        className={`text-sm sm:text-base font-extrabold ${
                          (activeQuote.change_pct ?? 0) > 0
                            ? "mkt-up-text"
                            : (activeQuote.change_pct ?? 0) < 0
                              ? "mkt-down-text"
                              : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {(activeQuote.change_pct ?? 0) > 0 ? "▲ +" : (activeQuote.change_pct ?? 0) < 0 ? "▼ " : ""}
                        {(activeQuote.change_pct ?? 0).toFixed(2)}%
                        {activeQuote.change_val != null
                          ? ` (${activeQuote.change_val > 0 ? "+" : ""}${activeQuote.change_val.toFixed(2)})`
                          : ""}
                      </span>
                    </>
                  ) : (
                    <span className="hero-quote-price text-[var(--text-muted)]">
                      {chartLoading ? "同步中…" : "暫無報價"}
                    </span>
                  )}
                </div>

                {/* Explicit Asia/Taipei Quote Time, Source & Price Basis Strip */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)] num-mono">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                    行情時間：{timeAnchors?.quote_time_tpe ?? activeQuote?.market_time_iso ?? "--"} (Asia/Taipei)
                  </span>
                  <span>來源：{activeQuote?.source_name ?? "--"}</span>
                  {priceAnchors?.last_closed_bar && (
                    <span>
                      最後日K ({priceAnchors.last_closed_bar.trade_date})：{priceAnchors.last_closed_bar.price?.toFixed(2)}
                    </span>
                  )}
                </div>
              </div>

              {/* Horizon Quick Switcher Pills (1D / 5D / 20D) */}
              <div className="flex items-center gap-1 bg-[var(--bg-surface-2)] p-1 rounded-xl border border-[var(--border-subtle)] num-mono text-xs">
                {QUICK_HORIZONS.map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setSelectedHorizon(h)}
                    className={`touch-target px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                      (activeFc?.horizon ?? selectedHorizon) === h
                        ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border border-[var(--border-strong)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {h === "1D" ? "1日" : h === "5D" ? "5日" : "20日"}
                  </button>
                ))}
              </div>
            </div>

            {/* Plain-Language Main Viewpoint, Calibrated Evidence Stance & Risk */}
            {activeFc ? (
              <div className="terminal-subcard p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-md bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] text-xs font-bold">
                      {activeFc.horizon} 觀點：{activeFc.evidence_stance?.stance_zh ?? "區間觀察"}
                    </span>
                    <span className="num-mono text-xs text-[var(--text-secondary)]">
                      目標時點 <strong className="text-[var(--text-primary)]">{activeFc.target_time_iso}</strong>
                    </span>
                  </div>
                  <span className="num-mono text-[11px] text-[var(--text-muted)]">
                    快照 {activeFc.public_id}
                  </span>
                </div>

                {/* Calibrated Base Price -> Center Price -> P10-P90 Interval */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs sm:text-sm num-mono">
                  <div className="bg-[var(--bg-surface-1)] px-3 py-2 rounded-lg border border-[var(--border-subtle)]">
                    <span className="text-[var(--text-muted)] block text-[11px]">本次模型基準價</span>
                    <strong>{activeFc.base_price.toFixed(2)}</strong>
                  </div>
                  <div className="bg-[var(--bg-surface-1)] px-3 py-2 rounded-lg border border-[var(--border-strong)]">
                    <span className="text-[var(--accent-cyan)] block text-[11px]">中心估計與報酬</span>
                    <strong>
                      {activeFc.center_price.toFixed(2)} (
                      <em
                        className={`not-italic ${
                          Number(recomputedRetPct) > 0
                            ? "mkt-up-text"
                            : Number(recomputedRetPct) < 0
                              ? "mkt-down-text"
                              : ""
                        }`}
                      >
                        {Number(recomputedRetPct) > 0 ? "+" : ""}
                        {recomputedRetPct}%
                      </em>
                      )
                    </strong>
                  </div>
                  <div className="bg-[var(--bg-surface-1)] px-3 py-2 rounded-lg border border-[var(--border-subtle)]">
                    <span className="text-purple-300 block text-[11px]">P10–P90 預估高低區間</span>
                    <strong>
                      {activeFc.interval_low.toFixed(2)} ~ {activeFc.interval_high.toFixed(2)}
                    </strong>
                  </div>
                </div>

                {/* Plain Reason & Risk */}
                <div className="space-y-1 text-xs sm:text-sm">
                  <div className="text-[var(--text-primary)]">
                    <strong className="text-[var(--accent-cyan)]">主要原因：</strong>
                    {activeFc.primary_drivers[0] ?? "綜合動能與籌碼中性均衡"}
                  </div>
                  <div className="text-[var(--text-secondary)] flex items-start gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-amber-300">風險與失效：</strong>
                      {activeFc.invalidation_triggers[0] ?? activeFc.key_risks[0] ?? "留意關鍵支撐跌破風險"}
                    </span>
                  </div>
                  {activeFc.carried_forward_reason && (
                    <div className="text-xs text-amber-300 num-mono">
                      沿用狀態：{activeFc.carried_forward_reason}（截止 {String(activeFc.data_cutoff_iso ?? activeFc.as_of_iso).slice(0, 16)}）
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="terminal-subcard p-3.5 text-xs text-[var(--text-muted)]">
                {chartLoading ? "正在載入模型預測快照…" : "此標的歷史交易日未滿 30 日或暫無預測快照，僅提供行情追蹤。"}
              </div>
            )}

            {/* Primary CTA Row: 看這次改了什麼 -> 點開依據 -> 分享原始快照 -> 核對歷史驗證 */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setDiffOpen((v) => !v)}
                className="touch-target px-4 py-2 rounded-xl bg-[var(--accent-cyan)] text-slate-950 font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 cursor-pointer hover:opacity-95 transition"
              >
                <GitCompare className="w-4 h-4" />
                <span>{diffOpen ? "收合本次變化" : "看這次改了什麼"}</span>
              </button>

              <button
                type="button"
                onClick={() => setEvidenceOpen((v) => !v)}
                className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs sm:text-sm font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <span>點開依據</span>
                <ChevronDown className={`w-4 h-4 transition-transform ${evidenceOpen ? "rotate-180" : ""}`} />
              </button>

              <Link
                href={snapshotUrl}
                className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 text-[var(--text-primary)] hover:border-[var(--border-strong)]"
              >
                <Share2 className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                <span>原始快照 / 回放</span>
              </Link>

              <button
                type="button"
                onClick={() => setAlertsDrawerOpen(true)}
                className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs sm:text-sm font-semibold inline-flex items-center gap-1 text-[var(--accent-cyan)] hover:border-[var(--border-strong)] cursor-pointer"
              >
                <span>自選晨報與提醒</span>
              </button>

              <Link
                href={`/verification?symbol=${encodeURIComponent(selectedSymbol)}&horizon=${encodeURIComponent(activeFc?.horizon ?? "5D")}`}
                className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs sm:text-sm font-semibold inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <span>核對歷史表現</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            {/* Inline Before-vs-After Snapshot Diff Panel (Section 4: highlight changed fields, keep both values) */}
            {diffOpen && activeFc && activeDiff && (
              <div className="terminal-subcard p-3.5 space-y-3 border border-[var(--border-strong)]">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[var(--accent-cyan)]">
                    前後兩版預測比較（{selectedSymbol} · {activeFc.horizon}）：{activeDiff.headline}
                  </span>
                  <span className="num-mono text-[11px] text-[var(--text-muted)]">
                    {activeDiff.sameTarget ? "固定目標日比較" : "滾動期限比較（目標日已移動）"}
                  </span>
                </div>

                {prevFc ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs num-mono">
                    <div className="bg-[var(--bg-surface-1)] p-3 rounded-lg border border-[var(--border-subtle)] space-y-1">
                      <div className="text-[var(--text-muted)] font-sans font-semibold">
                        上一版快照（{String(prevFc.as_of_iso).slice(5, 16).replace("T", " ")}）
                      </div>
                      <div>目標日：{prevFc.target_time_iso}</div>
                      <div>基準價：{prevFc.base_price.toFixed(2)}</div>
                      <div>
                        中心估計：{prevFc.center_price.toFixed(2)} ({prevFc.expected_return_pct > 0 ? "+" : ""}
                        {prevFc.expected_return_pct.toFixed(2)}%)
                      </div>
                      <div>
                        P10–P90：[{prevFc.interval_low.toFixed(2)} ~ {prevFc.interval_high.toFixed(2)}]
                      </div>
                      {prevFc.public_id && (
                        <Link
                          href={`/snapshot/${encodeURIComponent(prevFc.public_id)}`}
                          className="text-[var(--accent-cyan)] underline inline-block pt-0.5"
                        >
                          查看舊版快照 →
                        </Link>
                      )}
                    </div>

                    <div className="bg-[var(--bg-surface-1)] p-3 rounded-lg border border-[var(--border-strong)] space-y-1">
                      <div className="text-[var(--accent-cyan)] font-sans font-bold">
                        目前最新版（{String(activeFc.as_of_iso).slice(5, 16).replace("T", " ")}）
                      </div>
                      <div className={!activeDiff.sameTarget ? "diff-changed-field px-1" : ""}>
                        目標日：{activeFc.target_time_iso}
                      </div>
                      <div className={Math.abs(activeDiff.bpDeltaPct) >= 0.01 ? "diff-changed-field px-1" : ""}>
                        基準價：{activeFc.base_price.toFixed(2)} ({activeDiff.bpDeltaPct >= 0 ? "+" : ""}
                        {activeDiff.bpDeltaPct.toFixed(2)}%)
                      </div>
                      <div className={Math.abs(activeDiff.retDelta) >= 0.01 ? "diff-changed-field px-1" : ""}>
                        中心估計：{activeFc.center_price.toFixed(2)} ({activeFc.expected_return_pct > 0 ? "+" : ""}
                        {activeFc.expected_return_pct.toFixed(2)}%)
                      </div>
                      <div className={Math.abs(activeDiff.wAfter - activeDiff.wBefore) >= 0.05 ? "diff-changed-field px-1" : ""}>
                        P10–P90：[{activeFc.interval_low.toFixed(2)} ~ {activeFc.interval_high.toFixed(2)}]
                      </div>
                      {activeFc.public_id && (
                        <Link
                          href={`/snapshot/${encodeURIComponent(activeFc.public_id)}`}
                          className="text-[var(--accent-cyan)] underline inline-block pt-0.5"
                        >
                          開啟此版固定網址 →
                        </Link>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-[var(--text-secondary)]">
                    目前為第一筆預測紀錄，下一次排程更新後將自動顯示前後對照。
                  </div>
                )}
              </div>
            )}

            {/* Expandable Evidence Bars (Section 4: weighted factor bars expand from zero axis once) */}
            {evidenceOpen && mainChart?.factors && (
              <div className="terminal-subcard p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold">
                    八大面向加權貢獻依據（綜合分數 {mainChart.factors.composite_score > 0 ? "+" : ""}
                    {mainChart.factors.composite_score} · 模型 {activeFc?.model_version ?? "--"}）
                  </span>
                  <span className="text-[var(--text-muted)] num-mono">
                    資料截止：{timeAnchors?.data_cutoff_tpe ?? "--"}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {mainChart.factors.items.map((f) => {
                    const pct = Math.min(50, Math.abs(f.score) / 2);
                    return (
                      <div key={f.factor_key} className="bg-[var(--bg-surface-1)] p-2.5 rounded-lg space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">{f.factor_name_zh}</span>
                          <span className="num-mono font-bold">
                            {f.score > 0 ? "+" : ""}
                            {f.score.toFixed(0)} 分（權重 {f.weight_pct}%）
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-[var(--bg-surface-3)] relative overflow-hidden">
                          <div
                            style={{
                              width: `${pct}%`,
                              left: f.score >= 0 ? "50%" : `${50 - pct}%`,
                              transformOrigin: f.score >= 0 ? "left center" : "right center",
                            }}
                            className={`factor-bar-grow absolute top-0 bottom-0 rounded-full ${
                              f.score >= 0 ? "bg-cyan-400" : "bg-purple-400"
                            }`}
                          />
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)] truncate">{f.rationale}</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* 5. Streamlined Main Chart: Forecast Cone (default) OR 3-Track K-Line */}
          <section className="terminal-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 bg-[var(--bg-surface-2)] p-1 rounded-xl border border-[var(--border-subtle)] text-xs">
                <button
                  type="button"
                  onClick={() => setChartView("cone")}
                  className={`touch-target px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
                    chartView === "cone"
                      ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  預估區間扇形圖
                </button>
                <button
                  type="button"
                  onClick={() => setChartView("kline")}
                  className={`touch-target px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
                    chartView === "kline"
                      ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  歷史 K 線與還原價
                </button>
              </div>

              {chartView === "kline" ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <div className="flex rounded-lg bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)]">
                    {(
                      [
                        ["split", "拆股還原"],
                        ["tr", "含息總報酬"],
                        ["raw", "原始價"],
                      ] as const
                    ).map(([code, lbl]) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setPriceTrack(code)}
                        className={`px-2.5 py-1 rounded-md cursor-pointer ${
                          priceTrack === code
                            ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-semibold"
                            : "text-[var(--text-muted)]"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <div className="flex rounded-lg bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)] num-mono">
                    {TIMEFRAMES.map((tf) => (
                      <button
                        key={tf}
                        type="button"
                        onClick={() => setTimeframe(tf)}
                        className={`px-2 py-1 rounded-md cursor-pointer ${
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
              ) : (
                <span className="text-xs text-[var(--text-muted)] num-mono">
                  {priceAnchors?.anchor_diff_note_zh ?? "以本次模型基準價起算預估區間"}
                </span>
              )}
            </div>

            {chartView === "cone" ? (
              <ForecastConeChart
                symbol={selectedSymbol}
                historyBars={mainChart?.series ?? []}
                forecasts={forecasts}
                support1={mainChart?.technical?.support_1}
                resistance1={mainChart?.technical?.resistance_1}
                height={260}
                selectedHorizon={selectedHorizon}
                onSelectHorizon={setSelectedHorizon}
              />
            ) : (
              <CandlestickMaChart
                bars={mainChart?.series ?? []}
                visibleBarsCount={mainChart?.visible_bars}
                height={260}
                showVolume
                showMAs
                priceTrack={priceTrack}
              />
            )}
          </section>
        </div>

        {/* Desktop Side-by-Side Column (and Mobile Below-Chart): 0050 Maturity Replay + Update Digest + Research Entry */}
        <div className="xl:col-span-4 space-y-4">
          {/* Featured 0050 Replay Entry Card (VNext P2: First 0050 replay reachable directly from Home!) */}
          <section className="terminal-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold flex items-center gap-1.5">
                <History className="w-4 h-4 text-[var(--accent-cyan)]" />
                0050 觀點回放與到期查證
              </h2>
              <Link
                href="/verification?symbol=0050&horizon=5D"
                className="text-xs text-[var(--accent-cyan)] font-semibold hover:underline"
              >
                公開帳本 →
              </Link>
            </div>

            <div className="space-y-2.5 text-xs">
              {replays?.live_reconciled_0050 && (
                <Link
                  href={`/snapshot/${encodeURIComponent(replays.live_reconciled_0050.public_id)}`}
                  className="block terminal-subcard p-3 hover:border-[var(--border-strong)] transition space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-bold text-[11px]">
                      {replays.live_reconciled_0050.badge_zh}
                    </span>
                    <span className="num-mono text-[var(--accent-cyan)] font-bold">
                      0050 · {replays.live_reconciled_0050.horizon} →
                    </span>
                  </div>
                  <div className="num-mono text-[var(--text-primary)] font-semibold pt-0.5">
                    基準 {replays.live_reconciled_0050.base_price.toFixed(2)} → 預估{" "}
                    {replays.live_reconciled_0050.center_price.toFixed(2)} · 實際{" "}
                    {replays.live_reconciled_0050.actual_price?.toFixed(2)}
                  </div>
                  <div className="text-[var(--text-secondary)]">{replays.live_reconciled_0050.summary_zh}</div>
                </Link>
              )}

              {replays?.reconstructed_0050_5d && (
                <Link
                  href={`/snapshot/${encodeURIComponent(replays.reconstructed_0050_5d.public_id)}`}
                  className="block terminal-subcard p-3 hover:border-[var(--border-strong)] transition space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 font-bold text-[11px]">
                      0050 五日完整到期回放（歷史重建）
                    </span>
                    <span className="num-mono text-[var(--accent-cyan)] font-bold">走完流程 →</span>
                  </div>
                  <div className="num-mono text-[var(--text-primary)] font-semibold pt-0.5">
                    發布 {replays.reconstructed_0050_5d.base_price.toFixed(2)} → 修訂 → 到期實際{" "}
                    {replays.reconstructed_0050_5d.actual_price?.toFixed(2)}
                  </div>
                  <div className="text-[var(--text-secondary)]">
                    在首筆上線 5 日預測（{replays.live_active_0050_5d?.target_time_iso ?? "待到期"}）開獎前，可先完整體驗「發布 → 修訂 → 到期對帳」。
                  </div>
                </Link>
              )}
            </div>
          </section>

          {/* Honest Market Breadth & Selected Stock Gauges (ZERO fake 50% fallbacks!) */}
          <section className="terminal-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">市場廣度與更新時程</h2>
              <span className="num-mono text-[11px] text-[var(--text-muted)]">
                下次排程 {timeAnchors?.next_scheduled_run_tpe ?? overview?.clock.next_hourly_run_display ?? "--"}
              </span>
            </div>

            <div className="flex items-center justify-around py-1">
              <RadialDonutGauge
                valuePct={overview?.metrics.up_ratio_pct ?? null}
                label="追蹤標的上漲比"
                gradId="homeBreadthGrad"
              />
              <RadialDonutGauge
                valuePct={activeFc?.prob_up_pct ?? null}
                label={`${selectedSymbol} ${activeFc?.horizon ?? "5D"} 上漲機率`}
                gradId="homeProbUpGrad"
              />
            </div>

            <div className="space-y-1 text-xs text-[var(--text-secondary)] border-t border-[var(--border-subtle)] pt-2.5 num-mono">
              <div className="flex justify-between">
                <span>上次成功更新</span>
                <span>{timeAnchors?.last_success_update_tpe ?? "--"}</span>
              </div>
              <div className="flex justify-between">
                <span>預測發布時間</span>
                <span>{timeAnchors?.published_at_tpe ?? "--"}</span>
              </div>
              <div className="flex justify-between">
                <span>台積電 ADR 溢價 / VIX</span>
                <span>
                  {overview?.metrics.tsm_adr_premium_pct != null
                    ? `${overview.metrics.tsm_adr_premium_pct >= 0 ? "+" : ""}${overview.metrics.tsm_adr_premium_pct}%`
                    : "--"}{" "}
                  / {overview?.metrics.vix_level ?? "--"}
                </span>
              </div>
            </div>
          </section>

          {/* Quick Research Shortcuts (0050 vs 006208 ETF compare, 2330 intelligence, AI Assistant) */}
          <section className="terminal-card p-4 space-y-2.5">
            <h2 className="text-sm font-bold">快速研究入口</h2>
            <div className="grid grid-cols-2 gap-2 text-xs font-semibold">
              <Link
                href={`/stock/${encodeURIComponent(selectedSymbol)}`}
                className="touch-target terminal-subcard px-3 py-2.5 flex items-center justify-between hover:border-[var(--border-strong)]"
              >
                <span>{selectedSymbol} 個股 K 線</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
              </Link>
              <Link
                href="/radar?compare=0050,006208"
                className="touch-target terminal-subcard px-3 py-2.5 flex items-center justify-between hover:border-[var(--border-strong)]"
              >
                <span>0050 vs 006208</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-purple-400" />
              </Link>
              <Link
                href="/intelligence"
                className="touch-target terminal-subcard px-3 py-2.5 flex items-center justify-between hover:border-[var(--border-strong)]"
              >
                <span>2330 與重訊情報</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
              </Link>
              <button
                type="button"
                onClick={() =>
                  openAiWithPrompt(`${selectedSymbol} 這次預測改了什麼？主要風險與支撐在哪？`)
                }
                className="touch-target terminal-subcard px-3 py-2.5 flex items-center justify-between hover:border-[var(--border-strong)] cursor-pointer text-left"
              >
                <span className="inline-flex items-center gap-1 text-[var(--accent-cyan)]">
                  <Sparkles className="w-3.5 h-3.5" /> 詢問 AI 助理
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
              </button>
            </div>
          </section>
        </div>
      </div>

      {/* Collapsible Advanced Research Section (VNext P1: glowing inference network moved to Advanced Research) */}
      <section className="terminal-card p-4 space-y-3">
        <button
          type="button"
          onClick={() => setAdvancedNetworkOpen((v) => !v)}
          className="w-full touch-target flex items-center justify-between text-left cursor-pointer"
        >
          <div>
            <div className="text-sm font-bold">進階研究：八因子推論拓撲網路與跨市場傳導</div>
            <div className="text-xs text-[var(--text-muted)]">
              展開檢視 {selectedSymbol} 全球指標、技術籌碼與多期限輸出之結構化權重網路
            </div>
          </div>
          <span className="text-xs font-bold text-[var(--accent-cyan)] inline-flex items-center gap-1">
            {advancedNetworkOpen ? "收合進階網路" : "展開進階研究"}
            <ChevronDown className={`w-4 h-4 transition-transform ${advancedNetworkOpen ? "rotate-180" : ""}`} />
          </span>
        </button>

        {advancedNetworkOpen && (
          <div className="pt-2 border-t border-[var(--border-subtle)]">
            <NeuralTopologyGraph
              symbol={selectedSymbol}
              price={activeQuote?.price}
              hv20={mainChart?.hv20_annualized_pct}
              ma20={mainChart?.latest_mas?.MA20}
              whalePct={mainChart?.tdcc?.whale_400_pct}
              etfPremPct={activeQuote?.etf_premium_discount_pct}
              factors={mainChart?.factors?.items}
              forecasts={forecasts}
            />
          </div>
        )}
      </section>
    </div>
  );
}
