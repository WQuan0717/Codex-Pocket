$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$compiler=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$out=Join-Path $PSScriptRoot 'build\tray'
$null=New-Item -ItemType Directory -Path $out -Force
& $compiler /nologo /codepage:65001 /target:exe /r:System.Drawing.dll "/out:$out\IconBuilder.exe" tray\Art.cs tray\BuildIcon.cs
if($LASTEXITCODE){throw 'Icon build failed'}
& "$out\IconBuilder.exe" "$out\pocket.ico"
if($LASTEXITCODE){throw 'Icon creation failed'}
$refs=@('/r:System.Drawing.dll','/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll','/r:Microsoft.CSharp.dll')
$files=@('tray\Art.cs','tray\Menu.cs','tray\Startup.cs','tray\Tray.cs')
& $compiler /nologo /codepage:65001 /target:winexe /platform:anycpu /optimize+ "/win32icon:$out\pocket.ico" "/out:$out\Codex Pocket.exe" @refs @files
if($LASTEXITCODE){throw 'Tray compilation failed'}
if(Test-Path -LiteralPath 'tests\TrayTests.cs'){
    & $compiler /nologo /codepage:65001 /target:exe /main:Pocket.Tests "/out:$out\TrayTests.exe" @refs @files tests\TrayTests.cs
    if($LASTEXITCODE){throw 'Tray test compilation failed'}
    & "$out\TrayTests.exe" $out
    if($LASTEXITCODE){throw 'Tray checks failed'}
}
Copy-Item -LiteralPath "$out\Codex Pocket.exe" -Destination (Join-Path $PSScriptRoot 'Codex Pocket.exe') -Force
Get-FileHash -LiteralPath "$PSScriptRoot\Codex Pocket.exe" -Algorithm SHA256 | Select-Object -ExpandProperty Hash
