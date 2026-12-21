"use client";

import React from "react";
import type { ActionSignalData } from "@/lib/api";
import { formatPrice, sanitizeEngineerTextZh, sanitizeStanceLabel } from "@/lib/format";

export function ActionBadge({
  code,
  label,
  compact = false,
  expectedReturnPct,
  evidenceNoteZh,
}: {
  code?: string | null;
  label?: string | null;
  compact?: boolean;
  expectedReturnPct?: number | null;
  evidenceNoteZh?: string | null;
}) {
  if (!code && !label) {
    return (
      <span className="text-xs px-2 py-0.5 rounded bg-[var(--bg-surface-3)] text-[var(--text-muted)]">
        --
      </span>
    );
  }

  const clean = sanitizeStanceLabel(code, label, expectedReturnPct, evidenceNoteZh);

  let cls = "mkt-flat-badge border border-[var(--border-subtle)]";
  if (clean.code === "BUY") {
    cls = "mkt-up-badge border border-current/35 font-extrabold";
  } else if (clean.code === "ACCUMULATE") {
    cls = "bg-amber-500/15 text-amber-200 border border-amber-400/35 font-bold";
  } else if (clean.code === "SELL") {
    cls = "mkt-down-badge border border-current/35 font-extrabold";
  } else if (clean.code === "REDUCE") {
    cls = "mkt-down-badge border border-current/25 font-semibold";
  }

  return (
    <span
      className={`inline-flex items-center justify-center rounded-md whitespace-nowrap ${
        compact ? "text-[11px] px-2 py-0.5" : "text-xs sm:text-xs px-2.5 py-1 sm:py-0.5"
      } ${cls}`}
    >
      {clean.label}
    </span>
  );
}

function clarifyFactorScoreReason(raw: string): string {
  const base = sanitizeEngineerTextZh(raw);
  return base
    .replace(/主要驅動：/g, "單項原始分(-100~+100)：")
    .replace(/加權總分\s*([+-]?\d+(?:\.\d+)?)/g, (_, num) => `八面向加權總分 ${Number(num) > 0 && !String(num).startsWith("+") ? `+${Number(num).toFixed(1)}` : Number(num).toFixed(1)}`);
}

export function ActionStanceCard({
  symbol,
  signal,
  currentPrice,
  expectedReturnPct,
  evidenceNoteZh,
  extraAction,
}: {
  symbol: string;
  signal?: ActionSignalData | null;
  currentPrice?: number | null;
  expectedReturnPct?: number | null;
  evidenceNoteZh?: string | null;
  extraAction?: React.ReactNode;
}) {
  if (!signal) {
    return (
      <div className="terminal-card p-4 text-sm text-[var(--text-muted)]">
        計算 {symbol} 量化觀察立場中…
      </div>
    );
  }

  const barPct = Math.min(50, Math.abs(signal.conviction_score) / 2);
  const sup = signal.defense_support;
  const mid = signal.target_price_5d;
  const res = signal.watch_resistance;
  const cur = currentPrice ?? mid;

  const hasRange = sup != null && res != null && res > sup;
  const toPct = (v: number | null | undefined) => {
    if (!hasRange || v == null || sup == null || res == null) return 50;
    return Math.min(96, Math.max(4, ((v - sup) / (res - sup)) * 100));
  };

  return (
    <div className="terminal-card p-4 sm:p-5 flex flex-col justify-between gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-[var(--text-primary)]">
            <span className="num-mono text-teal-300 mr-1.5">{symbol}</span>
            AI 量化觀察立場
          </span>
          <ActionBadge
            code={signal.code}
            label={signal.label_zh}
            expectedReturnPct={expectedReturnPct}
            evidenceNoteZh={evidenceNoteZh}
          />
        </div>
        <span
          title="綜合動能指數（範圍 -100 ～ +100）：整合多期限期望報酬、技術支撐位階與八面向加權總分之綜合訊號強度"
          className="num-mono text-xs text-[var(--text-secondary)] cursor-help"
        >
          綜合動能 {signal.conviction_score > 0 ? "+" : ""}
          {signal.conviction_score.toFixed(1)} / 100
        </span>
      </div>

      {/* Bidirectional Conviction Meter (-100 .. +100) */}
      <div className="w-full h-1.5 rounded-full bg-[var(--bg-surface-3)] relative overflow-hidden">
        <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-500/50 z-10" />
        <div
          style={{
            width: `${barPct}%`,
            left: signal.conviction_score >= 0 ? "50%" : `${50 - barPct}%`,
            backgroundColor:
              signal.conviction_score >= 0 ? "var(--mkt-up)" : "var(--mkt-down)",
          }}
          className="absolute top-0 bottom-0 rounded-full"
        />
      </div>

      {/* Horizontal Key Price Line (Replaces 3 hollow wide banners & eliminates duplicate bottom price text) */}
      <div className="rounded-xl bg-slate-900/65 border border-slate-700/50 px-3.5 py-3 space-y-2">
        <div className="flex items-center justify-between text-xs num-mono">
          <div>
            <span className="font-sans text-[11px] text-[var(--text-muted)] mr-1.5">防守支撐</span>
            <strong className="mkt-down-text">{sup != null ? formatPrice(sup, 2) : "—"}</strong>
          </div>
          <div className="text-center">
            <span className="font-sans text-[11px] text-teal-300 mr-1.5">5D 預估中位價</span>
            <strong className="text-[var(--text-primary)]">{mid != null ? formatPrice(mid, 2) : "—"}</strong>
          </div>
          <div className="text-right">
            <span className="font-sans text-[11px] text-[var(--text-muted)] mr-1.5">上方壓力</span>
            <strong className="mkt-up-text">{res != null ? formatPrice(res, 2) : "—"}</strong>
          </div>
        </div>

        {hasRange && (
          <div className="relative h-2 rounded-full bg-gradient-to-r from-emerald-500/25 via-slate-600/35 to-rose-500/25">
            {cur != null && (
              <span
                style={{ left: `${toPct(cur)}%` }}
                title={`目前基準價 ${formatPrice(cur, 2)}`}
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-slate-200 ring-2 ring-slate-900"
              />
            )}
            {mid != null && (
              <span
                style={{ left: `${toPct(mid)}%` }}
                title={`5D 預估中位價 ${formatPrice(mid, 2)}`}
                className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-teal-400 ring-2 ring-slate-900"
              />
            )}
          </div>
        )}
      </div>

      {/* Concise Data-Backed Reasons */}
      <ul className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs text-[var(--text-secondary)] leading-relaxed">
        {signal.reasons.slice(0, 3).map((r, idx) => {
          const cleanR = clarifyFactorScoreReason(r);
          return (
            <li
              key={idx}
              className="rounded-lg bg-[var(--bg-surface-2)]/70 px-3 py-2 line-clamp-2"
              title={cleanR}
            >
              {cleanR}
            </li>
          );
        })}
      </ul>

      {extraAction && (
        <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <span>若收盤跌破防守支撐或國際波動急升，宜優先控制部位風險</span>
          {extraAction}
        </div>
      )}
    </div>
  );
}
