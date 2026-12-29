$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
Add-Type -AssemblyName System.IO.Compression.FileSystem
$null=New-Item -ItemType Directory -Path 'dist','build' -Force
$files=@('Codex Pocket.exe','使用说明.md','启用提问助手.cmd','停用提问助手.cmd','docs\manager-1.3.png','docs\markdown-preview.png','docs\reader-night.png')
$files+=Get-ChildItem windows -File|Where-Object {$_.Name -eq 'package.json' -or ($_.Name -ne 'storage.mjs' -and $_.Extension -in '.mjs','.html','.ps1')}|ForEach-Object{'windows\'+$_.Name}
# Include the QR library and its two runtime dependencies, without CLI-only packages.
foreach($dependency in 'qrcode','pngjs','dijkstrajs'){
 $root=Join-Path 'windows\node_modules' $dependency
 if(!(Test-Path -LiteralPath "$root\package.json")){throw 'Missing QR dependencies. Run npm ci --prefix windows --ignore-scripts.'}
 $files+=Get-ChildItem -LiteralPath $root -File -Recurse|ForEach-Object{$_.FullName.Substring($PSScriptRoot.Length+1)}|Where-Object {$_ -match '\\(lib\\.*\.js|package\.json|dijkstra\.js|license(\.md)?)$'}
}
$version=([version](Get-Item -LiteralPath 'Codex Pocket.exe').VersionInfo.FileVersion).ToString(3)
$target=Join-Path $PSScriptRoot "dist\Codex-Pocket-Windows-$version.zip"
$temp=Join-Path $PSScriptRoot ('build\pack-'+[guid]::NewGuid().ToString('N')+'.zip')
$zip=[IO.Compression.ZipFile]::Open($temp,'Create')
try{
 foreach($file in $files){
  $inside=$file.Replace('dist\','').Replace('\','/')
  if($inside -match 'private|dpapi|\.p12|\.pfx|\.log|devices\.json'){throw 'Unexpected file'}
  $null=[IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $PWD $file),$inside)
 }
}finally{$zip.Dispose()}
Copy-Item -LiteralPath $temp -Destination $target -Force
$sum=(Get-FileHash $target).Hash.ToLowerInvariant()
Set-Content -LiteralPath ($target+'.sha256') -Encoding ascii -Value ($sum+'  '+[IO.Path]::GetFileName($target))
Write-Host ($files.Count.ToString()+' files. SHA-256 '+$sum)
