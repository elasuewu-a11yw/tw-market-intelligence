"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Calendar, ExternalLink, GitBranch, RefreshCw, Search } from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type EventPropagationResponse,
  type IntelligenceFeedResponse,
} from "@/lib/api";
import { RadialDonutGauge } from "@/components/charts/DualSmoothCurveChart";

const PROPAGATION_TARGETS = [
  ["2330", "2330 台積電 → ETF 傳導"],
  ["2317", "2317 鴻海 → AI伺服器"],
  ["2454", "2454 聯發科 → 半導體"],
  ["0050", "0050 大盤與權值"],
] as const;

const RELATION_BADGE_CLS: Record<string, string> = {
  DIRECT: "bg-cyan-500/15 text-cyan-300 border-cyan-400/40",
  ETF_EXPOSURE: "bg-purple-500/15 text-purple-300 border-purple-400/40",
  INDUSTRY_PEER: "bg-sky-500/15 text-sky-300 border-sky-400/35",
  HISTORICAL_RESONANCE: "bg-amber-500/15 text-amber-300 border-amber-400/35",
};

const PRICED_IN_LABELS: Record<string, { text: string; cls: string }> = {
  INCREMENTAL_CATALYST: { text: "新消息催化", cls: "text-cyan-400 bg-cyan-500/12" },
  PARTIALLY_PRICED_IN: { text: "股價已先反映", cls: "text-amber-400 bg-amber-500/12" },
  CONTRARIAN_DIVERGENCE: { text: "股價與消息反向", cls: "text-purple-400 bg-purple-500/15" },
};

export default function IntelligenceCenterPage() {
  const [feed, setFeed] = useState<IntelligenceFeedResponse | null>(null);
  const [direction, setDirection] = useState<string>("ALL");
  const [evidence, setEvidence] = useState<string>("ALL");
  const [symbolFilter, setSymbolFilter] = useState<string>("");
  const [query, setQuery] = useState<string>("");
  const [syncing, setSyncing] = useState<boolean>(false);
  const [propSymbol, setPropSymbol] = useState<string>("2330");
  const [propagation, setPropagation] = useState<EventPropagationResponse | null>(null);
  const [expandedPropIds, setExpandedPropIds] = useState<number[]>([]);

  useEffect(() => {
    const key = `ev_prop:${propSymbol}`;
    const cached = readSwrCache<EventPropagationResponse>(key);
    if (cached) setPropagation(cached);
    fetchApi<EventPropagationResponse>(`/events/propagation?symbol=${encodeURIComponent(propSymbol)}&limit=6`)
      .then((res) => {
        setPropagation(res);
        writeSwrCache(key, res);
      })
      .catch(() => null);
  }, [propSymbol]);

  const loadFeed = useCallback(async (signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (direction !== "ALL") params.set("direction", direction);
    if (evidence !== "ALL") params.set("evidence", evidence);
    if (symbolFilter) params.set("symbol", symbolFilter);
    if (query.trim()) params.set("q", query.trim());

    const cacheKey = `intel_feed:${params.toString()}`;
    const cached = readSwrCache<IntelligenceFeedResponse>(cacheKey);
    if (cached) setFeed(cached);

    try {
      const res = await fetchApi<IntelligenceFeedResponse>(
        `/intelligence/feed?${params.toString()}`,
        { signal }
      );
      setFeed(res);
      writeSwrCache(cacheKey, res);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
    }
  }, [direction, evidence, symbolFilter, query]);

  useEffect(() => {
    const controller = new AbortController();
    loadFeed(controller.signal);
    return () => controller.abort();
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
  const totalDir = (stats?.bullish_count ?? 0) + (stats?.bearish_count ?? 0);
  const bullRatio = totalDir > 0 ? Math.round(((stats?.bullish_count ?? 0) / totalDir) * 100) : null;
  const factRatio =
    stats && stats.total_clusters > 0
      ? Math.round((stats.verified_fact_count / stats.total_clusters) * 100)
      : null;

  return (
    <div className="space-y-4">
      {/* Top Visual Row: Sentiment Gauges + 1-20D Catalyst Timeline */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <section className="xl:col-span-4 neon-gradient-card p-4 flex items-center justify-between gap-4">
          <div className="space-y-1.5 text-xs">
            <div className="font-bold text-sm">財經情報與官方重訊風向</div>
            <div className="text-[var(--text-secondary)]">
              獨立去重事件：<strong className="num-mono text-[var(--text-primary)]">{stats?.total_clusters ?? "--"} 則</strong>
            </div>
            <div className="text-[var(--text-secondary)]">
              利多 / 利空 / 中立：
              <span className="num-mono font-semibold ml-1">
                <em className="not-italic mkt-up-text">{stats?.bullish_count ?? 0}</em> /{" "}
                <em className="not-italic mkt-down-text">{stats?.bearish_count ?? 0}</em> /{" "}
                {stats?.neutral_count ?? 0}
              </span>
            </div>
            <div className="text-[var(--text-secondary)]">
              證交所重訊：<strong className="num-mono text-cyan-400">{stats?.verified_fact_count ?? 0}</strong> ·
              已合併轉載：<strong className="num-mono">{stats?.deduplicated_reposts_filtered ?? 0}</strong>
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
            <span className="text-xs sm:text-sm font-bold flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-purple-400" />
              未來 1～20 日市場重要事件日曆
            </span>
            <span className="num-mono text-xs text-[var(--text-muted)]">
              共 {(feed?.catalysts ?? []).length} 件
            </span>
          </div>

          <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">
            {(feed?.catalysts ?? []).slice(0, 8).map((cat) => (
              <div
                key={cat.id}
                className="terminal-subcard p-3 min-w-[215px] max-w-[245px] shrink-0 flex flex-col justify-between gap-1.5"
              >
                <div className="flex items-center justify-between text-xs num-mono">
                  <span className="text-[var(--accent-cyan)] font-bold">{cat.event_date}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${
                      cat.expected_volatility === "HIGH"
                        ? "bg-rose-500/15 text-rose-300"
                        : "bg-indigo-500/15 text-indigo-300"
                    }`}
                  >
                    波動 {cat.expected_volatility}
                  </span>
                </div>
                <div className="text-xs font-semibold line-clamp-1">{cat.title}</div>
                <div className="flex flex-wrap gap-1">
                  {cat.affected_symbols.slice(0, 4).map((s) => (
                    <Link
                      key={s}
                      href={`/stock/${encodeURIComponent(s)}`}
                      className="num-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-surface-3)] text-[var(--accent-cyan)] hover:underline"
                    >
                      {s}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* VNext P5: 2330 -> ETF Event Propagation Timeline (4-Tier Relation Taxonomy + 3-Layer Separation) */}
      <section className="terminal-card p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="text-sm sm:text-base font-bold flex items-center gap-1.5">
              <GitBranch className="w-4 h-4 text-[var(--accent-cyan)]" />
              台股事件傳導與 ETF 成分曝險時間線
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              嚴格區分「直接相關 / ETF成分曝險（附日期權重）/ 產業關聯 / 歷史共振」，並分開呈現已發生行情、模型輸出變化與推論
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {PROPAGATION_TARGETS.map(([code, lbl]) => (
              <button
                key={code}
                type="button"
                onClick={() => setPropSymbol(code)}
                className={`touch-target px-3 py-1.5 rounded-xl border font-bold cursor-pointer ${
                  propSymbol === code
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)]"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {/* ETF Exposure Pills for Selected Focus Symbol */}
        {(propagation?.etf_exposures ?? []).length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[var(--text-muted)] font-semibold">
              {propagation?.focus_symbol} 相關 ETF 權重曝險：
            </span>
            {(propagation?.etf_exposures ?? []).map((ex) => (
              <Link
                key={ex.symbol}
                href={`/stock/${encodeURIComponent(ex.symbol)}`}
                className="px-2.5 py-1 rounded-lg bg-purple-500/12 border border-purple-400/35 text-purple-200 num-mono font-semibold hover:border-purple-300"
              >
                {ex.symbol} {ex.name_zh} <strong>{ex.weight_pct}%</strong>{" "}
                <span className="text-[10px] opacity-80">({ex.constituents_as_of_date})</span>
              </Link>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          {(propagation?.timeline ?? []).slice(0, 4).map((item) => (
            <article key={`prop-${item.id}`} className="terminal-subcard p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="font-bold text-sm leading-snug">{item.title}</div>
                <a
                  href={item.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--accent-cyan)] shrink-0 inline-flex items-center gap-0.5 font-semibold hover:underline"
                >
                  來源 <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <div className="num-mono text-[11px] text-[var(--text-muted)]">
                {item.source_name} · 公告時間 {item.published_at_iso}
              </div>

              {/* 4-Tier Relation Badges */}
              <div className="flex flex-wrap gap-1.5">
                {item.relation_links.slice(0, 6).map((lk, idx) => (
                  <span
                    key={`${lk.symbol}-${idx}`}
                    title={lk.detail_zh}
                    className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${
                      RELATION_BADGE_CLS[lk.relation_type] ?? RELATION_BADGE_CLS.INDUSTRY_PEER
                    }`}
                  >
                    {lk.relation_label_zh} · {lk.symbol}
                    {lk.weight_pct != null ? ` (${lk.weight_pct}%)` : ""}
                  </span>
                ))}
              </div>

              {/* Compact 4-Layer Footer: Expand/Collapse Quantitative Evidence Layers */}
              <div className="pt-1.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--text-secondary)] truncate">
                  {item.inference.note_zh}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setExpandedPropIds((prev) =>
                      prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id]
                    )
                  }
                  className="shrink-0 font-bold text-teal-300 hover:text-teal-200 cursor-pointer"
                >
                  {expandedPropIds.includes(item.id) ? "收合量化細節 ▴" : "展開量化細節 ▾"}
                </button>
              </div>

              {expandedPropIds.includes(item.id) && (
              <div className="space-y-1.5 pt-1 text-[11px]">
                <div className="flex flex-wrap items-center gap-2 num-mono">
                  <span className="font-sans font-bold text-emerald-300">
                    [{item.observed_market.layer_label_zh}]
                  </span>
                  {item.observed_market.quotes.map((q) => (
                    <span key={q.symbol} className="text-[var(--text-secondary)]">
                      {q.symbol} {q.price.toFixed(2)} (
                      {q.change_pct != null ? `${q.change_pct > 0 ? "+" : ""}${q.change_pct}%` : "--"})
                    </span>
                  ))}
                </div>

                {item.model_output_change.etf_0050_snapshot && (
                  <div className="flex flex-wrap items-center gap-2 num-mono">
                    <span className="font-sans font-bold text-[var(--accent-cyan)]">
                      [{item.model_output_change.layer_label_zh}]
                    </span>
                    <Link
                      href={`/snapshot/${encodeURIComponent(item.model_output_change.etf_0050_snapshot.public_id)}`}
                      className="text-[var(--accent-cyan)] underline"
                    >
                      0050 5D 預估 {item.model_output_change.etf_0050_snapshot.expected_return_pct > 0 ? "+" : ""}
                      {item.model_output_change.etf_0050_snapshot.expected_return_pct}% (變動{" "}
                      {item.model_output_change.etf_0050_snapshot.delta_return_pct > 0 ? "+" : ""}
                      {item.model_output_change.etf_0050_snapshot.delta_return_pct}%) →
                    </Link>
                  </div>
                )}
              </div>
              )}
            </article>
          ))}
        </div>
      </section>

      {/* Filter Bar + Deduplicated Intelligence Cards with Verified Primary Ticker & Source Type Label */}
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
                className={`touch-target px-3 py-1.5 rounded-xl border cursor-pointer ${
                  direction === code
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)] font-bold"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                }`}
              >
                {lbl}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setEvidence(evidence === "VERIFIED_FACT" ? "ALL" : "VERIFIED_FACT")}
              className={`touch-target px-3 py-1.5 rounded-xl border cursor-pointer ${
                evidence === "VERIFIED_FACT"
                  ? "bg-purple-500/20 text-purple-300 border-purple-400/50 font-bold"
                  : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
              }`}
            >
              僅看證交所重訊
            </button>

            {symbolFilter && (
              <button
                type="button"
                onClick={() => setSymbolFilter("")}
                className="touch-target num-mono px-3 py-1.5 rounded-xl bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border border-[var(--border-strong)] font-bold cursor-pointer"
              >
                篩選標的：{symbolFilter} ×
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
                placeholder="搜尋股票代號或關鍵字…"
                className="w-full pl-8 pr-2.5 py-2 rounded-xl text-xs bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] focus:outline-none focus:border-[var(--border-strong)]"
              />
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              className="touch-target px-3 py-2 rounded-xl text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin text-cyan-400" : ""}`} />
              <span>同步</span>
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

            const primarySym = ev.primary_symbol ?? ev.affected_symbols[0] ?? "0050";
            const relatedSyms =
              ev.related_symbols ?? ev.affected_symbols.filter((s) => s !== primarySym);
            const isPortalOnly = ev.source_url_type === "SOURCE_PORTAL";

            return (
              <article
                key={ev.id}
                className="terminal-subcard p-4 flex flex-col justify-between gap-3 hover:border-[var(--border-strong)] transition"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-1.5 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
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
                    </div>
                    <span className="num-mono text-[11px] text-[var(--text-muted)]">
                      {ev.published_at_iso}
                    </span>
                  </div>

                  <h3 className="text-sm font-bold leading-snug line-clamp-2">
                    {ev.title}
                  </h3>
                </div>

                <div className="space-y-2.5">
                  {/* VNext P0: Strictly Separate Primary Ticker (K-line Target!) vs Related Tickers */}
                  <div className="space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[var(--text-muted)]">主標的：</span>
                        <button
                          type="button"
                          onClick={() => setSymbolFilter(primarySym)}
                          className="num-mono px-2 py-0.5 rounded-md bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] font-extrabold cursor-pointer"
                        >
                          {primarySym}
                        </button>
                      </div>

                      <Link
                        href={`/stock/${encodeURIComponent(primarySym)}`}
                        className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--accent-cyan)] font-bold num-mono"
                      >
                        看 {primarySym} K線 →
                      </Link>
                    </div>

                    {relatedSyms.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1 text-[11px]">
                        <span className="text-[var(--text-muted)]">關聯曝險：</span>
                        {relatedSyms.slice(0, 4).map((sym) => (
                          <button
                            key={sym}
                            type="button"
                            onClick={() => setSymbolFilter(sym)}
                            className="num-mono px-1.5 py-0.5 rounded bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            {sym}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Honest Source Link Classification: Direct Article vs Official Portal Entry */}
                  <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-[var(--text-muted)]">
                      {ev.source_name}
                    </span>
                    <a
                      href={ev.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`inline-flex items-center gap-1 shrink-0 font-semibold hover:underline ${
                        isPortalOnly ? "text-amber-300" : "text-[var(--accent-cyan)]"
                      }`}
                    >
                      <span>{ev.source_url_label_zh ?? (isPortalOnly ? "觀測站入口" : "原文連結")}</span>
                      <ExternalLink className="w-3 h-3" />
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
