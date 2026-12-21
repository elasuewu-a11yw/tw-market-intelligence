"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Globe2, ShieldAlert, TrendingUp } from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type GlobalSituationRadarResponse,
} from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";

export function GlobalSituationRadarCard() {
  const { locale } = useTerminalPreferences();
  const [data, setData] = useState<GlobalSituationRadarResponse | null>(() =>
    readSwrCache<GlobalSituationRadarResponse>("global_situation_radar")
  );

  useEffect(() => {
    fetchApi<GlobalSituationRadarResponse>("/global/situation-radar")
      .then((res) => {
        setData(res);
        writeSwrCache("global_situation_radar", res);
      })
      .catch(() => null);
  }, []);

  if (!data) return null;

  const risk = data.global_risk_index;
  const riskColor =
    risk >= 68
      ? "text-rose-300 bg-rose-500/15 border-rose-400/40"
      : risk >= 48
        ? "text-amber-300 bg-amber-500/15 border-amber-400/40"
        : "text-emerald-300 bg-emerald-500/15 border-emerald-400/40";

  return (
    <section className="neon-gradient-card p-4 sm:p-5 space-y-4 anim-card-enter">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-md border text-xs font-extrabold ${riskColor}`}>
              {locale === "en" ? data.regime_label_en : data.regime_label_zh}
            </span>
            <h2 className="text-sm sm:text-base font-extrabold flex items-center gap-1.5">
              <Globe2 className="w-4 h-4 text-[var(--accent-cyan)] shrink-0" />
              <span>
                {locale === "en"
                  ? "Forward Global Situation & Geopolitical Risk Engine"
                  : "國際情勢前瞻與地緣風險傳導引擎"}
              </span>
            </h2>
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            {locale === "en" ? data.headline_en : data.headline_zh}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 num-mono text-xs shrink-0">
          <div className="terminal-subcard px-3 py-1.5 text-center">
            <div className="font-sans text-[10px] text-[var(--text-muted)]">
              {locale === "en" ? "Global Risk" : "國際風險指數"}
            </div>
            <div className="text-sm font-black text-[var(--text-primary)]">{risk.toFixed(0)} / 100</div>
          </div>
          <div className="terminal-subcard px-3 py-1.5 text-center border border-[var(--border-strong)]/50">
            <div className="font-sans text-[10px] text-[var(--accent-cyan)]">
              {locale === "en" ? "Dynamic Weight" : "國際權重動態加成"}
            </div>
            <div className="text-sm font-black text-[var(--accent-cyan)]">
              +{data.dynamic_global_weight_boost_pct.toFixed(1)}%
            </div>
          </div>
          <div className="terminal-subcard px-3 py-1.5 text-center">
            <div className="font-sans text-[10px] text-[var(--text-muted)]">
              {locale === "en" ? "Cone Buffer" : "區間防禦緩衝"}
            </div>
            <div className="text-sm font-black text-purple-300">
              ×{data.vol_expansion_mult.toFixed(2)}
            </div>
          </div>
        </div>
      </div>

      {/* 5 Forward Global & Geopolitical Risk Pillars */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5 text-xs">
        {data.pillars.map((p) => (
          <div key={p.key} className="terminal-subcard p-3 space-y-1.5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-1">
              <span className="font-bold text-[var(--text-primary)] truncate">
                {locale === "en" ? p.name_en : p.name_zh}
              </span>
              <span className="num-mono text-[11px] font-extrabold text-[var(--accent-cyan)] shrink-0">
                {p.risk_score.toFixed(0)}{" "}
                <span className="font-sans text-[10px] font-bold opacity-85">
                  {p.risk_score >= 75
                    ? "極高風險"
                    : p.risk_score >= 60
                      ? "偏高警戒"
                      : p.risk_score >= 40
                        ? "中度留意"
                        : "低風險"}
                </span>
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--bg-surface-3)] overflow-hidden">
              <div
                style={{ width: `${Math.min(100, Math.max(4, p.risk_score))}%` }}
                className={`h-full rounded-full transition-all duration-700 ${
                  p.risk_score >= 65
                    ? "bg-rose-400"
                    : p.risk_score >= 45
                      ? "bg-amber-400"
                      : "bg-cyan-400"
                }`}
              />
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] leading-snug">
              {p.detail_zh}
            </div>
          </div>
        ))}
      </div>

      {/* Empirical Walk-Forward Ablation Proof + Imminent Global Catalysts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
        <div className="lg:col-span-7 terminal-subcard p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-extrabold flex items-center gap-1.5 text-[var(--text-primary)]">
              <TrendingUp className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
              {locale === "en"
                ? "Out-of-Sample Empirical Ablation (Domestic-Only vs Global-Risk Model)"
                : "樣本外實證對照：僅看台股內生 vs 納入國際情勢風險權重"}
            </span>
            <span className="text-[10px] text-[var(--text-muted)] num-mono">Purged Walk-Forward</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 num-mono">
            {data.ablation_studies.map((ab) => (
              <div
                key={ab.symbol}
                className="bg-[var(--bg-surface-1)] p-2.5 rounded-lg border border-[var(--border-subtle)] space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-[var(--accent-cyan)]">
                    {ab.symbol} · {ab.horizon} ({ab.sample_count}筆)
                  </span>
                  {ab.coverage_gain_pct != null && ab.coverage_gain_pct >= 0 && (
                    <span className="font-sans text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-bold">
                      涵蓋率 +{ab.coverage_gain_pct.toFixed(1)}%
                    </span>
                  )}
                </div>
                {ab.domestic_only && ab.global_risk_augmented ? (
                  <>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      純內生：誤差 ±{ab.domestic_only.mae_pct.toFixed(2)}% · 涵蓋{" "}
                      {ab.domestic_only.interval_coverage_pct.toFixed(1)}%
                    </div>
                    <div className="text-[11px] text-[var(--text-primary)] font-bold">
                      含國際：誤差 ±{ab.global_risk_augmented.mae_pct.toFixed(2)}% · 涵蓋{" "}
                      {ab.global_risk_augmented.interval_coverage_pct.toFixed(1)}%
                    </div>
                  </>
                ) : (
                  <div className="text-[11px] text-[var(--text-muted)]">歷史樣本累積中</div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 terminal-subcard p-3 space-y-2">
          <div className="font-extrabold flex items-center gap-1.5 text-[var(--text-primary)]">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
            <span>
              {locale === "en"
                ? "7-Day Macro Catalysts & Geopolitical Signals"
                : "未來 7 日國際事件與政經情報訊號"}
            </span>
          </div>
          {data.imminent_catalysts.length > 0 ? (
              <div className="space-y-1">
              {data.imminent_catalysts.slice(0, 3).map((c) => {
                const isTwEtf = /00\d{2,}/.test(c.title) || c.title.includes("除息") || c.title.includes("除權");
                return (
                  <div
                    key={`${c.event_date}-${c.title}`}
                    className="flex items-center justify-between gap-2 text-[11px] bg-[var(--bg-surface-1)] px-2.5 py-1.5 rounded-lg"
                  >
                    <span className="truncate text-[var(--text-primary)]">
                      <span className="mr-1.5 px-1.5 py-0.5 rounded bg-[var(--bg-surface-2)] text-[10px] font-bold text-teal-300">
                        {isTwEtf ? "台股事件" : "國際"}
                      </span>
                      {c.title}
                    </span>
                    <span className="num-mono text-amber-300 shrink-0">
                      {c.days_until <= 0 ? "今日" : c.days_until === 1 ? "明日" : `${c.days_until}日後`}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : data.geopolitical_headlines.length > 0 ? (
            <div className="space-y-1">
              {data.geopolitical_headlines.slice(0, 2).map((h) => (
                <div
                  key={h.id}
                  className="flex items-center justify-between gap-2 text-[11px] bg-[var(--bg-surface-1)] px-2.5 py-1.5 rounded-lg"
                >
                  <span className="truncate text-[var(--text-primary)]">{h.title}</span>
                  <span
                    className={`shrink-0 font-bold ${
                      h.impact_direction === "BEARISH" ? "text-amber-300" : "text-emerald-300"
                    }`}
                  >
                    {h.category_zh}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-[11px] text-emerald-300 pt-1">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>目前無重大突發地緣制裁或 7 日內央行決議衝擊</span>
            </div>
          )}
          {risk >= 52 && (
            <div className="flex items-center gap-1.5 text-[11px] text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>國際波動偏高，模型已自動放寬下檔風險緩衝</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
