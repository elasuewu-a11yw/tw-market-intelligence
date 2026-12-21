"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  BookmarkCheck,
  Check,
  Copy,
  Download,
  FileText,
  LayoutGrid,
  NotebookPen,
  RefreshCw,
} from "lucide-react";
import {
  fetchApi,
  type MarketChartResponse,
  type StockTimelineProfileResponse,
} from "@/lib/api";

interface PanelData {
  symbol: string;
  chart: MarketChartResponse | null;
  profile: StockTimelineProfileResponse | null;
  loading: boolean;
  error: boolean;
}

const WORKSPACE_PRESETS: Array<{ label: string; symbols: [string, string, string] }> = [
  { label: "權值與市值雙核心", symbols: ["0050", "2330", "006208"] },
  { label: "高股息存股三雄", symbols: ["0056", "00878", "00919"] },
  { label: "AI 供應鏈觀察", symbols: ["2330", "2454", "2317"] },
];

export default function ResearchWorkspacePage() {
  const [symbols, setSymbols] = useState<[string, string, string]>(["0050", "2330", "00878"]);
  const [inputs, setInputs] = useState<[string, string, string]>(["0050", "2330", "00878"]);
  const [panels, setPanels] = useState<PanelData[]>([]);
  const [notes, setNotes] = useState<string>("");
  const [savedNotice, setSavedNotice] = useState<boolean>(false);
  const [copiedReport, setCopiedReport] = useState<boolean>(false);

  useEffect(() => {
    try {
      const savedSyms = localStorage.getItem("twmi_workspace_symbols_v1");
      if (savedSyms) {
        const parsed = JSON.parse(savedSyms);
        if (Array.isArray(parsed) && parsed.length === 3) {
          const tuple: [string, string, string] = [
            String(parsed[0] || "0050").toUpperCase(),
            String(parsed[1] || "2330").toUpperCase(),
            String(parsed[2] || "00878").toUpperCase(),
          ];
          setSymbols(tuple);
          setInputs(tuple);
        }
      }
      const savedNotes = localStorage.getItem("twmi_workspace_notes_v1");
      if (savedNotes) setNotes(savedNotes);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const loadPanels = useCallback(async (syms: [string, string, string]) => {
    setPanels(
      syms.map((s) => ({ symbol: s, chart: null, profile: null, loading: true, error: false }))
    );
    const results = await Promise.all(
      syms.map(async (sym): Promise<PanelData> => {
        try {
          const [chart, profile] = await Promise.all([
            fetchApi<MarketChartResponse>(`/market/chart/${encodeURIComponent(sym)}?timeframe=6M`),
            fetchApi<StockTimelineProfileResponse>(
              `/stock/${encodeURIComponent(sym)}/timeline-and-profile`
            ),
          ]);
          return { symbol: sym, chart, profile, loading: false, error: false };
        } catch {
          return { symbol: sym, chart: null, profile: null, loading: false, error: true };
        }
      })
    );
    setPanels(results);
  }, []);

  useEffect(() => {
    loadPanels(symbols);
  }, [symbols, loadPanels]);

  const saveWorkspace = () => {
    try {
      localStorage.setItem("twmi_workspace_symbols_v1", JSON.stringify(symbols));
      localStorage.setItem("twmi_workspace_notes_v1", notes);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch {
      // Ignore
    }
  };

  const buildMarkdownReport = (): string => {
    const nowStr = new Date().toLocaleString("zh-TW", { hour12: false });
    const sections = panels.map((p) => {
      const q = p.chart?.quote;
      const fc5 = (p.chart?.forecasts ?? []).find((f) => f.horizon === "5D");
      const prof = p.profile?.profile;
      const facScore = p.chart?.factors?.composite_score;
      const priceText = q ? `${q.price.toFixed(2)} (${q.change_pct != null ? `${q.change_pct > 0 ? "+" : ""}${q.change_pct.toFixed(2)}%` : "—"})` : "待取得報價";
      const fcText = fc5
        ? `${fc5.direction}｜目標 ${fc5.center_price.toFixed(2)} (${fc5.expected_return_pct > 0 ? "+" : ""}${fc5.expected_return_pct.toFixed(2)}%)｜P10~P90 ${fc5.interval_low.toFixed(2)}~${fc5.interval_high.toFixed(2)}｜看漲機率 ${fc5.prob_up_pct.toFixed(1)}%`
        : "無 5D 預測快照";
      return [
        `## ${p.symbol} ${p.chart?.instrument.name_zh ?? ""}`,
        `- **最新行情與來源**：${priceText}（來源：${q?.source_name ?? "收盤資料"}｜時間：${q?.market_time_iso ?? "—"}）`,
        `- **八因子綜合分數**：${facScore != null ? facScore.toFixed(1) : "—"}`,
        `- **5 日 AI 預測摘要**：${fcText}`,
        `- **風險與區間體質**：1Y 含息報酬 ${prof?.ret_1y_pct ?? "—"}%｜1Y 最大回撤 ${prof?.max_drawdown_1y_pct ?? "—"}%｜60D 年化波動 ${prof?.annualized_vol_60d_pct ?? "—"}%`,
      ].join("\n");
    });

    return [
      `# TW Market Intelligence 智慧研究報告`,
      `> 生成時間：${nowStr}｜研究標的：${symbols.join(" / ")}`,
      `> **研究限制聲明**：本報告由系統依據資料庫實測報價、技術指標與公開預測帳本自動彙整，不構成任何投資買賣建議，歷史驗證不保證未來績效。`,
      "",
      ...sections,
      "",
      `## 個人研究筆記`,
      notes.trim() ? notes.trim() : "（尚未填寫個人研究筆記）",
    ].join("\n\n");
  };

  const handleDownloadReport = () => {
    const md = buildMarkdownReport();
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `twmi-research-${symbols.join("-")}-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyReport = () => {
    const md = buildMarkdownReport();
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(md);
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2200);
    }
  };

  return (
    <div className="space-y-4">
      <section className="terminal-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-300">
              <LayoutGrid className="w-4 h-4" />
              <span>AI 投資研究多面板工作區 & 智慧研究報告生成器</span>
            </div>
            <h1 className="text-lg sm:text-xl font-extrabold text-white mt-0.5">
              三標的並排研判・個人研究筆記・一鍵匯出可追溯研究報告
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={saveWorkspace}
              className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-white font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <BookmarkCheck className="w-3.5 h-3.5 text-teal-300" />
              <span>{savedNotice ? "已保存工作區" : "保存配置與筆記"}</span>
            </button>
            <button
              type="button"
              onClick={handleCopyReport}
              className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-teal-200 font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              {copiedReport ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedReport ? "已複製 Markdown 報告" : "複製報告"}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadReport}
              className="px-3 py-1.5 rounded-xl bg-teal-400 text-slate-950 font-extrabold inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> 下載報告 (.md)
            </button>
          </div>
        </div>

        {/* Presets & Custom 3-Slot Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[var(--text-muted)]">研究預設組：</span>
            {WORKSPACE_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setInputs(p.symbols);
                  setSymbols(p.symbols);
                }}
                className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white font-semibold cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSymbols([
                inputs[0].trim().toUpperCase() || "0050",
                inputs[1].trim().toUpperCase() || "2330",
                inputs[2].trim().toUpperCase() || "00878",
              ]);
            }}
            className="flex flex-wrap items-center gap-1.5"
          >
            {[0, 1, 2].map((idx) => (
              <input
                key={idx}
                value={inputs[idx]}
                onChange={(e) => {
                  const next: [string, string, string] = [...inputs] as [string, string, string];
                  next[idx] = e.target.value.toUpperCase();
                  setInputs(next);
                }}
                className="w-20 px-2 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] num-mono font-bold text-white text-center"
              />
            ))}
            <button
              type="submit"
              className="px-3 py-1 rounded-lg bg-teal-500/20 border border-teal-400/40 text-teal-200 font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" /> 同步三面板
            </button>
          </form>
        </div>
      </section>

      {/* 3 Side-by-Side Research Panels */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {panels.map((p) => {
          const q = p.chart?.quote;
          const fc5 = (p.chart?.forecasts ?? []).find((f) => f.horizon === "5D");
          const tech = p.chart?.technical;
          const prof = p.profile?.profile;
          return (
            <div key={p.symbol} className="terminal-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-base font-extrabold text-white">
                    <span className="num-mono text-teal-300 mr-1.5">{p.symbol}</span>
                    {p.chart?.instrument.name_zh ?? (p.loading ? "載入中…" : "尚無資料")}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {q?.market_time_iso ?? p.chart?.price_anchors?.last_closed_bar?.trade_date ?? "—"}
                  </div>
                </div>
                <Link
                  href={`/stock/${encodeURIComponent(p.symbol)}`}
                  className="text-xs font-bold text-teal-300 inline-flex items-center gap-0.5 hover:underline"
                >
                  詳情 <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              {p.loading ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">同步數據中…</div>
              ) : p.error || !p.chart ? (
                <div className="py-8 text-center text-xs text-rose-300">
                  暫無法取得 {p.symbol} 資料（請先於個股頁納管）
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2 text-xs num-mono">
                    <div className="terminal-subcard p-2.5">
                      <div className="font-sans text-[10.5px] text-[var(--text-muted)]">最新價格</div>
                      <div className="text-sm font-black text-white mt-0.5">
                        {q ? q.price.toFixed(2) : p.chart.price_anchors?.last_closed_bar?.price?.toFixed(2) ?? "—"}
                      </div>
                      <div className={`text-[11px] font-bold ${(q?.change_pct ?? 0) >= 0 ? "mkt-up-text" : "mkt-down-text"}`}>
                        {q?.change_pct != null ? `${q.change_pct > 0 ? "+" : ""}${q.change_pct.toFixed(2)}%` : "—"}
                      </div>
                    </div>
                    <div className="terminal-subcard p-2.5">
                      <div className="font-sans text-[10.5px] text-[var(--text-muted)]">八因子 / RSI14</div>
                      <div className="text-sm font-black text-teal-300 mt-0.5">
                        {p.chart.factors?.composite_score != null ? p.chart.factors.composite_score.toFixed(1) : "—"}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        RSI {tech?.rsi14 ?? "—"}
                      </div>
                    </div>
                  </div>

                  {fc5 && (
                    <div className="terminal-subcard p-2.5 space-y-1 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-white">5D AI 預估</span>
                        <span className="num-mono font-extrabold text-cyan-300">
                          {fc5.expected_return_pct > 0 ? "+" : ""}
                          {fc5.expected_return_pct.toFixed(2)}%（看漲 {fc5.prob_up_pct.toFixed(0)}%）
                        </span>
                      </div>
                      <div className="num-mono text-[11px] text-[var(--text-muted)]">
                        區間 {fc5.interval_low.toFixed(2)} ~ {fc5.interval_high.toFixed(2)}
                      </div>
                    </div>
                  )}

                  {prof && (
                    <div className="grid grid-cols-3 gap-1.5 text-[11px] num-mono text-center">
                      <div className="terminal-subcard py-1.5 px-1">
                        <div className="font-sans text-[10px] text-[var(--text-muted)]">1Y 報酬</div>
                        <div className="font-bold text-white">{prof.ret_1y_pct ?? "—"}%</div>
                      </div>
                      <div className="terminal-subcard py-1.5 px-1">
                        <div className="font-sans text-[10px] text-[var(--text-muted)]">1Y MDD</div>
                        <div className="font-bold text-rose-300">{prof.max_drawdown_1y_pct ?? "—"}%</div>
                      </div>
                      <div className="terminal-subcard py-1.5 px-1">
                        <div className="font-sans text-[10px] text-[var(--text-muted)]">52W 位階</div>
                        <div className="font-bold text-teal-300">{prof.week_52_percentile ?? "—"}%</div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </section>

      {/* Research Notes + Report Disclaimer */}
      <section className="terminal-card p-4 sm:p-5 space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-extrabold text-white inline-flex items-center gap-1.5">
            <NotebookPen className="w-4 h-4 text-teal-300" />
            <span>個人研究筆記（自動附帶於下載之研究報告中，僅存於本機）</span>
          </span>
          <span className="text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
            <FileText className="w-3.5 h-3.5" /> 支援 Markdown 格式匯出
          </span>
        </div>
        <textarea
          rows={4}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="記錄您的觀察假設、進出場條件、或對比 0050 / 2330 / 00878 的配置思考…"
          className="w-full rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] p-3 text-xs text-white placeholder:text-[var(--text-muted)] outline-none focus:border-teal-400/50"
        />
      </section>
    </div>
  );
}
