"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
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
  type MarketChartResponse,
  type OnboardSymbolResponse,
  type PriceMoveAttributionResponse,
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
  const rawSymbol = decodeURIComponent(params.symbol ?? "0050");
  const { watchlist, toggleWatchlist, openAiWithPrompt, focusMode, toggleFocusMode } =
    useTerminalPreferences();

  const [timeframe, setTimeframe] = useState<string>("6M");
  const [priceTrack, setPriceTrack] = useState<"split" | "tr" | "raw">("split");
  const [selectedHorizon, setSelectedHorizon] = useState<string>("5D");
  const [data, setData] = useState<MarketChartResponse | null>(null);
  const [attribution, setAttribution] = useState<PriceMoveAttributionResponse | null>(null);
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

  return (
    <div className="space-y-4">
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
    </div>
  );
}
