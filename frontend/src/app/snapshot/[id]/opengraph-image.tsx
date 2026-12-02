import { ImageResponse } from "next/og";

export const runtime = "edge";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const cleanId = decodeURIComponent(id || "replay-0050-5d-oos");
  const isMiss = cleanId.includes("miss");
  const isReconstructed = cleanId.startsWith("replay-");

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#070c17",
          color: "#f1f5f9",
          padding: "56px",
          fontFamily: "sans-serif",
          border: "4px solid #22d3ee",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 28, fontWeight: 800, color: "#22d3ee" }}>
            TW Market Intelligence · 公開預測帳本快照
          </div>
          <div
            style={{
              fontSize: 20,
              padding: "8px 18px",
              borderRadius: 999,
              background: isReconstructed ? "rgba(251,191,36,0.18)" : "rgba(34,211,238,0.18)",
              color: isReconstructed ? "#fbbf24" : "#22d3ee",
              fontWeight: 700,
            }}
          >
            {isMiss
              ? "歷史失準案例回放"
              : isReconstructed
                ? "歷史樣本外重建回放"
                : "正式不可變快照"}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div style={{ fontSize: 56, fontWeight: 900, letterSpacing: "-0.02em" }}>
            {cleanId.slice(0, 36)}
          </div>
          <div style={{ fontSize: 28, color: "#cbd5e1" }}>
            點開此固定網址即可核對原始基準價、P10–P90 估計區間、觀點修訂與到期實際結果
          </div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontSize: 22,
            color: "#94a3b8",
            borderTop: "1px solid rgba(148,163,184,0.25)",
            paddingTop: 22,
          }}
        >
          <span>Asia/Taipei · 原始快照永久留存不覆寫</span>
          <span style={{ color: "#a855f7", fontWeight: 700 }}>
            0050 / 006208 / 2330 可查證台股研究平台
          </span>
        </div>
      </div>
    ),
    { ...size }
  );
}
