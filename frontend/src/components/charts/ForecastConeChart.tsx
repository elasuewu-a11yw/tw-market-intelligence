"use client";

import React, { useMemo, useState } from "react";
import type { ChartBarPoint, HorizonForecastItem } from "@/lib/api";

const MULTI_DAY_ORDER = ["1D", "3D", "5D", "10D", "20D"];

export function ForecastConeChart({
  symbol,
  historyBars,
  forecasts,
  support1,
  resistance1,
  height = 225,
  selectedHorizon,
  onSelectHorizon,
}: {
  symbol: string;
  historyBars: ChartBarPoint[];
  forecasts: HorizonForecastItem[];
  support1?: number | null;
  resistance1?: number | null;
  height?: number;
  selectedHorizon?: string;
  onSelectHorizon?: (h: string) => void;
}) {
  const [internalHorizon, setInternalHorizon] = useState<string>("5D");
  const activeH = selectedHorizon ?? internalHorizon;

  const histTail = useMemo(() => historyBars.slice(-42), [historyBars]);
  const horizonNodes = useMemo(() => {
    const map = new Map(forecasts.map((f) => [f.horizon, f]));
    return MULTI_DAY_ORDER.map((h) => map.get(h)).filter(
      (x): x is HorizonForecastItem => Boolean(x)
    );
  }, [forecasts]);

  const activeForecast =
    forecasts.find((f) => f.horizon === activeH) ??
    horizonNodes.find((f) => f.horizon === "5D") ??
    horizonNodes[0] ??
    null;

  if (histTail.length < 3 || horizonNodes.length === 0) {
    return (
      <div
        style={{ height }}
        className="w-full flex items-center justify-center text-xs text-[var(--text-muted)]"
      >
        載入 {symbol} 歷史序列與預測區間中...
      </div>
    );
  }

  const W = 760;
  const H = height;
  const padTop = 18;
  const padBottom = 26;
  const padLeft = 12;
  const padRight = 58;
  const splitX = Math.round(W * 0.64); // 64% real history, 36% future forecast cone

  const anchorPrice = histTail[histTail.length - 1].close;
  const allPrices = [
    ...histTail.map((b) => b.close),
    ...horizonNodes.flatMap((f) => [f.interval_low, f.center_price, f.interval_high]),
    ...(support1 ? [support1] : []),
    ...(resistance1 ? [resistance1] : []),
  ];
  const minP = Math.min(...allPrices) * 0.992;
  const maxP = Math.max(...allPrices) * 1.008;
  const spanP = Math.max(0.5, maxP - minP);

  const toY = (p: number) =>
    padTop + ((maxP - p) / spanP) * (H - padTop - padBottom);

  const histPts = histTail.map((b, i) => ({
    x: padLeft + (i / Math.max(1, histTail.length - 1)) * (splitX - padLeft),
    y: toY(b.close),
    date: b.date,
    price: b.close,
  }));

  const histPath = histPts
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");

  const histArea = `${histPath} L ${splitX} ${H - padBottom} L ${padLeft} ${H - padBottom} Z`;

  // Map discrete horizons (1D, 3D, 5D, 10D, 20D) onto X positions using sqrt(days) spacing for clear readability
  const maxSqrt = Math.sqrt(20);
  const fPts = horizonNodes.map((f) => {
    const ratio = Math.sqrt(Math.max(1, f.trading_days_ahead)) / maxSqrt;
    const x = splitX + ratio * (W - padRight - splitX);
    return {
      ...f,
      x,
      yCenter: toY(f.center_price),
      yHigh: toY(f.interval_high),
      yLow: toY(f.interval_low),
    };
  });

  const anchorY = histPts[histPts.length - 1].y;

  // Polygon for P10-P90 Confidence Fan
  const upperFan = [
    `${splitX.toFixed(1)},${anchorY.toFixed(1)}`,
    ...fPts.map((p) => `${p.x.toFixed(1)},${p.yHigh.toFixed(1)}`),
  ];
  const lowerFan = [
    ...fPts
      .slice()
      .reverse()
      .map((p) => `${p.x.toFixed(1)},${p.yLow.toFixed(1)}`),
    `${splitX.toFixed(1)},${anchorY.toFixed(1)}`,
  ];
  const conePolygon = [...upperFan, ...lowerFan].join(" ");

  const bullGuide = [
    `M ${splitX.toFixed(1)} ${anchorY.toFixed(1)}`,
    ...fPts.map((p) => `L ${p.x.toFixed(1)} ${p.yHigh.toFixed(1)}`),
  ].join(" ");

  const centerGuide = [
    `M ${splitX.toFixed(1)} ${anchorY.toFixed(1)}`,
    ...fPts.map((p) => `L ${p.x.toFixed(1)} ${p.yCenter.toFixed(1)}`),
  ].join(" ");

  const bearGuide = [
    `M ${splitX.toFixed(1)} ${anchorY.toFixed(1)}`,
    ...fPts.map((p) => `L ${p.x.toFixed(1)} ${p.yLow.toFixed(1)}`),
  ].join(" ");

  const handleSelect = (h: string) => {
    setInternalHorizon(h);
    onSelectHorizon?.(h);
  };

  return (
    <div className="w-full space-y-2 select-none">
      {/* Compact Interactive Forecast Readout Strip */}
      {activeForecast && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-1">
          <div className="flex flex-wrap items-center gap-2 num-mono">
            <span className="px-2 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold">
              預測期限 {activeForecast.horizon}
            </span>
            <span>
              中心目標 <strong>{activeForecast.center_price.toFixed(2)}</strong> (
              <em
                className={`not-italic font-bold ${
                  activeForecast.expected_return_pct > 0
                    ? "mkt-up-text"
                    : activeForecast.expected_return_pct < 0
                      ? "mkt-down-text"
                      : ""
                }`}
              >
                {activeForecast.expected_return_pct > 0 ? "+" : ""}
                {activeForecast.expected_return_pct.toFixed(2)}%
              </em>
              )
            </span>
            <span className="text-[var(--text-secondary)] hidden sm:inline">
              區間 [{activeForecast.interval_low.toFixed(2)} ~ {activeForecast.interval_high.toFixed(2)}]
            </span>
          </div>

          {/* 3-State Probability Stacked Pill (Sum = 100%) */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 text-[10px] num-mono">
              <span className="mkt-up-text font-semibold">
                漲 {activeForecast.prob_up_pct}%
              </span>
              <span className="text-[var(--text-muted)]">
                盤 {activeForecast.prob_flat_pct}%
              </span>
              <span className="mkt-down-text font-semibold">
                跌 {activeForecast.prob_down_pct}%
              </span>
            </div>
            <div className="w-24 h-2 rounded-full overflow-hidden flex bg-[var(--bg-surface-3)]">
              <div
                style={{ width: `${activeForecast.prob_up_pct}%`, backgroundColor: "var(--mkt-up)" }}
              />
              <div
                style={{ width: `${activeForecast.prob_flat_pct}%`, backgroundColor: "var(--mkt-flat)" }}
              />
              <div
                style={{ width: `${activeForecast.prob_down_pct}%`, backgroundColor: "var(--mkt-down)" }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Main Forecast Cone SVG */}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full block overflow-visible"
        style={{ height }}
        role="img"
        aria-label={`${symbol} 歷史價格與未來多期限預測區間扇形圖`}
      >
        <defs>
          <linearGradient id={`histFill-${symbol}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id={`coneFill-${symbol}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#c084fc" stopOpacity="0.16" />
          </linearGradient>
        </defs>

        {/* Horizontal Price Grid */}
        {[0.2, 0.5, 0.8].map((r) => {
          const gy = padTop + r * (H - padTop - padBottom);
          const gp = maxP - r * spanP;
          return (
            <g key={r}>
              <line
                x1={padLeft}
                y1={gy}
                x2={W - padRight}
                y2={gy}
                stroke="var(--border-subtle)"
                strokeDasharray="2 4"
              />
              <text
                x={W - padRight + 6}
                y={gy + 3}
                fontSize="10"
                fill="var(--text-muted)"
                className="num-mono"
              >
                {gp.toFixed(1)}
              </text>
            </g>
          );
        })}

        {/* Support & Resistance Reference Lines */}
        {support1 && support1 >= minP && support1 <= maxP && (
          <line
            x1={padLeft}
            y1={toY(support1)}
            x2={splitX}
            y2={toY(support1)}
            stroke="rgba(45, 212, 191, 0.35)"
            strokeDasharray="4 4"
          />
        )}
        {resistance1 && resistance1 >= minP && resistance1 <= maxP && (
          <line
            x1={padLeft}
            y1={toY(resistance1)}
            x2={splitX}
            y2={toY(resistance1)}
            stroke="rgba(251, 113, 133, 0.35)"
            strokeDasharray="4 4"
          />
        )}

        {/* Real Historical Price Solid Curve */}
        <path d={histArea} fill={`url(#histFill-${symbol})`} />
        <path d={histPath} fill="none" stroke="#38bdf8" strokeWidth="2.2" />

        {/* Vertical As-Of Forecast Start Divider */}
        <line
          x1={splitX}
          y1={padTop - 4}
          x2={splitX}
          y2={H - padBottom}
          stroke="#22d3ee"
          strokeWidth="1.3"
          strokeDasharray="4 3"
        />
        <text
          x={splitX - 6}
          y={H - 8}
          textAnchor="end"
          fontSize="10"
          fill="#22d3ee"
          className="num-mono"
        >
          起點 {anchorPrice.toFixed(1)}
        </text>

        {/* P10-P90 Prediction Confidence Fan */}
        <polygon points={conePolygon} fill={`url(#coneFill-${symbol})`} />

        {/* Dashed Scenario Guides (Bull / Center / Bear) */}
        <path d={bullGuide} fill="none" stroke="rgba(56, 189, 248, 0.65)" strokeWidth="1.2" strokeDasharray="3 3" />
        <path d={bearGuide} fill="none" stroke="rgba(192, 132, 252, 0.65)" strokeWidth="1.2" strokeDasharray="3 3" />
        <path d={centerGuide} fill="none" stroke="#22d3ee" strokeWidth="2" strokeDasharray="5 4" />

        {/* Discrete Horizon Target Nodes (1D, 3D, 5D, 10D, 20D) */}
        {fPts.map((pt) => {
          const isSelected = activeForecast?.horizon === pt.horizon;
          return (
            <g
              key={pt.horizon}
              onClick={() => handleSelect(pt.horizon)}
              onMouseEnter={() => handleSelect(pt.horizon)}
              className="cursor-pointer"
            >
              {/* Vertical Range Whisker */}
              <line
                x1={pt.x}
                y1={pt.yHigh}
                x2={pt.x}
                y2={pt.yLow}
                stroke={isSelected ? "#22d3ee" : "rgba(148,163,184,0.35)"}
                strokeWidth={isSelected ? 1.6 : 1}
              />
              <circle cx={pt.x} cy={pt.yHigh} r={2.5} fill="#38bdf8" />
              <circle cx={pt.x} cy={pt.yLow} r={2.5} fill="#c084fc" />
              {isSelected && (
                <circle cx={pt.x} cy={pt.yCenter} r={8.5} fill="rgba(34,211,238,0.25)" />
              )}
              <circle
                cx={pt.x}
                cy={pt.yCenter}
                r={isSelected ? 5 : 4}
                fill="#060c1a"
                stroke={isSelected ? "#22d3ee" : "#e879f9"}
                strokeWidth="2.2"
              />
              <text
                x={pt.x}
                y={H - 8}
                textAnchor="middle"
                fontSize="10"
                fill={isSelected ? "#22d3ee" : "var(--text-muted)"}
                fontWeight={isSelected ? "700" : "400"}
                className="num-mono"
              >
                {pt.horizon}
              </text>
            </g>
          );
        })}

        {/* Final 20D Right Price Callouts */}
        {fPts.length > 0 && (
          <g className="num-mono" fontSize="10">
            <text
              x={W - padRight + 6}
              y={fPts[fPts.length - 1].yCenter + 3}
              fill="#22d3ee"
              fontWeight="700"
            >
              {fPts[fPts.length - 1].center_price.toFixed(1)}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}
