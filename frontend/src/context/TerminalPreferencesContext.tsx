"use client";

import React, { createContext, useContext, useEffect, useState } from "react";

export type ThemeMode = "dark" | "light";
export type MarketColorMode = "tw" | "intl";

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
  aiDrawerOpen: boolean;
  setAiDrawerOpen: (open: boolean) => void;
  aiInitialPrompt: string | null;
  openAiWithPrompt: (prompt: string) => void;
  clearAiInitialPrompt: () => void;
}

const TerminalPreferencesContext = createContext<TerminalPreferencesValue | null>(null);

const DEFAULT_WATCHLIST = ["0050", "2330", "00981A", "009816", "00631L"];

export function TerminalPreferencesProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>("dark");
  const [marketColor, setMarketColorState] = useState<MarketColorMode>("tw");
  const [reducedMotion, setReducedMotionState] = useState<boolean>(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [watchlist, setWatchlist] = useState<string[]>(DEFAULT_WATCHLIST);
  const [aiDrawerOpen, setAiDrawerOpen] = useState<boolean>(false);
  const [aiInitialPrompt, setAiInitialPrompt] = useState<string | null>(null);

  const openAiWithPrompt = (prompt: string) => {
    setAiInitialPrompt(prompt);
    setAiDrawerOpen(true);
  };

  const clearAiInitialPrompt = () => setAiInitialPrompt(null);

  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem("twmi_theme") as ThemeMode | null;
      const savedColor = localStorage.getItem("twmi_mkt_color") as MarketColorMode | null;
      const savedMotion = localStorage.getItem("twmi_reduced_motion");
      const savedWatch = localStorage.getItem("twmi_watchlist");

      if (savedTheme === "dark" || savedTheme === "light") setThemeState(savedTheme);
      if (savedColor === "tw" || savedColor === "intl") setMarketColorState(savedColor);
      if (savedMotion === "true") setReducedMotionState(true);
      if (savedWatch) {
        const parsed = JSON.parse(savedWatch);
        if (Array.isArray(parsed)) setWatchlist(parsed);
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
