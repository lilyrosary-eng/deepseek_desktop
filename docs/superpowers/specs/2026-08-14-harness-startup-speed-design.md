# DeepSeek 桌面壳：harness 启动提速设计

日期：2026-08-14
状态：已批准

## 背景与根因

桌面壳在启动时经 `cmd /c pnpm dsh web` 拉起 harness 服务器，实测端口 3080 就绪耗时约 **14.5 秒**。

根因：harness 根 `package.json` 的 `dsh` 脚本为 `node --import tsx/esm apps/cli/src/bin.ts`，即从 TypeScript 源码经 tsx 现场转换运行（harness 的开发模式，见其 AGENTS.md "run one task from source"）。tsx 冷启动加载整棵源码树，非常慢。

对照实验：直接执行构建产物 `node apps/cli/lib/bin.js web`，端口就绪耗时约 **2.16 秒**（7 倍提升）。构建产物由 harness 根 `pnpm run build` 生成（`apps/cli/lib/`，tsdown 输出），本机已构建。

## 目标

- harness 服务器启动（spawn → 端口就绪）从 ~14.5s 降至 ~2.2s
- 端口探测延迟从 ≤500ms 降至 ≤100ms
- 非目标：Node 服务器冷启动的物理下限（约 2s）之外的优化；毫秒级目标仅适用于 UI 反馈（状态推送，现状已是毫秒级，不改）

## 改动设计

### 1. `spawn_harness`（src-tauri/src/harness.rs:58）

- 不再经 `cmd /c pnpm dsh web`，改为直接 spawn：`node <harness_dir>\apps\cli\lib\bin.js web`
- `node.exe` 是真正的可执行文件，可被 CreateProcess 直接解析，无需 cmd /c 包装
- 保持 `current_dir(cwd)`（harness 根）、stdout/stderr 重定向到 harness.log、`CREATE_NO_WINDOW`
- spawn 前校验 `<harness_dir>\apps\cli\lib\bin.js` 存在；缺失时返回带提示的 `io::Error`（提示需要 `pnpm install && pnpm run build`），由现有失败路径写入 harness.log 并进入 failed 状态

### 2. `wait_for_port` 调用（src-tauri/src/lib.rs）

- 轮询间隔 500ms → 100ms，端口就绪探测延迟从 ≤500ms 降到 ≤100ms

### 3. 测试与验证

- 现有 5 个单测均不涉及 `spawn_harness`，无需改动；`cargo test` 应全绿
- 实测验证：应用启动后端口就绪耗时（期望 ~2.2s），并确认抽屉状态 starting → ready

## 影响面

- 不触碰注入脚本（shell-ui.js）、导航逻辑、进程清理（kill_process_tree）、状态推送
- harness 目录未构建（`apps/cli/lib/bin.js` 缺失）时行为退化为明确的失败提示（需先构建），与现状相比错误信息更清晰
