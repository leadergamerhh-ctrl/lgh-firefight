//! The commands the interface calls. Plain-English errors come back as strings.
use crate::ffmpeg::Tools;
use crate::media::jobs::{Job, Kind, Queue};
use crate::media::{cache, pipeline, server::Server};
use crate::{export, paths, project};
use parking_lot::Mutex;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::State;

pub struct AppState {
    pub tools: Arc<Tools>,
    pub queue: Arc<Queue>,
    pub server: Server,
    pub open_keys: Arc<Mutex<Vec<String>>>,
    pub crashed: Mutex<Option<project::Session>>,
}

pub const DEFAULT_CACHE_CAP_GB: f64 = 50.0;
pub const LOW_DISK_BYTES: u64 = 5 * 1024 * 1024 * 1024;

pub fn cache_cap_bytes() -> u64 {
    let gb = project::read_settings().get("cacheCapGb").and_then(|v| v.as_f64()).unwrap_or(DEFAULT_CACHE_CAP_GB).clamp(1.0, 2000.0);
    (gb * 1024.0 * 1024.0 * 1024.0) as u64
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    ffmpeg: String,
    ffmpeg_ok: bool,
    has_amf: bool,
    media_base: String,
    cache_dir: PathBuf,
    backups_dir: PathBuf,
    crashed: Option<project::Session>,
    recovery: bool,
    platform: String,
    /// GUI smoke tests only (scripts/gui_smoke.py): the native file pickers can't be driven by WebDriver, so these
    /// env vars stand in for them. Unset in normal use.
    test_pick: Option<Vec<PathBuf>>,
    test_save_dir: Option<PathBuf>,
    test_folder: Option<PathBuf>,
    /// Callout: whether the bundled speech engine and the two models are present.
    speech: SpeechInfo,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechInfo {
    engine_ok: bool,
    accurate_ok: bool,
    fast_ok: bool,
}

fn speech_info() -> SpeechInfo {
    use crate::transcribe::whisper::{engine, model_path, Device, Model};
    SpeechInfo { engine_ok: engine(Device::Cpu).exists(), accurate_ok: model_path(Model::Accurate).is_ok(), fast_ok: model_path(Model::Fast).is_ok() }
}

#[tauri::command]
pub fn app_info(app: tauri::AppHandle, st: State<'_, AppState>) -> AppInfo {
    AppInfo {
        // The build's version (CI stamps 1.1.<build number> into tauri.conf.json), which the updater compares.
        version: crate::update::current_version(&app),
        ffmpeg: st.tools.version.clone(),
        ffmpeg_ok: !st.tools.version.contains("not found"),
        has_amf: st.tools.has_amf,
        media_base: st.server.base(),
        cache_dir: paths::cache_dir(),
        backups_dir: paths::backups_dir(),
        crashed: st.crashed.lock().take(),
        recovery: project::recovery_file().exists(),
        platform: std::env::consts::OS.into(),
        test_pick: std::env::var_os("FIREFIGHT_TEST_PICK").map(|v| std::env::split_paths(&v).collect()),
        test_save_dir: std::env::var_os("FIREFIGHT_TEST_SAVE_DIR").map(PathBuf::from),
        test_folder: std::env::var_os("FIREFIGHT_TEST_FOLDER").map(PathBuf::from),
        speech: speech_info(),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFail {
    path: PathBuf,
    message: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    media: Vec<pipeline::MediaView>,
    failed: Vec<ImportFail>,
    skipped: Vec<PathBuf>,
}

fn expand(paths: Vec<String>) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let mut out = Vec::new();
    let mut skipped = Vec::new();
    for p in paths.into_iter().map(PathBuf::from) {
        if p.is_dir() {
            if let Ok(rd) = std::fs::read_dir(&p) {
                let mut v: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|f| f.is_file() && pipeline::is_media(f)).collect();
                v.sort();
                out.extend(v);
            }
        } else if pipeline::is_media(&p) || pipeline::is_audio(&p) {
            // A folder brings its recordings; an audio file is added only when picked or dropped on its own.
            out.push(p);
        } else {
            skipped.push(p);
        }
    }
    (out, skipped)
}

#[tauri::command]
pub async fn import_media(st: State<'_, AppState>, paths: Vec<String>, analyse: Option<bool>) -> Result<ImportResult, String> {
    let analyse = analyse.unwrap_or(true);
    let tools = st.tools.clone();
    let queue = st.queue.clone();
    blocking(move || {
        let (files, skipped) = expand(paths);
        let mut media = Vec::new();
        let mut failed = Vec::new();
        for f in files {
            match pipeline::import(&tools, &f) {
                Ok(e) => {
                    pipeline::enqueue_with(&queue, &e, analyse);
                    media.push(pipeline::view(&e));
                }
                Err(m) => failed.push(ImportFail { path: f, message: m }),
            }
        }
        Ok(ImportResult { media, failed, skipped })
    })
    .await
}

/// The current state of recordings by cache key (None = not in the cache any more).
#[tauri::command]
pub async fn media_views(keys: Vec<String>) -> Result<Vec<Option<pipeline::MediaView>>, String> {
    blocking(move || Ok(keys.iter().map(|k| cache::load(k).map(|e| pipeline::view(&e))).collect())).await
}

/// Re-imports a project's recording by path (opening a project): same key if unchanged, queues what's missing.
#[tauri::command]
pub async fn ensure_media(st: State<'_, AppState>, key: String, path: String, analyse: Option<bool>) -> Result<Option<pipeline::MediaView>, String> {
    let analyse = analyse.unwrap_or(true);
    let tools = st.tools.clone();
    let queue = st.queue.clone();
    blocking(move || {
        let p = PathBuf::from(&path);
        if let Some(mut e) = cache::load(&key) {
            if !p.exists() && !e.path.exists() {
                return Ok(Some(pipeline::view(&e)));
            }
            if p.exists() && e.path != p {
                e = cache::update(&key, |e| e.path = p.clone()).unwrap_or(e);
            }
            pipeline::enqueue_with(&queue, &e, analyse);
            return Ok(Some(pipeline::view(&e)));
        }
        if !p.exists() {
            return Ok(None);
        }
        let e = pipeline::import(&tools, &p)?;
        pipeline::enqueue_with(&queue, &e, analyse);
        Ok(Some(pipeline::view(&e)))
    })
    .await
}

/// "Analyse" (auto-analyse off): queues everything still missing for these recordings. Unknown keys are skipped.
#[tauri::command]
pub async fn analyse_media(st: State<'_, AppState>, keys: Vec<String>) -> Result<usize, String> {
    let queue = st.queue.clone();
    blocking(move || {
        let mut n = 0;
        for k in keys {
            if let Some(e) = cache::load(&k) {
                if e.path.exists() {
                    pipeline::enqueue(&queue, &e);
                    n += 1;
                }
            }
        }
        Ok(n)
    })
    .await
}

#[tauri::command]
pub fn jobs(st: State<'_, AppState>) -> Vec<Job> {
    st.queue.snapshot()
}

#[tauri::command]
pub fn job_action(st: State<'_, AppState>, id: String, action: String) -> Result<(), String> {
    match action.as_str() {
        "pause" => st.queue.pause(&id),
        "resume" => st.queue.resume(&id),
        "cancel" => st.queue.cancel(&id),
        "retry" => st.queue.retry(&id),
        _ => return Err(format!("unknown action {action}")),
    }
    Ok(())
}

#[tauri::command]
pub fn set_playing(st: State<'_, AppState>, playing: bool) {
    st.queue.playing.store(playing, Ordering::Relaxed);
    st.queue.poke();
}

#[tauri::command]
pub fn set_open_keys(st: State<'_, AppState>, keys: Vec<String>) {
    *st.open_keys.lock() = keys;
}

#[tauri::command]
pub async fn cache_stats() -> Result<serde_json::Value, String> {
    blocking(|| {
        let s = cache::stats();
        let next = paths::cache_dir_next();
        let next = (next != paths::cache_dir() && paths::cache_dir_missing().as_ref() != Some(&next)).then_some(next);
        Ok(serde_json::json!({ "bytes": s.bytes, "entries": s.recordings, "free": s.free_bytes, "capBytes": cache_cap_bytes(), "dir": paths::cache_dir(), "next": next, "missing": paths::cache_dir_missing() }))
    })
    .await
}

/// Settings → Storage, "Change…": can this folder hold the cache? Makes `Eclipse Slash cache` inside it (which
/// proves Eclipse Slash can write there). Nothing else in the folder is touched.
#[tauri::command]
pub async fn check_cache_folder(path: String) -> Result<serde_json::Value, String> {
    blocking(move || {
        let p = PathBuf::from(path.trim());
        if !p.is_absolute() || !p.is_dir() {
            return Err("That folder isn't there.".into());
        }
        let dir = p.join(paths::CACHE_SUBDIR);
        std::fs::create_dir_all(&dir).map_err(|e| format!("Eclipse Slash can't make a folder there ({e})."))?;
        if std::fs::metadata(&dir).map(|m| m.permissions().readonly()).unwrap_or(true) {
            return Err("That folder is read-only.".into());
        }
        Ok(serde_json::json!({ "dir": dir, "free": cache::free_space(&dir) }))
    })
    .await
}

/// "Restart now" after a change that needs a fresh start (the cache folder).
#[tauri::command]
pub fn restart_app(app: tauri::AppHandle) {
    app.restart();
}

/// "Clear cache": deletes Firefight's cache folders except the open project's. Never touches recordings.
#[tauri::command]
pub async fn cache_clear(st: State<'_, AppState>) -> Result<u64, String> {
    let keep = st.open_keys.lock().clone();
    let q = st.queue.clone();
    blocking(move || {
        // Stop work for anything being removed first.
        if let Ok(rd) = std::fs::read_dir(paths::cache_dir()) {
            for d in rd.flatten() {
                let k = d.file_name().to_string_lossy().to_string();
                if !keep.contains(&k) {
                    q.cancel_key(&k);
                }
            }
        }
        Ok(cache::clear(&keep))
    })
    .await
}

#[tauri::command]
pub async fn relink(st: State<'_, AppState>, key: String, path: String) -> Result<pipeline::MediaView, String> {
    let q = st.queue.clone();
    blocking(move || {
        let old = cache::load(&key).ok_or("That recording isn't in the cache.")?;
        let (fp, _same) = cache::relink(&old.fp, Path::new(&path)).map_err(|e| e.to_string())?;
        let e = cache::load(&fp.key).ok_or("Relink failed.")?;
        pipeline::enqueue(&q, &e);
        Ok(pipeline::view(&e))
    })
    .await
}

/// Looks through a folder (and its subfolders, 3 deep) for a file with the same content as an offline recording.
#[tauri::command]
pub async fn find_relink(key: String, folder: String) -> Result<Option<String>, String> {
    blocking(move || {
        let e = cache::load(&key).ok_or("That recording isn't in the cache.")?;
        fn walk(d: &Path, depth: u32, size: u64, cid: &str) -> Option<PathBuf> {
            let rd = std::fs::read_dir(d).ok()?;
            let mut dirs = Vec::new();
            for f in rd.flatten() {
                let p = f.path();
                if p.is_dir() {
                    dirs.push(p);
                } else if f.metadata().map(|m| m.len() == size).unwrap_or(false) && cache::fingerprint(&p).map(|fp| fp.content_id == cid).unwrap_or(false) {
                    return Some(p);
                }
            }
            if depth == 0 {
                return None;
            }
            dirs.into_iter().find_map(|d| walk(&d, depth - 1, size, cid))
        }
        Ok(walk(Path::new(&folder), 3, e.fp.size, &e.fp.content_id).map(|p| p.display().to_string()))
    })
    .await
}

#[tauri::command]
pub fn paths_exist(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|p| Path::new(p).exists()).collect()
}

#[tauri::command]
pub async fn project_save(path: String, json: String) -> Result<(), String> {
    blocking(move || {
        project::save(Path::new(&path), &json)?;
        project::note_session_project(Some(Path::new(&path)));
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn project_open(path: String) -> Result<String, String> {
    blocking(move || {
        let s = project::open(Path::new(&path))?;
        project::note_session_project(Some(Path::new(&path)));
        Ok(s)
    })
    .await
}

#[tauri::command]
pub async fn recovery_save(json: String) -> Result<(), String> {
    blocking(move || project::save_recovery(&json)).await
}

#[tauri::command]
pub async fn recovery_read() -> Result<Option<String>, String> {
    blocking(|| Ok(std::fs::read_to_string(project::recovery_file()).ok())).await
}

#[tauri::command]
pub async fn recovery_clear() -> Result<(), String> {
    blocking(|| paths::remove_own_file(&project::recovery_file()).map_err(|e| e.to_string())).await
}

#[tauri::command]
pub async fn backups_list(project_path: Option<String>) -> Result<Vec<project::Backup>, String> {
    blocking(move || {
        let id = project_path.as_deref().map(|p| project::project_id(Some(Path::new(p))));
        Ok(project::list_backups(id.as_deref()))
    })
    .await
}

/// Settings → Defaults: how many backups to keep per project (3–100).
#[tauri::command]
pub fn backups_keep(n: usize) {
    project::set_keep_backups(n);
}

#[tauri::command]
pub async fn backup_read(path: String) -> Result<String, String> {
    blocking(move || {
        let p = PathBuf::from(&path);
        if !paths::is_own(&p) {
            return Err("That isn't one of Firefight's backups.".into());
        }
        project::open(&p)
    })
    .await
}

#[tauri::command]
pub fn settings_get() -> serde_json::Value {
    project::read_settings()
}

#[tauri::command]
pub fn settings_set(value: serde_json::Value) -> Result<(), String> {
    project::write_settings(&value)
}

#[tauri::command]
pub async fn export_write(path: String, text: String) -> Result<(), String> {
    blocking(move || export::write_text(Path::new(&path), &text)).await
}

#[tauri::command]
pub async fn export_write_bytes(path: String, data: Vec<u8>) -> Result<(), String> {
    blocking(move || export::write_generated(Path::new(&path), &data)).await
}

#[tauri::command]
pub fn export_remux(st: State<'_, AppState>, key: String) -> Result<String, String> {
    let e = cache::load(&key).ok_or("That recording isn't in the cache.")?;
    let name = e.path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    Ok(st.queue.push(Kind::Remux, &key, &format!("MP4 copy of {name}"), e.probe.duration_ms, serde_json::Value::Null))
}

#[tauri::command]
pub fn export_render(st: State<'_, AppState>, params: serde_json::Value) -> Result<String, String> {
    let p: export::RenderParams = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
    export::guard_output(&p.out)?;
    let ms: f64 = p.segments.iter().map(|s| (s.out_ms - s.in_ms) / if s.speed > 0.0 { s.speed } else { 1.0 }).sum();
    let name = p.out.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    Ok(st.queue.push(Kind::Render, &format!("render-{}", uuid::Uuid::new_v4()), &name, ms, params))
}

/// Separate tracks: queue one WAV per audio stream into `outDir` (the job's result is the report, as JSON).
#[tauri::command]
pub fn export_wavs(st: State<'_, AppState>, params: serde_json::Value) -> Result<String, String> {
    let p: crate::septracks::WavParams = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
    if let Some(bad) = p.items.iter().find(|i| !crate::septracks::valid_name(&i.file_name)) {
        return Err(format!("\"{}\" isn't a WAV name Eclipse Slash can use.", bad.file_name));
    }
    let ms: f64 = p.items.iter().filter_map(|i| cache::load(&i.key)).map(|e| e.probe.duration_ms).sum();
    let label = format!("Separate tracks: {} WAV{}", p.items.len(), if p.items.len() == 1 { "" } else { "s" });
    Ok(st.queue.push(Kind::Wav, &format!("wav-{}", uuid::Uuid::new_v4()), &label, ms, params))
}

/// Separate tracks: bytes the WAVs still to write need (reused ones count nothing) and the free space there.
#[tauri::command]
pub async fn export_wav_space(st: State<'_, AppState>, params: serde_json::Value) -> Result<serde_json::Value, String> {
    let tools = st.tools.clone();
    blocking(move || {
        let p: crate::septracks::WavParams = serde_json::from_value(params).map_err(|e| e.to_string())?;
        let (need, free) = crate::septracks::space_needed(&tools, &p.out_dir, &crate::septracks::resolve(&p.items));
        Ok(serde_json::json!({ "needBytes": need, "freeBytes": free, "spareBytes": crate::septracks::SPARE_BYTES }))
    })
    .await
}

/// Callout: queue speech-to-text for a recording's voice tracks (after its analysis; resumes if already started).
#[tauri::command]
pub fn transcribe_start(st: State<'_, AppState>, key: String, params: serde_json::Value, pause_while_playing: bool) -> Result<String, String> {
    let p: crate::transcribe::Params = serde_json::from_value(params.clone()).map_err(|e| e.to_string())?;
    if p.tracks.is_empty() {
        return Err("No voice tracks to transcribe.".into());
    }
    crate::transcribe::whisper::model_path(p.model)?;
    let e = cache::load(&key).ok_or("That recording isn't in the cache.")?;
    let name = e.path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    st.queue.speech_waits_for_playback.store(pause_while_playing, Ordering::Relaxed);
    st.queue.poke();
    Ok(st.queue.push(Kind::Transcribe, &key, &format!("Words: {name}"), e.probe.duration_ms, params))
}

/// Callout: the finished transcript of a recording (null when there is none yet).
#[tauri::command]
pub async fn transcript_get(key: String) -> Result<Option<crate::transcribe::Transcript>, String> {
    blocking(move || Ok(crate::transcribe::load(&key))).await
}

#[tauri::command]
pub fn callout_prefs(st: State<'_, AppState>, pause_while_playing: bool) {
    st.queue.speech_waits_for_playback.store(pause_while_playing, Ordering::Relaxed);
    st.queue.poke();
}

#[tauri::command]
pub fn end_session() {
    project::end_session();
}

/// Background monitor: processor load (proxy waits while Hayden plays on a busy CPU), free disk (proxy pauses under
/// 5 GB), and the cache size cap (least recently used recordings are evicted, never the open project's).
pub fn start_monitor(queue: Arc<Queue>, open_keys: Arc<Mutex<Vec<String>>>) {
    std::thread::Builder::new()
        .name("monitor".into())
        .spawn(move || {
            let mut sys = sysinfo::System::new();
            let mut tick: u64 = 0;
            loop {
                sys.refresh_cpu_usage();
                queue.cpu_pct.store(sys.global_cpu_usage().round() as u32, Ordering::Relaxed);
                if tick % 5 == 0 {
                    let low = cache::free_space(&paths::cache_dir()) < LOW_DISK_BYTES;
                    queue.low_disk.store(low, Ordering::Relaxed);
                    queue.poke();
                }
                if tick % 150 == 0 {
                    let keep = open_keys.lock().clone();
                    let _ = cache::evict(cache_cap_bytes(), &keep);
                }
                tick += 1;
                std::thread::sleep(std::time::Duration::from_secs(2));
            }
        })
        .ok();
}
