"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  Bell,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock,
  GitCompare,
  Globe2,
  Grid,
  Loader2,
  RefreshCw,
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
import { TermHint } from "@/components/ui/TermHint";
import {
  ResearchBoundarySeal,
  ShareForecastButton,
} from "@/components/ui/ShareForecastButton";
import { tUi } from "@/lib/i18n";

const NeuralTopologyGraph = dynamic(
  () => import("@/components/charts/NeuralTopologyGraph").then((m) => m.NeuralTopologyGraph),
  { ssr: false }
);

const QUICK_HORIZONS = ["1D", "5D", "20D"] as const;
const HORIZON_SHORT_ZH: Record<string, string> = {
  "1D": "1D",
  "5D": "5D",
  "20D": "20D",
};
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

function formatCompactSignedPct(val: number | null | undefined): string {
  if (val == null || Number.isNaN(val)) return "—";
  if (val > 0) return `+${val.toFixed(2)}%`;
  if (val < 0) return `${val.toFixed(2)}%`;
  return "0.00%";
}

function formatTaiwanTime(raw: string | null | undefined): string {
  if (!raw || raw === "--") return "—";
  return raw.replace("T", " ").slice(0, 16);
}

function shortFactorLabel(nameZh: string): string {
  const cleaned = nameZh.replace(/面向|因子|指標|結構/g, "").trim();
  return cleaned.slice(0, 2) || nameZh.slice(0, 2);
}

function buildPlainVerdict(
  symbol: string,
  horizonPlain: string,
  fc: HorizonForecastItem | undefined,
  retPct: number | null,
  support1: number | null | undefined
): {
  toneLabel: string;
  toneClass: string;
  sentence: string;
} | null {
  if (!fc) return null;
  const widthPct =
    ((fc.interval_high - fc.interval_low) / Math.max(0.01, fc.base_price)) * 100;
  const widthDesc = widthPct >= 7.5 ? "波動區間偏寬" : widthPct <= 3.2 ? "波動區間收斂" : "波動屬常態";
  const retVal = retPct ?? fc.expected_return_pct;
  const dir = (fc.direction || "").toUpperCase();

  let toneLabel = "區間震盪";
  let toneClass = "bg-slate-500/20 text-slate-200 border-slate-400/30";
  let biasText = `預估偏向橫盤整理（中心 ${retVal >= 0 ? "+" : ""}${retVal.toFixed(2)}%）`;

  if (dir === "UP" || retVal >= 0.45) {
    toneLabel = "白話偏多";
    toneClass = "bg-emerald-500/15 text-emerald-300 border-emerald-400/35";
    biasText = `模型偏多看待（中心預估 +${Math.abs(retVal).toFixed(2)}%，看漲機率 ${fc.prob_up_pct.toFixed(0)}%）`;
  } else if (dir === "DOWN" || retVal <= -0.45) {
    toneLabel = "白話偏保守";
    toneClass = "bg-amber-500/15 text-amber-300 border-amber-400/35";
    biasText = `短線偏保守防守（中心預估 ${retVal.toFixed(2)}%，看跌機率 ${fc.prob_down_pct.toFixed(0)}%）`;
  }

  const defNote =
    typeof support1 === "number" && support1 > 0
      ? `；若跌破支撐 ${support1.toFixed(2)} 則需重新評估`
      : "";

  return {
    toneLabel,
    toneClass,
    sentence: `${symbol} 未來 ${horizonPlain}${biasText}，約八成機率落在 ${fc.interval_low.toFixed(2)}～${fc.interval_high.toFixed(2)}（${widthDesc}）${defNote}。`,
  };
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
      headline: "尚無上一版快照可比較",
      bpDeltaPct: 0,
      retDelta: 0,
      wBefore: 0,
      wAfter: ((curr.interval_high - curr.interval_low) / Math.max(0.01, curr.base_price)) * 100,
    };
  }
  const sameTarget = curr.target_time_iso.slice(0, 10) === prev.target_time_iso.slice(0, 10);
  const bpDeltaPct = (curr.base_price / Math.max(0.01, prev.base_price) - 1) * 100;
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
        ? `方向 ${prev.direction} → ${curr.direction}`
        : material
          ? `基準變動 ${bpDeltaPct >= 0 ? "+" : ""}${bpDeltaPct.toFixed(2)}%`
          : "區間穩定無重大變動",
    bpDeltaPct,
    retDelta,
    wBefore,
    wAfter,
  };
}

export default function DashboardPage() {
  const {
    watchlist,
    openAiWithPrompt,
    setAlertsDrawerOpen,
    viewMode,
    toggleViewMode,
    locale,
  } = useTerminalPreferences();

  const [overview, setOverview] = useState<MarketOverviewResponse | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [replays, setReplays] = useState<FeaturedReplaysResponse | null>(null);
  const [replaysError, setReplaysError] = useState<string | null>(null);

  const [selectedSymbol, setSelectedSymbol] = useState<string>("0050");
  const [selectedHorizon, setSelectedHorizon] = useState<string>("5D");
  const [chartView, setChartView] = useState<"cone" | "kline">("cone");
  const [timeframe, setTimeframe] = useState<string>("6M");
  const [priceTrack, setPriceTrack] = useState<"split" | "tr" | "raw">("split");
  const [heatmapMetric, setHeatmapMetric] = useState<"today" | "5d">("today");
  const [hoveredRadarFactor, setHoveredRadarFactor] = useState<string | null>(null);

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
    el.scrollBy({ left: dir * 320, behavior: "smooth" });
  };

  // Instant SWR hydration on mount + 0.15s Vercel Edge Snapshot fallback
  useEffect(() => {
    let hasLocalChart = false;
    const cachedOv = readSwrCache<MarketOverviewResponse>("overview");
    if (cachedOv && (cachedOv.breadth_meta?.tracked_count ?? 0) > 0) {
      setOverview(cachedOv);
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
        setOverviewError(isTimeout ? "總覽逾時" : "總覽離線");
      });
  }, []);

  const loadReplays = useCallback(() => {
    setReplaysError(null);
    fetchApi<FeaturedReplaysResponse>("/predictions/featured-replays")
      .then((rep) => {
        setReplays(rep);
        writeSwrCache("featured_replays", rep);
      })
      .catch(() => {
        setReplaysError("回放載入失敗");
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
              ? `${sym} 讀取逾時，點擊重試同步`
              : `${sym} 讀取異常（${(err as Error).message || "網路錯誤"}）`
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

  useEffect(() => {
    const timer = setTimeout(() => {
      const targets = Array.from(new Set([...watchlist, "0050", "006208", "2330", "2317"])).slice(0, 6);
      for (const s of targets) {
        if (s !== selectedSymbol) {
          prefetchSwr<MarketChartResponse>(
            `/market/chart/${encodeURIComponent(s)}?timeframe=6M&lite=1`,
            `chart:${s}:6M:lite`
          );
        }
      }
    }, 450);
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

  // Automatic 60s intraday follow-along
  useEffect(() => {
    const sessionCode = overview?.clock?.twse_session_code;
    const pollMs =
      sessionCode === "REGULAR_TRADING" ||
      sessionCode === "PRE_MARKET" ||
      sessionCode === "POST_MARKET_SETTLEMENT"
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

  const orderedWatchStrip = useMemo(() => {
    const universe = (overview?.quotes ?? []).filter((q) => q.is_initial_20 || q.is_custom);
    if (!universe.length) return [];
    const bySym = new Map(universe.map((q) => [q.symbol, q]));
    const prioritized: typeof universe = [];
    const seeds = watchlist.length > 0 ? watchlist : ["0050", "2330", "006208", "2317", "2454"];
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

  const heatmapTiles = useMemo(() => {
    const core = (overview?.quotes ?? []).filter((q) => q.is_initial_20);
    return core.slice(0, 20);
  }, [overview]);

  const activeQuote = mainChart?.quote ?? null;
  const priceAnchors = mainChart?.price_anchors;
  const timeAnchors = mainChart?.time_anchors;
  const forecasts = mainChart?.forecasts ?? [];
  const prevForecasts = mainChart?.previous_forecasts ?? [];

  const resolvedQuote = useMemo(() => {
    if (activeQuote && typeof activeQuote.price === "number" && activeQuote.price > 0) {
      const statusLabel = activeQuote.is_realtime
        ? "即時"
        : activeQuote.quality_state === "MARKET_CLOSED"
          ? "收盤"
          : "延遲";
      return {
        mode: "QUOTE" as const,
        price: activeQuote.price,
        changePct: typeof activeQuote.change_pct === "number" ? activeQuote.change_pct : null,
        changeVal: typeof activeQuote.change_val === "number" ? activeQuote.change_val : null,
        timeText: formatTaiwanTime(timeAnchors?.quote_time_tpe ?? activeQuote.market_time_iso),
        source: activeQuote.source_name || "公開報價",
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
        timeText: `${lastBar.trade_date ?? "—"} 13:30`,
        source: lastBar.source || "日K基準",
        statusLabel: "收盤基準",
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
      statusLabel: "無報價",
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
  const upCount = overview?.metrics.up_count ?? 0;
  const flatCount = overview?.metrics.flat_count ?? 0;
  const downCount = overview?.metrics.down_count ?? 0;
  const breadthTotal = Math.max(1, upCount + flatCount + downCount);

  const recomputedRetPct =
    activeFc && activeFc.base_price > 0
      ? Number(((activeFc.center_price / activeFc.base_price - 1) * 100).toFixed(2))
      : null;

  const snapshotUrl = activeFc?.public_id
    ? `/snapshot/${encodeURIComponent(activeFc.public_id)}`
    : "/snapshot/replay-0050-5d-oos";
  void snapshotUrl;

  const horizonPlain = HORIZON_PLAIN_ZH[selectedHorizon] ?? selectedHorizon;
  const lastSuccessTime = formatTaiwanTime(
    timeAnchors?.last_success_update_tpe ?? overview?.last_pipeline_success_iso
  );
  const nextScheduleTime =
    timeAnchors?.next_scheduled_run_tpe ?? overview?.clock.next_hourly_run_display ?? "—";

  const missingForecastReason = useMemo(() => {
    if (chartLoading) return null;
    if (chartError) return "連線逾時，尚未取得預測快照。";
    if (mainChart && mainChart.series.length > 0 && mainChart.series.length < 30) {
      return `歷史日 K 僅 ${mainChart.series.length} 日（未滿 30 日門檻），不輸出預測。`;
    }
    return `尚無 ${selectedSymbol} ${horizonPlain} 快照，可點擊立即重算。`;
  }, [chartLoading, chartError, mainChart, selectedSymbol, horizonPlain]);

  // P10-P90 visual gauge marker percentages
  const rangeMarkers = activeFc
    ? (() => {
        const lo = Math.min(activeFc.interval_low, activeFc.base_price, activeFc.center_price);
        const hi = Math.max(activeFc.interval_high, activeFc.base_price, activeFc.center_price);
        const span = Math.max(0.01, hi - lo);
        const basePos = Math.min(98, Math.max(2, ((activeFc.base_price - lo) / span) * 100));
        const centerPos = Math.min(98, Math.max(2, ((activeFc.center_price - lo) / span) * 100));
        return { basePos, centerPos };
      })()
    : null;

  // 8-Factor SVG Radar geometry for Right Sidebar
  const radarGeometry = useMemo(() => {
    const items = mainChart?.factors?.items ?? [];
    if (!items.length) return null;
    const cx = 105;
    const cy = 102;
    const maxR = 72;
    const vertices = items.map((f, idx) => {
      const angle = (Math.PI * 2 * idx) / items.length - Math.PI / 2;
      const score = typeof f.score === "number" && !Number.isNaN(f.score) ? f.score : 0;
      const r = 42 + (Math.max(-100, Math.min(100, score)) / 100) * 30;
      return {
        key: f.factor_key,
        name: f.factor_name_zh,
        shortName: shortFactorLabel(f.factor_name_zh),
        score: typeof f.score === "number" && !Number.isNaN(f.score) ? f.score : null,
        weightPct: f.weight_pct,
        vx: cx + Math.cos(angle) * r,
        vy: cy + Math.sin(angle) * r,
        ax: cx + Math.cos(angle) * maxR,
        ay: cy + Math.sin(angle) * maxR,
        lx: cx + Math.cos(angle) * (maxR + 17),
        ly: cy + Math.sin(angle) * (maxR + 14),
      };
    });
    const pathD =
      vertices
        .map((v, i) => `${i === 0 ? "M" : "L"} ${v.vx.toFixed(1)},${v.vy.toFixed(1)}`)
        .join(" ") + " Z";
    return { cx, cy, maxR, vertices, pathD };
  }, [mainChart?.factors?.items]);

  const activeRadarFactor = useMemo(() => {
    if (!radarGeometry || !hoveredRadarFactor) return null;
    return radarGeometry.vertices.find((v) => v.key === hoveredRadarFactor) ?? null;
  }, [radarGeometry, hoveredRadarFactor]);

  const isLiveSession = overview?.clock.twse_session_code === "REGULAR_TRADING";
  const soxPct = overview?.metrics.sox_change_pct;
  const adrPrem = overview?.metrics.tsm_adr_premium_pct;
  const vixVal = overview?.metrics.vix_level;
  const plainVerdict = buildPlainVerdict(
    selectedSymbol,
    horizonPlain,
    activeFc,
    recomputedRetPct,
    mainChart?.technical?.support_1
  );
  const liveScorecard = replays?.live_scorecard ?? null;
  const globalSit = overview?.global_situation ?? null;

  // Auto-synthesized Top 3 Daily Market Takeaways (Persona 1)
  const dailyTakeaways: string[] = [];
  if (globalSit) {
    dailyTakeaways.push(
      `${globalSit.regime_label_zh}（風險 ${globalSit.global_risk_index.toFixed(0)}/100，國際權重 +${globalSit.dynamic_global_weight_boost_pct.toFixed(1)}%）`
    );
  }
  if (adrPrem != null || soxPct != null) {
    dailyTakeaways.push(
      `跨國科技傳導：費半 ${formatCompactSignedPct(soxPct)} · 台積電 ADR 溢價 ${formatCompactSignedPct(adrPrem)}`
    );
  }
  if (trackedCount > 0) {
    dailyTakeaways.push(
      `台股核心廣度：${upCount} 漲 · ${flatCount} 平 · ${downCount} 跌（上漲比 ${(overview?.metrics.up_ratio_pct ?? 0).toFixed(0)}%）`
    );
  }

  // Beginner NT$100,000 Scenario Simulator & Volatility Risk Thermometer
  const simCapital = 100_000;
  const simBearPnl =
    activeFc && activeFc.base_price > 0
      ? Math.round(simCapital * (activeFc.interval_low / activeFc.base_price - 1))
      : null;
  const simCenterPnl =
    activeFc && activeFc.base_price > 0
      ? Math.round(simCapital * (activeFc.center_price / activeFc.base_price - 1))
      : null;
  const simBullPnl =
    activeFc && activeFc.base_price > 0
      ? Math.round(simCapital * (activeFc.interval_high / activeFc.base_price - 1))
      : null;
  const widthPctForTherm =
    activeFc && activeFc.base_price > 0
      ? ((activeFc.interval_high - activeFc.interval_low) / activeFc.base_price) * 100
      : 4.5;
  const riskThermLevel =
    widthPctForTherm >= 7.5 || (globalSit?.global_risk_index ?? 0) >= 65
      ? "HIGH"
      : widthPctForTherm <= 3.5 && (globalSit?.global_risk_index ?? 0) < 42
        ? "LOW"
        : "MID";

  return (
    <div className="space-y-3.5">
      {/* 1. Visual Macro Ticker & Animated Market Breadth Ribbon (Low Text, High Signal) */}
      <section className="terminal-card px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5 text-xs anim-card-enter">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-extrabold shrink-0">
            <span
              className={`w-2 h-2 rounded-full ${
                isLiveSession ? "bg-emerald-400 live-beacon" : "bg-[var(--accent-cyan)]"
              }`}
            />
            {overview?.clock.twse_session_label ?? "連線同步中"}
          </span>

          {/* Macro Chips */}
          <div className="flex flex-wrap items-center gap-2 num-mono">
            <span className="px-2 py-0.5 rounded-md bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] inline-flex items-center gap-1.5">
              <span className="font-sans text-[var(--text-muted)]">費半</span>
              <strong
                className={
                  soxPct == null
                    ? "text-[var(--text-muted)]"
                    : soxPct > 0
                      ? "mkt-up-text"
                      : soxPct < 0
                        ? "mkt-down-text"
                        : "text-[var(--text-primary)]"
                }
              >
                {formatCompactSignedPct(soxPct)}
              </strong>
            </span>

            <span className="px-2 py-0.5 rounded-md bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] inline-flex items-center gap-1.5">
              <span className="font-sans text-[var(--text-muted)]">TSM溢價</span>
              <strong
                className={
                  adrPrem == null
                    ? "text-[var(--text-muted)]"
                    : adrPrem > 0
                      ? "mkt-up-text"
                      : adrPrem < 0
                        ? "mkt-down-text"
                        : "text-[var(--text-primary)]"
                }
              >
                {formatCompactSignedPct(adrPrem)}
              </strong>
            </span>

            <span className="hidden sm:inline-flex px-2 py-0.5 rounded-md bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] items-center gap-1.5">
              <span className="font-sans text-[var(--text-muted)]">VIX</span>
              <strong className="text-[var(--text-primary)]">
                {vixVal != null ? vixVal.toFixed(1) : "—"}
              </strong>
            </span>

            {globalSit && (
              <Link
                href="/global"
                title={globalSit.headline_zh}
                className={`px-2 py-0.5 rounded-md border inline-flex items-center gap-1 font-bold transition ${
                  globalSit.global_risk_index >= 65
                    ? "bg-rose-500/15 border-rose-400/40 text-rose-300"
                    : globalSit.global_risk_index >= 48
                      ? "bg-amber-500/15 border-amber-400/40 text-amber-300"
                      : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--accent-cyan)]"
                }`}
              >
                <Globe2 className="w-3 h-3 shrink-0" />
                <span className="font-sans">{tUi(locale, "globalRiskBadge")}</span>
                <span>{globalSit.global_risk_index.toFixed(0)}</span>
              </Link>
            )}
          </div>

          {(isRevalidating || edgeSnapshotHydrated) && (
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-cyan)] num-mono">
              <Loader2 className="w-3 h-3 animate-spin" />
              {edgeSnapshotHydrated ? "Edge 快取 · 同步中" : "即時校準"}
            </span>
          )}
        </div>

        {/* Visual Animated Multi-Segment Breadth Bar */}
        <div className="flex items-center gap-2.5 shrink-0">
          {trackedCount > 0 ? (
            <div
              title={overview?.breadth_meta?.basis_zh}
              className="flex items-center gap-2.5 num-mono text-[11px]"
            >
              <div className="flex items-center gap-1.5">
                <span className="mkt-up-text font-bold">漲 {upCount}</span>
                <span className="text-[var(--text-muted)]">平 {flatCount}</span>
                <span className="mkt-down-text font-bold">跌 {downCount}</span>
              </div>
              <div className="w-24 sm:w-32 h-2 rounded-full bg-[var(--bg-surface-3)] overflow-hidden flex">
                <div
                  style={{
                    width: `${(upCount / breadthTotal) * 100}%`,
                    backgroundColor: "var(--mkt-up)",
                  }}
                  className="h-full transition-all duration-700 ease-out"
                />
                <div
                  style={{ width: `${(flatCount / breadthTotal) * 100}%` }}
                  className="h-full bg-slate-400/45 transition-all duration-700 ease-out"
                />
                <div
                  style={{
                    width: `${(downCount / breadthTotal) * 100}%`,
                    backgroundColor: "var(--mkt-down)",
                  }}
                  className="h-full transition-all duration-700 ease-out"
                />
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-[11px]">
              <span className="text-[var(--text-muted)] num-mono">
                {overviewError ?? `廣度 0/${coreUniverseCount}`}
              </span>
              <button
                type="button"
                disabled={manualRefreshing}
                onClick={handleForceRefreshAndPredict}
                className="px-2 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold cursor-pointer inline-flex items-center gap-1"
              >
                <RefreshCw className={`w-3 h-3 ${manualRefreshing ? "animate-spin" : ""}`} />
                {manualRefreshing ? "同步中" : "同步"}
              </button>
            </div>
          )}
        </div>
      </section>

      {slowCloudWake && (
        <div className="terminal-card px-3.5 py-2 border border-[var(--border-strong)]/60 bg-[var(--bg-surface-2)] flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-cyan)] shrink-0" />
          <span>雲端量化引擎喚醒同步中（約 20–40 秒自動完成）…</span>
        </div>
      )}

      {/* Persona 1: Top 3 Daily Market Focus Capsules */}
      {dailyTakeaways.length > 0 && (
        <section className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs anim-card-enter">
          {dailyTakeaways.slice(0, 3).map((item, idx) => (
            <div
              key={idx}
              className="terminal-card px-3 py-2 flex items-center gap-2 min-w-0"
            >
              <span className="num-mono px-1.5 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-extrabold text-[10px] shrink-0">
                重點 {idx + 1}
              </span>
              <span className="text-[var(--text-primary)] truncate">{item}</span>
            </div>
          ))}
        </section>
      )}

      {/* 2. Pro Mini-Quote Watchlist Strip */}
      <div className="relative flex items-center gap-1.5 max-w-full anim-card-enter anim-delay-1">
        <button
          type="button"
          onClick={() => scrollWatchStrip(-1)}
          aria-label="向左捲動自選列"
          className="hidden sm:inline-flex touch-target shrink-0 w-8 h-12 items-center justify-center rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] cursor-pointer transition"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <nav
          ref={watchStripRef}
          aria-label="自選報價快速切換列"
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && watchStripRef.current) {
              watchStripRef.current.scrollLeft += e.deltaY;
            }
          }}
          className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 scroll-smooth"
        >
          {(orderedWatchStrip.length
            ? orderedWatchStrip.slice(0, 16)
            : [
                {
                  symbol: "0050",
                  name_zh: "元大台灣50",
                  price: null,
                  change_pct: null,
                  pred_5d_pct: null,
                },
              ]
          ).map((q) => {
            const active = q.symbol === selectedSymbol;
            const chg = typeof q.change_pct === "number" ? q.change_pct : null;
            const px = typeof q.price === "number" && q.price > 0 ? q.price : null;
            const p5 = typeof q.pred_5d_pct === "number" ? q.pred_5d_pct : null;
            return (
              <button
                key={q.symbol}
                type="button"
                onClick={() => setSelectedSymbol(q.symbol)}
                className={`shrink-0 px-3 py-1.5 rounded-xl border text-left transition duration-200 cursor-pointer min-w-[126px] ${
                  active
                    ? "bg-[var(--accent-cyan-soft)] border-[var(--border-strong)] shadow-[0_0_18px_rgba(34,211,238,0.14)]"
                    : "bg-[var(--bg-surface-1)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]/60"
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className={`num-mono text-xs font-extrabold ${
                      active ? "text-[var(--accent-cyan)]" : "text-[var(--text-primary)]"
                    }`}
                  >
                    {q.symbol}
                  </span>
                  {p5 != null && (
                    <span
                      className={`num-mono text-[10px] px-1.5 py-0.2 rounded font-bold ${
                        p5 > 0
                          ? "bg-cyan-500/15 text-cyan-300"
                          : p5 < 0
                            ? "bg-purple-500/15 text-purple-300"
                            : "bg-[var(--bg-surface-2)] text-[var(--text-muted)]"
                      }`}
                    >
                      5D {p5 > 0 ? `+${p5.toFixed(1)}%` : `${p5.toFixed(1)}%`}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] truncate max-w-[110px]">
                  {q.name_zh}
                </div>
                <div className="flex items-baseline justify-between gap-2 pt-0.5 num-mono">
                  <span className="text-xs sm:text-sm font-black text-[var(--text-primary)]">
                    {px != null ? px.toFixed(2) : "—"}
                  </span>
                  <span
                    className={`text-[11px] font-bold ${
                      chg == null
                        ? "text-[var(--text-muted)]"
                        : chg > 0
                          ? "mkt-up-text"
                          : chg < 0
                            ? "mkt-down-text"
                            : "text-[var(--text-muted)]"
                    }`}
                  >
                    {formatCompactSignedPct(chg)}
                  </span>
                </div>
              </button>
            );
          })}

          <Link
            href="/radar"
            className="shrink-0 px-3 py-3 rounded-xl border border-dashed border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-bold text-[var(--accent-cyan)] inline-flex items-center gap-1"
          >
            ETF 雷達 →
          </Link>
        </nav>

        <button
          type="button"
          onClick={() => scrollWatchStrip(1)}
          aria-label="向右捲動自選列"
          className="hidden sm:inline-flex touch-target shrink-0 w-8 h-12 items-center justify-center rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] cursor-pointer transition"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* 3. Main Pro Stock Terminal Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left 8 Cols: Unified Big-Chart Hero Terminal */}
        <div className="xl:col-span-8 space-y-3.5 min-w-0">
          <section className="terminal-card p-4 sm:p-5 space-y-3.5 anim-card-enter anim-delay-1">
            {/* Compact Header: Quote on Left, Chart Mode & Horizon Controls on Right */}
            <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/stock/${encodeURIComponent(selectedSymbol)}`}
                    className="group inline-flex items-center gap-1.5 hover:opacity-90"
                  >
                    <span className="num-mono text-base sm:text-lg font-black text-[var(--accent-cyan)]">
                      {mainChart?.instrument.symbol ?? selectedSymbol}
                    </span>
                    <h1 className="text-base sm:text-lg font-extrabold tracking-tight truncate max-w-[11rem] sm:max-w-xs group-hover:text-[var(--accent-cyan)] transition">
                      {mainChart?.instrument.name_zh ??
                        (selectedSymbol === "0050" ? "元大台灣50" : selectedSymbol)}
                    </h1>
                    <ArrowUpRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent-cyan)]" />
                  </Link>
                  <StateBadge
                    code={chartLoading && !mainChart ? "LOADING" : resolvedQuote.badgeState}
                  />
                  {activeFc && mainChart?.action_signal && (
                    <ActionBadge
                      code={mainChart.action_signal.code}
                      label={mainChart.action_signal.label_zh}
                    />
                  )}
                </div>

                <div className="flex flex-wrap items-baseline gap-2.5 num-mono">
                  {resolvedQuote.price != null ? (
                    <>
                      <span className="hero-quote-price">{resolvedQuote.price.toFixed(2)}</span>
                      <span
                        className={`text-sm sm:text-base font-extrabold ${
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
                    <div className="flex items-center gap-2">
                      <span className="text-xl font-extrabold text-[var(--text-muted)]">
                        {chartLoading ? "同步報價中…" : "暫無報價"}
                      </span>
                      {!chartLoading && (
                        <button
                          type="button"
                          disabled={manualRefreshing}
                          onClick={handleForceRefreshAndPredict}
                          className="px-2.5 py-1 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${manualRefreshing ? "animate-spin" : ""}`}
                          />
                          重試
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)] num-mono">
                  <span className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                    <Clock className="w-3 h-3 text-[var(--accent-cyan)] shrink-0" />
                    {resolvedQuote.timeText}
                  </span>
                  <span className="px-1.5 py-0.2 rounded bg-[var(--bg-surface-2)] text-[var(--text-secondary)]">
                    {resolvedQuote.statusLabel}
                  </span>
                  <span className="truncate max-w-[13rem]">{resolvedQuote.source}</span>
                </div>
              </div>

              {/* Unified Chart Switcher + Horizon / Timeframe Toolbar (Wraps cleanly at 390px!) */}
              <div className="w-full sm:w-auto min-w-0 max-w-full flex flex-wrap items-center gap-1.5 text-xs">
                <div className="flex items-center gap-0.5 bg-[var(--bg-surface-2)] p-1 rounded-xl border border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => setChartView("cone")}
                    className={`px-2.5 sm:px-3 py-1.5 rounded-lg font-bold cursor-pointer transition whitespace-nowrap ${
                      chartView === "cone"
                        ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    AI 預估扇形
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartView("kline")}
                    className={`px-2.5 sm:px-3 py-1.5 rounded-lg font-bold cursor-pointer transition whitespace-nowrap ${
                      chartView === "kline"
                        ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    專業 K 線
                  </button>
                </div>

                {chartView === "cone" ? (
                  <div
                    role="group"
                    aria-label="選擇預測期間"
                    className="flex items-center gap-0.5 bg-[var(--bg-surface-2)] p-1 rounded-xl border border-[var(--border-subtle)] num-mono"
                  >
                    {QUICK_HORIZONS.map((h) => (
                      <button
                        key={h}
                        type="button"
                        onClick={() => setSelectedHorizon(h)}
                        className={`px-2.5 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                          selectedHorizon === h
                            ? "bg-[var(--accent-cyan)] text-slate-950"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {HORIZON_SHORT_ZH[h]}
                      </button>
                    ))}
                  </div>
                ) : (
                  <>
                    <div className="flex rounded-xl bg-[var(--bg-surface-2)] p-1 border border-[var(--border-subtle)]">
                      {(
                        [
                          ["split", "拆股"],
                          ["tr", "含息"],
                          ["raw", "原始"],
                        ] as const
                      ).map(([code, lbl]) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setPriceTrack(code)}
                          className={`px-2 py-1 rounded-lg cursor-pointer font-semibold whitespace-nowrap ${
                            priceTrack === code
                              ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                              : "text-[var(--text-muted)]"
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <div className="flex rounded-xl bg-[var(--bg-surface-2)] p-1 border border-[var(--border-subtle)] num-mono">
                      {TIMEFRAMES.map((tf) => (
                        <button
                          key={tf}
                          type="button"
                          onClick={() => setTimeframe(tf)}
                          className={`px-2 py-1 rounded-lg cursor-pointer font-bold whitespace-nowrap ${
                            timeframe === tf
                              ? "bg-[var(--accent-cyan)] text-slate-950"
                              : "text-[var(--text-muted)]"
                          }`}
                        >
                          {tf}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Plain-Language Verdict Strip for Beginners (1-Sentence Summary + Tour Trigger) */}
            {plainVerdict && (
              <div className="terminal-subcard px-3 py-2 flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-2 border border-[var(--border-strong)]/45 text-xs">
                <div className="flex items-start sm:items-center gap-2 min-w-0">
                  <span
                    className={`px-2 py-0.5 rounded-md border font-extrabold text-[11px] shrink-0 ${plainVerdict.toneClass}`}
                  >
                    {plainVerdict.toneLabel}
                  </span>
                  <p className="text-[var(--text-primary)] leading-snug">
                    {plainVerdict.sentence}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={toggleViewMode}
                    className={`px-2 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                      viewMode === "beginner"
                        ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-300"
                        : "bg-[var(--bg-surface-1)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {viewMode === "beginner" ? "✓ 新手試算模式" : "切換新手試算"}
                  </button>
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent("twmi-open-quick-tour"))}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[11px] font-bold text-[var(--accent-cyan)] cursor-pointer"
                  >
                    <CircleHelp className="w-3.5 h-3.5" />
                    <span>新手導覽</span>
                  </button>
                </div>
              </div>
            )}

            {/* Beginner Mode: NT$100,000 Scenario Simulator & Volatility Risk Thermometer */}
            {viewMode === "beginner" && activeFc && simBearPnl != null && simCenterPnl != null && simBullPnl != null && (
              <div className="terminal-subcard p-3 space-y-2 border border-emerald-500/35 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-emerald-300">
                    💰 {tUi(locale, "beginnerCalcTitle")}（以 {selectedSymbol} {selectedHorizon} 預估換算）
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded font-bold text-[11px] ${
                      riskThermLevel === "HIGH"
                        ? "bg-rose-500/15 text-rose-300"
                        : riskThermLevel === "LOW"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    🌡️ {tUi(locale, "riskThermometer")}：
                    {riskThermLevel === "HIGH"
                      ? tUi(locale, "riskHigh")
                      : riskThermLevel === "LOW"
                        ? tUi(locale, "riskLow")
                        : tUi(locale, "riskMid")}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 num-mono text-center">
                  <div className="bg-[var(--bg-surface-1)] p-2 rounded-lg">
                    <div className="font-sans text-[10px] text-[var(--text-muted)]">悲觀下緣 (P10)</div>
                    <div className="font-bold mkt-down-text">
                      {simBearPnl >= 0 ? "+" : ""}
                      {simBearPnl.toLocaleString()} 元
                    </div>
                  </div>
                  <div className="bg-[var(--bg-surface-1)] p-2 rounded-lg border border-[var(--border-strong)]/50">
                    <div className="font-sans text-[10px] text-[var(--accent-cyan)]">中心預估</div>
                    <div
                      className={`font-extrabold ${
                        simCenterPnl > 0
                          ? "mkt-up-text"
                          : simCenterPnl < 0
                            ? "mkt-down-text"
                            : "text-[var(--text-primary)]"
                      }`}
                    >
                      {simCenterPnl >= 0 ? "+" : ""}
                      {simCenterPnl.toLocaleString()} 元
                    </div>
                  </div>
                  <div className="bg-[var(--bg-surface-1)] p-2 rounded-lg">
                    <div className="font-sans text-[10px] text-[var(--text-muted)]">樂觀上緣 (P90)</div>
                    <div className="font-bold mkt-up-text">
                      {simBullPnl >= 0 ? "+" : ""}
                      {simBullPnl.toLocaleString()} 元
                    </div>
                  </div>
                </div>
              </div>
            )}

            {chartError && (
              <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  {chartError}
                </span>
                <button
                  type="button"
                  disabled={manualRefreshing}
                  onClick={handleForceRefreshAndPredict}
                  className="px-2.5 py-1 rounded-lg bg-rose-500/20 text-rose-100 font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${manualRefreshing ? "animate-spin" : ""}`} />
                  重試
                </button>
              </div>
            )}

            {/* BIG Interactive Chart Directly Front-and-Center */}
            <div className="pt-0.5">
              {chartError && !mainChart?.series?.length ? (
                <div className="h-[360px] rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex flex-col items-center justify-center gap-2.5 p-4 text-center text-xs text-[var(--text-secondary)]">
                  <AlertCircle className="w-5 h-5 text-rose-400" />
                  <span>圖表數列載入失敗</span>
                  <button
                    type="button"
                    disabled={manualRefreshing}
                    onClick={handleForceRefreshAndPredict}
                    className="px-3.5 py-1.5 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${manualRefreshing ? "animate-spin" : ""}`} />
                    重新載入
                  </button>
                </div>
              ) : !chartLoading && !mainChart?.series?.length && !forecasts.length ? (
                <div className="h-[360px] rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex flex-col items-center justify-center gap-2 p-4 text-center text-xs text-[var(--text-secondary)]">
                  <span className="font-bold text-[var(--text-primary)]">
                    暫無 {selectedSymbol} 歷史走勢資料
                  </span>
                  <button
                    type="button"
                    disabled={manualRefreshing}
                    onClick={handleForceRefreshAndPredict}
                    className="px-3.5 py-1.5 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${manualRefreshing ? "animate-spin" : ""}`} />
                    立即同步
                  </button>
                </div>
              ) : chartView === "cone" ? (
                <ForecastConeChart
                  symbol={selectedSymbol}
                  historyBars={mainChart?.series ?? []}
                  forecasts={forecasts}
                  support1={mainChart?.technical?.support_1}
                  resistance1={mainChart?.technical?.resistance_1}
                  height={390}
                  selectedHorizon={selectedHorizon}
                  onSelectHorizon={setSelectedHorizon}
                  loading={chartLoading}
                  onSwitchToKline={() => setChartView("kline")}
                />
              ) : (
                <CandlestickMaChart
                  bars={mainChart?.series ?? []}
                  visibleBarsCount={mainChart?.visible_bars}
                  height={400}
                  showVolume
                  showMAs
                  priceTrack={priceTrack}
                  support1={mainChart?.technical?.support_1}
                  resistance1={mainChart?.technical?.resistance_1}
                  targetPrice5d={activeFc?.center_price}
                  corporateActions={mainChart?.corporate_actions}
                />
              )}
            </div>

            {/* Visual Forecast Gauge Strip (Replaces Verbose Text Paragraphs) */}
            {activeFc ? (
              <div className="space-y-2.5 pt-1">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                  {/* Gauge 1: Base -> Target Return */}
                  <div className="terminal-subcard px-3.5 py-2.5 flex flex-col justify-between gap-1.5 border border-[var(--border-strong)]/40">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--text-muted)] font-semibold">
                        {selectedHorizon} 基準 → 中心目標
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold text-[10px]">
                        {activeFc.evidence_stance?.stance_zh ?? "區間觀察"}
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2 num-mono">
                      <span className="text-sm sm:text-base font-black text-[var(--text-primary)]">
                        {activeFc.base_price.toFixed(2)} → {activeFc.center_price.toFixed(2)}
                      </span>
                      <span
                        className={`text-xs sm:text-sm font-extrabold ${
                          recomputedRetPct == null
                            ? "text-[var(--text-muted)]"
                            : recomputedRetPct > 0
                              ? "mkt-up-text"
                              : recomputedRetPct < 0
                                ? "mkt-down-text"
                                : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {formatCompactSignedPct(recomputedRetPct)}
                      </span>
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] num-mono flex justify-between">
                      <span>到期 {activeFc.target_time_iso}</span>
                      <span>發布 {formatTaiwanTime(timeAnchors?.published_at_tpe ?? activeFc.as_of_iso).slice(5)}</span>
                    </div>
                  </div>

                  {/* Gauge 2: P10-P90 Visual Price Range Ruler */}
                  <div className="terminal-subcard px-3.5 py-2.5 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--text-muted)] font-semibold inline-flex items-center gap-1">
                        P10–P90 區間落點
                        <TermHint term="p10_p90" align="left" />
                      </span>
                      <span className="num-mono text-[10px] text-[var(--text-secondary)]">
                        寬度{" "}
                        {(
                          ((activeFc.interval_high - activeFc.interval_low) /
                            Math.max(0.01, activeFc.base_price)) *
                          100
                        ).toFixed(1)}
                        %
                      </span>
                    </div>
                    <div className="flex items-center justify-between num-mono text-xs sm:text-sm font-bold">
                      <span className="text-purple-300">{activeFc.interval_low.toFixed(2)}</span>
                      <span className="text-[10px] text-[var(--text-muted)]">80% 常態帶</span>
                      <span className="text-cyan-300">{activeFc.interval_high.toFixed(2)}</span>
                    </div>
                    <div className="relative h-2 rounded-full bg-gradient-to-r from-purple-500/35 via-cyan-400/35 to-cyan-400/55 overflow-visible my-0.5">
                      {rangeMarkers && (
                        <>
                          <span
                            title={`基準價 ${activeFc.base_price.toFixed(2)}`}
                            style={{ left: `${rangeMarkers.basePos}%` }}
                            className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-1 h-3.5 rounded-sm bg-slate-200 transition-all duration-500"
                          />
                          <span
                            title={`中心預估 ${activeFc.center_price.toFixed(2)}`}
                            style={{ left: `${rangeMarkers.centerPos}%` }}
                            className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-cyan-300 shadow-[0_0_8px_#22d3ee] transition-all duration-500"
                          />
                        </>
                      )}
                    </div>
                  </div>

                  {/* Gauge 3: Animated 3-State Probability Distribution Bar */}
                  <div className="terminal-subcard px-3.5 py-2.5 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between text-[11px] num-mono">
                      <span className="mkt-up-text font-bold">
                        漲 {activeFc.prob_up_pct.toFixed(0)}%
                      </span>
                      <span className="text-[var(--text-muted)]">
                        平 {activeFc.prob_flat_pct.toFixed(0)}%
                      </span>
                      <span className="mkt-down-text font-bold">
                        跌 {activeFc.prob_down_pct.toFixed(0)}%
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-[var(--bg-surface-3)] overflow-hidden flex">
                      <div
                        style={{
                          width: `${activeFc.prob_up_pct}%`,
                          backgroundColor: "var(--mkt-up)",
                        }}
                        className="h-full transition-all duration-700 ease-out"
                      />
                      <div
                        style={{ width: `${activeFc.prob_flat_pct}%` }}
                        className="h-full bg-slate-400/45 transition-all duration-700 ease-out"
                      />
                      <div
                        style={{
                          width: `${activeFc.prob_down_pct}%`,
                          backgroundColor: "var(--mkt-down)",
                        }}
                        className="h-full transition-all duration-700 ease-out"
                      />
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] flex justify-between items-center num-mono">
                      <span className="inline-flex items-center gap-1 font-sans">
                        三態校準機率
                        <TermHint term="prob_3state" align="left" />
                      </span>
                      <span>信心 {activeFc.confidence_pct?.toFixed(0) ?? "—"}%</span>
                    </div>
                  </div>
                </div>

                {/* 2 Single-Line Crisp Signal Chips (Zero Paragraphs!) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div className="terminal-subcard px-3 py-2 flex items-center gap-2 min-w-0">
                    <span className="px-1.5 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold text-[10px] shrink-0">
                      動能
                    </span>
                    <span className="text-[var(--text-primary)] truncate">
                      {activeFc.primary_drivers[0] ?? "動能、估值與籌碼呈中性均衡"}
                    </span>
                  </div>
                  <div className="terminal-subcard px-3 py-2 flex items-center gap-2 min-w-0">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="text-[var(--text-secondary)] truncate">
                      {activeFc.invalidation_triggers[0] ??
                        activeFc.key_risks[0] ??
                        "留意支撐跌破或波動放大"}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="terminal-subcard px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[var(--text-secondary)]">
                  {chartLoading || manualRefreshing
                    ? `正在重算 ${selectedSymbol} ${horizonPlain} 預測…`
                    : missingForecastReason}
                </span>
                <button
                  type="button"
                  disabled={chartLoading || manualRefreshing}
                  onClick={handleForceRefreshAndPredict}
                  className="px-3 py-1.5 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${chartLoading || manualRefreshing ? "animate-spin" : ""}`}
                  />
                  立即產出預測
                </button>
              </div>
            )}

            {/* Compact Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]/70">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEvidenceOpen((v) => !v)}
                  className="px-3.5 py-1.5 rounded-xl bg-[var(--accent-cyan)] text-slate-950 font-extrabold text-xs inline-flex items-center gap-1 cursor-pointer hover:opacity-95 transition"
                >
                  <span>{evidenceOpen ? "收合八因子" : "八因子明細"}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${evidenceOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <Link
                  href={`/verification?symbol=${encodeURIComponent(selectedSymbol)}&horizon=${encodeURIComponent(activeFc?.horizon ?? selectedHorizon)}`}
                  className="px-3.5 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-bold inline-flex items-center gap-1 text-[var(--text-primary)] transition"
                >
                  <span>歷史勝率</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                </Link>

                <button
                  type="button"
                  onClick={() =>
                    openAiWithPrompt(`${selectedSymbol} 未來 5 個交易日的預估區間與主要風險為何？`)
                  }
                  className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-bold inline-flex items-center gap-1 text-[var(--accent-cyan)] cursor-pointer transition"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>AI 解讀</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                <ShareForecastButton
                  symbol={selectedSymbol}
                  horizon={activeFc?.horizon ?? selectedHorizon}
                  publicId={activeFc?.public_id}
                  summaryText={plainVerdict?.sentence}
                />

                <button
                  type="button"
                  onClick={() => setDiffOpen((v) => !v)}
                  className="px-2 py-1 rounded-lg hover:text-[var(--accent-cyan)] inline-flex items-center gap-1 cursor-pointer font-medium"
                >
                  <GitCompare className="w-3.5 h-3.5" />
                  <span>{diffOpen ? "收合差異" : "版本差異"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAlertsDrawerOpen(true)}
                  className="px-2 py-1 rounded-lg hover:text-[var(--accent-cyan)] inline-flex items-center gap-1 cursor-pointer font-medium"
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span>提醒</span>
                </button>
              </div>
            </div>

            {/* Expandable Diff Drawer */}
            {diffOpen && (
              <div className="terminal-subcard p-3 space-y-2.5 border border-[var(--border-subtle)] text-xs">
                {activeFc && activeDiff && activeDiff.hasPrev && prevFc ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[var(--accent-cyan)]">
                        {selectedSymbol} · {selectedHorizon} 版本比對：{activeDiff.headline}
                      </span>
                      <span className="num-mono text-[11px] text-[var(--text-muted)]">
                        {activeDiff.sameTarget ? "固定到期日" : "滾動到期日"}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 num-mono">
                      <div className="bg-[var(--bg-surface-1)] p-2.5 rounded-lg border border-[var(--border-subtle)] space-y-0.5">
                        <div className="text-[var(--text-muted)] font-sans font-semibold">
                          前版（{formatTaiwanTime(prevFc.as_of_iso)}）
                        </div>
                        <div>基準 {prevFc.base_price.toFixed(2)} → 目標 {prevFc.center_price.toFixed(2)}</div>
                        <div>區間 [{prevFc.interval_low.toFixed(2)} ~ {prevFc.interval_high.toFixed(2)}]</div>
                      </div>
                      <div className="bg-[var(--bg-surface-1)] p-2.5 rounded-lg border border-[var(--border-strong)]/60 space-y-0.5">
                        <div className="text-[var(--accent-cyan)] font-sans font-bold">
                          新版（{formatTaiwanTime(activeFc.as_of_iso)}）
                        </div>
                        <div>基準 {activeFc.base_price.toFixed(2)} → 目標 {activeFc.center_price.toFixed(2)}</div>
                        <div>區間 [{activeFc.interval_low.toFixed(2)} ~ {activeFc.interval_high.toFixed(2)}]</div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="text-[var(--text-secondary)]">
                    目前僅有一筆基準快照，待下次排程更新後即可比對前後差異。
                  </div>
                )}
              </div>
            )}

            {/* Expandable 8-Factor Bars Drawer */}
            {evidenceOpen && (
              <div className="terminal-subcard p-3 space-y-2.5 border border-[var(--border-subtle)]">
                {mainChart?.factors ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold">
                        八因子加權拆解（綜合{" "}
                        {mainChart.factors.composite_score != null
                          ? `${mainChart.factors.composite_score > 0 ? "+" : ""}${mainChart.factors.composite_score}`
                          : "—"}{" "}
                        · {activeFc?.model_version ?? "—"}）
                      </span>
                      <span className="text-[var(--text-muted)] num-mono text-[11px]">
                        P10–P90 涵蓋約 80% 常態波動
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {mainChart.factors.items.map((f) => {
                        const hasScore = typeof f.score === "number" && !Number.isNaN(f.score);
                        const pct = hasScore ? Math.min(50, Math.abs(f.score) / 2) : 0;
                        return (
                          <div
                            key={f.factor_key}
                            className="bg-[var(--bg-surface-1)] p-2.5 rounded-lg space-y-1 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold">{f.factor_name_zh}</span>
                              <span className="num-mono font-bold">
                                {hasScore ? `${f.score > 0 ? "+" : ""}${f.score.toFixed(0)}` : "—"}{" "}
                                <span className="text-[10px] text-[var(--text-muted)]">
                                  ({f.weight_pct}%)
                                </span>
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
                            <div className="text-[11px] text-[var(--text-secondary)] truncate">
                              {f.rationale}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="text-xs text-[var(--text-muted)]">暫無八因子明細資料。</div>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Right 4 Cols: Visual Heatmap Matrix + Live Morphing 8-Factor Radar + Quick Tools */}
        <div className="xl:col-span-4 space-y-3.5 min-w-0">
          {/* Visual Card 1: Interactive 20-Stock Market Heatmap */}
          <section className="terminal-card p-3.5 sm:p-4 space-y-2.5 anim-card-enter anim-delay-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs sm:text-sm font-extrabold flex items-center gap-1.5">
                <Grid className="w-4 h-4 text-[var(--accent-cyan)]" />
                <span>核心市場熱力圖</span>
              </h2>
              <div className="flex items-center gap-0.5 bg-[var(--bg-surface-2)] p-0.5 rounded-lg border border-[var(--border-subtle)] text-[11px]">
                <button
                  type="button"
                  onClick={() => setHeatmapMetric("today")}
                  className={`px-2 py-0.5 rounded-md font-bold cursor-pointer transition ${
                    heatmapMetric === "today"
                      ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  今日漲跌
                </button>
                <button
                  type="button"
                  onClick={() => setHeatmapMetric("5d")}
                  className={`px-2 py-0.5 rounded-md font-bold cursor-pointer transition ${
                    heatmapMetric === "5d"
                      ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  5D 預估
                </button>
              </div>
            </div>

            {heatmapTiles.length > 0 ? (
              <div className="grid grid-cols-4 gap-1.5">
                {heatmapTiles.map((tile) => {
                  const rawVal =
                    heatmapMetric === "today" ? tile.change_pct : tile.pred_5d_pct;
                  const val = typeof rawVal === "number" && !Number.isNaN(rawVal) ? rawVal : null;
                  const isSel = tile.symbol === selectedSymbol;
                  const intensity =
                    val == null ? 0 : Math.min(44, Math.round(12 + Math.abs(val) * 10));
                  const bgStyle =
                    val == null || Math.abs(val) < 0.03
                      ? undefined
                      : val > 0
                        ? {
                            backgroundColor: `color-mix(in srgb, var(--mkt-up) ${intensity}%, var(--bg-surface-2))`,
                          }
                        : {
                            backgroundColor: `color-mix(in srgb, var(--mkt-down) ${intensity}%, var(--bg-surface-2))`,
                          };

                  return (
                    <button
                      key={tile.symbol}
                      type="button"
                      onClick={() => setSelectedSymbol(tile.symbol)}
                      style={bgStyle}
                      title={`${tile.symbol} ${tile.name_zh}`}
                      className={`p-1.5 rounded-lg border text-left transition-all duration-300 cursor-pointer min-w-0 ${
                        isSel
                          ? "border-[var(--accent-cyan)] ring-1 ring-[var(--accent-cyan)] scale-[1.02]"
                          : "border-[var(--border-subtle)]/70 hover:border-[var(--border-strong)] bg-[var(--bg-surface-2)]"
                      }`}
                    >
                      <div className="num-mono text-[10.5px] sm:text-[11px] font-black text-[var(--text-primary)] leading-tight truncate">
                        {tile.symbol}
                      </div>
                      <div className="text-[10px] text-[var(--text-secondary)] truncate leading-tight">
                        {tile.name_zh}
                      </div>
                      <div
                        className={`num-mono text-[11px] font-extrabold pt-0.5 leading-tight ${
                          val == null
                            ? "text-[var(--text-muted)]"
                            : val > 0
                              ? "mkt-up-text"
                              : val < 0
                                ? "mkt-down-text"
                                : "text-[var(--text-secondary)]"
                        }`}
                      >
                        {val == null ? "—" : `${val > 0 ? "+" : ""}${val.toFixed(1)}%`}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-1.5">
                {Array.from({ length: 12 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-12 rounded-lg bg-[var(--bg-surface-2)] animate-pulse border border-[var(--border-subtle)]/40"
                  />
                ))}
              </div>
            )}
          </section>

          {/* Visual Card 2: Live Morphing 8-Factor SVG Radar + Radial Donuts */}
          <section className="terminal-card p-3.5 sm:p-4 space-y-3 anim-card-enter anim-delay-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs sm:text-sm font-extrabold flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-[var(--accent-cyan)]" />
                <span>{selectedSymbol} 八因子雷達</span>
                <TermHint term="eight_factors" align="left" />
              </h2>
              <div className="flex items-center gap-2 text-xs">
                {mainChart?.factors?.composite_score != null && (
                  <span className="num-mono px-2 py-0.5 rounded-md bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-extrabold text-[11px]">
                    綜合 {mainChart.factors.composite_score > 0 ? "+" : ""}
                    {mainChart.factors.composite_score}
                  </span>
                )}
                <Link
                  href="/factors"
                  className="text-[11px] text-[var(--accent-cyan)] font-bold hover:underline"
                >
                  明細 →
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-1 min-[440px]:grid-cols-12 gap-2.5 items-center">
              {/* Morphing 8-Factor SVG Polygon */}
              <div className="min-[440px]:col-span-7 flex flex-col items-center">
                {radarGeometry ? (
                  <svg viewBox="0 0 210 204" className="w-full max-w-[198px] h-auto overflow-visible">
                    <defs>
                      <radialGradient id="homeRadarFill" cx="50%" cy="50%" r="50%">
                        <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.38" />
                        <stop offset="100%" stopColor="#a855f7" stopOpacity="0.14" />
                      </radialGradient>
                    </defs>
                    {[18, 42, 72].map((r, idx) => (
                      <circle
                        key={r}
                        cx={radarGeometry.cx}
                        cy={radarGeometry.cy}
                        r={r}
                        fill="none"
                        stroke={idx === 1 ? "rgba(34,211,238,0.34)" : "var(--border-subtle)"}
                        strokeDasharray={idx === 1 ? "3 2" : "2 2"}
                      />
                    ))}
                    {radarGeometry.vertices.map((v) => (
                      <g key={v.key}>
                        <line
                          x1={radarGeometry.cx}
                          y1={radarGeometry.cy}
                          x2={v.ax}
                          y2={v.ay}
                          stroke="var(--border-subtle)"
                          strokeWidth="0.8"
                        />
                        <text
                          x={v.lx}
                          y={v.ly}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fill={
                            hoveredRadarFactor === v.key
                              ? "var(--accent-cyan)"
                              : "var(--text-secondary)"
                          }
                          fontSize="9.5"
                          fontWeight="700"
                        >
                          {v.shortName}
                        </text>
                      </g>
                    ))}
                    <path
                      d={radarGeometry.pathD}
                      fill="url(#homeRadarFill)"
                      stroke="#22d3ee"
                      strokeWidth="2"
                      strokeLinejoin="round"
                      className="svg-smooth-morph"
                    />
                    {radarGeometry.vertices.map((v) => {
                      const hot = hoveredRadarFactor === v.key;
                      return (
                        <g
                          key={`dot-${v.key}`}
                          onMouseEnter={() => setHoveredRadarFactor(v.key)}
                          onMouseLeave={() => setHoveredRadarFactor(null)}
                          style={{ transform: `translate(${v.vx}px, ${v.vy}px)` }}
                          className="svg-smooth-morph cursor-pointer"
                        >
                          <circle cx={0} cy={0} r={10} fill="transparent" />
                          <circle
                            cx={0}
                            cy={0}
                            r={hot ? 4.5 : 3}
                            fill={hot ? "#22d3ee" : "var(--bg-surface-1)"}
                            stroke="#22d3ee"
                            strokeWidth="1.8"
                          />
                        </g>
                      );
                    })}
                  </svg>
                ) : (
                  <div className="h-[168px] w-full rounded-xl bg-[var(--bg-surface-2)] flex items-center justify-center text-xs text-[var(--text-muted)]">
                    載入因子雷達…
                  </div>
                )}
                {activeRadarFactor && (
                  <div className="text-[11px] num-mono text-[var(--accent-cyan)] font-bold -mt-1">
                    {activeRadarFactor.name}：
                    {activeRadarFactor.score != null
                      ? `${activeRadarFactor.score > 0 ? "+" : ""}${activeRadarFactor.score.toFixed(0)}`
                      : "—"}{" "}
                    ({activeRadarFactor.weightPct}%)
                  </div>
                )}
              </div>

              {/* Dual Animated Donut Gauges (Stacks horizontally on <440px phones so zero squeeze!) */}
              <div className="min-[440px]:col-span-5 flex flex-row min-[440px]:flex-col items-center justify-around min-[440px]:justify-center gap-2 pt-1 min-[440px]:pt-0">
                <RadialDonutGauge
                  valuePct={trackedCount > 0 ? overview?.metrics.up_ratio_pct ?? null : null}
                  label="市場上漲比"
                  gradId="homeBreadthGrad"
                />
                <RadialDonutGauge
                  valuePct={activeFc?.prob_up_pct ?? null}
                  label={`${selectedSymbol} 看漲率`}
                  gradId="homeProbUpGrad"
                />
              </div>
            </div>

            {/* Compact 2x2 Time Telemetry Footer */}
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-2 border-t border-[var(--border-subtle)] text-[11px] num-mono">
              <div className="flex justify-between gap-1">
                <span className="font-sans text-[var(--text-muted)]">行情</span>
                <span className="text-[var(--text-secondary)] truncate">
                  {resolvedQuote.timeText.slice(5) || "—"}
                </span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="font-sans text-[var(--text-muted)]">發布</span>
                <span className="text-[var(--text-secondary)] truncate">
                  {activeFc
                    ? formatTaiwanTime(timeAnchors?.published_at_tpe ?? activeFc.as_of_iso).slice(5)
                    : "—"}
                </span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="font-sans text-[var(--text-muted)]">同步</span>
                <span className="text-[var(--text-secondary)] truncate">
                  {lastSuccessTime === "—" ? "—" : lastSuccessTime.slice(5)}
                </span>
              </div>
              <div className="flex justify-between gap-1">
                <span className="font-sans text-[var(--text-muted)]">排程</span>
                <span className="text-[var(--text-secondary)] truncate">{nextScheduleTime}</span>
              </div>
            </div>
          </section>

          {/* Visual Card 3: Public Live Performance Scorecard & Pro Tool Shortcuts */}
          <section className="terminal-card p-3.5 sm:p-4 space-y-2.5 anim-card-enter anim-delay-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs sm:text-sm font-extrabold flex items-center gap-1.5">
                <CheckCheck className="w-4 h-4 text-emerald-400" />
                <span>上線後公開對帳成績</span>
                <TermHint term="oos_vs_live" align="left" />
              </h2>
              <Link
                href="/verification?tab=live"
                className="text-[11px] text-[var(--accent-cyan)] font-bold hover:underline shrink-0"
              >
                績效首頁 →
              </Link>
            </div>

            {liveScorecard && (
              <div className="grid grid-cols-3 gap-1.5 text-center num-mono">
                <div className="terminal-subcard px-2 py-2 border border-emerald-500/25">
                  <div className="font-sans text-[10px] text-[var(--text-muted)]">方向命中率</div>
                  <div className="text-sm font-black text-emerald-300 pt-0.5">
                    {liveScorecard.direction_hit_rate_pct != null
                      ? `${liveScorecard.direction_hit_rate_pct.toFixed(1)}%`
                      : "待到期"}
                  </div>
                </div>
                <div className="terminal-subcard px-2 py-2">
                  <div className="font-sans text-[10px] text-[var(--text-muted)] inline-flex items-center gap-0.5">
                    區間涵蓋
                    <TermHint term="coverage" align="center" />
                  </div>
                  <div className="text-sm font-black text-[var(--accent-cyan)] pt-0.5">
                    {liveScorecard.interval_coverage_pct != null
                      ? `${liveScorecard.interval_coverage_pct.toFixed(1)}%`
                      : "待到期"}
                  </div>
                </div>
                <div className="terminal-subcard px-2 py-2">
                  <div className="font-sans text-[10px] text-[var(--text-muted)]">已對帳/追蹤</div>
                  <div className="text-xs sm:text-sm font-black text-[var(--text-primary)] pt-0.5">
                    {liveScorecard.reconciled_count}
                    <span className="text-[10px] text-[var(--text-muted)] font-normal">
                      /{liveScorecard.pending_maturity_count}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {replaysError && !replays ? (
              <div className="terminal-subcard px-3 py-2 text-xs text-[var(--text-secondary)] flex items-center justify-between">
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
              <div className="space-y-1.5 text-xs">
                {replays?.live_reconciled_0050 && (
                  <Link
                    href={`/snapshot/${encodeURIComponent(replays.live_reconciled_0050.public_id)}`}
                    className="block terminal-subcard px-3 py-2 hover:border-[var(--border-strong)] transition"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-bold text-[10px] shrink-0">
                        上線後已對帳
                      </span>
                      <span className="num-mono text-[11px] text-[var(--text-primary)] font-semibold truncate">
                        0050：{replays.live_reconciled_0050.base_price.toFixed(1)} → 預估{" "}
                        {replays.live_reconciled_0050.center_price.toFixed(1)} · 實際{" "}
                        {replays.live_reconciled_0050.actual_price?.toFixed(1) ?? "—"}
                      </span>
                    </div>
                  </Link>
                )}

                <Link
                  href="/snapshot/replay-0050-5d-oos"
                  className="block terminal-subcard px-3 py-2 hover:border-[var(--border-strong)] transition"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-bold text-[10px]">
                      歷史重建範例（獨立於上線績效）
                    </span>
                    <span className="num-mono text-[11px] text-[var(--accent-cyan)] font-bold shrink-0">
                      0050 回放 →
                    </span>
                  </div>
                </Link>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5 pt-1 text-xs font-bold">
              <Link
                href="/dividend"
                className="terminal-subcard px-2.5 py-2 flex items-center justify-between hover:border-[var(--border-strong)] border border-emerald-500/35"
              >
                <span>存股定期定額</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              </Link>
              <Link
                href="/radar?tab=xray"
                className="terminal-subcard px-2.5 py-2 flex items-center justify-between hover:border-[var(--border-strong)] border border-[var(--border-strong)]/40"
              >
                <span>持股穿透 X 光</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-purple-400 shrink-0" />
              </Link>
              <Link
                href="/global"
                className="terminal-subcard px-2.5 py-2 flex items-center justify-between hover:border-[var(--border-strong)]"
              >
                <span>國際情勢雷達</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent-cyan)] shrink-0" />
              </Link>
              <Link
                href="/status"
                className="terminal-subcard px-2.5 py-2 flex items-center justify-between hover:border-[var(--border-strong)]"
              >
                <span>資料源健康度</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--accent-cyan)] shrink-0" />
              </Link>
            </div>
          </section>
        </div>
      </div>

      {/* Collapsible Neural Topology Graph */}
      <section className="terminal-card px-4 py-3 space-y-2.5">
        <button
          type="button"
          onClick={() => setAdvancedNetworkOpen((v) => !v)}
          className="w-full flex items-center justify-between text-left cursor-pointer"
        >
          <span className="text-xs sm:text-sm font-extrabold">
            {selectedSymbol} 跨市場傳導與神經拓撲圖譜
          </span>
          <span className="text-xs font-bold text-[var(--accent-cyan)] inline-flex items-center gap-1 shrink-0">
            {advancedNetworkOpen ? "收合圖譜" : "展開圖譜"}
            <ChevronDown
              className={`w-4 h-4 transition-transform ${advancedNetworkOpen ? "rotate-180" : ""}`}
            />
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
      <ResearchBoundarySeal />
    </div>
  );
}
