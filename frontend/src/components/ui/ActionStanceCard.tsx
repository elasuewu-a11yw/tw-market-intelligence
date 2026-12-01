"use client";

import React from "react";
import type { ActionSignalData } from "@/lib/api";

export function ActionBadge({
  code,
  label,
  compact = false,
}: {
  code?: string | null;
  label?: string | null;
  compact?: boolean;
}) {
  if (!code || !label) {
    return (
      <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-surface-3)] text-[var(--text-muted)]">
        --
      </span>
    );
  }

  let cls = "mkt-flat-badge border border-[var(--border-subtle)]";
  if (code === "BUY") {
    cls = "mkt-up-badge border border-current/40 font-extrabold";
  } else if (code === "ACCUMULATE") {
    cls = "mkt-up-badge border border-current/25 font-semibold";
  } else if (code === "SELL") {
    cls = "mkt-down-badge border border-current/40 font-extrabold";
  } else if (code === "REDUCE") {
    cls = "mkt-down-badge border border-current/25 font-semibold";
  }

  return (
    <span
      className={`inline-flex items-center justify-center rounded-md whitespace-nowrap ${
        compact ? "text-[10px] px-1.5 py-0.5" : "text-xs px-2.5 py-0.5"
      } ${cls}`}
    >
      {label}
    </span>
  );
}

export function ActionStanceCard({
  symbol,
  signal,
  extraAction,
}: {
  symbol: string;
  signal?: ActionSignalData | null;
  extraAction?: React.ReactNode;
}) {
  if (!signal) {
    return (
      <div className="neon-gradient-card p-4 text-xs text-[var(--text-muted)]">
        計算 {symbol} 量化操作評級中...
      </div>
    );
  }

  const barPct = Math.min(50, Math.abs(signal.conviction_score) / 2);

  return (
    <div className="neon-gradient-card p-4 flex flex-col justify-between gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold">
            <span className="num-mono text-[var(--accent-cyan)] mr-1">{symbol}</span>
            AI 操作評級
          </span>
          <ActionBadge code={signal.code} label={signal.label_zh} />
        </div>
        <span className="num-mono text-[11px] text-[var(--text-secondary)]">
          強度 {signal.conviction_score > 0 ? "+" : ""}
          {signal.conviction_score}
        </span>
      </div>

      {/* Bidirectional Conviction Meter (-100 .. +100) */}
      <div className="w-full h-1.5 rounded-full bg-[var(--bg-surface-3)] relative overflow-hidden">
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

      {/* Key Price Anchors */}
      <div className="grid grid-cols-3 gap-1.5 text-center text-[11px] num-mono">
        <div className="terminal-subcard py-1.5 px-1">
          <div className="text-[9px] text-[var(--text-muted)]">防守支撐</div>
          <div className="font-bold text-emerald-400">
            {signal.defense_support ?? "--"}
          </div>
        </div>
        <div className="terminal-subcard py-1.5 px-1 border border-[var(--border-strong)]">
          <div className="text-[9px] text-[var(--accent-cyan)]">5D 目標</div>
          <div className="font-extrabold">
            {signal.target_price_5d?.toFixed(2) ?? "--"}
          </div>
        </div>
        <div className="terminal-subcard py-1.5 px-1">
          <div className="text-[9px] text-[var(--text-muted)]">壓力觀察</div>
          <div className="font-bold text-rose-400">
            {signal.watch_resistance ?? "--"}
          </div>
        </div>
      </div>

      {/* Concise Data-Backed Reasons */}
      <ul className="space-y-1 text-[11px] text-[var(--text-secondary)] leading-snug">
        {signal.reasons.slice(0, 3).map((r, idx) => (
          <li key={idx} className="truncate" title={r}>
            • {r}
          </li>
        ))}
      </ul>

      <div className="pt-1.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
        <span className="truncate" title={signal.risk_trigger_note}>
          {signal.risk_trigger_note}
        </span>
        {extraAction}
      </div>
    </div>
  );
}
