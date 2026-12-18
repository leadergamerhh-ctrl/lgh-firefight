//! Premiere Separate Tracks with real FFmpeg on generated recordings (every channel of every stream has its own tone,
//! plus sample-exact pulses): one WAV per stream holding only its own tones, the source format kept, sync to the
//! sample at the start and the end (a late stream, MKV priming, a 10-minute file), "only the parts I used", reuse,
//! cancel, a file Eclipse Slash didn't make, and the recordings never changed.
use firefight::ffmpeg::{Cancel, RunError, Tools};
use firefight::septracks::{extract, Source, WavItem, RECORD_FILE};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

const SR: u32 = 48000;
const TONES: [[u32; 2]; 6] = [[311, 353], [409, 457], [503, 557], [613, 661], [709, 769], [823, 877]];

fn tools() -> &'static Tools {
    static T: OnceLock<Tools> = OnceLock::new();
    T.get_or_init(Tools::find)
}

/// A scratch folder for one test, removed again when the test ends (passed or failed), so runs don't pile up.
struct Tmp(PathBuf);
impl std::ops::Deref for Tmp {
    type Target = PathBuf;
    fn deref(&self) -> &PathBuf {
        &self.0
    }
}
impl AsRef<Path> for Tmp {
    fn as_ref(&self) -> &Path {
        &self.0
    }
}
impl Drop for Tmp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn tmp(name: &str) -> Tmp {
    let d = std::env::temp_dir().join(format!("firefight-septracks-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    Tmp(d)
}

/// A recording like OBS writes: tiny video, then one AAC stream per entry of `layout` (1 = mono, 2 = stereo), each
/// channel its own tone, a 20 ms 1 kHz pulse at 0 and every `every` seconds, `late` = (stream, ms) starting late.
fn recording(dir: &Path, name: &str, layout: &[u32], secs: u32, every: u32, late: Option<(usize, u32)>) -> PathBuf {
    let out = dir.join(name);
    let mut c = Command::new(&tools().ffmpeg);
    c.args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", &format!("testsrc2=size=64x36:rate=60:duration={secs}")]);
    for (s, &ch) in layout.iter().enumerate() {
        // Peaks at −3 dBFS (tone + pulse), like a mastered game track: AAC can decode a little above a full-scale input.
        let pulse = format!("+0.45*sin(2*PI*1000*t)*lt(mod(t,{every}),0.02)");
        let [l, r] = TONES[s];
        let expr = if ch == 1 { format!("0.25*sin(2*PI*{l}*t){pulse}") } else { format!("0.25*sin(2*PI*{l}*t){pulse}|0.25*sin(2*PI*{r}*t){pulse}") };
        let off = late.filter(|(i, _)| *i == s).map(|(_, ms)| ms).unwrap_or(0);
        if off > 0 {
            c.args(["-itsoffset", &format!("{:.3}", off as f64 / 1000.0)]);
        }
        c.args(["-f", "lavfi", "-i", &format!("aevalsrc='{expr}':s={SR}:d={}", secs as f64 - off as f64 / 1000.0)]);
    }
    c.args(["-map", "0:v"]);
    for s in 0..layout.len() {
        c.args(["-map", &format!("{}:a", s + 1)]);
    }
    c.args(["-c:v", "libx264", "-preset", "ultrafast", "-crf", "45", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "256k"]);
    let st = c.arg(&out).status().unwrap();
    assert!(st.success(), "couldn't make {name}");
    out
}

fn item(stream: usize, name: &str) -> WavItem {
    WavItem { key: "test".into(), stream, file_name: name.into(), frames: None, fps_num: 60, fps_den: 1, channel: None }
}

fn sources(rec: &Path, n: usize) -> Vec<Source> {
    (0..n).map(|s| Source { item: item(s, &format!("rec_A{}_T{}.wav", s + 1, s + 1)), path: rec.to_path_buf() }).collect()
}

fn run(dir: &Path, src: &[Source]) -> firefight::septracks::WavReport {
    extract(tools(), dir, src, &Cancel::default(), &|_| {}).unwrap()
}

/// 24-bit PCM WAV → (channels, rate, samples per channel as f64 in −1..1).
fn read_wav(p: &Path) -> (u32, u32, Vec<Vec<f64>>) {
    let b = std::fs::read(p).unwrap();
    assert!(&b[0..4] == b"RIFF" || &b[0..4] == b"RF64", "not a WAV: {}", p.display());
    assert_eq!(&b[8..12], b"WAVE");
    let (mut i, mut ch, mut rate, mut bits) = (12usize, 0u32, 0u32, 0u16);
    loop {
        let id = &b[i..i + 4];
        let len = u32::from_le_bytes(b[i + 4..i + 8].try_into().unwrap()) as usize;
        if id == b"fmt " {
            ch = u16::from_le_bytes(b[i + 10..i + 12].try_into().unwrap()) as u32;
            rate = u32::from_le_bytes(b[i + 12..i + 16].try_into().unwrap());
            bits = u16::from_le_bytes(b[i + 22..i + 24].try_into().unwrap());
        }
        if id == b"data" {
            assert_eq!(bits, 24, "24-bit PCM");
            let data = &b[i + 8..(i + 8 + len).min(b.len())];
            let frames = data.len() / (3 * ch as usize);
            let mut out = vec![Vec::with_capacity(frames); ch as usize];
            for f in 0..frames {
                for (c, chan) in out.iter_mut().enumerate() {
                    let o = (f * ch as usize + c) * 3;
                    chan.push(((data[o] as i32) | ((data[o + 1] as i32) << 8) | ((data[o + 2] as i8 as i32) << 16)) as f64 / 8_388_608.0);
                }
            }
            return (ch, rate, out);
        }
        i += 8 + len + (len & 1);
    }
}

/// Level of `hz` in a Hann-windowed stretch of `x`, in dBFS (a full-scale sine reads 0 dB).
fn level_db(x: &[f64], hz: f64) -> f64 {
    let n = x.len() as f64;
    let (mut re, mut im, mut wsum) = (0.0, 0.0, 0.0);
    for (i, v) in x.iter().enumerate() {
        let w = 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / (n - 1.0)).cos();
        let a = 2.0 * std::f64::consts::PI * hz * i as f64 / SR as f64;
        re += v * w * a.cos();
        im -= v * w * a.sin();
        wsum += w;
    }
    20.0 * ((2.0 * (re * re + im * im).sqrt() / wsum).max(1e-12)).log10()
}

fn sha(p: &Path) -> (String, std::time::SystemTime) {
    (hex::encode(Sha256::digest(std::fs::read(p).unwrap())), std::fs::metadata(p).unwrap().modified().unwrap())
}

/// Each WAV holds exactly its own stream's tones (−12 dBFS, each on its own channel), and every other stream's tone is
/// below −60 dB. (A stereo stream's two channels are coded together by AAC, so they share a little of each other:
/// that is inside one stream and isn't checked here.)
fn check_separation(rec: &Path, layout: &[u32], dir: &Path) {
    let rep = run(dir, &sources(rec, layout.len()));
    assert_eq!(rep.items.len(), layout.len());
    for (s, &want_ch) in layout.iter().enumerate() {
        let r = &rep.items[s];
        assert!(r.skipped.is_none() && r.written, "{r:?}");
        let (ch, rate, chans) = read_wav(&r.path);
        assert_eq!((ch, rate), (want_ch, SR), "{}: channels and rate kept", r.file_name);
        assert_eq!((r.channels, r.sample_rate), (want_ch, SR));
        for (c, x) in chans.iter().enumerate() {
            // 0.5 s to 1.5 s: clear of the pulses.
            let seg = &x[SR as usize / 2..SR as usize * 3 / 2];
            let own = TONES[s][c] as f64;
            let l = level_db(seg, own);
            assert!((l + 12.04).abs() < 1.0, "{} ch{c}: own tone at {l:.1} dB", r.file_name);
            if want_ch == 2 {
                let other = level_db(seg, TONES[s][1 - c] as f64);
                assert!(other < l - 30.0, "{} ch{c}: left and right are swapped or mixed ({other:.1} dB)", r.file_name);
            }
            for (o, pair) in TONES.iter().enumerate().take(layout.len()) {
                if o == s {
                    continue;
                }
                for (oc, &hz) in pair.iter().enumerate().take(layout[o] as usize) {
                    let l = level_db(seg, hz as f64);
                    assert!(l < -60.0, "{} ch{c}: stream {} ch{oc}'s tone ({hz} Hz) leaks in at {l:.1} dB", r.file_name, o + 1);
                }
            }
        }
    }
}

#[test]
fn every_stream_gets_its_own_wav_with_only_its_own_audio() {
    let d = tmp("sep");
    for (name, layout) in [("st4.mp4", vec![2, 2, 2, 2]), ("st4.mkv", vec![2, 2, 2, 2]), ("st6.mkv", vec![2, 2, 2, 2, 2, 2]), ("mixed.mkv", vec![2, 1, 2, 1])] {
        let rec = recording(&d, name, &layout, 3, 2, None);
        let before = sha(&rec);
        check_separation(&rec, &layout, &d.join(format!("{name}_audio")));
        assert_eq!(sha(&rec), before, "{name} untouched (content and modified time)");
    }
}

/// The source stream as FFmpeg decodes it, in the file's own timeline: (first sample's time in seconds, samples of
/// channel 0). The reference for the sync checks.
fn reference(rec: &Path, stream: usize) -> (f64, Vec<f64>) {
    let pts = Command::new(&tools().ffprobe)
        .args(["-v", "error", "-select_streams", &format!("a:{stream}"), "-show_frames", "-read_intervals", "%+0.5", "-show_entries", "frame=pts_time", "-of", "csv=p=0"])
        .arg(rec)
        .output()
        .unwrap();
    let first: f64 = String::from_utf8_lossy(&pts.stdout).lines().next().unwrap().trim().trim_end_matches(',').parse().unwrap();
    let raw = Command::new(&tools().ffmpeg).args(["-v", "error", "-copyts", "-i"]).arg(rec).args(["-map", &format!("0:a:{stream}"), "-f", "f32le", "-"]).output().unwrap();
    let ch = firefight::septracks::stream_info(tools(), rec, stream).unwrap().channels as usize;
    let s: Vec<f64> = raw.stdout.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap()) as f64).collect();
    // A 24-bit WAV holds −1 … just under +1: the reference is held to the same range.
    (first, s.chunks_exact(ch).map(|f| f[0].clamp(-1.0, 8_388_607.0 / 8_388_608.0)).collect())
}

/// The lag (WAV index − reference index) that makes `wav` match `refr` around WAV sample `at`, searched ±`span`
/// around `expect`, and how close the match is (largest sample difference).
fn best_lag(wav: &[f64], refr: &[f64], at: usize, expect: i64, span: i64) -> (i64, f64) {
    let win = 4800usize;
    let mut best = (i64::MIN, f64::MAX, f64::MAX);
    for lag in expect - span..=expect + span {
        let (mut ssd, mut mx) = (0.0, 0.0f64);
        for (i, w) in wav.iter().enumerate().skip(at).take(win) {
            let j = i as i64 - lag;
            let r = if j >= 0 && (j as usize) < refr.len() { refr[j as usize] } else { 0.0 };
            let d = w - r;
            ssd += d * d;
            mx = mx.max(d.abs());
        }
        if ssd < best.1 {
            best = (lag, ssd, mx);
        }
    }
    (best.0, best.2)
}

/// First sample at or after `from` where the 1 kHz pulse starts (after up to 10 ms of the steady tone).
fn onset(x: &[f64], from: usize) -> usize {
    (from..x.len()).find(|&i| x[i].abs() > 0.4 && x[i.saturating_sub(480)..i].iter().all(|v| v.abs() <= 0.4)).unwrap()
}

/// Sync: WAV sample 0 is the first video frame, to the sample, at the start and at the end of the file.
fn check_sync(rec: &Path, n: usize, dir: &Path, every_s: u32, late: Option<(usize, u32)>) {
    let rep = run(dir, &sources(rec, n));
    let info = firefight::septracks::stream_info(tools(), rec, 0).unwrap();
    let v0 = info.video_start_ms / 1000.0;
    let mut onsets = Vec::new();
    for s in 0..n {
        let (_, _, wav) = read_wav(&rep.items[s].path);
        let wav = &wav[0];
        let (first, refr) = reference(rec, s);
        // Where reference sample 0 should land in the WAV.
        let expect = ((first - v0) * SR as f64).round() as i64;
        let start = onset(wav, 0).saturating_sub(1000);
        let end = onset(wav, wav.len() - SR as usize * (every_s as usize) - 2400).saturating_sub(1000);
        let mut lags = Vec::new();
        for (where_, at) in [("start", start), ("end", end)] {
            let (lag, diff) = best_lag(wav, &refr, at, expect, 64);
            assert!((lag - expect).abs() <= 1, "{} stream {s} at the {where_}: off by {} samples", rec.display(), lag - expect);
            assert!(diff < 1e-5, "{} stream {s} at the {where_}: not the same audio (max diff {diff})", rec.display());
            lags.push(lag);
        }
        // No drift, measured exactly: the WAV matches its own source sample for sample at the same lag at both ends.
        assert_eq!(lags[0], lags[1], "{} stream {s}: drifted {} samples between the start and the end", rec.display(), lags[1] - lags[0]);
        onsets.push((onset(wav, 0), onset(wav, wav.len() - SR as usize * every_s as usize - 2400)));
    }
    // Against the truth: on-time streams start together; a late stream's first pulse is its delay later (the
    // container stores times to the millisecond, so ±1 ms there). Across streams the pulse spacing may differ by one
    // sample: each stream is AAC-encoded on its own, so where a pulse crosses the 0.4 threshold can move by a sample
    // (it did with the Windows FFmpeg build). Drift itself is checked exactly above, per stream against its source.
    let (s0, e0) = onsets[0];
    for (s, &(a, e)) in onsets.iter().enumerate() {
        let delay = late.filter(|(i, _)| *i == s).map(|(_, ms)| ms as i64 * SR as i64 / 1000).unwrap_or(0);
        assert!((a as i64 - s0 as i64 - delay).abs() <= 48, "stream {s} starts {} samples from stream 0, want {delay}", a as i64 - s0 as i64);
        let gap = (e as i64 - a as i64) - (e0 as i64 - s0 as i64);
        assert!(gap.abs() <= 1, "stream {s}: first-to-last pulse differs from stream 0's by {gap} samples");
    }
}

#[test]
fn a_late_stream_and_mkv_priming_line_up_with_the_video() {
    let d = tmp("sync");
    for name in ["late.mp4", "late.mkv"] {
        let rec = recording(&d, name, &[2, 2, 2, 2], 4, 2, Some((2, 120)));
        check_sync(&rec, 4, &d.join(format!("{name}_audio")), 2, Some((2, 120)));
    }
}

#[test]
fn ten_minutes_end_in_sync() {
    let d = tmp("long");
    let rec = recording(&d, "long.mkv", &[2, 2], 600, 10, None);
    let t = Instant::now();
    check_sync(&rec, 2, &d.join("long_audio"), 10, None);
    let (_, _, w) = read_wav(&d.join("long_audio/rec_A1_T1.wav"));
    let first = onset(&w[0], 0);
    let last = onset(&w[0], w[0].len() - 10 * SR as usize - 2400);
    assert_eq!(last - first, 59 * 10 * SR as usize, "the last pulse is exactly 590 s after the first");
    eprintln!("10 min × 2 streams extracted and checked in {:.1} s", t.elapsed().as_secs_f64());
}

#[test]
fn only_the_parts_used_joins_exact_ranges() {
    let d = tmp("ranges");
    let rec = recording(&d, "r.mp4", &[2, 2], 6, 2, None);
    let whole = run(&d.join("whole"), &sources(&rec, 1));
    let (_, _, w) = read_wav(&whole.items[0].path);
    let ranged = Source { item: WavItem { frames: Some(vec![[30, 150], [240, 300]]), ..item(0, "rec_A1_parts.wav") }, path: rec.clone() };
    let rep = run(&d.join("parts"), &[ranged]);
    let (ch, _, p) = read_wav(&rep.items[0].path);
    assert_eq!(ch, 2);
    assert_eq!(p[0].len(), (120 + 60) * 800, "exactly 180 frames of 800 samples");
    for c in 0..2 {
        assert_eq!(&p[c][..120 * 800], &w[c][30 * 800..150 * 800], "first range is the same audio, sample for sample");
        assert_eq!(&p[c][120 * 800..], &w[c][240 * 800..300 * 800], "second range follows straight after it");
    }
}

#[test]
fn a_second_export_reuses_unchanged_wavs_and_redoes_changed_ones() {
    let d = tmp("reuse");
    let rec = recording(&d, "a.mkv", &[2, 2, 2, 2], 3, 2, None);
    let out = d.join("a_audio");
    let first = run(&out, &sources(&rec, 4));
    assert!(first.items.iter().all(|r| r.written && !r.reused));
    let stamps: Vec<_> = first.items.iter().map(|r| sha(&r.path)).collect();
    let t = Instant::now();
    let again = run(&out, &sources(&rec, 4));
    assert!(t.elapsed() < Duration::from_secs(5), "re-export with every WAV reused takes {:?}", t.elapsed());
    assert!(again.items.iter().all(|r| r.reused && !r.written), "{again:?}");
    assert_eq!(again.items.iter().map(|r| sha(&r.path)).collect::<Vec<_>>(), stamps, "reused WAVs are left exactly as they were");
    // The recording changes (a new modified time): its WAVs are written again, over Eclipse Slash's own files.
    let f = std::fs::File::options().write(true).open(&rec).unwrap();
    f.set_modified(std::time::SystemTime::now() + Duration::from_secs(5)).unwrap();
    drop(f);
    let redo = run(&out, &sources(&rec, 4));
    assert!(redo.items.iter().all(|r| r.written && !r.reused && r.skipped.is_none()), "{redo:?}");
    assert!(out.join(RECORD_FILE).exists());
    assert!(std::fs::read_dir(&out).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().contains("firefight-part")), "no temp files left");
}

#[test]
fn a_wav_eclipse_slash_didnt_make_is_left_alone() {
    let d = tmp("foreign");
    let rec = recording(&d, "a.mp4", &[2, 2], 2, 1, None);
    let out = d.join("a_audio");
    std::fs::create_dir_all(&out).unwrap();
    let mine = out.join("rec_A2_T2.wav");
    std::fs::write(&mine, b"Hayden's own file").unwrap();
    let rep = run(&out, &sources(&rec, 2));
    assert!(rep.items[0].written);
    let why = rep.items[1].skipped.as_deref().unwrap();
    assert!(why.contains("didn't make it"), "{why}");
    assert_eq!(std::fs::read(&mine).unwrap(), b"Hayden's own file");
}

#[test]
fn cancel_removes_the_half_written_wavs_and_keeps_the_last_export() {
    let d = tmp("cancel");
    let rec = recording(&d, "a.mkv", &[2, 2, 2], 20, 2, None);
    let out = d.join("a_audio");
    // An earlier export of stream 1 only.
    let earlier = run(&out, &sources(&rec, 1));
    let kept = sha(&earlier.items[0].path);
    // The recording changes, then a new export is cancelled as soon as it starts writing.
    let f = std::fs::File::options().write(true).open(&rec).unwrap();
    f.set_modified(std::time::SystemTime::now() + Duration::from_secs(5)).unwrap();
    drop(f);
    let cancel = Cancel::default();
    let c2 = cancel.clone();
    let r = extract(tools(), &out, &sources(&rec, 3), &cancel, &move |p| {
        if p > 0.0 {
            c2.set();
        }
    });
    assert!(matches!(r, Err(RunError::Cancelled)), "{r:?}");
    let names: Vec<String> = std::fs::read_dir(&out).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
    assert!(names.iter().all(|n| !n.contains("firefight-part")), "temp files removed: {names:?}");
    assert!(!names.iter().any(|n| n == "rec_A2_T2.wav" || n == "rec_A3_T3.wav"), "nothing new put in place: {names:?}");
    assert_eq!(sha(&earlier.items[0].path), kept, "the earlier WAV is untouched");
}

#[test]
fn an_offline_recording_or_missing_stream_is_listed_not_dropped() {
    let d = tmp("offline");
    let rec = recording(&d, "a.mp4", &[2], 2, 1, None);
    let gone = Source { item: item(0, "gone_A1_Mix.wav"), path: d.join("not-here.mkv") };
    let no_stream = Source { item: item(3, "a_A4_Party.wav"), path: rec.clone() };
    let ok = Source { item: item(0, "a_A1_Mix.wav"), path: rec };
    let rep = run(&d.join("out"), &[gone, no_stream, ok]);
    assert!(rep.items[0].skipped.as_deref().unwrap().contains("offline"));
    assert!(rep.items[1].skipped.as_deref().unwrap().contains("no audio track 4"), "{:?}", rep.items[1]);
    assert!(rep.items[2].written);
}

#[test]
fn a_split_channel_is_its_own_mono_wav_sample_for_sample() {
    let d = tmp("split");
    let rec = recording(&d, "r.mkv", &[2, 2], 3, 2, None);
    let whole = run(&d.join("whole"), &[Source { item: item(1, "r_A2.wav"), path: rec.clone() }]);
    let (_, _, w) = read_wav(&whole.items[0].path);
    let left = Source { item: WavItem { channel: Some(0), ..item(1, "r_A2_L.wav") }, path: rec.clone() };
    let right = Source { item: WavItem { channel: Some(1), ..item(1, "r_A2_R.wav") }, path: rec.clone() };
    let rep = run(&d.join("parts"), &[left, right]);
    for (c, r) in rep.items.iter().enumerate() {
        assert_eq!(r.channels, 1, "{}", r.file_name);
        let (ch, sr, s) = read_wav(&r.path);
        assert_eq!((ch, sr), (1, SR));
        assert_eq!(s[0], w[c], "channel {c} copied unchanged and in sync");
    }
    let bad = Source { item: WavItem { channel: Some(2), ..item(1, "r_A2_X.wav") }, path: rec };
    let rep = run(&d.join("bad"), &[bad]);
    assert!(rep.items[0].skipped.as_deref().is_some_and(|m| m.contains("no channel 3")), "{:?}", rep.items[0].skipped);
}

/// §8.8 performance: 1 hour × 4 stereo streams (OBS-like AAC) to 4 WAVs, then the re-export reusing them.
/// Ignored by default (it writes ~4 GB): `cargo test --release --test septracks -- --ignored --nocapture one_hour`.
#[test]
#[ignore]
fn one_hour_of_four_streams_in_under_two_minutes_and_a_cached_re_export_in_five_seconds() {
    let dir = tmp("hour");
    let rec = recording(&dir, "hour.mp4", &[2, 2, 2, 2], 3600, 600, None);
    let out = dir.join("out");
    let src = sources(&rec, 4);
    let t0 = std::time::Instant::now();
    let r = run(&out, &src);
    let first = t0.elapsed().as_secs_f64();
    assert_eq!(r.items.iter().filter(|i| i.skipped.is_none()).count(), 4);
    let t1 = std::time::Instant::now();
    let again = run(&out, &src);
    let second = t1.elapsed().as_secs_f64();
    assert!(again.items.iter().all(|i| i.reused), "the re-export should reuse every WAV");
    let bytes: u64 = (0..4).map(|s| std::fs::metadata(out.join(&src[s].item.file_name)).unwrap().len()).sum();
    println!("PERF 1 h × 4 stereo streams: first export {first:.1} s ({:.2} GB of WAV), cached re-export {second:.2} s", bytes as f64 / 1e9);
    assert!(first <= 120.0, "first export took {first:.1} s (budget 120 s)");
    assert!(second <= 5.0, "cached re-export took {second:.2} s (budget 5 s)");
}
