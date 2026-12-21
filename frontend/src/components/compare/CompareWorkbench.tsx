"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, ArrowUpRight, Layers, Sparkles, Swords } from "lucide-react";
import { fetchApi, type StockPkAndTimemachineResponse } from "@/lib/api";

const POPULAR_PAIRS: Array<{ a: string; b: string; label: string }> = [
  { a: "0050", b: "006208", label: "0050 vs 006208（市值雙雄）" },
  { a: "0056", b: "00878", label: "0056 vs 00878（高股息雙雄）" },
  { a: "00878", b: "00919", label: "00878 vs 00919（高股息對決）" },
  { a: "2330", b: "2317", label: "2330 vs 2317（權值龍頭）" },
  { a: "0050", b: "0056", label: "0050 vs 0056（市值 vs 高股息）" },
];

export function CompareWorkbench({ initialA, initialB }: { initialA: string; initialB: string }) {
  const router = useRouter();
  const [symA, setSymA] = useState(initialA.toUpperCase());
  const [symB, setSymB] = useState(initialB.toUpperCase());
  const [months, setMonths] = useState<number>(12);
  const [data, setData] = useState<StockPkAndTimemachineResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    setSymA(initialA.toUpperCase());
    setSymB(initialB.toUpperCase());
  }, [initialA, initialB]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchApi<StockPkAndTimemachineResponse>(
      `/longterm/pk-and-timemachine?sym_a=${encodeURIComponent(symA)}&sym_b=${encodeURIComponent(symB)}&months=${months}&lump_sum_ntd=100000`
    )
      .then((res) => {
        if (!active) return;
        setData(res);
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [symA, symB, months]);

  const applyPair = (nextA: string, nextB: string) => {
    const a = nextA.trim().toUpperCase() || "0050";
    const b = nextB.trim().toUpperCase() || "006208";
    setSymA(a);
    setSymB(b);
    router.replace(`/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`);
  };

  return (
    <div className="space-y-4">
      <section className="terminal-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-300">
              <Swords className="w-4 h-4" />
              <span>台股・ETF 公開對決比較頁</span>
            </div>
            <h1 className="text-lg sm:text-xl font-extrabold text-white mt-0.5">
              {symA} vs {symB} 含息報酬・最大回撤與時光機對決
            </h1>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              以真實還原股價計算同期間總報酬、年化波動率、最大回撤 (MDD) 與 10 萬元單筆投入結果。
            </p>
          </div>
          <Link
            href={`/etf?symbol=${encodeURIComponent(symA)}`}
            className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-bold text-teal-300 inline-flex items-center gap-1"
          >
            <Layers className="w-3.5 h-3.5" /> ETF 成分與費用比較
          </Link>
        </div>

        {/* Popular SEO Pair Pills */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {POPULAR_PAIRS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => applyPair(p.a, p.b)}
              className={`px-2.5 py-1 rounded-lg border font-semibold cursor-pointer transition ${
                symA === p.a && symB === p.b
                  ? "bg-teal-500/20 border-teal-400/45 text-teal-200"
                  : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Custom Symbol Pair Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            applyPair(symA, symB);
          }}
          className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs"
        >
          <input
            value={symA}
            onChange={(e) => setSymA(e.target.value.toUpperCase())}
            className="w-24 px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] num-mono font-bold text-white"
            placeholder="0050"
          />
          <ArrowLeftRight className="w-4 h-4 text-[var(--text-muted)]" />
          <input
            value={symB}
            onChange={(e) => setSymB(e.target.value.toUpperCase())}
            className="w-24 px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] num-mono font-bold text-white"
            placeholder="006208"
          />
          <select
            value={months}
            onChange={(e) => setMonths(Number(e.target.value))}
            className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white cursor-pointer"
          >
            <option value={3}>近 3 個月</option>
            <option value={6}>近 6 個月</option>
            <option value={12}>近 1 年</option>
            <option value={24}>近 2 年</option>
          </select>
          <button
            type="submit"
            className="px-3.5 py-1.5 rounded-xl bg-teal-400 text-slate-950 font-extrabold cursor-pointer"
          >
            開始對決
          </button>
        </form>
      </section>

      {loading && !data ? (
        <section className="terminal-card p-6 text-center text-xs text-[var(--text-muted)]">
          計算兩檔標的同區間真實績效中…
        </section>
      ) : data ? (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[data.a, data.b].map((side) => (
            <div key={side.symbol} className="terminal-card p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-base font-extrabold text-white">
                    <span className="num-mono text-teal-300 mr-1.5">{side.symbol}</span>
                    {side.name_zh ?? side.symbol}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    比較期間：{side.start_date ?? "—"} ~ {side.end_date ?? "—"}
                  </div>
                </div>
                <Link
                  href={`/stock/${encodeURIComponent(side.symbol)}`}
                  className="text-xs font-bold text-teal-300 inline-flex items-center gap-0.5 hover:underline"
                >
                  個股研究 <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs num-mono">
                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">期間含息總報酬</div>
                  <div className={`text-base font-black mt-0.5 ${(side.total_return_pct ?? 0) >= 0 ? "mkt-up-text" : "mkt-down-text"}`}>
                    {side.total_return_pct != null ? `${side.total_return_pct > 0 ? "+" : ""}${side.total_return_pct.toFixed(2)}%` : "—"}
                  </div>
                </div>
                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">最大回撤 (MDD)</div>
                  <div className="text-base font-black text-rose-300 mt-0.5">
                    {side.max_drawdown_pct != null ? `${side.max_drawdown_pct.toFixed(2)}%` : "—"}
                  </div>
                </div>
                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">年化波動率</div>
                  <div className="text-sm font-extrabold text-amber-200 mt-0.5">
                    {side.annualized_vol_pct != null ? `${side.annualized_vol_pct.toFixed(1)}%` : "—"}
                  </div>
                </div>
                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">10 萬單筆現值</div>
                  <div className="text-sm font-extrabold text-white mt-0.5">
                    {side.final_value_ntd != null ? `NT$ ${Math.round(side.final_value_ntd).toLocaleString()}` : "—"}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </section>
      ) : (
        <section className="terminal-card p-6 text-center text-xs text-[var(--text-muted)]">
          查無其中一檔標的之足夠歷史交易日資料，請確認代號是否已收錄。
        </section>
      )}

      {data && (
        <section className="terminal-card p-4 text-xs text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-teal-300" />
            <span>
              近 {data.months} 個月含息總報酬領先標的：
              <strong className="text-teal-300 ml-1">{data.winner_by_return}</strong>
            </span>
          </span>
          <Link href="/dividend?tab=pk" className="text-teal-300 font-bold hover:underline">
            前往完整時光機與定期定額試算 →
          </Link>
        </section>
      )}
    </div>
  );
}
