@echo off
rem Builds the frontend and starts it (or reloads it) with PM2 on port 4510.
rem Run on the server from a clone of the repository, after git pull.
rem Set FRONTEND_PORT before running to use another port.
rem The site calls /api/v1 on its own address, so Apache must proxy /api/v1 to the backend.
rem For SSO through Apache set VITE_AUTH_MODE=trusted_header in frontend\.env.production.
setlocal
cd /d "%~dp0..\.."
set COREPACK_ENABLE_DOWNLOAD_PROMPT=0
if "%FRONTEND_PORT%"=="" set "FRONTEND_PORT=4510"

where pm2 >nul 2>&1 || (echo PM2 is not installed. Run: npm install -g pm2 & exit /b 1)
where corepack >nul 2>&1 || (echo Corepack not found. It ships with Node.js 16.9 and later. & exit /b 1)

echo Installing packages with Yarn 4
call corepack yarn install --immutable || (echo Install failed. & exit /b 1)

echo Building
call corepack yarn build || (echo Build failed. The running site was not changed. & exit /b 1)

echo Starting the site with PM2
call pm2 startOrReload ecosystem.config.cjs --update-env || exit /b 1
call pm2 save >nul

powershell -NoProfile -Command "Start-Sleep -Seconds 2; try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 'http://localhost:%FRONTEND_PORT%/'; Write-Host 'Frontend is up on http://localhost:%FRONTEND_PORT%' } catch { Write-Host ('Check failed: ' + $_.Exception.Message); Write-Host 'See the log with: pm2 logs laconic-ai-frontend'; exit 1 }"
