@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ================================================================
echo   TW Market Intelligence VNext - 換新電腦一鍵安裝與啟動腳本
echo   (免調整 PowerShell 權限，自動建立環境、初始化資料庫並啟動)
echo ================================================================

if not exist "backend\.venv\Scripts\python.exe" (
    echo [1/4] 首次在新電腦執行：正在建立 Python 虛擬環境...
    python -m venv backend\.venv
    backend\.venv\Scripts\python.exe -m pip install --upgrade pip
    backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
) else (
    echo [1/4] Python 虛擬環境已就緒。
)

if not exist "frontend\node_modules" (
    echo [2/4] 首次在新電腦執行：正在安裝前端套件...
    pushd frontend
    call npm.cmd install
    popd
) else (
    echo [2/4] 前端套件已就緒。
)

echo [3/4] 正在編譯正式版前端介面...
pushd frontend
call npm.cmd run build
popd

echo [4/4] 啟動後端 API (:8000 含 24/7 排程器) 與前端網站 (:3000)...
start "TWMI Backend (:8000)" cmd /k "cd /d "%~dp0backend" && .venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1"
timeout /t 3 /nobreak >nul
start "TWMI Frontend (:3000)" cmd /k "cd /d "%~dp0frontend" && npx.cmd next start --hostname 0.0.0.0 --port 3000"

echo.
echo 啟動完成！請開啟瀏覽器前往 http://localhost:3000
echo 提示：正式公開站由 GitHub + Render + Vercel 雲端獨立運作，本機可隨時關機或更換。
pause
