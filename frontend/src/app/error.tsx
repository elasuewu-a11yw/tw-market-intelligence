"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw } from "lucide-react";

export default function AppErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="terminal-card p-6 max-w-xl mx-auto my-8 space-y-4 text-xs sm:text-sm">
      <div className="flex items-center gap-2.5 text-amber-300 font-extrabold text-base">
        <AlertTriangle className="w-5 h-5 shrink-0" />
        <span>此畫面載入時發生暫時性例外</span>
      </div>
      <p className="text-[var(--text-secondary)] leading-relaxed">
        系統已自動攔截單一元件異常以保護您的瀏覽狀態。您可以點擊重新嘗試渲染，或返回市場總覽首頁。
      </p>
      {error?.message && (
        <div className="terminal-subcard px-3 py-2 num-mono text-[11px] text-[var(--text-muted)] truncate">
          診斷摘要：{error.message}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2.5 pt-1">
        <button
          type="button"
          onClick={() => reset()}
          className="touch-target px-4 py-2 rounded-xl bg-[var(--accent-cyan)] text-slate-950 font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" /> 重新載入此區塊
        </button>
        <Link
          href="/"
          className="touch-target px-4 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] font-bold text-[var(--text-primary)]"
        >
          返回總覽首頁
        </Link>
      </div>
    </div>
  );
}
