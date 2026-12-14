export type LocaleMode = "zh" | "en";
export type ViewExperienceMode = "pro" | "beginner";

export const UI_STRINGS = {
  zh: {
    searchPlaceholder: "搜尋代號 0050...",
    aiAssistant: "AI 助理",
    moreMenu: "更多",
    beginnerMode: "新手白話",
    proMode: "專業量化",
    shareForecast: "分享預測",
    copiedShare: "已複製分享連結",
    dailyFocusTitle: "今日 3 大觀察重點",
    globalRiskBadge: "國際情勢風險",
    beginnerCalcTitle: "投入 10 萬元・5 日常態預估試算",
    riskThermometer: "波動風險溫度計",
    riskLow: "低波動穩定",
    riskMid: "常態波動",
    riskHigh: "高波動警戒",
    auditDisclaimer:
      "研究與風險邊界聲明：本站全數預測與評分僅供量化學術與公開對帳研究，不構成任何證券買賣邀約或投資建議；新上市未滿 30 交易日標的不輸出預測；報價依來源含即時或延遲標記。",
  },
  en: {
    searchPlaceholder: "Search ticker 0050...",
    aiAssistant: "AI Copilot",
    moreMenu: "More",
    beginnerMode: "Simple",
    proMode: "Pro Quant",
    shareForecast: "Share",
    copiedShare: "Link Copied",
    dailyFocusTitle: "Top 3 Market Takeaways Today",
    globalRiskBadge: "Global Macro Risk",
    beginnerCalcTitle: "NT$100k 5D Normal Scenario Simulator",
    riskThermometer: "Volatility Thermometer",
    riskLow: "Low Vol",
    riskMid: "Normal Vol",
    riskHigh: "High Vol Alert",
    auditDisclaimer:
      "Research & Risk Boundary Disclosure: All forecasts and factor scores are strictly for verifiable quantitative research and do not constitute investment advice. Newly listed securities (<30 bars) are excluded from forecasting.",
  },
} as const;

export function tUi(locale: LocaleMode, key: keyof (typeof UI_STRINGS)["zh"]): string {
  return UI_STRINGS[locale][key] ?? UI_STRINGS.zh[key];
}
