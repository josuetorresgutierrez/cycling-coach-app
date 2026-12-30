[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Prepare', 'Complete', 'Copy')]
    [string]$Action,
    [string]$SealedToken
)
$ErrorActionPreference = 'Stop'
$key = $null
$rsa = $null
$secure = $null
$created = $false
$prepared = $false
$result = 1
function Write-NewFile([string]$Path, [string]$Text) {
    $file = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
        $bytes = [Text.Encoding]::UTF8.GetBytes($Text)
        $file.Write($bytes, 0, $bytes.Length)
    } finally { $file.Dispose() }
}
try {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or $args.Count) { throw 'Unsupported handoff.' }
    if ($Action -ne 'Complete' -and $SealedToken) { throw 'Unexpected sealed input.' }
    $directory = Join-Path $PSScriptRoot '.local'
    $path = Join-Path $directory 'record-test-key.dpapi'
    $statePath = Join-Path $directory 'record-test-handoff.json'
    if ($Action -eq 'Copy') {
        if ((Get-Item -LiteralPath $path).Length -gt 8192) { throw 'Invalid protected file.' }
        $secure = ConvertTo-SecureString ([IO.File]::ReadAllText($path))
        $plain = [Net.NetworkCredential]::new('', $secure).Password
        if ($plain -cnotmatch '^[A-Za-z0-9_-]{32,128}$') { throw 'Invalid test key.' }
        Microsoft.PowerShell.Management\Set-Clipboard -Value $plain
        [Console]::Out.WriteLine('Test credential copied privately. Clear the clipboard after use; never paste it into chat.')
    } else {
        if (Test-Path -LiteralPath $path) { throw 'Already protected.' }
        [void][IO.Directory]::CreateDirectory($directory)
        if ($Action -eq 'Prepare') {
            if (Test-Path -LiteralPath $statePath) { throw 'Handoff already prepared.' }
            $parameters = [Security.Cryptography.CngKeyCreationParameters]::new()
            $parameters.Provider = [Security.Cryptography.CngProvider]::MicrosoftSoftwareKeyStorageProvider
            $parameters.ExportPolicy = [Security.Cryptography.CngExportPolicies]::None
            $parameters.KeyUsage = [Security.Cryptography.CngKeyUsages]::Decryption
            $parameters.Parameters.Add([Security.Cryptography.CngProperty]::new(
                'Length', [BitConverter]::GetBytes([int]2048), [Security.Cryptography.CngPropertyOptions]::None))
            $name = 'coach-record-test-' + [Guid]::NewGuid().ToString()
            $key = [Security.Cryptography.CngKey]::Create([Security.Cryptography.CngAlgorithm]::Rsa, $name, $parameters)
            $created = $true
            $rsa = [Security.Cryptography.RSACng]::new($key)
            $public = $rsa.ExportParameters($false)
            $jwk = @{
                kty = 'RSA'; alg = 'RSA-OAEP-256'; ext = $true
                n = [Convert]::ToBase64String($public.Modulus).TrimEnd('=').Replace('+', '-').Replace('/', '_')
                e = [Convert]::ToBase64String($public.Exponent).TrimEnd('=').Replace('+', '-').Replace('/', '_')
            }
            Write-NewFile $statePath (@{ keyName = $name } | ConvertTo-Json -Compress)
            $prepared = $true
            [Console]::Out.WriteLine((@{ publicKey = $jwk } | ConvertTo-Json -Depth 4 -Compress))
        } else {
            if (!$SealedToken -or $SealedToken.Length -gt 1024) { throw 'Invalid sealed input.' }
            $cipher = [Convert]::FromBase64String($SealedToken)
            if ($cipher.Length -ne 256 -or (Get-Item -LiteralPath $statePath).Length -gt 1024) { throw 'Invalid handoff.' }
            $name = ([IO.File]::ReadAllText($statePath) | ConvertFrom-Json).keyName
            if ($name -cnotmatch '^coach-record-test-[0-9a-f-]{36}$') { throw 'Invalid handoff key.' }
            $key = [Security.Cryptography.CngKey]::Open($name)
            $rsa = [Security.Cryptography.RSACng]::new($key)
            $plain = [Text.Encoding]::UTF8.GetString($rsa.Decrypt($cipher, [Security.Cryptography.RSAEncryptionPadding]::OaepSHA256))
            if ($plain -cnotmatch '^[A-Za-z0-9_-]{32,128}$') { throw 'Invalid test key.' }
            $secure = ConvertTo-SecureString $plain -AsPlainText -Force
            Write-NewFile $path (ConvertFrom-SecureString -SecureString $secure)
            $key.Delete()
            [IO.File]::Delete($statePath)
            [Console]::Out.WriteLine('Test credential protected for this Windows account. No credential was printed.')
        }
    }
    $result = 0
} catch {
    [Console]::Error.WriteLine('Test key handoff unavailable; no existing protected key was replaced.')
} finally {
    $plain = $null
    if ($created -and !$prepared -and $key) { try { $key.Delete() } catch {} }
    if ($rsa) { $rsa.Dispose() }
    if ($key) { $key.Dispose() }
    if ($secure) { $secure.Dispose() }
}
exit $result
