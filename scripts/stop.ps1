<#
.SYNOPSIS
  Stop the backend (and its Claude Code / terminal child processes) and LiteLLM if started by start scripts.
#>
param([switch]$KeepLiteLLM)
. (Join-Path $PSScriptRoot 'common.ps1')
Stop-ManagedProcess 'backend'
if (-not $KeepLiteLLM) { Stop-ManagedProcess 'litellm' }
