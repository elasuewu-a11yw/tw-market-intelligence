"use client";

import React, { useEffect, useState } from "react";
import { ThumbsUp } from "lucide-react";

const VOTE_CANDIDATES = [
  { id: "line_bot", title: "LINE 官方帳號到期對帳推播", desc: "收盤與 5 日預測到期自動提醒" },
  { id: "margin_data", title: "融資融券與當沖比例變化", desc: "個股研究頁新增散戶槓桿情緒指標" },
  { id: "monthly_rev", title: "月營收趨勢圖（YoY / MoM）", desc: "直接看公司近 12 個月營收成長動能" },
  { id: "custom_domain", title: "獨立品牌網域與深層 SEO 優化", desc: "更短更好記的正式網址" },
];

const CHANGELOG_ITEMS = [
  { ver: "v4.0", date: "2026-12-21", note: "全站台股紅漲綠跌統一、白話機率對比條、圖表等距 X 軸、Edge 表現排行、功能投票與籌碼/國際 ML 特徵升級。" },
  { ver: "v3.6", date: "2026-12-21", note: "新增 /workspace 多面板研究工作區（含一鍵下載報告）與 /about 品牌合規與白話知識百科。" },
  { ver: "v3.5", date: "2026-12-21", note: "修復驗證中心 25 筆樣本門檻一致性、補上 Y 軸刻度與 0% 基準線、失準案例一鍵問 AI、/compare 比較頁。" },
  { ver: "v3.4", date: "2026-12-21", note: "解決個股研究單一標的限制（全市場快速切換）、新增統一市場時間軸、/etf 研究中心與投資組合 CSV 匯入匯出。" },
  { ver: "v3.3", date: "2026-12-21", note: "雙主題 WCAG 2.2 AA 高對比校準、全站隱私模式（隱藏金額）、專注研究模式與首頁區塊排序。" },
  { ver: "v3.2", date: "2026-12-21", note: "空白預設個人持股帳本、零假損益防呆、十態資料狀態統一與 256-bit 跨裝置同步安全強化。" },
];

export function FeatureVoteAndChangelog() {
  const [votedIds, setVotedIds] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("twmi_feature_votes_v1");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setVotedIds(parsed);
      }
    } catch {
      // Ignore
    }
  }, []);

  const toggleVote = (id: string) => {
    const next = votedIds.includes(id)
      ? votedIds.filter((x) => x !== id)
      : [...votedIds, id];
    setVotedIds(next);
    try {
      localStorage.setItem("twmi_feature_votes_v1", JSON.stringify(next));
    } catch {
      // Ignore
    }
  };

  return (
    <section className="terminal-card p-4 sm:p-5 space-y-4">
      <div className="space-y-2.5">
        <div>
          <h2 className="text-sm font-extrabold text-white">下一波功能需求投票（告訴我們您最需要什麼）</h2>
          <p className="text-xs text-[var(--text-muted)]">
            點選支持的功能會記錄在您的裝置上，協助排定未來優先開發順序。
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {VOTE_CANDIDATES.map((item) => {
            const active = votedIds.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => toggleVote(item.id)}
                className={`text-left terminal-subcard p-3 flex items-center justify-between gap-2 cursor-pointer transition border ${
                  active ? "border-teal-400/55 bg-teal-500/10" : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-white truncate">{item.title}</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{item.desc}</div>
                </div>
                <span
                  className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 ${
                    active ? "bg-teal-400 text-slate-950" : "bg-[var(--bg-surface-1)] text-[var(--text-secondary)]"
                  }`}
                >
                  <ThumbsUp className="w-3 h-3" />
                  {active ? "已支持" : "投票"}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
        <h3 className="text-xs font-extrabold text-white">公開更新紀錄（Changelog）</h3>
        <div className="space-y-1.5 text-xs">
          {CHANGELOG_ITEMS.map((c) => (
            <div key={c.ver} className="terminal-subcard px-3 py-2 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3">
              <span className="num-mono font-extrabold text-teal-300 shrink-0 w-12">{c.ver}</span>
              <span className="num-mono text-[11px] text-[var(--text-muted)] shrink-0">{c.date}</span>
              <span className="text-[var(--text-secondary)]">{c.note}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
