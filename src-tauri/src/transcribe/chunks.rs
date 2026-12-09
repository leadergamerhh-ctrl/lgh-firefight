//! Where to listen: Firefight's own voice-activity lane (50 ms frames) turned into speech regions, padded by 0.3 s,
//! merged when under 0.8 s apart, and cut into chunks of at most 30 s (long talk is split at its quietest moment).
pub const FRAME_MS: f64 = 50.0;
pub const PAD_MS: f64 = 300.0;
pub const MERGE_MS: f64 = 800.0;
pub const MAX_CHUNK_MS: f64 = 30_000.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Span {
    pub start_ms: f64,
    pub end_ms: f64,
}
impl Span {
    pub fn len(&self) -> f64 {
        self.end_ms - self.start_ms
    }
    pub fn is_empty(&self) -> bool {
        self.len() <= 0.0
    }
    pub fn overlaps(&self, a: f64, b: f64) -> bool {
        a < self.end_ms && b > self.start_ms
    }
}

/// The raw voiced runs of a VAD lane, in ms.
pub fn voiced(vad: &[u8]) -> Vec<Span> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < vad.len() {
        if vad[i] == 0 {
            i += 1;
            continue;
        }
        let s = i;
        while i < vad.len() && vad[i] != 0 {
            i += 1;
        }
        out.push(Span { start_ms: s as f64 * FRAME_MS, end_ms: i as f64 * FRAME_MS });
    }
    out
}

/// Padded, merged regions to send to the speech model.
pub fn regions(vad: &[u8], dur_ms: f64) -> Vec<Span> {
    let mut out: Vec<Span> = Vec::new();
    for v in voiced(vad) {
        let s = Span { start_ms: (v.start_ms - PAD_MS).max(0.0), end_ms: (v.end_ms + PAD_MS).min(dur_ms) };
        match out.last_mut() {
            Some(l) if s.start_ms - l.end_ms < MERGE_MS => l.end_ms = l.end_ms.max(s.end_ms),
            _ => out.push(s),
        }
    }
    out.retain(|s| !s.is_empty());
    out
}

/// Splits regions into chunks no longer than 30 s. A long region is cut at the quietest 50 ms frame between 15 s
/// and 30 s into it (so a cut lands in a breath, not mid-word); `db` is the track's loudness lane.
pub fn chunks(regions: &[Span], db: &[f32]) -> Vec<Span> {
    let mut out = Vec::new();
    for r in regions {
        let mut s = r.start_ms;
        while r.end_ms - s > MAX_CHUNK_MS {
            let lo = ((s + MAX_CHUNK_MS / 2.0) / FRAME_MS) as usize;
            let hi = ((s + MAX_CHUNK_MS) / FRAME_MS) as usize;
            let mut cut = hi;
            let mut best = f32::INFINITY;
            for f in lo..hi.min(db.len()) {
                if db[f] < best {
                    best = db[f];
                    cut = f;
                }
            }
            let at = (cut as f64 * FRAME_MS).clamp(s + 1000.0, s + MAX_CHUNK_MS);
            out.push(Span { start_ms: s, end_ms: at });
            s = at;
        }
        out.push(Span { start_ms: s, end_ms: r.end_ms });
    }
    out.retain(|c| c.len() >= 200.0);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn lane(on: &[(usize, usize)], n: usize) -> Vec<u8> {
        let mut v = vec![0u8; n];
        for &(a, b) in on {
            v[a..b].fill(1);
        }
        v
    }
    #[test]
    fn pads_and_merges_close_regions() {
        // 1.0–2.0 s and 2.5–3.0 s are 0.5 s apart: one region 0.7–3.3 s. 10.0–10.5 s stays apart.
        let v = lane(&[(20, 40), (50, 60), (200, 210)], 400);
        let r = regions(&v, 20_000.0);
        assert_eq!(r, vec![Span { start_ms: 700.0, end_ms: 3300.0 }, Span { start_ms: 9700.0, end_ms: 10_800.0 }]);
    }
    #[test]
    fn long_talk_is_cut_at_the_quietest_moment_and_never_over_30s() {
        let v = lane(&[(0, 1500)], 1500); // 75 s of talk
        let mut db = vec![-20.0f32; 1500];
        db[440] = -60.0; // a breath at 22 s
        let c = chunks(&regions(&v, 75_000.0), &db);
        assert_eq!(c[0], Span { start_ms: 0.0, end_ms: 22_000.0 });
        assert!(c.iter().all(|c| c.len() <= MAX_CHUNK_MS + 1e-9), "{c:?}");
        assert_eq!(c.last().unwrap().end_ms, 75_000.0);
        for w in c.windows(2) {
            assert_eq!(w[0].end_ms, w[1].start_ms);
        }
    }
    #[test]
    fn silence_gives_no_chunks() {
        assert!(chunks(&regions(&vec![0u8; 500], 25_000.0), &[]).is_empty());
    }
}
