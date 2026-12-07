"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  fetchApi,
  type CloudSyncPullResponse,
  type CloudSyncPushResponse,
  type WatchlistAlertItem,
} from "@/lib/api";

export type ThemeMode = "dark" | "light";
export type MarketColorMode = "tw" | "intl";

export interface AlertPreferences {
  frequency: "HOURLY" | "TRADING_ONLY" | "DAILY_BRIEF";
  minSeverity: "HIGH" | "MEDIUM" | "ALL";
  timeWindow: "ALL_DAY" | "MARKET_HOURS";
  mutedKeys: string[];
  browserNotifyEnabled?: boolean;
}

const NOTIFIED_KEYS_STORAGE = "twmi_notified_alert_keys";

export function dispatchBrowserAlertNotifications(
  alerts: WatchlistAlertItem[],
  prefs: AlertPreferences,
  onNavigate?: (url: string) => void
): number {
  if (typeof window === "undefined" || typeof Notification === "undefined") return 0;
  if (!prefs.browserNotifyEnabled || Notification.permission !== "granted") return 0;

  if (prefs.timeWindow === "MARKET_HOURS") {
    const taipeiNow = new Date(
      new Date().toLocaleString("en-US", { timeZone: "Asia/Taipei" })
    );
    const mins = taipeiNow.getHours() * 60 + taipeiNow.getMinutes();
    if (mins < 8 * 60 + 30 || mins > 14 * 60 + 30) return 0;
  }

  let seen: string[] = [];
  try {
    const raw = window.localStorage.getItem(NOTIFIED_KEYS_STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) seen = parsed;
    }
  } catch {
    seen = [];
  }

  const seenSet = new Set(seen);
  let fired = 0;

  for (const al of alerts) {
    if (prefs.mutedKeys.includes(al.dedupe_key)) continue;
    if (prefs.minSeverity === "HIGH" && al.severity !== "HIGH") continue;
    if (prefs.minSeverity === "MEDIUM" && al.severity === "LOW") continue;
    if (seenSet.has(al.dedupe_key)) continue;

    try {
      const n = new Notification(`[${al.alert_type_zh}] ${al.symbol} ${al.headline_zh}`, {
        body: al.detail_zh,
        tag: al.dedupe_key,
      });
      n.onclick = () => {
        window.focus();
        if (onNavigate && al.curr_snapshot_url) {
          onNavigate(al.curr_snapshot_url);
        }
        n.close();
      };
      seenSet.add(al.dedupe_key);
      seen.push(al.dedupe_key);
      fired += 1;
      if (fired >= 3) break; // Cap burst at 3 per poll cycle so user is never overwhelmed
    } catch {
      break;
    }
  }

  if (fired > 0) {
    try {
      window.localStorage.setItem(
        NOTIFIED_KEYS_STORAGE,
        JSON.stringify(seen.slice(-150))
      );
    } catch {
      // Ignore quota errors
    }
  }
  return fired;
}

interface TerminalPreferencesValue {
  theme: ThemeMode;
  setTheme: (t: ThemeMode) => void;
  toggleTheme: () => void;
  marketColor: MarketColorMode;
  setMarketColor: (m: MarketColorMode) => void;
  toggleMarketColor: () => void;
  reducedMotion: boolean;
  setReducedMotion: (r: boolean) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (c: boolean) => void;
  watchlist: string[];
  toggleWatchlist: (symbol: string) => void;
  lastVisitedIso: string | null;
  markVisitedNow: () => void;
  alertPrefs: AlertPreferences;
  setAlertPrefs: (prefs: AlertPreferences) => void;
  alertsDrawerOpen: boolean;
  setAlertsDrawerOpen: (open: boolean) => void;
  aiDrawerOpen: boolean;
  setAiDrawerOpen: (open: boolean) => void;
  aiInitialPrompt: string | null;
  openAiWithPrompt: (prompt: string) => void;
  clearAiInitialPrompt: () => void;
  syncCode: string | null;
  syncUpdatedAtIso: string | null;
  pushCloudSync: (explicitCode?: string) => Promise<CloudSyncPushResponse>;
  pullCloudSync: (code: string) => Promise<CloudSyncPullResponse>;
}

const TerminalPreferencesContext = createContext<TerminalPreferencesValue | null>(null);

const DEFAULT_WATCHLIST = ["0050", "006208", "2330", "00981A", "00631L"];
const DEFAULT_ALERT_PREFS: AlertPreferences = {
  frequency: "HOURLY",
  minSeverity: "MEDIUM",
  timeWindow: "ALL_DAY",
  mutedKeys: [],
  browserNotifyEnabled: false,
};

export function TerminalPreferencesProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>("dark");
  const [marketColor, setMarketColorState] = useState<MarketColorMode>("tw");
  const [reducedMotion, setReducedMotionState] = useState<boolean>(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [watchlist, setWatchlist] = useState<string[]>(DEFAULT_WATCHLIST);
  const [lastVisitedIso, setLastVisitedIso] = useState<string | null>(null);
  const [alertPrefs, setAlertPrefsState] = useState<AlertPreferences>(DEFAULT_ALERT_PREFS);
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState<boolean>(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState<boolean>(false);
  const [aiInitialPrompt, setAiInitialPrompt] = useState<string | null>(null);
  const [syncCode, setSyncCode] = useState<string | null>(null);
  const [syncUpdatedAtIso, setSyncUpdatedAtIso] = useState<string | null>(null);

  const openAiWithPrompt = (prompt: string) => {
    setAiInitialPrompt(prompt);
    setAiDrawerOpen(true);
  };

  const clearAiInitialPrompt = () => setAiInitialPrompt(null);

  const markVisitedNow = () => {
    const nowIso = new Date().toISOString();
    setLastVisitedIso(nowIso);
    try {
      localStorage.setItem("twmi_last_visited_iso", nowIso);
    } catch {
      // Ignore
    }
  };

  const setAlertPrefs = (prefs: AlertPreferences) => {
    setAlertPrefsState(prefs);
    try {
      localStorage.setItem("twmi_alert_prefs", JSON.stringify(prefs));
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem("twmi_theme") as ThemeMode | null;
      const savedColor = localStorage.getItem("twmi_mkt_color") as MarketColorMode | null;
      const savedMotion = localStorage.getItem("twmi_reduced_motion");
      const savedWatch = localStorage.getItem("twmi_watchlist");
      const savedLastVisit = localStorage.getItem("twmi_last_visited_iso");
      const savedAlerts = localStorage.getItem("twmi_alert_prefs");

      if (savedTheme === "dark" || savedTheme === "light") setThemeState(savedTheme);
      if (savedColor === "tw" || savedColor === "intl") setMarketColorState(savedColor);
      if (savedMotion === "true") setReducedMotionState(true);
      if (savedWatch) {
        const parsed = JSON.parse(savedWatch);
        if (Array.isArray(parsed)) setWatchlist(parsed);
      }
      if (savedLastVisit) {
        setLastVisitedIso(savedLastVisit);
      } else {
        // Default first-visit anchor 2 hours earlier so returning diff works out of the box
        const initAnchor = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
        setLastVisitedIso(initAnchor);
        localStorage.setItem("twmi_last_visited_iso", initAnchor);
      }
      if (savedAlerts) {
        const parsedA = JSON.parse(savedAlerts) as Partial<AlertPreferences>;
        setAlertPrefsState({ ...DEFAULT_ALERT_PREFS, ...parsedA });
      }
      const savedSyncCode = localStorage.getItem("twmi_sync_code");
      const savedSyncUpdated = localStorage.getItem("twmi_sync_updated_at");
      if (savedSyncCode) setSyncCode(savedSyncCode);
      if (savedSyncUpdated) setSyncUpdatedAtIso(savedSyncUpdated);
    } catch {
      // Ignore localStorage access errors in restricted contexts
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", theme);
    root.setAttribute("data-market-color", marketColor);
    root.setAttribute("data-motion", reducedMotion ? "reduced" : "full");
    try {
      localStorage.setItem("twmi_theme", theme);
      localStorage.setItem("twmi_mkt_color", marketColor);
      localStorage.setItem("twmi_reduced_motion", String(reducedMotion));
      localStorage.setItem("twmi_watchlist", JSON.stringify(watchlist));
    } catch {
      // Ignore
    }
  }, [theme, marketColor, reducedMotion, watchlist]);

  const toggleWatchlist = (symbol: string) => {
    const sym = symbol.toUpperCase();
    setWatchlist((prev) =>
      prev.includes(sym) ? prev.filter((item) => item !== sym) : [...prev, sym]
    );
  };

  const pushCloudSync = useCallback(
    async (explicitCode?: string): Promise<CloudSyncPushResponse> => {
      const codeToUse = (explicitCode ?? syncCode ?? "").trim().toUpperCase() || undefined;
      const res = await fetchApi<CloudSyncPushResponse>("/sync/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sync_code: codeToUse,
          watchlist,
          alert_prefs: alertPrefs,
          last_visited_iso: lastVisitedIso,
        }),
      });
      setSyncCode(res.sync_code);
      setSyncUpdatedAtIso(res.updated_at_iso);
      try {
        localStorage.setItem("twmi_sync_code", res.sync_code);
        localStorage.setItem("twmi_sync_updated_at", res.updated_at_iso);
      } catch {
        // Ignore
      }
      return res;
    },
    [syncCode, watchlist, alertPrefs, lastVisitedIso]
  );

  const pullCloudSync = useCallback(async (rawCode: string): Promise<CloudSyncPullResponse> => {
    const clean = rawCode.trim().toUpperCase();
    if (!clean) throw new Error("請輸入 6 碼同步代碼");
    const res = await fetchApi<CloudSyncPullResponse>(
      `/sync/pull/${encodeURIComponent(clean)}`
    );
    if (Array.isArray(res.watchlist) && res.watchlist.length > 0) {
      setWatchlist(res.watchlist);
      try {
        localStorage.setItem("twmi_watchlist", JSON.stringify(res.watchlist));
      } catch {
        // Ignore
      }
    }
    if (res.alert_prefs && typeof res.alert_prefs === "object") {
      const merged = { ...DEFAULT_ALERT_PREFS, ...(res.alert_prefs as Partial<AlertPreferences>) };
      setAlertPrefsState(merged);
      try {
        localStorage.setItem("twmi_alert_prefs", JSON.stringify(merged));
      } catch {
        // Ignore
      }
    }
    if (res.last_visited_iso) {
      setLastVisitedIso(res.last_visited_iso);
      try {
        localStorage.setItem("twmi_last_visited_iso", res.last_visited_iso);
      } catch {
        // Ignore
      }
    }
    setSyncCode(res.sync_code);
    setSyncUpdatedAtIso(res.updated_at_iso);
    try {
      localStorage.setItem("twmi_sync_code", res.sync_code);
      localStorage.setItem("twmi_sync_updated_at", res.updated_at_iso);
    } catch {
      // Ignore
    }
    return res;
  }, []);

  return (
    <TerminalPreferencesContext.Provider
      value={{
        theme,
        setTheme: setThemeState,
        toggleTheme: () => setThemeState((p) => (p === "dark" ? "light" : "dark")),
        marketColor,
        setMarketColor: setMarketColorState,
        toggleMarketColor: () => setMarketColorState((p) => (p === "tw" ? "intl" : "tw")),
        reducedMotion,
        setReducedMotion: setReducedMotionState,
        sidebarCollapsed,
        setSidebarCollapsed,
        watchlist,
        toggleWatchlist,
        lastVisitedIso,
        markVisitedNow,
        alertPrefs,
        setAlertPrefs,
        alertsDrawerOpen,
        setAlertsDrawerOpen,
        aiDrawerOpen,
        setAiDrawerOpen,
        aiInitialPrompt,
        openAiWithPrompt,
        clearAiInitialPrompt,
        syncCode,
        syncUpdatedAtIso,
        pushCloudSync,
        pullCloudSync,
      }}
    >
      {children}
    </TerminalPreferencesContext.Provider>
  );
}

export function useTerminalPreferences() {
  const ctx = useContext(TerminalPreferencesContext);
  if (!ctx) {
    throw new Error("useTerminalPreferences must be used within TerminalPreferencesProvider");
  }
  return ctx;
}
