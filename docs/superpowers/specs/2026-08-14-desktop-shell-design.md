# DeepSeek 桌面壳：Harness + 网页对话双模式

日期：2026-08-14
状态：已批准设计

## 背景与目标

现有 `deepseek_desktop` 是一个 Tauri v2 应用，主窗口直接加载 `https://chat.deepseek.com`。`got-up/deepseek-harness-master` 是 DeepSeek Harness（dsh）开源仓库，通过 `dsh web` 在 `http://127.0.0.1:3080` 提供 Web UI。

目标：把 harness 源码复制进当前项目，由 Tauri 壳统一托管两个模式——**harness 模式**（本地 DeepSeek Harness Web UI）和**网页对话模式**（chat.deepseek.com）。窗口右上角有一个悬浮按钮，点击后从右侧滑出抽屉，抽屉内显示两个模式切换项 + harness 服务状态。

## 决策记录

- **harness 运行方式**：源码复制到本项目内，由 Tauri 壳启动（用户确认：以当前完整框架改造，允许升级依赖到最新）
- **默认模式**：harness 模式
- **按钮形式**：右上角悬浮按钮
- **抽屉内容**：两个模式切换项 + harness 服务状态信息
- **外壳 UI 实现**：单 webview + 注入脚本（方案 A）；iframe 方案因 chat.deepseek.com 的 X-Frame-Options 不可行；多 webview 方案复杂度高且无额外收益
- **pnpm**：统一升级到最新版本（harness 仓库要求 `pnpm@11.7.0`，当前机器为 9.12）

## 目录布局

```
deepseek_desktop/
├── harness/                  # 从 got-up 复制的 DeepSeek Harness 源码（含 pnpm-workspace）
├── src/
│   ├── index.html            # 保留，改造为“启动中”过渡页（spinner + 状态文字）
│   └── shell-ui.js           # 注入脚本：悬浮按钮 + 抽屉（Rust 编译期 include_str! 嵌入）
└── src-tauri/src/
    ├── main.rs               # 不变
    ├── lib.rs                # 窗口创建、注入脚本、生命周期
    └── harness.rs            # 新增：harness 进程管理模块
```

## 启动流程（harness.rs 状态机）

状态机：`Starting → Ready / Failed`

1. 应用启动 → 主窗口先加载本地 `index.html` 过渡页
2. Rust 以 `pnpm dsh web` 在 `harness/` 目录后台启动 harness 服务
   - `CREATE_NO_WINDOW` 标志防止 Windows 控制台闪窗
   - stdout/stderr 重定向到应用数据目录 `harness.log`
   - harness 目录路径可被环境变量 `DSH_HARNESS_DIR` 覆盖
3. 每 500ms 探测 `127.0.0.1:3080` 端口，最长 60 秒
4. 就绪 → `webview.navigate()` 到 `http://127.0.0.1:3080`；失败 → 导航到 `https://chat.deepseek.com`
5. 状态变化通过 `webview.eval()` 单向推送给注入脚本（不做反向 IPC，避免向第三方页面暴露命令接口）
6. 应用退出时用 `taskkill /T` 杀掉 harness 进程树

## 注入脚本（shell-ui.js）

自包含纯 JS，注入到 harness 与 chat 两个页面，每次导航自动重建。

### 悬浮按钮

- 右上角固定定位（距顶/右各 12px），48px 圆形半透明深色按钮，中间一个切换图标，`z-index` 极高，悬停加深

### 抽屉

- 点击按钮 → 300px 宽抽屉从右侧滑入（CSS transform 过渡 200ms）+ 半透明遮罩（点遮罩或 Esc 关闭）
- 内容：
  - 标题「模式切换」
  - **Harness 模式**：机器人图标 + 名称；副行显示状态（● 运行中 / ● 正在启动 / ● 启动失败，颜色区分），点击 → 导航到 `http://127.0.0.1:3080`
  - **网页对话模式**：对话框图标 + 名称 + 副行 `chat.deepseek.com`，点击 → 导航到 `https://chat.deepseek.com`
  - 当前模式高亮（按 `location.host` 判断）
- 选中模式后抽屉收起再导航

### 隔离与桥接

- 整个 UI 挂载在 Shadow DOM 中，样式完全隔离，不污染宿主页面
- 暴露 `window.__dshShell.setStatus(state, msg)` 供 Rust 通过 `eval()` 推送状态
- 脚本自身按当前 URL 判断模式

## 错误处理

| 场景 | 行为 |
|---|---|
| harness 启动失败 / 60s 超时 | 状态 = 失败，抽屉显示「启动失败」+ 日志路径提示；应用仍导航到网页对话模式 |
| 用户点了 harness 模式但服务没起来 | 页面显示连接错误，抽屉状态仍显示失败态 |
| 端口 3080 被占用 | harness 自身报错，日志可查；Rust 探测失败后走失败分支 |
| harness 进程被手动杀掉 | 状态由 Rust 推送更新 |

日志：harness 的 stdout/stderr 重定向到应用数据目录的 `harness.log`。

## 验证

- Rust 单元测试：端口探测/状态机逻辑（`cargo test`）
- 手动验收清单：
  1. 启动应用 → 过渡页 → 自动进入 harness UI
  2. 右上角出现悬浮按钮，点击抽屉滑出
  3. 切到网页对话 → chat.deepseek.com 正常，按钮/抽屉仍在
  4. 切回 harness → 正常返回
  5. 抽屉内 harness 状态显示「运行中」
  6. 模拟启动失败（临时改坏 cwd）→ 状态显示失败且进入聊天模式

## 范围说明

本次实施以开发模式（`pnpm tauri dev`）运行为准：Rust 从 PATH 取 `pnpm`，harness 目录为项目内 `harness/`。**打包分发**（把 harness 及 node_modules 捆绑进安装包、发布版路径解析）不在本次范围内，后续单独规划。

## 实施前置条件

- `npm i -g pnpm@latest`（升级 pnpm）
- harness 仓库首次 `pnpm install` + `pnpm run build`（耗时较长）
- 复制 `got-up/deepseek-harness-master` → `harness/`