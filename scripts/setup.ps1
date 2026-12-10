<#
.SYNOPSIS
  One-time setup on native Windows: virtual environments, dependencies, Prisma client, migrations.
  Uses the existing Python, PostgreSQL and Redis; installs nothing system-wide.
#>
param([switch]$Dev, [switch]$SkipLiteLLM)
. (Join-Path $PSScriptRoot 'common.ps1')
if (-not (Test-Path (Join-Path $RepoRoot '.env'))) { throw 'Create .env from .env.example first' }
$env:PYTHONUTF8 = '1'

$venv = Join-Path $BackendDir '.venv'
if (-not (Test-Path $venv)) { python -m venv $venv }
& "$venv\Scripts\python.exe" -m pip install --upgrade pip
& "$venv\Scripts\pip.exe" install -r (Join-Path $BackendDir $(if ($Dev) { 'requirements-dev.txt' } else { 'requirements.txt' }))
if ($LASTEXITCODE -ne 0) { throw 'Backend dependency install failed' }

Push-Location $BackendDir
try { & "$venv\Scripts\alembic.exe" upgrade head; if ($LASTEXITCODE -ne 0) { throw 'Migration failed' } }
finally { Pop-Location }

if (-not $SkipLiteLLM) {
    $lvenv = Join-Path $LiteLLMDir '.venv'
    if (-not (Test-Path $lvenv)) { python -m venv $lvenv }
    & "$lvenv\Scripts\pip.exe" install -r (Join-Path $LiteLLMDir 'requirements.txt')
    if ($LASTEXITCODE -ne 0) { throw 'LiteLLM dependency install failed' }
    $schema = & "$lvenv\Scripts\python.exe" -c "import litellm.proxy, os; print(os.path.join(os.path.dirname(litellm.proxy.__file__), 'schema.prisma'))"
    & "$lvenv\Scripts\prisma.exe" generate --schema $schema
    if ($LASTEXITCODE -ne 0) { throw 'prisma generate failed' }
    & (Join-Path $PSScriptRoot 'start-litellm.ps1') -MigrateOnly
}
Write-Host 'Setup complete. Next: scripts\start.ps1 -WithLiteLLM' -ForegroundColor Green
