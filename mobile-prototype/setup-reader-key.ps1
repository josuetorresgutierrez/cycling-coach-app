[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$secret = $null
$stream = $null
$result = 1
try {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or $args.Count) { throw 'Unsupported setup.' }
    $directory = Join-Path $PSScriptRoot '.local'
    $path = Join-Path $directory 'prototype-reader-key.dpapi'
    if (Test-Path -LiteralPath $path) { throw 'Already configured.' }
    $secret = Read-Host 'Existing fictional prototype key (not a new key)' -AsSecureString
    $plain = [System.Net.NetworkCredential]::new('', $secret).Password
    if ($plain -cnotmatch '^[A-Za-z0-9_-]{32,128}$') { throw 'Invalid key.' }
    $plain = $null
    $encrypted = ConvertFrom-SecureString -SecureString $secret
    [void][System.IO.Directory]::CreateDirectory($directory)
    $stream = [System.IO.File]::Open($path, [System.IO.FileMode]::CreateNew,
        [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($encrypted)
    $stream.Write($bytes, 0, $bytes.Length)
    [Console]::Out.WriteLine('Fictional prototype reader key protected for this Windows account. No service was changed.')
    $result = 0
} catch {
    [Console]::Error.WriteLine('Key setup unavailable or already configured; no existing key was replaced.')
} finally {
    $plain = $null
    if ($stream) { $stream.Dispose() }
    if ($secret) { $secret.Dispose() }
}
exit $result
