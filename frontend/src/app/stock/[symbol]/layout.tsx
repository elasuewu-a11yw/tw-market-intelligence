import type { Metadata } from "next";
import React from "react";
import { CORE_TW_SEO_MAP, SITE_URL } from "@/lib/seoCatalog";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ symbol: string }>;
}): Promise<Metadata> {
  const { symbol } = await params;
  const clean = decodeURIComponent(symbol || "0050").trim().toUpperCase();
  const known = CORE_TW_SEO_MAP.get(clean);

  const displayTitle = known
    ? `${known.symbol} ${known.nameZh} — 最新行情、5日預估區間與正交八因子分析`
    : `${clean} 台股量化診斷 — 最新行情、5日預估區間與八因子分析`;

  const description = known
    ? `${known.symbol} ${known.nameZh}（${known.sectorZh}）即時／延遲誠實報價、${known.modelDescZh}、支撐壓力價位與不可竄改預測對帳紀錄。`
    : `查詢台股 ${clean} 的三軌還原 K 線、Split-Conformal P10–P90 未來 5 個交易日預估區間、正交八因子評分、三大法人籌碼與歷史預測準確率。`;

  const canonicalUrl = `${SITE_URL}/stock/${encodeURIComponent(clean)}`;

  return {
    title: `${displayTitle} | TW Market Intelligence`,
    description,
    keywords: [
      clean,
      known?.nameZh ?? "台股量化",
      `${clean} 目標價`,
      `${clean} 支撐壓力`,
      `${clean} 法人籌碼`,
      known?.sectorZh ?? "台股ETF",
      "台股AI預測",
      "正交八因子",
    ],
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: `${displayTitle} | TW Market Intelligence`,
      description,
      url: canonicalUrl,
      siteName: "TW Market Intelligence",
      locale: "zh_TW",
      type: "website",
    },
  };
}

export default async function StockSymbolLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ symbol: string }>;
}) {
  const { symbol } = await params;
  const clean = decodeURIComponent(symbol || "0050").trim().toUpperCase();
  const known = CORE_TW_SEO_MAP.get(clean);

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: known
      ? `${known.symbol} ${known.nameZh} 台股量化行情與多期限預測資料集`
      : `${clean} 台股量化行情與多期限預測資料集`,
    description: known
      ? `${known.symbol} ${known.nameZh}（${known.sectorZh}）：${known.modelDescZh}`
      : `${clean} 台股三軌還原行情、正交八因子與不可變預測帳本`,
    url: `${SITE_URL}/stock/${encodeURIComponent(clean)}`,
    inLanguage: "zh-Hant",
    isAccessibleForFree: true,
    creator: {
      "@type": "Organization",
      name: "TW Market Intelligence",
      url: SITE_URL,
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      {children}
    </>
  );
}
