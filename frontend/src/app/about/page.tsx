import type { Metadata } from "next";
import Link from "next/link";
import { BookOpen, Database, Lock, Scale, ShieldCheck } from "lucide-react";

export const metadata: Metadata = {
  title: "關於我們・資料來源與金融知識中心｜TW Market Intelligence",
  description:
    "認識 TW Market Intelligence 的可驗證量化研究架構、公開金融資料來源聲明、隱私政策與常見投資研究偏誤教學。",
};

export default function AboutAndKnowledgePage() {
  return (
    <div className="space-y-4">
      <section className="terminal-card p-5 space-y-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-300">
          <ShieldCheck className="w-4 h-4" />
          <span>TW Market Intelligence｜關於平台與研究準則</span>
        </div>
        <h1 className="text-xl font-extrabold text-white">
          專為台股散戶與 ETF 投資人打造的可驗證 AI 金融情報平台
        </h1>
        <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
          我們堅持不喊單、不隱藏失誤、不事後修圖。每一筆 AI 預測皆以 Append-Only 帳本鎖定基準價與發布時間，並於到期後自動對帳與公開展示失準案例（Miss Cases）。
        </p>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="terminal-card p-4 sm:p-5 space-y-2.5">
          <h2 className="text-sm font-extrabold text-white flex items-center gap-1.5">
            <Database className="w-4 h-4 text-teal-300" />
            <span>金融資料來源與延遲揭露</span>
          </h2>
          <ul className="space-y-1.5 text-xs text-[var(--text-secondary)] leading-relaxed list-disc pl-4">
            <li>台股即時／收盤報價與 ETF 淨值折溢價：TWSE MIS / OpenAPI（盤中受限公開輪詢間隔，所有卡片均標註資料時間）。</li>
            <li>歷史日K、企業分割與除權息事件：Yahoo Finance v8 與 TWSE 公告（建置 `raw / split_adj / tr_adj` 三軌價格）。</li>
            <li>籌碼與股權分散：TWSE 三大法人日明細與 TDCC 集保中心週次分級資料。</li>
            <li>財經情報與催化行事曆：公開 MOPS 重大訊息與主流財經 RSS 聚類去重，經防注入清洗後呈現。</li>
          </ul>
        </div>

        <div className="terminal-card p-4 sm:p-5 space-y-2.5">
          <h2 className="text-sm font-extrabold text-white flex items-center gap-1.5">
            <Lock className="w-4 h-4 text-teal-300" />
            <span>隱私保護與資安原則</span>
          </h2>
          <ul className="space-y-1.5 text-xs text-[var(--text-secondary)] leading-relaxed list-disc pl-4">
            <li>免註冊即可使用全站核心研究、預測、比較與時光機工具。</li>
            <li>個人持股與研究筆記預設僅儲存於您的瀏覽器本機；若主動啟用跨裝置同步，系統以 15 分鐘短效配對碼搭配 256-bit 裝置私密憑證與 PBKDF2-HMAC-SHA256 雜湊保護。</li>
            <li>全站不將您的實際持股金額傳送至任何第三方廣告或外部行為追蹤平台。</li>
          </ul>
        </div>
      </section>

      <section className="terminal-card p-4 sm:p-5 space-y-3">
        <h2 className="text-sm font-extrabold text-white flex items-center gap-1.5">
          <BookOpen className="w-4 h-4 text-teal-300" />
          <span>互動金融知識與研究偏誤百科</span>
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="terminal-subcard p-3.5 space-y-1">
            <div className="font-extrabold text-teal-300">1. 前視偏誤（Look-Ahead Bias）</div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              回測時若不小心用到當下尚未公布的財報或未來收盤價，會讓勝率虛高。本站嚴格採用 t − h 交易日隔離（Purged Walk-Forward）。
            </p>
          </div>
          <div className="terminal-subcard p-3.5 space-y-1">
            <div className="font-extrabold text-teal-300">2. 股票分割與含息還原價</div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              台灣 ETF 如 0050（1 拆 4）與 00631L（1 拆 22）若未經還原，技術指標與年化報酬將嚴重斷崖失真；本站全程分軌處理。
            </p>
          </div>
          <div className="terminal-subcard p-3.5 space-y-1">
            <div className="font-extrabold text-teal-300">3. 機率校準與不確定性</div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              高評分不等於 100% 上漲機率。本站以 Isotonic PAV 校準過往真實結果，並用 Split-Conformal P10–P90 呈現下檔風險區間。
            </p>
          </div>
        </div>
      </section>

      <section className="terminal-card p-4 sm:p-5 space-y-2 text-xs text-[var(--text-secondary)]">
        <h2 className="text-sm font-extrabold text-white flex items-center gap-1.5">
          <Scale className="w-4 h-4 text-amber-300" />
          <span>服務條款、研究免責聲明與合作聯絡</span>
        </h2>
        <p className="leading-relaxed">
          本網站所有數據、模型推論、技術指標與歷史回測結果僅供量化學術研究與個人資訊整理參考，不構成任何證券投資顧問、買賣建議或未來績效保證。投資人應自行審慎評估風險並自負盈虧。
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Link href="/methodology" className="text-teal-300 font-bold hover:underline">
            閱讀完整量化架構白皮書 →
          </Link>
          <Link href="/settings" className="text-teal-300 font-bold hover:underline">
            前往意見回饋與功能建議 →
          </Link>
        </div>
      </section>
    </div>
  );
}
