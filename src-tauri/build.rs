fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "load-theme-config",
                "save-theme-config",
                "pick-background-image",
                "pick-theme-folder",
                "pick-theme-archive",
                "append-diagnostic-log",
                "install-theme-plugin",
                "uninstall-theme-plugin",
                "uninstall-all-theme-plugins",
                "read-theme-web-assets",
                "restart-harness",
                "probe-summary-loop",
            ]),
        ),
    )
    .expect("failed to run tauri build");
}
