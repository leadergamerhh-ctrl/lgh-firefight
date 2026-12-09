//! Honesty guards against speech-model hallucinations: words with no voice under them, the same 3+ word phrase
//! repeated 3+ times in a row, and words with absurd durations are dropped (and counted).
use super::chunks::Span;
use super::fillers::bare;
use super::timing::RawWord;

#[derive(Default, Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dropped {
    pub no_voice: usize,
    pub repeats: usize,
    pub absurd: usize,
}

/// Words (source-time) whose span has no voiced audio within 250 ms.
pub fn drop_no_voice(words: &mut Vec<RawWord>, voiced: &[Span], d: &mut Dropped) {
    let before = words.len();
    words.retain(|w| voiced.iter().any(|v| v.overlaps(w.start_ms - 250.0, w.end_ms + 250.0)));
    d.no_voice += before - words.len();
}

/// Longer than 3 s for one word, or a long word squeezed into under 20 ms.
pub fn drop_absurd(words: &mut Vec<RawWord>, d: &mut Dropped) {
    let before = words.len();
    words.retain(|w| {
        let len = w.end_ms - w.start_ms;
        len <= 3000.0 && !(len < 20.0 && bare(&w.text).len() > 3)
    });
    d.absurd += before - words.len();
}

/// Removes the 3rd and later back-to-back repeats of any 3-to-8-word phrase (keeps a natural double).
pub fn drop_repeats(words: &mut Vec<RawWord>, d: &mut Dropped) {
    let mut changed = true;
    while changed {
        changed = false;
        let b: Vec<String> = words.iter().map(|w| bare(&w.text)).collect();
        'outer: for n in 3..=8usize {
            let mut i = 0;
            while i + 3 * n <= b.len() {
                let p = &b[i..i + n];
                let mut reps = 1;
                while i + (reps + 1) * n <= b.len() && &b[i + reps * n..i + (reps + 1) * n] == p {
                    reps += 1;
                }
                if reps >= 3 {
                    words.drain(i + n..i + reps * n);
                    d.repeats += (reps - 1) * n;
                    changed = true;
                    break 'outer;
                }
                i += 1;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn w(t: &str, s: f64, e: f64) -> RawWord {
        RawWord { text: t.into(), start_ms: s, end_ms: e, conf: 0.9 }
    }
    #[test]
    fn repeated_phrase_hallucination_is_cut_to_one() {
        let mut v: Vec<RawWord> = ["we", "go", "now", "thanks", "for", "watching", "thanks", "for", "watching", "thanks", "for", "watching", "ok"]
            .iter()
            .enumerate()
            .map(|(i, t)| w(t, i as f64 * 300.0, i as f64 * 300.0 + 200.0))
            .collect();
        let mut d = Dropped::default();
        drop_repeats(&mut v, &mut d);
        let t: Vec<&str> = v.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(t, vec!["we", "go", "now", "thanks", "for", "watching", "ok"]);
        assert_eq!(d.repeats, 6);
        // A natural double ("no no no" is one word thrice, "let's go let's go" twice) is kept.
        let mut v2: Vec<RawWord> = ["let's", "go", "push", "let's", "go", "push"].iter().map(|t| w(t, 0.0, 100.0)).collect();
        drop_repeats(&mut v2, &mut d);
        assert_eq!(v2.len(), 6);
    }
    #[test]
    fn words_without_voice_and_absurd_words_go() {
        let mut v = vec![w("silence", 5000.0, 5400.0), w("hello", 1000.0, 1300.0), w("stretched", 1300.0, 4800.0)];
        let mut d = Dropped::default();
        drop_no_voice(&mut v, &[Span { start_ms: 900.0, end_ms: 4000.0 }], &mut d);
        drop_absurd(&mut v, &mut d);
        assert_eq!(v.iter().map(|w| w.text.as_str()).collect::<Vec<_>>(), vec!["hello"]);
        assert_eq!(d, Dropped { no_voice: 1, repeats: 0, absurd: 1 });
    }
}
