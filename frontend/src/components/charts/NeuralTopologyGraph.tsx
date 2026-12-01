"use client";

import React, { useState } from "react";
import type { FactorItem, HorizonForecastItem } from "@/lib/api";

interface NodeSpec {
  id: string;
  label: string;
  metric: string;
  layer: number;
  x: number;
  y: number;
}

export function NeuralTopologyGraph({
  symbol,
  price,
  hv20,
  ma20,
  whalePct,
  etfPremPct,
  factors,
  forecasts,
}: {
  symbol: string;
  price?: number | null;
  hv20?: number | null;
  ma20?: number | null;
  whalePct?: number | null;
  etfPremPct?: number | null;
  factors?: FactorItem[];
  forecasts?: HorizonForecastItem[];
}) {
  const [activeNode, setActiveNode] = useState<NodeSpec | null>(null);

  const fMap = new Map((factors ?? []).map((f) => [f.factor_key, f]));
  const pMap = new Map((forecasts ?? []).map((p) => [p.horizon, p]));

  const fmtF = (key: string, fallback: string) => {
    const f = fMap.get(key);
    return f ? `${f.score > 0 ? "+" : ""}${f.score} (權重 ${f.weight_pct}%)` : fallback;
  };

  const fmtP = (h: string) => {
    const p = pMap.get(h);
    return p
      ? `${p.expected_return_pct > 0 ? "+" : ""}${p.expected_return_pct}% · 漲${p.prob_up_pct}%`
      : "--";
  };

  const layers: Array<Array<{ id: string; label: string; metric: string }>> = [
    [
      { id: "in1", label: "MIS 即時快照", metric: price ? `現價 ${price}` : "--" },
      { id: "in2", label: "三軌還原價", metric: "Raw / Split / TR" },
      { id: "in3", label: "ETF 折溢價", metric: etfPremPct != null ? `${etfPremPct}%` : "個股" },
      { id: "in4", label: "集保大戶籌碼", metric: whalePct != null ? `>400張 ${whalePct}%` : "已同步" },
    ],
    [
      { id: "f1", label: "MA 均線斜率", metric: ma20 != null ? `MA20 ${ma20}` : "--" },
      { id: "f2", label: "HV20 波動率", metric: hv20 != null ? `${hv20}%` : "--" },
      { id: "f3", label: "相對加權強弱", metric: `${symbol} vs ^TWII` },
      { id: "f4", label: "法人買賣動能", metric: "外資 / 投信 / 自營" },
      { id: "f5", label: "全球供應鏈", metric: "SOX / TSM ADR 在線" },
      { id: "f6", label: "事件預期差", metric: "MOPS / RSS 去重在線" },
    ],
    [
      { id: "m1", label: "全球市場因子", metric: fmtF("F1_GLOBAL_MARKET", "Live") },
      { id: "m2", label: "台股趨勢因子", metric: fmtF("F2_TW_MARKET", "Live") },
      { id: "m3", label: "技術結構因子", metric: fmtF("F3_TECHNICAL", "Live") },
      { id: "m4", label: "籌碼資金因子", metric: fmtF("F4_CHIP_FLOW", "Live") },
      { id: "m5", label: "產業基本因子", metric: fmtF("F5_FUNDAMENTAL_SECTOR", "Live") },
      { id: "m6", label: "總經與風險", metric: fmtF("F6_MACRO", "Live") },
    ],
    [
      { id: "out1", label: "1D 預測趨勢", metric: fmtP("1D") },
      { id: "out2", label: "3D 預測趨勢", metric: fmtP("3D") },
      { id: "out3", label: "5D 核心預測", metric: fmtP("5D") },
      { id: "out4", label: "20D 波段情境", metric: fmtP("20D") },
    ],
  ];

  const xPositions = [38, 118, 202, 282];
  const nodes: NodeSpec[] = [];
  const byLayer: NodeSpec[][] = [];

  layers.forEach((col, lIdx) => {
    const colNodes: NodeSpec[] = [];
    const span = 164;
    const topOffset = 24;
    col.forEach((item, rIdx) => {
      const y = col.length === 1 ? 106 : topOffset + (rIdx * span) / (col.length - 1);
      const n: NodeSpec = {
        ...item,
        layer: lIdx,
        x: xPositions[lIdx],
        y,
      };
      colNodes.push(n);
      nodes.push(n);
    });
    byLayer.push(colNodes);
  });

  const edges: Array<{ key: string; x1: number; y1: number; x2: number; y2: number }> = [];
  for (let l = 0; l < byLayer.length - 1; l++) {
    for (const src of byLayer[l]) {
      for (const dst of byLayer[l + 1]) {
        edges.push({
          key: `${src.id}-${dst.id}`,
          x1: src.x,
          y1: src.y,
          x2: dst.x,
          y2: dst.y,
        });
      }
    }
  }

  const p5 = pMap.get("5D");

  return (
    <div className="neon-gradient-card p-4 flex flex-col justify-between">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-xs font-semibold tracking-wide">
          AI Signal Topology · <span className="num-mono text-[var(--accent-cyan)]">{symbol}</span>
        </span>
        <span className="num-mono text-[10px] px-2 py-0.5 rounded-full bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]">
          L1–L4 Full Live
        </span>
      </div>

      <svg
        viewBox="0 0 320 212"
        className="w-full h-[196px] select-none"
        role="img"
        aria-label="多層次量化訊號拓撲圖"
      >
        <defs>
          <linearGradient id="edgeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.52" />
            <stop offset="55%" stopColor="#818cf8" stopOpacity="0.36" />
            <stop offset="100%" stopColor="#c084fc" stopOpacity="0.55" />
          </linearGradient>
          <radialGradient id="cyanGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#0891b2" stopOpacity="0.2" />
          </radialGradient>
          <radialGradient id="violetGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#e879f9" stopOpacity="0.95" />
            <stop offset="100%" stopColor="#7e22ce" stopOpacity="0.2" />
          </radialGradient>
        </defs>

        {edges.map((e, idx) => (
          <line
            key={e.key}
            x1={e.x1}
            y1={e.y1}
            x2={e.x2}
            y2={e.y2}
            stroke="url(#edgeGrad)"
            strokeWidth={0.9}
            className={idx % 3 === 0 ? "signal-flow-edge" : ""}
          />
        ))}

        {nodes.map((n) => {
          const isRight = n.layer >= 2;
          const isHovered = activeNode?.id === n.id;
          return (
            <g
              key={n.id}
              onMouseEnter={() => setActiveNode(n)}
              onClick={() => setActiveNode(n)}
              className="cursor-pointer"
            >
              <circle
                cx={n.x}
                cy={n.y}
                r={isHovered ? 10 : 7.5}
                fill={isRight ? "url(#violetGlow)" : "url(#cyanGlow)"}
                opacity={0.38}
              />
              <circle
                cx={n.x}
                cy={n.y}
                r={isHovered ? 5.5 : 4.5}
                fill="#070d1b"
                stroke={isRight ? "#d946ef" : "#22d3ee"}
                strokeWidth={2}
              />
            </g>
          );
        })}
      </svg>

      <div className="h-6 px-2.5 rounded-md bg-[var(--bg-surface-2)] flex items-center justify-between text-[11px]">
        <span className="text-[var(--text-secondary)] truncate">
          {activeNode ? activeNode.label : "5D 核心趨勢推論"}
        </span>
        <span className="num-mono font-semibold text-[var(--accent-cyan)] shrink-0 ml-2">
          {activeNode
            ? activeNode.metric
            : p5
              ? `${p5.center_price} (${p5.expected_return_pct > 0 ? "+" : ""}${p5.expected_return_pct}%)`
              : "--"}
        </span>
      </div>
    </div>
  );
}
