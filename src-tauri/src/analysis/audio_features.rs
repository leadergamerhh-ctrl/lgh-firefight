//! Per-track measurements at 8 kHz mono, streaming (push blocks of any size). Per 50 ms frame: RMS dBFS, low-band
//! (< ~200 Hz) level, zero-crossing rate, spectral flatness in the voice band (low for speech, high for noise and
//! gunfire). Per 5 ms sub-frame: the energy envelope the shot-like detector reads. Plus waveform peaks (100/s).
use realfft::{RealFftPlanner, RealToComplex};
use std::sync::Arc;

pub const SR: usize = 8000;
pub const FRAME: usize = 400; // 50 ms
pub const FRAME_MS: f64 = 50.0;
pub const SUB: usize = 40; // 5 ms
pub const PEAK: usize = 80; // 10 ms
const N_FFT: usize = 256;
pub const SILENT_DB: f32 = -100.0;

pub fn to_db(mean_square: f64) -> f32 {
    if mean_square > 1e-10 {
        (10.0 * mean_square.log10()) as f32
    } else {
        SILENT_DB
    }
}

#[derive(Default, Clone, Debug)]
pub struct FrameFeatures {
    pub db: Vec<f32>,
    pub low_db: Vec<f32>,
    pub zcr: Vec<f32>,
    pub flat: Vec<f32>,
    /// 5 ms energy, dB.
    pub sub: Vec<f32>,
    /// Waveform: peak |x| per 10 ms, 0–127.
    pub peaks: Vec<i8>,
}

pub struct TrackAnalyzer {
    out: FrameFeatures,
    f_sum: f64,
    f_low: f64,
    f_zc: u32,
    f_n: usize,
    s_sum: f64,
    s_n: usize,
    p_max: f32,
    p_n: usize,
    lp: f32,
    prev_sign: i8,
    win: [f32; N_FFT],
    w_pos: usize,
    a: f32,
    fft: Arc<dyn RealToComplex<f32>>,
    hann: Vec<f32>,
    buf: Vec<f32>,
    spec: Vec<realfft::num_complex::Complex<f32>>,
    vb0: usize,
    vb1: usize,
}

impl Default for TrackAnalyzer {
    fn default() -> Self {
        Self::new()
    }
}

impl TrackAnalyzer {
    pub fn new() -> Self {
        let fft = RealFftPlanner::<f32>::new().plan_fft_forward(N_FFT);
        let spec = fft.make_output_vec();
        let hann = (0..N_FFT).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / (N_FFT - 1) as f32).cos()).collect();
        let bin_hz = SR as f32 / N_FFT as f32;
        TrackAnalyzer {
            out: FrameFeatures::default(),
            f_sum: 0.0,
            f_low: 0.0,
            f_zc: 0,
            f_n: 0,
            s_sum: 0.0,
            s_n: 0,
            p_max: 0.0,
            p_n: 0,
            lp: 0.0,
            prev_sign: 0,
            win: [0.0; N_FFT],
            w_pos: 0,
            a: (-2.0 * std::f32::consts::PI * 200.0 / SR as f32).exp(),
            fft,
            hann,
            buf: vec![0.0; N_FFT],
            spec,
            vb0: (300.0 / bin_hz).round() as usize,
            vb1: (3400.0 / bin_hz).round() as usize,
        }
    }

    pub fn frames(&self) -> usize {
        self.out.db.len()
    }

    pub fn push(&mut self, x: &[f32]) {
        for &v in x {
            let sq = (v as f64) * (v as f64);
            self.f_sum += sq;
            self.s_sum += sq;
            self.lp = self.a * self.lp + (1.0 - self.a) * v;
            self.f_low += (self.lp as f64) * (self.lp as f64);
            let sign: i8 = if v > 1e-4 {
                1
            } else if v < -1e-4 {
                -1
            } else {
                0
            };
            if sign != 0 && self.prev_sign != 0 && sign != self.prev_sign {
                self.f_zc += 1;
            }
            if sign != 0 {
                self.prev_sign = sign;
            }
            self.win[self.w_pos] = v;
            self.w_pos = (self.w_pos + 1) % N_FFT;
            self.p_max = self.p_max.max(v.abs());
            self.p_n += 1;
            if self.p_n == PEAK {
                self.out.peaks.push((self.p_max.min(1.0) * 127.0).round() as i8);
                self.p_max = 0.0;
                self.p_n = 0;
            }
            self.s_n += 1;
            if self.s_n == SUB {
                self.out.sub.push(to_db(self.s_sum / SUB as f64));
                self.s_sum = 0.0;
                self.s_n = 0;
            }
            self.f_n += 1;
            if self.f_n == FRAME {
                self.end_frame();
            }
        }
    }

    fn end_frame(&mut self) {
        let ms = self.f_sum / FRAME as f64;
        self.out.db.push(to_db(ms));
        self.out.low_db.push(to_db(self.f_low / FRAME as f64));
        self.out.zcr.push(self.f_zc as f32 / FRAME as f32);
        for i in 0..N_FFT {
            self.buf[i] = self.win[(self.w_pos + i) % N_FFT] * self.hann[i];
        }
        let _ = self.fft.process(&mut self.buf, &mut self.spec);
        let (mut lg, mut ar) = (0.0f64, 0.0f64);
        for k in self.vb0..=self.vb1 {
            let p = (self.spec[k].norm_sqr() as f64) + 1e-12;
            lg += p.ln();
            ar += p;
        }
        let nb = (self.vb1 - self.vb0 + 1) as f64;
        self.out.flat.push(if ms > 1e-9 { ((lg / nb).exp() / (ar / nb)) as f32 } else { 1.0 });
        self.f_sum = 0.0;
        self.f_low = 0.0;
        self.f_zc = 0;
        self.f_n = 0;
    }

    /// End of the track: a trailing part-frame more than half there is completed with silence.
    pub fn finish(mut self) -> FrameFeatures {
        if self.f_n >= FRAME / 2 {
            let pad = vec![0.0; FRAME - self.f_n];
            self.push(&pad);
        }
        self.out
    }
}

/// Rolling percentile of frame levels over a centred window (sliding histogram, 0.5 dB bins). Frames at or below
/// `ignore_below` don't count; where a window has too few counted frames, the whole-track percentile is used.
pub fn rolling_percentile(db: &[f32], p: f64, half_win: usize, ignore_below: f32) -> Vec<f32> {
    const BINS: usize = 220; // −100 … +10 dB
    let bin = |v: f32| (((v + 100.0) * 2.0).floor().max(0.0) as usize).min(BINS - 1);
    let n = db.len();
    let mut hist = [0u32; BINS];
    let mut count: i64 = 0;
    let mut all: Vec<f32> = db.iter().copied().filter(|v| *v > ignore_below).collect();
    all.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let global = if all.is_empty() { SILENT_DB } else { all[((all.len() as f64 * p) as usize).min(all.len() - 1)] };
    let mut out = vec![0f32; n];
    let add = |i: isize, d: i32, hist: &mut [u32; BINS], count: &mut i64| {
        if i < 0 || i as usize >= n {
            return;
        }
        let v = db[i as usize];
        if v <= ignore_below {
            return;
        }
        let b = bin(v);
        hist[b] = (hist[b] as i64 + d as i64) as u32;
        *count += d as i64;
    };
    for i in 0..n.min(half_win) {
        add(i as isize, 1, &mut hist, &mut count);
    }
    for i in 0..n {
        add((i + half_win) as isize, 1, &mut hist, &mut count);
        add(i as isize - half_win as isize - 1, -1, &mut hist, &mut count);
        if count < 20 {
            out[i] = global;
            continue;
        }
        let target = ((count as f64 * p).ceil() as i64).max(1);
        let mut acc = 0i64;
        let mut b = 0;
        while b < BINS {
            acc += hist[b] as i64;
            if acc >= target {
                break;
            }
            b += 1;
        }
        out[i] = b as f32 / 2.0 - 100.0 + 0.25;
    }
    out
}

/// Short-term loudness: mean energy over a centred 400 ms window, dBFS.
pub fn short_term(db: &[f32], frames: usize) -> Vec<f32> {
    let n = db.len();
    let mut lin = vec![0f64; n + 1];
    for i in 0..n {
        lin[i + 1] = lin[i] + if db[i] <= SILENT_DB { 0.0 } else { 10f64.powf(db[i] as f64 / 10.0) };
    }
    let h = frames / 2;
    (0..n)
        .map(|i| {
            let a = i.saturating_sub(h);
            let b = (i + h).min(n);
            to_db((lin[b] - lin[a]) / (b - a).max(1) as f64)
        })
        .collect()
}

/// Quiet baseline: rolling 20th percentile over 30 s (±15 s).
pub fn baseline(db: &[f32]) -> Vec<f32> {
    rolling_percentile(db, 0.2, 300, -70.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tone(sec: f32, hz: f32, amp: f32) -> Vec<f32> {
        (0..(sec * SR as f32) as usize).map(|i| amp * (2.0 * std::f32::consts::PI * hz * i as f32 / SR as f32).sin()).collect()
    }
    #[test]
    fn levels_and_frames() {
        let mut a = TrackAnalyzer::new();
        a.push(&tone(1.0, 440.0, 0.5));
        let f = a.finish();
        assert_eq!(f.db.len(), 20);
        assert_eq!(f.sub.len(), 200);
        assert_eq!(f.peaks.len(), 100);
        // A 0.5 sine has RMS 0.354 → −9 dBFS.
        assert!((f.db[10] - -9.03).abs() < 0.2, "{}", f.db[10]);
        assert!(f.flat[10] < 0.1, "a pure tone is not flat");
        assert!(f.peaks[50] >= 62 && f.peaks[50] <= 64);
    }
    #[test]
    fn low_band_sees_rumble_not_hiss() {
        let mut a = TrackAnalyzer::new();
        a.push(&tone(1.0, 60.0, 0.5));
        let lo = a.finish();
        let mut b = TrackAnalyzer::new();
        b.push(&tone(1.0, 3000.0, 0.5));
        let hi = b.finish();
        assert!(lo.low_db[10] > lo.db[10] - 2.0);
        assert!(hi.low_db[10] < hi.db[10] - 20.0);
    }
    #[test]
    fn baseline_follows_quiet_level() {
        let mut db = vec![-40.0f32; 2000];
        for (i, v) in db.iter_mut().enumerate() {
            if i % 50 < 5 {
                *v = -10.0;
            }
        }
        let b = baseline(&db);
        assert!((b[1000] - -40.0).abs() < 1.0);
        let st = short_term(&db, 8);
        assert!(st[1002] > -20.0);
    }
}
