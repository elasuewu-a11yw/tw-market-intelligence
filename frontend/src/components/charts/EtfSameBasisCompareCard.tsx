"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, AlertTriangle, Layers, Loader2, RefreshCw } from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type EtfCompareResponse,
} from "@/lib/api";

function fmtNum(val: number | null | undefined, suffix = ""): string {
  if (val == null || Number.isNaN(val)) return "—";
  return `${val > 0 && suffix === "%" ? "+" : ""}${val.toFixed(2)}${suffix}`;
}

export function EtfSameBasisCompareCard() {
  const [symA, setSymA] = useState("0050");
  const [symB, setSymB] = useState("006208");
  const [data, setData] = useState<EtfCompareResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadCompare = useCallback(
    (a: string, b: string, signal?: AbortSignal) => {
      const key = `etf_cmp:${a}:${b}`;
      const cached = readSwrCache<EtfCompareResponse>(key);
      setError(null);
      if (cached) {
        setData(cached);
        setLoading(false);
      } else {
        setLoading(true);
      }
      fetchApi<EtfCompareResponse>(
        `/etf/compare?symbol_a=${encodeURIComponent(a)}&symbol_b=${encodeURIComponent(b)}`,
        { signal }
      )
        .then((res) => {
          setData(res);
          setError(null);
          writeSwrCache(key, res);
        })
        .catch((err) => {
          if ((err as Error).name === "AbortError") return;
          setError("無法取得 ETF 含息比較資料，請稍後重試。");
        })
        .finally(() => setLoading(false));
    },
    []
  );

  useEffect(() => {
    const controller = new AbortController();
    loadCompare(symA, symB, controller.signal);
    return () => controller.abort();
  }, [symA, symB, loadCompare]);

  const etfs = data?.supported_etfs ?? ["0050", "006208", "009816", "00981A", "00631L", "0056", "00878", "00919"];

  // Compute same-period return spread in percentage points (百分點)
  const curves = data?.curves ?? [];
  const lastCurvePt = curves.length > 0 ? curves[curves.length - 1] : null;
  const computedSpread60dPp =
    data?.overlap_summary.spread_60d_pp ??
    (lastCurvePt && data
      ? Number((Number(lastCurvePt[data.etf_a.symbol] ?? 0) - Number(lastCurvePt[data.etf_b.symbol] ?? 0)).toFixed(2))
      : null);

  // SVG chart coordinates for common-base total return comparison
  const W = 760;
  const H = 170;
  const padX = 16;
  const padY = 18;
  const valsA = data ? curves.map((c) => Number(c[data.etf_a.symbol] ?? 0)) : [];
  const valsB = data ? curves.map((c) => Number(c[data.etf_b.symbol] ?? 0)) : [];
  const allVals = [...valsA, ...valsB, 0];
  const minV = allVals.length ? Math.min(...allVals) - 0.5 : -5;
  const maxV = allVals.length ? Math.max(...allVals) + 0.5 : 5;
  const spanV = Math.max(1, maxV - minV);
  const toX = (i: number) =>
    curves.length <= 1 ? W / 2 : padX + (i / (curves.length - 1)) * (W - padX * 2);
  const toY = (v: number) => padY + ((maxV - v) / spanV) * (H - padY * 2);

  const pathA = valsA.map((v, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(v).toFixed(1)}`).join(" ");
  const pathB = valsB.map((v, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(v).toFixed(1)}`).join(" ");

  const liveQuotesMissing =
    data != null && data.etf_a.price == null && data.etf_b.price == null;

  return (
    <section className="terminal-card p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-purple-400" />
          <h2 className="text-sm sm:text-base font-bold">
            同口徑 ETF 含息比較（含息報酬 · 內扣費用 · 集中度 · 成分重疊）
          </h2>
        </div>

        <div className="flex items-center gap-2 text-xs num-mono">
          <select
            aria-label="選擇比較 ETF A"
            value={symA}
            onChange={(e) => setSymA(e.target.value)}
            className="touch-target px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-strong)] font-bold text-[var(--accent-cyan)]"
          >
            {etfs.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <span className="text-[var(--text-muted)]">vs</span>
          <select
            aria-label="選擇比較 ETF B"
            value={symB}
            onChange={(e) => setSymB(e.target.value)}
            className="touch-target px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-2)] border border-purple-400/50 font-bold text-purple-300"
          >
            {etfs.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && !data && (
        <div className="terminal-subcard p-4 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-cyan)]" />
          正在載入 {symA} 與 {symB} 的同基期含息比較資料…
        </div>
      )}

      {error && !data && (
        <div className="terminal-subcard p-4 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200 border border-rose-500/30 bg-rose-500/10">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => loadCompare(symA, symB)}
            className="px-3 py-1 rounded-lg bg-rose-500/20 text-rose-100 font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重試
          </button>
        </div>
      )}

      {data && (
        <>
          {/* Constituent Date & Return Basis Disclosure */}
          <div
            className={`px-3 py-2 rounded-lg text-xs flex flex-wrap items-center gap-2 ${
              data.constituents_date_mismatch
                ? "bg-amber-500/12 border border-amber-500/35 text-amber-300"
                : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"
            }`}
          >
            {data.constituents_date_mismatch && <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>
              {data.constituents_date_note_zh} · 共同交易日：{data.common_period.common_trading_days} 日（
              {data.common_period.start_date_60d ?? "—"} ~ {data.common_period.end_date ?? "—"}）
            </span>
          </div>

          {liveQuotesMissing && (
            <div className="px-3 py-2 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
              即時報價目前暫不可用，以下仍完整保留歷史含息報酬與成分股結構比較（即時折溢價標示為 —）。
            </div>
          )}

          {/* Common-Base Total-Return Chart + Explicit Spread in Percentage Points (百分點) */}
          <div className="terminal-subcard p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-bold text-[var(--text-primary)]">同基期含息累積報酬走勢（起點 = 0.0%）</span>
                <span className="inline-flex items-center gap-1.5 num-mono text-[var(--accent-cyan)]">
                  <span className="w-2.5 h-0.5 bg-cyan-400 inline-block" /> {data.etf_a.symbol}
                </span>
                <span className="inline-flex items-center gap-1.5 num-mono text-purple-300">
                  <span className="w-2.5 h-0.5 bg-purple-400 inline-block border-t border-dashed" /> {data.etf_b.symbol}
                </span>
              </div>
              <span className="num-mono text-xs font-bold text-[var(--accent-cyan)]">
                {computedSpread60dPp != null
                  ? `同期間報酬差距：${data.etf_a.symbol} 較 ${data.etf_b.symbol} ${computedSpread60dPp >= 0 ? "+" : ""}${computedSpread60dPp.toFixed(2)} 個百分點`
                  : "同期間報酬差距：—"}
              </span>
            </div>

            {curves.length >= 2 ? (
              <div className="w-full overflow-x-auto">
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[320px] h-[155px]">
                  <line
                    x1={padX}
                    y1={toY(0)}
                    x2={W - padX}
                    y2={toY(0)}
                    stroke="rgba(148,163,184,0.28)"
                    strokeDasharray="4 4"
                  />
                  <path d={pathA} fill="none" stroke="#22d3ee" strokeWidth="2.2" />
                  <path d={pathB} fill="none" stroke="#c084fc" strokeWidth="2" strokeDasharray="5 3" />
                </svg>
              </div>
            ) : (
              <div className="text-xs text-[var(--text-muted)] py-4 text-center">
                共同交易日歷史資料不足，暫無法繪製同基期比較曲線。
              </div>
            )}

            {data.overlap_summary.spread_summary_zh && (
              <div className="text-xs text-[var(--text-secondary)]">
                {data.overlap_summary.spread_summary_zh}
              </div>
            )}
          </div>

          {/* 3 Summary Highlight Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs num-mono">
            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">前十大成分重疊權重</div>
              <div className="text-lg font-extrabold text-[var(--accent-cyan)] mt-0.5">
                {data.overlap_summary.top10_overlap_weight_pct}%
              </div>
              <div className="font-sans text-[11px] text-[var(--text-secondary)]">
                共同持有 {data.overlap_summary.shared_top10_count} 檔前十大成分股
              </div>
            </div>

            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">年化總費用率（經理＋保管）</div>
              <div className="text-base font-extrabold mt-0.5">
                {data.etf_a.symbol} {data.etf_a.total_expense_ratio_pct}% vs {data.etf_b.symbol}{" "}
                {data.etf_b.total_expense_ratio_pct}%
              </div>
              <div className="font-sans text-[11px] text-[var(--text-secondary)]">
                費率差 {data.overlap_summary.expense_diff_bps > 0 ? "+" : ""}
                {data.overlap_summary.expense_diff_bps} bps
              </div>
            </div>

            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">同期間含息報酬（60 日 / 1 年）</div>
              <div className="text-sm font-bold mt-1 space-y-0.5">
                <div className="text-[var(--accent-cyan)]">
                  {data.etf_a.symbol}：{fmtNum(data.etf_a.tr_ret_60d_pct, "%")} / {fmtNum(data.etf_a.tr_ret_1y_pct, "%")}
                </div>
                <div className="text-purple-300">
                  {data.etf_b.symbol}：{fmtNum(data.etf_b.tr_ret_60d_pct, "%")} / {fmtNum(data.etf_b.tr_ret_1y_pct, "%")}
                </div>
              </div>
            </div>
          </div>

          {/* Side-by-Side Core Specs + Top 10 Holdings Overlap Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
            <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[data.etf_a, data.etf_b].map((side, idx) => (
                <div key={side.symbol} className="terminal-subcard p-3 space-y-1.5">
                  <Link
                    href={`/stock/${encodeURIComponent(side.symbol)}`}
                    className={`num-mono font-extrabold text-sm hover:underline ${
                      idx === 0 ? "text-[var(--accent-cyan)]" : "text-purple-300"
                    }`}
                  >
                    {side.symbol} {side.name_zh}
                  </Link>
                  <div className="text-[11px] text-[var(--text-muted)]">{side.tracking_index_zh}</div>
                  <div className="space-y-1 pt-1 border-t border-[var(--border-subtle)] num-mono">
                    <div className="flex justify-between gap-2">
                      <span className="font-sans text-[var(--text-muted)]">現價 / 折溢價</span>
                      <span>
                        {side.price != null ? side.price.toFixed(2) : "—"} (
                        {side.etf_premium_discount_pct != null ? `${side.etf_premium_discount_pct.toFixed(2)}%` : "—"})
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="font-sans text-[var(--text-muted)]">前十大集中度</span>
                      <strong>{side.top10_concentration_pct}%</strong>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="font-sans text-[var(--text-muted)]">成分揭露基準日</span>
                      <span>{side.constituents_as_of_date}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="font-sans text-[var(--text-muted)]">配息頻率</span>
                      <span className="font-sans">{side.dividend_freq_zh}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="lg:col-span-7 terminal-subcard p-3 overflow-x-auto">
              <div className="font-bold mb-2">前十大成分股權重重疊對照</div>
              <table className="w-full min-w-[300px] text-left border-collapse num-mono text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)] font-sans">
                    <th className="py-1">成分股</th>
                    <th className="py-1 text-right">{data.etf_a.symbol} 權重</th>
                    <th className="py-1 text-right">{data.etf_b.symbol} 權重</th>
                    <th className="py-1 text-right">差異</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {data.holdings_comparison.slice(0, 8).map((row) => (
                    <tr key={row.symbol}>
                      <td className="py-1.5">
                        <Link
                          href={`/stock/${encodeURIComponent(row.symbol)}`}
                          className="hover:underline"
                        >
                          <strong className="text-[var(--accent-cyan)] mr-1">{row.symbol}</strong>
                          <span className="font-sans text-[var(--text-secondary)]">{row.name_zh}</span>
                        </Link>
                      </td>
                      <td className="py-1.5 text-right">{row.weight_a_pct.toFixed(1)}%</td>
                      <td className="py-1.5 text-right">{row.weight_b_pct.toFixed(1)}%</td>
                      <td className="py-1.5 text-right text-[var(--text-muted)]">
                        {row.diff_pct > 0 ? "+" : ""}
                        {row.diff_pct.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
