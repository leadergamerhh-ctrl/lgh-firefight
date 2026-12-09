//! Filler words. Hard fillers (um, uh, er, ah, hmm) are always fillers. Soft ones (like, you know, I mean, so,
//! basically) are only tagged where they stand apart (sentence start or set off by commas): "I like this" is not a
//! filler. Possible fillers are short voice bursts the model wrote no word for: shown as [uh?], never as a word.
use super::chunks::Span;

pub const HARD: &[&str] = &["um", "umm", "uh", "uhh", "er", "erm", "ah", "ahh", "hmm", "hm", "mm", "mhm"];

pub fn bare(t: &str) -> String {
    t.chars().filter(|c| c.is_alphanumeric() || *c == '\'').collect::<String>().to_lowercase()
}

fn ends_clause(t: &str) -> bool {
    t.ends_with(',') || t.ends_with('.') || t.ends_with('?') || t.ends_with('!') || t.ends_with("...") || t.ends_with('…')
}

/// Filler kind for each word: Some("hard") / Some("soft") / None.
pub fn tag(texts: &[&str]) -> Vec<Option<&'static str>> {
    let n = texts.len();
    let mut out = vec![None; n];
    let starts_clause = |i: usize| i == 0 || ends_clause(texts[i - 1]);
    for i in 0..n {
        let b = bare(texts[i]);
        if HARD.contains(&b.as_str()) {
            out[i] = Some("hard");
            continue;
        }
        match b.as_str() {
            "like" if texts[i].ends_with(',') => out[i] = Some("soft"),
            "so" | "basically" if starts_clause(i) || texts[i].ends_with(',') => out[i] = Some("soft"),
            "you" if i + 1 < n && bare(texts[i + 1]) == "know" && ends_clause(texts[i + 1]) => {
                out[i] = Some("soft");
                out[i + 1] = Some("soft");
            }
            "i" if i + 1 < n && bare(texts[i + 1]) == "mean" && (texts[i + 1].ends_with(',') || starts_clause(i)) => {
                out[i] = Some("soft");
                out[i + 1] = Some("soft");
            }
            _ => {}
        }
    }
    out
}

/// Voice bursts shorter than 1 s with no word anywhere in them: possible fillers.
pub fn possible(voiced: &[Span], words: &[(f64, f64)]) -> Vec<Span> {
    voiced
        .iter()
        .filter(|v| v.len() < 1000.0 && v.len() >= 100.0)
        .filter(|v| !words.iter().any(|&(a, b)| v.overlaps(a - 150.0, b + 150.0)))
        .copied()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hard_and_soft_fillers_in_context() {
        let t = ["Okay,", "um,", "like,", "the", "loot", "is", "good.", "I", "mean,", "I", "like", "this.", "So", "we", "go,", "you", "know.", "Basically,", "push."];
        let k = tag(&t);
        let tagged: Vec<&str> = t.iter().zip(&k).filter(|(_, k)| k.is_some()).map(|(t, _)| *t).collect();
        assert_eq!(tagged, vec!["um,", "like,", "I", "mean,", "So", "you", "know.", "Basically,"]);
        assert_eq!(k[1], Some("hard"));
        assert_eq!(k[2], Some("soft"));
        assert_eq!(k[10], None, "\"I like this\" is not a filler");
    }
    #[test]
    fn possible_fillers_are_wordless_short_bursts() {
        let v = [Span { start_ms: 0.0, end_ms: 600.0 }, Span { start_ms: 2000.0, end_ms: 2500.0 }, Span { start_ms: 5000.0, end_ms: 7000.0 }];
        let p = possible(&v, &[(2100.0, 2400.0)]);
        assert_eq!(p, vec![Span { start_ms: 0.0, end_ms: 600.0 }]);
    }
}
