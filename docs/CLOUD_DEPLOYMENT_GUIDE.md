# TW Market Intelligence — 雲端架設與跨裝置網址瀏覽指南 (Cloud & Multi-Device Guide)

本系統依照第 18 節雲端部署架構設計，支援**多裝置（手機、平板、外部電腦）直接輸入 HTTPS 網址瀏覽**，並確保關閉瀏覽器後，後端 24/7 每小時排程與不可變預測帳本仍持續獨立運作。

---

## 方案 A｜立即可用：Cloudflare HTTPS 加密雲端通道 + 區網多裝置直連（$0 免註冊）

為讓您現在立刻就能在手機、平板或外部網路開啟本系統，專案已內建啟動雙通道：

1. **全球跨網段公開 HTTPS 網址 (`https://*.trycloudflare.com`)**：
   - 透過 Cloudflare 官方 `cloudflared` 安全加密通道，將 Next.js (`0.0.0.0:3000`) 映射為全球可連線的 HTTPS 網址。
   - 由於 `frontend/next.config.ts` 已設定 `/api/v1/:path*` 反向代理至後端 `127.0.0.1:8000`，**單一 HTTPS 網址即可同時載入前端動態圖表與後端即時資料庫 API，完全無跨域 (CORS) 阻擋，也不暴露本機資料庫連接埠**。
2. **同一 Wi-Fi 區網多裝置網址 (`http://<您的區網IP>:3000`)**：
   - 手機或平板連上同一台路由器 Wi-Fi 時，直接輸入區網網址即可毫秒級開啟。

> **重啟指令（若未來重開機後想再次開啟公開 HTTPS 網址）**：
> ```powershell
> .\bin\cloudflared.exe tunnel --url http://localhost:3000
> ```

---

## 方案 B｜永久雲端託管架構：Vercel / Cloudflare（前端）+ Render / Railway / Cloud VPS（24/7 後端與資料庫）

### 為什麼不能只放純靜態空間（如 GitHub Pages）？
依照系統規格第 18 節：
- 純靜態網站無法在無人開啟網頁時執行 **24/7 Python 每小時 14 步分析排程 (`APScheduler`)**，也無法持久化保存 **SQLite WAL 不可變預測帳本 (`prediction_snapshots`) 與熱備份**。
- 因此正式雲端架構採**前後端分離代理**：

| 層級 | 推薦雲端平台 | 設定重點 |
|---|---|---|
| **前端網頁層 (`frontend/`)** | **Vercel** 或 **Cloudflare Pages** | Root Directory 設為 `frontend`，設定環境變數 `BACKEND_API_ORIGIN=https://<您的後端雲端網址>`（勿加結尾斜線）。部署後即可獲得永久固定網址（如 `https://tw-market-intelligence.vercel.app`）。 |
| **24/7 後端與排程層 (`backend/`)** | **Render** (`render.yaml`) / **Railway** (`railway.json`) / **Docker VPS** (`docker-compose.yml`) | 專案根目錄已附上一鍵部署藍圖 `render.yaml`、`railway.json` 與 `docker-compose.yml`。啟動指令固定 `--workers 1`，確保 `APScheduler` 單例鎖定不重複觸發，並掛載 Persistent Disk 保存 `/data/twmi.db` 與 `/data/backups/`。 |

### 一鍵容器化部署（任何雲端 VPS：GCP / AWS / DigitalOcean / Hetzner）
```bash
docker compose up -d --build
```
執行後，`twmi-backend`（含 24/7 整點排程與自動熱備份）與 `twmi-frontend` 將設為 `unless-stopped` 常駐服務，全天候獨立運作。


---

## 方案 C｜脫離本機永久運作 ＆ 換新電腦一鍵接手指南

### 1. 本機完全不作為永久終端（關機／換電腦皆不影響公開網站）
- 您的正式網站由 **GitHub (`elasuewu-a11yw/tw-market-intelligence`) + Render（Python 後端與排程）+ Vercel（Next.js 前端）** 全雲端獨立運作。
- 儲存庫已內建 `.github/workflows/cloud-hourly-keepalive.yml`：
  - 只要在 GitHub 專案 **Settings → Secrets and variables → Actions → Variables** 新增變數 `RENDER_BACKEND_URL`（填入您的 Render 後端網址，例如 `https://tw-market-intelligence-api.onrender.com`），GitHub Actions 每小時整點後會自動喚醒 Render 並觸發冪等 14 步排程（自動補齊收盤日 K 線、60 分 K、三大法人籌碼、新快照與到期對帳），**即使您目前的電腦關機或淘汰也 100% 持續自動更新**。
  - 若希望 Render 重啟時也不重建 SQLite，可在 Render 設定環境變數 `TWMI_DATABASE_URL` 指向免費雲端 PostgreSQL（如 Neon / Supabase）。

### 2. 未來換新電腦如何 1 分鐘接手開發或本機執行？
1. 在新電腦安裝好 Git、Python 3.11+ 與 Node.js 20+。
2. 執行 `git clone https://github.com/elasuewu-a11yw/tw-market-intelligence.git`。
3. 直接雙擊專案根目錄的 **`setup-and-start.bat`**（純 `.bat` 批次檔，不會遇到新電腦 PowerShell `.ps1` 執行權限阻擋），即自動完成虛擬環境、套件安裝、前端編譯與啟動。
4. 若有個人自選清單或自訂新增股票，可先在舊瀏覽器「**設定 → 匯出換機設定包 (.json)**」，到新電腦點「**匯入還原設定包**」即可一鍵還原。
