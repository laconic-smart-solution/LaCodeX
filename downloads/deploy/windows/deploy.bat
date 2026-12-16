@echo off
rem Builds the downloads page and starts it (or reloads it) with PM2 on port 4520.
rem Run on the server from a clone of the repository, after git pull.
rem Needs downloads\.env with UPLOAD_TOKEN (see downloads\.env.example).
rem Apache must proxy the public address to http://127.0.0.1:4520/ (see downloads\README.md).
setlocal
cd /d "%~dp0..\.."
set COREPACK_ENABLE_DOWNLOAD_PROMPT=0
if "%DOWNLOADS_PORT%"=="" set "DOWNLOADS_PORT=4520"

where pm2 >nul 2>&1 || (echo PM2 is not installed. Run: npm install -g pm2 & exit /b 1)
where corepack >nul 2>&1 || (echo Corepack not found. It ships with Node.js 16.9 and later. & exit /b 1)
if not exist ".env" (echo Missing downloads\.env. Copy .env.example and set UPLOAD_TOKEN. & exit /b 1)

echo Installing packages with Yarn 4
call corepack yarn install --immutable || (echo Install failed. & exit /b 1)

echo Building
call corepack yarn build || (echo Build failed. The running site was not changed. & exit /b 1)

echo Starting the site with PM2
call pm2 startOrReload ecosystem.config.cjs --update-env || exit /b 1
call pm2 save >nul

powershell -NoProfile -Command "Start-Sleep -Seconds 2; try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 'http://localhost:%DOWNLOADS_PORT%/api/health'; Write-Host 'Downloads site is up on http://localhost:%DOWNLOADS_PORT%' } catch { Write-Host ('Check failed: ' + $_.Exception.Message); Write-Host 'See the log with: pm2 logs laconic-downloads'; exit 1 }"
