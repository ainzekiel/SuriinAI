@echo off
setlocal
if /i "%~1"=="email-test" (
  set "MAIL_SUPPRESS_SEND=false"
  set "ALLOW_LOCAL_EMAIL_LINKS=true"
  set "PUBLIC_APP_URL=http://127.0.0.1:5000"
  echo Email test mode: application emails are enabled. Open verification links on this PC.
)
cd /d "%~dp0"
echo Starting Suriin AI. Open http://127.0.0.1:5000/ after the server is ready.
echo The first startup may take a moment while the detection model loads.
if not exist ".venv\Scripts\python.exe" (
  echo Project Python environment is missing. Set up .venv first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" "web-application\app.py"
pause
