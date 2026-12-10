@echo off
setlocal EnableExtensions
REM ===========================================================================
REM  Laconic AI Workspace - install what is missing, then run (native Windows)
REM
REM    run.bat            install if needed, start LiteLLM (background, logged) + backend (this window)
REM    run.bat backend    backend only (LiteLLM not needed, or already running)
REM    run.bat install    install / update everything, then exit
REM    run.bat help       show this help
REM
REM  Installs only into project folders (backend\.venv, litellm\.venv).
REM  Re-installs automatically when a requirements file changes.
REM ===========================================================================

cd /d "%~dp0"
set "ROOT=%CD%"
set "MODE=%~1"
if "%MODE%"=="" set "MODE=all"
if /i "%MODE%"=="help" goto :help
if /i "%MODE%"=="all" goto :start
if /i "%MODE%"=="backend" goto :start
if /i "%MODE%"=="install" goto :start
echo Unknown option "%MODE%".
call :help
exit /b 1

:start
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"

REM ---- Step 1: prerequisites ------------------------------------------------
echo.
echo === [1/4] Checking prerequisites
where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Python is not on PATH. Install Python 3.12+ and reopen this window.
    exit /b 1
)
python --version
if not exist "%ROOT%\.env" (
    copy "%ROOT%\.env.example" "%ROOT%\.env" >nul
    echo [STOP] Created .env from .env.example.
    echo        Edit .env - DB_*, REDIS_*, AUTH_SECRET_KEY, SECRETS_ENCRYPTION_KEY, LITELLM_*, ANTHROPIC_API_KEY
    echo        then run run.bat again.
    exit /b 1
)

REM ---- Step 2: backend install + database migrations -------------------------
echo.
echo === [2/4] Backend: virtual environment and packages
if not exist "%ROOT%\backend\.venv\Scripts\python.exe" (
    python -m venv "%ROOT%\backend\.venv"
    if errorlevel 1 goto :fail
)
fc /b "%ROOT%\backend\requirements.txt" "%ROOT%\backend\.venv\.requirements.installed" >nul 2>nul
if errorlevel 1 (
    "%ROOT%\backend\.venv\Scripts\python.exe" -m pip install --upgrade pip
    "%ROOT%\backend\.venv\Scripts\python.exe" -m pip install -r "%ROOT%\backend\requirements.txt"
    if errorlevel 1 goto :fail
    copy /y "%ROOT%\backend\requirements.txt" "%ROOT%\backend\.venv\.requirements.installed" >nul
) else (
    echo     packages are up to date
)

echo     applying database migrations...
pushd "%ROOT%\backend"
".venv\Scripts\alembic.exe" upgrade head
if errorlevel 1 (
    popd
    goto :fail
)
popd

REM ---- Step 3: LiteLLM install + its database schema -------------------------
if /i "%MODE%"=="backend" goto :run
echo.
echo === [3/4] LiteLLM: virtual environment, packages, Prisma client, schema
if not exist "%ROOT%\litellm\.venv\Scripts\python.exe" (
    python -m venv "%ROOT%\litellm\.venv"
    if errorlevel 1 goto :fail
)
set "NEED_PRISMA=0"
fc /b "%ROOT%\litellm\requirements.txt" "%ROOT%\litellm\.venv\.requirements.installed" >nul 2>nul
if errorlevel 1 (
    "%ROOT%\litellm\.venv\Scripts\python.exe" -m pip install --upgrade pip
    "%ROOT%\litellm\.venv\Scripts\python.exe" -m pip install -r "%ROOT%\litellm\requirements.txt"
    if errorlevel 1 goto :fail
    set "NEED_PRISMA=1"
    if exist "%ROOT%\litellm\.venv\.migrated" del "%ROOT%\litellm\.venv\.migrated"
) else (
    echo     packages are up to date
)
if "%NEED_PRISMA%"=="1" goto :prisma
goto :migrate

:prisma
echo     generating the Prisma client...
set "OLDPATH=%PATH%"
set "PATH=%ROOT%\litellm\.venv\Scripts;%PATH%"
pushd "%ROOT%\litellm"
"%ROOT%\litellm\.venv\Scripts\python.exe" -c "import litellm.proxy, os, subprocess, sys; s = os.path.join(os.path.dirname(litellm.proxy.__file__), 'schema.prisma'); sys.exit(subprocess.call([os.path.join(os.path.dirname(sys.executable), 'prisma.exe'), 'generate', '--schema', s]))"
set "PRISMA_RC=%ERRORLEVEL%"
popd
set "PATH=%OLDPATH%"
if not "%PRISMA_RC%"=="0" goto :fail
copy /y "%ROOT%\litellm\requirements.txt" "%ROOT%\litellm\.venv\.requirements.installed" >nul

:migrate
if exist "%ROOT%\litellm\.venv\.migrated" (
    echo     LiteLLM database schema already applied
    goto :run
)
echo     applying LiteLLM database schema - this can take a few minutes...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\start-litellm.ps1" -MigrateOnly
if errorlevel 1 goto :fail
echo done> "%ROOT%\litellm\.venv\.migrated"

REM ---- Step 4: run ---------------------------------------------------------------
:run
if /i "%MODE%"=="install" (
    echo.
    echo Install complete. Start everything with: run.bat
    exit /b 0
)
echo.
echo === [4/4] Starting services
if /i "%MODE%"=="all" (
    echo     LiteLLM gateway: starting in the background, http://127.0.0.1:4000 - waits until ready, 1-4 minutes
    echo     LiteLLM logs: var\logs\litellm.log and var\logs\litellm.log.err
    powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\start-litellm.ps1"
    if errorlevel 1 (
        echo [ERROR] LiteLLM did not start. See var\logs\litellm.log.err
        exit /b 1
    )
)
REM The API reads .env itself; never pass the operator's own Anthropic settings to it.
set "ANTHROPIC_API_KEY="
set "ANTHROPIC_BASE_URL="
set "ANTHROPIC_AUTH_TOKEN="
echo     Backend API: http://127.0.0.1:8000/api/v1/docs   - Ctrl+C stops the backend; scripts\stop.ps1 stops LiteLLM too
echo.
cd /d "%ROOT%\backend"
".venv\Scripts\python.exe" run.py
exit /b %ERRORLEVEL%

:fail
echo.
echo [ERROR] The step above failed. Read the messages above, fix the cause and run run.bat again.
exit /b 1

:help
echo.
echo Usage:
echo   run.bat            install if needed, then start LiteLLM in the background and the backend
echo   run.bat backend    backend only
echo   run.bat install    install / update only
echo   run.bat help       this help
exit /b 0
