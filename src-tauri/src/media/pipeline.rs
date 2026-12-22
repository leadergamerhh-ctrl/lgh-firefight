//! Importing a recording and the steps the job queue runs for it:
//! READING (fingerprint + probe) → PLAYABLE (direct or video-only remux) → audio tracks → ANALYSING (audio lanes,
//! motion, filmstrip) → PROXY. Each step records itself in the cache entry, so nothing is redone after a restart.
use crate::analysis;
use crate::ffmpeg::{RunError, Tools};
use crate::media::jobs::{Ctx, Job, Kind, Queue, Runner};
use crate::media::{audio_extract, cache, probe, proxy, remux};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Arc;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MediaView {
    pub key: String,
    pub content_id: String,
    pub path: PathBuf,
    pub name: String,
    pub probe: probe::ProbeInfo,
    pub done: cache::Done,
    pub offline: bool,
}

pub fn view(e: &cache::Entry) -> MediaView {
    MediaView {
        key: e.fp.key.clone(),
        content_id: e.fp.content_id.clone(),
        path: e.path.clone(),
        name: e.path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
        probe: e.probe.clone(),
        done: e.done.clone(),
        offline: !e.path.exists(),
    }
}

pub const MEDIA_EXTS: &[&str] = &["mkv", "mp4", "mov", "m4v", "flv", "ts", "webm", "avi"];

pub fn is_media(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).map(|e| MEDIA_EXTS.contains(&e.to_ascii_lowercase().as_str())).unwrap_or(false)
}

/// Audio files Hayden can put on his own tracks (music, sound effects, voiceover). Read in place, like recordings.
pub const AUDIO_EXTS: &[&str] = &["wav", "mp3", "m4a", "aac", "flac", "ogg", "aiff", "aif"];

pub fn is_audio(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).map(|e| AUDIO_EXTS.contains(&e.to_ascii_lowercase().as_str())).unwrap_or(false)
}

/// READING: fingerprint and probe (read-only), and create or refresh the cache entry.
pub fn import(tools: &Tools, path: &Path) -> Result<cache::Entry, String> {
    let fp = cache::fingerprint(path).map_err(|e| format!("Couldn't read {}: {e}", path.display()))?;
    if let Some(e) = cache::update(&fp.key, |e| {
        e.path = path.to_path_buf();
        e.last_used_ms = cache::now_ms();
    }) {
        return Ok(e);
    }
    let p = probe::probe(tools, path)?;
    if p.video.is_none() && p.audio.is_empty() {
        return Err(format!("{} has no video or audio Firefight can read.", path.display()));
    }
    let mut done = cache::Done::default();
    if matches!(remux::plan(&p), remux::Playable::Source) {
        done.playable = Some("source".into());
    }
    let e = cache::Entry { fp, path: path.to_path_buf(), probe: p, done, last_used_ms: cache::now_ms() };
    std::fs::create_dir_all(cache::dir_for(&e.fp.key)).map_err(|e| e.to_string())?;
    cache::save(&e).map_err(|e| e.to_string())?;
    Ok(e)
}

/// Queues whatever this recording still needs.
pub fn enqueue(q: &Queue, e: &cache::Entry) {
    enqueue_with(q, e, true);
}

/// Queues what's missing. With `analyse` false (Settings → Defaults, "analyse recordings as soon as they're added"
/// off) only what playback needs is queued (playable copy, each track's audio, proxy); the analysis and the shot
/// finder wait until Hayden asks (`analyse_media`).
pub fn enqueue_with(q: &Queue, e: &cache::Entry, analyse: bool) {
    let key = &e.fp.key;
    let name = e.path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let dur = e.probe.duration_ms;
    if e.done.playable.is_none() && matches!(remux::plan(&e.probe), remux::Playable::Remux) {
        q.push(Kind::Playable, key, &name, dur, serde_json::Value::Null);
    }
    if !e.probe.audio.is_empty() && e.done.audio.len() != e.probe.audio.len() {
        q.push(Kind::Audio, key, &name, dur, serde_json::Value::Null);
    }
    if analyse && !e.done.analysis {
        q.push(Kind::Analysis, key, &name, dur, serde_json::Value::Null);
    }
    if e.probe.video.is_some() && !e.done.proxy {
        q.push(Kind::Proxy, key, &name, dur, serde_json::Value::Null);
    }
    if analyse && e.probe.video.is_some() && !e.done.shots {
        q.push(Kind::Shots, key, &name, dur, serde_json::Value::Null);
    }
}

fn need(key: &str) -> Result<cache::Entry, RunError> {
    let e = cache::load(key).ok_or_else(|| RunError::Failed("This recording isn't in the cache any more.".into()))?;
    if !e.path.exists() {
        return Err(RunError::Failed(format!("The recording is offline: {}", e.path.display())));
    }
    Ok(e)
}

fn fail(e: impl std::fmt::Display) -> RunError {
    RunError::Failed(e.to_string())
}

pub fn run_job(tools: &Tools, job: &Job, ctx: &Ctx) -> Result<(), RunError> {
    let p = |f: f64| ctx.progress(f);
    match job.kind {
        Kind::Playable => {
            let e = need(&job.key)?;
            let dir = cache::dir_for(&job.key);
            remux::remux_video(tools, &e.path, &dir.join("playable.mp4"), &ctx.cancel, e.probe.duration_ms, &p)?;
            cache::update(&job.key, |e| e.done.playable = Some("playable.mp4".into()));
            Ok(())
        }
        Kind::Audio => {
            let e = need(&job.key)?;
            let names = audio_extract::extract(tools, &e.path, &cache::dir_for(&job.key), &e.probe, &ctx.cancel, &p)?;
            cache::update(&job.key, |e| e.done.audio = names);
            Ok(())
        }
        Kind::Analysis => {
            let e = need(&job.key)?;
            let dir = cache::dir_for(&job.key);
            let files: Vec<PathBuf> = e.done.audio.iter().map(|n| dir.join(n)).collect();
            let sync_p = |f: f64| ctx.progress(f);
            let out = analysis::analyse(tools, &e.path, &dir, &files, e.probe.duration_ms, e.probe.video.is_some(), &ctx.cancel, &sync_p)?;
            if !out.failed_tracks.is_empty() {
                ctx.set_result(format!("{} audio track(s) couldn't be read and were skipped", out.failed_tracks.len()));
            }
            cache::update(&job.key, |e| {
                e.done.analysis = true;
                e.done.filmstrip = out.thumbs.is_some();
            });
            Ok(())
        }
        Kind::Proxy => {
            need(&job.key)?;
            proxy::build(tools, &job.key, ctx)
        }
        Kind::Remux => {
            let e = need(&job.key)?;
            let out = remux::remux_for_premiere(tools, &e.path, &ctx.cancel, e.probe.duration_ms, &p)?;
            ctx.set_result(out.display().to_string());
            Ok(())
        }
        Kind::Transcribe => {
            need(&job.key)?;
            let params: crate::transcribe::Params = serde_json::from_value(job.params.clone()).map_err(|e| fail(format!("bad speech job: {e}")))?;
            crate::transcribe::run(tools, &job.key, &params, ctx)
        }
        Kind::Shots => {
            let e = need(&job.key)?;
            let ix = crate::cinematic::shots::run(tools, &e.path, e.probe.duration_ms, &ctx.cancel, &p, &|| ctx.wait_if_held())?;
            crate::cinematic::shots::save(&cache::dir_for(&job.key), &ix).map_err(fail)?;
            let free = (ix.hud_free * 100.0).round();
            ctx.set_result(if ix.cinematic { format!("Cinematic footage ({free}% without HUD)") } else { format!("{} shots, {free}% without HUD", ix.windows.len()) });
            cache::update(&job.key, |e| e.done.shots = true);
            Ok(())
        }
        Kind::Music => crate::musicboard::scan::run(tools, ctx),
        Kind::Elims => {
            need(&job.key)?;
            crate::musicboard::elims::run(tools, &job.key, &job.params, ctx)
        }
        Kind::Wav if job.params.get("music").is_some() => crate::musicboard::render::run(tools, job, ctx),
        Kind::Wav => crate::septracks::run(tools, job, ctx),
        Kind::Render => crate::export::render(tools, job, ctx).map_err(|e| match e {
            RunError::Cancelled => RunError::Cancelled,
            RunError::Failed(m) => fail(m),
        }),
    }
}

pub fn runner(tools: Arc<Tools>) -> Runner {
    Arc::new(move |job: &Job, ctx: &Ctx| run_job(&tools, job, ctx))
}
