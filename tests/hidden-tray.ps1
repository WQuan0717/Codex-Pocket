$ErrorActionPreference='Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '..')
if(Get-Process -Name 'Codex Pocket' -ErrorAction SilentlyContinue){throw 'Close the tray before running the isolated executable test.'}
$root=Join-Path $PWD ('build\tray\test-'+[guid]::NewGuid().ToString('N'))
$null=New-Item -ItemType Directory -Path (Join-Path $root 'windows') -Force
$exe=Join-Path $root 'Codex Pocket.exe'
Copy-Item -LiteralPath '.\Codex Pocket.exe' -Destination $exe
Copy-Item -LiteralPath 'windows\runtime.ps1' -Destination (Join-Path $root 'windows\runtime.ps1')
@'
import fs from 'node:fs';
import {createInterface} from 'node:readline';
if(process.stdin.isTTY||process.stdout.isTTY||process.argv[2]!=='--tray')process.exit(99);
if(!fs.existsSync('failed.once')){
 fs.writeFileSync('failed.once',String(process.pid));
 process.exit(6);
}
console.log(JSON.stringify({type:'waiting'}));
setTimeout(()=>{
 console.log(JSON.stringify({type:'ready',url:'http://127.0.0.1:25090/#'+'a'.repeat(43),paired:true,count:4}));
 fs.writeFileSync('online',String(process.pid));
},300);
createInterface({input:process.stdin}).on('close',()=>{fs.writeFileSync('detached','OK');process.exit(0)});
'@|Set-Content -LiteralPath (Join-Path $root 'windows\start.mjs') -Encoding utf8NoBOM
$bare=[Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User')
$env:PATH=[Environment]::ExpandEnvironmentVariables($bare)
$session=Start-Process -FilePath $exe -ArgumentList '--autostart' -WorkingDirectory $root -PassThru -WindowStyle Hidden
try{
    $first=Join-Path $root 'failed.once'
    $out=Join-Path $root 'online'
    $until=(Get-Date).AddSeconds(38)
    while(!(Test-Path -LiteralPath $out) -and (Get-Date) -lt $until){
        if($session.HasExited){throw ('Unexpected application exit '+$session.ExitCode)}
        Start-Sleep -Milliseconds 250
    }
    if(!(Test-Path -LiteralPath $first) -or !(Test-Path -LiteralPath $out)){throw 'Worker startup/recovery failed'}
    $workerId=[int](Get-Content $out)
    $worker=Get-CimInstance -ClassName Win32_Process -Filter ("ProcessId="+$workerId)
    if($worker.ParentProcessId -ne $session.Id -or $worker.Name -ne 'node.exe' -or $worker.CommandLine -notmatch '--tray'){throw 'Worker topology mismatch'}
    if((Get-Process -Id $workerId).MainWindowHandle -ne 0 -or (Get-Process -Id $session.Id).MainWindowHandle -ne 0){throw 'Unexpected window'}
    $second=Start-Process -FilePath $exe -ArgumentList '--autostart' -WorkingDirectory $root -PassThru -WindowStyle Hidden
    if(!$second.WaitForExit(4000) -or $second.ExitCode -ne 0 -or $session.HasExited){throw 'Second instance was not suppressed'}
    Write-Output 'PASS: normal login environment, hidden tray, worker recovery after initial crash, duplicate startup suppressed.'
}finally{
    if(!$session.HasExited -and (Get-Process -Id $session.Id).Path -eq $exe){Stop-Process -Id $session.Id}
}
for($i=0;$i -lt 25 -and !(Test-Path -LiteralPath (Join-Path $root 'detached'));$i++){Start-Sleep -Milliseconds 200}
if(!(Test-Path -LiteralPath (Join-Path $root 'detached'))){throw 'Worker did not exit with owner'}
Write-Output 'PASS: closing the owner tears down its worker pipe.'
