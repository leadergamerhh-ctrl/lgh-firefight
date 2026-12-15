//! Measuring one sound file: one FFmpeg run decodes it (read-only) to 8 kHz mono floats for the waveform, attack
//! and length, while FFmpeg's own EBU R128 meter reports loudness and true peak. Nothing is written anywhere.
use crate::ffmpeg::{self, Tools};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::Path;

pub const RATE: f64 = 8000.0;
pub const PEAKS: usize = 200;
pub const EXTENSIONS: &[&str] = &["wav", "mp3", "ogg", "flac", "m4a", "aiff", "aif"];

#[derive(Debug, Clone, PartialEq)]
pub struct Measured {
    pub dur_ms: f64,
    pub lufs: f64,
    pub true_peak_db: f64,
    pub attack_ms: f64,
    pub head_ms: f64,
    pub peaks: Vec<f32>,
}

pub fn is_sound(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

/// SHA-256 of the first 1 MB plus the file size: the same file found twice (or moved) gets the same hash.
pub fn content_hash(p: &Path) -> std::io::Result<String> {
    let f = std::fs::File::open(p)?;
    let size = f.metadata()?.len();
    let mut buf = Vec::with_capacity(1 << 20);
    f.take(1 << 20).read_to_end(&mut buf)?;
    let mut h = Sha256::new();
    h.update(&buf);
    h.update(size.to_le_bytes());
    Ok(hex::encode(h.finalize()))
}

/// Decodes and measures a sound. Err is a plain-English reason ("no audio in this file").
pub fn measure(tools: &Tools, p: &Path) -> Result<Measured, String> {
    let out = ffmpeg::command(&tools.ffmpeg)
        .args(["-hide_banner", "-nostats", "-v", "info", "-i"])
        .arg(p)
        .args(["-map", "0:a:0", "-af", "ebur128=peak=true:framelog=quiet,aresample=8000,aformat=sample_fmts=flt:channel_layouts=mono", "-f", "f32le", "pipe:1"])
        .output()
        .map_err(|e| format!("FFmpeg couldn't start: {e}"))?;
    let err = String::from_utf8_lossy(&out.stderr);
    if !out.status.success() || out.stdout.len() < 4 {
        if err.contains("matches no streams") || err.contains("does not contain any stream") {
            return Err("no audio in this file".into());
        }
        if err.contains("Invalid data found") {
            return Err("not a sound file FFmpeg can read".into());
        }
        return Err("couldn't decode this file".into());
    }
    let samples: Vec<f32> = out.stdout.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
    Ok(analyse(&samples, parse_lufs(&err), parse_true_peak(&err)))
}

/// Everything except the meter readings, from 8 kHz mono samples (separate for tests).
pub fn analyse(s: &[f32], lufs: Option<f64>, true_peak: Option<f64>) -> Measured {
    let dur_ms = s.len() as f64 * 1000.0 / RATE;
    let peak = s.iter().fold(0f32, |m, v| m.max(v.abs()));
    let first_at = |level: f32| s.iter().position(|v| v.abs() >= level).unwrap_or(0) as f64 * 1000.0 / RATE;
    let (attack_ms, head_ms) = if peak > 0.0 { (first_at(peak * 0.708), first_at(peak * 0.01)) } else { (0.0, 0.0) };
    let mut peaks = vec![0f32; PEAKS];
    if !s.is_empty() {
        for (i, p) in peaks.iter_mut().enumerate() {
            let a = i * s.len() / PEAKS;
            let b = ((i + 1) * s.len() / PEAKS).max(a + 1).min(s.len());
            *p = s[a..b].iter().fold(0f32, |m, v| m.max(v.abs()));
        }
        if peak > 0.0 {
            for p in peaks.iter_mut() {
                *p = ((*p / peak) * 1000.0).round() / 1000.0;
            }
        }
    }
    // Integrated loudness needs 400 ms of audio; FFmpeg reports -70 for shorter sounds. Then use the loudest 400 ms
    // (or the whole sound) as plain RMS, a close stand-in for such short sounds.
    let lufs = match lufs {
        Some(v) if v > -69.0 => v,
        _ => loudest_window_db(s),
    };
    let true_peak_db = true_peak.unwrap_or(if peak > 0.0 { 20.0 * (peak as f64).log10() } else { -120.0 });
    Measured { dur_ms, lufs: round1(lufs), true_peak_db: round1(true_peak_db), attack_ms: attack_ms.round(), head_ms: head_ms.round(), peaks }
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn loudest_window_db(s: &[f32]) -> f64 {
    let w = ((0.4 * RATE) as usize).min(s.len()).max(1);
    let mut best = 0f64;
    let mut acc: f64 = s[..w.min(s.len())].iter().map(|v| (*v as f64).powi(2)).sum();
    best = best.max(acc / w as f64);
    for i in w..s.len() {
        acc += (s[i] as f64).powi(2) - (s[i - w] as f64).powi(2);
        best = best.max(acc / w as f64);
    }
    if best <= 1e-12 {
        -120.0
    } else {
        10.0 * best.log10() - 0.691
    }
}

/// "I:         -23.0 LUFS" in the ebur128 summary.
pub fn parse_lufs(err: &str) -> Option<f64> {
    let sum = err.rfind("Summary:").map(|i| &err[i..]).unwrap_or(err);
    sum.lines().find_map(|l| l.trim().strip_prefix("I:").and_then(|v| v.trim().trim_end_matches("LUFS").trim().parse().ok()))
}

/// "Peak:        -1.2 dBFS" under "True peak:" in the summary.
pub fn parse_true_peak(err: &str) -> Option<f64> {
    let sum = err.rfind("True peak:").map(|i| &err[i..])?;
    sum.lines().find_map(|l| l.trim().strip_prefix("Peak:").and_then(|v| v.trim().trim_end_matches("dBFS").trim().parse().ok()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_the_meter_summary() {
        let e = "[Parsed_ebur128_0 @ 0x1] Summary:\n\n  Integrated loudness:\n    I:         -18.3 LUFS\n    Threshold: -28.4 LUFS\n\n  True peak:\n    Peak:       -2.5 dBFS\n";
        assert_eq!(parse_lufs(e), Some(-18.3));
        assert_eq!(parse_true_peak(e), Some(-2.5));
        assert_eq!(parse_lufs("nothing"), None);
    }
    #[test]
    fn attack_head_length_and_peaks() {
        // 100 ms of silence, a 50 ms ramp to full scale, then 850 ms at half scale: 1 s.
        let mut s = vec![0f32; 800];
        s.extend((0..400).map(|i| i as f32 / 400.0));
        s.extend(std::iter::repeat_n(0.5f32, 6800));
        let m = analyse(&s, None, None);
        assert_eq!(m.dur_ms, 1000.0);
        assert!((m.head_ms - 100.0).abs() <= 1.0, "{}", m.head_ms);
        assert!((m.attack_ms - 135.0).abs() <= 2.0, "{}", m.attack_ms);
        assert_eq!(m.peaks.len(), PEAKS);
        assert_eq!(m.peaks[0], 0.0);
        assert!((m.peaks[199] - 0.5).abs() < 0.01);
        assert!(m.lufs < 0.0 && m.lufs > -10.0);
    }
    #[test]
    fn silence_is_not_a_crash() {
        let m = analyse(&[0.0; 100], None, None);
        assert_eq!(m.lufs, -120.0);
        assert_eq!(m.attack_ms, 0.0);
    }
}
