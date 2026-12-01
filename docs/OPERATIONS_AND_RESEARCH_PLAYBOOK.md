# TW Market Intelligence (v1.0.0) — 長期自動化維運與量化研究迭代手冊 (P12 Playbook)

本手冊供系統長期 24/7 自動化運作、災難備份還原、雲端環境金鑰管理及季度量化模型重審使用。

---

## 一、日常全自動運作機制（零人工介入）

1. **每小時整點 14 步分析管線 (`hourly_14step_analysis`)**：
   - 於每個台灣時間（`Asia/Taipei`）整點 `:00` 自動執行：台股報價／ETF 折溢價 ➔ 國際股市與台積電 ADR ➔ 證交所 MOPS 重訊與新聞去重 ➔ 事件日曆 ➔ 技術指標 ➔ 八大面向評分 ➔ 8 期限價格區間預測 ➔ 無新催化沿用檢查 ➔ 五級買賣建議 ➔ 到期真實行情對帳 ➔ SQLite 線上熱備份。
   - **每日 `12:00` 固定比較基準**：自動標記 `is_noon_benchmark = True`，供長期跨月公平驗證使用。
2. **台股盤中每 3 分鐘報價輪詢 (`intraday_3m_quotes`)**：
   - 僅於台灣證交所開盤時段（週一至週五 `09:00–13:30`，排除國定休市日）自動以單一合併請求更新全部追蹤標的報價與 ETF 即時淨值。

---

## 二、選配環境變數與資安防護（預設免填 \$0 運作）

所有敏感設定皆透過環境變數注入，嚴禁寫入前端程式碼：

| 環境變數名稱 | 預設值 | 用途說明 |
|---|---|---|
| `BACKEND_API_ORIGIN` | `http://127.0.0.1:8000` | 前端（Vercel）反向代理至後端（Render）之網址 |
| `TWMI_DATABASE_URL` | 本機 `sqlite:///.../twmi.db` | 若填入免費 Neon / Supabase PostgreSQL 連線字串，即可跨容器重啟永久保存數年預測帳本 |
| `TWMI_ADMIN_TOKEN` | 未啟用（單人便利模式） | 設定後，手動觸發排程、模型回退與移除自訂股需附帶 `X-Admin-Token` 標頭 |
| `TWMI_MUTATION_RATE_LIMIT_PER_MIN` | `30` | 單一 IP 每分鐘變更／提問請求上限，超過自動回傳 `HTTP 429` |
| `GEMINI_API_KEY` | 未設定（\$0 本地直連模式） | 填入 Google AI Studio 免費層金鑰後，AI 助理自動啟用語意潤飾 |

---

## 三、資料庫線上熱備份與災難還原演練步驟

系統每小時自動於 `backend/data/backups/` 產生原子化線上備份（保留最新 12 份時間戳快照與 `twmi_latest.db`），並可隨時呼叫 `GET /api/v1/system/acceptance` 自動執行 `PRAGMA integrity_check`。

**手動還原指令（當主資料庫損毀或遷移主機時）**：
```powershell
# 1. 先停止後端服務，再將最新驗證無誤之備份覆寫回主資料庫
Copy-Item "backend\data\backups\twmi_latest.db" -Destination "backend\data\twmi.db" -Force
Remove-Item "backend\data\twmi.db-wal","backend\data\twmi.db-shm" -ErrorAction SilentlyContinue
```

---

## 四、持續量化研究與模型晉升準則（季度／半年迭代）

1. **真實樣本累積**：隨著線上不可變帳本（`prediction_snapshots`）持續累積滿 90 日與 180 日真實盤中預測紀錄，前往 `/verification` 切換「網站上線後真實預測紀錄」檢視實際開獎命中率與區間涵蓋率。
2. **模型挑戰賽重審**：前往 `/models` 點擊「重跑無洩漏對決」（或 `POST /api/v1/models/run-contest`）。當歷史樣本由 2 年累積至 3～5 年以上時，若非線性模型（如 `M3_GBM` 或 `M2_REGIME`）全數通過 **7 道統計晉升閘門**（含誤差改善 ≥1.5% 且 Diebold-Mariano `p < 0.10`），系統將自動晉升新模型；若遇市場結構突變表現下滑，隨時可於 `/models` 一鍵按「回退穩健基準」秒級切換回穩健模型。
