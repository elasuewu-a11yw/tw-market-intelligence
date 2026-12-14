"use client";

import React, { useState } from "react";
import { CheckCheck, Compass, LineChart, Sparkles, X } from "lucide-react";

export const QUICK_TOUR_STORAGE_KEY = "twmi_onboarding_v1_seen";

const TOUR_STEPS = [
  {
    badge: "步驟 1 / 3 · 10 秒讀懂今日盤勢",
    title: "先看「白話結論卡」與 AI 預估扇形圖",
    desc: "首頁主卡直接標出未來 5 個交易日的方向結論、目標價與 80% 常態波動區間（P10–P90）。遇到專有名詞點旁邊的「?」即可查看白話解釋。",
    highlights: ["白話一句話結論 + 防守失效價位", "右上可一鍵切換「AI 預估扇形」與「專業三軌 K 線」"],
    icon: LineChart,
  },
  {
    badge: "步驟 2 / 3 · 全市場秒速切換",
    title: "點右側「熱力圖」或搜尋任意台股代號",
    desc: "點擊右側 20 檔市場熱力圖任一方塊，主圖與八因子雷達會即時連動變形；也能在頂部搜尋框輸入任意台股／ETF 代號（或按 Ctrl+K）立即納入追蹤分析。",
    highlights: ["熱力圖支援「今日漲跌 / 5D 預估」雙模式", "支援自選穿透 X 光與 AI 研究助理問答"],
    icon: Compass,
  },
  {
    badge: "步驟 3 / 3 · 可查證才值得信任",
    title: "所有預測皆鎖定公開對帳，絕不事後改答案",
    desc: "每一筆預測發布即賦予唯一快照編號，到期收盤自動與真實股價對帳。您可隨時在首頁右側或「驗證帳本」查看上線後真實命中率（與歷史回測嚴格分開）。",
    highlights: ["公開展示上線後方向命中率與區間涵蓋率", "研究資料僅供量化參考，不構成買賣建議"],
    icon: CheckCheck,
  },
] as const;

export function QuickTourModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [stepIdx, setStepIdx] = useState(0);

  if (!open) return null;

  const step = TOUR_STEPS[stepIdx] ?? TOUR_STEPS[0];
  const Icon = step.icon;
  const isLast = stepIdx === TOUR_STEPS.length - 1;

  const finishAndClose = () => {
    try {
      window.localStorage.setItem(QUICK_TOUR_STORAGE_KEY, "1");
    } catch {
      // Ignore storage errors in private mode
    }
    setStepIdx(0);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="新手快速導覽"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3 sm:p-4 bg-black/65 backdrop-blur-xs"
    >
      <div className="w-full max-w-md rounded-2xl bg-[var(--bg-surface-1)] border border-[var(--border-strong)] shadow-2xl p-4 sm:p-5 space-y-4 anim-card-enter">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] text-xs font-extrabold">
            <Sparkles className="w-3.5 h-3.5" />
            {step.badge}
          </span>
          <button
            type="button"
            onClick={finishAndClose}
            aria-label="略過並關閉導覽"
            className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
              <Icon className="w-5 h-5 text-[var(--accent-cyan)]" />
            </div>
            <h2 className="text-base sm:text-lg font-extrabold text-[var(--text-primary)] leading-snug">
              {step.title}
            </h2>
          </div>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
            {step.desc}
          </p>
        </div>

        <div className="terminal-subcard p-3 space-y-1.5 text-xs text-[var(--text-primary)]">
          {step.highlights.map((h) => (
            <div key={h} className="flex items-start gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-cyan)] mt-1.5 shrink-0" />
              <span>{h}</span>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5">
            {TOUR_STEPS.map((_, idx) => (
              <button
                key={idx}
                type="button"
                aria-label={`前往導覽第 ${idx + 1} 步`}
                onClick={() => setStepIdx(idx)}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  idx === stepIdx
                    ? "w-6 bg-[var(--accent-cyan)]"
                    : "w-2 bg-[var(--bg-surface-3)]"
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {stepIdx > 0 ? (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-secondary)] cursor-pointer"
              >
                上一步
              </button>
            ) : (
              <button
                type="button"
                onClick={finishAndClose}
                className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                略過
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (isLast) {
                  finishAndClose();
                } else {
                  setStepIdx((i) => i + 1);
                }
              }}
              className="px-4 py-1.5 rounded-xl bg-[var(--accent-cyan)] text-slate-950 text-xs font-extrabold cursor-pointer"
            >
              {isLast ? "開始使用" : "下一步"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
