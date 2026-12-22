$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$tools=& (Join-Path $PWD 'scripts\AndroidTools.ps1')
$jdk="$tools\jdk-17.0.21.1+2\bin"
$dest='build\relay-tests'
$null=New-Item -Type Directory $dest -Force
if(!(Test-Path "$dest\localhost.p12")){
 & "$jdk\keytool.exe" -genkeypair -storetype PKCS12 -keystore "$dest\localhost.p12" -storepass local-test-only -alias localhost -keyalg RSA -keysize 2048 -validity 120 -dname CN=localhost -ext SAN=dns:localhost
 if($LASTEXITCODE){exit 1}
}
$src='app\src\main\java\top\wquan0717\codexpocket'
& "$jdk\javac.exe" -encoding UTF-8 --release 8 -classpath "$tools\json.jar" -d $dest "$src\Transport.java" "$src\Relay.java" "$src\DownloadStream.java" tests\DownloadStreamTest.java tests\RelayTest.java
if($LASTEXITCODE){exit 1}
& "$jdk\java.exe" -cp "$dest;$tools\json.jar" top.wquan0717.codexpocket.DownloadStreamTest
if($LASTEXITCODE){exit 1}
node tests\relay.mjs "$jdk\java.exe" "$dest;$tools\json.jar"
exit $LASTEXITCODE
