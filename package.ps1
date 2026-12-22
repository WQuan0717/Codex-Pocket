param([string]$Python)
$ErrorActionPreference='Stop'
if(!(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'build\tray\pocket.ico'))){& (Join-Path $PSScriptRoot 'build-tray.ps1')}
& (Join-Path $PSScriptRoot 'package-tray.ps1')
& (Join-Path $PSScriptRoot 'build-setup.ps1') -Python $Python
