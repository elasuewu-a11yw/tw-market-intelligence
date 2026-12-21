"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BarChart3,
  Briefcase,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  Filter,
  Layers,
  PieChart,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sunrise,
  TrendingUp,
  Zap,
} from "lucide-react";
import {
  fetchApi,
  prefetchSwr,
  readSwrCache,
  writeSwrCache,
  type FeaturedReplaysResponse,
  type HorizonForecastItem,
  type MacroHubQuoteItem,
  type MarketChartResponse,
  type MarketOverviewResponse,
  type MorningBriefResponse,
} from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import { ForecastConeChart } from "@/components/charts/ForecastConeChart";
import { TermHint } from "@/components/ui/TermHint";
import { ResearchBoundarySeal, ShareForecastButton } from "@/components/ui/ShareForecastButton";
import {
  ChartLegend,
  CountUpNumber,
  FactorWaterfallBars,
  FreshnessBadge,
  HorizonPicker,
  SkeletonBlock,
} from "@/components/ui/V3Primitives";

type MacroTabKey = "tw" | "us" | "intl" | "fx" | "cmdty";

const MACRO_TABS: Array<{
  key: MacroTabKey;
  label: string;
  primaryFallback: string;
  tiles: Array<{ symbol: string; shortZh: string }>;
}> = [
  {
    key: "tw",
    label: "台股",
    primaryFallback: "^TWII",
    tiles: [
      { symbol: "^TWOII", shortZh: "櫃買指數" },
      { symbol: "0050", shortZh: "元大台灣50" },
      { symbol: "TWD=X", shortZh: "美元/台幣" },
      { symbol: "^GSPC", shortZh: "S&P 500" },
    ],
  },
  {
    key: "us",
    label: "美股",
    primaryFallback: "^GSPC",
    tiles: [
      { symbol: "^IXIC", shortZh: "那斯達克" },
      { symbol: "^SOX", shortZh: "費城半導體" },
      { symbol: "TSM", shortZh: "台積電 ADR" },
      { symbol: "NVDA", shortZh: "NVIDIA" },
    ],
  },
  {
    key: "intl",
    label: "國際",
    primaryFallback: "^N225",
    tiles: [
      { symbol: "^N225", shortZh: "日經 225" },
      { symbol: "^KS11", shortZh: "南韓 KOSPI" },
      { symbol: "^DJI", shortZh: "道瓊工業" },
      { symbol: "^VIX", shortZh: "VIX 波動率" },
    ],
  },
  {
    key: "fx",
    label: "匯率與債",
    primaryFallback: "TWD=X",
    tiles: [
      { symbol: "TWD=X", shortZh: "美元/台幣" },
      { symbol: "^TNX", shortZh: "美債 10Y" },
      { symbol: "00679B", shortZh: "美債20年ETF" },
      { symbol: "^TWII", shortZh: "加權指數" },
    ],
  },
  {
    key: "cmdty",
    label: "原物料",
    primaryFallback: "GC=F",
    tiles: [
      { symbol: "CL=F", shortZh: "WTI 原油" },
      { symbol: "GC=F", shortZh: "黃金期貨" },
      { symbol: "^TNX", shortZh: "美債殖利率" },
      { symbol: "^VIX", shortZh: "恐慌指數" },
    ],
  },
];

const HOME_BENCHMARK_OPTIONS = [
  { symbol: "^TWII", label: "台股加權指數 (^TWII)" },
  { symbol: "0050", label: "0050 元大台灣50" },
  { symbol: "2330", label: "2330 台積電" },
  { symbol: "006208", label: "006208 富邦台50" },
  { symbol: "00878", label: "00878 國泰永續高股息" },
];

type HomeSectionKey = "primary" | "secondary" | "dock";

interface HomeWidgetPrefs {
  showSectorHeatmap: boolean;
  showWatchlistCard: boolean;
  showPortfolioCard: boolean;
  showBottomDock: boolean;
  sectionOrder: HomeSectionKey[];
}

const DEFAULT_SECTION_ORDER: HomeSectionKey[] = ["primary", "secondary", "dock"];

const DEFAULT_WIDGET_PREFS: HomeWidgetPrefs = {
  showSectorHeatmap: true,
  showWatchlistCard: true,
  showPortfolioCard: true,
  showBottomDock: true,
  sectionOrder: DEFAULT_SECTION_ORDER,
};

function formatSignedPct(val: number | null | undefined): string {
  if (val == null || Number.isNaN(val)) return "—";
  if (val > 0) return `+${val.toFixed(2)}%`;
  if (val < 0) return `${val.toFixed(2)}%`;
  return "0.00%";
}

function normalizeAiScore0To100(compositeScore: number | null | undefined): number | null {
  if (compositeScore == null || Number.isNaN(compositeScore)) return null;
  return Math.max(1, Math.min(99, Math.round((compositeScore + 100) / 2)));
}

function resolveForecastTargetSymbol(sym: string): {
  forecastSym: string;
  proxyLabel: string | null;
} {
  const upper = sym.trim().toUpperCase();
  if (upper.startsWith("^") || upper.includes("=")) {
    return {
      forecastSym: "0050",
      proxyLabel: "大盤指數以 0050 台灣50 作為可交易 AI 預測代理標的",
    };
  }
  return { forecastSym: upper, proxyLabel: null };
}

function MiniGlowingAreaChart({
  points,
  isPositive,
  height = 148,
  idSuffix,
}: {
  points: Array<{ date: string; close: number }>;
  isPositive: boolean;
  height?: number;
  idSuffix: string;
}) {
  if (!points || points.length < 2) {
    return (
      <div
        style={{ height }}
        className="w-full flex items-center justify-center text-xs text-[var(--text-muted)] rounded-xl bg-[var(--bg-surface-2)]/50 border border-[var(--border-subtle)]"
      >
        走勢序列準備中…
      </div>
    );
  }

  const W = 440;
  const H = height;
  const padL = 42;
  const padR = 10;
  const padT = 12;
  const padB = 22;

  const vals = points.map((p) => p.close);
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const span = Math.max(0.01, maxV - minV);
  const lo = minV - span * 0.12;
  const hi = maxV + span * 0.12;
  const effSpan = Math.max(0.01, hi - lo);

  const coords = points.map((p, idx) => ({
    x: padL + (idx / Math.max(1, points.length - 1)) * (W - padL - padR),
    y: padT + ((hi - p.close) / effSpan) * (H - padT - padB),
    date: p.date,
    close: p.close,
  }));

  const linePath = coords
    .map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(" ");
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(H - padB).toFixed(1)} L ${padL} ${(H - padB).toFixed(1)} Z`;

  const strokeColor = isPositive ? "#2dd4bf" : "#fb7185";
  const firstLabel = points[0]?.date?.slice(5) ?? "";
  const midLabel = points[Math.floor(points.length / 2)]?.date?.slice(5) ?? "";
  const lastLabel = points[points.length - 1]?.date?.slice(5) ?? "";

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full block select-none"
      style={{ height }}
      role="img"
      aria-label="近期價格面積走勢圖"
    >
      <defs>
        <linearGradient id={`macroArea-${idSuffix}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.34" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
        </linearGradient>
      </defs>

      {[0.15, 0.5, 0.85].map((r) => {
        const y = padT + r * (H - padT - padB);
        const v = hi - r * effSpan;
        return (
          <g key={r}>
            <line
              x1={padL}
              y1={y}
              x2={W - padR}
              y2={y}
              stroke="rgba(148, 163, 184, 0.14)"
              strokeDasharray="2 4"
            />
            <text
              x={padL - 5}
              y={y + 3}
              textAnchor="end"
              fontSize="9.5"
              fill="var(--text-muted)"
              className="num-mono"
            >
              {v >= 1000 ? Math.round(v).toLocaleString("en-US") : v.toFixed(v >= 100 ? 1 : 2)}
            </text>
          </g>
        );
      })}

      <path d={areaPath} fill={`url(#macroArea-${idSuffix})`} className="svg-smooth-morph" />
      <path
        d={linePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth="2.3"
        strokeLinecap="round"
        className="svg-line-draw svg-smooth-morph"
      />
      <circle
        cx={coords[coords.length - 1].x}
        cy={coords[coords.length - 1].y}
        r={3.8}
        fill={strokeColor}
      />

      <text x={padL} y={H - 5} fontSize="9.5" fill="var(--text-muted)" className="num-mono">
        {firstLabel}
      </text>
      <text
        x={(padL + W - padR) / 2}
        y={H - 5}
        textAnchor="middle"
        fontSize="9.5"
        fill="var(--text-muted)"
        className="num-mono"
      >
        {midLabel}
      </text>
      <text
        x={W - padR}
        y={H - 5}
        textAnchor="end"
        fontSize="9.5"
        fill="var(--text-muted)"
        className="num-mono"
      >
        {lastLabel}
      </text>
    </svg>
  );
}

export default function HomePage() {
  const {
    watchlist,
    holdingsLedger,
    upsertHoldingPosition,
    isDemoPortfolio,
    enableDemoPortfolio,
    exitDemoPortfolio,
    activePortfolioPositions,
    viewMode,
    toggleViewMode,
    defaultHomeSymbol,
    setDefaultHomeSymbol,
    openAiWithPrompt,
    privacyMode,
    togglePrivacyMode,
    isReturningVisitor,
    lastStudiedSymbol,
  } = useTerminalPreferences();

  const [overview, setOverview] = useState<MarketOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState<boolean>(true);
  const [overviewFromCache, setOverviewFromCache] = useState<boolean>(false);
  const [overviewRevalidating, setOverviewRevalidating] = useState<boolean>(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [macroTab, setMacroTab] = useState<MacroTabKey>("tw");
  const [focusedMacroSymbol, setFocusedMacroSymbol] = useState<string | null>(null);

  const [forecastTarget, setForecastTarget] = useState<string>("0050");
  const [selectedHorizon, setSelectedHorizon] = useState<string>("5D");
  const [chartResp, setChartResp] = useState<MarketChartResponse | null>(null);
  const [chartLoading, setChartLoading] = useState<boolean>(true);
  const [whyExpanded, setWhyExpanded] = useState<boolean>(false);

  const [replays, setReplays] = useState<FeaturedReplaysResponse | null>(null);
  const [morningBrief, setMorningBrief] = useState<MorningBriefResponse | null>(null);
  const [highlightTab, setHighlightTab] = useState<"focus" | "brief" | "anomalies">("focus");
  const [copiedDigest, setCopiedDigest] = useState<boolean>(false);

  const [customizeOpen, setCustomizeOpen] = useState<boolean>(false);
  const [widgetPrefs, setWidgetPrefs] = useState<HomeWidgetPrefs>(DEFAULT_WIDGET_PREFS);
  const [refreshing, setRefreshing] = useState<boolean>(false);

  // Sync AI forecast symbol when user changes defaultHomeSymbol
  useEffect(() => {
    const resolved = resolveForecastTargetSymbol(defaultHomeSymbol);
    setForecastTarget(resolved.forecastSym);
    if (macroTab === "tw") {
      setFocusedMacroSymbol(null);
    }
  }, [defaultHomeSymbol, macroTab]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("twmi_home_widgets_v3");
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<HomeWidgetPrefs>;
        const validOrder =
          Array.isArray(parsed.sectionOrder) &&
          parsed.sectionOrder.length === 3 &&
          DEFAULT_SECTION_ORDER.every((k) => parsed.sectionOrder?.includes(k))
            ? parsed.sectionOrder
            : DEFAULT_SECTION_ORDER;
        setWidgetPrefs((prev) => ({ ...prev, ...parsed, sectionOrder: validOrder }));
      }
    } catch {
      // Ignore
    }
  }, []);

  const updateWidgetPref = (key: keyof HomeWidgetPrefs, val: boolean) => {
    setWidgetPrefs((prev) => {
      const next = { ...prev, [key]: val };
      try {
        localStorage.setItem("twmi_home_widgets_v3", JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  };

  const loadHomeCore = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    const cachedOv = readSwrCache<MarketOverviewResponse>("home_v3_overview");
    if (cachedOv) {
      setOverview(cachedOv);
      setOverviewFromCache(true);
      setOverviewLoading(false);
    }
    setOverviewRevalidating(true);
    const cachedRep = readSwrCache<FeaturedReplaysResponse>("home_v3_replays");
    if (cachedRep) setReplays(cachedRep);

    if (!cachedOv && !isManual && typeof window !== "undefined") {
      fetch("/api/edge-snapshot")
        .then((r) => (r.ok ? r.json() : null))
        .then((edge) => {
          if (edge?.status === "ok" && edge.overview) {
            setOverview((prev) => {
              if (!prev) setOverviewFromCache(true);
              return prev ?? (edge.overview as MarketOverviewResponse);
            });
            setOverviewLoading(false);
            if (edge.replays) {
              setReplays((prev) => prev ?? (edge.replays as FeaturedReplaysResponse));
            }
          }
        })
        .catch(() => null);
    }

    try {
      const [ovRes, repRes] = await Promise.all([
        fetchApi<MarketOverviewResponse>("/market/overview"),
        fetchApi<FeaturedReplaysResponse>("/predictions/featured-replays").catch(() => null),
      ]);
      setOverview(ovRes);
      setOverviewFromCache(false);
      writeSwrCache("home_v3_overview", ovRes);
      setOverviewError(null);
      if (repRes) {
        setReplays(repRes);
        writeSwrCache("home_v3_replays", repRes);
      }
    } catch (err) {
      setOverviewError(err instanceof Error ? err.message : "無法連線至市場伺服器");
    } finally {
      setOverviewLoading(false);
      setOverviewRevalidating(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadHomeCore(false);
    const timer = setInterval(() => loadHomeCore(false), 60_000);
    return () => clearInterval(timer);
  }, [loadHomeCore]);

  // Load Personalized Morning Brief & Smart Anomaly Radar
  const watchCsv = watchlist.slice(0, 8).join(",") || "0050,2330,00878";
  useEffect(() => {
    const cacheKey = `home_v3_brief:${watchCsv}`;
    const cached = readSwrCache<MorningBriefResponse>(cacheKey);
    if (cached) setMorningBrief(cached);
    fetchApi<MorningBriefResponse>(
      `/market/morning-brief?symbols=${encodeURIComponent(watchCsv)}`
    )
      .then((res) => {
        setMorningBrief(res);
        writeSwrCache(cacheKey, res);
      })
      .catch(() => null);
  }, [watchCsv]);

  // Load AI Outlook Forecast Cone for selected target
  useEffect(() => {
    let active = true;
    const cacheKey = `home_v3_chart:${forecastTarget}`;
    const cached = readSwrCache<MarketChartResponse>(cacheKey);
    if (cached) {
      setChartResp(cached);
      setChartLoading(false);
    } else {
      setChartLoading(true);
    }

    fetchApi<MarketChartResponse>(
      `/market/chart/${encodeURIComponent(forecastTarget)}?timeframe=3M&lite=1`
    )
      .then((res) => {
        if (!active) return;
        setChartResp(res);
        writeSwrCache(cacheKey, res);
        setChartLoading(false);
      })
      .catch(() => {
        if (active) setChartLoading(false);
      });

    return () => {
      active = false;
    };
  }, [forecastTarget]);

  // Derive Hero KPI 1: Plain-language Market Sentiment
  // P0 3.3: NEVER default unknown market sentiment to neutral ("觀望整理") or fake risk 42!
  const upRatio = overview?.metrics?.up_ratio_pct ?? null;
  const rawGlobalRisk = overview?.global_situation?.global_risk_index ?? null;
  let sentimentLabel = overviewLoading ? "載入中…" : "狀態未知";
  let sentimentSub = "待取得有效市場廣度與國際風險資料";
  let sentimentColor = "text-[var(--text-muted)]";
  let sentimentFillPct = 0;
  if (upRatio !== null && rawGlobalRisk !== null) {
    const upCnt = overview?.metrics.up_count ?? 0;
    const dnCnt = overview?.metrics.down_count ?? 0;
    const flCnt = overview?.metrics.flat_count ?? 0;
    const validBreadth = upCnt + dnCnt + flCnt;
    const breadthText = validBreadth > 0 ? `上漲 ${upCnt} / ${validBreadth} 檔` : `上漲 ${upCnt} 檔`;
    const riskLevelLabel =
      rawGlobalRisk >= 70
        ? `國際風險偏高 (${rawGlobalRisk.toFixed(0)}分)`
        : rawGlobalRisk >= 40
          ? `國際風險中度留意 (${rawGlobalRisk.toFixed(0)}分)`
          : `國際風險較低 (${rawGlobalRisk.toFixed(0)}分)`;

    const compositeMood = upRatio * 0.65 + (100 - rawGlobalRisk) * 0.35;
    sentimentFillPct = Math.max(12, Math.min(92, Math.round(compositeMood)));
    if (compositeMood >= 56 && rawGlobalRisk < 70) {
      sentimentLabel = "偏多 ↗";
      sentimentSub = `${breadthText} · ${riskLevelLabel}`;
      sentimentColor = "mkt-up-text";
    } else if (compositeMood <= 42 || rawGlobalRisk >= 70) {
      sentimentLabel = "偏保守 ↘";
      sentimentSub = `${riskLevelLabel} · 留意下檔風險`;
      sentimentColor = "mkt-down-text";
    } else {
      sentimentLabel = "震盪整理 →";
      sentimentSub = `${breadthText} · ${riskLevelLabel}`;
      sentimentColor = "text-amber-200";
    }
  }

  // Derive Hero KPI 2 & 3: Honest Live Reconciled Scorecard (Plain Language!)
  const scorecard = replays?.live_scorecard ?? null;
  const reconciledCount = scorecard?.reconciled_count ?? 0;
  const hitRatePct = scorecard?.direction_hit_rate_pct ?? null;
  const coveragePct = scorecard?.interval_coverage_pct ?? null;

  // Macro Overview Card Data
  const currentTabSpec = MACRO_TABS.find((t) => t.key === macroTab) ?? MACRO_TABS[0];
  const defaultSymForTab =
    macroTab === "tw" ? defaultHomeSymbol || "^TWII" : currentTabSpec.primaryFallback;
  const activeMacroSym = focusedMacroSymbol ?? defaultSymForTab;

  const macroHub = overview?.macro_hub ?? {};
  const fallbackQuoteFromUniverse = (sym: string): MacroHubQuoteItem | null => {
    if (macroHub[sym]) return macroHub[sym];
    const q = overview?.quotes?.find((item) => item.symbol === sym);
    if (!q) return null;
    return {
      symbol: q.symbol,
      name_zh: q.name_zh,
      price: q.price ?? null,
      change_val: q.change_val ?? null,
      change_pct: q.change_pct ?? null,
      market_time_iso: q.market_time_iso ?? null,
      is_realtime: Boolean(q.is_realtime),
      sparkline: [],
    };
  };

  const primaryMacroQuote = fallbackQuoteFromUniverse(activeMacroSym);
  const primarySparkline =
    primaryMacroQuote?.sparkline && primaryMacroQuote.sparkline.length >= 2
      ? primaryMacroQuote.sparkline
      : chartResp?.instrument.symbol === activeMacroSym
        ? chartResp.series.slice(-30).map((b) => ({ date: b.date, close: b.close }))
        : [];

  // AI Market Outlook Forecast Data
  const activeForecast: HorizonForecastItem | undefined =
    chartResp?.forecasts?.find((f) => f.horizon === selectedHorizon) ??
    chartResp?.forecasts?.find((f) => f.horizon === "5D") ??
    chartResp?.forecasts?.[0];

  const proxyInfo = resolveForecastTargetSymbol(defaultHomeSymbol);
  const showProxyNotice =
    forecastTarget === "0050" && defaultHomeSymbol === "^TWII" && Boolean(proxyInfo.proxyLabel);

  let outlookToneLabel = "→ 區間整理";
  let outlookToneClass = "text-amber-200";
  if (activeForecast) {
    if (activeForecast.direction === "UP" || activeForecast.expected_return_pct >= 0.45) {
      outlookToneLabel = "↗ 略偏多";
      outlookToneClass = "mkt-up-text";
    } else if (
      activeForecast.direction === "DOWN" ||
      activeForecast.expected_return_pct <= -0.45
    ) {
      outlookToneLabel = "↘ 略偏空";
      outlookToneClass = "mkt-down-text";
    }
  }

  // Right Card Tab 1: 3 Semantic Market Highlights ([產業] / [國際] / [風險])
  const topSector = [...(overview?.sector_heatmap ?? [])].sort(
    (a, b) => Math.abs(b.avg_change_pct ?? 0) - Math.abs(a.avg_change_pct ?? 0)
  )[0];
  const gs = overview?.global_situation;
  const topIntel = overview?.top_intelligence?.[0];

  const focusItems = [
    {
      badge: "產業",
      badgeClass: "bg-teal-500/20 text-teal-300 border-teal-400/35",
      title: topSector
        ? `${topSector.sector_zh}平均 ${formatSignedPct(topSector.avg_change_pct)}，領頭標的 ${topSector.leader_symbol} ${topSector.leader_name_zh}`
        : topIntel?.title ?? "權值電子與市值型 ETF 維持核心焦點",
      sub: topSector
        ? `AI 5日平均展望 ${formatSignedPct(topSector.avg_pred_5d_pct)} · 點擊下方熱力圖可切換研究`
        : "即時追蹤台股重點族群資金流向",
      href: topSector ? `/stock/${topSector.leader_symbol}` : "/radar",
    },
    {
      badge: "國際",
      badgeClass: "bg-sky-500/20 text-sky-300 border-sky-400/35",
      title: gs
        ? `國際風險指數 ${rawGlobalRisk?.toFixed(0) ?? "—"}/100（${
            (rawGlobalRisk ?? 0) >= 70 ? "高度警戒" : (rawGlobalRisk ?? 0) >= 40 ? "中度留意" : "風險較低"
          }）`
        : "美股夜盤與台積電 ADR 連動觀察",
      sub: gs
        ? `${gs.headline_zh}・TSM ADR 溢價 ${formatSignedPct(gs.tsm_adr_premium_pct)}`
        : "即時比對美股費半與台股開盤連動",
      href: "/global",
    },
    {
      badge: "風險",
      badgeClass: "bg-amber-500/20 text-amber-300 border-amber-400/35",
      title:
        gs && gs.imminent_catalysts.length > 0
          ? `重要事件：${gs.imminent_catalysts[0].title}（${
              gs.imminent_catalysts[0].days_until <= 0
                ? "今日"
                : gs.imminent_catalysts[0].days_until === 1
                  ? "明日"
                  : `${gs.imminent_catalysts[0].days_until} 天後`
            }）`
          : rawGlobalRisk !== null
            ? `國際波動風險 ${rawGlobalRisk.toFixed(0)}/100（${gs?.regime_label_zh ?? "常態連動"}）`
            : "國際情勢與波動風險待最新資料同步",
      sub: gs
        ? `市場恐慌指標 VIX ${gs.vix_level.toFixed(1)} · 預估區間已自動放寬 ${gs.vol_expansion_mult.toFixed(2)} 倍防護`
        : "已依國際波動自動調整預估上下界",
      href: "/intelligence",
    },
  ];

  // Watchlist Rows (Top 5)
  const quoteMap = new Map((overview?.quotes ?? []).map((q) => [q.symbol, q]));
  const watchlistRows = watchlist
    .map((sym) => quoteMap.get(sym))
    .filter((q): q is NonNullable<typeof q> => Boolean(q))
    .slice(0, 5);

  // Portfolio Summary Live Calculation (P0 3.1 & 3.2: Empty by default, isolated demo mode, NEVER use avgCost as livePrice!)
  const portfolioSummary = activePortfolioPositions.reduce(
    (acc, pos) => {
      const q = quoteMap.get(pos.symbol);
      const hasValidQuote = typeof q?.price === "number" && q.price > 0;
      const costVal = pos.shares * pos.avgCost;
      if (!hasValidQuote) {
        return {
          costTotal: acc.costTotal + costVal,
          marketTotal: acc.marketTotal,
          missingQuotesCount: acc.missingQuotesCount + 1,
          pricedCount: acc.pricedCount,
        };
      }
      const mktVal = pos.shares * (q.price as number);
      return {
        costTotal: acc.costTotal + costVal,
        marketTotal: acc.marketTotal + mktVal,
        missingQuotesCount: acc.missingQuotesCount,
        pricedCount: acc.pricedCount + 1,
      };
    },
    { costTotal: 0, marketTotal: 0, missingQuotesCount: 0, pricedCount: 0 }
  );
  const allPortfolioQuotesReady =
    activePortfolioPositions.length > 0 && portfolioSummary.missingQuotesCount === 0;
  const portfolioPnlPct =
    allPortfolioQuotesReady && portfolioSummary.costTotal > 0
      ? ((portfolioSummary.marketTotal / portfolioSummary.costTotal) - 1) * 100
      : null;

  const handleCopyMorningDigest = () => {
    if (!morningBrief) return;
    const lines = [
      `【TW Market Intelligence 每日 AI 投資晨報】(${morningBrief.as_of_iso.slice(0, 16).replace("T", " ")})`,
      morningBrief.greeting_headline_zh,
      morningBrief.global_summary_zh,
      ...morningBrief.watchlist_brief.map(
        (w) =>
          `- ${w.symbol} ${w.name_zh}：現價 ${w.price ?? "—"} (${formatSignedPct(w.change_pct)})｜5日展望 ${w.outlook_zh} (${formatSignedPct(w.pred_5d_pct)})`
      ),
      "※ 僅供量化研究與公開對帳參考，不構成投資建議。",
    ];
    navigator.clipboard?.writeText(lines.join("\n")).then(() => {
      setCopiedDigest(true);
      setTimeout(() => setCopiedDigest(false), 2200);
    });
  };

  return (
    <div className="space-y-5">
      {/* Error Retry Banner (Only if no cached overview and network failed) */}
      {overviewError && !overview && (
        <div className="terminal-card p-4 border-rose-500/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>市場資料連線異常（{overviewError}）。請點擊右側按鈕重新同步。</span>
          </div>
          <button
            type="button"
            onClick={() => loadHomeCore(true)}
            className="px-3.5 py-1.5 rounded-xl bg-teal-400 text-slate-950 text-xs font-extrabold cursor-pointer"
          >
            立即重新同步
          </button>
        </div>
      )}

      {/* 1. HERO POSITIONING & 3 HONEST KPI CARDS */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center pt-1">
        {/* Left Brand Positioning */}
        <div className="lg:col-span-5 relative">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-teal-500/10 border border-teal-400/25 text-[11px] font-bold text-teal-300 mb-2">
            <Sparkles className="w-3.5 h-3.5" />
            <span>台股散戶與 ETF 投資人的可驗證 AI 研究平台</span>
          </div>
          <h1 className="text-2xl sm:text-3xl xl:text-[34px] font-black tracking-tight leading-[1.22] text-white">
            用 AI 與數據，
            <br />
            <span className="bg-gradient-to-r from-teal-300 via-cyan-200 to-sky-300 bg-clip-text text-transparent">
              掌握台股的下一步
            </span>
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-2 leading-relaxed">
            {isReturningVisitor
              ? "已為您載入最近有效行情與個人化市場看板（背景同步更新中）。"
              : "市場分析・事件影響・機率區間預測・每一筆預測皆鎖定公開帳本查證"}
          </p>

          {/* Subtle Quick Controls: Experience Mode, Privacy & Customize Home */}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button
              type="button"
              onClick={toggleViewMode}
              className="px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)]/85 hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-xs font-bold text-[var(--text-primary)] transition cursor-pointer"
            >
              {viewMode === "beginner" ? "🌱 目前：白話新手模式" : "📊 目前：完整研究模式"}
            </button>
            <button
              type="button"
              onClick={togglePrivacyMode}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                privacyMode
                  ? "bg-teal-500/20 border-teal-400/45 text-teal-200"
                  : "bg-[var(--bg-surface-2)]/85 hover:bg-[var(--bg-surface-3)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
              title="隱藏首頁投資組合金額"
            >
              {privacyMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{privacyMode ? "隱私：已隱藏" : "隱藏金額"}</span>
            </button>
            <button
              type="button"
              onClick={() => setCustomizeOpen((p) => !p)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-surface-2)]/85 hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-teal-300" />
              <span>自訂首頁</span>
            </button>
          </div>
        </div>

        {/* Right 3 Frosted Glass KPI Cards (Plain Language & Strictly Verifiable) */}
        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* KPI 1: 今日市場氣氛 */}
          <div className="terminal-card neon-gradient-card p-4 flex flex-col justify-between min-h-[118px]">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span className="font-bold">今日市場氣氛</span>
              <Activity className="w-4 h-4 text-teal-300" />
            </div>
            {overviewLoading && !overview ? (
              <SkeletonBlock className="h-8 w-28 my-1.5" />
            ) : (
              <div className={`text-2xl font-black tracking-tight my-1 ${sentimentColor}`}>
                {sentimentLabel}
              </div>
            )}
            <div className="space-y-1.5">
              <div className="h-1.5 w-full rounded-full bg-slate-800/90 overflow-hidden p-0.5">
                <div
                  style={{ width: `${sentimentFillPct}%` }}
                  className="h-full rounded-full bg-gradient-to-r from-rose-400 via-amber-300 to-emerald-400 transition-all duration-500"
                />
              </div>
              <div className="text-[11px] text-[var(--text-muted)] truncate">{sentimentSub}</div>
            </div>
          </div>

          {/* KPI 2: 上線預測準度 */}
          <Link
            href="/verification"
            className="terminal-card p-4 flex flex-col justify-between min-h-[118px] group"
          >
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span className="font-bold inline-flex items-center gap-1">
                AI 方向準確度
                <span className="text-[10px] text-[var(--text-muted)] font-normal">(上線實測)</span>
              </span>
              <TrendingUp className="w-4 h-4 text-cyan-300 group-hover:translate-x-0.5 transition" />
            </div>
            {overviewLoading && !replays ? (
              <SkeletonBlock className="h-8 w-24 my-1.5" />
            ) : hitRatePct !== null && reconciledCount > 0 ? (
              <div className="text-2xl sm:text-[26px] font-black text-white my-1">
                <CountUpNumber value={hitRatePct} decimals={1} suffix="%" />
              </div>
            ) : (
              <div className="text-base font-extrabold text-cyan-200 my-1">等待到期對帳</div>
            )}
            <div className="text-[11px] text-emerald-300/90 flex items-center justify-between">
              <span>
                {reconciledCount > 0
                  ? `已公開對帳 ${reconciledCount} 筆（不含回測）`
                  : `已鎖定 ${scorecard?.total_live_snapshots ?? 0} 筆待到期快照`}
              </span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-70" />
            </div>
          </Link>

          {/* KPI 3: 落在預估範圍內 (Plain-language Interval Coverage!) */}
          <Link
            href="/verification"
            className="terminal-card p-4 flex flex-col justify-between min-h-[118px] group"
          >
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
              <span className="font-bold">落在預估範圍內</span>
              <ShieldCheck className="w-4 h-4 text-emerald-300 group-hover:scale-105 transition" />
            </div>
            {overviewLoading && !replays ? (
              <SkeletonBlock className="h-8 w-24 my-1.5" />
            ) : coveragePct !== null && reconciledCount > 0 ? (
              <div className="text-2xl sm:text-[26px] font-black text-emerald-300 my-1">
                <CountUpNumber value={coveragePct} decimals={1} suffix="%" />
              </div>
            ) : (
              <div className="text-base font-extrabold text-emerald-200 my-1">目標 80% 區間</div>
            )}
            <div className="text-[11px] text-[var(--text-muted)] truncate">
              {coveragePct !== null && reconciledCount > 0
                ? `每 10 次約 ${(coveragePct / 10).toFixed(1)} 次落在預估上下界`
                : "嚴格驗證實際收盤是否落入預估區間"}
            </div>
          </Link>
        </div>
      </section>

      {/* Optional Home Customization Panel */}
      {customizeOpen && (
        <section className="terminal-card p-4 anim-card-enter flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-extrabold text-teal-300">首頁預設主看標的：</span>
            <div className="flex flex-wrap gap-1.5">
              {HOME_BENCHMARK_OPTIONS.map((opt) => (
                <button
                  key={opt.symbol}
                  type="button"
                  onClick={() => setDefaultHomeSymbol(opt.symbol)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    defaultHomeSymbol === opt.symbol
                      ? "bg-teal-400 text-slate-950"
                      : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-white border border-[var(--border-subtle)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[var(--text-muted)] font-semibold">顯示區塊：</span>
            {(
              [
                ["showSectorHeatmap", "產業熱力圖"],
                ["showWatchlistCard", "自選股動態"],
                ["showPortfolioCard", "我的投資組合"],
                ["showBottomDock", "底部功能捷徑"],
              ] as Array<[keyof HomeWidgetPrefs, string]>
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => updateWidgetPref(k, !widgetPrefs[k])}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer transition ${
                  widgetPrefs[k]
                    ? "bg-teal-500/15 border-teal-400/40 text-teal-200"
                    : "bg-[var(--bg-surface-2)] border-[var(--border-subtle)] text-[var(--text-muted)]"
                }`}
              >
                {widgetPrefs[k] ? "✓ " : ""}
                {label}
              </button>
            ))}
          </div>

          {/* Section Ordering + Restore Defaults */}
          <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[var(--text-muted)] mr-1">區塊順序：</span>
              {widgetPrefs.sectionOrder.map((secKey, idx) => {
                const secLabel =
                  secKey === "primary"
                    ? "行情與 AI 展望"
                    : secKey === "secondary"
                      ? "熱力圖・自選・資產"
                      : "功能捷徑列";
                return (
                  <div
                    key={secKey}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)]"
                  >
                    <span className="font-semibold text-[var(--text-primary)]">{secLabel}</span>
                    <button
                      type="button"
                      disabled={idx === 0}
                      aria-label={`上移 ${secLabel}`}
                      onClick={() => {
                        if (idx === 0) return;
                        const nextOrder = [...widgetPrefs.sectionOrder];
                        [nextOrder[idx - 1], nextOrder[idx]] = [nextOrder[idx], nextOrder[idx - 1]];
                        const next = { ...widgetPrefs, sectionOrder: nextOrder };
                        setWidgetPrefs(next);
                        try {
                          localStorage.setItem("twmi_home_widgets_v3", JSON.stringify(next));
                        } catch {
                          // ignore
                        }
                      }}
                      className="p-0.5 text-[var(--text-secondary)] hover:text-teal-300 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === widgetPrefs.sectionOrder.length - 1}
                      aria-label={`下移 ${secLabel}`}
                      onClick={() => {
                        if (idx === widgetPrefs.sectionOrder.length - 1) return;
                        const nextOrder = [...widgetPrefs.sectionOrder];
                        [nextOrder[idx + 1], nextOrder[idx]] = [nextOrder[idx], nextOrder[idx + 1]];
                        const next = { ...widgetPrefs, sectionOrder: nextOrder };
                        setWidgetPrefs(next);
                        try {
                          localStorage.setItem("twmi_home_widgets_v3", JSON.stringify(next));
                        } catch {
                          // ignore
                        }
                      }}
                      className="p-0.5 text-[var(--text-secondary)] hover:text-teal-300 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => {
                setWidgetPrefs(DEFAULT_WIDGET_PREFS);
                try {
                  localStorage.setItem("twmi_home_widgets_v3", JSON.stringify(DEFAULT_WIDGET_PREFS));
                } catch {
                  // ignore
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white font-semibold cursor-pointer transition"
            >
              <RotateCcw className="w-3 h-3" />
              <span>還原預設配置</span>
            </button>
          </div>
        </section>
      )}

      {/* ORDERED HOME SECTIONS (User-Customizable Order) */}
      {widgetPrefs.sectionOrder.map((secKey) => {
        if (secKey === "primary") {
          return (
      /* 2. PRIMARY 3-COLUMN BENTO GRID: 市場總覽 | AI 市場展望 | 今日市場重點/晨報/異常 */
      <section key="primary" className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Col 1 (4 cols): 市場總覽 (5-Tab Multi-Market Card) */}
        <div className="xl:col-span-4 terminal-card p-4 sm:p-5 flex flex-col justify-between gap-3.5">
          <div className="space-y-3">
            {/* Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-teal-300" />
                <h2 className="text-base font-extrabold text-white">市場總覽</h2>
              </div>
              <div className="flex items-center gap-1.5">
                <FreshnessBadge
                  timeText={
                    primaryMacroQuote?.market_time_iso ??
                    overview?.last_pipeline_success_iso ??
                    overview?.clock?.current_time_display
                  }
                  isRealtime={primaryMacroQuote?.is_realtime}
                  qualityState={
                    overviewError && !overview
                      ? "UPDATE_FAILED"
                      : overview?.clock?.twse_session_code === "REGULAR_TRADING"
                        ? "NORMAL"
                        : "MARKET_CLOSED"
                  }
                  isLoading={overviewLoading}
                  isRevalidating={overviewRevalidating && Boolean(overview)}
                  isCached={overviewFromCache}
                  hasError={Boolean(overviewError)}
                  hasData={Boolean(overview && primaryMacroQuote?.price != null)}
                  sourceName="TWSE MIS / Yahoo Finance v8"
                />
                <button
                  type="button"
                  onClick={() => loadHomeCore(true)}
                  aria-label="重新同步行情"
                  title="重新同步最新行情"
                  className="p-1.5 rounded-lg bg-[var(--bg-surface-2)]/80 hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-white transition cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin text-teal-300" : ""}`} />
                </button>
              </div>
            </div>

            {/* 5 Market Pill Tabs: 台股 | 美股 | 國際 | 匯率 | 原物料 */}
            <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[var(--bg-surface-2)]/85 border border-[var(--border-subtle)]">
              {MACRO_TABS.map((t) => {
                const active = macroTab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => {
                      setMacroTab(t.key);
                      setFocusedMacroSymbol(null);
                    }}
                    className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      active
                        ? "bg-gradient-to-r from-teal-400/25 to-cyan-400/20 text-teal-200 border border-teal-400/40 shadow-[0_0_12px_rgba(45,212,191,0.18)]"
                        : "text-[var(--text-secondary)] hover:text-white"
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Active Index / Benchmark Hero Readout */}
            <div>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span className="font-bold">
                  {primaryMacroQuote?.name_zh ?? activeMacroSym}
                  {macroTab === "tw" && activeMacroSym === defaultHomeSymbol && (
                    <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-300">
                      預設主看
                    </span>
                  )}
                </span>
                {!activeMacroSym.startsWith("^") && !activeMacroSym.includes("=") && (
                  <Link
                    href={`/stock/${encodeURIComponent(activeMacroSym)}`}
                    className="text-[11px] text-teal-300 hover:underline"
                  >
                    個股詳情 →
                  </Link>
                )}
              </div>

              {overviewLoading && !primaryMacroQuote ? (
                <div className="space-y-2 mt-2">
                  <SkeletonBlock className="h-9 w-44" />
                  <SkeletonBlock className="h-36 w-full" />
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-baseline gap-2.5 mt-1">
                    <CountUpNumber
                      value={primaryMacroQuote?.price}
                      decimals={2}
                      formatThousands
                      className="text-3xl font-black text-white tracking-tight"
                    />
                    <span
                      className={`num-mono text-sm font-extrabold ${
                        (primaryMacroQuote?.change_pct ?? 0) > 0
                          ? "mkt-up-text"
                          : (primaryMacroQuote?.change_pct ?? 0) < 0
                            ? "mkt-down-text"
                            : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {(primaryMacroQuote?.change_pct ?? 0) > 0
                        ? "▲ "
                        : (primaryMacroQuote?.change_pct ?? 0) < 0
                          ? "▼ "
                          : ""}
                      {primaryMacroQuote?.change_val != null
                        ? `${primaryMacroQuote.change_val > 0 ? "+" : ""}${primaryMacroQuote.change_val.toFixed(2)} `
                        : ""}
                      ({formatSignedPct(primaryMacroQuote?.change_pct)})
                    </span>
                  </div>

                  {/* Smooth Glowing Area Chart */}
                  <div className="mt-2">
                    <MiniGlowingAreaChart
                      points={primarySparkline}
                      isPositive={(primaryMacroQuote?.change_pct ?? 0) >= 0}
                      height={145}
                      idSuffix={activeMacroSym.replace(/[^A-Z0-9]/gi, "")}
                    />
                  </div>
                </>
              )}
            </div>
          </div>

          {/* 4 Sub-Index Mini Tiles */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-[var(--border-subtle)]">
            {currentTabSpec.tiles.map((tile) => {
              const tq = fallbackQuoteFromUniverse(tile.symbol);
              const isSelected = activeMacroSym === tile.symbol;
              const pct = tq?.change_pct ?? null;
              return (
                <button
                  key={`${macroTab}-${tile.symbol}`}
                  type="button"
                  onClick={() => {
                    setFocusedMacroSymbol(tile.symbol);
                    if (!tile.symbol.startsWith("^") && !tile.symbol.includes("=")) {
                      setForecastTarget(tile.symbol);
                    }
                  }}
                  className={`text-left p-2 rounded-xl border transition cursor-pointer ${
                    isSelected
                      ? "bg-teal-500/12 border-teal-400/45"
                      : "bg-[var(--bg-surface-2)]/65 hover:bg-[var(--bg-surface-3)]/80 border-[var(--border-subtle)]"
                  }`}
                >
                  <div className="text-[11px] text-[var(--text-secondary)] truncate font-medium">
                    {tile.shortZh}
                  </div>
                  <div className="num-mono text-sm font-extrabold text-white mt-0.5 truncate">
                    {tq?.price != null
                      ? tq.price >= 1000
                        ? tq.price.toLocaleString("en-US", { maximumFractionDigits: 1 })
                        : tq.price.toFixed(2)
                      : "—"}
                  </div>
                  <div
                    className={`num-mono text-[11px] font-bold ${
                      (pct ?? 0) > 0
                        ? "mkt-up-text"
                        : (pct ?? 0) < 0
                          ? "mkt-down-text"
                          : "text-[var(--text-muted)]"
                    }`}
                  >
                    {pct != null ? `${pct > 0 ? "▲ " : pct < 0 ? "▼ " : ""}${formatSignedPct(pct)}` : "—"}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Col 2 (5 cols): AI 市場展望 (Forecast Cone + Unified Legend + Plain Conclusion) */}
        <div className="xl:col-span-5 terminal-card neon-gradient-card p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="space-y-3">
            {/* Header + Unified HorizonPicker */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-teal-300" />
                <h2 className="text-base font-extrabold text-white">AI 市場展望</h2>
                <select
                  aria-label="選擇預測標的"
                  value={forecastTarget}
                  onChange={(e) => setForecastTarget(e.target.value)}
                  className="bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] rounded-lg px-2 py-1 text-xs font-bold text-teal-200 focus:outline-none focus:border-teal-400 cursor-pointer"
                >
                  <option value="0050">0050 台灣50 (大盤代理)</option>
                  <option value="2330">2330 台積電</option>
                  <option value="006208">006208 富邦台50</option>
                  <option value="00878">00878 國泰高股息</option>
                  {watchlist
                    .filter((s) => !["0050", "2330", "006208", "00878"].includes(s))
                    .slice(0, 6)
                    .map((s) => (
                      <option key={s} value={s}>
                        {s} {quoteMap.get(s)?.name_zh ?? ""}
                      </option>
                    ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <HorizonPicker value={selectedHorizon} onChange={setSelectedHorizon} compact />
                <Link
                  href={`/forecast?symbol=${encodeURIComponent(forecastTarget)}`}
                  onMouseEnter={() =>
                    prefetchSwr(
                      `/market/chart/${encodeURIComponent(forecastTarget)}?timeframe=6M&lite=1`,
                      `chart:${forecastTarget}:6M:lite`
                    )
                  }
                  className="text-xs font-bold text-teal-300 hover:text-teal-200 whitespace-nowrap"
                >
                  查看詳情 →
                </Link>
              </div>
            </div>

            {showProxyNotice && (
              <div className="text-[11px] text-[var(--text-muted)]">
                💡 {proxyInfo.proxyLabel}；可於上方下拉選單切換任一自選股。
              </div>
            )}

            {/* Top Plain-Language Summary Strip (Matches Reference Mockup!) */}
            {chartLoading && !chartResp ? (
              <div className="space-y-3 py-2">
                <SkeletonBlock className="h-14 w-full" />
                <SkeletonBlock className="h-52 w-full" />
              </div>
            ) : activeForecast ? (
              <>
                <div className="terminal-subcard p-3.5 space-y-2.5">
                  <div className="grid grid-cols-3 gap-2 items-center">
                    <div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        未來 {activeForecast.trading_days_ahead} 個交易日
                      </div>
                      <div className={`text-xl sm:text-2xl font-black mt-0.5 ${outlookToneClass}`}>
                        {outlookToneLabel}
                      </div>
                    </div>
                    <div className="border-l border-[var(--border-subtle)] pl-3">
                      <div className="text-[11px] text-[var(--text-muted)]">看漲 vs 看跌機率</div>
                      <div className="text-lg sm:text-xl font-black num-mono mt-0.5">
                        <span className="mkt-up-text">
                          <CountUpNumber value={activeForecast.prob_up_pct} decimals={0} suffix="%" />
                        </span>
                        <span className="text-xs font-semibold text-[var(--text-muted)] mx-1">/</span>
                        <span className="mkt-down-text text-sm sm:text-base">
                          {activeForecast.prob_down_pct.toFixed(0)}%
                        </span>
                      </div>
                    </div>
                    <div className="border-l border-[var(--border-subtle)] pl-3">
                      <div className="text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
                        <span>{viewMode === "beginner" ? "約八成可能價位" : "預測區間 (80%)"}</span>
                        {viewMode !== "beginner" && <TermHint term="p10_p90" />}
                      </div>
                      <div className="text-sm sm:text-base font-extrabold text-white num-mono mt-1">
                        {activeForecast.interval_low.toFixed(2)} –{" "}
                        {activeForecast.interval_high.toFixed(2)}
                      </div>
                    </div>
                  </div>
                  {/* Plain-language 3-state probability explanation */}
                  <div className="pt-1.5 border-t border-[var(--border-subtle)]/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 flex-1 min-w-[180px]">
                      <div className="h-1.5 flex-1 rounded-full overflow-hidden flex bg-[var(--bg-surface-3)]">
                        <div style={{ width: `${activeForecast.prob_up_pct}%` }} className="bg-rose-400" />
                        <div style={{ width: `${activeForecast.prob_flat_pct}%` }} className="bg-slate-400/70" />
                        <div style={{ width: `${activeForecast.prob_down_pct}%` }} className="bg-emerald-400" />
                      </div>
                    </div>
                    <span className="text-[var(--text-secondary)]">
                      看漲 {activeForecast.prob_up_pct.toFixed(0)}%・盤整 {activeForecast.prob_flat_pct.toFixed(0)}%・看跌 {activeForecast.prob_down_pct.toFixed(0)}%
                      {activeForecast.prob_up_pct < 50 && activeForecast.prob_up_pct > activeForecast.prob_down_pct
                        ? "（看漲高於看跌，但盤整機率不低）"
                        : ""}
                    </span>
                  </div>
                </div>

                {/* Beginner Mode Plain NTD Simulation Strip */}
                {viewMode === "beginner" && (
                  <div className="px-3 py-2 rounded-xl bg-teal-500/10 border border-teal-400/25 text-xs text-teal-100">
                    🌱 <strong>白話換算</strong>：若投入 10 萬元於 {forecastTarget}，模型中心預估{" "}
                    {activeForecast.trading_days_ahead} 個交易日後約{" "}
                    <strong className="num-mono">
                      {activeForecast.expected_return_pct >= 0 ? "+" : ""}
                      {Math.round(1000 * activeForecast.expected_return_pct).toLocaleString("en-US")} 元
                    </strong>
                    （八成機率落在{" "}
                    <span className="num-mono">
                      {Math.round(
                        100000 * (activeForecast.interval_low / activeForecast.base_price - 1)
                      ).toLocaleString("en-US")}{" "}
                      ~ +
                      {Math.round(
                        100000 * (activeForecast.interval_high / activeForecast.base_price - 1)
                      ).toLocaleString("en-US")}{" "}
                      元
                    </span>
                    ）。
                  </div>
                )}

                {/* Forecast Cone Chart */}
                <ForecastConeChart
                  symbol={forecastTarget}
                  historyBars={chartResp?.series ?? []}
                  forecasts={chartResp?.forecasts ?? []}
                  support1={chartResp?.technical?.support_1}
                  resistance1={chartResp?.technical?.resistance_1}
                  selectedHorizon={selectedHorizon}
                  onSelectHorizon={setSelectedHorizon}
                  height={235}
                  loading={chartLoading}
                  hideStaticReadout
                />
              </>
            ) : (
              <div className="terminal-subcard p-6 text-center space-y-2">
                <div className="text-sm font-bold text-white">
                  {forecastTarget} 目前尚無已發布的預測區間快照
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  可前往個股研究頁查看歷史 K 線，或於 AI 預測頁執行即時試算。
                </p>
                <Link
                  href={`/stock/${encodeURIComponent(forecastTarget)}`}
                  className="inline-block px-3.5 py-1.5 rounded-xl bg-teal-500/20 text-teal-200 text-xs font-bold"
                >
                  開啟 {forecastTarget} 個股研究 →
                </Link>
              </div>
            )}
          </div>

          {/* Unified Legend + Expandable Factor Waterfall & Share */}
          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ChartLegend showForecast showSupportResistance={false} />
              <div className="flex items-center gap-2">
                {chartResp?.factors?.items?.length ? (
                  <button
                    type="button"
                    onClick={() => setWhyExpanded((p) => !p)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-xs font-bold text-teal-300 cursor-pointer"
                  >
                    <span>看預測原因</span>
                    {whyExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                ) : null}
                {activeForecast && (
                  <ShareForecastButton
                    symbol={forecastTarget}
                    horizon={activeForecast.horizon}
                    publicId={activeForecast.public_id}
                  />
                )}
              </div>
            </div>

            {whyExpanded && chartResp?.factors?.items && (
              <div className="pt-1 anim-card-enter">
                <FactorWaterfallBars factors={chartResp.factors.items} />
              </div>
            )}
          </div>
        </div>

        {/* Col 3 (3 cols): 今日市場重點 | 每日 AI 晨報 | 智慧異常雷達 (Clean 3-Tab Card) */}
        <div className="xl:col-span-3 terminal-card p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="space-y-3">
            {/* Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-amber-300" />
                <h2 className="text-base font-extrabold text-white">今日市場重點</h2>
              </div>
              <Link
                href="/intelligence"
                className="text-xs font-bold text-teal-300 hover:text-teal-200"
              >
                查看更多 →
              </Link>
            </div>

            {/* Clean 3-Tab Pill Switcher */}
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--bg-surface-2)]/85 border border-[var(--border-subtle)] text-xs">
              <button
                type="button"
                onClick={() => setHighlightTab("focus")}
                className={`py-1.5 rounded-lg font-bold transition cursor-pointer ${
                  highlightTab === "focus"
                    ? "bg-teal-400/20 text-teal-200 border border-teal-400/35"
                    : "text-[var(--text-secondary)] hover:text-white"
                }`}
              >
                今日重點
              </button>
              <button
                type="button"
                onClick={() => setHighlightTab("brief")}
                className={`py-1.5 rounded-lg font-bold transition cursor-pointer inline-flex items-center justify-center gap-1 ${
                  highlightTab === "brief"
                    ? "bg-teal-400/20 text-teal-200 border border-teal-400/35"
                    : "text-[var(--text-secondary)] hover:text-white"
                }`}
              >
                <Sunrise className="w-3 h-3" />
                <span>個人晨報</span>
              </button>
              <button
                type="button"
                onClick={() => setHighlightTab("anomalies")}
                className={`py-1.5 rounded-lg font-bold transition cursor-pointer inline-flex items-center justify-center gap-1 ${
                  highlightTab === "anomalies"
                    ? "bg-teal-400/20 text-teal-200 border border-teal-400/35"
                    : "text-[var(--text-secondary)] hover:text-white"
                }`}
              >
                <Radio className="w-3 h-3" />
                <span>異常雷達</span>
              </button>
            </div>

            {/* Tab 1: 今日重點 (Matches Reference Mockup 產業 / 國際 / 風險 Cards) */}
            {highlightTab === "focus" && (
              <div className="space-y-2.5">
                {overviewLoading && !overview ? (
                  <>
                    <SkeletonBlock className="h-20 w-full" />
                    <SkeletonBlock className="h-20 w-full" />
                    <SkeletonBlock className="h-20 w-full" />
                  </>
                ) : (
                  focusItems.map((item) => (
                    <Link
                      key={item.badge}
                      href={item.href}
                      className="block terminal-subcard p-3 hover:border-teal-400/40 transition group"
                    >
                      <div className="flex items-start gap-2.5">
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-extrabold shrink-0 mt-0.5 ${item.badgeClass}`}
                        >
                          {item.badge}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs sm:text-[13px] font-bold text-white leading-snug line-clamp-2 group-hover:text-teal-200 transition">
                            {item.title}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] mt-1 line-clamp-2">
                            {item.sub}
                          </div>
                        </div>
                      </div>
                    </Link>
                  ))
                )}
              </div>
            )}

            {/* Tab 2: 每日 AI 投資晨報 */}
            {highlightTab === "brief" && (
              <div className="space-y-2.5">
                {!morningBrief ? (
                  <SkeletonBlock className="h-44 w-full" />
                ) : (
                  <>
                    <div className="terminal-subcard p-3 space-y-1">
                      <div className="text-xs font-extrabold text-teal-300">
                        {morningBrief.greeting_headline_zh}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {morningBrief.global_summary_zh}
                      </div>
                    </div>
                    <div className="space-y-1.5 max-h-[210px] overflow-y-auto pr-0.5">
                      {morningBrief.watchlist_brief.slice(0, 4).map((wb) => (
                        <Link
                          key={wb.symbol}
                          href={`/stock/${encodeURIComponent(wb.symbol)}`}
                          className="block terminal-subcard p-2.5 hover:border-teal-400/35 transition"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-extrabold text-white">
                              {wb.symbol} {wb.name_zh}
                            </span>
                            <span
                              className={`num-mono font-bold ${
                                wb.outlook_zh === "偏多"
                                  ? "text-emerald-300"
                                  : wb.outlook_zh === "偏保守"
                                    ? "text-rose-300"
                                    : "text-amber-200"
                              }`}
                            >
                              5D {wb.outlook_zh} ({formatSignedPct(wb.pred_5d_pct)})
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)] mt-0.5 truncate">
                            {wb.note_zh}
                          </div>
                        </Link>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyMorningDigest}
                      className="w-full py-1.5 rounded-xl bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)] border border-[var(--border-subtle)] text-xs font-bold text-teal-300 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {copiedDigest ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span>已複製今日晨報摘要</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>一鍵複製個人晨報摘要</span>
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Tab 3: 全市場智慧異常雷達 */}
            {highlightTab === "anomalies" && (
              <div className="space-y-2 max-h-[295px] overflow-y-auto pr-0.5">
                {!morningBrief ? (
                  <SkeletonBlock className="h-44 w-full" />
                ) : morningBrief.anomalies.length === 0 ? (
                  <div className="terminal-subcard p-4 text-xs text-[var(--text-muted)] text-center">
                    目前全市場無顯著爆量、折溢價或因子共振異常訊號。
                  </div>
                ) : (
                  morningBrief.anomalies.slice(0, 5).map((an, idx) => (
                    <Link
                      key={`${an.symbol}-${an.type_zh}-${idx}`}
                      href={`/stock/${encodeURIComponent(an.symbol)}`}
                      className="block terminal-subcard p-2.5 hover:border-teal-400/40 transition"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-extrabold text-white truncate">
                          {an.symbol} {an.name_zh}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold shrink-0 ${
                            an.tone === "up"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-rose-500/20 text-rose-300"
                          }`}
                        >
                          {an.type_zh} · {an.metric_text}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] mt-1 line-clamp-2">
                        {an.detail_zh}
                      </div>
                    </Link>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Ask AI Assistant Quick Trigger */}
          <button
            type="button"
            onClick={() =>
              openAiWithPrompt(`請用白話幫我整理今天台股與 ${forecastTarget} 的關注重點與風險`)
            }
            className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-teal-400/15 to-cyan-400/15 hover:from-teal-400/25 hover:to-cyan-400/25 border border-teal-400/30 text-xs font-bold text-teal-200 flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>問 AI 研究助理：解讀今日盤勢</span>
          </button>
        </div>
      </section>
          );
        }

        if (secKey === "secondary") {
          if (
            !widgetPrefs.showSectorHeatmap &&
            !widgetPrefs.showWatchlistCard &&
            !widgetPrefs.showPortfolioCard
          ) {
            return null;
          }
          return (
      /* 3. SECONDARY 3-COLUMN BENTO GRID: 產業熱力圖 | 自選股動態 | 我的投資組合 */
        <section key="secondary" className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
          {/* Col 1 (4 cols): 產業熱力圖 */}
          {widgetPrefs.showSectorHeatmap && (
            <div className="xl:col-span-4 terminal-card p-4 sm:p-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-teal-300" />
                  <h2 className="text-base font-extrabold text-white">產業熱力圖</h2>
                </div>
                <Link
                  href="/radar?tab=screener"
                  className="text-xs font-bold text-teal-300 hover:text-teal-200"
                >
                  更多 →
                </Link>
              </div>

              {overviewLoading && !overview ? (
                <SkeletonBlock className="h-44 w-full" />
              ) : (
                <div className="grid grid-cols-3 gap-2 flex-1">
                  {(overview?.sector_heatmap ?? []).slice(0, 6).map((sec, idx) => {
                    const chg = sec.avg_change_pct ?? 0;
                    const isUp = chg > 0.05;
                    const isDown = chg < -0.05;
                    const spanClass =
                      idx === 0
                        ? "col-span-2 row-span-2 p-3.5"
                        : idx === 1
                          ? "col-span-1 row-span-2 p-2.5"
                          : "col-span-1 p-2.5";
                    const bgClass = isUp
                      ? "bg-gradient-to-br from-emerald-500/30 to-teal-500/15 border-emerald-400/40 text-emerald-100"
                      : isDown
                        ? "bg-gradient-to-br from-rose-500/30 to-rose-900/20 border-rose-400/40 text-rose-100"
                        : "bg-[var(--bg-surface-2)]/90 border-[var(--border-subtle)] text-slate-200";
                    return (
                      <button
                        key={sec.sector_zh}
                        type="button"
                        onClick={() => setForecastTarget(sec.leader_symbol)}
                        title={`點擊切換 AI 展望至領頭標的 ${sec.leader_symbol} ${sec.leader_name_zh}`}
                        className={`rounded-xl border text-left flex flex-col justify-between transition hover:scale-[1.015] cursor-pointer ${spanClass} ${bgClass}`}
                      >
                        <div className="text-xs font-extrabold leading-tight line-clamp-2">
                          {sec.sector_zh}
                        </div>
                        <div className="mt-2">
                          <div className="num-mono text-sm sm:text-base font-black">
                            {formatSignedPct(sec.avg_change_pct)}
                          </div>
                          <div className="text-[10px] opacity-80 truncate">
                            {sec.leader_symbol} {sec.leader_name_zh}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Col 2 (5 cols): 自選股動態 (Compact Desktop Table + Dedicated Mobile Stock Cards) */}
          {widgetPrefs.showWatchlistCard && (
            <div className="xl:col-span-5 terminal-card p-4 sm:p-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Star className="w-4 h-4 text-amber-300 fill-amber-300/30" />
                  <h2 className="text-base font-extrabold text-white">自選股動態</h2>
                </div>
                <Link
                  href="/radar"
                  className="text-xs font-bold text-teal-300 hover:text-teal-200"
                >
                  編輯自選 →
                </Link>
              </div>

              {overviewLoading && !overview ? (
                <SkeletonBlock className="h-44 w-full" />
              ) : watchlistRows.length === 0 ? (
                <div className="terminal-subcard p-5 text-center text-xs text-[var(--text-muted)]">
                  尚未加入自選股，可前往「市場總覽」挑選追蹤標的。
                </div>
              ) : (
                <>
                  {/* Desktop Compact 5-Column Table */}
                  <div className="hidden sm:block overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                          <th className="text-left pb-2 font-semibold">代號 / 名稱</th>
                          <th className="text-right pb-2 font-semibold">價格</th>
                          <th className="text-right pb-2 font-semibold">漲跌幅</th>
                          <th className="text-center pb-2 font-semibold">AI 評分</th>
                          <th className="text-right pb-2 font-semibold">5日展望</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {watchlistRows.map((row) => {
                          const aiScore = normalizeAiScore0To100(row.composite_factor_score);
                          const p5 = row.pred_5d_pct ?? 0;
                          const outlookText =
                            row.pred_5d_direction === "UP" || p5 >= 0.45
                              ? "偏多"
                              : row.pred_5d_direction === "DOWN" || p5 <= -0.45
                                ? "偏保守"
                                : "中性";
                          return (
                            <tr
                              key={row.symbol}
                              className="hover:bg-[var(--bg-surface-2)]/60 transition"
                            >
                              <td className="py-2.5 pr-2">
                                <Link
                                  href={`/stock/${encodeURIComponent(row.symbol)}`}
                                  className="font-extrabold text-white hover:text-teal-300"
                                >
                                  <span className="num-mono text-teal-300 mr-1.5">{row.symbol}</span>
                                  <span>{row.name_zh}</span>
                                </Link>
                              </td>
                              <td className="py-2.5 text-right num-mono font-bold text-white">
                                {row.price != null ? row.price.toFixed(2) : "—"}
                              </td>
                              <td
                                className={`py-2.5 text-right num-mono font-bold ${
                                  (row.change_pct ?? 0) > 0
                                    ? "mkt-up-text"
                                    : (row.change_pct ?? 0) < 0
                                      ? "mkt-down-text"
                                      : "text-[var(--text-muted)]"
                                }`}
                              >
                                {formatSignedPct(row.change_pct)}
                              </td>
                              <td className="py-2.5 text-center">
                                {aiScore !== null ? (
                                  <span
                                    className={`inline-block min-w-[34px] px-2 py-0.5 rounded-full num-mono text-[11px] font-black ${
                                      aiScore >= 60
                                        ? "bg-amber-500/20 mkt-up-text border border-amber-400/35"
                                        : aiScore <= 42
                                          ? "bg-slate-500/20 mkt-down-text border border-slate-400/35"
                                          : "bg-slate-500/20 text-slate-200 border border-slate-400/30"
                                    }`}
                                  >
                                    {aiScore}
                                  </span>
                                ) : (
                                  "—"
                                )}
                              </td>
                              <td
                                className={`py-2.5 text-right font-bold ${
                                  outlookText === "偏多"
                                    ? "mkt-up-text"
                                    : outlookText === "偏保守"
                                      ? "mkt-down-text"
                                      : "text-[var(--text-secondary)]"
                                }`}
                              >
                                {outlookText}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Dedicated Stock Cards (Zero Horizontal Scroll!) */}
                  <div className="sm:hidden space-y-2">
                    {watchlistRows.map((row) => {
                      const aiScore = normalizeAiScore0To100(row.composite_factor_score);
                      const p5 = row.pred_5d_pct ?? 0;
                      const outlookText =
                        row.pred_5d_direction === "UP" || p5 >= 0.45
                          ? "偏多"
                          : row.pred_5d_direction === "DOWN" || p5 <= -0.45
                            ? "偏保守"
                            : "中性";
                      return (
                        <Link
                          key={row.symbol}
                          href={`/stock/${encodeURIComponent(row.symbol)}`}
                          className="terminal-subcard p-3 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-extrabold text-sm text-white truncate">
                              <span className="num-mono text-teal-300 mr-1.5">{row.symbol}</span>
                              {row.name_zh}
                            </div>
                            <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                              AI 評分 <strong className="text-teal-200">{aiScore ?? "—"}</strong> · 5日
                              展望 <strong>{outlookText}</strong>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="num-mono text-sm font-black text-white">
                              {row.price != null ? row.price.toFixed(2) : "—"}
                            </div>
                            <div
                              className={`num-mono text-xs font-bold ${
                                (row.change_pct ?? 0) > 0
                                  ? "mkt-up-text"
                                  : (row.change_pct ?? 0) < 0
                                    ? "mkt-down-text"
                                    : "text-[var(--text-muted)]"
                              }`}
                            >
                              {formatSignedPct(row.change_pct)}
                            </div>
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Col 3 (3 cols): 我的投資組合 (P0 3.1 Empty Default + Isolated Demo Mode + P0 3.2 Zero Fake P&L) */}
          {widgetPrefs.showPortfolioCard && (
            <div className="xl:col-span-3 terminal-card p-4 sm:p-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Briefcase className="w-4 h-4 text-amber-300" />
                  <h2 className="text-base font-extrabold text-white">我的投資組合</h2>
                </div>
                {isDemoPortfolio ? (
                  <button
                    type="button"
                    onClick={exitDemoPortfolio}
                    className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-400/40 cursor-pointer"
                  >
                    退出示範
                  </button>
                ) : (
                  <Link
                    href="/dividend"
                    className="text-xs font-bold text-teal-300 hover:text-teal-200 transition"
                  >
                    管理 →
                  </Link>
                )}
              </div>

              {isDemoPortfolio && (
                <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/12 border border-amber-400/35 text-[11px] text-amber-200 font-semibold">
                  ⚠️ 示範投資組合體驗中（非個人真實帳本，不會存入您的帳戶）
                </div>
              )}

              {activePortfolioPositions.length === 0 ? (
                <div className="terminal-subcard p-4 space-y-2.5 text-center flex-1 flex flex-col justify-center">
                  <div className="text-xs font-extrabold text-white">尚未建立個人持股紀錄</div>
                  <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                    首次使用預設為空白帳本，絕不自動填入假持股。您可新增真實持股或先體驗示範組合。
                  </p>
                  <div className="flex flex-col gap-1.5 pt-1">
                    <Link
                      href="/dividend"
                      className="w-full py-1.5 rounded-xl bg-teal-400 text-slate-950 text-xs font-extrabold"
                    >
                      + 新增第一筆真實持股
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        upsertHoldingPosition({ symbol: "0050", shares: 1000, avgCost: 0 });
                        upsertHoldingPosition({ symbol: "00878", shares: 2000, avgCost: 0 });
                      }}
                      className="w-full py-1.5 rounded-xl bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)] border border-teal-400/35 text-teal-200 text-xs font-bold cursor-pointer"
                    >
                      一鍵加入熱門組合（0050 + 00878）
                    </button>
                    <button
                      type="button"
                      onClick={enableDemoPortfolio}
                      className="w-full py-1.5 rounded-xl bg-[var(--bg-surface-2)] hover:bg-[var(--bg-surface-3)] border border-amber-400/35 text-amber-200 text-xs font-bold cursor-pointer"
                    >
                      ✨ 體驗示範投資組合
                    </button>
                  </div>
                </div>
              ) : !allPortfolioQuotesReady ? (
                <div className="terminal-subcard p-4 space-y-2 flex-1 flex flex-col justify-center">
                  <div className="text-xs font-bold text-teal-200">
                    行情同步中・暫不顯示損益（共 {activePortfolioPositions.length} 檔）
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    為確保金融計算嚴謹，在取得全部持股有效市場報價前，系統絕不將買入成本當成現價計算虛假損益。
                  </p>
                  <div className="text-xs num-mono text-[var(--text-secondary)] pt-1">
                    原始投入總成本：NT$ {Math.round(portfolioSummary.costTotal).toLocaleString()}
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <div className="text-xs text-[var(--text-muted)]">
                      {isDemoPortfolio ? "示範資產即時市值" : "個人持股即時總市值"}（
                      {isDemoPortfolio ? activePortfolioPositions.length : holdingsLedger.length} 檔）
                    </div>
                    <div className="text-2xl font-black text-white num-mono mt-1">
                      {privacyMode ? (
                        "NT$ •••••"
                      ) : (
                        <>
                          NT${" "}
                          <CountUpNumber
                            value={portfolioSummary.marketTotal}
                            decimals={0}
                            formatThousands
                          />
                        </>
                      )}
                    </div>
                  </div>

                  {/* Subtle Glowing Asset Spark Curve */}
                  <svg viewBox="0 0 240 58" className="w-full h-14 block" aria-hidden="true">
                    <defs>
                      <linearGradient id="portGlowFill" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="0%"
                          stopColor={(portfolioPnlPct ?? 0) >= 0 ? "#2dd4bf" : "#fb7185"}
                          stopOpacity="0.34"
                        />
                        <stop
                          offset="100%"
                          stopColor={(portfolioPnlPct ?? 0) >= 0 ? "#2dd4bf" : "#fb7185"}
                          stopOpacity="0.0"
                        />
                      </linearGradient>
                    </defs>
                    <path
                      d={
                        (portfolioPnlPct ?? 0) >= 0
                          ? "M 4 46 Q 52 40, 92 34 T 175 20 T 236 10 L 236 54 L 4 54 Z"
                          : "M 4 16 Q 60 22, 112 30 T 185 38 T 236 44 L 236 54 L 4 54 Z"
                      }
                      fill="url(#portGlowFill)"
                    />
                    <path
                      d={
                        (portfolioPnlPct ?? 0) >= 0
                          ? "M 4 46 Q 52 40, 92 34 T 175 20 T 236 10"
                          : "M 4 16 Q 60 22, 112 30 T 185 38 T 236 44"
                      }
                      fill="none"
                      stroke={(portfolioPnlPct ?? 0) >= 0 ? "#2dd4bf" : "#fb7185"}
                      strokeWidth="2.3"
                      strokeLinecap="round"
                    />
                  </svg>

                  <div className="flex items-center justify-between text-xs pt-2 border-t border-[var(--border-subtle)]">
                    <span className="text-[var(--text-secondary)]">未實現總報酬率</span>
                    <span
                      className={`num-mono text-base font-black ${
                        (portfolioPnlPct ?? 0) >= 0 ? "text-emerald-300" : "text-rose-300"
                      }`}
                    >
                      {formatSignedPct(portfolioPnlPct)}
                    </span>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
          );
        }

        if (!widgetPrefs.showBottomDock) return null;
        return (
      /* 4. BOTTOM 6-TILE FEATURE DOCK (Exact 6 Destinations from Reference Mockup) */
        <section key="dock" className="terminal-card p-3 sm:p-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            {[
              {
                href: `/stock/${encodeURIComponent(lastStudiedSymbol || "0050")}`,
                title: "個股研究",
                sub: "全市場台股 / ETF 深入分析",
                icon: BarChart3,
              },
              {
                href: "/forecast",
                title: "AI 預測",
                sub: "多期限 / 機率區間",
                icon: Sparkles,
              },
              {
                href: "/radar?tab=screener",
                title: "選股工具",
                sub: "因子篩選 / 異常雷達",
                icon: Filter,
              },
              {
                href: "/dividend",
                title: "投資組合",
                sub: "健檢穿透 / 事件模擬",
                icon: PieChart,
              },
              {
                href: "/verification",
                title: "模型驗證",
                sub: "公開帳本 / 競技場",
                icon: ShieldCheck,
              },
              {
                href: "/dividend?tab=pk",
                title: "ETF 與對決",
                sub: "重疊比較 / 時光機",
                icon: Layers,
              },
            ].map((tile) => {
              const Icon = tile.icon;
              return (
                <Link
                  key={tile.title}
                  href={tile.href}
                  className="terminal-subcard p-3 flex items-center gap-3 hover:border-teal-400/45 hover:bg-[var(--bg-surface-3)]/70 transition group"
                >
                  <div className="w-9 h-9 rounded-xl bg-teal-500/12 border border-teal-400/30 flex items-center justify-center shrink-0 group-hover:scale-105 transition">
                    <Icon className="w-4 h-4 text-teal-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-extrabold text-white truncate">
                      {tile.title}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">{tile.sub}</div>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
        );
      })}

      <ResearchBoundarySeal />
    </div>
  );
}
