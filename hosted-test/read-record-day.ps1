[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$Date)
$ErrorActionPreference = 'Stop'
$process = $null
$secret = $null
$started = $false
$result = 1
try {
    $parsed = [datetime]::MinValue
    if ($args.Count -or $Date -notmatch '^\d{4}-\d{2}-\d{2}$' -or -not [datetime]::TryParseExact(
        $Date, 'yyyy-MM-dd', [Globalization.CultureInfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::None, [ref]$parsed)) { throw 'Invalid date.' }
    Import-Module -Name ($PSHOME + '\Modules\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1') -ErrorAction Stop
    Import-Module -Name ($PSHOME + '\Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -ErrorAction Stop
    Import-Module -Name ($PSHOME + '\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1') -ErrorAction Stop
    $path = [IO.Path]::Combine($PSScriptRoot, '.local/record-production-key.dpapi')
    if ((Get-Item -LiteralPath $path).Length -gt 8192) { throw 'Invalid protected key.' }
    $secret = ConvertTo-SecureString -String ([IO.File]::ReadAllText($path).Trim())
    $token = [Net.NetworkCredential]::new('', $secret).Password
    if ($token -cnotmatch '^[A-Za-z0-9_-]{32,128}$') { throw 'Invalid key.' }
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = @(Get-Command node.exe -CommandType Application -ErrorAction Stop)[0].Source
    $info.Arguments = '"{0}" {1}' -f (Join-Path $PSScriptRoot 'read-record-day.mjs'), $Date
    $info.WorkingDirectory = $PSScriptRoot
    $info.UseShellExecute = $false
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = [Text.UTF8Encoding]::new($false)
    $info.StandardErrorEncoding = [Text.UTF8Encoding]::new($false)
    $info.EnvironmentVariables.Clear()
    foreach ($name in @('SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'LOCALAPPDATA')) {
        $value = [Environment]::GetEnvironmentVariable($name, 'Process')
        if ($value) { $info.EnvironmentVariables[$name] = $value }
    }
    $info.EnvironmentVariables['COACH_PRODUCTION_RECORDS_TOKEN'] = $token
    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $info
    $started = $process.Start()
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit(15000)) { throw 'Reader timeout.' }
    $text = $stdout.GetAwaiter().GetResult()
    if ($process.ExitCode -ne 0 -or $stderr.GetAwaiter().GetResult() -or
        $text.Length -gt 2097152 -or $text.Contains($token)) { throw 'Reader failed.' }
    $data = ConvertFrom-Json -InputObject $text
    $safe = ConvertTo-Json -InputObject $data -Depth 100 -Compress
    if ($safe.Contains($token) -or $data.readOnly -ne $true -or $data.imported -ne $false -or
        $data.preparationOnly -ne $true -or
        $data.source -ne 'https://cycling-coach-records.josueypatri.workers.dev' -or
        $data.snapshot.synthetic -ne $false -or $data.snapshot.source -ne 'athlete-records' -or
        $data.snapshot.date -ne $Date) { throw 'Unexpected result.' }
    # Emit ASCII-safe JSON so legacy PowerShell hosts preserve Unicode payloads.
    $safe = [regex]::Replace($safe, '[^\x00-\x7F]', {
        param($match)
        '\u{0:x4}' -f [int][char]$match.Value
    })
    [Console]::Out.WriteLine($safe)
    $result = 0
} catch {
    [Console]::Error.WriteLine('Record production reader unavailable; no data was written.')
} finally {
    if ($process) {
        if ($started -and -not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
        $process.StartInfo.EnvironmentVariables.Remove('COACH_PRODUCTION_RECORDS_TOKEN')
        $process.Dispose()
    }
    $token = $null
    if ($secret) { $secret.Dispose() }
}
exit $result
