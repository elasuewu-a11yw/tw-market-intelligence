"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  CheckCheck,
  CircleHelp,
  Command,
  Compass,
  FlaskConical,
  Globe2,
  Languages,
  Layers,
  LayoutDashboard,
  LineChart,
  Loader2,
  MoreHorizontal,
  Moon,
  Newspaper,
  PiggyBank,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Sun,
  WifiOff,
  X,
  Zap,
} from "lucide-react";
import {
  dispatchBrowserAlertNotifications,
  useTerminalPreferences,
} from "@/context/TerminalPreferencesContext";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type InstrumentItem,
  type OnboardSymbolResponse,
  type SystemStatusResponse,
  type WatchlistChangesResponse,
} from "@/lib/api";
import { AIAssistantDrawer } from "@/components/shell/AIAssistantDrawer";
import { AdminUnlockModal } from "@/components/shell/AdminUnlockModal";
import { AlertsDrawer } from "@/components/shell/AlertsDrawer";
import { CommandPalette } from "@/components/shell/CommandPalette";
import {
  QUICK_TOUR_STORAGE_KEY,
  QuickTourModal,
} from "@/components/shell/QuickTourModal";
import { tUi } from "@/lib/i18n";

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
  { href: "/dividend", label: "長期存股與定期定額複利", shortZh: "存股", tabLabel: "Dividend", icon: PiggyBank },
  { href: "/stock/0050", label: "個股 K 線與籌碼", shortZh: "個股", tabLabel: "Stock", icon: BarChart3 },
  { href: "/forecast", label: "AI 情境預測與帳本", shortZh: "預測", tabLabel: "Forecast", icon: LineChart },
  { href: "/intelligence", label: "重訊與財經情報", shortZh: "情報", tabLabel: "Intel", icon: Newspaper },
  { href: "/verification", label: "預測帳本與歷史驗證", shortZh: "驗證", tabLabel: "Verify", icon: CheckCheck },
  { href: "/factors", label: "八大因子研究", shortZh: "因子", tabLabel: "Factors", icon: Layers },
  { href: "/global", label: "全球情勢與 ADR 連動", shortZh: "全球", tabLabel: "Global", icon: Globe2 },
  { href: "/status", label: "資料源健康度公開狀態", shortZh: "狀態", tabLabel: "Status", icon: Activity },
  { href: "/models", label: "模型研究中心", shortZh: "模型研究", tabLabel: "Models", icon: FlaskConical },
  { href: "/methodology", label: "量化架構與對帳方法論", shortZh: "方法論", tabLabel: "Method", icon: BookOpen },
  { href: "/settings", label: "系統排程與設定", shortZh: "設定", tabLabel: "Settings", icon: Settings },
];

// VNext P1 Mobile Bottom Bar: 總覽｜自選｜個股｜預測｜情報
const MOBILE_BOTTOM_NAV: NavItem[] = [
  NAV_ITEMS[0],
  NAV_ITEMS[1],
  NAV_ITEMS[3],
  NAV_ITEMS[4],
  NAV_ITEMS[5],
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
    viewMode,
    toggleViewMode,
    locale,
    toggleLocale,
    watchlist,
    lastVisitedIso,
    alertPrefs,
    setAlertsDrawerOpen,
    setAiDrawerOpen,
  } = useTerminalPreferences();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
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
    const onOpenCmd = () => setCommandOpen(true);
    const onOpenTour = () => setTourOpen(true);
    window.addEventListener("twmi-open-command-palette", onOpenCmd);
    window.addEventListener("twmi-open-quick-tour", onOpenTour);
    return () => {
      clearInterval(timer);
      window.removeEventListener("twmi-open-command-palette", onOpenCmd);
      window.removeEventListener("twmi-open-quick-tour", onOpenTour);
    };
  }, []);

  // Register lightweight PWA Service Worker & monitor online/offline state
  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOffline(!navigator.onLine);
    const onOff = () => setIsOffline(true);
    const onOn = () => setIsOffline(false);
    window.addEventListener("offline", onOff);
    window.addEventListener("online", onOn);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => null);
    }
    return () => {
      window.removeEventListener("offline", onOff);
      window.removeEventListener("online", onOn);
    };
  }, []);

  // Gentle first-visit 3-step guide on Home "/" if never seen
  useEffect(() => {
    if (pathname !== "/") return;
    try {
      if (window.localStorage.getItem(QUICK_TOUR_STORAGE_KEY)) return;
    } catch {
      return;
    }
    const t = setTimeout(() => setTourOpen(true), 900);
    return () => clearTimeout(t);
  }, [pathname]);

  // Background 5-minute watchlist alert monitor when user opted into $0 native browser notifications
  useEffect(() => {
    if (
      !alertPrefs.browserNotifyEnabled ||
      typeof window === "undefined" ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    ) {
      return;
    }
    const symKey = (watchlist.length ? watchlist : ["0050", "006208", "2330"]).join(",");
    const checkProactiveAlerts = () => {
      const qs = new URLSearchParams({ symbols: symKey, horizon: "5D" });
      if (lastVisitedIso) qs.set("since_iso", lastVisitedIso);
      fetchApi<WatchlistChangesResponse>(`/watchlist/changes?${qs.toString()}`)
        .then((res) => {
          writeSwrCache(`wl_changes:${symKey}`, res);
          dispatchBrowserAlertNotifications(res.alerts ?? [], alertPrefs, (url) => {
            router.push(url);
          });
        })
        .catch(() => null);
    };
    const initialTimer = setTimeout(checkProactiveAlerts, 6_000);
    const interval = setInterval(checkProactiveAlerts, 5 * 60_000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [alertPrefs, watchlist, lastVisitedIso, router]);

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
    <div className="min-h-screen flex flex-col lg:flex-row overflow-x-clip">
      {/* Slim Left Icon Rail (Desktop >= 1024px — Single Consolidated Desktop Nav) */}
      <aside
        aria-label="側邊導覽列"
        className="hidden lg:flex flex-col items-center justify-between w-16 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface-1)] py-3.5 z-30"
      >
        <div className="flex flex-col items-center gap-4 w-full">
          <Link
            href="/"
            title="TW Market Intelligence 首頁"
            aria-label="TW Market Intelligence 首頁"
            className="w-10 h-10 rounded-xl bg-gradient-to-br from-[var(--bg-surface-2)] to-[var(--bg-surface-3)] border border-[var(--border-strong)]/60 hover:border-[var(--accent-cyan)] flex items-center justify-center transition shadow-sm group"
          >
            <svg viewBox="0 0 28 28" className="w-6 h-6" aria-hidden="true">
              <rect x="4" y="14" width="3.6" height="8" rx="1.4" fill="#38bdf8" />
              <rect x="9.6" y="9.5" width="3.6" height="12.5" rx="1.4" fill="var(--accent-cyan)" />
              <path
                d="M15.2 15.5 L24 7.5 L24 21.5 Z"
                fill="rgba(168, 85, 247, 0.34)"
                stroke="#c084fc"
                strokeWidth="1.2"
              />
              <path d="M15.2 15.5 L24 13.2" stroke="var(--accent-cyan)" strokeWidth="1.8" strokeLinecap="round" />
              <circle cx="15.2" cy="15.5" r="2" fill="var(--accent-cyan)" />
            </svg>
          </Link>

          <nav aria-label="主要頁面導覽" className="flex flex-col items-center gap-1 w-full px-2">
            {NAV_ITEMS.slice(0, 13).map((item) => {
              const Icon = item.icon;
              const active = isNavActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={item.label}
                  aria-label={item.label}
                  aria-current={active ? "page" : undefined}
                  className={`w-10 h-10 rounded-xl flex items-center justify-center transition ${
                    active
                      ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border border-[var(--border-strong)]"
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
          aria-current={isNavActive("/settings") ? "page" : undefined}
          className={`w-10 h-10 rounded-xl flex items-center justify-center transition ${
            isNavActive("/settings")
              ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] border border-[var(--border-strong)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-2)]"
          }`}
        >
          <Settings className="w-4 h-4" />
        </Link>
      </aside>

      {/* Mobile Slide-Over "更多" Menu (Contains AI Assistant, Alerts, Display Prefs & Full Navigation) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true" aria-label="更多功能與導覽選單">
          <div className="fixed inset-0 bg-black/65" onClick={() => setMobileMenuOpen(false)} />
          <nav className="relative z-10 w-76 max-w-[86vw] h-full bg-[var(--bg-surface-1)] border-r border-[var(--border-subtle)] flex flex-col p-4 overflow-y-auto space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
              <span className="font-extrabold text-base text-[var(--accent-cyan)]">
                更多工具與頁面
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="touch-target p-2 rounded-lg text-[var(--text-secondary)] cursor-pointer"
                aria-label="關閉選單"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Mobile Quick Tools consolidated into "更多" */}
            <div className="space-y-2">
              <div className="text-[11px] font-bold text-[var(--text-muted)]">快捷工具</div>
              <div className="grid grid-cols-2 gap-2 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setAiDrawerOpen(true);
                  }}
                  className="touch-target px-3 py-2.5 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] flex items-center gap-2 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 shrink-0" /> AI 助理
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setAlertsDrawerOpen(true);
                  }}
                  className="touch-target px-3 py-2.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-primary)] flex items-center gap-2 cursor-pointer"
                >
                  <Bell className="w-4 h-4 text-[var(--accent-cyan)] shrink-0" /> 晨報與提醒
                </button>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="touch-target px-3 py-2.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-secondary)] flex items-center gap-2 cursor-pointer"
                >
                  {theme === "dark" ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
                  {theme === "dark" ? "淺色模式" : "深色模式"}
                </button>
                <button
                  type="button"
                  onClick={toggleViewMode}
                  aria-label="切換新手或專業視角"
                  title="切換新手白話／專業量化視角"
                  className={`px-2 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                    viewMode === "beginner"
                      ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-300"
                      : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  {viewMode === "beginner" ? tUi(locale, "beginnerMode") : tUi(locale, "proMode")}
                </button>

                <button
                  type="button"
                  onClick={toggleLocale}
                  aria-label="切換繁體中文或英文介面"
                  title="繁體中文 / English"
                  className="px-2 py-1.5 rounded-lg text-xs font-bold num-mono border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] cursor-pointer"
                >
                  {locale === "zh" ? "EN" : "繁"}
                </button>

                <button
                  type="button"
                  onClick={toggleMarketColor}
                  className="touch-target px-3 py-2.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-secondary)] flex items-center gap-2 cursor-pointer"
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--mkt-up)] shrink-0" />
                  {marketColor === "tw" ? "紅漲綠跌" : "綠漲紅跌"}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs font-semibold">
                <button
                  type="button"
                  onClick={toggleViewMode}
                  className="touch-target px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] flex items-center justify-between cursor-pointer"
                >
                  <span>視角</span>
                  <span className="text-[var(--accent-cyan)] font-bold">
                    {viewMode === "beginner" ? "新手白話" : "專業量化"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={toggleLocale}
                  className="touch-target px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1">
                    <Languages className="w-3.5 h-3.5 text-[var(--accent-cyan)]" /> 語系
                  </span>
                  <span className="num-mono font-bold text-[var(--accent-cyan)]">
                    {locale === "zh" ? "繁中" : "EN"}
                  </span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setTourOpen(true);
                }}
                className="w-full touch-target px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-xs font-semibold text-[var(--text-primary)] flex items-center justify-between cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  <CircleHelp className="w-4 h-4 text-[var(--accent-cyan)]" /> 新手 3 步快速導覽
                </span>
                <span className="text-[var(--accent-cyan)]">開啟</span>
              </button>
              <button
                type="button"
                onClick={() => setReducedMotion(!reducedMotion)}
                className={`w-full touch-target px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-between cursor-pointer ${
                  reducedMotion
                    ? "bg-[var(--accent-cyan-soft)] border-[var(--border-strong)] text-[var(--accent-cyan)]"
                    : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Zap className="w-4 h-4" /> 精簡動態模式
                </span>
                <span>{reducedMotion ? "已開啟" : "標準"}</span>
              </button>
            </div>

            <div className="space-y-1 flex-1 border-t border-[var(--border-subtle)] pt-3">
              <div className="text-[11px] font-bold text-[var(--text-muted)] pb-1">所有研究頁面</div>
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = isNavActive(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`touch-target flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-semibold ${
                      active
                        ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </span>
                  </Link>
                );
              })}
            </div>
          </nav>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 max-w-full">
        {/* Top Action Bar (Mobile: Search + Refresh + More -> ZERO overflow at 360/390/430px!) */}
        <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-md">
          <div className="h-14 px-3 sm:px-4 lg:px-5 flex items-center justify-between gap-2 min-w-0">
            {/* Left Page Title */}
            <div className="flex items-center gap-2 min-w-0 shrink-0">
              <span className="text-sm sm:text-base font-extrabold tracking-tight truncate max-w-[5.5rem] sm:max-w-none">
                {locale === "en" ? activeNav.tabLabel : activeNav.shortZh}
              </span>
              <span className="hidden md:inline text-xs text-[var(--text-muted)] truncate">
                {locale === "en" ? activeNav.tabLabel : activeNav.label}
              </span>
            </div>

            {/* Right Controls: Mobile prioritizes Search + Refresh + 更多; Desktop shows full calm controls */}
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 sm:flex-initial justify-end">
              <div className="relative flex-1 sm:flex-initial sm:w-56 max-w-[14rem] min-w-0">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  aria-label="搜尋或新增台股代號"
                  value={searchQuery}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 200)}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && canQuickAddCode) {
                      handleQuickOnboardAndOpen(canQuickAddCode);
                    }
                  }}
                  placeholder={tUi(locale, "searchPlaceholder")}
                  className="w-full min-w-0 pl-8 pr-2.5 py-2 sm:py-1.5 text-xs rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
                {searchFocused && (searchResults.length > 0 || canQuickAddCode) && (
                  <div className="absolute right-0 w-72 max-w-[90vw] mt-1.5 rounded-xl bg-[var(--bg-surface-1)] border border-[var(--border-strong)] shadow-2xl overflow-hidden z-40">
                    {searchResults.map((inst) => (
                      <button
                        key={inst.symbol}
                        type="button"
                        onMouseDown={() => {
                          router.push(`/stock/${encodeURIComponent(inst.symbol)}`);
                          setSearchFocused(false);
                          setSearchQuery("");
                        }}
                        className="w-full touch-target px-3.5 py-2.5 text-left text-xs sm:text-sm hover:bg-[var(--bg-surface-2)] flex items-center justify-between gap-2 border-b last:border-b-0 border-[var(--border-subtle)] cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="num-mono font-bold text-[var(--accent-cyan)]">
                            {inst.symbol}
                          </span>
                          <span className="truncate font-medium">{inst.name_zh}</span>
                        </div>
                        <span className="num-mono text-xs text-[var(--text-secondary)] shrink-0">
                          {inst.price != null ? inst.price.toFixed(2) : inst.sector_zh}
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
                        className="w-full touch-target px-3.5 py-2.5 text-left text-xs sm:text-sm bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {addingQuickSym ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Plus className="w-4 h-4" />
                          )}
                          新增台股「{canQuickAddCode}」並分析
                        </span>
                        <span className="text-[10px]">加入追蹤</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Command Palette Trigger (Ctrl+K / ⌘K) */}
              <button
                type="button"
                onClick={() => setCommandOpen(true)}
                title="全域快捷命令面板 (Ctrl+K / ⌘K)"
                aria-label="開啟全域快捷命令面板"
                className="hidden sm:inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] text-[11px] num-mono text-[var(--text-secondary)] cursor-pointer shrink-0"
              >
                <Command className="w-3 h-3 text-[var(--accent-cyan)]" />
                <span>K</span>
              </button>

              {/* Desktop Market Status & Scheduled Countdown */}
              <div
                title={`${status?.clock.twse_session_label ?? ""} · 預定下次排程倒數`}
                className="hidden lg:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs num-mono shrink-0"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    status?.clock.twse_session_code === "REGULAR_TRADING"
                      ? "bg-emerald-400"
                      : "bg-cyan-400"
                  }`}
                />
                <span className="font-sans text-[var(--text-secondary)] max-w-[7rem] truncate">
                  {status?.clock.twse_session_label ?? "同步中"}
                </span>
                <span className="text-[var(--text-muted)]">
                  {countdownSec !== null ? formatCountdown(countdownSec) : "—"}
                </span>
              </div>

              {/* Always-available Refresh Button (Mobile & Desktop) */}
              <button
                type="button"
                onClick={handleQuickRefresh}
                title="重新整理最新行情"
                aria-label="重新整理最新行情"
                className="touch-target shrink-0 p-2 sm:p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] cursor-pointer flex items-center justify-center"
              >
                <RefreshCw className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${refreshing ? "animate-spin text-cyan-400" : ""}`} />
              </button>

              {/* Desktop Secondary Tools (>= lg) */}
              <div className="hidden lg:flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={toggleViewMode}
                  aria-label="切換新手或專業視角"
                  title="切換新手白話／專業量化視角"
                  className={`px-2 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                    viewMode === "beginner"
                      ? "bg-emerald-500/15 border-emerald-400/40 text-emerald-300"
                      : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                  }`}
                >
                  {viewMode === "beginner" ? tUi(locale, "beginnerMode") : tUi(locale, "proMode")}
                </button>

                <button
                  type="button"
                  onClick={toggleLocale}
                  aria-label="切換繁體中文或英文介面"
                  title="繁體中文 / English"
                  className="px-2 py-1.5 rounded-lg text-xs font-bold num-mono border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] cursor-pointer"
                >
                  {locale === "zh" ? "EN" : "繁"}
                </button>

                <button
                  type="button"
                  onClick={toggleMarketColor}
                  aria-label={marketColor === "tw" ? "目前台股紅漲綠跌，點擊切換" : "目前國際綠漲紅跌，點擊切換"}
                  title={marketColor === "tw" ? "台股紅漲綠跌" : "國際綠漲紅跌"}
                  className="px-2 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] cursor-pointer flex items-center gap-1.5"
                >
                  <span className="w-2 h-2 rounded-full bg-[var(--mkt-up)]" />
                  <span>{marketColor === "tw" ? "TW" : "INTL"}</span>
                </button>

                <button
                  type="button"
                  onClick={toggleTheme}
                  aria-label="切換深淺色主題"
                  className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] cursor-pointer"
                >
                  {theme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                </button>

                <button
                  type="button"
                  onClick={() => setReducedMotion(!reducedMotion)}
                  aria-label="切換精簡動態"
                  title="切換精簡動態"
                  className={`p-1.5 rounded-lg border cursor-pointer ${
                    reducedMotion
                      ? "border-[var(--border-strong)] text-[var(--accent-cyan)]"
                      : "border-[var(--border-subtle)] text-[var(--text-muted)] bg-[var(--bg-surface-2)]"
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setTourOpen(true)}
                  aria-label="開啟新手快速導覽"
                  title="新手 3 步快速導覽"
                  className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] cursor-pointer"
                >
                  <CircleHelp className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setAlertsDrawerOpen(true)}
                  aria-label="自選晨報與站內提醒"
                  title="自選晨報與站內提醒"
                  className="p-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] cursor-pointer relative"
                >
                  <Bell className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-amber-400" />
                </button>

                <button
                  type="button"
                  onClick={() => setAiDrawerOpen(true)}
                  aria-label="開啟 AI 研究助理"
                  className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] cursor-pointer inline-flex items-center gap-1"
                >
                  <Sparkles className="w-3.5 h-3.5" /> {tUi(locale, "aiAssistant")}
                </button>
              </div>

              {/* Mobile "更多" Button (< lg): consolidates AI, Alerts, Theme, Color & Full Menu cleanly */}
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="開啟更多工具與導覽選單"
                className="lg:hidden touch-target shrink-0 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
              >
                <MoreHorizontal className="w-4 h-4" />
                <span>更多</span>
              </button>
            </div>
          </div>

          {/* Mobile Market Status Strip (< 1024px): Market Session + Scheduled Countdown */}
          <div className="lg:hidden flex items-center justify-between gap-2 px-3 pb-2 text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  status?.clock.twse_session_code === "REGULAR_TRADING"
                    ? "bg-emerald-400"
                    : "bg-cyan-400"
                }`}
              />
              <span className="truncate">{status?.clock.twse_session_label ?? "台灣交易時鐘同步中"}</span>
            </span>
            <span className="num-mono text-[11px] text-[var(--text-muted)] shrink-0">
              預定排程 {countdownSec !== null ? formatCountdown(countdownSec) : "—"}
            </span>
          </div>
        </header>

        {/* Offline PWA Snapshot Banner */}
        {isOffline && (
          <div className="bg-amber-500/15 border-b border-amber-400/35 px-4 py-1.5 text-xs text-amber-200 flex items-center justify-center gap-2">
            <WifiOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span>離線快取模式：目前無網路連線，已自動呈現裝置留存之最近一次市場與預測快照。</span>
          </div>
        )}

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
      <AdminUnlockModal />
      <QuickTourModal open={tourOpen} onClose={() => setTourOpen(false)} />

      <CommandPalette
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        instruments={instruments}
        onQuickOnboard={handleQuickOnboardAndOpen}
        addingQuickSym={addingQuickSym}
        onRefreshQuotes={handleQuickRefresh}
      />

      <AIAssistantDrawer
        modeLabel={status?.cost_mode.mode_label ?? "Mode A｜$0 零金鑰模式"}
        currentStage={status?.app.current_stage ?? "P8"}
      />
    </div>
  );
}
