//! Game-track evidence: shot-like transients and explosion-like rumbles (the settings-dependent activity decision
//! — threshold, hysteresis, merging — is made by the classifier in the UI, so changing a setting re-labels
//! instantly without re-reading the audio).
//!
//! Shot-like: a sharp onset in the 5 ms energy envelope (≥ 10 dB over the previous 50 ms) that decays by 12 dB within
//! 150 ms (gunfire, impacts, hit markers; speech and music almost never do this).
//! Explosion-like: a long (≥ 300 ms), loud, mostly low-frequency event ≥ 15 dB over the quiet baseline.
use super::audio_features::{FRAME, SILENT_DB, SUB};

const SUB_MS: f64 = SUB as f64 / 8.0; // 5 ms
const PER_FRAME: usize = FRAME / SUB;
const RISE_DB: f32 = 10.0;
const DECAY_DB: f32 = 12.0;
const DECAY_SUBS: usize = 30; // 150 ms
const REFRACTORY_SUBS: usize = 12; // 60 ms
const MIN_DB: f32 = -50.0;

pub struct Hits {
    pub per_frame: Vec<u8>,
    pub times_ms: Vec<f64>,
}

pub fn detect_hits(sub: &[f32], frames: usize) -> Hits {
    let mut per_frame = vec![0u8; frames];
    let mut times_ms = Vec::new();
    let mut last: isize = -1_000_000;
    for k in 10..sub.len() {
        let e = sub[k];
        if e < MIN_DB || (k as isize - last) < REFRACTORY_SUBS as isize {
            continue;
        }
        let mut bg = 0f64;
        for &s in &sub[k - 10..k] {
            bg += if s <= SILENT_DB { 0.0 } else { 10f64.powf(s as f64 / 10.0) };
        }
        let bg_db = if bg > 0.0 { (10.0 * (bg / 10.0).log10()) as f32 } else { SILENT_DB };
        if e - bg_db < RISE_DB {
            continue;
        }
        let (mut pk, mut pk_at) = (e, k);
        for (j, &s) in sub.iter().enumerate().take((k + 5).min(sub.len())).skip(k + 1) {
            if s > pk {
                pk = s;
                pk_at = j;
            }
        }
        let decays = sub.iter().take((pk_at + DECAY_SUBS + 1).min(sub.len())).skip(pk_at + 1).any(|&s| s <= pk - DECAY_DB);
        if !decays {
            continue;
        }
        last = k as isize;
        times_ms.push(k as f64 * SUB_MS);
        let f = k / PER_FRAME;
        if f < frames {
            per_frame[f] = per_frame[f].saturating_add(1);
        }
    }
    Hits { per_frame, times_ms }
}

pub fn detect_booms(db: &[f32], low_db: &[f32], base: &[f32]) -> Vec<u8> {
    let n = db.len();
    let mut out = vec![0u8; n];
    let ok = |k: usize| low_db[k] - base[k] >= 15.0 && low_db[k] >= db[k] - 4.0 && db[k] > -40.0;
    let mut i = 0;
    while i < n {
        if !ok(i) {
            i += 1;
            continue;
        }
        let mut j = i;
        while j < n && ok(j) {
            j += 1;
        }
        if j - i >= 6 {
            out[i..j].fill(1);
        }
        i = j;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analysis::audio_features::{TrackAnalyzer, SR};

    /// Click train: `rate` clicks per second over quiet noise.
    fn clicks(sec: f64, rate: f64) -> Vec<f32> {
        let n = (sec * SR as f64) as usize;
        let mut seed = 7u32;
        let mut x: Vec<f32> = (0..n)
            .map(|_| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                ((seed >> 8) as f32 / 16777216.0 - 0.5) * 0.004
            })
            .collect();
        let step = (SR as f64 / rate) as usize;
        let mut t = step / 2;
        while t + 600 < n {
            for k in 0..600 {
                let env = (-(k as f32) / 80.0).exp();
                x[t + k] += 0.6 * env * if k % 2 == 0 { 1.0 } else { -1.0 };
            }
            t += step;
        }
        x
    }

    #[test]
    fn counts_click_trains_within_ten_percent() {
        for rate in [4.0, 6.0, 8.0, 10.0] {
            let mut a = TrackAnalyzer::new();
            a.push(&clicks(10.0, rate));
            let f = a.finish();
            let h = detect_hits(&f.sub, f.db.len());
            let want = rate * 10.0;
            let got = h.times_ms.len() as f64;
            assert!((got - want).abs() <= want * 0.1 + 1.0, "rate {rate}: {got} vs {want}");
        }
    }

    #[test]
    fn steady_tone_has_no_hits() {
        let x: Vec<f32> = (0..SR * 3).map(|i| 0.3 * (i as f32 * 0.2).sin()).collect();
        let mut a = TrackAnalyzer::new();
        a.push(&x);
        let f = a.finish();
        assert!(detect_hits(&f.sub, f.db.len()).times_ms.is_empty());
    }

    #[test]
    fn rumble_is_a_boom() {
        let db = vec![-20.0; 20];
        let low = vec![-21.0; 20];
        let base = vec![-45.0; 20];
        assert!(detect_booms(&db, &low, &base).iter().all(|&b| b == 1));
        let short: Vec<f32> = (0..20).map(|i| if i < 4 { -21.0 } else { -60.0 }).collect();
        assert!(detect_booms(&db, &short, &base).iter().all(|&b| b == 0));
    }
}
