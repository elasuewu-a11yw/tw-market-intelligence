"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  History,
  ShieldAlert,
} from "lucide-react";
import { fetchApi, type PublicSnapshotResponse } from "@/lib/api";
import {
  ResearchBoundarySeal,
  ShareForecastButton,
} from "@/components/ui/ShareForecastButton";

export default function PublicSnapshotReplayPage() {
  const params = useParams<{ id: string }>();
  const rawId = decodeURIComponent(params.id ?? "replay-0050-5d-oos");

  const [data, setData] = useState<PublicSnapshotResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stepIdx, setStepIdx] = useState<number>(0);
  const [copied, setCopied] = useState(false);
  const [showEvidence, setShowEvidence] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchApi<PublicSnapshotResponse>(
      `/predictions/snapshot/${encodeURIComponent(rawId)}`,
      { signal: controller.signal }
    )
      .then((res) => {
        setData(res);
        setStepIdx(Math.max(0, res.version_chain.length - 1));
        setLoading(false);
      })
      .catch((err) => {
        if (err.name === "AbortError") return;
        setError("找不到此筆預測快照，請確認網址識別碼是否正確。");
        setLoading(false);
      });
    return () => controller.abort();
  }, [rawId]);

  // Keyboard Left / Right Arrow navigation for P6 Draggable Timeline Replay
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowLeft") {
        setStepIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "ArrowRight") {
        setStepIdx((i) => Math.min(Math.max(0, (data?.version_chain.length ?? 1) - 1), i + 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [data?.version_chain.length]);

  const handleCopyShareUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleDownloadShareCard = () => {
    if (!data?.snapshot) return;
    const s = data.snapshot;
    const v = data.verification;
    const badge = data.record_origin === "HISTORICAL_OOS_RECONSTRUCTED" ? "歷史樣本外重建回放" : "正式公開不可變快照";
    const outcomeLine = v
      ? `到期實際：${v.actual_price.toFixed(2)} (${v.actual_return_pct > 0 ? "+" : ""}${v.actual_return_pct.toFixed(2)}%) · ${v.is_within_interval ? "落在區間內 ✓" : "超出區間 ✕"}`
      : `待到期核對：${s.target_time_iso}`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="480" viewBox="0 0 960 480">
  <rect width="960" height="480" rx="24" fill="#070c17"/>
  <rect x="24" y="24" width="912" height="432" rx="18" fill="#0d1526" stroke="#22d3ee" stroke-opacity="0.45" stroke-width="2"/>
  <text x="56" y="76" fill="#22d3ee" font-family="sans-serif" font-size="22" font-weight="700">TW Market Intelligence · ${badge}</text>
  <text x="56" y="138" fill="#f1f5f9" font-family="monospace" font-size="48" font-weight="800">${s.symbol} · ${s.horizon} 觀點快照</text>
  <text x="56" y="182" fill="#94a3b8" font-family="monospace" font-size="20">快照編號：${s.public_id ?? rawId} ｜ 有效時間：${String(s.as_of_iso).slice(0, 16).replace("T", " ")} (Asia/Taipei)</text>
  <rect x="56" y="214" width="265" height="115" rx="12" fill="#131f36"/>
  <text x="76" y="248" fill="#94a3b8" font-family="sans-serif" font-size="16">模型基準價</text>
  <text x="76" y="302" fill="#f1f5f9" font-family="monospace" font-size="38" font-weight="800">${s.base_price.toFixed(2)}</text>
  <rect x="345" y="214" width="265" height="115" rx="12" fill="#131f36" stroke="#22d3ee" stroke-opacity="0.5"/>
  <text x="365" y="248" fill="#22d3ee" font-family="sans-serif" font-size="16">中心估計與報酬</text>
  <text x="365" y="302" fill="#f1f5f9" font-family="monospace" font-size="34" font-weight="800">${s.center_price.toFixed(2)} (${s.expected_return_pct > 0 ? "+" : ""}${s.expected_return_pct.toFixed(2)}%)</text>
  <rect x="634" y="214" width="270" height="115" rx="12" fill="#131f36"/>
  <text x="654" y="248" fill="#c084fc" font-family="sans-serif" font-size="16">P10–P90 預估區間</text>
  <text x="654" y="302" fill="#e9d5ff" font-family="monospace" font-size="30" font-weight="800">${s.interval_low.toFixed(2)} ~ ${s.interval_high.toFixed(2)}</text>
  <text x="56" y="388" fill="#fbbf24" font-family="sans-serif" font-size="22" font-weight="700">${outcomeLine}</text>
  <text x="56" y="428" fill="#64748b" font-family="sans-serif" font-size="15">研究聲明：僅供量化研究參考，原始快照不可覆寫，所有數值皆可回原網址查證。</text>
</svg>`;
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${s.public_id ?? rawId}-share-card.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const chain = useMemo(() => data?.version_chain ?? [], [data?.version_chain]);
  const activeStep = chain[stepIdx] ?? chain[0] ?? null;
  const firstStep = chain[0] ?? null;
  const snap = data?.snapshot;
  const ver = data?.verification;
  const oos = (data?.oos_reference ?? {}) as Record<string, unknown>;
  const relAdv = (oos.relative_advantage ?? {}) as Record<string, unknown>;

  // Unified price scale across all steps in version_chain + actual outcome (Section 4)
  const priceScale = useMemo(() => {
    if (!chain.length) return { min: 90, max: 105, span: 15 };
    const vals: number[] = [];
    for (const st of chain) {
      vals.push(st.base_price, st.interval_low, st.center_price, st.interval_high);
      if (st.actual_price != null) vals.push(st.actual_price);
    }
    if (ver?.actual_price != null) vals.push(ver.actual_price);
    const lo = Math.min(...vals) * 0.992;
    const hi = Math.max(...vals) * 1.008;
    return { min: lo, max: hi, span: Math.max(0.5, hi - lo) };
  }, [chain, ver]);

  const toPctPos = (p: number) =>
    Math.max(2, Math.min(98, ((p - priceScale.min) / priceScale.span) * 100));

  if (loading) {
    return (
      <div className="terminal-card p-6 space-y-3 animate-pulse">
        <div className="h-5 w-48 rounded bg-[var(--bg-surface-2)]" />
        <div className="h-24 w-full rounded bg-[var(--bg-surface-2)]" />
      </div>
    );
  }

  if (error || !data || !snap) {
    return (
      <div className="terminal-card p-6 space-y-4">
        <div className="text-base font-bold text-rose-400">{error ?? "查無快照資料"}</div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/"
            className="touch-target px-4 py-2 rounded-xl bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] text-sm font-semibold inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" /> 返回首頁
          </Link>
          <Link
            href="/snapshot/replay-0050-5d-oos"
            className="touch-target px-4 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-sm font-semibold inline-flex items-center"
          >
            查看 0050 完整到期回放範例
          </Link>
        </div>
      </div>
    );
  }

  const isReconstructed = data.record_origin === "HISTORICAL_OOS_RECONSTRUCTED";
  const recomputedRet = ((snap.center_price / snap.base_price - 1) * 100).toFixed(2);
  const revealActual =
    activeStep?.actual_price != null ||
    (ver != null && stepIdx === chain.length - 1);
  const actualPriceVal = activeStep?.actual_price ?? ver?.actual_price ?? null;
  const withinBand = activeStep?.is_within_interval ?? ver?.is_within_interval ?? null;

  return (
    <div className="space-y-4 max-w-5xl mx-auto">
      {/* Top Navigation & Provenance Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/"
          className="touch-target px-3 py-2 rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="w-4 h-4" /> 返回總覽
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyShareUrl}
            className="touch-target px-3.5 py-2 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? "已複製原始快照網址" : "分享此筆原始快照"}</span>
          </button>

          <ShareForecastButton
            symbol={snap.symbol}
            horizon={snap.horizon}
            publicId={snap.public_id ?? rawId}
          />

          <button
            type="button"
            onClick={handleDownloadShareCard}
            className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:border-[var(--border-strong)]"
          >
            <span>下載 SVG 圖卡</span>
          </button>

          <Link
            href={`/verification?symbol=${encodeURIComponent(snap.symbol)}&horizon=${encodeURIComponent(snap.horizon)}`}
            className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 text-[var(--text-primary)]"
          >
            核對 {snap.symbol} {snap.horizon} 歷史勝率 →
          </Link>
        </div>
      </div>

      {/* Record Origin Honest Disclosure Banner (VNext P2) */}
      <div
        className={`p-3.5 rounded-xl border text-xs sm:text-sm flex items-start gap-2.5 ${
          isReconstructed
            ? "bg-amber-500/10 border-amber-500/40 text-amber-300"
            : "bg-cyan-500/10 border-[var(--border-strong)] text-[var(--text-primary)]"
        }`}
      >
        {isReconstructed ? (
          <History className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
        ) : (
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[var(--accent-cyan)]" />
        )}
        <div className="space-y-0.5">
          <div className="font-bold">
            {isReconstructed ? "歷史重建範例（嚴格獨立，不混入上線後績效統計）" : "正式公開預測帳本（不可覆寫原始快照）"}
          </div>
          <div className="text-xs opacity-90">{data.record_origin_label_zh}</div>
        </div>
      </div>

      {/* Snapshot Core Identity & Recomputable Price Header */}
      <section className="neon-gradient-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="num-mono text-lg sm:text-xl font-extrabold text-[var(--accent-cyan)]">
                {snap.symbol}
              </span>
              <span className="px-2.5 py-0.5 rounded-md bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] num-mono text-xs font-bold">
                期限 {snap.horizon}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-md text-xs font-bold ${
                  snap.status_code === "RECONCILED"
                    ? "bg-emerald-500/15 text-emerald-300"
                    : snap.status_code === "AWAITING_DATA"
                      ? "bg-amber-500/15 text-amber-300"
                      : "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                }`}
              >
                {snap.status_label_zh ?? snap.verification_status}
              </span>
            </div>
            <div className="num-mono text-xs text-[var(--text-muted)] break-all">
              快照識別碼：{snap.public_id} · 模型版本：{snap.model_version}
            </div>
          </div>

          <div className="text-left sm:text-right num-mono text-xs text-[var(--text-secondary)] space-y-0.5">
            <div>發布時間 (Asia/Taipei)：{String(snap.published_at_iso ?? snap.as_of_iso).slice(0, 19).replace("T", " ")}</div>
            <div>資料截止時間：{String(snap.data_cutoff_iso ?? snap.as_of_iso).slice(0, 19).replace("T", " ")}</div>
            <div className="text-[var(--accent-cyan)] font-bold">
              目標到期時點：{snap.target_time_iso}
            </div>
          </div>
        </div>

        {/* 4 Key Calibrated Price Tiles */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 num-mono">
          <div className="terminal-subcard p-3">
            <div className="text-xs text-[var(--text-muted)]">模型基準價 (分母)</div>
            <div className="hero-quote-price mt-1">{snap.base_price.toFixed(2)}</div>
            <div className="text-[11px] text-[var(--text-secondary)] mt-1 truncate">
              {snap.quote_source}
            </div>
          </div>

          <div className="terminal-subcard p-3 border border-[var(--border-strong)]">
            <div className="text-xs text-[var(--accent-cyan)]">原始中心估計</div>
            <div className="hero-quote-price mt-1">{snap.center_price.toFixed(2)}</div>
            <div
              className={`text-xs font-bold mt-1 ${
                Number(recomputedRet) > 0
                  ? "mkt-up-text"
                  : Number(recomputedRet) < 0
                    ? "mkt-down-text"
                    : "text-[var(--text-secondary)]"
              }`}
            >
              {Number(recomputedRet) > 0 ? "+" : ""}
              {recomputedRet}%（可由基準價直接重算）
            </div>
          </div>

          <div className="terminal-subcard p-3">
            <div className="text-xs text-[var(--text-muted)]">P10–P90 預估區間</div>
            <div className="text-base sm:text-lg font-extrabold mt-1.5 text-purple-300">
              {snap.interval_low.toFixed(2)} ~ {snap.interval_high.toFixed(2)}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] mt-1">
              漲 {snap.prob_up_pct}% / 盤 {snap.prob_flat_pct}% / 跌 {snap.prob_down_pct}%
            </div>
          </div>

          <div className="terminal-subcard p-3">
            <div className="text-xs text-[var(--text-muted)]">到期實際對帳結果</div>
            {ver ? (
              <>
                <div className="text-base sm:text-lg font-extrabold mt-1.5 text-amber-300">
                  {ver.actual_price.toFixed(2)} ({ver.actual_return_pct > 0 ? "+" : ""}
                  {ver.actual_return_pct.toFixed(2)}%)
                </div>
                <div className="text-[11px] mt-1 font-semibold text-emerald-300">
                  {ver.is_within_interval ? "✓ 落在原始預估區間內" : "✕ 超出原始預估區間"}
                </div>
              </>
            ) : (
              <>
                <div className="text-sm font-bold mt-2 text-[var(--text-secondary)]">
                  尚未到期 · 等待對帳
                </div>
                <div className="text-[11px] text-[var(--text-muted)] mt-1">
                  到期後回此網址即可查證結果
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Interactive Version & Maturity Replay Stepper (發布 -> 修訂 -> 到期 -> 對帳) */}
      <section className="terminal-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-bold">
              觀點回放時間軸（發布 → 修訂 → 到期核對）
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              使用一致價格尺度比較原始區間、後續修訂與到期實際結果；舊版快照永久留存不覆寫
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={stepIdx <= 0}
              onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
              className="touch-target px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs font-semibold disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> 上一節點
            </button>
            <button
              type="button"
              disabled={stepIdx >= chain.length - 1}
              onClick={() => setStepIdx((i) => Math.min(chain.length - 1, i + 1))}
              className="touch-target px-3 py-1.5 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] text-xs font-bold disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
            >
              下一節點 <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Draggable Timeline Scrubber + Keyboard Arrow Hint (VNext P6) */}
        {chain.length > 1 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>拖動時間軸（或按鍵盤 ← / →）檢視各節點當下可得資料</span>
              <span className="num-mono">
                節點 {stepIdx + 1} / {chain.length}
              </span>
            </div>
            <input
              type="range"
              aria-label="觀點回放時間軸滑桿"
              min={0}
              max={chain.length - 1}
              step={1}
              value={stepIdx}
              onChange={(e) => setStepIdx(Number(e.target.value))}
              className="w-full accent-cyan-400 cursor-pointer h-2 rounded-lg bg-[var(--bg-surface-3)]"
            />
          </div>
        )}

        {/* Quick Switcher between Hit/In-Band Replay vs Honest Out-of-Band Miss Replay */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[var(--text-muted)]">切換歷史重建範例：</span>
          <Link
            href="/snapshot/replay-0050-5d-oos"
            className={`px-2.5 py-1 rounded-lg border font-semibold ${
              rawId === "replay-0050-5d-oos"
                ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)]"
                : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
            }`}
          >
            0050 五日標準範例
          </Link>
          <Link
            href="/snapshot/replay-0050-5d-miss"
            className={`px-2.5 py-1 rounded-lg border font-semibold ${
              rawId === "replay-0050-5d-miss"
                ? "bg-amber-500/15 text-amber-300 border-amber-400/50"
                : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)]"
            }`}
          >
            0050 超出區間失準案例
          </Link>
        </div>

        {/* Stepper Pills (Explicitly show BOTH 資料截止 & 快照發布時間) */}
        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
          {chain.map((st, idx) => {
            const active = idx === stepIdx;
            const cutoffStr = String(st.data_cutoff_iso ?? st.as_of_iso).slice(0, 16).replace("T", " ");
            const pubStr = String(st.as_of_iso).slice(0, 16).replace("T", " ");
            return (
              <button
                key={`${st.public_id}-${idx}`}
                type="button"
                onClick={() => setStepIdx(idx)}
                className={`touch-target shrink-0 px-3.5 py-2 rounded-xl border text-left transition cursor-pointer ${
                  active
                    ? "bg-[var(--accent-cyan-soft)] border-[var(--border-strong)] text-[var(--accent-cyan)]"
                    : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                <div className="text-xs font-bold">{st.step_label_zh}</div>
                <div className="num-mono text-[11px] opacity-85">
                  資料截止：{cutoffStr}
                </div>
                <div className="num-mono text-[11px] opacity-75">
                  快照發布：{pubStr}
                </div>
              </button>
            );
          })}
        </div>

        {/* Unified Price Scale Comparison Bar (Initial vs Active Step + Actual Outcome Reveal) */}
        {activeStep && firstStep && (
          <div className="terminal-subcard p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-[var(--accent-cyan)]">
                目前節點：{activeStep.step_label_zh}（基準價 {activeStep.base_price.toFixed(2)} · 目標日{" "}
                {activeStep.target_time_iso}）
              </span>
              {activeStep.public_id !== rawId && !isReconstructed && (
                <Link
                  href={`/snapshot/${encodeURIComponent(activeStep.public_id)}`}
                  className="text-[var(--accent-cyan)] underline num-mono"
                >
                  切換至此版專屬網址 ({activeStep.public_id}) →
                </Link>
              )}
            </div>

            <div className="space-y-3 pt-1">
              {/* Row 1: Original Published Band */}
              <div className="space-y-1">
                <div className="flex justify-between text-xs num-mono text-[var(--text-secondary)]">
                  <span>原始發布區間 ({firstStep.step_label_zh})</span>
                  <span>
                    [{firstStep.interval_low.toFixed(2)} ~ {firstStep.interval_high.toFixed(2)}] · 中心{" "}
                    {firstStep.center_price.toFixed(2)}
                  </span>
                </div>
                <div className="relative h-6 rounded-lg bg-[var(--bg-surface-3)] overflow-hidden">
                  <div
                    className="absolute top-1 bottom-1 rounded bg-purple-500/35 border border-purple-400/60"
                    style={{
                      left: `${toPctPos(firstStep.interval_low)}%`,
                      width: `${Math.max(2, toPctPos(firstStep.interval_high) - toPctPos(firstStep.interval_low))}%`,
                    }}
                  />
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-[var(--accent-cyan)]"
                    style={{ left: `${toPctPos(firstStep.center_price)}%` }}
                  />
                </div>
              </div>

              {/* Row 2: Selected Revision / Maturity Band */}
              <div className="space-y-1">
                <div className="flex justify-between text-xs num-mono text-[var(--text-primary)]">
                  <span>選取節點區間 ({activeStep.step_label_zh})</span>
                  <span>
                    [{activeStep.interval_low.toFixed(2)} ~ {activeStep.interval_high.toFixed(2)}] · 中心{" "}
                    {activeStep.center_price.toFixed(2)}
                  </span>
                </div>
                <div className="relative h-7 rounded-lg bg-[var(--bg-surface-3)] overflow-hidden">
                  <div
                    className="absolute top-1 bottom-1 rounded bg-cyan-400/25 border border-cyan-400/70 transition-all duration-300"
                    style={{
                      left: `${toPctPos(activeStep.interval_low)}%`,
                      width: `${Math.max(2, toPctPos(activeStep.interval_high) - toPctPos(activeStep.interval_low))}%`,
                    }}
                  />
                  <div
                    className="absolute top-0 bottom-0 w-1 bg-[var(--accent-cyan)] transition-all duration-300"
                    style={{ left: `${toPctPos(activeStep.center_price)}%` }}
                  />
                  {revealActual && actualPriceVal != null && (
                    <div
                      title={`實際對帳價格 ${actualPriceVal.toFixed(2)}`}
                      className="absolute top-0.5 bottom-0.5 w-2.5 -ml-1.25 rounded-full bg-amber-400 border-2 border-slate-950 transition-opacity duration-300"
                      style={{ left: `${toPctPos(actualPriceVal)}%` }}
                    />
                  )}
                </div>
              </div>
            </div>

            <div className="text-xs sm:text-sm text-[var(--text-primary)] bg-[var(--bg-surface-1)] p-3 rounded-lg border border-[var(--border-subtle)] space-y-1">
              <div>{activeStep.note_zh}</div>
              {revealActual && actualPriceVal != null && (
                <div className="font-bold text-amber-300 num-mono pt-1">
                  到期揭曉：實際對帳價 {actualPriceVal.toFixed(2)} —{" "}
                  {withinBand ? "落在原始 P10–P90 預估區間內 ✓" : "超出原始 P10–P90 預估區間 ✕"}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Expandable Evidence, Risks & Same-Horizon Historical Baseline Check */}
      <section className="terminal-card p-4 sm:p-5 space-y-3">
        <button
          type="button"
          onClick={() => setShowEvidence((v) => !v)}
          className="w-full touch-target flex items-center justify-between text-left cursor-pointer"
        >
          <div>
            <div className="text-sm sm:text-base font-bold">
              原始判斷依據、風險失效條件與歷史基準表現
            </div>
            <div className="text-xs text-[var(--text-secondary)]">
              證據強度評語：{snap.evidence_stance?.stance_zh ?? "依區間與基準對照判讀"}
            </div>
          </div>
          <ChevronDown
            className={`w-5 h-5 text-[var(--accent-cyan)] transition-transform ${
              showEvidence ? "rotate-180" : ""
            }`}
          />
        </button>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs sm:text-sm pt-1">
          <div className="terminal-subcard p-3.5 space-y-1.5">
            <div className="font-bold text-[var(--accent-cyan)]">當時主要支撐原因</div>
            {(snap.primary_drivers ?? []).map((d, i) => (
              <div key={i} className="text-[var(--text-secondary)]">
                • {d}
              </div>
            ))}
          </div>

          <div className="terminal-subcard p-3.5 space-y-1.5">
            <div className="font-bold text-amber-300 flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4" /> 主要風險與失效條件
            </div>
            {(snap.key_risks ?? []).map((r, i) => (
              <div key={i} className="text-[var(--text-secondary)]">
                • {r}
              </div>
            ))}
            {(snap.invalidation_triggers ?? []).map((inv, i) => (
              <div key={`inv-${i}`} className="text-rose-300 font-medium">
                • 失效條件：{inv}
              </div>
            ))}
          </div>
        </div>

        {/* Always surface Weak-Model / Baseline Context clearly */}
        {Boolean(oos.sample_count) && (
          <div className="terminal-subcard p-3.5 space-y-1.5 border border-[var(--border-subtle)] text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold">
                同標的同期限（{snap.symbol} · {snap.horizon}）近 90 日樣本外歷史表現對照
              </span>
              <Link
                href={`/verification?symbol=${encodeURIComponent(snap.symbol)}&horizon=${encodeURIComponent(snap.horizon)}`}
                className="text-[var(--accent-cyan)] font-bold hover:underline"
              >
                前往完整驗證頁 →
              </Link>
            </div>
            <div className="flex flex-wrap gap-4 num-mono text-[var(--text-secondary)]">
              <span>
                方向命中率：<strong className="text-[var(--text-primary)]">{String(oos.dir_hit_rate_pct ?? "--")}%</strong>{" "}
                (均線基準 {String(oos.baseline_ma_hit_rate_pct ?? "--")}%)
              </span>
              <span>
                有效獨立樣本：<strong className="text-[var(--text-primary)]">{String(oos.effective_sample_count ?? "--")}</strong> 筆
                (總測試 {String(oos.sample_count ?? "--")} 次)
              </span>
              <span>
                區間覆蓋率：<strong className="text-[var(--text-primary)]">{String(oos.interval_coverage_pct ?? "--")}%</strong>{" "}
                (平均寬度 {String(oos.mean_interval_width_pct ?? "--")}%)
              </span>
            </div>
            {Boolean(relAdv.summary_zh) && (
              <div className="text-amber-300 pt-0.5">{String(relAdv.summary_zh)}</div>
            )}
          </div>
        )}

        {showEvidence && (snap.factors ?? []).length > 0 && (
          <div className="terminal-subcard p-3.5 space-y-2">
            <div className="text-xs font-bold">發布當下鎖定之八大面向加權分數</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(snap.factors ?? []).map((f) => {
                const pct = Math.min(50, Math.abs(f.score) / 2);
                return (
                  <div key={f.factor_key} className="grid grid-cols-12 items-center gap-2 text-xs">
                    <span className="col-span-4 truncate text-[var(--text-secondary)]">
                      {f.factor_name_zh}
                    </span>
                    <div className="col-span-5 h-2 rounded-full bg-[var(--bg-surface-3)] relative overflow-hidden">
                      <div
                        style={{
                          width: `${pct}%`,
                          left: f.score >= 0 ? "50%" : `${50 - pct}%`,
                          transformOrigin: f.score >= 0 ? "left center" : "right center",
                        }}
                        className={`factor-bar-grow absolute top-0 bottom-0 rounded-full ${
                          f.score >= 0 ? "bg-cyan-400" : "bg-purple-400"
                        }`}
                      />
                    </div>
                    <span className="col-span-3 text-right num-mono font-semibold">
                      {f.score > 0 ? "+" : ""}
                      {f.score.toFixed(0)} ({f.weight_pct}%)
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      <ResearchBoundarySeal />
    </div>
  );
}
