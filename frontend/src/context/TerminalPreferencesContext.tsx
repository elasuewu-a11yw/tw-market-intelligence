"use client";

import React, { createContext, useContext, useEffect, useState } from "react";

export type ThemeMode = "dark" | "light";
export type MarketColorMode = "tw" | "intl";

export interface AlertPreferences {
  frequency: "HOURLY" | "TRADING_ONLY" | "DAILY_BRIEF";
  minSeverity: "HIGH" | "MEDIUM" | "ALL";
  timeWindow: "ALL_DAY" | "MARKET_HOURS";
  mutedKeys: string[];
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
}

const TerminalPreferencesContext = createContext<TerminalPreferencesValue | null>(null);

const DEFAULT_WATCHLIST = ["0050", "006208", "2330", "00981A", "00631L"];
const DEFAULT_ALERT_PREFS: AlertPreferences = {
  frequency: "HOURLY",
  minSeverity: "MEDIUM",
  timeWindow: "ALL_DAY",
  mutedKeys: [],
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
