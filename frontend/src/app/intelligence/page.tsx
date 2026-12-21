"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, GitBranch, Info, RefreshCw, Search } from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type EventPropagationResponse,
  type IntelligenceFeedResponse,
} from "@/lib/api";
import { RadialDonutGauge } from "@/components/charts/DualSmoothCurveChart";
import { formatPrice, formatSignedPct } from "@/lib/format";

const PROPAGATION_TARGETS = [
  ["2330", "2330 台積電"],
  ["2317", "2317 鴻海"],
  ["2454", "2454 聯發科"],
  ["0050", "0050 大盤權值"],
] as const;

const VOLATILITY_LABELS_ZH: Record<string, { label: string; cls: string }> = {
  HIGH: { label: "高波動", cls: "bg-rose-500/15 text-rose-300 border border-rose-400/30" },
  MEDIUM: { label: "中波動", cls: "bg-amber-500/15 text-amber-300 border border-amber-400/30" },
  LOW: { label: "低波動", cls: "bg-slate-700/50 text-slate-300 border border-slate-600/40" },
};

const PRICED_IN_LABELS: Record<string, { text: string; cls: string; tip: string }> = {
  INCREMENTAL_CATALYST: {
    text: "新消息催化",
    cls: "text-teal-300 bg-teal-500/12 border border-teal-400/25",
    tip: "事件發布時近期股價尚未大幅同向反映，可能帶來新一波短線關注。",
  },
  PARTIALLY_PRICED_IN: {
    text: "股價已先反映",
    cls: "text-amber-300 bg-amber-500/12 border border-amber-400/25",
    tip: "事件發布前股價已提前朝同一方向波動，需留意利多出盡或追價風險。",
  },
  CONTRARIAN_DIVERGENCE: {
    text: "股價與消息反向",
    cls: "text-purple-300 bg-purple-500/12 border border-purple-400/25",
    tip: "消息面多空與當日實際股價漲跌相反（例如利多不漲或利空抗跌），代表籌碼另有定見。",
  },
};

const MAGNITUDE_TIPS: Record<number, string> = {
  1: "L1 輕微訊號：例行資訊或邊際更新",
  2: "L2 一般事件：單一產業或次要新聞動態",
  3: "L3 中度影響：具明確營收、籌碼或產業連動意義",
  4: "L4 高度顯著：重大財報、法說、總經決策或官方重訊",
  5: "L5 極高衝擊：系統性宏觀政策或核心權值結構事件",
};

function isTwResearchableSymbol(sym: string): boolean {
  return /^\d{4,6}[A-Z]?$/i.test((sym || "").trim());
}

function stripTrailingMedia(title: string): string {
  return (title || "")
    .replace(
      /\s*(?:[-–—｜|]\s*)(?:CMoney\s*投資網誌|CMoney|Yahoo奇摩股市|Yahoo奇摩新聞|Yahoo財經|經濟日報|工商時報|鉅亨網|Anue鉅亨|MoneyDJ理財網|MoneyDJ|財訊快報|時報資訊|中央社|自由財經|聯合新聞網|ETtoday財經雲|商周財富網|今周刊)\s*$/i,
      ""
    )
    .trim();
}

function BullBearSplitDonut({ bullPct }: { bullPct: number | null }) {
  const hasVal = bullPct !== null && Number.isFinite(bullPct);
  const clamped = hasVal ? Math.max(0, Math.min(100, bullPct)) : 50;
  const r = 24;
  const c = 2 * Math.PI * r;
  const bullLen = (clamped / 100) * c;

  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative w-16 h-16">
        <svg viewBox="0 0 64 64" className="w-full h-full -rotate-90">
          <circle
            cx="32"
            cy="32"
            r={r}
            fill="none"
            stroke={hasVal ? "rgba(16, 185, 129, 0.35)" : "var(--bg-surface-3)"}
            strokeWidth="5.5"
          />
          {hasVal && (
            <circle
              cx="32"
              cy="32"
              r={r}
              fill="none"
              stroke="#F43F5E"
              strokeWidth="5.5"
              strokeLinecap="round"
              strokeDasharray={`${bullLen} ${c}`}
              style={{ transition: "stroke-dasharray 620ms cubic-bezier(0.22, 1, 0.36, 1)" }}
            />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center leading-tight">
          <span className="text-[10px] font-semibold text-rose-300">偏多</span>
          <span className="num-mono text-xs font-bold text-[var(--text-primary)]">
            {hasVal ? `${Math.round(clamped)}%` : "--"}
          </span>
        </div>
      </div>
      <span className="text-[11px] text-[var(--text-secondary)] text-center">多空紅綠比</span>
    </div>
  );
}

export default function IntelligenceCenterPage() {
  const [feed, setFeed] = useState<IntelligenceFeedResponse | null>(null);
  const [direction, setDirection] = useState<string>("ALL");
  const [evidence, setEvidence] = useState<string>("ALL");
  const [sortMode, setSortMode] = useState<"latest" | "importance">("latest");
  const [symbolFilter, setSymbolFilter] = useState<string>("");
  const [query, setQuery] = useState<string>("");
  const [syncing, setSyncing] = useState<boolean>(false);
  const [propSymbol, setPropSymbol] = useState<string>("2330");
  const [propagation, setPropagation] = useState<EventPropagationResponse | null>(null);
  const [expandedPropIds, setExpandedPropIds] = useState<number[]>([]);
  const [showAllMobileProp, setShowAllMobileProp] = useState<boolean>(false);
  const [mobileFeedLimit, setMobileFeedLimit] = useState<number>(6);
  const catalystStripRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const key = `ev_prop_v2:${propSymbol}`;
    const cached = readSwrCache<EventPropagationResponse>(key);
    if (cached) setPropagation(cached);
    fetchApi<EventPropagationResponse>(`/events/propagation?symbol=${encodeURIComponent(propSymbol)}&limit=6`)
      .then((res) => {
        setPropagation(res);
        writeSwrCache(key, res);
      })
      .catch(() => null);
  }, [propSymbol]);

  const loadFeed = useCallback(
    async (signal?: AbortSignal) => {
      const params = new URLSearchParams();
      if (direction !== "ALL") params.set("direction", direction);
      if (evidence !== "ALL") params.set("evidence", evidence);
      if (symbolFilter) params.set("symbol", symbolFilter);
      if (query.trim()) params.set("q", query.trim());
      params.set("sort", sortMode);

      const cacheKey = `intel_feed_v2:${params.toString()}`;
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
    },
    [direction, evidence, symbolFilter, query, sortMode]
  );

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

  const scrollCatalysts = (dir: -1 | 1) => {
    if (!catalystStripRef.current) return;
    catalystStripRef.current.scrollBy({ left: dir * 260, behavior: "smooth" });
  };

  const todayIso = useMemo(() => {
    const now = new Date();
    const tw = new Date(now.getTime() + 8 * 3600 * 1000);
    return tw.toISOString().slice(0, 10);
  }, []);

  const upcomingCatalysts = useMemo(() => {
    return (feed?.catalysts ?? [])
      .filter((c) => c.event_date >= todayIso)
      .map((c) => ({
        ...c,
        title: (c.title || "").replace("季度指數成分股調整盤後生效基準窗口", "季度指數調整生效"),
      }));
  }, [feed?.catalysts, todayIso]);

  const topPropItems = useMemo(() => (propagation?.timeline ?? []).slice(0, 4), [propagation?.timeline]);

  const lowerFeedEvents = useMemo(() => {
    const raw = feed?.events ?? [];
    const isDefaultUnfiltered =
      direction === "ALL" && evidence === "ALL" && !symbolFilter && !query.trim();
    const propIds = new Set(topPropItems.map((p) => p.id));
    const propTitles = new Set(topPropItems.map((p) => stripTrailingMedia(p.title)));

    return raw.filter((ev) => {
      const cleaned = stripTrailingMedia(ev.title);
      if (cleaned.includes("【測試】") || cleaned.includes("[測試]")) return false;
      if (isDefaultUnfiltered && (propIds.has(ev.id) || propTitles.has(cleaned))) {
        return false;
      }
      return true;
    });
  }, [feed?.events, direction, evidence, symbolFilter, query, topPropItems]);

  const stats = feed?.stats;
  const totalDir = (stats?.bullish_count ?? 0) + (stats?.bearish_count ?? 0);
  const bullRatio = totalDir > 0 ? Math.round(((stats?.bullish_count ?? 0) / totalDir) * 100) : null;
  const factRatio =
    stats && stats.total_clusters > 0
      ? Math.round((stats.verified_fact_count / stats.total_clusters) * 100)
      : null;

  const latest0050Snap = topPropItems[0]?.model_output_change?.etf_0050_snapshot ?? null;

  return (
    <div className="space-y-4">
      {/* Top Visual Row: Sentiment Gauges + Future 1-20D Catalyst Timeline */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <section className="xl:col-span-4 terminal-card p-4 flex items-center justify-between gap-4">
          <div className="space-y-1.5 text-xs">
            <div className="font-bold text-sm text-[var(--text-primary)]">財經情報與官方重訊風向</div>
            <div className="text-[var(--text-secondary)]">
              獨立去重事件：<strong className="num-mono text-[var(--text-primary)]">{stats?.total_clusters ?? "--"} 則</strong>
            </div>
            <div className="text-[var(--text-secondary)]">
              利多 / 利空 / 中性：
              <span className="num-mono font-semibold ml-1">
                <em className="not-italic mkt-up-text">{stats?.bullish_count ?? 0}</em> /{" "}
                <em className="not-italic mkt-down-text">{stats?.bearish_count ?? 0}</em> /{" "}
                {stats?.neutral_count ?? 0}
              </span>
            </div>
            <div className="text-[var(--text-secondary)]">
              證交所重訊：<strong className="num-mono text-teal-300">{stats?.verified_fact_count ?? 0}</strong> ·
              已合併轉載：<strong className="num-mono">{stats?.deduplicated_reposts_filtered ?? 0}</strong>
            </div>
          </div>

          <div className="flex items-center gap-3.5 shrink-0">
            <BullBearSplitDonut bullPct={bullRatio} />
            <RadialDonutGauge valuePct={factRatio} label="官方重訊比" gradId="intelFactGrad" />
          </div>
        </section>

        {/* Horizontal 1-20D Catalyst Strip with Scroll Controls & Right Fade Mask */}
        <section className="xl:col-span-8 terminal-card p-4 flex flex-col justify-between gap-2.5 overflow-hidden">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs sm:text-sm font-bold flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-teal-400" />
              未來 1～20 日市場重要事件日曆
            </span>
            <div className="flex items-center gap-1.5">
              <span className="num-mono text-xs text-[var(--text-muted)] mr-1">
                共 {upcomingCatalysts.length} 件待發生
              </span>
              <button
                type="button"
                aria-label="向左捲動日曆"
                onClick={() => scrollCatalysts(-1)}
                className="w-7 h-7 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] inline-flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="向右捲動日曆"
                onClick={() => scrollCatalysts(1)}
                className="w-7 h-7 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] inline-flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="relative">
            <div
              ref={catalystStripRef}
              className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1 pr-10 scroll-smooth"
            >
              {upcomingCatalysts.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)] py-4">近期無待發生重大日曆事件</div>
              ) : (
                upcomingCatalysts.slice(0, 10).map((cat) => {
                  const vol =
                    VOLATILITY_LABELS_ZH[(cat.expected_volatility || "").toUpperCase()] ??
                    VOLATILITY_LABELS_ZH.MEDIUM;
                  return (
                    <div
                      key={cat.id}
                      className="terminal-subcard p-3 min-w-[215px] max-w-[240px] shrink-0 flex flex-col justify-between gap-1.5"
                    >
                      <div className="flex items-center justify-between text-xs num-mono">
                        <span className="text-teal-300 font-bold">{cat.event_date}</span>
                        <span className={`px-1.5 py-0.5 rounded text-[11px] font-semibold ${vol.cls}`}>
                          {vol.label}
                        </span>
                      </div>
                      <div className="text-xs font-semibold line-clamp-1" title={cat.title}>
                        {cat.title}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {cat.affected_symbols.slice(0, 4).map((s) =>
                          isTwResearchableSymbol(s) ? (
                            <Link
                              key={s}
                              href={`/stock/${encodeURIComponent(s)}`}
                              className="num-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-surface-3)] text-teal-300 hover:underline"
                            >
                              {s}
                            </Link>
                          ) : (
                            <Link
                              key={s}
                              href="/global"
                              className="num-mono text-[11px] px-1.5 py-0.5 rounded bg-[var(--bg-surface-3)] text-slate-300 hover:underline"
                            >
                              {s}
                            </Link>
                          )
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            {upcomingCatalysts.length > 3 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-[#0D1424] to-transparent"
              />
            )}
          </div>
        </section>
      </div>

      {/* Upper Propagation Radar: Top Summary Strip + Clean 4-Layer Cards */}
      <section className="terminal-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="text-sm sm:text-base font-bold flex items-center gap-1.5">
              <GitBranch className="w-4 h-4 text-teal-400" />
              重點標的事件傳導雷達
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              自動過濾直接關聯重訊與供應鏈新聞，換算成分 ETF 曝險權重（點擊細節可核對當時報價與快照）
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {PROPAGATION_TARGETS.map(([code, lbl]) => (
              <button
                key={code}
                type="button"
                onClick={() => setPropSymbol(code)}
                className={`touch-target px-3 py-1.5 rounded-xl border font-medium cursor-pointer transition ${
                  propSymbol === code
                    ? "bg-teal-400/12 text-teal-300 border-teal-400/30 hover:bg-teal-400/20 font-semibold"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {/* Single Top Overview Strip (Deduplicates repeated ETF pills across cards) */}
        <div className="rounded-xl bg-slate-900/65 border border-slate-700/50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-200 whitespace-nowrap">
              今日連動總覽｜{propagation?.focus_symbol ?? propSymbol}
              {propagation?.focus_change_pct != null && (
                <span
                  className={`num-mono ml-1.5 ${
                    propagation.focus_change_pct > 0
                      ? "mkt-up-text"
                      : propagation.focus_change_pct < 0
                        ? "mkt-down-text"
                        : "text-slate-300"
                  }`}
                >
                  {formatSignedPct(propagation.focus_change_pct, 2)}
                </span>
              )}
            </span>
            {latest0050Snap && (
              <span className="text-[var(--text-secondary)] num-mono whitespace-nowrap">
                · 0050 5日預估 {formatSignedPct(latest0050Snap.expected_return_pct, 2)}
              </span>
            )}
            {(propagation?.etf_exposures ?? []).length > 0 && (
              <span className="text-[var(--text-muted)] whitespace-nowrap">· 成分曝險：</span>
            )}
            {(propagation?.etf_exposures ?? []).slice(0, 5).map((ex) => (
              <Link
                key={ex.symbol}
                href={`/stock/${encodeURIComponent(ex.symbol)}`}
                title={`${ex.symbol} ${ex.name_zh}｜持有權重 ${ex.weight_pct}%（資料基準 ${ex.constituents_as_of_date}）`}
                className="whitespace-nowrap px-2 py-0.5 rounded-md bg-slate-800/90 border border-slate-600/50 text-slate-200 num-mono font-medium hover:border-teal-400/50"
              >
                {ex.symbol} <strong className="text-teal-300">{ex.weight_pct}%</strong>
              </Link>
            ))}
          </div>
          <span
            title="成分權重係依最新公開投信成分表估算直接連動比例；實際盤面仍受其他成分股與期現貨折溢價影響，不代表單一事件必然帶動同等漲跌幅。"
            className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] cursor-help shrink-0"
          >
            <Info className="w-3.5 h-3.5" />
            權重換算說明
          </span>
        </div>

        {/* 4-Layer Streamlined Event Cards (Mobile shows top 2 first to prevent scroll fatigue) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {topPropItems.map((item, idx) => {
            const cleanTitle = stripTrailingMedia(item.title);
            const hideOnMobile = !showAllMobileProp && idx >= 2;
            const dirLabel =
              item.impact_direction === "BULLISH"
                ? { text: "偏多訊號", cls: "mkt-up-badge", bar: "border-l-[#F43F5E]" }
                : item.impact_direction === "BEARISH"
                  ? { text: "偏空警戒", cls: "mkt-down-badge", bar: "border-l-[#10B981]" }
                  : { text: "中性觀察", cls: "mkt-flat-badge", bar: "border-l-amber-400" };

            const primaryRel = item.relation_links[0];
            const etfLinks = item.relation_links.filter((lk) => lk.relation_type === "ETF_EXPOSURE");
            const etfHoverDetail = etfLinks
              .map((lk) => `${lk.symbol}${lk.weight_pct != null ? ` (${lk.weight_pct}%)` : ""}`)
              .join("、");
            const isExpanded = expandedPropIds.includes(item.id);
            const isPortal = item.source_url_type === "SOURCE_PORTAL";

            return (
              <article
                key={`prop-${item.id}`}
                className={`${hideOnMobile ? "hidden md:flex" : "flex"} terminal-subcard p-4 flex-col justify-between gap-2.5 transition`}
              >
                {/* Layer 1: Signal Badges (max 2) + Source/Time */}
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className={`px-2 py-0.5 rounded font-semibold shrink-0 ${dirLabel.cls}`}>
                      {dirLabel.text}
                    </span>
                    {primaryRel && (
                      <span
                        title={primaryRel.detail_zh}
                        className="px-2 py-0.5 rounded bg-white/[0.03] text-slate-300 border border-white/10 text-[11px] font-medium truncate whitespace-nowrap"
                      >
                        {primaryRel.relation_label_zh} · {primaryRel.symbol}
                      </span>
                    )}
                  </div>
                  <span className="num-mono text-[11px] text-[var(--text-muted)] shrink-0">
                    {item.source_name} · {item.published_at_iso.slice(5, 16)}
                  </span>
                </div>

                {/* Layer 2: Bold 2-line Headline */}
                <h3 className="text-[15px] sm:text-base font-bold leading-snug text-[var(--text-primary)] line-clamp-2">
                  {cleanTitle}
                </h3>

                {/* Layer 3: Plain-Language AI Takeaway with Left Color Bar */}
                <div
                  className={`pl-2.5 border-l-2 ${dirLabel.bar} text-[13px] leading-relaxed text-[var(--text-secondary)]`}
                >
                  {item.inference.note_zh}
                </div>

                {/* Layer 4: Compact ETF Ripple Summary + Expand / Source Link */}
                <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs">
                  <span
                    title={etfHoverDetail ? `波及 ETF 權重明細：${etfHoverDetail}` : "單一標的或跨市場觀察事件"}
                    className="text-[var(--text-muted)] truncate cursor-help"
                  >
                    {etfLinks.length > 0
                      ? `波及：${etfLinks[0].symbol}${
                          etfLinks[0].weight_pct != null ? ` (${etfLinks[0].weight_pct}%)` : ""
                        }${etfLinks.length > 1 ? ` 等 ${etfLinks.length} 檔 ETF` : ""}`
                      : `主關聯標的：${primaryRel?.symbol ?? propSymbol}`}
                  </span>

                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedPropIds((prev) =>
                          prev.includes(item.id) ? prev.filter((x) => x !== item.id) : [...prev, item.id]
                        )
                      }
                      className="font-semibold text-slate-300 hover:text-teal-300 cursor-pointer"
                    >
                      {isExpanded ? "收合細節 ▴" : "展開量化細節 ▾"}
                    </button>
                    <a
                      href={item.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-teal-300 hover:text-teal-200 inline-flex items-center gap-0.5 font-semibold hover:underline"
                    >
                      {isPortal ? "前往 MOPS" : "閱讀原文"} <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>

                {isExpanded && (
                  <div className="rounded-lg bg-slate-900/70 border border-slate-700/50 p-2.5 space-y-1.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2 num-mono">
                      <span className="font-sans font-semibold text-slate-300">
                        [{item.observed_market.layer_label_zh}]
                      </span>
                      {item.observed_market.quotes.map((q) => (
                        <span key={q.symbol} className="text-[var(--text-secondary)]">
                          {q.symbol} {formatPrice(q.price, 2)} (
                          {q.change_pct != null ? formatSignedPct(q.change_pct, 2) : "--"})
                        </span>
                      ))}
                    </div>

                    {etfHoverDetail && (
                      <div className="text-[var(--text-muted)]">
                        成分權重明細：<span className="num-mono text-slate-300">{etfHoverDetail}</span>
                      </div>
                    )}

                    {item.model_output_change.etf_0050_snapshot && (
                      <div className="flex flex-wrap items-center gap-2 num-mono">
                        <span className="font-sans font-semibold text-teal-300">
                          [{item.model_output_change.layer_label_zh}]
                        </span>
                        <Link
                          href={`/snapshot/${encodeURIComponent(item.model_output_change.etf_0050_snapshot.public_id)}`}
                          className="text-teal-300 hover:underline"
                        >
                          0050 5D 預估 {formatSignedPct(item.model_output_change.etf_0050_snapshot.expected_return_pct, 2)}{" "}
                          (較前次變動 {formatSignedPct(item.model_output_change.etf_0050_snapshot.delta_return_pct, 2)}) →
                        </Link>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>

        {topPropItems.length > 2 && (
          <button
            type="button"
            onClick={() => setShowAllMobileProp((v) => !v)}
            className="md:hidden w-full py-2 rounded-xl bg-white/[0.03] border border-white/10 text-xs font-medium text-[var(--text-secondary)] inline-flex items-center justify-center gap-1 cursor-pointer"
          >
            <span>{showAllMobileProp ? "收合次要傳導事件" : `展開其餘 ${topPropItems.length - 2} 則傳導事件`}</span>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAllMobileProp ? "rotate-180" : ""}`} />
          </button>
        )}
      </section>

      {/* Filter Bar + Time-Sorted Deduplicated Intelligence Feed */}
      <section className="terminal-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                ["ALL", "全部情報"],
                ["BULLISH", "利多催化"],
                ["BEARISH", "利空警戒"],
                ["NEUTRAL", "中性公告"],
              ] as const
            ).map(([code, lbl]) => (
              <button
                key={code}
                type="button"
                onClick={() => setDirection(code)}
                className={`touch-target px-3 py-1.5 rounded-xl border cursor-pointer transition font-medium ${
                  direction === code
                    ? "bg-teal-400/12 text-teal-300 border-teal-400/30 hover:bg-teal-400/20 font-semibold"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                }`}
              >
                {lbl}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setEvidence(evidence === "VERIFIED_FACT" ? "ALL" : "VERIFIED_FACT")}
              className={`touch-target px-3 py-1.5 rounded-xl border cursor-pointer transition ${
                evidence === "VERIFIED_FACT"
                  ? "bg-slate-800/95 text-amber-300 border-amber-400/50 font-bold"
                  : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
              }`}
            >
              僅看證交所重訊
            </button>

            {symbolFilter && (
              <button
                type="button"
                onClick={() => setSymbolFilter("")}
                className="touch-target num-mono px-3 py-1.5 rounded-xl bg-slate-800/95 text-teal-300 border border-teal-400/50 font-bold cursor-pointer"
              >
                篩選：{symbolFilter} ×
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSortMode("latest")}
                className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                  sortMode === "latest"
                    ? "bg-slate-700/80 text-slate-100 font-semibold"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                最新時間
              </button>
              <button
                type="button"
                onClick={() => setSortMode("importance")}
                className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                  sortMode === "importance"
                    ? "bg-slate-700/80 text-slate-100 font-semibold"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                重要度
              </button>
            </div>

            <div className="relative w-44 sm:w-56">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜尋代號或關鍵字…"
                className="w-full pl-8 pr-2.5 py-2 rounded-xl text-xs bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] focus:outline-none focus:border-[var(--border-strong)]"
              />
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              className="touch-target px-3 py-2 rounded-xl text-xs border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin text-teal-400" : ""}`} />
              <span>同步</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {lowerFeedEvents.map((ev, idx) => {
            const hideMobileExtra = idx >= mobileFeedLimit;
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
            const isTwSym = isTwResearchableSymbol(primarySym);
            const cleanTitle = stripTrailingMedia(ev.title);
            const magTip = MAGNITUDE_TIPS[ev.impact_magnitude] ?? "事件影響強度等級（L1 輕微 ～ L5 極高）";

            return (
              <article
                key={ev.id}
                className={`${hideMobileExtra ? "hidden md:flex" : "flex"} terminal-subcard p-4 flex-col justify-between gap-3 transition`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-1.5 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        title={magTip}
                        className={`px-2 py-0.5 rounded font-semibold cursor-help ${dirCls}`}
                      >
                        {ev.impact_direction === "BULLISH"
                          ? "利多"
                          : ev.impact_direction === "BEARISH"
                            ? "利空"
                            : "中性"}{" "}
                        L{ev.impact_magnitude}
                      </span>
                      <span
                        title={pBadge.tip}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-help ${pBadge.cls}`}
                      >
                        {pBadge.text}
                      </span>
                    </div>
                    <span className="num-mono text-[11px] text-[var(--text-muted)] shrink-0">
                      {ev.published_at_iso}
                    </span>
                  </div>

                  <h3 className="text-[15px] font-bold leading-snug text-[var(--text-primary)] line-clamp-2">
                    {cleanTitle}
                  </h3>
                </div>

                <div className="space-y-2.5">
                  <div className="space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[var(--text-muted)]">主標的：</span>
                        <button
                          type="button"
                          onClick={() => setSymbolFilter(primarySym)}
                          className="num-mono px-2 py-0.5 rounded-md bg-slate-800/90 border border-slate-600/60 text-teal-300 font-bold hover:border-teal-400/50 cursor-pointer"
                        >
                          {primarySym}
                        </button>
                      </div>

                      {isTwSym ? (
                        <Link
                          href={`/stock/${encodeURIComponent(primarySym)}`}
                          className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-slate-200 font-semibold num-mono"
                        >
                          看 {primarySym} K線 →
                        </Link>
                      ) : (
                        <Link
                          href="/global"
                          className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-slate-200 font-semibold"
                        >
                          看國際走勢 →
                        </Link>
                      )}
                    </div>

                    {relatedSyms.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1 text-[11px] min-h-[24px]">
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
                    ) : (
                      <div className="flex items-center text-[11px] text-[var(--text-muted)] min-h-[24px]">
                        關聯範圍：單一公司／獨立公告事件
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-[var(--text-muted)]">{ev.source_name}</span>
                    <a
                      href={ev.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`inline-flex items-center gap-1 shrink-0 font-semibold hover:underline ${
                        isPortalOnly ? "text-amber-300" : "text-teal-300"
                      }`}
                    >
                      <span>{isPortalOnly ? "前往 MOPS" : "閱讀原文"}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {lowerFeedEvents.length > mobileFeedLimit && (
          <button
            type="button"
            onClick={() => setMobileFeedLimit((n) => n + 8)}
            className="md:hidden w-full py-2.5 rounded-xl bg-teal-400/12 border border-teal-400/30 text-teal-300 text-xs font-medium cursor-pointer"
          >
            展開更多財經情報（剩餘 {lowerFeedEvents.length - mobileFeedLimit} 則）▾
          </button>
        )}
      </section>
    </div>
  );
}
