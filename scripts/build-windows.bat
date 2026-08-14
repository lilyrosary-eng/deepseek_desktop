@echo off
REM DeepSeek 桌面版 —— Windows 打包脚本（cmd 版）
REM 用法：在仓库根目录双击或执行  scripts\build-windows.bat
REM 产物：target\release\bundle\nsis\*.exe

setlocal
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
