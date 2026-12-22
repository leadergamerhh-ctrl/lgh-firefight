//! Eclipse Slash (formerly Firefight): LGH Studios' rough-cut editor. Local only; never modifies a recording.
pub mod analysis;
pub mod cinematic;
pub mod commands;
pub mod export;
pub mod ffmpeg;
pub mod media;
pub mod migrate;
pub mod musicboard;
pub mod paths;
pub mod project;
pub mod septracks;
pub mod sfxboard;
pub mod transcribe;
pub mod update;

use std::sync::Arc;
use tauri::{Emitter, Manager};

pub fn run() {
    ffmpeg::end_children_with_app();
    let _ = std::fs::create_dir_all(paths::cache_dir());
    if let Some((from, to, outcome)) = paths::migration() {
        if !matches!(outcome, migrate::Outcome::Fresh | migrate::Outcome::AlreadyDone) {
            eprintln!("data folder: {} -> {}: {:?}", from.display(), to.display(), outcome);
        }
    }
    let crashed = project::begin_session();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Updates only (see update.rs): the plugin is driven from Rust; the page gets no updater permission.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::Pending::default())
        .setup(move |app| {
            let tools = Arc::new(ffmpeg::Tools::find());
            if let Ok(r) = app.path().resource_dir() {
                transcribe::whisper::set_models_dir(r.join("models"));
            }
            let handle = app.handle().clone();
            let queue = media::jobs::Queue::new(
                media::pipeline::runner(tools.clone()),
                Box::new(move |jobs| {
                    let _ = handle.emit("jobs", jobs);
                }),
                Some(paths::jobs_file()),
            );
            let server = media::server::start()?;
            let open_keys = Arc::new(parking_lot::Mutex::new(Vec::new()));
            commands::start_monitor(queue.clone(), open_keys.clone());
            {
                // SFX Board's library: scans wait while a video plays; changes go to the page as "sfx-library".
                let q = queue.clone();
                let h = app.handle().clone();
                sfxboard::init(tools.clone(), Arc::new(move || q.playing.load(std::sync::atomic::Ordering::Relaxed)), Box::new(move |v| {
                    let _ = h.emit("sfx-library", v);
                }));
            }
            {
                // Music Board's library: scanned by the job queue, last in line; changes go to the page as "music-library".
                let h = app.handle().clone();
                musicboard::init(queue.clone(), Box::new(move |v| {
                    let _ = h.emit("music-library", v);
                }));
            }
            app.manage(commands::AppState { tools, queue, server, open_keys, crashed: parking_lot::Mutex::new(crashed) });
            Ok(())
        })
        .on_window_event(|w, e| {
            if let tauri::WindowEvent::Destroyed = e {
                if w.label() == "main" {
                    project::end_session();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            sfxboard::cmd::sfx_library,
            sfxboard::cmd::sfx_add_folder,
            sfxboard::cmd::sfx_update_folder,
            sfxboard::cmd::sfx_remove_folder,
            sfxboard::cmd::sfx_rescan,
            sfxboard::cmd::sfx_cancel_scan,
            sfxboard::cmd::sfx_edit,
            sfxboard::cmd::sfx_taste_get,
            sfxboard::cmd::sfx_taste_set,
            musicboard::cmd::music_library,
            musicboard::cmd::music_add_folder,
            musicboard::cmd::music_update_folder,
            musicboard::cmd::music_remove_folder,
            musicboard::cmd::music_rescan,
            musicboard::cmd::music_cancel_scan,
            musicboard::cmd::music_edit,
            musicboard::cmd::music_grids,
            musicboard::cmd::music_analysis,
            musicboard::cmd::music_section,
            musicboard::cmd::music_export_wav,
            musicboard::cmd::music_data_get,
            musicboard::cmd::music_data_set,
            musicboard::cmd::elim_sounds,
            musicboard::cmd::elim_teach,
            musicboard::cmd::elim_forget,
            musicboard::cmd::elim_not,
            musicboard::cmd::elim_wav,
            musicboard::cmd::elim_found,
            musicboard::cmd::elim_find,
            cinematic::cmd::cine_music,
            cinematic::cmd::cine_music_folder,
            cinematic::cmd::cine_voiceover,
            cinematic::cmd::cine_card_frame,
            commands::import_media,
            commands::analyse_media,
            commands::check_cache_folder,
            commands::restart_app,
            commands::media_views,
            commands::ensure_media,
            commands::jobs,
            commands::job_action,
            commands::set_playing,
            commands::set_open_keys,
            commands::cache_stats,
            commands::cache_clear,
            commands::relink,
            commands::find_relink,
            commands::paths_exist,
            commands::project_save,
            commands::project_open,
            commands::recovery_save,
            commands::recovery_read,
            commands::recovery_clear,
            commands::backups_list,
            commands::backup_read,
            commands::backups_keep,
            commands::settings_get,
            commands::settings_set,
            commands::export_write,
            commands::export_write_bytes,
            commands::export_remux,
            commands::export_render,
            commands::export_wavs,
            commands::export_wav_space,
            commands::transcribe_start,
            commands::transcript_get,
            commands::callout_prefs,
            commands::end_session,
            update::update_check,
            update::update_install,
        ])
        .run(tauri::generate_context!())
        .expect("Firefight failed to start");
}
