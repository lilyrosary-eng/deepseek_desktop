@echo off
REM DeepSeek 桌面版 —— Windows 打包脚本（cmd 版）
REM 用法：在仓库根目录双击或执行  scripts\build-windows.bat
REM 产物：target\release\bundle\nsis\*.exe
REM 日志：scripts\logs\Windows\build-YYYYMMDD-HHMMSS.log

setlocal
set "ROOT=%~dp0.."
for /f "tokens=1-3 delims=/ " %%a in ('date /t') do set "D=%%c%%a%%b"
for /f "tokens=1-2 delims=:." %%a in ("%time: =0%") do set "T=%%a%%b"
set "LOGDIR=%~dp0logs\Windows"
if not exist "%LOGDIR%" mkdir "%LOGDIR%"
set "LOG=%LOGDIR%\build-%D%-%T%.log"

REM 若尚未重定向到日志，则重新以自身重定向启动（保证日志完整捕获）
if not defined REENTRY (
    set "REENTRY=1"
    call :run > "%LOG%" 2>&1
    echo ==^> 日志已写入: %LOG%
    echo ==^> 以下为日志内容：
    type "%LOG%"
    goto :eof
)

:run
set "ROOT=%~dp0.."
echo ==^> 仓库根目录: %ROOT%

REM 1. 启用 Corepack 以锁定 pnpm 版本（package.json 中 packageManager: pnpm@9.12.0）
echo ==^> 启用 Corepack
corepack enable

REM 2. 构建内置 Harness（仅首次或 harness 变更后必需）
echo ==^> 构建 Harness
pushd "%ROOT%\harness"
call pnpm install
call pnpm run build
popd

REM 3. 安装桌面壳依赖
echo ==^> 安装桌面壳依赖
pushd "%ROOT%"
call pnpm install
popd

REM 4. 打包 Windows 安装包（nsis）
echo ==^> 打包 Windows (nsis)
call pnpm tauri build --bundles nsis

echo ==^> 完成。产物位于 target\release\bundle\nsis\
endlocal
