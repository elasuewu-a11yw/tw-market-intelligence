"use client";

import React from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Hourglass,
  Loader2,
  Moon,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import type { UIStateCode } from "@/lib/api";

interface StateVisualConfig {
  label: string;
  styleVars: React.CSSProperties;
  icon: React.ComponentType<{ className?: string }>;
  defaultHint: string;
}

const OK_STYLE: React.CSSProperties = {
  color: "var(--state-ok-fg)",
  backgroundColor: "var(--state-ok-bg)",
  borderColor: "var(--border-strong)",
};
const WARN_STYLE: React.CSSProperties = {
  color: "var(--state-warn-fg)",
  backgroundColor: "var(--state-warn-bg)",
  borderColor: "rgba(245, 158, 11, 0.35)",
};
const ERR_STYLE: React.CSSProperties = {
  color: "var(--state-err-fg)",
  backgroundColor: "var(--state-err-bg)",
  borderColor: "rgba(239, 68, 68, 0.35)",
};
const NEUTRAL_STYLE: React.CSSProperties = {
  color: "var(--state-neutral-fg)",
  backgroundColor: "var(--state-neutral-bg)",
  borderColor: "var(--border-subtle)",
};
const INDIGO_STYLE: React.CSSProperties = {
  color: "var(--accent-indigo)",
  backgroundColor: "var(--accent-indigo-soft)",
  borderColor: "rgba(99, 102, 241, 0.35)",
};

export const STATE_VISUALS: Record<UIStateCode, StateVisualConfig> = {
  NORMAL: {
    label: "正常即時／準即時",
    styleVars: OK_STYLE,
    icon: CheckCircle2,
    defaultHint: "資料驗證通過、時間戳新鮮且模型已完成推論。",
  },
  LOADING: {
    label: "載入與同步中",
    styleVars: OK_STYLE,
    icon: Loader2,
    defaultHint: "正在同步最新結構化快照，請稍候。",
  },
  INSUFFICIENT_DATA: {
    label: "歷史樣本不足",
    styleVars: WARN_STYLE,
    icon: AlertTriangle,
    defaultHint: "歷史交易日未達指標或模型最低門檻，誠實標記無法計算而非補入虛假數值。",
  },
  NO_DATA: {
    label: "暫無可用資料",
    styleVars: NEUTRAL_STYLE,
    icon: Database,
    defaultHint: "目前尚無符合條件的資料紀錄，系統嚴守誠實揭露原則，絕不填入虛構或模擬數據。",
  },
  DELAYED: {
    label: "延遲報價標示",
    styleVars: WARN_STYLE,
    icon: Clock,
    defaultHint: "非即時串流資料源，已明確標示實際資料時間與延遲程度。",
  },
  STALE: {
    label: "資料過期警示",
    styleVars: WARN_STYLE,
    icon: Hourglass,
    defaultHint: "超過預期排程週期仍未取得更新，目前顯示最後有效基準紀錄。",
  },
  PARTIAL_SUCCESS: {
    label: "部分來源降級",
    styleVars: WARN_STYLE,
    icon: Activity,
    defaultHint: "主來源忙碌或逾時，已自動切換備援來源維持服務。",
  },
  UPDATE_FAILED: {
    label: "更新失敗（待重試）",
    styleVars: ERR_STYLE,
    icon: XCircle,
    defaultHint: "資料源連線異常，系統已排入退避重試並保留原紀錄。",
  },
  RATE_LIMITED: {
    label: "API 流量保護",
    styleVars: WARN_STYLE,
    icon: ShieldAlert,
    defaultHint: "觸發外部配額保護閾值，暫以本地快取提供查詢。",
  },
  MODEL_UNTRAINED: {
    label: "模型待累積樣本",
    styleVars: INDIGO_STYLE,
    icon: Cpu,
    defaultHint: "待累積滿最低歷史交易日與樣本外校準門檻後，系統將自動啟用正式區間預測。",
  },
  MARKET_CLOSED: {
    label: "市場休市狀態",
    styleVars: NEUTRAL_STYLE,
    icon: Moon,
    defaultHint: "非交易時段鎖定最後真實收盤價，絕不產生虛假盤中波動。",
  },
  PREDICTION_PENDING: {
    label: "預測待到期驗證",
    styleVars: OK_STYLE,
    icon: RefreshCw,
    defaultHint: "正式預測已鎖定於不可變帳本，等待目標交易日收盤後對帳。",
  },
};

export function StateBadge({
  code,
  customLabel,
}: {
  code: UIStateCode;
  customLabel?: string;
}) {
  const cfg = STATE_VISUALS[code] ?? STATE_VISUALS.NO_DATA;
  const Icon = cfg.icon;
  return (
    <span
      style={cfg.styleVars}
      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border"
    >
      <Icon className={`w-3.5 h-3.5 shrink-0 ${code === "LOADING" ? "animate-spin" : ""}`} />
      <span>{customLabel ?? cfg.label}</span>
    </span>
  );
}

export function HonestStatePanel({
  code,
  title,
  description,
  targetStage,
  onRetry,
}: {
  code: UIStateCode;
  title: string;
  description?: string;
  targetStage?: string;
  onRetry?: () => void;
}) {
  const cfg = STATE_VISUALS[code] ?? STATE_VISUALS.NO_DATA;
  const Icon = cfg.icon;

  return (
    <div className="terminal-subcard p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-start gap-3.5">
        <div style={cfg.styleVars} className="p-2.5 rounded-lg border shrink-0">
          <Icon className={`w-5 h-5 ${code === "LOADING" ? "animate-spin" : ""}`} />
        </div>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-sm font-semibold text-[var(--text-primary)]">{title}</h4>
            <StateBadge code={code} />
            {targetStage && !/^P\d+$/.test(targetStage) && (
              <span className="num-mono text-[11px] px-2 py-0.5 rounded bg-[var(--accent-indigo-soft)] text-[var(--accent-indigo)] font-medium">
                模組：{targetStage}
              </span>
            )}
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            {description ?? cfg.defaultHint}
          </p>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="self-start sm:self-center inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-primary)] bg-[var(--bg-surface-1)] cursor-pointer shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          重新檢查
        </button>
      )}
    </div>
  );
}
