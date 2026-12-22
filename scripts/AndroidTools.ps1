# The Android build and the Java integration tests use the same external toolchain.
$base=Split-Path -Parent $PSScriptRoot
$pointer=Join-Path $base '.private\android-tools.txt'
$tools=if($env:POCKET_ANDROID_TOOLS){$env:POCKET_ANDROID_TOOLS}
    elseif(Test-Path -LiteralPath $pointer){[IO.File]::ReadAllText($pointer).Trim()}
    else{Join-Path $base '.tools'}
if(!(Test-Path -LiteralPath (Join-Path $tools 'jdk-17.0.21.1+2\bin\java.exe'))){
    throw 'Set POCKET_ANDROID_TOOLS to the external toolchain folder. See docs/build.md.'
}
(Resolve-Path -LiteralPath $tools).Path
