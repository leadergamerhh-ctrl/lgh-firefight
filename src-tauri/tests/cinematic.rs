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
    use firefight::export::{render_params, MusicMix, OverlayItem, RenderParams, Segment};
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
    let seg = |inm: f64, outm: f64, speed: f64, grade: &str, fade: f64| Segment { key: ck.clone(), in_ms: inm, out_ms: outm, audio: vec![0], audio_db: vec![-6.0], speed, grade: Some(grade.into()), fade_out_ms: fade, effect: None, intensity: None, text: None };
    let out = dir.path().join("Intro preview.mp4");
    let p = RenderParams {
        out: out.clone(),
        // 2 s at normal speed, 1 s of black (a card on its own), then 1 s of source at half speed = 2 s: 5 s.
        segments: vec![seg(1000.0, 3000.0, 1.0, "blue", 0.0), Segment { key: String::new(), in_ms: 0.0, out_ms: 1000.0, audio: vec![], audio_db: vec![], speed: 1.0, grade: None, fade_out_ms: 0.0, effect: None, intensity: None, text: None }, seg(3000.0, 4000.0, 0.5, "mono", 500.0)],
        height: 360,
        fps: Some(60.0),
        letterbox: true,
        vignette: 0.5,
        music: Some(MusicMix { key: sk, offset_ms: 2000.0, db: -3.0, fade_out_ms: 1000.0 }),
        board_music: None,
        comic: None,
        reuse: false,
        overlays: vec![],
        frames: None,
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
    // With a card PNG and an effect clip laid over it: same length and rate.
    let card = make(&tools, dir.path(), "Ep - Cinematic Open - card 1.png", &["-f", "lavfi", "-i", "color=c=white@0.0:s=640x360,format=rgba", "-frames:v", "1"]);
    let fx = make(&tools, dir.path(), "Ep - Cinematic Open - fx test.mp4", &["-f", "lavfi", "-i", "testsrc=s=320x180:r=60:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p"]);
    let mut over = p.clone();
    over.out = dir.path().join("Intro preview 2.mp4");
    over.overlays = vec![OverlayItem { path: card, start_ms: 0.0, end_ms: 2000.0 }, OverlayItem { path: fx, start_ms: 3000.0, end_ms: 4000.0 }];
    render_params(&tools, &over, "intro-test-overlay", &Cancel::default(), &|_| {}).unwrap();
    let info = firefight::media::probe::probe(&tools, &over.out).unwrap();
    assert!((info.duration_ms - 5000.0).abs() <= 120.0, "overlaid duration {}", info.duration_ms);
    // Quick render with Music Board's songs: silent recording under a constant tone from 1 s on.
    let mut quick = p.clone();
    quick.out = dir.path().join("Quick.mp4");
    quick.music = None;
    quick.board_music = Some(firefight::musicboard::render::Spec {
        start_ms: 0.0,
        len_ms: 5_000.0,
        segs: vec![firefight::musicboard::render::Seg { path: song.clone(), song_ms: 6_000.0, at_ms: 2_100.0, len_ms: 800.0, gain_db: 0.0, fade_in_ms: 0.0, fade_out_ms: 0.0, x_in: false, x_out: false }],
        duck: vec![],
    });
    render_params(&tools, &quick, "quick-test", &Cancel::default(), &|_| {}).unwrap();
    let info = firefight::media::probe::probe(&tools, &quick.out).unwrap();
    assert!((info.duration_ms - 5000.0).abs() <= 120.0, "quick render duration {}", info.duration_ms);
    // The second of black has no sound of its own: what is heard there is the song.
    let loud = |from: &str| {
        let o = command(&tools.ffmpeg).args(["-v", "error", "-ss", from, "-t", "0.6", "-i"]).arg(&quick.out).args(["-f", "f32le", "-ac", "1", "pipe:1"]).output().unwrap();
        o.stdout.chunks_exact(4).map(|x| f32::from_le_bytes([x[0], x[1], x[2], x[3]]).abs()).fold(0f32, f32::max)
    };
    assert!(loud("2.2") > 0.05, "the song is in the quick render: {}", loud("2.2"));
    assert_eq!(std::fs::read(&song).unwrap(), song_bytes);
    let mut bad = p.clone();
    bad.out = clip.clone();
    assert!(render_params(&tools, &bad, "intro-test-2", &Cancel::default(), &|_| {}).is_err());
    assert_eq!(std::fs::read(&clip).unwrap(), clip_bytes);
}

#[test]
fn effect_clips_sketch_and_comic_have_the_right_length_and_size_and_are_reused_never_replaced() {
    use firefight::export::{render_params, Comic, ComicFrame, RenderParams, Segment};
    let tools = Tools::find();
    home();
    let dir = tempfile::tempdir().unwrap();
    let clip = make(&tools, dir.path(), "fx-clip.mp4", &["-f", "lavfi", "-i", "testsrc2=s=640x360:r=60:d=6", "-c:v", "libx264", "-pix_fmt", "yuv420p"]);
    let clip_bytes = std::fs::read(&clip).unwrap();
    let key = firefight::media::pipeline::import(&tools, &clip).unwrap().fp.key;
    let probe = |p: &Path| {
        let o = command(&tools.ffprobe).args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate", "-of", "csv=p=0"]).arg(p).output().unwrap();
        (firefight::media::probe::probe(&tools, p).unwrap().duration_ms, String::from_utf8_lossy(&o.stdout).trim().to_string())
    };
    // Sketch: 2 s of the shot as a drawing.
    let sketch = dir.path().join("Ep - Cinematic Open - Version 1 - fx sketch 0a1b2c3d.mp4");
    let seg = Segment { key: key.clone(), in_ms: 1000.0, out_ms: 3000.0, audio: vec![], audio_db: vec![], speed: 1.0, grade: None, fade_out_ms: 0.0, effect: Some("sketch".into()), intensity: Some(0.6), text: None };
    let p = RenderParams { out: sketch.clone(), segments: vec![seg], height: 360, fps: Some(60.0), letterbox: false, vignette: 0.0, music: None, board_music: None, comic: None, reuse: true, overlays: vec![], frames: None };
    render_params(&tools, &p, "fx-sketch", &Cancel::default(), &|_| {}).unwrap();
    let (ms, v) = probe(&sketch);
    assert!((ms - 2000.0).abs() <= 100.0, "sketch {ms}");
    assert_eq!(v, "640,360,60/1");
    // The same clip again: reused as it is (same name = same content hash), never written over.
    let before = std::fs::read(&sketch).unwrap();
    let modified = std::fs::metadata(&sketch).unwrap().modified().unwrap();
    render_params(&tools, &p, "fx-sketch-2", &Cancel::default(), &|_| {}).unwrap();
    assert_eq!(std::fs::read(&sketch).unwrap(), before);
    assert_eq!(std::fs::metadata(&sketch).unwrap().modified().unwrap(), modified);
    // Without the effect-clip name, an existing video is still never replaced.
    let mut other = p.clone();
    other.out = dir.path().join("mine.mp4");
    std::fs::write(&other.out, b"his video").unwrap();
    assert!(render_params(&tools, &other, "fx-sketch-3", &Cancel::default(), &|_| {}).is_err());
    assert_eq!(std::fs::read(&other.out).unwrap(), b"his video");

    // Comic page: 3 frames popping in over 1.5 s.
    let comic = dir.path().join("Ep - Cinematic Open - Version 1 - fx comic 11223344.mp4");
    let frames = [500.0, 2500.0, 4500.0].iter().enumerate().map(|(i, &ms)| ComicFrame { key: key.clone(), ms, at_ms: i as f64 * 400.0 }).collect();
    let c = RenderParams { out: comic.clone(), segments: vec![], height: 360, fps: Some(60.0), letterbox: false, vignette: 0.0, music: None, board_music: None, comic: Some(Comic { frames, dur_ms: 1500.0 }), reuse: true, overlays: vec![], frames: None };
    render_params(&tools, &c, "fx-comic", &Cancel::default(), &|_| {}).unwrap();
    let (ms, v) = probe(&comic);
    assert!((ms - 1500.0).abs() <= 100.0, "comic {ms}");
    assert_eq!(v, "640,360,60/1");
    assert_eq!(std::fs::read(&clip).unwrap(), clip_bytes);
}


#[test]
fn animated_card_frames_become_a_mov_with_alpha_and_the_frames_are_cleared() {
    use firefight::export::{frame_dir, render_params, write_card_frame, FrameSeq, RenderParams};
    let tools = Tools::find();
    home();
    let dir = tempfile::tempdir().unwrap();
    // 15 transparent frames with a white bar growing across (what the app's canvas draws, made here by ffmpeg).
    let src = dir.path().join("src");
    std::fs::create_dir_all(&src).unwrap();
    let o = command(&tools.ffmpeg)
        // A white bar slid in by overlay (drawbox can't take a time-based width in every ffmpeg build: Windows CI refused it).
        .args(["-v", "error", "-f", "lavfi", "-i", "color=c=black@0.0:s=320x180:r=30:d=0.5,format=rgba", "-f", "lavfi", "-i", "color=c=white:s=300x20:r=30:d=0.5,format=rgba"])
        .args(["-filter_complex", "[0][1]overlay=x='-296+t*600':y=80:format=auto,format=rgba"])
        .arg(src.join("f_%05d.png"))
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let set = "0123abcd4567ef89";
    for i in 0..15u32 {
        write_card_frame(set, i, &std::fs::read(src.join(format!("f_{:05}.png", i + 1))).unwrap()).unwrap();
    }
    // Only PNGs, only hex folder names (nothing can point outside the cache).
    assert!(write_card_frame(set, 99, b"not a png").is_err());
    assert!(write_card_frame("../../evil", 0, &std::fs::read(src.join("f_00001.png")).unwrap()).is_err());
    let out = dir.path().join("Ep - Cinematic Open - Version 1 - card 3 Episode title 0123abcd.mov");
    let p = RenderParams { out: out.clone(), segments: vec![], height: 180, fps: Some(30.0), letterbox: false, vignette: 0.0, music: None, board_music: None, comic: None, reuse: true, overlays: vec![], frames: Some(FrameSeq { set: set.into(), fps: 30.0, count: 15 }) };
    render_params(&tools, &p, "card-mov", &Cancel::default(), &|_| {}).unwrap();
    let o = command(&tools.ffprobe).args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,pix_fmt,width,height,nb_frames", "-of", "csv=p=0"]).arg(&out).output().unwrap();
    let v = String::from_utf8_lossy(&o.stdout).trim().to_string();
    assert_eq!(v, "qtrle,320,180,argb,15", "card MOV: {v}");
    assert!(!frame_dir(set).unwrap().exists(), "the drawn frames are cleared after the render");
    // The same card again: reused as it is, never replaced.
    let before = std::fs::read(&out).unwrap();
    render_params(&tools, &p, "card-mov-2", &Cancel::default(), &|_| {}).unwrap();
    assert_eq!(std::fs::read(&out).unwrap(), before);
    // Drawn at 30 fps, written at a 60 fps sequence's rate: the same half second, every frame shown twice.
    for i in 0..15u32 {
        write_card_frame(set, i, &std::fs::read(src.join(format!("f_{:05}.png", i + 1))).unwrap()).unwrap();
    }
    let mut at60 = p.clone();
    at60.out = dir.path().join("Ep - Cinematic Open - Version 1 - card 3 Episode title 89abcdef.mov");
    at60.fps = Some(60.0);
    render_params(&tools, &at60, "card-mov-60", &Cancel::default(), &|_| {}).unwrap();
    let o = command(&tools.ffprobe).args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=r_frame_rate,nb_frames", "-of", "csv=p=0"]).arg(&at60.out).output().unwrap();
    assert_eq!(String::from_utf8_lossy(&o.stdout).trim(), "60/1,30");
    // A name that isn't one of its own cards is refused.
    let mut bad = p.clone();
    bad.out = dir.path().join("my titles.mov");
    bad.reuse = false;
    assert!(render_params(&tools, &bad, "card-mov-3", &Cancel::default(), &|_| {}).is_err());
    assert!(!bad.out.exists());
}

#[test]
fn segmentation_returns_a_matte_of_the_right_size_and_text_behind_subject_renders() {
    use firefight::cinematic::segment::{model_path, Matter, SIDE};
    use firefight::export::{render_params, RenderParams, Segment};
    let tools = Tools::find();
    home();
    let dir = tempfile::tempdir().unwrap();
    // A fixture picture: a bright figure (head + body) on a dark, plain background, at the model's size.
    let mut rgb = vec![0u8; SIDE * SIDE * 3];
    for y in 0..SIDE {
        for x in 0..SIDE {
            let (fx, fy) = (x as f64 - 160.0, y as f64);
            let head = fx * fx + (fy - 90.0) * (fy - 90.0) < 40.0 * 40.0;
            let body = fx.abs() < 55.0 && fy > 130.0 && fy < 300.0;
            let px = if head || body { [235, 190, 150] } else { [30 + (y / 8) as u8, 40, 60] };
            rgb[(y * SIDE + x) * 3..(y * SIDE + x) * 3 + 3].copy_from_slice(&px);
        }
    }
    let m = Matter::load(&model_path()).expect("the bundled model loads");
    let matte = m.matte(&rgb).unwrap();
    assert_eq!(matte.len(), SIDE * SIDE);
    let at = |x: usize, y: usize| f64::from(matte[y * SIDE + x]);
    let inside = (at(160, 90) + at(160, 200) + at(140, 250)) / 3.0;
    let outside = (at(20, 20) + at(300, 300) + at(300, 40)) / 3.0;
    assert!(inside > outside, "figure {inside} vs background {outside}");
    assert!(m.matte(&rgb[..100]).is_err(), "a wrong-sized frame is refused");
    // A missing model says so plainly.
    assert!(Matter::load(&dir.path().join("nope.onnx")).is_err());

    // The effect: 1 s of a shot with the title between background and figure: the clip's length, size and rate.
    let clip = make(&tools, dir.path(), "behind-clip.mp4", &["-f", "lavfi", "-i", "color=c=0x203040:s=640x360:r=60:d=3,drawbox=x=260:y=60:w=120:h=300:color=0xF0C090:t=fill", "-c:v", "libx264", "-pix_fmt", "yuv420p"]);
    let clip_bytes = std::fs::read(&clip).unwrap();
    let key = firefight::media::pipeline::import(&tools, &clip).unwrap().fp.key;
    let text = make(&tools, dir.path(), "Ep - Cinematic Open - Version 1 - behind title.png", &["-f", "lavfi", "-i", "color=c=white@0.0:s=640x360,format=rgba,drawbox=x=40:y=150:w=560:h=60:color=white@1:t=fill:replace=1", "-frames:v", "1"]);
    let out = dir.path().join("Ep - Cinematic Open - Version 1 - fx behind 0badc0de.mp4");
    let seg = Segment { key, in_ms: 500.0, out_ms: 1500.0, audio: vec![], audio_db: vec![], speed: 1.0, grade: None, fade_out_ms: 0.0, effect: Some("behind".into()), intensity: None, text: Some(text) };
    let p = RenderParams { out: out.clone(), segments: vec![seg], height: 360, fps: Some(60.0), letterbox: false, vignette: 0.0, music: None, board_music: None, comic: None, reuse: true, overlays: vec![], frames: None };
    render_params(&tools, &p, "fx-behind", &Cancel::default(), &|_| {}).unwrap();
    let info = firefight::media::probe::probe(&tools, &out).unwrap();
    assert!((info.duration_ms - 1000.0).abs() <= 100.0, "behind {}", info.duration_ms);
    let o = command(&tools.ffprobe).args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate", "-of", "csv=p=0"]).arg(&out).output().unwrap();
    assert_eq!(String::from_utf8_lossy(&o.stdout).trim(), "640,360,60/1");
    assert_eq!(std::fs::read(&clip).unwrap(), clip_bytes, "the recording is only read");
    if let Ok(d) = std::env::var("FF_KEEP_BEHIND") {
        let _ = std::fs::copy(&out, std::path::Path::new(&d).join("behind.mp4"));
    }
}
