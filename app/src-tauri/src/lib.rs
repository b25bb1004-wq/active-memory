use amem_core::{
    Cue, Edge, Hit, ImportReport, Memory, MemorySummary, Stats, Store, Suggestion, default_db_path,
    now_ms,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use tauri::{Manager, State};

struct AppState {
    store: Mutex<Store>,
    session: String,
    db_path: PathBuf,
    settings_path: PathBuf,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Settings {
    last_import_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct McpConfig {
    pub exe: Option<String>,
    pub db: String,
    pub claude_desktop: String,
    pub claude_code: String,
    pub cursor: String,
}

fn err_str(err: impl std::fmt::Display) -> String {
    err.to_string()
}

fn lock_store(state: &AppState) -> Result<MutexGuard<'_, Store>, String> {
    state
        .store
        .lock()
        .map_err(|_| "memory store lock poisoned".to_string())
}

fn read_settings(path: &Path) -> Settings {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return Settings::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn write_settings(path: &Path, settings: &Settings) -> Result<(), String> {
    let json = serde_json::to_string_pretty(settings).map_err(err_str)?;
    std::fs::write(path, json).map_err(err_str)
}

fn display_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string()
}

fn find_mcp_exe() -> Option<PathBuf> {
    let current = std::env::current_exe().ok()?;
    let dir = current.parent()?;
    let name = if cfg!(windows) {
        "amem-mcp.exe"
    } else {
        "amem-mcp"
    };
    let candidate = dir.join(name);
    candidate.is_file().then_some(candidate)
}

fn build_mcp_config(exe: Option<PathBuf>, db: &Path) -> Result<McpConfig, String> {
    let db_str = display_path(db);
    let exe_str = exe.map(|p| display_path(&p));
    let cmd = exe_str.as_deref().unwrap_or("amem-mcp");
    let json_obj = serde_json::json!({
        "mcpServers": {
            "active-memory": {
                "command": cmd,
                "args": ["--db", &db_str],
            }
        }
    });
    let json_pretty = serde_json::to_string_pretty(&json_obj).map_err(err_str)?;
    let claude_code = format!(r#"claude mcp add active-memory -- "{cmd}" --db "{db_str}""#);
    Ok(McpConfig {
        exe: exe_str,
        db: db_str,
        claude_desktop: json_pretty.clone(),
        claude_code,
        cursor: json_pretty,
    })
}

#[tauri::command]
fn search(query: String, k: usize, state: State<'_, AppState>) -> Result<Vec<Hit>, String> {
    let store = lock_store(&state)?;
    store.search(&query, k).map_err(err_str)
}

#[tauri::command]
fn list_recent(limit: usize, state: State<'_, AppState>) -> Result<Vec<MemorySummary>, String> {
    let store = lock_store(&state)?;
    store.list_recent(limit).map_err(err_str)
}

#[tauri::command]
fn get_memory(id: i64, state: State<'_, AppState>) -> Result<Option<Memory>, String> {
    let store = lock_store(&state)?;
    store.get(id).map_err(err_str)
}

#[tauri::command]
fn mark_used(id: i64, state: State<'_, AppState>) -> Result<(), String> {
    let store = lock_store(&state)?;
    store.touch(id, &state.session).map_err(err_str)
}

#[tauri::command]
fn recall(cue: Cue, k: usize, state: State<'_, AppState>) -> Result<Vec<Suggestion>, String> {
    let store = lock_store(&state)?;
    store.recall(&cue, k).map_err(err_str)
}

#[tauri::command]
fn add_memory(title: String, body: String, state: State<'_, AppState>) -> Result<i64, String> {
    let store = lock_store(&state)?;
    store.add(&title, &body, None).map_err(err_str)
}

#[tauri::command]
fn update_memory(
    id: i64,
    title: String,
    body: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let store = lock_store(&state)?;
    store.update(id, &title, &body).map_err(err_str)
}

#[tauri::command]
fn delete_memory(id: i64, state: State<'_, AppState>) -> Result<(), String> {
    let store = lock_store(&state)?;
    store.delete(id).map_err(err_str)
}

#[tauri::command]
fn link(a: i64, b: i64, state: State<'_, AppState>) -> Result<(), String> {
    let store = lock_store(&state)?;
    store.link(a, b).map_err(err_str)
}

#[tauri::command]
fn unlink(a: i64, b: i64, state: State<'_, AppState>) -> Result<(), String> {
    let store = lock_store(&state)?;
    store.unlink(a, b).map_err(err_str)
}

#[tauri::command]
fn neighbors(id: i64, state: State<'_, AppState>) -> Result<Vec<Edge>, String> {
    let store = lock_store(&state)?;
    store.neighbors(id, now_ms()).map_err(err_str)
}

#[tauri::command]
fn import_dir(path: String, state: State<'_, AppState>) -> Result<ImportReport, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("folder path is empty".to_string());
    }
    let store = lock_store(&state)?;
    let report = store
        .import_markdown_dir(Path::new(trimmed))
        .map_err(err_str)?;
    let settings = Settings {
        last_import_dir: Some(trimmed.to_string()),
    };
    write_settings(&state.settings_path, &settings)?;
    Ok(report)
}

#[tauri::command]
fn resync(state: State<'_, AppState>) -> Result<ImportReport, String> {
    let store = lock_store(&state)?;
    let dir = read_settings(&state.settings_path)
        .last_import_dir
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "no folder has been imported yet".to_string())?;
    store.import_markdown_dir(Path::new(&dir)).map_err(err_str)
}

#[tauri::command]
fn last_import_dir(state: State<'_, AppState>) -> Result<Option<String>, String> {
    let _guard = lock_store(&state)?;
    Ok(read_settings(&state.settings_path)
        .last_import_dir
        .filter(|s| !s.trim().is_empty()))
}

#[tauri::command]
fn stats(state: State<'_, AppState>) -> Result<Stats, String> {
    let store = lock_store(&state)?;
    store.stats().map_err(err_str)
}

#[tauri::command]
fn data_version(state: State<'_, AppState>) -> Result<i64, String> {
    let store = lock_store(&state)?;
    store.data_version().map_err(err_str)
}

#[tauri::command]
fn mcp_config(state: State<'_, AppState>) -> Result<McpConfig, String> {
    build_mcp_config(find_mcp_exe(), &state.db_path)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let db_path = default_db_path()?;
            let settings_path = db_path.with_file_name("settings.json");
            let store = Store::open(&db_path)?;
            let session = format!("app-{}-{}", std::process::id(), now_ms());
            app.manage(AppState {
                store: Mutex::new(store),
                session,
                db_path,
                settings_path,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            search,
            list_recent,
            get_memory,
            mark_used,
            recall,
            add_memory,
            update_memory,
            delete_memory,
            link,
            unlink,
            neighbors,
            import_dir,
            resync,
            last_import_dir,
            stats,
            data_version,
            mcp_config,
        ])
        .run(tauri::generate_context!());

    if let Err(err) = result {
        eprintln!("active-memory failed to start: {err}");
        std::process::exit(1);
    }
}
