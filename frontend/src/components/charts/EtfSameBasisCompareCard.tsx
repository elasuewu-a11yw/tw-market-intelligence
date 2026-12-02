"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Layers } from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type EtfCompareResponse,
} from "@/lib/api";

export function EtfSameBasisCompareCard() {
  const [symA, setSymA] = useState("0050");
  const [symB, setSymB] = useState("006208");
  const [data, setData] = useState<EtfCompareResponse | null>(null);

  useEffect(() => {
    const key = `etf_cmp:${symA}:${symB}`;
    const cached = readSwrCache<EtfCompareResponse>(key);
    if (cached) setData(cached);
    fetchApi<EtfCompareResponse>(
      `/etf/compare?symbol_a=${encodeURIComponent(symA)}&symbol_b=${encodeURIComponent(symB)}`
    )
      .then((res) => {
        setData(res);
        writeSwrCache(key, res);
      })
      .catch(() => null);
  }, [symA, symB]);

  const etfs = data?.supported_etfs ?? ["0050", "006208", "009816", "00981A", "00631L", "0056", "00878", "00919"];

  return (
    <section className="terminal-card p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-purple-400" />
          <h2 className="text-sm sm:text-base font-bold">
            同口徑 ETF 結構比較（含息報酬 · 內扣費用 · 集中度 · 成分重疊）
          </h2>
        </div>

        <div className="flex items-center gap-2 text-xs num-mono">
          <select
            aria-label="選擇比較 ETF A"
            value={symA}
            onChange={(e) => setSymA(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-strong)] font-bold text-[var(--accent-cyan)]"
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
            className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-2)] border border-purple-400/50 font-bold text-purple-300"
          >
            {etfs.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {data && (
        <>
          {/* Explicit Constituent Date Mismatch Notice (VNext P5) */}
          <div
            className={`px-3 py-2 rounded-lg text-xs flex items-center gap-2 ${
              data.constituents_date_mismatch
                ? "bg-amber-500/12 border border-amber-500/35 text-amber-300"
                : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"
            }`}
          >
            {data.constituents_date_mismatch && <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>
              {data.constituents_date_note_zh} · 報酬口徑：{data.common_period.return_basis_zh}（基期{" "}
              {data.common_period.start_date_60d ?? "--"} ~ {data.common_period.end_date ?? "--"}）
            </span>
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
              <div className="font-sans text-[11px] text-[var(--text-muted)]">年化總費用率比較 (經理+保管)</div>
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
              <div className="font-sans text-[11px] text-[var(--text-muted)]">同期間含息報酬 (60D / 1Y)</div>
              <div className="text-sm font-bold mt-1 space-y-0.5">
                <div className="text-[var(--accent-cyan)]">
                  {data.etf_a.symbol}：{data.etf_a.tr_ret_60d_pct ?? "--"}% / {data.etf_a.tr_ret_1y_pct ?? "--"}%
                </div>
                <div className="text-purple-300">
                  {data.etf_b.symbol}：{data.etf_b.tr_ret_60d_pct ?? "--"}% / {data.etf_b.tr_ret_1y_pct ?? "--"}%
                </div>
              </div>
            </div>
          </div>

          {/* Side-by-Side Core Specs + Top 10 Holdings Overlap Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
            <div className="lg:col-span-5 grid grid-cols-2 gap-2.5">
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
                    <div className="flex justify-between">
                      <span className="font-sans text-[var(--text-muted)]">現價 / 折溢價</span>
                      <span>
                        {side.price?.toFixed(2) ?? "--"} ({side.etf_premium_discount_pct ?? "--"}%)
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-[var(--text-muted)]">前十大集中度</span>
                      <strong>{side.top10_concentration_pct}%</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-[var(--text-muted)]">成分基準日</span>
                      <span>{side.constituents_as_of_date}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-[var(--text-muted)]">配息頻率</span>
                      <span className="font-sans">{side.dividend_freq_zh}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="lg:col-span-7 terminal-subcard p-3 overflow-x-auto">
              <div className="font-bold mb-2">前十大成分股權重重疊對照</div>
              <table className="w-full text-left border-collapse num-mono text-xs">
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
