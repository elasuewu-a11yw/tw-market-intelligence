"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeftRight,
  Award,
  BookOpen,
  Briefcase,
  CalendarDays,
  CloudUpload,
  Coins,
  Download,
  Eye,
  EyeOff,
  Flame,
  HelpCircle,
  Info,
  Loader2,
  PieChart,
  Plus,
  ShieldCheck,
  Sparkles,
  Swords,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import {
  fetchApi,
  readSwrCache,
  writeSwrCache,
  type DcaBacktestResponse,
  type DividendFillResponse,
  type EtfOverlapResponse,
  type MarketOverviewResponse,
  type PortfolioShockResponse,
  type StockPkAndTimemachineResponse,
} from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import { PortfolioXRayCard } from "@/components/charts/PortfolioXRayCard";

const CORE_SYMBOLS = [
  "0050",
  "006208",
  "00878",
  "0056",
  "00919",
  "00981A",
  "2330",
  "2317",
  "2454",
  "2308",
  "2881",
  "2891",
] as const;

type PortfolioTab = "ledger" | "xray" | "pk" | "dca" | "dividend" | "journal";

interface DecisionNote {
  id: string;
  date: string;
  symbol: string;
  stance: "買進佈局" | "分批觀察" | "獲利調節";
  entryPrice: number;
  thesis: string;
}

interface VirtualPaperAccount {
  cashNtd: number;
  positions: Array<{ symbol: string; shares: number; avgPrice: number }>;
}

const DEFAULT_VIRTUAL_ACCOUNT: VirtualPaperAccount = {
  cashNtd: 620000,
  positions: [
    { symbol: "0050", shares: 2000, avgPrice: 92.0 },
    { symbol: "2330", shares: 200, avgPrice: 980.0 },
  ],
};

export default function PortfolioAndDividendHubPage() {
  const {
    holdingsLedger,
    isDemoPortfolio,
    enableDemoPortfolio,
    exitDemoPortfolio,
    activePortfolioPositions,
    upsertHoldingPosition,
    removeHoldingPosition,
    clearPersonalHoldingsLedger,
    syncCode,
    syncSecretExists,
    syncPairingExpiresIso,
    syncAuthorizedDevices,
    pushCloudSync,
    pullCloudSync,
    revokeOtherSyncDevices,
    deleteCloudSyncProfile,
    privacyMode,
    togglePrivacyMode,
  } = useTerminalPreferences();

  const [activeTab, setActiveTabState] = useState<PortfolioTab>("ledger");
  const setActiveTab = (t: PortfolioTab) => {
    setActiveTabState(t);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", t);
      window.history.replaceState({}, "", url.toString());
    }
  };

  // Shared Market & Dividend Data (Hydrated inside useEffect to prevent SSR/Client React #418 mismatch)
  const [divData, setDivData] = useState<DividendFillResponse | null>(null);
  const [overview, setOverview] = useState<MarketOverviewResponse | null>(null);

  // 1) Personal Holdings & Cloud Sync State
  const [posSym, setPosSym] = useState("");
  const [posShares, setPosShares] = useState("");
  const [posCost, setPosCost] = useState("");
  const [pullInput, setPullInput] = useState("");
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [showSyncModal, setShowSyncModal] = useState(false);

  // 2) Global Event Shock Simulator + ETF Overlap State
  const [shockScenario, setShockScenario] = useState<string>("TARIFF_CHIP_RESTRICTION");
  const [shockData, setShockData] = useState<PortfolioShockResponse | null>(null);
  const [shockLoading, setShockLoading] = useState<boolean>(false);
  const [etfA, setEtfA] = useState("0050");
  const [etfB, setEtfB] = useState("00878");
  const [ovlCapital, setOvlCapital] = useState(1000000);
  const [ovlData, setOvlData] = useState<EtfOverlapResponse | null>(null);

  // 3) Stock & ETF PK + Historical Time Machine + Wealth Compound Simulator
  const [simSubMode, setSimSubMode] = useState<"pk" | "wealth">("pk");
  const [pkSymA, setPkSymA] = useState("0050");
  const [pkSymB, setPkSymB] = useState("2330");
  const [pkMonths, setPkMonths] = useState(12);
  const [pkCapital, setPkCapital] = useState(100000);
  const [pkData, setPkData] = useState<StockPkAndTimemachineResponse | null>(null);
  const [pkLoading, setPkLoading] = useState<boolean>(false);

  const [wInitial, setWInitial] = useState<number>(200000);
  const [wMonthly, setWMonthly] = useState<number>(15000);
  const [wYears, setWYears] = useState<number>(15);
  const [wAnnualPct, setWAnnualPct] = useState<number>(8);

  // 4) DCA Backtester State
  const [dcaSym, setDcaSym] = useState("0050");
  const [dcaMonthly, setDcaMonthly] = useState(10000);
  const [dcaPayDay, setDcaPayDay] = useState(6);
  const [dcaMonths, setDcaMonths] = useState(24);
  const [dcaRes, setDcaRes] = useState<DcaBacktestResponse | null>(null);
  const [dcaLoading, setDcaLoading] = useState(false);

  // 5) Decision Review Journal & 1M Virtual Investment Challenge
  const [journalNotes, setJournalNotes] = useState<DecisionNote[]>([]);
  const [noteSym, setNoteSym] = useState("2330");
  const [noteStance, setNoteStance] = useState<DecisionNote["stance"]>("買進佈局");
  const [noteThesis, setNoteThesis] = useState("");
  const [virtualAcc, setVirtualAcc] = useState<VirtualPaperAccount>(DEFAULT_VIRTUAL_ACCOUNT);
  const [vTradeSym, setVTradeSym] = useState("0050");
  const [vTradeShares, setVTradeShares] = useState("1000");

  // Honor ?tab= query param cleanly
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get("tab");
    if (t === "overlap" || t === "xray") setActiveTab("xray");
    else if (t === "pk") setActiveTab("pk");
    else if (t === "dca") setActiveTab("dca");
    else if (t === "dividend") setActiveTab("dividend");
    else if (t === "journal") setActiveTab("journal");
    else if (t === "ledger") setActiveTab("ledger");
  }, []);

  useEffect(() => {
    try {
      const rawJ = localStorage.getItem("twmi_decision_journal_v3");
      if (rawJ) {
        const parsed = JSON.parse(rawJ);
        if (Array.isArray(parsed)) setJournalNotes(parsed);
      }
      const rawV = localStorage.getItem("twmi_virtual_challenge_v3");
      if (rawV) {
        const parsedV = JSON.parse(rawV) as VirtualPaperAccount;
        if (typeof parsedV?.cashNtd === "number" && Array.isArray(parsedV?.positions)) {
          setVirtualAcc(parsedV);
        }
      }
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    const cachedDiv = readSwrCache<DividendFillResponse>("longterm_div_fill");
    if (cachedDiv) setDivData(cachedDiv);
    const cachedOv =
      readSwrCache<MarketOverviewResponse>("home_v3_overview") ??
      readSwrCache<MarketOverviewResponse>("overview");
    if (cachedOv) setOverview(cachedOv);

    fetchApi<DividendFillResponse>("/longterm/dividend-fill")
      .then((res) => {
        setDivData(res);
        writeSwrCache("longterm_div_fill", res);
      })
      .catch(() => null);
    fetchApi<MarketOverviewResponse>("/market/overview")
      .then((res) => {
        setOverview(res);
        writeSwrCache("overview", res);
      })
      .catch(() => null);
  }, []);

  // Run Global Shock Simulator when on X-Ray tab or scenario/holdings change
  useEffect(() => {
    if (activeTab !== "xray") return;
    const positionsForShock =
      activePortfolioPositions.length > 0 ? activePortfolioPositions : [{ symbol: "0050", shares: 1000, avgCost: 90 }];
    setShockLoading(true);
    fetchApi<PortfolioShockResponse>("/portfolio/shock-simulator", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenario_code: shockScenario,
        positions: positionsForShock,
      }),
    })
      .then(setShockData)
      .catch(() => null)
      .finally(() => setShockLoading(false));
  }, [activeTab, shockScenario, activePortfolioPositions]);

  useEffect(() => {
    if (activeTab !== "xray") return;
    fetchApi<EtfOverlapResponse>(
      `/longterm/etf-overlap?sym_a=${encodeURIComponent(etfA)}&sym_b=${encodeURIComponent(etfB)}&capital_ntd=${ovlCapital}&years=10`
    )
      .then(setOvlData)
      .catch(() => null);
  }, [activeTab, etfA, etfB, ovlCapital]);

  // Run Stock/ETF PK & Historical Time Machine
  useEffect(() => {
    if (activeTab !== "pk" || simSubMode !== "pk") return;
    setPkLoading(true);
    fetchApi<StockPkAndTimemachineResponse>(
      `/longterm/pk-and-timemachine?sym_a=${encodeURIComponent(pkSymA)}&sym_b=${encodeURIComponent(pkSymB)}&months=${pkMonths}&lump_sum_ntd=${pkCapital}`
    )
      .then(setPkData)
      .catch(() => null)
      .finally(() => setPkLoading(false));
  }, [activeTab, simSubMode, pkSymA, pkSymB, pkMonths, pkCapital]);

  const runDca = useCallback(async () => {
    setDcaLoading(true);
    try {
      const res = await fetchApi<DcaBacktestResponse>("/longterm/dca-backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: dcaSym,
          monthly_ntd: dcaMonthly,
          pay_day: dcaPayDay,
          months: dcaMonths,
        }),
      });
      setDcaRes(res);
    } catch {
      // Keep prior result
    } finally {
      setDcaLoading(false);
    }
  }, [dcaSym, dcaMonthly, dcaPayDay, dcaMonths]);

  useEffect(() => {
    if (activeTab === "dca") {
      runDca();
    }
  }, [activeTab, runDca]);

  // Live quote lookup map (P0 3.2: NEVER convert unknown yield `null` into fake `0`!)
  const quoteBySym = useMemo(() => {
    const map = new Map<
      string,
      {
        price: number | null;
        name_zh: string;
        yield_pct: number | null;
        freq_zh: string;
        latest_ex: string | null;
        source_name: string | null;
        market_time_iso: string | null;
      }
    >();
    for (const q of overview?.quotes ?? []) {
      map.set(q.symbol, {
        price: typeof q.price === "number" && q.price > 0 ? q.price : null,
        name_zh: q.name_zh,
        yield_pct: typeof q.dividend_yield_pct === "number" ? q.dividend_yield_pct : null,
        freq_zh: q.dividend_policy || "配息標的",
        latest_ex: null,
        source_name: q.source_name ?? null,
        market_time_iso: q.market_time_iso ?? null,
      });
    }
    for (const d of divData?.leaderboard ?? []) {
      const prev = map.get(d.symbol);
      map.set(d.symbol, {
        price: prev?.price ?? (d.price > 0 ? d.price : null),
        name_zh: d.name_zh,
        yield_pct:
          typeof d.indicated_yield_pct === "number"
            ? d.indicated_yield_pct
            : (prev?.yield_pct ?? null),
        freq_zh: d.dividend_freq_zh,
        latest_ex: d.latest_ex_date,
        source_name: prev?.source_name ?? "歷史日K與除息實算",
        market_time_iso: prev?.market_time_iso ?? divData?.as_of_iso ?? null,
      });
    }
    return map;
  }, [overview, divData]);

  // Personal / Demo Holdings Summary (P0 3.2: NEVER use avgCost as curPx; missing quote -> null P&L!)
  const portfolioSummary = useMemo(() => {
    const rows = activePortfolioPositions.map((h) => {
      const info = quoteBySym.get(h.symbol);
      const curPx = info?.price != null && info.price > 0 ? info.price : null;
      const cost = h.shares * h.avgCost;
      const mktVal = curPx !== null ? h.shares * curPx : null;
      const pnl = mktVal !== null ? mktVal - cost : null;
      const pnlPct = pnl !== null && cost > 0 ? (pnl / cost) * 100 : null;
      const estDiv =
        mktVal !== null && info?.yield_pct != null ? mktVal * (info.yield_pct / 100) : null;
      return {
        ...h,
        name_zh: info?.name_zh ?? h.symbol,
        freq_zh: info?.freq_zh ?? "依公告",
        latest_ex: info?.latest_ex ?? null,
        curPx,
        cost,
        mktVal,
        pnl,
        pnlPct,
        estDiv,
      };
    });
    const totalCost = rows.reduce((s, r) => s + r.cost, 0);
    const missingQuoteCount = rows.filter((r) => r.mktVal === null).length;
    const allQuotesReady = rows.length > 0 && missingQuoteCount === 0;
    const totalValue = allQuotesReady ? rows.reduce((s, r) => s + (r.mktVal ?? 0), 0) : null;
    const knownDivRows = rows.filter((r) => r.estDiv !== null);
    const estAnnualDiv =
      allQuotesReady && knownDivRows.length > 0
        ? knownDivRows.reduce((s, r) => s + (r.estDiv ?? 0), 0)
        : null;
    const totalPnl = totalValue !== null ? totalValue - totalCost : null;
    const totalPnlPct =
      totalPnl !== null && totalCost > 0 ? (totalPnl / totalCost) * 100 : null;
    return {
      rows,
      totalCost,
      totalValue,
      totalPnl,
      totalPnlPct,
      estAnnualDiv,
      allQuotesReady,
      missingQuoteCount,
    };
  }, [activePortfolioPositions, quoteBySym]);

  // Compound Wealth Simulator Series (Pure functional calculation)
  const wealthSim = useMemo(() => {
    const rMonth = wAnnualPct / 100 / 12;
    const points: Array<{ year: number; principal: number; total: number }> = [];
    for (let y = 0; y <= wYears; y++) {
      const n = y * 12;
      const principal = wInitial + wMonthly * n;
      const total =
        n === 0
          ? wInitial
          : rMonth > 0
            ? wInitial * Math.pow(1 + rMonth, n) +
              wMonthly * ((Math.pow(1 + rMonth, n) - 1) / rMonth)
            : principal;
      points.push({ year: y, principal: Math.round(principal), total: Math.round(total) });
    }
    const last = points[points.length - 1] ?? { year: wYears, principal: wInitial, total: wInitial };
    return {
      points,
      finalTotal: last.total,
      finalPrincipal: last.principal,
      compoundGain: last.total - last.principal,
    };
  }, [wInitial, wMonthly, wYears, wAnnualPct]);

  // DCA SVG Curve Geometry
  const dcaSvg = useMemo(() => {
    const pts = dcaRes?.curve ?? [];
    if (pts.length < 2) return null;
    const W = 720;
    const H = 230;
    const padX = 16;
    const padY = 18;
    const vals = pts.flatMap((p) => [p.invested_ntd, p.price_only_ntd, p.total_return_ntd]);
    const minV = Math.min(...vals) * 0.96;
    const maxV = Math.max(...vals) * 1.03;
    const span = Math.max(1, maxV - minV);
    const toX = (i: number) => padX + (i / (pts.length - 1)) * (W - padX * 2);
    const toY = (v: number) => padY + ((maxV - v) / span) * (H - padY * 2);

    const invPath = pts
      .map((p, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)},${toY(p.invested_ntd).toFixed(1)}`)
      .join(" ");
    const poPath = pts
      .map((p, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)},${toY(p.price_only_ntd).toFixed(1)}`)
      .join(" ");
    const trPath = pts
      .map((p, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)},${toY(p.total_return_ntd).toFixed(1)}`)
      .join(" ");
    const trArea = `${trPath} L ${toX(pts.length - 1).toFixed(1)},${H - padY} L ${toX(0).toFixed(1)},${H - padY} Z`;
    return { W, H, invPath, poPath, trPath, trArea, first: pts[0].month, last: pts[pts.length - 1].month };
  }, [dcaRes]);

  // Virtual 1M Challenge Live Metrics & Risk Grade (P0 3.2: Never substitute avgPrice when live quote is missing)
  const virtualEval = useMemo(() => {
    const posRows = virtualAcc.positions.map((p) => {
      const qPx = quoteBySym.get(p.symbol)?.price ?? null;
      const val = qPx !== null ? p.shares * qPx : null;
      const cost = p.shares * p.avgPrice;
      return { ...p, livePx: qPx, val, pnl: val !== null ? val - cost : null };
    });
    const quotesReady = posRows.every((r) => r.livePx !== null);
    const posTotal = quotesReady ? posRows.reduce((s, r) => s + (r.val ?? 0), 0) : null;
    const totalEquity = posTotal !== null ? virtualAcc.cashNtd + posTotal : null;
    const returnPct = totalEquity !== null ? ((totalEquity / 1_000_000) - 1) * 100 : null;
    const maxSingleWeight =
      totalEquity && totalEquity > 0
        ? Math.max(0, ...posRows.map((r) => ((r.val ?? 0) / totalEquity) * 100))
        : 0;
    const cashRatio = totalEquity && totalEquity > 0 ? (virtualAcc.cashNtd / totalEquity) * 100 : 100;

    let riskGrade = quotesReady ? "A 穩健均衡" : "待行情同步";
    if (quotesReady) {
      if (maxSingleWeight <= 45 && cashRatio >= 15 && posRows.length >= 2) {
        riskGrade = "A+ 分散控管優良";
      } else if (maxSingleWeight >= 75) {
        riskGrade = "C 單一重倉集中";
      } else if (cashRatio < 5) {
        riskGrade = "B 滿倉低緩衝";
      }
    }
    return { posRows, totalEquity, returnPct, riskGrade, cashRatio, quotesReady };
  }, [virtualAcc, quoteBySym]);

  const handleAddJournalNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteThesis.trim()) return;
    const px = quoteBySym.get(noteSym)?.price ?? null;
    if (px === null || px <= 0) return;
    const next: DecisionNote[] = [
      {
        id: `note-${Date.now()}`,
        date: new Date().toISOString().slice(0, 10),
        symbol: noteSym,
        stance: noteStance,
        entryPrice: px,
        thesis: noteThesis.trim(),
      },
      ...journalNotes,
    ];
    setJournalNotes(next);
    setNoteThesis("");
    try {
      localStorage.setItem("twmi_decision_journal_v3", JSON.stringify(next));
    } catch {
      // Ignore
    }
  };

  const handleVirtualBuy = () => {
    const sh = Math.max(1, Math.round(Number(vTradeShares) || 0));
    const px = quoteBySym.get(vTradeSym)?.price ?? 0;
    if (px <= 0) return;
    const cost = sh * px;
    if (cost > virtualAcc.cashNtd) return;

    const exists = virtualAcc.positions.find((p) => p.symbol === vTradeSym);
    const nextPos = exists
      ? virtualAcc.positions.map((p) =>
          p.symbol === vTradeSym
            ? {
                symbol: p.symbol,
                shares: p.shares + sh,
                avgPrice: (p.shares * p.avgPrice + cost) / (p.shares + sh),
              }
            : p
        )
      : [...virtualAcc.positions, { symbol: vTradeSym, shares: sh, avgPrice: px }];

    const nextAcc = { cashNtd: Math.round(virtualAcc.cashNtd - cost), positions: nextPos };
    setVirtualAcc(nextAcc);
    try {
      localStorage.setItem("twmi_virtual_challenge_v3", JSON.stringify(nextAcc));
    } catch {
      // Ignore
    }
  };

  const handleResetVirtual = () => {
    setVirtualAcc(DEFAULT_VIRTUAL_ACCOUNT);
    try {
      localStorage.setItem("twmi_virtual_challenge_v3", JSON.stringify(DEFAULT_VIRTUAL_ACCOUNT));
    } catch {
      // Ignore
    }
  };

  return (
    <div className="space-y-4">
      {/* Unified Portfolio & Long-Term Wealth Hub Header + Calm Matte Navigation */}
      <section className="terminal-card p-5 space-y-3.5 anim-card-enter">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h1 className="text-base sm:text-lg font-extrabold flex items-center gap-2 text-[var(--text-primary)]">
              <Briefcase className="w-5 h-5 text-teal-400" />
              <span>投資組合風控與長期存股中心</span>
            </h1>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              支援個人持股損益與配息試算、ETF 重疊穿透健檢，以及免登入即可使用的定期定額、標的對決與填息工具
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isDemoPortfolio ? (
              <button
                type="button"
                onClick={exitDemoPortfolio}
                className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-200 text-xs font-bold cursor-pointer"
              >
                退出示範組合
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setShowSyncModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-teal-400/45 text-xs font-semibold text-slate-200 cursor-pointer transition"
            >
              <CloudUpload className="w-3.5 h-3.5 text-teal-300" />
              <span>跨裝置同步／備份</span>
            </button>
            <button
              type="button"
              onClick={togglePrivacyMode}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition ${
                privacyMode
                  ? "bg-slate-800 border-teal-400/45 text-teal-300"
                  : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white"
              }`}
              title="一鍵隱藏資產金額與持有股數"
            >
              {privacyMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{privacyMode ? "已隱藏金額" : "隱藏金額"}</span>
            </button>
            <span className="text-xs num-mono text-slate-300 font-semibold">
              {activePortfolioPositions.length === 0
                ? "目前持股：0 檔"
                : portfolioSummary.totalValue !== null
                  ? privacyMode
                    ? `${isDemoPortfolio ? "示範市值" : "總市值"}：NT$ •••••`
                    : `${isDemoPortfolio ? "示範市值" : "總市值"}：NT$ ${Math.round(portfolioSummary.totalValue).toLocaleString()}`
                  : "報價同步中…"}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto no-scrollbar items-center gap-1.5 bg-[var(--bg-surface-2)]/85 p-1.5 rounded-2xl border border-[var(--border-subtle)] text-xs max-w-full">
            {(
              [
                ["ledger", "持股記帳與配息", Coins],
                ["xray", "ETF穿透健檢・壓力測試", PieChart],
                ["pk", "標的對決・時光機", Swords],
                ["dca", "定期定額回測", TrendingUp],
                ["dividend", "除權息與填息排行", CalendarDays],
                ["journal", "決策筆記・模擬賽", BookOpen],
              ] as const
            ).map(([code, lbl, Icon]) => (
              <button
                key={code}
                type="button"
                onClick={() => setActiveTab(code)}
                className={`touch-target shrink-0 px-3 py-1.5 rounded-xl font-medium inline-flex items-center gap-1.5 cursor-pointer transition border ${
                  activeTab === code
                    ? "bg-teal-400/12 text-teal-300 border-teal-400/30 hover:bg-teal-400/20 font-semibold"
                    : "text-[var(--text-secondary)] hover:text-white border-transparent"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{lbl}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <Link
              href="/compare"
              className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-teal-400/40 text-slate-300 font-medium"
            >
              多標的比較專頁 →
            </Link>
            <Link
              href="/etf"
              className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-teal-400/40 text-slate-300 font-medium"
            >
              ETF 研究專頁 →
            </Link>
          </div>
        </div>
      </section>

      {/* TAB 1: 持股記帳與個人股息月曆 + 高熵 6碼雲端同步 */}
      {activeTab === "ledger" && (
        <div className="space-y-4 anim-card-enter">
          {isDemoPortfolio && (
            <div className="terminal-card p-3.5 border-amber-400/45 bg-amber-500/10 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="text-amber-100">
                <strong className="text-amber-300">【示範投資組合體驗中】</strong>
                目前顯示系統內建的示範配置（0050 / 00878 / 2330），僅供體驗功能，<strong>絕不會混入您的正式個人帳本或上傳雲端同步</strong>。輸入下方表單新增任一真實持股即可自動切換回個人帳本。
              </div>
              <button
                type="button"
                onClick={exitDemoPortfolio}
                className="px-3 py-1.5 rounded-xl bg-amber-400 text-slate-950 font-extrabold cursor-pointer shrink-0"
              >
                退出示範・返回空白個人帳本
              </button>
            </div>
          )}

          <section className="terminal-card p-5 space-y-4">
            {/* Uniform Calm 4-Card Summary Grid (No lone neon 4th card when empty; calculation note tucked in ⓘ) */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs num-mono">
              <div className="terminal-subcard p-3.5">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">
                  {isDemoPortfolio ? "示範組合總成本" : "個人總持股成本"}
                </div>
                <div
                  className={`text-base sm:text-lg font-extrabold mt-0.5 ${
                    activePortfolioPositions.length === 0 ? "text-[var(--text-muted)]" : "text-[var(--text-primary)]"
                  }`}
                >
                  {activePortfolioPositions.length === 0
                    ? "—"
                    : privacyMode
                      ? "NT$ •••••"
                      : `NT$ ${Math.round(portfolioSummary.totalCost).toLocaleString()}`}
                </div>
              </div>
              <div className="terminal-subcard p-3.5">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">目前即時總市值</div>
                <div
                  className={`text-base sm:text-lg font-extrabold mt-0.5 ${
                    activePortfolioPositions.length === 0 ? "text-[var(--text-muted)]" : "text-slate-100"
                  }`}
                >
                  {activePortfolioPositions.length === 0
                    ? "—"
                    : portfolioSummary.totalValue !== null
                      ? privacyMode
                        ? "NT$ •••••"
                        : `NT$ ${Math.round(portfolioSummary.totalValue).toLocaleString()}`
                      : "待取得行情"}
                </div>
              </div>
              <div className="terminal-subcard p-3.5">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">未實現總損益</div>
                <div
                  className={`text-base sm:text-lg font-extrabold mt-0.5 ${
                    activePortfolioPositions.length === 0 || portfolioSummary.totalPnl === null
                      ? "text-[var(--text-muted)]"
                      : portfolioSummary.totalPnl >= 0
                        ? "mkt-up-text"
                        : "mkt-down-text"
                  }`}
                >
                  {activePortfolioPositions.length === 0
                    ? "—"
                    : portfolioSummary.totalPnl !== null && portfolioSummary.totalPnlPct !== null
                      ? privacyMode
                        ? `•••• (${portfolioSummary.totalPnlPct >= 0 ? "+" : ""}${portfolioSummary.totalPnlPct.toFixed(2)}%)`
                        : `${portfolioSummary.totalPnl >= 0 ? "+" : ""}${Math.round(portfolioSummary.totalPnl).toLocaleString()} (${portfolioSummary.totalPnlPct >= 0 ? "+" : ""}${portfolioSummary.totalPnlPct.toFixed(2)}%)`
                      : "待取得行情"}
                </div>
              </div>
              <div
                className={`terminal-subcard p-3.5 ${
                  activePortfolioPositions.length > 0 ? "border border-teal-400/35" : ""
                }`}
              >
                <div className="font-sans text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
                  <span>預估年度股息現金流</span>
                  <span
                    title="僅依據具備公開近 12 個月除息紀錄之標的實算現金流；尚未公布殖利率之標的絕不誤當作 0 計算。"
                    className="cursor-help"
                  >
                    <HelpCircle className="w-3 h-3" />
                  </span>
                </div>
                <div
                  className={`text-base sm:text-lg font-extrabold mt-0.5 whitespace-nowrap ${
                    activePortfolioPositions.length === 0 ? "text-[var(--text-muted)]" : "text-teal-300"
                  }`}
                >
                  {activePortfolioPositions.length === 0
                    ? "—"
                    : portfolioSummary.estAnnualDiv !== null
                      ? privacyMode
                        ? "NT$ ••••• / 年"
                        : `NT$ ${Math.round(portfolioSummary.estAnnualDiv).toLocaleString()} / 年`
                      : "待除息資料"}
                </div>
                {activePortfolioPositions.length > 0 && portfolioSummary.estAnnualDiv !== null && (
                  <div className="font-sans text-[11px] text-[var(--text-secondary)]">
                    約每月 NT$ {Math.round(portfolioSummary.estAnnualDiv / 12).toLocaleString()}
                  </div>
                )}
              </div>
            </div>

            {/* Balanced Full-Width Add / Import Position Bar (Zero right-side empty void + CSV sample & broker hint) */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const sh = Number(posShares);
                const ac = Number(posCost);
                if (posSym.trim() && sh > 0 && ac >= 0) {
                  upsertHoldingPosition({
                    symbol: posSym.trim().toUpperCase(),
                    shares: sh,
                    avgCost: ac,
                  });
                  setPosSym("");
                  setPosShares("");
                  setPosCost("");
                }
              }}
              className="terminal-subcard p-3.5 space-y-2.5 text-xs"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-12 gap-2.5 items-end">
                <label className="space-y-1 lg:col-span-2">
                  <span className="text-[var(--text-muted)] block">台股／ETF 代號</span>
                  <input
                    value={posSym}
                    onChange={(e) => setPosSym(e.target.value.toUpperCase())}
                    placeholder="例：0050"
                    className="w-full px-3 py-2 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] num-mono font-semibold text-white placeholder:text-slate-500 placeholder:font-normal focus:outline-none focus:border-teal-400/50"
                  />
                </label>
                <label className="space-y-1 lg:col-span-3">
                  <span className="text-[var(--text-muted)] block">持有股數（1 張 = 1,000 股）</span>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={posShares}
                    onChange={(e) => setPosShares(e.target.value)}
                    placeholder="例：1000"
                    className="w-full px-3 py-2 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] num-mono font-semibold text-white placeholder:text-slate-500 placeholder:font-normal focus:outline-none focus:border-teal-400/50"
                  />
                </label>
                <label className="space-y-1 lg:col-span-3">
                  <span className="text-[var(--text-muted)] block">買入均價（元）</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={posCost}
                    onChange={(e) => setPosCost(e.target.value)}
                    placeholder="例：90.00"
                    className="w-full px-3 py-2 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] num-mono font-semibold text-white placeholder:text-slate-500 placeholder:font-normal focus:outline-none focus:border-teal-400/50"
                  />
                </label>

                <div className="sm:col-span-3 lg:col-span-4 flex items-center gap-2 min-w-0">
                  <button
                    type="submit"
                    className="touch-target flex-1 min-w-0 px-3 py-2 rounded-xl bg-teal-400/90 hover:bg-teal-300 text-slate-950 font-semibold shadow-[0_0_20px_rgba(45,212,191,0.18)] inline-flex items-center justify-center gap-1 cursor-pointer transition whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" /> 新增
                  </button>

                  <label
                    title="支援元大、富邦、國泰、永豐、凱基等庫存匯出 CSV，或「symbol,shares,avgCost」三欄格式"
                    className="touch-target px-3 py-2 rounded-xl bg-[var(--bg-surface-1)] hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-slate-200 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <span>匯入 CSV</span>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          const text = String(reader.result || "");
                          const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
                          for (const line of lines) {
                            const parts = line.split(",").map((s) => s.replace(/^"|"$/g, "").trim());
                            if (parts.length < 2) continue;
                            const symMatch = parts[0].toUpperCase().match(/\d{4,6}[A-Z]?/);
                            const sym = symMatch ? symMatch[0] : parts[0].toUpperCase();
                            const sh = Number(parts[1].replace(/,/g, ""));
                            const ac = Number((parts[2] ?? "0").replace(/,/g, ""));
                            if (!sym || sym === "SYMBOL" || sym.includes("代號") || !Number.isFinite(sh) || sh <= 0) continue;
                            upsertHoldingPosition({
                              symbol: sym,
                              shares: sh,
                              avgCost: Number.isFinite(ac) && ac >= 0 ? ac : 0,
                            });
                          }
                        };
                        reader.readAsText(file);
                        e.target.value = "";
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => {
                      const sample = "\uFEFFsymbol,shares,avgCost\n0050,2000,91.50\n00878,5000,22.10\n2330,300,980.00";
                      const blob = new Blob([sample], { type: "text/csv;charset=utf-8;" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = "twmi-portfolio-sample.csv";
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="touch-target px-2.5 py-2 rounded-xl bg-[var(--bg-surface-1)] hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white font-medium cursor-pointer whitespace-nowrap"
                  >
                    範例檔
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                <span>
                  CSV 匯入支援台灣主要券商（元大、富邦、國泰、永豐、凱基）庫存欄位或「代號, 股數, 均價」格式；所有帳本預設僅存於您的瀏覽器本機。
                </span>
                <div className="flex items-center gap-2">
                  {!isDemoPortfolio && holdingsLedger.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const csvBody = [
                            "symbol,shares,avgCost",
                            ...holdingsLedger.map((h) => `${h.symbol},${h.shares},${h.avgCost}`),
                          ].join("\n");
                          const blob = new Blob([csvBody], { type: "text/csv;charset=utf-8;" });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = `twmi-portfolio-${new Date().toISOString().slice(0, 10)}.csv`;
                          a.click();
                          URL.revokeObjectURL(url);
                        }}
                        className="text-teal-300 hover:underline font-semibold cursor-pointer inline-flex items-center gap-1"
                      >
                        <Download className="w-3 h-3" /> 匯出 CSV
                      </button>
                      <button
                        type="button"
                        onClick={clearPersonalHoldingsLedger}
                        className="text-rose-300 hover:underline font-semibold cursor-pointer"
                      >
                        清空本機持股
                      </button>
                    </>
                  )}
                </div>
              </div>
            </form>

            {activePortfolioPositions.length === 0 ? (
              /* Benefit-Driven Empty State with Blurred SVG Risk Dashboard Preview */
              <div className="relative rounded-2xl border border-white/[0.08] bg-[#131D33]/65 p-5 sm:p-7 overflow-hidden">
                <div
                  aria-hidden="true"
                  className="grid grid-cols-1 sm:grid-cols-3 gap-3 opacity-25 blur-[2px] select-none pointer-events-none mb-2"
                >
                  <div className="rounded-xl bg-slate-800/90 p-3.5 space-y-1">
                    <div className="text-[11px] text-slate-400">大盤回檔 -5% 壓力測試</div>
                    <div className="num-mono text-base font-bold text-emerald-300">預估波動 -4.3% (-NT$ 51,200)</div>
                    <div className="h-1.5 rounded-full bg-slate-700 overflow-hidden">
                      <div className="h-full w-3/5 bg-emerald-400" />
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-800/90 p-3.5 space-y-1">
                    <div className="text-[11px] text-slate-400">ETF 成分股重疊穿透</div>
                    <div className="num-mono text-base font-bold text-amber-300">台積電實際總曝險 44.8%</div>
                    <div className="h-1.5 rounded-full bg-slate-700 overflow-hidden">
                      <div className="h-full w-2/3 bg-amber-400" />
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-800/90 p-3.5 space-y-1">
                    <div className="text-[11px] text-slate-400">未來 12 個月預估現金流</div>
                    <div className="num-mono text-base font-bold text-teal-300">NT$ 58,400（月均 NT$ 4,866）</div>
                    <div className="h-1.5 rounded-full bg-slate-700 overflow-hidden">
                      <div className="h-full w-4/5 bg-teal-400" />
                    </div>
                  </div>
                </div>

                <div className="relative z-10 text-center space-y-3 max-w-xl mx-auto pt-1">
                  <div className="text-sm sm:text-base font-extrabold text-[var(--text-primary)]">
                    輸入持股，立即解鎖 ETF 重疊穿透、大盤壓力測試與配息日曆
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                    自動幫您拆解多檔 ETF 背後的真實台積電與科技股集中度，並試算大盤回檔時的預估波動金額。想先看看完整效果？可一鍵開啟獨立隔離的示範組合。
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={enableDemoPortfolio}
                      className="px-4 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 text-amber-200 text-xs font-extrabold cursor-pointer transition"
                    >
                      ✨ 體驗示範投資組合（0050 + 00878 + 2330）
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab("dca")}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600/60 text-slate-200 text-xs font-semibold cursor-pointer transition"
                    >
                      免記帳先玩定期定額回測 →
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                {/* 3-Sentence Personal Risk & Look-Through Insights Strip (High-value personalized hook!) */}
                {portfolioSummary.totalValue !== null && portfolioSummary.totalValue > 0 && (() => {
                  const totVal = portfolioSummary.totalValue;
                  const tsmcWeights: Record<string, number> = {
                    "2330": 1.0,
                    "0050": 0.572,
                    "006208": 0.571,
                    "00631L": 1.14,
                    "00981A": 0.105,
                    "009816": 0.31,
                  };
                  const tsmcNtd = portfolioSummary.rows.reduce(
                    (acc, r) => acc + (r.mktVal ?? 0) * (tsmcWeights[r.symbol] ?? 0),
                    0
                  );
                  const tsmcPct = (tsmcNtd / totVal) * 100;
                  const weightedBeta = portfolioSummary.rows.reduce((acc, r) => {
                    const w = (r.mktVal ?? 0) / totVal;
                    const beta =
                      r.symbol === "00631L"
                        ? 2.0
                        : ["2330", "2317", "2454", "2382", "3231"].includes(r.symbol)
                          ? 1.18
                          : ["00878", "0056", "00713", "00919"].includes(r.symbol)
                            ? 0.68
                            : 0.96;
                    return acc + w * beta;
                  }, 0);
                  const drawdown5Pct = -(5.0 * weightedBeta);
                  const drawdown5Ntd = Math.round(totVal * (drawdown5Pct / 100));

                  return (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                      <div className="rounded-xl bg-slate-900/70 border border-slate-700/60 p-3 space-y-1">
                        <div className="text-[11px] text-[var(--text-muted)] font-semibold">
                          1. 大盤回檔 -5% 壓力測試
                        </div>
                        <div className="font-bold text-slate-100">
                          預估組合回撤{" "}
                          <span className="num-mono mkt-down-text">{drawdown5Pct.toFixed(1)}%</span>
                          {!privacyMode && (
                            <span className="num-mono text-[var(--text-secondary)] ml-1">
                              （約 NT$ {drawdown5Ntd.toLocaleString()}）
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="rounded-xl bg-slate-900/70 border border-slate-700/60 p-3 space-y-1">
                        <div className="text-[11px] text-[var(--text-muted)] font-semibold">
                          2. ETF 穿透後台積電實際曝險
                        </div>
                        <div className="font-bold text-slate-100">
                          合計佔總資產{" "}
                          <span
                            className={`num-mono ${
                              tsmcPct >= 40 ? "text-amber-300" : "text-teal-300"
                            }`}
                          >
                            {tsmcPct.toFixed(1)}%
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)] font-normal ml-1.5">
                            {tsmcPct >= 40 ? "（單一權值集中偏高）" : "（分散度適中）"}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setActiveTab("xray")}
                        className="rounded-xl bg-slate-900/70 hover:bg-slate-800/80 border border-teal-400/35 p-3 text-left flex items-center justify-between gap-2 cursor-pointer transition"
                      >
                        <div className="space-y-1">
                          <div className="text-[11px] text-teal-300 font-semibold">
                            3. 進階穿透與關稅壓力模擬
                          </div>
                          <div className="font-bold text-slate-100">
                            開啟完整成分 X 光與情境測試
                          </div>
                        </div>
                        <TrendingUp className="w-4 h-4 text-teal-300 shrink-0" />
                      </button>
                    </div>
                  );
                })()}
                {/* Mobile Holdings Cards */}
                <div className="md:hidden space-y-2 text-xs num-mono">
                  {portfolioSummary.rows.map((r) => (
                    <div key={r.symbol} className="terminal-subcard p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <Link
                            href={`/stock/${encodeURIComponent(r.symbol)}`}
                            className="font-extrabold text-sm text-teal-300 hover:underline"
                          >
                            {r.symbol}
                          </Link>
                          <span className="font-sans text-[var(--text-secondary)] ml-1.5">
                            {r.name_zh}
                          </span>
                        </div>
                        {!isDemoPortfolio && (
                          <button
                            type="button"
                            aria-label={`移除 ${r.symbol}`}
                            onClick={() => removeHoldingPosition(r.symbol)}
                            className="p-1.5 rounded-lg bg-[var(--bg-surface-1)] text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                        <span>
                          {privacyMode ? "•••• 股" : `${r.shares.toLocaleString()} 股`} · 均價 {r.avgCost.toFixed(2)}
                        </span>
                        <span>
                          現價{" "}
                          <strong className="text-white">
                            {r.curPx !== null ? r.curPx.toFixed(2) : "待取得行情"}
                          </strong>
                        </span>
                      </div>
                      <div className="flex items-center justify-between pt-0.5">
                        <span
                          className={`font-extrabold ${
                            r.pnl === null
                              ? "text-[var(--text-muted)]"
                              : r.pnl >= 0
                                ? "mkt-up-text"
                                : "mkt-down-text"
                          }`}
                        >
                          {r.pnl !== null && r.pnlPct !== null
                            ? privacyMode
                              ? `損益 •••• (${r.pnlPct >= 0 ? "+" : ""}${r.pnlPct.toFixed(2)}%)`
                              : `損益 ${r.pnl >= 0 ? "+" : ""}${Math.round(r.pnl).toLocaleString()} (${r.pnlPct >= 0 ? "+" : ""}${r.pnlPct.toFixed(2)}%)`
                            : "待取得行情（不以成本代現價）"}
                        </span>
                        <span className="text-emerald-300 text-[11px]">
                          {r.estDiv !== null
                            ? privacyMode
                              ? "年息約 NT$ •••••"
                              : `年息約 NT$ ${Math.round(r.estDiv).toLocaleString()}`
                            : "待除息資料"}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Holdings Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                      <tr>
                        <th className="py-2 pr-2">標的</th>
                        <th className="py-2 px-2">配息頻率 / 最近除息</th>
                        <th className="py-2 px-2 text-right">持有股數</th>
                        <th className="py-2 px-2 text-right">買入均價</th>
                        <th className="py-2 px-2 text-right">目前現價</th>
                        <th className="py-2 px-2 text-right">未實現損益</th>
                        <th className="py-2 px-2 text-right">預估年息現金流</th>
                        <th className="py-2 pl-2 text-right">{isDemoPortfolio ? "模式" : "移除"}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]/60 num-mono">
                      {portfolioSummary.rows.map((r) => (
                        <tr key={r.symbol}>
                          <td className="py-2.5 pr-2">
                            <Link
                              href={`/stock/${encodeURIComponent(r.symbol)}`}
                              className="font-extrabold text-teal-300 hover:underline"
                            >
                              {r.symbol}
                            </Link>
                            <span className="font-sans text-[var(--text-secondary)] ml-1.5">
                              {r.name_zh}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 font-sans text-[11px] text-[var(--text-secondary)]">
                            {r.freq_zh}
                            {r.latest_ex ? ` · 近次 ${r.latest_ex}` : ""}
                          </td>
                          <td className="py-2.5 px-2 text-right">
                            {privacyMode ? "••••" : r.shares.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-2 text-right">{r.avgCost.toFixed(2)}</td>
                          <td className="py-2.5 px-2 text-right font-bold text-white">
                            {r.curPx !== null ? r.curPx.toFixed(2) : "待取得行情"}
                          </td>
                          <td
                            className={`py-2.5 px-2 text-right font-extrabold ${
                              r.pnl === null
                                ? "text-[var(--text-muted)]"
                                : r.pnl >= 0
                                  ? "mkt-up-text"
                                  : "mkt-down-text"
                            }`}
                          >
                            {r.pnl !== null && r.pnlPct !== null
                              ? privacyMode
                                ? `•••• (${r.pnlPct >= 0 ? "+" : ""}${r.pnlPct.toFixed(2)}%)`
                                : `${r.pnl >= 0 ? "+" : ""}${Math.round(r.pnl).toLocaleString()} (${r.pnlPct >= 0 ? "+" : ""}${r.pnlPct.toFixed(2)}%)`
                              : "待取得行情"}
                          </td>
                          <td className="py-2.5 px-2 text-right text-emerald-300 font-bold">
                            {r.estDiv !== null
                              ? privacyMode
                                ? "NT$ •••••"
                                : `NT$ ${Math.round(r.estDiv).toLocaleString()}`
                              : "待除息資料"}
                          </td>
                          <td className="py-2.5 pl-2 text-right">
                            {isDemoPortfolio ? (
                              <span className="font-sans text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200">
                                示範
                              </span>
                            ) : (
                              <button
                                type="button"
                                aria-label={`移除 ${r.symbol}`}
                                onClick={() => removeHoldingPosition(r.symbol)}
                                className="p-1 rounded text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

          </section>
        </div>
      )}

      {/* Clean On-Demand Cross-Device Sync Modal (Tucked away from main view to keep empty state calm & friendly) */}
      {showSyncModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="跨裝置同步與雲端備份"
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowSyncModal(false)}
        >
          <div
            className="terminal-card max-w-lg w-full p-5 space-y-4 text-xs border border-slate-700"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-extrabold text-sm text-[var(--text-primary)]">
                <ShieldCheck className="w-4 h-4 text-teal-400" />
                <span>跨裝置持股帳本同步與備份</span>
              </div>
              <button
                type="button"
                aria-label="關閉同步視窗"
                onClick={() => setShowSyncModal(false)}
                className="p-1.5 rounded-lg bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-[var(--text-secondary)] leading-relaxed">
              免註冊即可在電腦與手機間同步自選股與真實持股帳本。點擊「產生配對碼」後，於 15 分鐘內在另一台裝置輸入 6 碼即可完成安全配對（示範組合絕不會混入備份）。
            </p>

            <div className="terminal-subcard p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] text-[var(--text-muted)]">目前配對代碼</div>
                  <div className="num-mono text-base font-extrabold text-white mt-0.5">
                    {syncCode ?? "尚未產生"}
                  </div>
                  {syncPairingExpiresIso && (
                    <div className="text-[11px] text-[var(--text-muted)]">
                      配對有效至 {syncPairingExpiresIso.slice(11, 16)}
                      {syncSecretExists ? ` · 已授權 ${syncAuthorizedDevices} 台裝置` : ""}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={syncBusy}
                  onClick={async () => {
                    setSyncBusy(true);
                    setSyncMsg(null);
                    try {
                      const res = await pushCloudSync();
                      setSyncMsg(`已備份帳本並開啟 15 分鐘配對（代碼 ${res.sync_code}）`);
                    } catch (err) {
                      setSyncMsg(err instanceof Error ? err.message : "同步失敗，請稍後再試");
                    } finally {
                      setSyncBusy(false);
                    }
                  }}
                  className="touch-target px-3.5 py-2 rounded-xl bg-teal-500 text-slate-950 font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <CloudUpload className="w-3.5 h-3.5" /> 備份並產生配對碼
                </button>
              </div>

              <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-2">
                <input
                  value={pullInput}
                  onChange={(e) => setPullInput(e.target.value.toUpperCase())}
                  placeholder="輸入另一台裝置的 6 碼"
                  maxLength={10}
                  className="flex-1 min-w-[140px] px-3 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] num-mono font-bold text-white placeholder:text-slate-500 placeholder:font-normal"
                />
                <button
                  type="button"
                  disabled={syncBusy || !pullInput.trim()}
                  onClick={async () => {
                    setSyncBusy(true);
                    setSyncMsg(null);
                    try {
                      const res = await pullCloudSync(pullInput);
                      setSyncMsg(`已完成配對並載入代碼 ${res.sync_code} 的個人帳本`);
                      setPullInput("");
                    } catch {
                      setSyncMsg("配對失敗：代碼不存在或已超過 15 分鐘有效期限");
                    } finally {
                      setSyncBusy(false);
                    }
                  }}
                  className="touch-target px-3.5 py-1.5 rounded-xl bg-slate-800 border border-slate-600 font-semibold inline-flex items-center gap-1 cursor-pointer text-white"
                >
                  <Download className="w-3.5 h-3.5" /> 配對載入
                </button>
              </div>

              {syncMsg && (
                <div className="text-[11px] text-teal-300 font-semibold">{syncMsg}</div>
              )}
            </div>

            {syncCode && syncSecretExists && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                <span
                  title="採用裝置獨立高熵私密金鑰與 PBKDF2-SHA256 雜湊保護"
                  className="text-[var(--text-muted)] inline-flex items-center gap-1 cursor-help"
                >
                  <Info className="w-3.5 h-3.5" /> 已啟用端點裝置憑證隔離保護
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={syncBusy}
                    onClick={async () => {
                      setSyncBusy(true);
                      try {
                        await revokeOtherSyncDevices();
                        setSyncMsg("已撤銷其他裝置授權");
                      } catch {
                        setSyncMsg("僅原建立裝置可撤銷其他裝置");
                      } finally {
                        setSyncBusy(false);
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-amber-200 hover:border-amber-400/50 cursor-pointer font-semibold"
                  >
                    撤銷其他裝置
                  </button>
                  <button
                    type="button"
                    disabled={syncBusy}
                    onClick={async () => {
                      setSyncBusy(true);
                      try {
                        await deleteCloudSyncProfile();
                        setSyncMsg("已永久刪除雲端備份資料");
                      } catch {
                        setSyncMsg("刪除雲端備份失敗");
                      } finally {
                        setSyncBusy(false);
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-300 hover:bg-rose-500/25 cursor-pointer font-semibold"
                  >
                    刪除雲端備份
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: 投資組合健檢 2.0 (ETF 穿透 X 光 + 重疊費用 + 全球事件影響模擬器) */}
      {activeTab === "xray" && (
        <div className="space-y-4 anim-card-enter">
          {/* Global Event Impact Stress Simulator */}
          <section className="terminal-card neon-gradient-card p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                  <Flame className="w-4 h-4 text-amber-300" />
                  <span>全球事件影響模擬器（針對您目前的持股組合進行壓力測試）</span>
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  模擬國際利率、關稅晶片限制、台幣匯率與 AI 資本支出情境對您資產市值的預估衝擊
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {(
                shockData?.available_scenarios ?? [
                  { code: "TARIFF_CHIP_RESTRICTION", title_zh: "國際關稅升級・半導體出口管制衝擊" },
                  { code: "FED_HIKE_YIELD_SPIKE", title_zh: "聯準會鷹派・美債殖利率急升 (+50bps)" },
                  { code: "TWD_DEPRECIATION_OUTFLOW", title_zh: "外資匯出・新台幣急貶 3%" },
                  { code: "AI_CAPEX_SUPER_CYCLE", title_zh: "北美雲端 AI 資本支出超預期上修 (+15%)" },
                ]
              ).map((sc) => (
                <button
                  key={sc.code}
                  type="button"
                  onClick={() => setShockScenario(sc.code)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    shockScenario === sc.code
                      ? "bg-teal-400 text-slate-950 border-teal-300"
                      : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-white"
                  }`}
                >
                  {sc.title_zh}
                </button>
              ))}
            </div>

            {shockLoading && !shockData ? (
              <div className="text-xs text-[var(--text-muted)] py-4">正在模擬跨市場資產衝擊…</div>
            ) : shockData ? (
              <div className="space-y-3">
                <div className="terminal-subcard p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 items-center text-xs">
                  <div>
                    <div className="text-[11px] text-[var(--text-muted)]">情境說明</div>
                    <div className="font-bold text-white mt-0.5">{shockData.desc_zh}</div>
                  </div>
                  <div className="sm:border-l border-[var(--border-subtle)] sm:pl-3 num-mono">
                    <div className="font-sans text-[11px] text-[var(--text-muted)]">預估資產增減</div>
                    <div
                      className={`text-lg font-black mt-0.5 ${
                        shockData.estimated_impact_ntd >= 0 ? "text-emerald-300" : "text-rose-300"
                      }`}
                    >
                      {shockData.estimated_impact_ntd >= 0 ? "+" : ""}
                      NT$ {shockData.estimated_impact_ntd.toLocaleString()} (
                      {shockData.estimated_impact_pct >= 0 ? "+" : ""}
                      {shockData.estimated_impact_pct}%)
                    </div>
                  </div>
                  <div className="sm:border-l border-[var(--border-subtle)] sm:pl-3 num-mono">
                    <div className="font-sans text-[11px] text-[var(--text-muted)]">壓力後預估總市值</div>
                    <div className="text-lg font-black text-white mt-0.5">
                      NT$ {shockData.post_shock_value_ntd.toLocaleString()}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs num-mono">
                  {shockData.positions.map((p) => (
                    <div
                      key={p.symbol}
                      className="terminal-subcard px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <span className="truncate">
                        <strong className="text-teal-300">{p.symbol}</strong>{" "}
                        <span className="font-sans text-[var(--text-secondary)]">{p.name_zh}</span>
                      </span>
                      <span
                        className={`font-extrabold shrink-0 ${
                          p.shock_ntd === null
                            ? "text-[var(--text-muted)]"
                            : p.shock_ntd >= 0
                              ? "text-emerald-300"
                              : "text-rose-300"
                        }`}
                      >
                        {p.shock_pct >= 0 ? "+" : ""}
                        {p.shock_pct}% (
                        {p.shock_ntd !== null
                          ? `${p.shock_ntd >= 0 ? "+" : ""}${p.shock_ntd.toLocaleString()}`
                          : "待取得行情"}
                        )
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </section>

          {/* Portfolio X-Ray 2.0 (ETF Look-through, Concentration & Fee Analysis) */}
          <PortfolioXRayCard universeItems={overview?.quotes ?? []} />

          {/* Two-ETF Overlap & 10-Year Fee Drag Calculator */}
          <section className="terminal-card p-4 sm:p-5 space-y-3.5">
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-teal-300" />
              <span>兩檔 ETF 成分重疊度與 10 年內扣費用差距試算</span>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <label className="terminal-subcard p-2.5 space-y-1 block">
                <span className="text-[var(--text-muted)]">ETF 甲</span>
                <select
                  value={etfA}
                  onChange={(e) => setEtfA(e.target.value)}
                  className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
                >
                  {(ovlData?.supported_etfs ?? ["0050", "006208", "00878", "0056", "00919", "00981A"]).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="terminal-subcard p-2.5 space-y-1 block">
                <span className="text-[var(--text-muted)]">ETF 乙</span>
                <select
                  value={etfB}
                  onChange={(e) => setEtfB(e.target.value)}
                  className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
                >
                  {(ovlData?.supported_etfs ?? ["0050", "006208", "00878", "0056", "00919", "00981A"]).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="terminal-subcard p-2.5 space-y-1 block">
                <span className="text-[var(--text-muted)]">預計持有本金（10 年試算）</span>
                <select
                  value={ovlCapital}
                  onChange={(e) => setOvlCapital(Number(e.target.value))}
                  className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
                >
                  {[500000, 1000000, 3000000, 5000000].map((c) => (
                    <option key={c} value={c}>
                      NT$ {c.toLocaleString()}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {ovlData?.status === "OK" && ovlData.etf_a && ovlData.etf_b && (
              <div className="terminal-subcard p-3.5 space-y-2 border border-teal-400/35 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-extrabold text-sm text-teal-300">
                    前十大成分股權重重疊度：{ovlData.top10_overlap_weight_pct}%
                  </span>
                  <span className="num-mono text-emerald-300 font-bold">
                    10 年內扣費用差距：NT$ {(ovlData.fee_difference_ntd ?? 0).toLocaleString()}（
                    {ovlData.cheaper_symbol} 較省）
                  </span>
                </div>
                <p className="text-[var(--text-secondary)]">{ovlData.verdict_zh}</p>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: 股票與 ETF 對決 PK ＆ 歷史投資時光機 ＆ 財富成長複利模擬器 */}
      {activeTab === "pk" && (
        <section className="terminal-card p-4 sm:p-5 space-y-4 anim-card-enter">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-xs">
              <button
                type="button"
                onClick={() => setSimSubMode("pk")}
                className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer transition ${
                  simSubMode === "pk"
                    ? "bg-teal-400 text-slate-950"
                    : "text-[var(--text-secondary)] hover:text-white"
                }`}
              >
                ⚔️ 股票與 ETF 對決 ＆ 歷史時光機
              </button>
              <button
                type="button"
                onClick={() => setSimSubMode("wealth")}
                className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer transition ${
                  simSubMode === "wealth"
                    ? "bg-teal-400 text-slate-950"
                    : "text-[var(--text-secondary)] hover:text-white"
                }`}
              >
                🌱 財富成長複利模擬器
              </button>
            </div>
          </div>

          {simSubMode === "pk" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <label className="terminal-subcard p-2.5 space-y-1 block">
                  <span className="text-[var(--text-muted)]">對決標的 A</span>
                  <select
                    value={pkSymA}
                    onChange={(e) => setPkSymA(e.target.value)}
                    className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
                  >
                    {CORE_SYMBOLS.map((s) => (
                      <option key={s} value={s}>
                        {s} {quoteBySym.get(s)?.name_zh ?? ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="terminal-subcard p-2.5 space-y-1 block">
                  <span className="text-[var(--text-muted)]">對決標的 B</span>
                  <select
                    value={pkSymB}
                    onChange={(e) => setPkSymB(e.target.value)}
                    className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
                  >
                    {CORE_SYMBOLS.map((s) => (
                      <option key={s} value={s}>
                        {s} {quoteBySym.get(s)?.name_zh ?? ""}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="terminal-subcard p-2.5 space-y-1 block">
                  <span className="text-[var(--text-muted)]">時光機回溯期間</span>
                  <select
                    value={pkMonths}
                    onChange={(e) => setPkMonths(Number(e.target.value))}
                    className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
                  >
                    <option value={6}>過去 6 個月前買入</option>
                    <option value={12}>過去 1 年前買入</option>
                    <option value={24}>過去 2 年前買入</option>
                  </select>
                </label>
                <label className="terminal-subcard p-2.5 space-y-1 block">
                  <span className="text-[var(--text-muted)]">當時單筆投入金額</span>
                  <select
                    value={pkCapital}
                    onChange={(e) => setPkCapital(Number(e.target.value))}
                    className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
                  >
                    {[100000, 300000, 500000, 1000000].map((v) => (
                      <option key={v} value={v}>
                        NT$ {v.toLocaleString()}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {pkLoading && !pkData ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  正在啟動歷史時光機與含息對決計算…
                </div>
              ) : pkData && pkData.a.status === "OK" && pkData.b.status === "OK" ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
                  {[pkData.a, pkData.b].map((side) => {
                    const isWinner = pkData.winner_by_return === side.symbol;
                    return (
                      <div
                        key={side.symbol}
                        className={`terminal-subcard p-4 space-y-3 ${
                          isWinner ? "border-teal-400/50" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="text-base font-black text-white">
                            <span className="num-mono text-teal-300 mr-1.5">{side.symbol}</span>
                            {side.name_zh}
                          </div>
                          {isWinner && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[11px] font-extrabold inline-flex items-center gap-1">
                              <Award className="w-3 h-3" /> 期間總報酬勝出
                            </span>
                          )}
                        </div>

                        <div className="p-3 rounded-xl bg-[var(--bg-surface-1)]/80 border border-[var(--border-subtle)]">
                          <div className="text-[11px] text-[var(--text-muted)]">
                            歷史時光機（{side.start_date} 投入 NT$ {pkData.lump_sum_ntd.toLocaleString()}）
                          </div>
                          <div className="num-mono text-xl font-black text-white mt-0.5">
                            今日價值 NT$ {(side.final_value_ntd ?? 0).toLocaleString()}
                          </div>
                          <div
                            className={`num-mono text-xs font-bold mt-0.5 ${
                              (side.profit_ntd ?? 0) >= 0 ? "text-emerald-300" : "text-rose-300"
                            }`}
                          >
                            淨損益 {(side.profit_ntd ?? 0) >= 0 ? "+" : ""}
                            {(side.profit_ntd ?? 0).toLocaleString()} 元（含息總報酬{" "}
                            {(side.total_return_pct ?? 0) >= 0 ? "+" : ""}
                            {side.total_return_pct}%）
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 num-mono">
                          <div className="p-2 rounded-lg bg-[var(--bg-surface-1)]/50">
                            <div className="font-sans text-[10px] text-[var(--text-muted)]">
                              年化波動率 / 最大回撤
                            </div>
                            <div className="font-bold text-white mt-0.5">
                              {side.annualized_vol_pct}% / {side.max_drawdown_pct}%
                            </div>
                          </div>
                          <div className="p-2 rounded-lg bg-[var(--bg-surface-1)]/50">
                            <div className="font-sans text-[10px] text-[var(--text-muted)]">
                              AI 八因子分 / 除息次數
                            </div>
                            <div className="font-bold text-teal-300 mt-0.5">
                              {side.ai_factor_score != null
                                ? `${side.ai_factor_score > 0 ? "+" : ""}${side.ai_factor_score}`
                                : "—"}{" "}
                              / {side.dividend_events_count ?? 0} 次
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ) : (
            /* Wealth Growth Compound Simulator */
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <label className="terminal-subcard p-2.5 space-y-1 block">
                  <span className="text-[var(--text-muted)]">起始單筆本金</span>
                  <select
                    value={wInitial}
                    onChange={(e) => setWInitial(Number(e.target.value))}
                    className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
                  >
                    {[0, 100000, 200000, 500000, 1000000].map((v) => (
                      <option key={v} value={v}>
                        NT$ {v.toLocaleString()}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="terminal-subcard p-2.5 space-y-1 block">
                  <span className="text-[var(--text-muted)]">每月持續投入</span>
                  <select
                    value={wMonthly}
                    onChange={(e) => setWMonthly(Number(e.target.value))}
                    className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
                  >
                    {[5000, 10000, 15000, 25000, 50000].map((v) => (
                      <option key={v} value={v}>
                        NT$ {v.toLocaleString()} / 月
                      </option>
                    ))}
                  </select>
                </label>
                <label className="terminal-subcard p-2.5 space-y-1 block">
                  <span className="text-[var(--text-muted)]">投資年限</span>
                  <select
                    value={wYears}
                    onChange={(e) => setWYears(Number(e.target.value))}
                    className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
                  >
                    {[5, 10, 15, 20, 25, 30].map((y) => (
                      <option key={y} value={y}>
                        {y} 年
                      </option>
                    ))}
                  </select>
                </label>
                <label className="terminal-subcard p-2.5 space-y-1 block">
                  <span className="text-[var(--text-muted)]">假設年化報酬率</span>
                  <select
                    value={wAnnualPct}
                    onChange={(e) => setWAnnualPct(Number(e.target.value))}
                    className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
                  >
                    {[5, 7, 8, 10, 12].map((r) => (
                      <option key={r} value={r}>
                        年化 {r}%
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs num-mono">
                <div className="terminal-subcard p-3.5">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">累積投入總本金</div>
                  <div className="text-lg font-black text-white mt-0.5">
                    NT$ {wealthSim.finalPrincipal.toLocaleString()}
                  </div>
                </div>
                <div className="terminal-subcard p-3.5">
                  <div className="font-sans text-[11px] text-teal-300">時間複利多創造收益</div>
                  <div className="text-lg font-black text-teal-300 mt-0.5">
                    +NT$ {wealthSim.compoundGain.toLocaleString()}
                  </div>
                </div>
                <div className="terminal-subcard p-3.5 border border-emerald-400/40">
                  <div className="font-sans text-[11px] text-emerald-300 font-bold">
                    {wYears} 年後預估總資產
                  </div>
                  <div className="text-xl font-black text-emerald-300 mt-0.5">
                    NT$ {wealthSim.finalTotal.toLocaleString()}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 4: DCA True Dividend-Reinvested Backtester */}
      {activeTab === "dca" && (
        <section className="terminal-card p-4 sm:p-5 space-y-4 anim-card-enter">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <label className="terminal-subcard p-2.5 space-y-1 block">
              <span className="text-[var(--text-muted)]">定期定額標的</span>
              <select
                value={dcaSym}
                onChange={(e) => setDcaSym(e.target.value)}
                className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
              >
                {CORE_SYMBOLS.map((s) => (
                  <option key={s} value={s}>
                    {s} {quoteBySym.get(s)?.name_zh ?? ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="terminal-subcard p-2.5 space-y-1 block">
              <span className="text-[var(--text-muted)]">每月扣款金額 (NT$)</span>
              <select
                value={dcaMonthly}
                onChange={(e) => setDcaMonthly(Number(e.target.value))}
                className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
              >
                {[3000, 5000, 10000, 20000, 30000, 50000].map((v) => (
                  <option key={v} value={v}>
                    NT$ {v.toLocaleString()}
                  </option>
                ))}
              </select>
            </label>
            <label className="terminal-subcard p-2.5 space-y-1 block">
              <span className="text-[var(--text-muted)]">每月扣款日</span>
              <select
                value={dcaPayDay}
                onChange={(e) => setDcaPayDay(Number(e.target.value))}
                className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
              >
                {[1, 6, 16, 26].map((d) => (
                  <option key={d} value={d}>
                    每月 {d} 號（遇假日順延）
                  </option>
                ))}
              </select>
            </label>
            <label className="terminal-subcard p-2.5 space-y-1 block">
              <span className="text-[var(--text-muted)]">回測期數</span>
              <select
                value={dcaMonths}
                onChange={(e) => setDcaMonths(Number(e.target.value))}
                className="w-full bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2 py-1.5 font-bold num-mono text-white"
              >
                <option value={12}>近 1 年（12 期）</option>
                <option value={24}>近 2 年（24 期）</option>
              </select>
            </label>
          </div>

          {dcaLoading && !dcaRes ? (
            <div className="h-56 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin text-teal-300" />
              計算真實歷史定期定額含息報酬中…
            </div>
          ) : dcaRes && dcaRes.status === "OK" ? (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs num-mono">
                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">累積投入本金</div>
                  <div className="text-base sm:text-lg font-black text-white mt-0.5">
                    NT$ {(dcaRes.total_invested_ntd ?? 0).toLocaleString()}
                  </div>
                  <div className="font-sans text-[11px] text-[var(--text-secondary)]">
                    共扣款 {dcaRes.executions_count} 期
                  </div>
                </div>
                <div className="terminal-subcard p-3 border border-emerald-500/35">
                  <div className="font-sans text-[11px] text-emerald-300 font-bold">
                    股息再投入總市值
                  </div>
                  <div className="text-base sm:text-lg font-black text-emerald-300 mt-0.5">
                    NT$ {(dcaRes.total_return_value_ntd ?? 0).toLocaleString()}
                  </div>
                  <div className="font-sans text-[11px] text-[var(--text-secondary)]">
                    總報酬 {(dcaRes.total_return_pct ?? 0) >= 0 ? "+" : ""}
                    {dcaRes.total_return_pct}%
                  </div>
                </div>
                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-teal-300">股息複利多賺金額</div>
                  <div className="text-base sm:text-lg font-black text-teal-300 mt-0.5">
                    +NT$ {(dcaRes.dividend_reinvest_gain_ntd ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="terminal-subcard p-3">
                  <div className="font-sans text-[11px] text-[var(--text-muted)]">年化報酬率 (IRR)</div>
                  <div className="text-base sm:text-lg font-black text-white mt-0.5">
                    {(dcaRes.annualized_irr_pct ?? 0) >= 0 ? "+" : ""}
                    {dcaRes.annualized_irr_pct}%
                  </div>
                </div>
              </div>

              {dcaSvg && (
                <div className="terminal-subcard p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-white">
                      {dcaRes.symbol} 定期定額資產成長曲線（{dcaSvg.first} ~ {dcaSvg.last}）
                    </span>
                    <div className="flex flex-wrap items-center gap-3 text-[11px]">
                      <span className="text-emerald-300 font-bold">● 含息再投入</span>
                      <span className="text-cyan-300">● 不含息市值</span>
                      <span className="text-slate-400">-- 累積投入本金</span>
                    </div>
                  </div>
                  <svg viewBox={`0 0 ${dcaSvg.W} ${dcaSvg.H}`} className="w-full h-[210px]">
                    <defs>
                      <linearGradient id="dcaTrGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.34" />
                        <stop offset="100%" stopColor="#2dd4bf" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    <path d={dcaSvg.trArea} fill="url(#dcaTrGrad)" />
                    <path
                      d={dcaSvg.invPath}
                      fill="none"
                      stroke="#94a3b8"
                      strokeWidth="1.6"
                      strokeDasharray="4 3"
                    />
                    <path d={dcaSvg.poPath} fill="none" stroke="#22d3ee" strokeWidth="2" />
                    <path d={dcaSvg.trPath} fill="none" stroke="#2dd4bf" strokeWidth="2.6" />
                  </svg>
                </div>
              )}
            </>
          ) : (
            <div className="text-xs text-[var(--text-muted)]">
              此標的歷史日 K 尚未滿足定期定額回測期數。
            </div>
          )}
        </section>
      )}

      {/* TAB 5: Ex-Dividend Calendar, Yield & Historical Fill-Days */}
      {activeTab === "dividend" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 anim-card-enter">
          <section className="xl:col-span-8 terminal-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold text-white">
                殖利率排行與近兩年真實「填息天數」統計
              </h2>
              <span className="text-[11px] text-[var(--text-muted)]">由歷史日K與除息紀錄實算</span>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-2 text-xs">
              {(divData?.leaderboard ?? []).map((row) => (
                <Link
                  key={row.symbol}
                  href={`/stock/${encodeURIComponent(row.symbol)}`}
                  className="block terminal-subcard p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-white">
                      <span className="num-mono text-teal-300 mr-1.5">{row.symbol}</span>
                      {row.name_zh}
                    </span>
                    <span className="num-mono font-black text-emerald-300">
                      殖利率 {row.indicated_yield_pct != null ? `${row.indicated_yield_pct.toFixed(2)}%` : "—"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] mt-1 num-mono">
                    <span>{row.dividend_freq_zh}</span>
                    <span>
                      平均填息 {row.avg_fill_days != null ? `${row.avg_fill_days} 日` : "—"}
                    </span>
                  </div>
                </Link>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                  <tr>
                    <th className="py-2 pr-2">標的</th>
                    <th className="py-2 px-2">配息頻率</th>
                    <th className="py-2 px-2 text-right">近12月現金息</th>
                    <th className="py-2 px-2 text-right">換算殖利率</th>
                    <th className="py-2 px-2 text-right">2年填息率</th>
                    <th className="py-2 pl-2 text-right">平均填息天數</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]/60 num-mono">
                  {(divData?.leaderboard ?? []).map((row) => (
                    <tr key={row.symbol} className="hover:bg-[var(--bg-surface-2)]/60">
                      <td className="py-2.5 pr-2">
                        <Link
                          href={`/stock/${encodeURIComponent(row.symbol)}`}
                          className="font-extrabold text-teal-300 hover:underline"
                        >
                          {row.symbol}
                        </Link>
                        <span className="font-sans text-[var(--text-secondary)] ml-1.5">
                          {row.name_zh}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 font-sans text-[var(--text-muted)]">
                        {row.dividend_freq_zh}
                      </td>
                      <td className="py-2.5 px-2 text-right">
                        {row.trailing_12m_cash_div != null
                          ? `${row.trailing_12m_cash_div.toFixed(2)} 元`
                          : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-right font-bold text-emerald-300">
                        {row.indicated_yield_pct != null
                          ? `${row.indicated_yield_pct.toFixed(2)}%`
                          : "—"}
                      </td>
                      <td className="py-2.5 px-2 text-right">
                        {row.fill_rate_pct != null
                          ? `${row.fill_rate_pct.toFixed(0)}% (${row.filled_count_2y}/${row.ex_div_count_2y})`
                          : "—"}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-bold text-white">
                        {row.avg_fill_days != null ? `${row.avg_fill_days} 交易日` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="xl:col-span-4 terminal-card p-4 space-y-3">
            <h2 className="text-sm font-extrabold text-white">近期除息與填息日曆紀錄</h2>
            <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1 text-xs">
              {(divData?.recent_ex_dividend_events ?? []).map((ev, idx) => (
                <div
                  key={`${ev.symbol}-${ev.ex_date}-${idx}`}
                  className="terminal-subcard p-2.5 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-bold text-white">
                      <span className="num-mono text-teal-300 mr-1">{ev.symbol}</span>
                      {ev.name_zh}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] num-mono">
                      除息日 {ev.ex_date} · 配息 {ev.cash_dividend} 元
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded font-bold text-[11px] num-mono shrink-0 ${
                      ev.filled
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {ev.filled ? `${ev.fill_trading_days}日填息` : "貼息觀察中"}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 6: 投資決策回顧筆記 & 100 萬虛擬投資挑戰 */}
      {activeTab === "journal" && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 anim-card-enter">
          {/* Left: Investment Decision Review Journal */}
          <section className="xl:col-span-6 terminal-card p-4 sm:p-5 space-y-3.5">
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-teal-300" />
                <span>投資決策回顧筆記（紀錄買進理由與後續驗證）</span>
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                保存決策當下的股價與研究理由，系統自動比對最新現價，協助累積真實投資經驗。
              </p>
            </div>

            <form onSubmit={handleAddJournalNote} className="terminal-subcard p-3 space-y-2.5 text-xs">
              <div className="flex flex-wrap gap-2">
                <select
                  value={noteSym}
                  onChange={(e) => setNoteSym(e.target.value)}
                  className="bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 font-bold num-mono text-white"
                >
                  {CORE_SYMBOLS.map((s) => (
                    <option key={s} value={s}>
                      {s} {quoteBySym.get(s)?.name_zh ?? ""}
                    </option>
                  ))}
                </select>
                <select
                  value={noteStance}
                  onChange={(e) => setNoteStance(e.target.value as DecisionNote["stance"])}
                  className="bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 font-bold text-teal-200"
                >
                  <option value="買進佈局">買進佈局</option>
                  <option value="分批觀察">分批觀察</option>
                  <option value="獲利調節">獲利調節</option>
                </select>
              </div>
              <div className="flex gap-2">
                <input
                  value={noteThesis}
                  onChange={(e) => setNoteThesis(e.target.value)}
                  placeholder="輸入當時的投資理由（例：本益比回落、AI 伺服器營收成長…）"
                  className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] text-white"
                />
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-xl bg-teal-400 text-slate-950 font-extrabold shrink-0 cursor-pointer"
                >
                  保存決策
                </button>
              </div>
            </form>

            <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1 text-xs">
              {journalNotes.length === 0 ? (
                <div className="terminal-subcard p-4 text-center text-[var(--text-muted)]">
                  目前尚無決策筆記。輸入您的投資理由並點擊「保存決策」後，系統將以真實行情持續追蹤後續表現。
                </div>
              ) : (
                journalNotes.map((n) => {
                  const nowPx = quoteBySym.get(n.symbol)?.price ?? null;
                  const diffPct =
                    nowPx !== null && n.entryPrice > 0 ? ((nowPx / n.entryPrice) - 1) * 100 : null;
                  return (
                    <div key={n.id} className="terminal-subcard p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-white">
                          <span className="num-mono text-teal-300 mr-1.5">{n.symbol}</span>
                          <span className="px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-200 text-[10px]">
                            {n.stance}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)] ml-2 num-mono">
                            {n.date}
                          </span>
                        </span>
                        <span
                          className={`num-mono font-bold ${
                            diffPct === null
                              ? "text-[var(--text-muted)]"
                              : diffPct >= 0
                                ? "text-emerald-300"
                                : "text-rose-300"
                          }`}
                        >
                          {nowPx !== null && diffPct !== null
                            ? `紀錄價 ${n.entryPrice.toFixed(1)} → 現價 ${nowPx.toFixed(1)} (${diffPct >= 0 ? "+" : ""}${diffPct.toFixed(2)}%)`
                            : `紀錄價 ${n.entryPrice.toFixed(1)} → 待取得現價`}
                        </span>
                      </div>
                      <p className="text-[var(--text-secondary)]">{n.thesis}</p>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Right: NT$1,000,000 Virtual Investment Challenge with Risk Management Score */}
          <section className="xl:col-span-6 terminal-card neon-gradient-card p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-white flex flex-wrap items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  <span>100 萬虛擬投資挑戰（含風險控管評分）</span>
                  <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px] font-extrabold">
                    模擬練習資金・非個人真實帳本
                  </span>
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  以 NT$ 1,000,000 模擬資金搭配真實即時行情練習配置，同時檢視集中度與現金水位。
                </p>
              </div>
              <button
                type="button"
                onClick={handleResetVirtual}
                className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] hover:text-white cursor-pointer"
              >
                重置百萬挑戰
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs num-mono">
              <div className="terminal-subcard p-3">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">模擬總資產</div>
                <div className="text-base font-black text-white mt-0.5">
                  {virtualEval.totalEquity !== null
                    ? `NT$ ${Math.round(virtualEval.totalEquity).toLocaleString()}`
                    : "待行情同步"}
                </div>
                <div
                  className={`text-[11px] font-bold ${
                    virtualEval.returnPct === null
                      ? "text-[var(--text-muted)]"
                      : virtualEval.returnPct >= 0
                        ? "text-emerald-300"
                        : "text-rose-300"
                  }`}
                >
                  {virtualEval.returnPct !== null
                    ? `${virtualEval.returnPct >= 0 ? "+" : ""}${virtualEval.returnPct.toFixed(2)}%`
                    : "不以成本代現價"}
                </div>
              </div>
              <div className="terminal-subcard p-3">
                <div className="font-sans text-[11px] text-[var(--text-muted)]">可用現金水位</div>
                <div className="text-base font-black text-teal-300 mt-0.5">
                  NT$ {virtualAcc.cashNtd.toLocaleString()}
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  佔比 {virtualEval.cashRatio.toFixed(0)}%
                </div>
              </div>
              <div className="terminal-subcard p-3 border border-teal-400/35">
                <div className="font-sans text-[11px] text-teal-300">風險管理評分</div>
                <div className="font-sans text-sm font-extrabold text-white mt-1">
                  {virtualEval.riskGrade}
                </div>
              </div>
            </div>

            <div className="terminal-subcard p-3 flex flex-wrap items-center gap-2 text-xs">
              <select
                value={vTradeSym}
                onChange={(e) => setVTradeSym(e.target.value)}
                className="bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-1.5 font-bold num-mono text-white"
              >
                {CORE_SYMBOLS.map((s) => (
                  <option key={s} value={s}>
                    {s} (現價 {quoteBySym.get(s)?.price?.toFixed(1) ?? "—"})
                  </option>
                ))}
              </select>
              <input
                type="number"
                min="10"
                step="100"
                value={vTradeShares}
                onChange={(e) => setVTradeShares(e.target.value)}
                className="w-28 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface-1)] border border-[var(--border-subtle)] num-mono font-bold text-white"
              />
              <span className="text-[var(--text-muted)]">股</span>
              <button
                type="button"
                onClick={handleVirtualBuy}
                className="px-3.5 py-1.5 rounded-xl bg-teal-400 text-slate-950 font-extrabold cursor-pointer"
              >
                模擬現價買進
              </button>
            </div>

            <div className="space-y-1.5 text-xs num-mono">
              {virtualEval.posRows.map((p) => (
                <div
                  key={p.symbol}
                  className="terminal-subcard px-3 py-2 flex items-center justify-between"
                >
                  <span>
                    <strong className="text-teal-300">{p.symbol}</strong> · {p.shares.toLocaleString()} 股
                    （均價 {p.avgPrice.toFixed(1)}）
                  </span>
                  <span
                    className={
                      p.pnl === null
                        ? "text-[var(--text-muted)]"
                        : p.pnl >= 0
                          ? "text-emerald-300 font-bold"
                          : "text-rose-300 font-bold"
                    }
                  >
                    {p.val !== null && p.pnl !== null
                      ? `市值 ${Math.round(p.val).toLocaleString()} (${p.pnl >= 0 ? "+" : ""}${Math.round(p.pnl).toLocaleString()})`
                      : "待取得行情"}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
