"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  AlertCircle,
  ArrowUpRight,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  GitCompare,
  History,
  Loader2,
  RefreshCw,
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
const HORIZON_PLAIN_ZH: Record<string, string> = {
  "1D": "1 個交易日",
  "5D": "5 個交易日",
  "20D": "20 個交易日",
};
const TIMEFRAMES = ["60m", "3M", "6M", "1Y"] as const;

function formatSignedPct(val: number | null | undefined): string {
  if (val == null || Number.isNaN(val)) return "—";
  if (val > 0) return `▲ +${val.toFixed(2)}%`;
  if (val < 0) return `▼ ${val.toFixed(2)}%`;
  return "0.00%";
}

function formatTaiwanTime(raw: string | null | undefined): string {
  if (!raw || raw === "--") return "—";
  return raw.replace("T", " ").slice(0, 16);
}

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
      headline: "尚無上一版同期限快照可供比較",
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

  // Independent state per data source (P0-5: single failure never blocks other loaded content)
  const [overview, setOverview] = useState<MarketOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState<boolean>(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [replays, setReplays] = useState<FeaturedReplaysResponse | null>(null);
  const [replaysError, setReplaysError] = useState<string | null>(null);

  // VNext P1: Default to 0050 and 5 trading days
  const [selectedSymbol, setSelectedSymbol] = useState<string>("0050");
  const [selectedHorizon, setSelectedHorizon] = useState<string>("5D");
  const [chartView, setChartView] = useState<"cone" | "kline">("cone");
  const [timeframe, setTimeframe] = useState<string>("6M");
  const [priceTrack, setPriceTrack] = useState<"split" | "tr" | "raw">("split");

  const [mainChart, setMainChart] = useState<MarketChartResponse | null>(null);
  const [chartLoading, setChartLoading] = useState<boolean>(true);
  const [chartError, setChartError] = useState<string | null>(null);
  const [isRevalidating, setIsRevalidating] = useState<boolean>(false);
  const [edgeSnapshotHydrated, setEdgeSnapshotHydrated] = useState<boolean>(false);
  const [manualRefreshing, setManualRefreshing] = useState<boolean>(false);
  const [slowCloudWake, setSlowCloudWake] = useState<boolean>(false);

  const [diffOpen, setDiffOpen] = useState<boolean>(false);
  const [evidenceOpen, setEvidenceOpen] = useState<boolean>(false);
  const [advancedNetworkOpen, setAdvancedNetworkOpen] = useState<boolean>(false);

  const latestChartReqId = useRef<number>(0);
  const watchStripRef = useRef<HTMLElement | null>(null);

  const scrollWatchStrip = (dir: -1 | 1) => {
    const el = watchStripRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * 300, behavior: "smooth" });
  };

  // Instant SWR hydration on mount + 0.15s Vercel Edge Snapshot fallback for brand-new / incognito visitors
  useEffect(() => {
    let hasLocalChart = false;
    const cachedOv = readSwrCache<MarketOverviewResponse>("overview");
    if (cachedOv && (cachedOv.breadth_meta?.tracked_count ?? 0) > 0) {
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
    if (
      cachedChart &&
      (cachedChart.series?.length ?? 0) > 0 &&
      ((cachedChart.forecasts?.length ?? 0) > 0 || (cachedChart.total_history_bars ?? 0) < 30)
    ) {
      setMainChart(cachedChart);
      setChartLoading(false);
      hasLocalChart = true;
    }

    if (!hasLocalChart) {
      fetch("/api/edge-snapshot")
        .then(async (r) => (r.status === 200 ? r.json() : null))
        .then((snap) => {
          if (!snap || snap.status !== "ok") return;
          if (snap.overview) {
            setOverview((prev) => prev ?? (snap.overview as MarketOverviewResponse));
            setOverviewLoading(false);
          }
          if (snap.replays) {
            setReplays((prev) => prev ?? (snap.replays as FeaturedReplaysResponse));
          }
          if (snap.chart0050 && selectedSymbol === "0050") {
            setMainChart((prev) => {
              if (prev) return prev;
              setEdgeSnapshotHydrated(true);
              setChartLoading(false);
              setIsRevalidating(true);
              return snap.chart0050 as MarketChartResponse;
            });
          }
        })
        .catch(() => null);
    }
  }, [selectedSymbol]);

  // Show reassuring wake banner only while actively loading without error or cached data
  useEffect(() => {
    if (!chartLoading || mainChart || chartError) {
      setSlowCloudWake(false);
      return;
    }
    const timer = setTimeout(() => setSlowCloudWake(true), 2500);
    return () => clearTimeout(timer);
  }, [chartLoading, mainChart, chartError]);

  const loadOverview = useCallback((forceRefresh = false) => {
    setOverviewError(null);
    if (!overview) setOverviewLoading(true);
    const url = forceRefresh ? `/market/overview?refresh=1&_t=${Date.now()}` : "/market/overview";
    return fetchApi<MarketOverviewResponse>(
      url,
      forceRefresh ? { cache: "no-store" } : undefined
    )
      .then((ov) => {
        setOverview(ov);
        if ((ov.breadth_meta?.tracked_count ?? 0) > 0) {
          writeSwrCache("overview", ov);
        }
      })
      .catch((err) => {
        const isTimeout = (err as Error).name === "TimeoutError";
        setOverviewError(isTimeout ? "市場總覽連線逾時，請點擊重試。" : "暫時無法取得市場總覽資料。");
      })
      .finally(() => setOverviewLoading(false));
  }, [overview]);

  const loadReplays = useCallback(() => {
    setReplaysError(null);
    fetchApi<FeaturedReplaysResponse>("/predictions/featured-replays")
      .then((rep) => {
        setReplays(rep);
        writeSwrCache("featured_replays", rep);
      })
      .catch(() => {
        setReplaysError("歷史重建範例載入失敗，請稍後重試。");
      });
  }, []);

  const loadMainChart = useCallback(
    async (sym: string, tf: string, signal?: AbortSignal, forceRefresh = false) => {
      const reqId = ++latestChartReqId.current;
      const cacheKey = `chart:${sym}:${tf}:lite`;
      const rawCached = forceRefresh
        ? null
        : (readSwrCache<MarketChartResponse>(cacheKey) ??
          readSwrCache<MarketChartResponse>(`chart:${sym}:${tf}`));
      const cached =
        rawCached &&
        (rawCached.series?.length ?? 0) > 0 &&
        ((rawCached.forecasts?.length ?? 0) > 0 || (rawCached.total_history_bars ?? 0) < 30)
          ? rawCached
          : null;

      setChartError(null);
      if (cached) {
        setMainChart(cached);
        setChartLoading(false);
        setIsRevalidating(true);
      } else if (forceRefresh) {
        // Keep current chart visible during background or manual refresh so UI never flashes blank
        setIsRevalidating(true);
      } else {
        setMainChart(null);
        setChartLoading(true);
      }
      try {
        const qs = forceRefresh
          ? `timeframe=${tf}&lite=1&refresh=1&_t=${Date.now()}`
          : `timeframe=${tf}&lite=1`;
        const res = await fetchApi<MarketChartResponse>(
          `/market/chart/${encodeURIComponent(sym)}?${qs}`,
          { signal, ...(forceRefresh ? { cache: "no-store" as const } : {}) }
        );
        if (reqId === latestChartReqId.current) {
          setMainChart(res);
          setEdgeSnapshotHydrated(false);
          setChartError(null);
          if (
            (res.series?.length ?? 0) > 0 &&
            ((res.forecasts?.length ?? 0) > 0 || (res.total_history_bars ?? 0) < 30)
          ) {
            writeSwrCache(cacheKey, res);
          }
        }
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        if (reqId === latestChartReqId.current) {
          const isTimeout = (err as Error).name === "TimeoutError";
          setChartError(
            isTimeout
              ? `讀取 ${sym} 行情與預測逾時，後端可能仍在啟動或網路不穩。`
              : `讀取 ${sym} 行情與預測失敗（${(err as Error).message || "網路異常"}）。`
          );
        }
      } finally {
        if (reqId === latestChartReqId.current) {
          setChartLoading(false);
          setIsRevalidating(false);
        }
      }
    },
    []
  );

  const handleForceRefreshAndPredict = useCallback(async () => {
    setManualRefreshing(true);
    setChartError(null);
    try {
      await fetchApi("/market/refresh-quotes", { method: "POST", timeoutMs: 25_000 }).catch(
        () => null
      );
      await Promise.all([
        loadOverview(true),
        loadMainChart(selectedSymbol, timeframe, undefined, true),
      ]);
      loadReplays();
    } finally {
      setManualRefreshing(false);
    }
  }, [loadOverview, loadMainChart, loadReplays, selectedSymbol, timeframe]);

  // Silent background prefetch for top watchlist tickers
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

  useEffect(() => {
    loadOverview();
    loadReplays();
    const handler = () => {
      loadOverview(true);
      loadReplays();
      loadMainChart(selectedSymbol, timeframe, undefined, true);
    };
    window.addEventListener("twmi-quotes-refreshed", handler);
    return () => window.removeEventListener("twmi-quotes-refreshed", handler);
  }, [loadOverview, loadReplays, loadMainChart, selectedSymbol, timeframe]);

  // Automatic intraday follow-along ("定時跟盤"): silently refresh every 60s during TW market hours (180s off-hours)
  useEffect(() => {
    const sessionCode = overview?.clock?.twse_session_code;
    const pollMs =
      sessionCode === "REGULAR_TRADING" || sessionCode === "PRE_MARKET" || sessionCode === "POST_MARKET_SETTLEMENT"
        ? 60_000
        : 180_000;
    const tick = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      loadOverview(true);
      loadMainChart(selectedSymbol, timeframe, undefined, true);
    };
    const intervalId = setInterval(tick, pollMs);
    const onVis = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [overview?.clock?.twse_session_code, selectedSymbol, timeframe, loadOverview, loadMainChart]);

  // Auto-recheck cleanly with refresh=1 during fresh cloud cold-start if series arrived before predictions finish
  const coldPollCountRef = useRef<number>(0);
  useEffect(() => {
    if (!mainChart || (mainChart.forecasts?.length ?? 0) > 0 || chartLoading || chartError) {
      coldPollCountRef.current = 0;
      return;
    }
    if ((mainChart.total_history_bars ?? 0) > 0 && (mainChart.total_history_bars ?? 0) < 30) {
      return;
    }
    if (coldPollCountRef.current >= 4) return;
    const t = setTimeout(() => {
      coldPollCountRef.current += 1;
      loadMainChart(selectedSymbol, timeframe, undefined, true);
      loadOverview(true);
    }, 2500);
    return () => clearTimeout(t);
  }, [mainChart, chartLoading, chartError, selectedSymbol, timeframe, loadMainChart, loadOverview]);

  useEffect(() => {
    const controller = new AbortController();
    loadMainChart(selectedSymbol, timeframe, controller.signal);
    return () => controller.abort();
  }, [selectedSymbol, timeframe, loadMainChart]);

  // Watchlist strip prioritizing user's watchlist with 0050 always accessible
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

  const activeQuote = mainChart?.quote ?? null;
  const priceAnchors = mainChart?.price_anchors;
  const timeAnchors = mainChart?.time_anchors;
  const forecasts = mainChart?.forecasts ?? [];
  const prevForecasts = mainChart?.previous_forecasts ?? [];

  // Strict P0-1 & P0-2 Quote Resolution: Live/Delayed/Closed Quote -> Last Closed Bar Fallback -> No Quote
  const resolvedQuote = useMemo(() => {
    if (activeQuote && typeof activeQuote.price === "number" && activeQuote.price > 0) {
      const statusLabel = activeQuote.is_realtime
        ? "即時報價"
        : activeQuote.quality_state === "MARKET_CLOSED"
          ? "收盤行情"
          : "延遲報價";
      return {
        mode: "QUOTE" as const,
        price: activeQuote.price,
        changePct: typeof activeQuote.change_pct === "number" ? activeQuote.change_pct : null,
        changeVal: typeof activeQuote.change_val === "number" ? activeQuote.change_val : null,
        timeText: formatTaiwanTime(timeAnchors?.quote_time_tpe ?? activeQuote.market_time_iso),
        source: activeQuote.source_name || "公開報價來源",
        statusLabel,
        badgeState: activeQuote.quality_state,
      };
    }
    const lastBar = priceAnchors?.last_closed_bar;
    if (lastBar && typeof lastBar.price === "number" && lastBar.price > 0) {
      return {
        mode: "CLOSED_FALLBACK" as const,
        price: lastBar.price,
        changePct: null,
        changeVal: null,
        timeText: `${lastBar.trade_date ?? "—"} 13:30 收盤`,
        source: lastBar.source || "歷史日 K 線",
        statusLabel: "收盤基準（即時報價暫不可用）",
        badgeState: "STALE" as const,
      };
    }
    return {
      mode: "NONE" as const,
      price: null,
      changePct: null,
      changeVal: null,
      timeText: "—",
      source: "—",
      statusLabel: "暫無可用報價",
      badgeState: "NO_DATA" as const,
    };
  }, [activeQuote, priceAnchors, timeAnchors]);

  const activeFc =
    forecasts.find((f) => f.horizon === selectedHorizon) ??
    (selectedHorizon === "5D" ? forecasts.find((f) => f.horizon === "5D") : undefined);

  const prevFc = prevForecasts.find((f) => f.horizon === (activeFc?.horizon ?? selectedHorizon));
  const activeDiff = buildHorizonDiff(activeFc, prevFc);

  const trackedCount = overview?.breadth_meta?.tracked_count ?? 0;
  const coreUniverseCount = overview?.breadth_meta?.core_universe_count ?? 20;

  // Honest Market One-Liner (P0-2: ONLY say "顯示最後留存的收盤基準" when actually displaying a closing bar!)
  const marketOneLiner = useMemo(() => {
    if (overviewLoading && !overview) {
      return "正在同步台股與自選最新行情（台灣時間）…";
    }
    if (overviewError && !overview) {
      return overviewError;
    }
    if (!overview) {
      return "暫無市場總覽資料，您仍可查看已取得的個股資訊或點擊重試。";
    }
    const sess = overview.clock.twse_session_label;
    if (trackedCount === 0) {
      if (resolvedQuote.mode === "CLOSED_FALLBACK") {
        return `${sess} · 即時行情暫不可用，主卡已顯示最後留存的收盤基準（${resolvedQuote.timeText}）。`;
      }
      if (resolvedQuote.mode === "QUOTE") {
        return `${sess} · 核心市場廣度暫無完整即時資料（0/${coreUniverseCount} 檔），主卡顯示目前可用報價。`;
      }
      return `${sess} · 目前暫無可用即時報價，請稍後重試。`;
    }
    const up = overview.metrics.up_count;
    const down = overview.metrics.down_count;
    const flat = overview.metrics.flat_count;
    const sox = overview.metrics.sox_change_pct;
    const soxTxt =
      sox != null ? `，美股費半 ${sox >= 0 ? "+" : ""}${sox.toFixed(2)}%` : "";
    return `${sess}：核心 ${trackedCount}/${coreUniverseCount} 檔中 ${up} 漲 · ${down} 跌 · ${flat} 平盤${soxTxt}。`;
  }, [overview, overviewLoading, overviewError, trackedCount, coreUniverseCount, resolvedQuote]);

  const recomputedRetPct =
    activeFc && activeFc.base_price > 0
      ? Number(((activeFc.center_price / activeFc.base_price - 1) * 100).toFixed(2))
      : null;

  const snapshotUrl = activeFc?.public_id
    ? `/snapshot/${encodeURIComponent(activeFc.public_id)}`
    : "/snapshot/replay-0050-5d-oos";

  const horizonPlain = HORIZON_PLAIN_ZH[selectedHorizon] ?? selectedHorizon;
  const lastSuccessTime = formatTaiwanTime(
    timeAnchors?.last_success_update_tpe ?? overview?.last_pipeline_success_iso
  );
  const nextScheduleTime =
    timeAnchors?.next_scheduled_run_tpe ?? overview?.clock.next_hourly_run_display ?? "—";

  // Determine exact missing-forecast reason (P0-4 & P1-2)
  const missingForecastReason = useMemo(() => {
    if (chartLoading) return null;
    if (chartError) return "後端讀取失敗或逾時，尚未取得預測快照。";
    if (mainChart && mainChart.series.length > 0 && mainChart.series.length < 30) {
      return `已確認歷史交易日僅 ${mainChart.series.length} 日（未滿 30 日最低門檻），故不輸出模型預測。`;
    }
    return `目前尚未產出 ${selectedSymbol} 的 ${horizonPlain} 預測快照，可切換其他期限或於下次排程後查看。`;
  }, [chartLoading, chartError, mainChart, selectedSymbol, horizonPlain]);

  return (
    <div className="space-y-4">
      {/* 1. Calm Market Summary Strip + Honest Breadth Metadata */}
      <section className="terminal-card px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-3 text-xs sm:text-sm">
        <div className="flex items-start sm:items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold shrink-0">
            市場狀態
          </span>
          <span className="text-[var(--text-primary)] font-medium leading-snug">{marketOneLiner}</span>
          {isRevalidating && (
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-cyan)] shrink-0">
              <Loader2 className="w-3 h-3 animate-spin" /> 更新中
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0 pl-0 sm:pl-2">
          {overview?.breadth_meta ? (
            <span
              title={overview.breadth_meta.basis_zh}
              className="num-mono text-[11px] text-[var(--text-muted)] inline-flex items-center gap-2"
            >
              <span>
                {trackedCount === 0
                  ? `市場廣度：資料不足（0/${coreUniverseCount} 檔有效報價）`
                  : `市場廣度：${trackedCount}/${coreUniverseCount} 檔有效報價（±0.05% 平盤）`}
              </span>
              {trackedCount === 0 && (
                <button
                  type="button"
                  disabled={manualRefreshing}
                  onClick={handleForceRefreshAndPredict}
                  className="px-2 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-sans font-bold cursor-pointer"
                >
                  {manualRefreshing ? "同步中…" : "立即補齊"}
                </button>
              )}
            </span>
          ) : overviewError ? (
            <button
              type="button"
              disabled={manualRefreshing}
              onClick={handleForceRefreshAndPredict}
              className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--accent-cyan)] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${manualRefreshing ? "animate-spin" : ""}`} /> 重試總覽
            </button>
          ) : null}
        </div>
      </section>

      {edgeSnapshotHydrated && isRevalidating && (
        <div className="px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-cyan)] shrink-0" />
            已優先呈現雲端最新快取快照（0.15 秒極速載入），背景正連線量化引擎核對最新即時盤勢…
          </span>
          <span className="num-mono text-[11px] text-[var(--accent-cyan)]">Edge SWR</span>
        </div>
      )}

      {slowCloudWake && (
        <div className="terminal-card px-4 py-3 border border-[var(--border-strong)]/60 bg-[var(--bg-surface-2)] flex items-center justify-between gap-3 text-xs sm:text-sm text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-cyan)] shrink-0" />
            正在喚醒免費雲端後端並同步最新行情（初次喚醒約需 20–45 秒，系統將自動重試並顯示資料，無須重新整理）…
          </span>
        </div>
      )}

      {/* 2. Switchable Watchlist Strip (Desktop Left/Right Arrows + Mouse Wheel Horizontal Scroll + Mobile Swipe) */}
      <div className="relative flex items-center gap-1.5 max-w-full">
        <button
          type="button"
          onClick={() => scrollWatchStrip(-1)}
          aria-label="向左捲動自選標的列"
          title="向左捲動"
          className="hidden sm:inline-flex touch-target shrink-0 w-9 h-9 items-center justify-center rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] cursor-pointer transition"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <nav
          ref={watchStripRef}
          aria-label="自選與研究標的快速切換列"
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && watchStripRef.current) {
              watchStripRef.current.scrollLeft += e.deltaY;
            }
          }}
          className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 scroll-smooth"
        >
          {(orderedWatchStrip.length
            ? orderedWatchStrip.slice(0, 14)
            : [{ symbol: "0050", name_zh: "元大台灣50", change_pct: null }]
          ).map((q) => {
            const active = q.symbol === selectedSymbol;
            const chg = typeof q.change_pct === "number" ? q.change_pct : null;
            return (
              <button
                key={q.symbol}
                type="button"
                onClick={() => setSelectedSymbol(q.symbol)}
                className={`touch-target shrink-0 px-3 py-2 rounded-xl border text-xs sm:text-sm font-bold flex items-center gap-2 transition duration-150 cursor-pointer relative ${
                  active
                    ? "bg-[var(--accent-cyan-soft)] border-[var(--border-strong)] text-[var(--accent-cyan)]"
                    : "bg-[var(--bg-surface-1)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <span className="num-mono">{q.symbol}</span>
                <span className="max-w-[6rem] truncate">{q.name_zh}</span>
                <span
                  className={`num-mono text-xs ${
                    chg == null
                      ? "text-[var(--text-muted)]"
                      : chg > 0
                        ? "mkt-up-text"
                        : chg < 0
                          ? "mkt-down-text"
                          : "text-[var(--text-muted)]"
                  }`}
                >
                  {chg == null ? "—" : `${chg > 0 ? "▲+" : chg < 0 ? "▼" : ""}${chg.toFixed(2)}%`}
                </span>
              </button>
            );
          })}
          <Link
            href="/radar"
            className="touch-target shrink-0 px-3 py-2 rounded-xl border border-dashed border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs sm:text-sm font-semibold text-[var(--accent-cyan)] inline-flex items-center gap-1"
          >
            自選與 ETF 比較 →
          </Link>
        </nav>

        <button
          type="button"
          onClick={() => scrollWatchStrip(1)}
          aria-label="向右捲動自選標的列"
          title="向右捲動"
          className="hidden sm:inline-flex touch-target shrink-0 w-9 h-9 items-center justify-center rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] cursor-pointer transition"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Main First-Screen Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-8 space-y-4 min-w-0">
          {/* 3. Hero Card: Ordered strictly as (1) 最新可用行情 -> (2) 未來 5 個交易日預估 -> (3) 判斷依據 */}
          <section className="terminal-card p-4 sm:p-5 space-y-4">
            {/* Step 1: 最新可用行情 */}
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-[var(--border-subtle)]">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="num-mono text-base sm:text-lg font-extrabold text-[var(--accent-cyan)]">
                    {mainChart?.instrument.symbol ?? selectedSymbol}
                  </span>
                  <h1 className="text-base sm:text-lg font-extrabold tracking-tight truncate max-w-[12rem] sm:max-w-xs">
                    {mainChart?.instrument.name_zh ?? (selectedSymbol === "0050" ? "元大台灣50" : selectedSymbol)}
                  </h1>
                  <StateBadge code={chartLoading && !mainChart ? "LOADING" : resolvedQuote.badgeState} />
                  {activeFc && mainChart?.action_signal && (
                    <ActionBadge
                      code={mainChart.action_signal.code}
                      label={mainChart.action_signal.label_zh}
                    />
                  )}
                </div>

                {/* Price + Daily Change */}
                <div className="flex flex-wrap items-baseline gap-2.5 num-mono">
                  {resolvedQuote.price != null ? (
                    <>
                      <span className="hero-quote-price">{resolvedQuote.price.toFixed(2)}</span>
                      <span
                        className={`text-sm sm:text-base font-bold ${
                          resolvedQuote.changePct == null
                            ? "text-[var(--text-muted)]"
                            : resolvedQuote.changePct > 0
                              ? "mkt-up-text"
                              : resolvedQuote.changePct < 0
                                ? "mkt-down-text"
                                : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {formatSignedPct(resolvedQuote.changePct)}
                        {resolvedQuote.changeVal != null
                          ? ` (${resolvedQuote.changeVal > 0 ? "+" : ""}${resolvedQuote.changeVal.toFixed(2)})`
                          : ""}
                      </span>
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-xl sm:text-2xl font-extrabold text-[var(--text-muted)]">
                        {chartLoading ? "讀取報價中…" : "暫無可用報價"}
                      </span>
                      {!chartLoading && (
                        <button
                          type="button"
                          disabled={manualRefreshing}
                          onClick={handleForceRefreshAndPredict}
                          className="touch-target px-3 py-1.5 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${manualRefreshing ? "animate-spin" : ""}`} />
                          {manualRefreshing ? "正在同步最新報價…" : "重新取得報價"}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Explicit Taiwan Time, Source & Status */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)] num-mono">
                  <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                    <Clock className="w-3.5 h-3.5 text-[var(--accent-cyan)] shrink-0" />
                    行情截至：{resolvedQuote.timeText}（台灣時間）
                  </span>
                  <span>狀態：{resolvedQuote.statusLabel}</span>
                  <span>來源：{resolvedQuote.source}</span>
                </div>
              </div>

              {/* Horizon Switcher (Default 5 個交易日, keep 1 日 & 20 日) */}
              <div
                role="group"
                aria-label="選擇預測期間"
                className="flex items-center gap-1 bg-[var(--bg-surface-2)] p-1 rounded-xl border border-[var(--border-subtle)] text-xs shrink-0"
              >
                {QUICK_HORIZONS.map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setSelectedHorizon(h)}
                    className={`touch-target px-2.5 sm:px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                      selectedHorizon === h
                        ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {h === "1D" ? "1 日" : h === "5D" ? "5 個交易日" : "20 日"}
                  </button>
                ))}
              </div>
            </div>

            {chartError && (
              <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs sm:text-sm text-rose-200 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  {chartError}
                </span>
                <button
                  type="button"
                  disabled={manualRefreshing}
                  onClick={handleForceRefreshAndPredict}
                  className="px-3 py-1 rounded-lg bg-rose-500/20 text-rose-100 font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${manualRefreshing ? "animate-spin" : ""}`} />
                  {manualRefreshing ? "同步重試中…" : "重試"}
                </button>
              </div>
            )}

            {/* Step 2: 未來 5 個交易日的預估 */}
            {activeFc ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-[var(--text-muted)]">
                      未來 {horizonPlain} 預估
                    </span>
                    <span className="px-2.5 py-0.5 rounded-md bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] text-xs font-bold">
                      {activeFc.evidence_stance?.stance_zh ?? "區間觀察"}
                    </span>
                    <span className="num-mono text-xs text-[var(--text-secondary)]">
                      到期日 <strong className="text-[var(--text-primary)]">{activeFc.target_time_iso}</strong>
                    </span>
                  </div>
                  <span className="num-mono text-[11px] text-[var(--text-muted)]">
                    預測發布：{formatTaiwanTime(timeAnchors?.published_at_tpe ?? activeFc.as_of_iso)}
                  </span>
                </div>

                {/* Plain-Language 3-Metric Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs sm:text-sm num-mono">
                  <div className="terminal-subcard px-3.5 py-2.5">
                    <span className="font-sans text-[var(--text-muted)] block text-[11px]">本次基準價</span>
                    <strong className="text-base">{activeFc.base_price.toFixed(2)}</strong>
                  </div>
                  <div className="terminal-subcard px-3.5 py-2.5 border border-[var(--border-strong)]/60">
                    <span className="font-sans text-[var(--accent-cyan)] block text-[11px]">中心預估價與幅度</span>
                    <strong className="text-base">
                      {activeFc.center_price.toFixed(2)}{" "}
                      <span
                        className={`text-xs sm:text-sm ${
                          recomputedRetPct == null
                            ? "text-[var(--text-muted)]"
                            : recomputedRetPct > 0
                              ? "mkt-up-text"
                              : recomputedRetPct < 0
                                ? "mkt-down-text"
                                : "text-[var(--text-secondary)]"
                        }`}
                      >
                        ({recomputedRetPct != null ? `${recomputedRetPct > 0 ? "+" : ""}${recomputedRetPct.toFixed(2)}%` : "—"})
                      </span>
                    </strong>
                  </div>
                  <div className="terminal-subcard px-3.5 py-2.5">
                    <span className="font-sans text-[var(--text-secondary)] block text-[11px]">模型預估區間</span>
                    <strong className="text-base">
                      {activeFc.interval_low.toFixed(2)} ~ {activeFc.interval_high.toFixed(2)}
                    </strong>
                  </div>
                </div>

                {/* Step 3: 判斷依據 (Plain Summary + Risk) */}
                <div className="terminal-subcard p-3 space-y-1.5 text-xs sm:text-sm">
                  <div className="text-[var(--text-primary)]">
                    <strong className="text-[var(--accent-cyan)]">判斷依據：</strong>
                    {activeFc.primary_drivers[0] ?? "綜合動能、估值與籌碼目前呈中性均衡。"}
                  </div>
                  <div className="text-[var(--text-secondary)] flex items-start gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-amber-300">主要風險與失效條件：</strong>
                      {activeFc.invalidation_triggers[0] ?? activeFc.key_risks[0] ?? "留意關鍵支撐跌破或波動擴大。"}
                    </span>
                  </div>
                  {activeFc.carried_forward_reason && (
                    <div className="text-xs text-amber-300 num-mono">
                      沿用說明：{activeFc.carried_forward_reason}（資料截止 {formatTaiwanTime(activeFc.data_cutoff_iso ?? activeFc.as_of_iso)}）
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="terminal-subcard p-4 space-y-2">
                <div className="text-sm font-bold text-[var(--text-primary)]">
                  {chartLoading || manualRefreshing
                    ? `正在同步行情並產出 ${horizonPlain}預測快照…`
                    : `目前沒有可用的 ${horizonPlain}預測`}
                </div>
                {missingForecastReason && !manualRefreshing && (
                  <p className="text-xs sm:text-sm text-[var(--text-secondary)]">{missingForecastReason}</p>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={chartLoading || manualRefreshing}
                    onClick={handleForceRefreshAndPredict}
                    className="touch-target px-3 py-1.5 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${chartLoading || manualRefreshing ? "animate-spin" : ""}`}
                    />
                    {chartLoading || manualRefreshing ? "正在即時重算預測…" : "重新讀取並立即產出預測"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartView("kline")}
                    className="touch-target px-3 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer"
                  >
                    先看歷史 K 線
                  </button>
                </div>
              </div>
            )}

            {/* Primary CTA Row (P1-3: Keep ONLY 看預測依據 & 核對歷史表現 as primary actions) */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEvidenceOpen((v) => !v)}
                  className="touch-target px-4 py-2 rounded-xl bg-[var(--accent-cyan)] text-slate-950 font-extrabold text-xs sm:text-sm inline-flex items-center gap-1.5 cursor-pointer hover:opacity-95 transition"
                >
                  <span>{evidenceOpen ? "收合預測依據" : "看預測依據"}</span>
                  <ChevronDown className={`w-4 h-4 transition-transform ${evidenceOpen ? "rotate-180" : ""}`} />
                </button>

                <Link
                  href={`/verification?symbol=${encodeURIComponent(selectedSymbol)}&horizon=${encodeURIComponent(activeFc?.horizon ?? selectedHorizon)}`}
                  className="touch-target px-4 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 text-[var(--text-primary)] transition"
                >
                  <span>核對歷史表現</span>
                  <ArrowUpRight className="w-4 h-4 text-[var(--accent-cyan)]" />
                </Link>
              </div>

              {/* Secondary Tools Row: Diff / Original Snapshot / Alerts */}
              <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
                <button
                  type="button"
                  onClick={() => setDiffOpen((v) => !v)}
                  className="touch-target px-2 py-1 rounded-lg hover:text-[var(--accent-cyan)] inline-flex items-center gap-1 cursor-pointer font-medium"
                >
                  <GitCompare className="w-3.5 h-3.5" />
                  <span>{diffOpen ? "收合變化比較" : "看這次改了什麼"}</span>
                </button>

                {activeFc?.public_id && (
                  <Link
                    href={snapshotUrl}
                    className="touch-target px-2 py-1 rounded-lg hover:text-[var(--accent-cyan)] inline-flex items-center gap-1 font-medium"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>原始快照</span>
                  </Link>
                )}

                <button
                  type="button"
                  onClick={() => setAlertsDrawerOpen(true)}
                  className="touch-target px-2 py-1 rounded-lg hover:text-[var(--accent-cyan)] inline-flex items-center gap-1 cursor-pointer font-medium"
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span>晨報與提醒</span>
                </button>
              </div>
            </div>

            {/* Expandable Diff Panel (Always renders an explicit empty state when no prior snapshot exists) */}
            {diffOpen && (
              <div className="terminal-subcard p-3.5 space-y-3 border border-[var(--border-subtle)]">
                {activeFc && activeDiff && activeDiff.hasPrev && prevFc ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-[var(--accent-cyan)]">
                        前後兩版預測比較（{selectedSymbol} · {horizonPlain}）：{activeDiff.headline}
                      </span>
                      <span className="num-mono text-[11px] text-[var(--text-muted)]">
                        {activeDiff.sameTarget ? "固定到期日比較" : "滾動期限比較（目標日已移動）"}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs num-mono">
                      <div className="bg-[var(--bg-surface-1)] p-3 rounded-lg border border-[var(--border-subtle)] space-y-1">
                        <div className="text-[var(--text-muted)] font-sans font-semibold">
                          上一版快照（{formatTaiwanTime(prevFc.as_of_iso)}）
                        </div>
                        <div>到期日：{prevFc.target_time_iso}</div>
                        <div>基準價：{prevFc.base_price.toFixed(2)}</div>
                        <div>
                          中心預估：{prevFc.center_price.toFixed(2)} ({prevFc.expected_return_pct > 0 ? "+" : ""}
                          {prevFc.expected_return_pct.toFixed(2)}%)
                        </div>
                        <div>
                          預估區間：[{prevFc.interval_low.toFixed(2)} ~ {prevFc.interval_high.toFixed(2)}]
                        </div>
                        {prevFc.public_id && (
                          <Link
                            href={`/snapshot/${encodeURIComponent(prevFc.public_id)}`}
                            className="text-[var(--accent-cyan)] underline inline-block pt-0.5 font-sans"
                          >
                            查看舊版快照 →
                          </Link>
                        )}
                      </div>

                      <div className="bg-[var(--bg-surface-1)] p-3 rounded-lg border border-[var(--border-strong)]/60 space-y-1">
                        <div className="text-[var(--accent-cyan)] font-sans font-bold">
                          目前最新版（{formatTaiwanTime(activeFc.as_of_iso)}）
                        </div>
                        <div className={!activeDiff.sameTarget ? "diff-changed-field px-1" : ""}>
                          到期日：{activeFc.target_time_iso}
                        </div>
                        <div className={Math.abs(activeDiff.bpDeltaPct) >= 0.01 ? "diff-changed-field px-1" : ""}>
                          基準價：{activeFc.base_price.toFixed(2)} ({activeDiff.bpDeltaPct >= 0 ? "+" : ""}
                          {activeDiff.bpDeltaPct.toFixed(2)}%)
                        </div>
                        <div className={Math.abs(activeDiff.retDelta) >= 0.01 ? "diff-changed-field px-1" : ""}>
                          中心預估：{activeFc.center_price.toFixed(2)} ({activeFc.expected_return_pct > 0 ? "+" : ""}
                          {activeFc.expected_return_pct.toFixed(2)}%)
                        </div>
                        <div className={Math.abs(activeDiff.wAfter - activeDiff.wBefore) >= 0.05 ? "diff-changed-field px-1" : ""}>
                          預估區間：[{activeFc.interval_low.toFixed(2)} ~ {activeFc.interval_high.toFixed(2)}]
                        </div>
                        {activeFc.public_id && (
                          <Link
                            href={`/snapshot/${encodeURIComponent(activeFc.public_id)}`}
                            className="text-[var(--accent-cyan)] underline inline-block pt-0.5 font-sans"
                          >
                            開啟此版固定網址 →
                          </Link>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="text-xs sm:text-sm text-[var(--text-secondary)] space-y-1">
                    <div className="font-bold text-[var(--text-primary)]">尚無可比較的前後兩版快照</div>
                    <p>
                      {activeFc
                        ? `${selectedSymbol} 的 ${horizonPlain} 目前僅有一筆基準快照（發布於 ${formatTaiwanTime(activeFc.as_of_iso)}），待下一次整點排程產出新快照後即可逐項比對差異。`
                        : `${selectedSymbol} 目前尚未有 ${horizonPlain} 預測快照可供比較。`}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Expandable Evidence Panel (Includes P10-P90 Technical Explanation & 8-Factor Bars) */}
            {evidenceOpen && (
              <div className="terminal-subcard p-3.5 space-y-3 border border-[var(--border-subtle)]">
                <div className="text-xs text-[var(--text-secondary)] bg-[var(--bg-surface-1)] px-3 py-2 rounded-lg border border-[var(--border-subtle)]">
                  <strong className="text-[var(--text-primary)]">預估區間技術口徑（P10–P90）：</strong>
                  模型預估區間代表 10% 至 90% 分位數（涵蓋約八成歷史常態波動）；上漲／盤整／下跌機率加總為 100%，不保證實際價格必落於區間內。
                </div>

                {mainChart?.factors ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold">
                        八大面向加權依據（綜合分數{" "}
                        {mainChart.factors.composite_score != null
                          ? `${mainChart.factors.composite_score > 0 ? "+" : ""}${mainChart.factors.composite_score}`
                          : "—"}{" "}
                        · 模型 {activeFc?.model_version ?? "—"}）
                      </span>
                      <span className="text-[var(--text-muted)] num-mono">
                        資料截止：{formatTaiwanTime(timeAnchors?.data_cutoff_tpe)}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {mainChart.factors.items.map((f) => {
                        const hasScore = typeof f.score === "number" && !Number.isNaN(f.score);
                        const pct = hasScore ? Math.min(50, Math.abs(f.score) / 2) : 0;
                        return (
                          <div key={f.factor_key} className="bg-[var(--bg-surface-1)] p-2.5 rounded-lg space-y-1 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold">{f.factor_name_zh}</span>
                              <span className="num-mono font-bold">
                                {hasScore ? `${f.score > 0 ? "+" : ""}${f.score.toFixed(0)} 分` : "—"}（權重 {f.weight_pct}%）
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-[var(--bg-surface-3)] relative overflow-hidden">
                              {hasScore && (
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
                              )}
                            </div>
                            <div className="text-[11px] text-[var(--text-secondary)] truncate">{f.rationale}</div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-[var(--text-muted)]">
                    目前暫無 {selectedSymbol} 的八大因子細項資料。
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 4. Main Chart Section (Forecast Cone / Historical K-Line with Independent Error/Empty Handling) */}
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
                  預估區間走勢圖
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

            {chartError && !mainChart?.series?.length ? (
              <div className="h-[240px] rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex flex-col items-center justify-center gap-2.5 p-4 text-center text-xs sm:text-sm text-[var(--text-secondary)]">
                <AlertCircle className="w-5 h-5 text-rose-400" />
                <span>歷史數列讀取失敗，請點擊重新載入。</span>
                <button
                  type="button"
                  disabled={manualRefreshing}
                  onClick={handleForceRefreshAndPredict}
                  className="touch-target px-3.5 py-1.5 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${manualRefreshing ? "animate-spin" : ""}`} />
                  {manualRefreshing ? "同步載入中…" : "重試載入圖表"}
                </button>
              </div>
            ) : !chartLoading && !mainChart?.series?.length && !forecasts.length ? (
              <div className="h-[220px] rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex flex-col items-center justify-center gap-2 p-4 text-center text-xs sm:text-sm text-[var(--text-secondary)]">
                <span className="font-bold text-[var(--text-primary)]">暫無可繪製的 {selectedSymbol} 歷史走勢或預估區間</span>
                <span className="text-xs text-[var(--text-muted)]">資料尚未回傳或來源暫不可用，請點擊立即同步。</span>
                <button
                  type="button"
                  disabled={manualRefreshing}
                  onClick={handleForceRefreshAndPredict}
                  className="touch-target px-3.5 py-1.5 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold inline-flex items-center gap-1.5 cursor-pointer mt-1 disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${manualRefreshing ? "animate-spin" : ""}`} />
                  {manualRefreshing ? "同步載入中…" : "重新載入圖表"}
                </button>
              </div>
            ) : chartView === "cone" ? (
              <ForecastConeChart
                symbol={selectedSymbol}
                historyBars={mainChart?.series ?? []}
                forecasts={forecasts}
                support1={mainChart?.technical?.support_1}
                resistance1={mainChart?.technical?.resistance_1}
                height={260}
                selectedHorizon={selectedHorizon}
                onSelectHorizon={setSelectedHorizon}
                loading={chartLoading}
                onSwitchToKline={() => setChartView("kline")}
              />
            ) : (
              <CandlestickMaChart
                bars={mainChart?.series ?? []}
                visibleBarsCount={mainChart?.visible_bars}
                height={260}
                showVolume
                showMAs
                priceTrack={priceTrack}
                support1={mainChart?.technical?.support_1}
                resistance1={mainChart?.technical?.resistance_1}
                targetPrice5d={activeFc?.center_price}
                corporateActions={mainChart?.corporate_actions}
              />
            )}
          </section>
        </div>

        {/* Desktop Right Sidebar (Mobile Below-Chart): 歷史重建範例 + 4-Time Status + Research Shortcuts */}
        <div className="xl:col-span-4 space-y-4 min-w-0">
          {/* Unified "歷史重建範例" Entry Card (P1-3 & Verification-3) */}
          <section className="terminal-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold flex items-center gap-1.5">
                <History className="w-4 h-4 text-[var(--accent-cyan)]" />
                歷史重建範例與公開查證
              </h2>
              <Link
                href="/verification?symbol=0050&horizon=5D&tab=live"
                className="text-xs text-[var(--accent-cyan)] font-semibold hover:underline"
              >
                公開帳本 →
              </Link>
            </div>

            {replaysError && !replays ? (
              <div className="terminal-subcard p-3 text-xs text-[var(--text-secondary)] flex items-center justify-between gap-2">
                <span>{replaysError}</span>
                <button
                  type="button"
                  onClick={loadReplays}
                  className="text-[var(--accent-cyan)] font-bold cursor-pointer"
                >
                  重試
                </button>
              </div>
            ) : (
              <div className="space-y-2.5 text-xs">
                {replays?.live_reconciled_0050 && (
                  <Link
                    href={`/snapshot/${encodeURIComponent(replays.live_reconciled_0050.public_id)}`}
                    className="block terminal-subcard p-3 hover:border-[var(--border-strong)] transition space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-bold text-[11px]">
                        上線後已對帳紀錄
                      </span>
                      <span className="num-mono text-[var(--accent-cyan)] font-bold">
                        0050 · {replays.live_reconciled_0050.horizon} →
                      </span>
                    </div>
                    <div className="num-mono text-[var(--text-primary)] font-semibold pt-0.5">
                      基準 {replays.live_reconciled_0050.base_price.toFixed(2)} → 預估{" "}
                      {replays.live_reconciled_0050.center_price.toFixed(2)} · 實際{" "}
                      {replays.live_reconciled_0050.actual_price?.toFixed(2) ?? "—"}
                    </div>
                  </Link>
                )}

                <Link
                  href="/snapshot/replay-0050-5d-oos"
                  className="block terminal-subcard p-3 hover:border-[var(--border-strong)] transition space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 font-bold text-[11px]">
                      歷史重建範例（獨立於上線績效）
                    </span>
                    <span className="num-mono text-[var(--accent-cyan)] font-bold">查看回放 →</span>
                  </div>
                  <div className="num-mono text-[var(--text-primary)] font-semibold pt-0.5">
                    0050 · 5 個交易日（發布 → 修訂 → 到期對帳）
                  </div>
                  <div className="text-[var(--text-secondary)]">
                    含正常命中案例與超出區間的失準案例，完整展示時間軸查證方式。
                  </div>
                </Link>
              </div>
            )}
          </section>

          {/* Honest 4-Time Separation & Market Breadth Card */}
          <section className="terminal-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold">資料更新時程與廣度</h2>
              <span className="text-[11px] text-[var(--text-muted)]">台灣時間</span>
            </div>

            <div className="flex items-center justify-around py-1">
              <RadialDonutGauge
                valuePct={trackedCount > 0 ? overview?.metrics.up_ratio_pct ?? null : null}
                label={trackedCount > 0 ? "追蹤標的上漲比" : "廣度資料不足"}
                gradId="homeBreadthGrad"
              />
              <RadialDonutGauge
                valuePct={activeFc?.prob_up_pct ?? null}
                label={`${selectedSymbol} ${horizonPlain}上漲率`}
                gradId="homeProbUpGrad"
              />
            </div>

            <div className="space-y-1.5 text-xs text-[var(--text-secondary)] border-t border-[var(--border-subtle)] pt-2.5 num-mono">
              <div className="flex justify-between gap-2">
                <span className="font-sans text-[var(--text-muted)]">行情截至時間</span>
                <span>{resolvedQuote.timeText}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-sans text-[var(--text-muted)]">預測發布時間</span>
                <span>{activeFc ? formatTaiwanTime(timeAnchors?.published_at_tpe ?? activeFc.as_of_iso) : "—"}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-sans text-[var(--text-muted)]">上次成功更新</span>
                <span>{lastSuccessTime === "—" ? "尚無成功紀錄" : lastSuccessTime}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-sans text-[var(--text-muted)]">下次排程（預定）</span>
                <span>{nextScheduleTime}</span>
              </div>
            </div>
          </section>

          {/* Compact Research Shortcuts */}
          <section className="terminal-card p-4 space-y-2.5">
            <h2 className="text-sm font-bold">進階研究入口</h2>
            <div className="grid grid-cols-2 gap-2 text-xs font-semibold">
              <Link
                href={`/stock/${encodeURIComponent(selectedSymbol)}`}
                className="touch-target terminal-subcard px-3 py-2.5 flex items-center justify-between hover:border-[var(--border-strong)]"
              >
                <span>{selectedSymbol} 個股詳情</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
              </Link>
              <Link
                href="/radar?tab=xray"
                className="touch-target terminal-subcard px-3 py-2.5 flex items-center justify-between hover:border-[var(--border-strong)] border border-[var(--border-strong)]/40"
              >
                <span>持股穿透 X 光</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-purple-400" />
              </Link>
              <Link
                href="/methodology"
                className="touch-target terminal-subcard px-3 py-2.5 flex items-center justify-between hover:border-[var(--border-strong)]"
              >
                <span>量化架構白皮書</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
              </Link>
              <Link
                href="/intelligence"
                className="touch-target terminal-subcard px-3 py-2.5 flex items-center justify-between hover:border-[var(--border-strong)]"
              >
                <span>2330 事件傳導</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
              </Link>
              <button
                type="button"
                onClick={() =>
                  openAiWithPrompt(`${selectedSymbol} 未來 5 個交易日的預估區間與主要風險為何？`)
                }
                className="touch-target terminal-subcard px-3 py-2.5 flex items-center justify-between hover:border-[var(--border-strong)] cursor-pointer text-left"
              >
                <span className="inline-flex items-center gap-1 text-[var(--accent-cyan)]">
                  <Sparkles className="w-3.5 h-3.5" /> 問 AI 助理
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
              </button>
            </div>
          </section>
        </div>
      </div>

      {/* Collapsible Advanced Research Section */}
      <section className="terminal-card p-4 space-y-3">
        <button
          type="button"
          onClick={() => setAdvancedNetworkOpen((v) => !v)}
          className="w-full touch-target flex items-center justify-between text-left cursor-pointer"
        >
          <div>
            <div className="text-sm font-bold">進階研究：八因子推論結構與跨市場傳導</div>
            <div className="text-xs text-[var(--text-muted)]">
              展開檢視 {selectedSymbol} 全球指標、技術籌碼與多期限模型結構
            </div>
          </div>
          <span className="text-xs font-bold text-[var(--accent-cyan)] inline-flex items-center gap-1 shrink-0">
            {advancedNetworkOpen ? "收合" : "展開"}
            <ChevronDown className={`w-4 h-4 transition-transform ${advancedNetworkOpen ? "rotate-180" : ""}`} />
          </span>
        </button>

        {advancedNetworkOpen && (
          <div className="pt-2 border-t border-[var(--border-subtle)] overflow-x-auto">
            <NeuralTopologyGraph
              symbol={selectedSymbol}
              price={resolvedQuote.price ?? undefined}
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
