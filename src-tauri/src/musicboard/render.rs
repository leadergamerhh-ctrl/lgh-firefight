//! Music Board export: the whole Music track as one WAV (pieces, 10 ms crossfades, fades, clip levels and the dips
//! under his voice), exactly what the preview plays. The songs are only read. The WAV goes into the export's own
//! `<project>_audio` folder by the same rules as Separate tracks: written under a temporary name, moved into place
//! when it is whole, and only ever replacing a WAV that folder's record says Eclipse Slash made.
use crate::ffmpeg::{command, Cancel, RunError, Tools};
use crate::{media::cache, paths, septracks};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdout, Stdio};

const RATE: f64 = 48_000.0;
/// Same length as `XFADE_MS` in mix.ts.
const XFADE_MS: f64 = 10.0;
const BLOCK: usize = 48_000;

/// Part of a song on the timeline (mix.ts's `MixSeg`, with the file it reads).
#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Seg {
    pub path: PathBuf,
    pub song_ms: f64,
    pub at_ms: f64,
    pub len_ms: f64,
    pub gain_db: f64,
    pub fade_in_ms: f64,
    pub fade_out_ms: f64,
    pub x_in: bool,
    pub x_out: bool,
}

#[derive(Deserialize, Serialize, Clone, Copy, Debug)]
pub struct Duck {
    pub ms: f64,
    pub db: f64,
}

/// What to render: `segs` and `duck` are in timeline ms; the WAV's first sample is at `start_ms`.
#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Spec {
    pub start_ms: f64,
    pub len_ms: f64,
    pub segs: Vec<Seg>,
    #[serde(default)]
    pub duck: Vec<Duck>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WavJob {
    pub out_dir: PathBuf,
    pub file_name: String,
    pub music: Spec,
}

fn lin(db: f64) -> f64 {
    10f64.powf(db / 20.0)
}

/// The level `t` ms into a segment, without its own gain (mix.ts `segLevel`).
fn level(s: &Seg, t: f64) -> f64 {
    if t < 0.0 || t > s.len_ms {
        return 0.0;
    }
    let bend = |x: f64| (x / XFADE_MS * std::f64::consts::FRAC_PI_2).sin();
    let mut v = 1.0;
    if s.x_in && t < XFADE_MS {
        v *= bend(t);
    } else if s.fade_in_ms > 0.0 && t < s.fade_in_ms {
        v *= t / s.fade_in_ms;
    }
    let left = s.len_ms - t;
    if s.x_out && left < XFADE_MS {
        v *= bend(left);
    } else if s.fade_out_ms > 0.0 && left < s.fade_out_ms {
        v *= left / s.fade_out_ms;
    }
    v
}

/// Walks the dips in time order (duck.ts `duckAt`, straight lines in dB).
struct Dips<'a> {
    pts: &'a [Duck],
    i: usize,
}
impl Dips<'_> {
    fn gain(&mut self, ms: f64) -> f64 {
        let p = self.pts;
        if p.is_empty() {
            return 1.0;
        }
        while self.i < p.len() && p[self.i].ms < ms {
            self.i += 1;
        }
        let db = if self.i == 0 {
            p[0].db
        } else if self.i == p.len() {
            p[p.len() - 1].db
        } else {
            let (a, b) = (p[self.i - 1], p[self.i]);
            a.db + (b.db - a.db) * (ms - a.ms) / (b.ms - a.ms).max(1e-9)
        };
        if db == 0.0 {
            1.0
        } else {
            lin(db)
        }
    }
}

/// A song being read from one point on, as 48 kHz stereo floats.
struct Reader {
    child: Child,
    out: ChildStdout,
    buf: Vec<u8>,
    name: String,
}
impl Reader {
    fn open(tools: &Tools, s: &Seg, from: u64, n: u64) -> Result<Reader, RunError> {
        let name = s.path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if !s.path.exists() {
            return Err(RunError::Failed(format!("Music file is offline: {}", s.path.display())));
        }
        // From sample 0 of the decoded song, like the analysis and the preview, so all three agree to the sample.
        let mut child = command(&tools.ffmpeg)
            .args(["-hide_banner", "-nostats", "-loglevel", "error", "-i"])
            .arg(&s.path)
            .args(["-vn", "-map", "0:a:0", "-af", &format!("aresample=48000,atrim=start_sample={from}:end_sample={}", from + n), "-ac", "2", "-f", "f32le", "pipe:1"])
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| RunError::Failed(format!("FFmpeg could not start: {e}")))?;
        let out = child.stdout.take().ok_or_else(|| RunError::Failed("FFmpeg could not start".into()))?;
        Ok(Reader { child, out, buf: vec![], name })
    }
    /// The next `n` stereo samples; silence once the song has ended.
    fn next(&mut self, n: usize) -> Result<&[u8], RunError> {
        self.buf.clear();
        self.buf.resize(n * 8, 0);
        let mut got = 0;
        while got < self.buf.len() {
            match self.out.read(&mut self.buf[got..]) {
                Ok(0) => break,
                Ok(k) => got += k,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(e) => return Err(RunError::Failed(format!("Couldn't read {}: {e}", self.name))),
            }
        }
        // Ended early: fine at the end of a song, not when the file couldn't be decoded.
        if got < self.buf.len() && !self.child.wait().map(|s| s.success()).unwrap_or(false) {
            return Err(RunError::Failed(format!("Can't play this file: {}", self.name)));
        }
        Ok(&self.buf)
    }
}
impl Drop for Reader {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Mixes the spec a second at a time and hands each block (48 kHz stereo, interleaved) to `sink`.
pub fn mix(tools: &Tools, spec: &Spec, cancel: &Cancel, progress: &dyn Fn(f64), mut sink: impl FnMut(&[f32]) -> Result<(), RunError>) -> Result<(), RunError> {
    let at = |ms: f64| (ms * RATE / 1000.0).round() as i64;
    let total = at(spec.len_ms).max(1);
    let zero = at(spec.start_ms);
    struct Part<'a> {
        s: &'a Seg,
        /// Samples in the WAV.
        from: i64,
        to: i64,
        song: i64,
        gain: f64,
        read: Option<Reader>,
    }
    let mut parts: Vec<Part> = spec
        .segs
        .iter()
        .filter_map(|s| {
            let a = at(s.at_ms) - zero;
            let (from, to) = (a.max(0), (at(s.at_ms + s.len_ms) - zero).min(total));
            // `from - a`: samples of this piece that fall before the WAV starts.
            (to > from).then(|| Part { s, from, to, song: at(s.song_ms) + from - a, gain: lin(s.gain_db), read: None })
        })
        .collect();
    let mut dips = Dips { pts: &spec.duck, i: 0 };
    let mut out = vec![0f32; BLOCK * 2];
    let mut duck = vec![1f64; BLOCK];
    let mut t = 0i64;
    while t < total {
        if cancel.is_set() {
            return Err(RunError::Cancelled);
        }
        let n = (total - t).min(BLOCK as i64) as usize;
        out[..n * 2].fill(0.0);
        for (i, d) in duck[..n].iter_mut().enumerate() {
            *d = dips.gain((zero + t + i as i64) as f64 * 1000.0 / RATE);
        }
        for p in parts.iter_mut() {
            let (a, b) = (p.from.max(t), p.to.min(t + n as i64));
            if b <= a {
                continue;
            }
            if p.read.is_none() {
                p.read = Some(Reader::open(tools, p.s, p.song.max(0) as u64, (p.to - p.from) as u64)?);
            }
            let Some(r) = p.read.as_mut() else { continue };
            let pcm = r.next((b - a) as usize)?;
            for (k, x) in pcm.chunks_exact(8).enumerate() {
                let i = (a - t) as usize + k;
                let ms = (zero + a + k as i64) as f64 * 1000.0 / RATE - p.s.at_ms;
                let g = (p.gain * level(p.s, ms) * duck[i]) as f32;
                out[i * 2] += f32::from_le_bytes([x[0], x[1], x[2], x[3]]) * g;
                out[i * 2 + 1] += f32::from_le_bytes([x[4], x[5], x[6], x[7]]) * g;
            }
            if b == p.to {
                p.read = None;
            }
        }
        sink(&out[..n * 2])?;
        t += n as i64;
        progress(t as f64 / total as f64);
    }
    Ok(())
}

/// Mixes into a 24-bit WAV at `out` (a new file; FFmpeg writes it, as RF64 when it is over 4 GB).
fn to_wav(tools: &Tools, spec: &Spec, out: &Path, cancel: &Cancel, progress: &dyn Fn(f64)) -> Result<(), RunError> {
    let mut enc = command(&tools.ffmpeg)
        .args(["-hide_banner", "-nostats", "-loglevel", "error", "-n", "-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "pipe:0", "-c:a", "pcm_s24le", "-rf64", "auto", "-f", "wav"])
        .arg(out)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| RunError::Failed(format!("FFmpeg could not start: {e}")))?;
    let mut pipe = enc.stdin.take();
    let mut bytes: Vec<u8> = Vec::with_capacity(BLOCK * 8);
    let r = mix(tools, spec, cancel, progress, |pcm| {
        bytes.clear();
        bytes.extend(pcm.iter().flat_map(|x| x.to_le_bytes()));
        pipe.as_mut().map_or(Ok(()), |p| p.write_all(&bytes)).map_err(|e| RunError::Failed(format!("Couldn't write the music WAV: {e}")))
    });
    drop(pipe);
    if r.is_err() {
        let _ = enc.kill();
    }
    let done = enc.wait_with_output().map_err(|e| RunError::Failed(e.to_string()))?;
    match r {
        // The pipe broke because FFmpeg stopped: what it said is the real reason.
        Err(RunError::Failed(m)) if !done.stderr.is_empty() => Err(RunError::Failed(format!("{m}\n{}", String::from_utf8_lossy(&done.stderr).trim()))),
        Err(e) => Err(e),
        Ok(()) if done.status.success() => Ok(()),
        Ok(()) => Err(RunError::Failed(format!("Couldn't write the music WAV: {}", String::from_utf8_lossy(&done.stderr).trim()))),
    }
}

/// Changes when anything that decides the sound changes: the mix itself, or one of the song files.
fn fingerprint(spec: &Spec) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(serde_json::to_vec(spec).unwrap_or_default());
    for s in &spec.segs {
        if let Ok(m) = std::fs::metadata(&s.path) {
            h.update(format!("{}:{}", m.len(), septracks::mtime_ms(&m)));
        }
    }
    format!("music-board:{:x}", h.finalize())
}

/// Writes the WAV into the export folder, or keeps the one from last time when it is still the same music.
pub fn render(tools: &Tools, j: &WavJob, cancel: &Cancel, progress: &dyn Fn(f64)) -> Result<septracks::WavReport, RunError> {
    let fail = RunError::Failed;
    if !septracks::valid_name(&j.file_name) {
        return Err(fail(format!("\"{}\" isn't a WAV name Eclipse Slash can use.", j.file_name)));
    }
    if let Some(s) = j.music.segs.iter().find(|s| !s.path.exists()) {
        return Err(fail(format!("Music file is offline: {}", s.path.display())));
    }
    let dest = j.out_dir.join(&j.file_name);
    let id = fingerprint(&j.music);
    let result = |written: bool, bytes: u64| septracks::WavReport {
        out_dir: j.out_dir.clone(),
        items: vec![septracks::WavResult { file_name: j.file_name.clone(), path: dest.clone(), written, reused: !written, bytes, channels: 2, sample_rate: RATE as u32, skipped: None }],
    };
    if let Some(bytes) = septracks::made_before(&j.out_dir, &j.file_name, &id) {
        progress(1.0);
        return Ok(result(false, bytes));
    }
    let replace = dest.exists();
    if replace && !septracks::made_here(&j.out_dir, &j.file_name) {
        return Err(fail(format!("{} is already in the folder and Eclipse Slash didn't make it, so it was left alone. Move or rename it and export again.", j.file_name)));
    }
    std::fs::create_dir_all(&j.out_dir).map_err(|e| fail(format!("Couldn't make the folder {}: {e}", j.out_dir.display())))?;
    let need = septracks::wav_bytes((j.music.len_ms * RATE / 1000.0) as u64, 2);
    let free = cache::free_space(&j.out_dir);
    if need + septracks::SPARE_BYTES > free {
        return Err(fail(format!("Not enough space for the music WAV: it needs {}, and the drive has {} free. Pick another export folder or free some space. Nothing was written.", septracks::gb(need + septracks::SPARE_BYTES), septracks::gb(free))));
    }
    let part = septracks::part_path(&j.out_dir, &j.file_name);
    // A leftover from a crash (always our own temporary name).
    paths::discard_partial(&part);
    if let Err(e) = to_wav(tools, &j.music, &part, cancel, progress) {
        paths::discard_partial(&part);
        return Err(e);
    }
    let moved = if replace { paths::replace_own_export(&part, &dest) } else { paths::rename_no_clobber(&part, &dest) };
    if let Err(e) = moved {
        paths::discard_partial(&part);
        return Err(fail(format!("Couldn't put {} in place: {e}", j.file_name)));
    }
    let bytes = septracks::note_made(&j.out_dir, &j.file_name, &id, 2, RATE as u32).map_err(|e| fail(format!("Couldn't save the WAV list: {e}")))?;
    Ok(result(true, bytes))
}

/// The queued job: leaves the same report as Separate tracks.
pub fn run(tools: &Tools, job: &crate::media::jobs::Job, ctx: &crate::media::jobs::Ctx) -> Result<(), RunError> {
    let j: WavJob = serde_json::from_value(job.params.clone()).map_err(|e| RunError::Failed(format!("Bad music request: {e}")))?;
    let r = render(tools, &j, &ctx.cancel, &|f| ctx.progress(f))?;
    ctx.set_result(serde_json::to_string(&r).map_err(|e| RunError::Failed(e.to_string()))?);
    Ok(())
}

/// The Music track as a temporary WAV in the cache, for the quick render.
pub fn to_cache(tools: &Tools, spec: &Spec, dir: &Path, cancel: &Cancel) -> Result<PathBuf, RunError> {
    let out = dir.join("music.wav");
    to_wav(tools, spec, &out, cancel, &|_| {})?;
    Ok(out)
}
