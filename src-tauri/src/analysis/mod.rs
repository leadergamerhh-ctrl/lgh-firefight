//! Analysis of one recording: every audio track (8 kHz mono, streamed from the cache copy of that track) and the
//! picture. Writes `lanes.bin` (per-50 ms evidence the classifier reads), `wave_N.bin` (waveform peaks) and the
//! filmstrip into the recording's cache folder. Settings-independent: the label decisions happen in the UI.
pub mod audio_features;
pub mod game_activity;
pub mod motion;
pub mod vad;

use crate::ffmpeg::{command, Cancel, RunError, Tools};
use audio_features::{baseline, short_term, FrameFeatures, TrackAnalyzer};
use serde_json::json;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;

pub struct TrackLanes {
    pub index: usize,
    pub db: Vec<f32>,
    pub low_db: Vec<f32>,
    pub base: Vec<f32>,
    pub st: Vec<f32>,
    pub vad: Vec<u8>,
    pub hits: Vec<u8>,
    pub hit_times: Vec<f64>,
    pub boom: Vec<u8>,
    pub peaks: Vec<i8>,
    pub error: Option<String>,
}

pub fn lanes_from(index: usize, f: FrameFeatures) -> TrackLanes {
    let base = baseline(&f.db);
    let st = short_term(&f.db, 8);
    let vad = vad::detect_voice(&f, &vad::VAD);
    let hits = game_activity::detect_hits(&f.sub, f.db.len());
    let boom = game_activity::detect_booms(&f.db, &f.low_db, &base);
    TrackLanes { index, base, st, vad, hits: hits.per_frame, hit_times: hits.times_ms, boom, peaks: f.peaks, db: f.db, low_db: f.low_db, error: None }
}

/// Decodes one audio file to 8 kHz mono floats and measures it, streaming (memory stays flat).
pub fn measure_track(tools: &Tools, file: &Path, index: usize, dur_ms: f64, cancel: &Cancel, progress: &dyn Fn(f64)) -> Result<TrackLanes, RunError> {
    let mut c = command(&tools.ffmpeg);
    c.args(["-hide_banner", "-nostats", "-loglevel", "error", "-i"]).arg(file).args(["-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", "pipe:1"]);
    c.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn().map_err(|e| RunError::Failed(format!("FFmpeg could not start: {e}")))?;
    let mut out = child.stdout.take().unwrap();
    let mut err = child.stderr.take().unwrap();
    let err_t = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = err.read_to_string(&mut s);
        s
    });
    let mut a = TrackAnalyzer::new();
    let mut bytes = vec![0u8; 64 * 1024];
    let mut carry: Vec<u8> = Vec::new();
    let mut samples = Vec::with_capacity(16 * 1024);
    let total = (dur_ms / 1000.0 * 8000.0).max(1.0);
    let mut seen = 0f64;
    loop {
        if cancel.is_set() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(RunError::Cancelled);
        }
        let n = match out.read(&mut bytes) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) => return Err(RunError::Failed(e.to_string())),
        };
        carry.extend_from_slice(&bytes[..n]);
        let whole = carry.len() / 4 * 4;
        samples.clear();
        samples.extend(carry[..whole].chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])));
        carry.drain(..whole);
        a.push(&samples);
        seen += samples.len() as f64;
        progress((seen / total).min(1.0));
    }
    let st = child.wait().map_err(|e| RunError::Failed(e.to_string()))?;
    let msg = err_t.join().unwrap_or_default();
    if !st.success() {
        return Err(RunError::Failed(format!("track {} could not be decoded: {}", index + 1, msg.trim())));
    }
    Ok(lanes_from(index, a.finish()))
}

/// Little binary container the UI reads with typed arrays: "FFL1", u32 header length, JSON header, 8-aligned data.
pub struct LanesWriter {
    data: Vec<u8>,
}
impl LanesWriter {
    fn put<T: Copy>(&mut self, v: &[T], to_le: impl Fn(T) -> Vec<u8>, ty: &str) -> serde_json::Value {
        while self.data.len() % 8 != 0 {
            self.data.push(0);
        }
        let off = self.data.len();
        for x in v {
            self.data.extend(to_le(*x));
        }
        json!([off, v.len(), ty])
    }
}

pub fn write_lanes(path: &Path, dur_ms: f64, tracks: &[TrackLanes], motion: Option<&motion::PassResult>) -> std::io::Result<()> {
    let mut w = LanesWriter { data: Vec::new() };
    let f32le = |x: f32| x.to_le_bytes().to_vec();
    let mut tj = Vec::new();
    for t in tracks {
        tj.push(json!({
            "index": t.index,
            "error": t.error,
            "db": w.put(&t.db, f32le, "f32"),
            "lowDb": w.put(&t.low_db, f32le, "f32"),
            "base": w.put(&t.base, f32le, "f32"),
            "st": w.put(&t.st, f32le, "f32"),
            "vad": w.put(&t.vad, |x: u8| vec![x], "u8"),
            "hits": w.put(&t.hits, |x: u8| vec![x], "u8"),
            "boom": w.put(&t.boom, |x: u8| vec![x], "u8"),
            "hitTimes": w.put(&t.hit_times, |x: f64| x.to_le_bytes().to_vec(), "f64"),
        }));
    }
    let frames = tracks.iter().map(|t| t.db.len()).max().unwrap_or(((dur_ms / 50.0).ceil()) as usize);
    let mj = motion.map(|m| {
        let flat: Vec<f32> = m.samples.iter().flat_map(|s| [s.t_ms as f32, s.diff, s.edges]).collect();
        json!({ "samples": w.put(&flat, f32le, "f32"), "spacingMs": m.spacing_ms })
    });
    let header = json!({ "version": 1, "durationMs": dur_ms, "frameMs": 50, "frames": frames, "tracks": tj, "motion": mj }).to_string();
    let mut out = Vec::with_capacity(8 + header.len() + w.data.len() + 8);
    out.extend_from_slice(b"FFL1");
    let mut hb = header.into_bytes();
    while (8 + hb.len()) % 8 != 0 {
        hb.push(b' ');
    }
    out.extend((hb.len() as u32).to_le_bytes());
    out.extend(hb);
    out.extend(w.data);
    crate::paths::write_atomic(path, &out)
}

pub struct Outcome {
    pub tracks: usize,
    pub failed_tracks: Vec<usize>,
    pub thumbs: Option<(Vec<f64>, usize)>,
}

/// Full analysis of a recording whose audio tracks are already in `dir` as track_N.m4a.
pub fn analyse(tools: &Tools, src: &Path, dir: &Path, audio_files: &[PathBuf], dur_ms: f64, has_video: bool, cancel: &Cancel, progress: &(dyn Fn(f64) + Sync)) -> Result<Outcome, RunError> {
    let n = audio_files.len();
    let parts: Vec<parking_lot::Mutex<f64>> = (0..n + 1).map(|_| parking_lot::Mutex::new(0.0)).collect();
    let report = |i: usize, f: f64| {
        *parts[i].lock() = f;
        // Audio tracks are 60 % of the work, the picture pass 40 % (or all of it without video).
        let a: f64 = parts[..n].iter().map(|p| *p.lock()).sum::<f64>() / n.max(1) as f64;
        let v = *parts[n].lock();
        progress(if has_video { 0.6 * a + 0.4 * v } else { a });
    };
    let results: Vec<Result<TrackLanes, RunError>> = std::thread::scope(|s| {
        let hs: Vec<_> = audio_files.iter().enumerate().map(|(i, f)| s.spawn(move || measure_track(tools, f, i, dur_ms, cancel, &|p| report(i, p)))).collect();
        hs.into_iter().map(|h| h.join().unwrap_or_else(|_| Err(RunError::Failed("analysis thread failed".into())))).collect()
    });
    let mut tracks = Vec::new();
    let mut failed = Vec::new();
    for (i, r) in results.into_iter().enumerate() {
        match r {
            Ok(t) => tracks.push(t),
            Err(RunError::Cancelled) => return Err(RunError::Cancelled),
            Err(RunError::Failed(e)) => {
                failed.push(i);
                tracks.push(TrackLanes { index: i, db: vec![], low_db: vec![], base: vec![], st: vec![], vad: vec![], hits: vec![], hit_times: vec![], boom: vec![], peaks: vec![], error: Some(e) });
            }
        }
    }
    for t in &tracks {
        if t.error.is_none() {
            let bytes: Vec<u8> = t.peaks.iter().map(|&p| p as u8).collect();
            crate::paths::write_atomic(&dir.join(format!("wave_{}.bin", t.index)), &bytes).map_err(|e| RunError::Failed(e.to_string()))?;
        }
    }
    let mut thumbs = None;
    let pass = if has_video {
        let expect = (dur_ms / 2000.0).max(1.0);
        let r = motion::run(tools, src, dir, dur_ms, cancel, &mut |frames| report(n, (frames / expect).min(1.0)));
        match r {
            Ok(p) => {
                thumbs = Some((p.thumb_times_ms.clone(), p.sheets));
                let tj = json!({ "times": p.thumb_times_ms, "sheets": p.sheets, "cols": motion::SHEET, "rows": motion::SHEET, "w": motion::MW, "h": motion::MH });
                crate::paths::write_atomic(&dir.join("thumbs.json"), tj.to_string().as_bytes()).map_err(|e| RunError::Failed(e.to_string()))?;
                Some(p)
            }
            Err(RunError::Cancelled) => return Err(RunError::Cancelled),
            Err(_) => None,
        }
    } else {
        None
    };
    write_lanes(&dir.join("lanes.bin"), dur_ms, &tracks, pass.as_ref()).map_err(|e| RunError::Failed(e.to_string()))?;
    progress(1.0);
    Ok(Outcome { tracks: n, failed_tracks: failed, thumbs })
}
