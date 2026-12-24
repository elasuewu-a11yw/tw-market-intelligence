"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCheck,
  ChevronDown,
  Info,
  Lock,
  Maximize2,
  Minimize2,
  RefreshCw,
  Share2,
  ShieldAlert,
  X,
} from "lucide-react";
import { formatPrice, sanitizeEngineerTextZh } from "@/lib/format";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type InstrumentItem,
  type MarketChartResponse,
} from "@/lib/api";
import { ForecastConeChart } from "@/components/charts/ForecastConeChart";
import { StateBadge } from "@/components/ui/StatePrimitives";
import { ActionBadge } from "@/components/ui/ActionStanceCard";
import { TermHint } from "@/components/ui/TermHint";
import {
  ChartLegend,
  FactorWaterfallBars,
  HorizonPicker,
  SkeletonBlock,
} from "@/components/ui/V3Primitives";

const ALL_HORIZONS = ["1H", "TODAY_CLOSE", "NEXT_OPEN", "1D", "3D", "5D", "10D", "20D"] as const;
const HORIZON_ZH: Record<string, string> = {
  "1H": "1小時",
  TODAY_CLOSE: "今日收盤",
  NEXT_OPEN: "明日開盤",
  "1D": "1 日",
  "3D": "3 日",
  "5D": "5 日",
  "10D": "10 日",
  "20D": "20 日",
};

const BASELINE_LABELS_ZH: Record<string, string> = {
  B1_RANDOM_WALK_PCT: "猜原地不動（0%）",
  B2_HIST_DRIFT_PCT: "歷史平均漲跌幅",
  B3_MOMENTUM_PCT: "近 5 日慣性延續",
  B4_MA_CROSS_PCT: "月季均線方向參考",
  B5_HIST_UP_RATE_PCT: "歷史自然上漲比例",
  B6_EWMA_SIGMA_PCT: "近期波動幅度估計",
  GLOBAL_RISK_INDEX: "國際風險溫度指數",
  GLOBAL_LEAD_RIDGE_PCT: "國際盤勢領先預估",
  LEARNED_SOX_SENS: "美股費半連動敏感度",
  CONFORMAL_Q10_Z: "下界風險校準係數",
  CONFORMAL_Q90_Z: "上界風險校準係數",
};

export default function ForecastCenterPage() {
  const { focusMode, toggleFocusMode } = useTerminalPreferences();
  const [tickers, setTickers] = useState<InstrumentItem[]>([]);
  const [symbol, setSymbol] = useState("0050");
  const [horizon, setHorizon] = useState<string>("5D");
  const [showSnapInfo, setShowSnapInfo] = useState<boolean>(false);
  const [showAllHorizons, setShowAllHorizons] = useState<boolean>(false);
  const [showMobileBaselines, setShowMobileBaselines] = useState<boolean>(false);
  const [chartData, setChartData] = useState<MarketChartResponse | null>(null);
  const [chartLoading, setChartLoading] = useState<boolean>(true);
  const [chartError, setChartError] = useState<string | null>(null);
  const [recomputing, setRecomputing] = useState<boolean>(false);
  const [isManualTrial, setIsManualTrial] = useState<boolean>(false);

  const reqSeqRef = useRef(0);

  // Honor ?symbol= & ?horizon= query parameters cleanly on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const qSym = sp.get("symbol")?.trim().toUpperCase();
    const qHor = sp.get("horizon")?.trim().toUpperCase();
    if (qSym) setSymbol(qSym);
    if (qHor && (ALL_HORIZONS as readonly string[]).includes(qHor)) {
      setHorizon(qHor);
    }
  }, []);

  // Keep URL query parameters synchronized for deep-linking (P0 3.4)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("horizon", horizon);
    window.history.replaceState({}, "", url.toString());
  }, [symbol, horizon]);

  const loadSymbolForecast = useCallback(async (sym: string, signal?: AbortSignal) => {
    const seq = ++reqSeqRef.current;
    const cacheKey = `chart:${sym}:6M:lite`;
    const cached =
      readSwrCache<MarketChartResponse>(cacheKey) ??
      readSwrCache<MarketChartResponse>(`chart:${sym}:6M`);
    if (cached && seq === reqSeqRef.current) {
      setChartData(cached);
      setChartLoading(false);
    } else {
      setChartData(null);
      setChartLoading(true);
    }
    setChartError(null);

    try {
      const res = await fetchApi<MarketChartResponse>(
        `/market/chart/${encodeURIComponent(sym)}?timeframe=6M&lite=1`,
        { signal }
      );
      if (seq === reqSeqRef.current) {
        setChartData(res);
        writeSwrCache(cacheKey, res);
        setChartLoading(false);
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      if (seq === reqSeqRef.current) {
        if (!cached) {
          setChartError(err instanceof Error ? err.message : "無法載入預測快照");
        }
        setChartLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const cachedIns = readSwrCache<{ items: InstrumentItem[] }>("instruments");
    if (cachedIns?.items) {
      setTickers(cachedIns.items.filter((i) => i.is_initial_20 || i.is_custom));
    }
    fetchApi<{ items: InstrumentItem[] }>("/instruments")
      .then((res) => {
        writeSwrCache("instruments", res);
        setTickers(res.items.filter((i) => i.is_initial_20 || i.is_custom));
      })
      .catch(() => {
        if (!cachedIns) setTickers([]);
      });
  }, []);

  useEffect(() => {
    setIsManualTrial(false);
    const controller = new AbortController();
    loadSymbolForecast(symbol, controller.signal);
    return () => controller.abort();
  }, [symbol, loadSymbolForecast]);

  const handleRecompute = async () => {
    try {
      setRecomputing(true);
      await fetchApi(`/predictions/trial-preview/${encodeURIComponent(symbol)}`, {
        method: "POST",
      });
      setIsManualTrial(true);
      await loadSymbolForecast(symbol);
    } finally {
      setRecomputing(false);
    }
  };

  const forecasts = chartData?.forecasts ?? [];
  const prevForecasts = chartData?.previous_forecasts ?? [];
  const activeFc =
    forecasts.find((f) => f.horizon === horizon) ??
    forecasts.find((f) => f.horizon === "5D") ??
    forecasts[0];

  const recomputedCenterPct =
    activeFc && activeFc.base_price > 0
      ? ((activeFc.center_price / activeFc.base_price - 1) * 100).toFixed(2)
      : null;

  return (
    <div className="space-y-4">
      {/* Top Toolbar: Ticker + Unified HorizonPicker + Formal vs Trial Snapshot Distinction */}
      <section className="terminal-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="選擇預測標的"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="touch-target px-3 py-2 rounded-xl text-xs sm:text-sm font-bold bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
          >
            {(tickers.length ? tickers : [{ symbol: "0050", name_zh: "元大台灣50" }]).map((t) => (
              <option key={t.symbol} value={t.symbol}>
                {t.symbol} {t.name_zh}
              </option>
            ))}
          </select>

          {!showAllHorizons ? (
            <HorizonPicker value={horizon} onChange={setHorizon} />
          ) : (
            <div className="flex flex-wrap items-center gap-1.5 num-mono text-xs">
              {ALL_HORIZONS.map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHorizon(h)}
                  className={`touch-target px-3 py-1.5 rounded-xl border cursor-pointer transition ${
                    (activeFc?.horizon ?? horizon) === h
                      ? "bg-teal-400/12 text-teal-300 border-teal-400/30 hover:bg-teal-400/20 font-semibold"
                      : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                  }`}
                >
                  {HORIZON_ZH[h] ?? h}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowAllHorizons((v) => !v)}
            className="touch-target px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs text-[var(--text-muted)] hover:text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <span>{showAllHorizons ? "常用三期限" : "展開全部 8 期限"}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${showAllHorizons ? "rotate-180" : ""}`}
            />
          </button>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar max-w-full pb-0.5 sm:flex-wrap">
          {activeFc && (
            <span
              className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                isManualTrial
                  ? "bg-amber-500/15 text-amber-200 border-amber-400/35"
                  : "bg-emerald-500/15 text-emerald-300 border-emerald-400/35"
              }`}
            >
              <Lock className="w-3 h-3 shrink-0" />
              <span>
                {isManualTrial ? "即時試算快照" : "正式鎖定快照"}
              </span>
            </span>
          )}
          <button
            type="button"
            onClick={toggleFocusMode}
            className={`shrink-0 whitespace-nowrap touch-target px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              focusMode
                ? "bg-teal-400 text-slate-950 border-teal-300"
                : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
            }`}
          >
            {focusMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span>{focusMode ? "退出專注" : "專注"}</span>
          </button>
          <button
            type="button"
            onClick={handleRecompute}
            disabled={recomputing}
            title="以最新盤中或收盤報價立即重新試算一次預測區間（有別於每日固定時段自動鎖定的正式對帳排程）"
            className="shrink-0 whitespace-nowrap touch-target px-3 py-1.5 rounded-xl text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-teal-400/45 inline-flex items-center gap-1.5 cursor-pointer font-bold text-teal-200"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${recomputing ? "animate-spin text-teal-300" : ""}`} />
            <span>{recomputing ? "試算中…" : "即時試算"}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSnapInfo((p) => !p)}
            className="shrink-0 whitespace-nowrap touch-target px-2.5 py-1.5 rounded-xl text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <Info className="w-3.5 h-3.5 text-teal-300" />
            <span>說明</span>
          </button>
        </div>
      </section>

      {/* Dismissible Explanation of Formal Scheduled Publish vs Instant Trial Recompute */}
      {showSnapInfo && (
        <div className="px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface-2)]/80 border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Info className="w-3.5 h-3.5 text-teal-300 shrink-0" />
            <span>
              <strong>快照機制說明：</strong>系統於每日排程自動產出並鎖定「正式預測快照」寫入公開帳本供到期對帳；點擊右上角「即時試算更新」則以當下最新報價立即重算參考區間。
            </span>
          </div>
          <button
            type="button"
            aria-label="關閉快照機制說明"
            onClick={() => setShowSnapInfo(false)}
            className="p-1 rounded-lg hover:bg-white/10 text-[var(--text-muted)] hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Strict 3-State Separation: Loading Skeleton vs Error vs Empty vs Active Data */}
      {chartLoading && !chartData ? (
        <section className="terminal-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <SkeletonBlock className="h-7 w-56" />
            <SkeletonBlock className="h-8 w-36" />
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <SkeletonBlock className="h-20 w-full" />
            <SkeletonBlock className="h-20 w-full" />
            <SkeletonBlock className="h-20 w-full" />
            <SkeletonBlock className="h-20 w-full" />
          </div>
          <SkeletonBlock className="h-80 w-full" />
        </section>
      ) : chartError && !chartData ? (
        <section className="terminal-card p-6 border-rose-500/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400" />
            <span>載入 {symbol} 預測資料失敗（{chartError}）</span>
          </div>
          <button
            type="button"
            onClick={() => loadSymbolForecast(symbol)}
            className="px-4 py-1.5 rounded-xl bg-teal-400 text-slate-950 text-xs font-extrabold cursor-pointer"
          >
            重新載入
          </button>
        </section>
      ) : !activeFc ? (
        <section className="terminal-card p-8 text-center space-y-3">
          <div className="text-base font-extrabold text-white">
            目前尚無 {symbol} 的已發布預測區間快照
          </div>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
            您可點擊上方「即時試算更新」立即觸發量化引擎計算，或先前往個股研究頁檢視歷史 K 線。
          </p>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleRecompute}
              className="px-4 py-2 rounded-xl bg-teal-400 text-slate-950 text-xs font-extrabold cursor-pointer"
            >
              立即執行試算
            </button>
            <Link
              href={`/stock/${encodeURIComponent(symbol)}`}
              className="px-4 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-bold text-white"
            >
              查看 {symbol} K 線研究 →
            </Link>
          </div>
        </section>
      ) : (
        <>
          {/* Active Forecast Summary Card */}
          <section className="terminal-card neon-gradient-card p-4 sm:p-5 space-y-3.5 anim-card-enter">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base sm:text-lg font-extrabold text-white">
                    <span className="num-mono text-teal-300 mr-1.5">{symbol}</span>
                    {chartData?.instrument.name_zh ?? ""} ·{" "}
                    {HORIZON_ZH[activeFc.horizon] ?? activeFc.horizon}白話預測結論
                  </span>
                  <span className="px-2.5 py-0.5 rounded-md bg-amber-500/15 text-amber-200 text-xs font-bold border border-amber-400/35">
                    {activeFc.evidence_stance?.stance_zh ?? "依區間觀察"}
                  </span>
                  <StateBadge
                    code="NORMAL"
                    customLabel={
                      activeFc.probability_tier === "OOS_CALIBRATED"
                        ? "歷史樣本外機率校正"
                        : "新股冷啟動收縮估算"
                    }
                  />
                </div>
                <div className="num-mono text-xs text-[var(--text-muted)] flex flex-wrap gap-x-3 gap-y-1">
                  <span>快照編號：{activeFc.public_id}</span>
                  <span>
                    發布時間：
                    {String(activeFc.published_at_iso ?? activeFc.as_of_iso)
                      .slice(0, 16)
                      .replace("T", " ")}
                  </span>
                  <span className="text-teal-300 font-bold">
                    目標到期：{activeFc.target_time_iso}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/verification?symbol=${encodeURIComponent(symbol)}&horizon=${encodeURIComponent(
                    ["1D", "3D", "5D", "10D", "20D"].includes(activeFc.horizon)
                      ? activeFc.horizon
                      : "5D"
                  )}`}
                  className="touch-target px-3.5 py-2 rounded-xl bg-teal-400/12 text-teal-300 border border-teal-400/30 hover:bg-teal-400/20 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition"
                >
                  <CheckCheck className="w-4 h-4" />
                  <span>
                    查驗 {symbol} {activeFc.horizon} 過往準確度
                  </span>
                </Link>
                {activeFc.public_id && (
                  <Link
                    href={`/snapshot/${encodeURIComponent(activeFc.public_id)}`}
                    className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
                  >
                    <Share2 className="w-3.5 h-3.5 text-teal-300" />
                    <span>不可竄改快照憑證</span>
                  </Link>
                )}
              </div>
            </div>

            {/* 4 Explicitly Separated Core Quantities */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="terminal-subcard p-3 space-y-1 border border-teal-400/35">
                <div className="text-teal-300 font-semibold">1. 預測中位數 (中心價)</div>
                <div className="num-mono text-lg font-extrabold text-white">
                  {activeFc.center_price.toFixed(2)}{" "}
                  <span
                    className={`text-xs ${
                      Number(recomputedCenterPct) > 0
                        ? "mkt-up-text"
                        : Number(recomputedCenterPct) < 0
                          ? "mkt-down-text"
                          : "text-[var(--text-secondary)]"
                    }`}
                  >
                    ({Number(recomputedCenterPct) > 0 ? "+" : ""}
                    {recomputedCenterPct}%)
                  </span>
                </div>
                <div className="num-mono text-[11px] text-[var(--text-muted)]">
                  以基準價 {activeFc.base_price.toFixed(2)} 起算
                </div>
              </div>

              <div className="terminal-subcard p-3 space-y-1">
                <div className="text-[var(--text-secondary)] font-semibold">
                  2. 上漲 / 盤整 / 下跌機率
                </div>
                <div className="num-mono font-bold text-sm">
                  <span className="mkt-up-text">漲 {activeFc.prob_up_pct}%</span> · 盤{" "}
                  {activeFc.prob_flat_pct}% ·{" "}
                  <span className="mkt-down-text">跌 {activeFc.prob_down_pct}%</span>
                </div>
                <div className="w-full h-2 rounded-full overflow-hidden flex bg-[var(--bg-surface-3)]">
                  <div
                    style={{ width: `${activeFc.prob_up_pct}%`, backgroundColor: "var(--mkt-up)" }}
                    className="transition-all duration-700 ease-out"
                  />
                  <div
                    style={{
                      width: `${activeFc.prob_flat_pct}%`,
                      backgroundColor: "var(--mkt-flat)",
                    }}
                    className="transition-all duration-700 ease-out"
                  />
                  <div
                    style={{
                      width: `${activeFc.prob_down_pct}%`,
                      backgroundColor: "var(--mkt-down)",
                    }}
                    className="transition-all duration-700 ease-out"
                  />
                </div>
              </div>

              <div className="terminal-subcard p-3 space-y-1">
                <div className="text-[var(--text-secondary)] font-semibold">
                  3. 八因子多空背景分
                </div>
                <div className="num-mono text-lg font-extrabold text-white">
                  {activeFc.composite_factor_score > 0 ? "+" : ""}
                  {activeFc.composite_factor_score.toFixed(1)}{" "}
                  <span className="text-xs font-normal text-[var(--text-muted)]">/ ±100</span>
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  綜合技術、籌碼與國際情勢（非直接勝率）
                </div>
              </div>

              <div className="terminal-subcard p-3 space-y-1">
                <div className="text-[var(--text-secondary)] font-semibold">4. 綜合觀察立場</div>
                <div className="pt-0.5">
                  {chartData?.action_signal ? (
                    <ActionBadge
                      code={chartData.action_signal.code}
                      label={chartData.action_signal.label_zh}
                      expectedReturnPct={activeFc.expected_return_pct}
                      evidenceNoteZh={activeFc.evidence_stance?.stance_zh}
                    />
                  ) : (
                    <span className="text-[var(--text-muted)]">—</span>
                  )}
                </div>
                <div className="num-mono text-[11px] text-[var(--text-muted)]">
                  關鍵支撐{" "}
                  {formatPrice(
                    chartData?.action_signal?.defense_support ?? chartData?.technical?.support_1,
                    2
                  )}
                </div>
              </div>
            </div>

            {/* 3 Quantile Scenarios + Horizontal Price Distribution Slider */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
              <div className="lg:col-span-7 terminal-subcard p-3.5 space-y-2.5 num-mono">
                <div className="flex items-center justify-between text-[11px] font-sans">
                  <span className="text-[var(--text-muted)]">
                    保守下界 (P10)
                  </span>
                  <span className="font-bold text-teal-300 inline-flex items-center gap-1">
                    未來 {activeFc.trading_days_ahead} 日價格分布區間
                    <TermHint term="p10_p90" />
                  </span>
                  <span className="text-[var(--text-muted)]">樂觀上界 (P90)</span>
                </div>
                <div className="relative h-2.5 rounded-full bg-[var(--bg-canvas)] overflow-hidden">
                  <div className="absolute inset-0 bg-gradient-to-r from-[#34d399]/35 via-[#a78bfa]/40 to-[#fb7185]/35" />
                  <div
                    style={{
                      left: `${Math.min(
                        94,
                        Math.max(
                          6,
                          activeFc.bull_price > activeFc.bear_price
                            ? ((activeFc.center_price - activeFc.bear_price) /
                                (activeFc.bull_price - activeFc.bear_price)) *
                                100
                            : 50
                        )
                      )}%`,
                    }}
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white ring-2 ring-[#a78bfa]"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <div className="text-sm sm:text-base font-bold mkt-down-text">
                      {activeFc.bear_price.toFixed(2)}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {activeFc.scenarios.bear?.expected_return_pct != null
                        ? `${activeFc.scenarios.bear.expected_return_pct}%`
                        : "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-sm sm:text-base font-extrabold text-white">
                      {activeFc.center_price.toFixed(2)}
                    </div>
                    <div className="text-[11px] text-teal-300">
                      中位數{" "}
                      {recomputedCenterPct != null
                        ? `${Number(recomputedCenterPct) > 0 ? "+" : ""}${recomputedCenterPct}%`
                        : "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-sm sm:text-base font-bold mkt-up-text">
                      {activeFc.bull_price.toFixed(2)}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {activeFc.scenarios.bull?.expected_return_pct != null
                        ? `+${activeFc.scenarios.bull.expected_return_pct}%`
                        : "—"}
                    </div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-5 terminal-subcard p-3 space-y-1.5">
                <div className="text-[var(--text-secondary)]">
                  <strong className="text-white">白話摘要：</strong>
                  {sanitizeEngineerTextZh(activeFc.evidence_stance?.note_zh ?? activeFc.primary_drivers[0])}
                </div>
                <div className="text-amber-300 flex items-start gap-1.5">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    <strong>風險與失效條件：</strong>
                    {sanitizeEngineerTextZh(activeFc.invalidation_triggers.join("；"))}
                  </span>
                </div>
              </div>
            </div>
          </section>

          {/* Forecast Cone Chart + Unified ChartLegend + Baseline Comparison */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
            <div className="xl:col-span-8 terminal-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-white">
                  {symbol} 歷史實際走勢與 80% 預估區間走勢圖
                </span>
                <span className="num-mono text-[11px] text-[var(--text-muted)]">
                  支撐 {formatPrice(chartData?.technical?.support_1, 2)} · 壓力{" "}
                  {formatPrice(chartData?.technical?.resistance_1, 2)}
                </span>
              </div>

              <ForecastConeChart
                symbol={symbol}
                historyBars={chartData?.series ?? []}
                forecasts={forecasts}
                support1={chartData?.technical?.support_1}
                resistance1={chartData?.technical?.resistance_1}
                height={360}
                selectedHorizon={horizon}
                onSelectHorizon={setHorizon}
                loading={chartLoading}
                hideStaticReadout
              />

              <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                <ChartLegend
                  showForecast
                  showSupportResistance={Boolean(
                    chartData?.technical?.support_1 || chartData?.technical?.resistance_1
                  )}
                />
                {prevForecasts.length > 0 && (
                  <span className="text-[11px] text-teal-300">
                    較上一版快照基準價變動：
                    {(() => {
                      const pf = prevForecasts.find((p) => p.horizon === activeFc.horizon);
                      if (!pf) return "無前版同期限快照";
                      const d = activeFc.expected_return_pct - pf.expected_return_pct;
                      return `預估報酬 ${d >= 0 ? "+" : ""}${d.toFixed(2)}%`;
                    })()}
                  </span>
                )}
              </div>
            </div>

            <section className="xl:col-span-4 terminal-card p-4 flex flex-col justify-between gap-3">
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowMobileBaselines((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 text-left xl:cursor-default cursor-pointer"
                >
                  <span className="text-xs font-bold text-white">
                    簡單基準對照（檢驗 AI 是否優於單純猜測 · {activeFc.horizon}）
                  </span>
                  <ChevronDown
                    className={`xl:hidden w-4 h-4 text-[var(--text-muted)] transition-transform ${
                      showMobileBaselines ? "rotate-180" : ""
                    }`}
                  />
                </button>
                <div className={`${showMobileBaselines ? "block" : "hidden xl:block"} space-y-1.5 text-xs num-mono`}>
                  <div className="terminal-subcard px-3 py-2 flex items-center justify-between gap-2 border border-teal-400/35 bg-teal-500/10">
                    <span className="font-sans text-xs font-extrabold text-teal-200">
                      AI 本次預估中位報酬
                    </span>
                    <span className="font-extrabold text-white">
                      {activeFc.expected_return_pct > 0 ? "+" : ""}
                      {activeFc.expected_return_pct.toFixed(2)}%
                    </span>
                  </div>
                  <div className="font-sans text-[11px] font-bold text-[var(--text-muted)] pt-1">
                    基準對照（報酬率與機率）
                  </div>
                  {Object.entries(activeFc.baselines ?? {})
                    .filter(([k, v]) => k.startsWith("B") && typeof v === "number" && Number.isFinite(v))
                    .map(([k, v]) => {
                      const nv = Number(v);
                      return (
                        <div
                          key={k}
                          className="terminal-subcard px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <span className="font-sans text-xs text-[var(--text-secondary)]">
                            {BASELINE_LABELS_ZH[k] ?? k}
                          </span>
                          <span className="font-bold text-white">
                            {nv > 0 && !k.includes("SIGMA") && !k.includes("UP_RATE")
                              ? `+${nv.toFixed(2)}%`
                              : `${nv.toFixed(2)}%`}
                          </span>
                        </div>
                      );
                    })}
                  <div className="font-sans text-[11px] font-bold text-[var(--text-muted)] pt-2">
                    模型內部風險與連動校準參數
                  </div>
                  {Object.entries(activeFc.baselines ?? {})
                    .filter(
                      ([k, v]) =>
                        !k.startsWith("B") &&
                        k !== "JM_STATE_CODE" &&
                        k !== "JM_STATE" &&
                        k !== "V6_REASON_TAGS_ZH" &&
                        v !== null &&
                        v !== undefined
                    )
                    .map(([k, v]) => {
                      let formattedVal: string;
                      if (typeof v === "boolean") {
                        formattedVal = v ? "已啟用（觀望）" : "未觸發（正常）";
                      } else if (typeof v === "number" && Number.isFinite(v)) {
                        formattedVal =
                          k === "GLOBAL_RISK_INDEX"
                            ? `${v.toFixed(0)} / 100`
                            : k === "CONFORMAL_Q10_Z" || k === "CONFORMAL_Q90_Z"
                              ? `${v > 0 ? "+" : ""}${v.toFixed(2)} σ`
                              : k === "LEARNED_SOX_SENS"
                                ? Math.abs(v) < 0.01
                                  ? "由總經因子涵蓋"
                                  : `${v.toFixed(2)}×`
                                : k === "JM_STRESS_PROB" || k === "V6_CPCV_PBO" || k === "V6_DSR_PROB"
                                  ? `${(v * 100).toFixed(1)}%`
                                  : k === "V6_RANK_IC" || k === "V6_QLIKE"
                                    ? v.toFixed(3)
                                    : `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
                      } else {
                        formattedVal = String(v);
                      }
                      const extraLabels: Record<string, string> = {
                        JM_STATE_ZH: "市場體制狀態",
                        JM_STRESS_PROB: "壓力體制機率",
                        META_ABSTAINED: "低信心觀望閘門",
                        V6_RANK_IC: "橫斷面排序相關 (RankIC)",
                        V6_QLIKE: "波動校準損失 (QLIKE)",
                        V6_CPCV_PBO: "過擬合機率 (CPCV PBO)",
                        V6_DSR_PROB: "統計顯著機率 (DSR)",
                      };
                      return (
                        <div
                          key={k}
                          className="terminal-subcard px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <span className="font-sans text-xs text-[var(--text-secondary)]">
                            {BASELINE_LABELS_ZH[k] ?? extraLabels[k] ?? k}
                          </span>
                          <span className="font-bold text-white">{formattedVal}</span>
                        </div>
                      );
                    })}
                </div>
              </div>

              <Link
                href="/verification?tab=live"
                className="touch-target px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-teal-400/45 text-xs font-bold flex items-center justify-between text-teal-300"
              >
                <span>查看公開預測帳本與匯出逐筆紀錄</span>
                <ArrowUpRight className="w-4 h-4" />
              </Link>
            </section>
          </div>

          {/* Positive & Negative Factor Contribution Waterfall */}
          {chartData?.factors?.items && chartData.factors.items.length > 0 && (
            <section className="terminal-card p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold text-white">
                  為什麼這樣預測？八大面向正負貢獻拆解
                </h2>
                <Link
                  href="/factors"
                  className="text-xs font-bold text-teal-300 hover:underline"
                >
                  八因子關聯度矩陣 →
                </Link>
              </div>
              <FactorWaterfallBars factors={chartData.factors.items} />
            </section>
          )}
        </>
      )}
    </div>
  );
}
