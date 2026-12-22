@echo off
setlocal enabledelayedexpansion

cd /d "%~dp0"

set "VENV_DIR=%~dp0.venv"
set "VENV_PY=%VENV_DIR%\Scripts\python.exe"
set "VENV_PIP=%VENV_DIR%\Scripts\pip.exe"

echo =====================================================================
echo   Laconic External Multi-App Proxy Service
echo =====================================================================

if not exist "%VENV_PY%" (
    echo [setup] Creating virtual environment in .venv ...
    python -m venv "%VENV_DIR%"
    if errorlevel 1 (
        echo [error] Failed to create Python virtual environment. Ensure Python 3.11+ is on PATH.
        pause
        exit /b 1
    )
    echo [setup] Installing dependencies from requirements.txt ...
    "%VENV_PIP%" install --upgrade pip >nul
    "%VENV_PIP%" install -r requirements.txt
    if errorlevel 1 (
        echo [error] Failed to install dependencies.
        pause
        exit /b 1
    )
) else (
    "%VENV_PY%" -c "import fastapi, uvicorn, httpx, dotenv" >nul 2>&1
    if errorlevel 1 (
        echo [setup] Installing missing dependencies from requirements.txt ...
        "%VENV_PIP%" install -r requirements.txt
        if errorlevel 1 (
            echo [error] Failed to install dependencies.
            pause
            exit /b 1
        )
    )
)

set "PROXY_HOST=0.0.0.0"
set "PROXY_PORT=8090"
set "PROXY_CONNECT_PORT=8091"

if exist ".env" (
    for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
        set "LINE=%%A"
        if not "!LINE!"=="" if not "!LINE:~0,1!"=="#" (
            if /i "%%A"=="PROXY_HOST" set "PROXY_HOST=%%B"
            if /i "%%A"=="PROXY_PORT" set "PROXY_PORT=%%B"
            if /i "%%A"=="PROXY_CONNECT_PORT" set "PROXY_CONNECT_PORT=%%B"
        )
    )
)

echo.
echo   Listen URL : http://%PROXY_HOST%:%PROXY_PORT%
echo   MCP tunnel : %PROXY_HOST%:%PROXY_CONNECT_PORT%
echo   Health     : http://127.0.0.1:%PROXY_PORT%/health
echo   App Stats  : http://127.0.0.1:%PROXY_PORT%/stats
echo   Call Logs  : http://127.0.0.1:%PROXY_PORT%/logs  (and logs\proxy.log)
echo   Config     : apps.json
echo.
echo   Press Ctrl+C to stop.
echo =====================================================================
echo.

"%VENV_PY%" -m proxy_service.serve
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
    echo.
    echo [error] External proxy exited with code %EXIT_CODE%.
    pause
)
exit /b %EXIT_CODE%
