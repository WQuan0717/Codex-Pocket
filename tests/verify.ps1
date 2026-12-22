param([Parameter(Mandatory)][guid]$Thread,[Parameter(Mandatory)][ValidatePattern('^P[0-9]{6}$')][string]$Prefix)
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$tools=& (Join-Path $PWD 'scripts\AndroidTools.ps1')
$jdk="$tools\jdk-17.0.21.1+2\bin"
$libs="$tools\json.jar;$tools\zxing.jar"
$null=New-Item -Type Directory build\tests -Force
& "$jdk\javac.exe" -encoding UTF-8 --release 8 -classpath $libs -d build\tests app\src\main\java\top\wquan0717\codexpocket\Transport.java app\src\main\java\top\wquan0717\codexpocket\Relay.java tests\PhoneTest.java
if($LASTEXITCODE){exit 1}
$label="F$(Get-Random -Minimum 100000 -Maximum 1000000)"
node tests\e2e.mjs $Thread.ToString() $label "$Prefix-$label" "$jdk\java.exe" "build\tests;$libs"
exit $LASTEXITCODE
