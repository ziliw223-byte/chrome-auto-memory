@echo off
rem setup.bat - double-click to start the setup wizard (Chinese UI).
rem If you need boot autostart registration, right-click this file and
rem choose "Run as administrator" instead of double-clicking.
chcp 65001 >nul
cd /d "%~dp0"
set "PATH=%ProgramFiles%\nodejs;%PATH%"
node runner\wizard.mjs
pause
