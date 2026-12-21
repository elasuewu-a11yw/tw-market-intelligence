"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  ArrowLeftRight,
  ArrowUpDown,
  Check,
  Filter,
  Layers,
  Loader2,
  PieChart,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type CatalogSearchItem,
  type InstrumentItem,
  type MarketComparisonResponse,
  type MarketOverviewResponse,
  type OnboardSymbolResponse,
} from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import { StateBadge } from "@/components/ui/StatePrimitives";
import { ActionBadge } from "@/components/ui/ActionStanceCard";
import { MultiStockCompareChart } from "@/components/charts/MultiStockCompareChart";
import { EtfSameBasisCompareCard } from "@/components/charts/EtfSameBasisCompareCard";

type RadarViewTab = "watchlist" | "screener" | "compare" | "etf";

export default function OpportunityRadarPage() {
  const { watchlist, toggleWatchlist } = useTerminalPreferences();
  const [items, setItems] = useState<InstrumentItem[]>([]);
  const [viewTab, setViewTabState] = useState<RadarViewTab>("watchlist");
  const setViewTab = (t: RadarViewTab) => {
    setViewTabState(t);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", t);
      window.history.replaceState({}, "", url.toString());
    }
  };

  // Multi-Criteria Screener Filters
  const [category, setCategory] = useState<"ALL" | "ETF" | "EQUITY" | "CUSTOM">("ALL");
  const [actionFilter, setActionFilter] = useState<"ALL" | "BULL" | "HOLD" | "BEAR">("ALL");
  const [minFactorScore, setMinFactorScore] = useState<number | null>(null);
  const [minPred5dPct, setMinPred5dPct] = useState<number | null>(null);
  const [minYieldPct, setMinYieldPct] = useState<number | null>(null);
  const [minWhale400Pct, setMinWhale400Pct] = useState<number | null>(null);
  const [sortBy, setSortBy] = useState<"pred5d" | "factor" | "chg">("pred5d");
  const [query, setQuery] = useState("");
  const [mobileFilterOpen, setMobileFilterOpen] = useState<boolean>(false);

  // Dynamic Taiwan Stock Search & Onboarding
  const [addInput, setAddInput] = useState("");
  const [catalogHits, setCatalogHits] = useState<CatalogSearchItem[]>([]);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [onboardingSym, setOnboardingSym] = useState<string | null>(null);
  const [onboardBanner, setOnboardBanner] = useState<{
    tone: "ok" | "warn" | "err";
    text: string;
  } | null>(null);

  // Multi-Stock Side-by-Side Comparison Studio
  const [compareSyms, setCompareSyms] = useState<string[]>(["0050", "006208", "2330"]);
  const [compareData, setCompareData] = useState<MarketComparisonResponse | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const tab = params.get("tab");
    if (tab === "screener") setViewTab("screener");
    else if (tab === "compare") setViewTab("compare");
    else if (tab === "etf") setViewTab("etf");
    else if (tab === "watchlist") setViewTab("watchlist");

    const cmp = params.get("compare");
    if (cmp) {
      const parsed = cmp
        .split(",")
        .map((x) => x.trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 4);
      if (parsed.length > 0) {
        setCompareSyms(parsed);
        setViewTab("compare");
      }
    }
  }, []);

  const loadOverview = useCallback(() => {
    const cached =
      readSwrCache<MarketOverviewResponse>("home_v3_overview") ??
      readSwrCache<MarketOverviewResponse>("overview");
    if (cached) setItems(cached.quotes);
    fetchApi<MarketOverviewResponse>("/market/overview")
      .then((res) => {
        setItems(res.quotes);
        writeSwrCache("overview", res);
      })
      .catch(() => null);
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (viewTab !== "compare" || compareSyms.length === 0) return;
    fetchApi<MarketComparisonResponse>(
      `/market/compare?symbols=${encodeURIComponent(compareSyms.join(","))}`
    )
      .then(setCompareData)
      .catch(() => null);
  }, [viewTab, compareSyms, items.length]);

  useEffect(() => {
    if (!catalogOpen) return;
    const timer = setTimeout(() => {
      fetchApi<{ items: CatalogSearchItem[] }>(
        `/instruments/catalog/search?q=${encodeURIComponent(addInput.trim())}&limit=10`
      )
        .then((res) => setCatalogHits(res.items))
        .catch(() => setCatalogHits([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [addInput, catalogOpen]);

  const handleOnboardSymbol = async (rawSym: string) => {
    const clean = rawSym.trim().toUpperCase();
    if (!clean) return;
    setOnboardingSym(clean);
    setOnboardBanner(null);
    try {
      const res = await fetchApi<OnboardSymbolResponse>("/instruments/onboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: clean }),
      });
      if (!watchlist.includes(res.symbol)) {
        toggleWatchlist(res.symbol);
      }
      setAddInput("");
      setCatalogOpen(false);

      if (res.sufficiency_gate === "INSUFFICIENT_UNDER_30D") {
        setOnboardBanner({
          tone: "warn",
          text: `已新增 ${res.symbol}（${res.instrument.name_zh}），但歷史交易日僅 ${res.bar_count} 日（<30日），暫停生成預測，僅開啟行情追蹤。`,
        });
      } else if (res.sufficiency_gate === "COLD_START_UNDER_240D") {
        setOnboardBanner({
          tone: "warn",
          text: `已新增 ${res.symbol}（${res.instrument.name_zh}，${res.bar_count} 日K），啟用冷啟動收縮模型並產生 ${res.predictions_generated} 筆預測！`,
        });
      } else {
        setOnboardBanner({
          tone: "ok",
          text: `成功納入追蹤：${res.symbol} ${res.instrument.name_zh}（${res.instrument.market} · ${res.bar_count} 筆日K · 已完成八因子與多期限預測）！`,
        });
      }
      loadOverview();
      window.dispatchEvent(new CustomEvent("twmi-quotes-refreshed"));
    } catch {
      setOnboardBanner({
        tone: "err",
        text: `查無代號「${clean}」之台股上市／上櫃公開交易資料，請確認股票代號。`,
      });
    } finally {
      setOnboardingSym(null);
    }
  };

  const handleRemoveCustom = async (sym: string) => {
    try {
      await fetchApi(`/instruments/${encodeURIComponent(sym)}`, { method: "DELETE" });
      setCompareSyms((prev) => prev.filter((x) => x !== sym));
      loadOverview();
      window.dispatchEvent(new CustomEvent("twmi-quotes-refreshed"));
    } catch {
      // Ignore
    }
  };

  const toggleCompareSymbol = (sym: string) => {
    setCompareSyms((prev) => {
      if (prev.includes(sym)) {
        return prev.length > 1 ? prev.filter((s) => s !== sym) : prev;
      }
      if (prev.length >= 4) {
        return [...prev.slice(1), sym];
      }
      return [...prev, sym];
    });
  };

  const customCount = useMemo(() => items.filter((i) => i.is_custom).length, [items]);

  const activeFilterCount =
    (category !== "ALL" ? 1 : 0) +
    (actionFilter !== "ALL" ? 1 : 0) +
    (minFactorScore !== null ? 1 : 0) +
    (minPred5dPct !== null ? 1 : 0) +
    (minYieldPct !== null ? 1 : 0) +
    (minWhale400Pct !== null ? 1 : 0);

  const resetAllFilters = () => {
    setCategory("ALL");
    setActionFilter("ALL");
    setMinFactorScore(null);
    setMinPred5dPct(null);
    setMinYieldPct(null);
    setMinWhale400Pct(null);
    setQuery("");
  };

  const filtered = useMemo(() => {
    const base = items.filter((item) => {
      if (viewTab === "watchlist" && !watchlist.includes(item.symbol)) return false;

      if (viewTab === "screener") {
        if (category === "ETF" && item.category !== "ETF") return false;
        if (category === "EQUITY" && item.category !== "EQUITY") return false;
        if (category === "CUSTOM" && !item.is_custom) return false;

        const ac = item.action_signal?.code;
        if (actionFilter === "BULL" && ac !== "BUY" && ac !== "ACCUMULATE") return false;
        if (actionFilter === "HOLD" && ac !== "HOLD") return false;
        if (actionFilter === "BEAR" && ac !== "REDUCE" && ac !== "SELL") return false;

        if (minFactorScore !== null && (item.composite_factor_score ?? -999) < minFactorScore) {
          return false;
        }
        if (minPred5dPct !== null && (item.pred_5d_pct ?? -999) < minPred5dPct) {
          return false;
        }
        if (minYieldPct !== null && (item.dividend_yield_pct ?? -1) < minYieldPct) {
          return false;
        }
        if (minWhale400Pct !== null && (item.whale_400_pct ?? -1) < minWhale400Pct) {
          return false;
        }
      }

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
      if (sortBy === "factor") {
        return (b.composite_factor_score ?? -99) - (a.composite_factor_score ?? -99);
      }
      return (b.change_pct ?? -99) - (a.change_pct ?? -99);
    });
  }, [
    items,
    viewTab,
    watchlist,
    category,
    actionFilter,
    minFactorScore,
    minPred5dPct,
    minYieldPct,
    minWhale400Pct,
    query,
    sortBy,
  ]);

  return (
    <div className="space-y-4">
      {/* Top Header: Taiwan Stock Dynamic Onboarding + Clean 4-Tab Destination Split */}
      <section className="terminal-card neon-gradient-card p-4 space-y-3.5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h1 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
              市場總覽・自選追蹤與多條件選股中心
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              已將「我的自選」、「多條件選股」、「多檔走勢比較」與「ETF 結構比較」清楚分流，畫面清爽不擁擠
            </p>
          </div>

          <div className="relative w-full md:w-96">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={addInput}
                  onFocus={() => setCatalogOpen(true)}
                  onBlur={() => setTimeout(() => setCatalogOpen(false), 220)}
                  onChange={(e) => {
                    setAddInput(e.target.value);
                    setCatalogOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && addInput.trim()) {
                      handleOnboardSymbol(addInput);
                    }
                  }}
                  placeholder="新增上市櫃代號 (例: 2379、6488、00713)"
                  className="w-full pl-9 pr-3 py-2 rounded-xl text-xs sm:text-sm bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] focus:border-teal-400 focus:outline-none text-white"
                />
              </div>
              <button
                type="button"
                disabled={Boolean(onboardingSym) || !addInput.trim()}
                onClick={() => handleOnboardSymbol(addInput)}
                className="px-3.5 py-2 rounded-xl bg-teal-400 text-slate-950 font-extrabold text-xs sm:text-sm inline-flex items-center gap-1 shrink-0 disabled:opacity-50 cursor-pointer"
              >
                {onboardingSym ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>新增追蹤</span>
              </button>
            </div>

            {catalogOpen && catalogHits.length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-xl bg-[var(--bg-surface-1)] border border-teal-400/40 shadow-2xl overflow-hidden z-40 max-h-72 overflow-y-auto">
                {catalogHits.map((hit) => (
                  <button
                    key={hit.symbol}
                    type="button"
                    disabled={Boolean(onboardingSym)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      if (!hit.already_added) {
                        handleOnboardSymbol(hit.symbol);
                      }
                    }}
                    className="w-full px-3 py-2.5 text-left text-xs sm:text-sm hover:bg-[var(--bg-surface-2)] flex items-center justify-between gap-2 border-b last:border-b-0 border-[var(--border-subtle)] cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="num-mono font-bold text-teal-300">{hit.symbol}</span>
                      <span className="font-semibold text-white truncate">{hit.name_zh}</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--bg-surface-3)] text-[var(--text-secondary)]">
                        {hit.market}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 num-mono text-xs">
                      {hit.close_price != null && <span>{hit.close_price}</span>}
                      {hit.already_added ? (
                        <span className="text-emerald-400 inline-flex items-center gap-0.5">
                          <Check className="w-3.5 h-3.5" /> 已納入
                        </span>
                      ) : (
                        <span className="text-teal-300 font-semibold">+ 加入</span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {onboardBanner && (
          <div
            className={`px-3.5 py-2.5 rounded-xl text-xs flex items-center justify-between gap-2 ${
              onboardBanner.tone === "ok"
                ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                : onboardBanner.tone === "warn"
                  ? "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                  : "bg-rose-500/15 text-rose-300 border border-rose-500/30"
            }`}
          >
            <span>{onboardBanner.text}</span>
            <button
              type="button"
              onClick={() => setOnboardBanner(null)}
              className="p-1 opacity-80 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Clean 4-Tab Bar + Portfolio Management Link */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-2xl bg-[var(--bg-surface-2)]/90 border border-[var(--border-subtle)] text-xs">
            {(
              [
                ["watchlist", `★ 我的自選 (${watchlist.length})`, Star],
                ["screener", `多條件選股 (${items.length})`, Filter],
                ["compare", `多檔走勢比較 (${compareSyms.length})`, ArrowLeftRight],
                ["etf", "ETF 同基準比較", Layers],
              ] as const
            ).map(([code, label, Icon]) => (
              <button
                key={code}
                type="button"
                onClick={() => setViewTab(code)}
                className={`touch-target px-3 py-1.5 rounded-xl font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
                  viewTab === code
                    ? "bg-gradient-to-r from-teal-400 to-cyan-400 text-slate-950"
                    : "text-[var(--text-secondary)] hover:text-white"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <Link
            href="/dividend?tab=xray"
            className="text-xs font-bold text-teal-300 hover:text-teal-200 inline-flex items-center gap-1"
          >
            <PieChart className="w-3.5 h-3.5" />
            <span>前往持股健檢 2.0 與壓力測試 →</span>
          </Link>
        </div>
      </section>

      {/* VIEW 1 & 2: MY WATCHLIST OR MULTI-CRITERIA SCREENER */}
      {(viewTab === "watchlist" || viewTab === "screener") && (
        <section className="terminal-card overflow-hidden">
          {/* Toolbar: Search + Sort + Mobile Bottom-Sheet Filter Trigger / Desktop Filter Bar */}
          <div className="p-3.5 sm:p-4 border-b border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[180px] sm:max-w-xs">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜尋清單內代號、名稱或產業…"
                  className="w-full pl-9 pr-3 py-1.5 rounded-xl text-xs sm:text-sm bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] focus:outline-none focus:border-teal-400 text-white"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {viewTab === "screener" && (
                  <button
                    type="button"
                    onClick={() => setMobileFilterOpen(true)}
                    className="md:hidden touch-target px-3 py-1.5 rounded-xl bg-teal-500/15 border border-teal-400/40 text-teal-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>篩選條件 {activeFilterCount > 0 ? `(${activeFilterCount})` : ""}</span>
                  </button>
                )}

                <div className="flex items-center gap-1 text-xs">
                  <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  {(
                    [
                      ["pred5d", "5D預期"],
                      ["factor", "AI評分"],
                      ["chg", "當日漲跌"],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setSortBy(k)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer ${
                        sortBy === k
                          ? "border-teal-400/50 text-teal-200 bg-teal-500/15 font-bold"
                          : "border-[var(--border-subtle)] text-[var(--text-muted)]"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Desktop Multi-Criteria Screener Filter Row (Hidden on Mobile — Mobile uses Bottom Sheet!) */}
            {viewTab === "screener" && (
              <div className="hidden md:flex flex-wrap items-center gap-2 pt-1 text-xs">
                {(
                  [
                    ["ALL", `全部 (${items.length})`],
                    ["ETF", "ETF"],
                    ["EQUITY", "個股"],
                    ["CUSTOM", `自訂 (${customCount})`],
                  ] as const
                ).map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setCategory(code)}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer font-semibold ${
                      category === code
                        ? "bg-teal-500/20 text-teal-200 border-teal-400/45"
                        : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}

                <select
                  aria-label="AI評級篩選"
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value as typeof actionFilter)}
                  className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
                >
                  <option value="ALL">AI 評級：不限</option>
                  <option value="BULL">AI 評級：買入 / 偏多</option>
                  <option value="HOLD">AI 評級：觀望持有</option>
                  <option value="BEAR">AI 評級：減碼 / 保守</option>
                </select>

                <select
                  aria-label="八因子分數門檻"
                  value={minFactorScore ?? ""}
                  onChange={(e) =>
                    setMinFactorScore(e.target.value === "" ? null : Number(e.target.value))
                  }
                  className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
                >
                  <option value="">八因子分：不限</option>
                  <option value="0">八因子分 ≥ 0 (偏多背景)</option>
                  <option value="15">八因子分 ≥ +15 (強勢共振)</option>
                </select>

                <select
                  aria-label="5日預估報酬門檻"
                  value={minPred5dPct ?? ""}
                  onChange={(e) =>
                    setMinPred5dPct(e.target.value === "" ? null : Number(e.target.value))
                  }
                  className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
                >
                  <option value="">5D 預估報酬：不限</option>
                  <option value="0.5">5D 預估 ≥ +0.5%</option>
                  <option value="1.5">5D 預估 ≥ +1.5%</option>
                </select>

                <select
                  aria-label="現金殖利率門檻"
                  value={minYieldPct ?? ""}
                  onChange={(e) =>
                    setMinYieldPct(e.target.value === "" ? null : Number(e.target.value))
                  }
                  className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
                >
                  <option value="">殖利率：不限</option>
                  <option value="3">殖利率 ≥ 3%</option>
                  <option value="5">殖利率 ≥ 5%</option>
                </select>

                <select
                  aria-label="大戶持股門檻"
                  value={minWhale400Pct ?? ""}
                  onChange={(e) =>
                    setMinWhale400Pct(e.target.value === "" ? null : Number(e.target.value))
                  }
                  className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
                >
                  <option value="">集保大戶：不限</option>
                  <option value="40">400張大戶 ≥ 40%</option>
                  <option value="60">400張大戶 ≥ 60%</option>
                </select>

                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="px-2.5 py-1 rounded-lg text-rose-300 hover:underline cursor-pointer"
                  >
                    清除篩選 ({activeFilterCount})
                  </button>
                )}
              </div>
            )}
          </div>

          {filtered.length === 0 ? (
            <div className="p-8 text-center space-y-2 text-xs">
              <div className="text-sm font-bold text-white">
                {viewTab === "watchlist"
                  ? "目前自選清單尚無符合搜尋的標的"
                  : "沒有符合目前篩選條件的標的"}
              </div>
              {viewTab === "screener" && activeFilterCount > 0 ? (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-3.5 py-1.5 rounded-xl bg-teal-400 text-slate-950 font-extrabold cursor-pointer"
                >
                  重設所有篩選條件
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setViewTab("screener")}
                  className="px-3.5 py-1.5 rounded-xl bg-teal-400 text-slate-950 font-extrabold cursor-pointer"
                >
                  前往全市場選股挑選標的 →
                </button>
              )}
            </div>
          ) : (
            <>
              {/* MOBILE DEDICATED STOCK LIST CARDS (< 768px — Zero 9-Column Cramping!) */}
              <div className="md:hidden divide-y divide-[var(--border-subtle)]">
                {filtered.map((item) => {
                  const isStarred = watchlist.includes(item.symbol);
                  const inCompare = compareSyms.includes(item.symbol);
                  const chg = typeof item.change_pct === "number" ? item.change_pct : null;
                  const p5 = typeof item.pred_5d_pct === "number" ? item.pred_5d_pct : null;
                  const act = item.action_signal;

                  return (
                    <div key={item.symbol} className="p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            href={`/stock/${encodeURIComponent(item.symbol)}`}
                            className="flex items-center gap-1.5"
                          >
                            <span className="num-mono text-base font-extrabold text-teal-300">
                              {item.symbol}
                            </span>
                            <span className="text-sm font-bold text-white truncate">
                              {item.name_zh}
                            </span>
                          </Link>
                          <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                            {item.sector_zh} · 八因子{" "}
                            <span className="num-mono font-bold text-teal-200">
                              {item.composite_factor_score != null
                                ? `${item.composite_factor_score > 0 ? "+" : ""}${item.composite_factor_score.toFixed(1)}`
                                : "—"}
                            </span>
                          </div>
                        </div>

                        <div className="text-right num-mono shrink-0">
                          <div className="text-base font-black text-white">
                            {item.price != null ? item.price.toFixed(2) : "—"}
                          </div>
                          <div
                            className={`text-xs font-bold ${
                              chg == null
                                ? "text-[var(--text-muted)]"
                                : chg > 0
                                  ? "mkt-up-text"
                                  : chg < 0
                                    ? "mkt-down-text"
                                    : ""
                            }`}
                          >
                            {chg == null
                              ? "—"
                              : `${chg > 0 ? "▲ +" : chg < 0 ? "▼ " : ""}${chg.toFixed(2)}%`}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 terminal-subcard px-3 py-2 text-xs">
                        <ActionBadge code={act?.code} label={act?.label_zh} />
                        <div className="num-mono font-bold">
                          5D 預估：
                          <span
                            className={
                              p5 == null
                                ? "text-[var(--text-muted)]"
                                : p5 > 0
                                  ? "mkt-up-text"
                                  : p5 < 0
                                    ? "mkt-down-text"
                                    : ""
                            }
                          >
                            {p5 != null ? ` ${p5 > 0 ? "+" : ""}${p5.toFixed(2)}%` : " —"}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleWatchlist(item.symbol)}
                            className="px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                isStarred
                                  ? "fill-amber-400 text-amber-400"
                                  : "text-[var(--text-muted)]"
                              }`}
                            />
                            {isStarred ? "已自選" : "自選"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              toggleCompareSymbol(item.symbol);
                              setViewTab("compare");
                            }}
                            className={`px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                              inCompare
                                ? "border-teal-400/50 bg-teal-500/15 text-teal-200"
                                : "border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"
                            }`}
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            比較
                          </button>
                        </div>

                        {item.is_custom && (
                          <button
                            type="button"
                            onClick={() => handleRemoveCustom(item.symbol)}
                            className="px-2 py-1 rounded-lg border border-rose-500/30 text-rose-400 text-xs inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" /> 移除
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* DESKTOP TABLE (>= 768px) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)]/80 text-[var(--text-muted)]">
                      <th className="py-2.5 px-3 w-20">自選/比較</th>
                      <th className="py-2.5 px-3">標的</th>
                      <th className="py-2.5 px-3 text-right">現價 (當日%)</th>
                      <th className="py-2.5 px-3">AI 立場</th>
                      <th className="py-2.5 px-3">白話結論與關鍵支撐</th>
                      <th className="py-2.5 px-3 text-right">八因子分</th>
                      <th className="py-2.5 px-3 text-right">5D 預估 (目標)</th>
                      <th className="py-2.5 px-3 w-28">上漲機率</th>
                      <th className="py-2.5 px-3">資料狀態</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {filtered.map((item) => {
                      const isStarred = watchlist.includes(item.symbol);
                      const inCompare = compareSyms.includes(item.symbol);
                      const chg = typeof item.change_pct === "number" ? item.change_pct : null;
                      const fscore =
                        typeof item.composite_factor_score === "number"
                          ? item.composite_factor_score
                          : null;
                      const p5 = typeof item.pred_5d_pct === "number" ? item.pred_5d_pct : null;
                      const act = item.action_signal;

                      return (
                        <tr key={item.symbol} className="hover:bg-[var(--bg-surface-2)]/60">
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => toggleWatchlist(item.symbol)}
                                aria-label={`切換自選 ${item.symbol}`}
                                className="cursor-pointer"
                              >
                                <Star
                                  className={`w-4 h-4 ${
                                    isStarred
                                      ? "fill-amber-400 text-amber-400"
                                      : "text-[var(--text-muted)]"
                                  }`}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleCompareSymbol(item.symbol)}
                                title="加入多檔走勢比較"
                                className={`p-1 rounded cursor-pointer ${
                                  inCompare
                                    ? "bg-teal-500/20 text-teal-300"
                                    : "text-[var(--text-muted)] hover:text-white"
                                }`}
                              >
                                <ArrowLeftRight className="w-3.5 h-3.5" />
                              </button>
                              {item.is_custom && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveCustom(item.symbol)}
                                  title="移除自訂標的"
                                  className="text-rose-400/80 hover:text-rose-400 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <Link
                              href={`/stock/${encodeURIComponent(item.symbol)}`}
                              className="flex items-center gap-1.5 hover:underline"
                            >
                              <span className="num-mono font-bold text-teal-300">
                                {item.symbol}
                              </span>
                              <span className="font-bold text-white">{item.name_zh}</span>
                            </Link>
                          </td>
                          <td className="py-2.5 px-3 text-right num-mono whitespace-nowrap">
                            <span className="font-bold text-white">
                              {item.price != null ? item.price.toFixed(2) : "—"}
                            </span>{" "}
                            <span
                              className={`font-semibold ${
                                chg == null
                                  ? "text-[var(--text-muted)]"
                                  : chg > 0
                                    ? "mkt-up-text"
                                    : chg < 0
                                      ? "mkt-down-text"
                                      : ""
                              }`}
                            >
                              (
                              {chg == null
                                ? "—"
                                : `${chg > 0 ? "▲+" : chg < 0 ? "▼" : ""}${chg.toFixed(2)}%`}
                              )
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            <ActionBadge code={act?.code} label={act?.label_zh} />
                          </td>
                          <td className="py-2.5 px-3 max-w-xs">
                            {act ? (
                              <div className="space-y-0.5">
                                <div className="text-white truncate">
                                  {act.reasons[1] ?? act.reasons[0]}
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)] truncate">
                                  {act.risk_trigger_note}
                                </div>
                              </div>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right num-mono font-bold text-teal-300">
                            {fscore != null ? `${fscore > 0 ? "+" : ""}${fscore.toFixed(1)}` : "—"}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right num-mono font-bold whitespace-nowrap ${
                              p5 == null
                                ? "text-[var(--text-muted)]"
                                : p5 > 0
                                  ? "mkt-up-text"
                                  : p5 < 0
                                    ? "mkt-down-text"
                                    : ""
                            }`}
                          >
                            {p5 != null
                              ? `${p5 > 0 ? "+" : ""}${p5.toFixed(2)}% (${item.pred_5d_target?.toFixed(1) ?? "—"})`
                              : "—"}
                          </td>
                          <td className="py-2.5 px-3 num-mono">
                            {item.pred_5d_prob_up != null ? (
                              <span className="font-bold text-emerald-300">
                                {item.pred_5d_prob_up}%
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            {item.data_sufficiency_note ? (
                              <StateBadge code="INSUFFICIENT_DATA" customLabel="樣本受限" />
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
            </>
          )}
        </section>
      )}

      {/* VIEW 3: MULTI-STOCK SIDE-BY-SIDE COMPARISON */}
      {viewTab === "compare" && (
        <section className="terminal-card p-4 space-y-4 anim-card-enter">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-teal-300" />
              <h2 className="text-sm sm:text-base font-extrabold text-white">
                多檔同口徑含息報酬與 AI 評分並排比較（最多 4 檔）
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {compareSyms.map((sym) => (
                  <span
                    key={sym}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-500/15 border border-teal-400/40 text-xs num-mono font-bold text-teal-200"
                  >
                    {sym}
                    {compareSyms.length > 1 && (
                      <button
                        type="button"
                        onClick={() => toggleCompareSymbol(sym)}
                        aria-label={`移除比較 ${sym}`}
                        className="hover:text-white cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </div>

            <select
              aria-label="新增比較標的"
              value=""
              onChange={(e) => {
                if (e.target.value) toggleCompareSymbol(e.target.value);
              }}
              className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-bold text-white"
            >
              <option value="">+ 加入其他標的比較…</option>
              {items
                .filter((i) => !compareSyms.includes(i.symbol))
                .map((i) => (
                  <option key={i.symbol} value={i.symbol}>
                    {i.symbol} {i.name_zh}
                  </option>
                ))}
            </select>
          </div>

          {compareData && (
            <div className="space-y-3.5">
              <MultiStockCompareChart
                symbols={compareData.symbols}
                items={compareData.items}
                curves={compareData.curves}
                meta={compareData.comparison_meta}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {compareData.items.map((c) => {
                  const p5 = c.pred_5d_pct ?? 0;
                  return (
                    <div key={c.symbol} className="terminal-subcard p-3.5 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <Link
                          href={`/stock/${encodeURIComponent(c.symbol)}`}
                          className="font-bold text-white hover:underline flex items-center gap-1.5"
                        >
                          <span className="num-mono text-teal-300 text-sm">{c.symbol}</span>
                          <span>{c.name_zh}</span>
                        </Link>
                        <ActionBadge
                          code={c.action_signal?.code}
                          label={c.action_signal?.label_zh}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--border-subtle)] num-mono">
                        <div>
                          <div className="text-[var(--text-muted)] font-sans text-[11px]">
                            現價 / 當日
                          </div>
                          <div className="font-bold text-white">
                            {c.price != null ? c.price.toFixed(2) : "—"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[var(--text-muted)] font-sans text-[11px]">
                            5D 預估報酬
                          </div>
                          <div className={p5 > 0 ? "mkt-up-text font-bold" : "mkt-down-text font-bold"}>
                            {c.pred_5d_pct != null
                              ? `${p5 > 0 ? "+" : ""}${p5.toFixed(2)}%`
                              : "—"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[var(--text-muted)] font-sans text-[11px]">
                            近60日含息報酬
                          </div>
                          <div className="font-bold text-teal-300">
                            {c.ret_60d_pct > 0 ? "+" : ""}
                            {c.ret_60d_pct.toFixed(2)}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[var(--text-muted)] font-sans text-[11px]">
                            波動率 / 勝率
                          </div>
                          <div className="font-semibold text-white">
                            {c.hv20_pct != null ? `${c.hv20_pct.toFixed(0)}%` : "—"} /{" "}
                            {c.oos_5d_hit_rate_pct != null
                              ? `${c.oos_5d_hit_rate_pct.toFixed(0)}%`
                              : "—"}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}

      {/* VIEW 4: ETF SAME-BASIS STRUCTURAL COMPARISON */}
      {viewTab === "etf" && (
        <div className="anim-card-enter">
          <EtfSameBasisCompareCard />
        </div>
      )}

      {/* MOBILE BOTTOM-SHEET FILTER DRAWER (Portaled to document.body at z-[80] above mobile bottom nav!) */}
      {mobileFilterOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[80] md:hidden flex flex-col justify-end bg-slate-950/80 backdrop-blur-xs">
            <div className="terminal-card rounded-b-none p-4 pb-7 space-y-3.5 border-t border-teal-400/40 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <span className="text-sm font-extrabold text-white">多條件選股篩選器</span>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                className="p-1.5 rounded-lg bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div>
                <div className="text-[var(--text-muted)] mb-1">標的類別</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      ["ALL", "全部"],
                      ["ETF", "ETF"],
                      ["EQUITY", "個股"],
                      ["CUSTOM", "自訂"],
                    ] as const
                  ).map(([code, lbl]) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setCategory(code)}
                      className={`py-1.5 rounded-lg font-bold border ${
                        category === code
                          ? "bg-teal-400 text-slate-950 border-teal-300"
                          : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-[var(--text-muted)]">AI 綜合立場</span>
                <select
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value as typeof actionFilter)}
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
                >
                  <option value="ALL">不限評級</option>
                  <option value="BULL">買入 / 偏多</option>
                  <option value="HOLD">觀望持有</option>
                  <option value="BEAR">減碼 / 保守</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[var(--text-muted)]">AI 八因子分數門檻</span>
                <select
                  value={minFactorScore ?? ""}
                  onChange={(e) =>
                    setMinFactorScore(e.target.value === "" ? null : Number(e.target.value))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
                >
                  <option value="">不限</option>
                  <option value="0">≥ 0（偏多背景）</option>
                  <option value="15">≥ +15（多因子強勢共振）</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[var(--text-muted)]">5日預估報酬門檻</span>
                <select
                  value={minPred5dPct ?? ""}
                  onChange={(e) =>
                    setMinPred5dPct(e.target.value === "" ? null : Number(e.target.value))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
                >
                  <option value="">不限</option>
                  <option value="0.5">≥ +0.5%</option>
                  <option value="1.5">≥ +1.5%</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[var(--text-muted)]">現金殖利率門檻</span>
                <select
                  value={minYieldPct ?? ""}
                  onChange={(e) =>
                    setMinYieldPct(e.target.value === "" ? null : Number(e.target.value))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
                >
                  <option value="">不限</option>
                  <option value="3">≥ 3%</option>
                  <option value="5">≥ 5%</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[var(--text-muted)]">400張大戶持股門檻</span>
                <select
                  value={minWhale400Pct ?? ""}
                  onChange={(e) =>
                    setMinWhale400Pct(e.target.value === "" ? null : Number(e.target.value))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-white"
                >
                  <option value="">不限</option>
                  <option value="40">≥ 40%</option>
                  <option value="60">≥ 60%</option>
                </select>
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2">
              <button
                type="button"
                onClick={resetAllFilters}
                className="py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-secondary)]"
              >
                清除條件
              </button>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                className="py-2.5 rounded-xl bg-teal-400 text-slate-950 text-xs font-extrabold cursor-pointer"
              >
                套用篩選（{filtered.length} 檔）
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
