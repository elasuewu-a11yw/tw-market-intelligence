"use client";

import React, { useEffect, useState } from "react";
import { fetchApi } from "@/lib/api";
import { formatPrice, formatSignedPct } from "@/lib/format";

interface EdgeRow {
  symbol: string;
  label: string;
  dirHit: number | null;
  maHit: number | null;
  covPct: number | null;
  effN: number | null;
  beats: boolean;
}

const LEADERBOARD_TARGETS: Array<{ symbol: string; label: string }> = [
  { symbol: "0050", label: "元大台灣50" },
  { symbol: "2330", label: "台積電" },
  { symbol: "00878", label: "國泰永續高股息" },
  { symbol: "2317", label: "鴻海" },
  { symbol: "2454", label: "聯發科" },
];

export function EdgeLeaderboard({
  selectedSymbol,
  onSelectSymbol,
}: {
  selectedSymbol?: string;
  onSelectSymbol: (sym: string) => void;
}) {
  const [rows, setRows] = useState<EdgeRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all(
      LEADERBOARD_TARGETS.map(async (t): Promise<EdgeRow> => {
        try {
          const res = await fetchApi<{
            oos_metrics?: {
              dir_hit_rate_pct?: number;
              baseline_ma_hit_rate_pct?: number;
              interval_coverage_pct?: number;
              effective_sample_count?: number;
              relative_advantage?: { has_direction_edge?: boolean };
            };
          }>(`/verification/summary?symbol=${encodeURIComponent(t.symbol)}&horizon=5D&window=90D`);
          const m = res.oos_metrics;
          return {
            symbol: t.symbol,
            label: t.label,
            dirHit: m?.dir_hit_rate_pct ?? null,
            maHit: m?.baseline_ma_hit_rate_pct ?? null,
            covPct: m?.interval_coverage_pct ?? null,
            effN: m?.effective_sample_count ?? null,
            beats: Boolean(m?.relative_advantage?.has_direction_edge),
          };
        } catch {
          return {
            symbol: t.symbol,
            label: t.label,
            dirHit: null,
            maHit: null,
            covPct: null,
            effN: null,
            beats: false,
          };
        }
      })
    ).then((res) => {
      if (!active) return;
      res.sort((a, b) => {
        const edgeA = (a.dirHit ?? 0) - (a.maHit ?? 0);
        const edgeB = (b.dirHit ?? 0) - (b.maHit ?? 0);
        return edgeB - edgeA;
      });
      setRows(res);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="terminal-card p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-[var(--text-primary)]">
            熱門標的近 90 日樣本外基準對照（同時公開領先與待觀察標的）
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            比較模型 5 日方向勝率與同期間簡單均線基準（震盪盤均線基準亦可能低於 50%），點選即可切換下方檢視。
          </p>
        </div>
      </div>

      {loading ? (
        <div className="text-xs text-[var(--text-muted)] py-2">計算各標的過去 90 日樣本外對照成績中…</div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
          {rows.map((r) => {
            const edge = r.dirHit != null && r.maHit != null ? r.dirHit - r.maHit : null;
            const isSelected = selectedSymbol?.toUpperCase() === r.symbol.toUpperCase();
            return (
              <button
                key={r.symbol}
                type="button"
                onClick={() => onSelectSymbol(r.symbol)}
                className={`p-3 rounded-xl text-left transition cursor-pointer space-y-1.5 border ${
                  isSelected
                    ? "ring-1 ring-teal-400/50 bg-teal-400/[0.06] border-teal-400/40"
                    : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] hover:border-white/[0.14]"
                }`}
              >
                <div className="font-bold flex items-center justify-between gap-1">
                  <span className="num-mono text-teal-300">{r.symbol}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                      r.beats
                        ? "bg-rose-500/15 text-rose-300"
                        : "bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {r.beats ? "優於均線" : "區間觀察"}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] truncate">{r.label}</div>
                <div className="num-mono text-xs font-extrabold text-[var(--text-primary)]">
                  {r.dirHit != null ? `${formatPrice(r.dirHit, 1)}%` : "—"}{" "}
                  <span className="text-[10.5px] font-normal text-[var(--text-muted)]">
                    vs 均線 {r.maHit != null ? `${formatPrice(r.maHit, 1)}%` : "—"}
                  </span>
                </div>
                <div className="num-mono text-[10.5px] text-[var(--text-secondary)] flex items-center justify-between">
                  <span>
                    差距{" "}
                    <strong className={edge != null && edge >= 0 ? "mkt-up-text" : "text-slate-300"}>
                      {edge != null ? formatSignedPct(edge, 1) : "—"}
                    </strong>
                  </span>
                  {r.covPct != null && (
                    <span className="text-slate-400">涵蓋 {formatPrice(r.covPct, 0)}%</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
