export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || "https://tw-market-intelligence.vercel.app"
).replace(/\/+$/, "");

export interface CoreSeoTicker {
  symbol: string;
  nameZh: string;
  sectorZh: string;
  modelDescZh: string;
}

export const CORE_TW_SEO_TICKERS: CoreSeoTicker[] = [
  { symbol: "0050", nameZh: "元大台灣50", sectorZh: "市值型ETF", modelDescZh: "含息三軌還原、Split-Conformal 5日區間與內扣費率穿透分析" },
  { symbol: "006208", nameZh: "富邦台50", sectorZh: "市值型ETF", modelDescZh: "低內扣費率市值型 ETF 同口徑報酬與八因子追蹤" },
  { symbol: "0056", nameZh: "元大高股息", sectorZh: "高股息ETF", modelDescZh: "季配息填息動能、殖利率與法人籌碼八因子分析" },
  { symbol: "00878", nameZh: "國泰永續高股息", sectorZh: "高股息ETF", modelDescZh: "ESG 高股息防禦波動、外資投信籌碼與多期限區間預估" },
  { symbol: "00919", nameZh: "群益台灣精選高息", sectorZh: "高股息ETF", modelDescZh: "換股成分調整動能、高息填息與 P10–P90 風險區間" },
  { symbol: "00981A", nameZh: "主動統一台股增長", sectorZh: "主動式ETF", modelDescZh: "主動式 ETF 每日持股穿透權重與短期動能預估" },
  { symbol: "009816", nameZh: "凱基台灣TOP50", sectorZh: "市值型ETF", modelDescZh: "不配息累積型 ETF 冷啟動收縮模型與成分股穿透分析" },
  { symbol: "00631L", nameZh: "元大台灣50正2", sectorZh: "槓桿型ETF", modelDescZh: "每日 2 倍槓桿重置、波動耗損校準與 5 日風險區間" },
  { symbol: "2330", nameZh: "台積電", sectorZh: "半導體", modelDescZh: "TSM ADR 即時溢價連動、費半正交殘差、月營收與法人籌碼模型" },
  { symbol: "2317", nameZh: "鴻海", sectorZh: "AI伺服器與電子製造", modelDescZh: "AI 伺服器出貨營收動能、三大法人籌碼與 5 日預估區間" },
  { symbol: "2454", nameZh: "聯發科", sectorZh: "半導體", modelDescZh: "IC 設計與邊緣 AI 動能、月營收 YoY 與正交八因子評估" },
  { symbol: "2303", nameZh: "聯電", sectorZh: "半導體", modelDescZh: "成熟製程晶圓代工估值、殖利率與外資融資籌碼分析" },
  { symbol: "2308", nameZh: "台達電", sectorZh: "電源及散熱", modelDescZh: "AI 資料中心電源散熱趨勢、營收成長與八因子風險區間" },
  { symbol: "2382", nameZh: "廣達", sectorZh: "AI伺服器與電子製造", modelDescZh: "雲端 AI 伺服器動能、法人買賣超與 1D/5D/20D 趨勢預估" },
  { symbol: "3231", nameZh: "緯創", sectorZh: "AI伺服器與電子製造", modelDescZh: "AI 伺服器供應鏈籌碼、融資券比與 Split-Conformal 波動區間" },
  { symbol: "2344", nameZh: "華邦電", sectorZh: "記憶體", modelDescZh: "記憶體景氣循環、融資融券籌碼與短中線區間校準" },
  { symbol: "2002", nameZh: "中鋼", sectorZh: "鋼鐵及原物料", modelDescZh: "原物料景氣循環、PB 淨值比估值與法人防禦支撐分析" },
  { symbol: "2603", nameZh: "長榮", sectorZh: "航運", modelDescZh: "貨櫃航運運價循環、高殖利率含息還原與波動區間預估" },
  { symbol: "2881", nameZh: "富邦金", sectorZh: "金融", modelDescZh: "金控雙引擎利率匯率連動、外資籌碼與八因子穩健度" },
  { symbol: "2891", nameZh: "中信金", sectorZh: "金融", modelDescZh: "銀行淨利差與穩定配息模型、法人買賣超與 5 日目標區間" },
];

export const CORE_TW_SEO_MAP = new Map<string, CoreSeoTicker>(
  CORE_TW_SEO_TICKERS.map((t) => [t.symbol.toUpperCase(), t])
);
