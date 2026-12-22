//! The elim sound finder. Hayden points at one to three elims; a short fingerprint of the sound on his game track is
//! kept in app data (per game, not per project), and every game track is searched for it on this PC. What it finds is
//! only ever a "possible elim": the page asks Hayden about each one, and nothing here claims more.
//!
//! The fingerprint is a small log spectrogram (48 bands, 100 frames per second, 400 ms) with the broadband part taken
//! out: a confirm sound is tonal, a gunshot is not, so the tones still match when shots go off on top of them.
//! Read-only: the only files written are `elim-sounds.json` in app data and `elims.json` in the recording's cache.
use crate::ffmpeg::{command, Cancel, RunError, Tools};
use crate::media::cache;
use crate::media::jobs::Ctx;
use crate::paths;
use realfft::RealFftPlanner;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;

pub const SR: usize = 16_000;
const HOP: usize = 160;
const WIN: usize = 512;
pub const BANDS: usize = 48;
const LEN: usize = 40;
/// Frames remembered before each match, to find where the sound really starts.
const PRE: usize = 24;
const LO_HZ: f32 = 350.0;
const HI_HZ: f32 = 7200.0;
/// Changes when the fingerprint or the matching changes, so cached results are made again.
const ALGO: u32 = 2;
/// Everything at or above this is kept in the cache; the page applies Fewer / Normal / More.
pub const KEEP: f32 = 0.45;
/// Two matches closer than this are one sound.
const APART: usize = 70;
const MAX_SOUNDS: usize = 8;
const MAX_NOT: usize = 24;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sound {
    pub id: String,
    pub name: String,
    pub media_key: String,
    pub src_ms: f64,
    pub at: u64,
    /// LEN × BANDS, normalised.
    pub print: Vec<f32>,
    /// 16 kHz mono 16-bit samples of the sound, so it can be played in Settings.
    #[serde(default)]
    pub pcm: Vec<i16>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Book {
    pub game: String,
    pub sounds: Vec<Sound>,
    /// Fingerprints of matches he turned down.
    pub not_elims: Vec<Vec<f32>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookView {
    pub game: String,
    pub sounds: Vec<serde_json::Value>,
    pub not_elims: usize,
    pub version: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Match {
    pub ms: f64,
    pub score: f32,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub version: String,
    pub track: usize,
    pub found: Vec<Match>,
}

fn book_path() -> PathBuf {
    paths::root().join("elim-sounds.json")
}

pub fn book() -> Book {
    let mut b: Book = std::fs::read(book_path()).ok().and_then(|x| serde_json::from_slice(&x).ok()).unwrap_or_default();
    if b.game.is_empty() {
        b.game = "Fortnite".into();
    }
    b.sounds.retain(|s| s.print.len() == LEN * BANDS);
    b.not_elims.retain(|p| p.len() == LEN * BANDS);
    b
}

fn save(b: &Book) -> Result<(), String> {
    paths::write_atomic(&book_path(), &serde_json::to_vec(b).map_err(|e| e.to_string())?).map_err(|e| format!("Couldn't save the elim sound: {e}"))
}

pub fn version(b: &Book) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    ALGO.hash(&mut h);
    for s in &b.sounds {
        s.id.hash(&mut h);
    }
    for p in &b.not_elims {
        for v in p.iter().step_by(7) {
            ((v * 1e4) as i32).hash(&mut h);
        }
    }
    format!("{:016x}", h.finish())
}

pub fn view() -> BookView {
    let b = book();
    BookView {
        version: version(&b),
        sounds: b.sounds.iter().map(|s| serde_json::json!({ "id": s.id, "name": s.name, "mediaKey": s.media_key, "srcMs": s.src_ms, "at": s.at })).collect(),
        not_elims: b.not_elims.len(),
        game: b.game,
    }
}

/// Streaming fingerprint frames: feed 16 kHz samples, get one 48-band frame per 10 ms.
pub struct Printer {
    fft: std::sync::Arc<dyn realfft::RealToComplex<f32>>,
    input: Vec<f32>,
    spec: Vec<realfft::num_complex::Complex<f32>>,
    win: Vec<f32>,
    edges: Vec<(usize, usize)>,
    buf: Vec<f32>,
    band: [f32; BANDS],
}

impl Default for Printer {
    fn default() -> Self {
        Self::new()
    }
}

impl Printer {
    pub fn new() -> Self {
        let fft = RealFftPlanner::<f32>::new().plan_fft_forward(WIN);
        let hz = SR as f32 / WIN as f32;
        let at = |i: usize| LO_HZ * (HI_HZ / LO_HZ).powf(i as f32 / BANDS as f32);
        let edges = (0..BANDS)
            .map(|b| {
                let a = (at(b) / hz).round() as usize;
                let z = (at(b + 1) / hz).round() as usize;
                (a, z.max(a + 1).min(WIN / 2))
            })
            .collect();
        Printer { input: fft.make_input_vec(), spec: fft.make_output_vec(), win: (0..WIN).map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / WIN as f32).cos()).collect(), fft, edges, buf: Vec::with_capacity(8192), band: [0.0; BANDS] }
    }

    /// The first frame is centred on sample WIN/2: `frame_ms` gives a frame's time.
    pub fn push(&mut self, x: &[f32], mut out: impl FnMut(&[f32; BANDS])) {
        self.buf.extend_from_slice(x);
        let mut at = 0;
        while at + WIN <= self.buf.len() {
            for i in 0..WIN {
                self.input[i] = self.buf[at + i] * self.win[i];
            }
            let _ = self.fft.process(&mut self.input, &mut self.spec);
            for (b, &(a, z)) in self.edges.iter().enumerate() {
                let mut e = 0.0;
                for c in &self.spec[a..z] {
                    e += c.norm_sqr();
                }
                self.band[b] = (e / (z - a) as f32 + 1e-4).ln();
            }
            // Tones stick out of their neighbours; a shot lifts them all together and mostly cancels.
            let mut tone = [0f32; BANDS];
            for b in 0..BANDS {
                let a = b.saturating_sub(5);
                let z = (b + 6).min(BANDS);
                let mean = self.band[a..z].iter().sum::<f32>() / (z - a) as f32;
                tone[b] = (self.band[b] - mean - 0.25).max(0.0);
            }
            out(&tone);
            at += HOP;
        }
        self.buf.drain(..at);
    }
}

pub fn frame_ms(i: usize) -> f64 {
    (i * HOP + WIN / 2) as f64 / SR as f64 * 1000.0
}

fn norm(v: &[f32]) -> f32 {
    v.iter().map(|x| x * x).sum::<f32>().sqrt()
}

fn normalised(mut v: Vec<f32>) -> Vec<f32> {
    let n = norm(&v).max(1e-6);
    v.iter_mut().for_each(|x| *x /= n);
    v
}

/// Finds the sounds in a stream of frames. Holds LEN frames, so memory stays flat however long the recording is.
pub struct Finder<'a> {
    sounds: Vec<&'a [f32]>,
    /// Quietest a match may be, relative to the taught sound's own strength.
    floor: f32,
    not: Vec<&'a [f32]>,
    ring: Vec<f32>,
    energy: Vec<f32>,
    /// Energy of the last PRE + LEN frames, oldest first.
    past: std::collections::VecDeque<f32>,
    seen: usize,
    best: Option<Best>,
    out: Vec<(usize, Match)>,
    /// For each sound: the energy before and in its clear matches.
    leads: Vec<Vec<Vec<f32>>>,
}

struct Best {
    at: usize,
    score: f32,
    sound: usize,
    past: Vec<f32>,
}

impl<'a> Finder<'a> {
    pub fn new(b: &'a Book) -> Self {
        Finder { sounds: b.sounds.iter().map(|s| s.print.as_slice()).collect(), not: b.not_elims.iter().map(|p| p.as_slice()).collect(), floor: 3.0, ring: vec![0.0; LEN * BANDS * 2], energy: vec![0.0; LEN], past: std::collections::VecDeque::with_capacity(PRE + LEN + 1), seen: 0, best: None, out: Vec::new(), leads: vec![Vec::new(); b.sounds.len()] }
    }

    fn settle(&mut self) {
        if let Some(b) = self.best.take() {
            if b.score >= 0.8 && b.past.len() == PRE + LEN {
                self.leads[b.sound].push(b.past);
            }
            self.out.push((b.sound, Match { ms: frame_ms(b.at), score: (b.score * 1000.0).round() / 1000.0 }));
        }
    }

    /// How much earlier than the learned part a sound starts: what its clear matches have in common just before it.
    /// (He marked it by eye, and other game sounds were around, so the learned part can begin a note late.)
    fn lead_ms(past: &[Vec<f32>]) -> f64 {
        if past.len() < 3 {
            return 0.0;
        }
        let mid = |k: usize| {
            let mut v: Vec<f32> = past.iter().map(|p| p[k]).collect();
            v.sort_by(f32::total_cmp);
            v[v.len() / 2]
        };
        let own = (PRE..PRE + LEN).map(mid).sum::<f32>() / LEN as f32;
        let n = (0..PRE).rev().take_while(|&k| mid(k) > 0.35 * own).count();
        (n * HOP) as f64 / SR as f64 * 1000.0
    }

    pub fn frame(&mut self, f: &[f32; BANDS]) {
        // The ring is written twice, so the last LEN frames are always one straight slice.
        let at = self.seen % LEN;
        self.ring[at * BANDS..(at + 1) * BANDS].copy_from_slice(f);
        self.ring[(at + LEN) * BANDS..(at + LEN + 1) * BANDS].copy_from_slice(f);
        self.energy[at] = f.iter().map(|x| x * x).sum();
        self.past.push_back(self.energy[at]);
        if self.past.len() > PRE + LEN {
            self.past.pop_front();
        }
        self.seen += 1;
        if self.seen < LEN {
            return;
        }
        let first = self.seen - LEN;
        let n = self.energy.iter().sum::<f32>().sqrt();
        if n >= self.floor {
            let from = (self.seen % LEN) * BANDS;
            let w = &self.ring[from..from + LEN * BANDS];
            let dot = |p: &[f32]| w.iter().zip(p).map(|(a, b)| a * b).sum::<f32>() / n;
            let (sound, mut s) = self.sounds.iter().map(|p| dot(p)).enumerate().fold((0, 0.0), |m, x| if x.1 > m.1 { x } else { m });
            if s >= KEEP && !self.not.is_empty() {
                // Closer to something he turned down than to an elim: not one. Nearly as close: less sure.
                let no = self.not.iter().map(|p| dot(p)).fold(0.0, f32::max);
                if no >= s {
                    s = 0.0;
                } else if no > s - 0.12 {
                    s -= 0.12 - (s - no);
                }
            }
            if s >= KEEP {
                let near = self.best.as_ref().filter(|b| first - b.at < APART).map(|b| b.score);
                if near.is_none() {
                    self.settle();
                }
                if near.is_none_or(|b| s > b) {
                    self.best = Some(Best { at: first, score: s, sound, past: self.past.iter().copied().collect() });
                }
                return;
            }
        }
        if self.best.as_ref().is_some_and(|b| first - b.at >= APART) {
            self.settle();
        }
    }

    pub fn finish(mut self) -> Vec<Match> {
        self.settle();
        let lead: Vec<f64> = self.leads.iter().map(|l| Self::lead_ms(l)).collect();
        self.out.into_iter().map(|(i, m)| Match { ms: (m.ms - lead[i]).max(0.0), ..m }).collect()
    }
}

/// Decodes part of an audio file at 16 kHz mono and hands it over in blocks. Memory stays flat.
fn decode(tools: &Tools, file: &Path, from_ms: f64, len_ms: Option<f64>, cancel: &Cancel, mut on: impl FnMut(&[f32]) -> Result<(), RunError>) -> Result<(), RunError> {
    let mut c = command(&tools.ffmpeg);
    c.args(["-hide_banner", "-nostats", "-loglevel", "error"]);
    if from_ms > 0.0 {
        c.args(["-ss", &format!("{:.3}", from_ms / 1000.0)]);
    }
    c.arg("-i").arg(file);
    if let Some(l) = len_ms {
        c.args(["-t", &format!("{:.3}", l / 1000.0)]);
    }
    c.args(["-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "pipe:1"]).stdout(Stdio::piped()).stderr(Stdio::null());
    let mut child = c.spawn().map_err(|e| RunError::Failed(format!("FFmpeg could not start: {e}")))?;
    let mut out = child.stdout.take().unwrap();
    let mut bytes = vec![0u8; 64 * 1024];
    let mut carry: Vec<u8> = Vec::new();
    let mut x: Vec<f32> = Vec::new();
    loop {
        if cancel.is_set() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(RunError::Cancelled);
        }
        let n = out.read(&mut bytes).map_err(|e| RunError::Failed(e.to_string()))?;
        if n == 0 {
            break;
        }
        carry.extend_from_slice(&bytes[..n]);
        let whole = carry.len() / 4 * 4;
        x.clear();
        x.extend(carry[..whole].chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])));
        carry.drain(..whole);
        if let Err(e) = on(&x) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(e);
        }
    }
    let st = child.wait().map_err(|e| RunError::Failed(e.to_string()))?;
    if !st.success() {
        return Err(RunError::Failed("The game track couldn't be read.".into()));
    }
    Ok(())
}

/// The recording's extracted audio track (made by the audio job).
fn track_file(key: &str, track: usize) -> Result<PathBuf, String> {
    let e = cache::load(key).ok_or("This recording isn't in the cache any more.")?;
    let n = e.done.audio.get(track).ok_or("The game track isn't ready yet. Try again when the recording has finished loading.")?;
    let f = cache::dir_for(key).join(n);
    f.exists().then_some(f).ok_or_else(|| "The game track isn't in the cache any more.".to_string())
}

/// The fingerprint around a moment: the 400 ms that sound most like a confirm tone near it.
pub fn print_at(tools: &Tools, file: &Path, ms: f64) -> Result<(Vec<f32>, Vec<i16>, f64), String> {
    let from = (ms - 350.0).max(0.0);
    let mut x: Vec<f32> = Vec::new();
    decode(tools, file, from, Some(1300.0), &Cancel::default(), |b| {
        x.extend_from_slice(b);
        Ok(())
    })
    .map_err(|e| match e {
        RunError::Failed(m) => m,
        RunError::Cancelled => "Cancelled".into(),
    })?;
    let mut fr: Vec<[f32; BANDS]> = Vec::new();
    Printer::new().push(&x, |f| fr.push(*f));
    if fr.len() < LEN {
        return Err("There isn't enough sound there to learn from.".into());
    }
    let e: Vec<f32> = fr.iter().map(|f| f.iter().map(|v| v * v).sum::<f32>()).collect();
    // Start where a lasting tone begins, close to his mark: other game sounds are often right before or after it.
    let mut best = (0usize, f32::MIN);
    for i in 0..=fr.len() - LEN {
        let own = e[i..i + LEN].iter().sum::<f32>() / LEN as f32;
        let before = e[i.saturating_sub(10)..i].iter().sum::<f32>() / i.min(10).max(1) as f32;
        let start = e[i + 1..i + 9].iter().sum::<f32>() / 8.0;
        let off = (from + frame_ms(i) - ms) as f32 / 170.0;
        let s = own.sqrt() * (start / (start + before + 1.0)) * (-0.5 * off * off).exp();
        if s > best.1 {
            best = (i, s);
        }
    }
    let i = best.0;
    let p: Vec<f32> = fr[i..i + LEN].iter().flatten().copied().collect();
    // Gunfire alone reaches about 18 on this scale, a clear tone 50 and up.
    if norm(&p) < 26.0 {
        return Err("There's no clear sound there on the game track. Pick an elim where you can hear the confirm sound.".into());
    }
    let a = i * HOP;
    let pcm = x[a..(a + SR * 6 / 10).min(x.len())].iter().map(|v| (v.clamp(-1.0, 1.0) * 32767.0) as i16).collect();
    Ok((normalised(p), pcm, from + frame_ms(i)))
}

/// "This is what an elim sounds like": learns it from his game track.
pub fn teach(tools: &Tools, key: &str, track: usize, ms: f64, name: &str) -> Result<BookView, String> {
    let (print, pcm, _) = print_at(tools, &track_file(key, track)?, ms)?;
    let mut b = book();
    if b.sounds.len() >= MAX_SOUNDS {
        return Err(format!("That's {MAX_SOUNDS} elim sounds already. Remove one first."));
    }
    // An elim he teaches now outranks anything alike he once turned down.
    b.not_elims.retain(|p| p.iter().zip(&print).map(|(a, b)| a * b).sum::<f32>() < 0.8);
    b.sounds.push(Sound { id: uuid::Uuid::new_v4().to_string(), name: name.chars().take(80).collect(), media_key: key.into(), src_ms: ms, at: cache::now_ms(), print, pcm });
    save(&b)?;
    Ok(view())
}

pub fn forget(id: &str) -> Result<BookView, String> {
    let mut b = book();
    if id == "not-elims" {
        b.not_elims.clear();
    } else {
        b.sounds.retain(|s| s.id != id);
    }
    save(&b)?;
    Ok(view())
}

/// He turned a match down: sounds like that one count for less from now on.
pub fn not_an_elim(tools: &Tools, key: &str, track: usize, ms: f64) -> Result<BookView, String> {
    let mut b = book();
    if b.sounds.is_empty() {
        return Ok(view());
    }
    let mut x: Vec<f32> = Vec::new();
    // A match's time is where the sound starts; the part that matched can begin up to PRE frames later.
    let from = (ms - 16.0).max(0.0);
    decode(tools, &track_file(key, track)?, from, Some(450.0 + (PRE * HOP) as f64 / SR as f64 * 1000.0), &Cancel::default(), |v| {
        x.extend_from_slice(v);
        Ok(())
    })
    .map_err(|_| "That sound couldn't be read.".to_string())?;
    let mut fr: Vec<f32> = Vec::new();
    Printer::new().push(&x, |f| fr.extend_from_slice(f));
    // The part of it that sounded like an elim.
    let mut best: (f32, Vec<f32>) = (0.0, vec![]);
    for w in fr.windows(LEN * BANDS).step_by(BANDS) {
        if norm(w) < 2.0 {
            continue;
        }
        let w = normalised(w.to_vec());
        let like = b.sounds.iter().map(|s| s.print.iter().zip(&w).map(|(a, b)| a * b).sum::<f32>()).fold(0.0, f32::max);
        if like > best.0 {
            best = (like, w);
        }
    }
    let (like, p) = best;
    // The same sound as the one he taught: turning one down can't unlearn the elim itself.
    if p.is_empty() || like > 0.9 || b.not_elims.iter().any(|q| q.iter().zip(&p).map(|(a, b)| a * b).sum::<f32>() > 0.95) {
        return Ok(view());
    }
    b.not_elims.push(p);
    let over = b.not_elims.len().saturating_sub(MAX_NOT);
    b.not_elims.drain(..over);
    save(&b)?;
    Ok(view())
}

/// A taught sound as a small WAV (for the play button).
pub fn wav_of(id: &str) -> Option<Vec<u8>> {
    let s = book().sounds.into_iter().find(|s| s.id == id)?;
    let n = s.pcm.len() as u32 * 2;
    let mut w = Vec::with_capacity(44 + n as usize);
    w.extend(b"RIFF");
    w.extend((36 + n).to_le_bytes());
    w.extend(b"WAVEfmt ");
    w.extend(16u32.to_le_bytes());
    w.extend(1u16.to_le_bytes());
    w.extend(1u16.to_le_bytes());
    w.extend((SR as u32).to_le_bytes());
    w.extend((SR as u32 * 2).to_le_bytes());
    w.extend(2u16.to_le_bytes());
    w.extend(16u16.to_le_bytes());
    w.extend(b"data");
    w.extend(n.to_le_bytes());
    for v in s.pcm {
        w.extend(v.to_le_bytes());
    }
    Some(w)
}

fn found_path(key: &str) -> PathBuf {
    cache::dir_for(key).join("elims.json")
}

/// What was found in this recording last time, if it still answers the same question.
pub fn found(key: &str, track: usize) -> Option<Found> {
    let f: Found = serde_json::from_slice(&std::fs::read(found_path(key)).ok()?).ok()?;
    (f.track == track && f.version == version(&book())).then_some(f)
}

/// Searches one file. `dur_ms` is only for progress.
pub fn search(tools: &Tools, file: &Path, b: &Book, dur_ms: f64, cancel: &Cancel, progress: &dyn Fn(f64)) -> Result<Vec<Match>, RunError> {
    let mut pr = Printer::new();
    let mut f = Finder::new(b);
    let total = (dur_ms / 1000.0 * SR as f64).max(1.0);
    let mut seen = 0f64;
    decode(tools, file, 0.0, None, cancel, |x| {
        pr.push(x, |fr| f.frame(fr));
        seen += x.len() as f64;
        progress((seen / total).min(1.0));
        Ok(())
    })?;
    Ok(f.finish())
}

/// The queue job: one recording's game track.
pub fn run(tools: &Tools, key: &str, params: &serde_json::Value, ctx: &Ctx) -> Result<(), RunError> {
    let track = params.get("track").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
    let b = book();
    if b.sounds.is_empty() {
        return Err(RunError::Failed("Teach it the elim sound first: mark one elim, then right-click it.".into()));
    }
    let file = track_file(key, track).map_err(RunError::Failed)?;
    let dur = cache::load(key).map(|e| e.probe.duration_ms).unwrap_or(0.0);
    let v = version(&b);
    let m = search(tools, &file, &b, dur, &ctx.cancel, &|f| ctx.progress(f))?;
    let n = m.len();
    let out = Found { version: v, track, found: m };
    paths::write_atomic(&found_path(key), &serde_json::to_vec(&out).map_err(|e| RunError::Failed(e.to_string()))?).map_err(|e| RunError::Failed(e.to_string()))?;
    ctx.set_result(format!("{n} possible elim{}", if n == 1 { "" } else { "s" }));
    Ok(())
}
