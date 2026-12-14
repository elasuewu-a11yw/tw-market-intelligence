"use client";

import React from "react";

export default function GlobalErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="zh-Hant">
      <body className="bg-[#070c17] text-slate-100 min-h-screen flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl bg-[#0d1526] border border-cyan-500/40 p-6 space-y-4 text-sm">
          <h1 className="text-base font-extrabold text-amber-300">
            TW Market Intelligence 畫面保護重啟
          </h1>
          <p className="text-xs text-slate-300 leading-relaxed">
            偵測到全域渲染異常（{error?.message || "未知錯誤"}），請點擊下方按鈕重新載入應用程式。
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="px-4 py-2 rounded-xl bg-cyan-400 text-slate-950 text-xs font-extrabold cursor-pointer"
          >
            立即重新載入
          </button>
        </div>
      </body>
    </html>
  );
}
