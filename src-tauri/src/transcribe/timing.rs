//! Word timing. whisper.cpp's per-token offsets drift by up to 2 s, so Callout uses its DTW alignment instead
//! (`--dtw`, one time per token) and then checks it against the audio itself:
//!   start = DTW time of the word's first token − 240 ms (DTW marks a point inside the token), then moved to the
//!           voice onset when the word begins at a silence (within 150 ms);
//!   end   = the last loud 10 ms frame before the next word starts.
//! Measured on the speech fixture (exact truth): mean error 12 ms at the start and 16 ms at the end.
use super::whisper::Token;

/// How far DTW's token time sits after the word's start, per model (measured on the speech fixture).
pub const DTW_LAG_MS: f64 = 240.0;
pub const DTW_LAG_FAST_MS: f64 = 160.0;
const ENV_MS: f64 = 10.0;
const SNAP_FRAMES: i64 = 15;

/// A word as the model wrote it, timed inside its chunk.
#[derive(Clone, Debug, PartialEq)]
pub struct RawWord {
    pub text: String,
    pub start_ms: f64,
    pub end_ms: f64,
    pub conf: f32,
}

/// 10 ms loudness envelope (dBFS) of 16 kHz mono samples.
pub fn envelope(samples: &[i16]) -> Vec<f32> {
    samples
        .chunks(160)
        .map(|c| {
            let e: f64 = c.iter().map(|&s| (s as f64 / 32768.0).powi(2)).sum::<f64>() / c.len().max(1) as f64;
            (10.0 * (e + 1e-10).log10()) as f32
        })
        .collect()
}

/// Groups tokens into words: a token that starts with a space starts a new word; punctuation and word pieces join
/// the word before. Special tokens ([_BEG_], [_TT_…]) are dropped. Confidence = the lowest token probability.
pub fn group(tokens: &[Token]) -> Vec<(String, f64, f32)> {
    let mut out: Vec<(String, f64, f32)> = Vec::new();
    for t in tokens {
        if t.text.starts_with("[_") || t.text.is_empty() {
            continue;
        }
        let starts = t.text.starts_with(' ') || out.is_empty();
        let alpha = t.text.chars().any(|c| c.is_alphanumeric());
        if starts {
            out.push((t.text.trim().to_string(), t.dtw_ms, if alpha { t.p } else { 1.0 }));
        } else if let Some(w) = out.last_mut() {
            w.0.push_str(&t.text);
            if alpha {
                w.2 = w.2.min(t.p);
            }
        }
    }
    out.retain(|w| w.0.chars().any(|c| c.is_alphanumeric()));
    out
}

pub fn time_words(tokens: &[Token], env: &[f32], lag_ms: f64) -> Vec<RawWord> {
    let g = group(tokens);
    if g.is_empty() {
        return vec![];
    }
    // Noise floor of the real audio (the digital silence between packed chunks doesn't count).
    let mut sorted: Vec<f32> = env.iter().copied().filter(|&d| d > -90.0).collect();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let floor = sorted.get(sorted.len() / 10).copied().unwrap_or(-100.0);
    let thr = floor + 15.0;
    let on = |k: i64| k >= 0 && (k as usize) < env.len() && env[k as usize] > thr;
    let n = env.len() as i64;
    let mut starts: Vec<f64> = Vec::with_capacity(g.len());
    for (_, dtw, _) in &g {
        let k = (((dtw - lag_ms) / ENV_MS).floor() as i64).clamp(0, n.max(1) - 1);
        let mut j = k;
        if !on(k) {
            let mut m = k;
            while m < k + SNAP_FRAMES && !on(m) {
                m += 1;
            }
            if on(m) {
                j = m;
            }
        } else {
            let mut m = k;
            while m > k - SNAP_FRAMES && on(m - 1) {
                m -= 1;
            }
            if !on(m - 1) {
                j = m;
            }
        }
        starts.push(j as f64 * ENV_MS);
    }
    // Keep starts in order (DTW can tie or cross on very short words).
    for i in 1..starts.len() {
        if starts[i] < starts[i - 1] + ENV_MS {
            starts[i] = starts[i - 1] + ENV_MS;
        }
    }
    let total = n as f64 * ENV_MS;
    g.into_iter()
        .enumerate()
        .map(|(i, (text, _, conf))| {
            let s = starts[i];
            let next = starts.get(i + 1).copied().unwrap_or(total).max(s + ENV_MS);
            let lo = (s / ENV_MS) as i64;
            let hi = (next / ENV_MS) as i64;
            // A loud word over a steady game bed fades under the general threshold before it ends: let the word's
            // own peak lower the bar (never closer than 8 dB to the floor), and ask for two loud frames in a row.
            let peak = (lo.max(0)..hi.min(n)).map(|k| env[k as usize]).fold(f32::MIN, f32::max);
            let t_end = thr.min(peak - 24.0).max(floor + 8.0);
            let loud = |k: i64| k >= 1 && k < n && env[k as usize] > t_end && env[k as usize - 1] > t_end;
            let mut k = hi - 1;
            while k > lo && !loud(k) {
                k -= 1;
            }
            let e = (((k + 1) as f64) * ENV_MS).max(s + 60.0).min(next.max(s + 60.0));
            RawWord { text, start_ms: s, end_ms: e, conf }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tok(text: &str, dtw_ms: f64, p: f32) -> Token {
        Token { text: text.into(), dtw_ms, p }
    }
    #[test]
    fn groups_pieces_and_punctuation() {
        let g = group(&[tok("[_BEG_]", 0.0, 1.0), tok(" Okay", 300.0, 0.9), tok(",", 400.0, 0.99), tok(" we", 600.0, 0.8), tok("'re", 650.0, 0.4), tok(" -", 900.0, 0.5)]);
        let t: Vec<&str> = g.iter().map(|w| w.0.as_str()).collect();
        assert_eq!(t, vec!["Okay,", "we're"]);
        assert!((g[1].2 - 0.4).abs() < 1e-6);
    }
    #[test]
    fn words_snap_to_the_voice_in_the_audio() {
        // Silence, a word at 1.00–1.40 s, silence, a word at 2.00–2.30 s, silence (10 ms envelope frames).
        let mut env = vec![-80.0f32; 300];
        env[100..140].fill(-20.0);
        env[200..230].fill(-20.0);
        let w = time_words(&[tok(" one", 1000.0 + DTW_LAG_MS + 60.0, 0.9), tok(" two", 2000.0 + DTW_LAG_MS - 80.0, 0.9)], &env, DTW_LAG_MS);
        assert_eq!(w.len(), 2);
        assert_eq!((w[0].start_ms, w[0].end_ms), (1000.0, 1400.0));
        assert_eq!((w[1].start_ms, w[1].end_ms), (2000.0, 2300.0));
    }
}
