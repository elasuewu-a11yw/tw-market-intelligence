import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "TW Market Intelligence｜台股量化與公開對帳研究平台",
    short_name: "TWMI 台股量化",
    description:
      "結合國際情勢風險傳導、正交八因子、Split-Conformal 區間預測與不可竄改公開對帳帳本之台股／ETF 研究終端。",
    start_url: "/",
    display: "standalone",
    background_color: "#070c17",
    theme_color: "#22d3ee",
    orientation: "portrait-primary",
    icons: [
      {
        src: "/icon",
        sizes: "64x64",
        type: "image/png",
      },
    ],
  };
}
