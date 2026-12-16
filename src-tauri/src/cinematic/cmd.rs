//! Cinematic Open's Tauri commands. Music files and Hayden's music folder are only ever read.
use super::music::{self, FolderSong, MusicAnalysis};
use crate::commands::AppState;
use crate::ffmpeg::Tools;
use crate::media::pipeline;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::State;

pub const CANT_READ: &str = "Can't read this file. Use a WAV/MP3/FLAC/M4A you own.";

/// A chosen song: its cache key (the page plays the original, read-only, from the media server's /s/ route) and
/// its analysis.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicFile {
    pub key: String,
    pub path: PathBuf,
    pub name: String,
    pub duration_ms: f64,
    pub analysis: MusicAnalysis,
}

pub fn music_file(tools: &Tools, path: &Path) -> Result<MusicFile, String> {
    if !pipeline::is_audio(path) {
        return Err(CANT_READ.into());
    }
    if !path.exists() {
        return Err(format!("The music file is offline: {}", path.display()));
    }
    let e = pipeline::import(tools, path).map_err(|_| CANT_READ.to_string())?;
    if e.probe.audio.is_empty() {
        return Err(CANT_READ.into());
    }
    let analysis = music::for_key(tools, &e.fp.key)?;
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    Ok(MusicFile { key: e.fp.key, path: path.to_path_buf(), name, duration_ms: e.probe.duration_ms, analysis })
}

#[tauri::command]
pub async fn cine_music(st: State<'_, AppState>, path: String) -> Result<MusicFile, String> {
    let tools = st.tools.clone();
    tauri::async_runtime::spawn_blocking(move || music_file(&tools, Path::new(&path))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn cine_music_folder(path: String) -> Result<Vec<FolderSong>, String> {
    tauri::async_runtime::spawn_blocking(move || music::list_folder(Path::new(&path))).await.map_err(|e| e.to_string())?
}
