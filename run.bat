@echo off
cd /d "%~dp0"

if not exist "venv" (
    echo Creating virtual environment...
    python -m venv venv
)

if not exist "venv\.deps_installed" (
    echo Installing dependencies...
    venv\Scripts\pip install -r requirements.txt
    echo. > venv\.deps_installed
)

echo Starting app...
venv\Scripts\python app.py
