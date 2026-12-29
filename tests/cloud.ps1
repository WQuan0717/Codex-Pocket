param([string]$Python='python',[switch]$Live,[switch]$Staging,[switch]$Custom)
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$tools=& (Join-Path $PWD 'scripts\AndroidTools.ps1')
$jdk="$tools\jdk-17.0.21.1+2\bin"
$dest='build\relay-tests'
$null=New-Item -Type Directory $dest -Force
if(!(Test-Path "$dest\localhost.p12")){
 & "$jdk\keytool.exe" -genkeypair -storetype PKCS12 -keystore "$dest\localhost.p12" -storepass local-test-only -alias localhost -keyalg RSA -keysize 2048 -validity 120 -dname CN=localhost -ext SAN=dns:localhost
 if($LASTEXITCODE){throw 'test certificate'}
}
& "$jdk\keytool.exe" -exportcert -rfc -alias localhost -keystore "$dest\localhost.p12" -storepass local-test-only -file "$dest\ca.pem"
if($LASTEXITCODE){throw 'test CA'}
$src='app\src\main\java\top\wquan0717\codexpocket'
& "$jdk\javac.exe" -encoding UTF-8 --release 8 -classpath "$tools\json.jar" -d $dest "$src\Transport.java" "$src\Relay.java" "$src\SyncSelection.java" tests\CloudPhone.java tests\SyncSelectionTest.java
if($LASTEXITCODE){throw 'java compile'}
& "$jdk\java.exe" -cp "$dest;$tools\json.jar" top.wquan0717.codexpocket.SyncSelectionTest
if($LASTEXITCODE){throw 'sync selection test failed'}
if($Custom -and ($Live -or $Staging)){throw 'Custom test is local only'}
$mode=if($Custom){'custom'}elseif($Live){'live'}elseif($Staging){'stage'}else{'local'}
node tests/cloud.mjs "$jdk\java.exe" "$dest;$tools\json.jar" $Python $mode
if($LASTEXITCODE){throw 'cloud test failed'}
