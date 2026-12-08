import type { Metadata } from "next";
import Link from "next/link";
import React from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  Database,
  GitBranch,
  Layers,
  Lock,
  PieChart,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { SITE_URL } from "@/lib/seoCatalog";

export const metadata: Metadata = {
  title: "量化架構與誠實對帳白皮書 | TW Market Intelligence",
  description:
    "完整揭露 TW Market Intelligence 的三軌除權息分割還原、60D 滾動正交八大因子、Split-Conformal 非對稱實證區間、Isotonic PAV 機率校準與不可竄改預測對帳帳本架構。",
  alternates: { canonical: `${SITE_URL}/methodology` },
};

const PIPELINE_STEPS = [
  {
    step: "01",
    title: "三層不斷線行情與財報籌碼匯流",
    desc: "整合證交所 TWSE MIS、Yahoo 盤中 5 分鐘串流、MOPS 重大訊息、月營收（YoY/MoM）、三大法人與融資融券餘額，具備時間戳單調不倒退保護。",
  },
  {
    step: "02",
    title: "三軌價格還原（拆股／含息總報酬／原始價）",
    desc: "針對 0050（1拆4）、00631L（1拆22）與高股息除息缺口同步維護三條獨立價格軌，徹底消除除權息假性暴跌對技術指標與回測報酬的污染。",
  },
  {
    step: "03",
    title: "60 日滾動 OLS 正交化八大因子",
    desc: "以 60D 滾動迴歸剝離費半 (^SOX) 與大盤 (^TWII) 共線性殘差，確保跨市場連動、動能、估值、月營收成長與法人融資籌碼不重複計分（權重總和嚴格 100%）。",
  },
  {
    step: "04",
    title: "Split-Conformal 非對稱區間 ＆ PAV 機率校準",
    desc: "捨棄傳統常態分佈對稱假設，改採無母數波動標準化歷史殘差分位數推算肥尾 P10–P90 區間，並經 Isotonic PAV 保序迴歸校準上漲／盤整／下跌三態機率。",
  },
  {
    step: "05",
    title: "Neon PostgreSQL 不可竄改快照帳本",
    desc: "每一筆正式預測發布即鎖定唯一 public_id、資料截止時間與基準價（Append-Only 絕不事後覆寫），後續盤勢更新皆以版本鏈（Version Chain）留存差異。",
  },
  {
    step: "06",
    title: "到期自動真實行情對帳 ＆ 台股交易摩擦稽核",
    desc: "目標日收盤後自動以含息等價報酬核對命中率與 Brier 校準誤差，並扣除台股券商手續費＋證交稅（ETF 0.1%／個股 0.3%）檢驗真實淨邊際價值。",
  },
];

export default function MethodologyShowcasePage() {
  return (
    <div className="space-y-5">
      {/* Hero Banner */}
      <section className="neon-gradient-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[var(--accent-cyan-soft)] border border-[var(--border-strong)] text-xs font-bold text-[var(--accent-cyan)]">
            <BookOpen className="w-3.5 h-3.5" />
            <span>System Architecture & Quantitative Methodology</span>
          </div>
          <span className="num-mono text-xs text-[var(--text-muted)]">
            Model: conformal-pav-orth-v2.0 · Zero-Fabrication Charter
          </span>
        </div>

        <div className="space-y-2 max-w-4xl">
          <h1 className="text-xl sm:text-2xl font-black tracking-tight">
            為什麼我們不做「喊單黑箱」，而做「可事後查證的台股量化研究終端」？
          </h1>
          <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
            坊間多數股市 AI 工具只給一個沒有時間戳、事後隨時會變動的「目標價」，也從不公開失準紀錄。
            TW Market Intelligence 從底層資料工程開始，把<strong>「除權息還原一致性、無未來資料洩漏、非對稱風險區間、永久鎖定對帳帳本」</strong>四項機構級標準做成任何人都能在 10 秒內讀懂並親自查驗的公開系統。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1 text-xs font-bold">
          <Link
            href="/verification"
            className="touch-target px-4 py-2 rounded-xl bg-[var(--accent-cyan)] text-slate-950 inline-flex items-center gap-1.5"
          >
            <span>查閱公開預測對帳帳本</span>
            <ArrowUpRight className="w-4 h-4" />
          </Link>
          <Link
            href="/radar?tab=xray"
            className="touch-target px-4 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-strong)] text-[var(--accent-cyan)] inline-flex items-center gap-1.5"
          >
            <PieChart className="w-4 h-4" />
            <span>體驗持股穿透 X 光</span>
          </Link>
          <Link
            href="/snapshot/replay-0050-5d-oos"
            className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-primary)] inline-flex items-center gap-1.5"
          >
            <span>檢視命中回放案例</span>
          </Link>
          <Link
            href="/snapshot/replay-0050-5d-miss"
            className="touch-target px-3.5 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-amber-300 inline-flex items-center gap-1.5"
          >
            <span>檢視失準檢討案例</span>
          </Link>
        </div>
      </section>

      {/* End-to-End 6-Stage Architecture Flow */}
      <section className="terminal-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm sm:text-base font-extrabold flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-[var(--accent-cyan)]" />
            端到端六階量化與不可竄改對帳架構
          </h2>
          <span className="text-xs text-[var(--text-muted)]">
            每小時整點自動執行 14 步分析管線 · 盤中每 3 分鐘雙源跟盤
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {PIPELINE_STEPS.map((s, idx) => (
            <div
              key={s.step}
              className="terminal-subcard p-4 space-y-2 border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition relative"
            >
              <div className="flex items-center justify-between">
                <span className="num-mono text-xs font-black px-2 py-0.5 rounded bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]">
                  STAGE {s.step}
                </span>
                {idx < PIPELINE_STEPS.length - 1 && (
                  <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] hidden xl:block" />
                )}
              </div>
              <h3 className="text-sm font-extrabold text-[var(--text-primary)]">{s.title}</h3>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{s.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 4 Deep Technical Pillars */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="terminal-card p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-extrabold text-[var(--accent-cyan)]">
            <Scale className="w-4 h-4" />
            1. Split-Conformal 實證風險區間 vs 傳統常態分佈
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            台股與半導體權值股具顯著「跳空肥尾與左偏風險（Fat Tails & Skewness）」，傳統以常態分佈{" "}
            <code className="num-mono">±1.28σ</code> 畫出的對稱區間在急跌時會嚴重低估下檔風險。本系統收集滾動樣本外波動標準化殘差{" "}
            <code className="num-mono">e_t / σ_t</code>，直接取實證第 10 與第 90 分位數建構非對稱區間，並針對槓桿型 ETF（如 00631L）精確扣除波動耗損（Variance Drag）。
          </p>
        </section>

        <section className="terminal-card p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-extrabold text-purple-300">
            <Layers className="w-4 h-4" />
            2. 嚴格無洩漏 Purged Walk-Forward 與 7 道模型晉升閘門
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            所有歷史回測與挑戰者模型競賽（Ridge / GBM / 狀態切換）皆嚴格遵守{" "}
            <code className="num-mono">s + h ≤ t</code> 時間隔離（徹底清除跨期重疊標籤洩漏，並通過未來暴跌 -85% 零洩漏單元測試驗證）。新挑戰者模型必須同時通過 Diebold-Mariano 顯著性檢定、Brier 機率校準與全市場狀態穩健度等 7 道統計閘門，才准許晉升主力模型。
          </p>
        </section>

        <section className="terminal-card p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-extrabold text-emerald-400">
            <Database className="w-4 h-4" />
            3. 誠實資料充足度閘門與零幻覺 AI 溯源
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            新上市未滿 30 個交易日之標的依法強制鎖定為「僅追蹤報價、拒絕生成無根據預測」；上市滿 30 日未滿 240 日（如新掛牌 ETF 009816）自動標記年線不足並啟用向 0050 基準收縮之冷啟動波動率。站內 AI 助理 100% 綁定資料庫真實快照並附上可點擊憑證編號 <code className="num-mono">[1] [2]</code>，絕不編造任何股價。
          </p>
        </section>

        <section className="terminal-card p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-extrabold text-amber-300">
            <Lock className="w-4 h-4" />
            4. 上線後正式帳本 vs 歷史重建回放嚴格分流
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            為杜絕「把回測績效包裝成實盤戰績」的常見誤導，本平台將<strong>「系統上線後真實鎖定的預測快照帳本」</strong>與<strong>「依歷史樣本外行情重建的教學回放案例（含命中與失準案例）」</strong>完全隔離統計，並在每一張卡片清楚標示來源屬性與四種台灣時間錨點（行情截至、資料截止、預測發布、目標到期）。
          </p>
        </section>
      </div>

      {/* Verification Checklist Footer */}
      <section className="terminal-card p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-4 text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400">
            <CheckCircle2 className="w-4 h-4" /> 50+ 自動化量化與零洩漏測試通過
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-[var(--accent-cyan)]" /> 雲端 Neon PostgreSQL 永久保存
          </span>
        </div>
        <Link
          href="/models"
          className="font-bold text-[var(--accent-cyan)] hover:underline inline-flex items-center gap-1"
        >
          前往模型把關競技場檢視實測數據 <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
      </section>
    </div>
  );
}
