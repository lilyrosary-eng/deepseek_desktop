// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod harness;

use std::sync::atomic::{AtomicU32, Ordering};

use tauri::utils::config::WindowConfig;
use tauri::{WebviewUrl, WebviewWindowBuilder};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 用于给每个弹出窗口生成唯一 label，支持同时打开多个
    let counter = AtomicU32::new(0);

    tauri::Builder::default()
        .setup(move |app| {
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
                "url": "https://chat.deepseek.com"
            }))
            .expect("invalid main window config");

            WebviewWindowBuilder::from_config(app, &win_conf)?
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

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
