@echo off
rem Torus Morphogenesis: serves the Torus Labs on this PC only and opens Morphogenesis.
rem Texture Lab and Morphogenesis share one local address, so looks pass between them.
cd /d "%~dp0dist"
set PORT=8765
curl -sf -o NUL http://127.0.0.1:%PORT%/handoff.js >nul 2>nul && (start "" "http://127.0.0.1:%PORT%/motion.html" & exit /b 0)
set PY=
where py >nul 2>nul && set PY=py -3
if not defined PY where python >nul 2>nul && set PY=python
if not defined PY if exist "D:\Claude\Torus Growth v55\_ml\venv\Scripts\python.exe" set PY="D:\Claude\Torus Growth v55\_ml\venv\Scripts\python.exe"
if not defined PY (
  echo Python was not found. Install Python 3 from python.org, then run this again.
  pause
  exit /b 1
)
start "" "http://127.0.0.1:%PORT%/motion.html"
echo Torus Labs are running at http://127.0.0.1:%PORT%  (close this window to stop them)
%PY% -m http.server %PORT% --bind 127.0.0.1
