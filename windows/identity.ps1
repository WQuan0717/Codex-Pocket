param([string]$Folder=(Join-Path $env:LOCALAPPDATA 'CodexPocket1'))
$ErrorActionPreference='Stop'
$null=New-Item -ItemType Directory -Path $folder -Force
$path=Join-Path $folder 'identity.dpapi'
if(!(Test-Path -LiteralPath $path)){
    $key=[Security.Cryptography.RSA]::Create(3072)
    try{
        $r=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=Codex Pocket',$key,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
        $r.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
        $eku=[Security.Cryptography.OidCollection]::new()
        $null=$eku.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
        $r.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($eku,$true))
        $cert=$r.CreateSelfSigned([DateTimeOffset]::UtcNow.AddDays(-1),[DateTimeOffset]::UtcNow.AddYears(3))
        $password=[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(36))
        $obj=@{pfx=[Convert]::ToBase64String($cert.Export('Pfx',$password)); passphrase=$password;pin=[Convert]::ToBase64String([Security.Cryptography.SHA256]::HashData($cert.RawData))}
        foreach($name in @('device','route')){
            $obj[$name]=[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).TrimEnd('=').Replace('+','-').Replace('/','_')
        }
        $payload=[Text.Encoding]::UTF8.GetBytes(($obj|ConvertTo-Json -Compress))
        $cipher=[Security.Cryptography.ProtectedData]::Protect($payload,$null,'CurrentUser')
        $handle=[IO.File]::Open($path,[IO.FileMode]::CreateNew)
        try{$handle.Write($cipher,0,$cipher.Length)}finally{$handle.Dispose()}
    }finally{$key.Dispose();if($cert){$cert.Dispose()}}
}
$raw=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($path),$null,'CurrentUser')
[Console]::Write([Text.Encoding]::UTF8.GetString($raw))
