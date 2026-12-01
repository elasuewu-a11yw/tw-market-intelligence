"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AlertTriangle, Sparkles, Star } from "lucide-react";
import { fetchApi, type MarketChartResponse } from "@/lib/api";
import { CandlestickMaChart } from "@/components/charts/CandlestickMaChart";
import { ForecastConeChart } from "@/components/charts/ForecastConeChart";
import { DualFlowBarChart } from "@/components/charts/DualFlowBarChart";
import { DualSmoothCurveChart } from "@/components/charts/DualSmoothCurveChart";
import { StateBadge } from "@/components/ui/StatePrimitives";
import { ActionBadge, ActionStanceCard } from "@/components/ui/ActionStanceCard";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";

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
  const { watchlist, toggleWatchlist, openAiWithPrompt } = useTerminalPreferences();

  const [timeframe, setTimeframe] = useState<string>("1Y");
  const [priceTrack, setPriceTrack] = useState<"split" | "tr" | "raw">("split");
  const [data, setData] = useState<MarketChartResponse | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    setNotFound(false);
    fetchApi<MarketChartResponse>(
      `/market/chart/${encodeURIComponent(rawSymbol)}?timeframe=${timeframe}`
    )
      .then(setData)
      .catch(() => setNotFound(true));
  }, [rawSymbol, timeframe]);

  if (notFound) {
    return (
      <div className="terminal-card p-6 space-y-3">
        <div className="text-sm font-semibold">找不到標的：{rawSymbol}</div>
        <Link
          href="/stock/0050"
          className="inline-block px-3 py-1.5 rounded-lg text-xs bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
        >
          返回 0050
        </Link>
      </div>
    );
  }

  const inst = data?.instrument;
  const q = data?.quote;
  const tech = data?.technical;
  const fac = data?.factors;
  const fc5 = (data?.forecasts ?? []).find((f) => f.horizon === "5D");
  const isStarred = inst ? watchlist.includes(inst.symbol) : false;

  return (
    <div className="space-y-4">
      {/* Header + 6 Technical & Forecast KPIs */}
      <section className="terminal-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="text-xl font-bold flex items-center gap-2">
              <span className="num-mono text-[var(--accent-cyan)]">
                {inst?.symbol ?? rawSymbol}
              </span>
              <span>{inst?.name_zh ?? "..."}</span>
            </h1>
            {q && (
              <div className="flex items-baseline gap-2 num-mono">
                <span className="text-xl font-extrabold">{q.price.toFixed(2)}</span>
                <span
                  className={`text-xs font-bold ${
                    (q.change_pct ?? 0) >= 0 ? "mkt-up-text" : "mkt-down-text"
                  }`}
                >
                  {(q.change_pct ?? 0) >= 0 ? "+" : ""}
                  {(q.change_pct ?? 0).toFixed(2)}%
                </span>
              </div>
            )}
            {inst && (
              <button
                type="button"
                onClick={() => toggleWatchlist(inst.symbol)}
                className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] cursor-pointer"
                aria-label="切換自選"
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    isStarred ? "fill-amber-400 text-amber-400" : "text-[var(--text-muted)]"
                  }`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                openAiWithPrompt(`${inst?.symbol ?? rawSymbol} 現在建議買入還是觀望？支撐與目標價在哪？`)
              }
              className="px-3 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500/15 to-purple-500/20 border border-[var(--border-strong)] text-xs font-bold text-[var(--accent-cyan)] inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90"
            >
              <Sparkles className="w-3.5 h-3.5" /> AI 量化診斷
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {data?.action_signal && (
              <ActionBadge
                code={data.action_signal.code}
                label={`AI 評級：${data.action_signal.label_zh}`}
              />
            )}
            {tech && (
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-[var(--accent-indigo-soft)] text-[var(--accent-indigo)] font-semibold">
                {REGIME_ZH[tech.market_regime] ?? tech.market_regime}
              </span>
            )}
            {inst && (
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                {inst.archetype_label}
              </span>
            )}
            <StateBadge code={q?.quality_state ?? "LOADING"} />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="terminal-subcard p-2.5">
            <div className="text-[10px] text-[var(--text-muted)]">5日後目標價 / 上漲機率</div>
            <div className="num-mono font-bold mt-0.5 text-[var(--accent-cyan)]">
              {fc5 ? `${fc5.center_price} (漲${fc5.prob_up_pct}%)` : "--"}
            </div>
          </div>
          <div className="terminal-subcard p-2.5">
            <div className="text-[10px] text-[var(--text-muted)]">AI 八面向總分</div>
            <div className="num-mono font-bold mt-0.5">
              {fac ? `${fac.composite_score > 0 ? "+" : ""}${fac.composite_score} 分` : "--"}
            </div>
          </div>
          <div className="terminal-subcard p-2.5">
            <div className="text-[10px] text-[var(--text-muted)]">短線強弱 (RSI / KD)</div>
            <div className="num-mono font-bold mt-0.5">
              {tech?.rsi14 ?? "--"} · {tech?.kd.k ?? "--"}/{tech?.kd.d ?? "--"}
            </div>
          </div>
          <div className="terminal-subcard p-2.5">
            <div className="text-[10px] text-[var(--text-muted)]">下方支撐 / 上方壓力</div>
            <div className="num-mono font-bold mt-0.5">
              {tech?.support_1 ?? "--"} / {tech?.resistance_1 ?? "--"}
            </div>
          </div>
          <div className="terminal-subcard p-2.5">
            <div className="text-[10px] text-[var(--text-muted)]">年線均價 (240日)</div>
            <div className="num-mono font-bold mt-0.5">
              {data?.latest_mas.MA240 ?? (
                <span className="text-amber-400 text-[11px]">新股未滿一年</span>
              )}
            </div>
          </div>
          <div className="terminal-subcard p-2.5">
            <div className="text-[10px] text-[var(--text-muted)]">股東人數 / 大戶持股</div>
            <div className="num-mono font-bold mt-0.5">
              {data?.tdcc
                ? `${(data.tdcc.total_holders / 10000).toFixed(1)}萬人 · ${data.tdcc.whale_400_pct}%`
                : "--"}
            </div>
          </div>
        </div>

        {(inst?.data_sufficiency_note || (data?.corporate_actions?.length ?? 0) > 0) && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {inst?.data_sufficiency_note && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/12 border border-amber-500/30 text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                歷史樣本充足度閘門：{inst.data_sufficiency_note}
              </span>
            )}
            {(data?.corporate_actions ?? [])
              .filter((a) => a.type === "SPLIT")
              .map((sp) => (
                <span
                  key={sp.date}
                  className="num-mono px-2.5 py-1 rounded-md bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                >
                  分割紀錄 {sp.date} ({sp.split_ratio})
                </span>
              ))}
          </div>
        )}
      </section>

      {/* Action Signal & Structured Reasons Banner */}
      <ActionStanceCard
        symbol={inst?.symbol ?? rawSymbol}
        signal={data?.action_signal}
      />

      {/* Top Row: Candlestick+MA Chart + Multi-Horizon Forecast Cone */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section className="xl:col-span-7 terminal-card p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold">
              三軌歷史 K 線與均線 ({data?.total_history_bars ?? 0} 日K)
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="flex rounded-lg bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)] text-[10px]">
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
                    className={`px-2 py-0.5 rounded-md cursor-pointer ${
                      priceTrack === code
                        ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-semibold"
                        : "text-[var(--text-muted)]"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <div className="flex rounded-lg bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)] text-[11px] num-mono">
                {TIMEFRAMES.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setTimeframe(tf)}
                    className={`px-2 py-0.5 rounded-md cursor-pointer ${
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
          </div>

          <CandlestickMaChart
            bars={data?.series ?? []}
            visibleBarsCount={data?.visible_bars}
            height={320}
            showVolume
            showMAs
            priceTrack={priceTrack}
          />
        </section>

        <section className="xl:col-span-5 neon-gradient-card p-4 flex flex-col justify-between">
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="font-semibold">AI 未來多期限預測區間 (1D–20D)</span>
            <Link href="/forecast" className="text-[11px] text-[var(--accent-cyan)] hover:underline">
              詳細情境 →
            </Link>
          </div>
          <ForecastConeChart
            symbol={inst?.symbol ?? rawSymbol}
            historyBars={data?.series ?? []}
            forecasts={data?.forecasts ?? []}
            support1={tech?.support_1}
            resistance1={tech?.resistance_1}
            height={285}
          />
        </section>
      </div>

      {/* Bottom Visual Row: 8-Factor Bars + Institutional Flows + 60D Relative Curve */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="terminal-card p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold">正交八大因子評分 (-100~+100)</span>
            <span className="num-mono font-bold text-[var(--accent-cyan)]">
              總分 {fac?.composite_score ?? "--"}
            </span>
          </div>
          <div className="space-y-1.5">
            {(fac?.items ?? []).map((f) => {
              const pct = Math.min(50, Math.abs(f.score) / 2);
              return (
                <div key={f.factor_key} className="grid grid-cols-12 items-center gap-2 text-[11px]">
                  <span className="col-span-4 truncate text-[var(--text-secondary)]">
                    {f.factor_name_zh}
                  </span>
                  <div className="col-span-6 h-2 rounded-full bg-[var(--bg-surface-3)] relative overflow-hidden">
                    <div
                      style={{
                        width: `${pct}%`,
                        left: f.score >= 0 ? "50%" : `${50 - pct}%`,
                      }}
                      className={`absolute top-0 bottom-0 rounded-full ${
                        f.score >= 0 ? "bg-cyan-400" : "bg-purple-400"
                      }`}
                    />
                  </div>
                  <span className="col-span-2 text-right num-mono font-semibold">
                    {f.score > 0 ? "+" : ""}
                    {f.score}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <DualFlowBarChart
          flows={data?.institutional_flows ?? []}
          fallbackVolumes={data?.series}
        />

        <DualSmoothCurveChart
          symbol={inst?.symbol ?? rawSymbol}
          data={data?.relative_curve ?? []}
        />
      </div>
    </div>
  );
}
