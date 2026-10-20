@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
if not exist ".venv-server\Scripts\python.exe" (
  echo 请先按 README.md 的本地运行步骤创建 .venv-server 并安装依赖。
  pause
  exit /b 1
)
".venv-server\Scripts\python.exe" tools\run_local.py
if errorlevel 1 (
  echo 启动失败，请查看上方错误。端口占用时可按 README 更换端口。
  pause
)
