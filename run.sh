#!/bin/bash
cd "$(dirname "$0")"

if [ ! -d "venv" ]; then
    echo "Creating virtual environment..."
    python3 -m venv venv
fi

if [ ! -f "venv/.deps_installed" ]; then
    echo "Installing dependencies..."
    ./venv/bin/pip install -r requirements.txt
    touch venv/.deps_installed
fi

echo "Starting app..."
./venv/bin/python app.py
