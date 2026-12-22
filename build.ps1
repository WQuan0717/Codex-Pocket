param([string]$ExistingSigningDirectory,[switch]$SideBySide)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$tools=& (Join-Path $PSScriptRoot 'scripts\AndroidTools.ps1')
$jdk = "$tools\jdk-17.0.21.1+2\bin"
$bt = "$tools\android-15"
$api = "$tools\android-35\android.jar"
$src = "$PSScriptRoot\app\src\main"
$out = "$PSScriptRoot\build\$(Get-Date -Format yyyyMMdd-HHmmss)"
$private = "$PSScriptRoot\.private"
if($ExistingSigningDirectory){
    $private=(Resolve-Path -LiteralPath $ExistingSigningDirectory).Path
    if(!(Test-Path -LiteralPath "$private\pocket.dpapi") -or !(Test-Path -LiteralPath "$private\pocket-sign.p12")){throw 'Original signing material missing.'}
}
$version=([xml](Get-Content -LiteralPath "$src\AndroidManifest.xml" -Raw -Encoding UTF8)).manifest.versionName
if ($version -notmatch '^\d+\.\d+\.\d+$') {throw 'Invalid Android version.'}
$target = "$PSScriptRoot\dist\Codex-Pocket-$version.apk"
if($SideBySide){$target = "$PSScriptRoot\dist\Codex-Pocket-$version-Parallel.apk"}
function Invoke-PocketTool {
    param([string]$FileName,[string[]]$ToolArgs)
    & $FileName @ToolArgs
    if ($LASTEXITCODE -ne 0) {throw "Error running $FileName. Exit code $LASTEXITCODE"}
}
function Invoke-PocketJava {Invoke-PocketTool "$jdk\java.exe" $args}
New-Item -Path "$out\generated","$out\classes","$out\dex","dist",$private -ItemType Directory -Force | Out-Null
Invoke-PocketTool "$bt\aapt2.exe" @('compile','--dir',"$src\res",'-o',"$out\res.zip")
$manifest="$src\AndroidManifest.xml"
if($SideBySide){
    $data=[IO.File]::ReadAllText($manifest).Replace('android:name=".','android:name="top.wquan0717.codexpocket.').Replace('package="top.wquan0717.codexpocket"','package="top.wquan0717.codexpocket.parallel"').Replace('android:label="Codex Pocket"','android:label="Pocket 1.1"')
    $manifest="$out\AndroidManifest.xml"
    [IO.File]::WriteAllText($manifest,$data,[Text.UTF8Encoding]::new($false))
}
Invoke-PocketTool "$bt\aapt2.exe" @('link','--custom-package','top.wquan0717.codexpocket','--java',"$out\generated",'-I',$api,'--manifest',$manifest,'-o',"$out\unsigned.apk","$out\res.zip")
$files = (Get-ChildItem -Path "$src\java","$out\generated" -Filter '*.java' -Recurse -File).FullName
Invoke-PocketTool "$jdk\javac.exe" (@('-encoding','UTF-8','--release','8','-g:none','-classpath',"$api;$tools\zxing.jar",'-d',"$out\classes") + $files)
Invoke-PocketTool "$jdk\jar.exe" @('cf',"$out\app.jar",'-C',"$out\classes",'.')
Invoke-PocketJava -cp "$bt\lib\d8.jar" com.android.tools.r8.D8 --release --min-api 28 --lib $api --output "$out\dex" "$out\app.jar" "$tools\zxing.jar"
Invoke-PocketTool "$jdk\jar.exe" @('uf',"$out\unsigned.apk",'-C',"$out\dex",'classes.dex','-C',$src,'assets')
# The Windows aapt2 build emits backslashes under nested assets. Package
# these via jar and check Android's exact lookup paths before signing.
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Compression.ZipFile]::OpenRead("$out\unsigned.apk")
try{
    foreach($file in (Get-ChildItem -LiteralPath "$src\assets" -Recurse -File)){
        $name=$file.FullName.Substring($src.Length+1).Replace('\','/')
        $entry=$archive.GetEntry($name)
        if(!$entry -or $entry.Length -ne $file.Length){throw "Missing APK resource $name"}
        $stream=$entry.Open()
        try{
            if((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath $file.FullName).Hash){throw "Bad asset $name"}
        }finally{$stream.Dispose()}
    }
}finally{$archive.Dispose()}
Invoke-PocketTool "$bt\zipalign.exe" @('-f','4',"$out\unsigned.apk","$out\aligned.apk")
Add-Type -AssemblyName System.Security
$keyfile="$private\pocket-sign.p12"
$sealed="$private\pocket.dpapi"
if ((Test-Path "$PSScriptRoot\dist\Codex-Pocket-*.apk") -and (!(Test-Path $keyfile) -or !(Test-Path $sealed))) { throw 'Original signing material is required for upgrades.' }
if(!(Test-Path -LiteralPath $sealed)){
    if((Test-Path -LiteralPath $keyfile) -or (Test-Path -LiteralPath $target)){throw 'Signing key incomplete. Restore original signing material.'}
    $rnd=[byte[]]::new(32)
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($rnd)
    [IO.File]::WriteAllBytes($sealed,[Security.Cryptography.ProtectedData]::Protect($rnd,$null,'CurrentUser'))
}
try {
    $env:POCKET_SIGN_TEMP=[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($sealed),$null,'CurrentUser'))
    if(!(Test-Path -LiteralPath $keyfile)){
        if(Test-Path -LiteralPath $target){throw 'Original signing key missing.'}
        Invoke-PocketTool "$jdk\keytool.exe" @('-genkeypair','-storetype','PKCS12','-keystore',$keyfile,'-storepass:env','POCKET_SIGN_TEMP','-alias','codexpocket','-keyalg','RSA','-keysize','3072','-validity','10000','-dname','CN=Codex Pocket Local Release')
    }
    Invoke-PocketJava -jar "$bt\lib\apksigner.jar" sign --ks $keyfile --ks-pass env:POCKET_SIGN_TEMP --ks-key-alias codexpocket --v4-signing-enabled false --out "$out\release.apk" "$out\aligned.apk"
}finally {Remove-Item Env:\POCKET_SIGN_TEMP -ErrorAction SilentlyContinue}
Invoke-PocketJava -jar "$bt\lib\apksigner.jar" verify --verbose --print-certs "$out\release.apk"
Invoke-PocketTool "$bt\zipalign.exe" @('-c','4',"$out\release.apk")
Copy-Item -LiteralPath "$out\release.apk" -Destination $target -Force
$hash=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -Path "$target.sha256" -Value ($hash+'  '+[IO.Path]::GetFileName($target)) -Encoding ascii
Write-Output "$target  $hash"
