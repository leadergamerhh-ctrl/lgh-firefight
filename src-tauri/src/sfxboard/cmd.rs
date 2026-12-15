//! SFX Board's Tauri commands. Thin: everything real is in `sfxboard` (library) and the page (engine).
use super::View;
use crate::paths;

#[tauri::command]
pub fn sfx_library() -> View {
    super::view()
}

#[tauri::command]
pub async fn sfx_add_folder(path: String, recursive: bool, licence: String) -> Result<View, String> {
    tauri::async_runtime::spawn_blocking(move || super::add_folder(path, recursive, licence)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn sfx_update_folder(id: String, recursive: Option<bool>, licence: Option<String>) -> View {
    super::update_folder(&id, recursive, licence)
}

/// Takes the folder off the list. The folder and its files are not touched.
#[tauri::command]
pub fn sfx_remove_folder(id: String) -> View {
    super::remove_folder(&id)
}

#[tauri::command]
pub fn sfx_rescan(id: Option<String>) {
    super::rescan(id)
}

#[tauri::command]
pub fn sfx_cancel_scan() {
    super::cancel()
}

#[tauri::command]
pub fn sfx_edit(hashes: Vec<String>, patch: serde_json::Map<String, serde_json::Value>) -> View {
    super::edit(&hashes, &patch)
}

fn taste_file() -> std::path::PathBuf {
    paths::root().join("sfx-board-taste.json")
}

/// What SFX Board learned from Hayden's picks (app data only; never in a project, never sent anywhere).
#[tauri::command]
pub fn sfx_taste_get() -> serde_json::Value {
    std::fs::read_to_string(taste_file()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(serde_json::Value::Null)
}

#[tauri::command]
pub fn sfx_taste_set(taste: serde_json::Value) -> Result<(), String> {
    let b = serde_json::to_vec(&taste).map_err(|e| e.to_string())?;
    if b.len() > 4 << 20 {
        return Err("too big".into());
    }
    paths::write_atomic(&taste_file(), &b).map_err(|e| e.to_string())
}
