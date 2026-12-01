"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineType,
  createChart,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { ChartBarPoint } from "@/lib/api";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";

function toChartTime(dateStr: string): Time {
  if (dateStr.includes(" ")) {
    const iso = `${dateStr.replace(" ", "T")}:00+08:00`;
    return Math.floor(new Date(iso).getTime() / 1000) as UTCTimestamp;
  }
  return dateStr as Time;
}

export function CandlestickMaChart({
  bars,
  visibleBarsCount,
  height = 330,
  showVolume = true,
  showMAs = true,
  priceTrack = "split",
}: {
  bars: ChartBarPoint[];
  visibleBarsCount?: number;
  height?: number;
  showVolume?: boolean;
  showMAs?: boolean;
  priceTrack?: "split" | "raw" | "tr";
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { theme, marketColor } = useTerminalPreferences();
  const [hoverInfo, setHoverInfo] = useState<{
    date: string;
    close: number;
    ma5: number | null;
    ma20: number | null;
    ma60: number | null;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || bars.length === 0) return;

    const isDark = theme === "dark";
    const upColor =
      marketColor === "tw"
        ? isDark
          ? "#fb7185"
          : "#e11d48"
        : isDark
          ? "#22d3ee"
          : "#059669";
    const downColor =
      marketColor === "tw"
        ? isDark
          ? "#22d3ee"
          : "#059669"
        : isDark
          ? "#c084fc"
          : "#e11d48";

    const chart = createChart(el, {
      width: el.clientWidth,
      height,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: isDark ? "#94a3b8" : "#475569",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isDark ? "rgba(148,163,184,0.06)" : "rgba(15,23,42,0.06)" },
        horzLines: { color: isDark ? "rgba(148,163,184,0.06)" : "rgba(15,23,42,0.06)" },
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
      rightPriceScale: {
        borderColor: isDark ? "rgba(148,163,184,0.14)" : "rgba(15,23,42,0.12)",
        scaleMargins: {
          top: 0.08,
          bottom: showVolume ? 0.24 : 0.08,
        },
      },
      timeScale: {
        borderColor: isDark ? "rgba(148,163,184,0.14)" : "rgba(15,23,42,0.12)",
        timeVisible: bars[0]?.date.includes(" ") ?? false,
        fixLeftEdge: true,
        fixRightEdge: true,
        lockVisibleTimeRangeOnResize: true,
        rightOffset: 0,
      },
    });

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

    candleSeries.setData(
      sorted.map((b) => {
        const mult = factorForBar(b);
        return {
          time: toChartTime(b.date),
          open: Number((b.open * mult).toFixed(2)),
          high: Number((b.high * mult).toFixed(2)),
          low: Number((b.low * mult).toFixed(2)),
          close: Number((b.close * mult).toFixed(2)),
        };
      })
    );

    if (showMAs && priceTrack === "split") {
      const ma5Series = chart.addSeries(LineSeries, {
        color: "#38bdf8",
        lineWidth: 2,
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
        color: "#a855f7",
        lineWidth: 2,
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
        color: "#ec4899",
        lineWidth: 1,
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

    if (showVolume) {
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
              ? "rgba(34, 211, 238, 0.38)"
              : "rgba(168, 85, 247, 0.38)",
        }))
      );
    }

    const byTimeKey = new Map<string, ChartBarPoint>();
    for (const b of sorted) {
      byTimeKey.set(String(toChartTime(b.date)), b);
    }

    const latest = sorted[sorted.length - 1];
    if (latest) {
      setHoverInfo({
        date: latest.date,
        close: latest.close,
        ma5: latest.ma5,
        ma20: latest.ma20,
        ma60: latest.ma60,
      });
    }

    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        if (latest) {
          setHoverInfo({
            date: latest.date,
            close: latest.close,
            ma5: latest.ma5,
            ma20: latest.ma20,
            ma60: latest.ma60,
          });
        }
        return;
      }
      const found = byTimeKey.get(String(param.time));
      if (found) {
        setHoverInfo({
          date: found.date,
          close: found.close,
          ma5: found.ma5,
          ma20: found.ma20,
          ma60: found.ma60,
        });
      }
    });

    // Keep full 2Y history loaded for smooth drag-back, while zooming cleanly to requested window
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
      chart.remove();
    };
  }, [bars, visibleBarsCount, height, showVolume, showMAs, priceTrack, theme, marketColor]);

  return (
    <div className="relative w-full select-none">
      {showMAs && hoverInfo && priceTrack === "split" && (
        <div className="flex flex-wrap items-center gap-3 text-[11px] num-mono mb-1.5 px-1">
          <span className="text-[var(--text-muted)]">{hoverInfo.date}</span>
          <span className="text-[#38bdf8]">MA5 {hoverInfo.ma5 ?? "--"}</span>
          <span className="text-[#a855f7]">MA20 {hoverInfo.ma20 ?? "--"}</span>
          <span className="text-[#ec4899]">MA60 {hoverInfo.ma60 ?? "--"}</span>
        </div>
      )}
      <div ref={containerRef} className="w-full" style={{ height }} />
    </div>
  );
}
