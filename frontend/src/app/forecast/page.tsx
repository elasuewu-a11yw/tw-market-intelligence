"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CheckCheck,
  ChevronDown,
  RefreshCw,
  Share2,
  ShieldAlert,
} from "lucide-react";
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

const QUICK_HORIZONS = ["1D", "5D", "20D"] as const;
const ALL_HORIZONS = ["1H", "TODAY_CLOSE", "NEXT_OPEN", "1D", "3D", "5D", "10D", "20D"] as const;
const HORIZON_ZH: Record<string, string> = {
  "1H": "1小時",
  TODAY_CLOSE: "今日收盤",
  NEXT_OPEN: "明日開盤",
  "1D": "1日後",
  "3D": "3日後",
  "5D": "5日後",
  "10D": "10日後",
  "20D": "20日後",
};

const BASELINE_LABELS_ZH: Record<string, string> = {
  B1_RANDOM_WALK_PCT: "隨機漫步基準 (猜 0%)",
  B2_HIST_DRIFT_PCT: "歷史平均漂移基準",
  B3_MOMENTUM_PCT: "近5日動能延續基準",
  B4_MA_CROSS_PCT: "20/60日均線趨勢基準",
  B5_HIST_UP_RATE_PCT: "歷史自然上漲率",
  B6_EWMA_SIGMA_PCT: "EWMA 期限波動率 (1σ)",
};

export default function ForecastCenterPage() {
  const [tickers, setTickers] = useState<InstrumentItem[]>([]);
  const [symbol, setSymbol] = useState("0050");
  const [horizon, setHorizon] = useState<string>("5D");
  const [showAllHorizons, setShowAllHorizons] = useState<boolean>(false);
  const [chartData, setChartData] = useState<MarketChartResponse | null>(null);
  const [recomputing, setRecomputing] = useState(false);

  const reqSeqRef = useRef(0);

  const loadSymbolForecast = async (sym: string, signal?: AbortSignal) => {
    const seq = ++reqSeqRef.current;
    const cacheKey = `chart:${sym}:6M:lite`;
    const cached = readSwrCache<MarketChartResponse>(cacheKey) ?? readSwrCache<MarketChartResponse>(`chart:${sym}:6M`);
    if (cached && seq === reqSeqRef.current) {
      setChartData(cached);
    }
    try {
      const res = await fetchApi<MarketChartResponse>(
        `/market/chart/${encodeURIComponent(sym)}?timeframe=6M&lite=1`,
        { signal }
      );
      if (seq === reqSeqRef.current) {
        setChartData(res);
        writeSwrCache(cacheKey, res);
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
    }
  };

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
    const controller = new AbortController();
    loadSymbolForecast(symbol, controller.signal);
    return () => controller.abort();
  }, [symbol]);

  const handleRecompute = async () => {
    try {
      setRecomputing(true);
      await fetchApi("/predictions/recompute", { method: "POST" });
      await loadSymbolForecast(symbol);
    } finally {
      setRecomputing(false);
    }
  };

  const forecasts = chartData?.forecasts ?? [];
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
      {/* Top Toolbar: Ticker + Quick Common Horizons (1D / 5D / 20D) + Expand All */}
      <section className="terminal-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="選擇預測標的"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="touch-target px-3 py-2 rounded-xl text-xs sm:text-sm font-bold bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
          >
            {(tickers.length ? tickers : [{ symbol: "0050", name_zh: "元大台灣50" }]).map((t) => (
              <option key={t.symbol} value={t.symbol}>
                {t.symbol} {t.name_zh}
              </option>
            ))}
          </select>

          {/* Quick Horizon Shortcuts */}
          <div className="flex flex-wrap items-center gap-1.5 num-mono text-xs">
            {(showAllHorizons ? ALL_HORIZONS : QUICK_HORIZONS).map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHorizon(h)}
                className={`touch-target px-3 py-1.5 rounded-xl border cursor-pointer transition ${
                  (activeFc?.horizon ?? horizon) === h
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)] font-bold"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                }`}
              >
                {HORIZON_ZH[h] ?? h}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setShowAllHorizons((v) => !v)}
              className="touch-target px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <span>{showAllHorizons ? "僅常用期限" : "全部8期限"}</span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAllHorizons ? "rotate-180" : ""}`} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeFc && (
            <StateBadge
              code="NORMAL"
              customLabel={
                activeFc.probability_tier === "OOS_CALIBRATED"
                  ? "歷史樣本外校正"
                  : "新股冷啟動收縮估算"
              }
            />
          )}
          <button
            type="button"
            onClick={handleRecompute}
            className="touch-target px-3 py-1.5 rounded-xl text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${recomputing ? "animate-spin text-cyan-400" : ""}`} />
            <span>重算快照</span>
          </button>
        </div>
      </section>

      {activeFc ? (
        <section className="neon-gradient-card p-4 sm:p-5 space-y-3.5 anim-card-enter">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base sm:text-lg font-extrabold">
                  <span className="num-mono text-[var(--accent-cyan)] mr-1.5">{symbol}</span>
                  {chartData?.instrument.name_zh ?? ""} · {HORIZON_ZH[activeFc.horizon] ?? activeFc.horizon}情境摘要
                </span>
                <span className="px-2.5 py-0.5 rounded-md bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] text-xs font-bold">
                  {activeFc.evidence_stance?.stance_zh ?? "依區間觀察"}
                </span>
              </div>
              <div className="num-mono text-xs text-[var(--text-muted)] flex flex-wrap gap-x-3 gap-y-1">
                <span>快照：{activeFc.public_id}</span>
                <span>發布：{String(activeFc.published_at_iso ?? activeFc.as_of_iso).slice(0, 16).replace("T", " ")}</span>
                <span className="text-[var(--accent-cyan)] font-bold">目標到期：{activeFc.target_time_iso}</span>
              </div>
            </div>

            {/* 1-Click Actions: Verify Same Symbol & Horizon + Open Shareable Snapshot */}
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/verification?symbol=${encodeURIComponent(symbol)}&horizon=${encodeURIComponent(
                  ["1D", "3D", "5D", "10D", "20D"].includes(activeFc.horizon) ? activeFc.horizon : "5D"
                )}`}
                className="touch-target px-3.5 py-2 rounded-xl bg-[var(--accent-cyan)] text-slate-950 text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5"
              >
                <CheckCheck className="w-4 h-4" />
                <span>驗證 {symbol} {activeFc.horizon} 歷史勝率</span>
              </Link>
              {activeFc.public_id && (
                <Link
                  href={`/snapshot/${encodeURIComponent(activeFc.public_id)}`}
                  className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
                >
                  <Share2 className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                  <span>原始快照網址</span>
                </Link>
              )}
            </div>
          </div>

          {/* 4 Explicitly Separated Core Quantities (VNext P3: Center Estimate vs Direction Prob vs Factor Score vs Action Rating) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="terminal-subcard p-3 space-y-1 border border-[var(--border-strong)]">
              <div className="text-[var(--accent-cyan)] font-semibold">1. 中心估計 (P50)</div>
              <div className="num-mono text-lg font-extrabold">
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
                由基準價 {activeFc.base_price.toFixed(2)} 重算一致
              </div>
            </div>

            <div className="terminal-subcard p-3 space-y-1">
              <div className="text-[var(--text-secondary)] font-semibold">
                2. 方向機率（盤整門檻 ±{activeFc.flat_threshold_pct}%）
              </div>
              <div className="num-mono font-bold text-sm">
                <span className="mkt-up-text">漲 {activeFc.prob_up_pct}%</span> · 盤 {activeFc.prob_flat_pct}% ·{" "}
                <span className="mkt-down-text">跌 {activeFc.prob_down_pct}%</span>
              </div>
              <div className="w-full h-2 rounded-full overflow-hidden flex bg-[var(--bg-surface-3)]">
                <div
                  style={{ width: `${activeFc.prob_up_pct}%`, backgroundColor: "var(--mkt-up)" }}
                  className="transition-all duration-700 ease-out"
                />
                <div
                  style={{ width: `${activeFc.prob_flat_pct}%`, backgroundColor: "var(--mkt-flat)" }}
                  className="transition-all duration-700 ease-out"
                />
                <div
                  style={{ width: `${activeFc.prob_down_pct}%`, backgroundColor: "var(--mkt-down)" }}
                  className="transition-all duration-700 ease-out"
                />
              </div>
            </div>

            <div className="terminal-subcard p-3 space-y-1">
              <div className="text-[var(--text-secondary)] font-semibold">3. 八因子綜合分數</div>
              <div className="num-mono text-lg font-extrabold">
                {activeFc.composite_factor_score > 0 ? "+" : ""}
                {activeFc.composite_factor_score.toFixed(1)} <span className="text-xs font-normal">/ ±100</span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                衡量當下多空背景，非直接勝率
              </div>
            </div>

            <div className="terminal-subcard p-3 space-y-1">
              <div className="text-[var(--text-secondary)] font-semibold">4. 綜合操作評級</div>
              <div className="pt-0.5">
                {chartData?.action_signal ? (
                  <ActionBadge
                    code={chartData.action_signal.code}
                    label={chartData.action_signal.label_zh}
                  />
                ) : (
                  <span className="text-[var(--text-muted)]">--</span>
                )}
              </div>
              <div className="num-mono text-[11px] text-[var(--text-muted)]">
                防守支撐 {chartData?.action_signal?.defense_support ?? chartData?.technical?.support_1 ?? "--"}
              </div>
            </div>
          </div>

          {/* 3 Quantile Scenarios (P10 / P50 / P90) + Risks & Invalidation */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
            <div className="lg:col-span-7 grid grid-cols-3 gap-2 num-mono text-center">
              <div className="terminal-subcard p-3">
                <div className="text-[11px] text-[var(--text-muted)]">悲觀下緣 (P10 分位)</div>
                <div className="text-base font-bold mkt-down-text mt-0.5">{activeFc.bear_price.toFixed(2)}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {activeFc.scenarios.bear?.expected_return_pct != null
                    ? `${activeFc.scenarios.bear.expected_return_pct}%`
                    : "—"}
                </div>
              </div>
              <div className="terminal-subcard p-3 border border-[var(--border-strong)]">
                <div className="text-[11px] text-[var(--accent-cyan)]">中心估計 (P50 中位)</div>
                <div className="text-base font-extrabold mt-0.5">{activeFc.center_price.toFixed(2)}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {recomputedCenterPct != null
                    ? `${Number(recomputedCenterPct) > 0 ? "+" : ""}${recomputedCenterPct}%`
                    : "—"}
                </div>
              </div>
              <div className="terminal-subcard p-3">
                <div className="text-[11px] text-[var(--text-muted)]">樂觀上緣 (P90 分位)</div>
                <div className="text-base font-bold mkt-up-text mt-0.5">{activeFc.bull_price.toFixed(2)}</div>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {activeFc.scenarios.bull?.expected_return_pct != null
                    ? `+${activeFc.scenarios.bull.expected_return_pct}%`
                    : "—"}
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 terminal-subcard p-3 space-y-1.5">
              <div className="text-[var(--text-secondary)]">
                <strong className="text-[var(--text-primary)]">證據說明：</strong>
                {activeFc.evidence_stance?.note_zh ?? activeFc.primary_drivers[0]}
              </div>
              <div className="text-amber-300 flex items-start gap-1.5">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  <strong>情境失效條件：</strong>
                  {activeFc.invalidation_triggers.join("；")}
                </span>
              </div>
            </div>
          </div>
        </section>
      ) : (
        <div className="terminal-card p-6 text-xs text-[var(--text-muted)]">載入預測情境摘要中…</div>
      )}

      {/* Forecast Cone Chart + Baseline Reference */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-8 terminal-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold">
              {symbol} 歷史收盤與 P10–P90 預估區間扇形圖（以基準價 {activeFc?.base_price.toFixed(2) ?? "--"} 起算）
            </span>
            <span className="num-mono text-[11px] text-[var(--text-muted)]">
              支撐 {chartData?.technical?.support_1 ?? "--"} · 壓力 {chartData?.technical?.resistance_1 ?? "--"}
            </span>
          </div>

          <ForecastConeChart
            symbol={symbol}
            historyBars={chartData?.series ?? []}
            forecasts={forecasts}
            support1={chartData?.technical?.support_1}
            resistance1={chartData?.technical?.resistance_1}
            height={385}
            selectedHorizon={horizon}
            onSelectHorizon={setHorizon}
          />
        </div>

        <section className="xl:col-span-4 terminal-card p-4 flex flex-col justify-between gap-3">
          <div className="space-y-2.5">
            <div className="text-xs font-bold">
              簡單基準對照（{activeFc?.horizon ?? "5D"}）
            </div>
            <div className="space-y-1.5 text-xs num-mono">
              {Object.entries(activeFc?.baselines ?? {}).map(([k, v]) => (
                <div
                  key={k}
                  className="terminal-subcard px-3 py-2 flex items-center justify-between gap-2"
                >
                  <span className="font-sans text-xs text-[var(--text-secondary)]">
                    {BASELINE_LABELS_ZH[k] ?? k}
                  </span>
                  <span className="font-bold text-[var(--text-primary)]">
                    {v > 0 && !k.includes("SIGMA") && !k.includes("UP_RATE") ? `+${v}%` : `${v}%`}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <Link
            href="/verification?tab=live"
            className="touch-target px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-bold flex items-center justify-between text-[var(--accent-cyan)]"
          >
            <span>查看公開預測帳本與匯出逐筆紀錄</span>
            <ArrowUpRight className="w-4 h-4" />
          </Link>
        </section>
      </div>
    </div>
  );
}
