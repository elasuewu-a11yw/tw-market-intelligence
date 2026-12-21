"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  Briefcase,
  CheckCheck,
  CircleHelp,
  Command,
  Compass,
  Eye,
  EyeOff,
  FlaskConical,
  Globe2,
  Home,
  Languages,
  Layers,
  LineChart,
  Loader2,
  MessageSquarePlus,
  Minimize2,
  Moon,
  Newspaper,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sparkles,
  Sun,
  User,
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
  syncBuildIdAndPurgeStaleCaches,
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

interface TopNavItem {
  href: string;
  labelZh: string;
  labelEn: string;
  icon: React.ComponentType<{ className?: string }>;
  matchPrefixes: string[];
}

// Approved v3 Desktop Top 7 Horizontal Navigation Items (存股與資產收進「投資組合」底下)
const TOP_NAV_7: TopNavItem[] = [
  {
    href: "/",
    labelZh: "首頁",
    labelEn: "Home",
    icon: Home,
    matchPrefixes: ["/"],
  },
  {
    href: "/global",
    labelZh: "市場總覽",
    labelEn: "Markets",
    icon: Globe2,
    matchPrefixes: ["/global", "/radar"],
  },
  {
    href: "/stock/0050",
    labelZh: "個股研究",
    labelEn: "Research",
    icon: BarChart3,
    matchPrefixes: ["/stock/"],
  },
  {
    href: "/forecast",
    labelZh: "AI 預測",
    labelEn: "AI Forecast",
    icon: LineChart,
    matchPrefixes: ["/forecast", "/snapshot/"],
  },
  {
    href: "/dividend",
    labelZh: "投資組合",
    labelEn: "Portfolio",
    icon: Briefcase,
    matchPrefixes: ["/dividend"],
  },
  {
    href: "/intelligence",
    labelZh: "財經情報",
    labelEn: "News & Intel",
    icon: Newspaper,
    matchPrefixes: ["/intelligence"],
  },
  {
    href: "/verification",
    labelZh: "模型驗證",
    labelEn: "Verification",
    icon: CheckCheck,
    matchPrefixes: ["/verification", "/models", "/factors", "/status", "/methodology"],
  },
];

const SECONDARY_DRAWER_LINKS = [
  { href: "/workspace", label: "多面板研究工作區與報告生成", icon: Layers },
  { href: "/etf", label: "ETF 專屬研究中心（費用・折溢價・成分）", icon: Layers },
  { href: "/compare", label: "台股・ETF 公開對決比較頁", icon: Compass },
  { href: "/radar", label: "自選股與多條件選股器", icon: Compass },
  { href: "/dividend", label: "投資組合・存股・時光機與對決", icon: Briefcase },
  { href: "/models", label: "AI 模型競技場", icon: FlaskConical },
  { href: "/factors", label: "八因子權重與相關性拆解", icon: Layers },
  { href: "/status", label: "資料源健康度公開狀態", icon: Activity },
  { href: "/methodology", label: "量化架構與公開對帳白皮書", icon: BookOpen },
  { href: "/about", label: "關於我們・資料聲明與金融百科", icon: BookOpen },
  { href: "/settings", label: "系統排程・跨裝置同步與設定", icon: Settings },
] as const;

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
    privacyMode,
    togglePrivacyMode,
    focusMode,
    setFocusMode,
    viewMode,
    toggleViewMode,
    locale,
    toggleLocale,
    defaultHomeSymbol,
    setDefaultHomeSymbol,
    lastStudiedSymbol,
    watchlist,
    lastVisitedIso,
    alertPrefs,
    setAlertsDrawerOpen,
    setAiDrawerOpen,
  } = useTerminalPreferences();

  const [myDrawerOpen, setMyDrawerOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackCat, setFeedbackCat] = useState("SUGGESTION");
  const [feedbackText, setFeedbackText] = useState("");
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [swCacheServed, setSwCacheServed] = useState(false);
  const [swWaitingWorker, setSwWaitingWorker] = useState<ServiceWorker | null>(null);

  const [status, setStatus] = useState<SystemStatusResponse | null>(null);
  const [instruments, setInstruments] = useState<InstrumentItem[]>([]);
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
      if (sysRes.build_info?.build_id) {
        syncBuildIdAndPurgeStaleCaches(sysRes.build_info.build_id);
      }
      setSwCacheServed(false);
      setStatus(sysRes);
      setInstruments(instRes.items);
      writeSwrCache("sys_status", sysRes);
      writeSwrCache("instruments", instRes.items);
    } catch {
      // Handled by downstream views
    }
  }, []);

  useEffect(() => {
    const cachedSys = readSwrCache<SystemStatusResponse>("sys_status");
    if (cachedSys) setStatus(cachedSys);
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
    const onOpenCmd = () => setCommandOpen(true);
    const onOpenTour = () => setTourOpen(true);
    window.addEventListener("twmi-open-command-palette", onOpenCmd);
    window.addEventListener("twmi-open-quick-tour", onOpenTour);
    return () => {
      window.removeEventListener("twmi-open-command-palette", onOpenCmd);
      window.removeEventListener("twmi-open-quick-tour", onOpenTour);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOffline(!navigator.onLine);
    const onOff = () => setIsOffline(true);
    const onOn = () => {
      setIsOffline(false);
      setSwCacheServed(false);
    };
    const onSwCache = () => setSwCacheServed(true);
    window.addEventListener("offline", onOff);
    window.addEventListener("online", onOn);
    window.addEventListener("twmi-offline-cache-active", onSwCache);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js?v=3.2")
        .then((reg) => {
          if (reg.waiting) setSwWaitingWorker(reg.waiting);
          reg.addEventListener("updatefound", () => {
            const nw = reg.installing;
            if (!nw) return;
            nw.addEventListener("statechange", () => {
              if (nw.state === "installed" && navigator.serviceWorker.controller) {
                setSwWaitingWorker(nw);
              }
            });
          });
          reg.update().catch(() => null);
        })
        .catch(() => null);
    }
    return () => {
      window.removeEventListener("offline", onOff);
      window.removeEventListener("online", onOn);
      window.removeEventListener("twmi-offline-cache-active", onSwCache);
    };
  }, []);

  useEffect(() => {
    if (pathname !== "/") return;
    try {
      if (window.localStorage.getItem(QUICK_TOUR_STORAGE_KEY)) return;
    } catch {
      return;
    }
    const t = setTimeout(() => setTourOpen(true), 1000);
    return () => clearTimeout(t);
  }, [pathname]);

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

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackText.trim()) return;
    try {
      await fetchApi("/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: feedbackCat,
          message: feedbackText.trim(),
          page_path: pathname,
        }),
      });
      setFeedbackSent(true);
      setFeedbackText("");
      setTimeout(() => {
        setFeedbackSent(false);
        setFeedbackOpen(false);
      }, 1500);
    } catch {
      setFeedbackOpen(false);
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

  const isTopNavActive = (item: TopNavItem) => {
    if (item.href === "/") return pathname === "/";
    return item.matchPrefixes.some((p) => pathname.startsWith(p));
  };

  return (
    <div className="relative min-h-screen flex flex-col overflow-x-clip">
      {/* Ambient Flowing Aurora Bottom Wave Backdrop (Matches v3 Reference Visuals) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-0 overflow-hidden h-56 opacity-75"
      >
        <svg
          viewBox="0 0 1440 220"
          preserveAspectRatio="none"
          className="w-[106%] h-full aurora-wave-flow"
        >
          <defs>
            <linearGradient id="v3AuroraGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.06" />
              <stop offset="38%" stopColor="#2dd4bf" stopOpacity="0.24" />
              <stop offset="72%" stopColor="#38bdf8" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#14b8a6" stopOpacity="0.05" />
            </linearGradient>
          </defs>
          <path
            d="M0,145 C320,85 560,195 920,130 C1180,82 1320,120 1440,105 L1440,220 L0,220 Z"
            fill="url(#v3AuroraGrad)"
          />
          <path
            d="M0,152 C340,92 580,202 930,136 C1190,88 1330,125 1440,112"
            fill="none"
            stroke="rgba(45, 212, 191, 0.35)"
            strokeWidth="1.6"
          />
        </svg>
      </div>

      {/* Slide-Over "我的 / 更多功能" Drawer (Houses Preferences, Default Ticker, Sync, Secondary Pages) */}
      {myDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="個人偏好與進階研究選單"
        >
          <div className="fixed inset-0 bg-black/65 backdrop-blur-xs" onClick={() => setMyDrawerOpen(false)} />
          <nav className="relative z-10 w-80 max-w-[88vw] h-full bg-[var(--bg-surface-1)] border-l border-[var(--border-subtle)] flex flex-col p-4 overflow-y-auto space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
              <span className="font-extrabold text-base text-[var(--accent-cyan)]">
                我的研究偏好與工具
              </span>
              <button
                type="button"
                onClick={() => setMyDrawerOpen(false)}
                className="touch-target p-2 rounded-lg text-[var(--text-secondary)] cursor-pointer"
                aria-label="關閉選單"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Personal Default Home Benchmark Picker */}
            <div className="terminal-subcard p-3 space-y-1.5 text-xs">
              <label className="font-bold text-[var(--text-primary)] block">
                首頁預設主看標的
              </label>
              <select
                value={defaultHomeSymbol}
                onChange={(e) => setDefaultHomeSymbol(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] font-bold num-mono"
              >
                <option value="^TWII">^TWII 台股加權指數（預設全市場）</option>
                <option value="0050">0050 元大台灣50</option>
                <option value="2330">2330 台積電</option>
                <option value="006208">006208 富邦台50</option>
                <option value="00878">00878 國泰永續高股息</option>
                {watchlist
                  .filter((s) => !["^TWII", "0050", "2330", "006208", "00878"].includes(s))
                  .map((s) => (
                    <option key={s} value={s}>
                      {s}（自選標的）
                    </option>
                  ))}
              </select>
            </div>

            {/* Quick Preference Grid */}
            <div className="space-y-2 text-xs font-semibold">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMyDrawerOpen(false);
                    setAiDrawerOpen(true);
                  }}
                  className="touch-target px-3 py-2.5 rounded-xl bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-[var(--accent-cyan)] flex items-center gap-2 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 shrink-0" /> AI 助理
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMyDrawerOpen(false);
                    setAlertsDrawerOpen(true);
                  }}
                  className="touch-target px-3 py-2.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-primary)] flex items-center gap-2 cursor-pointer"
                >
                  <Bell className="w-4 h-4 text-[var(--accent-cyan)] shrink-0" /> 晨報提醒
                </button>
                <button
                  type="button"
                  onClick={toggleViewMode}
                  className="touch-target px-3 py-2.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-primary)] flex items-center justify-between cursor-pointer"
                >
                  <span>視角</span>
                  <span className="text-[var(--accent-cyan)] font-bold">
                    {viewMode === "beginner" ? "新手白話" : "專業量化"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={toggleLocale}
                  className="touch-target px-3 py-2.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-primary)] flex items-center justify-between cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1">
                    <Languages className="w-3.5 h-3.5 text-[var(--accent-cyan)]" /> 語系
                  </span>
                  <span className="num-mono font-bold text-[var(--accent-cyan)]">
                    {locale === "zh" ? "繁中" : "EN"}
                  </span>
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
                  onClick={toggleMarketColor}
                  className="touch-target px-3 py-2.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-secondary)] flex items-center gap-2 cursor-pointer"
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--mkt-up)] shrink-0" />
                  {marketColor === "tw" ? "紅漲綠跌" : "綠漲紅跌"}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={togglePrivacyMode}
                  className={`touch-target px-3 py-2 rounded-xl border flex items-center justify-between cursor-pointer ${
                    privacyMode
                      ? "bg-[var(--accent-cyan-soft)] border-[var(--border-strong)] text-[var(--accent-cyan)]"
                      : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                  }`}
                >
                  <span className="inline-flex items-center gap-1">
                    {privacyMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />} 隱私
                  </span>
                  <span>{privacyMode ? "已隱藏金額" : "顯示金額"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReducedMotion(!reducedMotion)}
                  className={`touch-target px-3 py-2 rounded-xl border flex items-center justify-between cursor-pointer ${
                    reducedMotion
                      ? "bg-[var(--accent-cyan-soft)] border-[var(--border-strong)] text-[var(--accent-cyan)]"
                      : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)]"
                  }`}
                >
                  <span className="inline-flex items-center gap-1">
                    <Zap className="w-3.5 h-3.5" /> 動態
                  </span>
                  <span>{reducedMotion ? "精簡" : "流暢"}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMyDrawerOpen(false);
                  setTourOpen(true);
                }}
                className="w-full touch-target px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <CircleHelp className="w-4 h-4 text-[var(--accent-cyan)]" /> 開啟 3 步新手導覽
              </button>
            </div>

            <div className="space-y-1 flex-1 border-t border-[var(--border-subtle)] pt-3">
              <div className="text-[11px] font-bold text-[var(--text-muted)] pb-1">完整研究與治理工具</div>
              {SECONDARY_DRAWER_LINKS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMyDrawerOpen(false)}
                    className={`touch-target flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold ${
                      active
                        ? "glass-nav-pill-active"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
                    }`}
                  >
                    <Icon className="w-4 h-4 text-[var(--accent-cyan)] shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </nav>
        </div>
      )}

      {/* Focus Research Mode Floating Bar (09.5) */}
      {focusMode && (
        <div className="sticky top-2 z-40 max-w-[1620px] mx-auto px-3 sm:px-5 flex justify-end pointer-events-none">
          <button
            type="button"
            onClick={() => setFocusMode(false)}
            className="pointer-events-auto touch-target px-3.5 py-1.5 rounded-full bg-[var(--bg-surface-1)] border border-[var(--border-strong)] text-xs font-extrabold text-[var(--accent-cyan)] shadow-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5" /> 退出專注研究模式
          </button>
        </div>
      )}

      {/* Top Navigation Header (Hidden in Focus Mode) */}
      {!focusMode && (
        <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-xl">
        <div className="max-w-[1680px] mx-auto h-15 px-3 sm:px-5 flex items-center justify-between gap-2.5 min-w-0">
          {/* Brand Logo */}
          <Link
            href="/"
            className="flex items-center gap-2.5 shrink-0 group"
            aria-label="TW Market Intelligence 首頁"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-teal-500/25 to-sky-500/20 border border-teal-400/50 flex items-center justify-center shadow-[0_0_16px_rgba(45,212,191,0.2)] group-hover:border-teal-300 transition">
              <svg viewBox="0 0 28 28" className="w-5 h-5" aria-hidden="true">
                <rect x="3.5" y="15" width="3.5" height="8" rx="1.2" fill="#38bdf8" />
                <rect x="9" y="10.5" width="3.5" height="12.5" rx="1.2" fill="#2dd4bf" />
                <rect x="14.5" y="7" width="3.5" height="16" rx="1.2" fill="#5eead4" />
                <path
                  d="M4 13 L11 9 L17 11 L24 5"
                  fill="none"
                  stroke="#5eead4"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <circle cx="24" cy="5" r="2" fill="#5eead4" />
              </svg>
            </div>
            <div className="leading-tight">
              <div className="text-sm sm:text-base font-black tracking-tight text-[var(--text-primary)]">
                TW Market <span className="text-[var(--accent-cyan)]">Intelligence</span>
              </div>
              <div className="hidden xl:block text-[10.5px] text-[var(--text-muted)]">
                台股市場情報・AI 研究・公開對帳預測
              </div>
            </div>
          </Link>

          {/* Desktop Center 7 Horizontal Navigation Tabs */}
          <nav
            aria-label="主要導覽列"
            className="hidden lg:flex items-center gap-1 bg-[var(--bg-surface-1)]/70 px-1.5 py-1 rounded-2xl border border-[var(--border-subtle)]"
          >
            {TOP_NAV_7.map((item) => {
              const Icon = item.icon;
              const active = isTopNavActive(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition whitespace-nowrap ${
                    active
                      ? "glass-nav-pill-active"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-2)]/70"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{locale === "en" ? item.labelEn : item.labelZh}</span>
                </Link>
              );
            })}
          </nav>

          {/* Right Search + Action Icons */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 lg:flex-initial justify-end">
            <div className="relative flex-1 sm:flex-initial sm:w-56 xl:w-64 max-w-[14.5rem] min-w-0">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="搜尋股票或 ETF 代號"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setTimeout(() => setSearchFocused(false), 200)}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canQuickAddCode) {
                    handleQuickOnboardAndOpen(canQuickAddCode);
                  }
                }}
                placeholder={
                  locale === "en" ? "Search 2330, 0050..." : "搜尋股票/ETF (例: 2330、0050)"
                }
                className="w-full min-w-0 pl-8 pr-2.5 py-1.5 text-xs rounded-full bg-[var(--bg-surface-2)]/90 border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
              {searchFocused && (searchResults.length > 0 || canQuickAddCode) && (
                <div className="absolute right-0 w-72 max-w-[90vw] mt-1.5 rounded-2xl bg-[var(--bg-surface-1)] border border-[var(--border-strong)] shadow-2xl overflow-hidden z-50">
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
                        新增「{canQuickAddCode}」並分析
                      </span>
                      <span className="text-[10px]">納入追蹤</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              title="快捷命令面板 (Ctrl+K)"
              aria-label="開啟快捷命令面板"
              className="hidden xl:inline-flex items-center gap-1 px-2 py-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] text-[11px] num-mono text-[var(--text-secondary)] cursor-pointer shrink-0"
            >
              <Command className="w-3 h-3 text-[var(--accent-cyan)]" />
              <span>K</span>
            </button>

            <button
              type="button"
              onClick={handleQuickRefresh}
              title="同步最新行情"
              aria-label="同步最新行情"
              className="p-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin text-teal-300" : ""}`} />
            </button>

            <button
              type="button"
              onClick={() => setAlertsDrawerOpen(true)}
              title="個人晨報與異動提醒"
              aria-label="個人晨報與異動提醒"
              className="hidden sm:inline-flex p-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] cursor-pointer relative shrink-0"
            >
              <Bell className="w-3.5 h-3.5 text-[var(--text-primary)]" />
              <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500" />
            </button>

            <button
              type="button"
              onClick={() => setAiDrawerOpen(true)}
              aria-label="開啟 AI 金融研究助理"
              className="hidden md:inline-flex px-3 py-1.5 rounded-full text-xs font-extrabold glass-nav-pill-active cursor-pointer items-center gap-1 shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{tUi(locale, "aiAssistant")}</span>
            </button>

            <button
              type="button"
              onClick={() => setMyDrawerOpen(true)}
              title="個人設定與完整工具"
              aria-label="開啟個人設定與更多工具"
              className="p-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] cursor-pointer shrink-0"
            >
              <User className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
            </button>
          </div>
        </div>

        {/* Mobile Quick Sub-Pills (Matches Reference Mobile Top Strip: 首頁 | 市場 | 個股 | 預測 | 組合) */}
        <div className="lg:hidden flex items-center gap-1.5 px-3 pb-2 overflow-x-auto no-scrollbar text-xs">
          {TOP_NAV_7.map((item) => {
            const active = isTopNavActive(item);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`px-3 py-1 rounded-full font-bold whitespace-nowrap transition ${
                  active
                    ? "glass-nav-pill-active"
                    : "bg-[var(--bg-surface-2)]/70 text-[var(--text-secondary)]"
                }`}
              >
                {locale === "en" ? item.labelEn : item.labelZh}
              </Link>
            );
          })}
        </div>
      </header>
      )}

      {/* PWA New Version Available Prompt (10.4) */}
      {swWaitingWorker && (
        <div className="relative z-10 bg-teal-500/15 border-b border-teal-400/35 px-4 py-1.5 text-xs text-teal-200 flex items-center justify-center gap-3">
          <span>發現新版本應用程式已就緒，建議立即套用以保持前後端資料一致。</span>
          <button
            type="button"
            onClick={() => {
              swWaitingWorker.postMessage({ type: "SKIP_WAITING" });
              setSwWaitingWorker(null);
              window.location.reload();
            }}
            className="px-2.5 py-0.5 rounded-lg bg-teal-400 text-slate-950 font-extrabold cursor-pointer"
          >
            立即更新
          </button>
        </div>
      )}

      {/* Offline / SW Fallback Cache Honesty Banner (P0 3.3 & 10.4: Never let offline cache masquerade as live quotes!) */}
      {(isOffline || swCacheServed) && (
        <div className="relative z-10 bg-amber-500/15 border-b border-amber-400/35 px-4 py-1.5 text-xs text-amber-200 flex items-center justify-center gap-2">
          <WifiOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span>
            離線／快取資料模式：目前顯示裝置留存之最後一次有效市場資料，<strong>非即時行情</strong>。網路恢復後將自動同步更新。
          </span>
        </div>
      )}

      {/* Main Content Canvas */}
      <main
        className="relative z-10 flex-1 p-3 sm:p-5 max-w-[1620px] w-full mx-auto"
        style={{ paddingBottom: "calc(5.25rem + env(safe-area-inset-bottom, 0px))" }}
      >
        {children}
      </main>

      {/* Clean Compliance & Feedback Footer (Hidden in Focus Mode) */}
      {!focusMode && (
      <footer
        className="relative z-10 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-1)]/80 backdrop-blur-md px-4 py-3 text-[11px] text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-2 lg:!pb-3"
        style={{ paddingBottom: "calc(5rem + env(safe-area-inset-bottom, 0px))" }}
      >
        <span>
          研究聲明：本站資料供量化研究與公開對帳查證，不構成任何證券買賣建議；歷史或模型評分不等同未來保證獲利。
        </span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setFeedbackOpen(true)}
            className="inline-flex items-center gap-1 text-[var(--accent-cyan)] font-bold hover:underline cursor-pointer"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" /> 意見回饋
          </button>
          <Link href="/status" className="hover:text-[var(--accent-cyan)] num-mono">
            v{status?.build_info?.release_version ?? "3.2.0"} · Build{" "}
            {status?.build_info?.build_id ?? "sync"} · 系統狀態 (
            {status?.clock.current_time_display ?? "Asia/Taipei"})
          </Link>
        </div>
      </footer>
      )}

      {/* Mobile Bottom 5-Tab App Bar (Hidden in Search or Focus Mode) */}
      {!searchFocused && !focusMode && (
        <nav
          aria-label="手機底部導覽列"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[var(--bg-surface-1)]/95 backdrop-blur-xl border-t border-[var(--border-subtle)] grid grid-cols-5 items-center px-1"
          style={{
            paddingBottom: "env(safe-area-inset-bottom, 0px)",
            minHeight: "calc(4rem + env(safe-area-inset-bottom, 0px))",
          }}
        >
          {[
            { href: "/", label: "首頁", icon: Home, active: pathname === "/" },
            { href: "/radar", label: "自選", icon: Compass, active: pathname.startsWith("/radar") },
            {
              href: `/stock/${encodeURIComponent(lastStudiedSymbol || "0050")}`,
              label: "研究",
              icon: BarChart3,
              active: pathname.startsWith("/stock/") || pathname.startsWith("/forecast"),
            },
            {
              href: "/dividend",
              label: "資產",
              icon: Briefcase,
              active: pathname.startsWith("/dividend"),
            },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={`touch-target flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition relative ${
                  tab.active ? "text-[var(--accent-cyan)] font-extrabold" : "text-[var(--text-muted)]"
                }`}
              >
                {tab.active && (
                  <span className="absolute top-0.5 w-6 h-0.5 rounded-full bg-[var(--accent-cyan)]" />
                )}
                <Icon className="w-5 h-5" />
                <span className="text-xs leading-none">{tab.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMyDrawerOpen(true)}
            className={`touch-target flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition cursor-pointer ${
              myDrawerOpen ? "text-[var(--accent-cyan)] font-extrabold" : "text-[var(--text-muted)]"
            }`}
          >
            <User className="w-5 h-5" />
            <span className="text-xs leading-none">我的</span>
          </button>
        </nav>
      )}

      {/* Lightweight User Feedback Modal */}
      {feedbackOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="意見回饋與功能許願"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
        >
          <form
            onSubmit={handleSubmitFeedback}
            className="w-full max-w-md rounded-2xl bg-[var(--bg-surface-1)] border border-[var(--border-strong)] p-5 space-y-3.5 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-[var(--accent-cyan)]">
                💬 功能許願與問題回報
              </h2>
              <button
                type="button"
                onClick={() => setFeedbackOpen(false)}
                className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex gap-2">
              {[
                ["SUGGESTION", "功能建議"],
                ["UX", "畫面體驗"],
                ["DATA", "資料異常"],
              ].map(([c, l]) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setFeedbackCat(c)}
                  className={`px-3 py-1 rounded-lg font-bold cursor-pointer ${
                    feedbackCat === c
                      ? "glass-nav-pill-active"
                      : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
            <textarea
              rows={3}
              required
              value={feedbackText}
              onChange={(e) => setFeedbackText(e.target.value)}
              placeholder="請告訴我們您希望新增的功能或遇到的問題…"
              className="w-full p-3 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
            />
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--text-muted)]">
                {feedbackSent ? "✓ 已收到您的寶貴建議！" : "免登入即可送出"}
              </span>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[var(--accent-cyan)] text-slate-950 font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" /> 送出回饋
              </button>
            </div>
          </form>
        </div>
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
        currentStage={status?.app.current_stage ?? "v3.0"}
      />
    </div>
  );
}
