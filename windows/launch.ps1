$ErrorActionPreference='Stop'
Start-Process -FilePath (Join-Path (Split-Path -Parent $PSScriptRoot) 'Codex Pocket.exe') -WindowStyle Hidden
