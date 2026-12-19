@echo off
cd /d "%~dp0"
where npm.cmd >nul 2>nul || (echo Bitte Node.js 24 LTS mit npm installieren und neu starten. & pause & exit /b 1)
if not exist node_modules\.package-lock.json call npm.cmd install --no-audit --no-fund
if errorlevel 1 goto ende
if not exist .env copy config.example .env
findstr HIER_EINTRAGEN .env >nul && (echo Token in der Datei ersetzen, speichern und Editor schliessen. & start /wait "" notepad.exe .env)
node --env-file=.env bot.js
:ende
pause

