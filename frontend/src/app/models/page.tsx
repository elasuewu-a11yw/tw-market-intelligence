"use client";

import React, { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import { fetchApi } from "@/lib/api";
import { StateBadge } from "@/components/ui/StatePrimitives";

interface LeaderboardRow {
  symbol: string;
  name_zh: string;
  sample_count: number;
  dir_hit_rate_pct: number;
  baseline_ma_hit_rate_pct: number;
  mae_pct: number;
  baseline_rw_mae_pct: number;
  brier_score: number;
  baseline_brier_score: number;
  interval_coverage_pct: number;
}

export default function ModelResearchCenterPage() {
  const [horizon, setHorizon] = useState("5D");
  const [board, setBoard] = useState<LeaderboardRow[]>([]);

  useEffect(() => {
    fetchApi<{ universe_leaderboard: LeaderboardRow[] }>(
      `/verification/summary?symbol=0050&horizon=${horizon}&window=ALL`
    )
      .then((res) => setBoard(res.universe_leaderboard))
      .catch(() => setBoard([]));
  }, [horizon]);

  return (
    <div className="space-y-4">
      <section className="terminal-card p-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <FlaskConical className="w-4 h-4 text-[var(--accent-cyan)]" />
          <h1 className="text-base font-bold">
            Champion Model (`quant-ridge-ewma-v1.0`) vs Baselines Arena
          </h1>
        </div>
        <div className="flex items-center gap-1.5 num-mono text-xs">
          {["1D", "3D", "5D", "10D", "20D"].map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => setHorizon(h)}
              className={`px-2.5 py-1 rounded-md border cursor-pointer ${
                horizon === h
                  ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)] font-bold"
                  : "bg-[var(--bg-surface-2)] text-[var(--text-muted)] border-[var(--border-subtle)]"
              }`}
            >
              {h}
            </button>
          ))}
          <StateBadge code="NORMAL" customLabel="P9 進階 LightGBM 候選池待晉升競賽" />
        </div>
      </section>

      <section className="terminal-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs num-mono">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] text-[var(--text-muted)]">
                <th className="py-2.5 px-3">標的</th>
                <th className="py-2.5 px-3 text-right">OOS 樣本</th>
                <th className="py-2.5 px-3 text-right">模型命中率</th>
                <th className="py-2.5 px-3 text-right">均線基準命中率</th>
                <th className="py-2.5 px-3 text-right">模型 MAE</th>
                <th className="py-2.5 px-3 text-right">Random Walk MAE</th>
                <th className="py-2.5 px-3 text-right">模型 Brier</th>
                <th className="py-2.5 px-3 text-right">歷史頻率 Brier</th>
                <th className="py-2.5 px-3 text-right">區間覆蓋率</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {board.map((r) => {
                const beatsBrier = r.brier_score <= r.baseline_brier_score;
                return (
                  <tr key={r.symbol} className="hover:bg-[var(--bg-surface-2)]/60">
                    <td className="py-2 px-3 font-sans">
                      <span className="num-mono font-bold text-[var(--accent-cyan)] mr-1.5">
                        {r.symbol}
                      </span>
                      <span className="font-medium">{r.name_zh}</span>
                    </td>
                    <td className="py-2 px-3 text-right text-[var(--text-secondary)]">
                      {r.sample_count}
                    </td>
                    <td className="py-2 px-3 text-right font-bold">{r.dir_hit_rate_pct}%</td>
                    <td className="py-2 px-3 text-right text-[var(--text-muted)]">
                      {r.baseline_ma_hit_rate_pct}%
                    </td>
                    <td className="py-2 px-3 text-right">{r.mae_pct}%</td>
                    <td className="py-2 px-3 text-right text-[var(--text-muted)]">
                      {r.baseline_rw_mae_pct}%
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-bold ${
                        beatsBrier ? "text-emerald-400" : "text-amber-400"
                      }`}
                    >
                      {r.brier_score}
                    </td>
                    <td className="py-2 px-3 text-right text-[var(--text-muted)]">
                      {r.baseline_brier_score}
                    </td>
                    <td className="py-2 px-3 text-right text-[var(--accent-cyan)]">
                      {r.interval_coverage_pct}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
