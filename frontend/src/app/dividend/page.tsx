"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  CalendarDays,
  CloudUpload,
  Coins,
  Download,
  Loader2,
  PiggyBank,
  Plus,
  Trash2,
  TrendingUp,
} from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type DcaBacktestResponse,
  type DividendFillResponse,
  type EtfOverlapResponse,
  type MarketOverviewResponse,
} from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";

const DCA_SYMBOLS = ["0050", "006208", "00878", "0056", "00919", "00981A", "2330", "2881", "2891"] as const;

export default function LongTermInvestorPage() {
  const {
    holdingsLedger,
    upsertHoldingPosition,
    removeHoldingPosition,
    syncCode,
    pushCloudSync,
    pullCloudSync,
  } = useTerminalPreferences();

  const [activeTab, setActiveTab] = useState<"dca" | "dividend" | "overlap" | "ledger">("dca");

  // 1) Dividend & Fill-Days State
  const [divData, setDivData] = useState<DividendFillResponse | null>(() =>
    readSwrCache<DividendFillResponse>("longterm_div_fill")
  );
  const [overview, setOverview] = useState<MarketOverviewResponse | null>(() =>
    readSwrCache<MarketOverviewResponse>("overview")
  );

  // 2) DCA Backtester State
  const [dcaSym, setDcaSym] = useState("0050");
  const [dcaMonthly, setDcaMonthly] = useState(10000);
  const [dcaPayDay, setDcaPayDay] = useState(6);
  const [dcaMonths, setDcaMonths] = useState(24);
  const [dcaRes, setDcaRes] = useState<DcaBacktestResponse | null>(null);
  const [dcaLoading, setDcaLoading] = useState(false);

  // 3) ETF Overlap & 10Y Fee Drag State
  const [etfA, setEtfA] = useState("0050");
  const [etfB, setEtfB] = useState("00878");
  const [ovlCapital, setOvlCapital] = useState(1000000);
  const [ovlData, setOvlData] = useState<EtfOverlapResponse | null>(null);

  // 4) Personal Cost & P&L Holdings Form + 6-Code Sync
  const [posSym, setPosSym] = useState("0050");
  const [posShares, setPosShares] = useState("1000");
  const [posCost, setPosCost] = useState("90.0");
  const [pullInput, setPullInput] = useState("");
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);

  useEffect(() => {
    fetchApi<DividendFillResponse>("/longterm/dividend-fill")
      .then((res) => {
        setDivData(res);
        writeSwrCache("longterm_div_fill", res);
      })
      .catch(() => null);
    fetchApi<MarketOverviewResponse>("/market/overview")
      .then((res) => {
        setOverview(res);
        writeSwrCache("overview", res);
      })
      .catch(() => null);
  }, []);

  const runDca = useCallback(async () => {
    setDcaLoading(true);
    try {
      const res = await fetchApi<DcaBacktestResponse>("/longterm/dca-backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: dcaSym,
          monthly_ntd: dcaMonthly,
          pay_day: dcaPayDay,
          months: dcaMonths,
        }),
      });
      setDcaRes(res);
    } catch {
      // Keep prior result
    } finally {
      setDcaLoading(false);
    }
  }, [dcaSym, dcaMonthly, dcaPayDay, dcaMonths]);

  useEffect(() => {
    runDca();
  }, [runDca]);

  useEffect(() => {
    fetchApi<EtfOverlapResponse>(
      `/longterm/etf-overlap?sym_a=${encodeURIComponent(etfA)}&sym_b=${encodeURIComponent(etfB)}&capital_ntd=${ovlCapital}&years=10`
    )
      .then(setOvlData)
      .catch(() => null);
  }, [etfA, etfB, ovlCapital]);

  // DCA SVG Curve Geometry
  const dcaSvg = useMemo(() => {
    const pts = dcaRes?.curve ?? [];
    if (pts.length < 2) return null;
    const W = 720;
    const H = 240;
    const padX = 16;
    const padY = 18;
    const vals = pts.flatMap((p) => [p.invested_ntd, p.price_only_ntd, p.total_return_ntd]);
    const minV = Math.min(...vals) * 0.96;
    const maxV = Math.max(...vals) * 1.03;
    const span = Math.max(1, maxV - minV);
    const toX = (i: number) => padX + (i / (pts.length - 1)) * (W - padX * 2);
    const toY = (v: number) => padY + ((maxV - v) / span) * (H - padY * 2);

    const invPath = pts
      .map((p, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)},${toY(p.invested_ntd).toFixed(1)}`)
      .join(" ");
    const poPath = pts
      .map((p, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)},${toY(p.price_only_ntd).toFixed(1)}`)
      .join(" ");
    const trPath = pts
      .map((p, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)},${toY(p.total_return_ntd).toFixed(1)}`)
      .join(" ");
    const trArea = `${trPath} L ${toX(pts.length - 1).toFixed(1)},${H - padY} L ${toX(0).toFixed(1)},${H - padY} Z`;
    return { W, H, invPath, poPath, trPath, trArea, first: pts[0].month, last: pts[pts.length - 1].month };
  }, [dcaRes]);

  // Live valuation for personal holdings ledger
  const quoteBySym = useMemo(() => {
    const map = new Map<string, { price: number; name_zh: string; yield_pct: number }>();
    for (const q of overview?.quotes ?? []) {
      if (typeof q.price === "number" && q.price > 0) {
        map.set(q.symbol, {
          price: q.price,
          name_zh: q.name_zh,
          yield_pct: q.dividend_yield_pct ?? 0,
        });
      }
    }
    for (const d of divData?.leaderboard ?? []) {
      const prev = map.get(d.symbol);
      map.set(d.symbol, {
        price: prev?.price ?? d.price,
        name_zh: d.name_zh,
        yield_pct: d.indicated_yield_pct ?? prev?.yield_pct ?? 0,
      });
    }
    return map;
  }, [overview, divData]);

  const portfolioSummary = useMemo(() => {
    const rows = holdingsLedger.map((h) => {
      const info = quoteBySym.get(h.symbol);
      const curPx = info?.price ?? h.avgCost;
      const cost = h.shares * h.avgCost;
      const mktVal = h.shares * curPx;
      const pnl = mktVal - cost;
      const pnlPct = cost > 0 ? (pnl / cost) * 100 : 0;
      const estDiv = mktVal * ((info?.yield_pct ?? 0) / 100);
      return {
        ...h,
        name_zh: info?.name_zh ?? h.symbol,
        curPx,
        cost,
        mktVal,
        pnl,
        pnlPct,
        estDiv,
      };
    });
    const totalCost = rows.reduce((s, r) => s + r.cost, 0);
    const totalValue = rows.reduce((s, r) => s + r.mktVal, 0);
    const estAnnualDiv = rows.reduce((s, r) => s + r.estDiv, 0);
    const totalPnl = totalValue - totalCost;
    const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;
    return { rows, totalCost, totalValue, totalPnl, totalPnlPct, estAnnualDiv };
  }, [holdingsLedger, quoteBySym]);

  return (
    <div className="space-y-4">
      {/* Header & 4-Tool Tab Switcher */}
      <section className="terminal-card p-4 flex flex-wrap items-center justify-between gap-3 anim-card-enter">
        <div className="space-y-0.5">
          <h1 className="text-base sm:text-lg font-extrabold flex items-center gap-2">
            <PiggyBank className="w-5 h-5 text-[var(--accent-cyan)]" />
            <span>長期存股與 ETF 複利配置專區</span>
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            定期定額真實含息回測、除權息填息天數、ETF 重疊度／內扣費用試算與個人存股損益帳本
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 bg-[var(--bg-surface-2)] p-1 rounded-xl border border-[var(--border-subtle)] text-xs">
          {(
            [
              ["dca", "定期定額回測", TrendingUp],
              ["dividend", "除權息與填息", CalendarDays],
              ["overlap", "ETF 重疊與費用", ArrowLeftRight],
              ["ledger", "存股損益帳本", Coins],
            ] as const
          ).map(([code, lbl, Icon]) => (
            <button
              key={code}
              type="button"
              onClick={() => setActiveTab(code)}
              className={`touch-target px-3 py-1.5 rounded-lg font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                activeTab === code
                  ? "bg-[var(--accent-cyan)] text-slate-950"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{lbl}</span>
            </button>
          ))}
        </div>
      </section>

      {/* TAB 1: DCA True Dividend-Reinvested Backtester */}
      {activeTab === "dca" && (
        <section className="terminal-card p-4 sm:p-5 space-y-4 anim-card-enter">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <label className="terminal-subcard p-2.5 space-y-1 block">
              <span className="text-[var(--text-muted)]">定期定額標的</span>
              <select
                value={dcaSym}
                onChange={(e) => setDcaSym(e.target.value)}
                className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono"
              >
                {DCA_SYMBOLS.map((s) => (
                  <option key={s} value={s}>
                    {s} {quoteBySym.get(s)?.name_zh ?? ""}
                  </option>
                ))}
              </select>
            </label>

            <label className="terminal-subcard p-2.5 space-y-1 block">
              <span className="text-[var(--text-muted)]">每月扣款金額 (NT$)</span>
              <select
                value={dcaMonthly}
                onChange={(e) => setDcaMonthly(Number(e.target.value))}
                className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono"
              >
                {[3000, 5000, 10000, 20000, 30000, 50000].map((v) => (
                  <option key={v} value={v}>
                    NT$ {v.toLocaleString()}
                  </option>
                ))}
              </select>
            </label>

            <label className="terminal-subcard p-2.5 space-y-1 block">
              <span className="text-[var(--text-muted)]">每月扣款日</span>
              <select
                value={dcaPayDay}
                onChange={(e) => setDcaPayDay(Number(e.target.value))}
                className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono"
              >
                {[1, 6, 16, 26].map((d) => (
                  <option key={d} value={d}>
                    每月 {d} 號（遇假日順延）
                  </option>
                ))}
              </select>
            </label>

            <label className="terminal-subcard p-2.5 space-y-1 block">
              <span className="text-[var(--text-muted)]">回測期數</span>
              <select
                value={dcaMonths}
                onChange={(e) => setDcaMonths(Number(e.target.value))}
                className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono"
              >
                <option value={12}>近 1 年（12 期）</option>
                <option value={24}>近 2 年（24 期）</option>
              </select>
            </label>
          </div>

          {dcaLoading && !dcaRes ? (
            <div className="h-56 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-cyan)]" />
              計算真實歷史定期定額含息報酬中…
            </div>
          ) : dcaRes && dcaRes.status === "OK" ? (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs num-mono">
                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">累積投入本金</div>
                  <div className="text-base sm:text-lg font-black mt-0.5">
                    NT$ {(dcaRes.total_invested_ntd ?? 0).toLocaleString()}
                  </div>
                  <div className="font-sans text-[11px] text-[var(--text-secondary)]">
                    共扣款 {dcaRes.executions_count} 期 · 累積 {dcaRes.accumulated_shares} 股
                  </div>
                </div>

                <div className="terminal-subcard p-3 border border-emerald-500/35">
                  <div className="font-sans text-[11px] text-emerald-300 font-bold">
                    股息再投入總市值
                  </div>
                  <div className="text-base sm:text-lg font-black text-emerald-300 mt-0.5">
                    NT$ {(dcaRes.total_return_value_ntd ?? 0).toLocaleString()}
                  </div>
                  <div className="font-sans text-[11px] text-[var(--text-secondary)]">
                    總報酬 {(dcaRes.total_return_pct ?? 0) >= 0 ? "+" : ""}
                    {dcaRes.total_return_pct}%
                  </div>
                </div>

                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--accent-cyan)]">股息複利多賺金額</div>
                  <div className="text-base sm:text-lg font-black text-[var(--accent-cyan)] mt-0.5">
                    +NT$ {(dcaRes.dividend_reinvest_gain_ntd ?? 0).toLocaleString()}
                  </div>
                  <div className="font-sans text-[11px] text-[var(--text-secondary)]">
                    不含息市值 NT$ {(dcaRes.price_only_value_ntd ?? 0).toLocaleString()}
                  </div>
                </div>

                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">年化內部報酬率 (IRR)</div>
                  <div
                    className={`text-base sm:text-lg font-black mt-0.5 ${
                      (dcaRes.annualized_irr_pct ?? 0) >= 0 ? "mkt-up-text" : "mkt-down-text"
                    }`}
                  >
                    {(dcaRes.annualized_irr_pct ?? 0) >= 0 ? "+" : ""}
                    {dcaRes.annualized_irr_pct}%
                  </div>
                  <div className="font-sans text-[11px] text-[var(--text-secondary)]">
                    均價 {dcaRes.avg_cost_per_share} vs 現價 {dcaRes.latest_price}
                  </div>
                </div>
              </div>

              {dcaSvg && (
                <div className="terminal-subcard p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold">
                      {dcaRes.symbol} 定期定額資產成長曲線（{dcaSvg.first} ~ {dcaSvg.last}）
                    </span>
                    <div className="flex flex-wrap items-center gap-3 text-[11px]">
                      <span className="inline-flex items-center gap-1 text-emerald-300 font-bold">
                        <span className="w-2.5 h-0.5 bg-emerald-400 inline-block" /> 含息再投入
                      </span>
                      <span className="inline-flex items-center gap-1 text-cyan-300">
                        <span className="w-2.5 h-0.5 bg-cyan-400 inline-block" /> 不含息市值
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <span className="w-2.5 h-0.5 bg-slate-400 inline-block" /> 累積投入本金
                      </span>
                    </div>
                  </div>
                  <svg viewBox={`0 0 ${dcaSvg.W} ${dcaSvg.H}`} className="w-full h-[220px]">
                    <defs>
                      <linearGradient id="dcaTrGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#34d399" stopOpacity="0.32" />
                        <stop offset="100%" stopColor="#34d399" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    <path d={dcaSvg.trArea} fill="url(#dcaTrGrad)" />
                    <path
                      d={dcaSvg.invPath}
                      fill="none"
                      stroke="#94a3b8"
                      strokeWidth="1.6"
                      strokeDasharray="4 3"
                    />
                    <path d={dcaSvg.poPath} fill="none" stroke="#22d3ee" strokeWidth="2" />
                    <path d={dcaSvg.trPath} fill="none" stroke="#34d399" strokeWidth="2.6" />
                  </svg>
                </div>
              )}
            </>
          ) : (
            <div className="text-xs text-[var(--text-muted)]">此標的歷史日 K 尚未滿足定期定額回測期數。</div>
          )}
        </section>
      )}

      {/* TAB 2: Ex-Dividend Calendar, Yield & Historical Fill-Days */}
      {activeTab === "dividend" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 anim-card-enter">
          <section className="xl:col-span-8 terminal-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold">殖利率排行與近兩年真實「填息天數」統計</h2>
              <span className="text-[11px] text-[var(--text-muted)]">由歷史日K與除息紀錄實算</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                  <tr>
                    <th className="py-2 pr-2">標的</th>
                    <th className="py-2 px-2">配息頻率</th>
                    <th className="py-2 px-2 text-right">近12月現金息</th>
                    <th className="py-2 px-2 text-right">換算殖利率</th>
                    <th className="py-2 px-2 text-right">2年填息率</th>
                    <th className="py-2 pl-2 text-right">平均填息天數</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]/60 num-mono">
                  {(divData?.leaderboard ?? []).map((row) => (
                    <tr key={row.symbol} className="hover:bg-[var(--bg-surface-2)]/60">
                      <td className="py-2.5 pr-2">
                        <Link
                          href={`/stock/${encodeURIComponent(row.symbol)}`}
                          className="font-extrabold text-[var(--accent-cyan)] hover:underline"
                        >
                          {row.symbol}
                        </Link>
                        <span className="font-sans text-[var(--text-secondary)] ml-1.5">
                          {row.name_zh}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 font-sans text-[var(--text-muted)]">
                        {row.dividend_freq_zh}
                      </td>
                      <td className="py-2.5 px-2 text-right">
                        {row.trailing_12m_cash_div != null ? `${row.trailing_12m_cash_div.toFixed(2)} 元` : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-emerald-300">
                        {row.indicated_yield_pct != null ? `${row.indicated_yield_pct.toFixed(2)}%` : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-right">
                        {row.fill_rate_pct != null
                          ? `${row.fill_rate_pct.toFixed(0)}% (${row.filled_count_2y}/${row.ex_div_count_2y})`
                          : "—"}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-bold">
                        {row.avg_fill_days != null ? `${row.avg_fill_days} 交易日` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="xl:col-span-4 terminal-card p-4 space-y-3">
            <h2 className="text-sm font-extrabold">近期除息與填息日曆紀錄</h2>
            <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1 text-xs">
              {(divData?.recent_ex_dividend_events ?? []).map((ev, idx) => (
                <div
                  key={`${ev.symbol}-${ev.ex_date}-${idx}`}
                  className="terminal-subcard p-2.5 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold">
                      <span className="num-mono text-[var(--accent-cyan)] mr-1">{ev.symbol}</span>
                      {ev.name_zh}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] num-mono">
                      除息日 {ev.ex_date} · 配息 {ev.cash_dividend} 元
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded font-bold text-[11px] num-mono shrink-0 ${
                      ev.filled
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {ev.filled ? `${ev.fill_trading_days}日填息` : "貼息觀察中"}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: ETF Overlap % & 10-Year Expense Drag */}
      {activeTab === "overlap" && (
        <section className="terminal-card p-4 sm:p-5 space-y-4 anim-card-enter">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <label className="terminal-subcard p-2.5 space-y-1 block">
              <span className="text-[var(--text-muted)]">ETF 甲</span>
              <select
                value={etfA}
                onChange={(e) => setEtfA(e.target.value)}
                className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono"
              >
                {(ovlData?.supported_etfs ?? ["0050", "006208", "00878", "0056", "00919", "00981A"]).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>

            <label className="terminal-subcard p-2.5 space-y-1 block">
              <span className="text-[var(--text-muted)]">ETF 乙</span>
              <select
                value={etfB}
                onChange={(e) => setEtfB(e.target.value)}
                className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono"
              >
                {(ovlData?.supported_etfs ?? ["0050", "006208", "00878", "0056", "00919", "00981A"]).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>

            <label className="terminal-subcard p-2.5 space-y-1 block">
              <span className="text-[var(--text-muted)]">預計持有本金（10 年費用拖累試算）</span>
              <select
                value={ovlCapital}
                onChange={(e) => setOvlCapital(Number(e.target.value))}
                className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono"
              >
                {[500000, 1000000, 3000000, 5000000].map((c) => (
                  <option key={c} value={c}>
                    NT$ {c.toLocaleString()}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {ovlData?.status === "OK" && ovlData.etf_a && ovlData.etf_b && (
            <>
              <div className="terminal-subcard p-3.5 space-y-2 border border-[var(--border-strong)]/40 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-sm text-[var(--accent-cyan)]">
                    前十大成分股權重重疊度：{ovlData.top10_overlap_weight_pct}%
                  </span>
                  <span className="num-mono text-emerald-300 font-bold">
                    10 年內扣費用差距：NT$ {(ovlData.fee_difference_ntd ?? 0).toLocaleString()}（{ovlData.cheaper_symbol} 較省）
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-[var(--bg-surface-3)] overflow-hidden">
                  <div
                    style={{ width: `${Math.min(100, ovlData.top10_overlap_weight_pct ?? 0)}%` }}
                    className="h-full bg-gradient-to-r from-cyan-400 to-purple-400 transition-all duration-700"
                  />
                </div>
                <p className="text-[var(--text-secondary)]">{ovlData.verdict_zh}</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs num-mono">
                {[ovlData.etf_a, ovlData.etf_b].map((e) => (
                  <div key={e.symbol} className="terminal-subcard p-3.5 space-y-1">
                    <div className="text-sm font-extrabold text-[var(--accent-cyan)]">
                      {e.symbol} <span className="font-sans text-[var(--text-primary)]">{e.name_zh}</span>
                    </div>
                    <div className="font-sans text-[var(--text-secondary)]">
                      總內扣費用率：<strong className="num-mono text-[var(--text-primary)]">{e.expense_ratio_pct}% / 年</strong> · {e.dividend_freq_zh}
                    </div>
                    <div className="font-sans text-[var(--text-secondary)]">
                      10 年複利內扣總成本（假設年化 8%）：
                      <strong className="num-mono text-amber-300 ml-1">
                        NT$ {e.fee_drag_ntd.toLocaleString()}
                      </strong>
                    </div>
                  </div>
                ))}
              </div>

              {(ovlData.shared_holdings?.length ?? 0) > 0 && (
                <div className="terminal-subcard p-3.5 space-y-2 text-xs">
                  <div className="font-bold">共同重疊成分股明細（共 {ovlData.shared_holdings_count} 檔）</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 num-mono">
                    {ovlData.shared_holdings?.map((sh) => (
                      <div
                        key={sh.symbol}
                        className="bg-[var(--bg-surface-1)] px-3 py-2 rounded-lg border border-[var(--border-subtle)] flex items-center justify-between"
                      >
                        <span>
                          <strong className="text-[var(--accent-cyan)]">{sh.symbol}</strong>{" "}
                          <span className="font-sans">{sh.name_zh}</span>
                        </span>
                        <span className="text-[11px] text-[var(--text-secondary)]">
                          {sh.weight_a_pct}% vs {sh.weight_b_pct}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* TAB 4: Personal Cost & P&L Holdings Ledger + 6-Code Cloud Sync */}
      {activeTab === "ledger" && (
        <section className="terminal-card p-4 sm:p-5 space-y-4 anim-card-enter">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs num-mono">
            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">總持股成本</div>
              <div className="text-base sm:text-lg font-black mt-0.5">
                NT$ {Math.round(portfolioSummary.totalCost).toLocaleString()}
              </div>
            </div>
            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">目前即時總市值</div>
              <div className="text-base sm:text-lg font-black text-[var(--accent-cyan)] mt-0.5">
                NT$ {Math.round(portfolioSummary.totalValue).toLocaleString()}
              </div>
            </div>
            <div className="terminal-subcard p-3">
              <div className="font-sans text-[11px] text-[var(--text-muted)]">未實現總損益</div>
              <div
                className={`text-base sm:text-lg font-black mt-0.5 ${
                  portfolioSummary.totalPnl >= 0 ? "mkt-up-text" : "mkt-down-text"
                }`}
              >
                {portfolioSummary.totalPnl >= 0 ? "+" : ""}
                {Math.round(portfolioSummary.totalPnl).toLocaleString()} (
                {portfolioSummary.totalPnlPct >= 0 ? "+" : ""}
                {portfolioSummary.totalPnlPct.toFixed(2)}%)
              </div>
            </div>
            <div className="terminal-subcard p-3 border border-emerald-500/30">
              <div className="font-sans text-[11px] text-emerald-300">預估年度現金股息</div>
              <div className="text-base sm:text-lg font-black text-emerald-300 mt-0.5 whitespace-nowrap">
                NT$ {Math.round(portfolioSummary.estAnnualDiv).toLocaleString()}/年
              </div>
            </div>
          </div>

          {/* Add / Update Position Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const sh = Number(posShares);
              const ac = Number(posCost);
              if (posSym.trim() && sh > 0 && ac >= 0) {
                upsertHoldingPosition({ symbol: posSym.trim().toUpperCase(), shares: sh, avgCost: ac });
              }
            }}
            className="terminal-subcard p-3 flex flex-wrap items-end gap-2.5 text-xs"
          >
            <label className="space-y-1">
              <span className="text-[var(--text-muted)] block">台股／ETF 代號</span>
              <input
                value={posSym}
                onChange={(e) => setPosSym(e.target.value.toUpperCase())}
                placeholder="0050"
                className="w-24 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] num-mono font-bold"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--text-muted)] block">持有股數（1張=1000股）</span>
              <input
                type="number"
                min="1"
                step="any"
                value={posShares}
                onChange={(e) => setPosShares(e.target.value)}
                className="w-36 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] num-mono font-bold"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[var(--text-muted)] block">平均買入成本價</span>
              <input
                type="number"
                min="0"
                step="any"
                value={posCost}
                onChange={(e) => setPosCost(e.target.value)}
                className="w-32 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] num-mono font-bold"
              />
            </label>
            <button
              type="submit"
              className="touch-target px-3.5 py-1.5 rounded-xl bg-[var(--accent-cyan)] text-slate-950 font-extrabold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> 新增／更新持股
            </button>
          </form>

          {/* Mobile Cards (< md) so Delete button & P&L are 100% visible without horizontal table scroll */}
          <div className="md:hidden space-y-2 text-xs num-mono">
            {portfolioSummary.rows.map((r) => (
              <div key={r.symbol} className="terminal-subcard p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <Link
                      href={`/stock/${encodeURIComponent(r.symbol)}`}
                      className="font-extrabold text-sm text-[var(--accent-cyan)] hover:underline"
                    >
                      {r.symbol}
                    </Link>
                    <span className="font-sans text-[var(--text-secondary)] ml-1.5">{r.name_zh}</span>
                  </div>
                  <button
                    type="button"
                    aria-label={`移除 ${r.symbol}`}
                    onClick={() => removeHoldingPosition(r.symbol)}
                    className="p-1.5 rounded-lg bg-[var(--bg-surface-1)] text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>{r.shares.toLocaleString()} 股 · 均價 {r.avgCost.toFixed(2)}</span>
                  <span>現價 <strong className="text-[var(--text-primary)]">{r.curPx.toFixed(2)}</strong></span>
                </div>
                <div className="flex items-center justify-between pt-0.5">
                  <span
                    className={`font-extrabold ${
                      r.pnl >= 0 ? "mkt-up-text" : "mkt-down-text"
                    }`}
                  >
                    損益 {r.pnl >= 0 ? "+" : ""}
                    {Math.round(r.pnl).toLocaleString()} ({r.pnlPct >= 0 ? "+" : ""}
                    {r.pnlPct.toFixed(2)}%)
                  </span>
                  <span className="text-emerald-300 text-[11px]">
                    年息約 NT$ {Math.round(r.estDiv).toLocaleString()}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Positions Table (>= md) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                <tr>
                  <th className="py-2 pr-2">標的</th>
                  <th className="py-2 px-2 text-right">持有股數</th>
                  <th className="py-2 px-2 text-right">買入均價</th>
                  <th className="py-2 px-2 text-right">目前現價</th>
                  <th className="py-2 px-2 text-right">未實現損益</th>
                  <th className="py-2 px-2 text-right">預估年息</th>
                  <th className="py-2 pl-2 text-right">移除</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]/60 num-mono">
                {portfolioSummary.rows.map((r) => (
                  <tr key={r.symbol}>
                    <td className="py-2.5 pr-2">
                      <Link
                        href={`/stock/${encodeURIComponent(r.symbol)}`}
                        className="font-extrabold text-[var(--accent-cyan)] hover:underline"
                      >
                        {r.symbol}
                      </Link>
                      <span className="font-sans text-[var(--text-secondary)] ml-1.5">{r.name_zh}</span>
                    </td>
                    <td className="py-2.5 px-2 text-right">{r.shares.toLocaleString()}</td>
                    <td className="py-2.5 px-2 text-right">{r.avgCost.toFixed(2)}</td>
                    <td className="py-2.5 px-2 text-right font-bold">{r.curPx.toFixed(2)}</td>
                    <td
                      className={`py-2.5 px-2 text-right font-extrabold ${
                        r.pnl >= 0 ? "mkt-up-text" : "mkt-down-text"
                      }`}
                    >
                      {r.pnl >= 0 ? "+" : ""}
                      {Math.round(r.pnl).toLocaleString()} ({r.pnlPct >= 0 ? "+" : ""}
                      {r.pnlPct.toFixed(2)}%)
                    </td>
                    <td className="py-2.5 px-2 text-right text-emerald-300">
                      NT$ {Math.round(r.estDiv).toLocaleString()}
                    </td>
                    <td className="py-2.5 pl-2 text-right">
                      <button
                        type="button"
                        aria-label={`移除 ${r.symbol}`}
                        onClick={() => removeHoldingPosition(r.symbol)}
                        className="p-1 rounded text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Zero-Account 6-Code Cloud Sync Bar */}
          <div className="terminal-subcard p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs border border-[var(--border-strong)]/40">
            <div className="space-y-0.5">
              <div className="font-extrabold text-[var(--accent-cyan)]">
                免帳號 6 碼跨裝置雲端同步（自選清單＋存股成本帳本）
              </div>
              <div className="text-[var(--text-secondary)]">
                目前同步碼：<strong className="num-mono text-sm">{syncCode ?? "尚未產生"}</strong>
                {syncMsg && <span className="ml-2 text-emerald-300 font-semibold">{syncMsg}</span>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={syncBusy}
                onClick={async () => {
                  setSyncBusy(true);
                  setSyncMsg(null);
                  try {
                    const res = await pushCloudSync();
                    setSyncMsg(`已備份至雲端（代碼 ${res.sync_code}）`);
                  } catch {
                    setSyncMsg("雲端同步失敗，請稍後再試");
                  } finally {
                    setSyncBusy(false);
                  }
                }}
                className="touch-target px-3 py-1.5 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CloudUpload className="w-3.5 h-3.5" /> 備份至雲端
              </button>

              <div className="flex items-center gap-1">
                <input
                  value={pullInput}
                  onChange={(e) => setPullInput(e.target.value.toUpperCase())}
                  placeholder="輸入6碼"
                  maxLength={10}
                  className="w-24 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] num-mono font-bold"
                />
                <button
                  type="button"
                  disabled={syncBusy || !pullInput.trim()}
                  onClick={async () => {
                    setSyncBusy(true);
                    setSyncMsg(null);
                    try {
                      const res = await pullCloudSync(pullInput);
                      setSyncMsg(`已載入代碼 ${res.sync_code} 的持股帳本`);
                      setPullInput("");
                    } catch {
                      setSyncMsg("找不到此同步碼");
                    } finally {
                      setSyncBusy(false);
                    }
                  }}
                  className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> 載入
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
