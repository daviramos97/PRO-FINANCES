@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ==============================================
echo Iniciando PRO Finances (modo diagnostico)...
echo ==============================================
node launcher\launcher.mjs
if errorlevel 1 pause
