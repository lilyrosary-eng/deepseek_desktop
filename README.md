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
- **pnpm**（强制）：`package.json` 已声明 `packageManager: pnpm@9.12.0`，请使用 pnpm 而非 npm/yarn，避免锁文件与依赖解析不一致
- Rust 工具链（用于 Tauri 构建）

> 安装依赖时若提示 `packageManager` 版本不符，请先 `corepack enable` 启用 Corepack，它会自动拉取对应的 pnpm 版本。

### Linux 构建依赖

Tauri v2 在 Linux 上依赖系统 WebView 与 GTK 运行库，构建前需在发行版上安装（Ubuntu / Debian 示例）：

```bash
sudo apt update
sudo apt install -y libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev
```

- 其他发行版：Fedora 用 `dnf install webkit2gtk4.1-devel gtk3-devel`（包名略有差异）；Arch 用 `pacman -S webkit2gtk-4.1 gtk3 libappindicator-gtk3 librsvg`。
- Debian/Ubuntu 22.04 默认仍提供 `webkit2gtk-4.0`；本项目按 Tauri v2 默认要求 `4.1`，请确保系统源包含对应版本（22.04 需启用 `jammy-updates` 或升级到 24.04）。
- `tauri.conf.json` 已声明 `bundle.targets: ["nsis", "deb", "rpm", "appimage", "app", "dmg"]`，构建时会按当前平台只生成受支持的包（Windows 出 nsis，Linux 出 deb / rpm / appimage，macOS 出 app / dmg）。

### macOS 构建依赖

Tauri v2 在 macOS 上依赖系统 Clang / Xcode 命令行工具与 WebKit，构建前需准备：

```bash
xcode-select --install
```

- 需 macOS 10.15 及以上（本项目 `bundle.macOS.minimumSystemVersion` 已设为 `10.15`）。
- 未配置苹果开发者账号时，`tauri.conf.json` 的 `bundle.macOS.signingIdentity` 设为 `"-"` 进行临时自签名，可让本地构建出的 `.app` / `.dmg` 正常打开而不报「文件已损坏」。但分发给他人仍建议走正式开发者签名 + 公证（Notarization），否则他人下载会因 Gatekeeper 拦截。
- 注意架构差异：Apple Silicon（arm64）与 Intel（x64）需分别对应构建，或在本机用 `pnpm tauri build --target universal-apple-darwin` 产出通用二进制（耗时更长）。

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

   - Windows：生成 `target/release/bundle/nsis/*.exe` 安装包。
   - Linux：生成 `target/release/bundle/deb/*.deb`、`rpm/*.rpm`、`appimage/*.AppImage`（依赖系统库见上文「Linux 构建依赖」）。
   - macOS：生成 `target/release/bundle/macos/*.app`、`dmg/*.dmg`（依赖见上文「macOS 构建依赖」）。
   - 仅构建某个包可用 `--bundles` 指定，例如 `pnpm tauri build --bundles deb appimage dmg`。

   仓库也提供一键打包脚本（按平台运行，**须在对应系统上执行**，因为 deb/rpm/AppImage 只能在 Linux 构建、app/dmg 只能在 macOS 构建，无法跨平台产出）：

   - Windows（本地 nsis）：`powershell -ExecutionPolicy Bypass -File scripts/build-windows.ps1`
   - Linux（deb / rpm / AppImage）：`bash scripts/build-linux.sh`
   - macOS（app / dmg）：`bash scripts/build-macos.sh`

   各脚本会自动启用 Corepack 锁定 pnpm 版本、构建内置 Harness、安装桌面壳依赖，并把完整构建日志写入 `scripts/logs/{Windows,Linux,Mac}/`。

### 环境变量

- `DSH_HARNESS_DIR`：指定 Harness 目录，默认取仓库根目录下的 `harness/`

### 日志

- Harness 日志写入应用日志目录下的 `harness.log`（可通过 `app.logDir()` 定位）

## 外壳 UI 与窗口行为

桌面壳通过 `src/shell-ui.js` 注入到主窗口（以 Shadow DOM 隔离，避免污染 DeepSeek 页面样式），提供以下界面与行为：

- **悬浮切换按钮**：固定在窗口右上角（距顶 64px、距右 12px，40×40 圆形半透明按钮），点击展开模式切换抽屉。
- **模式切换抽屉**：从右侧滑出的全透明悬浮面板（仅靠描边与投影勾勒边界，保留体积感与悬浮感），列出 Harness 模式 / 网页对话模式并显示 Harness 运行状态。点击任意模式即导航切换。
- **多窗口弹出**：拦截页面内的 `window.open` 与 `target="_blank"`，在固定尺寸（900×600）的独立窗口中打开外部链接，不依赖主窗口尺寸。
- **文件拖放**：主窗口配置 `dragDropEnabled: false`，由 Tauri 不接管文件拖放，交由 DeepSeek 网页自身处理（与网页端体验一致）。

### 已知限制

- **无法用 iframe 内嵌官方页面**：`chat.deepseek.com` 设置了 `Content-Security-Policy: frame-ancestors 'none'`，因此不能通过 iframe 嵌套加载，应用改为直接导航到该地址。
- **远程页面不受本地 CSP 约束**：`tauri.conf.json` 中的 `security.csp` 仅作用于本地 `index.html`；加载 `https://chat.deepseek.com` 等远程页面时，其自身 CSP 生效。
- **外壳 UI 仅注入主窗口**：弹出窗口为纯外部页面，不含悬浮切换按钮与抽屉。

## 项目结构

- `src`：前端页面与注入式外壳 UI（`shell-ui.js`）
- `src-tauri`：Tauri 配置、Rust 后端与打包设置
  - `tauri.conf.json`：`withGlobalTauri: false`、`security.csp`（仅约束本地页）、`bundle.targets: ["nsis", "deb", "rpm", "appimage", "app", "dmg"]`（按当前平台只生成受支持的包）；主窗口由 Rust 以 `WindowConfig` 创建（含 `dragDropEnabled: false`），不在配置中声明 `windows`
  - `src/lib.rs`：窗口创建、Harness 启动编排、弹出窗口处理
  - `src/harness.rs`：Harness 进程管理（端口探测 / 启动 / 进程树清理）
- `harness`：内置 DeepSeek Harness 源码（vendored，构建产物供运行时直跑）

### 版本管理与忽略项

- 包管理已统一为 **pnpm**（见 `package.json` 的 `packageManager`）。
- `.gitignore` 已忽略：`node_modules`、`/src-tauri/target/`、`/src-tauri/gen/`、`/.codebuddy/`、`.vscode`（保留 `extensions.json`）、`docs/`、`got-up/`、`.superpowers/`、`.worktrees/`。
  - `docs/`、`got-up/`、`.superpowers/`、`.worktrees/` 此前已被跟踪，需执行 `git rm --cached -r <目录>` 后提交，忽略才会生效（请勿误提交这些目录）。

## 许可证

本项目采用 MIT 许可证。详情请查看 LICENSE 文件。

## 贡献说明

欢迎提交问题、建议或改进。你可以直接在仓库中提交 Pull Request。