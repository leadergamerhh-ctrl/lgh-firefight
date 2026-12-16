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
pub const VERSION: u32 = 1;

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
    for f in 0..frames {
        for i in 0..N {
            inp[i] = x[f * HOP + i] * win[i];
        }
        fft.process(&mut inp, &mut out).expect("fft");
        let mut fl = 0f32;
        let mut lo = 0f32;
        for (k, c) in out.iter().enumerate() {
            let m = (1.0 + 100.0 * c.norm()).ln();
            fl += (m - prev[k]).max(0.0);
            prev[k] = m;
            if k >= 1 && k <= low_bin {
                lo += c.norm_sqr();
            }
        }
        flux.push(if f == 0 { 0.0 } else { fl });
        low.push(lo);
    }
    Spec { flux, low }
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
    let empty = MusicAnalysis { version: VERSION, duration_ms, bpm: 0.0, confidence: 0.0, beats_ms: vec![], downbeat_idx: 0, bars_idx: vec![], phrases_idx: vec![], drop_ms: None, energy_per_beat: vec![], peaks: peaks.clone() };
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
    if beats_ms.len() < 4 {
        return MusicAnalysis { bpm, confidence: conf, ..empty };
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
    MusicAnalysis { version: VERSION, duration_ms, bpm, confidence: conf, beats_ms, downbeat_idx, bars_idx, phrases_idx, drop_ms: drop.0, energy_per_beat: energy, peaks }
}


// ------------------------------------------------------------------ cache (by file hash) and Hayden's music folder

/// The analysis of a music file, kept in its cache folder (the cache key is a hash of the file).
pub const FILE: &str = "music.json";

/// The analysis of an imported music file (by its cache key): from the cache, or measured now and cached.
pub fn for_key(tools: &Tools, key: &str) -> Result<MusicAnalysis, String> {
    let dir = crate::media::cache::dir_for(key);
    if let Some(m) = std::fs::read(dir.join(FILE)).ok().and_then(|b| serde_json::from_slice::<MusicAnalysis>(&b).ok()) {
        if m.version == VERSION {
            return Ok(m);
        }
    }
    let e = crate::media::cache::load(key).ok_or_else(|| "This music file isn't loaded any more. Choose it again.".to_string())?;
    if !e.path.exists() {
        return Err(format!("The music file is offline: {}", e.path.display()));
    }
    let m = analyse_file(tools, &e.path, &Cancel::default()).map_err(|e| match e {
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

fn thumb(e: &[f32], n: usize) -> Vec<f32> {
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
