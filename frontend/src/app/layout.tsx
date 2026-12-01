import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { TerminalPreferencesProvider } from "@/context/TerminalPreferencesContext";
import { TerminalShell } from "@/components/shell/TerminalShell";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TW Market Intelligence — AI 台股金融情報與智慧趨勢預測平台",
  description:
    "以台灣投資人核心標的為基礎的全天候金融情報蒐集、正交化八因子分析、多期限價格趨勢預測與不可變歷史驗證研究終端。",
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
        <TerminalPreferencesProvider>
          <TerminalShell>{children}</TerminalShell>
        </TerminalPreferencesProvider>
      </body>
    </html>
  );
}
