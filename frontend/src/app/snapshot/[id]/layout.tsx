import type { Metadata } from "next";
import React from "react";
import { SITE_URL } from "@/lib/seoCatalog";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const cleanId = decodeURIComponent(id || "").trim();
  const isReplay = cleanId.startsWith("replay-");

  const title = isReplay
    ? `歷史樣本外預測對帳回放 (${cleanId}) | TW Market Intelligence`
    : `不可變預測快照公開查證憑證 (${cleanId.slice(0, 18)}) | TW Market Intelligence`;

  const description = isReplay
    ? "依歷史真實行情嚴格無洩漏重建之 5 個交易日預測發布、修訂與到期對帳完整時間軸（獨立於上線後正式帳本統計）。"
    : "鎖定發布時間、資料截止點、Split-Conformal P10–P90 預估區間與八因子依據之不可竄改預測快照公開查證頁面。";

  const canonicalUrl = `${SITE_URL}/snapshot/${encodeURIComponent(cleanId)}`;

  return {
    title,
    description,
    alternates: { canonical: canonicalUrl },
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: "TW Market Intelligence",
      locale: "zh_TW",
      type: "article",
    },
  };
}

export default function SnapshotDetailLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
