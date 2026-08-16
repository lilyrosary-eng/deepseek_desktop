use std::fs::{File, OpenOptions};
use std::io;
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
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

/// Pick an available TCP port on the loopback interface.
///
/// The listener is dropped immediately after the port number is read, so the
/// port can still be taken before the harness binds it. This is only a small
/// race and is still far safer than hard-coding a fixed port that might belong
/// to an unrelated process.
pub fn find_free_port() -> io::Result<u16> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let port = listener.local_addr()?.port();
    drop(listener);
    Ok(port)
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

/// Locate the dsh CLI entry inside a harness runtime directory.
///
/// Supports the layouts produced by the supported runtimes:
/// - monorepo/vendored: `<cwd>/apps/cli/lib/bin.js`
/// - npm/self-contained: `<cwd>/node_modules/@deepseek-ai/dsh/lib/bin.js`
/// - pnpm deploy: `<cwd>/lib/bin.js`
pub fn harness_bin(cwd: &Path) -> io::Result<PathBuf> {
    let candidates = [
        cwd.join("apps").join("cli").join("lib").join("bin.js"),
        cwd.join("node_modules")
            .join("@deepseek-ai")
            .join("dsh")
            .join("lib")
            .join("bin.js"),
        cwd.join("lib").join("bin.js"),
    ];

    for bin in candidates {
        if bin.is_file() {
            return Ok(bin);
        }
    }

    Err(io::Error::new(
        io::ErrorKind::NotFound,
        format!(
            "harness 构建产物缺失: {}（需要 apps/cli/lib/bin.js、node_modules/@deepseek-ai/dsh/lib/bin.js 或 lib/bin.js；开发环境先执行 pnpm install && pnpm run build，打包环境先执行 scripts/prepare-harness-runtime.ps1）",
            cwd.display()
        ),
    ))
}

pub fn spawn_harness(cwd: &Path, port: u16, log: File) -> io::Result<Child> {
    // 构建产物直跑：`pnpm dsh web` 走 tsx 源码路径（~14.5s 冷启动），
    // 预编译的 apps/cli/lib/bin.js 仅需 ~2.2s；npm runtime 走
    // node_modules/@deepseek-ai/dsh/lib/bin.js。
    let bin_js = harness_bin(cwd)?;

    let mut command = Command::new("node");
    command
        .arg(bin_js)
        .arg("web")
        .arg("--port")
        .arg(port.to_string())
        .current_dir(cwd)
        .stdout(log.try_clone()?)
        .stderr(log);

    // 清除会污染 harness 子进程的环境变量。CodeBuddy IDE 通过 NODE_OPTIONS
    // 注入 node-language-shim → node-safe-delete-shim，后者 hook 文件删除并在
    // 单次删除 ≥50 个文件时抛 SAFE_DELETE_BULK_CONFIRM_REQUIRED（需要交互确认）。
    // harness 每次启动都会在 healProfilesModuleFallback 重建 $DSH_HOME/profiles/
    // node_modules 的扁平符号链，开发树与打包 runtime 的 installAnchor 不同，
    // 旧链被删除时恰好触发该阈值，导致非交互子进程直接崩溃、端口从未开放。
    command.env_remove("NODE_OPTIONS");
    for (key, _) in std::env::vars() {
        if key.starts_with("CODEBUDDY_") {
            command.env_remove(&key);
        }
    }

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
        let pid_arg = pid.to_string();

        // First ask the process tree to close gracefully. On Windows this is
        // a best-effort WM_CLOSE for GUI apps; console/node processes may not
        // honor it, so we only wait briefly before falling back to /F.
        let _ = Command::new("taskkill")
            .args(["/pid", &pid_arg, "/T"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .and_then(|mut taskkill| taskkill.wait());

        for _ in 0..30 {
            if let Ok(Some(_)) = child.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }

        let _ = Command::new("taskkill")
            .args(["/pid", &pid_arg, "/T", "/F"])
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
    fn spawn_harness_rejects_missing_build_artifact() {
        let dir = std::env::temp_dir().join("dsh-no-bin-js");
        std::fs::create_dir_all(&dir).unwrap();
        let log = open_log_file(&dir.join("harness.log")).unwrap();
        let err = spawn_harness(&dir, 3080, log).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::NotFound);
        assert!(err.to_string().contains("build"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn wait_for_port_true_when_listener_open() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        assert!(wait_for_port(
            &addr,
            Duration::from_secs(2),
            Duration::from_millis(20)
        ));
    }

    #[test]
    fn wait_for_port_false_when_port_closed() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        drop(listener);
        assert!(!wait_for_port(
            &addr,
            Duration::from_millis(250),
            Duration::from_millis(30)
        ));
    }

    #[test]
    fn port_open_reports_listener() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        assert!(port_open(&addr));
    }

    #[test]
    fn find_free_port_returns_bindable_port() {
        let port = find_free_port().unwrap();
        let listener = TcpListener::bind(("127.0.0.1", port)).unwrap();
        drop(listener);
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
