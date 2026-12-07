"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, BellRing, CheckCheck, ExternalLink, Settings2, X } from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type WatchlistChangesResponse,
} from "@/lib/api";
import {
  dispatchBrowserAlertNotifications,
  useTerminalPreferences,
} from "@/context/TerminalPreferencesContext";

export function AlertsDrawer() {
  const {
    watchlist,
    lastVisitedIso,
    markVisitedNow,
    alertPrefs,
    setAlertPrefs,
    alertsDrawerOpen,
    setAlertsDrawerOpen,
  } = useTerminalPreferences();

  const router = useRouter();
  const [data, setData] = useState<WatchlistChangesResponse | null>(null);
  const [compareTab, setCompareTab] = useState<"batch" | "visit">("batch");
  const [showPrefs, setShowPrefs] = useState(false);
  const [notifyStatusMsg, setNotifyStatusMsg] = useState<string | null>(null);

  const symKey = (watchlist.length ? watchlist : ["0050", "006208", "2330"]).join(",");

  useEffect(() => {
    if (!alertsDrawerOpen) return;
    const cacheKey = `wl_changes:${symKey}`;
    const cached = readSwrCache<WatchlistChangesResponse>(cacheKey, 120_000);
    if (cached) setData(cached);

    const qs = new URLSearchParams({
      symbols: symKey,
      horizon: "5D",
    });
    if (lastVisitedIso) qs.set("since_iso", lastVisitedIso);

    fetchApi<WatchlistChangesResponse>(`/watchlist/changes?${qs.toString()}`)
      .then((res) => {
        setData(res);
        writeSwrCache(cacheKey, res);
        dispatchBrowserAlertNotifications(res.alerts ?? [], alertPrefs, (url) => {
          setAlertsDrawerOpen(false);
          router.push(url);
        });
      })
      .catch(() => null);
  }, [alertsDrawerOpen, symKey, lastVisitedIso, alertPrefs, router, setAlertsDrawerOpen]);

  const handleToggleBrowserNotify = async () => {
    if (typeof window === "undefined" || typeof Notification === "undefined") {
      setNotifyStatusMsg("此瀏覽器環境不支援原生桌面／系統推播通知");
      return;
    }
    if (alertPrefs.browserNotifyEnabled) {
      setAlertPrefs({ ...alertPrefs, browserNotifyEnabled: false });
      setNotifyStatusMsg("已關閉瀏覽器主動推播通知");
      return;
    }
    const perm =
      Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();
    if (perm === "granted") {
      setAlertPrefs({ ...alertPrefs, browserNotifyEnabled: true });
      setNotifyStatusMsg("已啟用瀏覽器主動推播（方向轉變／區間擴張／重大事件將自動提醒，絕不重複轟炸）");
    } else {
      setNotifyStatusMsg("瀏覽器通知權限被拒，請於網址列鎖頭開啟通知權限後再試");
    }
  };

  const handleSendTestNotification = () => {
    if (typeof window === "undefined" || typeof Notification === "undefined") {
      setNotifyStatusMsg("此瀏覽器不支援原生 Notification API");
      return;
    }
    if (Notification.permission !== "granted") {
      setNotifyStatusMsg("請先點擊左側「啟用瀏覽器主動推播」授權通知權限");
      return;
    }
    try {
      const n = new Notification("[TW Market Intelligence] 主動推播連線正常", {
        body: `自選追蹤 ${watchlist.length} 檔（${symKey}）背景整點異動監測中，點擊可開啟預測帳本。`,
        tag: "twmi-test-notification",
      });
      n.onclick = () => {
        window.focus();
        setAlertsDrawerOpen(false);
        router.push("/forecast");
        n.close();
      };
      setNotifyStatusMsg("已發送測試桌面／手機推播通知！");
    } catch {
      setNotifyStatusMsg("此裝置需先加入主畫面或開啟系統通知設定");
    }
  };

  const filteredAlerts = useMemo(() => {
    const raw = data?.alerts ?? [];
    return raw.filter((a) => {
      if (alertPrefs.mutedKeys.includes(a.dedupe_key)) return false;
      if (alertPrefs.minSeverity === "HIGH" && a.severity !== "HIGH") return false;
      if (alertPrefs.minSeverity === "MEDIUM" && a.severity === "LOW") return false;
      return true;
    });
  }, [data, alertPrefs]);

  if (!alertsDrawerOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-xs"
        onClick={() => setAlertsDrawerOpen(false)}
      />
      <aside
        aria-label="自選變化與站內提醒中心"
        className="relative z-10 w-full max-w-md h-full bg-[var(--bg-surface-1)] border-l border-[var(--border-strong)] flex flex-col shadow-2xl"
      >
        {/* Header */}
        <div className="p-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[var(--accent-cyan)]" />
            <h2 className="text-sm font-extrabold">自選變化摘要與站內提醒</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowPrefs((v) => !v)}
              title="提醒頻率與重要度設定"
              className={`touch-target p-2 rounded-lg border cursor-pointer ${
                showPrefs
                  ? "border-[var(--border-strong)] text-[var(--accent-cyan)] bg-[var(--accent-cyan-soft)]"
                  : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
              }`}
            >
              <Settings2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setAlertsDrawerOpen(false)}
              aria-label="關閉提醒中心"
              className="touch-target p-2 rounded-lg text-[var(--text-secondary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Configurable Alert Preferences Panel (P4) */}
          {showPrefs && (
            <div className="terminal-subcard p-3.5 space-y-2.5 border border-[var(--border-strong)]">
              <div className="font-bold text-[var(--accent-cyan)]">個人站內提醒設定（儲存於本機瀏覽器）</div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">提醒頻率</label>
                  <select
                    value={alertPrefs.frequency}
                    onChange={(e) =>
                      setAlertPrefs({
                        ...alertPrefs,
                        frequency: e.target.value as typeof alertPrefs.frequency,
                      })
                    }
                    className="w-full px-2 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] text-xs"
                  >
                    <option value="HOURLY">每小時整點</option>
                    <option value="TRADING_ONLY">僅盤中變動</option>
                    <option value="DAILY_BRIEF">每日晨報</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">重要度門檻</label>
                  <select
                    value={alertPrefs.minSeverity}
                    onChange={(e) =>
                      setAlertPrefs({
                        ...alertPrefs,
                        minSeverity: e.target.value as typeof alertPrefs.minSeverity,
                      })
                    }
                    className="w-full px-2 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] text-xs"
                  >
                    <option value="HIGH">僅高重要度</option>
                    <option value="MEDIUM">中以上</option>
                    <option value="ALL">全部通知</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">通知時段</label>
                  <select
                    value={alertPrefs.timeWindow}
                    onChange={(e) =>
                      setAlertPrefs({
                        ...alertPrefs,
                        timeWindow: e.target.value as typeof alertPrefs.timeWindow,
                      })
                    }
                    className="w-full px-2 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] text-xs"
                  >
                    <option value="ALL_DAY">全天接收</option>
                    <option value="MARKET_HOURS">08:30–14:30</option>
                  </select>
                </div>
              </div>
              <button
                type="button"
                onClick={() => markVisitedNow()}
                className="w-full py-2 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" /> 標記已查看（更新「距離上次查看」基準時間）
              </button>

              {/* $0 Native Browser Push Notification Controls */}
              <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[var(--text-primary)] inline-flex items-center gap-1">
                    <BellRing className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                    瀏覽器桌面／手機主動通知（$0 原生推播）
                  </span>
                  <span className="text-[10px] num-mono text-[var(--text-muted)]">
                    {alertPrefs.browserNotifyEnabled ? "ON" : "OFF"}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleToggleBrowserNotify}
                    className={`flex-1 py-1.5 px-2.5 rounded-lg font-bold border cursor-pointer transition ${
                      alertPrefs.browserNotifyEnabled
                        ? "bg-emerald-500/15 border-emerald-400/50 text-emerald-300"
                        : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    {alertPrefs.browserNotifyEnabled ? "已啟用主動推播（點擊關閉）" : "啟用瀏覽器主動推播"}
                  </button>
                  <button
                    type="button"
                    onClick={handleSendTestNotification}
                    className="py-1.5 px-2.5 rounded-lg font-semibold bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] cursor-pointer shrink-0"
                  >
                    測試通知
                  </button>
                </div>
                {notifyStatusMsg && (
                  <div className="text-[11px] text-[var(--accent-cyan)] leading-snug">
                    {notifyStatusMsg}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Switcher: 距離上一批更新 vs 距離我上次查看 */}
          <div className="flex items-center gap-1 bg-[var(--bg-surface-2)] p-1 rounded-xl border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => setCompareTab("batch")}
              className={`flex-1 py-2 rounded-lg font-bold cursor-pointer ${
                compareTab === "batch"
                  ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              距離上一批更新
            </button>
            <button
              type="button"
              onClick={() => setCompareTab("visit")}
              className={`flex-1 py-2 rounded-lg font-bold cursor-pointer ${
                compareTab === "visit"
                  ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              距離我上次查看
            </button>
          </div>

          <div className="text-[11px] text-[var(--text-muted)] num-mono">
            {data?.summary_zh ?? "載入自選變化摘要中…"}
          </div>

          {/* Deduplicated In-App Alerts */}
          <div className="space-y-2">
            <div className="font-bold text-[var(--text-primary)]">
              站內提醒（已自動去重：{filteredAlerts.length} 則）
            </div>
            {filteredAlerts.length === 0 ? (
              <div className="terminal-subcard p-3 text-[var(--text-muted)]">
                目前無符合條件的新增警示（方向轉變／區間擴張／失效觸發／重大事件）。
              </div>
            ) : (
              filteredAlerts.map((al) => (
                <div key={al.dedupe_key} className="terminal-subcard p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                        al.severity === "HIGH"
                          ? "bg-rose-500/15 text-rose-300"
                          : "bg-amber-500/15 text-amber-300"
                      }`}
                    >
                      {al.alert_type_zh} · {al.symbol}
                    </span>
                    <span className="num-mono text-[10px] text-[var(--text-muted)]">
                      {al.changed_at_iso.slice(5, 16).replace("T", " ")}
                    </span>
                  </div>
                  <div className="font-bold text-[var(--text-primary)]">{al.headline_zh}</div>
                  <div className="text-[var(--text-secondary)]">{al.detail_zh}</div>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <Link
                      href={al.curr_snapshot_url}
                      onClick={() => setAlertsDrawerOpen(false)}
                      className="text-[var(--accent-cyan)] font-bold hover:underline"
                    >
                      查看最新快照 →
                    </Link>
                    {al.prev_snapshot_url && (
                      <Link
                        href={al.prev_snapshot_url}
                        onClick={() => setAlertsDrawerOpen(false)}
                        className="text-[var(--text-secondary)] hover:underline"
                      >
                        對照舊版
                      </Link>
                    )}
                    {al.source_url && (
                      <a
                        href={al.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-amber-300 inline-flex items-center gap-0.5 hover:underline"
                      >
                        來源 <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Per-Watchlist Ticker Diff Cards */}
          <div className="space-y-2">
            <div className="font-bold text-[var(--text-primary)]">
              自選股逐檔變化（5D 滾動／固定目標日標示）
            </div>
            {(data?.items ?? []).map((it) => {
              const diff = compareTab === "batch" ? it.since_last_batch : it.since_last_visit;
              return (
                <div
                  key={it.symbol}
                  className={`terminal-subcard p-3 space-y-1.5 border ${
                    diff.has_material_change ? "border-[var(--border-strong)]" : "border-[var(--border-subtle)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="num-mono font-extrabold text-[var(--accent-cyan)]">
                      {it.symbol} <em className="not-italic font-sans text-[var(--text-primary)]">{it.name_zh}</em>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                        diff.has_material_change
                          ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                          : "bg-[var(--bg-surface-3)] text-[var(--text-muted)]"
                      }`}
                    >
                      {diff.status_label_zh}
                    </span>
                  </div>
                  <div className="text-[var(--text-secondary)]">{diff.summary_zh}</div>
                  {diff.has_baseline && (
                    <div className="num-mono text-[11px] text-[var(--text-muted)]">
                      {diff.same_target_date
                        ? `固定目標日：${diff.curr_target_time.slice(0, 16)}`
                        : `滾動目標日：${diff.prev_target_time?.slice(0, 10)} → ${diff.curr_target_time.slice(0, 10)}`}
                    </div>
                  )}
                  <div className="flex items-center gap-3 pt-0.5">
                    <Link
                      href={`/snapshot/${encodeURIComponent(diff.curr_public_id)}`}
                      onClick={() => setAlertsDrawerOpen(false)}
                      className="text-[var(--accent-cyan)] font-semibold hover:underline"
                    >
                      新版快照
                    </Link>
                    {diff.prev_public_id && (
                      <Link
                        href={`/snapshot/${encodeURIComponent(diff.prev_public_id)}`}
                        onClick={() => setAlertsDrawerOpen(false)}
                        className="text-[var(--text-secondary)] hover:underline"
                      >
                        舊版快照
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    </div>
  );
}
