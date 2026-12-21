"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Star,
} from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type InstrumentItem,
  type MarketChartResponse,
  type OnboardSymbolResponse,
  type PriceMoveAttributionResponse,
  type StockTimelineProfileResponse,
} from "@/lib/api";
import { CandlestickMaChart } from "@/components/charts/CandlestickMaChart";
import { ForecastConeChart } from "@/components/charts/ForecastConeChart";
import { DualFlowBarChart } from "@/components/charts/DualFlowBarChart";
import { DualSmoothCurveChart } from "@/components/charts/DualSmoothCurveChart";
import { StateBadge } from "@/components/ui/StatePrimitives";
import { ActionBadge, ActionStanceCard } from "@/components/ui/ActionStanceCard";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import {
  ChartLegend,
  FactorWaterfallBars,
  FreshnessBadge,
  HorizonPicker,
  SkeletonBlock,
} from "@/components/ui/V3Primitives";

const REGIME_ZH: Record<string, string> = {
  BULL_TREND: "多頭上漲格局",
  BEAR_TREND: "空頭回檔格局",
  HIGH_VOL_CHOP: "大幅震盪整理",
  LOW_VOL_CONSOLIDATION: "平穩盤整格局",
  CONSOLIDATION: "區間盤整",
};

const TIMEFRAMES = ["60m", "3M", "6M", "1Y", "2Y"] as const;

export default function StockAnalysisPage() {
  const params = useParams<{ symbol: string }>();
  const router = useRouter();
  const rawSymbol = decodeURIComponent(params.symbol ?? "0050");
  const {
    watchlist,
    toggleWatchlist,
    openAiWithPrompt,
    focusMode,
    toggleFocusMode,
    setLastStudiedSymbol,
  } = useTerminalPreferences();

  const [instrumentsList, setInstrumentsList] = useState<InstrumentItem[]>([]);
  const [recentSymbols, setRecentSymbols] = useState<string[]>([]);
  const [switchQuery, setSwitchQuery] = useState<string>("");

  const [timeframe, setTimeframe] = useState<string>("6M");
  const [priceTrack, setPriceTrack] = useState<"split" | "tr" | "raw">("split");
  const [selectedHorizon, setSelectedHorizon] = useState<string>("5D");
  const [data, setData] = useState<MarketChartResponse | null>(null);
  const [attribution, setAttribution] = useState<PriceMoveAttributionResponse | null>(null);
  const [timelineProfile, setTimelineProfile] = useState<StockTimelineProfileResponse | null>(null);
  const [timelineFilter, setTimelineFilter] = useState<
    "ALL" | "HISTORICAL_FACT" | "PUBLISHED_FORECAST" | "MATURED_OUTCOME"
  >("ALL");
  const [loading, setLoading] = useState<boolean>(true);
  const [notFound, setNotFound] = useState(false);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [onboarding, setOnboarding] = useState(false);
  const [onboardError, setOnboardError] = useState<string | null>(null);

  // VNext P1 Mobile Progressive Disclosure Layers (RSI/MA240, Chip Flows, Forecast & Factors)
  const [openTechLayer, setOpenTechLayer] = useState<boolean>(false);
  const [openChipLayer, setOpenChipLayer] = useState<boolean>(false);
  const [openForecastLayer, setOpenForecastLayer] = useState<boolean>(true);

  const reqIdRef = useRef(0);

  const loadStockChart = useCallback(
    (sym: string, tf: string, signal?: AbortSignal, forceRefresh = false) => {
      const seq = ++reqIdRef.current;
      const cacheKey = `chart:${sym.toUpperCase()}:${tf}`;
      const rawCached = forceRefresh ? null : readSwrCache<MarketChartResponse>(cacheKey);
      const cached =
        rawCached &&
        (rawCached.series?.length ?? 0) > 0 &&
        ((rawCached.forecasts?.length ?? 0) > 0 || (rawCached.total_history_bars ?? 0) < 30)
          ? rawCached
          : null;
      setNotFound(false);
      setNetworkError(null);
      if (cached) {
        setData(cached);
        setLoading(false);
      } else if (!forceRefresh) {
        setData(null);
        setLoading(true);
      }
      const qs = forceRefresh ? `timeframe=${tf}&refresh=1&_t=${Date.now()}` : `timeframe=${tf}`;
      fetchApi<MarketChartResponse>(
        `/market/chart/${encodeURIComponent(sym)}?${qs}`,
        { signal, ...(forceRefresh ? { cache: "no-store" as const } : {}) }
      )
        .then((res) => {
          if (seq === reqIdRef.current) {
            setData(res);
            setNotFound(false);
            setNetworkError(null);
            if (
              (res.series?.length ?? 0) > 0 &&
              ((res.forecasts?.length ?? 0) > 0 || (res.total_history_bars ?? 0) < 30)
            ) {
              writeSwrCache(cacheKey, res);
            }
            setLoading(false);
          }
        })
        .catch((err) => {
          if ((err as Error).name === "AbortError") return;
          if (seq === reqIdRef.current) {
            const msg = (err as Error).message || "";
            if (msg.includes("HTTP 404")) {
              setNotFound(true);
            } else {
              const isTimeout = (err as Error).name === "TimeoutError";
              setNetworkError(
                isTimeout
                  ? `讀取 ${sym.toUpperCase()} 資料逾時，後端可能剛從休眠喚醒，請點擊重試。`
                  : `暫時無法連線取得 ${sym.toUpperCase()} 最新資料（${msg || "網路異常"}）。`
              );
            }
            setLoading(false);
          }
        });
    },
    []
  );

  useEffect(() => {
    let active = true;
    const cacheKey = `stock_tl:${rawSymbol.toUpperCase()}`;
    const cached = readSwrCache<StockTimelineProfileResponse>(cacheKey);
    if (cached) setTimelineProfile(cached);
    fetchApi<StockTimelineProfileResponse>(
      `/stock/${encodeURIComponent(rawSymbol)}/timeline-and-profile`
    )
      .then((res) => {
        if (!active) return;
        setTimelineProfile(res);
        writeSwrCache(cacheKey, res);
      })
      .catch(() => {
        // Non-blocking
      });
    return () => {
      active = false;
    };
  }, [rawSymbol]);

  useEffect(() => {
    setLastStudiedSymbol(rawSymbol);
    const clean = rawSymbol.trim().toUpperCase();
    try {
      const prev = JSON.parse(localStorage.getItem("twmi_recent_symbols_v1") || "[]");
      const next = [clean, ...(Array.isArray(prev) ? prev : []).filter((s) => s !== clean)].slice(0, 6);
      setRecentSymbols(next);
      localStorage.setItem("twmi_recent_symbols_v1", JSON.stringify(next));
    } catch {
      // Ignore
    }
  }, [rawSymbol, setLastStudiedSymbol]);

  useEffect(() => {
    const cached = readSwrCache<InstrumentItem[]>("instruments");
    if (cached && cached.length > 0) setInstrumentsList(cached);
    fetchApi<{ items: InstrumentItem[] }>("/instruments")
      .then((res) => {
        if (res.items?.length) setInstrumentsList(res.items);
      })
      .catch(() => {
        // Fallback to cached
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadStockChart(rawSymbol, timeframe, controller.signal);
    const handler = () => loadStockChart(rawSymbol, timeframe, undefined, true);
    window.addEventListener("twmi-quotes-refreshed", handler);
    const pollId = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        loadStockChart(rawSymbol, timeframe, undefined, true);
      }
    }, 60_000);
    return () => {
      controller.abort();
      clearInterval(pollId);
      window.removeEventListener("twmi-quotes-refreshed", handler);
    };
  }, [rawSymbol, timeframe, loadStockChart]);

  // Load AI Price Move Attribution ("AI 今日漲跌原因分析")
  useEffect(() => {
    let active = true;
    const cacheKey = `stock_attr:${rawSymbol.toUpperCase()}`;
    const cached = readSwrCache<PriceMoveAttributionResponse>(cacheKey);
    if (cached) setAttribution(cached);
    fetchApi<PriceMoveAttributionResponse>(
      `/stock/${encodeURIComponent(rawSymbol)}/attribution`
    )
      .then((res) => {
        if (!active) return;
        setAttribution(res);
        writeSwrCache(cacheKey, res);
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, [rawSymbol]);

  const cleanUpperSym = rawSymbol.trim().toUpperCase();
  const canQuickOnboard = /^[0-9]{4,6}[A-Z]?$/.test(cleanUpperSym);

  const handleOnboardSymbol = async () => {
    setOnboarding(true);
    setOnboardError(null);
    try {
      await fetchApi<OnboardSymbolResponse>("/instruments/onboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: cleanUpperSym }),
      });
      window.dispatchEvent(new CustomEvent("twmi-quotes-refreshed"));
      loadStockChart(cleanUpperSym, timeframe);
    } catch {
      setOnboardError(`無法從公開資料源找到代號「${cleanUpperSym}」，請確認是否為有效的台灣上市櫃股票或 ETF 代號。`);
    } finally {
      setOnboarding(false);
    }
  };

  if (notFound) {
    return (
      <div className="terminal-card p-6 space-y-4">
        <div className="space-y-1">
          <div className="text-base font-extrabold text-[var(--text-primary)]">
            尚未收錄標的：<span className="num-mono text-[var(--accent-cyan)]">{cleanUpperSym}</span>
          </div>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
            {canQuickOnboard
              ? `此代號尚未在您的追蹤清單中。您可以一鍵從公開行情源自動抓取「${cleanUpperSym}」近兩年歷史日 K 並啟動八因子與預測分析。`
              : "請確認輸入的台股或 ETF 代號格式是否正確（例如 0050、2330、2379）。"}
          </p>
        </div>

        {onboardError && (
          <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
            {onboardError}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          {canQuickOnboard && (
            <button
              type="button"
              disabled={onboarding}
              onClick={handleOnboardSymbol}
              className="touch-target inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold bg-[var(--accent-cyan)] text-slate-950 cursor-pointer disabled:opacity-60"
            >
              {onboarding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
              <span>{onboarding ? `正在抓取 ${cleanUpperSym} 歷史資料…` : `立即納入追蹤並分析 ${cleanUpperSym}`}</span>
            </button>
          )}
          <Link
            href="/stock/0050"
            className="touch-target inline-flex items-center px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
          >
            返回 0050 研究首選
          </Link>
        </div>
      </div>
    );
  }

  const inst = data?.instrument;
  const q = data?.quote;
  const tech = data?.technical;
  const fac = data?.factors;
  const anchors = data?.price_anchors;
  const fc5 = (data?.forecasts ?? []).find((f) => f.horizon === "5D");
  const isStarred = inst ? watchlist.includes(inst.symbol) : false;

  const handleQuickSwitchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const qStr = switchQuery.trim().toUpperCase();
    if (!qStr) return;
    const matched = instrumentsList.find(
      (i) => i.symbol.toUpperCase() === qStr || i.name_zh.includes(switchQuery.trim())
    );
    const targetSym = matched ? matched.symbol : qStr;
    setSwitchQuery("");
    router.push(`/stock/${encodeURIComponent(targetSym)}`);
  };

  const quickSwitchSymbols = Array.from(
    new Set([
      ...watchlist.slice(0, 5),
      "0050",
      "2330",
      "2317",
      "2454",
      "2308",
      "2881",
      "00878",
      "0056",
      "00919",
      "00981A",
      "^TWII",
    ])
  ).slice(0, 11);

  return (
    <div className="space-y-4">
      {/* 0. Quick Multi-Stock / ETF Switcher Bar (Solves single-stock lock-in) */}
      <section className="terminal-card p-3 sm:px-4 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-secondary)]">
            <Search className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
            <span>切換研究標的（支援任意上市櫃股票、ETF 與大盤）</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {instrumentsList.length > 0 && (
              <select
                aria-label="選擇已收錄標的"
                value={
                  instrumentsList.some((i) => i.symbol.toUpperCase() === rawSymbol.toUpperCase())
                    ? rawSymbol.toUpperCase()
                    : ""
                }
                onChange={(e) => {
                  if (e.target.value) {
                    router.push(`/stock/${encodeURIComponent(e.target.value)}`);
                  }
                }}
                className="bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] rounded-xl px-2.5 py-1.5 text-xs text-[var(--text-primary)] outline-none cursor-pointer"
              >
                <option value="" disabled>
                  選擇全部已收錄標的（{instrumentsList.length} 檔）
                </option>
                {instrumentsList.map((item) => (
                  <option key={item.symbol} value={item.symbol}>
                    {item.symbol} {item.name_zh}
                  </option>
                ))}
              </select>
            )}
            <form onSubmit={handleQuickSwitchSubmit} className="flex items-center gap-1.5">
              <input
                type="text"
                value={switchQuery}
                onChange={(e) => setSwitchQuery(e.target.value)}
                placeholder="輸入代號/名稱 如 2317"
                className="w-40 sm:w-48 bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] rounded-xl px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--accent-cyan)]"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-xl bg-teal-500/20 hover:bg-teal-500/30 border border-teal-400/40 text-xs font-bold text-teal-200 cursor-pointer transition"
              >
                前往
              </button>
            </form>
          </div>
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {recentSymbols.length > 1 && (
            <span className="shrink-0 text-[10.5px] text-[var(--text-muted)] pr-1 border-r border-[var(--border-subtle)]">
              最近看過：
              {recentSymbols
                .filter((s) => s !== rawSymbol.toUpperCase())
                .slice(0, 3)
                .map((s) => (
                  <Link
                    key={`rec-${s}`}
                    href={`/stock/${encodeURIComponent(s)}`}
                    className="ml-1.5 num-mono text-teal-300 font-bold hover:underline"
                  >
                    {s}
                  </Link>
                ))}
            </span>
          )}
          {quickSwitchSymbols.map((sym) => {
            const active = sym.toUpperCase() === rawSymbol.toUpperCase();
            const found = instrumentsList.find((i) => i.symbol.toUpperCase() === sym.toUpperCase());
            return (
              <Link
                key={sym}
                href={`/stock/${encodeURIComponent(sym)}`}
                className={`shrink-0 px-2.5 py-1 rounded-lg border text-xs font-bold transition ${
                  active
                    ? "bg-teal-500/20 border-teal-400/50 text-teal-200"
                    : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
                }`}
              >
                <span className="num-mono">{sym}</span>
                {found ? <span className="ml-1 font-normal opacity-80">{found.name_zh}</span> : null}
              </Link>
            );
          })}
        </div>
      </section>

      {networkError && (
        <div className="terminal-card px-4 py-3 border border-rose-500/35 bg-rose-500/10 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-rose-200">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            {networkError}
          </span>
          <button
            type="button"
            onClick={() => loadStockChart(rawSymbol, timeframe)}
            className="touch-target px-3 py-1 rounded-lg bg-rose-500/20 text-rose-100 font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重新讀取
          </button>
        </div>
      )}

      {/* 1. Quote Header + Compact Tabular Price Anchor HUD */}
      <section className="terminal-card p-4 space-y-2.5 anim-card-enter">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-extrabold flex items-center gap-2">
                <span className="num-mono text-[var(--accent-cyan)]">
                  {inst?.symbol ?? rawSymbol}
                </span>
                <span className="truncate max-w-[13rem] sm:max-w-xs">{inst?.name_zh ?? "載入中…"}</span>
              </h1>
              {inst && (
                <button
                  type="button"
                  onClick={() => toggleWatchlist(inst.symbol)}
                  className="touch-target p-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] cursor-pointer inline-flex items-center justify-center"
                  aria-label="切換自選"
                >
                  <Star
                    className={`w-4 h-4 ${
                      isStarred ? "fill-amber-400 text-amber-400" : "text-[var(--text-muted)]"
                    }`}
                  />
                </button>
              )}
              <StateBadge code={q?.quality_state ?? (loading ? "LOADING" : "NO_DATA")} />
              <FreshnessBadge
                timeText={q?.market_time_iso ?? anchors?.last_closed_bar?.trade_date}
                isRealtime={q?.is_realtime}
                qualityState={q?.quality_state}
              />
              {data?.action_signal && (
                <ActionBadge
                  code={data.action_signal.code}
                  label={data.action_signal.label_zh}
                />
              )}
            </div>

            <div className="flex flex-wrap items-baseline gap-2.5 num-mono">
              {q ? (
                <>
                  <span className="hero-quote-price">{q.price.toFixed(2)}</span>
                  <span
                    className={`text-sm sm:text-base font-extrabold ${
                      q.change_pct == null
                        ? "text-[var(--text-muted)]"
                        : q.change_pct > 0
                          ? "mkt-up-text"
                          : q.change_pct < 0
                            ? "mkt-down-text"
                            : "text-[var(--text-secondary)]"
                    }`}
                  >
                    {q.change_pct == null
                      ? "—"
                      : `${q.change_pct > 0 ? "▲ +" : q.change_pct < 0 ? "▼ " : ""}${q.change_pct.toFixed(2)}%`}
                  </span>
                </>
              ) : anchors?.last_closed_bar?.price != null ? (
                <>
                  <span className="hero-quote-price">{anchors.last_closed_bar.price.toFixed(2)}</span>
                  <span className="text-xs font-sans text-[var(--text-muted)]">
                    （收盤基準 {anchors.last_closed_bar.trade_date ?? "—"}）
                  </span>
                </>
              ) : (
                <span className="hero-quote-price text-[var(--text-muted)]">
                  {loading ? "同步中…" : "暫無報價"}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {fc5?.public_id && (
              <Link
                href={`/snapshot/${encodeURIComponent(fc5.public_id)}`}
                className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Share2 className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                <span className="num-mono">快照憑證</span>
              </Link>
            )}
            <button
              type="button"
              onClick={toggleFocusMode}
              className={`touch-target px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                focusMode
                  ? "bg-teal-400 text-slate-950 border-teal-300"
                  : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
              }`}
            >
              {focusMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span>{focusMode ? "退出專注" : "專注模式"}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                openAiWithPrompt(`${inst?.symbol ?? rawSymbol} 目前技術支撐、籌碼與 5 日風險區間如何？`)
              }
              className="touch-target px-3 py-1.5 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-xs font-bold text-[var(--accent-cyan)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" /> AI 診斷
            </button>
          </div>
        </div>

        {/* Crisp 4-Chip Price Anchor HUD (Stacked 2-line layout so zero wrap on 390px!) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-xs num-mono pt-1 border-t border-[var(--border-subtle)]/70">
          <div className="terminal-subcard px-3 py-2 flex flex-col gap-0.5 min-w-0">
            <span className="font-sans text-[11px] text-[var(--text-muted)]">最新報價</span>
            <strong className="truncate">
              {anchors?.latest_quote?.price != null ? anchors.latest_quote.price.toFixed(2) : "—"}
            </strong>
          </div>
          <div className="terminal-subcard px-3 py-2 flex flex-col gap-0.5 min-w-0">
            <span className="font-sans text-[11px] text-[var(--text-muted)]">最後日K / 含息</span>
            <strong className="truncate">
              {anchors?.last_closed_bar?.price != null ? anchors.last_closed_bar.price.toFixed(2) : "—"}
              <span className="text-[11px] text-[var(--text-muted)] font-normal">
                {" "}/ {anchors?.last_closed_bar?.tr_adj_close?.toFixed(2) ?? "—"}
              </span>
            </strong>
          </div>
          <div className="terminal-subcard px-3 py-2 flex flex-col gap-0.5 min-w-0 border border-[var(--border-strong)]/60">
            <span className="font-sans text-[11px] text-[var(--accent-cyan)]">5D 基準 → 目標</span>
            <strong className="truncate">
              {anchors?.model_base_price?.price != null ? anchors.model_base_price.price.toFixed(2) : "—"} →{" "}
              {fc5 ? fc5.center_price.toFixed(2) : "—"}
            </strong>
          </div>
          <div className="terminal-subcard px-3 py-2 flex flex-col gap-0.5 min-w-0">
            <span className="font-sans text-[11px] text-[var(--text-muted)]">5D P10–P90</span>
            <strong className="truncate">
              {fc5 ? `${fc5.interval_low.toFixed(2)} ~ ${fc5.interval_high.toFixed(2)}` : "—"}
            </strong>
          </div>
        </div>
      </section>

      {/* 1B. Stock vs ETF Specialized Research Template + AI Price Move Attribution */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* AI 今日漲跌原因分析 */}
        <div className="xl:col-span-7 terminal-card neon-gradient-card p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-white">
              <Sparkles className="w-4 h-4 text-teal-300" />
              <span>AI 漲跌原因分析</span>
            </div>
            <div className="flex items-center gap-2 text-[11px]">
              <Link
                href={`/intelligence?symbol=${encodeURIComponent(inst?.symbol ?? rawSymbol)}`}
                className="text-teal-300 font-bold hover:underline"
              >
                相關財經情報 →
              </Link>
              <Link
                href={`/dividend?tab=pk`}
                className="text-[var(--text-secondary)] hover:text-white font-semibold"
              >
                與其他標的 PK 對決 →
              </Link>
            </div>
          </div>

          {!attribution && loading ? (
            <SkeletonBlock className="h-24 w-full" />
          ) : attribution ? (
            <>
              <div className="text-xs sm:text-[13px] font-bold text-teal-100 leading-relaxed">
                {attribution.headline_zh}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {attribution.reasons.slice(0, 4).map((r, idx) => (
                  <div key={`${r.tag}-${idx}`} className="terminal-subcard p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                          r.tone === "up"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : r.tone === "down"
                              ? "bg-rose-500/20 text-rose-300"
                              : "bg-slate-500/25 text-slate-200"
                        }`}
                      >
                        {r.tag}
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)] truncate">
                        來源：{r.source}
                      </span>
                    </div>
                    <div className="text-[var(--text-primary)] leading-snug">{r.text}</div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="text-xs text-[var(--text-muted)]">
              正在彙整量價、法人籌碼與國際情勢歸因…
            </div>
          )}
        </div>

        {/* Differentiated Template: ETF Profile vs Individual Equity Fundamental & Chips */}
        <div className="xl:col-span-5 terminal-card p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-extrabold text-white">
              {inst?.category === "ETF" ? "📦 ETF 專屬研究體質卡" : "🏢 個股估值與大戶體質卡"}
            </span>
            <span className="px-2 py-0.5 rounded-full bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[11px] text-teal-300 font-bold">
              {inst?.sector_zh ?? inst?.category ?? "台股標的"}
            </span>
          </div>

          {inst?.category === "ETF" ? (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="terminal-subcard p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">即時折溢價率</div>
                <div className="num-mono text-sm font-extrabold text-white mt-0.5">
                  {q?.etf_premium_discount_pct != null
                    ? `${q.etf_premium_discount_pct > 0 ? "+" : ""}${q.etf_premium_discount_pct.toFixed(2)}%`
                    : "收盤平價基準"}
                </div>
              </div>
              <div className="terminal-subcard p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">配息政策 / 殖利率</div>
                <div className="text-sm font-extrabold text-teal-200 mt-0.5 truncate">
                  {inst.dividend_policy || "依公告"}
                  {q?.dividend_yield_pct != null ? ` (${q.dividend_yield_pct.toFixed(2)}%)` : ""}
                </div>
              </div>
              <div className="terminal-subcard p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">集保受益人數</div>
                <div className="num-mono text-sm font-extrabold text-white mt-0.5">
                  {data?.tdcc?.total_holders
                    ? `${(data.tdcc.total_holders / 10000).toFixed(1)} 萬人`
                    : "公開週報同步中"}
                </div>
              </div>
              <Link
                href="/dividend?tab=xray"
                className="terminal-subcard p-2.5 border-teal-400/35 hover:bg-teal-500/10 transition flex flex-col justify-between"
              >
                <div className="text-[11px] text-teal-300 font-bold">ETF 成分股穿透 →</div>
                <div className="text-xs text-white font-semibold mt-0.5">
                  檢視重疊度與內扣費用
                </div>
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="terminal-subcard p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">本益比 (P/E) / 淨值比</div>
                <div className="num-mono text-sm font-extrabold text-white mt-0.5">
                  {q?.pe_ratio != null ? `${q.pe_ratio.toFixed(1)}x` : "—"}
                  <span className="text-xs text-[var(--text-muted)] font-normal">
                    {" "}
                    / {q?.pb_ratio != null ? `${q.pb_ratio.toFixed(2)}x` : "—"}
                  </span>
                </div>
              </div>
              <div className="terminal-subcard p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">現金殖利率</div>
                <div className="num-mono text-sm font-extrabold text-emerald-300 mt-0.5">
                  {q?.dividend_yield_pct != null ? `${q.dividend_yield_pct.toFixed(2)}%` : "依除息紀錄"}
                </div>
              </div>
              <div className="terminal-subcard p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">400張以上大戶持股</div>
                <div className="num-mono text-sm font-extrabold text-white mt-0.5">
                  {data?.tdcc?.whale_400_pct != null ? `${data.tdcc.whale_400_pct}%` : "週報同步中"}
                </div>
              </div>
              <div className="terminal-subcard p-2.5">
                <div className="text-[11px] text-[var(--text-muted)]">最新三大法人合計</div>
                <div className="num-mono text-sm font-extrabold text-teal-200 mt-0.5">
                  {data?.institutional_flows?.length
                    ? `${data.institutional_flows[data.institutional_flows.length - 1].total_lots > 0 ? "+" : ""}${data.institutional_flows[data.institutional_flows.length - 1].total_lots.toLocaleString()} 張`
                    : "盤後更新"}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 2. Commanding 435px 3-Track K-Line Terminal */}
      <section className="terminal-card p-4 space-y-2.5 anim-card-enter anim-delay-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs sm:text-sm font-extrabold">
            專業三軌 K 線與均線（{data?.total_history_bars ?? 0} 日K）
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex rounded-xl bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)] text-xs">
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
                  className={`touch-target px-2.5 py-1 rounded-lg cursor-pointer ${
                    priceTrack === code
                      ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="flex rounded-xl bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)] text-xs num-mono">
              {TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`touch-target px-2.5 py-1 rounded-lg cursor-pointer ${
                    timeframe === tf
                      ? "bg-[var(--accent-cyan)] text-slate-950 font-bold"
                      : "text-[var(--text-muted)]"
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>
        </div>

        <CandlestickMaChart
          bars={data?.series ?? []}
          visibleBarsCount={data?.visible_bars}
          height={435}
          showVolume
          showMAs
          priceTrack={priceTrack}
          support1={tech?.support_1}
          resistance1={tech?.resistance_1}
          targetPrice5d={fc5?.center_price}
          corporateActions={data?.corporate_actions}
        />

        {(inst?.data_sufficiency_note || (data?.corporate_actions?.length ?? 0) > 0) && (
          <div className="flex flex-wrap items-center gap-2 text-xs pt-1">
            {inst?.data_sufficiency_note && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/12 border border-amber-500/30 text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                樣本說明：{inst.data_sufficiency_note}
              </span>
            )}
            {(data?.corporate_actions ?? [])
              .filter((a) => a.type === "SPLIT")
              .map((sp) => (
                <span
                  key={sp.date}
                  className="num-mono px-2.5 py-1 rounded-md bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                >
                  股票分割 {sp.date} ({sp.split_ratio})
                </span>
              ))}
          </div>
        )}
      </section>

      {/* 3. Progressive Layer 1: RSI / KD / MA240 (年線) & Support/Resistance */}
      <section className="terminal-card p-4 space-y-3">
        <button
          type="button"
          onClick={() => setOpenTechLayer((v) => !v)}
          className="lg:hidden w-full touch-target flex items-center justify-between text-left cursor-pointer"
        >
          <div>
            <div className="text-sm font-bold">展開技術指標（RSI · 年線 MA240 · 支撐壓力）</div>
            <div className="text-xs text-[var(--text-muted)] num-mono">
              RSI {tech?.rsi14 ?? "--"} · 年線 {data?.latest_mas.MA240 ?? "未滿240日"} · 支撐 {tech?.support_1 ?? "--"}
            </div>
          </div>
          <ChevronDown className={`w-5 h-5 text-[var(--accent-cyan)] transition-transform ${openTechLayer ? "rotate-180" : ""}`} />
        </button>

        <div className={`${openTechLayer ? "block" : "hidden lg:block"} space-y-3`}>
          <div className="hidden lg:flex items-center justify-between text-xs font-bold">
            <span>技術結構指標（RSI · KD · 年線 MA240 · 支撐壓力）</span>
            {tech && (
              <span className="text-[var(--accent-indigo)]">
                {REGIME_ZH[tech.market_regime] ?? tech.market_regime}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="terminal-subcard p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                <span>RSI(14)</span>
                <span className="num-mono text-[10.5px]">KD {tech?.kd.k ?? "—"}/{tech?.kd.d ?? "—"}</span>
              </div>
              <div className="num-mono font-extrabold text-sm">
                {tech?.rsi14 ?? "—"}
              </div>
              <div className="h-1.5 rounded-full bg-[var(--bg-surface-3)] overflow-hidden">
                {typeof tech?.rsi14 === "number" && (
                  <div
                    style={{ width: `${Math.min(100, Math.max(0, tech.rsi14))}%` }}
                    className={`h-full rounded-full transition-all duration-700 ${
                      tech.rsi14 >= 70
                        ? "bg-rose-400"
                        : tech.rsi14 <= 30
                          ? "bg-emerald-400"
                          : "bg-cyan-400"
                    }`}
                  />
                )}
              </div>
            </div>
            <div className="terminal-subcard p-3 space-y-1.5">
              <div className="text-[11px] text-[var(--text-muted)]">年線 (MA240)</div>
              <div className="num-mono font-extrabold text-sm">
                {data?.latest_mas.MA240 ?? (
                  <span className="text-amber-300 text-xs">未滿 240 日</span>
                )}
              </div>
              <div className="text-[10px] num-mono text-[var(--text-muted)]">
                季線 MA60：{data?.latest_mas.MA60 ?? "—"}
              </div>
            </div>
            <div className="terminal-subcard p-3 space-y-1.5">
              <div className="text-[11px] text-[var(--text-muted)]">支撐 / 壓力區間</div>
              <div className="num-mono font-extrabold text-sm">
                {tech?.support_1 ?? "—"} ~ {tech?.resistance_1 ?? "—"}
              </div>
              <div className="relative h-1.5 rounded-full bg-gradient-to-r from-emerald-500/35 via-cyan-400/35 to-rose-500/35">
                {typeof tech?.support_1 === "number" &&
                  typeof tech?.resistance_1 === "number" &&
                  tech.resistance_1 > tech.support_1 &&
                  (q?.price ?? anchors?.last_closed_bar?.price) != null && (
                    <span
                      style={{
                        left: `${Math.min(
                          98,
                          Math.max(
                            2,
                            ((((q?.price ?? anchors?.last_closed_bar?.price ?? 0) -
                              tech.support_1) /
                              (tech.resistance_1 - tech.support_1)) *
                              100)
                          )
                        )}%`,
                      }}
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-cyan-300 shadow-[0_0_6px_#22d3ee]"
                    />
                  )}
              </div>
            </div>
            <div className="terminal-subcard p-3 space-y-1.5">
              <div className="text-[11px] text-[var(--text-muted)]">年化波動率 (HV20)</div>
              <div className="num-mono font-extrabold text-sm">
                {data?.hv20_annualized_pct != null ? `${data.hv20_annualized_pct}%` : "—"}
              </div>
              <div className="h-1.5 rounded-full bg-[var(--bg-surface-3)] overflow-hidden">
                {typeof data?.hv20_annualized_pct === "number" && (
                  <div
                    style={{ width: `${Math.min(100, (data.hv20_annualized_pct / 60) * 100)}%` }}
                    className="h-full rounded-full bg-purple-400 transition-all duration-700"
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Progressive Layer 2: Institutional & TDCC Shareholder Chips */}
      <section className="terminal-card p-4 space-y-3">
        <button
          type="button"
          onClick={() => setOpenChipLayer((v) => !v)}
          className="lg:hidden w-full touch-target flex items-center justify-between text-left cursor-pointer"
        >
          <div>
            <div className="text-sm font-bold">展開籌碼與相對大盤表現（三大法人 · 集保大戶）</div>
            <div className="text-xs text-[var(--text-muted)] num-mono">
              {data?.tdcc
                ? `股東 ${(data.tdcc.total_holders / 10000).toFixed(1)} 萬人 · 400張大戶 ${data.tdcc.whale_400_pct}%`
                : "檢視外資、投信與大盤相對強弱"}
            </div>
          </div>
          <ChevronDown className={`w-5 h-5 text-[var(--accent-cyan)] transition-transform ${openChipLayer ? "rotate-180" : ""}`} />
        </button>

        <div className={`${openChipLayer ? "grid" : "hidden lg:grid"} grid-cols-1 lg:grid-cols-2 gap-4`}>
          <DualFlowBarChart
            flows={data?.institutional_flows ?? []}
            fallbackVolumes={data?.series}
          />
          <DualSmoothCurveChart
            symbol={inst?.symbol ?? rawSymbol}
            data={data?.relative_curve ?? []}
          />
        </div>
      </section>

      {/* 5. Progressive Layer 3: Multi-Horizon Forecast Cone, Action Stance & 8-Factor Bars */}
      <section className="terminal-card p-4 space-y-3">
        <button
          type="button"
          onClick={() => setOpenForecastLayer((v) => !v)}
          className="lg:hidden w-full touch-target flex items-center justify-between text-left cursor-pointer"
        >
          <div>
            <div className="text-sm font-bold">AI 預測區間與八大因子依據</div>
            <div className="text-xs text-[var(--text-muted)] num-mono">
              5D 中心 {fc5?.center_price?.toFixed(2) ?? "--"} · 八因子總分 {fac?.composite_score ?? "--"}
            </div>
          </div>
          <ChevronDown className={`w-5 h-5 text-[var(--accent-cyan)] transition-transform ${openForecastLayer ? "rotate-180" : ""}`} />
        </button>

        <div className={`${openForecastLayer ? "space-y-4" : "hidden lg:block lg:space-y-4"}`}>
          <ActionStanceCard
            symbol={inst?.symbol ?? rawSymbol}
            signal={data?.action_signal}
            extraAction={
              <Link
                href={`/verification?symbol=${encodeURIComponent(inst?.symbol ?? rawSymbol)}&horizon=5D`}
                className="inline-flex items-center gap-0.5 text-[var(--accent-cyan)] font-bold hover:underline"
              >
                核對 5D 歷史勝率 <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            }
          />

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-7 terminal-subcard p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-white">AI 未來多期限預估區間</span>
                <div className="flex items-center gap-2">
                  <HorizonPicker value={selectedHorizon} onChange={setSelectedHorizon} compact />
                  <Link
                    href={`/forecast?symbol=${encodeURIComponent(inst?.symbol ?? rawSymbol)}`}
                    className="text-teal-300 font-semibold hover:underline"
                  >
                    完整預測頁 →
                  </Link>
                </div>
              </div>
              <ForecastConeChart
                symbol={inst?.symbol ?? rawSymbol}
                historyBars={data?.series ?? []}
                forecasts={data?.forecasts ?? []}
                support1={tech?.support_1}
                resistance1={tech?.resistance_1}
                selectedHorizon={selectedHorizon}
                onSelectHorizon={setSelectedHorizon}
                height={310}
                loading={loading}
              />
              <ChartLegend showForecast showSupportResistance />
            </div>

            <div className="xl:col-span-5 terminal-subcard p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-white">八大面向正負貢獻拆解</span>
                <span className="num-mono font-bold text-teal-300">
                  總分 {fac?.composite_score ?? "—"}
                </span>
              </div>
              <FactorWaterfallBars factors={fac?.items ?? []} />
            </div>
          </div>
        </div>
      </section>

      {/* 5. Phase 03.2: Stock/ETF Fundamentals Profile & Unified Market Timeline */}
      {timelineProfile && (
        <section className="terminal-card p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-white">
                {timelineProfile.asset_type === "ETF" ? "ETF 體質與風險摘要" : "個股體質、估值區間與籌碼結構"}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {timelineProfile.template_note_zh}
              </p>
            </div>
            {timelineProfile.asset_type === "ETF" && (
              <Link
                href={`/etf?symbol=${encodeURIComponent(timelineProfile.symbol)}`}
                className="px-3 py-1.5 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 border border-teal-400/40 text-xs font-bold text-teal-200 inline-flex items-center gap-1"
              >
                前往 ETF 專屬研究中心 <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs num-mono">
            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">52 週高低區間</div>
              <div className="font-extrabold text-white mt-0.5">
                {timelineProfile.profile.week_52_low ?? "—"} ~ {timelineProfile.profile.week_52_high ?? "—"}
              </div>
              <div className="text-[10.5px] text-teal-300 mt-0.5">
                位階 {timelineProfile.profile.week_52_percentile != null ? `${timelineProfile.profile.week_52_percentile}%` : "—"}
              </div>
            </div>
            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">近 3 個月含息報酬</div>
              <div className={`font-extrabold mt-0.5 ${(timelineProfile.profile.ret_3m_pct ?? 0) >= 0 ? "mkt-up-text" : "mkt-down-text"}`}>
                {timelineProfile.profile.ret_3m_pct != null ? `${timelineProfile.profile.ret_3m_pct > 0 ? "+" : ""}${timelineProfile.profile.ret_3m_pct}%` : "—"}
              </div>
            </div>
            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">近 1 年含息報酬</div>
              <div className={`font-extrabold mt-0.5 ${(timelineProfile.profile.ret_1y_pct ?? 0) >= 0 ? "mkt-up-text" : "mkt-down-text"}`}>
                {timelineProfile.profile.ret_1y_pct != null ? `${timelineProfile.profile.ret_1y_pct > 0 ? "+" : ""}${timelineProfile.profile.ret_1y_pct}%` : "—"}
              </div>
            </div>
            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">1Y 最大回撤 (MDD)</div>
              <div className="font-extrabold text-rose-300 mt-0.5">
                {timelineProfile.profile.max_drawdown_1y_pct != null ? `${timelineProfile.profile.max_drawdown_1y_pct}%` : "—"}
              </div>
            </div>
            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">60D 年化波動率</div>
              <div className="font-extrabold text-amber-200 mt-0.5">
                {timelineProfile.profile.annualized_vol_60d_pct != null ? `${timelineProfile.profile.annualized_vol_60d_pct}%` : "—"}
              </div>
            </div>
            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">大戶 (&gt;400張) / 法人5D</div>
              <div className="font-extrabold text-white mt-0.5">
                {timelineProfile.profile.major_400_pct != null ? `${timelineProfile.profile.major_400_pct.toFixed(1)}%` : "—"}
                <span className="text-[10.5px] text-[var(--text-muted)] ml-1">
                  ({timelineProfile.profile.inst_5d_net != null ? `${timelineProfile.profile.inst_5d_net > 0 ? "+" : ""}${timelineProfile.profile.inst_5d_net.toLocaleString()}張` : "—"})
                </span>
              </div>
            </div>
          </div>

          {/* Unified Market Timeline */}
          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs sm:text-sm font-extrabold text-white">
                  統一市場時間軸（歷史事實・當時正式預測・到期實際對帳）
                </h3>
                <p className="text-[11px] text-[var(--text-muted)]">
                  嚴格區分事件發生時可取得資訊與事後對帳結果，禁止未來資訊洩漏。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {(
                  [
                    ["ALL", "全部"],
                    ["HISTORICAL_FACT", "歷史事實"],
                    ["PUBLISHED_FORECAST", "當時正式預測"],
                    ["MATURED_OUTCOME", "到期實際對帳"],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTimelineFilter(k)}
                    className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer transition ${
                      timelineFilter === k
                        ? "bg-teal-500/20 border-teal-400/45 text-teal-200"
                        : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
              {timelineProfile.timeline
                .filter((n) => timelineFilter === "ALL" || n.origin_tag === timelineFilter)
                .map((node) => {
                  const tagCls =
                    node.origin_tag === "PUBLISHED_FORECAST"
                      ? "bg-cyan-500/15 text-cyan-200 border-cyan-400/35"
                      : node.origin_tag === "MATURED_OUTCOME"
                        ? "bg-emerald-500/15 text-emerald-200 border-emerald-400/35"
                        : "bg-slate-500/15 text-slate-200 border-slate-400/30";
                  return (
                    <div
                      key={node.id}
                      className="terminal-subcard p-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="num-mono text-[11px] font-bold text-[var(--text-muted)]">
                            {node.event_date}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${tagCls}`}>
                            {node.origin_label_zh}
                          </span>
                          <span className="text-[11px] text-teal-300 font-semibold">
                            {node.category_zh}
                          </span>
                        </div>
                        <div className="font-bold text-white">{node.title_zh}</div>
                        {node.detail_zh && (
                          <div className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                            {node.detail_zh}
                          </div>
                        )}
                      </div>
                      <span className="text-[10.5px] text-[var(--text-muted)] shrink-0">
                        來源：{node.source_name}
                      </span>
                    </div>
                  );
                })}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
