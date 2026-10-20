@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
echo 旧版手机版局域网启动入口已停用。
echo 新版请双击“启动服务器版.bat”，并访问终端显示的本机地址。
echo 手机与电脑共用正式部署后的 HTTPS 地址，不需要单独的手机版文件。
echo 旧记录恢复请查看 docs\旧版与数据恢复说明.md；本脚本不会修改旧数据。
pause
