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
