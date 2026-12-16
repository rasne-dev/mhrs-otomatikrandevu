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
set "GRADLE_FILE=android\app\build.gradle"
set "DIST_DIR=dist"
set "ARTIFACT_JS=%DIST_DIR%\%SCRIPT_FILE%"
set "ARTIFACT_APK=%DIST_DIR%\mhrs-takipci.apk"
set "GRADLE_BIN=%USERPROFILE%\.gradle\wrapper\dists\gradle-8.14.3-bin\cv11ve7ro1n3o1j4so8xd9n66\gradle-8.14.3\bin\gradle.bat"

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

set "CUR_CODE="
if exist "%GRADLE_FILE%" (
    for /f "tokens=2" %%c in ('findstr /c:"versionCode" "%GRADLE_FILE%"') do (
        if not defined CUR_CODE set "CUR_CODE=%%c"
    )
)
if defined CUR_CODE (
    if "%KEEP_VERSION%"=="1" (
        set "NEXT_CODE=%CUR_CODE%"
    ) else (
        set /a "NEXT_CODE=%CUR_CODE%+1"
    )
)

if "%DRY_RUN%"=="1" (
    echo [DRY-RUN] Mevcut surum : %CUR_VER% ^(versionCode: %CUR_CODE%^)
    echo [DRY-RUN] Hedef surum  : %NEXT_VER% ^(versionCode: %NEXT_CODE%^)
    echo [DRY-RUN] Dogrulama    : node --check %SCRIPT_FILE% ^&^& node %TEST_FILE%
    echo [DRY-RUN] APK derleme  : android assembleRelease
    echo [DRY-RUN] Cikti JS     : %ARTIFACT_JS%
    echo [DRY-RUN] Cikti APK    : %ARTIFACT_APK%
    exit /b 0
)

if not "%NEXT_VER%"=="%CUR_VER%" (
    node -e "const fs=require('fs');const p='mhrs-otomatikrandevu.user.js';const s=fs.readFileSync(p,'utf8');const u=s.replace(/(\/\/\s*@version\s+)\d+\.\d+\.\d+/,'$1%NEXT_VER%');if(s===u){process.exit(1);}fs.writeFileSync(p,u,'utf8');"
    if errorlevel 1 (
        echo [HATA] Userscript surumu guncellenemedi.
        exit /b 1
    )
    if exist "%GRADLE_FILE%" (
        node -e "const fs=require('fs');const p='android/app/build.gradle';let s=fs.readFileSync(p,'utf8');s=s.replace(/versionCode\s+\d+/,'versionCode %NEXT_CODE%').replace(/versionName\s+'[^']+'/,'versionName \x27%NEXT_VER%\x27');fs.writeFileSync(p,s,'utf8');"
        if errorlevel 1 (
            echo [HATA] Android build.gradle surumu guncellenemedi.
            exit /b 1
        )
    )
)

echo [1/4] Sozdizimi kontrolu...
node --check "%SCRIPT_FILE%"
if errorlevel 1 (
    echo [HATA] Sozdizimi kontrolu basarisiz.
    exit /b 1
)

echo [2/4] Birim testleri...
node "%TEST_FILE%"
if errorlevel 1 (
    echo [HATA] Testler basarisiz.
    exit /b 1
)

echo [3/4] Dagitim JS hazirlaniyor...
if not exist "%DIST_DIR%" mkdir "%DIST_DIR%"
copy /y "%SCRIPT_FILE%" "%ARTIFACT_JS%" >nul
if errorlevel 1 (
    echo [HATA] JS dosyasi kopyalanamadi.
    exit /b 1
)

if exist "%GRADLE_FILE%" (
    echo [4/4] Android APK derleniyor...
    if not exist "android\key.properties" (
        echo [HATA] android\key.properties yok; release imzasi icin Drive yedeginden geri yukleyin.
        exit /b 1
    )
    if not exist "%GRADLE_BIN%" (
        echo [HATA] Gradle bulunamadi: %GRADLE_BIN%
        exit /b 1
    )
    pushd android
    call "%GRADLE_BIN%" assembleRelease --no-daemon --console=plain
    set "G_ERR=!errorlevel!"
    popd
    if not "!G_ERR!"=="0" (
        echo [HATA] Android APK derlemesi basarisiz.
        exit /b 1
    )
    if not exist "android\app\build\outputs\apk\release\app-release.apk" (
        echo [HATA] APK ciktisi bulunamadi.
        exit /b 1
    )
    copy /y "android\app\build\outputs\apk\release\app-release.apk" "%ARTIFACT_APK%" >nul
    if errorlevel 1 (
        echo [HATA] APK kopyalanamadi.
        exit /b 1
    )
)

echo.
echo [TAMAM] Surum: %CUR_VER% -^> %NEXT_VER% ^(versionCode: %CUR_CODE% -^> %NEXT_CODE%^)
echo [TAMAM] JS   : %ARTIFACT_JS%
if exist "%ARTIFACT_APK%" echo [TAMAM] APK  : %ARTIFACT_APK%
exit /b 0
