"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  fetchApi,
  type CloudSyncPullResponse,
  type CloudSyncPushResponse,
  type HoldingPositionItem,
  type WatchlistAlertItem,
} from "@/lib/api";
import type { LocaleMode, ViewExperienceMode } from "@/lib/i18n";

export type ThemeMode = "dark" | "light";
export type MarketColorMode = "tw" | "intl";

export interface AlertPreferences {
  frequency: "HOURLY" | "TRADING_ONLY" | "DAILY_BRIEF";
  minSeverity: "HIGH" | "MEDIUM" | "ALL";
  timeWindow: "ALL_DAY" | "MARKET_HOURS";
  mutedKeys: string[];
  browserNotifyEnabled?: boolean;
  holdings_ledger?: HoldingPositionItem[];
  viewMode?: ViewExperienceMode;
  locale?: LocaleMode;
  defaultHomeSymbol?: string;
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
      if (fired >= 3) break;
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
  viewMode: ViewExperienceMode;
  setViewMode: (v: ViewExperienceMode) => void;
  toggleViewMode: () => void;
  locale: LocaleMode;
  setLocale: (l: LocaleMode) => void;
  toggleLocale: () => void;
  defaultHomeSymbol: string;
  setDefaultHomeSymbol: (sym: string) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (c: boolean) => void;
  watchlist: string[];
  toggleWatchlist: (symbol: string) => void;
  holdingsLedger: HoldingPositionItem[];
  upsertHoldingPosition: (pos: HoldingPositionItem) => void;
  removeHoldingPosition: (symbol: string) => void;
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
const DEFAULT_HOLDINGS: HoldingPositionItem[] = [
  { symbol: "0050", shares: 1000, avgCost: 88.5 },
  { symbol: "00878", shares: 2000, avgCost: 21.8 },
];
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
  const [viewMode, setViewModeState] = useState<ViewExperienceMode>("pro");
  const [locale, setLocaleState] = useState<LocaleMode>("zh");
  const [defaultHomeSymbol, setDefaultHomeSymbolState] = useState<string>("^TWII");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [watchlist, setWatchlist] = useState<string[]>(DEFAULT_WATCHLIST);
  const [holdingsLedger, setHoldingsLedger] = useState<HoldingPositionItem[]>(DEFAULT_HOLDINGS);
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
      const savedView = localStorage.getItem("twmi_view_mode") as ViewExperienceMode | null;
      const savedLocale = localStorage.getItem("twmi_locale") as LocaleMode | null;
      const savedDefHome = localStorage.getItem("twmi_default_home_symbol");
      const savedWatch = localStorage.getItem("twmi_watchlist");
      const savedHoldings = localStorage.getItem("twmi_holdings_ledger");
      const savedLastVisit = localStorage.getItem("twmi_last_visited_iso");
      const savedAlerts = localStorage.getItem("twmi_alert_prefs");

      if (savedTheme === "dark" || savedTheme === "light") setThemeState(savedTheme);
      if (savedColor === "tw" || savedColor === "intl") setMarketColorState(savedColor);
      if (savedMotion === "true") setReducedMotionState(true);
      if (savedView === "pro" || savedView === "beginner") setViewModeState(savedView);
      if (savedLocale === "zh" || savedLocale === "en") setLocaleState(savedLocale);
      if (savedDefHome && savedDefHome.trim()) setDefaultHomeSymbolState(savedDefHome.trim().toUpperCase());
      if (savedWatch) {
        const parsed = JSON.parse(savedWatch);
        if (Array.isArray(parsed)) setWatchlist(parsed);
      }
      if (savedHoldings) {
        const parsedH = JSON.parse(savedHoldings);
        if (Array.isArray(parsedH)) setHoldingsLedger(parsedH);
      }
      if (savedLastVisit) {
        setLastVisitedIso(savedLastVisit);
      } else {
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
      // Ignore localStorage access errors
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", theme);
    root.setAttribute("data-market-color", marketColor);
    root.setAttribute("data-motion", reducedMotion ? "reduced" : "full");
    root.setAttribute("lang", locale === "en" ? "en" : "zh-Hant");
    try {
      localStorage.setItem("twmi_theme", theme);
      localStorage.setItem("twmi_mkt_color", marketColor);
      localStorage.setItem("twmi_reduced_motion", String(reducedMotion));
      localStorage.setItem("twmi_view_mode", viewMode);
      localStorage.setItem("twmi_locale", locale);
      localStorage.setItem("twmi_default_home_symbol", defaultHomeSymbol);
      localStorage.setItem("twmi_watchlist", JSON.stringify(watchlist));
      localStorage.setItem("twmi_holdings_ledger", JSON.stringify(holdingsLedger));
    } catch {
      // Ignore
    }
  }, [theme, marketColor, reducedMotion, viewMode, locale, defaultHomeSymbol, watchlist, holdingsLedger]);

  const toggleWatchlist = (symbol: string) => {
    const sym = symbol.toUpperCase();
    setWatchlist((prev) =>
      prev.includes(sym) ? prev.filter((item) => item !== sym) : [...prev, sym]
    );
  };

  const upsertHoldingPosition = (pos: HoldingPositionItem) => {
    const sym = pos.symbol.trim().toUpperCase();
    if (!sym || pos.shares <= 0 || pos.avgCost < 0) return;
    setHoldingsLedger((prev) => {
      const exists = prev.some((x) => x.symbol === sym);
      if (exists) {
        return prev.map((x) =>
          x.symbol === sym ? { symbol: sym, shares: pos.shares, avgCost: pos.avgCost } : x
        );
      }
      return [...prev, { symbol: sym, shares: pos.shares, avgCost: pos.avgCost }];
    });
  };

  const removeHoldingPosition = (symbol: string) => {
    const sym = symbol.trim().toUpperCase();
    setHoldingsLedger((prev) => prev.filter((x) => x.symbol !== sym));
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
          alert_prefs: {
            ...alertPrefs,
            holdings_ledger: holdingsLedger,
            viewMode,
            locale,
            defaultHomeSymbol,
          },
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
    [syncCode, watchlist, alertPrefs, holdingsLedger, viewMode, locale, defaultHomeSymbol, lastVisitedIso]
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
      const rawP = res.alert_prefs as Partial<AlertPreferences>;
      if (Array.isArray(rawP.holdings_ledger)) {
        setHoldingsLedger(rawP.holdings_ledger);
        try {
          localStorage.setItem("twmi_holdings_ledger", JSON.stringify(rawP.holdings_ledger));
        } catch {
          // Ignore
        }
      }
      if (rawP.viewMode === "pro" || rawP.viewMode === "beginner") {
        setViewModeState(rawP.viewMode);
      }
      if (rawP.locale === "zh" || rawP.locale === "en") {
        setLocaleState(rawP.locale);
      }
      if (typeof rawP.defaultHomeSymbol === "string" && rawP.defaultHomeSymbol.trim()) {
        setDefaultHomeSymbolState(rawP.defaultHomeSymbol.trim().toUpperCase());
      }
      const merged = { ...DEFAULT_ALERT_PREFS, ...rawP };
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
        viewMode,
        setViewMode: setViewModeState,
        toggleViewMode: () => setViewModeState((p) => (p === "pro" ? "beginner" : "pro")),
        locale,
        setLocale: setLocaleState,
        toggleLocale: () => setLocaleState((p) => (p === "zh" ? "en" : "zh")),
        defaultHomeSymbol,
        setDefaultHomeSymbol: (sym: string) => {
          const clean = sym.trim().toUpperCase();
          if (clean) setDefaultHomeSymbolState(clean);
        },
        sidebarCollapsed,
        setSidebarCollapsed,
        watchlist,
        toggleWatchlist,
        holdingsLedger,
        upsertHoldingPosition,
        removeHoldingPosition,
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
