@echo off
title EcoTransit Server
echo ==============================================
echo   Starting EcoTransit Web App on port 8000...
echo ==============================================
cd /d "%~dp0"

echo.
echo [1/2] Launching bus simulator in background...
start "EcoTransit Simulator" cmd /c "python -m simulator.simulate --bus BMSIT-R02-B01 --key demo-key --loop --speed-scale 4 --tick 2"

echo [2/2] Starting FastAPI web server...
echo.
echo Application will be live at: http://localhost:8000
echo (Keep this window open while using the app)
echo.

python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000
pause
