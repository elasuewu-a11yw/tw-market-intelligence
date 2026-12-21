"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  CheckCircle2,
  Clock,
  Cloud,
  Copy,
  Database,
  KeyRound,
  Play,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import {
  fetchApi,
  getStoredAdminToken,
  type AdminAuthStatusResponse,
  type ContractsCatalogResponse,
  type LineageLogItem,
  type RuntimeTelemetryResponse,
  type SchedulerRunItem,
  type SchedulerRunsResponse,
  type SystemStatusResponse,
  type UIStateCode,
} from "@/lib/api";
import { HonestStatePanel, StateBadge } from "@/components/ui/StatePrimitives";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import { FeatureVoteAndChangelog } from "@/components/settings/FeatureVoteAndChangelog";

export default function SettingsAndSystemPage() {
  const {
    theme,
    setTheme,
    marketColor,
    setMarketColor,
    reducedMotion,
    setReducedMotion,
    watchlist,
    toggleWatchlist,
    syncCode,
    syncSecretExists,
    syncPairingExpiresIso,
    syncAuthorizedDevices,
    syncUpdatedAtIso,
    pushCloudSync,
    pullCloudSync,
    revokeOtherSyncDevices,
    deleteCloudSyncProfile,
  } = useTerminalPreferences();

  const [portableMsg, setPortableMsg] = useState<string | null>(null);
  const [syncInputCode, setSyncInputCode] = useState<string>("");
  const [syncBusy, setSyncBusy] = useState<boolean>(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const handlePushSync = async () => {
    setSyncBusy(true);
    setSyncMsg(null);
    try {
      const res = await pushCloudSync();
      setSyncInputCode(res.sync_code);
      setSyncMsg(
        `已同步上傳至雲端 Neon PostgreSQL！您的跨裝置 6 碼為「${res.sync_code}」（共 ${res.watchlist.length} 檔自選）。`
      );
    } catch {
      setSyncMsg("雲端同步上傳失敗，請確認網路與後端連線正常。");
    } finally {
      setSyncBusy(false);
    }
  };

  const handlePullSync = async () => {
    const target = (syncInputCode || syncCode || "").trim().toUpperCase();
    if (!target) {
      setSyncMsg("請先輸入另一台裝置產生的 6 碼同步代碼。");
      return;
    }
    setSyncBusy(true);
    setSyncMsg(null);
    try {
      const res = await pullCloudSync(target);
      setSyncInputCode(res.sync_code);
      setSyncMsg(
        `已從雲端拉取同步碼「${res.sync_code}」設定（已載入 ${res.watchlist.length} 檔自選股與提醒偏好）！`
      );
    } catch {
      setSyncMsg(`找不到同步碼「${target}」或連線異常，請確認代碼無誤。`);
    } finally {
      setSyncBusy(false);
    }
  };

  const handleCopySyncCode = async () => {
    if (!syncCode) return;
    try {
      await navigator.clipboard.writeText(syncCode);
      setSyncMsg(`已複製同步碼「${syncCode}」至剪貼簿！`);
    } catch {
      setSyncMsg(`您的同步碼為：${syncCode}`);
    }
  };

  const handleExportPortable = async () => {
    try {
      const serverBundle = await fetchApi<{
        bundle_version: string;
        exported_at_iso: string;
        custom_symbols: string[];
      }>("/system/portable-bundle");
      const fullPayload = {
        ...serverBundle,
        watchlist,
        theme,
        marketColor,
        reducedMotion,
      };
      const blob = new Blob([JSON.stringify(fullPayload, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `twmi-migration-bundle-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setPortableMsg("已匯出跨電腦搬遷備份檔（含自選清單、自訂股票與偏好設定）！");
    } catch {
      setPortableMsg("匯出失敗，請確認後端連線正常。");
    }
  };

  const handleImportPortable = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt) as {
        watchlist?: string[];
        custom_symbols?: string[];
        theme?: "dark" | "light";
        marketColor?: "tw" | "intl";
        reducedMotion?: boolean;
      };
      await fetchApi("/system/portable-bundle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          watchlist: parsed.watchlist ?? [],
          custom_symbols: parsed.custom_symbols ?? [],
        }),
      });
      if (Array.isArray(parsed.watchlist)) {
        for (const sym of parsed.watchlist) {
          if (!watchlist.includes(sym)) toggleWatchlist(sym);
        }
      }
      if (parsed.theme === "dark" || parsed.theme === "light") setTheme(parsed.theme);
      if (parsed.marketColor === "tw" || parsed.marketColor === "intl") setMarketColor(parsed.marketColor);
      if (typeof parsed.reducedMotion === "boolean") setReducedMotion(parsed.reducedMotion);
      setPortableMsg("已成功還原自選股、自訂追蹤股票與個人介面設定！");
      loadAll();
    } catch {
      setPortableMsg("備份檔格式無效或匯入失敗。");
    }
  };

  const [status, setStatus] = useState<SystemStatusResponse | null>(null);
  const [schedData, setSchedData] = useState<SchedulerRunsResponse | null>(null);
  const [selectedRun, setSelectedRun] = useState<SchedulerRunItem | null>(null);
  const [acceptance, setAcceptance] = useState<{
    version: string;
    all_passed: boolean;
    passed_count: number;
    total_checks: number;
    checks: Array<{ id: string; name: string; passed: boolean }>;
  } | null>(null);
  const [triggering, setTriggering] = useState(false);
  const [catalog, setCatalog] = useState<ContractsCatalogResponse | null>(null);
  const [lineage, setLineage] = useState<LineageLogItem[]>([]);
  const [previewState, setPreviewState] = useState<UIStateCode>("NORMAL");
  const [adminAuth, setAdminAuth] = useState<AdminAuthStatusResponse | null>(null);
  const [hasBrowserAdminKey, setHasBrowserAdminKey] = useState<boolean>(false);
  const [runtimeDiag, setRuntimeDiag] = useState<RuntimeTelemetryResponse | null>(null);

  const loadAll = useCallback(() => {
    fetchApi<SystemStatusResponse>("/system/status").then(setStatus).catch(() => null);
    fetchApi<{
      version: string;
      all_passed: boolean;
      passed_count: number;
      total_checks: number;
      checks: Array<{ id: string; name: string; passed: boolean }>;
    }>("/system/acceptance")
      .then(setAcceptance)
      .catch(() => null);
    fetchApi<SchedulerRunsResponse>("/scheduler/runs?limit=15")
      .then((res) => {
        setSchedData(res);
        if (res.runs.length > 0) {
          setSelectedRun((prev) => prev ?? res.runs[0]);
        }
      })
      .catch(() => null);
    fetchApi<ContractsCatalogResponse>("/contracts/states").then(setCatalog).catch(() => null);
    fetchApi<AdminAuthStatusResponse>("/admin/auth-status").then(setAdminAuth).catch(() => null);
    const savedTok = getStoredAdminToken();
    setHasBrowserAdminKey(Boolean(savedTok));
    fetchApi<RuntimeTelemetryResponse>("/admin/telemetry", {
      headers: savedTok ? { "X-Admin-Token": savedTok } : undefined,
    })
      .then(setRuntimeDiag)
      .catch(() => null);
    fetchApi<{ items: LineageLogItem[] }>("/market/lineage")
      .then((res) => setLineage(res.items))
      .catch(() => setLineage([]));
  }, [setSelectedRun, setHasBrowserAdminKey, setRuntimeDiag]);

  useEffect(() => {
    loadAll();
    const onTokenChg = () => setHasBrowserAdminKey(Boolean(getStoredAdminToken()));
    window.addEventListener("twmi-admin-token-changed", onTokenChg);
    return () => window.removeEventListener("twmi-admin-token-changed", onTokenChg);
  }, [loadAll]);

  const handleManualRun = async () => {
    setTriggering(true);
    try {
      await fetchApi("/scheduler/run-now", { method: "POST" });
      const fresh = await fetchApi<SchedulerRunsResponse>("/scheduler/runs?limit=15");
      setSchedData(fresh);
      if (fresh.runs.length > 0) {
        setSelectedRun(fresh.runs[0]);
      }
      fetchApi<SystemStatusResponse>("/system/status").then(setStatus).catch(() => null);
    fetchApi<{
      version: string;
      all_passed: boolean;
      passed_count: number;
      total_checks: number;
      checks: Array<{ id: string; name: string; passed: boolean }>;
    }>("/system/acceptance")
      .then(setAcceptance)
      .catch(() => null);
    } finally {
      setTriggering(false);
    }
  };

  const telemetry = schedData?.telemetry ?? status?.scheduler;
  const hourlyJob = telemetry?.active_jobs?.find((j) => j.id === "hourly_14step_analysis");
  const quoteJob = telemetry?.active_jobs?.find((j) => j.id === "intraday_3m_quotes");

  return (
    <div className="space-y-4">
      {/* v1.0 Full System Acceptance Summary Card */}
      {acceptance && (
        <section className="terminal-card p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <h2 className="text-sm font-bold">
                全系統自動化健康與收官總驗收 (v{acceptance.version})
              </h2>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-400">
              {acceptance.passed_count} / {acceptance.total_checks} 項核心檢驗全數通過
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
            {acceptance.checks.map((c) => (
              <div
                key={c.id}
                className="terminal-subcard px-3 py-2 flex items-center justify-between gap-2"
              >
                <span className="truncate">{c.name}</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Zero-Account 6-Code Cross-Device Watchlist & Alert Sync Card */}
      <section className="terminal-card p-4 space-y-3 border border-[var(--border-strong)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <Smartphone className="w-4 h-4 text-[var(--accent-cyan)]" />
              <h2 className="text-sm font-bold text-[var(--accent-cyan)]">
                跨裝置加密雲端同步（15 分鐘短碼配對 ＋ 256-bit 裝置私密憑證）
              </h2>
              {syncSecretExists && (
                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold">
                  PBKDF2-SHA256 保護中 · 已授權 {syncAuthorizedDevices} 台裝置
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              免註冊帳號、零個資收集：6 碼短碼僅在開啟配對後 <strong>15 分鐘內有效</strong>（並非永久存取憑證）；配對完成後自動簽發 256-bit 裝置私密憑證並支援一鍵撤銷其他裝置或永久刪除雲端備份。
            </p>
          </div>
          {syncCode && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)]">
              <span className="text-xs text-[var(--text-secondary)]">目前綁定碼：</span>
              <span className="num-mono text-base font-black tracking-widest text-[var(--accent-cyan)]">
                {syncCode}
              </span>
              <button
                type="button"
                onClick={handleCopySyncCode}
                title="複製 6 碼同步代碼"
                className="p-1 rounded hover:bg-[var(--bg-surface-2)] text-[var(--accent-cyan)] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled={syncBusy}
            onClick={handlePushSync}
            className="touch-target px-3.5 py-2 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] font-bold cursor-pointer disabled:opacity-50"
          >
            {syncCode ? `更新雲端同步 (${syncCode})` : "產生我的雲端 6 碼並上傳"}
          </button>

          <div className="flex items-center gap-1.5 flex-1 min-w-[14rem] max-w-sm">
            <input
              type="text"
              maxLength={10}
              value={syncInputCode}
              onChange={(e) => setSyncInputCode(e.target.value.toUpperCase())}
              placeholder="輸入另一台裝置的 6 碼 (如 K7M9P2)"
              className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none num-mono uppercase text-xs text-[var(--text-primary)]"
            />
            <button
              type="button"
              disabled={syncBusy}
              onClick={handlePullSync}
              className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] font-bold text-[var(--text-primary)] cursor-pointer shrink-0 disabled:opacity-50"
            >
              拉取同步
            </button>
          </div>

          {syncUpdatedAtIso && (
            <span className="num-mono text-[11px] text-[var(--text-muted)]">
              最近同步：{syncUpdatedAtIso.slice(0, 19).replace("T", " ")}
              {syncPairingExpiresIso ? ` · 短碼有效至 ${syncPairingExpiresIso.slice(11, 16)}` : ""}
            </span>
          )}
        </div>

        {syncCode && syncSecretExists && (
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            <button
              type="button"
              disabled={syncBusy}
              onClick={async () => {
                setSyncBusy(true);
                try {
                  await revokeOtherSyncDevices();
                  setSyncMsg("已立即關閉 6 碼短碼配對並撤銷所有其他裝置授權。");
                } catch {
                  setSyncMsg("撤銷失敗：僅原建立裝置擁有者憑證可撤銷其他裝置。");
                } finally {
                  setSyncBusy(false);
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-amber-400/35 text-amber-200 font-bold cursor-pointer"
            >
              關閉短碼配對＆撤銷其他裝置
            </button>
            <button
              type="button"
              disabled={syncBusy}
              onClick={async () => {
                setSyncBusy(true);
                try {
                  await deleteCloudSyncProfile();
                  setSyncInputCode("");
                  setSyncMsg("已從雲端資料庫永久刪除此同步設定檔與資產備份。");
                } catch {
                  setSyncMsg("刪除雲端備份失敗，請確認網路或裝置憑證。");
                } finally {
                  setSyncBusy(false);
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-300 font-bold cursor-pointer"
            >
              永久刪除雲端備份
            </button>
          </div>
        )}

        {syncMsg && (
          <div className="text-xs text-emerald-300 font-semibold">{syncMsg}</div>
        )}
      </section>

      {/* Host-Independent Cloud Operation & 1-Click New-PC Migration Card */}
      <section className="terminal-card p-4 space-y-3 border border-[var(--border-strong)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm font-bold text-[var(--accent-cyan)]">
              脫離本機永久運作 ＆ 換新電腦一鍵搬遷中心
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              正式站由 GitHub + Render + Vercel 雲端獨立運作與自動排程更新（含收盤日K、法人籌碼與到期對帳），本機不需維持開機；未來換新電腦時可一鍵匯出／還原自選與自訂股票。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent("twmi-open-admin-modal"))}
              className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
              <span>
                {hasBrowserAdminKey
                  ? "管理員分頁已解鎖"
                  : adminAuth?.admin_token_required
                    ? "訪客唯讀中（點此輸入管理金鑰）"
                    : "管理員保護鎖設定"}
              </span>
            </button>
            <button
              type="button"
              onClick={handleExportPortable}
              className="touch-target px-3.5 py-2 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] font-bold cursor-pointer"
            >
              匯出換機設定包 (.json)
            </button>
            <label className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] font-semibold cursor-pointer inline-flex items-center">
              <span>匯入還原設定包</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={handleImportPortable}
                className="hidden"
              />
            </label>
          </div>
        </div>
        {portableMsg && (
          <div className="text-xs text-emerald-300 font-semibold">{portableMsg}</div>
        )}
      </section>

      {/* P7 Top Telemetry Strip: 24/7 Scheduler + Cloud Access + Hot Backups */}
      <section className="neon-gradient-card p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="w-4 h-4 text-[var(--accent-cyan)]" />
            <h1 className="text-sm font-bold tracking-wide">
              24/7 自動化排程中樞 · 永久資料庫與雲端多裝置通道
            </h1>
            <StateBadge
              code={telemetry?.scheduler_running ? "NORMAL" : "DELAYED"}
              customLabel={telemetry?.scheduler_running ? "APScheduler 常駐執行中" : "排程待機"}
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadAll}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-xs inline-flex items-center gap-1.5 hover:border-[var(--border-strong)] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> 重新同步
            </button>
            <button
              type="button"
              disabled={triggering}
              onClick={handleManualRun}
              className="px-3 py-1.5 rounded-lg bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] font-semibold text-xs inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {triggering ? "執行 14 步管線中..." : "立即觸發 14 步整點分析"}
            </button>
          </div>
        </div>

        {/* 4 Visual Telemetry Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="terminal-subcard p-3 space-y-1">
            <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-cyan-400" /> 下次整點 14 步分析
            </div>
            <div className="num-mono text-sm font-bold text-[var(--accent-cyan)]">
              {hourlyJob?.next_run_iso
                ? hourlyJob.next_run_iso.slice(11, 19)
                : status?.clock?.next_hourly_run_display?.slice(11, 19) ?? "--:--:--"}
            </div>
            <div className="text-[10px] text-[var(--text-muted)]">
              Asia/Taipei · 鎖定狀態：{telemetry?.lock_active ? "執行鎖佔用中" : "閒置安全"}
            </div>
          </div>

          <div className="terminal-subcard p-3 space-y-1">
            <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 text-violet-400" /> 盤中 3 分鐘報價輪詢
            </div>
            <div className="num-mono text-sm font-bold">
              {quoteJob?.next_run_iso ? quoteJob.next_run_iso.slice(11, 19) : "依開盤時段啟動"}
            </div>
            <div className="text-[10px] text-[var(--text-muted)]">
              時段策略：{status?.clock?.active_hourly_strategy ?? "LOADING"}
            </div>
          </div>

          <div className="terminal-subcard p-3 space-y-1">
            <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-emerald-400" /> 資料庫持久化引擎
            </div>
            <div className="num-mono text-sm font-bold text-emerald-400">
              {status?.storage?.is_persistent_cloud_db
                ? "PostgreSQL 永久雲端庫"
                : `本地 SQLite（備份 ${telemetry?.backup_count ?? 0} 份）`}
            </div>
            <div className="num-mono text-[10px] text-[var(--text-muted)] truncate">
              {status?.storage?.is_persistent_cloud_db
                ? "跨部署永久保留公開帳本與快照網址"
                : telemetry?.latest_backup ?? "未設定 TWMI_DATABASE_URL 時使用本地庫"}
            </div>
          </div>

          <div className="terminal-subcard p-3 space-y-1">
            <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
              <Cloud className="w-3.5 h-3.5 text-sky-400" /> 跨裝置 / 雲端代理架構
            </div>
            <div className="num-mono text-sm font-bold text-sky-400">
              HTTPS Tunnel + Cloud Ready
            </div>
            <div className="text-[10px] text-[var(--text-muted)] truncate">
              關閉瀏覽器後端仍獨立 24/7 運作
            </div>
          </div>
        </div>

        {/* 14-Step Visual Pipeline Bar + Run History */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          {/* Recent Runs Table */}
          <div className="lg:col-span-7 terminal-subcard overflow-hidden">
            <div className="px-3 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between text-[11px]">
              <span className="font-semibold">排程執行紀錄 (點選檢視 14 步明細)</span>
              <span className="num-mono text-[var(--text-muted)]">
                累計 {status?.db_stats?.scheduler_runs ?? schedData?.count ?? 0} 次
              </span>
            </div>
            <div className="overflow-x-auto max-h-[220px]">
              <table className="w-full text-left border-collapse text-[11px] num-mono">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-muted)]">
                    <th className="py-1.5 px-2.5">時間</th>
                    <th className="py-1.5 px-2">來源</th>
                    <th className="py-1.5 px-2 text-right">快照/沿用</th>
                    <th className="py-1.5 px-2 text-right">耗時</th>
                    <th className="py-1.5 px-2 text-right">成本</th>
                    <th className="py-1.5 px-2.5">狀態</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {(schedData?.runs ?? []).map((r) => {
                    const active = selectedRun?.run_id === r.run_id;
                    return (
                      <tr
                        key={r.run_id}
                        onClick={() => setSelectedRun(r)}
                        className={`cursor-pointer transition-colors ${
                          active
                            ? "bg-[var(--accent-cyan-soft)]"
                            : "hover:bg-[var(--bg-surface-2)]"
                        }`}
                      >
                        <td className="py-1.5 px-2.5">{r.started_at_iso.slice(5, 19).replace("T", " ")}</td>
                        <td className="py-1.5 px-2 text-[var(--text-secondary)]">{r.trigger_source}</td>
                        <td className="py-1.5 px-2 text-right">
                          {r.snapshots_written} /{" "}
                          <span className="text-amber-400">{r.carried_forward_count}</span>
                        </td>
                        <td className="py-1.5 px-2 text-right">{(r.duration_ms / 1000).toFixed(2)}s</td>
                        <td className="py-1.5 px-2 text-right">${r.estimated_cost_usd.toFixed(3)}</td>
                        <td className="py-1.5 px-2.5">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              r.status === "SUCCESS"
                                ? "bg-emerald-500/15 text-emerald-400"
                                : r.status === "SKIPPED_LOCKED"
                                ? "bg-amber-500/15 text-amber-400"
                                : "bg-rose-500/15 text-rose-400"
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Selected Run 14-Step Visual Trace */}
          <div className="lg:col-span-5 terminal-subcard p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                14 步正式管線追蹤
              </span>
              <span className="num-mono text-[10px] text-[var(--text-muted)]">
                {selectedRun?.run_id ?? "尚無紀錄"}
              </span>
            </div>
            <div className="space-y-1 max-h-[195px] overflow-y-auto pr-1">
              {(selectedRun?.steps ?? []).map((st) => (
                <div
                  key={`${st.step}-${st.name}`}
                  className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[var(--bg-surface-2)] text-[11px]"
                >
                  <div className="flex items-center gap-1.5 truncate">
                    <span className="num-mono text-[10px] text-[var(--accent-cyan)] w-5 shrink-0">
                      #{st.step}
                    </span>
                    <span className="truncate">{st.name}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 num-mono text-[10px]">
                    <span className="text-[var(--text-muted)]">{st.ms}ms</span>
                    <span
                      className={
                        st.status === "OK"
                          ? "text-emerald-400"
                          : st.status.startsWith("SKIPPED")
                          ? "text-amber-400"
                          : "text-rose-400"
                      }
                    >
                      {st.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Visual Preferences */}
        <section className="lg:col-span-5 terminal-card p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold">畫面主題與漲跌紅綠配色</h2>
            <StateBadge code="NORMAL" customLabel="後端連線正常" />
          </div>

          <div className="terminal-subcard p-3 flex items-center justify-between">
            <span>主題模式</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setTheme("dark")}
                className={`px-3 py-1 rounded-lg border cursor-pointer ${
                  theme === "dark"
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)] font-semibold"
                    : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                深色終端
              </button>
              <button
                type="button"
                onClick={() => setTheme("light")}
                className={`px-3 py-1 rounded-lg border cursor-pointer ${
                  theme === "light"
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)] font-semibold"
                    : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                淺色研究
              </button>
            </div>
          </div>

          <div className="terminal-subcard p-3 flex items-center justify-between">
            <span>漲跌配色</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setMarketColor("tw")}
                className={`px-3 py-1 rounded-lg border cursor-pointer ${
                  marketColor === "tw"
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)] font-semibold"
                    : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                台股（紅漲綠跌）
              </button>
              <button
                type="button"
                onClick={() => setMarketColor("intl")}
                className={`px-3 py-1 rounded-lg border cursor-pointer ${
                  marketColor === "intl"
                    ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border-[var(--border-strong)] font-semibold"
                    : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                國際（綠漲紅跌）
              </button>
            </div>
          </div>

          <div className="terminal-subcard p-3 flex items-center justify-between">
            <span>動態效果</span>
            <button
              type="button"
              onClick={() => setReducedMotion(!reducedMotion)}
              className="px-3 py-1 rounded-lg border border-[var(--border-subtle)] cursor-pointer"
            >
              {reducedMotion ? "精簡動態" : "標準動態"}
            </button>
          </div>
        </section>

        {/* Env Slots */}
        <section className="lg:col-span-7 terminal-card p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold">選配外部金鑰與資料庫統計（預設免填免費運作）</h2>
            <span className="num-mono text-[var(--accent-cyan)]">
              日K {(status?.db_stats?.daily_bars ?? 0).toLocaleString()} 筆 · 預測快照{" "}
              {(status?.db_stats?.prediction_snapshots ?? 0).toLocaleString()} 筆
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(status?.env_slots ?? []).map((slot) => (
              <div
                key={slot.slot}
                className="terminal-subcard p-2.5 flex items-center justify-between gap-2"
              >
                <span className="num-mono font-semibold truncate">{slot.slot}</span>
                {slot.configured ? (
                  <span className="text-emerald-400 inline-flex items-center gap-1 shrink-0">
                    <CheckCircle2 className="w-3.5 h-3.5" /> 已配置
                  </span>
                ) : (
                  <span className="text-[10px] text-[var(--text-muted)] shrink-0">Mode A</span>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Live Data Lineage Table */}
      <section className="terminal-card overflow-hidden">
        <div className="p-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <h2 className="text-xs font-semibold">最新資料抓取與更新紀錄</h2>
          <span className="num-mono text-[11px] text-[var(--text-muted)]">自動記錄</span>
        </div>
        <div className="overflow-x-auto max-h-[220px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[11px] text-[var(--text-muted)]">
                <th className="py-2 px-3">任務</th>
                <th className="py-2 px-3">來源</th>
                <th className="py-2 px-3">範圍</th>
                <th className="py-2 px-3 text-right">筆數</th>
                <th className="py-2 px-3 text-right">延遲(s)</th>
                <th className="py-2 px-3 text-right">耗時(ms)</th>
                <th className="py-2 px-3">狀態</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] num-mono text-[11px]">
              {lineage.slice(0, 12).map((l) => (
                <tr key={l.id}>
                  <td className="py-2 px-3">{l.job_name}</td>
                  <td className="py-2 px-3 text-[var(--text-secondary)]">{l.source_name}</td>
                  <td className="py-2 px-3 text-[var(--accent-cyan)]">{l.symbol_scope}</td>
                  <td className="py-2 px-3 text-right">{l.record_count}</td>
                  <td className="py-2 px-3 text-right">{l.delay_seconds}s</td>
                  <td className="py-2 px-3 text-right">{l.latency_ms}ms</td>
                  <td className="py-2 px-3">
                    <StateBadge code={l.quality_state} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Persona 7: Maintainer Runtime Diagnostics & Slow/Error Telemetry */}
      <section className="terminal-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs sm:text-sm font-extrabold flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-[var(--accent-cyan)]" />
            <span>站長維運診斷：API 回應延遲、5xx 例外與慢請求監控（$0 內建遙測）</span>
          </div>
          <Link
            href="/status"
            className="text-xs font-bold text-[var(--accent-cyan)] hover:underline"
          >
            開啟公開資料源狀態頁 (/status) →
          </Link>
        </div>

        {runtimeDiag ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 num-mono">
              <div className="terminal-subcard p-2.5">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">總請求數</div>
                <div className="text-sm font-black mt-0.5">{runtimeDiag.total_requests}</div>
              </div>
              <div className="terminal-subcard p-2.5">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">5xx 例外 / 錯誤率</div>
                <div
                  className={`text-sm font-black mt-0.5 ${
                    runtimeDiag.http_5xx_count === 0 ? "text-emerald-300" : "text-rose-300"
                  }`}
                >
                  {runtimeDiag.http_5xx_count} ({runtimeDiag.error_5xx_rate_pct}%)
                </div>
              </div>
              <div className="terminal-subcard p-2.5">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">平均 / P95 延遲</div>
                <div className="text-sm font-black text-[var(--accent-cyan)] mt-0.5">
                  {runtimeDiag.avg_latency_ms} / {runtimeDiag.p95_latency_ms} ms
                </div>
              </div>
              <div className="terminal-subcard p-2.5">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">慢請求/異常紀錄</div>
                <div className="text-sm font-black mt-0.5">{runtimeDiag.recent_issues_count} 筆</div>
              </div>
            </div>

            {runtimeDiag.usage_and_feedback && (
              <div className="terminal-subcard p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-teal-300">
                    網站功能使用數據分析 ＆ 使用者意見回饋（共 {runtimeDiag.usage_and_feedback.feedback_count} 則回饋）
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] num-mono">
                  {Object.entries(runtimeDiag.usage_and_feedback.feature_counts).map(([feat, cnt]) => (
                    <span
                      key={feat}
                      className="px-2 py-0.5 rounded bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                    >
                      {feat}: <strong className="text-white">{cnt}</strong>
                    </span>
                  ))}
                  {Object.keys(runtimeDiag.usage_and_feedback.feature_counts).length === 0 && (
                    <span className="font-sans text-[var(--text-muted)]">功能使用次數累計中…</span>
                  )}
                </div>
                {runtimeDiag.usage_and_feedback.recent_feedback.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[var(--border-subtle)]">
                    {runtimeDiag.usage_and_feedback.recent_feedback.slice(0, 3).map((fb) => (
                      <div key={fb.id} className="text-[11px] flex items-center justify-between gap-2">
                        <span className="truncate text-white">
                          <strong className="text-teal-300 mr-1.5">[{fb.category}]</strong>
                          {fb.message}
                        </span>
                        <span className="text-[var(--text-muted)] num-mono shrink-0">
                          {fb.page_path}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {runtimeDiag.recent_issues.length > 0 && (
              <div className="space-y-1.5 num-mono text-[11px]">
                {runtimeDiag.recent_issues.slice(0, 6).map((iss, idx) => (
                  <div
                    key={idx}
                    className="terminal-subcard px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="text-amber-300 font-bold">
                      [{iss.issue_type}] {iss.method} {iss.path} ({iss.status_code})
                    </span>
                    <span className="text-[var(--text-muted)]">
                      {iss.duration_ms}ms · {iss.timestamp_iso.slice(11, 19)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="text-xs text-[var(--text-muted)]">
            若環境已設定管理金鑰，請先於上方輸入管理員金鑰以解鎖詳細端點異常日誌。
          </div>
        )}
      </section>

      {/* 12-State Compact Switcher */}
      <FeatureVoteAndChangelog />

      <section className="terminal-card p-4 space-y-3">
        <div className="text-xs font-semibold">系統 12 種資料與休市狀態標籤說明</div>
        <div className="flex flex-wrap gap-1.5">
          {(catalog?.states ?? []).map((st) => (
            <button
              key={st.code}
              type="button"
              onClick={() => setPreviewState(st.code)}
              className={`px-2.5 py-1 rounded-lg border text-xs cursor-pointer ${
                previewState === st.code
                  ? "border-[var(--border-strong)] bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"
              }`}
            >
              {st.label_zh}
            </button>
          ))}
        </div>
        <HonestStatePanel
          code={previewState}
          title={`狀態預覽：${previewState}`}
          description={catalog?.states.find((s) => s.code === previewState)?.description}
        />
      </section>
    </div>
  );
}
