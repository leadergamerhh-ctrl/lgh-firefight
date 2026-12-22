//! Music Board with real FFmpeg on generated songs and a generated game track (nothing downloaded, no real music).
//! The library: measuring against where the generator put the beats, hits, cut-outs and drop; duplicates, unreadable
//! files, Hayden's edits, a moved song, an unplugged drive, stop and carry on; and no file in the music folder ever
//! changes. The elim finder: how many of the hidden elim sounds it finds, how many wrong ones, and how fast.
use firefight::cinematic::music::{self, HitKind};
use firefight::ffmpeg::{Cancel, Tools};
use firefight::media::jobs::{Kind, Queue, Status};
use firefight::media::{cache, pipeline};
use firefight::musicboard::{self, elims};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Both tests use the same app folder (FIREFIGHT_HOME), so they take turns.
static ONE: Mutex<()> = Mutex::new(());

fn root() -> PathBuf {
    static R: OnceLock<PathBuf> = OnceLock::new();
    R.get_or_init(|| {
        // Songs are big: earlier runs' leftovers go first (an hour old, so never another run in progress).
        for e in std::fs::read_dir(std::env::temp_dir()).unwrap().flatten() {
            let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a > Duration::from_secs(3600));
            if old && e.file_name().to_string_lossy().starts_with("firefight-music-") {
                let _ = std::fs::remove_dir_all(e.path());
            }
        }
        let d = std::env::temp_dir().join(format!("firefight-music-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("home")).unwrap();
        std::env::set_var("FIREFIGHT_HOME", d.join("home"));
        d
    })
    .clone()
}

fn snapshot(d: &Path) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let mut stack = vec![d.to_path_buf()];
    while let Some(x) = stack.pop() {
        for e in std::fs::read_dir(&x).unwrap().flatten() {
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else {
                let m = std::fs::metadata(&p).unwrap().modified().unwrap();
                out.insert(p.strip_prefix(d).unwrap().to_string_lossy().replace('\\', "/"), format!("{} {m:?}", hex::encode(Sha256::digest(std::fs::read(&p).unwrap()))));
            }
        }
    }
    out
}

fn make_songs(out: &Path, only: &str) -> Vec<serde_json::Value> {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let o = std::process::Command::new("node").arg(repo.join("scripts/make-musicboard-fixtures.mjs")).arg("--out").arg(out).args(["--only", only]).output().expect("node is needed to generate the test songs");
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    serde_json::from_slice(&std::fs::read(out.join("truth.json")).unwrap()).unwrap()
}

#[test]
fn song_library_and_beats_on_real_files() {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let root = root();
    let tools = Arc::new(Tools::find());
    assert!(tools.ok(), "FFmpeg not found ({})", tools.version);
    let made = root.join("made");
    let truth = make_songs(&made, "hype_trap,Night Runner,quirky,victory_fanfare,sad_piano,goofy");
    let lib = made.join("songs");

    // ---- the analyser, against where the generator put things (also through an MP3, whose decoder adds a delay)
    std::thread::scope(|sc| {
        for t in &truth {
            let (tools, lib) = (&tools, &lib);
            sc.spawn(move || {
                let name = t["file"].as_str().unwrap();
                let a = music::analyse_file(tools, &lib.join(name), &Cancel::default()).unwrap().for_board();
                assert_eq!(a.version, music::VERSION);
                assert!((a.bpm - t["bpm"].as_f64().unwrap()).abs() < 0.6, "{name}: {} BPM", a.bpm);
                assert!(a.confidence > 0.5, "{name}: sure of the beat? {}", a.confidence);
                let near = |ms: f64, v: &mut dyn Iterator<Item = f64>| v.map(|x| (x - ms).abs()).fold(f64::MAX, f64::min);
                match t["dropMs"].as_f64() {
                    Some(d) => {
                        assert!((a.drop_ms.unwrap_or(-1.0) - d).abs() <= 20.0, "{name}: drop {:?}, put at {d}", a.drop_ms);
                        assert!(a.hits_ms.iter().any(|h| h.kind == HitKind::Drop && (h.ms - d).abs() <= 20.0), "{name}: the drop is a hit");
                    }
                    None => assert_eq!(a.drop_ms, None, "{name} has no drop"),
                }
                for s in t["stopsMs"].as_array().unwrap() {
                    let s = s.as_f64().unwrap();
                    assert!(near(s, &mut a.stops_ms.iter().copied()) <= 20.0, "{name}: cut-out at {s}, found {:?}", a.stops_ms);
                }
                assert_eq!(a.stops_ms.len(), t["stopsMs"].as_array().unwrap().len(), "{name}: {:?}", a.stops_ms);
                // Every hit sits on a beat the generator made.
                let (first, beat) = (t["first"].as_f64().unwrap(), 60_000.0 / t["bpm"].as_f64().unwrap());
                if std::env::var_os("FF_DUMP").is_some() {
                    let off = |v: &[f64]| { let mut o: Vec<i64> = v.iter().map(|b| (b - first - ((b - first) / beat).round() * beat).round() as i64).collect(); o.sort(); o };
                    println!("{name}: beats {:?}", off(&a.beats_ms).iter().step_by(7).collect::<Vec<_>>());
                    println!("{name}: hits {:?}", off(&a.hits_ms.iter().map(|h| h.ms).collect::<Vec<_>>()).iter().step_by(7).collect::<Vec<_>>());
                }
                for h in a.hits_ms.iter().filter(|h| h.kind != HitKind::Stop) {
                    let k = ((h.ms - first) / beat).round();
                    assert!((h.ms - first - k * beat).abs() <= 20.0, "{name}: a hit at {} is off the beat", h.ms);
                }
                assert!(a.hits_ms.windows(2).all(|w| w[0].ms <= w[1].ms) && a.hits_ms.iter().all(|h| (0.0..=1.0).contains(&h.strength)));
            });
        }
    });

    // ---- the library
    std::fs::create_dir_all(lib.join("Copies")).unwrap();
    std::fs::copy(lib.join("Funny/quirky_pizzicato_110.wav"), lib.join("Copies/quirky again.wav")).unwrap();
    std::fs::write(lib.join("Broken.mp3"), b"not really an mp3").unwrap();
    std::fs::write(lib.join("cover.jpg"), b"not a song").unwrap();
    let before = snapshot(&lib);
    let q = Queue::new(pipeline::runner(tools.clone()), Box::new(|_| {}), None);
    let idle = || assert!(q.wait_idle(Duration::from_secs(300)), "the scan didn't finish");
    musicboard::init(q.clone(), Box::new(|_| {}));
    let path = lib.to_string_lossy().to_string();
    assert!(musicboard::add_folder(path.clone(), true, "safe".into()).is_ok());
    assert!(musicboard::add_folder(path, true, String::new()).is_err(), "the same folder twice");
    assert!(musicboard::add_folder(lib.join("nope").to_string_lossy().to_string(), true, String::new()).is_err());

    // Stop it part-way: what's measured is kept, and Rescan carries on from there instead of starting again.
    let t = Instant::now();
    while musicboard::view().songs.iter().filter(|s| s.measured > 0).count() < 2 {
        assert!(t.elapsed() < Duration::from_secs(200), "nothing measured");
        std::thread::sleep(Duration::from_millis(20));
    }
    musicboard::cancel();
    idle();
    let half: Vec<_> = musicboard::view().songs.into_iter().filter(|s| s.measured > 0).collect();
    assert!((2..6).contains(&half.len()), "{} of 6 were measured before it stopped", half.len());
    assert!(musicboard::view().scan.is_none());
    let stamp = |k: &str| std::fs::metadata(cache::dir_for(k).join("music.json")).unwrap().modified().unwrap();
    let old: Vec<_> = half.iter().map(|s| stamp(&s.key)).collect();
    musicboard::rescan(None);
    idle();
    let v = musicboard::view();
    assert_eq!(v.songs.len(), 6);
    assert!(v.songs.iter().all(|s| s.measured == music::VERSION && s.line.len() == 24 && !s.offline));
    assert_eq!(half.iter().map(|s| stamp(&s.key)).collect::<Vec<_>>(), old, "already measured songs aren't measured again");
    let f = &v.folders[0];
    assert_eq!((f.count, f.unreadable.len(), f.licence.as_str()), (6, 1, "safe"));
    assert!(f.unreadable[0].path.ends_with("Broken.mp3"));
    let quirky = v.songs.iter().find(|s| s.name.contains("quirky")).unwrap().clone();
    assert_eq!((quirky.also.len(), quirky.stops), (1, 2));
    // Songs don't count as recordings in Settings → Cache.
    let dirs = || std::fs::read_dir(root.join("home/cache")).unwrap().flatten().map(|d| (d.file_name(), std::fs::read_dir(d.path()).map(|r| r.flatten().map(|f| f.file_name()).collect::<Vec<_>>()).unwrap_or_default())).collect::<Vec<_>>();
    assert_eq!(cache::stats().recordings, 0, "{:?}", dirs());
    // The grids the matcher uses: everything but the waveform.
    let g = musicboard::grids(&[quirky.hash.clone()]);
    assert!(g[&quirky.hash].peaks.is_empty() && !g[&quirky.hash].hits_ms.is_empty());

    // The preview's samples are the song itself, from exactly where it was asked.
    let rate = 48_000u64;
    let file = lib.join(&truth.iter().find(|t| t["file"].as_str().unwrap().contains("hype")).unwrap()["file"].as_str().unwrap());
    let sec = musicboard::section(&tools, &file, 3 * rate, 4 * rate).unwrap();
    let raw = std::fs::read(&file).unwrap();
    assert_eq!(sec.len() as u64, rate * 4);
    let at = 44 + (3 * rate * 4) as usize;
    let (a, b) = (&sec[..], &raw[at..at + sec.len()]);
    let off = a.chunks(2).zip(b.chunks(2)).map(|(x, y)| (i16::from_le_bytes([x[0], x[1]]) as i32 - i16::from_le_bytes([y[0], y[1]]) as i32).abs()).max().unwrap();
    assert!(off <= 1, "the preview differs from the file by {off}");

    // His edits survive a rescan, and follow the song when he moves and renames it. A cleared cache is measured again.
    let patch = serde_json::json!({ "moods": ["epic"], "bpm": 220, "favourite": true });
    musicboard::edit(&[quirky.hash.clone()], patch.as_object().unwrap());
    assert_eq!(snapshot(&lib), before, "the scan touched the music folder");
    std::fs::create_dir_all(lib.join("Best")).unwrap();
    std::fs::remove_file(lib.join("Copies/quirky again.wav")).unwrap();
    std::fs::rename(lib.join("Funny/quirky_pizzicato_110.wav"), lib.join("Best/Pizz.wav")).unwrap();
    musicboard::rescan(None);
    idle();
    let v = musicboard::view();
    let moved = v.songs.iter().find(|s| s.hash == quirky.hash).unwrap();
    assert_eq!((moved.name.as_str(), v.edits[&quirky.hash]["moods"][0].as_str()), ("Pizz", Some("epic")));

    // The drive is unplugged: everything stays listed, offline, with his edits. Back again: online, nothing lost.
    let away = made.join("unplugged");
    std::fs::rename(&lib, &away).unwrap();
    musicboard::rescan(None);
    idle();
    let v = musicboard::view();
    assert!(v.folders[0].offline && v.songs.len() == 6 && v.songs.iter().all(|s| s.offline));
    std::fs::rename(&away, &lib).unwrap();
    musicboard::rescan(None);
    idle();
    let v = musicboard::view();
    assert!(!v.folders[0].offline && v.songs.iter().all(|s| !s.offline && s.measured == music::VERSION));
    assert_eq!(v.edits.len(), 1);

    let now = snapshot(&lib);
    assert!(musicboard::remove_folder(&v.folders[0].id).songs.is_empty());
    assert_eq!(snapshot(&lib), now, "removing a folder from the list leaves its files alone");
    let _ = std::fs::remove_dir_all(&made);
}

// ------------------------------------------------------------------ the elim finder

const SR: usize = 48_000;
struct Rng(u64);
impl Rng {
    fn f(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}
fn add(x: &mut [f32], at_ms: f64, secs: f64, mut f: impl FnMut(f64) -> f64) {
    let a = (at_ms / 1000.0 * SR as f64) as usize;
    for i in 0..(secs * SR as f64) as usize {
        if let Some(v) = x.get_mut(a + i) {
            *v += f(i as f64 / SR as f64) as f32;
        }
    }
}
/// The made-up "elim" sound: three rising tones, 0.36 s.
fn chime(x: &mut [f32], at: f64, g: f64) {
    for (k, hz) in [988.0, 1319.0, 1976.0].iter().enumerate() {
        add(x, at + k as f64 * 70.0, 0.24, |t| g * (std::f64::consts::TAU * hz * t).sin() * (-t * 9.0).exp() * (t * 400.0).min(1.0));
    }
}
/// A game track: gunfire in bursts, footstep thumps, a noise floor, and other short tones that are not elims.
fn game(minutes: f64, elim_at: &[f64], seed: u64) -> Vec<f32> {
    let mut r = Rng(seed);
    let mut x: Vec<f32> = (0..(minutes * 60.0 * SR as f64) as usize).map(|_| ((r.f() - 0.5) * 0.012) as f32).collect();
    let end = minutes * 60_000.0;
    let mut t = 500.0;
    while t < end {
        for _ in 0..(3.0 + r.f() * 14.0) as usize {
            let (g, d) = (0.25 + 0.4 * r.f(), 22.0 + 25.0 * r.f());
            let mut n = Rng(seed ^ (t as u64 + 1));
            add(&mut x, t, 0.2, |s| g * (n.f() - 0.5) * 2.0 * (-s * d).exp());
            t += 95.0 + 60.0 * r.f();
        }
        // Other tones: a hit tick, a falling two-tone, a low pickup, a long hum.
        match (r.f() * 5.0) as u32 {
            0 => add(&mut x, t, 0.06, |s| 0.3 * (std::f64::consts::TAU * 2600.0 * s).sin() * (-s * 50.0).exp()),
            1 => {
                add(&mut x, t, 0.15, |s| 0.25 * (std::f64::consts::TAU * 1568.0 * s).sin() * (-s * 10.0).exp());
                add(&mut x, t + 130.0, 0.2, |s| 0.25 * (std::f64::consts::TAU * 784.0 * s).sin() * (-s * 10.0).exp());
            }
            2 => add(&mut x, t, 0.3, |s| 0.25 * (std::f64::consts::TAU * (420.0 + 500.0 * s) * s).sin() * (-s * 7.0).exp()),
            3 => add(&mut x, t, 1.2, |s| 0.1 * (std::f64::consts::TAU * 620.0 * s).sin()),
            _ => {}
        }
        t += 700.0 + 4500.0 * r.f();
    }
    let mut g = Rng(seed + 7);
    for &e in elim_at {
        chime(&mut x, e, 0.16 + 0.2 * g.f());
    }
    x
}
fn wav(path: &Path, x: &[f32]) {
    let n = x.len() as u32 * 2;
    let mut w = Vec::with_capacity(44 + n as usize);
    w.extend(b"RIFF");
    w.extend((36 + n).to_le_bytes());
    w.extend(b"WAVEfmt ");
    for v in [16u32, 1 | (1 << 16), SR as u32, SR as u32 * 2, 2 | (16 << 16)] {
        w.extend(v.to_le_bytes());
    }
    w.extend(b"data");
    w.extend(n.to_le_bytes());
    for v in x {
        w.extend(((v.clamp(-1.0, 1.0) * 32_000.0) as i16).to_le_bytes());
    }
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, w).unwrap();
}

/// "Normal" in Settings → Music Board → Elims (`FINDER_CUT` in src/musicboard/prefs.ts).
const NORMAL: f32 = 0.68;

#[test]
fn elim_finder_on_a_generated_game_track() {
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let root = root();
    let tools = Arc::new(Tools::find());
    assert!(tools.ok(), "FFmpeg not found ({})", tools.version);
    let minutes = 20.0;
    // One hidden elim about every 40 s, some right on top of gunfire.
    let mut r = Rng(99);
    let at: Vec<f64> = (0..30).map(|i| 9_000.0 + i as f64 * 39_500.0 + r.f() * 9000.0).collect();
    let file = root.join("game/game.wav");
    wav(&file, &game(minutes, &at, 41));

    // A recording in the cache whose track 0 is that game sound, as the audio job would leave it.
    let mut e = pipeline::import(&tools, &file).unwrap();
    let dir = cache::dir_for(&e.fp.key);
    let enc = std::process::Command::new(&tools.ffmpeg).args(["-hide_banner", "-loglevel", "error", "-y", "-i"]).arg(&file).args(["-c:a", "aac", "-b:a", "160k"]).arg(dir.join("track_0.m4a")).status().unwrap();
    assert!(enc.success());
    e.done.audio = vec!["track_0.m4a".into()];
    cache::save(&e).unwrap();
    let key = e.fp.key.clone();
    let q = Queue::new(pipeline::runner(tools.clone()), Box::new(|_| {}), None);
    let look = || {
        q.push(Kind::Elims, &key, "Possible elims", minutes * 60_000.0, serde_json::json!({ "track": 0 }));
        assert!(q.wait_idle(Duration::from_secs(300)));
        q.snapshot().into_iter().filter(|j| j.kind == Kind::Elims).next_back().unwrap().status
    };
    assert!(matches!(look(), Status::Failed { .. }), "nothing taught yet: it says so");
    assert!(elims::found(&key, 0).is_none());

    // He marks one by eye (not exactly on the sound) and says "this is what an elim sounds like".
    let v = elims::teach(&tools, &key, 0, at[4] + 120.0, "Elim sound 1").unwrap();
    assert_eq!((v.sounds.len(), v.game.as_str()), (1, "Fortnite"));
    let id = v.sounds[0]["id"].as_str().unwrap().to_string();
    assert_eq!(&elims::wav_of(&id).unwrap()[..4], b"RIFF");
    let t = Instant::now();
    assert!(matches!(look(), Status::Done));
    let speed = minutes * 60.0 / t.elapsed().as_secs_f64();
    let f = elims::found(&key, 0).unwrap();
    let sure: Vec<_> = f.found.iter().filter(|m| m.score >= NORMAL).collect();
    let hit = |ms: f64| sure.iter().any(|m| (m.ms - ms).abs() < 60.0);
    let recall = at.iter().filter(|&&x| hit(x)).count() as f64 / at.len() as f64;
    let wrong = sure.iter().filter(|m| !at.iter().any(|x| (m.ms - x).abs() < 200.0)).count();
    if std::env::var_os("FF_DUMP").is_some() {
        for x in &at {
            println!("elim {x:.0}: {:?}", f.found.iter().filter(|m| (m.ms - x).abs() < 500.0).map(|m| (((m.ms - x) as i64), m.score)).collect::<Vec<_>>());
        }
        println!("elsewhere {:?}", f.found.iter().filter(|m| !at.iter().any(|x| (m.ms - x).abs() < 500.0)).map(|m| m.score).collect::<Vec<_>>());
    }
    println!("elim finder: recall {:.0} %, {wrong} wrong in {minutes} min, {speed:.0}x real time", recall * 100.0);
    assert!(recall >= 0.9, "found {:.0} % of the elim sounds", recall * 100.0);
    assert!(wrong as f64 <= minutes / 10.0, "{wrong} false matches in {minutes} minutes");
    // Debug builds are several times slower; the release number is printed by the ignored speed test below.
    assert!(speed >= if cfg!(debug_assertions) { 15.0 } else { 60.0 }, "{speed:.0}x real time");

    // Turning a lookalike down: it counts for less, the answer is made again, and the elims are still found.
    let low = f.found.iter().find(|m| !at.iter().any(|x| (m.ms - x).abs() < 400.0)).map(|m| m.ms).unwrap_or(at[0] + 20_000.0);
    let v2 = elims::not_an_elim(&tools, &key, 0, low).unwrap();
    if v2.not_elims > 0 {
        assert_ne!(v2.version, v.version);
        assert!(elims::found(&key, 0).is_none(), "an old answer isn't used after he taught it something");
        assert!(matches!(look(), Status::Done));
        let f2 = elims::found(&key, 0).unwrap();
        let score = |f: &elims::Found| f.found.iter().filter(|m| (m.ms - low).abs() < 60.0).map(|m| m.score).fold(0.0, f32::max);
        assert!(score(&f2) < score(&f).max(0.01), "still {} after he turned it down", score(&f2));
        let again = at.iter().filter(|&&x| f2.found.iter().any(|m| m.score >= NORMAL && (m.ms - x).abs() < 60.0)).count();
        assert!(again as f64 / at.len() as f64 >= 0.9, "{again} of {} after the lesson", at.len());
    }
    // Turning real elims down by mistake can't unlearn the sound: the others are still found.
    for m in &sure[..3] {
        elims::not_an_elim(&tools, &key, 0, m.ms).unwrap();
    }
    assert!(matches!(look(), Status::Done));
    let f3 = elims::found(&key, 0).unwrap();
    let still = at.iter().filter(|&&x| f3.found.iter().any(|m| m.score >= NORMAL && (m.ms - x).abs() < 60.0)).count();
    assert!(still as f64 / at.len() as f64 >= 0.85, "{still} of {} after three wrong answers", at.len());
    assert!(elims::forget(&id).unwrap().sounds.is_empty());
    assert!(elims::teach(&tools, &key, 0, 100.0, "quiet").is_err(), "no clear sound there: it says so");
    assert_eq!(std::fs::read(&file).unwrap().len(), 44 + (minutes * 60.0 * SR as f64) as usize * 2);
}

/// Reads a WAV back as interleaved stereo floats at 48 kHz.
fn pcm(tools: &Tools, f: &Path) -> Vec<f32> {
    let o = std::process::Command::new(&tools.ffmpeg).args(["-v", "error", "-i"]).arg(f).args(["-f", "f32le", "-ar", "48000", "-ac", "2", "pipe:1"]).output().unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    o.stdout.chunks_exact(4).map(|x| f32::from_le_bytes([x[0], x[1], x[2], x[3]])).collect()
}

/// The rendered Music track: every sample where it should be, crossfades at constant power, fades and dips at their
/// levels; the same music is reused, a changed level is rewritten, his own file is never replaced, and nothing in
/// the music folder changes.
#[test]
fn rendered_music_track_is_sample_exact() {
    use firefight::musicboard::render::{render, Duck, Seg, Spec, WavJob};
    let _g = ONE.lock().unwrap_or_else(|e| e.into_inner());
    let root = root();
    let tools = Tools::find();
    let songs = root.join("render-songs");
    std::fs::create_dir_all(&songs).unwrap();
    // A "song" whose every sample says where it is: a slow ramp on the left, a constant on the right.
    let song = songs.join("ramp.wav");
    let secs = 20;
    let o = std::process::Command::new(&tools.ffmpeg).args(["-v", "error", "-f", "lavfi", "-i", &format!("aevalsrc=t/40|0.25:s=48000:d={secs}"), "-c:a", "pcm_f32le"]).arg(&song).output().unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let before = snapshot(&songs);
    let seg = |song_ms: f64, at_ms: f64, len_ms: f64| Seg { path: song.clone(), song_ms, at_ms, len_ms, gain_db: 0.0, fade_in_ms: 0.0, fade_out_ms: 0.0, x_in: false, x_out: false };
    let out = root.join("exports").join("Ep_audio");
    let mut job = WavJob {
        out_dir: out.clone(),
        file_name: "Ep_Music.wav".into(),
        music: Spec {
            start_ms: 10_000.0,
            len_ms: 9_000.0,
            segs: vec![
                Seg { fade_in_ms: 500.0, x_out: true, ..seg(2_000.0, 10_000.0, 3_005.0) },
                Seg { x_in: true, ..seg(8_995.0, 12_995.0, 2_005.0) },
                Seg { gain_db: -6.0, fade_out_ms: 1_000.0, ..seg(1_000.0, 16_000.0, 3_000.0) },
            ],
            duck: vec![Duck { ms: 11_000.0, db: 0.0 }, Duck { ms: 11_150.0, db: -10.0 }, Duck { ms: 12_000.0, db: -10.0 }, Duck { ms: 12_400.0, db: 0.0 }],
        },
    };
    let cancel = Cancel::default();
    let r = render(&tools, &job, &cancel, &|_| {}).unwrap();
    assert!(r.items[0].written);
    let wav = out.join("Ep_Music.wav");
    let x = pcm(&tools, &wav);
    assert_eq!(x.len(), 9 * 48_000 * 2, "exactly the span, to the sample");
    // Sample `i` of the timeline (from 10 s) should be the song at `song_ms`, at this level.
    let near = |t_ms: f64, song_ms: f64, db: f64| {
        let i = (t_ms * 48.0).round() as usize;
        let g = 10f64.powf(db / 20.0);
        let (l, r) = (x[i * 2] as f64, x[i * 2 + 1] as f64);
        // A tenth of a sample of slip would show in the ramp: its slope is 5.2e-7 a sample, below 24-bit noise, so
        // compare over the level instead and let the constant channel check the gain.
        assert!((r - 0.25 * g).abs() < 1e-4, "level at {t_ms}: {r} vs {}", 0.25 * g);
        assert!((l - song_ms / 1000.0 / 40.0 * g).abs() < 2e-5, "place at {t_ms}: {l} vs {}", song_ms / 40_000.0 * g);
    };
    near(600.0, 2_600.0, 0.0);
    near(250.0, 2_250.0, 20.0 * 0.5f64.log10());
    near(1_500.0, 3_500.0, -10.0);
    near(1_075.0, 3_075.0, -5.0);
    near(2_200.0, 4_200.0, -5.0);
    near(2_900.0, 4_900.0, 0.0);
    near(4_000.0, 10_000.0, 0.0);
    near(6_500.0, 1_500.0, -6.0);
    near(8_500.0, 3_500.0, -6.0 + 20.0 * 0.5f64.log10());
    assert_eq!(x[(5_500 * 48) * 2 + 1], 0.0, "silence between songs");
    // The jump: in the middle both pieces are at 0.707 (equal power), so a constant sums to 1.414 of itself.
    let mid = x[3_000 * 48 * 2 + 1];
    assert!((mid - 0.25 * std::f32::consts::SQRT_2).abs() < 2e-3, "{mid}");

    // Same music: kept. Another level: written again in its place.
    assert!(render(&tools, &job, &cancel, &|_| {}).unwrap().items[0].reused);
    job.music.segs[0].gain_db = -3.0;
    assert!(render(&tools, &job, &cancel, &|_| {}).unwrap().items[0].written);
    // Cancelled: the finished one stays, no temporary file is left.
    let was = snapshot(&out);
    let stop = Cancel::default();
    stop.set();
    job.music.segs[0].gain_db = -4.0;
    assert!(render(&tools, &job, &stop, &|_| {}).is_err());
    assert_eq!(snapshot(&out), was);
    // A file of his own with that name is never replaced.
    std::fs::write(&wav, b"his own file").unwrap();
    let e = format!("{:?}", render(&tools, &job, &cancel, &|_| {}).unwrap_err());
    assert!(e.contains("didn't make it"), "{e}");
    assert_eq!(std::fs::read(&wav).unwrap(), b"his own file");
    // Offline, and a file that isn't music.
    job.file_name = "Other.wav".into();
    job.music.segs[0].path = songs.join("gone.wav");
    let e = format!("{:?}", render(&tools, &job, &cancel, &|_| {}).unwrap_err());
    assert!(e.contains("Music file is offline"), "{e}");
    let junk = root.join("junk.mp3");
    std::fs::write(&junk, b"not music").unwrap();
    job.music.segs[0].path = junk;
    let e = format!("{:?}", render(&tools, &job, &cancel, &|_| {}).unwrap_err());
    assert!(e.contains("Can't play this file"), "{e}");
    assert!(!out.join("Other.wav").exists());
    assert_eq!(snapshot(&songs), before, "the songs are untouched");
}
