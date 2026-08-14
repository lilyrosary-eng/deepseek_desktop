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
    // pnpm 是 .cmd shim，CreateProcess 无法直接解析，须经 cmd /c 启动
    let mut command = Command::new("cmd");
    command
        .args(["/c", "pnpm", "dsh", "web"])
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
