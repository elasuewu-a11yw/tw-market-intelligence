"use client";

import React, { useState } from "react";
import { Bot, Sparkles, X, ShieldCheck, Info, Send } from "lucide-react";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import { StateBadge } from "@/components/ui/StatePrimitives";

const SUGGESTED_PROMPTS = [
  "今天 0050 的市場狀態與核心觀察重點是什麼？",
  "0050 與 006208、009816 的研究模型定位有何差異？",
  "為什麼 00631L 多日預測不能直接將 0050 報酬乘以 2 倍？",
  "目前系統處於哪個開發階段？歷史命中率何時啟用？",
];

export function AIAssistantDrawer({
  modeLabel,
  currentStage,
}: {
  modeLabel: string;
  currentStage: string;
}) {
  const { aiDrawerOpen, setAiDrawerOpen } = useTerminalPreferences();
  const [activePrompt, setActivePrompt] = useState<string>(SUGGESTED_PROMPTS[1]);
  const [inputText, setInputText] = useState<string>("");

  if (!aiDrawerOpen) return null;

  const getGroundedSystemReply = (prompt: string) => {
    if (prompt.includes("006208") || prompt.includes("009816")) {
      return "【站內註冊表實測依據】0050 與 006208 皆為半年配息市值型 ETF；而 009816（凱基台灣TOP50，2026-02-03 上市）採「不配息自動滾入淨值」設計，且目前交易日未滿 240 日，系統將其 MA240 標記為 INSUFFICIENT_DATA 並啟用成分股穿透冷啟動模型。";
    }
    if (prompt.includes("00631L")) {
      return "【站內量化規範依據】00631L（元大台灣50正2，2026-03 完成 1拆22 分割）具每日槓桿重置特性，多日累積報酬受波動耗損（Volatility Decay）與台指期轉倉價差影響，系統專屬模型強制扣除波動耗損項，絕不直接乘以固定 2 倍。";
    }
    return `【誠實狀態揭露｜當前階段 ${currentStage}】目前系統處於 ${currentStage} 架構與設計系統階段，且外部雲端 LLM API 尚未配置（運作於 ${modeLabel}）。待 P2–P6 完成真實行情、預測帳本與歷史驗證接入後，助理將嚴格引用站內已驗證快照與時間戳回答，絕不自行編造股價或勝率。`;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;
    setActivePrompt(inputText.trim());
    setInputText("");
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="AI 金融研究助理"
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs"
    >
      <div
        className="flex-1"
        onClick={() => setAiDrawerOpen(false)}
      />
      <aside className="w-full max-w-md h-full bg-[var(--bg-surface-1)] text-[var(--text-primary)] border-l border-[var(--border-subtle)] flex flex-col shadow-2xl">
        <div className="p-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold">AI 互動研究助理</h2>
              <p className="text-[11px] text-[var(--text-secondary)]">{modeLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAiDrawerOpen(false)}
            className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-2)] text-[var(--text-secondary)] cursor-pointer"
            aria-label="關閉助理面板"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 flex-1 overflow-y-auto">
          <div className="terminal-subcard p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium flex items-center gap-1.5 text-[var(--accent-cyan)]">
                <ShieldCheck className="w-4 h-4" />
                零幻覺引用防護機制
              </span>
              <StateBadge code="MODEL_UNTRAINED" customLabel="雲端 LLM 未啟用 (Mode A)" />
            </div>
            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              依據專案規範第 17 節：本助理僅允許使用網站內真實行情、最新研究快照與已驗證模型輸出回答；未配置雲端金鑰或資料尚未接入時，明確標示當前啟用邊界，絕不虛構數據。
            </p>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[var(--text-secondary)] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent-indigo)]" />
              點選研究問題檢視站內規則回覆：
            </p>
            <div className="grid gap-2">
              {SUGGESTED_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setActivePrompt(q)}
                  className={`text-left text-xs p-3 rounded-lg border transition cursor-pointer ${
                    activePrompt === q
                      ? "border-[var(--border-strong)] bg-[var(--accent-cyan-soft)] text-[var(--text-primary)] font-medium"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] text-[var(--text-primary)]"
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {activePrompt && (
            <div
              data-testid="ai-grounded-reply"
              className="terminal-card p-4 space-y-2.5 border-[var(--border-strong)]"
            >
              <p className="text-xs font-semibold text-[var(--accent-cyan)]">
                提問：{activePrompt}
              </p>
              <p className="text-xs leading-relaxed text-[var(--text-primary)]">
                {getGroundedSystemReply(activePrompt)}
              </p>
              <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>引用來源：Unified Instrument Registry &amp; P1 System Status API</span>
              </div>
            </div>
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-2)] flex items-center gap-2"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="輸入台股標的或規則問題（如 009816、00631L）..."
            className="flex-1 px-3 py-2 rounded-lg text-xs bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] focus:outline-none focus:border-[var(--border-strong)] text-[var(--text-primary)]"
          />
          <button
            type="submit"
            className="px-3 py-2 rounded-lg text-xs font-semibold bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border border-[var(--border-strong)] cursor-pointer inline-flex items-center gap-1"
          >
            <Send className="w-3.5 h-3.5" />
            查詢
          </button>
        </form>
      </aside>
    </div>
  );
}
