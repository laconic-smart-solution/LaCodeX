@echo off
rem Starts or updates the Laconic AI Workspace backend and LiteLLM gateway with PM2.
rem Run on the server from a clone of the repository, after git pull:
rem   backend\deploy\windows\run.bat
rem
rem 1. Installs what is missing and applies migrations (the root run.bat install step).
rem 2. Starts or reloads laconic-ai-litellm and laconic-ai-backend, then saves the PM2 list.
rem 3. Checks the backend's /api/v1/health/live.
rem Settings come from the repository's .env (HOST, PORT, DB_*, REDIS_*, LITELLM_*, ...).
rem Behind Apache on another machine set HOST=0.0.0.0, add the site to CORS_ORIGINS
rem and the Apache server's IP to TRUSTED_PROXY_IPS.
setlocal
set "ROOT=%~dp0..\..\.."
for %%I in ("%ROOT%") do set "ROOT=%%~fI"
set "PORT=8000"

if not exist "%ROOT%\.env" (
  echo %ROOT%\.env not found.
  echo Copy .env.example to .env and fill in the production values first.
  exit /b 1
)
for /f "tokens=1,* delims==" %%A in ('findstr /b /c:"PORT=" "%ROOT%\.env"') do set "PORT=%%B"
for /f "tokens=1" %%P in ("%PORT%") do set "PORT=%%P"

where pm2 >nul 2>&1 || (echo PM2 is not installed. Run: npm install -g pm2 & exit /b 1)

echo Installing packages and applying database migrations
call "%ROOT%\run.bat" install || (echo Install failed. The running services were not changed. & exit /b 1)

echo Starting LiteLLM and the API with PM2
call pm2 startOrReload "%~dp0ecosystem.config.cjs" || exit /b 1
call pm2 save >nul

echo Checking http://127.0.0.1:%PORT%/api/v1/health/live
powershell -NoProfile -Command "for ($i = 0; $i -lt 20; $i++) { Start-Sleep -Seconds 3; try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 5 'http://127.0.0.1:%PORT%/api/v1/health/live').Content; Write-Host 'LiteLLM may take 1-4 minutes more; check it with: pm2 logs laconic-ai-litellm'; exit 0 } catch { } }; Write-Host 'Health check failed. See the log with: pm2 logs laconic-ai-backend'; exit 1"
