import type { Metadata } from "next";
import { SITE_URL } from "@/lib/seoCatalog";
import { CompareWorkbench } from "@/components/compare/CompareWorkbench";

interface PageProps {
  searchParams: Promise<{ a?: string; b?: string }>;
}

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const sp = await searchParams;
  const a = (sp.a ?? "0050").trim().toUpperCase();
  const b = (sp.b ?? "006208").trim().toUpperCase();
  const title = `${a} vs ${b} 比較｜含息報酬・最大回撤與費用差異｜TW Market Intelligence`;
  const description = `比較 ${a} 與 ${b} 同期間含息總報酬率、歷史最大回撤 (MDD)、年化波動率與單筆投入資產變化，免費免註冊台股量化比較工具。`;
  const canonical = `${SITE_URL}/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`;

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      url: canonical,
      type: "website",
    },
  };
}

export default async function CompareSeoPage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const a = (sp.a ?? "0050").trim().toUpperCase();
  const b = (sp.b ?? "006208").trim().toUpperCase();

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: `${a} vs ${b} 台股 ETF 與個股比較`,
    description: `${a} 與 ${b} 同區間含息總報酬、最大回撤與波動率量化比較`,
    url: `${SITE_URL}/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`,
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <CompareWorkbench initialA={a} initialB={b} />
    </>
  );
}
