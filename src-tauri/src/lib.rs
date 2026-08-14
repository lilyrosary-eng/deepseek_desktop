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
const POLL_INTERVAL: Duration = Duration::from_millis(100);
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
            let popup_app = app_handle.clone();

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

            let _window = WebviewWindowBuilder::from_config(app, &win_conf)?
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
                        &popup_app,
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
                        use std::io::Write;
                        let msg = format!(
                            "failed to start harness in {}: {err}",
                            harness_dir.display()
                        );
                        eprintln!("{msg}");
                        if let Ok(mut log) = open_log_file(&log_path) {
                            let _ = writeln!(log, "{msg}");
                        }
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
