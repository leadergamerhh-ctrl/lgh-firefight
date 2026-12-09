//! Callout's transcription job: every voice track (mic, party, or the mix when there's neither) is turned into
//! timed words, offline, with the bundled whisper.cpp engine and model. Only the stretches Firefight's own voice
//! detector marked as talk are sent to the model (padded 0.3 s, merged under 0.8 s apart, chunks ≤ 30 s). Each
//! finished chunk is saved, so a restart resumes where it stopped. The result is `transcript.json.gz` in the
//! recording's cache folder; the original recording is only read.
pub mod chunks;
pub mod fillers;
pub mod guards;
pub mod timing;
pub mod whisper;

use crate::ffmpeg::{command, RunError, Tools};
use crate::media::cache;
use crate::media::jobs::Ctx;
use chunks::Span;
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use whisper::{Device, Model};

pub const VERSION: u32 = 1;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Word {
    pub id: String,
    pub media_id: String,
    /// "mic" | "party" | "mix"
    pub track: String,
    pub track_index: usize,
    pub src_start_ms: f64,
    pub src_end_ms: f64,
    pub text: String,
    pub conf: f32,
    /// "hard" (um, uh…), "soft" (like, you know…) or "maybe" (a wordless voice burst, shown as [uh?]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filler: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TrackText {
    pub index: usize,
    pub role: String,
    pub words: Vec<Word>,
    /// Plain-English note ("No talking found on this track").
    pub note: Option<String>,
    pub speech_ms: f64,
    pub dropped_no_voice: usize,
    pub dropped_repeats: usize,
    pub dropped_absurd: usize,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    pub version: u32,
    pub media_id: String,
    pub model: Model,
    pub device: Option<Device>,
    pub tracks: Vec<TrackText>,
    /// Wall-clock seconds the model ran, and the media it covered (for the speed in PERFORMANCE.md).
    pub seconds: f64,
    pub media_ms: f64,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TrackRole {
    pub index: usize,
    pub role: String,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Params {
    pub tracks: Vec<TrackRole>,
    pub model: Model,
}

pub fn file(key: &str) -> PathBuf {
    cache::dir_for(key).join("transcript.json.gz")
}

pub fn load(key: &str) -> Option<Transcript> {
    let f = std::fs::File::open(file(key)).ok()?;
    let mut s = String::new();
    flate2::read::GzDecoder::new(f).read_to_string(&mut s).ok()?;
    serde_json::from_str(&s).ok()
}

fn save(key: &str, t: &Transcript) -> std::io::Result<()> {
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    gz.write_all(serde_json::to_string(t).unwrap().as_bytes())?;
    crate::paths::write_atomic(&file(key), &gz.finish()?)
}

/// One track's voice lane and loudness lane from `lanes.bin` (written by the analysis step).
pub struct Lane {
    pub vad: Vec<u8>,
    pub db: Vec<f32>,
}

pub fn read_lane(path: &Path, index: usize) -> Result<Lane, String> {
    let b = std::fs::read(path).map_err(|e| format!("the analysis file is missing ({e})"))?;
    if b.len() < 8 || &b[..4] != b"FFL1" {
        return Err("the analysis file is damaged".into());
    }
    let hl = u32::from_le_bytes([b[4], b[5], b[6], b[7]]) as usize;
    let h: serde_json::Value = serde_json::from_slice(&b[8..8 + hl]).map_err(|e| e.to_string())?;
    let data = &b[8 + hl..];
    let t = h["tracks"].as_array().and_then(|a| a.iter().find(|t| t["index"].as_u64() == Some(index as u64))).ok_or("track not analysed")?;
    if let Some(e) = t["error"].as_str() {
        return Err(e.to_string());
    }
    let at = |k: &str| -> Result<(usize, usize), String> {
        let v = &t[k];
        Ok((v[0].as_u64().ok_or("bad lane")? as usize, v[1].as_u64().ok_or("bad lane")? as usize))
    };
    let (vo, vn) = at("vad")?;
    let (dbo, dbn) = at("db")?;
    if vo + vn > data.len() || dbo + dbn * 4 > data.len() {
        return Err("the analysis file is damaged".into());
    }
    let vad = data[vo..vo + vn].to_vec();
    let db = data[dbo..dbo + dbn * 4].chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
    Ok(Lane { vad, db })
}

/// 16-bit samples of a WAV file (any header layout: finds the "data" chunk).
pub fn read_wav(path: &Path) -> std::io::Result<Vec<i16>> {
    let b = std::fs::read(path)?;
    let mut i = 12;
    while i + 8 <= b.len() {
        let id = &b[i..i + 4];
        let n = u32::from_le_bytes([b[i + 4], b[i + 5], b[i + 6], b[i + 7]]) as usize;
        if id == b"data" {
            let end = (i + 8 + n).min(b.len());
            return Ok(b[i + 8..end].chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]])).collect());
        }
        i += 8 + n + (n & 1);
    }
    Ok(vec![])
}

fn cut_wav(tools: &Tools, src: &Path, c: &Span, out: &Path) -> Result<(), RunError> {
    let o = command(&tools.ffmpeg)
        .args(["-hide_banner", "-nostats", "-loglevel", "error", "-y", "-ss", &format!("{:.3}", c.start_ms / 1000.0), "-t", &format!("{:.3}", c.len() / 1000.0), "-i"])
        .arg(src)
        .args(["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "wav"])
        .arg(out)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| RunError::Failed(format!("FFmpeg could not start: {e}")))?;
    if !o.status.success() {
        return Err(RunError::Failed(format!("couldn't read the voice track: {}", String::from_utf8_lossy(&o.stderr).trim())));
    }
    Ok(())
}

#[derive(Serialize, Deserialize)]
struct Part {
    words: Vec<(String, f64, f64, f32)>,
    device: Device,
}

#[derive(Serialize, Deserialize, PartialEq)]
struct Plan {
    model: Model,
    /// Per track: packs of chunks (source ms).
    tracks: Vec<(usize, Vec<Vec<(f64, f64)>>)>,
}

/// The model always listens in 30 s windows, so a 3 s chunk costs as much as a 30 s one. Chunks of one track are
/// packed back to back (with 0.6 s of silence between them) into files of about 2 minutes; each pack is one resume
/// step. Times are mapped back through the pack's layout.
pub const PACK_MS: f64 = 120_000.0;
pub const GAP_MS: f64 = 600.0;

pub fn packs(chunks: &[Span]) -> Vec<Vec<Span>> {
    let mut out: Vec<Vec<Span>> = Vec::new();
    let mut cur: Vec<Span> = Vec::new();
    let mut ms = 0.0;
    for &c in chunks {
        if !cur.is_empty() && ms + GAP_MS + c.len() > PACK_MS {
            out.push(std::mem::take(&mut cur));
            ms = 0.0;
        }
        ms += if cur.is_empty() { 0.0 } else { GAP_MS } + c.len();
        cur.push(c);
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Where each chunk starts inside its pack (ms).
pub fn layout(pack: &[Span]) -> Vec<f64> {
    let mut at = 0.0;
    pack.iter()
        .map(|c| {
            let s = at;
            at += c.len() + GAP_MS;
            s
        })
        .collect()
}

/// Pack time → source time. A word in a silent gap belongs to the nearer chunk and is clamped to it.
pub fn to_source(pack: &[Span], lay: &[f64], a: f64, b: f64) -> (f64, f64) {
    let mid = (a + b) / 2.0;
    let mut k = 0;
    for i in 0..pack.len() {
        if lay[i] - GAP_MS / 2.0 <= mid {
            k = i;
        }
    }
    let (c, o) = (pack[k], lay[k]);
    let f = |t: f64| (c.start_ms + (t - o)).clamp(c.start_ms, c.end_ms);
    (f(a), f(b))
}

fn write_wav(path: &Path, s: &[i16]) -> std::io::Result<()> {
    let n = (s.len() * 2) as u32;
    let mut b = Vec::with_capacity(44 + s.len() * 2);
    b.extend(b"RIFF");
    b.extend((36 + n).to_le_bytes());
    b.extend(b"WAVEfmt ");
    b.extend(16u32.to_le_bytes());
    b.extend([1, 0, 1, 0]);
    b.extend(16000u32.to_le_bytes());
    b.extend(32000u32.to_le_bytes());
    b.extend([2, 0, 16, 0]);
    b.extend(b"data");
    b.extend(n.to_le_bytes());
    for x in s {
        b.extend(x.to_le_bytes());
    }
    crate::paths::write_atomic(path, &b)
}

pub fn run(tools: &Tools, key: &str, params: &Params, ctx: &Ctx) -> Result<(), RunError> {
    let e = cache::load(key).ok_or_else(|| RunError::Failed("This recording isn't in the cache any more.".into()))?;
    let dir = cache::dir_for(key);
    whisper::model_path(params.model).map_err(RunError::Failed)?;
    let work = dir.join("speech");
    std::fs::create_dir_all(&work).map_err(|e| RunError::Failed(e.to_string()))?;

    // Where to listen, per voice track.
    let mut lanes: Vec<(TrackRole, Option<Lane>, Option<String>)> = Vec::new();
    for t in &params.tracks {
        match read_lane(&dir.join("lanes.bin"), t.index) {
            Ok(l) => lanes.push((t.clone(), Some(l), None)),
            Err(m) => lanes.push((t.clone(), None, Some(format!("This track couldn't be read: {m}")))),
        }
    }
    let plan = Plan {
        model: params.model,
        tracks: lanes
            .iter()
            .map(|(t, l, _)| {
                let cs = l.as_ref().map(|l| chunks::chunks(&chunks::regions(&l.vad, e.probe.duration_ms), &l.db)).unwrap_or_default();
                (t.index, packs(&cs).iter().map(|p| p.iter().map(|c| (c.start_ms, c.end_ms)).collect()).collect())
            })
            .collect(),
    };
    let plan_file = work.join("plan.json");
    let same = std::fs::read_to_string(&plan_file).ok().and_then(|s| serde_json::from_str::<Plan>(&s).ok()).map(|p| p == plan).unwrap_or(false);
    if !same {
        // Different model or tracks: start over.
        let _ = crate::paths::remove_own_dir(&work);
        std::fs::create_dir_all(&work).map_err(|e| RunError::Failed(e.to_string()))?;
        crate::paths::write_atomic(&plan_file, serde_json::to_string(&plan).unwrap().as_bytes()).map_err(|e| RunError::Failed(e.to_string()))?;
    }
    let part_file = |ti: usize, pi: usize| work.join(format!("t{ti}_p{pi}.json"));
    let spans = |p: &Vec<(f64, f64)>| -> Vec<Span> { p.iter().map(|&(a, b)| Span { start_ms: a, end_ms: b }).collect() };
    let mut todo: Vec<(usize, usize, Vec<Span>)> = Vec::new();
    let mut total_ms = 0.0;
    let mut done_ms = 0.0;
    for (ti, ps) in &plan.tracks {
        for (pi, p) in ps.iter().enumerate() {
            let sp = spans(p);
            let len: f64 = sp.iter().map(|c| c.len()).sum();
            total_ms += len;
            if part_file(*ti, pi).exists() {
                done_ms += len;
            } else {
                todo.push((*ti, pi, sp));
            }
        }
    }
    ctx.progress(if total_ms > 0.0 { done_ms / total_ms } else { 0.0 });
    let t0 = std::time::Instant::now();
    let mut said_cpu = false;
    // Two packs per engine run (the model loads once per run; a pack is the resume step).
    for batch in todo.chunks(2) {
        ctx.wait_if_held()?;
        let mut wavs = Vec::new();
        for (ti, pi, pack) in batch {
            let src = dir.join(crate::media::audio_extract::track_file(*ti));
            let mut samples: Vec<i16> = Vec::new();
            for (k, c) in pack.iter().enumerate() {
                let w = work.join(format!("t{ti}_p{pi}_{k}.wav"));
                cut_wav(tools, &src, c, &w)?;
                if k > 0 {
                    samples.extend(std::iter::repeat_n(0i16, (GAP_MS * 16.0) as usize));
                }
                // Exactly the chunk's length, so the layout maps times back precisely.
                let mut s = read_wav(&w).map_err(|e| RunError::Failed(e.to_string()))?;
                s.resize((c.len() * 16.0).round() as usize, 0);
                samples.extend(s);
                let _ = crate::paths::remove_own_file(&w);
            }
            let w = work.join(format!("t{ti}_p{pi}.wav"));
            write_wav(&w, &samples).map_err(|e| RunError::Failed(e.to_string()))?;
            wavs.push((w, samples));
        }
        let paths: Vec<PathBuf> = wavs.iter().map(|(w, _)| w.clone()).collect();
        let dev = whisper::run(params.model, &paths, &ctx.cancel)?;
        if dev == Device::Cpu && !said_cpu {
            ctx.info("Transcribing on the processor (slower)".into());
            said_cpu = true;
        }
        for ((ti, pi, pack), (w, samples)) in batch.iter().zip(&wavs) {
            let json = std::fs::read_to_string(whisper::json_for(w)).map_err(|e| RunError::Failed(e.to_string()))?;
            let toks = whisper::parse(&json).map_err(RunError::Failed)?;
            let env = timing::envelope(samples);
            let lay = layout(pack);
            let lag = match params.model {
                Model::Accurate => timing::DTW_LAG_MS,
                Model::Fast => timing::DTW_LAG_FAST_MS,
            };
            let words = timing::time_words(&toks, &env, lag)
                .into_iter()
                .map(|w| {
                    let (a, b) = to_source(pack, &lay, w.start_ms, w.end_ms);
                    (w.text, a, b, w.conf)
                })
                .collect();
            crate::paths::write_atomic(&part_file(*ti, *pi), serde_json::to_string(&Part { words, device: dev }).unwrap().as_bytes()).map_err(|e| RunError::Failed(e.to_string()))?;
            let _ = crate::paths::remove_own_file(&w);
            let _ = crate::paths::remove_own_file(&whisper::json_for(w));
            done_ms += pack.iter().map(|c| c.len()).sum::<f64>();
        }
        ctx.progress(done_ms / total_ms.max(1.0));
    }
    let seconds = t0.elapsed().as_secs_f64();

    // Put each track together and apply the honesty guards.
    let mut device = None;
    let mut out_tracks = Vec::new();
    for ((role, lane, note), (ti, ps)) in lanes.into_iter().zip(&plan.tracks) {
        let mut raw = Vec::new();
        for pi in 0..ps.len() {
            let s = std::fs::read_to_string(part_file(*ti, pi)).map_err(|e| RunError::Failed(e.to_string()))?;
            let p: Part = serde_json::from_str(&s).map_err(|e| RunError::Failed(e.to_string()))?;
            device = Some(match (device, p.device) {
                (Some(Device::Cpu), _) | (_, Device::Cpu) => Device::Cpu,
                _ => Device::Vulkan,
            });
            raw.extend(p.words.into_iter().map(|(text, a, b, conf)| timing::RawWord { text, start_ms: a, end_ms: b, conf }));
        }
        raw.sort_by(|a, b| a.start_ms.total_cmp(&b.start_ms));
        let voiced = lane.as_ref().map(|l| chunks::voiced(&l.vad)).unwrap_or_default();
        let mut d = guards::Dropped::default();
        guards::drop_no_voice(&mut raw, &voiced, &mut d);
        guards::drop_absurd(&mut raw, &mut d);
        guards::drop_repeats(&mut raw, &mut d);
        let texts: Vec<&str> = raw.iter().map(|w| w.text.as_str()).collect();
        let tags = fillers::tag(&texts);
        let spans: Vec<(f64, f64)> = raw.iter().map(|w| (w.start_ms, w.end_ms)).collect();
        let maybe = fillers::possible(&voiced, &spans);
        let mut words: Vec<Word> = raw
            .iter()
            .zip(tags)
            .map(|(w, t)| Word { id: String::new(), media_id: key.into(), track: role.role.clone(), track_index: role.index, src_start_ms: w.start_ms, src_end_ms: w.end_ms, text: w.text.clone(), conf: w.conf, filler: t.map(|s| s.to_string()) })
            .collect();
        words.extend(maybe.iter().map(|s| Word { id: String::new(), media_id: key.into(), track: role.role.clone(), track_index: role.index, src_start_ms: s.start_ms, src_end_ms: s.end_ms, text: "uh?".into(), conf: 0.0, filler: Some("maybe".into()) }));
        words.sort_by(|a, b| a.src_start_ms.total_cmp(&b.src_start_ms));
        for (n, w) in words.iter_mut().enumerate() {
            w.id = format!("{key}:{}:{n}", role.index);
        }
        let speech_ms: f64 = ps.iter().flatten().map(|(a, b)| b - a).sum();
        let note = note.or_else(|| if ps.is_empty() || words.iter().all(|w| w.filler.as_deref() == Some("maybe")) { Some("No talking found on this track".into()) } else { None });
        out_tracks.push(TrackText { index: role.index, role: role.role, words, note, speech_ms, dropped_no_voice: d.no_voice, dropped_repeats: d.repeats, dropped_absurd: d.absurd });
    }
    let n_words: usize = out_tracks.iter().map(|t| t.words.iter().filter(|w| w.filler.as_deref() != Some("maybe")).count()).sum();
    let t = Transcript { version: VERSION, media_id: key.into(), model: params.model, device, tracks: out_tracks, seconds, media_ms: e.probe.duration_ms };
    save(key, &t).map_err(|e| RunError::Failed(e.to_string()))?;
    let _ = crate::paths::remove_own_dir(&work);
    let model = match params.model {
        Model::Accurate => "accurate",
        Model::Fast => "fast",
    };
    cache::update(key, |e| e.done.transcript = Some(model.into()));
    let where_ = match device {
        Some(Device::Cpu) => " on the processor",
        Some(Device::Vulkan) => " on the graphics chip",
        None => "",
    };
    ctx.set_result(format!("{n_words} words{where_}"));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn packs_stay_under_two_minutes_and_map_times_back() {
        let c: Vec<Span> = (0..14).map(|i| Span { start_ms: i as f64 * 60_000.0, end_ms: i as f64 * 60_000.0 + 20_000.0 }).collect();
        let p = packs(&c);
        assert!(p.iter().all(|p| p.iter().map(|c| c.len()).sum::<f64>() + GAP_MS * (p.len() - 1) as f64 <= PACK_MS));
        assert_eq!(p.iter().map(|p| p.len()).sum::<usize>(), 14);
        let lay = layout(&p[0]);
        assert_eq!(lay[1], 20_600.0);
        // 1 s into the second chunk of the pack = 1 s into that chunk in the recording.
        assert_eq!(to_source(&p[0], &lay, 21_600.0, 22_000.0), (61_000.0, 61_400.0));
        // A word the model put in the silent gap is clamped to the nearer chunk.
        assert_eq!(to_source(&p[0], &lay, 20_050.0, 20_150.0), (20_000.0, 20_000.0));
    }
    #[test]
    fn reads_wav_data_chunk() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        let mut b = b"RIFF\0\0\0\0WAVEfmt \x10\0\0\0".to_vec();
        b.extend([1, 0, 1, 0, 0x80, 0x3e, 0, 0, 0, 0x7d, 0, 0, 2, 0, 16, 0]);
        b.extend(b"LIST\x02\0\0\0ab");
        b.extend(b"data\x04\0\0\0");
        b.extend([1, 0, 0xff, 0xff]);
        std::fs::write(&p, b).unwrap();
        assert_eq!(read_wav(&p).unwrap(), vec![1, -1]);
    }
}
