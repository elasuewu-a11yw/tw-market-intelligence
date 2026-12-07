"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  Bot,
  Database,
  Loader2,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import {
  fetchApi,
  type AssistantAskResponse,
  type OnboardSymbolResponse,
} from "@/lib/api";
import { StateBadge } from "@/components/ui/StatePrimitives";

const DEFAULT_PROMPTS = [
  "現在市場發生了什麼？哪些股票最值得研究？",
  "篩選目前偏多且八因子分數領先的台股與低費率 ETF",
  "2330 台積電現在建議買入還是觀望？支撐在哪？",
  "比較 0050、00631L 與 009816 的差異與預測",
  "0050 這套預測方法過去準不準？勝率多少？",
];

interface ChatTurn {
  id: string;
  question: string;
  response: AssistantAskResponse;
}

export function AIAssistantDrawer({
  modeLabel,
}: {
  modeLabel: string;
  currentStage?: string;
}) {
  const pathname = usePathname();
  const {
    aiDrawerOpen,
    setAiDrawerOpen,
    aiInitialPrompt,
    clearAiInitialPrompt,
  } = useTerminalPreferences();

  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [inputText, setInputText] = useState("");
  const [loading, setLoading] = useState(false);
  const [onboardingCode, setOnboardingCode] = useState<string | null>(null);

  const contextSymbol = pathname.startsWith("/stock/")
    ? decodeURIComponent(pathname.replace("/stock/", "").split("/")[0] || "0050")
    : undefined;

  const askQuestion = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q) return;
      setLoading(true);
      try {
        const res = await fetchApi<AssistantAskResponse>("/assistant/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question: q,
            context_symbol: contextSymbol,
          }),
        });
        setTurns((prev) => [
          ...prev.slice(-6),
          { id: `${Date.now()}-${Math.random()}`, question: q, response: res },
        ]);
      } catch {
        // Ignore transient network errors
      } finally {
        setLoading(false);
      }
    },
    [contextSymbol]
  );

  // Auto-run initial prompt if triggered from a stock page or run default overview on first open
  useEffect(() => {
    if (!aiDrawerOpen) return;
    if (aiInitialPrompt) {
      const p = aiInitialPrompt;
      clearAiInitialPrompt();
      askQuestion(p);
    } else if (turns.length === 0 && !loading) {
      askQuestion(
        contextSymbol
          ? `${contextSymbol} 現在建議買入還是觀望？支撐與目標價在哪？`
          : DEFAULT_PROMPTS[0]
      );
    }
  }, [aiDrawerOpen, aiInitialPrompt, clearAiInitialPrompt, askQuestion, turns.length, loading, contextSymbol]);

  const handleOnboardInsideDrawer = async (sym: string) => {
    setOnboardingCode(sym);
    try {
      const res = await fetchApi<OnboardSymbolResponse>("/instruments/onboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: sym }),
      });
      window.dispatchEvent(new CustomEvent("twmi-quotes-refreshed"));
      await askQuestion(`${res.symbol} 現在建議買入還是觀望？支撐與目標價在哪？`);
    } finally {
      setOnboardingCode(null);
    }
  };

  if (!aiDrawerOpen) return null;

  const latestTurn = turns[turns.length - 1];
  const activeFollowUps = latestTurn?.response.follow_ups?.length
    ? latestTurn.response.follow_ups
    : DEFAULT_PROMPTS;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="AI 金融研究助理"
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
    >
      <div className="flex-1" onClick={() => setAiDrawerOpen(false)} />
      <aside className="w-full max-w-lg h-full bg-[var(--bg-surface-1)] text-[var(--text-primary)] border-l border-[var(--border-subtle)] flex flex-col shadow-2xl">
        {/* Header */}
        <div className="p-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)]">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-extrabold">AI 量化研究助理</h2>
                <StateBadge code="NORMAL" customLabel="$0 本地直連 · 零幻覺" />
              </div>
              <p className="text-xs text-[var(--text-muted)] truncate">{modeLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAiDrawerOpen(false)}
            className="p-2 rounded-lg hover:bg-[var(--bg-surface-2)] text-[var(--text-secondary)] cursor-pointer"
            aria-label="關閉助理面板"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Conversation Body */}
        <div className="p-4 space-y-4 flex-1 overflow-y-auto">
          {/* Grounding Notice */}
          <div className="terminal-subcard p-3 flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-[var(--accent-cyan)] font-semibold">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              100% 即時調閱站內真實報價、八因子與回測庫
            </span>
            {contextSymbol && (
              <span className="num-mono px-2 py-0.5 rounded bg-[var(--bg-surface-3)] text-[var(--text-secondary)]">
                當前標的 {contextSymbol}
              </span>
            )}
          </div>

          {/* Render Chat Turns */}
          {turns.map((turn) => {
            const r = turn.response;
            return (
              <div
                key={turn.id}
                data-testid="ai-grounded-reply"
                className="space-y-2.5"
              >
                {/* User Bubble */}
                <div className="flex justify-end">
                  <div className="max-w-[85%] px-3.5 py-2 rounded-2xl rounded-tr-sm bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-xs sm:text-sm font-semibold text-[var(--text-primary)]">
                    {turn.question}
                  </div>
                </div>

                {/* Assistant Structured Research Card */}
                <div className="neon-gradient-card p-3.5 sm:p-4 space-y-3 text-xs sm:text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-extrabold text-[var(--accent-cyan)]">
                      {r.headline}
                    </div>
                    <span className="num-mono text-[10px] text-[var(--text-muted)] shrink-0">
                      {r.as_of_time.slice(5, 16)}
                    </span>
                  </div>

                  <p className="leading-relaxed text-[var(--text-primary)]">
                    {r.answer}
                  </p>

                  {/* 2x2 Visual Metric Cards */}
                  {r.metric_cards.length > 0 && (
                    <div className="grid grid-cols-2 gap-2">
                      {r.metric_cards.map((mc, idx) => (
                        <div key={idx} className="terminal-subcard p-2.5 space-y-0.5">
                          <div className="text-[11px] text-[var(--text-muted)] truncate">
                            {mc.title}
                          </div>
                          <div
                            className={`num-mono text-sm sm:text-base font-extrabold ${
                              mc.tone === "bull"
                                ? "mkt-up-text"
                                : mc.tone === "bear"
                                  ? "mkt-down-text"
                                  : "text-[var(--text-primary)]"
                            }`}
                          >
                            {mc.value}
                          </div>
                          <div className="num-mono text-[11px] text-[var(--text-secondary)] truncate">
                            {mc.sub}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Unlisted Stock 1-Click Onboarding Button */}
                  {r.onboard_symbol && (
                    <button
                      type="button"
                      disabled={Boolean(onboardingCode)}
                      onClick={() => handleOnboardInsideDrawer(r.onboard_symbol!)}
                      className="w-full py-2 px-3 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {onboardingCode === r.onboard_symbol ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Plus className="w-4 h-4" />
                      )}
                      一鍵抓取 {r.onboard_symbol} 公開歷史資料並啟動 AI 預測
                    </button>
                  )}

                  {/* Concise Evidence Bullets */}
                  {r.bullet_points.length > 0 && (
                    <ul className="space-y-1 text-xs text-[var(--text-secondary)] leading-relaxed">
                      {r.bullet_points.map((bp, i) => (
                        <li key={i}>• {bp}</li>
                      ))}
                    </ul>
                  )}

                  {/* Perplexity-Style Clickable Evidence Citations */}
                  {r.source_citations && r.source_citations.length > 0 && (
                    <div className="pt-1.5 space-y-1">
                      <div className="text-[10px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                        可查證資料憑證（點擊溯源）：
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {r.source_citations.map((sc) =>
                          sc.external ? (
                            <a
                              key={`${sc.index}-${sc.href}`}
                              href={sc.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] hover:border-[var(--accent-cyan)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] transition"
                            >
                              <span className="num-mono font-extrabold text-[var(--accent-cyan)]">
                                [{sc.index}]
                              </span>
                              <span className="truncate max-w-[13rem]">{sc.label}</span>
                              <ArrowUpRight className="w-2.5 h-2.5 shrink-0" />
                            </a>
                          ) : (
                            <Link
                              key={`${sc.index}-${sc.href}`}
                              href={sc.href}
                              onClick={() => setAiDrawerOpen(false)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] hover:border-[var(--accent-cyan)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] transition"
                            >
                              <span className="num-mono font-extrabold text-[var(--accent-cyan)]">
                                [{sc.index}]
                              </span>
                              <span className="truncate max-w-[13rem]">{sc.label}</span>
                            </Link>
                          )
                        )}
                      </div>
                    </div>
                  )}

                  {/* Deep Links */}
                  {r.links.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {r.links.map((lnk) => (
                        <Link
                          key={lnk.href + lnk.label}
                          href={lnk.href}
                          onClick={() => setAiDrawerOpen(false)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-[var(--accent-cyan)] font-semibold"
                        >
                          {lnk.label}
                          <ArrowUpRight className="w-3 h-3" />
                        </Link>
                      ))}
                    </div>
                  )}

                  {/* Citations Footer */}
                  <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                    <Database className="w-3 h-3 shrink-0 text-[var(--accent-cyan)]" />
                    <span className="truncate">{r.citations.join(" · ")}</span>
                  </div>
                </div>
              </div>
            );
          })}

          {loading && (
            <div className="terminal-subcard p-3.5 flex items-center gap-2 text-xs text-[var(--accent-cyan)]">
              <Loader2 className="w-4 h-4 animate-spin" />
              正在檢索雲端量化資料庫與不可變預測快照…
            </div>
          )}

          {/* Suggested Follow-Up Chips */}
          <div className="space-y-1.5 pt-1">
            <div className="text-xs font-semibold text-[var(--text-muted)] flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-purple-400" />
              點擊快速提問：
            </div>
            <div className="flex flex-wrap gap-1.5">
              {activeFollowUps.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={loading}
                  onClick={() => askQuestion(q)}
                  className="text-left text-xs px-3 py-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] text-[var(--text-primary)] cursor-pointer transition"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!inputText.trim() || loading) return;
            const q = inputText;
            setInputText("");
            askQuestion(q);
          }}
          className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-2)] flex items-center gap-2"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="問任何台股（如：2330支撐在哪、比較0050與00631L）..."
            className="flex-1 px-3.5 py-2 rounded-xl text-xs sm:text-sm bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] focus:outline-none focus:border-[var(--border-strong)] text-[var(--text-primary)]"
          />
          <button
            type="submit"
            disabled={loading || !inputText.trim()}
            className="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border border-[var(--border-strong)] disabled:opacity-50 cursor-pointer inline-flex items-center gap-1.5 shrink-0"
          >
            <Send className="w-4 h-4" />
            提問
          </button>
        </form>
      </aside>
    </div>
  );
}
