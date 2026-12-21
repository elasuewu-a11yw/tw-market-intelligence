"use client";

import React, { useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, RotateCcw } from "lucide-react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { ChartBarPoint } from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import { formatPrice } from "@/lib/format";

function toChartTime(dateStr: string): Time {
  if (dateStr.includes(" ")) {
    const iso = `${dateStr.replace(" ", "T")}:00+08:00`;
    return Math.floor(new Date(iso).getTime() / 1000) as UTCTimestamp;
  }
  return dateStr as Time;
}

function formatVol(v: number): string {
  if (!v || v <= 0) return "—";
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)}億股`;
  if (v >= 1e4) return `${Math.round(v / 1000).toLocaleString()}張`;
  return `${Math.round(v)}`;
}

export interface CorporateActionMarker {
  date: string;
  type: string;
  split_ratio: string | null;
  cash_dividend: number | null;
}

export function CandlestickMaChart({
  bars,
  visibleBarsCount,
  height = 330,
  showVolume = true,
  showMAs = true,
  priceTrack = "split",
  support1,
  resistance1,
  targetPrice5d,
  corporateActions,
}: {
  bars: ChartBarPoint[];
  visibleBarsCount?: number;
  height?: number;
  showVolume?: boolean;
  showMAs?: boolean;
  priceTrack?: "split" | "raw" | "tr";
  support1?: number | null;
  resistance1?: number | null;
  targetPrice5d?: number | null;
  corporateActions?: CorporateActionMarker[];
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartApiRef = useRef<IChartApi | null>(null);
  const { theme, marketColor, reducedMotion } = useTerminalPreferences();
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [viewportH, setViewportH] = useState<number>(640);
  const [enableMAs, setEnableMAs] = useState<boolean>(showMAs);
  const [enableVol, setEnableVol] = useState<boolean>(showVolume);
  const [enableLevels, setEnableLevels] = useState<boolean>(true);
  const [hoverInfo, setHoverInfo] = useState<{
    date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    chgPct: number | null;
    volume: number;
    ma5: number | null;
    ma20: number | null;
    ma60: number | null;
  } | null>(null);

  const handleResetZoom = () => {
    const chart = chartApiRef.current;
    if (!chart || bars.length === 0) return;
    if (visibleBarsCount && bars.length > visibleBarsCount) {
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, bars.length - visibleBarsCount),
        to: bars.length - 1,
      });
    } else {
      chart.timeScale().fitContent();
    }
  };

  useEffect(() => {
    if (!isFullscreen) return;
    const updateH = () => setViewportH(Math.max(360, window.innerHeight - 110));
    updateH();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("resize", updateH);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", updateH);
      window.removeEventListener("keydown", onKey);
    };
  }, [isFullscreen]);

  const hasRealVolume = showVolume && bars.some((b) => (b.volume ?? 0) > 0);
  const hasRealLevels = Boolean(
    (support1 && support1 > 0) || (resistance1 && resistance1 > 0) || (targetPrice5d && targetPrice5d > 0)
  );
  const activeVol = enableVol && hasRealVolume;
  const activeLevels = enableLevels && hasRealLevels;
  const effectiveHeight = isFullscreen ? viewportH : height;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || bars.length === 0) return;

    const isDark = theme === "dark";
    const upColor =
      marketColor === "tw"
        ? isDark
          ? "#F43F5E"
          : "#e11d48"
        : isDark
          ? "#10B981"
          : "#059669";
    const downColor =
      marketColor === "tw"
        ? isDark
          ? "#10B981"
          : "#059669"
        : isDark
          ? "#F43F5E"
          : "#e11d48";

    const chart = createChart(el, {
      width: el.clientWidth,
      height: effectiveHeight,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: isDark ? "#94a3b8" : "#475569",
        fontSize: 11,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: {
          color: isDark ? "rgba(148,163,184,0.10)" : "rgba(15,23,42,0.08)",
          style: LineStyle.Dashed,
        },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
      localization: {
        priceFormatter: (p: number) =>
          Math.abs(p) >= 1000
            ? p.toLocaleString("en-US", {
                minimumFractionDigits: Math.abs(p % 1) < 1e-4 ? 0 : 2,
                maximumFractionDigits: 2,
              })
            : p.toFixed(2),
      },
      rightPriceScale: {
        borderColor: isDark ? "rgba(148,163,184,0.14)" : "rgba(15,23,42,0.12)",
        scaleMargins: {
          top: 0.08,
          bottom: activeVol ? 0.24 : 0.08,
        },
      },
      timeScale: {
        borderColor: isDark ? "rgba(148,163,184,0.14)" : "rgba(15,23,42,0.12)",
        timeVisible: bars[0]?.date.includes(" ") ?? false,
        fixLeftEdge: true,
        fixRightEdge: true,
        lockVisibleTimeRangeOnResize: true,
        rightOffset: 3,
        minBarSpacing: 1.5,
      },
    });
    chartApiRef.current = chart;

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor,
      downColor,
      borderUpColor: upColor,
      borderDownColor: downColor,
      wickUpColor: upColor,
      wickDownColor: downColor,
    });

    const sorted = [...bars].sort((a, b) => a.date.localeCompare(b.date));
    const factorForBar = (b: ChartBarPoint) => {
      if (priceTrack === "raw" && b.close > 0) return b.raw_close / b.close;
      if (priceTrack === "tr" && b.close > 0) return b.tr_close / b.close;
      return 1.0;
    };

    const transformed = sorted.map((b, idx) => {
      const mult = factorForBar(b);
      const open = Number((b.open * mult).toFixed(2));
      const high = Number((b.high * mult).toFixed(2));
      const low = Number((b.low * mult).toFixed(2));
      const close = Number((b.close * mult).toFixed(2));
      const prevClose = idx > 0 ? Number((sorted[idx - 1].close * factorForBar(sorted[idx - 1])).toFixed(2)) : null;
      const chgPct = prevClose && prevClose > 0 ? Number((((close / prevClose) - 1) * 100).toFixed(2)) : null;
      return {
        raw: b,
        time: toChartTime(b.date),
        open,
        high,
        low,
        close,
        chgPct,
      };
    });

    candleSeries.setData(
      transformed.map((t) => ({
        time: t.time,
        open: t.open,
        high: t.high,
        low: t.low,
        close: t.close,
      }))
    );

    // Interactive Support / Resistance / 5D Target PriceLines on Split-Adjusted Track
    const lastCloseVal = transformed[transformed.length - 1]?.close ?? 0;
    if (priceTrack === "split" && activeLevels) {
      if (support1 && support1 > 0) {
        candleSeries.createPriceLine({
          price: support1,
          color: "#fbbf24",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: Math.abs(support1 - lastCloseVal) / Math.max(1, lastCloseVal) > 0.014,
          title: `支撐 ${formatPrice(support1, 2)}`,
        });
      }
      if (resistance1 && resistance1 > 0) {
        candleSeries.createPriceLine({
          price: resistance1,
          color: "#c084fc",
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: Math.abs(resistance1 - lastCloseVal) / Math.max(1, lastCloseVal) > 0.014,
          title: `壓力 ${formatPrice(resistance1, 2)}`,
        });
      }
      if (targetPrice5d && targetPrice5d > 0) {
        const closeCollision =
          lastCloseVal > 0 && Math.abs(targetPrice5d - lastCloseVal) / lastCloseVal < 0.018;
        candleSeries.createPriceLine({
          price: targetPrice5d,
          color: "#2dd4bf",
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: !closeCollision,
          title: `5D預估 ${formatPrice(targetPrice5d, 2)}`,
        });
      }
    }

    // Pin Dividend & Split Event Markers directly on K-Line Bars (TradingView v5 createSeriesMarkers)
    if (corporateActions && corporateActions.length > 0 && !sorted[0]?.date.includes(" ")) {
      const dateSet = new Set(sorted.map((b) => b.date));
      const markers: SeriesMarker<Time>[] = [];
      for (const act of corporateActions) {
        if (!dateSet.has(act.date)) continue;
        const isSplit = act.type === "SPLIT";
        markers.push({
          time: toChartTime(act.date),
          position: isSplit ? "aboveBar" : "belowBar",
          color: isSplit ? "#22d3ee" : "#fbbf24",
          shape: isSplit ? "arrowDown" : "circle",
          text: isSplit
            ? `拆股 ${act.split_ratio ?? ""}`
            : `除息 ${act.cash_dividend != null ? `${act.cash_dividend}元` : ""}`,
        });
      }
      if (markers.length > 0) {
        markers.sort((a, b) => String(a.time).localeCompare(String(b.time)));
        createSeriesMarkers(candleSeries, markers);
      }
    }

    if (enableMAs && priceTrack === "split") {
      const ma5Series = chart.addSeries(LineSeries, {
        color: "#fbbf24",
        lineWidth: 1,
        lineType: LineType.Curved,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      ma5Series.setData(
        sorted
          .filter((b) => b.ma5 !== null)
          .map((b) => ({ time: toChartTime(b.date), value: b.ma5 as number }))
      );

      const ma20Series = chart.addSeries(LineSeries, {
        color: isDark ? "#e2e8f0" : "#334155",
        lineWidth: 1,
        lineType: LineType.Curved,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      ma20Series.setData(
        sorted
          .filter((b) => b.ma20 !== null)
          .map((b) => ({ time: toChartTime(b.date), value: b.ma20 as number }))
      );

      const ma60Series = chart.addSeries(LineSeries, {
        color: "#a78bfa",
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        lineType: LineType.Curved,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      ma60Series.setData(
        sorted
          .filter((b) => b.ma60 !== null)
          .map((b) => ({ time: toChartTime(b.date), value: b.ma60 as number }))
      );
    }

    if (activeVol) {
      const volSeries = chart.addSeries(HistogramSeries, {
        priceFormat: { type: "volume" },
        priceScaleId: "",
        lastValueVisible: false,
        priceLineVisible: false,
      });
      volSeries.priceScale().applyOptions({
        scaleMargins: { top: 0.8, bottom: 0 },
      });
      volSeries.setData(
        sorted.map((b) => ({
          time: toChartTime(b.date),
          value: b.volume,
          color:
            b.close >= b.open
              ? "rgba(251, 113, 133, 0.34)"
              : "rgba(52, 211, 153, 0.34)",
        }))
      );
    }

    const byTimeKey = new Map<string, (typeof transformed)[number]>();
    for (const t of transformed) {
      byTimeKey.set(String(t.time), t);
    }

    const toHud = (t: (typeof transformed)[number]) => ({
      date: t.raw.date,
      open: t.open,
      high: t.high,
      low: t.low,
      close: t.close,
      chgPct: t.chgPct,
      volume: t.raw.volume,
      ma5: t.raw.ma5,
      ma20: t.raw.ma20,
      ma60: t.raw.ma60,
    });

    const latest = transformed[transformed.length - 1];
    if (latest) {
      setHoverInfo(toHud(latest));
    }

    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        if (latest) setHoverInfo(toHud(latest));
        return;
      }
      const found = byTimeKey.get(String(param.time));
      if (found) {
        setHoverInfo(toHud(found));
      }
    });

    if (visibleBarsCount && sorted.length > visibleBarsCount) {
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, sorted.length - visibleBarsCount),
        to: sorted.length - 1,
      });
    } else {
      chart.timeScale().fitContent();
    }

    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width && width > 0) {
        chart.applyOptions({ width });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chartApiRef.current = null;
      chart.remove();
    };
  }, [
    bars,
    visibleBarsCount,
    effectiveHeight,
    activeVol,
    enableMAs,
    activeLevels,
    priceTrack,
    support1,
    resistance1,
    targetPrice5d,
    corporateActions,
    theme,
    marketColor,
    reducedMotion,
  ]);

  return (
    <div
      className={
        isFullscreen
          ? "fixed inset-0 z-50 bg-[var(--bg-canvas)] p-3 sm:p-6 flex flex-col justify-center select-none"
          : "relative w-full select-none space-y-1"
      }
    >
      {hoverInfo && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] num-mono px-1 mb-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
            <span className="text-[var(--text-secondary)] font-bold">{hoverInfo.date}</span>
            <span>開 {formatPrice(hoverInfo.open, 2)}</span>
            <span>高 {formatPrice(hoverInfo.high, 2)}</span>
            <span>低 {formatPrice(hoverInfo.low, 2)}</span>
            <span className="font-bold text-[var(--text-primary)]">收 {formatPrice(hoverInfo.close, 2)}</span>
            {hoverInfo.chgPct != null && (
              <span
                className={`font-bold ${
                  hoverInfo.chgPct > 0
                    ? "mkt-up-text"
                    : hoverInfo.chgPct < 0
                      ? "mkt-down-text"
                      : "text-[var(--text-muted)]"
                }`}
              >
                ({hoverInfo.chgPct > 0 ? "+" : ""}
                {hoverInfo.chgPct.toFixed(2)}%)
              </span>
            )}
            {hasRealVolume && (
              <span className="text-[var(--text-muted)]">量 {formatVol(hoverInfo.volume)}</span>
            )}
            {showMAs && priceTrack === "split" && (
              <span className="hidden sm:inline-flex items-center gap-2.5">
                <span className="text-[#fbbf24]">MA5 {formatPrice(hoverInfo.ma5, 2)}</span>
                <span className="text-slate-200">MA20 {formatPrice(hoverInfo.ma20, 2)}</span>
                <span className="text-[#a78bfa]">MA60 {formatPrice(hoverInfo.ma60, 2)}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {priceTrack === "split" && (
              <button
                type="button"
                onClick={() => setEnableMAs((v) => !v)}
                className={`font-sans px-2.5 py-1 rounded-lg border text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition ${
                  enableMAs
                    ? "bg-white/[0.08] border-teal-400/40 text-slate-100 font-medium"
                    : "bg-transparent border-white/[0.08] text-slate-400"
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${enableMAs ? "bg-amber-400" : "bg-slate-600"}`} />
                <span>均線</span>
              </button>
            )}
            <button
              type="button"
              disabled={!hasRealVolume}
              title={hasRealVolume ? "切換成交量柱狀圖" : "此國際指數或匯率無成交量序列"}
              onClick={() => hasRealVolume && setEnableVol((v) => !v)}
              className={`font-sans px-2.5 py-1 rounded-lg border text-[11px] inline-flex items-center gap-1.5 transition ${
                !hasRealVolume
                  ? "bg-transparent border-white/[0.06] text-slate-500 opacity-40 cursor-not-allowed pointer-events-none"
                  : activeVol
                    ? "bg-white/[0.08] border-teal-400/40 text-slate-100 font-medium cursor-pointer"
                    : "bg-transparent border-white/[0.08] text-slate-400 cursor-pointer"
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${activeVol ? "bg-teal-400" : "bg-slate-600"}`} />
              <span>量能</span>
            </button>
            {priceTrack === "split" && (
              <button
                type="button"
                disabled={!hasRealLevels}
                title={hasRealLevels ? "切換支撐／壓力／預估價參考線" : "此標的暫無支撐壓力價位線"}
                onClick={() => hasRealLevels && setEnableLevels((v) => !v)}
                className={`font-sans px-2.5 py-1 rounded-lg border text-[11px] inline-flex items-center gap-1.5 transition ${
                  !hasRealLevels
                    ? "bg-transparent border-white/[0.06] text-slate-500 opacity-40 cursor-not-allowed pointer-events-none"
                    : activeLevels
                      ? "bg-white/[0.08] border-teal-400/40 text-slate-100 font-medium cursor-pointer"
                      : "bg-transparent border-white/[0.08] text-slate-400 cursor-pointer"
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${activeLevels ? "bg-indigo-400" : "bg-slate-600"}`} />
                <span>支撐壓力</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleResetZoom}
              title="單指左右拖曳、雙指縮放，點擊重置視窗"
              className="font-sans px-2 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[11px] text-[var(--text-secondary)] inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> 重置
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              title={isFullscreen ? "退出全螢幕 (Esc)" : "展開全螢幕看盤（手機可橫向檢視）"}
              className="font-sans px-2 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-teal-400/50 text-[11px] text-slate-200 font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-3 h-3" /> 退出全螢幕
                </>
              ) : (
                <>
                  <Maximize2 className="w-3 h-3" /> 全螢幕
                </>
              )}
            </button>
          </div>
        </div>
      )}
      <div ref={containerRef} className="w-full" style={{ height: effectiveHeight }} />
    </div>
  );
}
