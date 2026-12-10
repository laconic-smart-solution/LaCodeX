<#
.SYNOPSIS
  Back up the application database schema(s) and the workspace/secrets storage.
.DESCRIPTION
  Writes var\backups\<timestamp>\ with:
    db-laconic.dump   pg_dump custom-format dump of the application schema
    db-litellm.dump   pg_dump of the LiteLLM schema (unless -SkipLiteLLM)
    workspaces.zip    all developer workspaces
    secrets.zip       encrypted secret files (useless without SECRETS_ENCRYPTION_KEY, which is NOT copied)
  Restore DB with: pg_restore -h HOST -p PORT -U USER -d DB --clean --if-exists db-laconic.dump
.PARAMETER PgDump
  Path to pg_dump.exe (default: PATH, then C:\Program Files\PostgreSQL\*\bin).
#>
param([string]$Destination, [string]$PgDump, [switch]$SkipLiteLLM, [switch]$SkipFiles)
. (Join-Path $PSScriptRoot 'common.ps1')
$envValues = Read-DotEnv

if (-not $PgDump) {
    $cmd = Get-Command pg_dump.exe -ErrorAction SilentlyContinue
    if ($cmd) { $PgDump = $cmd.Source }
    else {
        $PgDump = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\pg_dump.exe' -ErrorAction SilentlyContinue |
            Sort-Object { [int]($_.Directory.Parent.Name -replace '\D', '') } -Descending | Select-Object -First 1 -ExpandProperty FullName
    }
}
if (-not $PgDump -or -not (Test-Path $PgDump)) { throw 'pg_dump.exe not found; pass -PgDump' }

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (-not $Destination) { $Destination = Join-Path $RepoRoot "var\backups\$stamp" }
New-Item -ItemType Directory -Force $Destination | Out-Null

# Password goes through PGPASSWORD in this process only (never on the command line).
$env:PGPASSWORD = $envValues['DB_PASSWORD']
try {
    $schemas = @(if ($envValues['DB_SCHEMA']) { $envValues['DB_SCHEMA'] } else { 'laconic' })
    if (-not $SkipLiteLLM) { $schemas += 'litellm' }
    foreach ($schema in $schemas) {
        $out = Join-Path $Destination "db-$schema.dump"
        & $PgDump -h $envValues['DB_HOST'] -p $envValues['DB_PORT'] -U $envValues['DB_USER'] -d $envValues['DB_NAME'] `
            -n $schema -Fc -f $out
        if ($LASTEXITCODE -ne 0) { throw "pg_dump failed for schema $schema" }
        Write-Host "Database schema '$schema' -> $out"
    }
} finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }

if (-not $SkipFiles) {
    foreach ($pair in @(@('WORKSPACES_ROOT', 'var\workspaces', 'workspaces.zip'), @('SECRETS_DIR', 'var\secrets', 'secrets.zip'))) {
        $dir = if ($envValues[$pair[0]]) { $envValues[$pair[0]] } else { Join-Path $RepoRoot $pair[1] }
        if (Test-Path $dir) {
            $zip = Join-Path $Destination $pair[2]
            Compress-Archive -Path (Join-Path $dir '*') -DestinationPath $zip -Force
            Write-Host "$dir -> $zip"
        }
    }
}
Write-Host "Backup complete: $Destination"
