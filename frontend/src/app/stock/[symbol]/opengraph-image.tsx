import { ImageResponse } from "next/og";
import { CORE_TW_SEO_MAP } from "@/lib/seoCatalog";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BACKEND_ORIGIN = (
  process.env.BACKEND_API_ORIGIN || "https://tw-market-intelligence-api.onrender.com"
).replace(/\/+$/, "");

export default async function StockOpenGraphImage({
  params,
}: {
  params: Promise<{ symbol: string }>;
}) {
  const { symbol } = await params;
  const clean = decodeURIComponent(symbol || "0050").trim().toUpperCase();
  const known = CORE_TW_SEO_MAP.get(clean);

  let priceText = "即時／收盤行情";
  let rangeText = "Split-Conformal P10–P90 5日區間";
  let stanceText = known?.sectorZh ?? "台股量化研究";
  let nameZh = known?.nameZh ?? "台股量化診斷";

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2400);
    const res = await fetch(
      `${BACKEND_ORIGIN}/api/v1/market/chart/${encodeURIComponent(clean)}?timeframe=3M&lite=1`,
      { signal: controller.signal, next: { revalidate: 180 } }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (data?.instrument?.name_zh) nameZh = String(data.instrument.name_zh);
      if (data?.quote?.price != null) {
        const chg = data.quote.change_pct;
        priceText = `${Number(data.quote.price).toFixed(2)}${
          chg != null ? ` (${chg > 0 ? "+" : ""}${Number(chg).toFixed(2)}%)` : ""
        }`;
      }
      const fc5 = Array.isArray(data?.forecasts)
        ? data.forecasts.find((f: { horizon?: string }) => f.horizon === "5D")
        : null;
      if (fc5) {
        rangeText = `5D 區間 ${Number(fc5.interval_low).toFixed(2)} ~ ${Number(
          fc5.interval_high
        ).toFixed(2)} (中心 ${Number(fc5.center_price).toFixed(2)})`;
      }
      if (data?.action_signal?.label_zh) {
        stanceText = `AI 評級：${data.action_signal.label_zh}`;
      }
    }
  } catch {
    // Graceful static fallback when backend is waking
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "linear-gradient(135deg, #070c17 0%, #0d1526 65%, #161834 100%)",
          color: "#f1f5f9",
          padding: "56px 64px",
          fontFamily: "sans-serif",
          border: "4px solid #22d3ee",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 26, fontWeight: 800, color: "#22d3ee" }}>
            TW Market Intelligence · 個股與 ETF 量化診斷
          </div>
          <div
            style={{
              fontSize: 22,
              padding: "8px 20px",
              borderRadius: 999,
              background: "rgba(34, 211, 238, 0.16)",
              color: "#22d3ee",
              fontWeight: 800,
            }}
          >
            {stanceText}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 22 }}>
            <span style={{ fontSize: 68, fontWeight: 900, color: "#22d3ee" }}>{clean}</span>
            <span style={{ fontSize: 56, fontWeight: 800 }}>{nameZh}</span>
          </div>
          <div style={{ fontSize: 44, fontWeight: 800, color: "#f8fafc" }}>{priceText}</div>
          <div style={{ fontSize: 30, color: "#c084fc", fontWeight: 700 }}>{rangeText}</div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontSize: 22,
            color: "#94a3b8",
            borderTop: "1px solid rgba(148, 163, 184, 0.24)",
            paddingTop: 22,
          }}
        >
          <span>正交八因子 · 三大法人籌碼 · 三軌除權息還原</span>
          <span style={{ color: "#22d3ee", fontWeight: 700 }}>公開對帳帳本可回溯查證</span>
        </div>
      </div>
    ),
    { ...size }
  );
}
