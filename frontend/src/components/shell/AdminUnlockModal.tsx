"use client";

import React, { useEffect, useState } from "react";
import { KeyRound, Lock, ShieldCheck, Unlock, X } from "lucide-react";
import { getStoredAdminToken, setStoredAdminToken } from "@/lib/api";

export function AdminUnlockModal() {
  const [open, setOpen] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [hasToken, setHasToken] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setHasToken(Boolean(getStoredAdminToken()));
    const onAuthReq = () => {
      setTokenInput(getStoredAdminToken());
      setFeedback("此操作受「公開展示唯讀鎖」保護，請輸入管理員金鑰解鎖後再執行。");
      setOpen(true);
    };
    const onOpenManual = () => {
      setTokenInput(getStoredAdminToken());
      setFeedback(null);
      setOpen(true);
    };
    window.addEventListener("twmi-admin-auth-required", onAuthReq);
    window.addEventListener("twmi-open-admin-modal", onOpenManual);
    return () => {
      window.removeEventListener("twmi-admin-auth-required", onAuthReq);
      window.removeEventListener("twmi-open-admin-modal", onOpenManual);
    };
  }, []);

  if (!open) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setStoredAdminToken(tokenInput);
    const active = Boolean(tokenInput.trim());
    setHasToken(active);
    window.dispatchEvent(new CustomEvent("twmi-admin-token-changed"));
    setOpen(false);
  };

  const handleClear = () => {
    setStoredAdminToken("");
    setTokenInput("");
    setHasToken(false);
    window.dispatchEvent(new CustomEvent("twmi-admin-token-changed"));
    setOpen(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="管理員寫入權限解鎖"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[var(--bg-surface-1)] border border-[var(--border-strong)] p-5 space-y-4 shadow-2xl text-[var(--text-primary)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-[var(--accent-cyan)]" />
            <h2 className="text-sm sm:text-base font-extrabold">
              公開展示唯讀保護 · 管理員金鑰
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="關閉視窗"
            className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-2)] text-[var(--text-secondary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {feedback && (
          <div className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs text-amber-200">
            {feedback}
          </div>
        )}

        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          為確保公開分享作品時，訪客不會誤觸「模型回退、手動重跑全站排程、刪除自訂標的」等後台寫入指令，若雲端已設定{" "}
          <code className="num-mono text-[var(--accent-cyan)]">TWMI_ADMIN_TOKEN</code>，僅輸入正確金鑰之瀏覽器分頁可執行管理操作（關閉瀏覽器後自動清除）。
        </p>

        <form onSubmit={handleSave} className="space-y-3">
          <input
            type="password"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="輸入您的 TWMI_ADMIN_TOKEN 管理金鑰…"
            className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none text-xs sm:text-sm num-mono"
          />

          <div className="flex items-center justify-between gap-2 pt-1 text-xs">
            {hasToken ? (
              <button
                type="button"
                onClick={handleClear}
                className="px-3 py-2 rounded-xl bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] text-[var(--text-secondary)] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" /> 恢復訪客唯讀鎖定
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> 僅存於當前分頁記憶體
              </span>
            )}

            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-[var(--accent-cyan)] text-slate-950 font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" /> 儲存並解鎖分頁
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
