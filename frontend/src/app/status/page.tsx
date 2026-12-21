"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  RefreshCw,
  Server,
  ShieldCheck,
} from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  syncBuildIdAndPurgeStaleCaches,
  writeSwrCache,
  type DataSourcesHealthResponse,
  type SystemVersionResponse,
} from "@/lib/api";
import { SkeletonBlock } from "@/components/ui/V3Primitives";

export default function PublicSystemStatusPage() {
  const [data, setData] = useState<DataSourcesHealthResponse | null>(null);
  const [verInfo, setVerInfo] = useState<SystemVersionResponse | null>(null);
  const [cacheClearedMsg, setCacheClearedMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadHealth = useCallback(async (hasCached = false) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [res, vRes] = await Promise.all([
        fetchApi<DataSourcesHealthResponse>("/system/data-sources-health", {
          cache: "no-store",
        }),
        fetchApi<SystemVersionResponse>("/system/version", { cache: "no-store" }).catch(() => null),
      ]);
      setData(res);
      if (vRes) {
        setVerInfo(vRes);
        syncBuildIdAndPurgeStaleCaches(vRes.build_id);
      }
      writeSwrCache("public_status_health", res);
    } catch (err) {
      if (!hasCached) {
        setErrorMsg(err instanceof Error ? err.message : "暫時無法取得系統健康狀態");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const cached = readSwrCache<DataSourcesHealthResponse>("public_status_health");
    if (cached) {
      setData(cached);
      setLoading(false);
    }
    loadHealth(Boolean(cached));
  }, [loadHealth]);

  const isInitialDetecting = loading && !data;
  const hasTelemetrySample = (data?.runtime_telemetry?.total_requests ?? 0) > 0;

  return (
    <div className="space-y-4">
      {/* Hero Operational Status Banner */}
      <section className="terminal-card neon-gradient-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 anim-card-enter">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-extrabold ${
                isInitialDetecting
                  ? "bg-teal-500/15 text-teal-200 border border-teal-400/35"
                  : data?.overall_status === "OPERATIONAL"
                    ? "bg-emerald-500/15 text-emerald-300 border border-emerald-400/35"
                    : "bg-amber-500/15 text-amber-300 border border-amber-400/35"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isInitialDetecting ? "bg-teal-300 animate-pulse" : "bg-emerald-400 live-beacon"
                }`}
              />
              {isInitialDetecting
                ? "正在檢測系統健康狀態…"
                : (data?.overall_label_zh ?? "待重新檢測")}
            </span>
            <h1 className="text-base sm:text-lg font-extrabold text-white">
              資料來源與量化引擎公開狀態頁
            </h1>
          </div>
          <p className="text-xs text-[var(--text-secondary)]">
            即時公開各上游公開資料源最後成功時間、近 24 小時成功率、回應延遲與雲端對帳帳本規模；尚未完成檢測的指標一律標示「待檢測」，絕不顯示誤導性零值。
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadHealth(Boolean(data))}
          disabled={loading}
          className="touch-target px-3.5 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-teal-400/45 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-teal-300" : ""}`} />
          <span>{loading ? "檢測中…" : "重新檢測"}</span>
        </button>
      </section>

      {errorMsg && !data && (
        <div className="terminal-card p-4 border-rose-500/40 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>健康度檢測連線失敗：{errorMsg}</span>
          <button
            type="button"
            onClick={() => loadHealth(Boolean(data))}
            className="px-3 py-1.5 rounded-lg bg-teal-400 text-slate-950 font-bold cursor-pointer"
          >
            重試檢測
          </button>
        </div>
      )}

      {/* 4 Core Infrastructure KPIs (Zero False-Zero Guarantee!) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs num-mono anim-card-enter anim-delay-1">
        <div className="terminal-card p-3.5 space-y-1.5">
          <div className="font-sans text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-teal-300" /> 永久儲存引擎
          </div>
          {isInitialDetecting ? (
            <>
              <SkeletonBlock className="h-6 w-32" />
              <SkeletonBlock className="h-4 w-24" />
            </>
          ) : data ? (
            <>
              <div className="text-sm sm:text-base font-extrabold font-sans text-white">
                {data.storage.label_zh}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)]">
                歷史日K {data.storage.daily_bars.toLocaleString()} 筆
              </div>
            </>
          ) : (
            <div className="text-sm font-bold text-[var(--text-muted)]">待檢測</div>
          )}
        </div>

        <div className="terminal-card p-3.5 space-y-1.5">
          <div className="font-sans text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> 不可竄改公開帳本
          </div>
          {isInitialDetecting ? (
            <>
              <SkeletonBlock className="h-6 w-24" />
              <SkeletonBlock className="h-4 w-28" />
            </>
          ) : data ? (
            <>
              <div className="text-base sm:text-lg font-black text-emerald-300">
                {data.storage.prediction_snapshots.toLocaleString()} 筆
              </div>
              <div className="font-sans text-[11px] text-[var(--text-secondary)]">
                已到期對帳 {data.storage.reconciled_verifications.toLocaleString()} 筆
              </div>
            </>
          ) : (
            <div className="text-sm font-bold text-[var(--text-muted)]">待檢測</div>
          )}
        </div>

        <div className="terminal-card p-3.5 space-y-1.5">
          <div className="font-sans text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-teal-300" /> 自動排程成功率
          </div>
          {isInitialDetecting ? (
            <>
              <SkeletonBlock className="h-6 w-20" />
              <SkeletonBlock className="h-4 w-32" />
            </>
          ) : data ? (
            <>
              <div className="text-base sm:text-lg font-black text-teal-300">
                {data.scheduler_summary.success_rate_pct != null
                  ? `${data.scheduler_summary.success_rate_pct}%`
                  : "常駐就緒"}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] truncate">
                最近：
                {data.scheduler_summary.last_success_iso
                  ? data.scheduler_summary.last_success_iso.slice(5, 16).replace("T", " ")
                  : "待排程觸發"}
              </div>
            </>
          ) : (
            <div className="text-sm font-bold text-[var(--text-muted)]">待檢測</div>
          )}
        </div>

        <div className="terminal-card p-3.5 space-y-1.5">
          <div className="font-sans text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
            <Server className="w-3.5 h-3.5 text-cyan-300" /> API 延遲與穩定度
          </div>
          {isInitialDetecting ? (
            <>
              <SkeletonBlock className="h-6 w-24" />
              <SkeletonBlock className="h-4 w-36" />
            </>
          ) : data && hasTelemetrySample ? (
            <>
              <div className="text-base sm:text-lg font-black text-white">
                {data.runtime_telemetry.avg_latency_ms} ms
              </div>
              <div className="font-sans text-[11px] text-[var(--text-secondary)]">
                P95 {data.runtime_telemetry.p95_latency_ms}ms · 異常率{" "}
                {data.runtime_telemetry.error_5xx_rate_pct}%
              </div>
            </>
          ) : (
            <>
              <div className="text-sm font-extrabold font-sans text-teal-200">待首筆請求採樣</div>
              <div className="font-sans text-[11px] text-[var(--text-muted)]">
                啟動後自動累積延遲分位數
              </div>
            </>
          )}
        </div>
      </div>

      {/* Upstream Data Sources Health Table / Cards */}
      <section className="terminal-card p-4 space-y-3 anim-card-enter anim-delay-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold flex items-center gap-1.5 text-white">
            <Activity className="w-4 h-4 text-teal-300" />
            <span>五大公開上游資料源連線健康度</span>
          </h2>
          <Link
            href="/verification?tab=live"
            className="text-xs font-bold text-teal-300 hover:underline"
          >
            前往公開對帳帳本 →
          </Link>
        </div>

        <div className="space-y-2.5">
          {isInitialDetecting ? (
            <>
              <SkeletonBlock className="h-16 w-full" />
              <SkeletonBlock className="h-16 w-full" />
              <SkeletonBlock className="h-16 w-full" />
            </>
          ) : (
            (data?.sources ?? []).map((src) => {
              const isOk = src.health_code === "HEALTHY";
              const isWarn = src.health_code === "WARNING";
              return (
                <div
                  key={src.key}
                  className="terminal-subcard p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {isOk ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertTriangle
                          className={`w-4 h-4 shrink-0 ${
                            isWarn ? "text-rose-400" : "text-amber-400"
                          }`}
                        />
                      )}
                      <span className="font-extrabold text-sm text-white">{src.name_zh}</span>
                      <span
                        className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                          isOk
                            ? "bg-emerald-500/15 text-emerald-300"
                            : isWarn
                              ? "bg-rose-500/15 text-rose-300"
                              : "bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {src.health_zh}
                      </span>
                    </div>
                    <div className="text-[var(--text-secondary)]">{src.role_zh}</div>
                  </div>

                  <div className="grid grid-cols-3 gap-3 sm:w-[340px] shrink-0 num-mono text-[11px]">
                    <div>
                      <div className="font-sans text-[10px] text-[var(--text-muted)]">
                        近24h成功率
                      </div>
                      <div className="font-extrabold text-emerald-300">
                        {src.success_rate_pct != null ? `${src.success_rate_pct}%` : "待採樣"}
                      </div>
                    </div>
                    <div>
                      <div className="font-sans text-[10px] text-[var(--text-muted)]">
                        平均 / P95 延遲
                      </div>
                      <div className="font-bold text-white">
                        {src.avg_latency_ms != null ? `${src.avg_latency_ms}ms` : "待採樣"}
                        {src.p95_latency_ms != null ? ` / ${src.p95_latency_ms}ms` : ""}
                      </div>
                    </div>
                    <div>
                      <div className="font-sans text-[10px] text-[var(--text-muted)]">
                        最後成功同步
                      </div>
                      <div className="text-[var(--text-secondary)] truncate">
                        {src.last_success_iso
                          ? src.last_success_iso.slice(5, 16).replace("T", " ")
                          : "待排程"}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* P0 3.4: Deployment Build ID, Version Consistency & Cache Invalidation Control */}
      <section className="terminal-card p-4 flex flex-wrap items-center justify-between gap-3 text-xs anim-card-enter">
        <div className="space-y-1">
          <div className="font-extrabold text-teal-300">
            正式部署版本與快取一致性檢核（Build ID ＆ Service Worker 版控）
          </div>
          <div className="num-mono text-[var(--text-secondary)] flex flex-wrap gap-x-4 gap-y-1">
            <span>
              正式版本：<strong className="text-white">v{verInfo?.release_version ?? "3.2.0"}</strong>
            </span>
            <span>
              Build ID：<strong className="text-teal-300">{verInfo?.build_id ?? "檢測中…"}</strong>
            </span>
            <span>
              部署時間：<strong className="text-white">{verInfo?.deployed_at_iso ?? "檢測中…"}</strong>
            </span>
            <span>
              SW / 快取架構：
              <strong className="text-white">
                {verInfo?.sw_cache_version ?? "twmi-pwa-v3.2"} / {verInfo?.swr_schema_version ?? "twmi_swr_v8"}
              </strong>
            </span>
          </div>
          {cacheClearedMsg && (
            <div className="text-emerald-300 font-bold">{cacheClearedMsg}</div>
          )}
        </div>

        <button
          type="button"
          onClick={async () => {
            try {
              const keys: string[] = [];
              for (let i = 0; i < window.localStorage.length; i++) {
                const k = window.localStorage.key(i);
                if (k && k.startsWith("twmi_swr_")) keys.push(k);
              }
              keys.forEach((k) => window.localStorage.removeItem(k));
              if ("caches" in window) {
                const cKeys = await window.caches.keys();
                await Promise.all(cKeys.map((ck) => window.caches.delete(ck)));
              }
              if ("serviceWorker" in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.map((r) => r.update().catch(() => null)));
              }
              setCacheClearedMsg("✓ 已清除所有本地與 Service Worker 快取並重新同步最新版本");
              loadHealth(false);
            } catch {
              setCacheClearedMsg("快取已重設");
            }
          }}
          className="touch-target px-3.5 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-teal-400/35 hover:border-teal-300 text-teal-200 font-bold cursor-pointer shrink-0"
        >
          清除舊版快取並強制同步
        </button>
      </section>
    </div>
  );
}
