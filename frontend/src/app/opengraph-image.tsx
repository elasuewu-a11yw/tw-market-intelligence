import { ImageResponse } from "next/og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "linear-gradient(135deg, #070c17 0%, #0d1526 60%, #171230 100%)",
          color: "#f1f5f9",
          padding: "56px 64px",
          fontFamily: "sans-serif",
          border: "4px solid rgba(34, 211, 238, 0.55)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                border: "2px solid #22d3ee",
                background: "rgba(34, 211, 238, 0.14)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#22d3ee",
                fontWeight: 900,
                fontSize: 20,
              }}
            >
              TW
            </div>
            <div style={{ fontSize: 28, fontWeight: 800, color: "#22d3ee" }}>
              TW Market Intelligence
            </div>
          </div>
          <div
            style={{
              fontSize: 20,
              padding: "8px 20px",
              borderRadius: 999,
              background: "rgba(34, 211, 238, 0.16)",
              color: "#22d3ee",
              fontWeight: 700,
            }}
          >
            可查證台股與 ETF 量化預測平台
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div style={{ fontSize: 60, fontWeight: 900, lineHeight: 1.15, letterSpacing: "-0.02em" }}>
            10 秒看懂台股最新行情、5 日預估區間與公開對帳帳本
          </div>
          <div style={{ fontSize: 28, color: "#cbd5e1", lineHeight: 1.45 }}>
            三軌含息分割還原 · 正交八大因子 · Split-Conformal P10–P90 實證區間 · 持股穿透 X 光
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderTop: "1px solid rgba(148, 163, 184, 0.24)",
            paddingTop: 24,
            fontSize: 22,
            color: "#94a3b8",
          }}
        >
          <span>0050 · 006208 · 2330 · 全台股上市櫃動態納管</span>
          <span style={{ color: "#c084fc", fontWeight: 700 }}>
            原始快照永久鎖定 · 到期自動真實行情對帳
          </span>
        </div>
      </div>
    ),
    { ...size }
  );
}
