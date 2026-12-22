//! Music Board's Tauri commands. Thin: the library is in `musicboard`, the matching and syncing in the page.
use super::View;
use crate::cinematic::music::{self, MusicAnalysis};
use crate::commands::AppState;
use crate::paths;
use std::collections::HashMap;
use tauri::State;

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn music_library() -> View {
    super::view()
}

#[tauri::command]
pub async fn music_add_folder(path: String, recursive: bool, licence: String) -> Result<View, String> {
    blocking(move || super::add_folder(path, recursive, licence)).await
}

#[tauri::command]
pub fn music_update_folder(id: String, recursive: Option<bool>, licence: Option<String>) -> View {
    super::update_folder(&id, recursive, licence)
}

/// Takes the folder off the list. The folder and its files are not touched.
#[tauri::command]
pub fn music_remove_folder(id: String) -> View {
    super::remove_folder(&id)
}

#[tauri::command]
pub fn music_rescan(id: Option<String>) {
    super::rescan(id)
}

#[tauri::command]
pub fn music_cancel_scan() {
    super::cancel()
}

#[tauri::command]
pub fn music_edit(hashes: Vec<String>, patch: serde_json::Map<String, serde_json::Value>) -> View {
    super::edit(&hashes, &patch)
}

/// Beat grids and hits for these songs (no waveform), for matching and syncing.
#[tauri::command]
pub async fn music_grids(hashes: Vec<String>) -> Result<HashMap<String, MusicAnalysis>, String> {
    blocking(move || Ok(super::grids(&hashes))).await
}

/// One song's whole analysis, waveform included (the library's detail row).
#[tauri::command]
pub async fn music_analysis(hash: String) -> Result<MusicAnalysis, String> {
    blocking(move || super::song(&hash).and_then(|s| music::cached(&s.key)).map(|m| m.for_board()).ok_or_else(|| "This song hasn't been measured yet.".to_string())).await
}

/// Part of a song as 48 kHz stereo 16-bit samples, for the preview. By library hash, or by the cache key of a kept
/// song that has left the library.
#[tauri::command]
pub async fn music_section(st: State<'_, AppState>, id: String, from: u64, to: u64) -> Result<tauri::ipc::Response, String> {
    let tools = st.tools.clone();
    blocking(move || {
        let path = super::song(&id).map(|s| s.path.into()).or_else(|| crate::media::cache::load(&id).map(|e| e.path)).ok_or_else(|| "This song isn't in your music library any more.".to_string())?;
        super::section(&tools, &path, from, to).map(tauri::ipc::Response::new)
    })
    .await
}

/// Export: renders the Music track to one WAV in the export folder (a job; its result is the WAV report).
#[tauri::command]
pub fn music_export_wav(st: State<'_, AppState>, params: serde_json::Value) -> Result<String, String> {
    let j: super::render::WavJob = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
    if !crate::septracks::valid_name(&j.file_name) {
        return Err(format!("\"{}\" isn't a WAV name Eclipse Slash can use.", j.file_name));
    }
    Ok(st.queue.push(crate::media::jobs::Kind::Wav, &format!("wav-music-{}", uuid::Uuid::new_v4()), "Music track: 1 WAV", j.music.len_ms, params))
}

fn data_file(name: &str) -> Option<std::path::PathBuf> {
    // Only this one: what Music Board learned from his swipes.
    matches!(name, "music-taste").then(|| paths::root().join(format!("{name}.json")))
}

/// Music Board's own memory (app data only; never in a project, never sent anywhere).
#[tauri::command]
pub fn music_data_get(name: String) -> serde_json::Value {
    data_file(&name).and_then(|f| std::fs::read_to_string(f).ok()).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(serde_json::Value::Null)
}

#[tauri::command]
pub fn music_data_set(name: String, value: serde_json::Value) -> Result<(), String> {
    let f = data_file(&name).ok_or("unknown file")?;
    let b = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
    if b.len() > 4 << 20 {
        return Err("too big".into());
    }
    paths::write_atomic(&f, &b).map_err(|e| e.to_string())
}

// ------------------------------------------------------------------ elims

/// The elim sounds he taught, without their samples.
#[tauri::command]
pub fn elim_sounds() -> super::elims::BookView {
    super::elims::view()
}

#[tauri::command]
pub async fn elim_teach(st: State<'_, AppState>, key: String, track: usize, ms: f64, name: String) -> Result<super::elims::BookView, String> {
    let tools = st.tools.clone();
    blocking(move || super::elims::teach(&tools, &key, track, ms, &name)).await
}

/// Removes a taught sound ("not-elims": forgets the ones he turned down).
#[tauri::command]
pub fn elim_forget(id: String) -> Result<super::elims::BookView, String> {
    super::elims::forget(&id)
}

#[tauri::command]
pub async fn elim_not(st: State<'_, AppState>, key: String, track: usize, ms: f64) -> Result<super::elims::BookView, String> {
    let tools = st.tools.clone();
    blocking(move || super::elims::not_an_elim(&tools, &key, track, ms)).await
}

#[tauri::command]
pub fn elim_wav(id: String) -> Result<tauri::ipc::Response, String> {
    super::elims::wav_of(&id).map(tauri::ipc::Response::new).ok_or_else(|| "That sound isn't there any more.".into())
}

/// What the finder heard in a recording last time (null: not looked yet, or the sounds changed since).
#[tauri::command]
pub fn elim_found(key: String, track: usize) -> Option<super::elims::Found> {
    super::elims::found(&key, track)
}

/// Looks for the taught sounds in a recording's game track (a background job).
#[tauri::command]
pub fn elim_find(st: State<'_, AppState>, key: String, track: usize, label: String) -> String {
    let ms = crate::media::cache::load(&key).map(|e| e.probe.duration_ms).unwrap_or(0.0);
    st.queue.push(crate::media::jobs::Kind::Elims, &key, &label, ms, serde_json::json!({ "track": track }))
}
