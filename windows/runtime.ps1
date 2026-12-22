$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$bundled=Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies'
if(!(Get-Command node.exe -ErrorAction SilentlyContinue)){
    $nodeDir=Join-Path $bundled 'node\bin'
    if(!(Test-Path -LiteralPath (Join-Path $nodeDir 'node.exe'))){
        $nodeDir=Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin' } | Where-Object {Test-Path -LiteralPath (Join-Path $_ 'node.exe')}|Select-Object -First 1
    }
    if($nodeDir){$env:Path=$nodeDir+';'+$env:Path}
}
if(!(Get-Command pwsh.exe -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath (Join-Path $bundled 'native\powershell\pwsh.exe'))){
    $env:Path=(Join-Path $bundled 'native\powershell')+';'+$env:Path
}
if(-not (Get-Command codex.exe -ErrorAction SilentlyContinue)){
    $app=Get-AppxPackage -Name 'OpenAI.Codex' | Select-Object -First 1
    $cli=Join-Path $app.InstallLocation 'app\resources'
    if(!(Test-Path -LiteralPath (Join-Path $cli 'codex.exe'))){throw 'Open the Codex desktop app and sign in first.'}
    $env:Path=$cli+';'+$env:Path
}
if(-not (Get-Command pwsh.exe -ErrorAction SilentlyContinue)){
    $powershellDir=Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\native\powershell' } | Where-Object {Test-Path -LiteralPath (Join-Path $_ 'pwsh.exe')}|Select-Object -First 1
    if(!$powershellDir){throw 'The PowerShell 7 runtime is unavailable.'}
    $env:Path=$powershellDir+';'+$env:Path
}

$node=(Get-Command node.exe -CommandType Application -ErrorAction Stop|Select-Object -First 1).Source
$codex=(Get-Command codex.exe -CommandType Application -ErrorAction Stop|Select-Object -First 1).Source
$pwsh=(Get-Command pwsh.exe -CommandType Application -ErrorAction Stop|Select-Object -First 1).Source
if(!$node -or !$codex -or !$pwsh){throw 'Missing runtime'}
[Console]::Write((@{node=$node;codex=$codex;pwsh=$pwsh}|ConvertTo-Json -Compress))
