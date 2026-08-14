# DeepSeek 桌面壳（Harness + 网页对话双模式）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在现有 Tauri 项目中复制并托管 DeepSeek Harness 源码，实现「harness 模式 / 网页对话模式」双模式桌面壳，右上角悬浮按钮滑出抽屉切换。

**Architecture:** Tauri v2 单 webview + 注入脚本。Rust 后台线程启动 `pnpm dsh web`（harness 源码位于项目内 `harness/`），探测 `127.0.0.1:3080` 端口后把主窗口从过渡页导航到 harness 或 chat 页面；`src/shell-ui.js` 通过 `initialization_script` 注入所有页面，在 Shadow DOM 中渲染悬浮按钮与抽屉；状态通过 `on_page_load` + `webview.eval()` 单向推送（无反向 IPC）。退出时 `taskkill /T` 清理进程树。

**Tech Stack:** Tauri 2.11（Rust 2021）、WebView2、纯原生 JS（无构建工具）、pnpm workspace（harness 源码）、Windows PowerShell。

## Global Constraints

- 目标平台：Windows（win32）。所有 `cfg(windows)` 相关代码仅此平台生效
- 端口固定 `127.0.0.1:3080`；harness 目录固定 `harness/`（可用环境变量 `DSH_HARNESS_DIR` 覆盖）
- 不向第三方页面（chat.deepseek.com / harness UI）开放 Tauri IPC——状态只通过 `eval()` 单向推送
- 注入 UI 必须挂载在 Shadow DOM 中，不污染宿主页面样式
- Node >= 22.19（本机 v26.3.1 满足）；pnpm 统一升级到最新（>= 11.7）
- 打包分发（把 harness 捆进安装包）不在本次范围；以 `pnpm tauri dev` 开发模式为准
- 代码风格：Rust 2021 edition、无注释（除非解释非显而易见的事实）；JS 无分号省略风格，IIFE 包裹
- 每次导航页面加载完成时（`PageLoadEvent::Finished`）向页面推送一次状态

---

### Task 1: 环境准备 — pnpm 升级、复制 harness 源码、安装与构建

**Files:**
- Create: `harness/`（从 `got-up/deepseek-harness-master` 整体复制）
- Modify: `.gitignore`（添加 `got-up/`，保留 untracked 状态不误提交）

**Interfaces:**
- Produces: `harness/` 目录含构建产物，`pnpm dsh web` 能启动并监听 `127.0.0.1:3080`。Task 4 的 `spawn_harness` 依赖此目录可运行。

- [ ] **Step 1: 升级 pnpm 到最新**

```powershell
npm install -g pnpm@latest
```

验证：

```powershell
pnpm --version
```

Expected: 版本 >= 11.7（harness 仓库 `packageManager` 要求 `pnpm@11.7.0`）。

- [ ] **Step 2: 复制 harness 源码**

```powershell
robocopy "C:\Users\Rosary\Desktop\deepseek_desktop\got-up\deepseek-harness-master" "C:\Users\Rosary\Desktop\deepseek_desktop\harness" /E /NFL /NDL /NJH /NJS
```

验证：`Test-Path "C:\Users\Rosary\Desktop\deepseek_desktop\harness\package.json"` 为 True，且 `harness\.gitignore` 存在（该仓库自带 .gitignore，会忽略 node_modules/dist 等）。

- [ ] **Step 3: 提交源码复制**

```powershell
git status --short
```

Expected: `harness/` 作为新目录出现，且不包含 node_modules 等生成物（仓库自带 .gitignore 生效）。

```powershell
Add-Content -Path .gitignore -Value "`ngot-up/"
```

随后确认 `got-up/` 不再出现在 `git status --short` 中。

```powershell
git add harness .gitignore
git commit -m "chore: 引入 DeepSeek Harness 源码（harness/）"
```

- [ ] **Step 4: 安装依赖（耗时较长）**

```powershell
pnpm install
```

workdir: `C:\Users\Rosary\Desktop\deepseek_desktop\harness`
Expected: 退出码 0，无 error 输出（耗时 5-15 分钟）。

- [ ] **Step 5: 构建（耗时较长）**

```powershell
pnpm run build
```

workdir: `C:\Users\Rosary\Desktop\deepseek_desktop\harness`
Expected: 退出码 0（tsc + tsdown + vite 前端构建，耗时 5-15 分钟）。

- [ ] **Step 6: 验证 `dsh web` 可启动并监听 3080**

```powershell
$p = Start-Process -FilePath "pnpm.cmd" -ArgumentList "dsh","web" -WorkingDirectory "C:\Users\Rosary\Desktop\deepseek_desktop\harness" -RedirectStandardOutput "$env:TEMP\dsh-check.out.log" -RedirectStandardError "$env:TEMP\dsh-check.err.log" -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 40
(Test-NetConnection -ComputerName 127.0.0.1 -Port 3080 -WarningAction SilentlyContinue).TcpTestSucceeded
taskkill /pid $p.Id /T /F
```

Expected: `TcpTestSucceeded` 为 True；`taskkill` 后无残留 node/pnpm 进程（`Get-Process node,pnpm -ErrorAction SilentlyContinue` 数量不增加）。若 40 秒不够，等 60 秒重试探测一次。失败时查看 `$env:TEMP\dsh-check.err.log` 诊断。

---

### Task 2: harness.rs — 进程管理与状态机（TDD）

**Files:**
- Create: `src-tauri/src/harness.rs`
- Modify: `src-tauri/src/lib.rs`（仅添加 `mod harness;` 一行）

**Interfaces:**
- Produces（Task 4 的 lib.rs 依赖以下精确签名）：
  - `pub enum HarnessStatus { Starting = 0, Ready = 1, Failed = 2 }`（`#[repr(u8)]`、`Clone + Copy + PartialEq + Eq + Debug`）
  - `impl HarnessStatus { pub fn label(self) -> &'static str; pub fn from_u8(value: u8) -> HarnessStatus }`
  - `pub fn port_open(addr: &str) -> bool`
  - `pub fn wait_for_port(addr: &str, timeout: Duration, interval: Duration) -> bool`
  - `pub fn open_log_file(path: &Path) -> io::Result<File>`
  - `pub fn spawn_harness(cwd: &Path, log: File) -> io::Result<Child>`
  - `pub fn kill_process_tree(child: &mut Child)`

- [ ] **Step 1: 写失败测试 + 模块骨架**

在 `src-tauri/src/lib.rs` 顶部添加 `mod harness;`，创建 `src-tauri/src/harness.rs`：

```rust
use std::fs::{File, OpenOptions};
use std::io;
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command};
use std::time::{Duration, Instant};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum HarnessStatus {
    Starting = 0,
    Ready = 1,
    Failed = 2,
}

impl HarnessStatus {
    pub fn label(self) -> &'static str {
        match self {
            HarnessStatus::Starting => "starting",
            HarnessStatus::Ready => "ready",
            HarnessStatus::Failed => "failed",
        }
    }

    pub fn from_u8(value: u8) -> HarnessStatus {
        match value {
            0 => HarnessStatus::Starting,
            1 => HarnessStatus::Ready,
            _ => HarnessStatus::Failed,
        }
    }
}

pub fn port_open(addr: &str) -> bool {
    TcpStream::connect(addr).is_ok()
}

pub fn wait_for_port(addr: &str, timeout: Duration, interval: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if port_open(addr) {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(interval);
    }
}

pub fn open_log_file(path: &Path) -> io::Result<File> {
    OpenOptions::new().create(true).append(true).open(path)
}

pub fn spawn_harness(cwd: &Path, log: File) -> io::Result<Child> {
    let mut command = Command::new("pnpm");
    command
        .args(["dsh", "web"])
        .current_dir(cwd)
        .stdout(log.try_clone()?)
        .stderr(log);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.spawn()
}

pub fn kill_process_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        let pid = child.id();
        let _ = Command::new("taskkill")
            .args(["/pid", &pid.to_string(), "/T", "/F"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .and_then(|mut taskkill| taskkill.wait());
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wait_for_port_true_when_listener_open() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        assert!(wait_for_port(&addr, Duration::from_secs(2), Duration::from_millis(20)));
    }

    #[test]
    fn wait_for_port_false_when_port_closed() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        drop(listener);
        assert!(!wait_for_port(&addr, Duration::from_millis(250), Duration::from_millis(30)));
    }

    #[test]
    fn port_open_reports_listener() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        assert!(port_open(&addr));
    }

    #[test]
    fn status_label_and_roundtrip() {
        assert_eq!(HarnessStatus::Starting.label(), "starting");
        assert_eq!(HarnessStatus::Ready.label(), "ready");
        assert_eq!(HarnessStatus::Failed.label(), "failed");
        assert_eq!(HarnessStatus::from_u8(0), HarnessStatus::Starting);
        assert_eq!(HarnessStatus::from_u8(1), HarnessStatus::Ready);
        assert_eq!(HarnessStatus::from_u8(2), HarnessStatus::Failed);
        assert_eq!(HarnessStatus::from_u8(99), HarnessStatus::Failed);
    }

    #[test]
    fn kill_process_tree_terminates_child() {
        let mut child = Command::new("cmd")
            .args(["/c", "ping -n 10 127.0.0.1 > nul"])
            .spawn()
            .unwrap();
        kill_process_tree(&mut child);
        for _ in 0..50 {
            if child.try_wait().unwrap().is_some() {
                return;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        panic!("child process still alive after kill_process_tree");
    }
}
```

- [ ] **Step 2: 运行测试确认当前状态**

```powershell
cargo test harness
```

workdir: `C:\Users\Rosary\Desktop\deepseek_desktop\src-tauri`

说明：本任务直接给出完整实现（上述代码即最终版），此步用于确认模块可编译、测试基线通过，无需人为制造失败。

- [ ] **Step 3: 提交**

```powershell
git add src-tauri/src/harness.rs src-tauri/src/lib.rs
git commit -m "feat: harness 进程管理模块（端口探测/启动/进程树清理）"
```

---

### Task 3: shell-ui.js — 注入脚本（悬浮按钮 + 抽屉）

**Files:**
- Create: `src/shell-ui.js`

**Interfaces:**
- Produces（Task 4 的 lib.rs 用 `include_str!` 嵌入；lib.rs 的 `on_page_load` 通过 `eval` 调用）：
  - `window.__dshShell.setStatus(state: 'starting'|'ready'|'failed', msg?: string)`
  - 挂载防重：`window.__dshShellMounted` 标志
  - 当前模式按 `location.host` 判断：`127.0.0.1:3080` / `localhost:3080` → harness；其余 → chat
  - harness 页面加载时自身即置为 `ready`

- [ ] **Step 1: 写完整实现**

创建 `src/shell-ui.js`：

```js
(() => {
  if (window.__dshShellMounted) return;
  window.__dshShellMounted = true;

  const HARNESS_HOSTS = ['127.0.0.1:3080', 'localhost:3080'];
  const HARNESS_URL = 'http://127.0.0.1:3080';
  const CHAT_URL = 'https://chat.deepseek.com';

  const STATUS_LABELS = { starting: '正在启动', ready: '运行中', failed: '启动失败' };

  const ICON_SWITCH =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></svg>';
  const ICON_BOT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 4v4"/><circle cx="9" cy="14" r="1"/><circle cx="15" cy="14" r="1"/><path d="M8 21v1M16 21v1"/></svg>';
  const ICON_CHAT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

  let status = 'starting';
  let statusMsg = '';

  const host = location.host;
  const currentMode = HARNESS_HOSTS.includes(host) ? 'harness' : 'chat';

  const root = document.createElement('div');
  root.id = 'dsh-shell-root';
  const shadow = root.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
      #btn {
        position: fixed; top: 12px; right: 12px; z-index: 2147483647;
        width: 48px; height: 48px; border-radius: 50%; border: none; cursor: pointer;
        background: rgba(20, 20, 20, 0.55); color: #fff;
        display: flex; align-items: center; justify-content: center;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.25);
        transition: background 0.15s;
      }
      #btn:hover { background: rgba(20, 20, 20, 0.8); }
      #btn svg { width: 24px; height: 24px; }
      #backdrop {
        position: fixed; inset: 0; z-index: 2147483646; background: rgba(0, 0, 0, 0.25);
        opacity: 0; pointer-events: none; transition: opacity 0.2s;
      }
      #backdrop.show { opacity: 1; pointer-events: auto; }
      #drawer {
        position: fixed; top: 0; right: 0; height: 100%; width: 300px; z-index: 2147483647;
        background: rgba(28, 28, 30, 0.96); color: #fff;
        transform: translateX(100%); transition: transform 0.2s ease;
        padding: 20px 16px; display: flex; flex-direction: column; gap: 8px;
        box-shadow: -4px 0 20px rgba(0, 0, 0, 0.3);
      }
      #drawer.show { transform: translateX(0); }
      #title { font-size: 15px; font-weight: 600; margin: 0 0 12px; }
      .item {
        display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 10px;
        cursor: pointer; border: none; background: transparent; color: #fff; text-align: left;
        transition: background 0.15s;
      }
      .item:hover { background: rgba(255, 255, 255, 0.08); }
      .item.active { background: rgba(77, 144, 254, 0.25); outline: 1px solid rgba(77, 144, 254, 0.6); }
      .item .icon {
        width: 36px; height: 36px; border-radius: 8px; flex-shrink: 0;
        display: flex; align-items: center; justify-content: center; background: rgba(255, 255, 255, 0.1);
      }
      .item .icon svg { width: 20px; height: 20px; }
      .item .meta { flex: 1; min-width: 0; }
      .item .name { font-size: 14px; font-weight: 500; display: block; }
      .item .sub { font-size: 12px; color: rgba(255, 255, 255, 0.55); margin-top: 2px; display: block; }
      .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
      .dot.ready { background: #34c759; }
      .dot.starting { background: #ffcc00; }
      .dot.failed { background: #ff3b30; }
    </style>
    <button id="btn" title="切换模式" aria-label="切换模式">${ICON_SWITCH}</button>
    <div id="backdrop"></div>
    <aside id="drawer" role="dialog" aria-label="模式切换">
      <h2 id="title">模式切换</h2>
      <button class="item" data-mode="harness">
        <span class="icon">${ICON_BOT}</span>
        <span class="meta">
          <span class="name">Harness 模式</span>
          <span class="sub"><span class="dot"></span><span class="status-text"></span></span>
        </span>
      </button>
      <button class="item" data-mode="chat">
        <span class="icon">${ICON_CHAT}</span>
        <span class="meta">
          <span class="name">网页对话模式</span>
          <span class="sub">chat.deepseek.com</span>
        </span>
      </button>
    </aside>
  `;

  const btn = shadow.getElementById('btn');
  const backdrop = shadow.getElementById('backdrop');
  const drawer = shadow.getElementById('drawer');
  const statusDot = shadow.querySelector('[data-mode="harness"] .dot');
  const statusText = shadow.querySelector('[data-mode="harness"] .status-text');

  function renderStatus() {
    statusDot.className = 'dot ' + status;
    statusText.textContent = statusMsg || STATUS_LABELS[status];
  }

  function setStatus(next, msg) {
    status = next;
    statusMsg = msg || '';
    renderStatus();
  }

  window.__dshShell = { setStatus };

  function openDrawer() {
    drawer.classList.add('show');
    backdrop.classList.add('show');
  }

  function closeDrawer() {
    drawer.classList.remove('show');
    backdrop.classList.remove('show');
  }

  btn.addEventListener('click', openDrawer);
  backdrop.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDrawer();
  });

  shadow.querySelectorAll('.item').forEach((item) => {
    if (item.dataset.mode === currentMode) item.classList.add('active');
    item.addEventListener('click', () => {
      closeDrawer();
      const url = item.dataset.mode === 'harness' ? HARNESS_URL : CHAT_URL;
      if (location.href !== url) location.href = url;
    });
  });

  if (currentMode === 'harness') setStatus('ready');
  renderStatus();
  document.body.appendChild(root);
})();
```

- [ ] **Step 2: 语法检查**

```powershell
node --check src\shell-ui.js
```

Expected: 退出码 0，无输出。

- [ ] **Step 3: 提交**

```powershell
git add src/shell-ui.js
git commit -m "feat: 注入式外壳 UI（悬浮按钮 + 模式切换抽屉）"
```

---

### Task 4: lib.rs 改造 + 过渡页 — 启动编排

**Files:**
- Modify: `src-tauri/src/lib.rs`（整体替换 run() 及新增 HarnessState）
- Modify: `src/index.html`（过渡页）

**Interfaces:**
- Consumes: Task 2 的 `harness` 模块全部导出；Task 3 的 `src/shell-ui.js`（`include_str!` 嵌入）
- Produces: 应用启动行为——先加载本地过渡页，harness 就绪后导航 `http://127.0.0.1:3080`，失败导航 `https://chat.deepseek.com`；每次 `PageLoadEvent::Finished` 向页面 eval 当前状态；退出时清理进程树。Task 5 依赖此行为验收。

- [ ] **Step 1: 重写过渡页 `src/index.html`**

```html
<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>DeepSeek 桌面助手</title>
    <style>
      html,
      body {
        margin: 0;
        height: 100%;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 16px;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
        color: #555;
        background: #fff;
      }
      .spinner {
        width: 36px;
        height: 36px;
        border: 3px solid #e5e7eb;
        border-top-color: #4d90fe;
        border-radius: 50%;
        animation: spin 0.8s linear infinite;
      }
      @keyframes spin {
        to {
          transform: rotate(360deg);
        }
      }
      p {
        font-size: 14px;
        margin: 0;
      }
    </style>
  </head>
  <body>
    <div class="spinner"></div>
    <p>正在启动 DeepSeek Harness…</p>
  </body>
</html>
```

- [ ] **Step 2: 重写 `src-tauri/src/lib.rs`**

```rust
// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod harness;

use std::sync::atomic::{AtomicU32, AtomicU8, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::utils::config::WindowConfig;
use tauri::webview::PageLoadEvent;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

use harness::{kill_process_tree, open_log_file, spawn_harness, wait_for_port, HarnessStatus};

const HARNESS_ADDR: &str = "127.0.0.1:3080";
const HARNESS_URL: &str = "http://127.0.0.1:3080";
const CHAT_URL: &str = "https://chat.deepseek.com";
const STARTUP_TIMEOUT: Duration = Duration::from_secs(60);
const POLL_INTERVAL: Duration = Duration::from_millis(500);
const SHELL_UI_JS: &str = include_str!("../../src/shell-ui.js");

struct HarnessState {
    status: AtomicU8,
    child: Mutex<Option<std::process::Child>>,
}

fn status_label(status: u8) -> &'static str {
    HarnessStatus::from_u8(status).label()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 用于给每个弹出窗口生成唯一 label，支持同时打开多个
    let counter = AtomicU32::new(0);

    tauri::Builder::default()
        .setup(move |app| {
            app.manage(HarnessState {
                status: AtomicU8::new(HarnessStatus::Starting as u8),
                child: Mutex::new(None),
            });

            let app_handle = app.handle().clone();

            // 手动构造主窗口配置（含 dragDropEnabled:false），由 Rust 创建，
            // 避免与 tauri.conf.json 自动创建的窗口发生 label 冲突
            let win_conf: WindowConfig = serde_json::from_value(serde_json::json!({
                "label": "main",
                "title": "DeepSeek 桌面助手",
                "width": 1200,
                "height": 700,
                "resizable": true,
                "center": true,
                "decorations": true,
                "dragDropEnabled": false,
                "url": "index.html"
            }))
            .expect("invalid main window config");

            let window = WebviewWindowBuilder::from_config(app, &win_conf)?
                .initialization_script(SHELL_UI_JS)
                .on_page_load(|window, payload| {
                    if payload.event() == PageLoadEvent::Finished {
                        let app = window.app_handle();
                        let state = app.state::<HarnessState>();
                        let status = state.status.load(Ordering::SeqCst);
                        let _ = window.eval(format!(
                            "window.__dshShell && window.__dshShell.setStatus('{}')",
                            status_label(status)
                        ));
                    }
                })
                // 拦截网页里的 window.open / target="_blank"，在旁边开新窗口显示
                .on_new_window(move |url, _features| {
                    let idx = counter.fetch_add(1, Ordering::SeqCst);
                    let label = format!("deepseek-popup-{}", idx);

                    // 固定尺寸与位置，不依赖主窗口、不使用 features，避免被默认撑成全屏
                    let x = 150.0;
                    let y = 150.0;
                    let w = 900.0;
                    let h = 600.0;

                    let builder = WebviewWindowBuilder::new(
                        &app_handle,
                        label,
                        WebviewUrl::External(url.clone()),
                    )
                    .title(url.as_str())
                    .position(x, y)
                    .inner_size(w, h)
                    .on_document_title_changed(|window, title| {
                        let _ = window.set_title(&title);
                    });

                    let window = builder.build().unwrap();
                    tauri::webview::NewWindowResponse::Create { window }
                })
                .build()?;

            // 后台线程：启动 harness → 探测端口 → 决定首次导航目标
            let thread_app = app_handle.clone();
            std::thread::spawn(move || {
                let harness_dir = std::env::var("DSH_HARNESS_DIR")
                    .map(std::path::PathBuf::from)
                    .unwrap_or_else(|_| {
                        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                            .join("..")
                            .join("harness")
                    });

                let log_dir = app_handle
                    .path()
                    .app_log_dir()
                    .expect("resolve app log dir");
                std::fs::create_dir_all(&log_dir).expect("create app log dir");
                let log_path = log_dir.join("harness.log");

                let status = match open_log_file(&log_path)
                    .and_then(|log| spawn_harness(&harness_dir, log))
                {
                    Ok(child) => {
                        *app_handle.state::<HarnessState>().child.lock().unwrap() = Some(child);
                        if wait_for_port(HARNESS_ADDR, STARTUP_TIMEOUT, POLL_INTERVAL) {
                            HarnessStatus::Ready
                        } else {
                            eprintln!("harness did not become ready at {HARNESS_ADDR}");
                            HarnessStatus::Failed
                        }
                    }
                    Err(err) => {
                        eprintln!(
                            "failed to start harness in {}: {err}",
                            harness_dir.display()
                        );
                        HarnessStatus::Failed
                    }
                };

                app_handle
                    .state::<HarnessState>()
                    .status
                    .store(status as u8, Ordering::SeqCst);

                let navigate_app = app_handle.clone();
                let _ = app_handle.run_on_main_thread(move || {
                    if let Some(win) = navigate_app.get_webview_window("main") {
                        let url = if status == HarnessStatus::Ready {
                            HARNESS_URL
                        } else {
                            CHAT_URL
                        };
                        let _ = win.navigate(url.parse().expect("valid url"));
                    }
                });
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(mut child) = app.state::<HarnessState>().child.lock().unwrap().take() {
                    kill_process_tree(&mut child);
                }
            }
        });
}
```

- [ ] **Step 3: 编译检查**

```powershell
cargo check
```

workdir: `C:\Users\Rosary\Desktop\deepseek_desktop\src-tauri`
Expected: 无 error。若 `payload.event() == PageLoadEvent::Finished` 报错（PageLoadEvent 未实现 PartialEq），改为 `matches!(payload.event(), PageLoadEvent::Finished)`。

- [ ] **Step 4: 开发模式冒烟**

```powershell
pnpm tauri dev
```

workdir: `C:\Users\Rosary\Desktop\deepseek_desktop`
Expected（人工观察）：
1. 窗口出现，显示过渡页（spinner + 「正在启动 DeepSeek Harness…」）
2. 60 秒内自动导航进入 harness UI（`127.0.0.1:3080`）
3. 右上角出现悬浮按钮
4. 关闭窗口后无残留 node 进程

- [ ] **Step 5: 提交**

```powershell
git add src/index.html src-tauri/src/lib.rs
git commit -m "feat: 启动编排（harness 进程启动/端口探测/首次导航/状态推送/退出清理）"
```

---

### Task 5: 端到端手动验收

**Files:** 无代码改动。

**Interfaces:**
- Consumes: Task 1-4 的全部交付物。

- [ ] **Step 1: 默认模式与抽屉验收**

`pnpm tauri dev`（workdir: `C:\Users\Rosary\Desktop\deepseek_desktop`），逐项人工确认：

1. 启动 → 过渡页 → 自动进入 **harness 模式**（默认）
2. 右上角悬浮按钮存在，点击 → 抽屉从右侧滑出
3. 抽屉内 Harness 模式状态显示「运行中」（绿点）
4. 当前模式（Harness）高亮
5. 点遮罩或按 Esc → 抽屉收起

- [ ] **Step 2: 切换模式验收**

1. 点「网页对话模式」→ 导航到 chat.deepseek.com，抽屉收起
2. chat 页面右上角按钮/抽屉仍可用；抽屉内 harness 状态显示「运行中」
3. 点「Harness 模式」→ 返回 harness UI
4. 来回切换 3 次，均正常；登录态分别在各自站点保持

- [ ] **Step 3: 失败路径验收**

```powershell
$env:DSH_HARNESS_DIR = "C:\nonexistent-harness"
pnpm tauri dev
```

Expected：
1. 60 秒内（实际很快，spawn 直接失败）应用进入 **网页对话模式**
2. 抽屉内 harness 状态显示「启动失败」（红点）
3. `%APPDATA%\com.rosary.deepseek-desktop\logs\harness.log` 存在并记录 spawn 错误

结束后清除环境变量：`Remove-Item Env:DSH_HARNESS_DIR`。

- [ ] **Step 4: 进程清理验收**

1. 启动应用，进入 harness 模式
2. 关闭应用窗口
3. 确认无残留：`Get-Process node,pnpm -ErrorAction SilentlyContinue` 中不应出现应用启动后新产生的 harness 相关进程（对比启动前的基线）

- [ ] **Step 5: 全量测试回归**

```powershell
cargo test
```

workdir: `C:\Users\Rosary\Desktop\deepseek_desktop\src-tauri`
Expected: Task 2 的全部测试通过（0 failed）。
