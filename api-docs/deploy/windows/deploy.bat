@echo off
rem Builds the API docs and starts them (or reloads them) with PM2 on port 4511.
rem Run on the server from a clone of the repository, after git pull.
rem Set API_DOCS_PORT before running to use another port.
setlocal
cd /d "%~dp0..\.."
set COREPACK_ENABLE_DOWNLOAD_PROMPT=0
if "%API_DOCS_PORT%"=="" set "API_DOCS_PORT=4511"

where pm2 >nul 2>&1 || (echo PM2 is not installed. Run: npm install -g pm2 & exit /b 1)
where corepack >nul 2>&1 || (echo Corepack not found. It ships with Node.js 16.9 and later. & exit /b 1)

echo Installing packages with Yarn 4
call corepack yarn install --immutable || (echo Install failed. & exit /b 1)

echo Building
call corepack yarn build || (echo Build failed. The running site was not changed. & exit /b 1)

echo Starting the site with PM2
call pm2 startOrReload ecosystem.config.cjs --update-env || exit /b 1
call pm2 save >nul

powershell -NoProfile -Command "Start-Sleep -Seconds 2; try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 'http://localhost:%API_DOCS_PORT%/'; Write-Host 'API docs are up on http://localhost:%API_DOCS_PORT%' } catch { Write-Host ('Check failed: ' + $_.Exception.Message); Write-Host 'See the log with: pm2 logs laconic-ai-api-docs'; exit 1 }"
