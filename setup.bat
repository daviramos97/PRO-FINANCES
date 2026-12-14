@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

echo ==============================================================
echo   PRO FINANCES - Instalacao / Configuracao Inicial (setup.bat)
echo ==============================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [ERRO] Node.js nao encontrado no PATH.
    echo Instale o Node.js LTS em https://nodejs.org/ e execute novamente.
    pause
    exit /b 1
)

for /f "tokens=*" %%v in ('node -v') do set NODE_VER=%%v
echo [OK] Node.js detectado: %NODE_VER%

echo.
echo [1/4] Instalando dependencias (node_modules)...
if exist package-lock.json (
    call npm.cmd ci
    if errorlevel 1 (
        echo [AVISO] npm ci falhou, tentando npm install...
        call npm.cmd install
    )
) else (
    call npm.cmd install
)
if errorlevel 1 (
    echo [ERRO] Falha ao instalar dependencias.
    pause
    exit /b 1
)

echo.
echo [2/4] Compilando interface de producao (dist/)...
call npm.cmd run build
if errorlevel 1 (
    echo [ERRO] Falha ao gerar o build de producao.
    pause
    exit /b 1
)

echo.
echo [3/4] Verificando arquivo .env local desta maquina...
if not exist ".env" (
    copy /Y ".env.example" ".env" >nul
    echo [OK] Arquivo .env criado a partir de .env.example.
    echo      IMPORTANTE: confira DATA_DIR e WINDOW_MODE (fullscreen no PC / maximized no Notebook) no .env!
) else (
    echo [OK] Arquivo .env ja existe e foi preservado.
)

echo.
echo [4/4] Criando atalho na Area de Trabalho...
node scripts\criar_atalho.mjs
if errorlevel 1 (
    echo [AVISO] Nao foi possivel criar o atalho automaticamente.
)

echo.
echo ==============================================================
echo   Setup concluido! Voce ja pode abrir pelo atalho "PRO Finances".
echo ==============================================================
pause
