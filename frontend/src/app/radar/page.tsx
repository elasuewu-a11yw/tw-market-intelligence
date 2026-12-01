"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpDown, Search, Star } from "lucide-react";
import { fetchApi, type InstrumentItem, type MarketOverviewResponse } from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import { StateBadge } from "@/components/ui/StatePrimitives";
import { ActionBadge } from "@/components/ui/ActionStanceCard";

export default function OpportunityRadarPage() {
  const { watchlist, toggleWatchlist } = useTerminalPreferences();
  const [items, setItems] = useState<InstrumentItem[]>([]);
  const [category, setCategory] = useState<"ALL" | "ETF" | "EQUITY" | "MACRO" | "WATCHLIST">("ALL");
  const [actionFilter, setActionFilter] = useState<"ALL" | "BULL" | "HOLD" | "BEAR">("ALL");
  const [sortBy, setSortBy] = useState<"pred5d" | "factor" | "chg">("pred5d");
  const [query, setQuery] = useState("");

  useEffect(() => {
    fetchApi<MarketOverviewResponse>("/market/overview")
      .then((res) => setItems(res.quotes))
      .catch(() => setItems([]));
  }, []);

  const filtered = useMemo(() => {
    const base = items.filter((item) => {
      if (category === "ETF" && item.category !== "ETF") return false;
      if (category === "EQUITY" && item.category !== "EQUITY") return false;
      if (category === "MACRO" && !item.category.startsWith("MACRO")) return false;
      if (category === "WATCHLIST" && !watchlist.includes(item.symbol)) return false;

      const ac = item.action_signal?.code;
      if (actionFilter === "BULL" && ac !== "BUY" && ac !== "ACCUMULATE") return false;
      if (actionFilter === "HOLD" && ac !== "HOLD") return false;
      if (actionFilter === "BEAR" && ac !== "REDUCE" && ac !== "SELL") return false;

      const q = query.trim().toLowerCase();
      if (
        q &&
        !item.symbol.toLowerCase().includes(q) &&
        !item.name_zh.toLowerCase().includes(q) &&
        !item.sector_zh.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    return [...base].sort((a, b) => {
      if (sortBy === "pred5d") return (b.pred_5d_pct ?? -99) - (a.pred_5d_pct ?? -99);
      if (sortBy === "factor")
        return (b.composite_factor_score ?? -99) - (a.composite_factor_score ?? -99);
      return (b.change_pct ?? -99) - (a.change_pct ?? -99);
    });
  }, [items, category, actionFilter, query, watchlist, sortBy]);

  const heatmapTiles = items.filter((i) => i.is_initial_20);

  return (
    <div className="space-y-4">
      <section className="terminal-card p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold">20-Ticker Live Heatmap &amp; AI Action Signals</span>
          <span className="num-mono text-[11px] text-[var(--text-muted)]">
            量化模型研究評級，不構成獲利保證
          </span>
        </div>
        <div className="grid grid-cols-4 sm:grid-cols-5 lg:grid-cols-10 gap-2">
          {heatmapTiles.map((t) => {
            const chg = t.change_pct ?? 0;
            const tone =
              chg > 0.05
                ? "mkt-up-badge border border-current/25"
                : chg < -0.05
                  ? "mkt-down-badge border border-current/25"
                  : "mkt-flat-badge border border-[var(--border-subtle)]";
            return (
              <Link
                key={t.symbol}
                href={`/stock/${encodeURIComponent(t.symbol)}`}
                className={`p-2.5 rounded-lg flex flex-col justify-between transition hover:scale-[1.02] ${tone}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="num-mono text-xs font-bold">{t.symbol}</span>
                  <span className="text-[9px] font-bold opacity-90">
                    {t.action_signal?.label_zh ?? ""}
                  </span>
                </div>
                <div className="text-[11px] truncate opacity-90">{t.name_zh}</div>
                <div className="num-mono text-xs font-extrabold mt-1">
                  {chg > 0 ? "+" : ""}
                  {chg.toFixed(2)}%
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="terminal-card overflow-hidden">
        <div className="p-3.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["ALL", "All (23)"],
                ["ETF", "ETF (8)"],
                ["EQUITY", "Equities (12)"],
                ["WATCHLIST", `★ Watch (${watchlist.length})`],
              ] as const
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                onClick={() => setCategory(code)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                  category === code
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)]"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                }`}
              >
                {label}
              </button>
            ))}

            <span className="mx-1 text-[var(--border-subtle)]">|</span>

            {(
              [
                ["ALL", "全部評級"],
                ["BULL", "買入 / 偏多布局"],
                ["HOLD", "觀望持有"],
                ["BEAR", "逢高減碼 / 避險"],
              ] as const
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                onClick={() => setActionFilter(code)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer ${
                  actionFilter === code
                    ? "bg-purple-500/20 text-purple-300 border-purple-400/50"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 text-xs">
              <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              {(
                [
                  ["pred5d", "5D預期"],
                  ["factor", "八因子分"],
                  ["chg", "當日漲跌"],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSortBy(k)}
                  className={`px-2 py-1 rounded-md text-[11px] border cursor-pointer ${
                    sortBy === k
                      ? "border-[var(--border-strong)] text-[var(--accent-cyan)] bg-[var(--accent-cyan-soft)]"
                      : "border-[var(--border-subtle)] text-[var(--text-muted)]"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="relative w-40 sm:w-48">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜尋代號..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] focus:outline-none focus:border-[var(--border-strong)]"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] text-[11px]">
                <th className="py-2.5 px-3 w-8">★</th>
                <th className="py-2.5 px-3">標的</th>
                <th className="py-2.5 px-3 text-right">現價 (當日%)</th>
                <th className="py-2.5 px-3">AI 操作評級</th>
                <th className="py-2.5 px-3">核心決策原因與支撐防守</th>
                <th className="py-2.5 px-3 text-right">八因子分</th>
                <th className="py-2.5 px-3 text-right">5D 預測 (目標)</th>
                <th className="py-2.5 px-3 w-32">5D 多空機率</th>
                <th className="py-2.5 px-3">狀態</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filtered.map((item) => {
                const isStarred = watchlist.includes(item.symbol);
                const chg = item.change_pct ?? 0;
                const fscore = item.composite_factor_score ?? 0;
                const p5 = item.pred_5d_pct ?? 0;
                const act = item.action_signal;

                return (
                  <tr key={item.symbol} className="hover:bg-[var(--bg-surface-2)]/60">
                    <td className="py-2.5 px-3">
                      <button
                        type="button"
                        onClick={() => toggleWatchlist(item.symbol)}
                        aria-label={`切換自選 ${item.symbol}`}
                        className="cursor-pointer"
                      >
                        <Star
                          className={`w-3.5 h-3.5 ${
                            isStarred ? "fill-amber-400 text-amber-400" : "text-[var(--text-muted)]"
                          }`}
                        />
                      </button>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <Link
                        href={`/stock/${encodeURIComponent(item.symbol)}`}
                        className="flex items-center gap-1.5 hover:underline"
                      >
                        <span className="num-mono font-bold text-[var(--accent-cyan)]">
                          {item.symbol}
                        </span>
                        <span className="font-semibold">{item.name_zh}</span>
                      </Link>
                    </td>
                    <td className="py-2.5 px-3 text-right num-mono whitespace-nowrap">
                      <span className="font-bold">{item.price?.toFixed(2) ?? "--"}</span>{" "}
                      <span
                        className={`text-[11px] font-semibold ${
                          chg > 0 ? "mkt-up-text" : chg < 0 ? "mkt-down-text" : ""
                        }`}
                      >
                        ({chg > 0 ? "+" : ""}
                        {chg.toFixed(2)}%)
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <ActionBadge code={act?.code} label={act?.label_zh} />
                    </td>
                    <td className="py-2.5 px-3 max-w-xs">
                      {act ? (
                        <div className="space-y-0.5 text-[11px]">
                          <div className="text-[var(--text-primary)] truncate" title={act.reasons[1] ?? act.reasons[0]}>
                            {act.reasons[1] ?? act.reasons[0]}
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)] truncate" title={act.risk_trigger_note}>
                            {act.risk_trigger_note}
                          </div>
                        </div>
                      ) : (
                        "--"
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right num-mono font-bold text-[var(--accent-cyan)]">
                      {item.composite_factor_score != null
                        ? `${fscore > 0 ? "+" : ""}${fscore.toFixed(1)}`
                        : "--"}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right num-mono font-bold whitespace-nowrap ${
                        p5 > 0 ? "mkt-up-text" : p5 < 0 ? "mkt-down-text" : ""
                      }`}
                    >
                      {item.pred_5d_pct != null
                        ? `${p5 > 0 ? "+" : ""}${p5.toFixed(2)}% (${item.pred_5d_target?.toFixed(1)})`
                        : "--"}
                    </td>
                    <td className="py-2.5 px-3">
                      {item.pred_5d_prob_up != null ? (
                        <div className="space-y-0.5">
                          <div className="w-full h-1.5 rounded-full overflow-hidden flex bg-[var(--bg-surface-3)]">
                            <div
                              style={{
                                width: `${item.pred_5d_prob_up}%`,
                                backgroundColor: "var(--mkt-up)",
                              }}
                            />
                            <div
                              style={{
                                width: `${item.pred_5d_prob_flat ?? 0}%`,
                                backgroundColor: "var(--mkt-flat)",
                              }}
                            />
                            <div
                              style={{
                                width: `${item.pred_5d_prob_down ?? 0}%`,
                                backgroundColor: "var(--mkt-down)",
                              }}
                            />
                          </div>
                          <div className="flex justify-between text-[9px] num-mono text-[var(--text-muted)]">
                            <span>漲{item.pred_5d_prob_up}%</span>
                            <span>跌{item.pred_5d_prob_down}%</span>
                          </div>
                        </div>
                      ) : (
                        "--"
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {item.data_sufficiency_note ? (
                        <StateBadge code="INSUFFICIENT_DATA" customLabel="未滿240日" />
                      ) : (
                        <StateBadge code={item.quality_state ?? "NORMAL"} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
