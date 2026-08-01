@echo off
chcp 65001 >nul
title 自由泳打腿计数器 - 手机版服务
setlocal enabledelayedexpansion
cd /d "%~dp0手机版"

echo.
echo  ======================================================
echo   🏊 自由泳打腿计数器 - 局域网服务
echo  ======================================================
echo.

rem 找一个空闲端口（8000 起，最多试到 8003）
set "PORT=8000"
:portloop
netstat -ano | findstr /c:":!PORT! " | findstr /i "LISTENING" >nul 2>&1
if not errorlevel 1 (
  set /a PORT+=1
  if !PORT! geq 8004 goto busy
  goto portloop
)

rem 自动获取电脑局域网 IP（取 ipconfig 最后一个 IPv4，并去掉首尾空格）
set "IP="
for /f "tokens=2 delims=:" %%i in ('ipconfig ^| findstr /i "IPv4"') do set "IP=%%i"
if defined IP for /l %%a in (1,1,30) do if "!IP:~0,1!"==" " set "IP=!IP:~1!"
if not defined IP set "IP=?(请运行 ipconfig 查看)"

echo   手机访问地址:  http://!IP!:!PORT!/
echo   电脑本机访问:  http://localhost:!PORT!/
echo.
echo   电脑所有 IPv4 地址（若上面的地址连不上，请用 Wi-Fi 对应的那个）：
ipconfig | findstr /i "IPv4"
echo.
echo   使用方法:
echo   1. 手机连上和电脑同一个 Wi-Fi
echo   2. 手机浏览器(Chrome/自带浏览器)打开上面的手机访问地址
echo   3. 若 Windows 弹出防火墙提示, 请选"允许访问"
echo   4. 用完按 Ctrl+C 停止服务
echo   注意: 服务运行时不要关闭本窗口
echo  ======================================================
echo.
python -m http.server !PORT! --bind 0.0.0.0
echo.
echo 服务已停止。
pause
goto :eof

:busy
echo 端口 8000-8003 都被占用，请关闭占用端口的程序后重试。
pause
