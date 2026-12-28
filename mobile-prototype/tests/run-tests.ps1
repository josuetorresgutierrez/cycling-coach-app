$ErrorActionPreference = 'Stop'
$scratch = Join-Path $env:LOCALAPPDATA ('Temp\opencode\coach-tests-' + [guid]::NewGuid().ToString('N'))
$previous = $env:COACH_TEST_DIR
$result = 1
try {
    New-Item -ItemType Directory -Path $scratch | Out-Null
    $env:COACH_TEST_DIR = $scratch
    & node --test (Join-Path $PSScriptRoot 'api.test.mjs') (Join-Path $PSScriptRoot 'queue.test.mjs') (Join-Path $PSScriptRoot 'protected-reader.test.mjs')
    $result = $LASTEXITCODE
}
finally {
    $env:COACH_TEST_DIR = $previous
    if (Test-Path -LiteralPath $scratch) { Remove-Item -LiteralPath $scratch -Recurse -Force }
}
exit $result
