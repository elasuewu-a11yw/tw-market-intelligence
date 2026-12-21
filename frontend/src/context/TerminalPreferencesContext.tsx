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
const HOLDINGS_USER_OWNED_FLAG = "twmi_holdings_user_owned_v1";

/**
 * P0 3.1: Isolated Demo Portfolio Sample.
 * NEVER stored in `holdingsLedger`, NEVER persisted to `twmi_holdings_ledger`, and NEVER uploaded to Cloud Sync!
 */
export const DEMO_PORTFOLIO_POSITIONS: HoldingPositionItem[] = [
  { symbol: "0050", shares: 1000, avgCost: 88.5 },
  { symbol: "00878", shares: 2000, avgCost: 21.8 },
  { symbol: "2330", shares: 200, avgCost: 960.0 },
];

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
  lastStudiedSymbol: string;
  setLastStudiedSymbol: (sym: string) => void;
  privacyMode: boolean;
  setPrivacyMode: (p: boolean) => void;
  togglePrivacyMode: () => void;
  focusMode: boolean;
  setFocusMode: (f: boolean) => void;
  toggleFocusMode: () => void;
  isReturningVisitor: boolean;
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
  /** Personal real holdings ledger — EMPTY (`[]`) by default on first visit! */
  holdingsLedger: HoldingPositionItem[];
  /** Whether isolated Demo Portfolio preview mode is active */
  isDemoPortfolio: boolean;
  enableDemoPortfolio: () => void;
  exitDemoPortfolio: () => void;
  /** Effective positions for display (`DEMO_PORTFOLIO_POSITIONS` when `isDemoPortfolio`, else `holdingsLedger`) */
  activePortfolioPositions: HoldingPositionItem[];
  upsertHoldingPosition: (pos: HoldingPositionItem) => void;
  removeHoldingPosition: (symbol: string) => void;
  clearPersonalHoldingsLedger: () => void;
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
  syncSecretExists: boolean;
  syncPairingExpiresIso: string | null;
  syncAuthorizedDevices: number;
  syncUpdatedAtIso: string | null;
  pushCloudSync: (explicitCode?: string) => Promise<CloudSyncPushResponse>;
  pullCloudSync: (code: string) => Promise<CloudSyncPullResponse>;
  revokeOtherSyncDevices: () => Promise<void>;
  deleteCloudSyncProfile: () => Promise<void>;
}

const TerminalPreferencesContext = createContext<TerminalPreferencesValue | null>(null);

const DEFAULT_WATCHLIST = ["0050", "006208", "2330", "00981A", "00631L"];
// P0 3.1: First-time visitor personal holdings ledger MUST be strictly empty!
const DEFAULT_HOLDINGS: HoldingPositionItem[] = [];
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
  const [privacyMode, setPrivacyModeState] = useState<boolean>(false);
  const [focusMode, setFocusModeState] = useState<boolean>(false);
  const [isReturningVisitor, setIsReturningVisitor] = useState<boolean>(false);
  const [viewMode, setViewModeState] = useState<ViewExperienceMode>("pro");
  const [locale, setLocaleState] = useState<LocaleMode>("zh");
  const [defaultHomeSymbol, setDefaultHomeSymbolState] = useState<string>("^TWII");
  const [lastStudiedSymbol, setLastStudiedSymbolState] = useState<string>("0050");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [watchlist, setWatchlist] = useState<string[]>(DEFAULT_WATCHLIST);
  const [holdingsLedger, setHoldingsLedger] = useState<HoldingPositionItem[]>(DEFAULT_HOLDINGS);
  const [isDemoPortfolio, setIsDemoPortfolio] = useState<boolean>(false);
  const [lastVisitedIso, setLastVisitedIso] = useState<string | null>(null);
  const [alertPrefs, setAlertPrefsState] = useState<AlertPreferences>(DEFAULT_ALERT_PREFS);
  const [alertsDrawerOpen, setAlertsDrawerOpen] = useState<boolean>(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState<boolean>(false);
  const [aiInitialPrompt, setAiInitialPrompt] = useState<string | null>(null);

  const [syncCode, setSyncCode] = useState<string | null>(null);
  const [syncSecret, setSyncSecret] = useState<string | null>(null);
  const [syncPairingExpiresIso, setSyncPairingExpiresIso] = useState<string | null>(null);
  const [syncAuthorizedDevices, setSyncAuthorizedDevices] = useState<number>(1);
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
      const savedPrivacy = localStorage.getItem("twmi_privacy_mode");
      const savedReturning = localStorage.getItem("twmi_returning_visitor_v1");
      const savedView = localStorage.getItem("twmi_view_mode") as ViewExperienceMode | null;
      const savedLocale = localStorage.getItem("twmi_locale") as LocaleMode | null;
      const savedDefHome = localStorage.getItem("twmi_default_home_symbol");
      const savedLastStudied = localStorage.getItem("twmi_last_studied_symbol");
      const savedWatch = localStorage.getItem("twmi_watchlist");
      const savedHoldings = localStorage.getItem("twmi_holdings_ledger");
      const userOwnedFlag = localStorage.getItem(HOLDINGS_USER_OWNED_FLAG);
      const savedLastVisit = localStorage.getItem("twmi_last_visited_iso");
      const savedAlerts = localStorage.getItem("twmi_alert_prefs");

      if (savedTheme === "dark" || savedTheme === "light") setThemeState(savedTheme);
      if (savedColor === "tw" || savedColor === "intl") setMarketColorState(savedColor);
      if (savedMotion === "true") setReducedMotionState(true);
      if (savedPrivacy === "true") setPrivacyModeState(true);
      if (savedReturning === "1") {
        setIsReturningVisitor(true);
      } else {
        localStorage.setItem("twmi_returning_visitor_v1", "1");
      }
      if (savedView === "pro" || savedView === "beginner") setViewModeState(savedView);
      if (savedLocale === "zh" || savedLocale === "en") setLocaleState(savedLocale);
      if (savedDefHome && savedDefHome.trim()) setDefaultHomeSymbolState(savedDefHome.trim().toUpperCase());
      if (savedLastStudied && savedLastStudied.trim()) setLastStudiedSymbolState(savedLastStudied.trim().toUpperCase());
      if (savedWatch) {
        const parsed = JSON.parse(savedWatch);
        if (Array.isArray(parsed)) setWatchlist(parsed);
      }

      // P0 3.1 Migration: Only load saved holdings if explicitly entered/pulled by user!
      // Clean out any legacy auto-seeded fake 0050/00878 rows from earlier versions.
      if (savedHoldings && userOwnedFlag === "1") {
        const parsedH = JSON.parse(savedHoldings);
        if (Array.isArray(parsedH)) setHoldingsLedger(parsedH);
      } else {
        localStorage.removeItem("twmi_holdings_ledger");
        setHoldingsLedger([]);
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
      const savedSyncSecret = localStorage.getItem("twmi_sync_secret");
      const savedSyncExp = localStorage.getItem("twmi_sync_pair_exp");
      const savedSyncUpdated = localStorage.getItem("twmi_sync_updated_at");
      if (savedSyncCode) setSyncCode(savedSyncCode);
      if (savedSyncSecret) setSyncSecret(savedSyncSecret);
      if (savedSyncExp) setSyncPairingExpiresIso(savedSyncExp);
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
      localStorage.setItem("twmi_privacy_mode", String(privacyMode));
      localStorage.setItem("twmi_view_mode", viewMode);
      localStorage.setItem("twmi_locale", locale);
      localStorage.setItem("twmi_default_home_symbol", defaultHomeSymbol);
      localStorage.setItem("twmi_watchlist", JSON.stringify(watchlist));
      if (localStorage.getItem(HOLDINGS_USER_OWNED_FLAG) === "1") {
        localStorage.setItem("twmi_holdings_ledger", JSON.stringify(holdingsLedger));
      }
    } catch {
      // Ignore
    }
  }, [theme, marketColor, reducedMotion, privacyMode, viewMode, locale, defaultHomeSymbol, watchlist, holdingsLedger]);

  const toggleWatchlist = (symbol: string) => {
    const sym = symbol.toUpperCase();
    setWatchlist((prev) =>
      prev.includes(sym) ? prev.filter((item) => item !== sym) : [...prev, sym]
    );
  };

  const upsertHoldingPosition = (pos: HoldingPositionItem) => {
    const sym = pos.symbol.trim().toUpperCase();
    if (!sym || pos.shares <= 0 || pos.avgCost < 0) return;
    // Exiting demo mode automatically when user adds a real personal holding so demo & real never mix!
    setIsDemoPortfolio(false);
    try {
      localStorage.setItem(HOLDINGS_USER_OWNED_FLAG, "1");
    } catch {
      // Ignore
    }
    setHoldingsLedger((prev) => {
      const exists = prev.some((x) => x.symbol === sym);
      const next = exists
        ? prev.map((x) =>
            x.symbol === sym ? { symbol: sym, shares: pos.shares, avgCost: pos.avgCost } : x
          )
        : [...prev, { symbol: sym, shares: pos.shares, avgCost: pos.avgCost }];
      try {
        localStorage.setItem("twmi_holdings_ledger", JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const removeHoldingPosition = (symbol: string) => {
    const sym = symbol.trim().toUpperCase();
    setHoldingsLedger((prev) => {
      const next = prev.filter((x) => x.symbol !== sym);
      try {
        localStorage.setItem(HOLDINGS_USER_OWNED_FLAG, "1");
        localStorage.setItem("twmi_holdings_ledger", JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const clearPersonalHoldingsLedger = () => {
    setHoldingsLedger([]);
    setIsDemoPortfolio(false);
    try {
      localStorage.removeItem(HOLDINGS_USER_OWNED_FLAG);
      localStorage.removeItem("twmi_holdings_ledger");
    } catch {
      // Ignore
    }
  };

  const pushCloudSync = useCallback(
    async (explicitCode?: string): Promise<CloudSyncPushResponse> => {
      const codeToUse = (explicitCode ?? syncCode ?? "").trim().toUpperCase() || undefined;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (syncSecret) {
        headers["X-Sync-Secret"] = syncSecret;
      }
      // P0 3.1: STRICTLY sync `holdingsLedger` (real personal ledger), NEVER `DEMO_PORTFOLIO_POSITIONS`!
      const res = await fetchApi<CloudSyncPushResponse>("/sync/push", {
        method: "POST",
        headers,
        body: JSON.stringify({
          sync_code: codeToUse,
          reopen_pairing_window: true,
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
      if (res.pairing_expires_at_iso) setSyncPairingExpiresIso(res.pairing_expires_at_iso);
      if (res.authorized_devices_count) setSyncAuthorizedDevices(res.authorized_devices_count);
      if (res.sync_secret) {
        setSyncSecret(res.sync_secret);
      }
      try {
        localStorage.setItem("twmi_sync_code", res.sync_code);
        localStorage.setItem("twmi_sync_updated_at", res.updated_at_iso);
        if (res.pairing_expires_at_iso) {
          localStorage.setItem("twmi_sync_pair_exp", res.pairing_expires_at_iso);
        }
        if (res.sync_secret) {
          localStorage.setItem("twmi_sync_secret", res.sync_secret);
        }
      } catch {
        // Ignore
      }
      return res;
    },
    [
      syncCode,
      syncSecret,
      watchlist,
      alertPrefs,
      holdingsLedger,
      viewMode,
      locale,
      defaultHomeSymbol,
      lastVisitedIso,
    ]
  );

  const pullCloudSync = useCallback(
    async (rawCode: string): Promise<CloudSyncPullResponse> => {
      const clean = rawCode.trim().toUpperCase();
      if (!clean) throw new Error("請輸入 6 碼同步代碼");
      const headers: Record<string, string> = {};
      if (syncSecret && syncCode === clean) {
        headers["X-Sync-Secret"] = syncSecret;
      }
      const res = await fetchApi<CloudSyncPullResponse>(
        `/sync/pull/${encodeURIComponent(clean)}`,
        { headers }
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
          setIsDemoPortfolio(false);
          setHoldingsLedger(rawP.holdings_ledger);
          try {
            localStorage.setItem(HOLDINGS_USER_OWNED_FLAG, "1");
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
      if (res.authorized_devices_count) setSyncAuthorizedDevices(res.authorized_devices_count);
      if (res.sync_secret) {
        setSyncSecret(res.sync_secret);
      }
      try {
        localStorage.setItem("twmi_sync_code", res.sync_code);
        localStorage.setItem("twmi_sync_updated_at", res.updated_at_iso);
        if (res.sync_secret) {
          localStorage.setItem("twmi_sync_secret", res.sync_secret);
        }
      } catch {
        // Ignore
      }
      return res;
    },
    [syncCode, syncSecret]
  );

  const revokeOtherSyncDevices = useCallback(async () => {
    if (!syncCode || !syncSecret) throw new Error("此裝置尚未綁定擁有者同步憑證");
    await fetchApi(`/sync/revoke-devices/${encodeURIComponent(syncCode)}`, {
      method: "POST",
      headers: { "X-Sync-Secret": syncSecret },
    });
    setSyncAuthorizedDevices(1);
    setSyncPairingExpiresIso(null);
    try {
      localStorage.removeItem("twmi_sync_pair_exp");
    } catch {
      // Ignore
    }
  }, [syncCode, syncSecret]);

  const deleteCloudSyncProfile = useCallback(async () => {
    if (!syncCode) return;
    const headers: Record<string, string> = {};
    if (syncSecret) headers["X-Sync-Secret"] = syncSecret;
    await fetchApi(`/sync/profile/${encodeURIComponent(syncCode)}`, {
      method: "DELETE",
      headers,
    });
    setSyncCode(null);
    setSyncSecret(null);
    setSyncPairingExpiresIso(null);
    setSyncUpdatedAtIso(null);
    setSyncAuthorizedDevices(1);
    try {
      localStorage.removeItem("twmi_sync_code");
      localStorage.removeItem("twmi_sync_secret");
      localStorage.removeItem("twmi_sync_pair_exp");
      localStorage.removeItem("twmi_sync_updated_at");
    } catch {
      // Ignore
    }
  }, [syncCode, syncSecret]);

  const activePortfolioPositions = isDemoPortfolio ? DEMO_PORTFOLIO_POSITIONS : holdingsLedger;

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
        privacyMode,
        setPrivacyMode: setPrivacyModeState,
        togglePrivacyMode: () => setPrivacyModeState((p) => !p),
        focusMode,
        setFocusMode: setFocusModeState,
        toggleFocusMode: () => setFocusModeState((p) => !p),
        isReturningVisitor,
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
        isDemoPortfolio,
        enableDemoPortfolio: () => setIsDemoPortfolio(true),
        exitDemoPortfolio: () => setIsDemoPortfolio(false),
        activePortfolioPositions,
        upsertHoldingPosition,
        removeHoldingPosition,
        clearPersonalHoldingsLedger,
        lastVisitedIso,
        markVisitedNow,
        lastStudiedSymbol,
        setLastStudiedSymbol: (sym: string) => {
          const clean = sym.trim().toUpperCase();
          if (!clean) return;
          setLastStudiedSymbolState(clean);
          try {
            localStorage.setItem("twmi_last_studied_symbol", clean);
          } catch {
            // Ignore
          }
        },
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
        syncSecretExists: Boolean(syncSecret),
        syncPairingExpiresIso,
        syncAuthorizedDevices,
        syncUpdatedAtIso,
        pushCloudSync,
        pullCloudSync,
        revokeOtherSyncDevices,
        deleteCloudSyncProfile,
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
