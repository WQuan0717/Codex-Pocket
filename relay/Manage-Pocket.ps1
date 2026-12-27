[CmdletBinding()]
param(
    [ValidateSet('list','status','invite','rename','revoke')][string]$Action='list',
    [string]$Name,
    [int]$Hours=24,
    [string]$Id
)
$ErrorActionPreference='Stop'
$server=$env:POCKET_RELAY_SSH
$settings=Join-Path $PSScriptRoot '..\.private\relay-ssh-host.txt'
if(!$server -and (Test-Path -LiteralPath $settings)){$server=[IO.File]::ReadAllText($settings).Trim()}
if(!$server -or $server.StartsWith('-') -or $server -match '\s'){throw 'Set POCKET_RELAY_SSH to your SSH alias or user@host.'}
$remote=@('/opt/pocket-relay-v2/admin',$Action)
if($Action -in 'invite','rename'){
    $Name=([string]$Name).Trim()
    if($Name -cnotmatch '\A[\p{L}\p{N}][\p{L}\p{N} ._-]{0,47}\z'){throw 'Use a name of up to 48 characters starting with a letter or number'}
    $quotedName="'"+$Name+"'"
}
if($Action -in 'rename','revoke' -and $Id -cnotmatch '\A[0-9a-f]{16}\z'){throw 'Use the exact ID from list'}
switch($Action){
    'invite' {
        if($Hours -lt 1 -or $Hours -gt 168){
            throw 'Use a short label, for example -Name lab01 -Hours 24'
        }
        $remote+=@($quotedName,'--hours',"$Hours")
    }
    'rename' {$remote+=@($Id,$quotedName)}
    'revoke' {$remote+=$Id}
}
$lines=& ssh.exe -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 $server @remote
if($LASTEXITCODE){throw 'SSH or admin command failed. Check the relay installation and SSH access.'}
function Convert-PocketDate([long]$Stamp){
    [DateTimeOffset]::FromUnixTimeSeconds($Stamp).ToLocalTime().ToString('yyyy-MM-dd HH:mm')
}
foreach($line in $lines){
    $row=ConvertFrom-Json $line
    if($Action -eq 'status'){$row;continue}
    if($Action -eq 'invite'){
        Write-Output ('ID      '+$row.id)
        Write-Output ('Expires '+(Convert-PocketDate $row.expires))
        Write-Output $row.code
    }elseif($Action -eq 'rename'){
        if(!$row.renamed){throw 'Unknown computer ID'}
        [pscustomobject]@{ID=$row.id;Name=$row.label}
    }elseif($Action -eq 'revoke'){
        if(!$row.revoked){throw 'Unknown or already revoked ID'}
        Write-Output "Revoked $Id"
    }else{
        [pscustomobject]@{ID=$row.id;Name=$row.label;Type=$row.kind;Created=if($row.created){Convert-PocketDate $row.created};Expires=if($row.expires){Convert-PocketDate $row.expires}}
    }
}
