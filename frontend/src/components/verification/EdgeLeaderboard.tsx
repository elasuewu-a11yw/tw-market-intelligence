"use client";

import React, { useEffect, useState } from "react";
import { fetchApi } from "@/lib/api";

interface EdgeRow {
  symbol: string;
  label: string;
  dirHit: number | null;
  maHit: number | null;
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

export function EdgeLeaderboard({ onSelectSymbol }: { onSelectSymbol: (sym: string) => void }) {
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
            effN: m?.effective_sample_count ?? null,
            beats: Boolean(m?.relative_advantage?.has_direction_edge),
          };
        } catch {
          return { symbol: t.symbol, label: t.label, dirHit: null, maHit: null, effN: null, beats: false };
        }
      })
    ).then((res) => {
      if (!active) return;
      res.sort((a, b) => (b.dirHit ?? -1) - (a.dirHit ?? -1));
      setRows(res);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="terminal-card p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-extrabold text-white">
            目前 5 日預測表現排行（優於均線基準 vs 仍待觀察）
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            同步呈現表現好與表現弱的熱門標的（絕不挑好藏壞），點選即可切換查看明細。
          </p>
        </div>
      </div>

      {loading ? (
        <div className="text-xs text-[var(--text-muted)] py-2">計算各標的過去 90 日真實成績中…</div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
          {rows.map((r) => {
            const edge = r.dirHit != null && r.maHit != null ? r.dirHit - r.maHit : null;
            return (
              <button
                key={r.symbol}
                type="button"
                onClick={() => onSelectSymbol(r.symbol)}
                className="terminal-subcard p-2.5 text-left hover:border-teal-400/45 transition cursor-pointer space-y-1"
              >
                <div className="font-extrabold text-white flex items-center justify-between">
                  <span className="num-mono text-teal-300">{r.symbol}</span>
                  <span className={`text-[10px] font-bold ${r.beats ? "mkt-up-text" : "text-amber-300"}`}>
                    {r.beats ? "領先基準" : "待觀察"}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] truncate">{r.label}</div>
                <div className="num-mono text-xs font-black text-white">
                  {r.dirHit != null ? `${r.dirHit}%` : "—"}{" "}
                  <span className="text-[10.5px] font-normal text-[var(--text-muted)]">
                    ({edge != null ? `${edge >= 0 ? "+" : ""}${edge.toFixed(1)}%` : "—"})
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
