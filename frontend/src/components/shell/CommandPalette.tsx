"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  BarChart3,
  Bell,
  BookOpen,
  CheckCheck,
  Command,
  Compass,
  FlaskConical,
  Globe2,
  Layers,
  LayoutDashboard,
  LineChart,
  Loader2,
  Moon,
  Newspaper,
  PieChart,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Sun,
} from "lucide-react";
import type { InstrumentItem } from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";

interface CommandItem {
  id: string;
  group: "標的快速跳轉" | "研究頁面與模組" | "快捷動作與 AI";
  title: string;
  subtitle: string;
  badge?: string;
  badgeTone?: "up" | "down" | "cyan" | "neutral";
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  instruments,
  onQuickOnboard,
  addingQuickSym,
  onRefreshQuotes,
}: {
  open: boolean;
  onClose: () => void;
  instruments: InstrumentItem[];
  onQuickOnboard: (code: string) => Promise<void>;
  addingQuickSym: boolean;
  onRefreshQuotes: () => Promise<void>;
}) {
  const router = useRouter();
  const {
    theme,
    toggleTheme,
    marketColor,
    toggleMarketColor,
    openAiWithPrompt,
    setAlertsDrawerOpen,
  } = useTerminalPreferences();

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (open) {
          onClose();
        } else {
          window.dispatchEvent(new CustomEvent("twmi-open-command-palette"));
        }
      } else if (open && e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const unlistedCandidate = useMemo(() => {
    const clean = query.trim().toUpperCase();
    if (!/^[0-9]{4,6}[A-Z]?$/.test(clean)) return null;
    const exists = instruments.some((i) => i.symbol.toUpperCase() === clean);
    return exists ? null : clean;
  }, [query, instruments]);

  const commands = useMemo<CommandItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: CommandItem[] = [];

    // 1. Ticker matches
    const matchedInst = instruments
      .filter((i) => {
        if (!q) return i.is_initial_20 || i.is_custom;
        return (
          i.symbol.toLowerCase().includes(q) ||
          i.name_zh.toLowerCase().includes(q) ||
          i.sector_zh.toLowerCase().includes(q)
        );
      })
      .slice(0, q ? 8 : 5);

    for (const inst of matchedInst) {
      const chg = inst.change_pct;
      list.push({
        id: `stock-${inst.symbol}`,
        group: "標的快速跳轉",
        title: `${inst.symbol} ${inst.name_zh}`,
        subtitle: `${inst.sector_zh} · ${inst.action_signal?.label_zh ?? "量化追蹤"}`,
        badge:
          inst.price != null
            ? `${inst.price.toFixed(2)}${chg != null ? ` (${chg > 0 ? "+" : ""}${chg.toFixed(2)}%)` : ""}`
            : inst.sector_zh,
        badgeTone: chg != null ? (chg > 0 ? "up" : chg < 0 ? "down" : "neutral") : "neutral",
        icon: BarChart3,
        onSelect: () => {
          onClose();
          router.push(`/stock/${encodeURIComponent(inst.symbol)}`);
        },
      });
    }

    if (unlistedCandidate) {
      list.push({
        id: `onboard-${unlistedCandidate}`,
        group: "標的快速跳轉",
        title: `一鍵新增並分析台股「${unlistedCandidate}」`,
        subtitle: "自動抓取近兩年三軌還原日 K、八因子評分與 5D 預估區間",
        badge: "立即納管",
        badgeTone: "cyan",
        icon: Plus,
        onSelect: () => {
          onQuickOnboard(unlistedCandidate);
          onClose();
        },
      });
    }

    // 2. Quick AI & Actions
    if (q.length >= 2) {
      list.push({
        id: "ask-ai-custom",
        group: "快捷動作與 AI",
        title: `問 AI 量化助理：「${query.trim()}」`,
        subtitle: "100% 調閱雲端真實資料庫與不可變快照憑證",
        badge: "AI 溯源",
        badgeTone: "cyan",
        icon: Sparkles,
        onSelect: () => {
          const promptText = query.trim();
          onClose();
          openAiWithPrompt(promptText);
        },
      });
    }

    const staticPages: Array<{
      id: string;
      title: string;
      subtitle: string;
      href: string;
      keywords: string;
      icon: React.ComponentType<{ className?: string }>;
      badge?: string;
    }> = [
      { id: "nav-home", title: "每日市場與自選總覽", subtitle: "首頁 10 秒摘要、5D 預估扇形圖與自選橫條", href: "/", keywords: "home overview 首頁 總覽", icon: LayoutDashboard },
      { id: "nav-xray", title: "自選持股穿透 X 光（Portfolio X-Ray）", subtitle: "ETF 成分股穿透集中度與未來 5 日投資組合損益區間", href: "/radar?tab=xray", keywords: "xray portfolio 穿透 持股 集中度 投資組合", icon: PieChart, badge: "旗艦分析" },
      { id: "nav-radar", title: "機會雷達與全台股篩選比較", subtitle: "新增任意台股、多股同基期比較與 ETF 同口徑對決", href: "/radar", keywords: "radar watchlist 雷達 自選 比較 etf", icon: Compass },
      { id: "nav-forecast", title: "AI 情境預測與公開快照中心", subtitle: "1H～20D 多期限目標區間、基準模型對照與分享憑證", href: "/forecast", keywords: "forecast 預測 區間 快照", icon: LineChart },
      { id: "nav-verify", title: "公開預測帳本與歷史驗證", subtitle: "無洩漏 Walk-Forward 勝率、Brier 校準與台股交易摩擦稽核", href: "/verification", keywords: "verification brier 驗證 勝率 帳本 對帳", icon: CheckCheck },
      { id: "nav-factors", title: "正交八大因子拆解矩陣", subtitle: "排除重複計分之八面向雷達圖與橫斷面相關係數", href: "/factors", keywords: "factors 八因子 籌碼 營收", icon: Layers },
      { id: "nav-intel", title: "MOPS 重訊與事件傳導時間軸", subtitle: "證交所重訊去重、供應鏈傳導與未來 20 日催化日曆", href: "/intelligence", keywords: "news mops 重訊 新聞 情報 法說", icon: Newspaper },
      { id: "nav-global", title: "全球跨市場與 TSM ADR 溢價監控", subtitle: "費半 ^SOX、VIX、美債殖利率與台積電 ADR 即時換算", href: "/global", keywords: "global adr sox vix 國際 美股 費半", icon: Globe2 },
      { id: "nav-models", title: "冠軍與挑戰者模型把關競技場", subtitle: "7 道統計閘門、Diebold-Mariano 檢定與實驗紀錄", href: "/models", keywords: "models ml 模型 競技場 回測", icon: FlaskConical },
      { id: "nav-method", title: "量化架構與誠實對帳白皮書", subtitle: "三軌還原、Split-Conformal 實證區間與不可竄改帳本架構圖解", href: "/methodology", keywords: "methodology architecture 方法論 白皮書 架構", icon: BookOpen, badge: "架構白皮書" },
      { id: "nav-settings", title: "系統排程、跨裝置 6 碼同步與設定", subtitle: "手機／電腦 6 碼同步、24/7 排程紀錄與管理員保護鎖", href: "/settings", keywords: "settings sync 設定 同步 排程", icon: Settings },
    ];

    for (const p of staticPages) {
      if (
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.subtitle.toLowerCase().includes(q) ||
        p.keywords.includes(q)
      ) {
        list.push({
          id: p.id,
          group: "研究頁面與模組",
          title: p.title,
          subtitle: p.subtitle,
          badge: p.badge,
          badgeTone: p.badge ? "cyan" : undefined,
          icon: p.icon,
          onSelect: () => {
            onClose();
            router.push(p.href);
          },
        });
      }
    }

    const actionItems: CommandItem[] = [
      {
        id: "act-ai-screener",
        group: "快捷動作與 AI",
        title: "AI 條件選股：篩選偏多且八因子領先的台股與低費率 ETF",
        subtitle: "一鍵啟動雲端量化資料庫多維度掃描",
        badge: "AI 選股",
        badgeTone: "cyan",
        icon: Sparkles,
        onSelect: () => {
          onClose();
          openAiWithPrompt("篩選目前偏多且八因子分數領先的台股與低費率 ETF");
        },
      },
      {
        id: "act-refresh",
        group: "快捷動作與 AI",
        title: "立即同步全市場最新報價與重算預測",
        subtitle: "強制穿透快取拉取最新盤勢",
        icon: RefreshCw,
        onSelect: () => {
          onRefreshQuotes();
          onClose();
        },
      },
      {
        id: "act-alerts",
        group: "快捷動作與 AI",
        title: "開啟自選異動晨報與瀏覽器主動推播設定",
        subtitle: "檢視距離上次查看之方向／區間變化",
        icon: Bell,
        onSelect: () => {
          onClose();
          setAlertsDrawerOpen(true);
        },
      },
      {
        id: "act-theme",
        group: "快捷動作與 AI",
        title: theme === "dark" ? "切換為淺色研究主題 (Light Mode)" : "切換為深色終端主題 (Dark Mode)",
        subtitle: "即時套用全站深淺雙主題語意色彩",
        icon: theme === "dark" ? Sun : Moon,
        onSelect: () => {
          toggleTheme();
          onClose();
        },
      },
      {
        id: "act-color",
        group: "快捷動作與 AI",
        title: marketColor === "tw" ? "切換為國際綠漲紅跌配色" : "切換為台股紅漲綠跌配色",
        subtitle: "全站 K 線、徽章與支撐壓力同步切換",
        icon: Command,
        onSelect: () => {
          toggleMarketColor();
          onClose();
        },
      },
    ];

    for (const act of actionItems) {
      if (!q || act.title.toLowerCase().includes(q) || act.subtitle.toLowerCase().includes(q)) {
        list.push(act);
      }
    }

    return list;
  }, [
    query,
    instruments,
    unlistedCandidate,
    onClose,
    router,
    onQuickOnboard,
    openAiWithPrompt,
    onRefreshQuotes,
    setAlertsDrawerOpen,
    theme,
    toggleTheme,
    marketColor,
    toggleMarketColor,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const safeIdx = Math.min(activeIndex, Math.max(0, commands.length - 1));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="全域快捷命令面板"
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-3 bg-black/65 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[var(--bg-surface-1)] border border-[var(--border-strong)] shadow-2xl overflow-hidden text-[var(--text-primary)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-2)]">
          {addingQuickSym ? (
            <Loader2 className="w-4 h-4 text-[var(--accent-cyan)] animate-spin shrink-0" />
          ) : (
            <Search className="w-4 h-4 text-[var(--accent-cyan)] shrink-0" />
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((prev) => (commands.length ? (prev + 1) % commands.length : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((prev) =>
                  commands.length ? (prev - 1 + commands.length) % commands.length : 0
                );
              } else if (e.key === "Enter" && commands[safeIdx]) {
                e.preventDefault();
                commands[safeIdx].onSelect();
              }
            }}
            placeholder="輸入台股代號（如 2330、2379）、功能名稱，或直接向 AI 提問…"
            className="flex-1 bg-transparent text-xs sm:text-sm focus:outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
          <kbd className="px-2 py-0.5 rounded bg-[var(--bg-surface-3)] text-[10px] num-mono text-[var(--text-muted)] border border-[var(--border-subtle)]">
            ESC
          </kbd>
        </div>

        {/* Grouped Command List */}
        <div className="max-h-[62vh] overflow-y-auto p-2 space-y-1">
          {commands.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              找不到相符項目，可直接輸入 4～6 碼台股代號新增追蹤。
            </div>
          ) : (
            commands.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === safeIdx;
              const showGroupHeader = idx === 0 || commands[idx - 1].group !== item.group;
              return (
                <React.Fragment key={item.id}>
                  {showGroupHeader && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-[var(--text-muted)]">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={item.onSelect}
                    className={`w-full px-3 py-2.5 rounded-xl text-left flex items-center justify-between gap-3 cursor-pointer transition ${
                      isSelected
                        ? "bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)]"
                        : "border border-transparent hover:bg-[var(--bg-surface-2)]"
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`p-1.5 rounded-lg shrink-0 ${
                          isSelected
                            ? "bg-[var(--bg-surface-1)] text-[var(--accent-cyan)]"
                            : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-bold truncate">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {item.subtitle}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.badge && (
                        <span
                          className={`num-mono text-[11px] px-2 py-0.5 rounded-md font-bold ${
                            item.badgeTone === "up"
                              ? "mkt-up-badge"
                              : item.badgeTone === "down"
                                ? "mkt-down-badge"
                                : item.badgeTone === "cyan"
                                  ? "bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]"
                                  : "bg-[var(--bg-surface-3)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                      <ArrowRight
                        className={`w-3.5 h-3.5 ${
                          isSelected ? "text-[var(--accent-cyan)]" : "text-[var(--text-muted)] opacity-40"
                        }`}
                      />
                    </div>
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Footer Keyboard Hints */}
        <div className="px-4 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-2)] flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="num-mono px-1.5 py-0.5 rounded bg-[var(--bg-surface-3)]">↑↓</kbd> 選擇
            </span>
            <span>
              <kbd className="num-mono px-1.5 py-0.5 rounded bg-[var(--bg-surface-3)]">Enter</kbd> 執行
            </span>
          </div>
          <span className="num-mono text-[var(--accent-cyan)]">TW Market Intelligence</span>
        </div>
      </div>
    </div>
  );
}
