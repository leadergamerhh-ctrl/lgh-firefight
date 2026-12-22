//! Premiere Separate Tracks: one WAV per audio stream of a recording, so Premiere gets every track on its own and has
//! nothing to work out from a multi-track video file.
//!
//! - Lossless: PCM 24-bit at the stream's own sample rate and channel count (no resampling, no mixing, no
//!   normalising). Files over 4 GB are written as RF64.
//! - In sync: WAV sample 0 is the first video frame. A stream that starts later than the video gets silence at the
//!   head; samples before the video (AAC priming, an early stream) are trimmed. The file's own timestamps are kept
//!   (`-copyts`), because FFmpeg would otherwise shift a whole MKV by its AAC priming and every WAV would be late.
//! - Only into the export folder Hayden chose (`<export folder>/<project>_audio/`). Recordings are only read.
//! - All or nothing: every WAV is written as `<name>.firefight-part.wav` and only renamed into place once all of them
//!   are done. Cancel or failure removes the temp files and leaves any earlier export as it was.
//! - Re-exports are quick: a record in the folder (`eclipse-slash-wavs.json`) lists each WAV with the recording's
//!   size and modified time, the stream and the ranges; a WAV that still matches is reused as it is.
//! - Only replaces a WAV that record says Eclipse Slash made (same size and modified time); any other file with the
//!   same name is left alone and that track is listed as skipped.
use crate::ffmpeg::{command, run_with_progress, Cancel, RunError, Tools};
use crate::media::cache;
use crate::paths;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// The record of WAVs this folder holds (written next to them).
pub const RECORD_FILE: &str = "eclipse-slash-wavs.json";
/// Room kept free on the drive on top of the WAVs themselves.
pub const SPARE_BYTES: u64 = 256 * 1024 * 1024;

/// One WAV to write, as the frontend asks for it (the recording by its cache key).
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WavItem {
    pub key: String,
    /// Audio stream (0 = first audio stream, as `-map 0:a:N`).
    pub stream: usize,
    /// `<recording>_A<N>_<TrackName>.wav`
    pub file_name: String,
    /// "Only the parts I used": video-frame ranges `[start, end)` (handles included), joined one after another in the
    /// WAV. None: the whole stream.
    #[serde(default)]
    pub frames: Option<Vec<[u64; 2]>>,
    /// The recording's frame rate, for `frames`.
    #[serde(default)]
    pub fps_num: u32,
    #[serde(default)]
    pub fps_den: u32,
    /// Only this channel of the stream, as a mono WAV (0 = left, 1 = right), when stereo is split into mono tracks.
    /// None: every channel of the stream.
    #[serde(default)]
    pub channel: Option<u32>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WavParams {
    pub out_dir: PathBuf,
    pub items: Vec<WavItem>,
}

/// What happened to one WAV.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WavResult {
    pub file_name: String,
    pub path: PathBuf,
    /// Written this time (false: reused from an earlier export, or skipped).
    pub written: bool,
    pub reused: bool,
    pub bytes: u64,
    pub channels: u32,
    pub sample_rate: u32,
    /// Why this track has no WAV (plain English), when it was skipped.
    pub skipped: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WavReport {
    pub out_dir: PathBuf,
    pub items: Vec<WavResult>,
}

/// A WAV in the folder's record.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Made {
    source: String,
    source_size: u64,
    source_mtime_ms: u64,
    stream: usize,
    #[serde(default)]
    frames: Option<Vec<[u64; 2]>>,
    #[serde(default)]
    fps: [u32; 2],
    #[serde(default)]
    channel: Option<u32>,
    wav_bytes: u64,
    wav_mtime_ms: u64,
    channels: u32,
    sample_rate: u32,
}

#[derive(Serialize, Deserialize, Default, Debug)]
struct Record {
    #[serde(default)]
    wavs: BTreeMap<String, Made>,
}

pub(crate) fn mtime_ms(m: &std::fs::Metadata) -> u64 {
    m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn load_record(dir: &Path) -> Record {
    std::fs::read_to_string(dir.join(RECORD_FILE)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

/// A WAV file name the frontend may ask for: a plain name ending .wav, no folders, not hidden, not a temp name.
pub fn valid_name(n: &str) -> bool {
    !n.is_empty()
        && n.len() <= 200
        && n.to_ascii_lowercase().ends_with(".wav")
        && !n.starts_with('.')
        && !n.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !n.contains("..")
        && !paths::is_partial_name(Path::new(n))
}

/// What the stream is, read from the recording with FFprobe at export time (older caches don't hold everything).
#[derive(Clone, Debug, PartialEq)]
pub struct StreamInfo {
    pub channels: u32,
    pub sample_rate: u32,
    pub duration_ms: f64,
    /// When the video starts in the file's own timeline (ms); WAV sample 0 lines up with it.
    pub video_start_ms: f64,
}

pub fn stream_info(tools: &Tools, src: &Path, stream: usize) -> Result<StreamInfo, String> {
    let out = command(&tools.ffprobe)
        .args(["-v", "error", "-show_streams", "-show_format", "-of", "json"])
        .arg(src)
        .output()
        .map_err(|e| format!("FFprobe could not start: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let streams = v["streams"].as_array().cloned().unwrap_or_default();
    let num = |s: &serde_json::Value, k: &str| s[k].as_str().and_then(|t| t.parse::<f64>().ok());
    let video_start_ms = streams.iter().find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"].as_i64() != Some(1)).and_then(|s| num(s, "start_time")).unwrap_or(0.0) * 1000.0;
    let a = streams.iter().filter(|s| s["codec_type"] == "audio").nth(stream).ok_or_else(|| format!("the recording has no audio track {}", stream + 1))?;
    let duration_ms = num(a, "duration").or_else(|| v["format"]["duration"].as_str().and_then(|t| t.parse().ok())).unwrap_or(0.0) * 1000.0;
    Ok(StreamInfo {
        channels: a["channels"].as_u64().unwrap_or(2).max(1) as u32,
        sample_rate: a["sample_rate"].as_str().and_then(|r| r.parse().ok()).unwrap_or(48000),
        duration_ms,
        video_start_ms,
    })
}

/// Sample at a video frame boundary: round(frame × rate × den / num), in whole numbers.
pub fn frame_to_sample(frame: u64, rate: u32, fps_num: u32, fps_den: u32) -> u64 {
    let (n, d) = (fps_num.max(1) as u128, fps_den.max(1) as u128);
    ((frame as u128 * rate as u128 * d * 2 + n) / (2 * n)) as u64
}

/// Samples in the WAV for this item (an estimate for whole streams, exact for ranges).
fn samples_of(item: &WavItem, info: &StreamInfo) -> u64 {
    match &item.frames {
        Some(r) => r.iter().map(|[a, b]| frame_to_sample(*b, info.sample_rate, item.fps_num, item.fps_den).saturating_sub(frame_to_sample(*a, info.sample_rate, item.fps_num, item.fps_den))).sum(),
        None => ((info.duration_ms.max(0.0) / 1000.0) * info.sample_rate as f64).ceil() as u64,
    }
}

/// Bytes a WAV takes: 3 bytes per sample per channel, plus the header.
pub fn wav_bytes(samples: u64, channels: u32) -> u64 {
    samples * channels as u64 * 3 + 4096
}

/// The audio filter that lines sample 0 up with the first video frame, then (for a split channel) keeps only that
/// channel as mono. `pan` with one exact input channel per output copies the samples unchanged.
fn align_chain(item: &WavItem, v0: i64) -> String {
    match item.channel {
        Some(c) => format!("aresample=first_pts={v0},pan=mono|c0=c{c}"),
        None => format!("aresample=first_pts={v0}"),
    }
}

/// What the WAV will hold: the stream, or one channel of it.
fn out_info(item: &WavItem, info: StreamInfo) -> StreamInfo {
    if item.channel.is_some() {
        StreamInfo { channels: 1, ..info }
    } else {
        info
    }
}

/// FFmpeg's arguments for one WAV (the output path last).
pub fn ffmpeg_args(src: &Path, item: &WavItem, info: &StreamInfo, out: &Path) -> Vec<String> {
    let sr = info.sample_rate;
    let v0 = ((info.video_start_ms / 1000.0) * sr as f64).round() as i64;
    // Sample 0 of the output = the first video frame: pad a late stream, trim anything before the video.
    let align = align_chain(item, v0);
    let mut a: Vec<String> = vec!["-y".into(), "-nostdin".into(), "-copyts".into(), "-i".into(), src.display().to_string(), "-vn".into(), "-sn".into(), "-dn".into()];
    match item.frames.as_deref().filter(|r| !r.is_empty()) {
        None => {
            a.extend(["-map".into(), format!("0:a:{}", item.stream), "-af".into(), align]);
        }
        Some(ranges) => {
            let s = |f: u64| frame_to_sample(f, sr, item.fps_num, item.fps_den) as i64;
            let k = ranges.len();
            let mut fc = format!("[0:a:{}]{align}", item.stream);
            if k > 1 {
                fc.push_str(&format!(",asplit={k}"));
                for i in 0..k {
                    fc.push_str(&format!("[i{i}]"));
                }
                fc.push(';');
            } else {
                fc.push_str("[i0];");
            }
            for (i, [x, y]) in ranges.iter().enumerate() {
                let (start, end) = (s(*x), s(*y).max(s(*x) + 1));
                // Each range is exactly its length: atrim cuts it, apad fills it if the stream ends early.
                fc.push_str(&format!("[i{i}]atrim=start_sample={}:end_sample={},asetpts=PTS-STARTPTS,apad=whole_len={}[o{i}];", start + v0, end + v0, end - start));
            }
            for i in 0..k {
                fc.push_str(&format!("[o{i}]"));
            }
            fc.push_str(&format!("concat=n={k}:v=0:a=1[out]"));
            a.extend(["-filter_complex".into(), fc, "-map".into(), "[out]".into()]);
        }
    }
    a.extend(["-c:a".into(), "pcm_s24le".into(), "-rf64".into(), "auto".into(), "-f".into(), "wav".into(), out.display().to_string()]);
    a
}

/// FFmpeg's arguments for several whole-stream WAVs of one recording in one run: the recording is read once, and each
/// stream goes to its own WAV, aligned exactly as `ffmpeg_args` does.
pub fn group_args(src: &Path, outs: &[(&WavItem, &StreamInfo, &Path)]) -> Vec<String> {
    let mut a: Vec<String> = vec!["-y".into(), "-nostdin".into(), "-copyts".into(), "-i".into(), src.display().to_string()];
    for (item, info, out) in outs {
        let v0 = ((info.video_start_ms / 1000.0) * info.sample_rate as f64).round() as i64;
        a.extend(["-map".into(), format!("0:a:{}", item.stream), "-af".into(), align_chain(item, v0)]);
        a.extend(["-c:a".into(), "pcm_s24le".into(), "-rf64".into(), "auto".into(), "-f".into(), "wav".into(), out.display().to_string()]);
    }
    a
}

pub(crate) fn part_path(dir: &Path, name: &str) -> PathBuf {
    let stem = name.strip_suffix(".wav").or_else(|| name.strip_suffix(".WAV")).unwrap_or(name);
    dir.join(format!("{stem}.{}", paths::PARTIAL_WAV_EXT))
}

/// A WAV ready to write: the recording found on disk.
#[derive(Clone, Debug)]
pub struct Source {
    pub item: WavItem,
    pub path: PathBuf,
}

/// Bytes the WAVs still to write need, and the free space where they go (for the dialog and the check before
/// starting). Reused WAVs count nothing.
pub fn space_needed(tools: &Tools, out_dir: &Path, sources: &[Source]) -> (u64, u64) {
    let record = load_record(out_dir);
    let need = sources
        .iter()
        .filter(|s| reusable(&record, out_dir, s).is_none())
        .filter_map(|s| stream_info(tools, &s.path, s.item.stream).ok().map(|i| out_info(&s.item, i)).map(|i| wav_bytes(samples_of(&s.item, &i), i.channels)))
        .sum();
    let free = cache::free_space(if out_dir.exists() { out_dir } else { out_dir.parent().unwrap_or(out_dir) });
    (need, free)
}

/// The record entry, when the WAV on disk is still exactly what this item asks for.
fn reusable<'a>(record: &'a Record, dir: &Path, s: &Source) -> Option<&'a Made> {
    let m = record.wavs.get(&s.item.file_name)?;
    let src = std::fs::metadata(&s.path).ok()?;
    let wav = std::fs::metadata(dir.join(&s.item.file_name)).ok()?;
    let fps = if s.item.frames.is_some() { [s.item.fps_num, s.item.fps_den] } else { [0, 0] };
    (m.source == s.path.display().to_string()
        && m.source_size == src.len()
        && m.source_mtime_ms == mtime_ms(&src)
        && m.stream == s.item.stream
        && m.frames == s.item.frames
        && m.fps == fps
        && m.channel == s.item.channel
        && m.wav_bytes == wav.len()
        && m.wav_mtime_ms == mtime_ms(&wav))
    .then_some(m)
}

/// True when `dest` is a WAV this folder's record says Eclipse Slash wrote (unchanged since), so it may be replaced.
fn ours(record: &Record, dest: &Path, name: &str) -> bool {
    match (record.wavs.get(name), std::fs::metadata(dest)) {
        (Some(m), Ok(md)) => m.wav_bytes == md.len() && m.wav_mtime_ms == mtime_ms(&md),
        _ => false,
    }
}

/// Music Board's rendered track is kept in the same record, under what decided its sound (`id`) instead of a stream.
/// The size of the WAV from last time, when it is still there and still that music.
pub(crate) fn made_before(dir: &Path, name: &str, id: &str) -> Option<u64> {
    let r = load_record(dir);
    (ours(&r, &dir.join(name), name) && r.wavs[name].source == id).then(|| r.wavs[name].wav_bytes)
}

/// Whether Eclipse Slash wrote the file that is there now (so it may be replaced).
pub(crate) fn made_here(dir: &Path, name: &str) -> bool {
    ours(&load_record(dir), &dir.join(name), name)
}

/// Adds a finished WAV to the folder's record; its size in bytes.
pub(crate) fn note_made(dir: &Path, name: &str, id: &str, channels: u32, sample_rate: u32) -> std::io::Result<u64> {
    let md = std::fs::metadata(dir.join(name))?;
    let mut r = load_record(dir);
    r.wavs.insert(name.to_string(), Made { source: id.to_string(), source_size: 0, source_mtime_ms: 0, stream: 0, frames: None, fps: [0, 0], channel: None, wav_bytes: md.len(), wav_mtime_ms: mtime_ms(&md), channels, sample_rate });
    paths::write_atomic(&dir.join(RECORD_FILE), &serde_json::to_vec_pretty(&r)?)?;
    Ok(md.len())
}

/// Writes every WAV (the job and the tests). Progress goes 0 → 1 across all of them.
pub fn extract(tools: &Tools, out_dir: &Path, sources: &[Source], cancel: &Cancel, progress: &dyn Fn(f64)) -> Result<WavReport, RunError> {
    let fail = |m: String| RunError::Failed(m);
    for s in sources {
        if !valid_name(&s.item.file_name) {
            return Err(fail(format!("\"{}\" isn't a WAV name Eclipse Slash can use.", s.item.file_name)));
        }
    }
    std::fs::create_dir_all(out_dir).map_err(|e| fail(format!("Couldn't make the folder {}: {e}", out_dir.display())))?;
    let mut record = load_record(out_dir);

    // Decide per item: reuse, skip (with the reason), or write.
    struct Todo {
        i: usize,
        info: StreamInfo,
        part: PathBuf,
        dest: PathBuf,
        replace: bool,
    }
    let mut results: Vec<WavResult> = Vec::new();
    let mut todo: Vec<Todo> = Vec::new();
    for (i, s) in sources.iter().enumerate() {
        let dest = out_dir.join(&s.item.file_name);
        let mut r = WavResult { file_name: s.item.file_name.clone(), path: dest.clone(), written: false, reused: false, bytes: 0, channels: 0, sample_rate: 0, skipped: None };
        if let Some(m) = reusable(&record, out_dir, s) {
            r.reused = true;
            r.bytes = m.wav_bytes;
            r.channels = m.channels;
            r.sample_rate = m.sample_rate;
        } else if !s.path.exists() {
            r.skipped = Some(format!("The recording is offline: {}", s.path.display()));
        } else if let Err(e) = crate::export::guard_output(&dest).or_else(|e| if ours(&record, &dest, &s.item.file_name) { Ok(()) } else { Err(e) }) {
            r.skipped = Some(if dest.exists() { format!("{} is already in the folder and Eclipse Slash didn't make it, so it was left alone. Move or rename it and export again.", s.item.file_name) } else { e });
        } else {
            match stream_info(tools, &s.path, s.item.stream) {
                Ok(info) if s.item.channel.is_some_and(|c| c >= info.channels) => {
                    r.skipped = Some(format!("Audio track {} of {} has no channel {}.", s.item.stream + 1, s.path.display(), s.item.channel.unwrap_or(0) + 1));
                }
                Ok(info) => {
                    let info = out_info(&s.item, info);
                    r.channels = info.channels;
                    r.sample_rate = info.sample_rate;
                    todo.push(Todo { i, info, part: part_path(out_dir, &s.item.file_name), replace: dest.exists(), dest });
                }
                Err(e) => r.skipped = Some(format!("Couldn't read audio track {} of {}: {e}", s.item.stream + 1, s.path.display())),
            }
        }
        results.push(r);
    }

    // Enough room for everything still to write?
    let need: u64 = todo.iter().map(|t| wav_bytes(samples_of(&sources[t.i].item, &t.info), t.info.channels)).sum();
    if let Some(m) = space_problem(need, cache::free_space(out_dir)) {
        return Err(fail(m));
    }

    // Write each one to its temp name. Whole streams of one recording go in one FFmpeg run (the recording, mostly
    // video, is read once); "only the parts I used" runs one WAV at a time. If a shared run fails, each of its WAVs
    // is tried on its own, so one track FFmpeg can't decode is skipped (and said) without losing the others.
    // Cancel stops everything.
    let secs_of = |k: usize| samples_of(&sources[todo[k].i].item, &todo[k].info).max(1) as f64 / todo[k].info.sample_rate as f64;
    let mut runs: Vec<Vec<usize>> = Vec::new();
    let mut by_src: BTreeMap<PathBuf, usize> = BTreeMap::new();
    for (k, t) in todo.iter().enumerate() {
        let s = &sources[t.i];
        if s.item.frames.as_ref().is_some_and(|r| !r.is_empty()) {
            runs.push(vec![k]);
        } else if let Some(&r) = by_src.get(&s.path) {
            runs[r].push(k);
        } else {
            by_src.insert(s.path.clone(), runs.len());
            runs.push(vec![k]);
        }
    }
    let run_secs = |run: &[usize]| run.iter().map(|&k| secs_of(k)).fold(0.0, f64::max);
    let total: f64 = runs.iter().map(|r| run_secs(r)).sum::<f64>().max(1e-9);
    let mut done_s = 0.0;
    let mut finished: Vec<usize> = Vec::new();
    let discard_all = |todo: &[Todo]| todo.iter().for_each(|t| paths::discard_partial(&t.part));
    let args_for = |run: &[usize]| {
        let t = &todo[run[0]];
        let s = &sources[t.i];
        if run.len() == 1 {
            ffmpeg_args(&s.path, &s.item, &t.info, &t.part)
        } else {
            group_args(&s.path, &run.iter().map(|&k| (&sources[todo[k].i].item, &todo[k].info, todo[k].part.as_path())).collect::<Vec<_>>())
        }
    };
    let skip_reason = |k: usize, e: &str| {
        let s = &sources[todo[k].i];
        format!("FFmpeg couldn't read audio track {} of {}: {}", s.item.stream + 1, s.path.display(), e.lines().next().unwrap_or(""))
    };
    for run in &runs {
        run.iter().for_each(|&k| paths::discard_partial(&todo[k].part));
        let secs = run_secs(run);
        let v0 = todo[run[0]].info.video_start_ms.max(0.0);
        let at = done_s;
        match run_with_progress(tools, &args_for(run), cancel, |ms| progress((at + ((ms - v0) / 1000.0).clamp(0.0, secs)) / total)) {
            Ok(()) => finished.extend(run),
            Err(RunError::Cancelled) => {
                discard_all(&todo);
                return Err(RunError::Cancelled);
            }
            Err(RunError::Failed(e)) => {
                run.iter().for_each(|&k| paths::discard_partial(&todo[k].part));
                if run.len() == 1 {
                    results[todo[run[0]].i].skipped = Some(skip_reason(run[0], &e));
                } else {
                    for &k in run {
                        match run_with_progress(tools, &args_for(&[k]), cancel, |_| {}) {
                            Ok(()) => finished.push(k),
                            Err(RunError::Cancelled) => {
                                discard_all(&todo);
                                return Err(RunError::Cancelled);
                            }
                            Err(RunError::Failed(e)) => {
                                paths::discard_partial(&todo[k].part);
                                results[todo[k].i].skipped = Some(skip_reason(k, &e));
                            }
                        }
                    }
                }
            }
        }
        done_s += secs;
        progress(done_s / total);
    }
    if cancel.is_set() {
        discard_all(&todo);
        return Err(RunError::Cancelled);
    }

    // All written: move them into place together, then update the record.
    for &k in &finished {
        let t = &todo[k];
        let s = &sources[t.i];
        let moved = if t.replace { paths::replace_own_export(&t.part, &t.dest) } else { paths::rename_no_clobber(&t.part, &t.dest) };
        if let Err(e) = moved {
            paths::discard_partial(&t.part);
            results[t.i].skipped = Some(format!("Couldn't put {} in place: {e}", s.item.file_name));
            continue;
        }
        let (Ok(src), Ok(wav)) = (std::fs::metadata(&s.path), std::fs::metadata(&t.dest)) else { continue };
        let fps = if s.item.frames.is_some() { [s.item.fps_num, s.item.fps_den] } else { [0, 0] };
        record.wavs.insert(
            s.item.file_name.clone(),
            Made {
                source: s.path.display().to_string(),
                source_size: src.len(),
                source_mtime_ms: mtime_ms(&src),
                stream: s.item.stream,
                frames: s.item.frames.clone(),
                fps,
                channel: s.item.channel,
                wav_bytes: wav.len(),
                wav_mtime_ms: mtime_ms(&wav),
                channels: t.info.channels,
                sample_rate: t.info.sample_rate,
            },
        );
        let r = &mut results[t.i];
        r.written = true;
        r.bytes = wav.len();
    }
    let text = serde_json::to_string_pretty(&record).map_err(|e| fail(e.to_string()))?;
    paths::write_atomic(&out_dir.join(RECORD_FILE), text.as_bytes()).map_err(|e| fail(format!("Couldn't save the WAV list: {e}")))?;
    progress(1.0);
    Ok(WavReport { out_dir: out_dir.to_path_buf(), items: results })
}

/// The plain-English refusal when `need` bytes (plus the spare room) don't fit in `free`.
pub fn space_problem(need: u64, free: u64) -> Option<String> {
    (need > 0 && need + SPARE_BYTES > free).then(|| {
        format!(
            "Not enough space for the separate tracks: they need {}, and the drive has {} free. Pick another export folder, free some space, or turn on \"Only the parts I used\".",
            gb(need + SPARE_BYTES),
            gb(free)
        )
    })
}

pub(crate) fn gb(b: u64) -> String {
    if b >= 1_000_000_000 {
        format!("{:.1} GB", b as f64 / 1e9)
    } else {
        format!("{} MB", (b as f64 / 1e6).ceil() as u64)
    }
}

/// Finds each recording by its cache key (an offline or unknown recording is skipped and said).
pub fn resolve(items: &[WavItem]) -> Vec<Source> {
    items
        .iter()
        .map(|it| Source { item: it.clone(), path: cache::load(&it.key).map(|e| e.path).unwrap_or_else(|| PathBuf::from(format!("(recording {} not in the cache)", it.key))) })
        .collect()
}

/// The queued job: writes the WAVs and leaves the report (JSON) as the job's result.
pub fn run(tools: &Tools, job: &crate::media::jobs::Job, ctx: &crate::media::jobs::Ctx) -> Result<(), RunError> {
    let p: WavParams = serde_json::from_value(job.params.clone()).map_err(|e| RunError::Failed(format!("Bad separate-tracks request: {e}")))?;
    let report = extract(tools, &p.out_dir, &resolve(&p.items), &ctx.cancel, &|f| ctx.progress(f))?;
    ctx.set_result(serde_json::to_string(&report).map_err(|e| RunError::Failed(e.to_string()))?);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_boundaries_are_exact_samples() {
        assert_eq!(frame_to_sample(1, 48000, 60, 1), 800);
        assert_eq!(frame_to_sample(120, 48000, 60, 1), 96000);
        // 59.94: 800.8 samples a frame, rounded at each boundary, never drifting.
        assert_eq!(frame_to_sample(1, 48000, 60000, 1001), 801);
        assert_eq!(frame_to_sample(5, 48000, 60000, 1001), 4004);
        assert_eq!(frame_to_sample(216_000 * 6, 48000, 60000, 1001), 1_037_836_800);
    }

    #[test]
    fn space_check_says_what_is_needed() {
        assert_eq!(space_problem(0, 0), None, "nothing to write needs no room");
        assert_eq!(space_problem(1_000_000_000, 2_000_000_000), None);
        let m = space_problem(3_400_000_000, 2_000_000_000).unwrap();
        assert!(m.contains("need 3.7 GB") && m.contains("2.0 GB free") && m.contains("Only the parts I used"), "{m}");
        // 1 hour of 48 kHz stereo at 24-bit is about 1 GB.
        assert_eq!(wav_bytes(3600 * 48000, 2), 1_036_804_096);
    }

    #[test]
    fn names_are_plain_wavs() {
        assert!(valid_name("Session 3_A2_Mic.wav"));
        for bad in ["", "a.mp4", "../a.wav", "a/b.wav", "C:a.wav", ".hidden.wav", "x.firefight-part.wav", "a..b.wav"] {
            assert!(!valid_name(bad), "{bad}");
        }
    }

    #[test]
    fn args_keep_the_file_timeline_and_the_stream_format() {
        let item = WavItem { key: "k".into(), stream: 2, file_name: "r_A3_Game.wav".into(), frames: None, fps_num: 60, fps_den: 1, channel: None };
        let info = StreamInfo { channels: 2, sample_rate: 48000, duration_ms: 1000.0, video_start_ms: 0.0 };
        let a = ffmpeg_args(Path::new("rec.mkv"), &item, &info, Path::new("o.wav")).join(" ");
        let item1 = WavItem { stream: 0, ..item.clone() };
        let g = group_args(Path::new("rec.mkv"), &[(&item1, &info, Path::new("a.wav")), (&item, &info, Path::new("c.wav"))]).join(" ");
        assert_eq!(g, "-y -nostdin -copyts -i rec.mkv -map 0:a:0 -af aresample=first_pts=0 -c:a pcm_s24le -rf64 auto -f wav a.wav -map 0:a:2 -af aresample=first_pts=0 -c:a pcm_s24le -rf64 auto -f wav c.wav", "one read of the recording, one WAV per stream");
        assert!(a.contains("-copyts -i rec.mkv"));
        assert!(a.contains("-map 0:a:2 -af aresample=first_pts=0"));
        assert!(a.contains("-c:a pcm_s24le -rf64 auto -f wav o.wav"));
        assert!(!a.contains("-ar ") && !a.contains("-ac "), "no resampling, no channel change");
        let ranged = WavItem { frames: Some(vec![[0, 60], [120, 180]]), ..item };
        let b = ffmpeg_args(Path::new("rec.mkv"), &ranged, &StreamInfo { video_start_ms: 10.0, ..info }, Path::new("o.wav")).join(" ");
        assert!(b.contains("[0:a:2]aresample=first_pts=480,asplit=2[i0][i1];"), "{b}");
        assert!(b.contains("[i0]atrim=start_sample=480:end_sample=48480,asetpts=PTS-STARTPTS,apad=whole_len=48000[o0];"), "{b}");
        assert!(b.contains("[i1]atrim=start_sample=96480:end_sample=144480"), "{b}");
        assert!(b.contains("[o0][o1]concat=n=2:v=0:a=1[out]"), "{b}");
        let right = WavItem { channel: Some(1), frames: None, ..item1.clone() };
        let r = ffmpeg_args(Path::new("rec.mkv"), &right, &info, Path::new("r.wav")).join(" ");
        assert!(r.contains("-map 0:a:0 -af aresample=first_pts=0,pan=mono|c0=c1 "), "the right channel alone: {r}");
        assert_eq!(out_info(&right, info.clone()).channels, 1);
    }
}
