param([string]$Date = '')
$ErrorActionPreference = 'Stop'
$result = 1
$process = $null
$started = $false
try {
    if ($Date -and $Date -notmatch '^\d{4}-\d{2}-\d{2}$') { throw 'Invalid date.' }
    # Resolve the built-in path commands directly in the reduced environment.
    Import-Module -Name ($PSHOME + '\Modules\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1') -ErrorAction Stop
    $node = Get-Command node.exe -CommandType Application -ErrorAction Stop
    $info = [System.Diagnostics.ProcessStartInfo]::new()
    $info.FileName = @($node)[0].Source
    $info.Arguments = '"{0}" {1}' -f (Join-Path $PSScriptRoot 'read-local-records.mjs'), $Date
    $info.WorkingDirectory = $PSScriptRoot
    $info.UseShellExecute = $false
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.EnvironmentVariables.Clear()
    foreach ($name in @('SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'LOCALAPPDATA')) {
        $value = [Environment]::GetEnvironmentVariable($name, 'Process')
        if ($value) { $info.EnvironmentVariables[$name] = $value }
    }
    $info.EnvironmentVariables['COACH_LOCAL_RECORDS_TOKEN'] =
        [System.IO.File]::ReadAllText((Join-Path $PSScriptRoot '.local/local-records-key.txt')).Trim()
    $process = [System.Diagnostics.Process]::new()
    $process.StartInfo = $info
    $started = $process.Start()
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    if (-not $process.WaitForExit(15000)) { throw 'Reader timeout.' }
    $result = $process.ExitCode
    [Console]::Out.Write($stdout.GetAwaiter().GetResult())
    [Console]::Error.Write($stderr.GetAwaiter().GetResult())
} catch {
    [Console]::Error.WriteLine('Local reader unavailable; no data was written.')
    $result = 1
} finally {
    if ($process) {
        if ($started -and -not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
        $process.StartInfo.EnvironmentVariables.Remove('COACH_LOCAL_RECORDS_TOKEN')
        $process.Dispose()
    }
}
exit $result
