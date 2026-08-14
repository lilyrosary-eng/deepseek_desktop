# DeepSeek 桌面版

基于 Tauri 构建的 DeepSeek 桌面客户端，内置 DeepSeek Harness（dsh）本地服务，并可一键切换到官方网页对话。

## 项目简介

本项目是一个 Tauri 桌面壳，启动时自动拉起本地 DeepSeek Harness 服务并导航到其 Web UI（默认 `http://127.0.0.1:3080`）。应用内置一个悬浮模式切换器，可在 Harness 模式与官方网页对话模式（`chat.deepseek.com`）之间快速切换。

> 说明：本项目不提供 DeepSeek 服务本身；Harness 为本机运行的本地服务，网页对话模式访问官方网页端。

## 功能特点

- **Harness 模式**：自动启动内置 DeepSeek Harness（`harness/`），首次导航前探测端口就绪（60s 超时），失败时回退到官方网页对话
- **快速启动**：直跑 Harness 预编译产物（`apps/cli/lib/bin.js`），冷启动约 2.2s，优于 tsx 源码路径（约 14.5s）
- **模式切换**：悬浮按钮 + 抽屉式 UI，随时在 Harness 与网页对话之间切换，并显示 Harness 运行状态（启动中 / 运行中 / 启动失败）
- **多窗口**：拦截网页中的 `window.open` / `target="_blank"`，在独立小窗口中打开
- **退出清理**：应用退出时自动终止 Harness 进程树（Windows 下使用 `taskkill /T /F`）

## 开发环境要求

- Node.js `^22.19` 或 `>=24`
- pnpm
- Rust 工具链（用于 Tauri 构建）

## 本地运行

1. 安装并构建 Harness（仅首次或 harness 变更后需要）：

   ```bash
   cd harness
   pnpm install
   pnpm run build
   cd ..
   ```

2. 安装桌面壳依赖：

   ```bash
   pnpm install
   ```

3. 启动开发版应用：

   ```bash
   pnpm tauri dev
   ```

4. 打包生成安装文件：

   ```bash
   pnpm tauri build
   ```

### 环境变量

- `DSH_HARNESS_DIR`：指定 Harness 目录，默认取仓库根目录下的 `harness/`

### 日志

- Harness 日志写入应用日志目录下的 `harness.log`（可通过 `app.logDir()` 定位）

## 项目结构

- `src`：前端页面与注入式外壳 UI（`shell-ui.js`）
- `src-tauri`：Tauri 配置、Rust 后端与打包设置
  - `src/lib.rs`：窗口创建、Harness 启动编排、弹出窗口处理
  - `src/harness.rs`：Harness 进程管理（端口探测 / 启动 / 进程树清理）
- `harness`：内置 DeepSeek Harness 源码（vendored，构建产物供运行时直跑）

## 许可证

本项目采用 MIT 许可证。详情请查看 LICENSE 文件。

## 贡献说明

欢迎提交问题、建议或改进。你可以直接在仓库中提交 Pull Request。