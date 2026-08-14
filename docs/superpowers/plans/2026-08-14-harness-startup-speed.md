# Harness 启动提速实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将桌面壳的 harness 启动从经 `pnpm dsh web`（tsx 源码直跑，~14.5s）改为直接执行构建产物 `node apps/cli/lib/bin.js web`（~2.2s），并把端口轮询间隔从 500ms 降到 100ms。

**Architecture:** `spawn_harness`（harness.rs）改为 `Command::new("node")` 直接启动预编译的 CLI 产物，spawn 前校验产物存在；`wait_for_port` 的调用间隔由 lib.rs 的 `POLL_INTERVAL` 常量控制，改为 100ms。启动链路其余部分（导航、状态推送、进程清理）不变。

**Tech Stack:** Rust / Tauri；Node.js（node.exe 直接 CreateProcess）；harness 构建产物 `apps/cli/lib/bin.js`

## Global Constraints

- 构建产物路径固定为 `<harness_dir>/apps/cli/lib/bin.js`（tsdown 输出，harness 根 `pnpm run build` 生成）
- `node.exe` 必须是 PATH 上可解析的可执行文件（Node v26.3.1 已安装）
- 保留 `current_dir = harness 根`、stdout/stderr 重定向 harness.log、Windows `CREATE_NO_WINDOW`
- 轮询间隔常量 `POLL_INTERVAL` 由 500ms 改为 100ms，`STARTUP_TIMEOUT`（60s）不变
- 不触碰 shell-ui.js、导航逻辑、kill_process_tree、状态推送

---

### Task 1: spawn_harness 直跑构建产物

**Files:**
- Modify: `src-tauri/src/harness.rs:58-72`
- Test: `src-tauri/src/harness.rs`（`mod tests` 内新增 1 个用例）

**Interfaces:**
- Consumes: 无（本任务为起点）
- Produces: `spawn_harness(cwd: &Path, log: File) -> io::Result<Child>`——签名不变；bin.js 缺失时返回 `io::Error`（`kind == ErrorKind::NotFound`，消息含 "build" 提示）；其余行为与现状一致（`lib.rs:121` 的调用方无需改动）

- [ ] **Step 1: 写失败测试**

在 `src-tauri/src/harness.rs` 的 `mod tests` 内新增：

```rust
#[test]
fn spawn_harness_rejects_missing_build_artifact() {
    let dir = std::env::temp_dir().join("dsh-no-bin-js");
    std::fs::create_dir_all(&dir).unwrap();
    let log = open_log_file(&dir.join("harness.log")).unwrap();
    let err = spawn_harness(&dir, log).unwrap_err();
    assert_eq!(err.kind(), io::ErrorKind::NotFound);
    assert!(err.to_string().contains("build"));
    let _ = std::fs::remove_dir_all(&dir);
}
```

说明：临时目录（已创建）中不存在 `apps/cli/lib/bin.js`，期望返回 NotFound 错误且提示包含 "build"（提示需先 `pnpm install && pnpm run build`）。注意必须先 `create_dir_all`——否则目录不存在会让 `open_log_file` 与 spawn 双双失败，测试红的理由就不对了。

- [ ] **Step 2: 运行测试确认失败**

Run: `cargo test spawn_harness_rejects_missing_build_artifact --manifest-path src-tauri/Cargo.toml`
Expected: FAIL——现状 `cmd /c pnpm dsh web` 在任意存在的 cwd 都能 spawn 成功（cmd 可启动），返回 `Ok`，`unwrap_err()` panic

- [ ] **Step 3: 实现**

将 `spawn_harness`（`src-tauri/src/harness.rs:58-72`）替换为：

```rust
pub fn spawn_harness(cwd: &Path, log: File) -> io::Result<Child> {
    // 构建产物直跑：`pnpm dsh web` 走 tsx 源码路径（~14.5s 冷启动），
    // 预编译的 apps/cli/lib/bin.js 仅需 ~2.2s。
    let bin_js = cwd.join("apps").join("cli").join("lib").join("bin.js");
    if !bin_js.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!(
                "harness 构建产物缺失: {}（需先在 harness 目录执行 pnpm install && pnpm run build）",
                bin_js.display()
            ),
        ));
    }

    let mut command = Command::new("node");
    command
        .arg(bin_js)
        .arg("web")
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
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: PASS——6 个测试全绿（原 5 个 + 新增 1 个）

- [ ] **Step 5: 提交**

```bash
git add src-tauri/src/harness.rs
git commit -m "perf: harness 直跑构建产物启动（跳过 tsx 源码路径，14.5s → 2.2s）"
```

---

### Task 2: 轮询间隔 100ms + 端到端验证

**Files:**
- Modify: `src-tauri/src/lib.rs:20`（`POLL_INTERVAL` 常量）

**Interfaces:**
- Consumes: Task 1 的 `spawn_harness`（签名不变）
- Produces: 无（收尾任务）

- [ ] **Step 1: 改常量**

`src-tauri/src/lib.rs:20`：

```rust
const POLL_INTERVAL: Duration = Duration::from_millis(100);
```

- [ ] **Step 2: 回归测试**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: PASS——6 个测试全绿

- [ ] **Step 3: 端到端验证启动耗时**

构建并运行桌面壳（后台），从启动时刻起以 100ms 间隔探测端口，记录端口就绪耗时；然后验证状态与清理：

```powershell
# 1) 构建
cargo build --manifest-path src-tauri/Cargo.toml

# 2) 运行 app（后台），记录从 spawn 到 3080 就绪的时间
#    期望：~2.2s（而非 ~14.5s）
$app = Start-Process "src-tauri\target\debug\deepseek-desktop.exe" -PassThru
$sw = [System.Diagnostics.Stopwatch]::StartNew()
while ($sw.ElapsedMilliseconds -lt 60000) {
    try { $c = New-Object Net.Sockets.TcpClient; $c.Connect("127.0.0.1",3080); $c.Close(); break } catch { Start-Sleep -Milliseconds 100 }
}
"port ready in: $($sw.ElapsedMilliseconds) ms"

# 3) 确认 harness.log 无 "failed to start harness"，且有服务就绪输出
Get-Content "$env:LOCALAPPDATA\com.rosary.deepseek-desktop\logs\harness.log" | Select-Object -Last 3
# 预期末尾含 "dsh web: http://127.0.0.1:3080"

# 4) 结束 app，确认 3080 端口随后释放（进程树清理生效）
Stop-Process -Id $app.Id -Force
Start-Sleep -Seconds 3
Get-NetTCPConnection -LocalPort 3080 -State Listen -ErrorAction SilentlyContinue | Measure-Object | Select-Object Count
# 预期 Count = 0
```

Expected: 端口就绪 ~2.2s（新路径）或明显快于 14.5s；日志正常；退出后 3080 释放。

- [ ] **Step 4: 提交**

```bash
git add src-tauri/src/lib.rs
git commit -m "perf: 端口探测轮询间隔 500ms → 100ms"
```
