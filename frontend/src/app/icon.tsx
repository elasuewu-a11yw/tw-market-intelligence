import { ImageResponse } from "next/og";

export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(145deg, #070c17 0%, #131f36 100%)",
          borderRadius: 16,
          border: "3px solid #22d3ee",
          position: "relative",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            gap: 5,
          }}
        >
          <div
            style={{
              width: 8,
              height: 18,
              borderRadius: 3,
              background: "#38bdf8",
            }}
          />
          <div
            style={{
              width: 8,
              height: 28,
              borderRadius: 3,
              background: "#22d3ee",
            }}
          />
          <div
            style={{
              width: 10,
              height: 36,
              borderRadius: 3,
              background: "linear-gradient(180deg, #a855f7 0%, #22d3ee 100%)",
            }}
          />
        </div>
      </div>
    ),
    { ...size }
  );
}
