@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

echo ==============================================================
echo   PRO FINANCES - Atualizacao de Codigo via GitHub
echo ==============================================================
echo.

where git >nul 2>&1
if errorlevel 1 (
    echo [ERRO] Git nao encontrado no PATH.
    pause
    exit /b 1
)

for /f "tokens=*" %%h in ('git rev-parse HEAD') do set HEAD_ANTES=%%h

echo [1/3] Buscando atualizacoes (git pull --ff-only)...
git pull --ff-only
if errorlevel 1 (
    echo.
    echo [ERRO] Nao foi possivel atualizar com fast-forward.
    echo Verifique se ha alteracoes locais pendentes com "git status".
    pause
    exit /b 1
)

for /f "tokens=*" %%h in ('git rev-parse HEAD') do set HEAD_DEPOIS=%%h

if "%HEAD_ANTES%"=="%HEAD_DEPOIS%" (
    echo.
    echo [OK] O sistema ja esta na versao mais recente!
    if not exist "dist\index.html" (
        echo [INFO] Pasta dist\ ausente; gerando build...
        call npm.cmd run build
    )
    echo.
    pause
    exit /b 0
)

echo.
echo [2/3] Commits aplicados:
git log --oneline %HEAD_ANTES%..%HEAD_DEPOIS%
echo.

set NEED_INSTALL=0
set NEED_BUILD=0

for /f "delims=" %%f in ('git diff --name-only %HEAD_ANTES% %HEAD_DEPOIS%') do (
    if /I "%%f"=="package.json" set NEED_INSTALL=1& set NEED_BUILD=1
    if /I "%%f"=="package-lock.json" set NEED_INSTALL=1
    echo %%f | findstr /I /B "src/ public/ index.html vite.config.js tailwind.config.js postcss.config.js" >nul && set NEED_BUILD=1
)

if "!NEED_INSTALL!"=="1" (
    echo [3/3] Dependencias alteradas -> executando npm install...
    call npm.cmd install
    if errorlevel 1 (
        echo [ERRO] Falha ao atualizar dependencias.
        pause
        exit /b 1
    )
) else (
    echo [OK] package.json/package-lock.json inalterados (npm install dispensado).
)

if "!NEED_BUILD!"=="1" (
    echo [3/3] Frontend alterado -> compilando dist/...
    call npm.cmd run build
    if errorlevel 1 (
        echo [ERRO] Falha ao compilar frontend.
        pause
        exit /b 1
    )
) else if not exist "dist\index.html" (
    echo [3/3] Pasta dist\ ausente -> compilando dist/...
    call npm.cmd run build
) else (
    echo [OK] Frontend inalterado (build dispensado).
)

echo.
echo ==============================================================
echo   Atualizacao concluida com sucesso!
echo   As migracoes de banco serao aplicadas automaticamente ao abrir.
echo ==============================================================
pause
