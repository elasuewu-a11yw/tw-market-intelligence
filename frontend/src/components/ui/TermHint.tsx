"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleHelp, X } from "lucide-react";

export type TermKey =
  | "p10_p90"
  | "prob_3state"
  | "eight_factors"
  | "brier"
  | "oos_vs_live"
  | "coverage";

const TERM_DICTIONARY: Record<
  TermKey,
  { title: string; plain: string; example: string }
> = {
  p10_p90: {
    title: "P10–P90 常態波動區間",
    plain:
      "模型估計到期時約有 80% 機率落在此價格範圍內（下緣 P10 為悲觀情境、上緣 P90 為樂觀情境）。",
    example: "區間越寬代表近期市場不確定性越高，不宜單看中心目標價。",
  },
  prob_3state: {
    title: "三態校準機率（漲／平／跌）",
    plain:
      "依歷史真實發生頻率校準後的上漲、盤整與下跌機率，三項加總必為 100%。",
    example: "若看漲 55% 代表歷史相似條件下約五成五上漲，並非保證必漲。",
  },
  eight_factors: {
    title: "八因子多空背景雷達",
    plain:
      "將技術、籌碼、大戶、估值、重訊、國際、波動、品質標準化為 -100～+100 分。",
    example: "正分代表順風因子較多、負分代表逆風較多，衡量的是多空背景而非直接勝率。",
  },
  brier: {
    title: "Brier 機率準確度誤差",
    plain:
      "國際通用的機率預測評分（範圍 0～1），分數越低代表模型報出的機率越誠實精準。",
    example: "0.20 優於 0.25；若模型亂猜 100% 卻猜錯，Brier 分數會大幅飆高受罰。",
  },
  oos_vs_live: {
    title: "上線後公開帳本 vs 歷史回測",
    plain:
      "「上線後公開帳本」是網站發布當下即鎖定不可修改的真實對帳紀錄；「歷史回測」則是過去歷史模擬。",
    example: "兩套帳嚴格分開統計，絕不拿歷史模擬包裝成上線後實戰勝率。",
  },
  coverage: {
    title: "P10–P90 實際涵蓋率",
    plain:
      "已到期結算的預測中，真實收盤價確實落在當初預估 P10–P90 區間內的比例。",
    example: "理想校準模型的長期涵蓋率應接近 80%；過低代表低估波動風險。",
  },
};

export function TermHint({
  term,
}: {
  term: TermKey;
  align?: "left" | "center" | "right";
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    placeAbove: boolean;
  }>({ top: 0, left: 12, width: 256, placeAbove: true });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const entry = TERM_DICTIONARY[term];

  const updateCoords = useCallback(() => {
    const btn = btnRef.current;
    if (!btn || typeof window === "undefined") return;
    const rect = btn.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const popW = Math.min(264, vw - margin * 2);
    const idealLeft = rect.left + rect.width / 2 - popW / 2;
    const clampedLeft = Math.max(margin, Math.min(idealLeft, vw - popW - margin));
    // Prefer placing above when near the bottom (e.g. mobile bottom nav) or whenever >=175px room above
    const placeAbove = rect.top >= 175 || vh - rect.bottom < 220;
    setCoords({
      top: placeAbove ? Math.max(160, rect.top - 8) : rect.bottom + 8,
      left: clampedLeft,
      width: popW,
      placeAbove,
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onReposition = () => updateCoords();
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("touchstart", onDocDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onReposition);
    window.addEventListener("scroll", onReposition, true);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("touchstart", onDocDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onReposition);
      window.removeEventListener("scroll", onReposition, true);
    };
  }, [open, updateCoords]);

  return (
    <span className="relative inline-flex items-center align-middle">
      <button
        ref={btnRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (!open) updateCoords();
          setOpen((v) => !v);
        }}
        aria-label={`名詞說明：${entry.title}`}
        aria-expanded={open}
        title={`${entry.title}：點擊查看白話說明`}
        className="inline-flex items-center justify-center w-4 h-4 rounded-full text-[var(--text-muted)] hover:text-[var(--accent-cyan)] focus:text-[var(--accent-cyan)] transition cursor-pointer"
      >
        <CircleHelp className="w-3.5 h-3.5" />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label={entry.title}
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              transform: coords.placeAbove ? "translateY(-100%)" : "none",
            }}
            className="z-[70] p-3 rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-strong)] shadow-2xl text-left font-sans normal-case"
          >
            <div className="flex items-start justify-between gap-2 pb-1.5 border-b border-[var(--border-subtle)]">
              <strong className="text-xs font-extrabold text-[var(--accent-cyan)]">
                {entry.title}
              </strong>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="關閉名詞說明"
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="pt-1.5 text-xs text-[var(--text-primary)] leading-relaxed font-normal whitespace-normal">
              {entry.plain}
            </p>
            <p className="pt-1 text-[11px] text-[var(--text-muted)] leading-snug font-normal whitespace-normal">
              💡 {entry.example}
            </p>
          </div>,
          document.body
        )}
    </span>
  );
}
