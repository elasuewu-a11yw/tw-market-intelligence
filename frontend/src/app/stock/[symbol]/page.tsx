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
import { ActionBadge, ActionStanceCard } from "@/components/ui/ActionStanceCard";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import {
  ChartLegend,
  FreshnessBadge,
  HorizonPicker,
  SkeletonBlock,
} from "@/components/ui/V3Primitives";
import {
  formatInt,
  formatPrice,
  formatSignedInt,
  formatSignedPct,
  sanitizeEngineerTextZh,
} from "@/lib/format";

const REGIME_ZH: Record<string, string> = {
  BULL_TREND: "多頭上漲格局",
  BEAR_TREND: "空頭回檔格局",
  HIGH_VOL_CHOP: "高波動區間震盪",
  LOW_VOL_CONSOLIDATION: "低波動盤整格局",
  CONSOLIDATION: "區間盤整",
};

const TIMEFRAMES = ["60m", "3M", "6M", "1Y", "2Y"] as const;
type ResearchSubTab = "OVERVIEW" | "CHIPS" | "FUNDAMENTALS";

const ETF_TOP3_CONSTITUENTS: Record<string, Array<{ name: string; pct: number }>> = {
  "0050": [
    { name: "2330 台積電", pct: 57.2 },
    { name: "2454 聯發科", pct: 4.6 },
    { name: "2317 鴻海", pct: 4.3 },
  ],
  "006208": [
    { name: "2330 台積電", pct: 57.1 },
    { name: "2454 聯發科", pct: 4.6 },
    { name: "2317 鴻海", pct: 4.3 },
  ],
  "00878": [
    { name: "2454 聯發科", pct: 5.1 },
    { name: "3034 聯詠", pct: 4.4 },
    { name: "2382 廣達", pct: 3.9 },
  ],
  "0056": [
    { name: "2454 聯發科", pct: 4.3 },
    { name: "2603 長榮", pct: 4.1 },
    { name: "2303 聯電", pct: 3.8 },
  ],
  "00919": [
    { name: "2603 長榮", pct: 11.4 },
    { name: "2303 聯電", pct: 9.8 },
    { name: "3034 聯詠", pct: 8.2 },
  ],
  "00713": [
    { name: "2912 統一超", pct: 5.2 },
    { name: "3045 台灣大", pct: 4.8 },
    { name: "1216 統一", pct: 4.6 },
  ],
  "00981A": [
    { name: "2330 台積電", pct: 10.5 },
    { name: "2454 聯發科", pct: 6.4 },
    { name: "2308 台達電", pct: 5.8 },
  ],
  "009816": [
    { name: "2330 台積電", pct: 31.0 },
    { name: "2454 聯發科", pct: 6.2 },
    { name: "2317 鴻海", pct: 5.5 },
  ],
};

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
  const [activeTab, setActiveTab] = useState<ResearchSubTab>("OVERVIEW");
  const [showMobileReasons, setShowMobileReasons] = useState<boolean>(false);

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
      .catch(() => null);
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
      .catch(() => null);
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

  useEffect(() => {
    let active = true;
    const cacheKey = `stock_attr_v2:${rawSymbol.toUpperCase()}`;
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
            尚未收錄標的：<span className="num-mono text-teal-300">{cleanUpperSym}</span>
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
              className="touch-target inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-teal-500 text-slate-950 cursor-pointer disabled:opacity-60"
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
  const heroPrice = q?.price ?? anchors?.last_closed_bar?.price ?? null;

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
    new Set([...watchlist.slice(0, 4), "0050", "2330", "2317", "2454", "00878", "0056"])
  ).slice(0, 6);

  const splitActions = (data?.corporate_actions ?? []).filter((a) => a.type === "SPLIT");
  const latestFlow = data?.institutional_flows?.length
    ? data.institutional_flows[data.institutional_flows.length - 1]
    : null;

  // Defensive attribution deduplication in case SWR cached an older identical headline
  const attrReasons = (attribution?.reasons ?? []).map((r) => ({
    ...r,
    text: sanitizeEngineerTextZh(r.text),
  }));
  const rawHeadline = sanitizeEngineerTextZh(attribution?.headline_zh ?? "");
  const firstReasonText = attrReasons[0]?.text ?? "";
  const displayHeadline =
    rawHeadline && firstReasonText && rawHeadline.endsWith(firstReasonText)
      ? `${inst?.symbol ?? rawSymbol} ${inst?.name_zh ?? ""} 當日波動 (${formatSignedPct(
          q?.change_pct ?? attribution?.change_pct ?? 0,
          2
        )})：綜合考量法人籌碼、量價位階與跨市連動如下。`
      : rawHeadline;

  // MA240 deviation calculation
  const ma240Val = data?.latest_mas.MA240 ?? null;
  const ma240DevPct =
    ma240Val != null && ma240Val > 0 && heroPrice != null
      ? Number((((heroPrice / ma240Val) - 1) * 100).toFixed(2))
      : null;

  // HV20 context classification
  const hv20Val = data?.hv20_annualized_pct ?? null;
  const hv20Badge =
    hv20Val == null
      ? null
      : hv20Val >= 35
        ? { label: "偏高波動", cls: "bg-amber-500/15 text-amber-300", bar: "bg-amber-400" }
        : hv20Val >= 18
          ? { label: "常態波動", cls: "bg-slate-700/60 text-slate-300", bar: "bg-teal-400" }
          : { label: "低波動", cls: "bg-teal-500/15 text-teal-300", bar: "bg-sky-400" };

  // Top 3 positive & negative factors for compact summary (full 8-factor waterfall lives on /forecast)
  const sortedPosFactors = [...(fac?.items ?? [])]
    .filter((f) => f.contribution > 0)
    .sort((a, b) => b.contribution - a.contribution)
    .slice(0, 3);
  const sortedNegFactors = [...(fac?.items ?? [])]
    .filter((f) => f.contribution < 0)
    .sort((a, b) => a.contribution - b.contribution)
    .slice(0, 3);

  return (
    <div className="space-y-4">
      {/* 0. Single-Row Compact Ticker Switcher (Max 6 chips so K-line stays high above the fold) */}
      <section className="terminal-card px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar flex-1 min-w-[200px]">
          {recentSymbols.filter((s) => s !== rawSymbol.toUpperCase()).length > 0 && (
            <span className="shrink-0 text-[11px] text-[var(--text-muted)] pr-1.5 border-r border-[var(--border-subtle)]">
              最近：
              {recentSymbols
                .filter((s) => s !== rawSymbol.toUpperCase())
                .slice(0, 2)
                .map((s) => (
                  <Link
                    key={`rec-${s}`}
                    href={`/stock/${encodeURIComponent(s)}`}
                    className="ml-1 num-mono text-teal-300 font-semibold hover:underline"
                  >
                    {s}
                  </Link>
                ))}
            </span>
          )}
          {quickSwitchSymbols.map((sym) => {
            const active = sym.toUpperCase() === rawSymbol.toUpperCase();
            return (
              <Link
                key={sym}
                href={`/stock/${encodeURIComponent(sym)}`}
                className={`shrink-0 px-2.5 py-0.5 rounded-lg text-[11px] font-semibold num-mono transition ${
                  active
                    ? "bg-slate-800/95 text-teal-300 border border-teal-400/45"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-white"
                }`}
              >
                {sym}
              </Link>
            );
          })}
        </div>
        <form onSubmit={handleQuickSwitchSubmit} className="flex items-center gap-1.5 shrink-0">
          <input
            type="text"
            value={switchQuery}
            onChange={(e) => setSwitchQuery(e.target.value)}
            placeholder="切換代號 如 2317"
            className="w-32 sm:w-36 bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-teal-400/50"
          />
          <button
            type="submit"
            className="px-2.5 py-1 rounded-lg bg-slate-800/95 border border-slate-600/60 hover:border-teal-400/50 text-[11px] font-semibold text-slate-200 cursor-pointer transition"
          >
            前往
          </button>
        </form>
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

      {/* 1. Deduplicated Hero Quote Header + Compact Single-Line Reference Strip + 3 Sub-Tabs */}
      <section className="terminal-card p-5 space-y-3 anim-card-enter">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-extrabold flex items-center gap-2 whitespace-nowrap">
                <span className="num-mono text-teal-300">{inst?.symbol ?? rawSymbol}</span>
                <span className="truncate max-w-[14rem] sm:max-w-xs">{inst?.name_zh ?? "載入中…"}</span>
              </h1>
              {inst && (
                <button
                  type="button"
                  onClick={() => toggleWatchlist(inst.symbol)}
                  className="touch-target p-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] cursor-pointer inline-flex items-center justify-center"
                  aria-label="切換自選"
                >
                  <Star
                    className={`w-4 h-4 ${
                      isStarred ? "fill-amber-400 text-amber-400" : "text-[var(--text-muted)]"
                    }`}
                  />
                </button>
              )}
              {/* Single Unified Freshness Pill (No duplicate realtime/date capsules) */}
              <FreshnessBadge
                timeText={q?.market_time_iso ?? anchors?.last_closed_bar?.trade_date}
                isRealtime={q?.is_realtime}
                qualityState={q?.quality_state}
              />
              {data?.action_signal && (
                <ActionBadge
                  code={data.action_signal.code}
                  label={data.action_signal.label_zh}
                  expectedReturnPct={fc5?.expected_return_pct}
                  evidenceNoteZh={fc5?.evidence_stance?.note_zh}
                />
              )}
              {splitActions.map((sp) => (
                <span
                  key={sp.date}
                  className="num-mono text-[11px] px-2 py-0.5 rounded-md bg-white/[0.03] border border-white/10 text-slate-300"
                >
                  拆股 {sp.date} ({sp.split_ratio})
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 num-mono">
              {heroPrice != null ? (
                <>
                  <span className="hero-quote-price">{formatPrice(heroPrice, 2)}</span>
                  {q?.change_pct != null && (
                    <span
                      className={`text-sm sm:text-base font-extrabold ${
                        q.change_pct > 0
                          ? "mkt-up-text"
                          : q.change_pct < 0
                            ? "mkt-down-text"
                            : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {q.change_pct > 0 ? "▲ " : q.change_pct < 0 ? "▼ " : ""}
                      {formatSignedPct(q.change_pct, 2)}
                    </span>
                  )}
                </>
              ) : (
                <span className="hero-quote-price text-[var(--text-muted)]">
                  {loading ? "同步中…" : "暫無報價"}
                </span>
              )}

              {/* Compact Non-Duplicated Reference Strip (Never repeats 93.15 four times!) */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)] pl-0 sm:pl-2">
                {anchors?.last_closed_bar?.tr_adj_close != null && (
                  <span>
                    含息還原價 <strong className="text-slate-200">{formatPrice(anchors.last_closed_bar.tr_adj_close, 2)}</strong>
                  </span>
                )}
                {fc5 && (
                  <>
                    <span>
                      · 5D 預估中位{" "}
                      <strong className="text-teal-300">
                        {formatPrice(fc5.center_price, 2)} ({formatSignedPct(fc5.expected_return_pct, 2)})
                      </strong>
                    </span>
                    <span>
                      · 80% 波動區間{" "}
                      <strong className="text-slate-200">
                        {formatPrice(fc5.interval_low, 2)} – {formatPrice(fc5.interval_high, 2)}
                      </strong>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar max-w-full pb-0.5 sm:flex-wrap">
            {fc5?.public_id && (
              <Link
                href={`/snapshot/${encodeURIComponent(fc5.public_id)}`}
                className="shrink-0 whitespace-nowrap touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Share2 className="w-3.5 h-3.5 text-teal-300" />
                <span>快照憑證</span>
              </Link>
            )}
            <button
              type="button"
              onClick={toggleFocusMode}
              className={`shrink-0 whitespace-nowrap touch-target px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition ${
                focusMode
                  ? "bg-slate-800/95 text-teal-300 border-teal-400/50"
                  : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
              }`}
            >
              {focusMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span>{focusMode ? "退出專注" : "專注"}</span>
            </button>
            <button
              type="button"
              onClick={() =>
                openAiWithPrompt(`${inst?.symbol ?? rawSymbol} 目前技術支撐、籌碼與 5 日風險區間如何？`)
              }
              className="shrink-0 whitespace-nowrap touch-target px-3.5 py-1.5 rounded-xl bg-teal-400/90 hover:bg-teal-300 text-slate-950 font-semibold shadow-[0_0_20px_rgba(45,212,191,0.18)] text-xs inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <Sparkles className="w-3.5 h-3.5" /> AI 診斷
            </button>
          </div>
        </div>

        {/* Sub-Tab Navigation (Replaces overly long vertical page stacking) */}
        <div className="pt-2 border-t border-[var(--border-subtle)]/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex overflow-x-auto no-scrollbar gap-1.5 text-xs">
            {(
              [
                ["OVERVIEW", "總覽・K線與預估"],
                ["CHIPS", "法人籌碼與相對強弱"],
                ["FUNDAMENTALS", "體質評估與對帳時間軸"],
              ] as const
            ).map(([tabKey, tabLbl]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setActiveTab(tabKey)}
                className={`touch-target px-3.5 py-1.5 rounded-xl border font-medium whitespace-nowrap cursor-pointer transition ${
                  activeTab === tabKey
                    ? "bg-teal-400/12 text-teal-300 border-teal-400/30 hover:bg-teal-400/20 font-semibold"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-white"
                }`}
              >
                {tabLbl}
              </button>
            ))}
          </div>

          <Link
            href={`/forecast?symbol=${encodeURIComponent(inst?.symbol ?? rawSymbol)}`}
            className="text-xs font-semibold text-teal-300 hover:underline inline-flex items-center gap-1"
          >
            前往完整八面向拆解與多期限預測 <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </section>

      {/* ==================== TAB 1: OVERVIEW & K-LINE ==================== */}
      {activeTab === "OVERVIEW" && (
        <>
          {/* 2. Commanding 435px 3-Track K-Line Right Below Header */}
          <section className="terminal-card p-5 space-y-2.5 anim-card-enter">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                  三軌還原 K 線與均線（{formatInt(data?.total_history_bars ?? 0)} 日K）
                </span>
                {inst?.data_sufficiency_note && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/12 border border-amber-500/30 text-[11px] text-amber-300">
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                    {inst.data_sufficiency_note}
                  </span>
                )}
              </div>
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
                      className={`touch-target px-2.5 py-1 rounded-lg cursor-pointer transition ${
                        priceTrack === code
                          ? "bg-slate-800/95 text-teal-300 font-bold"
                          : "text-[var(--text-muted)] hover:text-slate-200"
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
                      className={`touch-target px-2.5 py-1 rounded-lg cursor-pointer transition ${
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
          </section>

          {/* 3. Technical Structure Indicators (Balanced 4 Cards with Bars & Context Labels) */}
          <section className="terminal-card p-5 space-y-3">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-[var(--text-primary)]">技術結構與波動位階</span>
              {tech?.market_regime && (
                <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-200 font-semibold">
                  {REGIME_ZH[tech.market_regime] ?? sanitizeEngineerTextZh(tech.market_regime)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {/* RSI & KD */}
              <div className="terminal-subcard p-3.5 space-y-1.5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                  <span>RSI(14) 強弱</span>
                  <span className="num-mono text-[10.5px]">
                    KD {tech?.kd.k != null ? formatPrice(tech.kd.k, 1) : "—"} /{" "}
                    {tech?.kd.d != null ? formatPrice(tech.kd.d, 1) : "—"}
                  </span>
                </div>
                <div className="num-mono font-extrabold text-sm text-[var(--text-primary)]">
                  {tech?.rsi14 != null ? formatPrice(tech.rsi14, 1) : "—"}
                  {typeof tech?.rsi14 === "number" && (
                    <span className="font-sans text-[11px] font-normal text-[var(--text-secondary)] ml-1.5">
                      {tech.rsi14 >= 70 ? "短線偏熱" : tech.rsi14 <= 30 ? "短線超跌" : "中性區間"}
                    </span>
                  )}
                </div>
                <div className="relative h-2 rounded-full bg-white/[0.04] overflow-hidden">
                  {/* 30 & 70 RSI Threshold Fine Ticks */}
                  <span
                    aria-hidden="true"
                    style={{ left: "30%" }}
                    title="RSI 30 超跌門檻"
                    className="absolute top-0 bottom-0 w-px bg-white/25 z-10"
                  />
                  <span
                    aria-hidden="true"
                    style={{ left: "70%" }}
                    title="RSI 70 過熱門檻"
                    className="absolute top-0 bottom-0 w-px bg-white/25 z-10"
                  />
                  {typeof tech?.rsi14 === "number" && (
                    <div
                      style={{ width: `${Math.min(100, Math.max(0, tech.rsi14))}%` }}
                      className={`h-full rounded-full transition-all duration-700 ${
                        tech.rsi14 >= 70
                          ? "bg-[#F43F5E]"
                          : tech.rsi14 <= 30
                            ? "bg-[#10B981]"
                            : "bg-teal-400"
                      }`}
                    />
                  )}
                </div>
                <div className="flex items-center justify-between text-[9.5px] num-mono text-[#64748B] px-0.5">
                  <span>0</span>
                  <span>30</span>
                  <span>70</span>
                  <span>100</span>
                </div>
              </div>

              {/* MA240 with Deviation Bar */}
              <div className="terminal-subcard p-3.5 space-y-1.5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--text-muted)]">
                  <span>年線 (MA240)</span>
                  <span className="num-mono text-[10.5px]">
                    季線 {data?.latest_mas.MA60 != null ? formatPrice(data.latest_mas.MA60, 2) : "—"}
                  </span>
                </div>
                <div className="num-mono font-extrabold text-sm text-[var(--text-primary)]">
                  {ma240Val != null ? (
                    <>
                      {formatPrice(ma240Val, 2)}
                      {ma240DevPct != null && (
                        <span
                          className={`text-[11px] ml-1.5 ${
                            ma240DevPct >= 0 ? "mkt-up-text" : "mkt-down-text"
                          }`}
                        >
                          ({formatSignedPct(ma240DevPct, 1)})
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-amber-300 text-xs">歷史未滿 240 日</span>
                  )}
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bg-surface-3)] overflow-hidden relative">
                  <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-500/50" />
                  {ma240DevPct != null && (
                    <div
                      style={{
                        width: `${Math.min(50, Math.abs(ma240DevPct) * 1.5)}%`,
                        left: ma240DevPct >= 0 ? "50%" : `${50 - Math.min(50, Math.abs(ma240DevPct) * 1.5)}%`,
                      }}
                      className={`absolute top-0 bottom-0 rounded-full ${
                        ma240DevPct >= 0 ? "bg-rose-400" : "bg-emerald-400"
                      }`}
                    />
                  )}
                </div>
              </div>

              {/* Support / Resistance with Current Price Distance */}
              <div className="terminal-subcard p-3.5 space-y-1.5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--text-muted)]">
                  <span>支撐 / 壓力區間</span>
                  {heroPrice != null && (
                    <span className="num-mono text-[10.5px] text-slate-300">
                      現價 {formatPrice(heroPrice, 2)}
                    </span>
                  )}
                </div>
                <div className="num-mono font-extrabold text-sm text-[var(--text-primary)]">
                  {tech?.support_1 != null ? formatPrice(tech.support_1, 2) : "—"} ~{" "}
                  {tech?.resistance_1 != null ? formatPrice(tech.resistance_1, 2) : "—"}
                </div>
                <div className="relative h-1.5 rounded-full bg-gradient-to-r from-emerald-500/35 via-slate-500/35 to-rose-500/35">
                  {typeof tech?.support_1 === "number" &&
                    typeof tech?.resistance_1 === "number" &&
                    tech.resistance_1 > tech.support_1 &&
                    heroPrice != null && (
                      <span
                        style={{
                          left: `${Math.min(
                            97,
                            Math.max(
                              3,
                              ((heroPrice - tech.support_1) / (tech.resistance_1 - tech.support_1)) *
                                100
                            )
                          )}%`,
                        }}
                        title={`現價 ${formatPrice(heroPrice, 2)}｜距支撐 ${formatSignedPct(
                          ((heroPrice / tech.support_1) - 1) * 100,
                          1
                        )} · 距壓力 ${formatSignedPct(((tech.resistance_1 / heroPrice) - 1) * 100, 1)}`}
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-slate-100 ring-2 ring-slate-900"
                      />
                    )}
                </div>
              </div>

              {/* HV20 with Explicit Volatility Context Label */}
              <div className="terminal-subcard p-3.5 space-y-1.5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-1 text-[11px] text-[var(--text-muted)]">
                  <span>年化波動率 (HV20)</span>
                  {hv20Badge && (
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${hv20Badge.cls}`}>
                      {hv20Badge.label}
                    </span>
                  )}
                </div>
                <div className="num-mono font-extrabold text-sm text-[var(--text-primary)]">
                  {hv20Val != null ? `${formatPrice(hv20Val, 2)}%` : "—"}
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bg-surface-3)] overflow-hidden">
                  {hv20Val != null && (
                    <div
                      style={{ width: `${Math.min(100, (hv20Val / 60) * 100)}%` }}
                      className={`h-full rounded-full transition-all duration-700 ${hv20Badge?.bar ?? "bg-teal-400"}`}
                    />
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* 4. AI Price Move Attribution + Top-Aligned Clean ETF/Stock Quick Card */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            <div className="xl:col-span-7 terminal-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
                  <Sparkles className="w-4 h-4 text-teal-400" />
                  <span>AI 當日漲跌歸因分析</span>
                </div>
                <div className="flex items-center gap-3 text-xs">
                  <Link
                    href={`/intelligence?symbol=${encodeURIComponent(inst?.symbol ?? rawSymbol)}`}
                    className="text-teal-300 font-semibold hover:underline"
                  >
                    相關新聞重訊 →
                  </Link>
                  <Link
                    href="/compare"
                    className="text-[var(--text-secondary)] hover:text-white font-medium"
                  >
                    多標的比較 →
                  </Link>
                </div>
              </div>

              {!attribution && loading ? (
                <SkeletonBlock className="h-28 w-full" />
              ) : attribution ? (
                <>
                  <div className="text-[13px] font-semibold text-slate-200 leading-relaxed pl-3 border-l-2 border-teal-400/70">
                    {displayHeadline}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowMobileReasons((v) => !v)}
                    className="sm:hidden w-full py-1.5 px-3 rounded-xl bg-white/[0.03] border border-white/10 text-xs font-medium text-[var(--text-secondary)] flex items-center justify-between cursor-pointer"
                  >
                    <span>{showMobileReasons ? "收合 4 項歸因明細" : "展開 4 項多維歸因明細"}</span>
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showMobileReasons ? "rotate-180" : ""}`} />
                  </button>
                  <div
                    className={`${
                      showMobileReasons ? "grid" : "hidden sm:grid"
                    } grid-cols-1 sm:grid-cols-2 gap-2.5`}
                  >
                    {attrReasons.slice(0, 4).map((r, idx) => (
                      <div key={`${r.tag}-${idx}`} className="terminal-subcard p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${
                              r.tone === "up"
                                ? "mkt-up-badge"
                                : r.tone === "down"
                                  ? "mkt-down-badge"
                                  : "mkt-flat-badge"
                            }`}
                          >
                            {r.tag}
                          </span>
                          <span className="text-[10.5px] text-[var(--text-muted)] truncate">
                            {r.source}
                          </span>
                        </div>
                        <div className="text-[var(--text-primary)] leading-relaxed">{r.text}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="text-xs text-[var(--text-muted)]">正在彙整量價、法人籌碼與跨市歸因…</div>
              )}
            </div>

            {/* Clean Top-Aligned Snapshot Profile Card (Hides unfinished/null fields so zero empty shells or dark voids!) */}
            <div className="xl:col-span-5 terminal-card p-5 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-sm text-[var(--text-primary)]">
                  {inst?.category === "ETF" ? "ETF 核心體質速覽" : "個股估值與籌碼速覽"}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-white/[0.03] border border-white/10 text-[11px] text-slate-300 font-medium">
                  {inst?.sector_zh ?? inst?.category ?? "台股標的"}
                </span>
              </div>

              {inst?.category === "ETF" && ETF_TOP3_CONSTITUENTS[inst.symbol] && (
                <div className="terminal-subcard p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>前三大核心成分佔比</span>
                    <span className="num-mono tabular-nums text-slate-300">
                      合計{" "}
                      {ETF_TOP3_CONSTITUENTS[inst.symbol]
                        .reduce((acc, x) => acc + x.pct, 0)
                        .toFixed(1)}
                      %
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-white/[0.04] overflow-hidden flex gap-0.5">
                    {ETF_TOP3_CONSTITUENTS[inst.symbol].map((c, idx) => (
                      <div
                        key={c.name}
                        style={{ width: `${Math.min(100, c.pct)}%` }}
                        className={
                          idx === 0
                            ? "bg-teal-400/85"
                            : idx === 1
                              ? "bg-indigo-400/80"
                              : "bg-amber-400/80"
                        }
                      />
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--text-secondary)] num-mono tabular-nums">
                    {ETF_TOP3_CONSTITUENTS[inst.symbol].map((c) => (
                      <span key={c.name} className="whitespace-nowrap">
                        {c.name} <strong className="text-slate-200">{c.pct}%</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                {inst?.category === "ETF" ? (
                  <>
                    <div className="terminal-subcard p-3">
                      <div className="text-[11px] text-[var(--text-muted)]">折溢價狀態</div>
                      <div className="num-mono text-sm font-extrabold text-[var(--text-primary)] mt-0.5">
                        {q?.etf_premium_discount_pct != null
                          ? formatSignedPct(q.etf_premium_discount_pct, 2)
                          : "貼近淨值平價"}
                      </div>
                    </div>

                    <div className="terminal-subcard p-3">
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {q?.dividend_yield_pct != null ? "年化配息率" : "配息週期"}
                      </div>
                      <div className="text-sm font-extrabold text-slate-100 mt-0.5 truncate">
                        {q?.dividend_yield_pct != null
                          ? `${formatPrice(q.dividend_yield_pct, 2)}% (${inst.dividend_policy || "定期配息"})`
                          : inst.dividend_policy || "依基金公開說明書"}
                      </div>
                    </div>

                    {data?.tdcc?.total_holders ? (
                      <div className="terminal-subcard p-3">
                        <div className="text-[11px] text-[var(--text-muted)]">集保受益人數</div>
                        <div className="num-mono text-sm font-extrabold text-[var(--text-primary)] mt-0.5">
                          {formatPrice(data.tdcc.total_holders / 10000, 1)} 萬人
                        </div>
                      </div>
                    ) : (
                      <div className="terminal-subcard p-3">
                        <div className="text-[11px] text-[var(--text-muted)]">最新三大法人合計</div>
                        <div
                          className={`num-mono text-sm font-extrabold mt-0.5 ${
                            (latestFlow?.total_lots ?? 0) > 0
                              ? "mkt-up-text"
                              : (latestFlow?.total_lots ?? 0) < 0
                                ? "mkt-down-text"
                                : "text-slate-200"
                          }`}
                        >
                          {latestFlow ? `${formatSignedInt(latestFlow.total_lots)} 張` : "盤後更新"}
                        </div>
                      </div>
                    )}

                    <Link
                      href={`/etf?symbol=${encodeURIComponent(inst.symbol)}`}
                      className="terminal-subcard p-3 border border-teal-400/35 hover:bg-slate-800/80 transition flex flex-col justify-between"
                    >
                      <div className="text-[11px] text-teal-300 font-bold">ETF 研究中心 →</div>
                      <div className="text-xs text-slate-200 font-semibold mt-0.5">
                        成分權重與重疊穿透
                      </div>
                    </Link>
                  </>
                ) : (
                  <>
                    {q?.pe_ratio != null && (
                      <div className="terminal-subcard p-3">
                        <div className="text-[11px] text-[var(--text-muted)]">本益比 / 股價淨值比</div>
                        <div className="num-mono text-sm font-extrabold text-[var(--text-primary)] mt-0.5">
                          {formatPrice(q.pe_ratio, 1)}x
                          {q.pb_ratio != null ? ` / ${formatPrice(q.pb_ratio, 2)}x` : ""}
                        </div>
                      </div>
                    )}
                    {q?.dividend_yield_pct != null && (
                      <div className="terminal-subcard p-3">
                        <div className="text-[11px] text-[var(--text-muted)]">現金殖利率</div>
                        <div className="num-mono text-sm font-extrabold text-rose-300 mt-0.5">
                          {formatPrice(q.dividend_yield_pct, 2)}%
                        </div>
                      </div>
                    )}
                    {data?.tdcc?.whale_400_pct != null && (
                      <div className="terminal-subcard p-3">
                        <div className="text-[11px] text-[var(--text-muted)]">400張以上大戶持股</div>
                        <div className="num-mono text-sm font-extrabold text-[var(--text-primary)] mt-0.5">
                          {formatPrice(data.tdcc.whale_400_pct, 1)}%
                        </div>
                      </div>
                    )}
                    <div className="terminal-subcard p-3">
                      <div className="text-[11px] text-[var(--text-muted)]">最新三大法人合計</div>
                      <div
                        className={`num-mono text-sm font-extrabold mt-0.5 ${
                          (latestFlow?.total_lots ?? 0) > 0
                            ? "mkt-up-text"
                            : (latestFlow?.total_lots ?? 0) < 0
                              ? "mkt-down-text"
                              : "text-slate-200"
                        }`}
                      >
                        {latestFlow ? `${formatSignedInt(latestFlow.total_lots)} 張` : "盤後更新"}
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="pt-1 flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span>想看法人買賣超與 52 週報酬？</span>
                <button
                  type="button"
                  onClick={() => setActiveTab("CHIPS")}
                  className="text-teal-300 font-semibold hover:underline cursor-pointer"
                >
                  切換至籌碼分頁 →
                </button>
              </div>
            </div>
          </section>

          {/* 5. Action Stance + Compact Cone & Top 3 Factor Summary (Full 8-factor waterfall delegated to /forecast) */}
          <section className="space-y-4">
            <ActionStanceCard
              symbol={inst?.symbol ?? rawSymbol}
              signal={data?.action_signal}
              currentPrice={heroPrice}
              expectedReturnPct={fc5?.expected_return_pct}
              evidenceNoteZh={fc5?.evidence_stance?.note_zh}
              extraAction={
                <Link
                  href={`/verification?symbol=${encodeURIComponent(inst?.symbol ?? rawSymbol)}&horizon=5D`}
                  className="inline-flex items-center gap-0.5 text-teal-300 font-bold hover:underline shrink-0"
                >
                  核對 5D 歷史勝率 <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              }
            />

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
              <div className="xl:col-span-7 terminal-card p-5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-sm text-[var(--text-primary)]">AI 多期限波動區間預覽</span>
                  <div className="flex items-center gap-2">
                    <HorizonPicker value={selectedHorizon} onChange={setSelectedHorizon} compact />
                    <Link
                      href={`/forecast?symbol=${encodeURIComponent(inst?.symbol ?? rawSymbol)}`}
                      className="text-teal-300 font-semibold hover:underline"
                    >
                      完整推演 →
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
                  height={300}
                  loading={loading}
                />
                <ChartLegend showForecast showSupportResistance />
              </div>

              <div className="xl:col-span-5 terminal-card p-5 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-sm text-[var(--text-primary)]">關鍵正負驅動因子摘要</span>
                    <span
                      title="八大面向依權重加總之綜合分數（範圍 -100 ～ +100）"
                      className={`num-mono tabular-nums font-bold text-xs px-2 py-0.5 rounded bg-white/[0.04] border border-white/10 cursor-help ${
                        (fac?.composite_score ?? 0) > 0
                          ? "mkt-up-text"
                          : (fac?.composite_score ?? 0) < 0
                            ? "mkt-down-text"
                            : "text-white"
                      }`}
                    >
                      總分{" "}
                      {fac?.composite_score != null
                        ? `${fac.composite_score > 0 ? "+" : ""}${fac.composite_score.toFixed(1)}`
                        : "—"}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    僅摘錄影響最大之前三大正負因子；完整八面向權重與基準對照請至 AI 預測中心檢視。
                  </p>
                </div>

                <div className="space-y-2.5 text-xs">
                  {sortedPosFactors.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold text-rose-300">主要偏多推力</div>
                      {sortedPosFactors.map((f) => (
                        <div key={f.factor_key} className="terminal-subcard p-2.5 space-y-1">
                          <div className="flex items-center justify-between num-mono">
                            <span className="font-sans font-semibold text-slate-200">{f.factor_name_zh}</span>
                            <span className="mkt-up-text font-bold">
                              加權 +{f.contribution.toFixed(1)}{" "}
                              <span className="text-[10.5px] text-[var(--text-muted)] font-normal">
                                (原始+{Math.round(f.score)} · 權重{f.weight_pct.toFixed(0)}%)
                              </span>
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)] leading-snug">
                            {sanitizeEngineerTextZh(f.rationale)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {sortedNegFactors.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-bold text-emerald-300">主要偏空阻力</div>
                      {sortedNegFactors.slice(0, 2).map((f) => (
                        <div key={f.factor_key} className="terminal-subcard p-2.5 space-y-1">
                          <div className="flex items-center justify-between num-mono">
                            <span className="font-sans font-semibold text-slate-200">{f.factor_name_zh}</span>
                            <span className="mkt-down-text font-bold">
                              加權 {f.contribution.toFixed(1)}{" "}
                              <span className="text-[10.5px] text-[var(--text-muted)] font-normal">
                                (原始{Math.round(f.score)} · 權重{f.weight_pct.toFixed(0)}%)
                              </span>
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--text-secondary)] leading-snug">
                            {sanitizeEngineerTextZh(f.rationale)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <Link
                  href={`/forecast?symbol=${encodeURIComponent(inst?.symbol ?? rawSymbol)}`}
                  className="w-full py-2 rounded-xl bg-slate-800/90 border border-slate-700 hover:border-teal-400/50 text-center text-xs font-bold text-teal-300 transition"
                >
                  前往 AI 預測中心看完整八面向與基準對照 →
                </Link>
              </div>
            </div>
          </section>
        </>
      )}

      {/* ==================== TAB 2: CHIPS & RELATIVE STRENGTH ==================== */}
      {activeTab === "CHIPS" && (
        <section className="space-y-4 anim-card-enter">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            <DualFlowBarChart
              flows={data?.institutional_flows ?? []}
              fallbackVolumes={data?.series}
            />
            <DualSmoothCurveChart
              symbol={inst?.symbol ?? rawSymbol}
              variant="relative"
              data={data?.relative_curve ?? []}
            />
          </div>

          {(data?.institutional_flows?.length ?? 0) > 0 && (
            <div className="terminal-card p-5 space-y-3">
              <div className="text-sm font-bold text-[var(--text-primary)]">近期三大法人買賣超明細（單位：整數張）</div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs num-mono text-left">
                  <thead className="text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                    <tr>
                      <th className="py-2 pr-3 font-sans">交易日期</th>
                      <th className="py-2 px-3 font-sans text-right">外資</th>
                      <th className="py-2 px-3 font-sans text-right">投信</th>
                      <th className="py-2 pl-3 font-sans text-right">三大法人合計</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]/50">
                    {[...(data?.institutional_flows ?? [])]
                      .slice(-8)
                      .reverse()
                      .map((f) => (
                        <tr key={f.date}>
                          <td className="py-2 pr-3 text-slate-300">{f.date}</td>
                          <td
                            className={`py-2 px-3 text-right ${
                              Math.round(f.foreign_lots) > 0
                                ? "mkt-up-text"
                                : Math.round(f.foreign_lots) < 0
                                  ? "mkt-down-text"
                                  : "text-slate-400"
                            }`}
                          >
                            {formatSignedInt(Math.round(f.foreign_lots))} 張
                          </td>
                          <td
                            className={`py-2 px-3 text-right ${
                              Math.round(f.trust_lots) > 0
                                ? "mkt-up-text"
                                : Math.round(f.trust_lots) < 0
                                  ? "mkt-down-text"
                                  : "text-slate-400"
                            }`}
                          >
                            {formatSignedInt(Math.round(f.trust_lots))} 張
                          </td>
                          <td
                            className={`py-2 pl-3 text-right font-bold ${
                              Math.round(f.total_lots) > 0
                                ? "mkt-up-text"
                                : Math.round(f.total_lots) < 0
                                  ? "mkt-down-text"
                                  : "text-slate-300"
                            }`}
                          >
                            {formatSignedInt(Math.round(f.total_lots))} 張
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* ==================== TAB 3: FUNDAMENTALS & UNIFIED TIMELINE ==================== */}
      {activeTab === "FUNDAMENTALS" && (
        <section className="terminal-card p-5 space-y-4 anim-card-enter">
          {timelineProfile ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm sm:text-base font-extrabold text-[var(--text-primary)]">
                    {timelineProfile.asset_type === "ETF"
                      ? "ETF 體質與風險摘要"
                      : "個股體質、歷史報酬與風險指標"}
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    {sanitizeEngineerTextZh(timelineProfile.template_note_zh)}
                  </p>
                </div>
                {timelineProfile.asset_type === "ETF" && (
                  <Link
                    href={`/etf?symbol=${encodeURIComponent(timelineProfile.symbol)}`}
                    className="px-3 py-1.5 rounded-xl bg-slate-800/95 border border-teal-400/45 text-xs font-bold text-teal-300 inline-flex items-center gap-1"
                  >
                    前往 ETF 專屬研究中心 <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs num-mono">
                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">52 週高低區間</div>
                  <div className="font-extrabold text-[var(--text-primary)] mt-0.5">
                    {timelineProfile.profile.week_52_low != null
                      ? formatPrice(timelineProfile.profile.week_52_low, 2)
                      : "—"}{" "}
                    ~{" "}
                    {timelineProfile.profile.week_52_high != null
                      ? formatPrice(timelineProfile.profile.week_52_high, 2)
                      : "—"}
                  </div>
                  {timelineProfile.profile.week_52_percentile != null && (
                    <div className="text-[10.5px] text-teal-300 mt-0.5">
                      位階 {formatPrice(timelineProfile.profile.week_52_percentile, 1)}%
                    </div>
                  )}
                </div>

                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">近 3 個月含息報酬</div>
                  <div
                    className={`font-extrabold mt-0.5 ${
                      (timelineProfile.profile.ret_3m_pct ?? 0) >= 0 ? "mkt-up-text" : "mkt-down-text"
                    }`}
                  >
                    {timelineProfile.profile.ret_3m_pct != null
                      ? formatSignedPct(timelineProfile.profile.ret_3m_pct, 2)
                      : "—"}
                  </div>
                </div>

                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">近 1 年含息報酬</div>
                  <div
                    className={`font-extrabold mt-0.5 ${
                      (timelineProfile.profile.ret_1y_pct ?? 0) >= 0 ? "mkt-up-text" : "mkt-down-text"
                    }`}
                  >
                    {timelineProfile.profile.ret_1y_pct != null
                      ? formatSignedPct(timelineProfile.profile.ret_1y_pct, 2)
                      : "—"}
                  </div>
                </div>

                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">近 1 年最大回撤</div>
                  <div className="font-extrabold mkt-down-text mt-0.5">
                    {timelineProfile.profile.max_drawdown_1y_pct != null
                      ? `${formatPrice(timelineProfile.profile.max_drawdown_1y_pct, 2)}%`
                      : "—"}
                  </div>
                </div>

                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">
                    {timelineProfile.profile.major_400_pct != null ? "大戶持股 / 法人5日" : "法人近 5 日累計"}
                  </div>
                  <div className="font-extrabold text-[var(--text-primary)] mt-0.5">
                    {timelineProfile.profile.major_400_pct != null && (
                      <span className="mr-1.5">{formatPrice(timelineProfile.profile.major_400_pct, 1)}%</span>
                    )}
                    <span className="text-slate-300">
                      {timelineProfile.profile.inst_5d_net != null
                        ? `${formatSignedInt(Math.round(timelineProfile.profile.inst_5d_net))} 張`
                        : "—"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                      統一市場時間軸（歷史事實・當時正式預測・到期實際對帳）
                    </h3>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      嚴格區分事件發生時可取得資訊與事後對帳結果，確保零未來資訊洩漏。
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
                        className={`px-2.5 py-1 rounded-lg border font-semibold cursor-pointer transition ${
                          timelineFilter === k
                            ? "bg-slate-800/95 border-teal-400/45 text-teal-300"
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
                          ? "bg-teal-500/15 text-teal-200 border-teal-400/35"
                          : node.origin_tag === "MATURED_OUTCOME"
                            ? "bg-amber-500/15 text-amber-200 border-amber-400/35"
                            : "bg-slate-700/40 text-slate-200 border-slate-600/50";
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
                            <div className="font-bold text-[var(--text-primary)]">
                              {sanitizeEngineerTextZh(node.title_zh)}
                            </div>
                            {node.detail_zh && (
                              <div className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                                {sanitizeEngineerTextZh(node.detail_zh)}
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
            </>
          ) : (
            <SkeletonBlock className="h-48 w-full rounded-xl" />
          )}
        </section>
      )}
    </div>
  );
}
