//! SFX Board's sound library with real FFmpeg on generated sounds: measuring, duplicates, unreadable files,
//! subfolders, hidden folders, moved files keep their id and Hayden's tags, deleted files drop out, an unplugged
//! folder goes offline and comes back, and the scan never changes, adds or removes a file in the sound folder.
use firefight::ffmpeg::Tools;
use firefight::sfxboard;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("firefight-sfx-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn gen(tools: &Tools, out: &Path, src: &str, secs: f64) {
    std::fs::create_dir_all(out.parent().unwrap()).unwrap();
    let st = std::process::Command::new(&tools.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", src, "-t", &secs.to_string(), "-ac", "1"])
        .arg(out)
        .status()
        .unwrap();
    assert!(st.success(), "ffmpeg couldn't make {}", out.display());
}

/// Every file under `d` (hidden ones too) with its SHA-256.
fn snapshot(d: &Path) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let mut stack = vec![d.to_path_buf()];
    while let Some(x) = stack.pop() {
        for e in std::fs::read_dir(&x).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else {
                out.insert(p.strip_prefix(d).unwrap().to_string_lossy().replace('\\', "/"), hex::encode(Sha256::digest(std::fs::read(&p).unwrap())));
            }
        }
    }
    out
}

fn wait_idle() {
    let t = Instant::now();
    // The scan starts on its own thread: give it a moment to begin, then wait for it to finish.
    std::thread::sleep(Duration::from_millis(50));
    while sfxboard::scanning() {
        assert!(t.elapsed() < Duration::from_secs(120), "scan didn't finish");
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn by_name(v: &sfxboard::View, n: &str) -> Option<sfxboard::Sound> {
    v.sounds.iter().find(|s| s.name == n).cloned()
}

#[test]
fn sound_library_on_real_files() {
    let home = tmp("home");
    std::env::set_var("FIREFIGHT_HOME", &home);
    let tools = Arc::new(Tools::find());
    assert!(tools.ok(), "FFmpeg not found ({})", tools.version);
    let lib = tmp("sounds");
    gen(&tools, &lib.join("Comedy/Boing Cartoon 01.wav"), "sine=frequency=330:sample_rate=44100,vibrato=f=18:d=0.9", 0.7);
    gen(&tools, &lib.join("Comedy/Bonk.wav"), "sine=frequency=140:sample_rate=44100,afade=t=out:st=0.02:d=0.3", 0.35);
    gen(&tools, &lib.join("Fails/Sad Trombone.mp3"), "aevalsrc='sin(2*PI*(311-90*t)*t)*0.6':s=44100", 1.8);
    gen(&tools, &lib.join("Cinematic/Beds/Dark Ambience Drone.flac"), "aevalsrc='0.3*sin(2*PI*55*t)':s=44100", 9.0);
    gen(&tools, &lib.join("Delayed Start.wav"), "aevalsrc='if(lt(t,0.3),0,sin(2*PI*440*t))':s=44100", 1.0);
    std::fs::create_dir_all(lib.join("Duplicates")).unwrap();
    std::fs::copy(lib.join("Comedy/Bonk.wav"), lib.join("Duplicates/bonk copy.wav")).unwrap();
    std::fs::write(lib.join("Broken.wav"), b"RIFF\0\0\0\0WAVEnot really a wav file").unwrap();
    std::fs::write(lib.join("readme.txt"), b"not a sound").unwrap();
    std::fs::create_dir_all(lib.join(".hidden")).unwrap();
    std::fs::copy(lib.join("Comedy/Bonk.wav"), lib.join(".hidden/skip me.wav")).unwrap();
    let before = snapshot(&lib);

    sfxboard::init(tools.clone(), Arc::new(|| false), Box::new(|_| {}));
    assert!(sfxboard::add_folder(lib.to_string_lossy().to_string(), true, "Made for this test".into()).is_ok());
    assert!(sfxboard::add_folder(lib.to_string_lossy().to_string(), true, String::new()).is_err(), "the same folder twice");
    assert!(sfxboard::add_folder(lib.join("nope").to_string_lossy().to_string(), true, String::new()).is_err());
    wait_idle();
    let v = sfxboard::view();

    // Five distinct sounds; the duplicate is listed once with its other place; the broken file is reported.
    let mut names: Vec<_> = v.sounds.iter().map(|s| s.name.clone()).collect();
    names.sort();
    assert_eq!(names, vec!["Boing Cartoon 01", "Bonk", "Dark Ambience Drone", "Delayed Start", "Sad Trombone"]);
    let bonk = by_name(&v, "Bonk").unwrap();
    assert_eq!(bonk.also.len(), 1, "duplicate listed as another place");
    assert!(bonk.also[0].ends_with("bonk copy.wav") || bonk.path.ends_with("bonk copy.wav"));
    assert_eq!(bonk.id, bonk.hash[..16]);
    let f = &v.folders[0];
    assert_eq!(f.count, 5);
    assert_eq!(f.unreadable.len(), 1, "{:?}", f.unreadable);
    assert!(f.unreadable[0].path.ends_with("Broken.wav"));
    assert!(f.scanned_at.is_some());

    // Measured from the audio itself.
    let trombone = by_name(&v, "Sad Trombone").unwrap();
    assert!((trombone.dur_ms - 1800.0).abs() < 80.0, "mp3 length {}", trombone.dur_ms);
    let drone = by_name(&v, "Dark Ambience Drone").unwrap();
    assert!((drone.dur_ms - 9000.0).abs() < 50.0, "{}", drone.dur_ms);
    assert_eq!(drone.subdirs, vec!["Cinematic", "Beds"]);
    for s in &v.sounds {
        assert!(s.lufs < -3.0 && s.lufs > -60.0, "{} loudness {}", s.name, s.lufs);
        assert!(s.true_peak_db <= 1.0, "{} true peak {}", s.name, s.true_peak_db);
        assert_eq!(s.peaks.len(), 200);
    }
    let late = by_name(&v, "Delayed Start").unwrap();
    assert!((late.head_ms - 300.0).abs() < 30.0, "head {}", late.head_ms);
    assert!(late.attack_ms >= late.head_ms);

    // Hayden tags a sound; the library is saved in app data, not in the sound folder.
    let v = sfxboard::edit(&[bonk.hash.clone()], &serde_json::json!({"category": "impact", "favourite": true}).as_object().unwrap().clone());
    assert_eq!(v.edits[&bonk.hash]["category"], "impact");
    assert!(home.join("sound-library.json").is_file());

    // Not following subfolders: only the top-level sounds.
    sfxboard::update_folder(&v.folders[0].id, Some(false), None);
    wait_idle();
    let names: Vec<_> = sfxboard::view().sounds.iter().map(|s| s.name.clone()).collect();
    assert_eq!(names, vec!["Delayed Start"]);
    sfxboard::update_folder(&v.folders[0].id, Some(true), None);
    wait_idle();

    // Nothing in the sound folder was changed, added or removed by any of that.
    assert_eq!(snapshot(&lib), before, "the scan touched the sound folder");

    // Hayden moves a sound inside his library (the test does it, standing in for him): same id, tags kept.
    std::fs::create_dir_all(lib.join("Impacts")).unwrap();
    std::fs::rename(lib.join("Comedy/Bonk.wav"), lib.join("Impacts/Bonk Hit.wav")).unwrap();
    sfxboard::rescan(None);
    wait_idle();
    let v = sfxboard::view();
    let moved = v.sounds.iter().find(|s| s.hash == bonk.hash).unwrap();
    assert_eq!(moved.id, bonk.id);
    assert_eq!(v.edits[&bonk.hash]["favourite"], true);

    // He deletes one: it drops out.
    std::fs::remove_file(lib.join("Fails/Sad Trombone.mp3")).unwrap();
    sfxboard::rescan(None);
    wait_idle();
    assert!(by_name(&sfxboard::view(), "Sad Trombone").is_none());

    // The drive is unplugged: the folder and its sounds go offline (kept, with his tags); back again: online.
    let away = lib.with_extension("away");
    std::fs::rename(&lib, &away).unwrap();
    sfxboard::rescan(None);
    wait_idle();
    let v = sfxboard::view();
    assert!(v.folders[0].offline);
    assert!(v.sounds.iter().all(|s| s.offline));
    assert!(sfxboard::path_of(&bonk.id).is_none(), "offline sounds are not served");
    std::fs::rename(&away, &lib).unwrap();
    sfxboard::rescan(None);
    wait_idle();
    let v = sfxboard::view();
    assert!(!v.folders[0].offline);
    assert!(v.sounds.iter().all(|s| !s.offline));
    assert!(sfxboard::path_of(&bonk.id).unwrap().ends_with("Bonk Hit.wav") || sfxboard::path_of(&bonk.id).unwrap().ends_with("bonk copy.wav"));

    // Removing the folder from the list leaves every file where it was.
    let files = snapshot(&lib);
    let v = sfxboard::remove_folder(&v.folders[0].id);
    assert!(v.folders.is_empty() && v.sounds.is_empty());
    assert_eq!(snapshot(&lib), files);
    let _ = std::fs::remove_dir_all(&lib);
    let _ = std::fs::remove_dir_all(&home);
}
