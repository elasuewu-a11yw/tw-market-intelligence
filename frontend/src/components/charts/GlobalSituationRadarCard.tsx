"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, CheckCircle2, ChevronDown, Globe2, ShieldAlert } from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type GlobalSituationRadarResponse,
} from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import { formatPrice, formatSignedPct } from "@/lib/format";

export function GlobalSituationRadarCard() {
  const { locale } = useTerminalPreferences();
  const [data, setData] = useState<GlobalSituationRadarResponse | null>(() =>
    readSwrCache<GlobalSituationRadarResponse>("global_situation_radar_v2")
  );
  const [eventTab, setEventTab] = useState<"MACRO" | "TW">("MACRO");
  const [showMobilePillars, setShowMobilePillars] = useState<boolean>(false);

  useEffect(() => {
    fetchApi<GlobalSituationRadarResponse>("/global/situation-radar")
      .then((res) => {
        setData(res);
        writeSwrCache("global_situation_radar_v2", res);
      })
      .catch(() => null);
  }, []);

  const splitEvents = useMemo(() => {
    const cats = data?.imminent_catalysts ?? [];
    const tw: typeof cats = [];
    const macro: typeof cats = [];
    for (const c of cats) {
      const cleanTitle = (c.title || "").replace("季度指數成分股調整盤後生效基準窗口", "季度指數調整生效");
      const item = { ...c, title: cleanTitle };
      const isTw =
        /00\d{2,}/.test(cleanTitle) ||
        cleanTitle.includes("除息") ||
        cleanTitle.includes("除權") ||
        cleanTitle.includes("台股") ||
        cleanTitle.includes("指數調整");
      if (isTw) tw.push(item);
      else macro.push(item);
    }
    return { tw, macro };
  }, [data?.imminent_catalysts]);

  if (!data) return null;

  const risk = data.global_risk_index;
  const riskStatusWord =
    risk >= 70 ? "高度警戒" : risk >= 40 ? "中度留意" : "低風險";
  const riskColor =
    risk >= 70
      ? "text-rose-300 bg-rose-500/15 border-rose-400/35"
      : risk >= 40
        ? "text-amber-300 bg-amber-500/15 border-amber-400/35"
        : "text-emerald-300 bg-emerald-500/15 border-emerald-400/35";

  // Strip any legacy prefix that duplicates the regime badge or KPI tiles
  const cleanSummary = (locale === "en" ? data.headline_en : data.headline_zh)
    .replace(/^[^｜|]+[｜|]\s*/, "")
    .replace(/（模型已自動提升[^）]+）/, "")
    .trim();

  return (
    <section className="terminal-card p-5 space-y-4 anim-card-enter">
      {/* Compact Single-Pass Opening Wind Summary + Non-Duplicated KPI Strip */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-md border text-xs font-bold ${riskColor}`}>
              {locale === "en" ? data.regime_label_en : data.regime_label_zh}
            </span>
            <h2 className="text-sm sm:text-base font-bold flex items-center gap-1.5 text-[var(--text-primary)]">
              <Globe2 className="w-4 h-4 text-teal-400 shrink-0" />
              <span>
                {locale === "en"
                  ? "Cross-Market Opening Wind & Global Risk Radar"
                  : "跨市場開盤風向與風險傳導雷達"}
              </span>
            </h2>
          </div>
          <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed">
            {cleanSummary}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 num-mono text-xs shrink-0">
          <div className="terminal-subcard px-3 py-1.5 text-center">
            <div className="font-sans text-[10px] text-[var(--text-muted)]">
              {locale === "en" ? "Global Risk" : "國際風險溫度"}
            </div>
            <div className="text-sm font-extrabold text-[var(--text-primary)]">
              {risk.toFixed(0)}/100{" "}
              <span className="font-sans text-[11px] font-semibold text-amber-300">{riskStatusWord}</span>
            </div>
          </div>
          <div
            title="當國際風險升高時，模型自動提高跨市場與事件風險因子權重"
            className="terminal-subcard px-3 py-1.5 text-center cursor-help"
          >
            <div className="font-sans text-[10px] text-[var(--text-muted)]">
              {locale === "en" ? "Global Weight" : "跨市權重加成"}
            </div>
            <div className="text-sm font-extrabold text-teal-300">
              +{data.dynamic_global_weight_boost_pct.toFixed(1)}%
            </div>
          </div>
          <div
            title="波動放大時自動放寬 P10–P90 預測區間緩衝倍數"
            className="terminal-subcard px-3 py-1.5 text-center cursor-help"
          >
            <div className="font-sans text-[10px] text-[var(--text-muted)]">
              {locale === "en" ? "Cone Buffer" : "波動區間緩衝"}
            </div>
            <div className="text-sm font-extrabold text-slate-200">
              ×{data.vol_expansion_mult.toFixed(2)}
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Toggle for 5 Risk Pillars (Prevents vertical scroll overload on phones) */}
      <button
        type="button"
        onClick={() => setShowMobilePillars((v) => !v)}
        className="sm:hidden w-full py-2 px-3 rounded-xl bg-white/[0.03] border border-white/10 text-xs font-medium text-[var(--text-secondary)] flex items-center justify-between cursor-pointer"
      >
        <span>展開 5 大跨市風險分項指標</span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showMobilePillars ? "rotate-180" : ""}`} />
      </button>

      {/* 5 Risk Pillars with Exact 3-Tier Semantic Colors (<40 #10B981 / 40-69 #F59E0B / >=70 #F43F5E) */}
      <div
        className={`${
          showMobilePillars ? "grid" : "hidden sm:grid"
        } grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5 text-xs`}
      >
        {data.pillars.map((p) => {
          const displayName =
            p.key === "IMMINENT_CATALYSTS"
              ? locale === "en"
                ? "7-Day Key Events"
                : "未來7日重點事件"
              : locale === "en"
                ? p.name_en
                : p.name_zh;
          const statusLbl =
            p.risk_score >= 70 ? "高度警戒" : p.risk_score >= 40 ? "中度留意" : "低風險";
          const statusTone =
            p.risk_score >= 70
              ? "text-[#F43F5E]"
              : p.risk_score >= 40
                ? "text-[#F59E0B]"
                : "text-[#10B981]";
          const barTone =
            p.risk_score >= 70
              ? "bg-[#F43F5E]"
              : p.risk_score >= 40
                ? "bg-[#F59E0B]"
                : "bg-[#10B981]";

          return (
            <div key={p.key} className="terminal-subcard p-3 space-y-1.5 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-[var(--text-primary)] truncate">{displayName}</span>
                <span className={`num-mono text-[11px] font-bold shrink-0 ${statusTone}`}>
                  {p.risk_score.toFixed(0)}{" "}
                  <span className="font-sans text-[10px] font-semibold">{statusLbl}</span>
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-[var(--bg-surface-3)] overflow-hidden">
                <div
                  style={{ width: `${Math.min(100, Math.max(4, p.risk_score))}%` }}
                  className={`h-full rounded-full transition-all duration-700 ${barTone}`}
                />
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] leading-snug line-clamp-2" title={p.detail_zh}>
                {p.detail_zh.replace("季度指數成分股調整盤後生效基準窗口", "季度指數調整生效")}
              </div>
            </div>
          );
        })}
      </div>

      {/* Opening Wind Synthesis + Strictly Separated International vs Taiwan Events Tabs (Walk-Forward moved to /verification) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs">
        <div className="lg:col-span-6 terminal-subcard p-3.5 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-[var(--text-primary)]">今日跨市傳導速覽（台股開盤前必看）</span>
            <Link
              href="/verification"
              className="inline-flex items-center gap-0.5 text-[11px] text-teal-300 hover:underline font-semibold"
            >
              跨市模型實證與回測 <ArrowUpRight className="w-3 h-3" />
            </Link>
          </div>

          <div className="grid grid-cols-3 gap-2 num-mono">
            <div className="rounded-lg bg-slate-900/65 px-2.5 py-2">
              <div className="font-sans text-[10.5px] text-[var(--text-muted)]">美股隔夜領先差</div>
              <div
                className={`text-sm font-bold mt-0.5 ${
                  data.unpriced_overnight_gap_pct > 0
                    ? "mkt-up-text"
                    : data.unpriced_overnight_gap_pct < 0
                      ? "mkt-down-text"
                      : "text-slate-200"
                }`}
              >
                {formatSignedPct(data.unpriced_overnight_gap_pct, 2)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/65 px-2.5 py-2">
              <div className="font-sans text-[10.5px] text-[var(--text-muted)]">TSM ADR 溢價率</div>
              <div className="text-sm font-bold text-amber-300 mt-0.5">
                {formatSignedPct(data.tsm_adr_premium_pct, 2)}
              </div>
            </div>
            <div className="rounded-lg bg-slate-900/65 px-2.5 py-2">
              <div className="font-sans text-[10.5px] text-[var(--text-muted)]">VIX 恐慌指標</div>
              <div className="text-sm font-bold text-slate-200 mt-0.5">
                {formatPrice(data.vix_level, 2)}
              </div>
            </div>
          </div>

          {risk >= 52 && (
            <div className="flex items-center gap-1.5 text-[11px] text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>國際波動處於中度以上區間，短線操作宜觀察費半與台幣匯率盤中方向</span>
            </div>
          )}
        </div>

        <div className="lg:col-span-6 terminal-subcard p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-bold flex items-center gap-1.5 text-[var(--text-primary)]">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
              <span>未來 7 日重點事件分流</span>
            </div>

            <div className="inline-flex rounded-lg bg-slate-900/70 border border-slate-700/60 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setEventTab("MACRO")}
                className={`px-2.5 py-0.5 rounded-md cursor-pointer transition ${
                  eventTab === "MACRO"
                    ? "bg-slate-700/90 text-slate-100 font-semibold"
                    : "text-[var(--text-muted)] hover:text-slate-200"
                }`}
              >
                國際總經與政經 ({splitEvents.macro.length + data.geopolitical_headlines.length})
              </button>
              <button
                type="button"
                onClick={() => setEventTab("TW")}
                className={`px-2.5 py-0.5 rounded-md cursor-pointer transition ${
                  eventTab === "TW"
                    ? "bg-slate-700/90 text-slate-100 font-semibold"
                    : "text-[var(--text-muted)] hover:text-slate-200"
                }`}
              >
                台股重點事件 ({splitEvents.tw.length})
              </button>
            </div>
          </div>

          {eventTab === "MACRO" ? (
            splitEvents.macro.length > 0 || data.geopolitical_headlines.length > 0 ? (
              <div className="space-y-1.5">
                {splitEvents.macro.slice(0, 2).map((c) => (
                  <div
                    key={`${c.event_date}-${c.title}`}
                    className="flex items-center justify-between gap-2 text-[11px] bg-slate-900/60 px-2.5 py-1.5 rounded-lg"
                  >
                    <span className="truncate text-[var(--text-primary)]">
                      <span className="mr-1.5 px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-semibold text-amber-300">
                        國際日曆
                      </span>
                      {c.title}
                    </span>
                    <span className="num-mono text-amber-300 shrink-0">
                      {c.days_until <= 0 ? "今日" : c.days_until === 1 ? "明日" : `${c.days_until}日後`}
                    </span>
                  </div>
                ))}
                {data.geopolitical_headlines.slice(0, 2).map((h) => (
                  <div
                    key={`geo-${h.id}`}
                    className="flex items-center justify-between gap-2 text-[11px] bg-slate-900/60 px-2.5 py-1.5 rounded-lg"
                  >
                    <span className="truncate text-[var(--text-primary)]">
                      <span className="mr-1.5 px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-semibold text-sky-300">
                        政經情報
                      </span>
                      {h.title}
                    </span>
                    <span className="text-[10.5px] text-[var(--text-muted)] shrink-0">{h.category_zh}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-[11px] text-teal-300 pt-1">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>未來 7 日無重大 FOMC／CPI 決議或突發跨國關稅警報</span>
              </div>
            )
          ) : splitEvents.tw.length > 0 ? (
            <div className="space-y-1.5">
              {splitEvents.tw.slice(0, 3).map((c) => (
                <div
                  key={`${c.event_date}-${c.title}`}
                  className="flex items-center justify-between gap-2 text-[11px] bg-slate-900/60 px-2.5 py-1.5 rounded-lg"
                >
                  <span className="truncate text-[var(--text-primary)]">
                    <span className="mr-1.5 px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-semibold text-teal-300">
                      台股事件
                    </span>
                    {c.title}
                  </span>
                  <span className="num-mono text-slate-300 shrink-0">
                    {c.days_until <= 0 ? "今日" : c.days_until === 1 ? "明日" : `${c.days_until}日後`}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-[var(--text-muted)] pt-1">
              未來 7 日無已排定大型 ETF 除權息或指數成分調整
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
