"use client";

import React, { useEffect, useState } from "react";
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
  type HorizonForecastItem,
  type InstrumentItem,
  type LedgerIntegrityResponse,
  type LedgerResponse,
  type LiveAuditReviewResponse,
  type LivePublicScorecard,
} from "@/lib/api";
import { TermHint } from "@/components/ui/TermHint";
import { EdgeLeaderboard } from "@/components/verification/EdgeLeaderboard";

const HORIZONS = ["1D", "3D", "5D", "10D", "20D"] as const;
const WINDOWS = ["7D", "30D", "90D", "180D", "ALL"] as const;
const LEDGER_STATUS_FILTERS = [
  ["ALL", "全部狀態"],
  ["PENDING_MATURITY", "待到期"],
  ["AWAITING_DATA", "待資料"],
  ["RECONCILED", "已對帳"],
  ["UNRECONCILABLE", "不可對帳"],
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

interface VerificationSummaryResponse {
  symbol: string;
  horizon: string;
  window: string;
  model_version: string;
  computed_at_iso?: string | null;
  oos_metrics: OosMetrics;
  oos_series: OosRecord[];
  live_scorecard?: LivePublicScorecard | null;
  live_ledger: {
    pending_count: number;
    verified_count: number;
    noon_benchmark_count: number;
    status_counts?: Record<string, number>;
  };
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

  // Public Ledger State (VNext P2)
  const [ledgerStatus, setLedgerStatus] = useState<string>("ALL");
  const [ledgerData, setLedgerData] = useState<LedgerResponse | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState<boolean>(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [liveAudit, setLiveAudit] = useState<LiveAuditReviewResponse | null>(null);
  const [ledgerIntegrity, setLedgerIntegrity] = useState<LedgerIntegrityResponse | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({});
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // Sync initial filters from URL query (?symbol=0050&horizon=5D&tab=live)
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

  // Keep URL query parameters synchronized for deep-linking (P0 3.4)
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
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setHoverIdx(null);
    setSummaryError(null);
    const cacheKey = `verif:${symbol}:${horizon}:${windowRange}`;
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
  const recs = summary?.oos_series ?? [];
  const { openAiWithPrompt } = useTerminalPreferences();
  const [copiedDigest, setCopiedDigest] = useState(false);
  const minEffSample = m?.relative_advantage?.min_effective_sample ?? 25;
  const activeRec =
    hoverIdx !== null && recs[hoverIdx] ? recs[hoverIdx] : recs[recs.length - 1] ?? null;

  const W = 1200;
  const H = 225;
  const padY = 20;
  const padL = 54;
  const padR = 16;
  const allVals = recs.flatMap((r) => [r.low_ret_pct, r.high_ret_pct, r.actual_ret_pct]);
  const minV = allVals.length ? Math.min(...allVals, -2) : -5;
  const maxV = allVals.length ? Math.max(...allVals, 2) : 5;
  const spanV = Math.max(1, maxV - minV);

  const toX = (i: number) =>
    recs.length <= 1 ? (padL + W - padR) / 2 : padL + (i / (recs.length - 1)) * (W - padL - padR);
  const toY = (v: number) => padY + ((maxV - v) / spanV) * (H - padY * 2);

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
    recs.length > 0
      ? `${recs[0].as_of_date} ~ ${recs[recs.length - 1].target_date}`
      : "—";
  const ledgerItems = ledgerData?.items ?? [];
  const ledgerPeriodText =
    ledgerItems.length > 0
      ? `${ledgerItems[ledgerItems.length - 1].as_of_iso.slice(0, 10)} ~ ${ledgerItems[0].as_of_iso.slice(0, 10)}`
      : "—";

  return (
    <div className="space-y-4">
      {/* Platform-Wide Public Live Reconciled Scorecard Hero (Strictly Isolated from Historical OOS) */}
      <section className="neon-gradient-card p-4 sm:p-5 space-y-3.5 anim-card-enter">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-xs font-extrabold">
                正式上線不可竄改帳本
              </span>
              <h1 className="text-base sm:text-lg font-extrabold flex items-center gap-1.5">
                <span>全站公開預測對帳總成績</span>
                <TermHint term="oos_vs_live" align="left" />
              </h1>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              僅統計網站上線後發布鎖定並已到期結算之真實預測，與下方「歷史樣本外回測」嚴格分帳、絕不混計。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const sc = summary?.live_scorecard;
                const lines = [
                  `【TW Market Intelligence 每週 AI 預測公開對帳週報】${new Date().toLocaleDateString("zh-TW")}`,
                  `上線實盤總命中率：${sc?.direction_hit_rate_pct != null ? `${sc.direction_hit_rate_pct.toFixed(1)}%` : "統計中"}（含盤整；純單邊 ${sc?.active_direction_hit_rate_pct != null ? `${sc.active_direction_hit_rate_pct.toFixed(1)}%` : "—"}）`,
                  `P10–P90 區間涵蓋率：${sc?.interval_coverage_pct != null ? `${sc.interval_coverage_pct.toFixed(1)}%` : "—"}｜平均 Brier：${sc?.mean_brier_score != null ? sc.mean_brier_score.toFixed(3) : "—"}`,
                  `已對帳 ${sc?.reconciled_count ?? 0} 筆 / 待到期 ${sc?.pending_maturity_count ?? 0} 筆（SHA-256 不可竄改帳本可查）`,
                  ...(liveAudit?.top_miss_cases?.slice(0, 3).map((mc) =>
                    `・失準覆盤 ${mc.symbol} (${mc.horizon})：原估 ${mc.predicted_return_pct > 0 ? "+" : ""}${mc.predicted_return_pct.toFixed(2)}% vs 實際 ${mc.actual_return_pct > 0 ? "+" : ""}${mc.actual_return_pct.toFixed(2)}%（${mc.diagnosis_zh}）`
                  ) ?? []),
                  `公開查證網址：https://tw-market-intelligence-sand.vercel.app/verification`,
                ];
                if (typeof navigator !== "undefined" && navigator.clipboard) {
                  navigator.clipboard.writeText(lines.join("\n"));
                  setCopiedDigest(true);
                  setTimeout(() => setCopiedDigest(false), 2400);
                }
              }}
              className="touch-target px-3 py-1.5 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 border border-teal-400/40 text-teal-200 text-xs font-extrabold cursor-pointer transition"
            >
              {copiedDigest ? "✓ 已複製公開對帳週報" : "複製本週公開對帳週報"}
            </button>
            <Link
              href="/models"
              className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-teal-400/35 text-teal-200 text-xs font-extrabold hover:bg-[var(--bg-surface-3)] transition"
            >
              🏆 AI 模型競技場 →
            </Link>
            <Link
              href="/status"
              className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white text-xs font-bold transition"
            >
              資料源狀態
            </Link>
            <button
              type="button"
              onClick={() => setTrackTab(trackTab === "live" ? "oos" : "live")}
              className="touch-target px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-teal-400 to-cyan-400 text-slate-950 text-xs font-extrabold cursor-pointer shrink-0"
            >
              {trackTab === "live" ? "切換看歷史回測對照" : "檢視逐筆公開對帳明細 →"}
            </button>
          </div>
        </div>

        {/* Cryptographic SHA-256 Ledger Integrity Proof Strip */}
        {ledgerIntegrity && (
          <div className="terminal-subcard px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] border border-emerald-400/30">
            <div className="flex flex-wrap items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="font-extrabold text-emerald-300">
                SHA-256 不可竄改雜湊鏈驗證通過
              </span>
              <span
                className="text-[var(--text-secondary)] inline-flex items-center gap-1"
                title="所有正式快照皆以 Append-Only 寫入；此處為最近 1,200 筆雜湊鏈抽樣即時核對視窗，其餘歷史快照仍完整保存於公開帳本。"
              >
                （已抽樣驗證最近 {ledgerIntegrity.hashed_chain_length.toLocaleString()} /{" "}
                {ledgerIntegrity.snapshot_count.toLocaleString()} 筆正式快照
                <HelpCircle className="w-3.5 h-3.5 text-[var(--text-muted)] cursor-help" />）
              </span>
            </div>
            <div className="num-mono text-[var(--text-muted)] truncate max-w-full sm:max-w-md">
              Root: <span className="text-teal-300">{ledgerIntegrity.chain_root_sha256.slice(0, 24)}…</span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs num-mono">
          <div className="terminal-subcard p-3 border border-emerald-500/30">
            <div className="font-sans text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
              <span>上線方向總命中率</span>
              <span
                title="總命中率包含「盤整（FLAT）區間命中」與「漲跌單邊方向命中」；右側括號為扣除盤整後之純單邊方向命中率。"
                className="cursor-help"
              >
                <HelpCircle className="w-3 h-3" />
              </span>
            </div>
            <div className="text-lg sm:text-xl font-black text-emerald-300 mt-0.5">
              {summary?.live_scorecard?.direction_hit_rate_pct != null
                ? `${summary.live_scorecard.direction_hit_rate_pct.toFixed(1)}%`
                : "待到期結算"}
            </div>
            <div className="font-sans text-[11px] text-[var(--text-secondary)] mt-0.5">
              含盤整命中 {summary?.live_scorecard?.direction_hit_count ?? 0} /{" "}
              {summary?.live_scorecard?.reconciled_count ?? 0} 筆
              {summary?.live_scorecard?.active_direction_hit_rate_pct != null
                ? `｜純單邊 ${summary.live_scorecard.active_direction_hit_rate_pct.toFixed(1)}%`
                : ""}
            </div>
          </div>

          <div className="terminal-subcard p-3">
            <div className="font-sans text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
              P10–P90 實際涵蓋率
              <TermHint term="coverage" align="left" />
            </div>
            <div className="text-lg sm:text-xl font-black text-[var(--accent-cyan)] mt-0.5">
              {summary?.live_scorecard?.interval_coverage_pct != null
                ? `${summary.live_scorecard.interval_coverage_pct.toFixed(1)}%`
                : "待到期結算"}
            </div>
            <div className="font-sans text-[11px] text-[var(--text-secondary)] mt-0.5">
              落入區間 {summary?.live_scorecard?.interval_hit_count ?? 0} 筆（目標約 80%）
            </div>
          </div>

          <div className="terminal-subcard p-3">
            <div className="font-sans text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
              機率 Brier / 平均誤差
              <TermHint term="brier" align="center" />
            </div>
            <div className="text-lg sm:text-xl font-black text-[var(--text-primary)] mt-0.5">
              {summary?.live_scorecard?.mean_brier_score != null
                ? summary.live_scorecard.mean_brier_score.toFixed(3)
                : "—"}
              <span className="text-xs text-[var(--text-muted)] font-normal">
                {" "}
                /{" "}
                {summary?.live_scorecard?.mean_abs_error_pct != null
                  ? `±${summary.live_scorecard.mean_abs_error_pct.toFixed(2)}%`
                  : "—"}
              </span>
            </div>
            <div className="font-sans text-[11px] text-[var(--text-secondary)] mt-0.5">
              Brier 越低代表機率越誠實精準
            </div>
          </div>

          <div className="terminal-subcard p-3">
            <div className="font-sans text-[11px] text-[var(--text-muted)]">已對帳 / 待到期追蹤中</div>
            <div className="text-lg sm:text-xl font-black text-[var(--text-primary)] mt-0.5">
              {summary?.live_scorecard?.reconciled_count ?? summary?.live_ledger.verified_count ?? 0}
              <span className="text-sm text-[var(--text-muted)] font-semibold">
                {" "}
                / {summary?.live_scorecard?.pending_maturity_count ?? summary?.live_ledger.pending_count ?? 0} 筆
              </span>
            </div>
            <div className="font-sans text-[11px] text-[var(--text-secondary)] mt-0.5 inline-flex items-center gap-1">
              <span>總鎖定快照 {summary?.live_scorecard?.total_live_snapshots ?? "—"} 筆</span>
              <span
                title="總鎖定快照包含所有寫入帳本的紀錄；其中「已對帳 + 待到期」差額為休市邊界剔除或尚未補充收盤價之待資料（AWAITING_DATA）快照。"
                className="cursor-help"
              >
                <HelpCircle className="w-3 h-3 text-[var(--text-muted)]" />
              </span>
            </div>
          </div>
        </div>

        {(summary?.live_scorecard?.by_horizon?.length ?? 0) > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-1 text-[10.5px] sm:text-[11px] num-mono">
            {summary?.live_scorecard?.by_horizon.map((bh) => (
              <div
                key={bh.horizon}
                className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] flex items-center justify-between gap-1 whitespace-nowrap"
              >
                <span className="font-extrabold text-[var(--accent-cyan)]">{bh.horizon}</span>
                <span className="text-[var(--text-secondary)]">
                  {bh.direction_hit_rate_pct != null
                    ? `${bh.direction_hit_rate_pct.toFixed(0)}% · ${bh.reconciled_count}筆`
                    : `待到期 ${bh.pending_count}筆`}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Top Track Switcher: Strictly Separate Historical Backtest vs Formal Live Ledger */}
      <EdgeLeaderboard onSelectSymbol={(sym) => { setSymbol(sym); setTrackTab("oos"); }} />

      <section className="terminal-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 max-w-full">
          <div className="flex items-center gap-1 rounded-xl bg-[var(--bg-surface-2)] p-1 border border-[var(--border-subtle)] text-xs max-w-full">
            <button
              type="button"
              onClick={() => setTrackTab("oos")}
              className={`touch-target px-2.5 sm:px-3 py-1.5 rounded-lg font-bold cursor-pointer whitespace-nowrap ${
                trackTab === "oos"
                  ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              歷史樣本外回測
            </button>
            <button
              type="button"
              onClick={() => setTrackTab("live")}
              className={`touch-target px-2.5 sm:px-3 py-1.5 rounded-lg font-bold cursor-pointer whitespace-nowrap ${
                trackTab === "live"
                  ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              上線公開帳本 ({summary?.live_ledger.verified_count ?? 0})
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
          <div className="flex flex-wrap items-center gap-2 num-mono text-xs">
            <div className="flex gap-1">
              {HORIZONS.map((h) => (
                <button
                  key={h}
                  type="button"
                  onClick={() => setHorizon(h)}
                  className={`touch-target px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                    horizon === h
                      ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)] font-bold"
                      : "bg-[var(--bg-surface-2)] text-[var(--text-muted)] border-[var(--border-subtle)]"
                  }`}
                >
                  {h}
                </button>
              ))}
            </div>
            <div className="flex gap-1">
              {WINDOWS.map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setWindowRange(w)}
                  className={`touch-target px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                    windowRange === w
                      ? "bg-purple-500/20 text-purple-300 border-purple-400/50 font-bold"
                      : "bg-[var(--bg-surface-2)] text-[var(--text-muted)] border-[var(--border-subtle)]"
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {trackTab === "oos" ? (
        <>
          {/* VNext P3 Dual Governance Cards: Reproducibility SEPARATED from Relative Advantage! */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs sm:text-sm">
            <div className="terminal-card p-4 flex items-start gap-2.5 border border-[var(--border-subtle)]">
              <CheckCircle2 className="w-5 h-5 text-[var(--accent-cyan)] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold">1. 歷史樣本外回測口徑（不偷看未來答案）</div>
                <div className="text-xs text-[var(--text-secondary)]">
                  {m?.reproducibility?.train_test_rule_zh ?? "嚴格時間排序樣本外測試，排除重疊標籤"} · 模型版本{" "}
                  <span className="num-mono">{summary?.model_version ?? "—"}</span>
                </div>
                <div className="text-xs num-mono text-[var(--text-muted)]">
                  資料期間：{oosPeriodText} · 樣本數：{m?.sample_count ?? "—"} 筆（有效獨立 {m?.effective_sample_count ?? "—"} 筆）
                </div>
              </div>
            </div>

            {summaryLoading && !m ? (
              <div className="terminal-card p-4 flex items-start gap-2.5 border border-[var(--border-subtle)]">
                <Loader2 className="w-5 h-5 text-[var(--accent-cyan)] animate-spin shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">2. 模型與基準比較：載入中…</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    正在讀取樣本外指標與簡單均線基準，待基準與有效樣本數確認後才進行比較。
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
              <div className="terminal-card p-4 flex items-start gap-2.5 border border-[var(--border-subtle)]">
                <Info className="w-5 h-5 text-[var(--text-muted)] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">2. 模型與基準比較：此視窗暫無樣本</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    目前 {symbol} {horizon}（{windowRange}）尚無樣本外回測紀錄，請切換其他期限或更長視窗。
                  </div>
                </div>
              </div>
            ) : !hasSufficientOosSamples ? (
              <div className="terminal-card p-4 flex items-start gap-2.5 border border-[var(--border-subtle)] bg-[var(--bg-surface-2)]/70">
                <Info className="w-5 h-5 text-[var(--accent-cyan)] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold">2. 模型與基準比較：有效樣本不足，暫不判定勝負</div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    目前有效獨立樣本僅 {m?.effective_sample_count ?? "—"} 筆（需達 {minEffSample} 筆以上），避免小樣本誤判模型是否勝過基準。
                  </div>
                </div>
              </div>
            ) : (
              <div
                className={`terminal-card p-4 flex items-start gap-2.5 border ${
                  hasDirEdge
                    ? "border-emerald-400/40 bg-emerald-500/5"
                    : "border-amber-400/50 bg-amber-500/10"
                }`}
              >
                <AlertTriangle
                  className={`w-5 h-5 shrink-0 mt-0.5 ${
                    hasDirEdge ? "text-emerald-400" : "text-amber-400"
                  }`}
                />
                <div className="space-y-1">
                  <div className="font-bold">
                    2. 模型相對優勢檢驗：{hasDirEdge ? "此視窗方向勝率高於均線基準" : "注意：模型在此視窗尚未勝過簡單均線基準"}
                  </div>
                  <div className="text-xs text-[var(--text-primary)]">
                    {m?.relative_advantage?.summary_zh ?? "已完成基準對照。"}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* P1-1: Plain-Language Takeaway Guide */}
          <div className="terminal-card px-4 py-3 border border-teal-400/30 bg-teal-500/5 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-extrabold text-teal-300 mr-1.5">白話操作結論：</span>
              <span className="text-[var(--text-primary)]">
                {!hasAnyOosSamples
                  ? `目前 ${symbol} ${horizon} 尚無歷史樣本，建議切換其他期限（如 1D / 5D）。`
                  : !hasSufficientOosSamples
                    ? `${symbol} ${horizon} 目前有效獨立樣本僅 ${m?.effective_sample_count ?? "—"} 筆（未達 ${minEffSample} 筆），方向訊號僅供輔助參考，應以 P10–P90 波動區間與支撐防守價為主。`
                    : hasDirEdge
                      ? `${symbol} ${horizon} 在歷史樣本外勝率優於均線基準（${m?.dir_hit_rate_pct}% vs ${m?.baseline_ma_hit_rate_pct}%），具備參考價值，但仍需留意單次波動風險。`
                      : `${symbol} ${horizon} 目前歷史回測未勝過簡單均線基準（${m?.dir_hit_rate_pct}% vs ${m?.baseline_ma_hit_rate_pct}%），建議改參考 1D 短天期或切換其他標的。`}
              </span>
            </div>
            <Link href="/models" className="text-teal-300 font-bold hover:underline shrink-0">
              前往模型競技場比較 →
            </Link>
          </div>

          {/* 6 Calibrated Metrics Tiles (No fake 0 / 0% when missing!) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3 text-xs">
            <div className="terminal-card p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">方向命中率 vs 均線基準</div>
              <div
                className={`num-mono text-base font-extrabold mt-1 ${
                  !hasSufficientOosSamples
                    ? "text-[var(--text-primary)]"
                    : hasDirEdge
                      ? "text-emerald-400"
                      : "text-amber-300"
                }`}
              >
                {m?.dir_hit_rate_pct != null ? `${m.dir_hit_rate_pct}%` : "—"}{" "}
                <span className="text-xs font-normal text-[var(--text-secondary)]">
                  / {m?.baseline_ma_hit_rate_pct != null ? `${m.baseline_ma_hit_rate_pct}%` : "—"}
                </span>
              </div>
            </div>

            <div className="terminal-card p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">樣本數 / 有效獨立樣本</div>
              <div className="num-mono text-base font-extrabold mt-1">
                {m?.sample_count != null ? m.sample_count : "—"}{" "}
                <span className="text-xs text-[var(--accent-cyan)]">
                  (有效 {m?.effective_sample_count != null ? `${m.effective_sample_count} 筆` : "—"})
                </span>
              </div>
            </div>

            <div className="terminal-card p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">暫不給單邊方向 (盤整比)</div>
              <div className="num-mono text-base font-extrabold mt-1 text-[var(--text-primary)]">
                {m?.abstention_flat_pct != null ? `${m.abstention_flat_pct}%` : "—"}{" "}
                <span className="text-xs font-normal text-[var(--text-muted)]">
                  ({m?.abstention_flat_count != null ? `${m.abstention_flat_count} 次` : "—"})
                </span>
              </div>
            </div>

            <div className="terminal-card p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">中心誤差 MAE vs 猜平盤</div>
              <div className="num-mono text-base font-extrabold mt-1">
                {m?.mae_pct != null ? `${m.mae_pct}%` : "—"}{" "}
                <span className="text-xs font-normal text-[var(--text-muted)]">
                  / {m?.baseline_rw_mae_pct != null ? `${m.baseline_rw_mae_pct}%` : "—"}
                </span>
              </div>
            </div>

            <div className="terminal-card p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                {m?.crps_pct != null ? "機率校準誤差 (越低越準)" : "機率準確度誤差 (越低越準)"}
              </div>
              <div className="num-mono text-base font-extrabold mt-1 text-[var(--accent-cyan)]">
                {m?.brier_score != null ? m.brier_score : "—"}{" "}
                <span className="text-xs font-normal text-[var(--text-muted)]">
                  / 基準 {m?.baseline_brier_score != null ? m.baseline_brier_score : "—"}
                </span>
              </div>
              {m?.crps_pct != null && (
                <div className="num-mono text-[10.5px] text-[var(--text-secondary)] mt-0.5">
                  分布誤差 CRPS：{m.crps_pct}%
                </div>
              )}
            </div>

            <div className="terminal-card p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">區間覆蓋率 / 平均寬度</div>
              <div className="num-mono text-base font-extrabold mt-1 text-purple-300">
                {m?.interval_coverage_pct != null ? `${m.interval_coverage_pct}%` : "—"}{" "}
                <span className="text-xs font-normal text-[var(--text-secondary)]">
                  (寬 {m?.mean_interval_width_pct ?? "—"}%)
                </span>
              </div>
            </div>
          </div>

          {/* Step 2 Institutional Telemetry: Rolling Brier Calibration Health + Taiwan Transaction Cost Audit */}
          {(m?.rolling_brier_health || m?.cost_friction_audit) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
              {m?.rolling_brier_health && (
                <div className="terminal-card p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="text-[11px] text-[var(--text-muted)] font-semibold">
                      滾動機率校準健康度（Rolling Brier · 越低越準）
                    </div>
                    <div className="font-bold text-[var(--text-primary)]">
                      {m.rolling_brier_health.status_zh}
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
                          stroke={m.rolling_brier_health.trend_code === "DEGRADING" ? "#fbbf24" : "#22d3ee"}
                          strokeWidth="2"
                        />
                      </svg>
                    );
                  })()}
                </div>
              )}

              {m?.cost_friction_audit && (
                <div className="terminal-card p-3.5 space-y-1">
                  <div className="text-[11px] text-[var(--text-muted)] font-semibold">
                    扣除台股交易摩擦（手續費＋交易稅）淨報酬檢驗
                  </div>
                  <div className="font-bold text-[var(--text-primary)]">
                    {m.cost_friction_audit.note_zh}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* OOS Predicted Band vs Actual Return Curve */}
          <section className="terminal-card p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold">
                {symbol} · {horizon} 過去真實結果 vs 當時預估區間（紫帶 P10–P90 · 青線中心 · 黃線實際報酬）
              </span>
              {activeRec && (
                <span className="num-mono text-[var(--text-secondary)]">
                  {activeRec.as_of_date} → {activeRec.target_date} · 預估 {activeRec.pred_ret_pct > 0 ? "+" : ""}
                  {activeRec.pred_ret_pct}% · 實際 {activeRec.actual_ret_pct > 0 ? "+" : ""}
                  {activeRec.actual_ret_pct}% ·{" "}
                  <strong className="text-amber-300">
                    誤差 {Math.abs(activeRec.actual_ret_pct - activeRec.pred_ret_pct).toFixed(2)}%
                  </strong>
                </span>
              )}
            </div>

            {recs.length > 1 ? (
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="w-full h-[220px] block"
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  setHoverIdx(Math.round(ratio * (recs.length - 1)));
                }}
                onMouseLeave={() => setHoverIdx(null)}
              >
                {/* Y-axis labels & horizontal reference lines */}
                {[maxV, 0, minV].map((val, idx) => {
                  const yPos = toY(val);
                  return (
                    <g key={idx}>
                      <line
                        x1={padL}
                        y1={yPos}
                        x2={W - padR}
                        y2={yPos}
                        stroke={val === 0 ? "rgba(148,163,184,0.55)" : "rgba(148,163,184,0.18)"}
                        strokeDasharray={val === 0 ? "5 4" : "2 4"}
                      />
                      <text
                        x={padL - 8}
                        y={yPos + 4}
                        textAnchor="end"
                        fill="#94a3b8"
                        fontSize="11"
                        fontFamily="monospace"
                      >
                        {val > 0 ? `+${val.toFixed(1)}%` : `${val.toFixed(1)}%`}
                      </text>
                    </g>
                  );
                })}
                <polygon points={bandPolygon} fill="rgba(168,85,247,0.20)" />
                <path d={predLine} fill="none" stroke="#22d3ee" strokeWidth="2" />
                <path d={actLine} fill="none" stroke="#fbbf24" strokeWidth="1.9" />
              </svg>
            ) : (
              <div className="h-40 flex items-center justify-center text-xs text-[var(--text-muted)]">
                載入樣本外驗證序列中…
              </div>
            )}
          </section>

          {/* Miss Cases Audit Table (VNext P3: explicitly expose largest errors & out-of-band misses!) */}
          <section className="terminal-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold">失準與超出區間案例檢視（Miss Cases）</h2>
                <p className="text-xs text-[var(--text-muted)]">
                  主動列出此視窗內誤差最大或超出 P10–P90 區間之樣本，供檢討模型盲點
                </p>
              </div>
              <Link
                href="/snapshot/replay-0050-5d-oos"
                className="text-xs font-bold text-[var(--accent-cyan)] inline-flex items-center gap-1 hover:underline"
              >
                <History className="w-3.5 h-3.5" /> 開啟 0050 五日重建回放
              </Link>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5 text-xs">
              {(m?.miss_cases ?? []).map((mc, idx) => (
                <div key={idx} className="terminal-subcard p-3 space-y-1 num-mono">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[var(--text-primary)]">
                      {mc.as_of_date} → {mc.target_date}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 font-sans text-[11px] font-semibold">
                      誤差 {mc.abs_err_pct}%
                    </span>
                  </div>
                  <div>
                    預估 {mc.pred_ret_pct > 0 ? "+" : ""}
                    {mc.pred_ret_pct}% ({mc.pred_dir}) vs 實際{" "}
                    <strong className={mc.actual_ret_pct >= 0 ? "mkt-up-text" : "mkt-down-text"}>
                      {mc.actual_ret_pct > 0 ? "+" : ""}
                      {mc.actual_ret_pct}% ({mc.actual_dir})
                    </strong>
                  </div>
                  <div className="font-sans text-[11px] text-[var(--text-secondary)]">{mc.reason_zh}</div>
                  <button
                    type="button"
                    onClick={() =>
                      openAiWithPrompt(
                        `請幫我復盤 ${symbol} 在 ${mc.as_of_date} → ${mc.target_date} 的 ${horizon} 失準案例：當時預估 ${mc.pred_ret_pct}%（${mc.pred_dir}），實際卻是 ${mc.actual_ret_pct}%（${mc.actual_dir}），可能受哪些國際新聞、法人籌碼或技術結構影響？`
                      )
                    }
                    className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-400/35 text-teal-200 font-sans text-[11px] font-bold cursor-pointer transition"
                  >
                    <Sparkles className="w-3 h-3" /> 問 AI 這次為何看錯
                  </button>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : (
        /* VNext P2 + Persona 5: Live Calibration Curve, Miss-Case Post-Mortems & Formal Public Ledger */
        <div className="space-y-4">
          {liveAudit && liveAudit.reconciled_count > 0 && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              <section className="xl:col-span-5 terminal-card p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold">上線後實戰機率校準曲線</h2>
                  <span className="text-[11px] text-emerald-300 font-bold num-mono">
                    樣本 {liveAudit.reconciled_count} 筆
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  僅統計上線後正式帳本：比對模型當初報出的「看漲機率分組」與「到期真實上漲頻率」。
                </p>
                <div className="space-y-2 text-xs num-mono">
                  {liveAudit.calibration_bins.map((b) => (
                    <div key={b.bin} className="terminal-subcard px-3 py-2 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[var(--text-primary)]">
                          預估看漲 {b.bin}（{b.count} 筆）
                        </span>
                        <span className="text-[var(--accent-cyan)]">
                          實際上漲 {b.observed_freq_pct != null ? `${b.observed_freq_pct}%` : "無樣本"}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[var(--bg-surface-3)] overflow-hidden flex gap-0.5">
                        <div
                          title={`預估平均 ${b.pred_prob_pct}%`}
                          style={{ width: `${Math.min(100, b.pred_prob_pct)}%` }}
                          className="h-full bg-cyan-400/55 rounded-full"
                        />
                      </div>
                      {b.observed_freq_pct != null && (
                        <div className="h-1.5 rounded-full bg-[var(--bg-surface-3)] overflow-hidden">
                          <div
                            title={`實際上漲率 ${b.observed_freq_pct}%`}
                            style={{ width: `${Math.min(100, b.observed_freq_pct)}%` }}
                            className="h-full bg-emerald-400 rounded-full"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              <section className="xl:col-span-7 terminal-card p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold">上線後失準案例公開檢討</h2>
                  <span className="text-[11px] text-amber-300 font-bold whitespace-nowrap shrink-0">
                    不隱瞞極端誤差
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
                        <span className="font-extrabold text-[var(--accent-cyan)]">
                          {mc.symbol} · {mc.horizon}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded font-sans text-[10px] font-bold ${
                            mc.is_within_interval
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-rose-500/15 text-rose-300"
                          }`}
                        >
                          {mc.is_within_interval ? `區間內 · 誤差 ${mc.abs_error_pct.toFixed(1)}%` : `超出區間 · 誤差 ${mc.abs_error_pct.toFixed(1)}%`}
                        </span>
                      </div>
                      <div className="num-mono text-[11px] text-[var(--text-primary)]">
                        預估 {mc.predicted_return_pct > 0 ? "+" : ""}
                        {mc.predicted_return_pct.toFixed(2)}% vs 實際{" "}
                        <strong className={mc.actual_return_pct >= 0 ? "mkt-up-text" : "mkt-down-text"}>
                          {mc.actual_return_pct > 0 ? "+" : ""}
                          {mc.actual_return_pct.toFixed(2)}%
                        </strong>
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        {mc.diagnosis_zh}
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            </div>
          )}

        <section className="terminal-card p-4 space-y-4">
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
                    className={`touch-target px-3 py-1.5 rounded-xl border cursor-pointer font-semibold ${
                      ledgerStatus === code
                        ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)]"
                        : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
                    }`}
                  >
                    {lbl} {cnt != null ? `(${cnt})` : ""}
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
                <Download className="w-3.5 h-3.5 text-[var(--accent-cyan)]" /> 匯出 CSV
              </button>
              <button
                type="button"
                onClick={() => handleExportLedger("json")}
                className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:border-[var(--border-strong)]"
              >
                <Download className="w-3.5 h-3.5 text-purple-400" /> 匯出 JSON
              </button>
            </div>
          </div>

          {/* Ledger Data Period & Distinct Empty/Error States (Verification P1-2) */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)] num-mono border-b border-[var(--border-subtle)] pb-2.5">
            <span>
              上線後公開預測帳本（獨立於歷史回測）· 期間：{ledgerPeriodText} · 總紀錄：
              {ledgerData?.total_snapshots ?? "—"} 筆（本篩選 {ledgerItems.length} 筆）
            </span>
            <span>
              待到期 {ledgerData?.status_counts?.PENDING_MATURITY ?? "—"} · 待資料{" "}
              {ledgerData?.status_counts?.AWAITING_DATA ?? "—"} · 已對帳{" "}
              {ledgerData?.status_counts?.RECONCILED ?? "—"}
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
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-cyan)]" />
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
                className="inline-flex items-center gap-1 text-[var(--accent-cyan)] font-bold hover:underline"
              >
                查看 0050 歷史重建範例 →
              </Link>
            </div>
          ) : ledgerItems.length === 0 ? (
            <div className="terminal-subcard p-6 text-center space-y-2 text-xs sm:text-sm">
              <div className="font-bold text-[var(--text-primary)]">
                {ledgerStatus === "RECONCILED" && (ledgerData?.status_counts?.RECONCILED ?? 0) === 0
                  ? "目前尚無已到期的對帳紀錄"
                  : "目前的篩選條件沒有符合的紀錄"}
              </div>
              <p className="text-[var(--text-secondary)]">
                {ledgerStatus === "RECONCILED" && (ledgerData?.status_counts?.RECONCILED ?? 0) === 0
                  ? `帳本內目前有 ${ledgerData?.status_counts?.PENDING_MATURITY ?? 0} 筆待到期快照，將於到期收盤後自動核對真實行情。`
                  : `標的 ${symbol} 在「${LEDGER_STATUS_FILTERS.find(([c]) => c === ledgerStatus)?.[1] ?? ledgerStatus}」狀態下暫無資料，請切換狀態篩選或查看全部狀態。`}
              </p>
              <button
                type="button"
                onClick={() => setLedgerStatus("ALL")}
                className="touch-target px-3.5 py-1.5 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] text-xs font-bold cursor-pointer"
              >
                顯示全部狀態
              </button>
            </div>
          ) : null}

          {/* Mobile Expandable Cards (< md): Expose Symbol, Horizon & Status First! */}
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
                      <span className="font-extrabold text-sm text-[var(--accent-cyan)]">
                        {item.symbol}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[var(--bg-surface-1)] text-xs font-bold">
                        {item.horizon}
                      </span>
                      <span
                        className={`font-sans px-2 py-0.5 rounded text-xs font-bold ${
                          item.status_code === "RECONCILED"
                            ? "bg-emerald-500/15 text-emerald-300"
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
                        基準 {item.base_price.toFixed(2)} → 中心 {item.center_price.toFixed(2)} (
                        {item.expected_return_pct > 0 ? "+" : ""}
                        {item.expected_return_pct.toFixed(2)}%)
                      </div>
                      <div>
                        區間：[{item.interval_low.toFixed(2)} ~ {item.interval_high.toFixed(2)}]
                      </div>
                      {item.verification && (
                        <div className="text-amber-300 font-bold">
                          實際對帳：{item.verification.actual_price.toFixed(2)} (
                          {item.verification.actual_return_pct > 0 ? "+" : ""}
                          {item.verification.actual_return_pct.toFixed(2)}%) ·{" "}
                          {item.verification.is_within_interval ? "區間內 ✓" : "超出區間 ✕"}
                        </div>
                      )}
                      {item.public_id && (
                        <Link
                          href={`/snapshot/${encodeURIComponent(item.public_id)}`}
                          className="font-sans inline-flex items-center gap-1 text-[var(--accent-cyan)] font-bold pt-1"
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

          {/* Desktop Ledger Table (>= md) */}
          {ledgerItems.length > 0 && (
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2 px-2">快照網址</th>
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
                {(ledgerData?.items ?? []).map((item) => (
                  <tr key={item.id} className="hover:bg-[var(--bg-surface-2)]/60">
                    <td className="py-2.5 px-2">
                      {item.public_id ? (
                        <Link
                          href={`/snapshot/${encodeURIComponent(item.public_id)}`}
                          className="text-[var(--accent-cyan)] hover:underline inline-flex items-center gap-1"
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
                            ? "bg-emerald-500/15 text-emerald-300"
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
                    <td className="py-2.5 px-2 text-right">{item.base_price.toFixed(2)}</td>
                    <td className="py-2.5 px-2 text-right font-bold">
                      {item.center_price.toFixed(2)} ({item.expected_return_pct > 0 ? "+" : ""}
                      {item.expected_return_pct.toFixed(2)}%)
                    </td>
                    <td className="py-2.5 px-2 text-right text-purple-300">
                      [{item.interval_low.toFixed(2)} ~ {item.interval_high.toFixed(2)}]
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      {item.verification ? (
                        <span className="text-amber-300 font-bold">
                          {item.verification.actual_price.toFixed(2)} (
                          {item.verification.actual_return_pct > 0 ? "+" : ""}
                          {item.verification.actual_return_pct.toFixed(2)}%)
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
