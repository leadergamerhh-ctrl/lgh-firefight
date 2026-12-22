//! Music for the intro: tempo, beats, bars, 8-bar phrases and the drop, so shots change on bars and the burst
//! lands on the drop. Onset strength = spectral flux of the log spectrum (1024-sample window, 512 hop at 22.05 kHz);
//! tempo from the onset autocorrelation with a gentle preference around 110 BPM (60–180); beats by dynamic
//! programming (Ellis 2007), then nudged to the exact attack; the downbeat is the beat phase with the most bass.
use crate::ffmpeg::{command, Cancel, RunError, Tools};
use realfft::RealFftPlanner;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::Path;
use std::process::Stdio;

pub const SR: f64 = 22_050.0;
const N: usize = 1024;
const HOP: usize = 512;
/// 2: Music Board's hit points, stops, brightness and energy (the older fields are measured exactly as before).
pub const VERSION: u32 = 2;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MusicAnalysis {
    pub version: u32,
    pub duration_ms: f64,
    pub bpm: f64,
    /// 0–1; below 0.4 the app suggests tapping the tempo.
    pub confidence: f64,
    pub beats_ms: Vec<f64>,
    /// Index into `beats_ms` of the first downbeat.
    pub downbeat_idx: usize,
    /// Beat indices that start a bar / an 8-bar phrase.
    pub bars_idx: Vec<usize>,
    pub phrases_idx: Vec<usize>,
    pub drop_ms: Option<f64>,
    /// Loudness per beat, 0–1 (for the energy line and picking calm vs loud acts).
    pub energy_per_beat: Vec<f32>,
    /// A coarse waveform for the panel (peaks, 0–1, about 20 per second).
    pub peaks: Vec<f32>,
    /// Music Board: the moments that can land on an elim, in time order (on the beat grid, within 30 ms).
    #[serde(default)]
    pub hits_ms: Vec<Hit>,
    /// Sudden near-silence straight after loud music (a "cut-out").
    #[serde(default)]
    pub stops_ms: Vec<f64>,
    /// How bright the sound is, 0 (dark, bassy) to 1 (sharp, airy): the average spectral centroid over 5 kHz.
    #[serde(default)]
    pub brightness: f32,
    /// Quietest to loudest part, 0–1 (a build with a drop is high, a steady loop is low).
    #[serde(default)]
    pub energy_range: f32,
    /// How energetic the song is, 0–1: half loudness, a third how busy it is, the rest brightness.
    #[serde(default)]
    pub energy: f32,
    /// Music Board's own beat grid. The fields above stay exactly what Cinematic Open cuts on; this one is measured
    /// more strictly, because a song's beats have to land on an elim to the frame.
    #[serde(default)]
    pub board: Option<BoardGrid>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct BoardGrid {
    pub bpm: f64,
    pub confidence: f64,
    pub beats_ms: Vec<f64>,
    pub downbeat_idx: usize,
    /// The exact beat where the song clearly gets bigger; None when it never does.
    pub drop_ms: Option<f64>,
    pub energy_per_beat: Vec<f32>,
}

impl MusicAnalysis {
    /// The same song as Music Board uses it: its own beats, with bars and phrases counted from the clear drop (if any).
    pub fn for_board(mut self) -> Self {
        let Some(g) = self.board.take() else { return self };
        self.bars_idx = (g.downbeat_idx % 4..g.beats_ms.len()).step_by(4).collect();
        self.phrases_idx = (g.downbeat_idx % 32..g.beats_ms.len()).step_by(32).collect();
        self.bpm = g.bpm;
        self.confidence = g.confidence;
        self.beats_ms = g.beats_ms;
        self.downbeat_idx = g.downbeat_idx;
        self.drop_ms = g.drop_ms;
        self.energy_per_beat = g.energy_per_beat;
        self
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum HitKind {
    Downbeat,
    Accent,
    Drop,
    Stop,
}

/// A strong moment in the song.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Hit {
    pub ms: f64,
    /// 0–1 against the song's own strongest.
    pub strength: f32,
    pub kind: HitKind,
}

/// Decodes any audio file FFmpeg can read to mono 22.05 kHz.
pub fn decode(tools: &Tools, src: &Path, cancel: &Cancel) -> Result<Vec<f32>, RunError> {
    let mut c = command(&tools.ffmpeg);
    c.args(["-hide_banner", "-nostats", "-loglevel", "error", "-i"]).arg(src).args(["-vn", "-ac", "1", "-ar", "22050", "-f", "f32le", "pipe:1"]);
    c.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn().map_err(|e| RunError::Failed(format!("FFmpeg could not start: {e}")))?;
    let mut err = child.stderr.take().unwrap();
    let et = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = err.read_to_string(&mut s);
        s
    });
    let mut out = child.stdout.take().unwrap();
    let mut bytes = Vec::new();
    let mut buf = vec![0u8; 1 << 16];
    loop {
        if cancel.is_set() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(RunError::Cancelled);
        }
        match out.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => bytes.extend_from_slice(&buf[..n]),
            Err(_) => break,
        }
    }
    let st = child.wait().map_err(|e| RunError::Failed(e.to_string()))?;
    let errs = et.join().unwrap_or_default();
    if !st.success() || bytes.is_empty() {
        let _ = errs;
        return Err(RunError::Failed("Can't read this file. Use a WAV/MP3/FLAC/M4A you own.".into()));
    }
    Ok(bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect())
}

pub fn analyse_file(tools: &Tools, src: &Path, cancel: &Cancel) -> Result<MusicAnalysis, RunError> {
    Ok(analyse(&decode(tools, src, cancel)?))
}

struct Spec {
    flux: Vec<f32>,
    low: Vec<f32>,
    /// Spectral centroid (Hz) and overall level per frame.
    centroid: Vec<f32>,
    level: Vec<f32>,
}

fn spectrum(x: &[f32]) -> Spec {
    let frames = if x.len() >= N { (x.len() - N) / HOP + 1 } else { 0 };
    let mut planner = RealFftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(N);
    let win: Vec<f32> = (0..N).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / N as f32).cos()).collect();
    let mut inp = fft.make_input_vec();
    let mut out = fft.make_output_vec();
    let low_bin = (150.0 / (SR / N as f64)).ceil() as usize;
    let mut prev = vec![0f32; N / 2 + 1];
    let mut flux = Vec::with_capacity(frames);
    let mut low = Vec::with_capacity(frames);
    let mut centroid = Vec::with_capacity(frames);
    let mut level = Vec::with_capacity(frames);
    let bin_hz = (SR / N as f64) as f32;
    for f in 0..frames {
        for i in 0..N {
            inp[i] = x[f * HOP + i] * win[i];
        }
        fft.process(&mut inp, &mut out).expect("fft");
        let mut fl = 0f32;
        let mut lo = 0f32;
        let (mut wsum, mut sum, mut pow) = (0f32, 0f32, 0f32);
        for (k, c) in out.iter().enumerate() {
            let m = (1.0 + 100.0 * c.norm()).ln();
            fl += (m - prev[k]).max(0.0);
            prev[k] = m;
            if k >= 1 && k <= low_bin {
                lo += c.norm_sqr();
            }
            let a = c.norm();
            wsum += a * k as f32 * bin_hz;
            sum += a;
            pow += a * a;
        }
        centroid.push(if sum > 1e-6 { wsum / sum } else { 0.0 });
        level.push(pow.sqrt());
        flux.push(if f == 0 { 0.0 } else { fl });
        low.push(lo);
    }
    Spec { flux, low, centroid, level }
}

const FPS: f64 = SR / HOP as f64;
fn frame_ms(f: f64) -> f64 {
    // A frame's flux jumps when the window's leading half takes in the attack: centre the time on the hop.
    (f * HOP as f64 + HOP as f64) / SR * 1000.0
}

/// Tempo (frames per beat, confidence) from the onset envelope.
fn tempo(on: &[f32]) -> (f64, f64) {
    let n = on.len();
    let mean = on.iter().sum::<f32>() / n.max(1) as f32;
    let e: Vec<f32> = on.iter().map(|v| v - mean).collect();
    let ac0: f32 = e.iter().map(|v| v * v).sum();
    if ac0 <= 1e-9 {
        return (0.0, 0.0);
    }
    let lag_min = (FPS * 60.0 / 180.0).floor() as usize;
    let lag_max = ((FPS * 60.0 / 60.0).ceil() as usize).min(n.saturating_sub(1));
    let ac = |l: usize| -> f32 { e[..n - l].iter().zip(&e[l..]).map(|(a, b)| a * b).sum::<f32>() / ac0 };
    let mut best = (f32::MIN, 0usize, 0f32);
    for l in lag_min..=lag_max {
        let r = ac(l);
        let bpm = 60.0 * FPS / l as f64;
        let prior = (-0.5 * ((bpm / 110.0).log2() / 0.9).powi(2)).exp() as f32;
        // Reinforce with the double lag (a real beat repeats).
        let r2 = if 2 * l < n { ac(2 * l) } else { 0.0 };
        let s = (r + 0.5 * r2.max(0.0)) * prior;
        if s > best.0 {
            best = (s, l, r);
        }
    }
    if best.1 == 0 {
        return (0.0, 0.0);
    }
    // Half-tempo guard: if the beat between two picked beats is nearly as strong, the real tempo is double.
    let mut l = best.1;
    let half = l / 2;
    if half >= lag_min {
        let h = (half.saturating_sub(2)..=half + 2).filter(|&x| x >= lag_min).max_by(|&a, &b| ac(a).partial_cmp(&ac(b)).unwrap()).unwrap_or(half);
        if ac(h) >= 0.6 * best.2 {
            l = h;
        }
    }
    // Parabolic refinement of the lag.
    let (a, b, c) = (ac(l - 1), ac(l), if l + 1 < n { ac(l + 1) } else { ac(l) });
    let d = a - 2.0 * b + c;
    let off = if d.abs() > 1e-9 { (0.5 * (a - c) / d).clamp(-0.5, 0.5) } else { 0.0 };
    (l as f64 + off as f64, ac(l).max(best.2).clamp(0.0, 1.0) as f64)
}

/// Ellis' dynamic-programming beat tracker.
fn track(on: &[f32], period: f64) -> Vec<usize> {
    let n = on.len();
    if n == 0 || period < 2.0 {
        return vec![];
    }
    let sd = on.iter().map(|v| (*v as f64).powi(2)).sum::<f64>().sqrt() / (n as f64).sqrt();
    let o: Vec<f64> = on.iter().map(|v| *v as f64 / sd.max(1e-9)).collect();
    let mut score = o.clone();
    let mut back = vec![usize::MAX; n];
    let tight = 100.0;
    for t in 0..n {
        let lo = t as f64 - 2.0 * period;
        let hi = t as f64 - period / 2.0;
        if hi < 0.0 {
            continue;
        }
        let mut best = (f64::MIN, usize::MAX);
        for tau in lo.max(0.0).round() as usize..=hi.round() as usize {
            if tau >= t {
                break;
            }
            let pen = -tight * (((t - tau) as f64 / period).ln()).powi(2);
            let s = score[tau] + pen;
            if s > best.0 {
                best = (s, tau);
            }
        }
        if best.1 != usize::MAX {
            score[t] = o[t] + best.0;
            back[t] = best.1;
        }
    }
    // Start from the best score in the last beat period.
    let from = n.saturating_sub(period.ceil() as usize);
    let mut t = (from..n).max_by(|&a, &b| score[a].partial_cmp(&score[b]).unwrap()).unwrap_or(n - 1);
    let mut beats = vec![t];
    while back[t] != usize::MAX {
        t = back[t];
        beats.push(t);
    }
    beats.reverse();
    beats
}

/// Moves a beat to the actual attack: the steepest rise of a 64-sample energy envelope within ±40 ms.
fn refine(x: &[f32], ms: f64) -> f64 {
    let c = (ms / 1000.0 * SR) as i64;
    let r = (0.04 * SR) as i64;
    let hop = 16i64;
    let e = |s: i64| -> f32 {
        let a = s.max(0) as usize;
        let b = ((s + 64).max(0) as usize).min(x.len());
        if a >= b {
            0.0
        } else {
            x[a..b].iter().map(|v| v * v).sum()
        }
    };
    let mut best = (0f32, c);
    let mut s = c - r;
    while s <= c + r {
        let rise = e(s) - e(s - 64);
        if rise > best.0 {
            best = (rise, s);
        }
        s += hop;
    }
    if best.0 > 0.0 {
        best.1 as f64 / SR * 1000.0
    } else {
        ms
    }
}

pub fn analyse(x: &[f32]) -> MusicAnalysis {
    let duration_ms = x.len() as f64 / SR * 1000.0;
    let peaks: Vec<f32> = x.chunks(1102).map(|c| c.iter().fold(0f32, |m, v| m.max(v.abs())).min(1.0)).collect();
    let empty = MusicAnalysis { version: VERSION, duration_ms, bpm: 0.0, confidence: 0.0, beats_ms: vec![], downbeat_idx: 0, bars_idx: vec![], phrases_idx: vec![], drop_ms: None, energy_per_beat: vec![], peaks: peaks.clone(), hits_ms: vec![], stops_ms: vec![], brightness: 0.0, energy_range: 0.0, energy: 0.0, board: None };
    let rms = (x.iter().map(|v| v * v).sum::<f32>() / x.len().max(1) as f32).sqrt();
    if rms < 1e-4 || x.len() < N * 8 {
        return empty;
    }
    let sp = spectrum(x);
    let (period, conf) = tempo(&sp.flux);
    if period <= 0.0 {
        return empty;
    }
    let beat_frames = track(&sp.flux, period);
    // Rounded to a thousandth of a millisecond, so the cached copy (JSON) reads back exactly the same.
    let beats_ms: Vec<f64> = beat_frames.iter().map(|&f| (refine(x, frame_ms(f as f64)) * 1000.0).round() / 1000.0).collect();
    // The tempo, precisely: the least-squares slope of beat time against beat number.
    let bpm = if beats_ms.len() >= 4 {
        let n = beats_ms.len() as f64;
        let mi = (n - 1.0) / 2.0;
        let mt = beats_ms.iter().sum::<f64>() / n;
        let (num, den) = beats_ms.iter().enumerate().fold((0.0, 0.0), |(a, b), (i, t)| (a + (i as f64 - mi) * (t - mt), b + (i as f64 - mi).powi(2)));
        (60_000.0 / (num / den) * 10.0).round() / 10.0
    } else {
        (60.0 * FPS / period * 10.0).round() / 10.0
    };
    let colour = colour_of(&sp, rms);
    if beats_ms.len() < 4 {
        return MusicAnalysis { bpm, confidence: conf, stops_ms: stops(&sp), brightness: colour.brightness, energy_range: colour.range, energy: colour.energy, ..empty };
    }
    // Downbeat: the phase (of 4) whose beats carry the most bass.
    let low_at = |ms: f64| -> f32 {
        let f = ((ms / 1000.0 * SR) / HOP as f64) as usize;
        (f..(f + 3).min(sp.low.len())).map(|i| sp.low[i]).sum()
    };
    let mut phase = (0usize, f32::MIN);
    for k in 0..4 {
        let s: f32 = beats_ms.iter().skip(k).step_by(4).map(|&b| low_at(b)).sum::<f32>() / beats_ms.iter().skip(k).step_by(4).count().max(1) as f32;
        if s > phase.1 {
            phase = (k, s);
        }
    }
    let downbeat_idx = phase.0;
    let bars_idx: Vec<usize> = (downbeat_idx..beats_ms.len()).step_by(4).collect();
    let phrases_idx: Vec<usize> = bars_idx.iter().copied().step_by(8).collect();
    // Energy per beat (RMS from this beat to the next), normalised to the loudest.
    let seg_rms = |a: f64, b: f64| -> f32 {
        let i = ((a / 1000.0) * SR) as usize;
        let j = (((b / 1000.0) * SR) as usize).min(x.len());
        if j <= i {
            return 0.0;
        }
        (x[i..j].iter().map(|v| v * v).sum::<f32>() / (j - i) as f32).sqrt()
    };
    let mut energy: Vec<f32> = beats_ms.iter().enumerate().map(|(i, &b)| seg_rms(b, *beats_ms.get(i + 1).unwrap_or(&duration_ms))).collect();
    let emax = energy.iter().cloned().fold(0f32, f32::max).max(1e-9);
    energy.iter_mut().for_each(|v| *v /= emax);
    // The drop: the bar line where the next 2 bars get much louder (and bassier) than the 4 before.
    let low_rms = |a: f64, b: f64| -> f32 {
        let fa = ((a / 1000.0 * SR) / HOP as f64) as usize;
        let fb = (((b / 1000.0 * SR) / HOP as f64) as usize).min(sp.low.len());
        if fb <= fa {
            return 0.0;
        }
        sp.low[fa..fb].iter().sum::<f32>() / (fb - fa) as f32
    };
    let mut drop = (None, 1.25f32);
    for (k, &bi) in bars_idx.iter().enumerate() {
        if k < 1 {
            continue;
        }
        let at = beats_ms[bi];
        let next = beats_ms.get(bi + 8).copied().unwrap_or(duration_ms);
        let before = beats_ms[bars_idx[k.saturating_sub(4)]];
        if next - at < 1000.0 {
            continue;
        }
        let rise = seg_rms(at, next) / seg_rms(before, at).max(1e-4);
        let low_rise = low_rms(at, next) / low_rms(before, at).max(1e-6);
        let mut s = rise + 0.25 * low_rise.min(8.0);
        if phrases_idx.contains(&bi) {
            s *= 1.15;
        }
        if s > drop.1 {
            drop = (Some(at), s);
        }
    }
    let stops_ms = stops(&sp);
    // Attacks are timed on the treble (each sample minus the one before): a bass note under a kick hides its edge.
    let edge: Vec<f32> = (0..x.len()).map(|i| x[i] - if i > 0 { 0.97 * x[i - 1] } else { 0.0 }).collect();
    let grid = board_grid(x, &edge, &sp);
    let hits_ms = hits(&edge, &sp, &grid, &stops_ms);
    MusicAnalysis { version: VERSION, duration_ms, bpm, confidence: conf, beats_ms, downbeat_idx, bars_idx, phrases_idx, drop_ms: drop.0, energy_per_beat: energy, peaks, hits_ms, stops_ms, brightness: colour.brightness, energy_range: colour.range, energy: colour.energy, board: Some(grid) }
}

// ------------------------------------------------------------------ Music Board: beats, drop, hit points and colour

/// How strongly something starts at each frame: the change in the sound's colour plus the jump in its loudness, each
/// against its surroundings, spread over 3 frames so beats that fall between frames still line up.
fn onset_strength(sp: &Spec) -> Vec<f32> {
    let n = sp.flux.len();
    let half = (1.5 * FPS) as usize;
    let rise: Vec<f32> = (0..n).map(|i| if i == 0 { 0.0 } else { (sp.level[i] - sp.level[i - 1]).max(0.0) }).collect();
    let stand_out = |v: &[f32]| -> Vec<f32> {
        let mut pre = vec![0f64; n + 1];
        for i in 0..n {
            pre[i + 1] = pre[i] + v[i] as f64;
        }
        let o: Vec<f32> = (0..n).map(|i| (v[i] - ((pre[(i + half + 1).min(n)] - pre[i.saturating_sub(half)]) / (2 * half + 1) as f64) as f32).max(0.0)).collect();
        let mean = o.iter().sum::<f32>() / n.max(1) as f32;
        let sd = (o.iter().map(|x| (x - mean).powi(2)).sum::<f32>() / n.max(1) as f32).sqrt().max(1e-9);
        o.iter().map(|x| x / sd).collect()
    };
    let on: Vec<f32> = stand_out(&sp.flux).iter().zip(stand_out(&rise)).map(|(a, b)| a + b).collect();
    let cap = percentile(&on, 0.99);
    let g = |i: usize| on[i].min(cap);
    (0..n).map(|i| 0.5 * g(i) + 0.25 * (if i > 0 { g(i - 1) } else { 0.0 } + if i + 1 < n { g(i + 1) } else { 0.0 })).collect()
}

/// Tempo for Music Board: frames per beat and how sure it is. A beat that repeats at 1, 2, 4 and 8 times its length
/// wins; if there is nearly as much on the half beat, those are beats too (snares between kicks), so it's twice as fast.
fn board_tempo(on: &[f32]) -> (f64, f64) {
    let n = on.len();
    let mean = on.iter().sum::<f32>() / n.max(1) as f32;
    let e: Vec<f32> = on.iter().map(|v| v - mean).collect();
    let ac0: f64 = e.iter().map(|v| (*v as f64).powi(2)).sum();
    if ac0 <= 1e-9 {
        return (0.0, 0.0);
    }
    let longest = ((FPS * 60.0 / 60.0) * 8.0) as usize + 3;
    let ac: Vec<f64> = (0..longest).map(|l| if l < n { e[..n - l].iter().zip(&e[l..]).map(|(a, b)| a * b).sum::<f32>() as f64 / ac0 } else { 0.0 }).collect();
    let at = |l: f64| -> f64 {
        let i = l.floor() as usize;
        let f = l - i as f64;
        ac.get(i).copied().unwrap_or(0.0) * (1.0 - f) + ac.get(i + 1).copied().unwrap_or(0.0) * f
    };
    let mut best = (f64::MIN, 0.0f64);
    for k in 0..500 {
        let bpm = 60.0 + k as f64 * 0.25;
        let l = 60.0 * FPS / bpm;
        let s = (at(l) + 0.8 * at(2.0 * l) + 0.9 * at(4.0 * l) + 0.5 * at(8.0 * l)) / 3.2 * (-0.5 * ((bpm / 120.0).log2() / 0.9).powi(2)).exp();
        if s > best.0 {
            best = (s, bpm);
        }
    }
    let l = 60.0 * FPS / best.1;
    let sure = at(l).clamp(0.0, 1.0);
    if best.1 * 2.0 <= 185.0 && (-4..=4).map(|k| at(l / 2.0 * (1.0 + k as f64 * 0.005))).fold(f64::MIN, f64::max) >= 0.45 * at(l) {
        return (l / 2.0, sure);
    }
    (l, sure)
}

/// A beat whose attack was blurred (a noise sweep, a vocal over it) goes where the beats around it say it is. The
/// comparison is local, so a song that speeds up or slows down keeps its own timing.
fn straighten(beats: &[f64]) -> Vec<f64> {
    let n = beats.len();
    let mid = |mut v: Vec<f64>| {
        v.sort_by(f64::total_cmp);
        v[v.len() / 2]
    };
    let r = |v: f64| (v * 1000.0).round() / 1000.0;
    (0..n)
        .map(|i| {
            let (a, b) = (i.saturating_sub(8), (i + 9).min(n));
            if b - a < 6 {
                return r(beats[i]);
            }
            let step = mid((a + 1..b).map(|j| beats[j] - beats[j - 1]).collect());
            let want = mid((a..b).map(|j| beats[j] - (j as f64 - i as f64) * step).collect());
            r(if (beats[i] - want).abs() > 8.0 { want } else { beats[i] })
        })
        .collect()
}

fn board_grid(x: &[f32], edge: &[f32], sp: &Spec) -> BoardGrid {
    let on = onset_strength(sp);
    let (period, confidence) = board_tempo(&on);
    if period <= 0.0 {
        return BoardGrid::default();
    }
    let beats_ms: Vec<f64> = track(&on, period).iter().map(|&f| refine(edge, frame_ms(f as f64))).collect();
    let beats_ms = straighten(&beats_ms);
    let n = beats_ms.len();
    if n < 4 {
        return BoardGrid { bpm: (600.0 * FPS / period).round() / 10.0, confidence, ..Default::default() };
    }
    let (mi, mt) = ((n as f64 - 1.0) / 2.0, beats_ms.iter().sum::<f64>() / n as f64);
    let (num, den) = beats_ms.iter().enumerate().fold((0.0, 0.0), |(a, b), (i, t)| (a + (i as f64 - mi) * (t - mt), b + (i as f64 - mi).powi(2)));
    let bpm = (60_000.0 / (num / den) * 10.0).round() / 10.0;
    // Running sums, so every beat can be tried as the drop without reading the song again each time.
    let mut sq = vec![0f64; x.len() + 1];
    for (i, v) in x.iter().enumerate() {
        sq[i + 1] = sq[i] + (*v as f64).powi(2);
    }
    let mut lo = vec![0f64; sp.low.len() + 1];
    for (i, v) in sp.low.iter().enumerate() {
        lo[i + 1] = lo[i] + *v as f64;
    }
    let rms = |a: f64, b: f64| -> f64 {
        let (i, j) = (((a / 1000.0 * SR) as usize).min(x.len()), ((b / 1000.0 * SR) as usize).min(x.len()));
        if j <= i { 0.0 } else { ((sq[j] - sq[i]) / (j - i) as f64).sqrt() }
    };
    let bass = |a: f64, b: f64| -> f64 {
        let f = |t: f64| ((t / 1000.0 * FPS) as usize).min(sp.low.len());
        let (i, j) = (f(a), f(b));
        if j <= i { 0.0 } else { (lo[j] - lo[i]) / (j - i) as f64 }
    };
    // The first beat of the bar: the one of four that carries the most bass.
    let phase = (0..4)
        .map(|k| (k, beats_ms.iter().skip(k).step_by(4).map(|&b| bass(b, b + 70.0)).sum::<f64>() / beats_ms.iter().skip(k).step_by(4).count().max(1) as f64))
        .fold((0, f64::MIN), |m, v| if v.1 > m.1 { v } else { m })
        .0;
    // The drop. A steady song has none. Every beat is tried, not only the bar lines: the first beat of the bar can be
    // guessed wrong, and a drop is always on a real one.
    let mut drop = (None, f64::MIN);
    for b in 8..n.saturating_sub(8) {
        let (before, at, after) = (beats_ms[b.saturating_sub(16)], beats_ms[b], beats_ms[b + 8]);
        let rise = rms(at, after) / rms(before, at).max(1e-4);
        let low = bass(at, after) / bass(before, at).max(1e-6);
        if rise < 1.25 && !(rise >= 1.05 && low >= 2.0) {
            continue;
        }
        // The step right at the beat pins it down: one beat later, part of the loud section is already "before".
        let step = (rms(at, beats_ms[b + 1]) / rms(beats_ms[b - 1], at).max(1e-4)).clamp(0.2, 8.0);
        let s = 2.0 * rise.ln() + 0.25 * low.max(1e-3).ln() + 0.4 * step.ln() + if b % 4 == phase { 0.04 } else { 0.0 };
        if s > drop.1 {
            drop = (Some(b), s);
        }
    }
    let duration_ms = x.len() as f64 / SR * 1000.0;
    let mut energy_per_beat: Vec<f32> = (0..n).map(|i| rms(beats_ms[i], *beats_ms.get(i + 1).unwrap_or(&duration_ms)) as f32).collect();
    let top = energy_per_beat.iter().cloned().fold(0f32, f32::max).max(1e-9);
    energy_per_beat.iter_mut().for_each(|v| *v /= top);
    BoardGrid { bpm, confidence, downbeat_idx: drop.0.map(|b| b % 32).unwrap_or(phase), drop_ms: drop.0.map(|b| beats_ms[b]), beats_ms, energy_per_beat }
}

/// How far an attack may sit from the beat grid and still count as a hit on that beat.
pub const HIT_GRID_MS: f64 = 30.0;

fn percentile(v: &[f32], p: f64) -> f32 {
    if v.is_empty() {
        return 0.0;
    }
    let mut s = v.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    s[((s.len() - 1) as f64 * p).round() as usize]
}

struct Colour {
    brightness: f32,
    range: f32,
    energy: f32,
}

fn colour_of(sp: &Spec, rms: f32) -> Colour {
    let top = percentile(&sp.level, 0.95).max(1e-6);
    // Only frames with music in them say how bright it is.
    let loud: Vec<f32> = sp.centroid.iter().zip(&sp.level).filter(|(_, l)| **l > 0.1 * top).map(|(c, _)| *c).collect();
    let brightness = (loud.iter().sum::<f32>() / loud.len().max(1) as f32 / 5000.0).clamp(0.0, 1.0);
    // 2-second windows: the quietest tenth against the loudest tenth.
    let w = (2.0 * FPS) as usize;
    let win: Vec<f32> = sp.level.chunks(w.max(1)).filter(|c| c.len() * 2 >= w).map(|c| c.iter().sum::<f32>() / c.len() as f32).collect();
    let range = (1.0 - percentile(&win, 0.1) / percentile(&win, 0.9).max(1e-6)).clamp(0.0, 1.0);
    let onsets = onset_peaks(&sp.flux).len() as f32 / (sp.flux.len() as f32 / FPS as f32).max(0.1);
    let loudness = ((20.0 * rms.max(1e-6).log10() + 30.0) / 22.0).clamp(0.0, 1.0);
    let busy = (onsets / 5.0).clamp(0.0, 1.0);
    let r3 = |v: f32| (v * 1000.0).round() / 1000.0;
    Colour { brightness: r3(brightness), range: r3(range), energy: r3(0.5 * loudness + 0.33 * busy + 0.17 * brightness) }
}

/// Frames where the onset strength peaks clearly above its surroundings.
fn onset_peaks(flux: &[f32]) -> Vec<usize> {
    let n = flux.len();
    let half = (1.5 * FPS) as usize;
    // Running mean over about 3 s, from prefix sums.
    let mut pre = vec![0f64; n + 1];
    for i in 0..n {
        pre[i + 1] = pre[i] + flux[i] as f64;
    }
    let mut out = vec![];
    for i in 1..n.saturating_sub(1) {
        let v = flux[i];
        if v < flux[i - 1] || v <= flux[i + 1] {
            continue;
        }
        let (a, b) = (i.saturating_sub(half), (i + half).min(n));
        let mean = ((pre[b] - pre[a]) / (b - a).max(1) as f64) as f32;
        if v < 1.6 * mean || v < 1.0 {
            continue;
        }
        if out.last().is_some_and(|&p| i - p < 4) {
            if flux[*out.last().unwrap()] < v {
                *out.last_mut().unwrap() = i;
            }
            continue;
        }
        out.push(i);
    }
    out
}

/// Attacks that sit on the beat grid, with how strong each one is. The drop is always one of them.
fn hits(edge: &[f32], sp: &Spec, g: &BoardGrid, stops: &[f64]) -> Vec<Hit> {
    let (beats, drop) = (&g.beats_ms, g.drop_ms);
    let peaks = onset_peaks(&sp.flux);
    let top_flux = percentile(&peaks.iter().map(|&i| sp.flux[i]).collect::<Vec<_>>(), 0.95).max(1e-6);
    let top_level = percentile(&sp.level, 0.95).max(1e-6);
    let mut out: Vec<Hit> = vec![];
    for i in peaks {
        let ms = refine(edge, frame_ms(i as f64));
        let k = beats.partition_point(|b| *b < ms);
        let near = [k.wrapping_sub(1), k].into_iter().filter(|j| *j < beats.len()).min_by(|a, b| (beats[*a] - ms).abs().partial_cmp(&(beats[*b] - ms).abs()).unwrap());
        let Some(bi) = near else { continue };
        if (beats[bi] - ms).abs() > HIT_GRID_MS {
            continue;
        }
        // Loudness of the 100 ms after the attack, so a hit in a quiet intro ranks under the same hit after the drop.
        let lv = sp.level[i..(i + 5).min(sp.level.len())].iter().copied().fold(0f32, f32::max) / top_level;
        let strength = (0.6 * (sp.flux[i] / top_flux).min(1.0) + 0.4 * lv.min(1.0)).clamp(0.0, 1.0);
        let kind = if bi % 4 == g.downbeat_idx % 4 { HitKind::Downbeat } else { HitKind::Accent };
        // Noise in an attack (a snare, a sweep) blurs where it starts by a few ms more than the beat it is on.
        let at = if (beats[bi] - ms).abs() > 8.0 { beats[bi] } else { (ms * 1000.0).round() / 1000.0 };
        // One hit per beat: the stronger attack.
        if let Some(last) = out.last_mut() {
            if (last.ms - at).abs() < 2.0 * HIT_GRID_MS {
                if last.strength < strength {
                    *last = Hit { ms: at, strength, kind };
                }
                continue;
            }
        }
        out.push(Hit { ms: at, strength, kind });
    }
    if let Some(d) = drop {
        out.retain(|h| (h.ms - d).abs() > HIT_GRID_MS);
        out.push(Hit { ms: d, strength: 1.0, kind: HitKind::Drop });
    }
    for s in stops {
        out.push(Hit { ms: *s, strength: 0.8, kind: HitKind::Stop });
    }
    out.sort_by(|a, b| a.ms.partial_cmp(&b.ms).unwrap());
    for h in &mut out {
        h.strength = (h.strength * 1000.0).round() / 1000.0;
    }
    out
}

/// Where loud music suddenly cuts to near-silence for at least a fifth of a second (not the end of the song).
fn stops(sp: &Spec) -> Vec<f64> {
    let l = &sp.level;
    let n = l.len();
    let before = (0.6 * FPS) as usize;
    let quiet = (0.2 * FPS) as usize;
    let typical = percentile(l, 0.6);
    let mut out: Vec<f64> = vec![];
    let mut i = before;
    while i + quiet < n {
        let b = l[i - before..i - 1].iter().sum::<f32>() / (before - 1) as f32;
        // The last loud frame's window still holds some of the music, so look from the next frame on.
        let q = l[i + 1..i + 1 + quiet.min(n - i - 1)].iter().copied().fold(0f32, f32::max);
        if b > 0.8 * typical && b > 1e-3 && q < 0.06 * b && l[i + 1..].iter().any(|v| *v > 0.5 * b) {
            out.push((frame_ms(i as f64) * 10.0).round() / 10.0);
            i += before.max(quiet);
        } else {
            i += 1;
        }
    }
    out
}


// ------------------------------------------------------------------ cache (by file hash) and Hayden's music folder

/// The analysis of a music file, kept in its cache folder (the cache key is a hash of the file).
pub const FILE: &str = "music.json";

/// The analysis of an imported music file (by its cache key): from the cache, or measured now and cached.
pub fn for_key(tools: &Tools, key: &str) -> Result<MusicAnalysis, String> {
    for_key_with(tools, key, &Cancel::default())
}

/// The cached analysis, if there is one from this version.
pub fn cached(key: &str) -> Option<MusicAnalysis> {
    let m = std::fs::read(crate::media::cache::dir_for(key).join(FILE)).ok().and_then(|b| serde_json::from_slice::<MusicAnalysis>(&b).ok())?;
    (m.version == VERSION).then_some(m)
}

/// `for_key`, stoppable (the library scan).
pub fn for_key_with(tools: &Tools, key: &str, cancel: &Cancel) -> Result<MusicAnalysis, String> {
    let dir = crate::media::cache::dir_for(key);
    if let Some(m) = cached(key) {
        return Ok(m);
    }
    let e = crate::media::cache::load(key).ok_or_else(|| "This music file isn't loaded any more. Choose it again.".to_string())?;
    if !e.path.exists() {
        return Err(format!("The music file is offline: {}", e.path.display()));
    }
    let m = analyse_file(tools, &e.path, cancel).map_err(|e| match e {
        RunError::Cancelled => "Cancelled".to_string(),
        RunError::Failed(m) => m,
    })?;
    crate::paths::write_atomic(&dir.join(FILE), &serde_json::to_vec(&m).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    Ok(m)
}

/// One song in Hayden's music folder. Length and BPM are known once it has been used (analysed) before.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSong {
    pub path: std::path::PathBuf,
    pub name: String,
    pub size: u64,
    pub duration_ms: Option<f64>,
    pub bpm: Option<f64>,
    /// A few loudness points (0–1) for the energy thumbnail, when analysed.
    pub energy: Vec<f32>,
}

/// Lists the audio files directly in `folder` (read-only; nothing is opened for writing, copied or converted).
pub fn list_folder(folder: &Path) -> Result<Vec<FolderSong>, String> {
    let rd = std::fs::read_dir(folder).map_err(|e| format!("Can't open {}: {e}", folder.display()))?;
    let mut out: Vec<FolderSong> = Vec::new();
    for ent in rd.flatten() {
        let p = ent.path();
        if !p.is_file() || !crate::media::pipeline::is_audio(&p) {
            continue;
        }
        let size = ent.metadata().map(|m| m.len()).unwrap_or(0);
        let cached = crate::media::cache::fingerprint(&p).ok().and_then(|fp| {
            let e = crate::media::cache::load(&fp.key)?;
            let m = std::fs::read(crate::media::cache::dir_for(&fp.key).join(FILE)).ok().and_then(|b| serde_json::from_slice::<MusicAnalysis>(&b).ok());
            Some((e.probe.duration_ms, m))
        });
        let (duration_ms, m) = match cached {
            Some((d, m)) => (Some(d), m),
            None => (None, None),
        };
        let energy = m.as_ref().map(|m| thumb(&m.energy_per_beat, 24)).unwrap_or_default();
        out.push(FolderSong { name: p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(), path: p, size, duration_ms, bpm: m.as_ref().filter(|m| m.bpm > 0.0).map(|m| m.bpm), energy });
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

pub fn thumb(e: &[f32], n: usize) -> Vec<f32> {
    if e.is_empty() {
        return Vec::new();
    }
    (0..n).map(|i| {
        let a = i * e.len() / n;
        let b = ((i + 1) * e.len() / n).max(a + 1).min(e.len());
        e[a..b].iter().copied().fold(0.0, f32::max)
    }).collect()
}

/// Test music: clicks at `bpm` (a low thump on each downbeat), optionally quiet until `loud_from_ms`.
pub fn click_track(bpm: f64, secs: f64, loud_from_ms: Option<f64>) -> Vec<f32> {
    let n = (secs * SR) as usize;
    let mut x = vec![0f32; n];
    let period = 60.0 / bpm * SR;
    let mut k = 0usize;
    loop {
        let start = (k as f64 * period + 0.25 * SR) as usize;
        if start >= n {
            break;
        }
        let t_ms = start as f64 / SR * 1000.0;
        let amp = match loud_from_ms {
            Some(l) if t_ms < l => 0.12,
            _ => 0.8,
        };
        let down = k % 4 == 0;
        for i in 0..(0.06 * SR) as usize {
            if start + i >= n {
                break;
            }
            let t = i as f64 / SR;
            let env = (-t * 60.0).exp();
            let mut v = (2.0 * std::f64::consts::PI * 1800.0 * t).sin() * env;
            if down {
                v += 1.2 * (2.0 * std::f64::consts::PI * 70.0 * t).sin() * (-t * 25.0).exp();
            }
            x[start + i] += (amp * v * 0.5) as f32;
        }
        // A loud section also gets a sustained bass pad (like a real drop).
        if let Some(l) = loud_from_ms {
            if t_ms >= l {
                for i in 0..period as usize {
                    if start + i >= n {
                        break;
                    }
                    x[start + i] += (0.15 * (2.0 * std::f64::consts::PI * 55.0 * (i as f64 / SR)).sin()) as f32;
                }
            }
        }
        k += 1;
    }
    x
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn click_tracks_give_the_tempo_and_the_beats() {
        for bpm in [75.0, 90.0, 120.0, 128.0, 150.0] {
            let x = click_track(bpm, 30.0, None);
            let a = analyse(&x);
            assert!((a.bpm - bpm).abs() <= 1.0, "{bpm}: got {}", a.bpm);
            assert!(a.confidence >= 0.4, "{bpm}: confidence {}", a.confidence);
            let period = 60_000.0 / bpm;
            // Every detected beat within 20 ms of a true click.
            for b in &a.beats_ms {
                let k = ((b - 250.0) / period).round();
                let truth = 250.0 + k * period;
                assert!((b - truth).abs() <= 20.0, "{bpm}: beat {b} vs {truth}");
            }
            assert!(a.beats_ms.len() as f64 >= 30.0 / (60.0 / bpm) - 3.0);
            // Downbeats are the clicks with the thump (every 4th from the first).
            let first = a.beats_ms[a.downbeat_idx];
            let k = ((first - 250.0) / period).round() as i64;
            assert_eq!(k % 4, 0, "{bpm}: downbeat at click {k}");
            assert!(a.bars_idx.iter().all(|i| (i - a.downbeat_idx) % 4 == 0));
            assert!(a.phrases_idx.iter().all(|i| (i - a.downbeat_idx) % 32 == 0));
        }
    }

    #[test]
    fn finds_the_drop_within_a_beat() {
        // 120 BPM: quiet for 16 bars (32 s), then loud.
        let x = click_track(120.0, 48.0, Some(250.0 + 32.0 * 500.0));
        let a = analyse(&x);
        let d = a.drop_ms.expect("a drop");
        assert!((d - (250.0 + 32.0 * 500.0)).abs() <= 500.0, "drop at {d}");
    }

    #[test]
    fn hits_sit_on_the_clicks_and_the_drop_is_one_of_them() {
        let bpm = 128.0;
        let period = 60_000.0 / bpm;
        let loud = 250.0 + 64.0 * period;
        // Half a millisecond early: click 64 starts on a whole sample just before `loud`, and it is the first loud one.
        let a = analyse(&click_track(bpm, 60.0, Some(loud - 0.5)));
        assert!(a.hits_ms.len() > 90, "{} hits", a.hits_ms.len());
        for h in &a.hits_ms {
            let k = ((h.ms - 250.0) / period).round();
            assert!((h.ms - (250.0 + k * period)).abs() <= 20.0, "hit at {}", h.ms);
            assert!((0.0..=1.0).contains(&h.strength));
        }
        assert!(a.hits_ms.windows(2).all(|w| w[0].ms < w[1].ms));
        let d = a.hits_ms.iter().find(|h| h.kind == HitKind::Drop).expect("the drop is a hit");
        assert!((d.ms - loud).abs() <= 20.0, "drop at {} vs {loud}", d.ms);
        assert_eq!(Some(d.ms), a.clone().for_board().drop_ms);
        // Hits after the drop are stronger than hits in the quiet part.
        let mean = |f: &dyn Fn(&&Hit) -> bool| {
            let v: Vec<f32> = a.hits_ms.iter().filter(|h| h.kind != HitKind::Drop).filter(f).map(|h| h.strength).collect();
            v.iter().sum::<f32>() / v.len() as f32
        };
        assert!(mean(&|h| h.ms > loud) > mean(&|h| h.ms < loud) + 0.1);
        assert!(a.energy_range > 0.5, "range {}", a.energy_range);
        // The cached copy reads back exactly the same.
        let back: MusicAnalysis = serde_json::from_slice(&serde_json::to_vec(&a).unwrap()).unwrap();
        assert_eq!(back, a);
    }

    #[test]
    fn a_cut_out_is_a_stop_and_the_end_isnt() {
        let mut x = click_track(120.0, 30.0, Some(0.0));
        let (a, b) = ((12.0 * SR) as usize, (13.0 * SR) as usize);
        x[a..b].iter_mut().for_each(|v| *v = 0.0);
        let m = analyse(&x);
        assert_eq!(m.stops_ms.len(), 1, "{:?}", m.stops_ms);
        assert!((m.stops_ms[0] - 12_000.0).abs() <= 60.0, "{:?}", m.stops_ms);
        assert!(analyse(&click_track(120.0, 30.0, Some(0.0))).stops_ms.is_empty());
    }

    #[test]
    fn an_analysis_cached_before_music_board_still_reads() {
        let old = r#"{"version":1,"durationMs":1000,"bpm":120,"confidence":0.9,"beatsMs":[0],"downbeatIdx":0,"barsIdx":[0],"phrasesIdx":[0],"dropMs":null,"energyPerBeat":[1],"peaks":[1]}"#;
        let m: MusicAnalysis = serde_json::from_str(old).unwrap();
        assert!(m.version < VERSION && m.hits_ms.is_empty());
    }

    #[test]
    fn irregular_and_silent_music_dont_crash() {
        let mut s = 12345u32;
        let mut x = vec![0f32; (20.0 * SR) as usize];
        let mut t = 0usize;
        while t < x.len() {
            s ^= s << 13;
            s ^= s >> 17;
            s ^= s << 5;
            t += (0.07 * SR) as usize + (s as usize % (0.9 * SR) as usize);
            for i in 0..400 {
                if t + i < x.len() {
                    x[t + i] = ((i as f32 * 0.3).sin()) * 0.5;
                }
            }
        }
        let a = analyse(&x);
        assert!(a.confidence < 0.4, "irregular confidence {}", a.confidence);
        let z = analyse(&vec![0f32; (5.0 * SR) as usize]);
        assert_eq!(z.bpm, 0.0);
        assert!(z.beats_ms.is_empty() && z.drop_ms.is_none());
        let short = analyse(&[0.5; 100]);
        assert_eq!(short.bpm, 0.0);
    }
}
