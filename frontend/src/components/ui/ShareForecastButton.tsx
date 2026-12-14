"use client";

import React, { useState } from "react";
import { Check, Download, Share2, ShieldCheck } from "lucide-react";
import { useTerminalPreferences } from "@/context/TerminalPreferencesContext";
import { tUi } from "@/lib/i18n";

export function ShareForecastButton({
  symbol,
  horizon,
  publicId,
  summaryText,
}: {
  symbol: string;
  horizon: string;
  publicId?: string | null;
  summaryText?: string;
}) {
  const { locale } = useTerminalPreferences();
  const [copied, setCopied] = useState(false);

  const snapId = publicId || "replay-0050-5d-oos";
  const relPath = `/snapshot/${encodeURIComponent(snapId)}`;
  const pngPath = `/snapshot/${encodeURIComponent(snapId)}/opengraph-image`;

  const handleShare = async () => {
    const fullUrl =
      typeof window !== "undefined" ? `${window.location.origin}${relPath}` : relPath;
    const title = `TW Market Intelligence｜${symbol} ${horizon} 公開對帳預測快照`;
    const text =
      summaryText || `${symbol} ${horizon} 鎖定基準價與 P10–P90 預估區間快照（可公開回溯查證）`;

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title, text, url: fullUrl });
        return;
      } catch {
        // User cancelled or share unsupported on desktop -> fallback to clipboard
      }
    }

    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // Ignore clipboard permission restrictions
    }
  };

  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={handleShare}
        className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-semibold text-[var(--text-primary)] hover:text-[var(--accent-cyan)] inline-flex items-center gap-1 cursor-pointer transition"
      >
        {copied ? (
          <>
            <Check className="w-3.5 h-3.5 text-emerald-400" />
            <span className="text-emerald-300">{tUi(locale, "copiedShare")}</span>
          </>
        ) : (
          <>
            <Share2 className="w-3.5 h-3.5 text-[var(--accent-cyan)]" />
            <span>{tUi(locale, "shareForecast")}</span>
          </>
        )}
      </button>

      <a
        href={pngPath}
        download={`twmi-${symbol}-${horizon}-card.png`}
        target="_blank"
        rel="noopener noreferrer"
        title="下載 1200×630 PNG 預測摘要圖卡"
        aria-label="下載 PNG 預測摘要圖卡"
        className="px-2 py-1 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--accent-cyan)] inline-flex items-center gap-1 transition"
      >
        <Download className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">PNG圖卡</span>
      </a>
    </span>
  );
}

export function ResearchBoundarySeal() {
  const { locale } = useTerminalPreferences();
  return (
    <div className="rounded-xl bg-[var(--bg-surface-2)]/85 border border-[var(--border-subtle)] px-3.5 py-2.5 flex items-start gap-2.5 text-[11px] text-[var(--text-muted)]">
      <ShieldCheck className="w-4 h-4 text-[var(--accent-cyan)] shrink-0 mt-0.5" />
      <p className="leading-relaxed">{tUi(locale, "auditDisclaimer")}</p>
    </div>
  );
}
