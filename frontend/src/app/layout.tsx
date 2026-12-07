import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { TerminalPreferencesProvider } from "@/context/TerminalPreferencesContext";
import { TerminalShell } from "@/components/shell/TerminalShell";
import { SITE_URL } from "@/lib/seoCatalog";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "TW Market Intelligence — AI 台股金融情報與可查證量化預測平台",
  description:
    "以台灣投資人核心 ETF 與權值股（0050、006208、2330 等）為基礎的全天候金融情報蒐集、正交化八因子分析、Split-Conformal 多期限區間預測與不可竄改對帳驗證研究平台。",
  keywords: [
    "台股量化分析",
    "0050",
    "006208",
    "2330 台積電",
    "台股ETF比較",
    "高股息ETF",
    "台股AI預測",
    "正交八因子",
    "三大法人籌碼",
    "TW Market Intelligence",
  ],
  alternates: {
    canonical: SITE_URL,
  },
  openGraph: {
    title: "TW Market Intelligence — AI 台股金融情報與可查證量化預測平台",
    description:
      "10 秒看懂台股最新行情、未來 5 個交易日 P10–P90 預估區間、正交八因子依據與公開不可竄改預測對帳帳本。",
    url: SITE_URL,
    siteName: "TW Market Intelligence",
    locale: "zh_TW",
    type: "website",
  },
  verification: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION
    ? { google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION }
    : undefined,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-Hant"
      data-theme="dark"
      data-market-color="tw"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "WebApplication",
              name: "TW Market Intelligence",
              url: SITE_URL,
              applicationCategory: "FinanceApplication",
              operatingSystem: "All",
              inLanguage: "zh-Hant",
              offers: { "@type": "Offer", price: "0", priceCurrency: "TWD" },
              description:
                "台股與 ETF 全天候量化情報、正交八因子分析、Split-Conformal 區間預測與不可變公開對帳研究平台。",
            }),
          }}
        />
        <TerminalPreferencesProvider>
          <TerminalShell>{children}</TerminalShell>
        </TerminalPreferencesProvider>
      </body>
    </html>
  );
}
