//! Cinematic Open's shot finder and music analysis on real files made by FFmpeg: a "gameplay" clip with static
//! HUD-like panels in the corners over a moving picture, the same clip without them, a slow push-in, a silhouette,
//! and click-track music read back through the decoder.
use firefight::cinematic::{hud::Hud, music, shots};
use firefight::ffmpeg::{command, Cancel, Tools};
use std::path::{Path, PathBuf};

fn make(tools: &Tools, dir: &Path, name: &str, args: &[&str]) -> PathBuf {
    let out = dir.join(name);
    let st = command(&tools.ffmpeg).args(["-hide_banner", "-loglevel", "error", "-y"]).args(args).arg(&out).status().expect("ffmpeg");
    assert!(st.success(), "making {name}");
    out
}

/// One app home for every test in this file (tests run in parallel threads, and the home is an environment variable).
fn home() -> &'static Path {
    static H: std::sync::OnceLock<tempfile::TempDir> = std::sync::OnceLock::new();
    let d = H.get_or_init(|| tempfile::tempdir().unwrap()).path();
    std::env::set_var("FIREFIGHT_HOME", d);
    d
}

const MOVING: &str = "testsrc2=s=640x360:r=30:d=12,scroll=h=0.003:v=0.001";

fn hud_graph() -> String {
    // Four static, sharp-edged panels where Fortnite keeps its HUD.
    let panel = |w: u32, h: u32, l: &str| format!("smptebars=s={w}x{h}:r=30:d=12,drawgrid=w=8:h=8:t=1:c=white[{l}]");
    format!(
        "{MOVING}[b];{};{};{};{};[b][m]overlay=524:8[o1];[o1][h]overlay=8:290[o2];[o2][k]overlay=400:292[o3];[o3][f]overlay=4:112",
        panel(104, 94, "m"),
        panel(190, 62, "h"),
        panel(232, 60, "k"),
        panel(140, 86, "f")
    )
}

#[test]
fn shot_finder_on_fixture_clips() {
    let tools = Tools::find();
    let dir = tempfile::tempdir().unwrap();
    let c = Cancel::default();
    let hud = make(&tools, dir.path(), "hud.mp4", &["-f", "lavfi", "-i", &hud_graph(), "-pix_fmt", "yuv420p"]);
    let clean = make(&tools, dir.path(), "clean.mp4", &["-f", "lavfi", "-i", MOVING, "-pix_fmt", "yuv420p"]);
    let push = make(&tools, dir.path(), "push.mp4", &["-f", "lavfi", "-i", "testsrc2=s=1280x720:d=0.04", "-vf", "zoompan=z='1+0.0015*on':d=240:s=640x360:fps=30", "-pix_fmt", "yuv420p"]);
    let sil = make(&tools, dir.path(), "sil.mp4", &["-f", "lavfi", "-i", "color=c=0xc8dcf0:s=640x360:r=30:d=6,drawbox=x=270:y=110:w=100:h=250:color=black:t=fill", "-pix_fmt", "yuv420p"]);

    let ix = |p: &Path, ms: f64| shots::run(&tools, p, ms, &c, &|_| {}, &|| Ok(())).unwrap();
    let h = ix(&hud, 12_000.0);
    let n = ix(&clean, 12_000.0);
    // HUD detection: at least 95 % of windows right across both clips.
    let right = h.windows.iter().filter(|w| w.hud == Hud::Full).count() + n.windows.iter().filter(|w| w.hud == Hud::None).count();
    let total = h.windows.len() + n.windows.len();
    assert!(total >= 4, "{total} windows");
    assert!(right as f64 / total as f64 >= 0.95, "HUD right in {right}/{total}: {:?} / {:?}", h.windows.iter().map(|w| w.hud).collect::<Vec<_>>(), n.windows.iter().map(|w| w.hud).collect::<Vec<_>>());
    assert!(!h.cinematic && n.cinematic);

    let p = ix(&push, 8_000.0);
    assert!(p.windows.iter().all(|w| w.mv == shots::Move::Push), "{:?}", p.windows.iter().map(|w| w.mv).collect::<Vec<_>>());
    let s = ix(&sil, 6_000.0);
    assert!(s.windows.iter().all(|w| w.look.silhouette > 0.5 && w.mv == shots::Move::Static && w.hud == Hud::None), "{:?}", s.windows);

    // Deterministic: the same file gives the same index.
    assert_eq!(serde_json::to_string(&ix(&push, 8_000.0)).unwrap(), serde_json::to_string(&p).unwrap());
}

#[test]
fn music_from_a_real_file() {
    let tools = Tools::find();
    let dir = tempfile::tempdir().unwrap();
    // A 128 BPM click track written as WAV (via FFmpeg, so it goes through the real decoder).
    let x = music::click_track(128.0, 20.0, None);
    let raw = dir.path().join("clicks.f32");
    std::fs::write(&raw, x.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()).unwrap();
    let wav = make(&tools, dir.path(), "clicks.mp3", &["-f", "f32le", "-ar", "22050", "-ac", "1", "-i", raw.to_str().unwrap(), "-b:a", "192k"]);
    let a = music::analyse_file(&tools, &wav, &Cancel::default()).unwrap();
    assert!((a.bpm - 128.0).abs() <= 1.0, "bpm {}", a.bpm);
    assert!((a.duration_ms - 20_000.0).abs() < 200.0);
    // Not music at all: a plain-English error.
    let bad = dir.path().join("not-music.mp3");
    std::fs::write(&bad, b"hello").unwrap();
    let e = music::analyse_file(&tools, &bad, &Cancel::default()).unwrap_err();
    assert!(e.to_string().contains("Can't read this file"));
}

#[test]
fn music_file_is_cached_listed_and_never_changed() {
    let tools = Tools::find();
    let dir = tempfile::tempdir().unwrap();
    home();
    let songs = dir.path().join("Music");
    std::fs::create_dir_all(&songs).unwrap();
    let x = music::click_track(120.0, 24.0, Some(12_000.0));
    let raw = dir.path().join("song.f32");
    std::fs::write(&raw, x.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()).unwrap();
    let song = make(&tools, &songs, "Night Song.wav", &["-f", "f32le", "-ar", "22050", "-ac", "1", "-i", raw.to_str().unwrap()]);
    std::fs::write(songs.join("notes.txt"), b"not a song").unwrap();
    let before = std::fs::read(&song).unwrap();
    let modified = std::fs::metadata(&song).unwrap().modified().unwrap();

    // Not analysed yet: listed with its name and size only.
    let l = music::list_folder(&songs).unwrap();
    assert_eq!(l.len(), 1, "only audio files are listed");
    assert_eq!(l[0].name, "Night Song.wav");
    assert!(l[0].bpm.is_none());

    let m = firefight::cinematic::cmd::music_file(&tools, &song).unwrap();
    assert!((m.analysis.bpm - 120.0).abs() <= 1.0, "bpm {}", m.analysis.bpm);
    let drop = m.analysis.drop_ms.expect("a drop");
    assert!((drop - 12_250.0).abs() <= 500.0, "drop {drop}");
    assert!((m.duration_ms - 24_000.0).abs() < 200.0);
    // Second time: from the cache, identical.
    let m2 = firefight::cinematic::cmd::music_file(&tools, &song).unwrap();
    assert_eq!(m.analysis, m2.analysis);
    assert_eq!(m.key, m2.key);
    // Now the folder list knows its tempo and energy.
    let l = music::list_folder(&songs).unwrap();
    assert!((l[0].bpm.unwrap() - 120.0).abs() <= 1.0);
    assert_eq!(l[0].energy.len(), 24);
    // Read-only: the song and its folder are exactly as before.
    assert_eq!(std::fs::read(&song).unwrap(), before);
    assert_eq!(std::fs::metadata(&song).unwrap().modified().unwrap(), modified);
    let mut names: Vec<String> = std::fs::read_dir(&songs).unwrap().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
    names.sort();
    assert_eq!(names, ["Night Song.wav", "notes.txt"]);
    // Not audio, or not there: plain English.
    assert!(firefight::cinematic::cmd::music_file(&tools, &songs.join("notes.txt")).unwrap_err().contains("Can't read this file"));
    assert!(firefight::cinematic::cmd::music_file(&tools, &songs.join("gone.mp3")).unwrap_err().contains("offline"));
}

#[test]
fn intro_preview_render_has_the_intro_length_and_frame_rate_and_leaves_sources_alone() {
    use firefight::export::{render_params, MusicMix, RenderParams, Segment};
    let tools = Tools::find();
    home();
    let dir = tempfile::tempdir().unwrap();
    let clip = make(&tools, dir.path(), "clip.mp4", &["-f", "lavfi", "-i", "testsrc2=s=640x360:r=60:d=6", "-f", "lavfi", "-i", "sine=f=440:d=6", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"]);
    let x = music::click_track(120.0, 12.0, Some(6_000.0));
    let raw = dir.path().join("song.f32");
    std::fs::write(&raw, x.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()).unwrap();
    let song = make(&tools, dir.path(), "Song.wav", &["-f", "f32le", "-ar", "22050", "-ac", "1", "-i", raw.to_str().unwrap()]);
    let (clip_bytes, song_bytes) = (std::fs::read(&clip).unwrap(), std::fs::read(&song).unwrap());
    let ck = firefight::media::pipeline::import(&tools, &clip).unwrap().fp.key;
    let sk = firefight::media::pipeline::import(&tools, &song).unwrap().fp.key;
    let seg = |inm: f64, outm: f64, speed: f64, grade: &str, fade: f64| Segment { key: ck.clone(), in_ms: inm, out_ms: outm, audio: vec![0], audio_db: vec![-6.0], speed, grade: Some(grade.into()), fade_out_ms: fade };
    let out = dir.path().join("Intro preview.mp4");
    let p = RenderParams {
        out: out.clone(),
        // 2 s at normal speed, 1 s of black (a card on its own), then 1 s of source at half speed = 2 s: 5 s.
        segments: vec![seg(1000.0, 3000.0, 1.0, "blue", 0.0), Segment { key: String::new(), in_ms: 0.0, out_ms: 1000.0, audio: vec![], audio_db: vec![], speed: 1.0, grade: None, fade_out_ms: 0.0 }, seg(3000.0, 4000.0, 0.5, "mono", 500.0)],
        height: 360,
        fps: Some(60.0),
        letterbox: true,
        vignette: 0.5,
        music: Some(MusicMix { key: sk, offset_ms: 2000.0, db: -3.0, fade_out_ms: 1000.0 }),
    };
    render_params(&tools, &p, "intro-test", &Cancel::default(), &|_| {}).unwrap();
    let info = firefight::media::probe::probe(&tools, &out).unwrap();
    assert!((info.duration_ms - 5000.0).abs() <= 120.0, "duration {}", info.duration_ms);
    let o = command(&tools.ffprobe).args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate,height", "-of", "csv=p=0"]).arg(&out).output().unwrap();
    let v = String::from_utf8_lossy(&o.stdout);
    assert!(v.contains("360") && v.contains("60/1"), "video stream: {v}");
    let o = command(&tools.ffprobe).args(["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_name", "-of", "csv=p=0"]).arg(&out).output().unwrap();
    assert_eq!(String::from_utf8_lossy(&o.stdout).trim(), "aac");
    // Read-only: the recording and the song are untouched; rendering over either is refused.
    assert_eq!(std::fs::read(&clip).unwrap(), clip_bytes);
    assert_eq!(std::fs::read(&song).unwrap(), song_bytes);
    let mut bad = p.clone();
    bad.out = clip.clone();
    assert!(render_params(&tools, &bad, "intro-test-2", &Cancel::default(), &|_| {}).is_err());
    assert_eq!(std::fs::read(&clip).unwrap(), clip_bytes);
}
