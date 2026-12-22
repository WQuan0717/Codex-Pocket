@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
echo 仅在设置没有其他更改时恢复启用前的配置。
node.exe "windows\ask-setup.mjs" --disable
if errorlevel 1 (
  echo 自动恢复未完成。请保留新配置，在 Codex 的 /hooks 中停用 Pocket 助手。
) else (
  echo 已停用。任务结束后重新打开 Codex 和 Pocket 托盘即可。
)
pause
