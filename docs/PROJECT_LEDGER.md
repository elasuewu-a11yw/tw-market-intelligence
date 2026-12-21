# TW Market Intelligence — 專案開發與驗收持續紀錄帳本 (Project Ledger)

> **維護規範（依據第 23 節）**：每次開發更新前必須先閱讀本帳本、`REQUIREMENTS_MATRIX.md` 與 `ARCHITECTURE_BLUEPRINT.md`；每次完成階段後必須如實更新完成度、測試驗收證據、已知限制與下一階段目標。

---

## 當前整體進度總覽

| 階段 | 名稱 | 狀態 | 完成日期 | 驗收結論 |
|---|---|---|---|---|
| **P0** | 專案審查與可行性研究 | **已完成 (Completed)** | 2026-12-01 | 實測通過（20檔標的、TWSE/MIS/TDCC/TAIFEX/Yahoo/FinMind/RSS 全部實測驗證） |
| **P1** | 設計系統、資料契約與十頁應用骨架 | **已完成 (Completed)** | 2026-12-01 | 實測通過（Pytest 6/6、Next.js 10 路由零警告建置、桌面 1440px & 手機 390px 實際瀏覽器驗收通過） |
| **P2** | 金融資料基礎建設（三軌行情、籌碼與高視覺動態曲線重構） | **已完成 (Completed)** | 2026-12-01 | 實測通過（10,290筆日K、1,160筆60m、23檔即時報價/折溢價、法人與集保入庫；Pytest 9/9 與視覺驗收通過） |
| **P3** | 全球市場及金融情報系統（含圖表拖移空白修復） | **已完成 (Completed)** | 2026-12-01 | 實測通過（全球16指標+TSM ADR溢價曲線+51則MOPS/RSS聚類情報+13項事件日曆；Pytest 13/13 與拖移驗收通過） |
| **P4** | 技術指標與正交化八大因子引擎 | **已完成 (Completed)** | 2026-12-01 | 實測通過（日/週全套技術指標、支撐壓力、殘差正交化8因子、8x8相關性矩陣與8大資產專屬權重） |
| **P5** | 短期價格預測引擎與不可變預測帳本 | **已完成 (Completed)** | 2026-12-01 | 實測通過（8期限預測扇形圖、三態機率=100%、00631L波動耗損、6大基準與Append-only帳本；Pytest 16/16 通過） |
| **P6** | 歷史預測驗證中心與 AI 買賣操作評級 | **已完成 (Completed)** | 2026-12-01 | 實測通過（零洩漏 Purged Walk-Forward >3.5萬點驗證、到期對帳器、買入/減碼5級評級卡；Pytest 18/18 通過） |
| **P7** | 24/7 每小時自動化排程、熱備份與雲端多裝置網址 | **已完成 (Completed)** | 2026-12-01 | 實測通過（APScheduler 整點14步+盤中3m、防重入鎖實戰攔截15:00並發、沿用閘門、SQLite熱備份、Cloudflare HTTPS公開網址與雲端部署藍圖；Pytest 22/22 通過） |
| **P8** | 全台股上市櫃動態擴充、多股比較與手機大字體優化 | **已完成 (Completed)** | 2026-12-01 | 實測通過（支援任意 TWSE/TPEx 搜尋新增、30日資料充足度閘門、60日多股曲線與8因子並排比較、手機17.5px大字體與底部導覽列；Pytest 25/25 通過） |
| **P9** | 進階量化機器學習與模型治理中心 | **已完成 (Completed)** | 2026-12-01 | 實測通過（狀態切換Ridge/梯度提升樹GBM/自適應集成、Isotonic PAV校準、DM HAC檢定、七道晉升閘門與未晉升紀錄帳本、一鍵回退；Pytest 29/29 通過） |
| **P10** | 十頁完整產品精修與 $0 零金鑰 AI 互動研究助理 | **已完成 (Completed)** | 2026-12-02 | 實測通過（即時資料庫直連 5 大意圖解析、視覺化 2x2 數據小卡、未入庫防幻覺攔截與一鍵納入、全站 10 頁精修；Pytest 33/33 通過） |
| **P11** | 正式部署、資安強化、直白介面與全系統總驗收 | **已完成 (Completed)** | 2026-12-02 | 實測通過（HTTP資安標頭、速率限制、可選管理金鑰、SQLite備份PRAGMA演練、全站直白投資中文改寫、第22節驗收全過；Pytest 37/37 通過） |
| **P12** | 長期營運與持續研究迭代機制 (v1.0.0 正式版) | **已完成 (Completed)** | 2026-12-02 | 實測通過（產出 `OPERATIONS_AND_RESEARCH_PLAYBOOK.md` 維運手冊、GitHub/Vercel/Render 雙向雲端自動部署就緒） |

---

## 階段紀錄：P0 專案審查與可行性研究（2026-12-01）

### 1. 關鍵實測發現（後續階段強制遵守）
- **股票分割事件**：實測抓獲 `0050` 於 2025/06 發生 **1拆4（4:1）** 分割、`00631L` 於 2026/03 發生 **1拆22（22:1）** 分割。P2 必須建立 `raw_price`、`split_adj_price`、`tr_adj_price` 三軌價格儲存，否則均線與報酬率將嚴重失真。
- **新掛牌 ETF 樣本限制**：
  - `009816`（凱基台灣TOP50，2026/02/03 上市，累積不配息型）：截至 2026/12/01 僅 **206 個交易日**，不足 240 日，P4 計算 `MA240` 必須回傳 `INSUFFICIENT_DATA`，P5/P8 採成分股穿透輔助模型。
  - `00981A`（主動統一台股增長，2025/05/27 上市，主動式 ETF）：截至 2026/12/01 共 **379 個交易日**，需納入投信持股結構追蹤。
- **官方 API 盤中行為**：
  - `openapi.twse.com.tw`、`mis.twse.com.tw/stock/api/getStockInfo.jsp`（單次合併請求 20 檔僅 4.1KB）、`mis.twse.com.tw/stock/data/all_etf.txt`（即時淨值與折溢價）、`smart.tdcc.com.tw`（集保股權分散）、`openapi.taifex.com.tw`、`api.finmindtrade.com`、`query1.finance.yahoo.com`、`news.google.com/rss` 全部 `HTTP 200` 實測通過。
  - `www.twse.com.tw/rwd` 網頁查詢端點於台股盤中尖峰時段會發生連線逾時（Timeout），P2 籌碼擷取必須以 `OpenAPI + FinMind` 為主並排定於收盤後（16:30 後）執行。
- **本機環境注意項**：
  - Windows PowerShell 停用 `.ps1` 執行原則，前端指令一律使用 `npm.cmd` / `npx.cmd`。
  - 目前環境未預設外部付費 API Key，系統預設須以 **Mode A（$0 零金鑰模式）** 100% 可運作，並支援環境變數動態掛載 `GEMINI_API_KEY` / `OPENAI_API_KEY` / `FINMIND_TOKEN` / `FRED_API_KEY`。


---

## 階段紀錄：P1 設計系統、資料契約與十頁應用骨架（2026-12-01）

### 1. 實際完成內容
- **後端 FastAPI 契約與治理核心（`backend/`）**：
  - 建立 `app/core/config.py`（Mode A $0 零金鑰模式與環境變數布林安全檢查，絕不洩漏密鑰字串）。
  - 建立 `app/core/market_clock.py`（`Asia/Taipei` 台股盤前/盤中/盤後/休市與美股 EST/EDT 時段計算、整點倒數與 12:00 固定基準識別）。
  - 建立 `app/core/registry.py`（20 檔初始標的 + `^TWII`、`^TWOII`、`00679B` 統一註冊表，內建 `0050` 1拆4、`00631L` 1拆22、`009816` 未滿 240 日冷啟動註記）。
  - 建立 `app/schemas/contracts.py`（12 種標準 UI/資料狀態枚舉、八大因子權重總和=100% 驗證器、多期限三態機率總和=100% 驗證器）。
  - 完成 `tests/test_p1_contracts.py` 共 6 項單元與安全整合測試，全數通過。
- **前端 `Quantum Obsidian` 設計系統與十頁骨架（`frontend/`）**：
  - 完成深色/淺色雙主題、台股紅漲綠跌/國際綠漲紅跌切換、Reduced Motion 支援、等寬數值對齊（`.num-mono`）。
  - 完成可收合側邊導覽列、手機版滑出式選單、全站即時標的搜尋框、AI 互動研究助理右側抽屜與金融研究免責聲明頁尾。
  - 完成全部 10 個核心路由頁面（`/`、`/radar`、`/stock/[symbol]`、`/forecast`、`/factors`、`/global`、`/intelligence`、`/verification`、`/models`、`/settings`），全程零模擬假股價。
- **實際問題抓獲與修復紀錄**：
  - 初次瀏覽器視覺驗收抓獲 Next.js 16 `next.config.ts` 覆寫時遺漏 `turbopack.rules["*.css"] = ["@tailwindcss/turbopack"]` 導致工具類別未編譯；立即補回並優化淺色模式變數對比度，二次瀏覽器複驗於 `1440x900` 與 `390x844` 全數通過。


---

## 階段紀錄：P2 金融資料基礎建設與高視覺動態曲線終端重構（2026-12-01）

### 1. 實際完成內容
- **持久化 SQLite（WAL 高並行模式）與資料血緣引擎（`backend/app/db/`）**：
  - 建立 `instruments`、`corporate_actions`、`daily_bars`（`raw` / `split_adj` / `tr_adj` 三軌價格）、`intraday_bars`（60m）、`quote_snapshots`（含 ETF 即時 `inav` 與折溢價 `%`）、`institutional_flows`（三大法人）、`tdcc_holdings`（集保股東人數與 >400/>1000 張大戶佔比）與 `data_lineage_logs` 共 8 張核心資料表。
- **企業行動三軌還原與真實資料入庫（`backend/app/services/`）**：
  - 完成 `10,290` 筆真實三軌日K、`1,160` 筆 60m 盤中 K 線、全部 23 檔（20 初始標的 + `^TWII`、`^TWOII`、`00679B`）TWSE MIS 批次報價與 ETF 即時折溢價、`300` 筆三大法人買賣超與 `21` 檔集保大戶結構入庫。
  - `pytest` 實測確認 `0050`（1拆4）與 `00631L`（1拆22）在 `split_adj_close` 零假性斷崖，且 `009816`（206 日K）準確將 `MA240` 標示為 `INSUFFICIENT_DATA`。
- **極簡文字、高視覺動態曲線介面重構（依使用者上傳參考圖全面升級）**：
  - 導入 `w-16` 極簡側邊圖示導覽列 + 頂部水平快速分頁列。
  - 首頁重構為三欄式量化座艙：左欄即時 `Symbols` 切換清單 + 雙圓環進度儀表（`RadialDonutGauge`）+ 霓虹漸層洞察卡；中欄雙層 `TradingView Lightweight Charts`（真實 K 線 + 平滑 `MA5/MA20/MA60` 動態曲線 + 量能柱 + 分割還原/總報酬/原始價切換，下方同步顯示 `^TWII` 大盤）；右欄霓虹邊框 `AI Signal Topology` 多層神經訊號拓撲圖 + 雙色法人籌碼柱狀圖 + 60 日個股對大盤平滑雙面積強弱曲線。


---

## 階段紀錄：P3 全球市場及金融情報系統 + 圖表拖移體驗修復（2026-12-01）

### 1. 實際完成內容
- **K線與平滑均線折線圖拖移空白修復（`CandlestickMaChart.tsx` & `/api/v1/market/chart`）**：
  - 後端改為永遠回傳完整 2 年歷史序列（`~486–520` 筆日K）搭配 `visible_bars` 初始視窗參數，讓使用者往左回溯拖移時直接滑順呈現更早月份的真實 K 線與均線，不再因資料截斷出現空白。
  - 前端 `Lightweight Charts` 開啟 `fixLeftEdge: true`、`fixRightEdge: true`、`lockVisibleTimeRangeOnResize: true`，徹底鎖住左右資料邊界，往右拉到底部最新一根 K 線即精準停住無空白。
- **全球市場監控與跨資產曲線（`intelligence_engine.py` & `/global`）**：
  - 擴充 16 項國際關鍵指標（`^SOX`、`TSM`、`NVDA`、`^GSPC`、`^IXIC`、`^DJI`、`AMD`、`MSFT`、`AAPL`、`^N225`、`^KS11`、`TWD=X`、`^TNX`、`^VIX`、`CL=F`、`GC=F`），資料庫總歷史日K增至 `14,306` 筆。
  - 實作 **60 日 `TSM ADR 換算台幣溢價率曲線`**（以 `1 ADR = 5 股 2330` 結合當日 `USD/TWD` 計算真實溢價率）與 **`^SOX vs 0050` 累積報酬聯動曲線**。
  - 審查修正 Yahoo `range=5d` 之 `chartPreviousClose` 為 5 日前收盤價之陷阱，改由 `daily_bars` 倒數第二筆收盤價計算精確 **單日漲跌幅**。
- **MOPS 重訊、RSS 聚類去重、防注入與 1–20D 事件日曆（`/intelligence`）**：
  - 接入證交所 `t187ap04_L` 官方重大訊息（`VERIFIED_FACT`）與多維度公開財經 RSS，經 2-gram Shingle Jaccard 聚類去重入庫 `51` 組獨立事件，並對照當日／5日真實股價計算「增量催化／部分已反映／價訊背離」。
  - 實作 `sanitize_external_text` 外部不可信文字清洗與 Prompt Injection 攔截器。
  - 接入證交所 `TWT48U_ALL` 除權息預告與月營收截止、台指期月結算、CPI、FOMC、台灣央行理監事會等 `13` 項近期催化事件。


---

## 階段紀錄：P4 技術與正交八大因子引擎 + P5 多期限股票預測趨勢與不可變帳本（2026-12-01）

### 1. 實際完成內容（依使用者需求合併交付 P4 + P5，全面點亮股票預測趨勢）
- **P4 完整技術指標引擎（`technical_engine.py`）**：
  - 自動計算 `MA5~MA240`、`EMA12/26`、`RSI14`（修正單邊上漲 `avg_loss=0` 邊界）、`MACD`、`KD(9,3,3)`、`布林通道`、`ATR14`、`HV20`、`VWAP20`、`OBV 斜率`、20D/60D 支撐壓力位、突破／假突破／價量背離／週線趨勢與四大市場狀態（`BULL_TREND`、`BEAR_TREND`、`HIGH_VOL_CHOP`、`LOW_VOL_CONSOLIDATION`）。
- **P4 正交化八大因子與 8 大資產原型專屬權重（`factor_engine.py` & `/factors`）**：
  - 建立 `ARCHETYPE_WEIGHTS` 專屬權重表（每個原型嚴格通過 `sum == 100.0%` 檢驗），對台股因子扣除全球 Beta 殘差避免重複計分，對提前反映新聞執行權重折減，並提供 `8x8` 橫斷面因子相關性矩陣。
- **P5 多期限預測趨勢扇形圖與不可變帳本（`prediction_engine.py` & `ForecastConeChart.tsx`）**：
  - 產出全部 8 個期限（`1H`、`TODAY_CLOSE`、`NEXT_OPEN`、`1D`、`3D`、`5D`、`10D`、`20D`）預測、6 大基準模型對照、波動自適應盤整門檻、三態機率（`漲+盤+跌 = 100.0%`）與 `P10~P90` 悲觀／基準／樂觀情境。
  - `00631L` 實測展現高波動環境下之多日波動耗損負向拖累；`009816`（`<240` 日）誠實標記 `MODEL_UNCALIBRATED` 與 `MA240 = INSUFFICIENT_DATA`。
  - 首頁中下方、個股分析頁、機會雷達與預測中心全面上線互動式 **AI 股票預測趨勢扇形圖（`ForecastConeChart`）**，清楚區分歷史實線、預測起點虛線、半透明信賴區間與離散期限目標點。


---

## 階段紀錄：P6 歷史預測驗證中心 + AI 買賣操作評級與原因系統（2026-12-01）

### 1. 實際完成內容
- **AI 量化買賣操作評級與結構化原因引擎（`action_signal_engine.py` & `ActionStanceCard.tsx`）**：
  - 建立五級量化研究立場：`買入 (BUY)`、`偏多布局 (ACCUMULATE)`、`觀望持有 (HOLD)`、`逢高減碼 (REDUCE)`、`賣出避險 (SELL)`。
  - 每檔股票動態生成具體數據原因（5D/20D 預測目標與漲跌率、正交八因子主驅動、技術位階／`00631L` 槓桿波動耗損警示、歷史樣本外命中率）以及明確的「防守支撐價 / 壓力觀察價」。
  - 全面整合至首頁（左欄清單評級標籤 + 左下霓虹評級卡）、全市場機會雷達（評級篩選按鈕 + 原因欄）、個股分析頁與預測中心。
- **零洩漏 Purged Walk-Forward 歷史驗證與即時到期對帳引擎（`verification_engine.py` & `/verification` & `/models`）**：
  - 嚴格隔離「歷史樣本外回測（Purged Walk-Forward OOS）」與「正式上線即時不可變帳本（Live Forward Ledger）」。
  - 對全部 20 檔初始標的 × 5 個期限（`1D/3D/5D/10D/20D`）完成逾 `35,000` 個無洩漏時間點評估（通過「未來價格暴跌 -80% 不改變前期任何預測值」之數學零洩漏單元測試）。
  - 完整呈現 7D/30D/90D/180D/ALL 視窗之命中率、Balanced Acc、Macro F1、MAE、RMSE、Brier Score、Log Loss、P10–P90 覆蓋率、5 分位機率校準曲線、3x3 混淆矩陣與四大市場狀態拆解，並如實揭露模型在近期急跌反彈震盪期（`HIGH_VOL_CHOP`）與簡單均線基準之優劣差異（作為 P9 狀態切換機器學習模型之核心改進目標）。


---

## 階段紀錄：P7 24/7 每小時自動化排程、熱備份與跨裝置雲端網址（2026-12-01）

### 1. 實際完成內容
- **24/7 常駐自動化排程與防重入鎖（`scheduler_engine.py` & `main.py`）**：
  - 於 FastAPI 伺服端獨立掛載 `APScheduler`（不依賴瀏覽器計時器，關閉網頁後仍 24/7 持續運作），包含每小時整點（`:00 Asia/Taipei`）14 步正式分析管線與盤中每 3 分鐘（`IntervalTrigger(minutes=3)`）TWSE MIS 批次報價更新。
  - 實作跨執行緒與跨行程雙重防重入鎖（`ExecutionLock`，含 10 分鐘殭屍鎖安全回收）與指數退避重試（`run_with_retry`）。於 `15:00:00` 整點實戰測試中，當手動觸發管線（`14:59:53`）執行中時，`15:00:00` 自動排程準確攔截並記錄 `SKIPPED_LOCKED`，零重複寫入、零資料庫鎖死。
  - 實作「無新催化沿用閘門（Carry-Forward Gate）」：當最新價格變動 `< 0.05%` 且綜合因子變動 `< 0.8` 分時，誠實沿用前次模型報酬率並寫入 `carried_forward_reason`，絕不人為製造假性預測跳動。
  - 實作 `sqlite3.Connection.backup` 原子化線上熱備份（自動保留最新 12 份快照與 `twmi_latest.db`）。
- **跨裝置公開 HTTPS 網址與永久雲端部署藍圖**：
  - 啟動 Cloudflare 官方加密通道（`https://uri-challenge-conceptual-purposes.trycloudflare.com`）與區網多裝置服務（`http://192.168.50.139:3000`），透過 `next.config.ts` 反向代理 `/api/v1/:path*`，讓手機、平板與外部網路電腦可直接輸入單一 HTTPS 網址瀏覽全功能平台。
  - 建立 `backend/Dockerfile`、`frontend/Dockerfile`、`docker-compose.yml`、`render.yaml`、`railway.json` 與 `docs/CLOUD_DEPLOYMENT_GUIDE.md`，支援一鍵部署至 Vercel / Cloudflare + Render / Railway / Docker 雲端主機。


---

## 階段紀錄：P8 全台股上市櫃動態搜尋擴充、多股並排比較與行動端大字體優化（2026-12-01）

### 1. 實際完成內容
- **全台股上市（TWSE）與上櫃（TPEx）動態搜尋與納入研究宇宙（`universe_engine.py` & `registry.py`）**：
  - 接入證交所 `STOCK_DAY_ALL` 與櫃買中心每日行情目錄（約 2,000 檔台股與 ETF），支援以代號或中文名稱即時搜尋並動態新增（`POST /api/v1/instruments/onboard`）或移除自訂標的（`DELETE /api/v1/instruments/{symbol}`，核心 20 檔受保護不可誤刪）。
  - 嚴格執行第 03 節 **資料充足度與模型適用性閘門（Data Sufficiency Gate）**：`< 30` 交易日之新掛牌標的強制標記 `INSUFFICIENT_UNDER_30D` 並暫停生成缺乏依據之預測；`30 ~ 239` 日啟用冷啟動收縮模型；`>= 240` 日自動完成三軌還原、正交八因子、8 期限預測、Walk-Forward 回測與 AI 五級買賣評級。
- **多股動態曲線與八因子並排比較工作室（`MultiStockCompareChart.tsx` & `/api/v1/market/compare`）**：
  - 支援任選 2～4 檔股票（含新納入之自訂上市櫃股）並排對比 **60 交易日累積報酬平滑曲線**、**正交八大因子強弱橫條**、**現價／5D 預測／看漲率／波動率／歷史樣本外勝率**。
- **手機版介面與大字體閱讀體驗全面升級（`globals.css`、`TerminalShell.tsx`、`page.tsx`、`radar/page.tsx`）**：
  - 手機螢幕（`< 768px`）根字級提升至 `17.5px`，全面消除 `< 12px` 微小字體，並鎖定輸入框 `16px` 防止 iOS 點擊自動縮放。
  - 新增**手機底部固定五鍵導覽列（Bottom App Bar）**、**頂部橫向滑動分頁膠囊列**與**首頁頂部快速換股膠囊列**，將主 K 線與 AI 預測趨勢扇形圖置於手機第一屏（`order-1`），並將機會雷達表格轉換為大字體手機研究卡片（`md:hidden`）。


---

## 階段紀錄：P9 進階量化機器學習與模型治理中心（2026-12-01）

### 1. 實際完成內容
- **零洩漏進階機器學習挑戰者池（`ml_engine.py`）**：
  - 建立 12 項嚴格當下因果特徵（1D/5D/20D/60D 動能、EWMA 波動水位、短長波動比、月線乖離、月季線斜率、RSI14 偏離、費半 5D、加權 5D、量能異常），在嚴格隔離重疊期（`s + h <= t`）之 Purged Walk-Forward 框架下訓練 4 組挑戰者模型：`M1_RIDGE`（多特徵 Ridge）、`M2_REGIME`（四大市場狀態切換 Ridge）、`M3_GBM`（梯度提升樹 Stumps）、`M4_ENSEMBLE`（過去已到期殘差反方差自適應集成）。
  - 實作 **Isotonic Regression (PAV 單調非遞減機率校準)** 與 **Split-Conformal 滾動分位數信賴區間（P10–P90）**，全程僅使用 `t' + h <= t` 已到期歷史樣本，通過未來價格暴跌 `-85%` 不改變前期任何預測或校準機率之數學零洩漏測試。
- **Diebold-Mariano (Newey-West HAC) 檢定、七道晉升閘門與失敗實驗保留機制**：
  - 建立預先登錄之 7 道晉升門檻（`MSE_GAIN >= 1.5%`、`DM p < 0.10`、`HIT_RATE`、`BEAT_RW`、`BRIER`、`COVERAGE 72%~88%`、`CHOP_GUARD`），唯有 7 關全過才自動晉升，未通過之挑戰者與失敗關卡完整寫入 `ModelContestRunORM` 實驗帳本，絕不隱藏未達標回測；並支援一鍵回退（`POST /api/v1/models/rollback`）。
- **高視覺化模型研究與治理中心（`frontend/src/app/models/page.tsx`）**：
  - 呈現 40 日滾動樣本外誤差三軌動態曲線、Isotonic 可靠度校準曲線、8 大模型競技場、7 道晉升閘門逐項審計、12 項特徵重要度雙軌長條圖與四大市場狀態拆解。


---

## 階段紀錄：P10 十頁完整產品精修與 $0 零金鑰 AI 互動研究助理（2026-12-02）

### 1. 實際完成內容
- **$0 零金鑰資料庫直連量化研究助理（`assistant_engine.py` & `POST /api/v1/assistant/ask`）**：
  - 預設無須任何付費 API Key（Mode A $0 永久免費運作，並預留 `GEMINI_API_KEY` 選配語意潤飾插槽），直接即時檢索 SQLite/Postgres 內真實報價、正交八大因子、8 期限預測目標與信賴區間、AI 五級買賣評級、MOPS/RSS 去重情報與 Purged Walk-Forward 歷史勝率。
  - 完整支援 5 大研究意圖：單股深度診斷（支援股票代號、中文簡稱與當前頁面指代「這檔」自動解析）、多股並排比較（含 `00631L` 波動耗損與 `009816` 未滿 240 日自動提示）、全市場總覽與焦點選股、財經情報與催化日曆查詢、歷史樣本外勝率查核。
  - 嚴格落實第 17 節零幻覺防線：詢問未入庫代號時絕不捏造股價或預測，而是回傳 `UNLISTED_ONBOARD_PROMPT` 並提供面板內一鍵抓取納入按鈕；所有外部輸入皆通過 `sanitize_external_text` 防注入清洗。
- **高視覺化助理抽屜與全站 10 頁互動精修（`AIAssistantDrawer.tsx`、`page.tsx`、`stock/[symbol]/page.tsx`）**：
  - 將助理回覆呈現為霓虹邊框研究卡 + 2x2 視覺化數據小卡 + 站內深層連結膠囊 + 一鍵追問按鈕，並於首頁及個股分析頁加入「✨ AI 診斷」快捷觸發鍵。


---

## 階段紀錄：P11 資安強化、直白介面改寫與總驗收 + P12 長期維運收官（2026-12-02 · v1.0.0 正式版）

### 1. 實際完成內容
- **P11 資安強化與災難備份驗證（`security.py`、`scheduler_engine.py`、`/api/v1/system/acceptance`）**：
  - 全站 API 掛載 `SecurityHeadersAndRateLimitMiddleware`（強制附加 `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy`、`Permissions-Policy`，並對 `POST/DELETE` 變更與問答端點啟用每分鐘滑動視窗速率限制）。
  - 敏感管理端點（手動觸發排程、模型回退、移除自訂股）掛載 `require_optional_admin_token`（常數時間 `hmac.compare_digest` 比對 `TWMI_ADMIN_TOKEN`）。
  - 實作 `verify_latest_sqlite_backup_integrity` 唯讀開啟 `twmi_latest.db` 執行 `PRAGMA integrity_check` 與核心資料表筆數檢驗，並建立 `/api/v1/system/acceptance` 自動化收官驗收端點（8 大核心檢驗全數通過）。
- **全站 10 頁與 AI 助理「直白好懂白話投資語言」全面改寫**：
  - 將全站所有量化縮寫與英文標題（如 `Purged Walk-Forward OOS`、`MAE`、`Brier Score`、`Isotonic PAV`、`8-Factor Orthogonal Engine`、`AI Signal Topology`、`P10/P50/P90`）全面轉化為台灣投資人一眼秒懂的日常用語（如「過去真實行情模擬驗證（不偷看未來答案）」、「平均預測誤差」、「機率準確度誤差（越小越準）」、「AI 八大面向評分拆解」、「樂觀高點／最可能目標價／保守低點」）。
- **P12 長期自動化維運與研究迭代手冊（`docs/OPERATIONS_AND_RESEARCH_PLAYBOOK.md`）**：
  - 完整交付日常 24/7 自動排程監控、環境變數安全管理、SQLite 熱備份還原指令與季度模型重審晉升作業流程，全系統升版至 **`v1.0.0`** 正式版。


---

## 階段紀錄：Phase 01｜全面審查與 P0 金融資料正確性／資安／版控精修（2026-12-21 · v3.2.0）

### 1. 本次完成的內容與實際改善（Before → After）
1. **預設個人投資組合改為空白 ＋ 示範投資組合完全隔離（P0 3.1）**：
   - **改善前**：首次造訪網站時自動預填 `0050 (1000 股)` 與 `00878 (2000 股)` 並寫入個人儲存與雲端同步。
   - **改善後**：首次使用個人持股帳本預設為空白 `[]`（含舊版遺留自動假持股自動清理機制）；新增獨立的「✨ 體驗示範投資組合」模式，附明確示範橫幅、一鍵退出，且絕不存入 `twmi_holdings_ledger` 或上傳至雲端同步。
2. **金融數據計算與未知狀態防呆（P0 3.2）**：
   - **改善前**：行情暫缺時以買入成本（`avgCost`）充當現價、未知殖利率以 `0` 計算、未知市場情緒預設顯示「觀望整理」與風險 `42`。
   - **改善後**：後端 `simulate_global_shock_on_portfolio` 改為依即時報價或最後收盤日K定價，無報價標的標示 `quote_available: false` 且市值／損益回傳 `null`；前端（首頁 `/`, 投資組合 `/dividend`）嚴禁以買入成本代現價，缺報價時清楚顯示「待取得行情（不以成本代現價）」，未知市場廣度／風險一律顯示「狀態未知」或「載入中…」。
3. **全站十態資料狀態統一與 Service Worker 誠實標示（P0 3.3）**：
   - 升級 `FreshnessBadge` 支援十態狀態（載入中／背景更新中／最新有效資料／快取資料／資料延遲／市場休市／部分資料缺失／資料不足／更新失敗／狀態未知），並於 `/sw.js` 離線回退時強制附加 `X-TWMI-Sw-Cached: 1` 標頭，由 `TerminalShell.tsx` 明確提示「離線／快取資料模式，非即時行情」。
4. **正式部署版本一致性、Build ID 與快取自動失效（P0 3.4）**：
   - 後端新增 `GET /api/v1/system/version` 公開 `release_version (3.2.0)`、`build_id`、`deployed_at_iso`、`sw_cache_version (twmi-pwa-v3.2)`、`swr_schema_version (twmi_swr_v8)`，並於所有回應附加 `X-TWMI-Build-Id`、`X-TWMI-Release` 標頭。
   - 前端偵測到 `build_id` 變更時自動清除舊版 `twmi_swr_*` 快取並通知 Service Worker `PURGE_RUNTIME_CACHE`；`/status` 頁面新增版本一致性檢核與「清除舊版快取並強制同步」按鈕；`/radar`、`/forecast`、`/dividend`、`/verification` 統一雙向同步 URL Query Parameters。
5. **資安與跨裝置六碼同步強化（P0 3.5）**：
   - 跨裝置 6 碼短碼改為 **15 分鐘短效配對代碼**（非永久憑證），首次配對即簽發 256-bit 高熵裝置私密憑證（`twmi_sec_*` / `twmi_dev_*`），資料庫僅存 **PBKDF2-HMAC-SHA256** 雜湊；新增單 IP 暴力猜測鎖定（5 分鐘 `429 SYNC_BRUTE_FORCE_LOCKED`）、一鍵撤銷其他裝置（`POST /api/v1/sync/revoke-devices/{code}`）與永久刪除雲端備份（`DELETE /api/v1/sync/profile/{code}`）。
   - 新增 `require_admin_for_cloud_ledger`：於雲端持久化資料庫環境未設金鑰或未驗證 `X-Admin-Token` 時，鎖定 `/predictions/recompute`、`/models/run-contest`、`/models/rollback`、`/scheduler/run-now` 與 `/system/portable-bundle` 寫入權限；前端「即時試算更新」改呼叫唯讀 `POST /api/v1/predictions/trial-preview/{symbol}`，絕不竄改公開帳本。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用 TWSE MIS / OpenAPI、Yahoo Finance v8、TDCC 集保、MOPS 重大訊息與公開財經 RSS。
- **額外營運成本**：**NT$ 0 / USD $0.00**（無新增任何付費 API 或付費雲端服務）。

---

## 階段紀錄：Phase 02｜高級視覺設計系統與手機專屬體驗（2026-12-21 · v3.3.0）

### 1. 本次完成的內容與實際改善（Before → After）
1. **Adaptive Dual-Theme 雙主題對比度與動畫減敏調校（`globals.css`）**：
   - 依 WCAG 2.2 AA 標準重新校準 `html[data-theme="light"]`（`#f4f7fb` 畫布、`#ffffff` 卡片、`#0f172a`/`#334155`/`#475569` 高對比墨色文字、`#0f766e` 品牌強調色，並針對 `.text-white`、`.text-teal-*`、`.text-emerald-*`、`.text-cyan-*`、`.text-amber-*`、`.text-rose-*`、`.skeleton-shimmer` 補齊淺色高對比覆寫）。
   - 收斂 `.aurora-wave-flow` 連續背景動畫速率與透明度，完整支援 `prefers-reduced-motion` 與手動減敏設定。
2. **全站隱私模式（Privacy Mode）與專注研究模式（Focus Research Mode）**：
   - `TerminalPreferencesContext.tsx` 新增 `privacyMode`、`focusMode` 與 `isReturningVisitor`（回訪偵測）。
   - `TerminalShell.tsx` 於行動版「我的」抽屜加入一鍵隱私開關，且啟動 `focusMode` 時自動隱藏頂部導覽、頁尾免責聲明與底部導覽列，並提供懸浮「退出專注研究模式」按鈕；`/stock/[symbol]` 與 `/forecast` 同步提供「專注模式」按鈕。
   - 首頁（`/`）與投資組合（`/dividend`）支援一鍵隱藏 `NT$` 金額與股數（顯示 `NT$ •••••` / `•••• 股`），同時保留漲跌幅百分比與投資配置比例供安心研究或分享。
3. **個人化首頁區塊排序、還原預設與回訪者精簡首頁**：
   - 首頁支援區塊上下排序（`sectionOrder`：行情與 AI 展望 / 熱力圖・自選・資產 / 功能捷徑列）、顯示開關與一鍵「還原預設配置」，回訪使用者自動切換精簡導語以優先聚焦即時市場資訊。
4. **手機圖表指標開關與 PWA 新版更新提示**：
   - `CandlestickMaChart.tsx` 新增工具列開關：`均線`、`量能`、`支撐壓力`，讓手機與桌面研究者可依需求即時精簡K線畫面。
   - `TerminalShell.tsx` 監聽 Service Worker `waiting` 狀態，偵測到新版時顯示「立即更新」提示橫幅。
5. **全十種螢幕寬度響應式 E2E 驗收（`e2e/responsive-smoke.spec.ts`）**：
   - 擴充至 `320px, 360px, 390px, 412px, 430px, 768px, 1024px, 1366px, 1920px, 2560px` 共 10 種裝置寬度零水平溢出檢查，並納入雙主題切換與專注研究模式切換驗證。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用現有後端即時報價、日K與預測 API。
- **額外營運成本**：**NT$ 0 / USD $0.00**。

---

## 階段紀錄：Phase 03｜核心金融功能深化、個股多標切換與預測準確率優化（2026-12-21 · v3.4.0）

### 1. 本次完成的內容與實際改善（Before → After）
1. **解決「個股研究只有台積電」與導覽預設鎖死問題（[stock/[symbol]/page.tsx](file:///C:/Users/kobay/.gemini/antigravity/scratch/tw-market-intelligence/frontend/src/app/stock/%5Bsymbol%5D/page.tsx)、[TerminalShell.tsx](file:///C:/Users/kobay/.gemini/antigravity/scratch/tw-market-intelligence/frontend/src/components/shell/TerminalShell.tsx)）**：
   - **改善前**：導覽列與首頁捷徑硬編碼連向 `/stock/2330`，且個股研究頁本身缺乏快速切換標的與搜尋列，導致誤以為只有台積電可研究。
   - **改善後**：個股研究頁頂部新增「切換研究標的」工具列（即時搜尋跳轉任意 TWSE/TPEx 代號名稱、全部已收錄標的下拉選單、自選與熱門台股/ETF 快速膠囊），並透過 `lastStudiedSymbol` 記住最近研究標的。
2. **模型預測準確率提升與機率校準升級（`prediction_engine.py`、`verification_engine.py`）**：
   - 實作 **Regime-Adaptive Horizon Blending（市場狀態 × 期限自適應融合）**：短天期（`1H`~`1D`）加重隔夜美股/費半/ADR 領先因子權重，中長天期（`5D`~`20D`）加重正交八因子權重；於 `HIGH_VOL_CHOP` 高波動震盪盤自動收斂動能追高權重（`0.80x`），降低假突破失誤。
   - 升級 `_compute_conformal_quantiles_and_pav_probs`：改用**嚴格因果 Ridge 樣本外殘差**（而非寫死近似公式）校準 Split-Conformal P10/P90 區間與 Isotonic PAV 機率，模型版本升至 `conformal-pav-regime-v3.0`。
   - 驗證引擎新增高斯閉式 **CRPS（連續分級機率評分）**，並同步展示於 `/verification`。
3. **個股體質摘要與統一市場時間軸（`/api/v1/stock/{symbol}/timeline-and-profile`）**：
   - 個股頁補齊 52 週高低區間與位階百分位、近 3M/1Y 含息報酬、1Y 最大回撤 (MDD)、60D 年化波動率與三大法人／集保大戶結構，並建立嚴格區分 `歷史事實`、`當時正式發布預測`、`預測到期實際對帳` 的統一市場時間軸（零未來資訊洩漏）。
4. **獨立「ETF 專屬研究中心」（`/etf`）**：
   - 採用 ETF 專屬模板呈現追蹤指數、投信發行商、即時折溢價、總內扣費用率 (TER)、前十大成分股權重、含息報酬、1Y MDD 與雙 ETF 同區間公平對比。
5. **個人投資組合 CSV 匯入/匯出與隱私健檢報告（`/dividend`）**：
   - 新增 CSV 批次匯入（`symbol,shares,avgCost`）、CSV 匯出與一鍵複製隱私友善健檢報告。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用 TWSE MIS / OpenAPI、Yahoo Finance v8、TDCC 集保、MOPS 重大訊息與公開財經 RSS。
- **額外營運成本**：**NT$ 0 / USD $0.00**。

---

## 階段紀錄：Phase 03.7 + Phase 04｜驗證中心信任精修、`/compare` SEO 比較頁與公開對帳週報（2026-12-21 · v3.5.0）

### 1. 本次完成的內容與實際改善（Before → After）
1. **驗證中心 P0/P1/P2 信任精修（[verification_engine.py](file:///C:/Users/kobay/.gemini/antigravity/scratch/tw-market-intelligence/backend/app/services/verification_engine.py)、[verification/page.tsx](file:///C:/Users/kobay/.gemini/antigravity/scratch/tw-market-intelligence/frontend/src/app/verification/page.tsx)）**：
   - **統一有效獨立樣本門檻（P0）**：後端回傳 `min_effective_sample: 25`，前端同步改用此門檻，徹底修復先前「`18 筆 >= 15` 卻顯示不足」的矛盾。
   - **帳本與 SHA-256 Tooltip 說明（P0）**：明確說明 `總鎖定快照` 與 `已對帳 + 待到期` 之差額來源、`SHA-256` 最近 `1,200` 筆抽樣核對視窗，以及「含盤整命中 vs 純單邊方向命中」計算規則。
   - **白話結論、走勢圖 Y 軸 / `0%` 虛線與 Miss Cases AI 復盤（P1/P2）**：新增白話操作結論橫幅、SVG 走勢圖補齊 `max/0%/min` 刻度與懸停誤差、每個失準案例新增「問 AI 這次為何看錯」按鈕，並提供「一鍵複製本週公開對帳週報」。
2. **SEO 獨立比較頁 `/compare` 與 Sitemap 擴充（[compare/page.tsx](file:///C:/Users/kobay/.gemini/antigravity/scratch/tw-market-intelligence/frontend/src/app/compare/page.tsx)、[sitemap.ts](file:///C:/Users/kobay/.gemini/antigravity/scratch/tw-market-intelligence/frontend/src/app/sitemap.ts)）**：
   - 支援 `/compare?a=0050&b=006208`、`0056 vs 00878`、`2330 vs 2317` 等動態 SEO Meta、Canonical URL 與 JSON-LD 結構化資料。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用現有公開金融資料源與本地不可變帳本。
- **額外營運成本**：**NT$ 0 / USD $0.00**。

---

## 階段紀錄：Phase 05 + Phase 06｜多面板研究工作區、智慧報告生成器與品牌合規中心（2026-12-21 · v3.6.0）

### 1. 本次完成的內容與實際改善
1. **AI 投資研究多面板工作區與報告生成器（`/workspace`）**：
   - 支援 3 檔標的並排比較即時報價、5D AI 預測區間、八因子總分、1Y 報酬/MDD 與 52 週位階，並提供預設研究組與本機研究筆記持久化。
   - 內建一鍵複製／下載附完整資料時間、來源與研究限制聲明之 Markdown 智慧研究報告。
2. **品牌合規、資料聲明與金融知識中心（`/about`）**：
   - 公開呈現 TWSE/Yahoo/TDCC/MOPS 資料來源與延遲揭露、隱私保護與 256-bit 同步安全原則、互動金融偏誤百科（前視偏誤、分割還原、Isotonic PAV 校準）與服務條款／免責聲明。
3. **導覽整合與 Sitemap / E2E 覆蓋**：
   - 於 `TerminalShell`、「更多」選單、`sitemap.ts` 與 `responsive-smoke.spec.ts` 納入 `/workspace`、`/about`、`/compare` 與 `/etf`。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用現有公開金融資料源。
- **額外營運成本**：**NT$ 0 / USD $0.00**。

---

## 階段紀錄：v4.0｜白話易懂化、台股紅漲綠跌統一、圖表等距 X 軸、Edge 排行與 ML 15 特徵升級（2026-12-21）

### 1. 本次完成的內容與實際改善
1. **色彩與語意邏輯統一（Stage A）**：
   - 首頁「今日市場氣氛」、AI 展望標籤（「↗ 略偏多 / ↘ 略偏空」）、看漲/看跌機率與自選股評分全面改用 `.mkt-up-text` / `.mkt-down-text`，跟隨使用者台股紅漲綠跌／美股綠漲紅跌切換。
   - 統一首頁與右側卡片國際風險分級閾值（`<40` 低、`40–69` 中度留意、`>=70` 高度警戒），補齊市場廣度分母（`上漲 X / Y 檔`），修正 `0 天後` → `今日`、`1 天後` → `明日`，並消除右側重點標題截斷。
   - 新增 **三態機率白話比例條**（`看漲 %・盤整 %・看跌 %`），直接說明為何 `42%` 仍可屬「略偏多」；`viewMode === "beginner"` 隱藏 `P10–P90` 術語改為「約八成可能價位」。
   - `ForecastConeChart.tsx` 改用**等距 X 軸節點**（解決 `3D` 與 `5D` 黏在一起），加寬右側 `padRight = 84` 防標籤重疊，並於首頁啟用 `hideStaticReadout` 移除重複灰底數值條。
   - 首頁空白投資組合卡片新增「一鍵加入熱門組合（0050 + 00878）」。
2. **產品完整度與成長閉環（Stage B）**：
   - `/verification` 新增跨標的 **5 日預測表現排行（Edge Leaderboard）**（同步列出領先與待觀察標的，絕不挑好藏壞）。
   - `/settings` 新增 **功能需求投票板** 與 **公開更新紀錄（`v3.2–v4.0` Changelog）**。
   - `/stock/[symbol]` 新增 **最近瀏覽標的（`recentSymbols`）** 快速記憶列。
3. **ML 特徵升級（Stage C）**：
   - `ml_engine.py` 由 12 個特徵擴充為 **15 個嚴格 Point-in-Time 無洩漏特徵**，新增 `vix5`（恐慌指數 5 日變化）、`fx5`（美元台幣 5 日變化）與 `sox_twii_spread`（美股費半與台股強弱差）。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用現有公開金融資料源。
- **額外營運成本**：**NT$ 0 / USD $0.00**。

---

## 階段紀錄：v4.1｜低疲勞石板灰視覺升級、65/35 主舞台排版與自選股視覺化卡片（2026-12-21）

### 1. 本次完成的內容與實際改善
1. **低疲勞深石板灰色彩系統（`globals.css`）**：
   - 底色改為深石板灰 `#0f172a`、霧面卡片 `#1e293b`、弱化邊框至 `rgba(148,163,184,0.08)`，移除刺眼的青色外發光邊框；台股深色漲跌色調校為柔和珊瑚紅 `#fb7185` 與薄荷綠 `#34d399`。
2. **首屏空間釋放與 65/35 Bento 主次焦點（`page.tsx`）**：
   - 頂部 Hero 壓縮為單行精簡狀態列（左側「今日氣氛＋廣度＋風險」，右側「AI 實測準確度」徽章與模式／隱私／自訂控制），釋放首屏空間。
   - 主列改為 **左 66% 主舞台（`AI 市場展望`）＋ 右 33% 輔助欄（`今日市場重點`＋國際波動風險溫度進度條）**，下方銜接寬版 `市場總覽`。
3. **產業熱力圖台股紅漲綠跌修正與自選股視覺化卡片（`page.tsx`）**：
   - 修正產業熱力圖原本「綠漲紅跌」顛倒問題，統一改為台股柔和紅漲綠跌。
   - 桌面版自選股由密集表格升級為 **2 欄視覺化個股卡片**（大字現價、漲跌幅、AI 評分膠囊與一句話多空狀態）。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用現有公開金融資料源。
- **額外營運成本**：**NT$ 0 / USD $0.00**。

---

## 階段紀錄：v4.2｜合規立場詞彙去風險、八因子紅正綠負、中性預測扇形、公信力摘要卡與每日投票（2026-12-21）

### 1. 本次完成的內容與實際改善
1. **合規立場詞彙去風險（`action_signal_engine.py`、`assistant_engine.py`）**：
   - 將原本「買入／偏多布局／觀望持有／逢高減碼／賣出避險」全面替換為合規客觀研究用語（「偏多觀察／中性偏多／觀望整理／防禦減碼觀察／偏空警戒」），並將 `HIGH_VOL_CHOP` 等代碼轉譯為白話中文。
2. **全站色彩語意徹底台股化（`V3Primitives.tsx`、`ForecastConeChart.tsx`）**：
   - 修正 `FactorWaterfallBars`（八因子貢獻條）原本「綠正紅負」顛倒問題，統一改為台股「珊瑚紅正向加分／薄荷綠負向拖累」。
   - 將 `ForecastConeChart` 不確定性扇形區間由藍綠色改為中性淡紫／灰藍（`#818cf8 / #94a3b8`），避免與看跌產生視覺衝突。
3. **首頁公信力摘要卡、關鍵支撐／壓力價與每日投票（`page.tsx`）**：
   - 修正千分位逗號漏標（`+1,083.31`）、`AI X/100` 滿分基準、拆離 `國際` 與 `台股事件` 標籤並去除重複風險敘述。
   - 新增頂部 `AI 實測準確度` 點擊展開「公信力摘要卡」、圖表下方「短線支撐／壓力價與白話情境」、「明日 0050 散戶 vs AI 每日投票」，並移除頁尾重複聲明。
4. **代碼中文化與空值隱藏（`forecast/page.tsx`、`verification/page.tsx`）**：
   - 補齊 `GLOBAL_RISK_INDEX`、`LEARNED_SOX_SENS`、`CONFORMAL_Q10_Z` 等白話中文標籤，並於 `CRPS` 無數值時自動隱藏欄位。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用現有公開金融資料源。
- **額外營運成本**：**NT$ 0 / USD $0.00**。

---

## 階段紀錄：v4.3｜歸因方向一致性排序、國際風險狀態字、事件分類、精簡切換列與投資組合去重（2026-12-21）

### 1. 本次完成的內容與實際改善
1. **後端漲跌歸因方向一致排序（`v3_features_engine.py`）**：
   - `compute_ai_price_move_attribution` 新增方向一致性權重排序：大漲日（`> +0.2%`）優先呈現正向主因（如三大法人買超），避免首條就列出逆勢下跌的 ADR。
2. **全球風險雷達白話狀態字與事件分類（`GlobalSituationRadarCard.tsx`）**：
   - 每個風險柱狀條旁補齊白話狀態（`低風險 / 中度留意 / 偏高警戒 / 極高風險`）。
   - 將台股 ETF 除權息事件與國際政經事件明確區分標示（`台股事件` vs `國際`），並將 `P10 下檔風險緩衝` 改為白話 `下檔風險緩衝`。
3. **個股研究精簡切換列（`stock/[symbol]/page.tsx`）**：
   - 將原本多行過高的切換區塊壓縮為單行緊湊工具列，讓 K 線圖回到首屏上半部。
4. **投資組合空白狀態去重（`dividend/page.tsx`）**：
   - 移除頂部重複的「體驗示範投資組合」按鈕，僅保留空白狀態卡內單一主 CTA。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用現有公開金融資料源。
- **額外營運成本**：**NT$ 0 / USD $0.00**。

---

## 階段紀錄：v4.4｜財經情報精簡折疊卡、全球報價分群對齊與介面降噪（2026-12-21）

### 1. 本次完成的內容與實際改善
1. **財經情報精簡 4 層折疊卡（`intelligence/page.tsx`）**：
   - 預設收合每張新聞卡內冗長重複的「已發生行情／模型輸出變化」量化細節區塊，改由「展開量化細節 ▾」按需展開，讓情報流 2 秒內可快速掃讀完畢。
2. **全球報價分群對齊（`global/page.tsx`）**：
   - 將原本 19 張混雜排列的報價卡重排為 **美股與半導體核心／台股與亞洲主要指數／匯率・債市・避險與原物料** 三組對稱網格（`lg:grid-cols-6`），徹底消滅第三排單張孤兒卡。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用現有公開金融資料源。
- **額外營運成本**：**NT$ 0 / USD $0.00**。

---

## 階段紀錄：v4.5｜根治 `/forecast` % 單位 Bug、情報標的錯配/過期日曆/澄清誤判、圖例同步與按鈕降噪（2026-12-21）

### 1. 本次完成的內容與實際改善
1. **全域數字 Formatter 基礎模組（`frontend/src/lib/format.ts`）**：
   - 建立統一 `formatPrice`、`formatInt`、`formatSignedPct`、`formatSignedChange` 工具，逐步收斂全站千分位與小數精度。
2. **根治 `/forecast` 基準表 `%` 單位格式化 Bug（`forecast/page.tsx`）**：
   - 分區顯示「基準對照（報酬率與機率）」與「模型內部風險與連動校準參數」；`GLOBAL_RISK_INDEX` 正確顯示 `XX / 100`、`CONFORMAL_Q10/Q90_Z` 顯示 `σ` 係數、`LEARNED_SOX_SENS` 顯示 `×` 倍數。
3. **根治 `/intelligence` 三大後端資料 Bug（`intelligence_engine.py`）**：
   - 修正 `extract_primary_symbol_from_headline` 避免將「長榮航 (`2618`)／長榮鋼」錯配為貨櫃航運 `2603`。
   - 「澄清媒體報導」重訊預設判為 `NEUTRAL`（不誤判利多），並過濾含 `【測試】` 之雜訊。
   - 修正 `CatalystCalendarORM` 除權息寫入條件（強制 `ev_dt >= now_tpe.isoformat()`），杜絕過期日曆混入未來清單。
4. **圖例與圖面同步 & 去螢光青降噪（`V3Primitives.tsx`、`page.tsx`）**：
   - `ChartLegend` 預測區間與中位數色塊同步改為淡紫／灰藍（與 `ForecastConeChart` 完全一致）；`HorizonPicker` 選中態改為低飽和深底微亮邊框。
   - 首頁修正 `台股事件` 副標混入美股 `VIX` 與「右側風險條」方向文案，並於 `國際波動風險溫度` 補齊 `低風險 / 中度留意 / 高度警戒` 白話標籤。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用現有公開金融資料源。
- **額外營運成本**：**NT$ 0 / USD $0.00**。

---

## 階段紀錄：v4.6｜K 線與均線色相分離、`/forecast` 價格分布滑軌、`/dividend` 表單優化與網格滿版平衡（2026-12-21）

### 1. 本次完成的內容與實際改善
1. **K 線與均線色相分離（`CandlestickMaChart.tsx`）**：
   - 將原本亮青／亮紫／亮粉紅粗均線調整為低飽和細線（`MA5` 琥珀黃 `#fbbf24`、`MA20` 柔白灰 `#e2e8f0`、`MA60` 淺灰紫 `#a78bfa`，統一 `1px`），徹底避免與台股珊瑚紅／薄荷綠 K 棒撞色。
2. **`/forecast` 橫向價格分布滑軌（`forecast/page.tsx`）**：
   - 將 `P10 / P50 / P90` 三個獨立小方塊升級為直覺的橫向價格分布條，標示中位數相對區間位置。
3. **`/dividend` 表單 Placeholder 與彈性欄寬（`dividend/page.tsx`）**：
   - 移除預填粗白數字（改為淡灰 `placeholder="例如 0050"` / `1000` / `90.0`），並等比拉寬輸入框消滅右側留白。
4. **網格滿版平衡（`global/page.tsx`、`verification_engine.py`）**：
   - `/global` 亞股 4 張報價卡改為 `sm:grid-cols-4` 滿版對齊，消除空缺黑洞。
   - `/verification` 後端 `miss_cases` 由 `[:5]` 調整為 `[:6]`，讓桌面 `3 × 2` 網格完整填滿。

### 2. 實際使用資料來源與營運成本
- **資料來源**：100% 沿用現有公開金融資料源。
- **額外營運成本**：**NT$ 0 / USD $0.00**。


---

## 階段紀錄：v4.7（Release 3.4.0）｜全站 80 項深度審查問題 100% 清零（跨頁共通＋7 大頁面讀取層與介面完整精修）（2026-12-21）

### 1. 本次完成的內容與實際改善
1. **跨頁共通系統與快取強制刷新（`format.ts`、`ActionStanceCard.tsx`、`V3Primitives.tsx`、`ForecastConeChart.tsx`、`ShareForecastButton.tsx`、`security.py`、`sw.js`）**：
   - 全站建立單一立場防禦轉換引擎（`sanitizeStanceLabel`），徹底清除「買入／賣出」投顧紅線字眼；期望報酬偏低或樣本外未勝均線時自動降級為「中性偏多（保守看待）」。
   - 全站清除殘留工程代碼與生硬中英混雜（`HIGH_VOL_CHOP`、`OLS正交殘差`、`<= t - 5`、`conformal-pav-...`、`波動 MEDIUM/HIGH`、`(UP)/(DOWN)`），並合併重複頁尾聲明。
   - `ForecastConeChart` 補齊支撐／壓力水平虛線、所選期限（如 5D）上下界直接數值標記與統一 2 位小數 Y 軸；`FactorWaterfallBars` 升級為「左偏多／右偏空」雙欄零軸布局並標明加權貢獻與原始單項分。
   - 升級 `RELEASE_VERSION = "3.4.0"`、`SW_CACHE_VERSION = "twmi-pwa-v3.4"`、`SWR_PREFIX = "twmi_swr_v9:"`，確保正式站瀏覽器立即清除舊版快取。
2. **首頁 `/`（13 項全數修復）與 AI 預測頁 `/forecast`（8 項全數修復）**：
   - 首頁「市場總覽」改為左 42% 報價與四小卡＋右 58% 滿寬紅漲綠跌趨勢圖；修復 `00631L 元大台灣50正 2` 孤字斷行、`2,195.00` 千分位、`S&P 500 7,301.30` 雙位小數、板塊熱力圖 2×3 滿版明暗階梯、自選股第 6 格 `+ 新增自選股` 虛線卡、整理態中性琥珀徽章與投資組合空白半透明預覽。
   - `/forecast` 收合頂部快照說明、消除半屏 3 次重複的 `93.50 (+0.38%)`、略偏多改暖琥珀徽章、對照表頂部新增「AI 本次預估中位報酬」並處理費半敏感度 0 值顯示。
3. **財經情報 `/intelligence`（14 項全數修復，含後端讀取層即時淨化）**：
   - 後端 `GET /events/propagation` 與 `GET /intelligence/feed` 對既有資料庫紀錄即時執行淨化：最新時間倒序排列、過濾過期除權息日曆與 `【測試】` 雜訊、去除標題媒體後綴、去重重複新聞、修正「長榮航 (`2618`)／澄清公告 (`NEUTRAL`)／聯準會緊縮 (`BEARISH`)／IKKA-KY 獨立重訊」錯配。
   - 前端上段傳導卡移除重複紫色 ETF 標籤海，改為頁頂單一總覽列＋4 層精簡卡（左下 `波及：0050 等 N 檔` Hover 權重）；日曆補齊 `‹ ›` 捲動鈕與右側漸層遮罩；多空圓環改為台股紅綠雙色環；美股代號（如 `NVDA`）改導向 `/global`。
4. **個股研究 `/stock/[symbol]`（14 項全數修復）與市場總覽 `/global`（12 項全數修復）**：
   - 個股研究新增「總覽・K線與預估／法人籌碼與相對強弱／體質評估與對帳時間軸」三子分頁，並將完整八因子留給 `/forecast`；消除 4 次重複報價與複製貼上歸因；隱藏空值欄位（`公開週報同步中`、`>400張 —%`）；三大法人柱狀圖導入開根號防壓扁比例、Y 軸刻度與整數張數；補齊 MA240 偏離度條與 HV20 高波動標籤。
   - 市場總覽對齊頁頂與 60D 圖表之 TSM ADR 即時溢價率；第 5 風險柱更名為「未來7日重點事件」並調降例行 ETF 除息風險權重；移除首屏 `Purged Walk-Forward` 回測塊（移至 `/verification` 方法論附錄）並改為「跨市傳導速覽＋國際／台股事件雙頁籤」；無成交量指數自動停用反灰「量能／支撐壓力」按鈕；報價卡補齊 `%` 單位、2 位小數、對稱網格與 5 日微型走勢線；右側 60D 圖補齊 Y 軸、淡格線與平價灰虛線。
5. **模型驗證 `/verification`（14 項全數修復）與投資組合 `/dividend`（8 項全數修復）**：
   - 模型驗證公開帳本補齊 `已對帳 + 待到期 + 待補收盤價 + 休市非適用盤中子期限 = 總鎖定快照` 100% 精確算式與盤中子期限 pill；將 `P10–P90 實際涵蓋率` 調為首張核心卡；`EdgeLeaderboard` 補上均線基準與選中框高亮；期限與視窗按鈕加前綴與分隔線；中段改 `3 × 2` 寬卡；下段走勢圖補齊 X 軸日期、高對比中心線與超界紅點標記，連動下方 6 張中文失準復盤卡。
   - 投資組合將底部常駐「跨裝置加密同步」收進右上角白話彈窗；空白態統一 4 卡灰調、消除表單右側空洞、補上台灣券商 CSV 支援說明與範例檔下載、鋪上半透明風控預覽與利益導向文案；有持股／示範態頂部自動呈現「大盤回檔 -5% 預估回撤」與「ETF 穿透台積電實際總曝險 %」。

### 2. 測試與驗收證據
- 後端 `pytest`：**68 / 68 全數通過**。
- 前端 `tsc --noEmit`、`npm run lint`、`next build`（27 路由）：**0 錯誤、0 警告**。
- 額外營運成本：**NT$ 0 / USD $0.00**。

---

## 階段紀錄：v4.8（Release 3.5.0）｜機構級三層景深 Design Tokens、圖表座標碰撞避讓與手機版防過載最佳化（2026-12-21）

### 1. 本次完成的內容與實際改善
1. **三層深色景深與克制色票系統（`globals.css`、`V3Primitives.tsx`）**：
   - 套用 `--bg-canvas: #070B14`、`--bg-surface: #0D1424`、`--bg-elevated: #131D33`、`--border-subtle: rgba(255,255,255,0.07)` 與卡片頂緣 `inset 0 1px 0 rgba(255,255,255,0.04)` 微高光。
   - 台股金融語意降飽和耐看化：偏多 `#F43F5E`、偏空 `#10B981`、整理／中度留意 `#F59E0B`、預測扇形 `#818CF8`（填滿透明度收斂至 12%–18%）、品牌強調 `#2DD4BF`（每屏最多 1 顆主 CTA，選中分頁統一採 `bg-teal-400/12 text-teal-300 border-teal-400/30` 微透光風）。
2. **全站圖表座標安全感與標籤碰撞避讓（`CandlestickMaChart.tsx`、`ForecastConeChart.tsx`、`DualSmoothCurveChart.tsx`、`DualFlowBarChart.tsx`）**：
   - K 線右上角指標開關改為 `bg-white/[0.08]` 微透光＋6px 狀態圓點（無量指數如 `^SOX` 自動 `opacity-40 pointer-events-none`），`MA60` 改淡霧紫虛線區隔。
   - 全站折線／面積／扇形／柱狀圖統一繪製 3–4 條 `rgba(148,163,184,0.10)` 水平虛線格線（隱藏垂直格線）、`11px #64748B tabular-nums` Y 軸刻度、X 軸起迄與中間 2 個等距日期節點，面積漸層上限收斂至 `0.18 -> 0.00`。
   - `ForecastConeChart` 實作 `< 16px` Y 軸刻度碰撞避讓與右側中位價折線引出；八因子雙向條鋪設 `bg-white/[0.04]` 滿版底軌與 `w-px bg-white/20` 貫穿零軸線。
3. **七大頁面最後一哩路精修與「手機版防過載」漸進式展開**：
   - **首頁 `/`**：熱力圖升級 4 階明暗色梯、自選股第 6 格 `border-dashed border-white/15`、投資組合空白鋪設 `opacity-25 blur-[2px]` SVG 預覽；手機版自選精簡顯示前 4 檔＋管理入口，底部工具列隱藏次要長副標。
   - **市場總覽 `/global`**：美股半導體收斂為 8 張對稱網格並附 `48×18px` 5 日 Sparkline；手機版預設收合 5 大風險分項指標，並將 3 組報價改為單組切換頁籤（避免連滑 18 張卡片才看到主圖）。
   - **個股研究 `/stock/[symbol]`**：ETF 體質卡補上「前三大核心成分佔比條」、`RSI(14)` 補 `30 / 70` 細刻度、拆股改中性細邊框標籤、總分改紅綠正負語意；手機版預設保留一句話歸因結論並將 4 張明細卡收合。
   - **AI 預測 `/forecast`**：快照機制說明補上 `×` 關閉鈕；手機／平板預設收合右側 11 列基準與風險參數表，並於八因子提供「展開全部面向」開關。
   - **投資組合 `/dividend`**：手機版 6 子分頁改單行橫向滑動膠囊（不折成三排佔屏），空白卡鋪設模糊風控預覽。
   - **財經情報 `/intelligence`**：日曆右側漸層遮罩對齊 `from-[#0D1424]`；手機版上段預設顯示前 2 則傳導卡、下段預設顯示 6 則並提供「展開更多情報」分批載入。
   - **模型驗證 `/verification`**：調細 `SHA-256` 字重（`font-medium tracking-wide`）、選中標的卡套用 `ring-1 ring-teal-400/50 bg-teal-400/[0.06]`、主圖加粗預估中心線並打上 `#F43F5E` 超界紅點；手機版預設顯示前 3 筆失準案例並可展開其餘案例。
