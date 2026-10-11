@echo off
title MyNavAI Launcher

cd /d "%~dp0"

set METEOFRANCE_HEADFUL=1

echo.
echo ==============================
echo        MyNavAI
echo ==============================
echo.
echo Starting server...

start "MyNavAI Server" /min cmd /k "node server.js"

rem Wait approximately 500 ms
powershell -NoProfile -Command "Start-Sleep -Milliseconds 500"

echo Opening browser...
start "" http://localhost:3000

exit
