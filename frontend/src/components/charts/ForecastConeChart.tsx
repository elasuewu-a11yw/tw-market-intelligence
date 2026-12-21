"use client";

import React, { useMemo, useRef, useState } from "react";
import type { ChartBarPoint, HorizonForecastItem } from "@/lib/api";
import { formatPrice } from "@/lib/format";

const MULTI_DAY_ORDER = ["1D", "3D", "5D", "10D", "20D"];

export function ForecastConeChart({
  symbol,
  historyBars,
  forecasts,
  support1,
  resistance1,
  height = 235,
  selectedHorizon,
  onSelectHorizon,
  actualOutcomePrice,
  actualOutcomeHorizon,
  loading = false,
  onSwitchToKline,
  hideStaticReadout = false,
}: {
  symbol: string;
  historyBars: ChartBarPoint[];
  forecasts: HorizonForecastItem[];
  support1?: number | null;
  resistance1?: number | null;
  height?: number;
  selectedHorizon?: string;
  onSelectHorizon?: (h: string) => void;
  actualOutcomePrice?: number | null;
  actualOutcomeHorizon?: string;
  loading?: boolean;
  onSwitchToKline?: () => void;
  hideStaticReadout?: boolean;
}) {
  const [internalHorizon, setInternalHorizon] = useState<string>("5D");
  const [hoverState, setHoverState] = useState<
    | { kind: "hist"; idx: number }
    | { kind: "fc"; horizon: string }
    | null
  >(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const activeH = selectedHorizon ?? internalHorizon;

  const histTail = useMemo(() => historyBars.slice(-42), [historyBars]);
  const horizonNodes = useMemo(() => {
    const map = new Map(forecasts.map((f) => [f.horizon, f]));
    const multi = MULTI_DAY_ORDER.map((h) => map.get(h)).filter(
      (x): x is HorizonForecastItem => Boolean(x)
    );
    return multi.length > 0 ? multi : forecasts.slice(0, 5);
  }, [forecasts]);

  const activeForecast =
    forecasts.find((f) => f.horizon === activeH) ??
    horizonNodes.find((f) => f.horizon === "5D") ??
    horizonNodes[0] ??
    null;

  if (histTail.length < 3 || horizonNodes.length === 0 || !activeForecast) {
    if (loading) {
      return (
        <div
          style={{ height }}
          className="w-full flex items-center justify-center text-xs text-[var(--text-muted)]"
        >
          正在載入 {symbol} 歷史序列與預估區間…
        </div>
      );
    }
    return (
      <div
        style={{ height }}
        className="w-full flex flex-col items-center justify-center gap-2.5 text-center px-4 text-xs text-[var(--text-secondary)]"
      >
        <div className="font-bold text-[var(--text-primary)]">
          目前尚無 {symbol} 的模型預估區間資料
        </div>
        <div className="text-[var(--text-muted)]">
          {histTail.length >= 3
            ? "歷史收盤 K 線已就緒，雲端排程產出預測後將自動顯示預估區間。"
            : "歷史交易日資料尚未就緒，請稍後重試。"}
        </div>
        {histTail.length >= 3 && onSwitchToKline && (
          <button
            type="button"
            onClick={onSwitchToKline}
            className="touch-target px-3.5 py-1.5 rounded-lg bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold cursor-pointer"
          >
            先看 {symbol} 歷史 K 線與還原價
          </button>
        )}
      </div>
    );
  }

  const W = 760;
  const H = height;
  const padTop = 20;
  const padBottom = 30;
  const padLeft = 12;
  const padRight = 84;
  const splitX = Math.round(W * 0.58);

  // VNext P0 Calibration:
  // Last historical daily bar vs explicit Model Base Price (used as exact denominator of expected_return_pct!)
  const lastBar = histTail[histTail.length - 1];
  const lastClosedPrice = lastBar.close;
  const modelBasePrice = activeForecast.base_price;
  const hasIntradayGap = Math.abs(modelBasePrice - lastClosedPrice) >= 0.01;

  // Same snapshot keeps an identical Y axis across horizon switches (Section 4)
  const allPrices = [
    ...histTail.map((b) => b.close),
    modelBasePrice,
    ...horizonNodes.flatMap((f) => [f.interval_low, f.center_price, f.interval_high]),
    ...(support1 ? [support1] : []),
    ...(resistance1 ? [resistance1] : []),
    ...(actualOutcomePrice ? [actualOutcomePrice] : []),
  ];
  const minP = Math.min(...allPrices) * 0.992;
  const maxP = Math.max(...allPrices) * 1.008;
  const spanP = Math.max(0.5, maxP - minP);

  const toY = (p: number) =>
    padTop + ((maxP - p) / spanP) * (H - padTop - padBottom);

  const histEndX = hasIntradayGap ? splitX - 18 : splitX;
  const histPts = histTail.map((b, i) => ({
    x: padLeft + (i / Math.max(1, histTail.length - 1)) * (histEndX - padLeft),
    y: toY(b.close),
    date: b.date,
    price: b.close,
  }));

  const histPath = histPts
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
  const histArea = `${histPath} L ${histEndX} ${H - padBottom} L ${padLeft} ${H - padBottom} Z`;

  // Cone strictly starts at (splitX, toY(modelBasePrice))!
  const baseAnchorY = toY(modelBasePrice);

  const nodeCount = Math.max(1, horizonNodes.length);
  const usableW = W - padRight - splitX - 18;
  const fPts = horizonNodes.map((f, idx) => {
    // Evenly spaced X-axis so 1D / 3D / 5D / 10D / 20D never collide
    const ratio = (idx + 0.65) / (nodeCount + 0.15);
    const x = splitX + ratio * usableW;
    return {
      ...f,
      x,
      yCenter: toY(f.center_price),
      yHigh: toY(f.interval_high),
      yLow: toY(f.interval_low),
    };
  });

  const upperFan = [
    `${splitX.toFixed(1)},${baseAnchorY.toFixed(1)}`,
    ...fPts.map((p) => `${p.x.toFixed(1)},${p.yHigh.toFixed(1)}`),
  ];
  const lowerFan = [
    ...fPts
      .slice()
      .reverse()
      .map((p) => `${p.x.toFixed(1)},${p.yLow.toFixed(1)}`),
    `${splitX.toFixed(1)},${baseAnchorY.toFixed(1)}`,
  ];
  const conePolygon = [...upperFan, ...lowerFan].join(" ");

  const centerGuide = [
    `M ${splitX.toFixed(1)} ${baseAnchorY.toFixed(1)}`,
    ...fPts.map((p) => `L ${p.x.toFixed(1)} ${p.yCenter.toFixed(1)}`),
  ].join(" ");

  const activeFocusPt =
    fPts.find((p) => p.horizon === activeForecast.horizon) ?? fPts[0];

  const handleSelect = (h: string) => {
    setInternalHorizon(h);
    onSelectHorizon?.(h);
  };

  const hoveredHistPt =
    hoverState?.kind === "hist" ? (histPts[hoverState.idx] ?? null) : null;
  const hoveredFcPt =
    hoverState?.kind === "fc"
      ? (fPts.find((p) => p.horizon === hoverState.horizon) ?? null)
      : null;

  const displayedFc = hoveredFcPt ?? activeForecast;
  const displayedPct = ((displayedFc.center_price / modelBasePrice - 1) * 100).toFixed(2);

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const el = svgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * W;

    if (svgX <= splitX + 4) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < histPts.length; i++) {
        const d = Math.abs(histPts[i].x - svgX);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      setHoverState({ kind: "hist", idx: bestIdx });
    } else {
      let bestH = fPts[0]?.horizon ?? activeForecast.horizon;
      let bestDist = Infinity;
      for (const p of fPts) {
        const d = Math.abs(p.x - svgX);
        if (d < bestDist) {
          bestDist = d;
          bestH = p.horizon;
        }
      }
      setHoverState({ kind: "fc", horizon: bestH });
    }
  };

  return (
    <div className="w-full space-y-2 select-none">
      {/* Calibrated Readout Strip: Explicit Model Base Price + Interactive Scrubber HUD */}
      {(!hideStaticReadout || hoveredHistPt || hoveredFcPt) && (
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-1 min-h-[24px]">
        {hoveredHistPt ? (
          <div className="flex flex-wrap items-center gap-2 num-mono">
            <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 font-bold">
              歷史收盤 · {hoveredHistPt.date}
            </span>
            <span className="text-[var(--text-primary)] font-extrabold">
              {hoveredHistPt.price.toFixed(2)}
            </span>
            <span className="text-[var(--text-muted)]">
              （現今基準價 {modelBasePrice.toFixed(2)}，累計{" "}
              {hoveredHistPt.price > 0
                ? `${modelBasePrice >= hoveredHistPt.price ? "+" : ""}${(((modelBasePrice / hoveredHistPt.price) - 1) * 100).toFixed(2)}%`
                : "—"}
              ）
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 num-mono">
            <span className="px-2 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)] font-bold">
              {displayedFc.horizon} {hoveredFcPt ? "游標預覽" : "預估"}
            </span>
            <span className="text-[var(--text-secondary)]">
              基準價 <strong className="text-[var(--text-primary)]">{modelBasePrice.toFixed(2)}</strong>
            </span>
            <span>
              → 預估中間價 <strong>{displayedFc.center_price.toFixed(2)}</strong> (
              <em
                className={`not-italic font-bold ${
                  displayedFc.expected_return_pct > 0
                    ? "mkt-up-text"
                    : displayedFc.expected_return_pct < 0
                      ? "mkt-down-text"
                      : "text-[var(--text-secondary)]"
                }`}
              >
                {Number(displayedPct) > 0 ? "+" : ""}
                {displayedPct}%
              </em>
              )
            </span>
            <span className="text-[var(--text-muted)]">
              可能區間 [{displayedFc.interval_low.toFixed(2)} ~ {displayedFc.interval_high.toFixed(2)}]
            </span>
            <span className="hidden sm:inline text-[11px] text-[var(--text-secondary)]">
              · 看漲 {displayedFc.prob_up_pct.toFixed(0)}% / 看跌 {displayedFc.prob_down_pct.toFixed(0)}%
            </span>
          </div>
        )}

        {hasIntradayGap && !hoveredHistPt && (
          <span className="text-[11px] num-mono text-[var(--text-muted)]">
            前收日K ({lastBar.date.slice(5)}) {lastClosedPrice.toFixed(2)} → 基準點 {modelBasePrice.toFixed(2)}
          </span>
        )}
      </div>
      )}

      {/* Main Forecast Cone SVG (Interactive Hover Scrubber across History & Forecast Fan) */}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full block overflow-visible cursor-crosshair"
        style={{ height }}
        role="img"
        aria-label={`${symbol} 歷史收盤與模型基準價對齊之預估區間圖`}
        onPointerMove={handleSvgPointerMove}
        onPointerLeave={() => setHoverState(null)}
        onClick={() => {
          if (hoveredFcPt) handleSelect(hoveredFcPt.horizon);
        }}
      >
        <defs>
          <linearGradient id={`histFill-${symbol}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#94a3b8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#94a3b8" stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id={`coneBand-${symbol}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#818cf8" stopOpacity="0.18" />
            <stop offset="60%" stopColor="#818cf8" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#818cf8" stopOpacity="0.12" />
          </linearGradient>
        </defs>

        {/* 4 Horizontal Dashed Price Gridlines + Collision-Aware Right Y-Axis Ticks */}
        {[0.14, 0.38, 0.62, 0.86].map((r) => {
          const gy = padTop + r * (H - padTop - padBottom);
          const gp = maxP - r * spanP;
          const collidesWithCenter =
            activeFocusPt != null && Math.abs(gy - activeFocusPt.yCenter) < 16;
          return (
            <g key={r}>
              <line
                x1={padLeft}
                y1={gy}
                x2={W - padRight}
                y2={gy}
                stroke="rgba(148, 163, 184, 0.10)"
                strokeDasharray="3 3"
              />
              {!collidesWithCenter && (
                <text
                  x={W - padRight + 8}
                  y={gy + 3.5}
                  fontSize="11"
                  fill="#64748B"
                  className="num-mono tabular-nums"
                >
                  {formatPrice(gp, 2)}
                </text>
              )}
            </g>
          );
        })}

        {/* Historical X-Axis Dates (Start + 2 Intermediate Nodes) */}
        {histPts.length >= 6 &&
          [0, Math.floor((histPts.length - 1) / 3), Math.floor(((histPts.length - 1) * 2) / 3)].map(
            (idx, pos) => {
              const pt = histPts[idx];
              if (!pt) return null;
              return (
                <text
                  key={`hdate-${pos}`}
                  x={pt.x}
                  y={H - 8}
                  textAnchor={pos === 0 ? "start" : "middle"}
                  fontSize="10.5"
                  fill="#64748B"
                  className="num-mono tabular-nums"
                >
                  {pt.date.slice(5)}
                </text>
              );
            }
          )}

        {/* Support & Resistance Reference Lines (Full Width Across History + Forecast) */}
        {support1 && support1 >= minP && support1 <= maxP && (
          <line
            x1={padLeft}
            y1={toY(support1)}
            x2={W - padRight}
            y2={toY(support1)}
            stroke="rgba(52, 211, 153, 0.45)"
            strokeWidth="1.2"
            strokeDasharray="4 4"
          />
        )}
        {resistance1 && resistance1 >= minP && resistance1 <= maxP && (
          <line
            x1={padLeft}
            y1={toY(resistance1)}
            x2={W - padRight}
            y2={toY(resistance1)}
            stroke="rgba(251, 113, 133, 0.45)"
            strokeWidth="1.2"
            strokeDasharray="4 4"
          />
        )}

        {/* Fixed Historical Price Curve (Strict Solid Line = Actual) */}
        <path d={histArea} fill={`url(#histFill-${symbol})`} className="svg-smooth-morph" />
        <path d={histPath} fill="none" stroke="#f1f5f9" strokeWidth="2.3" className="svg-smooth-morph" />

        {/* Bridge from Last Closed Daily Bar to Intraday/Snapshot Model Base Price when different */}
        {hasIntradayGap && (
          <g>
            <line
              x1={histPts[histPts.length - 1].x}
              y1={histPts[histPts.length - 1].y}
              x2={splitX}
              y2={baseAnchorY}
              stroke="#94a3b8"
              strokeWidth="1.4"
              strokeDasharray="2 2"
            />
            <circle
              cx={histPts[histPts.length - 1].x}
              cy={histPts[histPts.length - 1].y}
              r={3}
              fill="#94a3b8"
            />
          </g>
        )}

        {/* Vertical History / Forecast Boundary */}
        <line
          x1={splitX}
          y1={padTop - 4}
          x2={splitX}
          y2={H - padBottom}
          stroke="var(--accent-cyan)"
          strokeWidth="1.3"
          strokeDasharray="4 3"
        />
        <circle
          cx={splitX}
          cy={baseAnchorY}
          r={8}
          fill="rgba(34, 211, 238, 0.28)"
          className="live-beacon-ring"
        />
        <circle
          cx={splitX}
          cy={baseAnchorY}
          r={4.2}
          fill="var(--accent-cyan)"
        />
        <text
          x={splitX - 6}
          y={H - 8}
          textAnchor="end"
          fontSize="10.5"
          fill="var(--accent-cyan)"
          fontWeight="700"
          className="num-mono"
        >
          基準 {modelBasePrice.toFixed(2)}
        </text>

        {/* Neutral Uncertainty Interval Band (Slate/Lavender - Avoids Up/Down Color Confusion) */}
        <polygon points={conePolygon} fill={`url(#coneBand-${symbol})`} stroke="rgba(167,139,250,0.45)" strokeWidth="1.2" className="svg-smooth-morph cone-reveal" />

        {/* Forecast Median Trajectory (Strict Dashed Line = AI Forecast Median) */}
        <path d={centerGuide} fill="none" stroke="#c4b5fd" strokeWidth="2.4" strokeDasharray="6 4" className="svg-smooth-morph" />

        {/* Smooth Animated Focus Marker Along Forecast Axis (260ms, disabled automatically under reduced-motion) */}
        {activeFocusPt && (
          <g
            style={{
              transform: `translate(${activeFocusPt.x}px, 0px)`,
              transition: "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)",
            }}
          >
            <line
              x1={0}
              y1={activeFocusPt.yHigh}
              x2={0}
              y2={activeFocusPt.yLow}
              stroke="#a78bfa"
              strokeWidth="2"
              style={{ transition: "all 260ms ease" }}
            />
            <circle
              cx={0}
              cy={activeFocusPt.yCenter}
              r={8}
              fill="rgba(167, 139, 250, 0.24)"
              style={{ transition: "cy 260ms ease" }}
            />
            <text
              x={0}
              y={Math.max(12, activeFocusPt.yHigh - 6)}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fill="#e9d5ff"
              className="num-mono"
            >
              {formatPrice(activeFocusPt.interval_high, 2)}
            </text>
            <text
              x={0}
              y={Math.min(H - padBottom - 4, activeFocusPt.yLow + 13)}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fill="#cbd5e1"
              className="num-mono"
            >
              {formatPrice(activeFocusPt.interval_low, 2)}
            </text>
          </g>
        )}

        {/* Discrete Horizon Nodes */}
        {fPts.map((pt) => {
          const isSelected = activeForecast.horizon === pt.horizon;
          return (
            <g
              key={pt.horizon}
              onClick={() => handleSelect(pt.horizon)}
              className="cursor-pointer"
            >
              {/* Invisible 44px-equivalent hit area */}
              <rect x={pt.x - 18} y={padTop} width={36} height={H - padTop} fill="transparent" />
              <circle cx={pt.x} cy={pt.yHigh} r={2.5} fill="#a78bfa" />
              <circle cx={pt.x} cy={pt.yLow} r={2.5} fill="#a78bfa" />
              <circle
                cx={pt.x}
                cy={pt.yCenter}
                r={isSelected ? 5 : 3.8}
                fill="var(--bg-surface-1)"
                stroke={isSelected ? "#c4b5fd" : "#94a3b8"}
                strokeWidth="2.2"
              />
              <text
                x={pt.x}
                y={H - 8}
                textAnchor="middle"
                fontSize="12"
                fill={isSelected ? "var(--accent-cyan)" : "var(--text-muted)"}
                fontWeight={isSelected ? "700" : "500"}
                className="num-mono"
              >
                {pt.horizon}
              </text>
            </g>
          );
        })}

        {/* Optional Matured Actual Outcome Marker (Section 4: reveal inside/outside interval) */}
        {actualOutcomePrice != null && (
          <g style={{ transition: "opacity 280ms ease" }}>
            <circle
              cx={
                (fPts.find((p) => p.horizon === (actualOutcomeHorizon ?? activeForecast.horizon)) ?? activeFocusPt).x
              }
              cy={toY(actualOutcomePrice)}
              r={5.5}
              fill="#fbbf24"
              stroke="#0f172a"
              strokeWidth="1.5"
            />
          </g>
        )}

        {/* Interactive Historical Scrubber Crosshair */}
        {hoveredHistPt && (
          <g pointerEvents="none">
            <line
              x1={hoveredHistPt.x}
              y1={padTop}
              x2={hoveredHistPt.x}
              y2={H - padBottom}
              stroke="rgba(56, 189, 248, 0.55)"
              strokeWidth="1.2"
              strokeDasharray="3 3"
            />
            <line
              x1={padLeft}
              y1={hoveredHistPt.y}
              x2={W - padRight}
              y2={hoveredHistPt.y}
              stroke="rgba(56, 189, 248, 0.25)"
              strokeWidth="1"
              strokeDasharray="2 4"
            />
            <circle
              cx={hoveredHistPt.x}
              cy={hoveredHistPt.y}
              r={4.8}
              fill="#38bdf8"
              stroke="var(--bg-surface-1)"
              strokeWidth="2"
            />
            <text
              x={Math.min(splitX - 8, Math.max(padLeft + 28, hoveredHistPt.x))}
              y={padTop + 10}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fill="#38bdf8"
              className="num-mono"
            >
              {hoveredHistPt.date.slice(5)} · {hoveredHistPt.price.toFixed(2)}
            </text>
          </g>
        )}

        {/* Interactive Forecast Hover Preview Guide */}
        {hoveredFcPt && hoveredFcPt.horizon !== activeForecast.horizon && (
          <g pointerEvents="none">
            <line
              x1={hoveredFcPt.x}
              y1={hoveredFcPt.yHigh}
              x2={hoveredFcPt.x}
              y2={hoveredFcPt.yLow}
              stroke="#c084fc"
              strokeWidth="2"
              strokeDasharray="3 2"
            />
            <circle
              cx={hoveredFcPt.x}
              cy={hoveredFcPt.yCenter}
              r={6.5}
              fill="rgba(192, 132, 252, 0.24)"
            />
          </g>
        )}

        {/* Right Callout for Selected Horizon Center Price (With Leader Line Offset if Close to Edge) */}
        {activeFocusPt && (() => {
          const rawY = activeFocusPt.yCenter;
          const clampedY = Math.min(H - padBottom - 6, Math.max(padTop + 8, rawY));
          return (
            <g>
              <polyline
                fill="none"
                stroke="rgba(167, 139, 250, 0.45)"
                strokeWidth="1"
                points={`${activeFocusPt.x + 6},${rawY} ${W - padRight + 2},${clampedY} ${W - padRight + 6},${clampedY}`}
              />
              <text
                x={W - padRight + 8}
                y={clampedY + 3.5}
                fill="#c4b5fd"
                fontSize="11"
                fontWeight="700"
                className="num-mono tabular-nums"
              >
                {formatPrice(activeFocusPt.center_price, 2)}
              </text>
            </g>
          );
        })()}
      </svg>
    </div>
  );
}
