//! Theme import and persistence for the desktop shell.
//!
//! The shell UI lives in a Shadow DOM injected into remote pages, so all file
//! access is performed here on the Rust side. Imported folders/zips are scanned
//! with a small heuristic that recognises the theme packages used by the
//! DeepSeek Harness community (skin.json / theme.json / package.json + CSS +
//! background artwork) and returns a self-contained theme config.

use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use flate2::read::GzDecoder;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

const MAX_CSS_BYTES: u64 = 512 * 1024;
const MAX_CSS_TOTAL_BYTES: u64 = 1024 * 1024;
const MAX_IMAGE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_SCAN_DEPTH: usize = 6;

const SKIP_DIRS: &[&str] = &[
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    "target",
    "dist",
    "build",
    "coverage",
];

fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn app_log_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_log_dir().map_err(|e| e.to_string())
}

fn theme_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_data_dir(app)?.join("theme").join("config.json"))
}

fn guess_mime(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

fn read_data_url(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|e| format!("读取 {} 失败: {e}", path.display()))?;
    let mime = guess_mime(path);
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{mime};base64,{b64}"))
}

fn is_image_file(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg")
    )
}

fn is_css_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("css"))
        .unwrap_or(false)
}

fn is_manifest_name(name: &str) -> bool {
    matches!(
        name.to_lowercase().as_str(),
        "skin.json"
            | "theme.json"
            | "theme.config.json"
            | "theme-manifest.json"
            | "manifest.json"
            | "package.json"
    )
}

#[derive(Default)]
struct ScanState {
    name: Option<String>,
    accent: Option<String>,
    css_files: Vec<PathBuf>,
    images: Vec<PathBuf>,
    preferred_backgrounds: Vec<PathBuf>,
    manifests: Vec<PathBuf>,
    vars: Map<String, Value>,
}

fn walk_theme_dir(dir: &Path, depth: usize, state: &mut ScanState) {
    if depth > MAX_SCAN_DEPTH {
        return;
    }
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let file_name = entry.file_name().to_string_lossy().to_string();
        if path.is_dir() {
            if SKIP_DIRS.contains(&file_name.as_str()) {
                continue;
            }
            walk_theme_dir(&path, depth + 1, state);
        } else if path.is_file() {
            if is_manifest_name(&file_name) {
                state.manifests.push(path.clone());
            }
            if is_css_file(&path) {
                if fs::metadata(&path).map(|m| m.len()).unwrap_or(0) <= MAX_CSS_BYTES {
                    state.css_files.push(path.clone());
                }
            }
            if is_image_file(&path) {
                if fs::metadata(&path).map(|m| m.len()).unwrap_or(0) <= MAX_IMAGE_BYTES {
                    state.images.push(path.clone());
                }
            }
        }
    }
}

fn manifest_priority(path: &Path) -> u32 {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_lowercase();
    match name.as_str() {
        "skin.json" => 100,
        "theme.json" => 90,
        "theme.config.json" | "theme-manifest.json" => 80,
        "manifest.json" => 70,
        "package.json" => 60,
        _ => 0,
    }
}

/// Extract a single quoted data-URI export from a generated TS asset file.
fn extract_ts_data_uri(path: &Path, export: &str) -> Option<String> {
    let Ok(text) = fs::read_to_string(path) else { return None };
    let marker = format!("export const {export} = '");
    let start = text.find(&marker)? + marker.len();
    let end = text[start..].find('\'')? + start;
    Some(text[start..end].to_string())
}

/// Common web-adapter asset exports read from the plugin's generated art file.
const WEB_ASSET_EXPORTS: &[(&str, &str)] = &[
    ("dayScene", "DEEP_WHALE_DAY_SCENE"),
    ("nightScene", "DEEP_WHALE_NIGHT_SCENE"),
    ("dayCompanion", "DEEP_WHALE_DAY_COMPANION"),
    ("nightCompanion", "DEEP_WHALE_NIGHT_COMPANION"),
    ("dayComposerRail", "DEEP_WHALE_DAY_COMPOSER_RAIL"),
    ("nightComposerRail", "DEEP_WHALE_NIGHT_COMPOSER_RAIL"),
    ("dayContentFrame", "DEEP_WHALE_DAY_CONTENT_FRAME"),
    ("nightContentFrame", "DEEP_WHALE_NIGHT_CONTENT_FRAME"),
    ("dayMedallion", "DEEP_WHALE_DAY_MEDALLION"),
    ("nightMedallion", "DEEP_WHALE_NIGHT_MEDALLION"),
    ("dayTopTrim", "DEEP_WHALE_DAY_SOFT_TOP_TRIM"),
    ("nightTopTrim", "DEEP_WHALE_NIGHT_SOFT_TOP_TRIM"),
    ("dayBottomTrim", "DEEP_WHALE_DAY_SOFT_BOTTOM_TRIM"),
    ("nightBottomTrim", "DEEP_WHALE_NIGHT_SOFT_BOTTOM_TRIM"),
    ("daySidebarCorner", "DEEP_WHALE_DAY_SOFT_SIDEBAR_CORNER"),
    ("nightSidebarCorner", "DEEP_WHALE_NIGHT_SOFT_SIDEBAR_CORNER"),
    ("dayNewSession", "DEEP_WHALE_DAY_SOFT_NEW_SESSION"),
    ("nightNewSession", "DEEP_WHALE_NIGHT_SOFT_NEW_SESSION"),
    ("dayWorkspace", "DEEP_WHALE_DAY_SOFT_WORKSPACE"),
    ("nightWorkspace", "DEEP_WHALE_NIGHT_SOFT_WORKSPACE"),
    ("daySettings", "DEEP_WHALE_DAY_SOFT_SETTINGS"),
    ("nightSettings", "DEEP_WHALE_NIGHT_SOFT_SETTINGS"),
];

fn web_assets_from_generated(generated: &Path) -> Value {
    let mut map = serde_json::Map::new();
    for (key, export) in WEB_ASSET_EXPORTS {
        map.insert(
            (*key).to_string(),
            extract_ts_data_uri(generated, export)
                .map(Value::String)
                .unwrap_or(Value::Null),
        );
    }
    Value::Object(map)
}

/// Detect a dsh client plugin skin (package.json + dsh.client + lib/client.js).
fn detect_plugin(manifests: &[PathBuf]) -> Option<Value> {
    for path in manifests {
        if path.file_name().and_then(|n| n.to_str()) != Some("package.json") {
            continue;
        }
        let Ok(text) = fs::read_to_string(path) else { continue };
        let Ok(value) = serde_json::from_str::<Value>(&text) else { continue };
        let Some(dsh) = value.get("dsh").and_then(|v| v.as_object()) else { continue };
        if dsh.get("client").is_none() {
            continue;
        }
        let root = path.parent()?.to_path_buf();
        let package_name = value
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let client_entry = root.join("lib").join("client.js");
        if !client_entry.is_file() {
            continue;
        }

        let mut id = None;
        let mut wiring_id = None;
        let skin_path = root.join("skin.json");
        if let Ok(skin_text) = fs::read_to_string(&skin_path) {
            if let Ok(skin) = serde_json::from_str::<Value>(&skin_text) {
                id = skin.get("id").and_then(|v| v.as_str()).map(|s| s.to_string());
                wiring_id = skin
                    .get("wiring")
                    .and_then(|v| v.get("id"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
            }
        }

        let generated = root.join("src").join("client").join("deep-whale-art.generated.ts");
        let web_assets = if generated.is_file() {
            web_assets_from_generated(&generated)
        } else {
            Value::Null
        };

        return Some(json!({
            "id": id,
            "wiringId": wiring_id,
            "packageName": package_name,
            "root": root.to_string_lossy(),
            "clientEntry": client_entry.to_string_lossy(),
            "webAssets": web_assets,
        }));
    }
    None
}

fn css_priority(path: &Path) -> u32 {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_lowercase();
    if name == "theme.css" {
        100
    } else if name == "style.css" || name == "styles.css" {
        90
    } else if name == "main.css" || name == "index.css" {
        80
    } else if name.ends_with(".module.css") {
        70
    } else {
        50
    }
}

fn read_css(dir: &Path, files: &[PathBuf]) -> String {
    let mut ordered = files.to_vec();
    ordered.sort_by(|a, b| css_priority(b).cmp(&css_priority(a)));

    let mut parts = Vec::new();
    let mut total = 0u64;
    for path in ordered {
        if total >= MAX_CSS_TOTAL_BYTES {
            break;
        }
        if let Ok(content) = fs::read_to_string(&path) {
            let trimmed = content.trim();
            if trimmed.is_empty() {
                continue;
            }
            total += content.len() as u64;
            // Rewrite relative url(...) references to data URLs when the
            // referenced asset exists inside the imported folder.
            parts.push(rewrite_css_urls(dir, &path, trimmed));
        }
    }
    parts.join("\n")
}

/// Replace `url("relative/path")` / `url(relative/path)` with data URLs so the
/// generated theme config is self-contained even if the source folder moves.
fn rewrite_css_urls(root: &Path, css_path: &Path, css: &str) -> String {
    let mut result = String::with_capacity(css.len());
    let bytes = css.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        // Find "url(" (case-insensitive).
        let rest = &css[i..];
        let lower = rest.to_lowercase();
        let Some(rel) = lower.find("url(") else {
            result.push_str(rest);
            break;
        };
        result.push_str(&rest[..rel]);
        let start = i + rel + 4;
        let after = &css[start..];
        let trimmed = after.trim_start();
        let quote = trimmed.chars().next();
        let (inner, end_offset) = match quote {
            Some('"') | Some('\'') => {
                let q = quote.unwrap();
                let body = &trimmed[1..];
                match body.find(q) {
                    Some(pos) => (&body[..pos], 1 + pos + 1),
                    None => (trimmed, trimmed.len()),
                }
            }
            _ => match trimmed.find(')') {
                Some(pos) => (&trimmed[..pos], pos + 1),
                None => (trimmed, trimmed.len()),
            },
        };

        let raw = inner.trim();
        let quoted = matches!(quote, Some('"') | Some('\''));
        let skip = raw.starts_with("data:")
            || raw.starts_with("http://")
            || raw.starts_with("https://")
            || raw.starts_with("blob:")
            || raw.starts_with("#")
            || raw.starts_with("var(")
            || raw.is_empty();

        if skip {
            result.push_str("url(");
            result.push_str(&trimmed[..end_offset.min(trimmed.len())]);
            i = start + end_offset.min(trimmed.len());
            continue;
        }

        let candidate = css_path
            .parent()
            .unwrap_or(root)
            .join(raw.trim_matches('"').trim_matches('\''));
        if let Ok(data_url) = read_data_url(&candidate) {
            result.push_str(&format!("url(\"{data_url}\")"));
            // The replacement already includes the closing parenthesis.
            i = start + end_offset.min(trimmed.len()) + if quoted { 1 } else { 0 };
        } else {
            result.push_str("url(");
            result.push_str(&trimmed[..end_offset.min(trimmed.len())]);
            i = start + end_offset.min(trimmed.len());
        }
    }
    result
}

fn image_score(path: &Path) -> u32 {
    let lower = path.to_string_lossy().to_lowercase();
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_lowercase();

    let mut score = if lower.contains("day") && lower.contains("scene") {
        120
    } else if lower.contains("night") && lower.contains("scene") {
        115
    } else if lower.contains("scene") {
        100
    } else if lower.contains("background") || lower.contains("/bg") || name.starts_with("bg-") {
        90
    } else if lower.contains("wallpaper") {
        85
    } else if lower.contains("preview") && lower.contains("light") {
        80
    } else if lower.contains("preview") && lower.contains("dark") {
        75
    } else if lower.contains("preview") {
        70
    } else if lower.contains("assets") {
        55
    } else if lower.contains("image") || lower.contains("img") {
        45
    } else {
        30
    };

    // Favour reasonably-sized webp/png over giant source PNGs.
    if lower.ends_with(".webp") {
        score += 10;
    }
    if lower.contains("generated") {
        score -= 20;
    }
    if lower.contains("concept") {
        score -= 30;
    }
    score
}

fn pick_background(state: &ScanState) -> Option<&PathBuf> {
    if let Some(first) = state.preferred_backgrounds.first() {
        if first.is_file() {
            return Some(first);
        }
    }
    state.images.iter().max_by(|a, b| {
        let sa = image_score(a);
        let sb = image_score(b);
        sa.cmp(&sb).then_with(|| {
            let la = fs::metadata(a).map(|m| m.len()).unwrap_or(u64::MAX);
            let lb = fs::metadata(b).map(|m| m.len()).unwrap_or(u64::MAX);
            la.cmp(&lb)
        })
    })
}

fn read_manifest(path: &Path, state: &mut ScanState) {
    let Ok(text) = fs::read_to_string(path) else {
        return;
    };
    let Ok(value) = serde_json::from_str::<Value>(&text) else {
        return;
    };
    let Some(obj) = value.as_object() else {
        return;
    };

    if state.name.is_none() {
        state.name = obj
            .get("name")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .or_else(|| {
                obj.get("nameEn")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
            });
    }

    if state.accent.is_none() {
        state.accent = obj
            .get("accent")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
    }

    if let Some(vars) = obj.get("vars").and_then(|v| v.as_object()) {
        for (k, v) in vars {
            state.vars.entry(k.clone()).or_insert_with(|| v.clone());
        }
    }

    let manifest_dir = path.parent().unwrap_or_else(|| Path::new("."));
    if let Some(bg) = obj.get("background").and_then(|v| v.as_str()) {
        let candidate = manifest_dir.join(bg);
        if candidate.is_file() && is_image_file(&candidate) {
            state.preferred_backgrounds.push(candidate.clone());
            if !state.images.contains(&candidate) {
                state.images.push(candidate);
            }
        }
    }

    // Some manifests carry a `theme` nested object.
    if let Some(theme) = obj.get("theme").and_then(|v| v.as_object()) {
        if state.name.is_none() {
            state.name = theme
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
        }
        if state.accent.is_none() {
            state.accent = theme
                .get("accent")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
        }
        if let Some(vars) = theme.get("vars").and_then(|v| v.as_object()) {
            for (k, v) in vars {
                state.vars.entry(k.clone()).or_insert_with(|| v.clone());
            }
        }
        if let Some(bg) = theme.get("background").and_then(|v| v.as_str()) {
            let candidate = manifest_dir.join(bg);
            if candidate.is_file() && is_image_file(&candidate) {
                state.preferred_backgrounds.push(candidate.clone());
                if !state.images.contains(&candidate) {
                    state.images.push(candidate);
                }
            }
        }
    }
}

fn scan_theme_dir(dir: &Path) -> Result<Value, String> {
    if !dir.is_dir() {
        return Err(format!("不是有效文件夹: {}", dir.display()));
    }

    let mut state = ScanState::default();
    walk_theme_dir(dir, 0, &mut state);

    let mut manifests = state.manifests.clone();
    manifests.sort_by(|a, b| manifest_priority(b).cmp(&manifest_priority(a)));
    for manifest in &manifests {
        read_manifest(manifest, &mut state);
    }

    let plugin = detect_plugin(&state.manifests);
    let kind = if plugin.is_some() { "plugin" } else { "css" };

    let name = state.name.clone().unwrap_or_else(|| {
        dir.file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "导入主题".to_string())
    });

    let accent = state
        .accent
        .clone()
        .unwrap_or_else(|| "#3b82f6".to_string());
    let custom_css = read_css(dir, &state.css_files);
    let background = pick_background(&state)
        .map(|p| read_data_url(p))
        .transpose()?;

    let detected = json!({
        "name": name,
        "kind": kind,
        "accent": accent,
        "background": background,
        "customCss": custom_css,
        "vars": Value::Object(state.vars.clone()),
        "plugin": plugin,
        "sourcePath": dir.to_string_lossy(),
        "detected": {
            "manifests": state.manifests.iter().map(|p| p.display().to_string()).collect::<Vec<_>>(),
            "cssFiles": state.css_files.iter().map(|p| p.display().to_string()).collect::<Vec<_>>(),
            "images": state.images.iter().map(|p| p.display().to_string()).collect::<Vec<_>>(),
            "chosenImage": pick_background(&state).map(|p| p.display().to_string()),
        },
    });

    Ok(detected)
}

fn extract_zip(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let file = File::open(zip_path).map_err(|e| format!("打开压缩包失败: {e}"))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("解析压缩包失败: {e}"))?;
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("读取压缩包条目失败: {e}"))?;
        let Some(relative) = entry.enclosed_name() else {
            continue;
        };
        let out_path = dest.join(relative);
        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| format!("创建目录失败: {e}"))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("创建目录失败: {e}"))?;
            }
            let mut out = File::create(&out_path).map_err(|e| format!("创建文件失败: {e}"))?;
            std::io::copy(&mut entry, &mut out).map_err(|e| format!("解压失败: {e}"))?;
        }
    }
    Ok(())
}

fn extract_tar_gz(tar_path: &Path, dest: &Path) -> Result<(), String> {
    let file = File::open(tar_path).map_err(|e| format!("打开压缩包失败: {e}"))?;
    let decoder = GzDecoder::new(file);
    let mut archive = tar::Archive::new(decoder);
    archive
        .unpack(dest)
        .map_err(|e| format!("解压 tar.gz 失败: {e}"))?;
    Ok(())
}

#[tauri::command(rename = "load-theme-config")]
pub async fn load_theme_config(app: AppHandle) -> Result<Option<String>, String> {
    let path = theme_config_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|e| e.to_string())
}

#[tauri::command(rename = "save-theme-config")]
pub async fn save_theme_config(app: AppHandle, config: String) -> Result<(), String> {
    let path = theme_config_path(&app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, config).map_err(|e| e.to_string())
}

#[tauri::command(rename = "pick-background-image")]
pub async fn pick_background_image(app: AppHandle) -> Result<String, String> {
    let file = app
        .dialog()
        .file()
        .add_filter("图片", &["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"])
        .blocking_pick_file()
        .ok_or("未选择图片")?;
    let path = file.into_path().map_err(|e| e.to_string())?;
    read_data_url(&path)
}

#[tauri::command(rename = "pick-theme-folder")]
pub async fn pick_theme_folder(app: AppHandle) -> Result<Value, String> {
    let folder = app
        .dialog()
        .file()
        .blocking_pick_folder()
        .ok_or("未选择文件夹")?;
    let path = folder.into_path().map_err(|e| e.to_string())?;
    scan_theme_dir(&path)
}

#[tauri::command(rename = "pick-theme-archive")]
pub async fn pick_theme_archive(app: AppHandle) -> Result<Value, String> {
    let file = app
        .dialog()
        .file()
        .add_filter("压缩包", &["zip", "tar.gz", "tgz"])
        .blocking_pick_file()
        .ok_or("未选择压缩包")?;
    let path = file.into_path().map_err(|e| e.to_string())?;

    let dest_root = app_data_dir(&app)?.join("theme").join("imports");
    if dest_root.exists() {
        fs::remove_dir_all(&dest_root).map_err(|e| e.to_string())?;
    }
    fs::create_dir_all(&dest_root).map_err(|e| e.to_string())?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let dest = dest_root.join(format!("archive-{stamp}"));
    fs::create_dir_all(&dest).map_err(|e| e.to_string())?;

    let lower = path.to_string_lossy().to_lowercase();
    if lower.ends_with(".zip") {
        extract_zip(&path, &dest)?;
    } else if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        extract_tar_gz(&path, &dest)?;
    } else {
        return Err("仅支持 zip / tar.gz / tgz 压缩包".to_string());
    }
    scan_theme_dir(&dest)
}

#[tauri::command(rename = "append-diagnostic-log")]
pub fn append_diagnostic_log(app: AppHandle, line: String) -> Result<(), String> {
    use std::io::Write;

    let dir = app_log_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("shell.log");
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    writeln!(file, "{line}").map_err(|e| e.to_string())
}

#[tauri::command(rename = "probe-summary-loop")]
pub fn probe_summary_loop(app: AppHandle) -> String {
    match probe_summary_loop_impl(&app) {
        Ok(json) => json,
        Err(e) => format!("{{\"error\":\"{}\"}}", e.replace('"', "'")),
    }
}

/// Active stance threshold: a turn with at least this many steps but no
/// `turn/end` event is treated as a suspended ("hanging") turn — the signature
/// of a summary-phase spin in its pre-alarm state, detectable without spending
/// API calls to reproduce it.
const SESSION_TURN_HANG_STEP_LIMIT: usize = 6;

/// Diagnostic probe. Combines two complementary detectors for the
/// summary-phase spin bug (see review_summary_loop.md):
///
/// 1. Passive: scan `harness.log` for the `[loop-guard]` marker the agent loop
///    emits after wrapup was injected and the turn kept stepping past the
///    guard limit. This only appears once the loop has already run long enough.
/// 2. Active stance: scan **every** `session.jsonl(.zstd)` under
///    `<sessions_root>/<projectKey>/<sessionId>/` and check whether its current
///    turn is *suspended* — i.e. a `turn/start` with many `step/start`/`tool/call`
///    events but no matching `turn/end`. Because the wrapup injection never
///    writes an event, a suspended turn is exactly the fragile state that spins;
///    scanning all sessions (not just the most recent) catches a stuck turn even
///    when the most recently touched file happens to be an empty/idle session.
fn probe_summary_loop_impl(app: &AppHandle) -> Result<String, String> {
    let log_dir = app_log_dir(app)?;
    let harness_log = log_dir.join("harness.log");

    // --- Passive detector: [loop-guard] marker in harness.log ---
    let mut loop_guard_count = 0usize;
    let mut last_loop_guard: String = String::new();
    if harness_log.exists() {
        let data = fs::read(&harness_log).map_err(|e| e.to_string())?;
        let scan_len = data.len().min(200 * 1024);
        let tail = if scan_len == data.len() {
            String::from_utf8_lossy(&data).to_string()
        } else {
            let start = data.len() - scan_len;
            let text = String::from_utf8_lossy(&data[start..]);
            match text.find('\n') {
                Some(idx) => text[idx + 1..].to_string(),
                None => text.to_string(),
            }
        };
        for line in tail.lines() {
            if line.contains("[loop-guard]") {
                loop_guard_count += 1;
                last_loop_guard = line.to_string();
            }
        }
    }
    let passive_detected = !last_loop_guard.is_empty();

    // --- Active stance detector: suspended turn across ALL sessions ---
    let dsh_home = resolve_dsh_home(app);
    let sessions_root = dsh_home.join("sessions");
    let session_files = collect_all_sessions(&sessions_root);

    let mut suspended_sessions: Vec<Value> = Vec::new();
    let mut analyzed_count = 0usize;
    let mut error_count = 0usize;

    if sessions_root.exists() {
        for session_file in &session_files {
            match analyze_session_turn(session_file) {
                Ok(result) => {
                    analyzed_count += 1;
                    if result.turn_suspended {
                        suspended_sessions.push(json!({
                            "sessionFile": session_file.to_string_lossy(),
                            "currentTurn": result.current_turn,
                            "stepsInTurn": result.steps_in_turn,
                            "toolCallsInTurn": result.tool_calls_in_turn,
                        }));
                    }
                }
                Err(_) => {
                    error_count += 1;
                }
            }
        }
    }

    let turn_suspended = !suspended_sessions.is_empty();
    let session_found = !session_files.is_empty();
    let detected = passive_detected || turn_suspended;

    let session_probe = json!({
        "available": sessions_root.exists(),
        "dshHome": dsh_home.to_string_lossy(),
        "sessionDir": sessions_root.to_string_lossy(),
        "sessionFound": session_found,
        "scannedFiles": session_files.len(),
        "analyzedFiles": analyzed_count,
        "errorFiles": error_count,
        "suspendedSessions": suspended_sessions,
    });

    let suggestion = if detected {
        if turn_suspended && !passive_detected {
            format!("主动态势检测：在 {scanned} 个会话中发现 {n} 个 turn 处于悬挂态（有 turn/start 但无 turn/end，且步数已超过 {lim} 阈值）。这正是总结阶段循环的临界态——目标可能已注入 wrapup 但模型持续发起工具调用，turn 未结束。可据此在不烧钱的情况下确认机制脆弱性。根治方案见 review_summary_loop.md：在 wrapup 后硬性 concludeTurn。",
                scanned = session_files.len(),
                n = suspended_sessions.len(),
                lim = SESSION_TURN_HANG_STEP_LIMIT,
            )
        } else if passive_detected && !turn_suspended {
            "被动检测：harness.log 已出现 [loop-guard] 标记，确认发生过总结阶段循环（summary-phase spin）。若已应用 concludeTurn 根治补丁仍出现，说明循环非源于 wrapup 后模型继续调工具，需排查其他触发路径（如非 goal 工具在总结阶段被反复误调、或 human steering 持续注入）。"
                .to_string()
        } else {
            "双重检测均命中：存在悬挂态 turn 且 harness.log 已有 [loop-guard] 历史记录，确认存在总结阶段循环（summary-phase spin）。请按 review_summary_loop.md 在 wrapup 后硬性 concludeTurn 根治。"
                .to_string()
        }
        .to_string()
    } else if !session_found {
        format!("未检出异常，且主动态势检测未找到任何会话文件（探测路径 {}/<projectKey>/<sessionId>/session.jsonl.zstd）。若当前没有任何历史对话，属正常现象；若有对话仍显示未找到，请检查 DSH_HOME 或会话持久化配置。", sessions_root.to_string_lossy())
    } else {
        format!("两种检测均未发现问题：harness.log 无 [loop-guard] 标记，且已扫描全部 {scanned} 个会话，所有 turn 均已正常关闭（有 turn/end）或步数未达悬挂阈值（{lim}）。若仍怀疑输出不结束，重现问题后再次点击探针即可（运行时才会出现悬挂态/标记）。",
            scanned = session_files.len(),
            lim = SESSION_TURN_HANG_STEP_LIMIT,
        )
    };

    Ok(json!({
        "detected": detected,
        "harnessLogExists": harness_log.exists(),
        "scannedBytes": if harness_log.exists() { fs::metadata(&harness_log).map(|m| m.len()).unwrap_or(0) } else { 0 },
        "loopGuardCount": loop_guard_count,
        "lastLoopGuard": last_loop_guard,
        "session": session_probe,
        "suggestion": suggestion,
    })
    .to_string())
}

/// Resolve the harness home (`.dsh`). Honours `DSH_HOME`, otherwise falls back
/// to `<home_dir>/.dsh`, matching the harness default (`defaultDshHome`).
fn resolve_dsh_home(app: &AppHandle) -> PathBuf {
    if let Ok(env) = std::env::var("DSH_HOME") {
        let p = PathBuf::from(env);
        if !p.as_os_str().is_empty() {
            return p;
        }
    }
    app.path()
        .home_dir()
        .map(|h| h.join(".dsh"))
        .unwrap_or_else(|_| PathBuf::from(".dsh"))
}

/// Walk `<sessions_root>/<projectKey>/<sessionId>/` and return **every** session
/// file (`session.jsonl` or `session.jsonl.zstd`), so the probe can inspect all
/// of them rather than only the most recently modified one.
fn collect_all_sessions(sessions_root: &Path) -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = Vec::new();
    let mut stack = vec![sessions_root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                stack.push(path);
            } else {
                let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                if name == "session.jsonl.zstd" || name == "session.jsonl" {
                    found.push(path);
                }
            }
        }
    }
    found
}

/// Decompress a session file. `.zstd` files are decoded with the zstd crate;
/// plain `.jsonl` is read as-is.
fn read_session_text(session_file: &Path) -> Result<String, String> {
    let bytes = fs::read(session_file).map_err(|e| e.to_string())?;
    let name = session_file
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("");
    if name.ends_with(".zstd") {
        zstd::decode_all(&bytes[..]).map_err(|e| e.to_string()).and_then(|out| {
            String::from_utf8(out).map_err(|e| format!("session not utf8: {}", e))
        })
    } else {
        String::from_utf8(bytes).map_err(|e| format!("session not utf8: {}", e))
    }
}

struct SessionTurnResult {
    current_turn: Option<u64>,
    steps_in_turn: usize,
    tool_calls_in_turn: usize,
    turn_closed: bool,
    turn_suspended: bool,
}

/// Parse a `session.jsonl` (one JSON event per line) and inspect the most
/// recent turn. A turn is "suspended" when its latest `turn/start` has at least
/// `SESSION_TURN_HANG_STEP_LIMIT` `step/start` events but no subsequent
/// `turn/end` — the pre-alarm signature of a summary-phase spin.
fn analyze_session_turn(session_file: &Path) -> Result<SessionTurnResult, String> {
    let text = read_session_text(session_file)?;
    let mut current_turn: Option<u64> = None;
    let mut steps_in_turn: usize = 0;
    let mut tool_calls_in_turn: usize = 0;
    let mut turn_closed = true;
    let mut turn_suspended = false;

    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let type_str = value
            .get("type")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        match type_str {
            "turn/start" => {
                current_turn = value
                    .get("turn")
                    .and_then(|v| v.as_u64())
                    .or(current_turn);
                // Begin counting a fresh (open) turn.
                steps_in_turn = 0;
                tool_calls_in_turn = 0;
                turn_closed = false;
            }
            "step/start" => {
                if !turn_closed {
                    steps_in_turn += 1;
                }
            }
            "tool/call" => {
                if !turn_closed {
                    tool_calls_in_turn += 1;
                }
            }
            "turn/end" => {
                turn_closed = true;
                steps_in_turn = 0;
                tool_calls_in_turn = 0;
            }
            _ => {}
        }
    }

    if !turn_closed && steps_in_turn >= SESSION_TURN_HANG_STEP_LIMIT {
        turn_suspended = true;
    }

    Ok(SessionTurnResult {
        current_turn,
        steps_in_turn,
        tool_calls_in_turn,
        turn_closed,
        turn_suspended,
    })
}

/// Build a PATH that includes common pnpm shim locations. The GUI process may
/// be launched without the user shell's PATH, and `dsh plugin` shells out to
/// `pnpm`; without this the remove/add would fail with "pnpm not recognized".
fn pnpm_path_env() -> Option<std::ffi::OsString> {
    let current = std::env::var_os("PATH")?;
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))?;
    let home_path = PathBuf::from(home);
    let dirs = vec![
        home_path.join("AppData").join("Roaming").join("npm"),
        home_path.join("AppData").join("Local").join("pnpm"),
        PathBuf::from("C:\\Program Files\\nodejs"),
    ];
    let mut parts: Vec<PathBuf> = Vec::new();
    for dir in dirs {
        if dir.is_dir() {
            parts.push(dir);
        }
    }
    parts.push(PathBuf::from(current));
    let sep = if cfg!(windows) { ";" } else { ":" };
    Some(parts
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join(&sep.to_string())
        .into())
}

#[tauri::command(rename = "install-theme-plugin")]
pub fn install_theme_plugin(app: AppHandle, plugin_path: String) -> Result<String, String> {
    let harness_dir = crate::resolve_harness_dir(&app);
    let bin = crate::harness::harness_bin(&harness_dir).map_err(|e| e.to_string())?;
    let mut command = std::process::Command::new("node");
    command
        .arg(&bin)
        .arg("plugin")
        .arg("--profile")
        .arg("web")
        .arg("add")
        .arg(&plugin_path)
        .current_dir(&harness_dir);
    if let Some(path) = pnpm_path_env() {
        command.env("PATH", path);
    }
    let output = command.output().map_err(|e| e.to_string())?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(if stderr.trim().is_empty() {
            format!("dsh plugin add failed with {}", output.status)
        } else {
            stderr.trim().to_string()
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[tauri::command(rename = "uninstall-theme-plugin")]
pub fn uninstall_theme_plugin(app: AppHandle, package_name: String) -> Result<String, String> {
    let harness_dir = crate::resolve_harness_dir(&app);
    let bin = crate::harness::harness_bin(&harness_dir).map_err(|e| e.to_string())?;
    let mut command = std::process::Command::new("node");
    command
        .arg(&bin)
        .arg("plugin")
        .arg("--profile")
        .arg("web")
        .arg("remove")
        .arg(&package_name)
        .current_dir(&harness_dir);
    if let Some(path) = pnpm_path_env() {
        command.env("PATH", path);
    }
    let output = command.output().map_err(|e| e.to_string())?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(if stderr.trim().is_empty() {
            format!("dsh plugin remove failed with {}", output.status)
        } else {
            stderr.trim().to_string()
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn is_theme_plugin_spec(name: &str, spec: &Value) -> bool {
    if name.contains("dsh-client-ui-skin") || name.contains("-skin-") {
        return true;
    }
    if let Some(s) = spec.as_str() {
        if let Some(path) = s.strip_prefix("link:") {
            return Path::new(path).join("skin.json").is_file();
        }
    }
    false
}

#[tauri::command(rename = "uninstall-all-theme-plugins")]
pub fn uninstall_all_theme_plugins(app: AppHandle) -> Result<Vec<String>, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    let profile_pkg = home
        .join(".dsh")
        .join("profiles")
        .join("web")
        .join("package.json");
    let text = fs::read_to_string(&profile_pkg).map_err(|e| e.to_string())?;
    let value: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let mut candidates = Vec::new();
    if let Some(deps) = value.get("dependencies").and_then(|v| v.as_object()) {
        for (name, spec) in deps {
            if is_theme_plugin_spec(name, spec) {
                candidates.push(name.clone());
            }
        }
    }
    let mut removed = Vec::new();
    for name in candidates {
        match uninstall_theme_plugin(app.clone(), name.clone()) {
            Ok(_) => removed.push(name),
            Err(e) => return Err(format!("卸载 {name} 失败: {e}")),
        }
    }
    Ok(removed)
}

#[tauri::command(rename = "restart-harness")]
pub fn restart_harness_cmd(app: AppHandle) -> Result<(), String> {
    use std::sync::atomic::Ordering;

    if let Some(mut child) = app.state::<crate::HarnessState>().child.lock().unwrap().take() {
        crate::harness::kill_process_tree(&mut child);
    }
    app.state::<crate::HarnessState>()
        .status
        .store(crate::harness::HarnessStatus::Starting as u8, Ordering::SeqCst);

    let app_handle = app.clone();
    std::thread::spawn(move || {
        let harness_dir = crate::resolve_harness_dir(&app_handle);
        let port = *app_handle.state::<crate::HarnessState>().port.lock().unwrap();
        let port = port.unwrap_or(crate::DEFAULT_HARNESS_PORT);
        let harness_addr = format!("127.0.0.1:{port}");
        let harness_url = format!("http://{harness_addr}");

        let log_dir = app_handle
            .path()
            .app_log_dir()
            .expect("resolve app log dir");
        std::fs::create_dir_all(&log_dir).expect("create app log dir");
        let log_path = log_dir.join("harness.log");

        let status = match crate::harness::open_log_file(&log_path)
            .and_then(|log| crate::harness::spawn_harness(&harness_dir, port, log))
        {
            Ok(child) => {
                *app_handle.state::<crate::HarnessState>().child.lock().unwrap() = Some(child);
                if crate::harness::wait_for_port(
                    &harness_addr,
                    crate::STARTUP_TIMEOUT,
                    crate::POLL_INTERVAL,
                ) {
                    crate::harness::HarnessStatus::Ready
                } else {
                    eprintln!("harness did not become ready at {harness_addr}");
                    crate::harness::HarnessStatus::Failed
                }
            }
            Err(err) => {
                use std::io::Write;
                let msg = format!("failed to restart harness in {}: {err}", harness_dir.display());
                eprintln!("{msg}");
                if let Ok(mut log) = crate::harness::open_log_file(&log_path) {
                    let _ = writeln!(log, "{msg}");
                }
                crate::harness::HarnessStatus::Failed
            }
        };

        app_handle
            .state::<crate::HarnessState>()
            .status
            .store(status as u8, Ordering::SeqCst);

        let navigate_app = app_handle.clone();
        let _ = app_handle.run_on_main_thread(move || {
            if let Some(win) = navigate_app.get_webview_window("main") {
                let url = if status == crate::harness::HarnessStatus::Ready {
                    harness_url
                } else {
                    crate::CHAT_URL.to_string()
                };
                let _ = win.navigate(url.parse().expect("valid url"));
            }
        });
    });

    Ok(())
}

#[tauri::command(rename = "read-theme-web-assets")]
pub fn read_theme_web_assets(plugin_root: String) -> Result<Value, String> {
    let root = PathBuf::from(plugin_root);
    let generated = root.join("src").join("client").join("deep-whale-art.generated.ts");
    if !generated.is_file() {
        return Ok(Value::Null);
    }
    // The full asset set contains several multi-megabyte data URIs; sending all
    // of them to the chat page can freeze the renderer. Only ship the core
    // scene + companion images to the web adapter for now.
    Ok(json!({
        "dayScene": extract_ts_data_uri(&generated, "DEEP_WHALE_DAY_SCENE"),
        "nightScene": extract_ts_data_uri(&generated, "DEEP_WHALE_NIGHT_SCENE"),
        "dayCompanion": extract_ts_data_uri(&generated, "DEEP_WHALE_DAY_COMPANION"),
        "nightCompanion": extract_ts_data_uri(&generated, "DEEP_WHALE_NIGHT_COMPANION"),
    }))
}

/// Read the content of a file for code viewing.
#[tauri::command(rename = "read-file-content")]
pub fn read_file_content(path: String) -> Result<String, String> {
    let path_buf = PathBuf::from(&path);
    if !path_buf.exists() {
        return Err(format!("文件不存在: {}", path));
    }
    if !path_buf.is_file() {
        return Err(format!("不是文件: {}", path));
    }
    let bytes = fs::read(&path_buf).map_err(|e| format!("读取文件失败: {e}"))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Write edited text back to a file.
#[tauri::command(rename = "write-file-content")]
pub fn write_file_content(path: String, content: String) -> Result<(), String> {
    let path_buf = PathBuf::from(&path);
    if !path_buf.is_file() {
        return Err(format!("不是文件: {}", path));
    }
    fs::write(&path_buf, content).map_err(|e| format!("写入文件失败: {e}"))
}

fn find_project_root(path: &Path) -> Result<PathBuf, String> {
    let mut dir = if path.is_dir() {
        path.to_path_buf()
    } else {
        path.parent()
            .map(Path::to_path_buf)
            .ok_or_else(|| "无法确定项目目录".to_string())?
    };
    loop {
        // A repository marker is the strongest signal and supports both normal
        // .git directories and worktree .git files.
        if dir.join(".git").exists() {
            return Ok(dir);
        }
        // Also support common projects that are not Git repositories.
        if ["package.json", "Cargo.toml", "pyproject.toml", "go.mod", "pom.xml"]
            .iter()
            .any(|name| dir.join(name).is_file())
        {
            return Ok(dir);
        }
        if !dir.pop() {
            return Err("未找到项目根目录（未发现 .git 或项目清单）".to_string());
        }
    }
}

#[cfg(target_os = "windows")]
fn ps_literal(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

/// Launch a native Windows terminal in a new, explicitly non-elevated or elevated window.
#[tauri::command(rename = "open-system-terminal")]
pub fn open_system_terminal(kind: String, path: String, workspace_root: Option<String>) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NEW_CONSOLE: u32 = 0x00000010;

        let root = workspace_root
            .filter(|value| !value.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or(find_project_root(Path::new(&path))?);
        if !root.is_dir() {
            return Err(format!("工作区根目录不存在: {}", root.display()));
        }
        let root_text = root.to_string_lossy().to_string();
        let mut command;

        match kind.as_str() {
            // Do not use wt.exe here: wt.exe can connect to an already-running
            // elevated Windows Terminal server, making a normal tab elevated.
            "powershell" => {
                command = Command::new("conhost.exe");
                command.args(["powershell.exe", "-NoExit", "-NoProfile"]);
                command.current_dir(&root);
                command.creation_flags(CREATE_NEW_CONSOLE);
            }
            "cmd" => {
                command = Command::new("conhost.exe");
                command.args(["cmd.exe", "/K"]);
                command.current_dir(&root);
                command.creation_flags(CREATE_NEW_CONSOLE);
            }
            // Run conhost itself with RunAs, so the elevated terminal is a new
            // process/window and cannot accidentally reuse a normal terminal.
            "admin-powershell" => {
                command = Command::new("powershell.exe");
                let script = format!(
                    "Start-Process -FilePath 'conhost.exe' -Verb RunAs -WorkingDirectory {} -ArgumentList @('powershell.exe','-NoExit','-NoProfile')",
                    ps_literal(&root_text),
                );
                command.args(["-NoProfile", "-Command", &script]);
            }
            "admin-cmd" => {
                command = Command::new("powershell.exe");
                let script = format!(
                    "Start-Process -FilePath 'conhost.exe' -Verb RunAs -WorkingDirectory {} -ArgumentList @('cmd.exe','/K')",
                    ps_literal(&root_text),
                );
                command.args(["-NoProfile", "-Command", &script]);
            }
            _ => return Err(format!("不支持的终端类型: {kind}")),
        }

        command.spawn().map_err(|e| format!("启动终端失败: {e}"))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (kind, path);
        Err("当前仅实现 Windows 系统终端入口".to_string())
    }
}

/// Open an editable code window for the given file path.
#[tauri::command(rename = "open-code-view")]
pub async fn open_code_view(app: AppHandle, file_path: String, workspace_root: Option<String>) -> Result<(), String> {
    let path_buf = PathBuf::from(&file_path);
    if !path_buf.is_file() {
        return Err(format!("不是文件: {}", file_path));
    }
    if let Some(existing) = app.get_webview_window("code-editor") {
        existing.emit("code-editor-open", &(file_path.clone(), workspace_root.clone())).map_err(|e| format!("发送编辑器事件失败: {e}"))?;
        let _ = existing.set_focus();
        return Ok(());
    }
    let label = "code-editor";
    let encoded_path = urlencoding::encode(&file_path);
    let encoded_root = workspace_root.as_deref().map(urlencoding::encode).map(|value| value.into_owned()).unwrap_or_default();
    let window = tauri::WebviewWindowBuilder::new(
        &app,
        label,
        tauri::WebviewUrl::App(format!("code-view.html?path={encoded_path}&workspaceRoot={encoded_root}").into()),
    )
    .title(&format!("{} - 代码编辑器", path_buf.file_name().and_then(|v| v.to_str()).unwrap_or("文件")))
    .inner_size(1100.0, 760.0)
    .center()
    .build()
    .map_err(|e| format!("创建代码编辑窗口失败: {e}"))?;
    let _ = window.set_focus();
    Ok(())
}


#[derive(serde::Serialize)]
pub struct AboutInfo {
    desktop_version: String,
    dsh_version: String,
    runtime_source: String,
    local_overlays: Vec<String>,
}

#[derive(serde::Serialize)]
pub struct UpdateConflict {
    package: String,
    current_version: String,
    target_version: String,
    reason: String,
}

#[derive(serde::Serialize)]
pub struct UpdateAnalysis {
    target_version: String,
    staging_path: String,
    conflicts: Vec<UpdateConflict>,
}

fn read_package_version(path: &Path) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    value.get("version").and_then(Value::as_str).map(String::from)
}

/// Report version and local-overlay facts for the About page.
#[tauri::command(rename = "get-about-info")]
pub fn get_about_info(app: tauri::AppHandle) -> Result<AboutInfo, String> {
    let harness_dir = crate::resolve_harness_dir(&app);
    let manifest_path = harness_dir.join(".dsh-runtime-manifest.json");
    if manifest_path.is_file() {
        let text = fs::read_to_string(&manifest_path).map_err(|e| format!("读取 manifest 失败: {e}"))?;
        let value: Value = serde_json::from_str(&text).map_err(|e| format!("解析 manifest 失败: {e}"))?;
        let desktop_version = value.get("desktopVersion")
            .and_then(Value::as_str)
            .unwrap_or(env!("CARGO_PKG_VERSION"))
            .to_string();
        let dsh_version = value.get("dshVersion")
            .and_then(Value::as_str)
            .unwrap_or("unknown")
            .to_string();
        let runtime_source = value.get("runtimeSource")
            .and_then(Value::as_str)
            .unwrap_or("unknown")
            .to_string();
        let local_overlays = value.get("packages")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter_map(|item| {
                if item.get("source").and_then(Value::as_str) == Some("local-overlay") {
                    item.get("name").and_then(Value::as_str).map(String::from)
                } else {
                    None
                }
            }).collect())
            .unwrap_or_default();
        return Ok(AboutInfo { desktop_version, dsh_version, runtime_source, local_overlays });
    }
    let pkg = harness_dir.join("node_modules").join("@deepseek-ai").join("dsh").join("package.json");
    let cli_pkg = harness_dir.join("apps").join("cli").join("package.json");
    let root_pkg = harness_dir.join("package.json");
    let dsh_version = read_package_version(&pkg)
        .or_else(|| read_package_version(&cli_pkg))
        .or_else(|| read_package_version(&root_pkg))
        .unwrap_or_else(|| "unknown".to_string());
    let runtime_source = if pkg.is_file() {
        "runtime".to_string()
    } else if cli_pkg.is_file() {
        "source".to_string()
    } else {
        "unknown".to_string()
    };
    Ok(AboutInfo {
        desktop_version: env!("CARGO_PKG_VERSION").to_string(),
        dsh_version,
        runtime_source,
        local_overlays: Vec::new(),
    })
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| format!("创建备份目录失败: {e}"))?;
    let entries = fs::read_dir(src).map_err(|e| format!("读取运行时目录失败: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let target = dst.join(entry.file_name());
        if path.is_dir() {
            copy_dir_recursive(&path, &target)?;
        } else if path.is_file() {
            fs::copy(&path, &target).map_err(|e| format!("复制 {} 失败: {e}", path.display()))?;
        }
    }
    Ok(())
}

/// Backup the current bundled Harness runtime to the app data directory.
#[tauri::command(rename = "backup-runtime")]
pub fn backup_runtime(app: tauri::AppHandle) -> Result<String, String> {
    let harness_dir = crate::resolve_harness_dir(&app);
    let data_dir = app.path().app_data_dir().map_err(|e| format!("获取应用数据目录失败: {e}"))?;
    let backup_root = data_dir.join("runtime-backups");
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "unknown".to_string());
    let dest = backup_root.join(stamp);
    copy_dir_recursive(&harness_dir, &dest)?;
    Ok(dest.to_string_lossy().into_owned())
}

fn npm_command() -> &'static str {
    if cfg!(windows) { "npm.cmd" } else { "npm" }
}

/// Download a DSH runtime to a staging directory using npm, then report conflicts
/// between the target runtime and the current local overlays.
#[tauri::command(rename = "analyze-runtime-update")]
pub async fn analyze_runtime_update(app: tauri::AppHandle, target_version: String) -> Result<UpdateAnalysis, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if target_version.trim().is_empty() {
            return Err("目标版本不能为空".to_string());
        }
        let data_dir = app.path().app_data_dir().map_err(|e| format!("获取应用数据目录失败: {e}"))?;
        let updates_dir = data_dir.join("runtime-updates");
        fs::create_dir_all(&updates_dir).map_err(|e| format!("创建更新目录失败: {e}"))?;
        let staging = updates_dir.join(format!("staging-{target_version}"));

        let package_json = staging.join("node_modules").join("@deepseek-ai").join("dsh").join("package.json");
        if !package_json.is_file() {
            if staging.exists() {
                fs::remove_dir_all(&staging).map_err(|e| format!("清理旧 staging 失败: {e}"))?;
            }
            fs::create_dir_all(&staging).map_err(|e| format!("创建 staging 失败: {e}"))?;
            let output = std::process::Command::new(npm_command())
                .arg("install")
                .arg("--prefix")
                .arg(&staging)
                .arg(format!("@deepseek-ai/dsh@{target_version}"))
                .arg("--omit=dev")
                .arg("--no-audit")
                .arg("--no-fund")
                .arg("--fetch-timeout=60000")
                .arg("--fetch-retries=1")
                .output()
                .map_err(|e| format!("启动 npm 失败: {e}"))?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(format!("npm install 失败: {}", stderr.trim_end()));
            }
        }

        // npm validates registry integrity during install; additionally verify the
        // installed dsh version matches the requested target.
        if package_json.is_file() {
            let installed = read_package_version(&package_json).unwrap_or_else(|| "unknown".to_string());
            if installed != target_version {
                return Err(format!(
                    "目标版本 {} 校验失败：staging 中安装的是 {}",
                    target_version, installed
                ));
            }
        }

        let harness_dir = crate::resolve_harness_dir(&app);
        let manifest_path = harness_dir.join(".dsh-runtime-manifest.json");
        let current_overlays = if manifest_path.is_file() {
            let text = fs::read_to_string(&manifest_path).map_err(|e| format!("读取 manifest 失败: {e}"))?;
            let value: Value = serde_json::from_str(&text).map_err(|e| format!("解析 manifest 失败: {e}"))?;
            value.get("packages")
                .and_then(Value::as_array)
                .map(|items| items.iter().filter_map(|item| {
                    if item.get("source").and_then(Value::as_str) == Some("local-overlay") {
                        item.get("name").and_then(Value::as_str).map(String::from)
                    } else {
                        None
                    }
                }).collect::<Vec<String>>())
                .unwrap_or_default()
        } else {
            Vec::new()
        };

        let mut conflicts = Vec::new();
        for name in current_overlays {
            let target_pkg = staging.join("node_modules").join(&name.replace('/', std::path::MAIN_SEPARATOR_STR)).join("package.json");
            let target_ver = if target_pkg.is_file() {
                read_package_version(&target_pkg).unwrap_or_else(|| "unknown".to_string())
            } else {
                "missing".to_string()
            };
            let current_ver = read_package_version(&harness_dir.join("node_modules").join(&name.replace('/', std::path::MAIN_SEPARATOR_STR)).join("package.json"))
                .unwrap_or_else(|| "unknown".to_string());
            if target_ver != current_ver {
                conflicts.push(UpdateConflict {
                    package: name,
                    current_version: current_ver,
                    target_version: target_ver.clone(),
                    reason: if target_ver == "missing" {
                        "target runtime does not ship this package".to_string()
                    } else {
                        "local overlay differs from the new official package".to_string()
                    },
                });
            }
        }

        Ok(UpdateAnalysis {
            target_version,
            staging_path: staging.to_string_lossy().into_owned(),
            conflicts,
        })
    })
    .await
    .map_err(|e| format!("分析任务执行失败: {e}"))?
}

/// Apply a non-overwrite runtime upgrade: backup current, install target runtime,
/// keep local overlay packages from the current runtime, replace, and restart.
#[tauri::command(rename = "apply-runtime-update")]
pub fn apply_runtime_update(app: tauri::AppHandle, target_version: String) -> Result<String, String> {
    let harness_dir = crate::resolve_harness_dir(&app);
    let manifest_path = harness_dir.join(".dsh-runtime-manifest.json");
    if !manifest_path.is_file() {
        return Err("当前是源码开发运行时，不能直接替换；请先运行 prepare-harness-runtime.ps1 生成打包运行时。".to_string());
    }
    let data_dir = app.path().app_data_dir().map_err(|e| format!("获取应用数据目录失败: {e}"))?;
    let updates_dir = data_dir.join("runtime-updates");
    let staging = updates_dir.join(format!("staging-{target_version}"));
    if !staging.join("node_modules").join("@deepseek-ai").join("dsh").join("package.json").is_file() {
        return Err("目标运行时尚未下载，请先点击“分析升级”。".to_string());
    }

    // Stop Harness so files are not locked.
    if let Some(mut child) = app.state::<crate::HarnessState>().child.lock().unwrap().take() {
        crate::harness::kill_process_tree(&mut child);
    }

    // Backup current runtime.
    let backup_root = data_dir.join("runtime-backups");
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "unknown".to_string());
    let backup_dir = backup_root.join(&stamp);
    copy_dir_recursive(&harness_dir, &backup_dir)?;

    // Build new runtime directory preserving local overlays.
    let new_dir = updates_dir.join(format!("runtime-{target_version}-new"));
    if new_dir.exists() {
        fs::remove_dir_all(&new_dir).map_err(|e| format!("清理新运行时目录失败: {e}"))?;
    }
    copy_dir_recursive(&staging, &new_dir)?;

    let manifest_text = fs::read_to_string(&manifest_path).map_err(|e| format!("读取 manifest 失败: {e}"))?;
    let manifest_value: Value = serde_json::from_str(&manifest_text).map_err(|e| format!("解析 manifest 失败: {e}"))?;
    let overlays = manifest_value.get("packages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for item in &overlays {
        if item.get("source").and_then(Value::as_str) != Some("local-overlay") { continue; }
        let Some(name) = item.get("name").and_then(Value::as_str) else { continue };
        let rel = name.replace('/', std::path::MAIN_SEPARATOR_STR);
        let src_pkg = harness_dir.join("node_modules").join(&rel);
        let dst_pkg = new_dir.join("node_modules").join(&rel);
        if src_pkg.is_dir() {
            if dst_pkg.exists() {
                fs::remove_dir_all(&dst_pkg).map_err(|e| format!("清理目标覆盖包失败: {e}"))?;
            }
            copy_dir_recursive(&src_pkg, &dst_pkg)?;
        }
    }

    // Write the new manifest.
    let new_manifest = serde_json::json!({
        "schemaVersion": 1,
        "desktopVersion": manifest_value.get("desktopVersion").cloned().unwrap_or(Value::String(env!("CARGO_PKG_VERSION").to_string())),
        "dshVersion": target_version,
        "buildId": stamp,
        "createdAt": chrono_now_iso(),
        "runtimeSource": "mixed",
        "packages": overlays,
    });
    fs::write(new_dir.join(".dsh-runtime-manifest.json"), serde_json::to_string_pretty(&new_manifest).map_err(|e| e.to_string())?)
        .map_err(|e| format!("写入新 manifest 失败: {e}"))?;

    // Replace the current runtime.
    let parent = harness_dir.parent().ok_or_else(|| "无法定位运行时父目录".to_string())?;
    let old_dir = parent.join(format!(".dsh-runtime-old-{stamp}"));
    fs::rename(&harness_dir, &old_dir).map_err(|e| format!("移动旧运行时失败: {e}"))?;
    fs::rename(&new_dir, &harness_dir).map_err(|e| format!("移动新运行时失败: {e}"))?;

    // Verify the new runtime boots; roll back on failure.
    if let Err(error) = restart_harness_sync(&app) {
        let _ = fs::remove_dir_all(&harness_dir);
        fs::rename(&old_dir, &harness_dir).map_err(|re| format!("升级失败且回滚失败: {error}; {re}"))?;
        let _ = restart_harness_sync(&app);
        return Err(format!("升级失败，已自动回滚: {error}"));
    }
    let _ = fs::remove_dir_all(&old_dir);

    Ok(format!("升级完成，已备份至 {}", backup_dir.to_string_lossy()))
}

fn latest_backup_dir(root: &Path) -> Option<PathBuf> {
    let entries = fs::read_dir(root).ok()?;
    let mut dirs: Vec<_> = entries.flatten()
        .filter(|e| e.path().is_dir())
        .map(|e| e.path())
        .collect();
    dirs.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
    dirs.into_iter().next()
}

/// List existing runtime backups (newest first).
#[tauri::command(rename = "list-runtime-backups")]
pub fn list_runtime_backups(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let data_dir = app.path().app_data_dir().map_err(|e| format!("获取应用数据目录失败: {e}"))?;
    let backup_root = data_dir.join("runtime-backups");
    if !backup_root.is_dir() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(&backup_root).map_err(|e| format!("读取备份目录失败: {e}"))?;
    let mut paths: Vec<_> = entries.flatten()
        .filter(|e| e.path().is_dir())
        .map(|e| e.path().to_string_lossy().into_owned())
        .collect();
    paths.sort_by(|a, b| b.cmp(a));
    Ok(paths)
}

fn restore_backup(app: &tauri::AppHandle, backup_dir: &Path) -> Result<String, String> {
    let harness_dir = crate::resolve_harness_dir(app);
    if !harness_dir.join(".dsh-runtime-manifest.json").is_file() {
        return Err("当前是源码开发运行时，不能恢复备份。".to_string());
    }
    if !backup_dir.is_dir() {
        return Err(format!("备份目录不存在: {}", backup_dir.to_string_lossy()));
    }
    if let Some(mut child) = app.state::<crate::HarnessState>().child.lock().unwrap().take() {
        crate::harness::kill_process_tree(&mut child);
    }
    let parent = harness_dir.parent().ok_or_else(|| "无法定位运行时父目录".to_string())?;
    let stamp = backup_dir.file_name().and_then(|v| v.to_str()).unwrap_or("unknown").to_string();
    let old_dir = parent.join(format!(".dsh-runtime-old-{stamp}"));
    fs::rename(&harness_dir, &old_dir).map_err(|e| format!("移动当前运行时失败: {e}"))?;
    copy_dir_recursive(backup_dir, &harness_dir)?;
    let _ = fs::remove_dir_all(&old_dir);
    restart_harness_cmd(app.clone())?;
    Ok(format!("已从 {} 恢复", backup_dir.to_string_lossy()))
}

/// Restore a specific runtime backup by path and restart Harness.
#[tauri::command(rename = "restore-runtime-backup")]
pub fn restore_runtime_backup(app: tauri::AppHandle, backup_path: String) -> Result<String, String> {
    restore_backup(&app, Path::new(&backup_path))
}

/// Restore the most recent runtime backup and restart Harness.
#[tauri::command(rename = "restore-latest-runtime-backup")]
pub fn restore_latest_runtime_backup(app: tauri::AppHandle) -> Result<String, String> {
    let data_dir = app.path().app_data_dir().map_err(|e| format!("获取应用数据目录失败: {e}"))?;
    let backup_root = data_dir.join("runtime-backups");
    let backup_dir = latest_backup_dir(&backup_root).ok_or_else(|| "没有可用的运行时备份。".to_string())?;
    restore_backup(&app, &backup_dir)
}

/// Apply an overwrite runtime upgrade: backup current, install target runtime,
/// overwrite every package (including local overlays), replace, and restart.
#[tauri::command(rename = "apply-runtime-overwrite")]
pub fn apply_runtime_overwrite(app: tauri::AppHandle, target_version: String, selected_packages: Vec<String>) -> Result<String, String> {
    let harness_dir = crate::resolve_harness_dir(&app);
    if !harness_dir.join(".dsh-runtime-manifest.json").is_file() {
        return Err("当前是源码开发运行时，不能直接替换；请先运行 prepare-harness-runtime.ps1 生成打包运行时。".to_string());
    }
    let data_dir = app.path().app_data_dir().map_err(|e| format!("获取应用数据目录失败: {e}"))?;
    let updates_dir = data_dir.join("runtime-updates");
    let staging = updates_dir.join(format!("staging-{target_version}"));
    if !staging.join("node_modules").join("@deepseek-ai").join("dsh").join("package.json").is_file() {
        return Err("目标运行时尚未下载，请先点击“分析升级”。".to_string());
    }

    if let Some(mut child) = app.state::<crate::HarnessState>().child.lock().unwrap().take() {
        crate::harness::kill_process_tree(&mut child);
    }

    let backup_root = data_dir.join("runtime-backups");
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "unknown".to_string());
    let backup_dir = backup_root.join(&stamp);
    copy_dir_recursive(&harness_dir, &backup_dir)?;

    let new_dir = updates_dir.join(format!("runtime-{target_version}-overwrite-new"));
    if new_dir.exists() {
        fs::remove_dir_all(&new_dir).map_err(|e| format!("清理新运行时目录失败: {e}"))?;
    }
    copy_dir_recursive(&staging, &new_dir)?;

    // Read current local overlays and preserve those the user did not select.
    let manifest_path = harness_dir.join(".dsh-runtime-manifest.json");
    let manifest_value: Value = serde_json::from_str(&fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let overlays = manifest_value.get("packages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let selected_set: std::collections::HashSet<String> = selected_packages.into_iter().collect();
    let mut preserved = Vec::new();
    for item in &overlays {
        if item.get("source").and_then(Value::as_str) != Some("local-overlay") { continue; }
        let Some(name) = item.get("name").and_then(Value::as_str) else { continue };
        if selected_set.contains(name) { continue; }
        let rel = name.replace('/', std::path::MAIN_SEPARATOR_STR);
        let src_pkg = harness_dir.join("node_modules").join(&rel);
        let dst_pkg = new_dir.join("node_modules").join(&rel);
        if src_pkg.is_dir() {
            if dst_pkg.exists() {
                fs::remove_dir_all(&dst_pkg).map_err(|e| format!("清理目标覆盖包失败: {e}"))?;
            }
            copy_dir_recursive(&src_pkg, &dst_pkg)?;
        }
        preserved.push(item.clone());
    }

    let new_manifest = serde_json::json!({
        "schemaVersion": 1,
        "desktopVersion": env!("CARGO_PKG_VERSION"),
        "dshVersion": target_version,
        "buildId": stamp,
        "createdAt": chrono_now_iso(),
        "runtimeSource": if preserved.is_empty() { "published" } else { "mixed" },
        "packages": preserved,
    });
    fs::write(new_dir.join(".dsh-runtime-manifest.json"), serde_json::to_string_pretty(&new_manifest).map_err(|e| e.to_string())?)
        .map_err(|e| format!("写入新 manifest 失败: {e}"))?;

    let parent = harness_dir.parent().ok_or_else(|| "无法定位运行时父目录".to_string())?;
    let old_dir = parent.join(format!(".dsh-runtime-old-{stamp}"));
    fs::rename(&harness_dir, &old_dir).map_err(|e| format!("移动旧运行时失败: {e}"))?;
    fs::rename(&new_dir, &harness_dir).map_err(|e| format!("移动新运行时失败: {e}"))?;

    // Verify the new runtime boots; roll back on failure.
    if let Err(error) = restart_harness_sync(&app) {
        let _ = fs::remove_dir_all(&harness_dir);
        fs::rename(&old_dir, &harness_dir).map_err(|re| format!("覆盖升级失败且回滚失败: {error}; {re}"))?;
        let _ = restart_harness_sync(&app);
        return Err(format!("覆盖升级失败，已自动回滚: {error}"));
    }
    let _ = fs::remove_dir_all(&old_dir);

    Ok(format!("覆盖升级完成，已备份至 {}", backup_dir.to_string_lossy()))
}

fn chrono_now_iso() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("{secs}")
}

#[derive(serde::Serialize)]
pub struct WorkspaceEntry { name: String, path: String, kind: String, children: Vec<WorkspaceEntry> }

fn build_workspace_tree(dir: &Path, depth: usize) -> WorkspaceEntry {
    let mut children = Vec::new();
    if depth > 0 { if let Ok(entries) = fs::read_dir(dir) {
        let mut entries: Vec<_> = entries.flatten().collect(); entries.sort_by_key(|entry| entry.file_name());
        for entry in entries { let path = entry.path(); let name = entry.file_name().to_string_lossy().to_string();
            if [".git", "node_modules", "target", "dist"].contains(&name.as_str()) { continue; }
            if path.is_dir() { children.push(build_workspace_tree(&path, depth - 1)); }
            else if path.is_file() { children.push(WorkspaceEntry { name, path: path.to_string_lossy().to_string(), kind: "file".into(), children: Vec::new() }); }
        }
    }}
    WorkspaceEntry { name: dir.file_name().and_then(|v| v.to_str()).unwrap_or("workspace").into(), path: dir.to_string_lossy().to_string(), kind: "directory".into(), children }
}

#[tauri::command(rename = "read-workspace-tree")]
pub fn read_workspace_tree(root: Option<String>) -> Result<WorkspaceEntry, String> {
    let dir = root.map(PathBuf::from).unwrap_or(std::env::current_dir().map_err(|e| e.to_string())?);
    if !dir.is_dir() { return Err(format!("工作区目录不存在: {}", dir.display())); }
    Ok(build_workspace_tree(&dir, 4))
}

#[tauri::command(rename = "read-git-status")]
pub fn read_git_status(root: String) -> Result<String, String> {
    let output = std::process::Command::new("git").args(["status", "--short", "--branch"]).current_dir(&root).output().map_err(|e| format!("启动 git 失败: {e}"))?;
    if !output.status.success() { return Err(String::from_utf8_lossy(&output.stderr).trim().to_string()); }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

#[tauri::command(rename = "pick-workspace-folder")]
pub async fn pick_workspace_folder(app: AppHandle) -> Result<String, String> {
    let folder = app.dialog().file().blocking_pick_folder().ok_or("未选择文件夹")?;
    Ok(folder.into_path().map_err(|e| e.to_string())?.to_string_lossy().to_string())
}

#[tauri::command(rename = "open-ide-window")]
pub async fn open_ide_window(app: AppHandle, workspace_root: Option<String>) -> Result<(), String> {
    let encoded_root = workspace_root.as_deref().map(urlencoding::encode).map(|v| v.into_owned()).unwrap_or_default();
    if let Some(existing) = app.get_webview_window("ide") { let _ = existing.set_focus(); return Ok(()); }
    tauri::WebviewWindowBuilder::new(&app, "ide", tauri::WebviewUrl::App(format!("ide.html?root={encoded_root}").into()))
        .title("IDE").inner_size(1200.0, 800.0).center().build()
        .map_err(|e| format!("创建 IDE 窗口失败: {e}"))?;
    Ok(())
}

/// Synchronously restart Harness and wait for the port, so upgrade commands can
/// verify the new runtime boots and roll back on failure.
fn restart_harness_sync(app: &tauri::AppHandle) -> Result<(), String> {
    use std::sync::atomic::Ordering;

    let harness_dir = crate::resolve_harness_dir(app);
    let port = *app.state::<crate::HarnessState>().port.lock().unwrap();
    let port = port.unwrap_or(crate::DEFAULT_HARNESS_PORT);
    let harness_addr = format!("127.0.0.1:{port}");
    let log_dir = app.path().app_log_dir().map_err(|e| format!("获取日志目录失败: {e}"))?;
    fs::create_dir_all(&log_dir).map_err(|e| format!("创建日志目录失败: {e}"))?;
    let log_path = log_dir.join("harness.log");
    let log = crate::harness::open_log_file(&log_path).map_err(|e| format!("打开日志失败: {e}"))?;
    let child = crate::harness::spawn_harness(&harness_dir, port, log).map_err(|e| format!("启动 Harness 失败: {e}"))?;
    *app.state::<crate::HarnessState>().child.lock().unwrap() = Some(child);

    if crate::harness::wait_for_port(&harness_addr, crate::STARTUP_TIMEOUT, crate::POLL_INTERVAL) {
        app.state::<crate::HarnessState>().status.store(crate::harness::HarnessStatus::Ready as u8, Ordering::SeqCst);
        Ok(())
    } else {
        if let Some(mut child) = app.state::<crate::HarnessState>().child.lock().unwrap().take() {
            crate::harness::kill_process_tree(&mut child);
        }
        app.state::<crate::HarnessState>().status.store(crate::harness::HarnessStatus::Failed as u8, Ordering::SeqCst);
        Err("Harness 启动超时".to_string())
    }
}

/// A small self-test used by `cargo test`.
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guess_mime_recognises_common_images() {
        assert_eq!(guess_mime(Path::new("a.PNG")), "image/png");
        assert_eq!(guess_mime(Path::new("a.webp")), "image/webp");
        assert_eq!(guess_mime(Path::new("a.txt")), "application/octet-stream");
    }

    #[test]
    fn css_rewrite_turns_relative_urls_into_data_urls() {
        let dir = std::env::temp_dir().join("dsh-css-rewrite-test");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("a.css"),
            "body { background: url(img/whale.webp); }\n.x { background: url(\"img/whale.webp\"); }\n",
        )
        .unwrap();
        fs::create_dir_all(dir.join("img")).unwrap();
        fs::write(dir.join("img").join("whale.webp"), b"fake-webp").unwrap();

        let css_path = dir.join("a.css");
        let css = fs::read_to_string(&css_path).unwrap();
        let out = rewrite_css_urls(&dir, &css_path, &css);
        assert!(out.starts_with("body { background: url(\"data:image/webp;base64,"));
        // The quoted form must not gain a duplicated closing parenthesis.
        assert!(!out.contains("))\n"));
        assert!(out.contains("url(\"data:image/webp;base64,"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scan_theme_dir_detects_skin_manifest_and_css() {
        let dir = std::env::temp_dir().join("dsh-scan-test");
        fs::create_dir_all(dir.join("assets")).unwrap();
        fs::write(
            dir.join("skin.json"),
            r##"{"name":"测试主题","accent":"#123456","vars":{"--x":"1"}}"##,
        )
        .unwrap();
        fs::write(dir.join("theme.css"), "body { color: red; }").unwrap();
        fs::write(dir.join("assets").join("bg.webp"), b"webp").unwrap();

        let value = scan_theme_dir(&dir).unwrap();
        assert_eq!(value["name"], "测试主题");
        assert_eq!(value["accent"], "#123456");
        assert!(value["customCss"].as_str().unwrap().contains("red"));
        assert!(value["background"]
            .as_str()
            .unwrap()
            .starts_with("data:image/webp"));

        let _ = fs::remove_dir_all(&dir);
    }
}
