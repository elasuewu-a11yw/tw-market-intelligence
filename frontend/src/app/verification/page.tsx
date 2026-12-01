"use client";

import React, { useEffect, useState } from "react";
import { CheckCheck } from "lucide-react";
import { fetchApi, type InstrumentItem } from "@/lib/api";
import { StateBadge } from "@/components/ui/StatePrimitives";

const HORIZONS = ["1D", "3D", "5D", "10D", "20D"] as const;
const WINDOWS = ["7D", "30D", "90D", "180D", "ALL"] as const;

interface OosRecord {
  as_of_date: string;
  target_date: string;
  base_price: number;
  pred_center_price: number;
  actual_equiv_price: number;
  pred_ret_pct: number;
  actual_ret_pct: number;
  low_ret_pct: number;
  high_ret_pct: number;
  prob_up: number;
  prob_flat: number;
  prob_down: number;
  pred_dir: string;
  actual_dir: string;
  in_interval: boolean;
  regime: string;
}

interface OosMetrics {
  sample_count: number;
  effective_sample_count: number;
  dir_hit_rate_pct: number;
  baseline_ma_hit_rate_pct: number;
  three_class_accuracy_pct: number;
  balanced_accuracy_pct: number;
  macro_precision_pct: number;
  macro_recall_pct: number;
  macro_f1_pct: number;
  confusion_matrix: number[][];
  mae_pct: number;
  baseline_rw_mae_pct: number;
  rmse_pct: number;
  baseline_rw_rmse_pct: number;
  brier_score: number;
  baseline_brier_score: number;
  log_loss: number;
  interval_coverage_pct: number;
  mean_interval_width_pct: number;
  calibration_curve: Array<{
    bin: string;
    pred_prob_pct: number;
    observed_freq_pct: number | null;
    count: number;
  }>;
  regime_breakdown: Array<{
    regime: string;
    count: number;
    hit_rate_pct: number;
    mae_pct: number;
  }>;
}

interface VerificationSummaryResponse {
  symbol: string;
  horizon: string;
  window: string;
  model_version: string;
  oos_metrics: OosMetrics;
  oos_series: OosRecord[];
  live_ledger: {
    pending_count: number;
    verified_count: number;
    noon_benchmark_count: number;
    recent_verified: Array<{
      snapshot_id: number;
      symbol: string;
      horizon: string;
      target_date: string;
      predicted_return_pct: number;
      actual_return_pct: number;
      abs_error_pct: number;
      is_direction_hit: boolean;
      is_within_interval: boolean;
      attribution_note: string;
    }>;
    recent_pending: Array<{
      id: number;
      symbol: string;
      horizon: string;
      as_of_iso: string;
      target_time_iso: string;
      base_price: number;
      center_price: number;
      expected_return_pct: number;
      interval_low: number;
      interval_high: number;
      prob_up_pct: number;
      prob_flat_pct: number;
      prob_down_pct: number;
      verification_status: string;
    }>;
  };
}

export default function VerificationCenterPage() {
  const [tickers, setTickers] = useState<InstrumentItem[]>([]);
  const [trackTab, setTrackTab] = useState<"oos" | "live">("oos");
  const [symbol, setSymbol] = useState<string>("0050");
  const [horizon, setHorizon] = useState<string>("5D");
  const [windowRange, setWindowRange] = useState<string>("90D");
  const [summary, setSummary] = useState<VerificationSummaryResponse | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    fetchApi<{ items: InstrumentItem[] }>("/instruments")
      .then((res) => setTickers(res.items.filter((i) => i.is_initial_20 || i.is_custom)))
      .catch(() => setTickers([]));
  }, []);

  useEffect(() => {
    setHoverIdx(null);
    fetchApi<VerificationSummaryResponse>(
      `/verification/summary?symbol=${encodeURIComponent(symbol)}&horizon=${horizon}&window=${windowRange}`
    )
      .then(setSummary)
      .catch(() => null);
  }, [symbol, horizon, windowRange]);

  const m = summary?.oos_metrics;
  const recs = summary?.oos_series ?? [];
  const activeRec =
    hoverIdx !== null && recs[hoverIdx]
      ? recs[hoverIdx]
      : recs[recs.length - 1] ?? null;

  // Build SVG coordinates for Predicted Band & Center vs Actual Realized Return Curve
  const W = 1240;
  const H = 225;
  const padY = 18;
  const allVals = recs.flatMap((r) => [r.low_ret_pct, r.high_ret_pct, r.actual_ret_pct]);
  const minV = allVals.length ? Math.min(...allVals, -2) : -5;
  const maxV = allVals.length ? Math.max(...allVals, 2) : 5;
  const spanV = Math.max(1, maxV - minV);

  const toX = (i: number) =>
    recs.length <= 1 ? W / 2 : 12 + (i / (recs.length - 1)) * (W - 24);
  const toY = (v: number) =>
    padY + ((maxV - v) / spanV) * (H - padY * 2);

  const bandTop = recs.map((r, i) => `${toX(i).toFixed(1)},${toY(r.high_ret_pct).toFixed(1)}`);
  const bandBot = recs
    .slice()
    .reverse()
    .map((r, revIdx) => {
      const origIdx = recs.length - 1 - revIdx;
      return `${toX(origIdx).toFixed(1)},${toY(r.low_ret_pct).toFixed(1)}`;
    });
  const bandPolygon = [...bandTop, ...bandBot].join(" ");

  const predLine = recs
    .map((r, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(r.pred_ret_pct).toFixed(1)}`)
    .join(" ");
  const actLine = recs
    .map((r, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(r.actual_ret_pct).toFixed(1)}`)
    .join(" ");

  const cm = m?.confusion_matrix ?? [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const cmLabels = ["預測漲", "預測盤", "預測跌"];
  const actLabels = ["實際漲", "實際盤", "實際跌"];

  return (
    <div className="space-y-4">
      {/* Top Track Switcher + Filter Toolbar */}
      <section className="terminal-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 rounded-lg bg-[var(--bg-surface-2)] p-0.5 border border-[var(--border-subtle)] text-xs">
            <button
              type="button"
              onClick={() => setTrackTab("oos")}
              className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                trackTab === "oos"
                  ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              歷史樣本外驗證 (Purged Walk-Forward)
            </button>
            <button
              type="button"
              onClick={() => setTrackTab("live")}
              className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                trackTab === "live"
                  ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                  : "text-[var(--text-muted)]"
              }`}
            >
              上線即時不可變帳本 ({summary?.live_ledger.pending_count ?? 0} 待到期)
            </button>
          </div>

          <select
            aria-label="選擇驗證標的"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[var(--bg-surface-2)] border border-[var(--border-subtle)]"
          >
            {(tickers.length ? tickers : [{ symbol: "0050", name_zh: "元大台灣50" }]).map((t) => (
              <option key={t.symbol} value={t.symbol}>
                {t.symbol} {t.name_zh}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 num-mono text-xs">
          <div className="flex gap-1">
            {HORIZONS.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHorizon(h)}
                className={`px-2 py-1 rounded-md border cursor-pointer ${
                  horizon === h
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)] font-bold"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-muted)] border-[var(--border-subtle)]"
                }`}
              >
                {h}
              </button>
            ))}
          </div>

          <span className="text-[var(--border-subtle)]">|</span>

          <div className="flex gap-1">
            {WINDOWS.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWindowRange(w)}
                className={`px-2 py-1 rounded-md border cursor-pointer ${
                  windowRange === w
                    ? "bg-purple-500/20 text-purple-300 border-purple-400/50 font-bold"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-muted)] border-[var(--border-subtle)]"
                }`}
              >
                {w}
              </button>
            ))}
          </div>
        </div>
      </section>

      {trackTab === "oos" ? (
        <>
          {/* 6 Head-to-Head Model vs Baseline KPI Tiles */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 text-xs">
            <div className="terminal-card p-3">
              <div className="text-[10px] text-[var(--text-muted)]">方向命中率 (vs 均線基準)</div>
              <div className="num-mono text-base font-extrabold mt-0.5 text-[var(--accent-cyan)]">
                {m?.dir_hit_rate_pct ?? "--"}%{" "}
                <span className="text-[11px] font-normal text-[var(--text-muted)]">
                  / {m?.baseline_ma_hit_rate_pct ?? "--"}%
                </span>
              </div>
            </div>

            <div className="terminal-card p-3">
              <div className="text-[10px] text-[var(--text-muted)]">Balanced Acc / F1</div>
              <div className="num-mono text-base font-extrabold mt-0.5">
                {m?.balanced_accuracy_pct ?? "--"}%{" "}
                <span className="text-[11px] font-normal text-[var(--text-secondary)]">
                  / {m?.macro_f1_pct ?? "--"}%
                </span>
              </div>
            </div>

            <div className="terminal-card p-3">
              <div className="text-[10px] text-[var(--text-muted)]">MAE (vs Random Walk)</div>
              <div className="num-mono text-base font-extrabold mt-0.5">
                {m?.mae_pct ?? "--"}%{" "}
                <span className="text-[11px] font-normal text-[var(--text-muted)]">
                  / {m?.baseline_rw_mae_pct ?? "--"}%
                </span>
              </div>
            </div>

            <div className="terminal-card p-3">
              <div className="text-[10px] text-[var(--text-muted)]">RMSE (vs Random Walk)</div>
              <div className="num-mono text-base font-extrabold mt-0.5">
                {m?.rmse_pct ?? "--"}%{" "}
                <span className="text-[11px] font-normal text-[var(--text-muted)]">
                  / {m?.baseline_rw_rmse_pct ?? "--"}%
                </span>
              </div>
            </div>

            <div className="terminal-card p-3">
              <div className="text-[10px] text-[var(--text-muted)]">Brier Score (愈低愈優)</div>
              <div className="num-mono text-base font-extrabold mt-0.5 text-emerald-400">
                {m?.brier_score ?? "--"}{" "}
                <span className="text-[11px] font-normal text-[var(--text-muted)]">
                  / {m?.baseline_brier_score ?? "--"}
                </span>
              </div>
            </div>

            <div className="terminal-card p-3">
              <div className="text-[10px] text-[var(--text-muted)]">P10–P90 覆蓋率 (樣本數)</div>
              <div className="num-mono text-base font-extrabold mt-0.5">
                {m?.interval_coverage_pct ?? "--"}%{" "}
                <span className="text-[11px] font-normal text-[var(--text-muted)]">
                  (N={m?.sample_count ?? 0})
                </span>
              </div>
            </div>
          </div>

          {/* Interactive Predicted Band vs Realized Return Curve */}
          <section className="terminal-card p-4 space-y-2 select-none">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold flex items-center gap-1.5">
                <CheckCheck className="w-4 h-4 text-[var(--accent-cyan)]" />
                {symbol} ({horizon} · {windowRange}) 當時預測報酬區間 vs 真實後續報酬對照曲線
              </span>
              {activeRec && (
                <div className="flex flex-wrap items-center gap-2.5 num-mono text-[11px]">
                  <span className="text-[var(--text-muted)]">
                    {activeRec.as_of_date} → {activeRec.target_date}
                  </span>
                  <span className="text-cyan-400">
                    預測 {activeRec.pred_ret_pct > 0 ? "+" : ""}
                    {activeRec.pred_ret_pct}%
                  </span>
                  <span className="text-purple-400 font-bold">
                    真實 {activeRec.actual_ret_pct > 0 ? "+" : ""}
                    {activeRec.actual_ret_pct}%
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                      activeRec.in_interval
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-amber-500/15 text-amber-400"
                    }`}
                  >
                    {activeRec.in_interval ? "區間命中" : "超區間波動"}
                  </span>
                </div>
              )}
            </div>

            {recs.length >= 2 ? (
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="w-full h-[225px] block cursor-crosshair"
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                  setHoverIdx(Math.round(ratio * (recs.length - 1)));
                }}
                onMouseLeave={() => setHoverIdx(null)}
              >
                {/* Zero return baseline */}
                <line
                  x1={12}
                  y1={toY(0)}
                  x2={W - 12}
                  y2={toY(0)}
                  stroke="var(--border-subtle)"
                  strokeDasharray="3 3"
                />
                {/* Shaded P10-P90 Prediction Band */}
                <polygon points={bandPolygon} fill="rgba(34, 211, 238, 0.14)" />
                {/* Actual Realized Return Solid Curve */}
                <path d={actLine} fill="none" stroke="#c084fc" strokeWidth="2" />
                {/* Predicted Center Return Dashed Curve */}
                <path
                  d={predLine}
                  fill="none"
                  stroke="#22d3ee"
                  strokeWidth="2"
                  strokeDasharray="5 3"
                />

                {hoverIdx !== null && recs[hoverIdx] && (
                  <g>
                    <line
                      x1={toX(hoverIdx)}
                      y1={padY}
                      x2={toX(hoverIdx)}
                      y2={H - padY}
                      stroke="rgba(148,163,184,0.4)"
                    />
                    <circle
                      cx={toX(hoverIdx)}
                      cy={toY(recs[hoverIdx].pred_ret_pct)}
                      r={4}
                      fill="#22d3ee"
                    />
                    <circle
                      cx={toX(hoverIdx)}
                      cy={toY(recs[hoverIdx].actual_ret_pct)}
                      r={4}
                      fill="#c084fc"
                    />
                  </g>
                )}
              </svg>
            ) : (
              <div className="h-[200px] flex items-center justify-center text-xs text-[var(--text-muted)]">
                載入回測序列中...
              </div>
            )}
          </section>

          {/* Bottom 3 Visual Panels: Reliability Curve + 3x3 Confusion Matrix + Regime Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* 1. Probability Calibration Curve */}
            <div className="neon-gradient-card p-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">機率校準曲線 (Reliability Diagram)</span>
                <span className="num-mono text-[10px] text-[var(--text-muted)]">LogLoss {m?.log_loss ?? "--"}</span>
              </div>
              <svg viewBox="0 0 240 160" className="w-full h-[150px]">
                {/* Ideal 45-degree diagonal */}
                <line
                  x1={28}
                  y1={138}
                  x2={220}
                  y2={18}
                  stroke="var(--border-subtle)"
                  strokeDasharray="4 3"
                />
                {(m?.calibration_curve ?? [])
                  .filter((pt) => pt.observed_freq_pct !== null && pt.count > 0)
                  .map((pt) => {
                    const cx = 28 + (pt.pred_prob_pct / 100) * 192;
                    const cy = 138 - ((pt.observed_freq_pct ?? 0) / 100) * 120;
                    return (
                      <g key={pt.bin}>
                        <circle cx={cx} cy={cy} r={5} fill="#22d3ee" />
                        <text
                          x={cx}
                          y={cy - 8}
                          textAnchor="middle"
                          fontSize="9"
                          fill="var(--text-secondary)"
                          className="num-mono"
                        >
                          {pt.observed_freq_pct}%
                        </text>
                      </g>
                    );
                  })}
                <text x={124} y={154} textAnchor="middle" fontSize="9" fill="var(--text-muted)">
                  預測看漲機率 (%) vs 實際上漲頻率 (%)
                </text>
              </svg>
            </div>

            {/* 2. 3x3 Confusion Matrix */}
            <div className="terminal-card p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">三態分類混淆矩陣 (3x3)</span>
                <span className="num-mono text-[11px] text-[var(--accent-cyan)]">
                  獨立樣本 N_eff={m?.effective_sample_count ?? 0}
                </span>
              </div>
              <table className="w-full text-center border-collapse text-xs num-mono">
                <thead>
                  <tr>
                    <th className="p-1.5 text-[10px] text-[var(--text-muted)]">預測\實際</th>
                    {actLabels.map((al) => (
                      <th key={al} className="p-1.5 text-[10px] text-[var(--text-secondary)]">
                        {al}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {cm.map((row, rIdx) => (
                    <tr key={cmLabels[rIdx]}>
                      <td className="p-1.5 text-[10px] font-sans text-[var(--text-secondary)]">
                        {cmLabels[rIdx]}
                      </td>
                      {row.map((val, cIdx) => {
                        const diag = rIdx === cIdx;
                        return (
                          <td
                            key={`${rIdx}-${cIdx}`}
                            className={`p-2 rounded border border-[var(--bg-surface-1)] ${
                              diag
                                ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold"
                                : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"
                            }`}
                          >
                            {val}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* 3. Market Regime Performance */}
            <div className="terminal-card p-4 space-y-2.5">
              <div className="text-xs font-semibold">不同市場狀態下表現 (Regimes)</div>
              <div className="space-y-2">
                {(m?.regime_breakdown ?? []).map((rb) => (
                  <div key={rb.regime} className="terminal-subcard p-2.5 space-y-1">
                    <div className="flex items-center justify-between text-[11px] num-mono">
                      <span className="font-semibold">{rb.regime}</span>
                      <span className="text-[var(--accent-cyan)]">
                        命中 {rb.hit_rate_pct}% · MAE {rb.mae_pct}%
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[var(--bg-surface-3)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-purple-500"
                        style={{ width: `${Math.min(100, rb.hit_rate_pct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      ) : (
        /* LIVE IMMUTABLE LEDGER VIEW */
        <section className="terminal-card overflow-hidden">
          <div className="p-3.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold">
              正式上線後真實預測紀錄（Append-Only · 嚴格與歷史回測分離）
            </span>
            <span className="num-mono text-[11px] text-[var(--text-secondary)]">
              已到期對帳：{summary?.live_ledger.verified_count ?? 0} · 待收盤到期：
              {summary?.live_ledger.pending_count ?? 0}
            </span>
          </div>
          <div className="overflow-x-auto max-h-[460px]">
            <table className="w-full text-left border-collapse text-xs num-mono">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] text-[var(--text-muted)]">
                  <th className="py-2 px-3">ID</th>
                  <th className="py-2 px-3">標的 / 期限</th>
                  <th className="py-2 px-3">預測鎖定時間</th>
                  <th className="py-2 px-3">目標到期時間</th>
                  <th className="py-2 px-3 text-right">基準價</th>
                  <th className="py-2 px-3 text-right">中心預測價</th>
                  <th className="py-2 px-3 text-right">P10 ~ P90</th>
                  <th className="py-2 px-3 text-right">漲 / 盤 / 跌%</th>
                  <th className="py-2 px-3">驗證狀態</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] text-[11px]">
                {(summary?.live_ledger.recent_pending ?? []).map((p) => (
                  <tr key={p.id} className="hover:bg-[var(--bg-surface-2)]/60">
                    <td className="py-2 px-3 text-[var(--text-muted)]">#{p.id}</td>
                    <td className="py-2 px-3 font-bold text-[var(--accent-cyan)]">
                      {p.symbol} · {p.horizon}
                    </td>
                    <td className="py-2 px-3 text-[var(--text-secondary)]">
                      {p.as_of_iso.slice(0, 19).replace("T", " ")}
                    </td>
                    <td className="py-2 px-3 text-[var(--text-secondary)]">{p.target_time_iso}</td>
                    <td className="py-2 px-3 text-right">{p.base_price.toFixed(2)}</td>
                    <td className="py-2 px-3 text-right font-bold">
                      {p.center_price.toFixed(2)} ({p.expected_return_pct > 0 ? "+" : ""}
                      {p.expected_return_pct}%)
                    </td>
                    <td className="py-2 px-3 text-right text-[var(--text-secondary)]">
                      [{p.interval_low.toFixed(1)} ~ {p.interval_high.toFixed(1)}]
                    </td>
                    <td className="py-2 px-3 text-right">
                      {p.prob_up_pct}/{p.prob_flat_pct}/{p.prob_down_pct}
                    </td>
                    <td className="py-2 px-3">
                      <StateBadge
                        code={
                          p.verification_status === "VERIFIED"
                            ? "NORMAL"
                            : "PREDICTION_PENDING"
                        }
                        customLabel={
                          p.verification_status === "VERIFIED" ? "已驗證" : "待到期驗證"
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
