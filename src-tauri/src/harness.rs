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
    // Unix：让 harness 进程成为独立进程组组长（pgid == pid），
    // 便于退出时对整个进程组发送信号，连带回收 node 启动的孙进程。
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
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
    // Unix：harness 已被放进独立进程组（pgid == pid），
    // 对进程组发送 SIGKILL 可连带终止 node 的子进程，避免孤儿进程残留。
    #[cfg(unix)]
    {
        let pgid = child.id() as i32;
        let _ = Command::new("kill")
            .args(["-KILL", &format!("-{pgid}")])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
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
        let err = spawn_harness(&dir, log).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::NotFound);
        assert!(err.to_string().contains("build"));
        let _ = std::fs::remove_dir_all(&dir);
    }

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

    #[cfg(windows)]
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

    #[cfg(unix)]
    #[test]
    fn kill_process_tree_terminates_child() {
        let mut child = Command::new("sleep")
            .arg("10")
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
