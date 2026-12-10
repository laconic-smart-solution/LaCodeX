# Shared helpers for Laconic AI Workspace scripts (dot-source this file).
$ErrorActionPreference = 'Stop'
$script:RepoRoot = Split-Path -Parent $PSScriptRoot
$script:BackendDir = Join-Path $RepoRoot 'backend'
$script:LiteLLMDir = Join-Path $RepoRoot 'litellm'
$script:RunDir = Join-Path $RepoRoot 'var\run'
$script:LogDir = Join-Path $RepoRoot 'var\logs'
New-Item -ItemType Directory -Force $RunDir, $LogDir | Out-Null

function Read-DotEnv {
    param([string]$Path = (Join-Path $RepoRoot '.env'))
    $values = @{}
    if (-not (Test-Path $Path)) { throw ".env not found at $Path (copy .env.example)" }
    foreach ($line in Get-Content -Path $Path -Encoding UTF8) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
            $k = $Matches[1]; $v = $Matches[2].Trim()
            if ($v -match '^"(.*)"$' -or $v -match "^'(.*)'$") { $v = $Matches[1] }
            else { $v = ($v -replace '\s+#.*$', '').Trim() }   # unquoted: strip inline comment (like python-dotenv)
            $values[$k] = $v
        }
    }
    return $values
}

function Set-ProcessEnv {
    param([hashtable]$Values, [string[]]$Names)
    foreach ($n in $Names) {
        if ($Values.ContainsKey($n) -and $Values[$n] -ne '') {
            [Environment]::SetEnvironmentVariable($n, $Values[$n], 'Process')
        }
    }
}

function Get-PidFile([string]$Name) { Join-Path $RunDir "$Name.pid" }

function Stop-ManagedProcess([string]$Name) {
    $pidFile = Get-PidFile $Name
    if (-not (Test-Path $pidFile)) { Write-Host "$Name is not running (no pid file)"; return }
    $procId = [int](Get-Content $pidFile)
    $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($proc) {
        # /T stops the whole process tree (uvicorn workers, Claude Code CLIs).
        & taskkill.exe /PID $procId /T /F | Out-Null
        Write-Host "Stopped $Name (pid $procId)"
    } else {
        Write-Host "$Name was not running"
    }
    Remove-Item $pidFile -Force
}
