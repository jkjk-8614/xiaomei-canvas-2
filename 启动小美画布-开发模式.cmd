@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
echo 正在启动 小美画布 (Next · Tauri 2)...
call npx.cmd tauri dev --no-watch
pause
