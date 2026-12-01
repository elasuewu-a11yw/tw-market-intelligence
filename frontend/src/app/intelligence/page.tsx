"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Calendar, ExternalLink, RefreshCw, Search } from "lucide-react";
import { fetchApi, type IntelligenceFeedResponse } from "@/lib/api";
import { RadialDonutGauge } from "@/components/charts/DualSmoothCurveChart";

const PRICED_IN_LABELS: Record<string, { text: string; cls: string }> = {
  INCREMENTAL_CATALYST: { text: "增量催化", cls: "text-cyan-400 bg-cyan-500/12" },
  PARTIALLY_PRICED_IN: { text: "部分已反映", cls: "text-amber-400 bg-amber-500/12" },
  CONTRARIAN_DIVERGENCE: { text: "價訊背離", cls: "text-purple-400 bg-purple-500/15" },
};

export default function IntelligenceCenterPage() {
  const [feed, setFeed] = useState<IntelligenceFeedResponse | null>(null);
  const [direction, setDirection] = useState<string>("ALL");
  const [evidence, setEvidence] = useState<string>("ALL");
  const [symbolFilter, setSymbolFilter] = useState<string>("");
  const [query, setQuery] = useState<string>("");
  const [syncing, setSyncing] = useState<boolean>(false);

  const loadFeed = useCallback(async () => {
    const params = new URLSearchParams();
    if (direction !== "ALL") params.set("direction", direction);
    if (evidence !== "ALL") params.set("evidence", evidence);
    if (symbolFilter) params.set("symbol", symbolFilter);
    if (query.trim()) params.set("q", query.trim());

    try {
      const res = await fetchApi<IntelligenceFeedResponse>(
        `/intelligence/feed?${params.toString()}`
      );
      setFeed(res);
    } catch {
      // Ignore
    }
  }, [direction, evidence, symbolFilter, query]);

  useEffect(() => {
    loadFeed();
  }, [loadFeed]);

  const handleRefresh = async () => {
    try {
      setSyncing(true);
      await fetchApi("/intelligence/refresh", { method: "POST" });
      await loadFeed();
    } finally {
      setSyncing(false);
    }
  };

  const stats = feed?.stats;
  const totalDir = Math.max(1, (stats?.bullish_count ?? 0) + (stats?.bearish_count ?? 0));
  const bullRatio = Math.round(((stats?.bullish_count ?? 0) / totalDir) * 100);
  const factRatio = Math.round(
    ((stats?.verified_fact_count ?? 0) / Math.max(1, stats?.total_clusters ?? 1)) * 100
  );

  return (
    <div className="space-y-4">
      {/* Top Visual Row: Sentiment Gauges + 1-20D Catalyst Timeline */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <section className="xl:col-span-4 neon-gradient-card p-4 flex items-center justify-between gap-4">
          <div className="space-y-1.5 text-xs">
            <div className="font-bold text-sm">AI Intelligence Pulse</div>
            <div className="text-[var(--text-secondary)]">
              事件聚類：<strong className="num-mono text-[var(--text-primary)]">{stats?.total_clusters ?? 0}</strong>
            </div>
            <div className="text-[var(--text-secondary)]">
              多 / 空 / 中性：
              <span className="num-mono font-semibold ml-1">
                <em className="not-italic mkt-up-text">{stats?.bullish_count ?? 0}</em> /{" "}
                <em className="not-italic mkt-down-text">{stats?.bearish_count ?? 0}</em> /{" "}
                {stats?.neutral_count ?? 0}
              </span>
            </div>
            <div className="text-[var(--text-secondary)]">
              官方重訊：<strong className="num-mono text-cyan-400">{stats?.verified_fact_count ?? 0}</strong> ·
              已去重轉載：<strong className="num-mono">{stats?.deduplicated_reposts_filtered ?? 0}</strong>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <RadialDonutGauge valuePct={bullRatio} label="多空偏向" gradId="intelBullGrad" />
            <RadialDonutGauge valuePct={factRatio} label="官方重訊比" gradId="intelFactGrad" />
          </div>
        </section>

        {/* Horizontal 1-20D Catalyst Strip */}
        <section className="xl:col-span-8 terminal-card p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-purple-400" />
              未來 1–20 交易日關鍵事件日曆 (Catalyst Timeline)
            </span>
            <span className="num-mono text-[11px] text-[var(--text-muted)]">
              {(feed?.catalysts ?? []).length} Events
            </span>
          </div>

          <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">
            {(feed?.catalysts ?? []).slice(0, 8).map((cat) => (
              <div
                key={cat.id}
                className="terminal-subcard p-2.5 min-w-[210px] max-w-[235px] shrink-0 flex flex-col justify-between gap-1.5"
              >
                <div className="flex items-center justify-between text-[10px] num-mono">
                  <span className="text-[var(--accent-cyan)] font-bold">{cat.event_date}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded font-semibold ${
                      cat.expected_volatility === "HIGH"
                        ? "bg-rose-500/15 text-rose-400"
                        : "bg-indigo-500/15 text-indigo-300"
                    }`}
                  >
                    {cat.expected_volatility}
                  </span>
                </div>
                <div className="text-xs font-semibold line-clamp-1">{cat.title}</div>
                <div className="flex flex-wrap gap-1">
                  {cat.affected_symbols.slice(0, 4).map((s) => (
                    <span
                      key={s}
                      className="num-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-surface-3)] text-[var(--text-secondary)]"
                    >
                      {s}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Filter Bar + Deduplicated Intelligence Cards */}
      <section className="terminal-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5 text-xs">
            {(
              [
                ["ALL", "全部情報"],
                ["BULLISH", "利多催化"],
                ["BEARISH", "利空風險"],
                ["NEUTRAL", "中性觀察"],
              ] as const
            ).map(([code, lbl]) => (
              <button
                key={code}
                type="button"
                onClick={() => setDirection(code)}
                className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                  direction === code
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)] font-semibold"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                }`}
              >
                {lbl}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setEvidence(evidence === "VERIFIED_FACT" ? "ALL" : "VERIFIED_FACT")}
              className={`px-2.5 py-1 rounded-lg border cursor-pointer ${
                evidence === "VERIFIED_FACT"
                  ? "bg-purple-500/20 text-purple-300 border-purple-400/50 font-semibold"
                  : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
              }`}
            >
              僅看 MOPS 官方重訊
            </button>

            {symbolFilter && (
              <button
                type="button"
                onClick={() => setSymbolFilter("")}
                className="num-mono px-2.5 py-1 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border border-[var(--border-strong)] cursor-pointer"
              >
                標的：{symbolFilter} ×
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative w-44 sm:w-56">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜尋關鍵字或產業..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg text-xs bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] focus:outline-none focus:border-[var(--border-strong)]"
              />
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              className="px-2.5 py-1.5 rounded-lg text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin text-cyan-400" : ""}`} />
              同步
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {(feed?.events ?? []).map((ev) => {
            const pBadge =
              PRICED_IN_LABELS[ev.priced_in_status] ?? PRICED_IN_LABELS.INCREMENTAL_CATALYST;
            const dirCls =
              ev.impact_direction === "BULLISH"
                ? "mkt-up-badge"
                : ev.impact_direction === "BEARISH"
                  ? "mkt-down-badge"
                  : "mkt-flat-badge";

            return (
              <article
                key={ev.id}
                className="terminal-subcard p-3.5 flex flex-col justify-between gap-2.5 hover:border-[var(--border-strong)] transition"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1.5 text-[10px]">
                    <div className="flex items-center gap-1.5">
                      <span className={`px-2 py-0.5 rounded font-semibold ${dirCls}`}>
                        {ev.impact_direction === "BULLISH"
                          ? "利多"
                          : ev.impact_direction === "BEARISH"
                            ? "利空"
                            : "中性"}{" "}
                        L{ev.impact_magnitude}
                      </span>
                      <span className={`px-2 py-0.5 rounded font-medium ${pBadge.cls}`}>
                        {pBadge.text}
                      </span>
                      {ev.cluster_size > 1 && (
                        <span className="num-mono px-1.5 py-0.5 rounded bg-[var(--bg-surface-3)] text-[var(--text-secondary)]">
                          聚類 x{ev.cluster_size}
                        </span>
                      )}
                    </div>
                    <span className="num-mono font-bold text-[var(--accent-cyan)]">
                      Imp {ev.importance_score}
                    </span>
                  </div>

                  <h3 className="text-xs font-semibold leading-snug line-clamp-2">
                    {ev.title}
                  </h3>
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1">
                    {ev.affected_symbols.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => setSymbolFilter(sym)}
                        className="num-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--accent-cyan)] cursor-pointer"
                      >
                        {sym}
                      </button>
                    ))}
                    <Link
                      href={`/stock/${encodeURIComponent(ev.affected_symbols[0] ?? "0050")}`}
                      className="text-[10px] px-1.5 py-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      K線 →
                    </Link>
                  </div>

                  <div className="pt-1.5 border-t border-[var(--border-subtle)] flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                    <span className="truncate">
                      {ev.source_name} · <em className="not-italic num-mono">{ev.published_at_iso}</em>
                    </span>
                    <a
                      href={ev.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 text-[var(--accent-cyan)] shrink-0 ml-2 hover:underline"
                    >
                      來源 <ExternalLink className="w-2.5 h-2.5" />
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
