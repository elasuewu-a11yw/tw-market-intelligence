"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  ArrowUpRight,
  Layers,
  PieChart,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type EtfCompareResponse,
  type StockTimelineProfileResponse,
} from "@/lib/api";

const DEFAULT_ETFS = [
  "0050",
  "006208",
  "00878",
  "0056",
  "00919",
  "00981A",
  "009816",
  "00631L",
  "00679B",
];

export default function EtfResearchCenterPage() {
  const [symA, setSymA] = useState<string>("0050");
  const [symB, setSymB] = useState<string>("006208");
  const [compareData, setCompareData] = useState<EtfCompareResponse | null>(null);
  const [profileData, setProfileData] = useState<StockTimelineProfileResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const qSym = sp.get("symbol")?.trim().toUpperCase();
    if (qSym) {
      setSymA(qSym);
      if (qSym === "006208") setSymB("0050");
    }
  }, []);

  useEffect(() => {
    let active = true;
    const key = `etf_center:${symA}:${symB}`;
    const cached = readSwrCache<EtfCompareResponse>(key);
    if (cached) {
      setCompareData(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }

    Promise.all([
      fetchApi<EtfCompareResponse>(
        `/etf/compare?sym_a=${encodeURIComponent(symA)}&sym_b=${encodeURIComponent(symB)}`
      ),
      fetchApi<StockTimelineProfileResponse>(
        `/stock/${encodeURIComponent(symA)}/timeline-and-profile`
      ),
    ])
      .then(([cmp, prof]) => {
        if (!active) return;
        setCompareData(cmp);
        setProfileData(prof);
        writeSwrCache(key, cmp);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [symA, symB]);

  const etfOptions = compareData?.supported_etfs?.length ? compareData.supported_etfs : DEFAULT_ETFS;
  const sideA = compareData?.etf_a;
  const sideB = compareData?.etf_b;

  return (
    <div className="space-y-4">
      {/* Header */}
      <section className="terminal-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-300">
              <Layers className="w-4 h-4" />
              <span>ETF 專屬研究中心</span>
            </div>
            <h1 className="text-lg sm:text-xl font-extrabold text-white mt-0.5">
              追蹤指數・即時折溢價・內扣費用與成分股穿透比較
            </h1>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              採用 ETF 專屬研究模板（追蹤指數、淨值折溢價、管理費＋保管費、前十大集中度與含息總報酬），不誤套個股本益比模型。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link
              href="/dividend?tab=xray"
              className="px-3 py-1.5 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 border border-teal-400/40 text-teal-200 font-bold inline-flex items-center gap-1"
            >
              <PieChart className="w-3.5 h-3.5" />
              <span>投資組合持股穿透</span>
            </Link>
            <Link
              href="/dividend?tab=pk"
              className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-[var(--text-primary)] font-bold inline-flex items-center gap-1"
            >
              <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
              <span>對決與時光機</span>
            </Link>
          </div>
        </div>

        {/* ETF Quick Selector */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--border-subtle)] text-xs">
          <span className="text-[var(--text-muted)] font-semibold">主研究 ETF：</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {etfOptions.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => setSymA(sym)}
                className={`px-2.5 py-1 rounded-lg border num-mono font-bold cursor-pointer transition ${
                  symA === sym
                    ? "bg-teal-500/20 border-teal-400/50 text-teal-200"
                    : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
                }`}
              >
                {sym}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 ml-auto">
            <ArrowLeftRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            <span className="text-[var(--text-muted)]">對照 ETF：</span>
            <select
              aria-label="選擇對照 ETF"
              value={symB}
              onChange={(e) => setSymB(e.target.value)}
              className="bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] rounded-xl px-2.5 py-1 text-xs num-mono text-white outline-none cursor-pointer"
            >
              {etfOptions.map((sym) => (
                <option key={sym} value={sym}>
                  {sym}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {loading && !sideA ? (
        <section className="terminal-card p-6 text-center text-xs text-[var(--text-muted)]">
          載入 ETF 結構資料與成分股清單中…
        </section>
      ) : sideA ? (
        <>
          {/* Primary ETF Structural KPIs */}
          <section className="terminal-card p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-white">
                  <span className="num-mono text-teal-300 mr-2">{sideA.symbol}</span>
                  {sideA.name_zh}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  發行商：{sideA.issuer_zh} ・ 追蹤指數：{sideA.tracking_index_zh} ・ 配息頻率：{sideA.dividend_freq_zh}
                </p>
              </div>
              <Link
                href={`/stock/${encodeURIComponent(sideA.symbol)}`}
                className="text-xs font-bold text-teal-300 hover:underline inline-flex items-center gap-1"
              >
                查看技術K線與 AI 預測 <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs num-mono">
              <div className="terminal-subcard p-3">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">市價 / 即時淨值</div>
                <div className="font-extrabold text-white mt-0.5">
                  {sideA.price != null ? sideA.price.toFixed(2) : "—"} /{" "}
                  {sideA.etf_inav != null ? sideA.etf_inav.toFixed(2) : "—"}
                </div>
                <div className="text-[10.5px] text-teal-300 mt-0.5">
                  折溢價{" "}
                  {sideA.etf_premium_discount_pct != null
                    ? `${sideA.etf_premium_discount_pct > 0 ? "+" : ""}${sideA.etf_premium_discount_pct.toFixed(2)}%`
                    : "—"}
                </div>
              </div>
              <div className="terminal-subcard p-3">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">總內扣費用率 (TER)</div>
                <div className="font-extrabold text-amber-200 mt-0.5">
                  {sideA.total_expense_ratio_pct.toFixed(2)}%
                </div>
                <div className="font-sans text-[10px] text-[var(--text-muted)] mt-0.5">
                  經理 {sideA.management_fee_pct.toFixed(2)}% + 保管 {sideA.custodian_fee_pct.toFixed(2)}%
                </div>
              </div>
              <div className="terminal-subcard p-3">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">前十大持股集中度</div>
                <div className="font-extrabold text-white mt-0.5">
                  {sideA.top10_concentration_pct.toFixed(1)}%
                </div>
                <div className="font-sans text-[10px] text-[var(--text-muted)] mt-0.5">
                  基準日 {sideA.constituents_as_of_date}
                </div>
              </div>
              <div className="terminal-subcard p-3">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">近 60 日含息報酬</div>
                <div className={`font-extrabold mt-0.5 ${(sideA.tr_ret_60d_pct ?? 0) >= 0 ? "mkt-up-text" : "mkt-down-text"}`}>
                  {sideA.tr_ret_60d_pct != null ? `${sideA.tr_ret_60d_pct > 0 ? "+" : ""}${sideA.tr_ret_60d_pct.toFixed(2)}%` : "—"}
                </div>
              </div>
              <div className="terminal-subcard p-3">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">近 1 年含息報酬</div>
                <div className={`font-extrabold mt-0.5 ${(sideA.tr_ret_1y_pct ?? 0) >= 0 ? "mkt-up-text" : "mkt-down-text"}`}>
                  {sideA.tr_ret_1y_pct != null ? `${sideA.tr_ret_1y_pct > 0 ? "+" : ""}${sideA.tr_ret_1y_pct.toFixed(2)}%` : "—"}
                </div>
              </div>
              <div className="terminal-subcard p-3">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">1Y 最大回撤 (MDD)</div>
                <div className="font-extrabold text-rose-300 mt-0.5">
                  {profileData?.profile.max_drawdown_1y_pct != null
                    ? `${profileData.profile.max_drawdown_1y_pct}%`
                    : "—"}
                </div>
              </div>
            </div>

            {/* Top 10 Constituents */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-white">前十大成分股權重明細</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                {sideA.top10_holdings.map((h, i) => (
                  <Link
                    key={h.symbol}
                    href={`/stock/${encodeURIComponent(h.symbol)}`}
                    className="terminal-subcard p-2.5 hover:border-teal-400/40 transition block"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-extrabold text-teal-300 num-mono">
                        #{i + 1} {h.symbol}
                      </span>
                      <span className="num-mono font-bold text-white">
                        {h.weight_pct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">
                      {h.name_zh}
                    </div>
                    <div className="h-1 rounded-full bg-[var(--bg-surface-3)] mt-1.5 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-teal-400"
                        style={{ width: `${Math.min(100, h.weight_pct * 1.6)}%` }}
                      />
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </section>

          {/* Fair Two-ETF Comparison & Overlap */}
          {sideB && compareData && (
            <section className="terminal-card p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-teal-300" />
                    <span>
                      同區間公平對比：{sideA.symbol} vs {sideB.symbol}
                    </span>
                  </h2>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    {compareData.common_period.return_basis_zh}（共同交易日 {compareData.common_period.common_trading_days} 日）
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs num-mono">
                  <span className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-teal-300 font-bold">
                    成分重疊 {compareData.overlap_summary.top10_overlap_weight_pct.toFixed(1)}%（共 {compareData.overlap_summary.shared_top10_count} 檔）
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-amber-200 font-bold">
                    費用差 {compareData.overlap_summary.expense_diff_bps} bps
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                    <tr>
                      <th className="py-2 pr-2">成分股</th>
                      <th className="py-2 px-2 text-right">{sideA.symbol} 權重</th>
                      <th className="py-2 px-2 text-right">{sideB.symbol} 權重</th>
                      <th className="py-2 pl-2 text-right">權重差異</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]/60 num-mono">
                    {compareData.holdings_comparison.slice(0, 12).map((row) => (
                      <tr key={row.symbol}>
                        <td className="py-2 pr-2 font-sans">
                          <span className="num-mono font-bold text-teal-300 mr-1.5">{row.symbol}</span>
                          <span className="text-[var(--text-secondary)]">{row.name_zh}</span>
                        </td>
                        <td className="py-2 px-2 text-right text-white">{row.weight_a_pct.toFixed(2)}%</td>
                        <td className="py-2 px-2 text-right text-white">{row.weight_b_pct.toFixed(2)}%</td>
                        <td
                          className={`py-2 pl-2 text-right font-bold ${
                            row.diff_pct > 0
                              ? "text-teal-300"
                              : row.diff_pct < 0
                                ? "text-amber-300"
                                : "text-[var(--text-muted)]"
                          }`}
                        >
                          {row.diff_pct > 0 ? `+${row.diff_pct.toFixed(2)}%` : `${row.diff_pct.toFixed(2)}%`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}
