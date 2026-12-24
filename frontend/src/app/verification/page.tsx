"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Download,
  ExternalLink,
  HelpCircle,
  History,
  Info,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type GlobalSituationRadarResponse,
  type HorizonForecastItem,
  type InstrumentItem,
  type LedgerIntegrityResponse,
  type LedgerResponse,
  type LiveAuditReviewResponse,
  type LivePublicScorecard,
} from "@/lib/api";
import { TermHint } from "@/components/ui/TermHint";
import { EdgeLeaderboard } from "@/components/verification/EdgeLeaderboard";
import {
  formatDirectionZh,
  formatInt,
  formatPrice,
  formatSignedPct,
  sanitizeEngineerTextZh,
} from "@/lib/format";

const HORIZONS = ["1D", "3D", "5D", "10D", "20D"] as const;
const WINDOWS = ["7D", "30D", "90D", "180D", "ALL"] as const;
const LEDGER_STATUS_FILTERS = [
  ["ALL", "全部狀態"],
  ["PENDING_MATURITY", "待到期"],
  ["AWAITING_DATA", "待收盤資料"],
  ["RECONCILED", "已對帳"],
  ["UNRECONCILABLE", "休市非適用"],
] as const;

interface OosRecord {
  as_of_date: string;
  target_date: string;
  base_price: number;
  pred_center_price: number;
  actual_equiv_price: number;
  pred_ret_pct: number;
  actual_ret_pct: number;
  low_ret_pct: number;
  high_ret_pct: number;
  prob_up: number;
  prob_flat: number;
  prob_down: number;
  pred_dir: string;
  actual_dir: string;
  in_interval: boolean;
  regime: string;
}

interface MissCaseItem {
  as_of_date: string;
  target_date: string;
  base_price: number;
  pred_ret_pct: number;
  actual_ret_pct: number;
  abs_err_pct: number;
  pred_dir: string;
  actual_dir: string;
  in_interval: boolean;
  reason_zh: string;
}

interface OosMetrics {
  sample_count: number;
  effective_sample_count: number;
  abstention_flat_count?: number;
  abstention_flat_pct?: number;
  dir_hit_rate_pct: number;
  baseline_ma_hit_rate_pct: number;
  dir_edge_vs_ma_pct?: number;
  three_class_accuracy_pct: number;
  balanced_accuracy_pct: number;
  macro_precision_pct: number;
  macro_recall_pct: number;
  macro_f1_pct: number;
  confusion_matrix: number[][];
  mae_pct: number;
  baseline_rw_mae_pct: number;
  rmse_pct: number;
  baseline_rw_rmse_pct: number;
  brier_score: number;
  baseline_brier_score: number;
  crps_pct?: number | null;
  log_loss: number;
  interval_coverage_pct: number;
  mean_interval_width_pct: number;
  calibration_curve: Array<{
    bin: string;
    pred_prob_pct: number;
    observed_freq_pct: number | null;
    count: number;
  }>;
  miss_cases?: MissCaseItem[];
  rolling_brier_health?: {
    window_samples: number;
    recent_brier: number;
    prior_brier: number;
    delta_brier: number;
    trend_code: "IMPROVING" | "STABLE" | "DEGRADING";
    status_zh: string;
    sparkline: Array<{ date: string; brier: number }>;
  };
  cost_friction_audit?: {
    round_trip_cost_pct: number;
    active_signal_count: number;
    gross_mean_return_pct: number;
    net_after_cost_mean_pct: number;
    survives_friction: boolean;
    note_zh: string;
  };
  reproducibility?: {
    is_reproducible: boolean;
    purge_gap_trading_days: number;
    train_test_rule_zh: string;
  };
  relative_advantage?: {
    has_direction_edge: boolean;
    has_mae_edge: boolean;
    has_brier_edge: boolean;
    sufficient_effective_sample: boolean;
    min_effective_sample?: number;
    status_code: string;
    summary_zh: string;
  };
}

interface V6StratifiedTier {
  tier_code: string;
  label_zh: string;
  n: number;
  hit_rate_pct: number;
  meta_hit_rate_pct: number;
  coverage_80_pct: number;
  net_return_pct: number;
}

interface V6GovernanceStats {
  status: string;
  model_version?: string;
  horizon?: string;
  n_oos?: number;
  hit_rate_pct?: number;
  meta_hit_rate_pct?: number;
  meta_active_rate_pct?: number;
  mae_pct?: number;
  rmse_pct?: number;
  brier?: number;
  coverage_80_pct?: number;
  avg_width_pct?: number;
  crps?: number;
  qlike?: number;
  rank_ic?: number;
  icir?: number;
  net_return_pct?: number;
  net_active_return_pct?: number;
  net_sharpe_ann?: number;
  dsr_prob?: number;
  cpcv_pbo?: number;
  chip_active?: boolean;
  stratified_tiers?: V6StratifiedTier[];
}

interface VerificationSummaryResponse {
  symbol: string;
  horizon: string;
  window: string;
  model_version: string;
  computed_at_iso?: string | null;
  oos_metrics: OosMetrics;
  v6_governance?: V6GovernanceStats | null;
  oos_series: OosRecord[];
  live_scorecard?: LivePublicScorecard | null;
  live_ledger: {
    pending_count: number;
    verified_count: number;
    noon_benchmark_count: number;
    status_counts?: Record<string, number>;
  };
}

function formatModelVersionZh(ver?: string | null): string {
  if (!ver) return "雙軌機率校準模型";
  if (ver.includes("twmi-v6")) return "TWMI-v6 雙軸正交與非對稱 ASACI 模型";
  if (ver.includes("regime")) return "市場狀態自適應校準模型 v3";
  if (ver.includes("conformal")) return "保形區間與機率校準模型 v2";
  return "多因子嶺迴歸校準模型";
}

function buildSpecificMissReason(mc: MissCaseItem, recMap: Map<string, OosRecord>): string {
  const rec = recMap.get(`${mc.as_of_date}:${mc.target_date}`);
  if (rec) {
    if (mc.actual_ret_pct > rec.high_ret_pct) {
      const over = mc.actual_ret_pct - rec.high_ret_pct;
      return `急漲突破 P90 上界 (+${formatPrice(rec.high_ret_pct, 2)}%) 達 +${formatPrice(over, 2)}%，屬突發跳空或權值拉抬行情。`;
    }
    if (mc.actual_ret_pct < rec.low_ret_pct) {
      const under = rec.low_ret_pct - mc.actual_ret_pct;
      return `急挫跌破 P10 下界 (${formatPrice(rec.low_ret_pct, 2)}%) 達 -${formatPrice(under, 2)}%，屬外部系統性利空衝擊。`;
    }
  }
  if (mc.in_interval) {
    return `實際報酬仍落於 P10–P90 風險區間內，惟短線漲跌方向與中心預估偏離 ${formatPrice(mc.abs_err_pct, 2)}%。`;
  }
  return `實際波動超出 80% 歷史常態區間（絕對誤差 ${formatPrice(mc.abs_err_pct, 2)}%），宜搭配支撐停損機制。`;
}

export default function VerificationCenterPage() {
  const [tickers, setTickers] = useState<InstrumentItem[]>([]);
  const [trackTab, setTrackTab] = useState<"oos" | "live">("oos");
  const [symbol, setSymbol] = useState<string>("0050");
  const [horizon, setHorizon] = useState<string>("5D");
  const [windowRange, setWindowRange] = useState<string>("90D");
  const [summary, setSummary] = useState<VerificationSummaryResponse | null>(null);
  const [summaryLoading, setSummaryLoading] = useState<boolean>(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [ledgerStatus, setLedgerStatus] = useState<string>("ALL");
  const [ledgerData, setLedgerData] = useState<LedgerResponse | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState<boolean>(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [liveAudit, setLiveAudit] = useState<LiveAuditReviewResponse | null>(null);
  const [ledgerIntegrity, setLedgerIntegrity] = useState<LedgerIntegrityResponse | null>(null);
  const [ablationRadar, setAblationRadar] = useState<GlobalSituationRadarResponse | null>(null);
  const [showMethodology, setShowMethodology] = useState<boolean>(false);
  const [showAllMobileMisses, setShowAllMobileMisses] = useState<boolean>(false);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qSym = params.get("symbol");
    const qHor = params.get("horizon");
    const qTab = params.get("tab");
    if (qSym) setSymbol(qSym.toUpperCase());
    if (qHor && HORIZONS.includes(qHor.toUpperCase() as (typeof HORIZONS)[number])) {
      setHorizon(qHor.toUpperCase());
    }
    if (qTab === "live") setTrackTab("live");
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("horizon", horizon);
    url.searchParams.set("tab", trackTab);
    window.history.replaceState({}, "", url.toString());
  }, [symbol, horizon, trackTab]);

  useEffect(() => {
    const cachedIns = readSwrCache<{ items: InstrumentItem[] }>("instruments");
    if (cachedIns?.items) {
      setTickers(cachedIns.items.filter((i) => i.is_initial_20 || i.is_custom));
    }
    fetchApi<{ items: InstrumentItem[] }>("/instruments")
      .then((res) => {
        writeSwrCache("instruments", res);
        setTickers(res.items.filter((i) => i.is_initial_20 || i.is_custom));
      })
      .catch(() => {
        if (!cachedIns) setTickers([]);
      });
    fetchApi<LedgerIntegrityResponse>("/verification/ledger-integrity")
      .then(setLedgerIntegrity)
      .catch(() => null);
    fetchApi<GlobalSituationRadarResponse>("/global/situation-radar")
      .then(setAblationRadar)
      .catch(() => null);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setHoverIdx(null);
    setSummaryError(null);
    const cacheKey = `verif_v2:${symbol}:${horizon}:${windowRange}`;
    const cached = readSwrCache<VerificationSummaryResponse>(cacheKey);
    if (cached) {
      setSummary(cached);
      setSummaryLoading(false);
    } else {
      setSummary(null);
      setSummaryLoading(true);
    }
    fetchApi<VerificationSummaryResponse>(
      `/verification/summary?symbol=${encodeURIComponent(symbol)}&horizon=${horizon}&window=${windowRange}`,
      { signal: controller.signal }
    )
      .then((res) => {
        setSummary(res);
        setSummaryError(null);
        writeSwrCache(cacheKey, res);
      })
      .catch((err) => {
        if ((err as Error).name === "AbortError") return;
        setSummaryError("無法取得歷史樣本外回測資料，請稍後重試。");
      })
      .finally(() => setSummaryLoading(false));
    return () => controller.abort();
  }, [symbol, horizon, windowRange, reloadTick]);

  useEffect(() => {
    if (trackTab !== "live") return;
    const controller = new AbortController();
    setLedgerError(null);
    const cacheKey = `ledger:${symbol}:${ledgerStatus}`;
    const cached = readSwrCache<LedgerResponse>(cacheKey);
    if (cached) {
      setLedgerData(cached);
      setLedgerLoading(false);
    } else {
      setLedgerData(null);
      setLedgerLoading(true);
    }
    fetchApi<LedgerResponse>(
      `/predictions/ledger?symbol=${encodeURIComponent(symbol)}&status=${ledgerStatus}&limit=100`,
      { signal: controller.signal }
    )
      .then((res) => {
        setLedgerData(res);
        setLedgerError(null);
        writeSwrCache(cacheKey, res);
      })
      .catch((err) => {
        if ((err as Error).name === "AbortError") return;
        setLedgerError("無法讀取上線後公開預測帳本，請稍後重試。");
      })
      .finally(() => setLedgerLoading(false));
    fetchApi<LiveAuditReviewResponse>("/verification/live-audit-review", {
      signal: controller.signal,
    })
      .then(setLiveAudit)
      .catch(() => null);
    return () => controller.abort();
  }, [trackTab, symbol, ledgerStatus, reloadTick]);

  const handleExportLedger = (fmt: "csv" | "json") => {
    const rows = ledgerData?.items ?? [];
    if (!rows.length) return;
    let content = "";
    let mime = "application/json;charset=utf-8";
    let ext = "json";

    if (fmt === "json") {
      content = JSON.stringify(rows, null, 2);
    } else {
      mime = "text/csv;charset=utf-8";
      ext = "csv";
      const header = [
        "public_id",
        "symbol",
        "horizon",
        "status_code",
        "as_of_iso",
        "target_time_iso",
        "base_price",
        "center_price",
        "expected_return_pct",
        "interval_low",
        "interval_high",
        "actual_price",
        "actual_return_pct",
        "is_within_interval",
        "model_version",
      ];
      const csvLines = [
        header.join(","),
        ...rows.map((r: HorizonForecastItem) =>
          [
            r.public_id ?? "",
            r.symbol,
            r.horizon,
            r.status_code ?? r.verification_status,
            r.as_of_iso,
            r.target_time_iso,
            r.base_price,
            r.center_price,
            r.expected_return_pct,
            r.interval_low,
            r.interval_high,
            r.verification?.actual_price ?? "",
            r.verification?.actual_return_pct ?? "",
            r.verification?.is_within_interval ?? "",
            r.model_version,
          ].join(",")
        ),
      ];
      content = "\uFEFF" + csvLines.join("\n");
    }

    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `twmi-ledger-${symbol}-${ledgerStatus}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const m = summary?.oos_metrics;
  const recs = useMemo(() => summary?.oos_series ?? [], [summary?.oos_series]);
  const { openAiWithPrompt } = useTerminalPreferences();
  const [copiedDigest, setCopiedDigest] = useState(false);
  const minEffSample = m?.relative_advantage?.min_effective_sample ?? 25;
  const activeRec =
    hoverIdx !== null && recs[hoverIdx] ? recs[hoverIdx] : recs[recs.length - 1] ?? null;

  // Build even 6-item Miss Cases list so 3-column grid never leaves a 6th black-hole gap
  const balancedMissCases = useMemo(() => {
    const recMap = new Map<string, OosRecord>();
    for (const r of recs) {
      recMap.set(`${r.as_of_date}:${r.target_date}`, r);
    }
    const baseList = [...(m?.miss_cases ?? [])];
    if (baseList.length === 5 && recs.length >= 6) {
      const existingKeys = new Set(baseList.map((c) => `${c.as_of_date}:${c.target_date}`));
      const extra = [...recs]
        .filter((r) => !existingKeys.has(`${r.as_of_date}:${r.target_date}`))
        .sort(
          (a, b) =>
            Math.abs(b.actual_ret_pct - b.pred_ret_pct) - Math.abs(a.actual_ret_pct - a.pred_ret_pct)
        )[0];
      if (extra) {
        baseList.push({
          as_of_date: extra.as_of_date,
          target_date: extra.target_date,
          base_price: extra.base_price,
          pred_ret_pct: extra.pred_ret_pct,
          actual_ret_pct: extra.actual_ret_pct,
          abs_err_pct: Number(Math.abs(extra.actual_ret_pct - extra.pred_ret_pct).toFixed(2)),
          pred_dir: extra.pred_dir,
          actual_dir: extra.actual_dir,
          in_interval: extra.in_interval,
          reason_zh: "",
        });
      }
    }
    return baseList.slice(0, 6).map((mc) => ({
      ...mc,
      specificReasonZh: buildSpecificMissReason(mc, recMap),
    }));
  }, [m?.miss_cases, recs]);

  const W = 1200;
  const H = 236;
  const padTop = 18;
  const padBot = 28;
  const padL = 48;
  const padR = 16;
  const plotW = W - padL - padR;
  const plotH = H - padTop - padBot;

  const allVals = recs.flatMap((r) => [r.low_ret_pct, r.high_ret_pct, r.actual_ret_pct]);
  const minV = allVals.length ? Math.min(...allVals, -2) : -5;
  const maxV = allVals.length ? Math.max(...allVals, 2) : 5;
  const spanV = Math.max(1, maxV - minV);

  const toX = (i: number) =>
    recs.length <= 1 ? padL + plotW / 2 : padL + (i / (recs.length - 1)) * plotW;
  const toY = (v: number) => padTop + ((maxV - v) / spanV) * plotH;

  const bandTop = recs.map((r, i) => `${toX(i).toFixed(1)},${toY(r.high_ret_pct).toFixed(1)}`);
  const bandBot = recs
    .slice()
    .reverse()
    .map((r, revIdx) => {
      const origIdx = recs.length - 1 - revIdx;
      return `${toX(origIdx).toFixed(1)},${toY(r.low_ret_pct).toFixed(1)}`;
    });
  const bandPolygon = [...bandTop, ...bandBot].join(" ");
  const predLine = recs
    .map((r, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(r.pred_ret_pct).toFixed(1)}`)
    .join(" ");
  const actLine = recs
    .map((r, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(r.actual_ret_pct).toFixed(1)}`)
    .join(" ");

  const hasDirEdge = m?.relative_advantage?.has_direction_edge ?? false;
  const baselineReady =
    !summaryLoading &&
    !summaryError &&
    m != null &&
    typeof m.baseline_ma_hit_rate_pct === "number" &&
    typeof m.dir_hit_rate_pct === "number";
  const hasAnyOosSamples = (m?.sample_count ?? 0) > 0;
  const hasSufficientOosSamples =
    baselineReady &&
    hasAnyOosSamples &&
    (m?.relative_advantage?.sufficient_effective_sample ?? (m?.effective_sample_count ?? 0) >= minEffSample);
  const oosPeriodText =
    recs.length > 0 ? `${recs[0].as_of_date} ~ ${recs[recs.length - 1].target_date}` : "—";
  const ledgerItems = ledgerData?.items ?? [];
  const ledgerPeriodText =
    ledgerItems.length > 0
      ? `${ledgerItems[ledgerItems.length - 1].as_of_iso.slice(0, 10)} ~ ${ledgerItems[0].as_of_iso.slice(0, 10)}`
      : "—";

  // Exact Transparent Ledger Arithmetic Breakdown
  const sc = summary?.live_scorecard;
  const totalLive = sc?.total_live_snapshots ?? 0;
  const recCnt = sc?.reconciled_count ?? summary?.live_ledger.verified_count ?? 0;
  const pendMatCnt = sc?.pending_maturity_count ?? 0;
  const awaitDataCnt = sc?.awaiting_data_count ?? 0;
  const unrecCnt = Math.max(0, sc?.unreconcilable_count ?? totalLive - recCnt - pendMatCnt - awaitDataCnt);
  const intradayRecCnt = sc?.intraday_reconciled_count ?? 0;
  const intradayPendCnt = sc?.intraday_pending_count ?? 0;

  const cleanRuleZh = (m?.reproducibility?.train_test_rule_zh ?? "嚴格時間排序樣本外測試，排除重疊視窗")
    .replace(/<=?\s*t\s*-\s*(\d+)/gi, "預測前 $1 個交易日以前")
    .replace(/Purged Walk-Forward/gi, "時間隔離滾動回測");

  return (
    <div className="space-y-4">
      {/* Platform-Wide Public Live Reconciled Scorecard Hero */}
      <section className="terminal-card p-5 space-y-4 anim-card-enter">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-md bg-teal-500/15 border border-teal-400/35 text-teal-300 text-xs font-bold">
                正式上線不可竄改帳本
              </span>
              <h1 className="text-base sm:text-lg font-extrabold flex items-center gap-1.5 text-[var(--text-primary)]">
                <span>全站公開預測對帳總成績</span>
                <TermHint term="oos_vs_live" align="left" />
              </h1>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              僅統計網站上線後鎖定發布並已到期結算之真實預測，與下方「歷史樣本外回測」嚴格分帳、絕不混計。
            </p>
          </div>

          {/* Calm Matte Top Toolbar (Single coherent hierarchy, zero glaring neon blocks) */}
          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
            <button
              type="button"
              onClick={() => {
                const lines = [
                  `【TW Market Intelligence 每週 AI 預測公開對帳週報】${new Date().toLocaleDateString("zh-TW")}`,
                  `P10–P90 風險區間實際涵蓋率：${sc?.interval_coverage_pct != null ? `${sc.interval_coverage_pct.toFixed(1)}%` : "統計中"}`,
                  `上線實盤總命中率：${sc?.direction_hit_rate_pct != null ? `${sc.direction_hit_rate_pct.toFixed(1)}%` : "統計中"}（含盤整；純單邊 ${sc?.active_direction_hit_rate_pct != null ? `${sc.active_direction_hit_rate_pct.toFixed(1)}%` : "—"}）`,
                  `已對帳 ${formatInt(recCnt)} 筆 / 待到期 ${formatInt(pendMatCnt)} 筆（總鎖定快照 ${formatInt(totalLive)} 筆）`,
                  `公開查證網址：https://tw-market-intelligence-sand.vercel.app/verification`,
                ];
                if (typeof navigator !== "undefined" && navigator.clipboard) {
                  navigator.clipboard.writeText(lines.join("\n"));
                  setCopiedDigest(true);
                  setTimeout(() => setCopiedDigest(false), 2400);
                }
              }}
              className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-slate-200 text-xs font-semibold cursor-pointer transition"
            >
              {copiedDigest ? "✓ 已複製公開週報" : "複製本週對帳週報"}
            </button>
            <Link
              href="/models"
              className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-slate-200 text-xs font-semibold transition"
            >
              AI 模型競技場 →
            </Link>
            <Link
              href="/status"
              className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white text-xs font-medium transition"
            >
              資料源狀態
            </Link>
            <button
              type="button"
              onClick={() => setTrackTab(trackTab === "live" ? "oos" : "live")}
              className="touch-target px-3.5 py-1.5 rounded-xl bg-teal-400/12 text-teal-300 border border-teal-400/30 hover:bg-teal-400/20 text-xs font-medium cursor-pointer shrink-0 transition"
            >
              {trackTab === "live" ? "切換看歷史樣本外回測" : "檢視逐筆公開對帳明細 →"}
            </button>
          </div>
        </div>

        {/* Lightened Cryptographic SHA-256 Ledger Integrity Proof Strip (font-medium tracking-wide) */}
        {ledgerIntegrity && (
          <div className="rounded-xl bg-white/[0.03] px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] border border-white/[0.08] font-medium tracking-wide">
            <div className="flex flex-wrap items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-teal-400 shrink-0" />
              <span className="font-medium text-slate-200">
                SHA-256 不可竄改雜湊鏈驗證通過
              </span>
              <span
                className="text-[var(--text-secondary)] inline-flex items-center gap-1 cursor-help"
                title="所有正式快照皆以 Append-Only 寫入；為確保毫秒級即時雜湊運算，系統即時串聯核對最近 1,200 筆快照，其餘歷史快照亦完整保存於公開帳本可匯出查驗。"
              >
                （即時雜湊核對最近 {formatInt(ledgerIntegrity.hashed_chain_length)} / 總快照{" "}
                {formatInt(ledgerIntegrity.snapshot_count)} 筆
                <HelpCircle className="w-3 h-3 text-[var(--text-muted)]" />）
              </span>
            </div>
            <div className="num-mono text-[var(--text-muted)] truncate max-w-full sm:max-w-md">
              雜湊根值：<span className="text-slate-300">{ledgerIntegrity.chain_root_sha256.slice(0, 22)}…</span>
            </div>
          </div>
        )}

        {/* 4 Primary Live Scorecard KPIs: P10-P90 Interval Coverage Promoted to Hero #1 */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs num-mono">
          <div className="terminal-subcard p-3.5 border border-teal-400/35">
            <div className="font-sans text-[11px] text-teal-300 font-semibold inline-flex items-center gap-1">
              <span>P10–P90 風險區間實際涵蓋率</span>
              <TermHint term="coverage" align="left" />
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-teal-300 mt-0.5">
              {sc?.interval_coverage_pct != null
                ? `${formatPrice(sc.interval_coverage_pct, 1)}%`
                : "待到期結算"}
            </div>
            <div className="font-sans text-[11px] text-[var(--text-secondary)] mt-0.5">
              落入預估區間 {formatInt(sc?.interval_hit_count ?? 0)} / {formatInt(recCnt)} 筆（設計目標 80%）
            </div>
          </div>

          <div className="terminal-subcard p-3.5">
            <div className="font-sans text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
              <span>上線方向總命中率</span>
              <span
                title="總命中率包含「盤整區間命中」與「漲跌單邊方向命中」；下方同時揭露扣除盤整後之純單邊命中率。"
                className="cursor-help"
              >
                <HelpCircle className="w-3 h-3" />
              </span>
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-[var(--text-primary)] mt-0.5">
              {sc?.direction_hit_rate_pct != null
                ? `${formatPrice(sc.direction_hit_rate_pct, 1)}%`
                : "待到期結算"}
            </div>
            <div className="font-sans text-[11px] text-[var(--text-secondary)] mt-0.5">
              含盤整 {formatInt(sc?.direction_hit_count ?? 0)} 筆
              {sc?.active_direction_hit_rate_pct != null
                ? `｜純單邊 ${formatPrice(sc.active_direction_hit_rate_pct, 1)}%`
                : ""}
            </div>
          </div>

          <div className="terminal-subcard p-3.5">
            <div className="font-sans text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
              <span>機率校準誤差 (Brier)</span>
              <TermHint term="brier" align="center" />
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-[var(--text-primary)] mt-0.5">
              {sc?.mean_brier_score != null ? sc.mean_brier_score.toFixed(3) : "—"}
              <span className="text-xs text-[var(--text-muted)] font-normal">
                {" "}
                / 誤差{" "}
                {sc?.mean_abs_error_pct != null ? `±${formatPrice(sc.mean_abs_error_pct, 2)}%` : "—"}
              </span>
            </div>
            <div className="font-sans text-[11px] text-[var(--text-secondary)] mt-0.5">
              數值越接近 0 代表機率越誠實不誇大
            </div>
          </div>

          {/* 100% Reconciled Ledger Count Arithmetic */}
          <div className="terminal-subcard p-3.5">
            <div className="font-sans text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
              <span>已對帳 / 待到期追蹤中</span>
              <span
                title={`公開帳本完整加總對帳：已對帳 ${formatInt(recCnt)} 筆 ＋ 待到期 ${formatInt(
                  pendMatCnt
                )} 筆 ＋ 待收盤補齊 ${formatInt(awaitDataCnt)} 筆 ＋ 休市非適用盤中子期限 ${formatInt(
                  unrecCnt
                )} 筆 ＝ 總鎖定快照 ${formatInt(totalLive)} 筆（筆筆皆可追溯，零隱藏刪單）。`}
                className="cursor-help"
              >
                <HelpCircle className="w-3 h-3" />
              </span>
            </div>
            <div className="text-xl sm:text-2xl font-extrabold text-[var(--text-primary)] mt-0.5">
              {formatInt(recCnt)}
              <span className="text-sm text-[var(--text-muted)] font-semibold">
                {" "}
                / {formatInt(pendMatCnt)} 筆
              </span>
            </div>
            <div className="font-sans text-[11px] text-[var(--text-secondary)] mt-0.5 truncate">
              另待補價 {formatInt(awaitDataCnt)} · 休市剔除 {formatInt(unrecCnt)} ＝ 共 {formatInt(totalLive)} 筆
            </div>
          </div>
        </div>

        {(sc?.by_horizon?.length ?? 0) > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-0.5 text-[11px] num-mono">
            {sc?.by_horizon.map((bh) => (
              <div
                key={bh.horizon}
                className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex items-center justify-between gap-1 whitespace-nowrap"
              >
                <span className="font-bold text-teal-300">{bh.horizon}</span>
                <span className="text-[var(--text-secondary)]">
                  {bh.direction_hit_rate_pct != null
                    ? `${formatPrice(bh.direction_hit_rate_pct, 1)}% · ${formatInt(bh.reconciled_count)}筆`
                    : `待到期 ${formatInt(bh.pending_count)}筆`}
                </span>
              </div>
            ))}
            <div
              title="包含 1H、當日收盤與隔日開盤等短線子期限已對帳與待結算筆數，與 1D~20D 合計即等於全站對帳總數"
              className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex items-center justify-between gap-1 whitespace-nowrap cursor-help"
            >
              <span className="font-sans font-semibold text-slate-300">盤中子期限</span>
              <span className="text-[var(--text-secondary)]">
                {formatInt(intradayRecCnt)}筆對帳
                {intradayPendCnt > 0 ? ` · ${formatInt(intradayPendCnt)}待結` : ""}
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Cross-Symbol Leaderboard with Explicit MA Baseline & Selected Highlight */}
      <EdgeLeaderboard
        selectedSymbol={symbol}
        onSelectSymbol={(sym) => {
          setSymbol(sym);
          setTrackTab("oos");
        }}
      />

      {/* Filter Bar with Explicit Prefix Labels & Divider Between Horizon (1D-20D) and Window (7D-ALL) */}
      <section className="terminal-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 max-w-full">
          <div className="flex items-center gap-1 rounded-xl bg-[var(--bg-surface-2)] p-1 border border-[var(--border-subtle)] text-xs max-w-full">
            <button
              type="button"
              onClick={() => setTrackTab("oos")}
              className={`touch-target px-3 py-1.5 rounded-lg font-bold cursor-pointer whitespace-nowrap transition ${
                trackTab === "oos"
                  ? "bg-slate-800 text-teal-300"
                  : "text-[var(--text-secondary)] hover:text-white"
              }`}
            >
              歷史樣本外回測
            </button>
            <button
              type="button"
              onClick={() => setTrackTab("live")}
              className={`touch-target px-3 py-1.5 rounded-lg font-bold cursor-pointer whitespace-nowrap transition ${
                trackTab === "live"
                  ? "bg-slate-800 text-teal-300"
                  : "text-[var(--text-secondary)] hover:text-white"
              }`}
            >
              上線公開帳本 ({formatInt(summary?.live_ledger.verified_count ?? 0)})
            </button>
          </div>

          <select
            aria-label="選擇驗證標的"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="touch-target px-3 py-1.5 rounded-xl text-xs sm:text-sm font-bold bg-[var(--bg-surface-2)] border border-[var(--border-subtle)]"
          >
            {(tickers.length ? tickers : [{ symbol: "0050", name_zh: "元大台灣50" }]).map((t) => (
              <option key={t.symbol} value={t.symbol}>
                {t.symbol} {t.name_zh}
              </option>
            ))}
          </select>
        </div>

        {trackTab === "oos" && (
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[var(--text-muted)] font-semibold">預測期限</span>
              <div className="flex gap-1 num-mono">
                {HORIZONS.map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setHorizon(h)}
                    className={`touch-target px-2.5 py-1 rounded-lg border cursor-pointer transition ${
                      horizon === h
                        ? "bg-slate-800/95 text-teal-300 border-teal-400/50 font-bold"
                        : "bg-[var(--bg-surface-2)] text-[var(--text-muted)] border-[var(--border-subtle)] hover:text-slate-200"
                    }`}
                  >
                    {h}
                  </button>
                ))}
              </div>
            </div>

            <span className="hidden sm:inline-block h-5 w-px bg-[var(--border-subtle)]" />

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[var(--text-muted)] font-semibold">回測視窗</span>
              <div className="flex gap-1 num-mono">
                {WINDOWS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setWindowRange(w)}
                    className={`touch-target px-2.5 py-1 rounded-lg border cursor-pointer transition ${
                      windowRange === w
                        ? "bg-slate-800/95 text-slate-100 border-slate-500 font-bold"
                        : "bg-[var(--bg-surface-2)] text-[var(--text-muted)] border-[var(--border-subtle)] hover:text-slate-200"
                    }`}
                  >
                    {w === "ALL" ? "全部" : w}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {trackTab === "oos" ? (
        <>
          {/* Dual Governance Cards with Plain-Chinese Model & Cutoff Explanations */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 text-xs sm:text-sm">
            <div className="terminal-card p-4 flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-teal-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold text-[var(--text-primary)]">
                  1. 歷史樣本外回測規範（杜絕偷看未來答案）
                </div>
                <div className="text-xs text-[var(--text-secondary)]">
                  {cleanRuleZh} ·{" "}
                  <span title={`內部模型代號：${summary?.model_version ?? "—"}`} className="cursor-help underline decoration-dotted">
                    {formatModelVersionZh(summary?.model_version)}
                  </span>
                </div>
                <div className="text-xs num-mono text-[var(--text-muted)]">
                  期間：{oosPeriodText} · 總樣本 {m?.sample_count != null ? formatInt(m.sample_count) : "—"} 筆（不重疊獨立樣本{" "}
                  {m?.effective_sample_count != null ? formatInt(m.effective_sample_count) : "—"} 筆）
                </div>
              </div>
            </div>

            {summaryLoading && !m ? (
              <div className="terminal-card p-4 flex items-start gap-2.5">
                <Loader2 className="w-5 h-5 text-teal-400 animate-spin shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">2. 模型與基準比較：載入中…</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    正在讀取樣本外指標與簡單均線基準…
                  </div>
                </div>
              </div>
            ) : summaryError && !m ? (
              <div className="terminal-card p-4 flex items-start justify-between gap-2.5 border border-rose-500/35 bg-rose-500/10">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold text-rose-200">2. 模型與基準比較：讀取失敗</div>
                    <div className="text-xs text-rose-200/90">{summaryError}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setReloadTick((t) => t + 1)}
                  className="px-3 py-1 rounded-lg bg-rose-500/20 text-rose-100 text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> 重試
                </button>
              </div>
            ) : !hasAnyOosSamples ? (
              <div className="terminal-card p-4 flex items-start gap-2.5">
                <Info className="w-5 h-5 text-[var(--text-muted)] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">2. 模型與基準比較：此視窗暫無樣本</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    目前 {symbol} {horizon}（{windowRange}）尚無樣本外回測紀錄，請切換其他期限或更長視窗。
                  </div>
                </div>
              </div>
            ) : !hasSufficientOosSamples ? (
              <div className="terminal-card p-4 flex items-start gap-2.5 bg-[var(--bg-surface-2)]/70">
                <Info className="w-5 h-5 text-teal-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">2. 模型與基準比較：獨立樣本不足，暫不判定勝負</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    目前不重疊獨立樣本為 {m?.effective_sample_count != null ? formatInt(m.effective_sample_count) : "—"} 筆（門檻需達 {formatInt(minEffSample)} 筆），可切換至 180D 或「全部」視窗檢視完整統計。
                  </div>
                </div>
              </div>
            ) : (
              <div
                className={`terminal-card p-4 flex items-start gap-2.5 border ${
                  hasDirEdge
                    ? "border-rose-400/35 bg-rose-500/5"
                    : "border-amber-400/40 bg-amber-500/8"
                }`}
              >
                <AlertTriangle
                  className={`w-5 h-5 shrink-0 mt-0.5 ${
                    hasDirEdge ? "text-rose-300" : "text-amber-400"
                  }`}
                />
                <div className="space-y-1">
                  <div className="font-bold text-[var(--text-primary)]">
                    2. 模型相對優勢檢驗：{hasDirEdge ? "此視窗方向勝率優於均線基準" : "此視窗方向勝率未贏均線，建議以波動區間風控為主"}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    {sanitizeEngineerTextZh(m?.relative_advantage?.summary_zh ?? "已完成基準對照。")}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Plain-Language Action Takeaway (Deduplicated button: links to /forecast instead of repeating /models) */}
          <div className="terminal-card px-4 py-3 border border-teal-400/25 bg-slate-800/55 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-bold text-teal-300 mr-1.5">白話參考建議：</span>
              <span className="text-[var(--text-primary)]">
                {!hasAnyOosSamples
                  ? `目前 ${symbol} ${horizon} 尚無歷史樣本，建議切換其他期限（如 1D / 5D）。`
                  : !hasSufficientOosSamples
                    ? `${symbol} ${horizon} 短期獨立樣本較少（${m?.effective_sample_count ?? "—"} 筆），建議優先參考 P10–P90 波動上下界（歷史涵蓋率 ${m?.interval_coverage_pct != null ? `${formatPrice(m.interval_coverage_pct, 1)}%` : "—"}）作為支撐壓力邊界。`
                    : hasDirEdge
                      ? `${symbol} ${horizon} 歷史樣本外勝率優於均線基準（${formatPrice(m?.dir_hit_rate_pct, 1)}% vs ${formatPrice(m?.baseline_ma_hit_rate_pct, 1)}%），可搭配預估區間觀察買賣節奏。`
                      : `${symbol} ${horizon} 在此區間單邊方向未贏簡單均線（${formatPrice(m?.dir_hit_rate_pct, 1)}% vs ${formatPrice(m?.baseline_ma_hit_rate_pct, 1)}%），不宜單憑方向追價，應以 ${m?.interval_coverage_pct != null ? `${formatPrice(m.interval_coverage_pct, 1)}% 涵蓋率之 ` : ""}P10–P90 風險邊界為主。`}
              </span>
            </div>
            <Link
              href={`/forecast?symbol=${encodeURIComponent(symbol)}`}
              className="text-teal-300 font-bold hover:underline shrink-0"
            >
              查看 {symbol} 最新預估區間 →
            </Link>
          </div>

          {/* 3 x 2 Wide Balanced Metric Cards (Replaces cramped 6-column narrow strip) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div className="terminal-card p-4 flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">P10–P90 區間覆蓋率 / 平均寬度</div>
                <div className="num-mono text-lg font-extrabold mt-1 text-teal-300">
                  {m?.interval_coverage_pct != null ? `${formatPrice(m.interval_coverage_pct, 1)}%` : "—"}
                </div>
              </div>
              <div className="text-right num-mono text-xs text-[var(--text-secondary)]">
                <div>平均區間寬</div>
                <strong className="text-slate-200">
                  {m?.mean_interval_width_pct != null ? `±${formatPrice(m.mean_interval_width_pct / 2, 2)}%` : "—"}
                </strong>
              </div>
            </div>

            <div className="terminal-card p-4 flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">方向命中率 vs 均線基準</div>
                <div
                  className={`num-mono text-lg font-extrabold mt-1 ${
                    !hasSufficientOosSamples
                      ? "text-[var(--text-primary)]"
                      : hasDirEdge
                        ? "mkt-up-text"
                        : "text-amber-300"
                  }`}
                >
                  {m?.dir_hit_rate_pct != null ? `${formatPrice(m.dir_hit_rate_pct, 1)}%` : "—"}
                </div>
              </div>
              <div className="text-right num-mono text-xs text-[var(--text-secondary)]">
                <div>簡單均線基準</div>
                <strong className="text-slate-200">
                  {m?.baseline_ma_hit_rate_pct != null ? `${formatPrice(m.baseline_ma_hit_rate_pct, 1)}%` : "—"}
                </strong>
              </div>
            </div>

            <div className="terminal-card p-4 flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {summary?.v6_governance?.brier != null
                    ? "二元機率誤差 (Brier · 基準 0.250)"
                    : "三態機率誤差 (Brier · 越低越準)"}
                </div>
                <div className="num-mono text-lg font-extrabold mt-1 text-teal-300">
                  {summary?.v6_governance?.brier != null
                    ? summary.v6_governance.brier.toFixed(4)
                    : m?.brier_score != null
                      ? m.brier_score.toFixed(3)
                      : "—"}
                </div>
              </div>
              <div className="text-right num-mono text-xs text-[var(--text-secondary)]">
                <div>
                  {summary?.v6_governance?.brier != null && m?.brier_score != null
                    ? `個股三態 ${m.brier_score.toFixed(3)}`
                    : `常態基準 ${m?.baseline_brier_score != null ? m.baseline_brier_score.toFixed(3) : "—"}`}
                </div>
                {m?.crps_pct != null && (
                  <div className="text-[11px] text-teal-300">分布 CRPS {formatPrice(m.crps_pct, 2)}%</div>
                )}
              </div>
            </div>

            <div className="terminal-card p-4 flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">預估中心平均誤差 (MAE)</div>
                <div className="num-mono text-lg font-extrabold mt-1 text-[var(--text-primary)]">
                  {m?.mae_pct != null ? `${formatPrice(m.mae_pct, 2)}%` : "—"}
                </div>
              </div>
              <div className="text-right num-mono text-xs text-[var(--text-secondary)]">
                <div>猜平盤誤差基準</div>
                <strong className="text-slate-200">
                  {m?.baseline_rw_mae_pct != null ? `${formatPrice(m.baseline_rw_mae_pct, 2)}%` : "—"}
                </strong>
              </div>
            </div>

            <div className="terminal-card p-4 flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">總回測樣本 / 獨立不重疊樣本</div>
                <div className="num-mono text-lg font-extrabold mt-1 text-[var(--text-primary)]">
                  {m?.sample_count != null ? `${formatInt(m.sample_count)} 筆` : "—"}
                </div>
              </div>
              <div className="text-right num-mono text-xs text-[var(--text-secondary)]">
                <div>有效獨立樣本</div>
                <strong className="text-teal-300">
                  {m?.effective_sample_count != null ? `${formatInt(m.effective_sample_count)} 筆` : "—"}
                </strong>
              </div>
            </div>

            <div className="terminal-card p-4 flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">區間觀望比率（判為盤整）</div>
                <div className="num-mono text-lg font-extrabold mt-1 text-[var(--text-primary)]">
                  {m?.abstention_flat_pct != null ? `${formatPrice(m.abstention_flat_pct, 1)}%` : "—"}
                </div>
              </div>
              <div className="text-right num-mono text-xs text-[var(--text-secondary)]">
                <div>不出單邊訊號</div>
                <strong className="text-slate-200">
                  {m?.abstention_flat_count != null ? `${formatInt(m.abstention_flat_count)} 次` : "—"}
                </strong>
              </div>
            </div>
          </div>

          {/* Balanced Pair: Rolling Brier Calibration Health + Transaction Friction Context */}
          {(m?.rolling_brier_health || m?.cost_friction_audit) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 text-xs items-stretch">
              {m?.rolling_brier_health && (
                <div className="terminal-card p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="text-[11px] text-[var(--text-muted)] font-semibold">
                      滾動機率校準健康度（機率校準誤差 Brier 趨勢）
                    </div>
                    <div className="font-bold text-[var(--text-primary)]">
                      {sanitizeEngineerTextZh(m.rolling_brier_health.status_zh)}
                    </div>
                    <div className="num-mono text-[11px] text-[var(--text-secondary)]">
                      近期 {m.rolling_brier_health.recent_brier.toFixed(3)} vs 前期{" "}
                      {m.rolling_brier_health.prior_brier.toFixed(3)}
                    </div>
                  </div>
                  {m.rolling_brier_health.sparkline.length >= 2 && (() => {
                    const pts = m.rolling_brier_health.sparkline;
                    const bs = pts.map((p) => p.brier);
                    const bMin = Math.min(...bs) - 0.01;
                    const bMax = Math.max(...bs) + 0.01;
                    const bSpan = Math.max(0.02, bMax - bMin);
                    const dPath = pts
                      .map((p, idx) => {
                        const px = (idx / (pts.length - 1)) * 130;
                        const py = 28 - ((p.brier - bMin) / bSpan) * 24;
                        return `${idx === 0 ? "M" : "L"} ${px.toFixed(1)} ${py.toFixed(1)}`;
                      })
                      .join(" ");
                    return (
                      <svg viewBox="0 0 130 32" className="w-32 h-8 shrink-0">
                        <path
                          d={dPath}
                          fill="none"
                          stroke={m.rolling_brier_health.trend_code === "DEGRADING" ? "#fbbf24" : "#2dd4bf"}
                          strokeWidth="2"
                        />
                      </svg>
                    );
                  })()}
                </div>
              )}

              {m?.cost_friction_audit && (
                <div className="terminal-card p-4 flex flex-col justify-between space-y-1">
                  <div className="text-[11px] text-[var(--text-muted)] font-semibold">
                    無濾網機械式單筆扣成本壓力測試（來回 {formatPrice(m.cost_friction_audit.round_trip_cost_pct, 2)}%）
                  </div>
                  <div className="font-bold text-[var(--text-primary)]">
                    {sanitizeEngineerTextZh(m.cost_friction_audit.note_zh)}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    註：此為未搭配支撐位與波動過濾、每筆無條件進出的極端摩擦測試，提醒短線頻繁交易成本侵蝕。
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TWMI-v6 Institutional Governance Metrics & Asset-Class Stratified Performance */}
          {summary?.v6_governance && summary.v6_governance.status === "OK" && (
            <div className="terminal-card p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                    <span>TWMI-v6 防過擬合治理與資產分層檢驗</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-teal-400/12 text-teal-300 border border-teal-400/30 font-semibold">
                      {summary.v6_governance.horizon || horizon}
                    </span>
                  </h3>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                    嚴格美台時區對齊（美股收盤早於台股日曆日）、組合清除交叉驗證（CPCV）與雙圖／非對稱保形區間（ASACI）
                  </p>
                </div>
                <span className="text-[10px] px-2.5 py-1 rounded-full border border-white/10 bg-white/[0.03] text-slate-300 font-medium">
                  {summary.v6_governance.chip_active ? "已啟用 2 年三大法人 + 融資/借券雙軌籌碼" : "微結構 + 雙圖 + 跨國共整合模式"}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                <div className="rounded-xl bg-[#131D33] border border-white/[0.07] p-3">
                  <div className="text-[10px] text-[var(--text-muted)]">二元校準 Brier</div>
                  <div className={`num-mono text-base font-extrabold mt-1 ${(summary.v6_governance.brier ?? 0.25) < 0.25 ? "text-teal-300" : "text-[var(--text-primary)]"}`}>
                    {formatPrice(summary.v6_governance.brier ?? 0, 4)}
                  </div>
                  <div className="num-mono text-[10px] text-[var(--text-secondary)] mt-0.5">
                    隨機基準 0.2500 · RankIC {(summary.v6_governance.rank_ic ?? 0) >= 0 ? "+" : ""}
                    {formatPrice(summary.v6_governance.rank_ic ?? 0, 3)}
                  </div>
                </div>

                <div className="rounded-xl bg-[#131D33] border border-white/[0.07] p-3">
                  <div className="text-[10px] text-[var(--text-muted)]">波動風險損失 QLIKE</div>
                  <div className="num-mono text-base font-extrabold mt-1 text-[var(--text-primary)]">
                    {formatPrice(summary.v6_governance.qlike ?? 0, 3)}
                  </div>
                  <div className="text-[10px] text-[var(--text-secondary)] mt-0.5">越低代表風控越準</div>
                </div>

                <div className="rounded-xl bg-[#131D33] border border-white/[0.07] p-3">
                  <div className="text-[10px] text-[var(--text-muted)]">區間評分 CRPS</div>
                  <div className="num-mono text-base font-extrabold mt-1 text-[var(--text-primary)]">
                    {formatPrice(summary.v6_governance.crps ?? 0, 3)}
                  </div>
                  <div className="num-mono text-[10px] text-[var(--text-secondary)] mt-0.5">
                    均寬 {formatPrice(summary.v6_governance.avg_width_pct ?? 0, 1)}%
                  </div>
                </div>

                <div className="rounded-xl bg-[#131D33] border border-white/[0.07] p-3">
                  <div className="text-[10px] text-[var(--text-muted)]">過擬合機率 PBO</div>
                  <div className={`num-mono text-base font-extrabold mt-1 ${(summary.v6_governance.cpcv_pbo ?? 0.5) <= 0.25 ? "text-teal-300" : "text-amber-300"}`}>
                    {formatPrice((summary.v6_governance.cpcv_pbo ?? 0) * 100, 1)}%
                  </div>
                  <div className="text-[10px] text-[var(--text-secondary)] mt-0.5">CPCV 組合清除檢驗</div>
                </div>

                <div className="rounded-xl bg-[#131D33] border border-white/[0.07] p-3">
                  <div className="text-[10px] text-[var(--text-muted)]">折減夏普 DSR</div>
                  <div className="num-mono text-base font-extrabold mt-1 text-[var(--text-primary)]">
                    {formatPrice((summary.v6_governance.dsr_prob ?? 0) * 100, 1)}%
                  </div>
                  <div className="num-mono text-[10px] text-[var(--text-secondary)] mt-0.5">
                    淨夏普 {formatPrice(summary.v6_governance.net_sharpe_ann ?? 0, 2)}
                  </div>
                </div>

                <div className="rounded-xl bg-[#131D33] border border-white/[0.07] p-3">
                  <div className="text-[10px] text-[var(--text-muted)]">濾網出手勝率</div>
                  <div className="num-mono text-base font-extrabold mt-1 text-rose-300">
                    {formatPrice(summary.v6_governance.meta_hit_rate_pct ?? 0, 1)}%
                  </div>
                  <div className="num-mono text-[10px] text-[var(--text-secondary)] mt-0.5">
                    淨報酬 {(summary.v6_governance.net_active_return_pct ?? 0) >= 0 ? "+" : ""}
                    {formatPrice(summary.v6_governance.net_active_return_pct ?? 0, 2)}%
                  </div>
                </div>
              </div>

              {(summary.v6_governance.stratified_tiers?.length ?? 0) > 0 && (
                <>
                  {/* Mobile Stratified Card List (Zero Horizontal Scroll) */}
                  <div className="md:hidden space-y-2">
                    {summary.v6_governance.stratified_tiers?.map((tr) => (
                      <div
                        key={tr.tier_code}
                        className="rounded-xl bg-[#131D33] border border-white/[0.07] p-3 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[var(--text-primary)] truncate">
                            {tr.label_zh}
                          </span>
                          <span className="text-[11px] num-mono text-[var(--text-muted)] shrink-0">
                            {formatInt(tr.n)} 筆
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[11px]">
                          <div>
                            <div className="text-[var(--text-muted)]">全樣本 / 濾網</div>
                            <div className="num-mono font-semibold text-teal-300 mt-0.5">
                              {formatPrice(tr.hit_rate_pct, 1)}% / {formatPrice(tr.meta_hit_rate_pct, 1)}%
                            </div>
                          </div>
                          <div>
                            <div className="text-[var(--text-muted)]">80% 覆蓋率</div>
                            <div className="num-mono font-semibold text-slate-200 mt-0.5">
                              {formatPrice(tr.coverage_80_pct, 1)}%
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-[var(--text-muted)]">扣成本淨報酬</div>
                            <div
                              className={`num-mono font-bold mt-0.5 ${
                                tr.net_return_pct >= 0 ? "text-rose-300" : "text-emerald-300"
                              }`}
                            >
                              {tr.net_return_pct >= 0 ? "+" : ""}
                              {formatPrice(tr.net_return_pct, 2)}%
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Desktop Stratified Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="text-[10px] text-[var(--text-muted)] border-b border-white/[0.07]">
                          <th className="py-2 text-left font-medium">資產分層（防止股票與債券混評）</th>
                          <th className="py-2 text-right font-medium">樣本數</th>
                          <th className="py-2 text-right font-medium">全樣本命中率</th>
                          <th className="py-2 text-right font-medium">濾網出手勝率</th>
                          <th className="py-2 text-right font-medium">80% 區間覆蓋率</th>
                          <th className="py-2 text-right font-medium">扣成本平均淨報酬</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {summary.v6_governance.stratified_tiers?.map((tr) => (
                          <tr key={tr.tier_code} className="hover:bg-white/[0.02]">
                            <td className="py-2 text-[var(--text-primary)] font-medium whitespace-nowrap">{tr.label_zh}</td>
                            <td className="py-2 text-right num-mono text-[var(--text-secondary)]">{formatInt(tr.n)}</td>
                            <td className="py-2 text-right num-mono text-slate-200">{formatPrice(tr.hit_rate_pct, 1)}%</td>
                            <td className="py-2 text-right num-mono font-semibold text-teal-300">{formatPrice(tr.meta_hit_rate_pct, 1)}%</td>
                            <td className="py-2 text-right num-mono text-slate-200">{formatPrice(tr.coverage_80_pct, 1)}%</td>
                            <td className={`py-2 text-right num-mono font-semibold ${tr.net_return_pct >= 0 ? "text-rose-300" : "text-emerald-300"}`}>
                              {tr.net_return_pct >= 0 ? "+" : ""}
                              {formatPrice(tr.net_return_pct, 2)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* OOS Predicted Band vs Actual Return Curve (With X-Axis Dates, Gridlines, High-Contrast Center Line & Breach Dots) */}
          <section className="terminal-card p-5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-bold text-sm text-[var(--text-primary)]">
                  {symbol} · {horizon} 歷史預估區間 vs 真實報酬走勢
                </span>
                <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1">
                    <i className="w-3 h-2 rounded-xs bg-indigo-400/35 border border-indigo-300/40 inline-block" />
                    P10–P90 區間
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <i className="w-3 h-0.5 bg-sky-300 inline-block" />
                    預估中心
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <i className="w-3 h-0.5 bg-amber-400 inline-block" />
                    實際報酬
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <i className="w-2 h-2 rounded-full bg-rose-400 inline-block" />
                    超界失準點
                  </span>
                </div>
              </div>
              {activeRec && (
                <span className="num-mono text-[var(--text-secondary)]">
                  {activeRec.as_of_date} → {activeRec.target_date} · 預估{" "}
                  {formatSignedPct(activeRec.pred_ret_pct, 2)} · 實際{" "}
                  {formatSignedPct(activeRec.actual_ret_pct, 2)} ·{" "}
                  <strong className={activeRec.in_interval ? "text-teal-300" : "text-rose-300"}>
                    誤差 {formatPrice(Math.abs(activeRec.actual_ret_pct - activeRec.pred_ret_pct), 2)}%
                  </strong>
                </span>
              )}
            </div>

            {recs.length > 1 ? (
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="w-full h-[236px] block cursor-crosshair"
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const relX = ((e.clientX - rect.left) / rect.width) * W - padL;
                  const ratio = Math.max(0, Math.min(1, relX / Math.max(1, plotW)));
                  setHoverIdx(Math.round(ratio * (recs.length - 1)));
                }}
                onMouseLeave={() => setHoverIdx(null)}
              >
                {/* Y-axis labels & horizontal reference gridlines */}
                {[maxV, maxV / 2, 0, minV / 2, minV].map((val, idx) => {
                  const yPos = toY(val);
                  const isZero = Math.abs(val) < 1e-5;
                  return (
                    <g key={idx}>
                      <line
                        x1={padL}
                        y1={yPos}
                        x2={W - padR}
                        y2={yPos}
                        stroke={isZero ? "#64748B" : "rgba(148,163,184,0.10)"}
                        strokeWidth={isZero ? 1.25 : 1}
                        strokeDasharray={isZero ? "4 4" : "3 3"}
                      />
                      {(idx === 0 || idx === 1 || isZero || idx === 4) && (
                        <text
                          x={padL - 7}
                          y={yPos + 4}
                          textAnchor="end"
                          fill="#64748B"
                          fontSize="11"
                          fontFamily="var(--font-mono)"
                          className="tabular-nums"
                        >
                          {val > 0 ? `+${formatPrice(val, 1)}%` : `${formatPrice(val, 1)}%`}
                        </text>
                      )}
                    </g>
                  );
                })}

                <polygon points={bandPolygon} fill="rgba(129, 140, 248, 0.17)" />
                <path d={predLine} fill="none" stroke="#38bdf8" strokeWidth="2.6" />
                <path d={actLine} fill="none" stroke="#fbbf24" strokeWidth="2" />

                {/* Red Dot Markers on Out-of-Interval Breach Points (Visually linked to Miss Cases) */}
                {recs.map((r, i) =>
                  !r.in_interval ? (
                    <circle
                      key={`breach-${i}`}
                      cx={toX(i)}
                      cy={toY(r.actual_ret_pct)}
                      r={hoverIdx === i ? 5.5 : 4}
                      fill="#F43F5E"
                      stroke="#070B14"
                      strokeWidth="1.2"
                    />
                  ) : null
                )}

                {hoverIdx !== null && recs[hoverIdx] && (
                  <line
                    x1={toX(hoverIdx)}
                    y1={padTop}
                    x2={toX(hoverIdx)}
                    y2={H - padBot}
                    stroke="rgba(148,163,184,0.5)"
                    strokeDasharray="2 2"
                  />
                )}

                {/* X-Axis Dates (Start + 2 Intermediate Nodes + End) */}
                {[
                  0,
                  Math.floor((recs.length - 1) / 3),
                  Math.floor(((recs.length - 1) * 2) / 3),
                  recs.length - 1,
                ].map((idx, pos) => (
                  <text
                    key={`xd-${pos}`}
                    x={toX(idx)}
                    y={H - 7}
                    textAnchor={pos === 0 ? "start" : pos === 3 ? "end" : "middle"}
                    fill="#64748B"
                    fontSize="10.5"
                    fontFamily="var(--font-mono)"
                    className="tabular-nums"
                  >
                    {recs[idx]?.target_date ?? ""}
                  </text>
                ))}
              </svg>
            ) : (
              <div className="h-40 flex items-center justify-center text-xs text-[var(--text-muted)]">
                載入樣本外驗證序列中…
              </div>
            )}
          </section>

          {/* Balanced 6-Card Miss Cases Audit Grid (Chinese Directions & Specific Breach Diagnostics) */}
          <section className="terminal-card p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  重點失準與超界案例復盤（對應上圖紅點標記）
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  主動公開此視窗誤差最大之案例與超界幅度，點擊可呼叫 AI 結合當時籌碼與國際事件復盤
                </p>
              </div>
              <Link
                href="/snapshot/replay-0050-5d-oos"
                className="text-xs font-bold text-teal-300 inline-flex items-center gap-1 hover:underline"
              >
                <History className="w-3.5 h-3.5" /> 開啟 0050 五日重建回放
              </Link>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 text-xs">
              {balancedMissCases.map((mc, idx) => (
                <div
                  key={`${mc.as_of_date}-${idx}`}
                  className={`${
                    !showAllMobileMisses && idx >= 3 ? "hidden md:flex" : "flex"
                  } terminal-subcard p-3.5 flex-col justify-between gap-2 num-mono`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--text-primary)]">
                        {mc.as_of_date} → {mc.target_date}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-sans text-[11px] font-semibold ${
                          mc.in_interval
                            ? "bg-amber-500/15 text-amber-300"
                            : "bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        誤差 {formatPrice(mc.abs_err_pct, 2)}%
                      </span>
                    </div>
                    <div className="text-[11.5px]">
                      預估 {formatSignedPct(mc.pred_ret_pct, 2)}（{formatDirectionZh(mc.pred_dir)}） vs 實際{" "}
                      <strong className={mc.actual_ret_pct >= 0 ? "mkt-up-text" : "mkt-down-text"}>
                        {formatSignedPct(mc.actual_ret_pct, 2)}（{formatDirectionZh(mc.actual_dir)}）
                      </strong>
                    </div>
                    <div className="font-sans text-[11px] text-[var(--text-secondary)] leading-relaxed">
                      {mc.specificReasonZh}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      openAiWithPrompt(
                        `請幫我復盤 ${symbol} 在 ${mc.as_of_date} → ${mc.target_date} 的 ${horizon} 失準案例：當時預估 ${formatSignedPct(
                          mc.pred_ret_pct,
                          2
                        )}（${formatDirectionZh(mc.pred_dir)}），實際卻是 ${formatSignedPct(
                          mc.actual_ret_pct,
                          2
                        )}（${formatDirectionZh(mc.actual_dir)}），可能受哪些國際新聞、法人籌碼或技術結構影響？`
                      )
                    }
                    className="self-start inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600/60 text-teal-300 font-sans text-[11px] font-semibold cursor-pointer transition"
                  >
                    <Sparkles className="w-3 h-3" /> 問 AI 這次為何失準
                  </button>
                </div>
              ))}
            </div>

            {balancedMissCases.length > 3 && (
              <button
                type="button"
                onClick={() => setShowAllMobileMisses((v) => !v)}
                className="md:hidden w-full py-2 rounded-xl bg-white/[0.03] border border-white/10 text-xs font-medium text-[var(--text-secondary)] inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <span>
                  {showAllMobileMisses
                    ? "收合部分案例"
                    : `展開其餘 ${balancedMissCases.length - 3} 筆失準復盤案例`}
                </span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAllMobileMisses ? "rotate-180" : ""}`} />
              </button>
            )}
          </section>

          {/* Relocated Methodology Ablation Accordion (Moved cleanly out of /global hero) */}
          {ablationRadar && ablationRadar.ablation_studies.length > 0 && (
            <section className="terminal-card p-4 space-y-3">
              <button
                type="button"
                onClick={() => setShowMethodology((v) => !v)}
                className="w-full flex items-center justify-between gap-2 text-left text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <span>研究方法論附錄：跨市場風險因子消融實證（僅看台股內生 vs 納入國際風險權重）</span>
                <ChevronDown className={`w-4 h-4 transition-transform ${showMethodology ? "rotate-180" : ""}`} />
              </button>
              {showMethodology && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs num-mono pt-1">
                  {ablationRadar.ablation_studies.map((ab) => (
                    <div key={ab.symbol} className="terminal-subcard p-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-teal-300">
                          {ab.symbol} · {ab.horizon}（{formatInt(ab.sample_count)} 筆）
                        </span>
                        {ab.coverage_gain_pct != null && ab.coverage_gain_pct > 0 && (
                          <span className="font-sans text-[10.5px] px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-300 font-semibold">
                            區間涵蓋 +{formatPrice(ab.coverage_gain_pct, 1)}%
                          </span>
                        )}
                      </div>
                      {ab.domestic_only && ab.global_risk_augmented && (
                        <>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            僅台股內生：平均誤差 ±{formatPrice(ab.domestic_only.mae_pct, 2)}% · 區間涵蓋{" "}
                            {formatPrice(ab.domestic_only.interval_coverage_pct, 1)}%
                          </div>
                          <div className="text-[11px] text-[var(--text-primary)] font-semibold">
                            含國際風險：平均誤差 ±{formatPrice(ab.global_risk_augmented.mae_pct, 2)}% · 區間涵蓋{" "}
                            {formatPrice(ab.global_risk_augmented.interval_coverage_pct, 1)}%
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      ) : (
        /* Live Calibration Curve, Miss-Case Post-Mortems & Formal Public Ledger */
        <div className="space-y-4">
          {liveAudit && liveAudit.reconciled_count > 0 && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              <section className="xl:col-span-5 terminal-card p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold">上線後實盤機率校準曲線</h2>
                  <span className="text-[11px] text-teal-300 font-bold num-mono">
                    已結算 {formatInt(liveAudit.reconciled_count)} 筆
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  僅統計上線後正式帳本：比對模型發布當下之「看漲機率分組」與「到期真實上漲頻率」。
                </p>
                <div className="space-y-2 text-xs num-mono">
                  {liveAudit.calibration_bins.map((b) => (
                    <div key={b.bin} className="terminal-subcard px-3 py-2 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[var(--text-primary)]">
                          預估看漲 {b.bin}（{formatInt(b.count)} 筆）
                        </span>
                        <span className="text-teal-300">
                          實際上漲 {b.observed_freq_pct != null ? `${formatPrice(b.observed_freq_pct, 1)}%` : "無樣本"}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[var(--bg-surface-3)] overflow-hidden flex gap-0.5">
                        <div
                          title={`預估平均 ${b.pred_prob_pct}%`}
                          style={{ width: `${Math.min(100, b.pred_prob_pct)}%` }}
                          className="h-full bg-sky-400/55 rounded-full"
                        />
                      </div>
                      {b.observed_freq_pct != null && (
                        <div className="h-1.5 rounded-full bg-[var(--bg-surface-3)] overflow-hidden">
                          <div
                            title={`實際上漲率 ${b.observed_freq_pct}%`}
                            style={{ width: `${Math.min(100, b.observed_freq_pct)}%` }}
                            className="h-full bg-rose-400 rounded-full"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              <section className="xl:col-span-7 terminal-card p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold">上線後實盤失準案例公開檢討</h2>
                  <span className="text-[11px] text-amber-300 font-semibold whitespace-nowrap shrink-0">
                    真實鎖定紀錄・不刪改失準單
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  {liveAudit.top_miss_cases.slice(0, 6).map((mc) => (
                    <Link
                      key={mc.snapshot_id}
                      href={`/snapshot/${encodeURIComponent(mc.public_id)}`}
                      className="terminal-subcard p-3 space-y-1 hover:border-[var(--border-strong)] transition block"
                    >
                      <div className="flex items-center justify-between num-mono">
                        <span className="font-bold text-teal-300">
                          {mc.symbol} · {mc.horizon}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded font-sans text-[10px] font-bold ${
                            mc.is_within_interval
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-rose-500/15 text-rose-300"
                          }`}
                        >
                          {mc.is_within_interval
                            ? `區間內 · 誤差 ${formatPrice(mc.abs_error_pct, 2)}%`
                            : `超出區間 · 誤差 ${formatPrice(mc.abs_error_pct, 2)}%`}
                        </span>
                      </div>
                      <div className="num-mono text-[11px] text-[var(--text-primary)]">
                        預估 {formatSignedPct(mc.predicted_return_pct, 2)} vs 實際{" "}
                        <strong className={mc.actual_return_pct >= 0 ? "mkt-up-text" : "mkt-down-text"}>
                          {formatSignedPct(mc.actual_return_pct, 2)}
                        </strong>
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        {sanitizeEngineerTextZh(mc.diagnosis_zh)}
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            </div>
          )}

          <section className="terminal-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {LEDGER_STATUS_FILTERS.map(([code, lbl]) => {
                  const cnt =
                    code === "ALL"
                      ? ledgerData?.total_snapshots
                      : ledgerData?.status_counts?.[code as keyof LedgerResponse["status_counts"]];
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => setLedgerStatus(code)}
                      className={`touch-target px-3 py-1.5 rounded-xl border cursor-pointer font-semibold transition ${
                        ledgerStatus === code
                          ? "bg-slate-800/95 text-teal-300 border-teal-400/50"
                          : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-white"
                      }`}
                    >
                      {lbl} {cnt != null ? `(${formatInt(cnt)})` : ""}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleExportLedger("csv")}
                  className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:border-[var(--border-strong)]"
                >
                  <Download className="w-3.5 h-3.5 text-teal-300" /> 匯出 CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleExportLedger("json")}
                  className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:border-[var(--border-strong)]"
                >
                  <Download className="w-3.5 h-3.5 text-slate-300" /> 匯出 JSON
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)] num-mono border-b border-[var(--border-subtle)] pb-2.5">
              <span>
                該標的公開帳本期間：{ledgerPeriodText} · 該標的總紀錄：
                {ledgerData?.total_snapshots != null ? formatInt(ledgerData.total_snapshots) : "—"} 筆（本頁顯示{" "}
                {formatInt(ledgerItems.length)} 筆）
              </span>
              <span>
                已對帳 {ledgerData?.status_counts?.RECONCILED != null ? formatInt(ledgerData.status_counts.RECONCILED) : "—"} ·
                待到期 {ledgerData?.status_counts?.PENDING_MATURITY != null ? formatInt(ledgerData.status_counts.PENDING_MATURITY) : "—"} ·
                待補價 {ledgerData?.status_counts?.AWAITING_DATA != null ? formatInt(ledgerData.status_counts.AWAITING_DATA) : "—"}
              </span>
            </div>

            {ledgerError ? (
              <div className="terminal-subcard p-4 border border-rose-500/35 bg-rose-500/10 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200">
                <span className="inline-flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  {ledgerError}
                </span>
                <button
                  type="button"
                  onClick={() => setReloadTick((t) => t + 1)}
                  className="px-3 py-1 rounded-lg bg-rose-500/20 text-rose-100 font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> 重新讀取帳本
                </button>
              </div>
            ) : ledgerLoading && !ledgerData ? (
              <div className="terminal-subcard p-6 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
                <Loader2 className="w-4 h-4 animate-spin text-teal-400" />
                正在載入上線後公開預測帳本…
              </div>
            ) : ledgerData && ledgerData.total_snapshots === 0 ? (
              <div className="terminal-subcard p-6 text-center space-y-2 text-xs sm:text-sm">
                <div className="font-bold text-[var(--text-primary)]">公開預測帳本目前尚無任何紀錄</div>
                <p className="text-[var(--text-secondary)]">
                  系統上線後首次排程發布快照時，將自動寫入不可覆寫的公開預測紀錄；您也可先查看「歷史重建範例」。
                </p>
                <Link
                  href="/snapshot/replay-0050-5d-oos"
                  className="inline-flex items-center gap-1 text-teal-300 font-bold hover:underline"
                >
                  查看 0050 歷史重建範例 →
                </Link>
              </div>
            ) : ledgerItems.length === 0 ? (
              <div className="terminal-subcard p-6 text-center space-y-2 text-xs sm:text-sm">
                <div className="font-bold text-[var(--text-primary)]">目前的篩選條件沒有符合的紀錄</div>
                <button
                  type="button"
                  onClick={() => setLedgerStatus("ALL")}
                  className="touch-target px-3.5 py-1.5 rounded-lg bg-slate-800 border border-teal-400/45 text-teal-300 text-xs font-bold cursor-pointer"
                >
                  顯示全部狀態
                </button>
              </div>
            ) : null}

            {/* Mobile Expandable Cards */}
            <div className="md:hidden space-y-2.5">
              {ledgerItems.map((item) => {
                const expanded = Boolean(expandedIds[item.id]);
                return (
                  <div key={item.id} className="terminal-subcard p-3 space-y-2">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                      }
                      className="w-full touch-target flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2 num-mono">
                        <span className="font-extrabold text-sm text-teal-300">{item.symbol}</span>
                        <span className="px-2 py-0.5 rounded bg-[var(--bg-surface-1)] text-xs font-bold">
                          {item.horizon}
                        </span>
                        <span
                          className={`font-sans px-2 py-0.5 rounded text-xs font-bold ${
                            item.status_code === "RECONCILED"
                              ? "bg-teal-500/15 text-teal-300"
                              : item.status_code === "AWAITING_DATA"
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-[var(--bg-surface-3)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {item.status_label_zh ?? item.verification_status}
                        </span>
                      </div>
                      <ChevronDown
                        className={`w-4 h-4 text-[var(--text-muted)] transition-transform ${
                          expanded ? "rotate-180" : ""
                        }`}
                      />
                    </button>

                    {expanded && (
                      <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5 text-xs num-mono">
                        <div>發布：{item.as_of_iso.slice(0, 16).replace("T", " ")}</div>
                        <div>目標：{item.target_time_iso}</div>
                        <div>
                          基準 {formatPrice(item.base_price, 2)} → 中心 {formatPrice(item.center_price, 2)} (
                          {formatSignedPct(item.expected_return_pct, 2)})
                        </div>
                        <div>
                          區間：[{formatPrice(item.interval_low, 2)} ~ {formatPrice(item.interval_high, 2)}]
                        </div>
                        {item.verification && (
                          <div className="text-amber-300 font-bold">
                            實際對帳：{formatPrice(item.verification.actual_price, 2)} (
                            {formatSignedPct(item.verification.actual_return_pct, 2)}) ·{" "}
                            {item.verification.is_within_interval ? "區間內 ✓" : "超出區間 ✕"}
                          </div>
                        )}
                        {item.public_id && (
                          <Link
                            href={`/snapshot/${encodeURIComponent(item.public_id)}`}
                            className="font-sans inline-flex items-center gap-1 text-teal-300 font-bold pt-1"
                          >
                            開啟專屬快照與回放網址 <ExternalLink className="w-3.5 h-3.5" />
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Ledger Table */}
            {ledgerItems.length > 0 && (
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                      <th className="py-2 px-2">快照憑證</th>
                      <th className="py-2 px-2">標的 / 期限</th>
                      <th className="py-2 px-2">狀態</th>
                      <th className="py-2 px-2">發布時間</th>
                      <th className="py-2 px-2">目標時點</th>
                      <th className="py-2 px-2 text-right">基準價</th>
                      <th className="py-2 px-2 text-right">中心估計</th>
                      <th className="py-2 px-2 text-right">P10–P90 區間</th>
                      <th className="py-2 px-2 text-right">實際對帳結果</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] num-mono">
                    {ledgerItems.map((item) => (
                      <tr key={item.id} className="hover:bg-[var(--bg-surface-2)]/60">
                        <td className="py-2.5 px-2">
                          {item.public_id ? (
                            <Link
                              href={`/snapshot/${encodeURIComponent(item.public_id)}`}
                              className="text-teal-300 hover:underline inline-flex items-center gap-1"
                            >
                              {item.public_id.slice(0, 22)}… <ExternalLink className="w-3 h-3" />
                            </Link>
                          ) : (
                            `#${item.id}`
                          )}
                        </td>
                        <td className="py-2.5 px-2 font-bold">
                          {item.symbol} · {item.horizon}
                        </td>
                        <td className="py-2.5 px-2 font-sans">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold ${
                              item.status_code === "RECONCILED"
                                ? "bg-teal-500/15 text-teal-300"
                                : item.status_code === "AWAITING_DATA"
                                  ? "bg-amber-500/15 text-amber-300"
                                  : "bg-[var(--bg-surface-3)] text-[var(--text-secondary)]"
                            }`}
                          >
                            {item.status_label_zh ?? item.verification_status}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-[var(--text-secondary)]">
                          {item.as_of_iso.slice(5, 16).replace("T", " ")}
                        </td>
                        <td className="py-2.5 px-2">{item.target_time_iso.slice(0, 16)}</td>
                        <td className="py-2.5 px-2 text-right">{formatPrice(item.base_price, 2)}</td>
                        <td className="py-2.5 px-2 text-right font-bold">
                          {formatPrice(item.center_price, 2)} ({formatSignedPct(item.expected_return_pct, 2)})
                        </td>
                        <td className="py-2.5 px-2 text-right text-slate-300">
                          [{formatPrice(item.interval_low, 2)} ~ {formatPrice(item.interval_high, 2)}]
                        </td>
                        <td className="py-2.5 px-2 text-right">
                          {item.verification ? (
                            <span className="text-amber-300 font-bold">
                              {formatPrice(item.verification.actual_price, 2)} (
                              {formatSignedPct(item.verification.actual_return_pct, 2)})
                            </span>
                          ) : (
                            <span className="text-[var(--text-muted)] font-sans">等待到期</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
