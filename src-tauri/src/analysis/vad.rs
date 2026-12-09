//! Voice activity for mic, party and mix tracks: energy over the track's own noise floor, low spectral flatness in
//! the voice band, speech-like zero crossings, no rumble. 3-frame majority, gaps ≤ 300 ms bridged (hangover),
//! blips under 150 ms dropped. Each track uses its own noise floor (party chat is quieter than the mic).
use super::audio_features::{rolling_percentile, FrameFeatures};

pub struct VadTuning {
    pub over_floor_db: f32,
    pub min_db: f32,
    pub max_flat: f32,
    pub hangover_frames: usize,
    pub min_frames: usize,
}
pub const VAD: VadTuning = VadTuning { over_floor_db: 10.0, min_db: -52.0, max_flat: 0.35, hangover_frames: 6, min_frames: 3 };

pub fn detect_voice(f: &FrameFeatures, t: &VadTuning) -> Vec<u8> {
    let n = f.db.len();
    let with_silence = rolling_percentile(&f.db, 0.1, 300, -101.0);
    let without_silence = rolling_percentile(&f.db, 0.1, 300, -70.0);
    let middle = rolling_percentile(&f.db, 0.5, 300, -101.0);
    let mut raw = vec![0u8; n];
    for i in 0..n {
        let floor = if middle[i] > -70.0 { without_silence[i] } else { with_silence[i] };
        let loud = f.db[i] >= (floor + t.over_floor_db).max(t.min_db);
        let tonal = f.flat[i] <= t.max_flat;
        let zc = f.zcr[i] >= 0.005 && f.zcr[i] <= 0.45;
        let rumble = f.low_db[i] >= f.db[i] - 1.5;
        raw[i] = (loud && tonal && zc && !rumble) as u8;
    }
    let mut sm = vec![0u8; n];
    for i in 0..n {
        let l = if i > 0 { raw[i - 1] } else { 0 };
        let r = if i + 1 < n { raw[i + 1] } else { 0 };
        sm[i] = (l + raw[i] + r >= 2) as u8;
    }
    let mut i = 0;
    while i < n {
        if sm[i] == 1 {
            i += 1;
            continue;
        }
        let mut j = i;
        while j < n && sm[j] == 0 {
            j += 1;
        }
        if i > 0 && j < n && j - i <= t.hangover_frames {
            sm[i..j].fill(1);
        }
        i = j;
    }
    let mut i = 0;
    while i < n {
        if sm[i] == 0 {
            i += 1;
            continue;
        }
        let mut j = i;
        while j < n && sm[j] == 1 {
            j += 1;
        }
        if j - i < t.min_frames {
            sm[i..j].fill(0);
        }
        i = j;
    }
    sm
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analysis::audio_features::{TrackAnalyzer, SR};
    /// Speech-like: a voiced 140 Hz buzz with formant-ish harmonics, syllable-modulated, in a window.
    fn speechish(sec: f64, from: f64, to: f64) -> Vec<f32> {
        (0..(sec * SR as f64) as usize)
            .map(|i| {
                let t = i as f64 / SR as f64;
                if t < from || t >= to {
                    return 0.0;
                }
                let syl = 0.55 + 0.45 * (2.0 * std::f64::consts::PI * 4.0 * t).sin().abs();
                let mut s = 0.0;
                for (k, a) in [(1.0, 0.5), (4.0, 0.35), (8.0, 0.2), (16.0, 0.1)] {
                    s += a * (2.0 * std::f64::consts::PI * 140.0 * k * t).sin();
                }
                (0.3 * syl * s) as f32
            })
            .collect()
    }
    #[test]
    fn finds_speech_window_only() {
        let mut a = TrackAnalyzer::new();
        a.push(&speechish(12.0, 4.0, 8.0));
        let f = a.finish();
        let v = detect_voice(&f, &VAD);
        let on: usize = v[85..155].iter().map(|&x| x as usize).sum();
        assert!(on > 60, "{on}");
        assert_eq!(v[..70].iter().map(|&x| x as usize).sum::<usize>(), 0);
        assert_eq!(v[175..].iter().map(|&x| x as usize).sum::<usize>(), 0);
    }
}
