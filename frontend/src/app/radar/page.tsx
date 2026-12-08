"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  ArrowUpDown,
  Check,
  Loader2,
  PieChart,
  Plus,
  Search,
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
import { PortfolioXRayCard } from "@/components/charts/PortfolioXRayCard";

export default function OpportunityRadarPage() {
  const { watchlist, toggleWatchlist } = useTerminalPreferences();
  const [items, setItems] = useState<InstrumentItem[]>([]);
  const [category, setCategory] = useState<"ALL" | "ETF" | "EQUITY" | "CUSTOM" | "WATCHLIST">("ALL");
  const [actionFilter, setActionFilter] = useState<"ALL" | "BULL" | "HOLD" | "BEAR">("ALL");
  const [sortBy, setSortBy] = useState<"pred5d" | "factor" | "chg">("pred5d");
  const [query, setQuery] = useState("");

  // P8: Dynamic Taiwan Stock Search & Onboarding
  const [addInput, setAddInput] = useState("");
  const [catalogHits, setCatalogHits] = useState<CatalogSearchItem[]>([]);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [onboardingSym, setOnboardingSym] = useState<string | null>(null);
  const [onboardBanner, setOnboardBanner] = useState<{
    tone: "ok" | "warn" | "err";
    text: string;
  } | null>(null);

  // Multi-Stock Side-by-Side Comparison Studio & Portfolio Look-Through X-Ray
  const [compareOpen, setCompareOpen] = useState<boolean>(false);
  const [xrayOpen, setXrayOpen] = useState<boolean>(false);
  const [compareSyms, setCompareSyms] = useState<string[]>(["0050", "006208", "2330"]);
  const [compareData, setCompareData] = useState<MarketComparisonResponse | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") === "xray") {
      setXrayOpen(true);
      setTimeout(() => {
        document.getElementById("portfolio-xray-studio")?.scrollIntoView({ behavior: "smooth" });
      }, 150);
    }
    const cmp = params.get("compare");
    if (cmp) {
      const parsed = cmp
        .split(",")
        .map((x) => x.trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 4);
      if (parsed.length > 0) {
        setCompareSyms(parsed);
        setCompareOpen(true);
        return;
      }
    }
    if (window.innerWidth >= 768) {
      setCompareOpen(true);
    }
  }, []);

  const loadOverview = useCallback(() => {
    const cached = readSwrCache<MarketOverviewResponse>("overview");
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
    if (!compareOpen || compareSyms.length === 0) return;
    fetchApi<MarketComparisonResponse>(
      `/market/compare?symbols=${encodeURIComponent(compareSyms.join(","))}`
    )
      .then(setCompareData)
      .catch(() => null);
  }, [compareOpen, compareSyms, items.length]);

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
          text: `已新增 ${res.symbol}（${res.instrument.name_zh}），但歷史交易日僅 ${res.bar_count} 日（<30日），依規範暫停生成預測，僅開啟行情追蹤。`,
        });
      } else if (res.sufficiency_gate === "COLD_START_UNDER_240D") {
        setOnboardBanner({
          tone: "warn",
          text: `已新增 ${res.symbol}（${res.instrument.name_zh}，${res.bar_count} 日K），啟用冷啟動收縮模型並產生 ${res.predictions_generated} 筆預測！`,
        });
      } else {
        setOnboardBanner({
          tone: "ok",
          text: `成功納入研究宇宙：${res.symbol} ${res.instrument.name_zh}（${res.instrument.market} · ${res.bar_count} 筆日K · 已完成八因子與多期限預測）！`,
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
    setCompareOpen(true);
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

  const filtered = useMemo(() => {
    const base = items.filter((item) => {
      if (category === "ETF" && item.category !== "ETF") return false;
      if (category === "EQUITY" && item.category !== "EQUITY") return false;
      if (category === "CUSTOM" && !item.is_custom) return false;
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

  return (
    <div className="space-y-4">
      {/* P8: Dynamic Taiwan Stock Search & Onboarding Bar */}
      <section className="neon-gradient-card p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h1 className="text-sm sm:text-base font-bold tracking-tight">
              全台股搜尋、新增與多股比較（支援上市與上櫃股票 / ETF）
            </h1>
            <p className="text-xs text-[var(--text-secondary)]">
              輸入任何台股代號或名稱即可加入追蹤；上市滿 30 日才會啟動 AI 預測，避免新股亂猜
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
                  placeholder="輸入代號或名稱 (例: 2379、6488、00713)"
                  className="w-full pl-9 pr-3 py-2 rounded-xl text-sm bg-[var(--bg-surface-2)] border border-[var(--border-strong)] focus:outline-none text-[var(--text-primary)]"
                />
              </div>
              <button
                type="button"
                disabled={Boolean(onboardingSym) || !addInput.trim()}
                onClick={() => handleOnboardSymbol(addInput)}
                className="px-3.5 py-2 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] font-bold text-sm inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 cursor-pointer"
              >
                {onboardingSym ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>新增研究</span>
              </button>
            </div>

            {/* Official TWSE/TPEx Autocomplete Dropdown */}
            {catalogOpen && catalogHits.length > 0 && (
              <div className="absolute left-0 right-0 mt-1.5 rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-strong)] shadow-2xl overflow-hidden z-40 max-h-72 overflow-y-auto">
                <div className="px-3 py-1.5 text-[11px] text-[var(--text-muted)] bg-[var(--bg-surface-2)] border-b border-[var(--border-subtle)]">
                  點選即可驗證資料充足度並納入 AI 預測宇宙
                </div>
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
                    className="w-full px-3 py-2.5 text-left text-sm hover:bg-[var(--bg-surface-2)] flex items-center justify-between gap-2 border-b last:border-b-0 border-[var(--border-subtle)] cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="num-mono font-bold text-[var(--accent-cyan)]">
                        {hit.symbol}
                      </span>
                      <span className="font-semibold truncate">{hit.name_zh}</span>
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
                        <span className="text-[var(--accent-cyan)] font-semibold">+ 加入</span>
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
            className={`px-3.5 py-2.5 rounded-xl text-xs sm:text-sm flex items-center justify-between gap-2 ${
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
      </section>

      {/* Quick Navigation to Multi-Stock & 0050 vs 006208 ETF Comparison (located right below Watchlist/Filter per VNext P1) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs">
        <span className="text-[var(--text-secondary)]">
          先在下方搜尋、篩選與建立自選清單，再展開多檔含息報酬比較
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setXrayOpen((v) => !v)}
            className={`touch-target px-3 py-1.5 rounded-xl border font-bold inline-flex items-center gap-1.5 cursor-pointer transition ${
              xrayOpen
                ? "bg-purple-500/20 border-purple-400/60 text-purple-200"
                : "bg-[var(--bg-surface-2)] border-[var(--border-strong)] text-[var(--accent-cyan)]"
            }`}
          >
            <PieChart className="w-3.5 h-3.5" />
            <span>{xrayOpen ? "收合持股穿透 X 光" : "開啟自選／持股穿透 X 光"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCompareSyms(["0050", "006208"]);
              setCompareOpen(true);
              document.getElementById("radar-compare-studio")?.scrollIntoView({ behavior: "smooth" });
            }}
            className="touch-target px-3 py-1.5 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] font-bold cursor-pointer"
          >
            0050 vs 006208 同口徑含息比較 →
          </button>
        </div>
      </div>

      {/* Flagship Portfolio Look-Through X-Ray Studio */}
      {xrayOpen && <PortfolioXRayCard universeItems={items} />}

      {/* Filter Bar + Responsive Mobile Cards / Desktop Table */}
      <section className="terminal-card overflow-hidden">
        <div className="p-3.5 sm:p-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["ALL", `全部 (${items.length})`],
                ["ETF", "ETF"],
                ["EQUITY", "個股"],
                ["CUSTOM", `自訂擴充 (${customCount})`],
                ["WATCHLIST", `★ 自選 (${watchlist.length})`],
              ] as const
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                onClick={() => setCategory(code)}
                className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium border cursor-pointer ${
                  category === code
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)]"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                }`}
              >
                {label}
              </button>
            ))}

            <span className="hidden sm:inline mx-1 text-[var(--border-subtle)]">|</span>

            {(
              [
                ["ALL", "全部評級"],
                ["BULL", "買入 / 偏多"],
                ["HOLD", "觀望持有"],
                ["BEAR", "減碼 / 避險"],
              ] as const
            ).map(([code, label]) => (
              <button
                key={code}
                type="button"
                onClick={() => setActionFilter(code)}
                className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium border cursor-pointer ${
                  actionFilter === code
                    ? "bg-purple-500/20 text-purple-300 border-purple-400/50"
                    : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="flex items-center gap-1.5 text-xs">
              <ArrowUpDown className="w-4 h-4 text-[var(--text-muted)]" />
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
                  className={`px-2.5 py-1.5 rounded-lg text-xs border cursor-pointer ${
                    sortBy === k
                      ? "border-[var(--border-strong)] text-[var(--accent-cyan)] bg-[var(--accent-cyan-soft)] font-semibold"
                      : "border-[var(--border-subtle)] text-[var(--text-muted)]"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="relative flex-1 sm:w-48">
              <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="篩選清單標的..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg text-sm bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] focus:outline-none focus:border-[var(--border-strong)]"
              />
            </div>
          </div>
        </div>

        {/* MOBILE LARGE-FONT CARDS (< 768px) */}
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {filtered.map((item) => {
            const isStarred = watchlist.includes(item.symbol);
            const inCompare = compareSyms.includes(item.symbol);
            const chg = typeof item.change_pct === "number" ? item.change_pct : null;
            const p5 = typeof item.pred_5d_pct === "number" ? item.pred_5d_pct : null;
            const act = item.action_signal;

            return (
              <div key={item.symbol} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <Link
                      href={`/stock/${encodeURIComponent(item.symbol)}`}
                      className="flex items-center gap-2"
                    >
                      <span className="num-mono text-base font-extrabold text-[var(--accent-cyan)]">
                        {item.symbol}
                      </span>
                      <span className="text-base font-bold">{item.name_zh}</span>
                    </Link>
                    <div className="text-xs text-[var(--text-muted)]">
                      {item.sector_zh} · 八因子{" "}
                      <span className="num-mono font-bold text-[var(--accent-cyan)]">
                        {item.composite_factor_score != null
                          ? `${item.composite_factor_score > 0 ? "+" : ""}${item.composite_factor_score.toFixed(1)}`
                          : "—"}
                      </span>
                    </div>
                  </div>

                  <div className="text-right num-mono">
                    <div className="text-lg font-extrabold">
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
                      {chg == null ? "—" : `${chg > 0 ? "▲ +" : chg < 0 ? "▼ " : ""}${chg.toFixed(2)}%`}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 terminal-subcard p-2.5">
                  <ActionBadge code={act?.code} label={act?.label_zh} />
                  <div className="num-mono text-sm font-bold">
                    5 日預估：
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
                      {p5 != null
                        ? ` ${p5 > 0 ? "+" : ""}${p5.toFixed(2)}% (${item.pred_5d_target?.toFixed(1) ?? "—"})`
                        : " —"}
                    </span>
                  </div>
                </div>

                {act && (
                  <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
                    {act.reasons[1] ?? act.reasons[0]}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleWatchlist(item.symbol)}
                      className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          isStarred ? "fill-amber-400 text-amber-400" : "text-[var(--text-muted)]"
                        }`}
                      />
                      {isStarred ? "已自選" : "加入自選"}
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleCompareSymbol(item.symbol)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 ${
                        inCompare
                          ? "border-[var(--border-strong)] bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"
                      }`}
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      {inCompare ? "比較中" : "加入比較"}
                    </button>
                  </div>

                  {item.is_custom && (
                    <button
                      type="button"
                      onClick={() => handleRemoveCustom(item.symbol)}
                      className="px-2.5 py-1.5 rounded-lg border border-rose-500/30 text-rose-400 text-xs inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> 移除
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* DESKTOP TABLE (>= 768px) */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs lg:text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] text-xs">
                <th className="py-2.5 px-3 w-20">自選/比較</th>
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
                const inCompare = compareSyms.includes(item.symbol);
                const chg = typeof item.change_pct === "number" ? item.change_pct : null;
                const fscore = typeof item.composite_factor_score === "number" ? item.composite_factor_score : null;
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
                          title="加入並排比較"
                          className={`p-1 rounded cursor-pointer ${
                            inCompare
                              ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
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
                        <span className="num-mono font-bold text-[var(--accent-cyan)]">
                          {item.symbol}
                        </span>
                        <span className="font-semibold">{item.name_zh}</span>
                        {item.is_custom && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-cyan-500/15 text-cyan-300">
                            自訂
                          </span>
                        )}
                      </Link>
                    </td>
                    <td className="py-2.5 px-3 text-right num-mono whitespace-nowrap">
                      <span className="font-bold">{item.price != null ? item.price.toFixed(2) : "—"}</span>{" "}
                      <span
                        className={`text-xs font-semibold ${
                          chg == null
                            ? "text-[var(--text-muted)]"
                            : chg > 0
                              ? "mkt-up-text"
                              : chg < 0
                                ? "mkt-down-text"
                                : ""
                        }`}
                      >
                        ({chg == null ? "—" : `${chg > 0 ? "▲+" : chg < 0 ? "▼" : ""}${chg.toFixed(2)}%`})
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      <ActionBadge code={act?.code} label={act?.label_zh} />
                    </td>
                    <td className="py-2.5 px-3 max-w-xs">
                      {act ? (
                        <div className="space-y-0.5 text-xs">
                          <div
                            className="text-[var(--text-primary)] truncate"
                            title={act.reasons[1] ?? act.reasons[0]}
                          >
                            {act.reasons[1] ?? act.reasons[0]}
                          </div>
                          <div
                            className="text-[11px] text-[var(--text-muted)] truncate"
                            title={act.risk_trigger_note}
                          >
                            {act.risk_trigger_note}
                          </div>
                        </div>
                      ) : (
                        "--"
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right num-mono font-bold text-[var(--accent-cyan)]">
                      {fscore != null
                        ? `${fscore > 0 ? "+" : ""}${fscore.toFixed(1)}`
                        : "—"}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right num-mono font-bold whitespace-nowrap ${
                        p5 == null ? "text-[var(--text-muted)]" : p5 > 0 ? "mkt-up-text" : p5 < 0 ? "mkt-down-text" : ""
                      }`}
                    >
                      {p5 != null
                        ? `${p5 > 0 ? "+" : ""}${p5.toFixed(2)}% (${item.pred_5d_target?.toFixed(1) ?? "—"})`
                        : "—"}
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
                          <div className="flex justify-between text-[10px] num-mono text-[var(--text-muted)]">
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
      </section>

      {/* VNext P1 Step 2: Multi-Stock Comparison Studio AFTER Search, Filter & Watchlist (Default collapsed on Mobile) */}
      <section id="radar-compare-studio" className="terminal-card p-3.5 sm:p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-[var(--accent-cyan)]" />
            <h2 className="text-sm sm:text-base font-bold">
              多檔同口徑含息報酬與 AI 評分比較（最多 4 檔）
            </h2>
            <div className="flex flex-wrap gap-1.5">
              {compareSyms.map((sym) => (
                <span
                  key={sym}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-xs num-mono font-bold text-[var(--accent-cyan)]"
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

          <button
            type="button"
            onClick={() => setCompareOpen(!compareOpen)}
            className="touch-target px-3.5 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-xs font-bold text-[var(--accent-cyan)] cursor-pointer"
          >
            {compareOpen ? "收合多檔比較 ▲" : "展開多檔比較 ▼"}
          </button>
        </div>

        {compareOpen && compareData && (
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
                  <div key={c.symbol} className="terminal-subcard p-3.5 space-y-2 text-xs sm:text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <Link
                        href={`/stock/${encodeURIComponent(c.symbol)}`}
                        className="font-bold hover:underline flex items-center gap-1.5"
                      >
                        <span className="num-mono text-[var(--accent-cyan)] text-base">
                          {c.symbol}
                        </span>
                        <span>{c.name_zh}</span>
                      </Link>
                      <ActionBadge
                        code={c.action_signal?.code}
                        label={c.action_signal?.label_zh}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--border-subtle)] num-mono text-xs">
                      <div>
                        <div className="text-[var(--text-muted)]">現價 / 當日</div>
                        <div className="font-bold text-sm">
                          {c.price != null ? c.price.toFixed(2) : "—"}{" "}
                          <span
                            className={
                              c.change_pct == null
                                ? "text-[var(--text-muted)]"
                                : c.change_pct > 0
                                  ? "mkt-up-text"
                                  : c.change_pct < 0
                                    ? "mkt-down-text"
                                    : ""
                            }
                          >
                            (
                            {c.change_pct != null
                              ? `${c.change_pct > 0 ? "+" : ""}${c.change_pct.toFixed(2)}%`
                              : "—"}
                            )
                          </span>
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--text-muted)]">5D 預估 / 看漲率</div>
                        <div
                          className={`font-bold text-sm ${
                            p5 > 0 ? "mkt-up-text" : p5 < 0 ? "mkt-down-text" : ""
                          }`}
                        >
                          {c.pred_5d_pct != null
                            ? `${p5 > 0 ? "+" : ""}${p5.toFixed(2)}%`
                            : "資料不足"}{" "}
                          {c.pred_5d_prob_up != null && (
                            <span className="text-[var(--text-secondary)] text-xs">
                              ({c.pred_5d_prob_up.toFixed(0)}%)
                            </span>
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--text-muted)]">近60日含息報酬</div>
                        <div className="font-bold text-purple-300">
                          {c.ret_60d_pct > 0 ? "+" : ""}
                          {c.ret_60d_pct.toFixed(2)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--text-muted)]">波動 / 歷史勝率</div>
                        <div className="font-semibold">
                          {c.hv20_pct != null ? `${c.hv20_pct.toFixed(0)}%` : "--"} /{" "}
                          {c.oos_5d_hit_rate_pct != null
                            ? `${c.oos_5d_hit_rate_pct.toFixed(0)}%`
                            : "--"}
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

      {/* VNext P5: Same-Basis ETF Structural Comparison (0050 vs 006208 flagship case) */}
      <EtfSameBasisCompareCard />
    </div>
  );
}
