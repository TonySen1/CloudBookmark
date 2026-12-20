@echo off
cd /d "%~dp0"
if not exist apps\web\dist\index.html (
 call pnpm build
 if errorlevel 1 goto failed
)
call pnpm local
:failed
pause
