@echo off
rem ASCII only: cmd.exe is fragile with UTF-8/BOM in .cmd files.
chcp 65001 >nul
cd /d %~dp0
set "PORT=8317"
rem Reuse the port the last instance actually took (it falls back when 8317 is reserved).
rem E3: runtime state lives in %LOCALAPPDATA%\JianpuCraft\runtime; the old in-tree .port is read-only fallback.
set "PORT_STATE=%LOCALAPPDATA%\JianpuCraft\runtime\.port"
if exist "%PORT_STATE%" set /p PORT=<"%PORT_STATE%"
if not exist "%PORT_STATE%" if exist "%~dp0.port" set /p PORT=<"%~dp0.port"

rem Local machine overrides (not in git): if local-env.cmd exists, let it set SHEET2JP_AI_ROOT / SHEETSAGE2_OUT_ROOT.
rem Template: local-env.cmd.example. No machine-specific drive fallback is built into this launcher.
set "LOCAL_ENV_CMD=%~dp0local-env.cmd"
if exist "%LOCAL_ENV_CMD%" call "%LOCAL_ENV_CMD%"

rem Pick a real Python: the Microsoft Store alias "python.exe" only opens the Store.
set "PY="
python -c "import sys" >nul 2>&1 && set "PY=python"
if not defined PY py -3 -c "import sys" >nul 2>&1 && set "PY=py -3"
if defined PY goto :have_python
echo Python 3 not found. Run install.cmd first, or install Python 3.12.
pause
exit /b 1

:have_python
rem Already running? Ask the port who it is. "port is listening" alone proves nothing:
rem it can be another program, or a stale instance of this very service.
set "WHO=NONE"
for /f "delims=" %%s in ('%PY% "%~dp0server_probe.py" %PORT%') do set "WHO=%%s"
if not "%WHO:~0,4%"=="OURS" goto :not_ours
echo Already running on port %PORT% - opening the page, not starting a second copy.
start "" "http://127.0.0.1:%PORT%/"
exit /b 0

:not_ours
if not "%WHO%"=="OTHER" goto :pick_port
echo Port %PORT% answers but is not this service. Picking another port.
set "PORT=8317"

:pick_port
rem Hyper-V / WSL / Docker reserve TCP ranges: a bind inside one fails with WinError 10013
rem even though netstat shows nothing listening. Pick a port that really binds.
set "PICKED="
for /f "delims=" %%p in ('%PY% "%~dp0pick_port.py" %PORT%') do set "PICKED=%%p"
if defined PICKED goto :port_ready
echo No bindable local port found near the default. Check:
echo   netsh interface ipv4 show excludedportrange protocol=tcp
pause
exit /b 1

:port_ready
set "PORT=%PICKED%"
rem Optional read roots for the local file browser / audio picker / import.
rem Explicit only (no drive-wide default): set before running, e.g.
rem   set "JP_ALLOWED_ROOTS=D:\Music;E:\MoreMusic"
rem Changing it needs a server restart; the web page cannot widen access.
if defined JP_ALLOWED_ROOTS echo Extra read roots: %JP_ALLOWED_ROOTS%
if not defined JP_ALLOWED_ROOTS echo Extra read roots: none - refused paths can be added via JP_ALLOWED_ROOTS before start.
rem The page opens only after this port answers /api/ping as this service, so an instance
rem that fails to bind (port already used) no longer drags the browser up with it.
start "" /b %PY% "%~dp0server_probe.py" --open-when-ready %PORT%
%PY% server.py %PORT%
echo.
echo Server stopped. If it exited with an error, the message is above.
pause
