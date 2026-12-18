@echo off
rem Build the Windows desktop installer. Run this on Windows, from anywhere:
rem   desktop\build.bat
rem Linux and macOS installers cannot be made here. Use build.sh on those machines.
rem Unsigned, same as the GitHub workflow (CSC_IDENTITY_AUTO_DISCOVERY=false).
rem
rem Optional upload to the downloads server, same request the workflow sends.
rem Set these in the window before running:
rem   set DOWNLOADS_URL=https://your-site/downloads
rem   set DOWNLOADS_TOKEN=the-upload-token
rem   set BUILD_ID=12345
rem BUILD_ID must be 1 to 9 digits. When unset, the script uses the time (MMddHHmm).
setlocal
cd /d "%~dp0"
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
set "COREPACK_ENABLE_DOWNLOAD_PROMPT=0"

where node >nul 2>&1 || (echo Node.js is not installed. Node 24 is what the workflow uses. & exit /b 1)
where corepack >nul 2>&1 || (echo Corepack was not found. It ships with Node.js. & exit /b 1)

echo Preparing Yarn 4.16.0
call corepack enable || exit /b 1
call corepack prepare yarn@4.16.0 --activate || exit /b 1

echo Installing and building the website
pushd "%~dp0..\frontend" || exit /b 1
call corepack yarn install --immutable || (popd & exit /b 1)
call corepack yarn build || (popd & exit /b 1)
popd

echo Installing the desktop app
call npm ci || exit /b 1
call npm test || exit /b 1
call npm run test:smoke || exit /b 1

echo Building the Windows installer
call npm run dist || exit /b 1

if "%DOWNLOADS_URL%"=="" goto done
if "%DOWNLOADS_TOKEN%"=="" (
  echo DOWNLOADS_URL is set but DOWNLOADS_TOKEN is not. The installer was not uploaded.
  exit /b 1
)
if "%BUILD_ID%"=="" for /f %%I in ('powershell -NoProfile -Command "Get-Date -Format MMddHHmm"') do set "BUILD_ID=%%I"
for /f "delims=" %%V in ('node -p "require('./package.json').version"') do set "VERSION=%%V"
set "COMMIT="
for /f "delims=" %%C in ('git rev-parse --short=12 HEAD 2^>nul') do set "COMMIT=%%C"

echo Uploading installers to %DOWNLOADS_URL% as build %BUILD_ID%
set "FOUND=0"
for %%F in (release\*.exe) do (
  echo Uploading %%~nxF
  if defined COMMIT (
    curl --fail --silent --show-error --retry 3 -T "%%F" -H "Authorization: Bearer %DOWNLOADS_TOKEN%" -H "X-Commit: %COMMIT%" -H "X-Version: %VERSION%" "%DOWNLOADS_URL%/api/builds/%BUILD_ID%/%%~nxF" || exit /b 1
  ) else (
    curl --fail --silent --show-error --retry 3 -T "%%F" -H "Authorization: Bearer %DOWNLOADS_TOKEN%" -H "X-Version: %VERSION%" "%DOWNLOADS_URL%/api/builds/%BUILD_ID%/%%~nxF" || exit /b 1
  )
  echo.
  set "FOUND=1"
)
if "%FOUND%"=="0" (
  echo No .exe was found in desktop\release.
  exit /b 1
)

:done
echo.
echo Windows installer is in desktop\release
endlocal
