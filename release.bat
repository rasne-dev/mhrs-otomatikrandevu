@echo off
setlocal enabledelayedexpansion

set "DRY_RUN=0"
set "KEEP_VERSION=0"

:parse_args
if "%~1"=="" goto args_done
if /i "%~1"=="--dry-run" set "DRY_RUN=1"
if /i "%~1"=="--keep-version" set "KEEP_VERSION=1"
shift
goto parse_args
:args_done

set "SCRIPT_FILE=mhrs-otomatikrandevu.user.js"
set "TEST_FILE=test\logic.test.js"
set "DIST_DIR=dist"
set "ARTIFACT=%DIST_DIR%\%SCRIPT_FILE%"

where node >nul 2>&1
if errorlevel 1 (
    echo [HATA] Node.js bulunamadi.
    exit /b 1
)

if not exist "%SCRIPT_FILE%" (
    echo [HATA] %SCRIPT_FILE% bulunamadi.
    exit /b 1
)

if not exist "%TEST_FILE%" (
    echo [HATA] %TEST_FILE% bulunamadi.
    exit /b 1
)

set "CUR_VER="
for /f "tokens=3" %%v in ('findstr /c:"// @version" "%SCRIPT_FILE%"') do (
    if not defined CUR_VER set "CUR_VER=%%v"
)
if not defined CUR_VER (
    echo [HATA] %SCRIPT_FILE% icinde @version bulunamadi.
    exit /b 1
)

if "%KEEP_VERSION%"=="1" (
    set "NEXT_VER=%CUR_VER%"
) else (
    for /f "tokens=1,2,3 delims=." %%a in ("%CUR_VER%") do (
        set /a "MAJ=%%a"
        set /a "MIN=%%b"
        set /a "PAT=%%c"
    )
    set /a "PAT+=1"
    if !PAT! GTR 9 (
        set /a "PAT=0"
        set /a "MIN+=1"
    )
    if !MIN! GTR 9 (
        set /a "MIN=0"
        set /a "MAJ+=1"
    )
    set "NEXT_VER=!MAJ!.!MIN!.!PAT!"
)

if "%DRY_RUN%"=="1" (
    echo [DRY-RUN] Mevcut surum : %CUR_VER%
    echo [DRY-RUN] Hedef surum  : %NEXT_VER%
    echo [DRY-RUN] Dogrulama    : node --check %SCRIPT_FILE% ^&^& node %TEST_FILE%
    echo [DRY-RUN] Cikti dosyasi: %ARTIFACT%
    exit /b 0
)

if not "%NEXT_VER%"=="%CUR_VER%" (
    node -e "const fs=require('fs');const p='mhrs-otomatikrandevu.user.js';const s=fs.readFileSync(p,'utf8');const u=s.replace(/(\/\/\s*@version\s+)\d+\.\d+\.\d+/,'$1%NEXT_VER%');if(s===u){process.exit(1);}fs.writeFileSync(p,u,'utf8');"
    if errorlevel 1 (
        echo [HATA] Surum guncellenemedi.
        exit /b 1
    )
)

echo [1/3] Sozdizimi kontrolu...
node --check "%SCRIPT_FILE%"
if errorlevel 1 (
    echo [HATA] Sozdizimi kontrolu basarisiz.
    exit /b 1
)

echo [2/3] Birim testleri...
node "%TEST_FILE%"
if errorlevel 1 (
    echo [HATA] Testler basarisiz.
    exit /b 1
)

echo [3/3] Dagitim ciktisi hazirlaniyor...
if not exist "%DIST_DIR%" mkdir "%DIST_DIR%"
copy /y "%SCRIPT_FILE%" "%ARTIFACT%" >nul
if errorlevel 1 (
    echo [HATA] Cikti dosyasi kopyalanamadi.
    exit /b 1
)

echo.
echo [TAMAM] Surum: %CUR_VER% -^> %NEXT_VER%
echo [TAMAM] Cikti: %ARTIFACT%
exit /b 0
