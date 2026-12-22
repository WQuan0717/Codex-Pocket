param([Parameter(Mandatory=$true)][string]$OutputFolder)
$ErrorActionPreference='Stop'
$out=(Resolve-Path -LiteralPath $OutputFolder).Path
$build=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\build')).Path
if((Split-Path -Parent $out) -ne $build -or (Split-Path -Leaf $out) -notmatch '^setup-[0-9a-f]{32}$'){throw 'Not a setup build folder'}
$package=Join-Path $out 'extracted.msi'
$wi=New-Object -ComObject WindowsInstaller.Installer
$wi.UILevel=2
function Read-MsiValues($Database,[string]$Sql){
    $v=$Database.OpenView($Sql)
    try{[void]$v.Execute();while($rec=$v.Fetch()){$rec.StringData(1)}}finally{[void]$v.Close()}
}
$db=$wi.OpenDatabase($package,0)
$admin=@(Read-MsiValues $db 'SELECT * FROM `AdminExecuteSequence`')
$allowed=@('CostInitialize','FileCost','CostFinalize','InstallValidate','InstallInitialize','InstallAdminPackage','InstallFiles','InstallFinalize')
if(($admin|Where-Object {$_ -notin $allowed}) -or $admin.Count -ne $allowed.Count){throw 'Unexpected admin extraction actions'}
$registry=@(Read-MsiValues $db 'SELECT `Root` FROM `Registry`')
if(!$registry.Count -or ($registry|Where-Object {$_ -ne '1'})){throw 'Unexpected registry scope'}
$actions=@(Read-MsiValues $db 'SELECT `Action` FROM `InstallExecuteSequence`')
foreach($needed in 'InstallFiles','CreateShortcuts','RegisterProduct','PublishProduct','RemoveShortcuts','RemoveFiles','ClearPocketStartup'){
    if($needed -notin $actions){throw "Missing installation step: $needed"}
}
$shortcuts=@(Read-MsiValues $db 'SELECT `Directory_` FROM `Shortcut`')
if($shortcuts.Count -ne 2 -or 'ProgramMenuFolder' -notin $shortcuts -or 'DesktopFolder' -notin $shortcuts){throw 'Shortcut tables'}
$remove=@(Read-MsiValues $db 'SELECT `FileKey` FROM `RemoveFile` WHERE `FileName` IS NOT NULL')
if($remove.Count){throw 'Installer should remove only its own files and empty folders'}
$selection=@(Read-MsiValues $db 'SELECT `Condition` FROM `InstallExecuteSequence` WHERE `Action`=''PocketSelectFolder''')
$lookup=@(Read-MsiValues $db 'SELECT `Property` FROM `AppSearch` WHERE `Signature_`=''ExistingFolder''')
$savedValue=@(Read-MsiValues $db 'SELECT `Value` FROM `Registry` WHERE `Name`=''InstallDir''')
if($selection.Count -ne 1 -or $lookup[0] -ne 'PocketDir' -or $savedValue[0] -ne '[PocketDir]'){throw 'Missing custom installation folder persistence'}
$customImage=Join-Path $out '软件 测试\extracted-image'
$customPath=Join-Path $customImage 'Programs\Codex Pocket'
foreach($mode in @('default','custom','maintenance')){
  foreach($choice in @('Core','Core,DesktopIcon')){
    $session=$wi.OpenPackage($package,1)
    $session.Property('ADDLOCAL')=$choice
    $expected=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\Codex Pocket'
    if($mode -eq 'custom'){$session.Property('CP_INSTALLDIR')=$customPath;$expected=$customPath}
    if($mode -eq 'maintenance'){$session.Property('PocketDir')=$customPath+'\';$expected=$customPath}
    $selectFolder=$session.EvaluateCondition($selection[0]) -eq 1
    if($selectFolder -ne ($mode -eq 'custom')){throw "Wrong destination selection: $mode"}
    $steps=@('FindRelatedProducts','LaunchConditions')
    if($selectFolder){$steps+='PocketSelectFolder'}
    foreach($step in ($steps+@('CostInitialize','FileCost','CostFinalize','PocketLocation'))){
        if($session.DoAction($step) -ne 1){throw "Cannot plan $step"}
    }
    if($session.Property('ALLUSERS') -or $session.TargetPath('PocketDir').TrimEnd('\') -ne $expected){throw 'Unexpected destination'}
    if($session.Property('ARPINSTALLLOCATION').TrimEnd('\') -ne $expected){throw 'Incorrect location registered for Windows Settings'}
    if($session.Property('ProductLanguage') -ne '2052' -or $session.Property('ProductName') -ne 'Codex Pocket'){throw 'Unexpected product details'}
    if($session.FeatureRequestState('Core') -ne 3 -or (($session.FeatureRequestState('DesktopIcon') -eq 3) -ne $choice.Contains('DesktopIcon'))){throw 'Feature state mismatch'}
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($session)
  }
}
[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($db)
[void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($wi)
Write-Host 'PASS default, custom, maintenance MSI plans, start menu, optional desktop shortcut and removal scope'
# Administrative extraction only. Do not execute the client installation sequence.
foreach($image in @((Join-Path $out "extracted-image"),$customImage)){
    $log=$image+'.log'
    $package=Join-Path $out 'extracted.msi'
    if(Test-Path -LiteralPath $image){throw 'A new output directory is required'}
    $proc=Start-Process -FilePath "$env:SystemRoot\System32\msiexec.exe" -ArgumentList ('/a "'+$package+'" TARGETDIR="'+$image+'" /qn REBOOT=ReallySuppress /L*v "'+$log+'"') -PassThru -Wait -WindowStyle Hidden
    if($proc.ExitCode -ne 0){
     Get-Content -LiteralPath $log | Select-String 'error [0-9]+|return value 3|错误 [0-9]+|返回值 3' -Context 2,0|Select-Object -Last 6
     throw "Windows Installer image extraction failed: $($proc.ExitCode)"
    }

    $program=Join-Path $image 'Programs\Codex Pocket'
    $rows=Get-Content -Encoding utf8 -Raw -LiteralPath "$out\manifest.json"|ConvertFrom-Json
    if($rows.Count -ne @(Get-ChildItem -LiteralPath $program -File -Recurse -Force).Count){throw 'Unexpected file count'}
    foreach($r in $rows){
        if((Get-FileHash -LiteralPath (Join-Path $program $r[0])).Hash -ne $r[2]){throw "MSI payload mismatch $($r[0])"}
    }
    Write-Host "PASS all $($rows.Count) files restored to $program"
    & node.exe (Join-Path $PSScriptRoot 'packaged.mjs') $program
    if($LASTEXITCODE){throw 'Smoke test failed'}
}
