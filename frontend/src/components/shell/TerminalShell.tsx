"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  Bell,
  CheckCheck,
  Compass,
  FlaskConical,
  Globe2,
  Layers,
  LayoutDashboard,
  LineChart,
  Loader2,
  Menu,
  Moon,
  Newspaper,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sun,
  X,
  Zap,
} from "lucide-react";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type InstrumentItem,
  type OnboardSymbolResponse,
  type SystemStatusResponse,
} from "@/lib/api";
import { AIAssistantDrawer } from "@/components/shell/AIAssistantDrawer";
import { AlertsDrawer } from "@/components/shell/AlertsDrawer";

interface NavItem {
  href: string;
  label: string;
  shortZh: string;
  tabLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "每日市場與自選總覽", shortZh: "總覽", tabLabel: "Overview", icon: LayoutDashboard },
  { href: "/radar", label: "自選清單與機會雷達", shortZh: "自選", tabLabel: "Watchlist", icon: Compass },
  { href: "/stock/0050", label: "個股 K 線與籌碼", shortZh: "個股", tabLabel: "Stock", icon: BarChart3 },
  { href: "/forecast", label: "AI 情境預測與帳本", shortZh: "預測", tabLabel: "Forecast", icon: LineChart },
  { href: "/intelligence", label: "重訊與財經情報", shortZh: "情報", tabLabel: "Intel", icon: Newspaper },
  { href: "/verification", label: "預測帳本與歷史驗證", shortZh: "驗證", tabLabel: "Verify", icon: CheckCheck },
  { href: "/factors", label: "八大因子研究", shortZh: "因子", tabLabel: "Factors", icon: Layers },
  { href: "/global", label: "全球與 ADR 連動", shortZh: "全球", tabLabel: "Global", icon: Globe2 },
  { href: "/models", label: "模型研究中心", shortZh: "模型研究", tabLabel: "Models", icon: FlaskConical },
  { href: "/settings", label: "系統排程與設定", shortZh: "設定", tabLabel: "Settings", icon: Settings },
];

// VNext P1 Mobile Bottom Bar: 總覽｜自選｜個股｜預測｜情報 (Models & Settings live in slide-over menu; Verify linked directly from forecast cards & menu)
const MOBILE_BOTTOM_NAV: NavItem[] = [
  NAV_ITEMS[0],
  NAV_ITEMS[1],
  NAV_ITEMS[2],
  NAV_ITEMS[3],
  NAV_ITEMS[4],
];

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function TerminalShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    theme,
    toggleTheme,
    marketColor,
    toggleMarketColor,
    reducedMotion,
    setReducedMotion,
    setAlertsDrawerOpen,
    setAiDrawerOpen,
  } = useTerminalPreferences();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [status, setStatus] = useState<SystemStatusResponse | null>(null);
  const [instruments, setInstruments] = useState<InstrumentItem[]>([]);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [addingQuickSym, setAddingQuickSym] = useState(false);

  const loadMeta = useCallback(async () => {
    try {
      const [sysRes, instRes] = await Promise.all([
        fetchApi<SystemStatusResponse>("/system/status"),
        fetchApi<{ items: InstrumentItem[] }>("/instruments"),
      ]);
      setStatus(sysRes);
      setCountdownSec(sysRes.clock.seconds_until_next_hourly);
      setInstruments(instRes.items);
      writeSwrCache("sys_status", sysRes);
      writeSwrCache("instruments", instRes.items);
    } catch {
      // Handled by downstream views
    }
  }, []);

  useEffect(() => {
    const cachedSys = readSwrCache<SystemStatusResponse>("sys_status");
    if (cachedSys) {
      setStatus(cachedSys);
      setCountdownSec(cachedSys.clock.seconds_until_next_hourly);
    }
    const cachedInst = readSwrCache<InstrumentItem[]>("instruments");
    if (cachedInst) setInstruments(cachedInst);
    loadMeta();
    const poll = setInterval(loadMeta, 60_000);
    const handler = () => loadMeta();
    window.addEventListener("twmi-quotes-refreshed", handler);
    return () => {
      clearInterval(poll);
      window.removeEventListener("twmi-quotes-refreshed", handler);
    };
  }, [loadMeta]);

  useEffect(() => {
    const timer = setInterval(() => {
      setCountdownSec((prev) => (prev !== null && prev > 0 ? prev - 1 : prev));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleQuickRefresh = async () => {
    try {
      setRefreshing(true);
      await fetchApi("/market/refresh-quotes", { method: "POST" });
      await loadMeta();
      window.dispatchEvent(new CustomEvent("twmi-quotes-refreshed"));
    } catch {
      // Ignore
    } finally {
      setRefreshing(false);
    }
  };

  const handleQuickOnboardAndOpen = async (rawCode: string) => {
    const clean = rawCode.trim().toUpperCase();
    if (!clean) return;
    setAddingQuickSym(true);
    try {
      const res = await fetchApi<OnboardSymbolResponse>("/instruments/onboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: clean }),
      });
      await loadMeta();
      window.dispatchEvent(new CustomEvent("twmi-quotes-refreshed"));
      setSearchFocused(false);
      setSearchQuery("");
      router.push(`/stock/${encodeURIComponent(res.symbol)}`);
    } catch {
      router.push("/radar");
    } finally {
      setAddingQuickSym(false);
    }
  };

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return instruments.slice(0, 6);
    return instruments
      .filter(
        (i) =>
          i.symbol.toLowerCase().includes(q) ||
          i.name_zh.toLowerCase().includes(q) ||
          i.sector_zh.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [instruments, searchQuery]);

  const canQuickAddCode = useMemo(() => {
    const clean = searchQuery.trim().toUpperCase();
    if (!/^[0-9A-Z]{4,6}$/.test(clean)) return null;
    const exists = instruments.some((i) => i.symbol.toUpperCase() === clean);
    return exists ? null : clean;
  }, [searchQuery, instruments]);

  const isNavActive = (href: string) => {
    if (href === "/") return pathname === "/";
    if (href.startsWith("/stock/")) return pathname.startsWith("/stock/");
    if (href === "/forecast") return pathname.startsWith("/forecast") || pathname.startsWith("/snapshot/");
    return pathname.startsWith(href);
  };

  const activeNav = NAV_ITEMS.find((item) => isNavActive(item.href)) ?? NAV_ITEMS[0];

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      {/* Slim Left Icon Rail (Desktop >= 1024px) */}
      <aside
        aria-label="側邊圖示導覽列"
        className="hidden lg:flex flex-col items-center justify-between w-16 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface-1)] py-3.5 z-30"
      >
        <div className="flex flex-col items-center gap-4 w-full">
          <Link
            href="/"
            title="TW Market Intelligence"
            className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500/20 to-purple-600/25 border border-[var(--border-strong)] flex items-center justify-center shadow-md"
          >
            <span className="font-black text-base tracking-tighter bg-gradient-to-r from-cyan-400 to-purple-400 bg-clip-text text-transparent">
              Ai
            </span>
          </Link>

          <nav className="flex flex-col items-center gap-1.5 w-full px-2">
            {NAV_ITEMS.slice(0, 9).map((item) => {
              const Icon = item.icon;
              const active = isNavActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  aria-label={item.label}
                  className={`w-10 h-10 rounded-xl flex items-center justify-center transition ${
                    active
                      ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border border-[var(--border-strong)] shadow-[0_0_14px_rgba(34,211,238,0.18)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-2)]"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </Link>
              );
            })}
          </nav>
        </div>

        <Link
          href="/settings"
          title="系統與設定中心"
          aria-label="系統與設定中心"
          className={`w-10 h-10 rounded-xl flex items-center justify-center transition ${
            isNavActive("/settings")
              ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border border-[var(--border-strong)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-2)]"
          }`}
        >
          <Settings className="w-4 h-4" />
        </Link>
      </aside>

      {/* Mobile Slide-Over Full Menu */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/65" onClick={() => setMobileMenuOpen(false)} />
          <nav className="relative z-10 w-72 max-w-[84vw] h-full bg-[var(--bg-surface-1)] border-r border-[var(--border-subtle)] flex flex-col p-4 overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
              <span className="font-black text-lg bg-gradient-to-r from-cyan-400 to-purple-400 bg-clip-text text-transparent">
                Ai · TW Market
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-[var(--text-secondary)]"
                aria-label="關閉選單"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="py-3 space-y-1.5 flex-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = isNavActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center justify-between px-3.5 py-3 rounded-xl text-sm font-semibold ${
                      active
                        ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </span>
                    <span className="num-mono text-xs text-[var(--text-muted)]">
                      {item.tabLabel}
                    </span>
                  </Link>
                );
              })}
            </div>
          </nav>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Sleek Tab & Action Bar */}
        <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-md">
          <div className="h-14 px-3 sm:px-4 lg:px-5 flex items-center justify-between gap-2 sm:gap-3">
            {/* Left Title + Hamburger */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 rounded-lg border border-[var(--border-subtle)] text-[var(--text-primary)]"
                aria-label="開啟導覽選單"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-2">
                <span className="text-base font-extrabold tracking-tight">
                  {activeNav.shortZh}
                </span>
                <span className="hidden md:inline text-xs text-[var(--text-muted)]">
                  {activeNav.label}
                </span>
              </div>
            </div>

            {/* Center Horizontal Underline Tabs (Desktop >= 1280px) */}
            <nav
              aria-label="頂部快速分頁"
              className="hidden xl:flex items-center gap-1 h-full"
            >
              {NAV_ITEMS.slice(0, 8).map((item) => {
                const active = isNavActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`h-full px-3 flex items-center text-xs font-semibold border-b-2 transition ${
                      active
                        ? "border-cyan-400 text-[var(--text-primary)]"
                        : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]"
                    }`}
                  >
                    {item.shortZh}
                  </Link>
                );
              })}
            </nav>

            {/* Right Search + Compact Controls */}
            <div className="flex items-center gap-1 sm:gap-2 shrink-0">
              <div className="relative w-24 sm:w-52">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 200)}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && canQuickAddCode) {
                      handleQuickOnboardAndOpen(canQuickAddCode);
                    }
                  }}
                  placeholder="搜尋或新增代號..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
                {searchFocused && (searchResults.length > 0 || canQuickAddCode) && (
                  <div className="absolute right-0 w-72 mt-1.5 rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-strong)] shadow-2xl overflow-hidden z-40">
                    {searchResults.map((inst) => (
                      <button
                        key={inst.symbol}
                        type="button"
                        onMouseDown={() => {
                          router.push(`/stock/${encodeURIComponent(inst.symbol)}`);
                          setSearchFocused(false);
                          setSearchQuery("");
                        }}
                        className="w-full px-3.5 py-2.5 text-left text-xs sm:text-sm hover:bg-[var(--bg-surface-2)] flex items-center justify-between gap-2 border-b last:border-b-0 border-[var(--border-subtle)] cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="num-mono font-bold text-[var(--accent-cyan)]">
                            {inst.symbol}
                          </span>
                          <span className="truncate font-medium">{inst.name_zh}</span>
                        </div>
                        <span className="num-mono text-xs text-[var(--text-secondary)] shrink-0">
                          {inst.price != null ? inst.price : inst.sector_zh}
                        </span>
                      </button>
                    ))}
                    {canQuickAddCode && (
                      <button
                        type="button"
                        disabled={addingQuickSym}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          handleQuickOnboardAndOpen(canQuickAddCode);
                        }}
                        className="w-full px-3.5 py-2.5 text-left text-xs sm:text-sm bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {addingQuickSym ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Plus className="w-4 h-4" />
                          )}
                          新增台股「{canQuickAddCode}」並分析
                        </span>
                        <span className="text-[10px]">AI 預測</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div
                title={`${status?.clock.twse_session_label ?? ""} · 下次整點排程倒數`}
                className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs num-mono"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    status?.clock.twse_session_code === "REGULAR_TRADING"
                      ? "bg-emerald-400 animate-pulse"
                      : "bg-cyan-400"
                  }`}
                />
                <span>{countdownSec !== null ? formatCountdown(countdownSec) : "--:--"}</span>
              </div>

              <button
                type="button"
                onClick={handleQuickRefresh}
                title="批次刷新 TWSE MIS 與 ETF 折溢價"
                aria-label="刷新即時報價"
                className="p-2 sm:p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${refreshing ? "animate-spin text-cyan-400" : ""}`} />
              </button>

              <button
                type="button"
                onClick={toggleMarketColor}
                title={marketColor === "tw" ? "台股紅漲綠跌" : "國際綠漲紅跌"}
                className="px-2 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] cursor-pointer flex items-center gap-1.5"
              >
                <span className="w-2 h-2 rounded-full bg-[var(--mkt-up)]" />
                <span className="hidden sm:inline">{marketColor === "tw" ? "TW" : "INTL"}</span>
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                aria-label="切換深淺色主題"
                className="p-2 sm:p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] cursor-pointer"
              >
                {theme === "dark" ? (
                  <Sun className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                ) : (
                  <Moon className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setReducedMotion(!reducedMotion)}
                title="切換精簡動態"
                className={`hidden sm:inline-flex p-1.5 rounded-lg border cursor-pointer ${
                  reducedMotion
                    ? "border-[var(--border-strong)] text-[var(--accent-cyan)]"
                    : "border-[var(--border-subtle)] text-[var(--text-muted)] bg-[var(--bg-surface-2)]"
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setAlertsDrawerOpen(true)}
                aria-label="自選變化與站內提醒"
                title="自選變化與站內提醒"
                className="p-2 sm:p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] cursor-pointer relative"
              >
                <Bell className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-[var(--accent-cyan)]" />
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-400" />
              </button>

              <button
                type="button"
                onClick={() => setAiDrawerOpen(true)}
                aria-label="AI 助理"
                className="px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-black tracking-tight bg-gradient-to-r from-cyan-500/20 to-purple-500/25 border border-[var(--border-strong)] text-[var(--accent-cyan)] cursor-pointer"
              >
                AI
              </button>
            </div>
          </div>

          {/* Mobile Quick Context Strip (< 1024px): Session Status + Menu Access */}
          <div className="lg:hidden flex items-center justify-between gap-2 px-3 pb-2 text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5 truncate">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  status?.clock.twse_session_code === "REGULAR_TRADING"
                    ? "bg-emerald-400"
                    : "bg-cyan-400"
                }`}
              />
              <span className="truncate">{status?.clock.twse_session_label ?? "Asia/Taipei 交易時鐘同步中"}</span>
            </span>
            <span className="num-mono text-[11px] text-[var(--text-muted)] shrink-0">
              下次更新 {countdownSec !== null ? formatCountdown(countdownSec) : "--:--"}
            </span>
          </div>
        </header>

        {/* Visual Main Canvas (safe-area bottom padding on mobile so Bottom App Bar never overlaps!) */}
        <main
          className="flex-1 p-3 sm:p-4 lg:p-5 max-w-[1680px] w-full mx-auto"
          style={{ paddingBottom: "calc(5.25rem + env(safe-area-inset-bottom, 0px))" }}
        >
          {children}
        </main>

        {/* Compact Single-Line Research Compliance Bar */}
        <footer
          className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface-1)]/80 px-4 py-2.5 text-[11px] text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-2 lg:!pb-2.5"
          style={{ paddingBottom: "calc(5rem + env(safe-area-inset-bottom, 0px))" }}
        >
          <span>
            研究聲明：本站資料供量化研究參考，不構成買賣建議亦不保證獲利；歷史與規則分數不等同於未來勝率；報價含資料源延遲標記。
          </span>
          <span className="num-mono">
            Asia/Taipei {status?.clock.current_time_display ?? ""} · {status?.app.version ?? "v1.1.0-vnext"}
          </span>
        </footer>
      </div>

      {/* Fixed Mobile Bottom App Navigation Bar (< 1024px): 總覽｜自選｜個股｜預測｜情報 */}
      {!searchFocused && (
        <nav
          aria-label="手機底部快速導覽列"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[var(--bg-surface-1)]/96 backdrop-blur-lg border-t border-[var(--border-subtle)] grid grid-cols-5 items-center px-1"
          style={{
            paddingBottom: "env(safe-area-inset-bottom, 0px)",
            minHeight: "calc(4rem + env(safe-area-inset-bottom, 0px))",
          }}
        >
          {MOBILE_BOTTOM_NAV.map((item) => {
            const Icon = item.icon;
            const active = isNavActive(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`touch-target flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition relative ${
                  active ? "text-[var(--accent-cyan)] font-bold" : "text-[var(--text-muted)]"
                }`}
              >
                {active && (
                  <span className="absolute top-0.5 w-6 h-0.5 rounded-full bg-[var(--accent-cyan)]" />
                )}
                <Icon className="w-5 h-5" />
                <span className="text-xs leading-none">{item.shortZh}</span>
              </Link>
            );
          })}
        </nav>
      )}

      <AlertsDrawer />

      <AIAssistantDrawer
        modeLabel={status?.cost_mode.mode_label ?? "Mode A｜$0 零金鑰模式"}
        currentStage={status?.app.current_stage ?? "P8"}
      />
    </div>
  );
}
