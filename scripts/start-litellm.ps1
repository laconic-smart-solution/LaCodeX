<#
.SYNOPSIS
  Start the LiteLLM gateway (separate process, own venv) on 127.0.0.1:4000.
.PARAMETER MigrateOnly
  Apply LiteLLM's database migrations (schema "litellm") and exit.
.PARAMETER Foreground
  Run in the current console instead of in the background.
#>
param([switch]$MigrateOnly, [switch]$Foreground, [int]$Port = 4000, [string]$Config)
. (Join-Path $PSScriptRoot 'common.ps1')

$envValues = Read-DotEnv
# Only the variables LiteLLM needs. There is no shared provider key: users add their own in Profile.
Set-ProcessEnv $envValues @('LITELLM_MASTER_KEY', 'LITELLM_DATABASE_URL', 'ANTHROPIC_API_BASE', 'PROXY_KEY_LACODEX', 'SECRETS_ENCRYPTION_KEY')
# Where the backend keeps those encrypted keys (relative paths start in backend\).
$backendDir = Join-Path (Split-Path $PSScriptRoot -Parent) 'backend'
$secretsDir = if ($envValues['SECRETS_DIR']) { $envValues['SECRETS_DIR'] } else { '..\var\secrets' }
if (-not [IO.Path]::IsPathRooted($secretsDir)) { $secretsDir = Join-Path $backendDir $secretsDir }
$env:SECRETS_DIR = [IO.Path]::GetFullPath($secretsDir)
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
if (-not $env:LITELLM_MASTER_KEY) { throw 'LITELLM_MASTER_KEY is not set in .env' }
if (-not $env:LITELLM_DATABASE_URL) { throw 'LITELLM_DATABASE_URL is not set in .env' }
$env:DATABASE_URL = $env:LITELLM_DATABASE_URL
$env:LITELLM_LOG = 'INFO'
# Otherwise LiteLLM loads the repository's .env by itself, shared Anthropic key included.
$env:LITELLM_MODE = 'PRODUCTION'
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONUTF8 = '1'
# Migrations are applied explicitly with -MigrateOnly; at startup only a (bounded) diff check runs.
if (-not $MigrateOnly) { $env:DISABLE_SCHEMA_UPDATE = 'true'; $env:LITELLM_PRISMA_COMMAND_TIMEOUT = '20' }
# Never inherit a base URL from the operator's shell (e.g. a Claude Code session).
Remove-Item Env:ANTHROPIC_BASE_URL -ErrorAction SilentlyContinue
Remove-Item Env:ANTHROPIC_AUTH_TOKEN -ErrorAction SilentlyContinue

$litellm = Join-Path $LiteLLMDir '.venv\Scripts\litellm.exe'
if (-not (Test-Path $litellm)) { throw "LiteLLM is not installed: python -m venv litellm\.venv; litellm\.venv\Scripts\pip install -r litellm\requirements.txt" }
if (-not $Config) { $Config = Join-Path $LiteLLMDir 'config.yaml' }

if ($MigrateOnly) {
    & $litellm --config $Config --skip_server_startup
    exit $LASTEXITCODE
}
try {
    $alive = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/health/liveliness" -TimeoutSec 3
    if ($alive.StatusCode -eq 200) { Write-Host "LiteLLM is already running on http://127.0.0.1:$Port"; exit 0 }
} catch { }
$cliArgs = @('--config', $Config, '--host', '127.0.0.1', '--port', "$Port", '--num_workers', '1')
if ($Foreground) { & $litellm @cliArgs; exit $LASTEXITCODE }

$log = Join-Path $LogDir 'litellm.log'
# LiteLLM sometimes fails at startup when its Prisma query engine cannot be reached (it then
# shuts itself down). That is intermittent, so retry a few times before giving up.
$maxAttempts = 3
for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
    $proc = Start-Process -FilePath $litellm -ArgumentList $cliArgs -WorkingDirectory $LiteLLMDir -WindowStyle Hidden `
        -RedirectStandardOutput $log -RedirectStandardError "$log.err" -PassThru
    $null = $proc.Handle  # keep the handle so ExitCode is available after exit
    Set-Content -Path (Get-PidFile 'litellm') -Value $proc.Id
    Write-Host "LiteLLM starting (pid $($proc.Id), attempt $attempt of $maxAttempts) on http://127.0.0.1:$Port - logs: $log"
    $exited = $false
    for ($i = 0; $i -lt 210; $i++) {
        Start-Sleep -Seconds 2
        try {
            $r = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/health/liveliness" -TimeoutSec 3
            if ($r.StatusCode -eq 200) { Write-Host 'LiteLLM is ready'; exit 0 }
        } catch { }
        if ($proc.HasExited) { $exited = $true; break }
    }
    if (-not $exited) {
        & taskkill.exe /PID $proc.Id /T /F | Out-Null
        throw "LiteLLM did not become ready in time; see $log.err"
    }
    Copy-Item "$log.err" "$log.err.attempt$attempt" -Force
    Write-Warning "LiteLLM exited during startup (code $($proc.ExitCode)); log kept as $log.err.attempt$attempt"
}
throw "LiteLLM failed to start $maxAttempts times; see $log.err.attempt1 .. attempt$maxAttempts"
