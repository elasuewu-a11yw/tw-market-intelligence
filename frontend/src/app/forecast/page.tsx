"use client";

import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  fetchApi,
  type InstrumentItem,
  type MarketChartResponse,
} from "@/lib/api";
import { ForecastConeChart } from "@/components/charts/ForecastConeChart";
import { StateBadge } from "@/components/ui/StatePrimitives";
import { ActionBadge } from "@/components/ui/ActionStanceCard";

const HORIZONS = ["1H", "TODAY_CLOSE", "NEXT_OPEN", "1D", "3D", "5D", "10D", "20D"] as const;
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

export default function ForecastCenterPage() {
  const [tickers, setTickers] = useState<InstrumentItem[]>([]);
  const [symbol, setSymbol] = useState("0050");
  const [horizon, setHorizon] = useState<string>("5D");
  const [chartData, setChartData] = useState<MarketChartResponse | null>(null);
  const [recomputing, setRecomputing] = useState(false);

  const loadSymbolForecast = async (sym: string) => {
    try {
      const res = await fetchApi<MarketChartResponse>(
        `/market/chart/${encodeURIComponent(sym)}?timeframe=6M`
      );
      setChartData(res);
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    fetchApi<{ items: InstrumentItem[] }>("/instruments")
      .then((res) => setTickers(res.items.filter((i) => i.is_initial_20 || i.is_custom)))
      .catch(() => setTickers([]));
  }, []);

  useEffect(() => {
    loadSymbolForecast(symbol);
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

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <section className="terminal-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="選擇預測標的"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
          >
            {(tickers.length ? tickers : [{ symbol: "0050", name_zh: "元大台灣50" }]).map((t) => (
              <option key={t.symbol} value={t.symbol}>
                {t.symbol} {t.name_zh}
              </option>
            ))}
          </select>

          <div className="flex flex-wrap gap-1 num-mono text-xs">
            {HORIZONS.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHorizon(h)}
                className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                  horizon === h
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)] font-bold"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-muted)] border-[var(--border-subtle)]"
                }`}
              >
                {HORIZON_ZH[h] ?? h}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {chartData?.action_signal && (
            <ActionBadge
              code={chartData.action_signal.code}
              label={`AI 建議：${chartData.action_signal.label_zh}`}
            />
          )}
          {activeFc && (
            <StateBadge
              code="NORMAL"
              customLabel={
                activeFc.probability_tier === "OOS_CALIBRATED"
                  ? "經歷史驗證校正"
                  : "新股冷啟動估算"
              }
            />
          )}
          <button
            type="button"
            onClick={handleRecompute}
            className="px-2.5 py-1.5 rounded-lg text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${recomputing ? "animate-spin text-cyan-400" : ""}`} />
            重新計算預測
          </button>
        </div>
      </section>

      {/* Main Forecast Cone + Right Active Horizon Scenarios */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-8 terminal-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold">
              {symbol} {chartData?.instrument.name_zh ?? ""} · 過去真實股價與未來 1～20 日預估高低範圍
            </span>
            <span className="num-mono text-[11px] text-[var(--text-muted)]">
              下方支撐 {chartData?.technical?.support_1 ?? "--"} · 上方壓力{" "}
              {chartData?.technical?.resistance_1 ?? "--"}
            </span>
          </div>

          <ForecastConeChart
            symbol={symbol}
            historyBars={chartData?.series ?? []}
            forecasts={forecasts}
            support1={chartData?.technical?.support_1}
            resistance1={chartData?.technical?.resistance_1}
            height={305}
            selectedHorizon={horizon}
            onSelectHorizon={setHorizon}
          />
        </div>

        {/* Right Scenario & Drivers Card */}
        <div className="xl:col-span-4 neon-gradient-card p-4 flex flex-col justify-between gap-3">
          {activeFc ? (
            <>
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold">
                    {symbol} · {activeFc.horizon} 情境與機率結構
                  </div>
                  <div className="num-mono text-[10px] text-[var(--text-muted)] mt-0.5">
                    目標時間：{activeFc.target_time_iso}
                  </div>
                </div>
                <span className="num-mono text-xs px-2 py-0.5 rounded bg-[var(--bg-surface-2)] text-[var(--accent-cyan)] font-bold">
                  盤整門檻 ±{activeFc.flat_threshold_pct}%
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center num-mono text-xs">
                <div className="terminal-subcard p-2.5">
                  <div className="text-[10px] text-[var(--text-muted)]">樂觀高點</div>
                  <div className="font-bold mkt-up-text mt-0.5">{activeFc.bull_price.toFixed(2)}</div>
                  <div className="text-[10px] text-[var(--text-secondary)]">
                    +{activeFc.scenarios.bull?.expected_return_pct ?? 0}%
                  </div>
                </div>
                <div className="terminal-subcard p-2.5 border border-[var(--border-strong)]">
                  <div className="text-[10px] text-[var(--accent-cyan)]">最可能目標價</div>
                  <div className="font-extrabold text-sm mt-0.5">{activeFc.center_price.toFixed(2)}</div>
                  <div className="text-[10px] text-[var(--text-secondary)]">
                    {activeFc.expected_return_pct > 0 ? "+" : ""}
                    {activeFc.expected_return_pct}%
                  </div>
                </div>
                <div className="terminal-subcard p-2.5">
                  <div className="text-[10px] text-[var(--text-muted)]">保守低點</div>
                  <div className="font-bold mkt-down-text mt-0.5">{activeFc.bear_price.toFixed(2)}</div>
                  <div className="text-[10px] text-[var(--text-secondary)]">
                    {activeFc.scenarios.bear?.expected_return_pct ?? 0}%
                  </div>
                </div>
              </div>

              {/* Stacked Probability Bar */}
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] num-mono">
                  <span className="mkt-up-text font-semibold">上漲 {activeFc.prob_up_pct}%</span>
                  <span className="text-[var(--text-secondary)]">盤整 {activeFc.prob_flat_pct}%</span>
                  <span className="mkt-down-text font-semibold">下跌 {activeFc.prob_down_pct}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full overflow-hidden flex bg-[var(--bg-surface-3)]">
                  <div style={{ width: `${activeFc.prob_up_pct}%`, backgroundColor: "var(--mkt-up)" }} />
                  <div style={{ width: `${activeFc.prob_flat_pct}%`, backgroundColor: "var(--mkt-flat)" }} />
                  <div style={{ width: `${activeFc.prob_down_pct}%`, backgroundColor: "var(--mkt-down)" }} />
                </div>
              </div>

              <div className="space-y-1.5 text-[11px] text-[var(--text-secondary)] border-t border-[var(--border-subtle)] pt-2">
                <div className="truncate">
                  <strong className="text-[var(--text-primary)]">主因：</strong>
                  {activeFc.primary_drivers[0] ?? "--"}
                </div>
                <div className="truncate">
                  <strong className="text-[var(--text-primary)]">失效：</strong>
                  {activeFc.invalidation_triggers[0] ?? "--"}
                </div>
              </div>
            </>
          ) : (
            <div className="text-xs text-[var(--text-muted)]">載入預測快照中...</div>
          )}
        </div>
      </div>

      {/* All 8 Horizons Matrix + 6 Baseline Models Comparison */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section className="xl:col-span-8 terminal-card p-4 space-y-2.5">
          <div className="text-xs font-semibold">全期限預測總覽 (8 Horizons · 機率總和恆為 100%)</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {forecasts.map((f) => {
              const active = f.horizon === horizon;
              return (
                <button
                  key={f.horizon}
                  type="button"
                  onClick={() => setHorizon(f.horizon)}
                  className={`p-3 rounded-lg border text-left transition cursor-pointer space-y-1.5 ${
                    active
                      ? "border-[var(--border-strong)] bg-[var(--accent-cyan-soft)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface-2)]"
                  }`}
                >
                  <div className="flex items-center justify-between num-mono text-xs">
                    <span className="font-bold text-[var(--accent-cyan)]">{f.horizon}</span>
                    <span
                      className={`font-bold ${
                        f.direction === "UP"
                          ? "mkt-up-text"
                          : f.direction === "DOWN"
                            ? "mkt-down-text"
                            : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {f.expected_return_pct > 0 ? "+" : ""}
                      {f.expected_return_pct}%
                    </span>
                  </div>
                  <div className="num-mono text-sm font-extrabold">{f.center_price.toFixed(2)}</div>
                  <div className="w-full h-1.5 rounded-full overflow-hidden flex bg-[var(--bg-surface-3)]">
                    <div style={{ width: `${f.prob_up_pct}%`, backgroundColor: "var(--mkt-up)" }} />
                    <div style={{ width: `${f.prob_flat_pct}%`, backgroundColor: "var(--mkt-flat)" }} />
                    <div style={{ width: `${f.prob_down_pct}%`, backgroundColor: "var(--mkt-down)" }} />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="xl:col-span-4 terminal-card p-4 space-y-2.5">
          <div className="text-xs font-semibold">
            六大基準模型對照 ({activeFc?.horizon ?? "5D"})
          </div>
          <div className="space-y-1.5 text-xs num-mono">
            {Object.entries(activeFc?.baselines ?? {}).map(([k, v]) => (
              <div
                key={k}
                className="terminal-subcard px-3 py-1.5 flex items-center justify-between"
              >
                <span className="text-[11px] text-[var(--text-secondary)]">{k}</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {v > 0 && !k.includes("SIGMA") && !k.includes("UP_RATE") ? `+${v}%` : `${v}%`}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
