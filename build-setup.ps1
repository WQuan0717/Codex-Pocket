param([string]$Python)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
if(!$Python){
    $Python=Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
    if(!(Test-Path -LiteralPath $Python)){$Python='python.exe'}
}
$out=Join-Path $PWD ('build\setup-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path $out
$version=([version](Get-Item -LiteralPath 'Codex Pocket.exe').VersionInfo.FileVersion).ToString(3)
& $Python -W ignore::DeprecationWarning installer\build_msi.py $out $version
if($LASTEXITCODE){throw 'MSI creation failed. Use a Windows CPython 3.12 interpreter with msilib.'}
$compiler=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$exe=Join-Path $out "Codex-Pocket-Setup-$version.exe"
$msi=Join-Path $out "Codex-Pocket-$version.msi"
$test=Join-Path $out "SetupTests.exe"
$hash=(Get-FileHash -LiteralPath $msi).Hash.ToLowerInvariant()
[IO.File]::WriteAllText("$out\Product.cs",[IO.File]::ReadAllText("$out\Product.cs.in").Replace('@HASH@',$hash))
$flags=@('/nologo','/platform:anycpu','/codepage:65001','/optimize+','/win32manifest:installer\setup.manifest','/win32icon:build\tray\pocket.ico',"/resource:$msi,Pocket.msi",'/r:System.Drawing.dll','/r:System.Windows.Forms.dll','/r:Microsoft.CSharp.dll','installer\Setup.cs','tray\Art.cs','tray\Startup.cs',"$out\Product.cs")
$flags+='installer\FolderPicker.cs'
& $compiler /target:winexe "/out:$exe" @flags
if($LASTEXITCODE){throw "Setup compilation failed"}
& $compiler /target:exe /define:TEST /main:Pocket.SetupTests "/out:$test" @flags tests\SetupTests.cs
if($LASTEXITCODE){throw "Test compilation failed"}
& $test $out $exe
if($LASTEXITCODE){throw "Setup UI checks failed"}
& (Join-Path $PSScriptRoot 'tests\Verify-Setup.ps1') -OutputFolder $out
$target=Join-Path $PSScriptRoot ('dist\'+[IO.Path]::GetFileName($exe))
Copy-Item -LiteralPath $exe -Destination $target -Force
$digest=(Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant()
Set-Content -Encoding ascii -LiteralPath ($target+'.sha256') -Value ($digest+'  '+[IO.Path]::GetFileName($target))
[IO.File]::WriteAllText((Join-Path $PWD 'build\last-setup'),$out)
Write-Host "$target  $digest"
