// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod harness;
mod theme;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicU8, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::utils::config::WindowConfig;
use tauri::webview::PageLoadEvent;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_updater::UpdaterExt;

use harness::{
    find_free_port, harness_bin, kill_process_tree, open_log_file, spawn_harness, wait_for_port,
    HarnessStatus,
};

pub(crate) const DEFAULT_HARNESS_PORT: u16 = 3080;
pub(crate) const CHAT_URL: &str = "https://chat.deepseek.com";
pub(crate) const STARTUP_TIMEOUT: Duration = Duration::from_secs(60);
pub(crate) const POLL_INTERVAL: Duration = Duration::from_millis(100);
const SHELL_UI_JS: &str = include_str!("../../src/shell-ui.js");

pub(crate) struct HarnessState {
    pub(crate) status: AtomicU8,
    pub(crate) child: Mutex<Option<std::process::Child>>,
    pub(crate) port: Mutex<Option<u16>>,
}

fn status_label(status: u8) -> &'static str {
    HarnessStatus::from_u8(status).label()
}

/// Windows 的 `resource_dir()` 返回 verbatim 路径（`\\?\C:\...`），而 node 无法
/// 解析 verbatim 前缀（`\\?\C:` 会被错当成 `C:`，导致 `EISDIR` 崩溃）。这里去掉
/// `\\?\` / `\\?\UNC\` 前缀，还原成 node 能处理的普通路径。
fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(stripped) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{}", stripped))
    } else if let Some(stripped) = s.strip_prefix(r"\\?\") {
        PathBuf::from(stripped)
    } else {
        path.to_path_buf()
    }
}

/// Resolve the directory containing the Harness CLI build.
///
/// Priority:
/// 1. `DSH_HARNESS_DIR` (explicit override, useful for development/tests)
/// 2. Debug builds: source-tree path (`CARGO_MANIFEST_DIR/../harness`)
/// 3. Release builds: bundled resource directory (`resource_dir/harness` or
///    `resource_dir/resources/harness`)
pub(crate) fn resolve_harness_dir(app: &tauri::AppHandle) -> PathBuf {
    if let Ok(dir) = std::env::var("DSH_HARNESS_DIR") {
        return PathBuf::from(dir);
    }

    let dev_dir = strip_verbatim_prefix(
        &Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("harness"),
    );
    let dev_ok = harness_bin(&dev_dir).is_ok();

    // Debug builds (pnpm tauri dev) should use the local harness source tree;
    // release builds should prefer the bundled resource runtime.
    if cfg!(debug_assertions) && dev_ok {
        return dev_dir;
    }

    if let Ok(resource_dir) = app.path().resource_dir() {
        let resource_dir = strip_verbatim_prefix(&resource_dir);
        for candidate in [
            resource_dir.join("harness"),
            resource_dir.join("resources").join("harness"),
        ] {
            if harness_bin(&candidate).is_ok() {
                return candidate;
            }
        }
    }

    dev_dir
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 用于给每个弹出窗口生成唯一 label，支持同时打开多个
    let counter = AtomicU32::new(0);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            theme::load_theme_config,
            theme::save_theme_config,
            theme::pick_background_image,
            theme::pick_theme_folder,
            theme::pick_theme_archive,
            theme::append_diagnostic_log,
            theme::install_theme_plugin,
            theme::uninstall_theme_plugin,
            theme::uninstall_all_theme_plugins,
            theme::read_theme_web_assets,
            theme::restart_harness_cmd,
            theme::probe_summary_loop,
            theme::read_file_content,
             theme::write_file_content,
             theme::open_code_view,
             theme::open_system_terminal,
             theme::read_workspace_tree,
             theme::read_git_status,
             theme::get_about_info,
             theme::backup_runtime,
             theme::analyze_runtime_update,
             theme::apply_runtime_update,
             theme::restore_latest_runtime_backup,
             theme::list_runtime_backups,
             theme::restore_runtime_backup,
             theme::apply_runtime_overwrite,
             theme::open_ide_window,
             theme::pick_workspace_folder,
        ])
        .setup(move |app| {
            let port = find_free_port().unwrap_or(DEFAULT_HARNESS_PORT);
            app.manage(HarnessState {
                status: AtomicU8::new(HarnessStatus::Starting as u8),
                child: Mutex::new(None),
                port: Mutex::new(Some(port)),
            });

            let app_handle = app.handle().clone();
            let popup_app = app_handle.clone();
            let updater_app = app_handle.clone();

            let harness_url = format!("http://127.0.0.1:{port}");
            let init_script = format!(
                "window.__dshShellConfig = {{ harnessUrl: '{}' }};\n{}",
                harness_url, SHELL_UI_JS
            );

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
                .initialization_script(&init_script)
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
                let harness_dir = resolve_harness_dir(&app_handle);
                let port = app_handle
                    .state::<HarnessState>()
                    .port
                    .lock()
                    .unwrap()
                    .expect("harness port not set");
                let harness_addr = format!("127.0.0.1:{port}");
                let harness_url = format!("http://{harness_addr}");

                let log_dir = app_handle
                    .path()
                    .app_log_dir()
                    .expect("resolve app log dir");
                std::fs::create_dir_all(&log_dir).expect("create app log dir");
                let log_path = log_dir.join("harness.log");

                let status = match open_log_file(&log_path)
                    .and_then(|log| spawn_harness(&harness_dir, port, log))
                {
                    Ok(child) => {
                        *app_handle.state::<HarnessState>().child.lock().unwrap() = Some(child);
                        if wait_for_port(&harness_addr, STARTUP_TIMEOUT, POLL_INTERVAL) {
                            HarnessStatus::Ready
                        } else {
                            eprintln!("harness did not become ready at {harness_addr}");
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
                            harness_url
                        } else {
                            CHAT_URL.to_string()
                        };
                        let _ = win.navigate(url.parse().expect("valid url"));
                    }
                });
            });

            // 自动更新：启动后稍等片刻再检查，避免和 Harness 冷启动抢资源。
            #[cfg(desktop)]
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(15));
                tauri::async_runtime::block_on(async move {
                    let builder = updater_app.updater_builder().build();
                    let update = match builder {
                        Ok(builder) => match builder.check().await {
                            Ok(update) => update,
                            Err(err) => {
                                eprintln!("[updater] check failed: {err}");
                                return;
                            }
                        },
                        Err(err) => {
                            eprintln!("[updater] builder failed: {err}");
                            return;
                        }
                    };

                    let Some(update) = update else {
                        eprintln!("[updater] no update available");
                        return;
                    };

                    eprintln!("[updater] found update {}", update.version);
                    if let Err(err) = update.download_and_install(|_, _| {}, || {}).await {
                        eprintln!("[updater] install failed: {err}");
                        return;
                    }
                    eprintln!("[updater] installed, restarting");
                    updater_app.restart();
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



