"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Layers,
  Loader2,
  PieChart,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  fetchApi,
  type InstrumentItem,
  type PortfolioXRayResponse,
} from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";

interface LocalAlloc {
  symbol: string;
  weight_pct: number;
}

export function PortfolioXRayCard({
  universeItems,
}: {
  universeItems: InstrumentItem[];
}) {
  const { watchlist } = useTerminalPreferences();

  const [capitalNtd, setCapitalNtd] = useState<number>(1_000_000);
  const [allocs, setAllocs] = useState<LocalAlloc[]>(() => {
    const seeds =
      watchlist.length >= 2
        ? watchlist.slice(0, 5)
        : ["0050", "00878", "2330", "00981A"];
    const eqW = Math.round(100 / seeds.length);
    return seeds.map((s, idx) => ({
      symbol: s,
      weight_pct: idx === 0 ? 100 - eqW * (seeds.length - 1) : eqW,
    }));
  });
  const [addSym, setAddSym] = useState<string>("");
  const [xray, setXray] = useState<PortfolioXRayResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const runXRay = useCallback(async (curAllocs: LocalAlloc[], curCap: number) => {
    if (curAllocs.length === 0) return;
    setLoading(true);
    try {
      const res = await fetchApi<PortfolioXRayResponse>("/portfolio/xray", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          capital_ntd: curCap,
          allocations: curAllocs,
        }),
      });
      setXray(res);
    } catch {
      // Ignore transient errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      runXRay(allocs, capitalNtd);
    }, 240);
    return () => clearTimeout(t);
  }, [allocs, capitalNtd, runXRay]);

  const syncFromWatchlist = () => {
    const seeds = watchlist.length > 0 ? watchlist.slice(0, 6) : ["0050", "00878", "2330"];
    const eqW = Math.round(100 / seeds.length);
    setAllocs(
      seeds.map((s, idx) => ({
        symbol: s,
        weight_pct: idx === 0 ? 100 - eqW * (seeds.length - 1) : eqW,
      }))
    );
  };

  const handleWeightChange = (sym: string, val: number) => {
    setAllocs((prev) =>
      prev.map((a) => (a.symbol === sym ? { ...a, weight_pct: Math.max(1, Math.min(100, val)) } : a))
    );
  };

  const handleRemove = (sym: string) => {
    setAllocs((prev) => (prev.length > 1 ? prev.filter((a) => a.symbol !== sym) : prev));
  };

  const handleAdd = () => {
    const target = addSym.trim().toUpperCase();
    if (!target || allocs.some((a) => a.symbol === target)) return;
    setAllocs((prev) => [...prev, { symbol: target, weight_pct: 15 }]);
    setAddSym("");
  };

  const availableToAdd = universeItems.filter(
    (i) => (i.is_initial_20 || i.is_custom) && !allocs.some((a) => a.symbol === i.symbol)
  );

  const fc = xray?.forecast_5d;

  return (
    <section
      id="portfolio-xray-studio"
      className="neon-gradient-card p-4 sm:p-5 space-y-4"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <PieChart className="w-5 h-5 text-[var(--accent-cyan)]" />
            <h2 className="text-sm sm:text-base font-extrabold tracking-tight">
              自選／持股穿透 X 光（Portfolio Look-Through ＆ 5 日組合風險區間）
            </h2>
            <span className="px-2 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] text-[11px] font-bold">
              60D 實證共變異數矩陣校準
            </span>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            自動拆解多檔台股 ETF 成分股與直接持股的「隱形重複集中度」，並依近 60 日報酬相關係數矩陣推算整體組合未來 5 個交易日的 P10–P90 損益區間。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 bg-[var(--bg-surface-2)] px-2.5 py-1.5 rounded-xl border border-[var(--border-subtle)]">
            <span className="text-[var(--text-muted)]">模擬總資金 NT$</span>
            <select
              aria-label="選擇模擬總資金"
              value={capitalNtd}
              onChange={(e) => setCapitalNtd(Number(e.target.value))}
              className="bg-transparent num-mono font-bold text-[var(--accent-cyan)] focus:outline-none cursor-pointer"
            >
              <option value={300_000}>300,000 (30萬)</option>
              <option value={1_000_000}>1,000,000 (100萬)</option>
              <option value={3_000_000}>3,000,000 (300萬)</option>
              <option value={10_000_000}>10,000,000 (1,000萬)</option>
            </select>
          </div>
          <button
            type="button"
            onClick={syncFromWatchlist}
            className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] font-semibold cursor-pointer"
          >
            套用我的自選等權重
          </button>
        </div>
      </div>

      {/* Diagnostic Concentration Banner */}
      {xray && xray.diagnostic_alerts_zh.length > 0 && (
        <div className="terminal-subcard p-3 border border-[var(--border-strong)]/60 space-y-1 text-xs">
          {xray.diagnostic_alerts_zh.map((msg, idx) => (
            <div key={idx} className="flex items-start gap-2">
              {msg.includes("高度集中") || msg.includes("重複疊加") || msg.includes("槓桿") ? (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              )}
              <span className="text-[var(--text-primary)] leading-relaxed">{msg}</span>
            </div>
          ))}
        </div>
      )}

      {/* 4 Summary KPI Cards */}
      {xray && fc && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="terminal-subcard p-3 space-y-1">
            <div className="text-[var(--text-muted)]">組合 5D 中心預估損益</div>
            <div
              className={`num-mono text-base sm:text-lg font-extrabold ${
                fc.center_return_pct > 0
                  ? "mkt-up-text"
                  : fc.center_return_pct < 0
                    ? "mkt-down-text"
                    : "text-[var(--text-primary)]"
              }`}
            >
              {fc.center_return_pct > 0 ? "+" : ""}
              {fc.center_return_pct.toFixed(2)}%
            </div>
            <div className="num-mono text-[11px] text-[var(--text-secondary)]">
              約 NT$ {fc.center_pnl_ntd >= 0 ? "+" : ""}
              {fc.center_pnl_ntd.toLocaleString()}
            </div>
          </div>

          <div className="terminal-subcard p-3 space-y-1">
            <div className="text-[var(--text-muted)]">5D P10 悲觀 ～ P90 樂觀區間</div>
            <div className="num-mono text-sm sm:text-base font-extrabold text-purple-300">
              [{fc.p10_return_pct.toFixed(2)}% ~ +{fc.p90_return_pct.toFixed(2)}%]
            </div>
            <div className="num-mono text-[11px] text-[var(--text-secondary)] truncate">
              NT$ {fc.p10_pnl_ntd.toLocaleString()} ~ +{fc.p90_pnl_ntd.toLocaleString()}
            </div>
          </div>

          <div className="terminal-subcard p-3 space-y-1">
            <div className="text-[var(--text-muted)]">跨資產相關性分散減震</div>
            <div className="num-mono text-base sm:text-lg font-extrabold text-[var(--accent-cyan)]">
              -{fc.diversification_risk_reduction_pct.toFixed(1)}% 尾端波動
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              對比單純線性相加風險收斂幅度
            </div>
          </div>

          <div className="terminal-subcard p-3 space-y-1">
            <div className="text-[var(--text-muted)]">ETF 加權年化內扣總費率</div>
            <div className="num-mono text-base sm:text-lg font-extrabold">
              {xray.weighted_expense_ratio_pct.toFixed(3)}%
            </div>
            <div className="num-mono text-[11px] text-[var(--text-secondary)]">
              每年內扣約 NT$ {xray.annual_expense_ntd.toLocaleString()}
            </div>
          </div>
        </div>
      )}

      {/* Main Two-Column Interactive Workspace: Left Weight Sliders | Right Look-Through X-Ray */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Interactive Weight Sliders */}
        <div className="lg:col-span-5 terminal-subcard p-3.5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold">1. 調整持股比例（自動正規化為 100%）</span>
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-cyan)]" />}
          </div>

          <div className="space-y-2.5">
            {allocs.map((al) => {
              const resolved = xray?.holdings.find((h) => h.symbol === al.symbol);
              const meta = universeItems.find((u) => u.symbol === al.symbol);
              return (
                <div
                  key={al.symbol}
                  className="p-2.5 rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Link
                        href={`/stock/${encodeURIComponent(al.symbol)}`}
                        className="num-mono font-extrabold text-[var(--accent-cyan)] hover:underline"
                      >
                        {al.symbol}
                      </Link>
                      <span className="font-semibold truncate">
                        {resolved?.name_zh ?? meta?.name_zh ?? al.symbol}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="num-mono font-bold text-[var(--text-primary)]">
                        實佔 {resolved ? `${resolved.weight_pct.toFixed(1)}%` : `${al.weight_pct}%`}
                      </span>
                      {allocs.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemove(al.symbol)}
                          aria-label={`移除 ${al.symbol}`}
                          className="p-1 rounded hover:bg-[var(--bg-surface-2)] text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={1}
                      max={100}
                      value={al.weight_pct}
                      onChange={(e) => handleWeightChange(al.symbol, Number(e.target.value))}
                      className="flex-1 accent-cyan-400 cursor-pointer"
                    />
                    <span className="num-mono text-[11px] text-[var(--text-muted)] w-12 text-right">
                      權數 {al.weight_pct}
                    </span>
                  </div>

                  {resolved && (
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] num-mono">
                      <span>NT$ {resolved.allocated_ntd.toLocaleString()}</span>
                      <span>
                        5D {resolved.pred_5d_pct > 0 ? "+" : ""}
                        {resolved.pred_5d_pct.toFixed(2)}% · {resolved.action_label_zh}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {availableToAdd.length > 0 && allocs.length < 10 && (
            <div className="flex items-center gap-2 pt-1 text-xs">
              <select
                aria-label="新增模擬持股標的"
                value={addSym}
                onChange={(e) => setAddSym(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] text-xs"
              >
                <option value="">+ 選擇要加入組合的台股或 ETF…</option>
                {availableToAdd.map((it) => (
                  <option key={it.symbol} value={it.symbol}>
                    {it.symbol} {it.name_zh} ({it.sector_zh})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!addSym}
                onClick={handleAdd}
                className="px-3 py-1.5 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> 加入
              </button>
            </div>
          )}
        </div>

        {/* Right: Penetrated Underlying Single-Stock & Sector Exposure */}
        <div className="lg:col-span-7 terminal-subcard p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold inline-flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-purple-400" />
              2. 穿透 ETF 後的真實底層個股暴險排行
            </span>
            {xray && (
              <span className="num-mono text-[11px] text-[var(--text-muted)]">
                實質總曝險 {xray.effective_gross_exposure_pct.toFixed(1)}%
              </span>
            )}
          </div>

          <div className="space-y-2">
            {(xray?.top_look_through_constituents ?? []).slice(0, 8).map((c) => {
              const barW = Math.min(100, c.effective_weight_pct);
              const highRisk = c.effective_weight_pct >= 30;
              return (
                <div key={c.symbol} className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="num-mono font-extrabold text-[var(--accent-cyan)]">
                        {c.symbol}
                      </span>
                      <span className="font-bold">{c.name_zh}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-surface-3)] text-[var(--text-muted)]">
                        {c.sector_zh}
                      </span>
                      {c.is_overlaps_multiple && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 font-semibold">
                          跨部位重疊
                        </span>
                      )}
                    </div>
                    <div className="num-mono font-bold">
                      <span className={highRisk ? "text-amber-300" : "text-[var(--text-primary)]"}>
                        {c.effective_weight_pct.toFixed(2)}%
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)] ml-1.5">
                        (NT$ {c.effective_ntd.toLocaleString()})
                      </span>
                    </div>
                  </div>

                  <div className="w-full h-2 rounded-full bg-[var(--bg-surface-1)] overflow-hidden">
                    <div
                      style={{ width: `${barW}%` }}
                      className={`h-full rounded-full transition-all ${
                        highRisk
                          ? "bg-gradient-to-r from-amber-400 to-rose-400"
                          : "bg-gradient-to-r from-cyan-500 to-purple-400"
                      }`}
                    />
                  </div>

                  <div className="text-[10px] text-[var(--text-muted)] num-mono truncate">
                    來源拆解：
                    {c.sources.map((s) => `${s.via} ${s.contrib_pct.toFixed(1)}%`).join(" ＋ ")}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Sector Exposure Pills */}
          {xray && xray.sector_breakdown.length > 0 && (
            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5">
              <div className="text-[11px] font-bold text-[var(--text-muted)]">
                穿透後真實產業分佈：
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {xray.sector_breakdown.map((sb) => (
                  <span
                    key={sb.sector_zh}
                    className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] num-mono"
                  >
                    <strong className="font-sans text-[var(--text-secondary)] mr-1">
                      {sb.sector_zh}
                    </strong>
                    <span className="text-[var(--accent-cyan)] font-bold">
                      {sb.weight_pct.toFixed(1)}%
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
