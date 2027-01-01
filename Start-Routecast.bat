@echo off
cd /d "%~dp0"
set "PY=py"
where py >nul 2>&1 || set "PY=python"
if not exist ".venv\Scripts\python.exe" (
  %PY% -m venv .venv || goto failed
)
set "PY=.venv\Scripts\python.exe"
"%PY%" -c "import django" 2>nul || "%PY%" -m pip install "Django>=5.2,<5.3" || goto failed
"%PY%" -m unittest || goto failed
echo Keep this window open. Press Ctrl+C to stop Routecast.
"%PY%" -c "import webbrowser; from app import application; from wsgiref.simple_server import make_server; s=make_server('127.0.0.1',8000,application); webbrowser.open('http://127.0.0.1:8000'); s.serve_forever()"
:failed
pause
