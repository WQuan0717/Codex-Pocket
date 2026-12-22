@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
echo 将备份当前用户的 Codex 配置，登记并信任本目录中的本地提问助手。
echo 它只接收普通选择题。请先退出正在运行的 Pocket 托盘。
choice /C YN /N /M "确认启用请按 Y，取消请按 N  "
if errorlevel 2 exit /b 0
node.exe "windows\ask-setup.mjs" --enable
if errorlevel 1 (
  echo 未成功启用，请查看上面的提示。
  pause
  exit /b 1
)
echo 已启用。请在手机的「设备」页开启「手机提问直答」，已有的桌面任务请先正常完成。
echo 如果桌面版未加载新设置，请在任务结束后重新打开 Codex。
start "" "%~dp0Codex Pocket.exe"
pause
