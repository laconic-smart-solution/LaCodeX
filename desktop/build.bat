@echo off
rem Build the Windows desktop installer. Run this on Windows, from anywhere:
rem   desktop\build.bat
rem Linux and macOS installers cannot be made here. Use build.sh on those machines.
rem Unsigned, same as the GitHub workflow (CSC_IDENTITY_AUTO_DISCOVERY=false).
rem
rem Optional upload. Copy .env.example to .env in this folder.
rem The packaged build number is also the publication folder.
setlocal
cd /d "%~dp0"
if exist .env (
  for /f "usebackq eol=# tokens=1,* delims==" %%A in (".env") do (
    if not "%%A"=="" set "%%A=%%B"
  )
)
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
set "COREPACK_ENABLE_DOWNLOAD_PROMPT=0"

where node >nul 2>&1 || (echo Node.js is not installed. Install Node.js 24, then run this again. & exit /b 1)
where corepack >nul 2>&1 || (echo Corepack was not found. It ships with Node.js. & exit /b 1)
for /f "tokens=1,2 delims=." %%A in ('node -p "process.versions.node"') do (
  set "NODE_MAJOR=%%A"
  set "NODE_MINOR=%%B"
)
if %NODE_MAJOR% LSS 22 goto oldnode
if %NODE_MAJOR% EQU 22 if %NODE_MINOR% LSS 12 goto oldnode
goto nodeok
:oldnode
echo Node.js is too old for Electron 45. Install Node.js 24, delete desktop\node_modules, and run this again.
node -v
exit /b 1
:nodeok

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
set "BUILD_ID="
for /f %%I in ('node -p "require('./static/build.json').build"') do set "BUILD_ID=%%I"
if not defined BUILD_ID exit /b 1

if "%FILE_SERVICE_URL%"=="" goto done
if "%FILE_SERVICE_TOKEN%"=="" (
  echo FILE_SERVICE_URL is set but FILE_SERVICE_TOKEN is not. The installer was not uploaded.
  exit /b 1
)

echo Uploading installers to %FILE_SERVICE_URL% as build %BUILD_ID%
set "FOUND=0"
for %%F in (release\%BUILD_ID%\*.exe) do (
  echo Uploading %%~nxF
  curl --fail --silent --show-error --retry 3 -H "Authorization: Bearer %FILE_SERVICE_TOKEN%" -F "folderPath=lacodex/desktop/%BUILD_ID%" -F "file=@%%F;filename=%%~nxF" "%FILE_SERVICE_URL%/api/file/v1/installer" || exit /b 1
  echo.
  set "FOUND=1"
)
if "%FOUND%"=="0" (
  echo No .exe was found in desktop\release.
  exit /b 1
)

:done
echo.
echo Windows installer is in desktop\release\%BUILD_ID%
endlocal
