@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  低空清剿 · STDU LOW-ALTITUDE PURGE
echo  启动后请在浏览器打开: http://127.0.0.1:8787/
echo  需要停止服务器时按 Ctrl+C。
echo.
node server.mjs
pause
