<#
.SYNOPSIS
  Start the Laconic AI Workspace backend (and optionally LiteLLM) in the background.
.PARAMETER WithLiteLLM
  Also start the LiteLLM gateway first (scripts\start-litellm.ps1).
.PARAMETER Foreground
  Run the API in this console (Ctrl+C to stop).
#>
param([switch]$WithLiteLLM, [switch]$Foreground)
. (Join-Path $PSScriptRoot 'common.ps1')

$python = Join-Path $BackendDir '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) { throw 'Backend venv missing: run scripts\setup.ps1 first' }
$envValues = Read-DotEnv
$port = if ($envValues['PORT']) { $envValues['PORT'] } else { '8000' }

if ($WithLiteLLM) {
    & (Join-Path $PSScriptRoot 'start-litellm.ps1')
    if ($LASTEXITCODE -ne 0) { throw 'LiteLLM failed to start' }
}

# The API reads .env itself; do not leak the operator's Claude Code settings into it.
Remove-Item Env:ANTHROPIC_API_KEY, Env:ANTHROPIC_BASE_URL, Env:ANTHROPIC_AUTH_TOKEN -ErrorAction SilentlyContinue
$env:PYTHONUTF8 = '1'

Push-Location $BackendDir
try {
    & (Join-Path $BackendDir '.venv\Scripts\alembic.exe') upgrade head
    if ($LASTEXITCODE -ne 0) { throw 'Database migration failed' }
} finally { Pop-Location }

if ($Foreground) {
    Push-Location $BackendDir
    try { & $python run.py } finally { Pop-Location }
    exit $LASTEXITCODE
}

$pidFile = Get-PidFile 'backend'
if ((Test-Path $pidFile) -and (Get-Process -Id ([int](Get-Content $pidFile)) -ErrorAction SilentlyContinue)) {
    Write-Host 'Backend already running'; exit 0
}
$log = Join-Path $LogDir 'backend.log'
$proc = Start-Process -FilePath $python -ArgumentList 'run.py' -WorkingDirectory $BackendDir -WindowStyle Hidden `
    -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru
Set-Content -Path $pidFile -Value $proc.Id
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1
    try {
        $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port/api/v1/health/live" -TimeoutSec 3
        if ($r.StatusCode -eq 200) { Write-Host "Backend ready on http://127.0.0.1:$port (pid $($proc.Id)) - docs: /api/v1/docs"; exit 0 }
    } catch { }
    if ($proc.HasExited) { throw "Backend exited with code $($proc.ExitCode); see $log.err" }
}
throw "Backend did not become ready; see $log.err"
