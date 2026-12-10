<#
.SYNOPSIS
  Run the backend test suites.
.DESCRIPTION
  Default: unit + integration (needs PostgreSQL and Redis from .env; uses schema laconic_test).
  -Performance  load/smoke tests          -E2E   real Claude Code CLI -> real LiteLLM -> local fake Anthropic API
  -Live         real LiteLLM on :4000 (and real Anthropic when a key is configured; sets LACONIC_LIVE_TESTS=1)
  -All          everything above
#>
param([switch]$Unit, [switch]$Integration, [switch]$Performance, [switch]$E2E, [switch]$Live, [switch]$All,
      [switch]$Lint, [string]$Extra = '')
. (Join-Path $PSScriptRoot 'common.ps1')
$python = Join-Path $BackendDir '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) { throw 'Backend venv missing: run scripts\setup.ps1 first' }
$env:PYTHONUTF8 = '1'

$markers = @()
if ($All) { $Unit = $Integration = $Performance = $E2E = $Live = $true; $Lint = $true }
if (-not ($Unit -or $Integration -or $Performance -or $E2E -or $Live)) { $Unit = $Integration = $true }

Push-Location $BackendDir
try {
    $failed = $false
    if ($Lint) { & $python -m ruff check app tests migrations; if ($LASTEXITCODE -ne 0) { $failed = $true } }
    $suites = @()
    if ($Unit) { $suites += ,@('tests/unit') }
    if ($Integration) { $suites += ,@('tests/integration', '-m', 'integration and not live') }
    if ($Performance) { $suites += ,@('tests/performance', '-s') }
    if ($E2E) { $suites += ,@('tests/e2e') }
    if ($Live) { $env:LACONIC_LIVE_TESTS = '1'; $suites += ,@('tests/integration', '-m', 'live') }
    foreach ($s in $suites) {
        Write-Host "== pytest $($s -join ' ')" -ForegroundColor Cyan
        $pyArgs = @('-m', 'pytest', '-q') + $s
        if ($Extra) { $pyArgs += $Extra.Split(' ') }
        & $python @pyArgs
        if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 5) { $failed = $true }
    }
    if ($failed) { Write-Host 'Some checks FAILED' -ForegroundColor Red; exit 1 }
    Write-Host 'All selected checks passed' -ForegroundColor Green
} finally { Pop-Location }
