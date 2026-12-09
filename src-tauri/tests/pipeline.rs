//! §4.8 / §11.3: the real media pipeline, end to end, on media generated here with FFmpeg (nothing committed).
//! MP4 H.264 with 4 tracks, MKV H.264 with 4 tracks, MP4 HEVC with 3 tracks, MP4 with one mixed track (62 s, so the
//! proxy is built from two chunks and joined). Each audio track carries its own tone, so per-track extraction can be
//! checked by ear (well, by Goertzel). The generated "footage folder" is hashed before and after: it must not change.
//! The classify → Auto rough cut → XML half of §11.3 runs on the real 6-minute fixtures in `npm run test:truth`.
use firefight::ffmpeg::{command, Cancel, Tools};
use firefight::media::{cache, jobs::Queue, pipeline, remux};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

const TONES: [f64; 4] = [300.0, 500.0, 700.0, 900.0];
const NAMES: [&str; 4] = ["Mix", "Mic", "Game", "Party"];

struct Fixture {
    file: &'static str,
    vcodec: &'static str,
    tracks: usize,
    secs: u32,
}

const FIXTURES: [Fixture; 4] = [
    Fixture { file: "h264-4trk.mp4", vcodec: "libx264", tracks: 4, secs: 8 },
    Fixture { file: "h264-4trk.mkv", vcodec: "libx264", tracks: 4, secs: 8 },
    Fixture { file: "hevc-3trk.mp4", vcodec: "libx265", tracks: 3, secs: 8 },
    Fixture { file: "mixonly-62s.mp4", vcodec: "libx264", tracks: 1, secs: 62 },
];

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("firefight-it-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn run(tools: &Tools, args: &[String]) {
    let o = command(&tools.ffmpeg).args(["-hide_banner", "-loglevel", "error"]).args(args).output().expect("FFmpeg must be installed for the pipeline test (scripts/fetch-ffmpeg.ps1 or apt install ffmpeg)");
    assert!(o.status.success(), "ffmpeg {:?} failed: {}", args, String::from_utf8_lossy(&o.stderr));
}

fn make(tools: &Tools, dir: &Path, f: &Fixture) -> PathBuf {
    let out = dir.join(f.file);
    let size = if f.secs > 10 { "320x180" } else { "640x360" };
    let mut a: Vec<String> = vec!["-y".into(), "-f".into(), "lavfi".into(), "-i".into(), format!("testsrc2=s={size}:r=60:d={}", f.secs)];
    for t in TONES.iter().take(f.tracks) {
        a.extend(["-f".into(), "lavfi".into(), "-i".into(), format!("sine=f={t}:sample_rate=48000:d={}", f.secs)]);
    }
    a.extend(["-map".into(), "0:v".into()]);
    for i in 0..f.tracks {
        a.extend(["-map".into(), format!("{}:a", i + 1)]);
    }
    a.extend(["-c:v".into(), f.vcodec.into(), "-preset".into(), "ultrafast".into(), "-pix_fmt".into(), "yuv420p".into(), "-g".into(), "120".into()]);
    if f.vcodec == "libx265" {
        a.extend(["-tag:v".into(), "hvc1".into(), "-x265-params".into(), "log-level=error".into()]);
    }
    a.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "128k".into(), "-ac".into(), "2".into()]);
    for i in 0..f.tracks {
        let n = if f.tracks == 1 { "Mix" } else { NAMES[i] };
        a.extend([format!("-metadata:s:a:{i}"), format!("title={n}"), format!("-metadata:s:a:{i}"), format!("handler_name={n}")]);
    }
    a.push(out.display().to_string());
    run(tools, &a);
    out
}

fn hash_dir(d: &Path) -> BTreeMap<String, String> {
    let mut m = BTreeMap::new();
    for e in std::fs::read_dir(d).unwrap() {
        let p = e.unwrap().path();
        let bytes = std::fs::read(&p).unwrap();
        m.insert(p.file_name().unwrap().to_string_lossy().to_string(), hex::encode(Sha256::digest(&bytes)));
    }
    m
}

fn ffprobe(tools: &Tools, args: &[&str], file: &Path) -> String {
    let o = command(&tools.ffprobe).args(["-v", "error"]).args(args).arg(file).output().unwrap();
    assert!(o.status.success(), "ffprobe failed on {}: {}", file.display(), String::from_utf8_lossy(&o.stderr));
    String::from_utf8_lossy(&o.stdout).trim().to_string()
}

/// Strength of one frequency in a signal (Goertzel).
fn goertzel(x: &[f32], sr: f64, f: f64) -> f64 {
    let w = 2.0 * std::f64::consts::PI * f / sr;
    let c = 2.0 * w.cos();
    let (mut s1, mut s2) = (0.0f64, 0.0f64);
    for &v in x {
        let s0 = v as f64 + c * s1 - s2;
        s2 = s1;
        s1 = s0;
    }
    s1 * s1 + s2 * s2 - c * s1 * s2
}

fn dominant_tone(tools: &Tools, file: &Path) -> f64 {
    let o = command(&tools.ffmpeg).args(["-v", "error", "-i"]).arg(file).args(["-ac", "1", "-ar", "8000", "-f", "f32le", "-"]).output().unwrap();
    assert!(o.status.success());
    let x: Vec<f32> = o.stdout.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    assert!(x.len() > 8000, "{} decoded to only {} samples", file.display(), x.len());
    *TONES.iter().max_by(|a, b| goertzel(&x, 8000.0, **a).total_cmp(&goertzel(&x, 8000.0, **b))).unwrap()
}

fn run_queue(tools: &Arc<Tools>, entries: &[cache::Entry]) {
    let q = Queue::new(pipeline::runner(tools.clone()), Box::new(|_| {}), None);
    for e in entries {
        pipeline::enqueue(&q, e);
    }
    assert!(q.wait_idle(Duration::from_secs(600)), "jobs didn't finish in 10 minutes");
    for j in q.snapshot() {
        assert!(matches!(j.status, firefight::media::jobs::Status::Done), "{:?} job for {} ended as {:?}: {:?}", j.kind, j.label, j.status, j.note);
    }
}

#[test]
fn real_pipeline_on_generated_media() {
    let home = tmp("home");
    std::env::set_var("FIREFIGHT_HOME", &home);
    let tools = Arc::new(Tools::find());
    assert!(tools.ok(), "FFmpeg not found ({})", tools.version);
    let footage = tmp("footage");
    let files: Vec<PathBuf> = FIXTURES.iter().map(|f| make(&tools, &footage, f)).collect();
    let before = hash_dir(&footage);

    // READING: probe every file, every track, read-only.
    let entries: Vec<cache::Entry> = files.iter().map(|f| pipeline::import(&tools, f).unwrap()).collect();
    for (e, f) in entries.iter().zip(&FIXTURES) {
        assert_eq!(e.probe.audio.len(), f.tracks, "{}: audio tracks", f.file);
        let v = e.probe.video.as_ref().unwrap();
        assert_eq!((v.fps_num, v.fps_den), (60, 1), "{}: frame rate", f.file);
        assert_eq!(v.codec, if f.vcodec == "libx265" { "hevc" } else { "h264" }, "{}: codec", f.file);
        assert!((e.probe.duration_ms - f.secs as f64 * 1000.0).abs() < 100.0, "{}: duration {}", f.file, e.probe.duration_ms);
        if f.tracks == 4 {
            let titles: Vec<_> = e.probe.audio.iter().map(|t| t.title.clone().unwrap_or_default()).collect();
            assert_eq!(titles, NAMES, "{}: OBS track names", f.file);
        }
    }
    // Instant playable: an H.264 MP4 plays as is; nothing else does until its step runs.
    assert_eq!(entries[0].done.playable.as_deref(), Some("source"));
    assert_eq!(entries[1].done.playable, None);
    assert_eq!(entries[2].done.playable, None);

    run_queue(&tools, &entries);

    for (e, f) in entries.iter().zip(&FIXTURES) {
        let e = cache::load(&e.fp.key).unwrap();
        let dir = cache::dir_for(&e.fp.key);
        // Per-track audio: one file per track, each holding its own tone.
        assert_eq!(e.done.audio.len(), f.tracks, "{}: extracted tracks", f.file);
        for (i, n) in e.done.audio.iter().enumerate() {
            assert_eq!(dominant_tone(&tools, &dir.join(n)), TONES[i], "{}: {n} should hold track {}'s tone", f.file, i + 1);
        }
        // Analysis and filmstrip.
        assert!(e.done.analysis && dir.join("lanes.bin").metadata().unwrap().len() > 0, "{}: analysis lanes", f.file);
        assert!(e.done.filmstrip, "{}: filmstrip", f.file);
        // Proxy: 960×540, keyframe every 6 frames (0.1 s), the whole length (±1 frame).
        assert!(e.done.proxy, "{}: proxy", f.file);
        let proxy = dir.join("proxy.mp4");
        assert_eq!(ffprobe(&tools, &["-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0"], &proxy), "960,540");
        let keys: Vec<f64> = ffprobe(&tools, &["-select_streams", "v:0", "-skip_frame", "nokey", "-show_entries", "frame=pts_time", "-of", "csv=p=0"], &proxy).lines().filter_map(|l| l.trim().trim_end_matches(',').parse().ok()).collect();
        assert!(keys.len() > 10);
        for w in keys.windows(2) {
            assert!((w[1] - w[0] - 0.1).abs() < 0.002, "{}: keyframes at {} and {}", f.file, w[0], w[1]);
        }
        let frames: f64 = ffprobe(&tools, &["-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0"], &proxy).parse().unwrap();
        assert!((frames - f.secs as f64 * 60.0).abs() <= 1.0, "{}: proxy has {frames} frames", f.file);
    }
    // The MKV got a video-only stream copy that plays straight away; HEVC waits for the proxy.
    let mkv = cache::load(&entries[1].fp.key).unwrap();
    assert_eq!(mkv.done.playable.as_deref(), Some("playable.mp4"));
    let pm = cache::dir_for(&mkv.fp.key).join("playable.mp4");
    assert_eq!(ffprobe(&tools, &["-show_entries", "stream=codec_type,codec_name", "-of", "csv=p=0"], &pm), "h264,video");
    assert_eq!(cache::load(&entries[2].fp.key).unwrap().done.playable, None);

    // Cache hit after rename: a renamed copy (same bytes, same modified time) is the same recording.
    let moved = tmp("moved");
    let copy = moved.join("copy.mp4");
    std::fs::copy(&files[0], &copy).unwrap();
    std::fs::File::options().write(true).open(&copy).unwrap().set_modified(std::fs::metadata(&files[0]).unwrap().modified().unwrap()).unwrap();
    let renamed = moved.join("Renamed session.mp4");
    std::fs::rename(&copy, &renamed).unwrap();
    let again = pipeline::import(&tools, &renamed).unwrap();
    assert_eq!(again.fp.key, entries[0].fp.key, "rename keeps the cache key");
    assert!(again.done.analysis && again.done.proxy, "nothing to redo after a rename");

    // Relink: same content with a new modified time moves the cache to the new key; different content is refused.
    std::fs::File::options().write(true).open(&renamed).unwrap().set_modified(std::time::SystemTime::now() - Duration::from_secs(3600)).unwrap();
    let (fp, same) = cache::relink(&entries[0].fp, &renamed).unwrap();
    assert!(same && fp.key != entries[0].fp.key && cache::load(&fp.key).unwrap().done.proxy, "relink keeps the work");
    let (_, same) = cache::relink(&entries[0].fp, &files[1]).unwrap();
    assert!(!same, "a different recording is not accepted as the same one");

    // The footage folder: no file created, changed or deleted.
    assert_eq!(hash_dir(&footage), before, "the footage folder must be byte-identical");
    let _ = std::fs::remove_dir_all(&home);
    let _ = std::fs::remove_dir_all(&moved);
    let _ = std::fs::remove_dir_all(&footage);
}

#[test]
fn premiere_mp4_copy_is_lossless_and_never_overwrites() {
    let tools = Tools::find();
    let dir = tmp("remux");
    let src = make(&tools, &dir, &FIXTURES[1]);
    let original = std::fs::read(&src).unwrap();
    std::fs::write(dir.join("h264-4trk.mp4"), b"someone else's file").unwrap();
    let out = remux::remux_for_premiere(&tools, &src, &Cancel::default(), 8000.0, &|_| {}).unwrap();
    assert_ne!(out, dir.join("h264-4trk.mp4"), "never overwrites an existing file");
    assert_eq!(std::fs::read(dir.join("h264-4trk.mp4")).unwrap(), b"someone else's file");
    assert_eq!(std::fs::read(&src).unwrap(), original, "the MKV is untouched");
    // Every stream copied, nothing re-encoded: same packet count and the 4 audio tracks.
    let streams = ffprobe(&tools, &["-show_entries", "stream=codec_type", "-of", "csv=p=0"], &out);
    assert_eq!(streams.lines().filter(|l| *l == "audio").count(), 4);
    let pk = |f: &Path| ffprobe(&tools, &["-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0"], f);
    assert_eq!(pk(&out), pk(&src));
    let _ = std::fs::remove_dir_all(&dir);
}
