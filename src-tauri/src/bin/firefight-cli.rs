//! Headless runner for the real media pipeline (tests, fixtures, benchmarks):
//!   firefight-cli import <file>... [--no-proxy]   import, run every step, print the cache entries as JSON
//!   firefight-cli probe <file>                     print what FFprobe sees
//!   firefight-cli transcribe <file> [--fast] [--roles mix,mic,game,party]
//!                                                  Callout: import, analyse, transcribe the voice tracks, print the
//!                                                  transcript JSON (and the speed) on stdout
//!   firefight-cli music <file>                     Cinematic Open: analyse a song (tempo, beats, bars, phrases,
//!                                                  drop) and print it as JSON
//!   firefight-cli render <params.json>             Cinematic Open: run one render (the app's RenderParams, keys from
//!                                                  `import`) and print how long it took
//! Set FIREFIGHT_HOME to keep its cache away from the app's.
use firefight::ffmpeg::Tools;
use firefight::media::{jobs::Kind, jobs::Queue, pipeline};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let tools = Arc::new(Tools::find());
    match args.first().map(|s| s.as_str()) {
        Some("probe") => {
            let p = firefight::media::probe::probe(&tools, &PathBuf::from(&args[1])).unwrap_or_else(|e| die(&e));
            println!("{}", serde_json::to_string_pretty(&p).unwrap());
        }
        Some("import") => {
            let no_proxy = args.iter().any(|a| a == "--no-proxy");
            let files: Vec<PathBuf> = args[1..].iter().filter(|a| !a.starts_with("--")).map(PathBuf::from).collect();
            let q = Queue::new(pipeline::runner(tools.clone()), Box::new(|_| {}), None);
            let t0 = Instant::now();
            let mut keys = Vec::new();
            for f in &files {
                let e = pipeline::import(&tools, f).unwrap_or_else(|e| die(&e));
                eprintln!("READING done {:?} in {} ms", f, t0.elapsed().as_millis());
                pipeline::enqueue(&q, &e);
                keys.push(e.fp.key.clone());
            }
            if no_proxy {
                for j in q.snapshot() {
                    if j.kind == Kind::Proxy {
                        q.cancel(&j.id);
                    }
                }
            }
            let mut last = String::new();
            while !q.wait_idle(Duration::from_millis(500)) {
                let s: Vec<String> = q.snapshot().iter().filter(|j| matches!(j.status, firefight::media::jobs::Status::Running)).map(|j| format!("{:?} {:.0}%{}", j.kind, j.progress * 100.0, j.speed.map(|s| format!(" ×{s:.1}")).unwrap_or_default())).collect();
                let line = s.join(" | ");
                if line != last {
                    eprintln!("{line}");
                    last = line;
                }
            }
            let timing: Vec<serde_json::Value> = q.snapshot().iter().map(|j| serde_json::json!({"kind": j.kind, "status": j.status, "speed": j.speed, "result": j.result})).collect();
            let views: Vec<_> = keys.iter().filter_map(|k| firefight::media::cache::load(k)).map(|e| pipeline::view(&e)).collect();
            println!("{}", serde_json::to_string_pretty(&serde_json::json!({"media": views, "jobs": timing, "cacheDir": firefight::paths::cache_dir(), "seconds": t0.elapsed().as_secs_f64()})).unwrap());
        }
        Some("transcribe") => {
            let file = PathBuf::from(args.get(1).unwrap_or_else(|| die("which file?")));
            let fast = args.iter().any(|a| a == "--fast");
            let q = Queue::new(pipeline::runner(tools.clone()), Box::new(|_| {}), None);
            let e = pipeline::import(&tools, &file).unwrap_or_else(|e| die(&e));
            pipeline::enqueue(&q, &e);
            for j in q.snapshot() {
                if j.kind == Kind::Proxy {
                    q.cancel(&j.id);
                }
            }
            let n = e.probe.audio.len();
            let roles: Vec<String> = match args.iter().position(|a| a == "--roles") {
                Some(i) => args[i + 1].split(',').map(|s| s.to_string()).collect(),
                None => match n {
                    1 => vec!["mix".into()],
                    2 => vec!["mix".into(), "mic".into()],
                    3 => vec!["mix".into(), "mic".into(), "game".into()],
                    _ => ["mix", "mic", "game", "party"].iter().map(|s| s.to_string()).chain(std::iter::repeat("ignore".to_string())).take(n).collect(),
                },
            };
            let mut tracks: Vec<firefight::transcribe::TrackRole> = roles.iter().enumerate().filter(|(_, r)| *r == "mic" || *r == "party").map(|(i, r)| firefight::transcribe::TrackRole { index: i, role: r.clone() }).collect();
            if tracks.is_empty() {
                tracks = roles.iter().enumerate().filter(|(_, r)| *r == "mix").map(|(i, r)| firefight::transcribe::TrackRole { index: i, role: r.clone() }).collect();
            }
            let params = firefight::transcribe::Params { tracks, model: if fast { firefight::transcribe::whisper::Model::Fast } else { firefight::transcribe::whisper::Model::Accurate } };
            let t0 = Instant::now();
            q.push(Kind::Transcribe, &e.fp.key, "speech", e.probe.duration_ms, serde_json::to_value(&params).unwrap());
            while !q.wait_idle(Duration::from_millis(500)) {}
            for j in q.snapshot() {
                if let firefight::media::jobs::Status::Failed(m) = &j.status {
                    die(&format!("{:?} failed: {m}", j.kind));
                }
            }
            let t = firefight::transcribe::load(&e.fp.key).unwrap_or_else(|| die("no transcript was written"));
            eprintln!("transcribed in {:.1} s (model {:.1} s) for {:.1} s of recording", t0.elapsed().as_secs_f64(), t.seconds, t.media_ms / 1000.0);
            println!("{}", serde_json::to_string_pretty(&t).unwrap());
        }
        Some("voiceover") => {
            // Cinematic Open: a voiceover file through the app's own path (read in place, then Callout's speech job).
            let file = PathBuf::from(args.get(1).unwrap_or_else(|| die("which file?")));
            let q = Queue::new(pipeline::runner(tools.clone()), Box::new(|_| {}), None);
            let v = firefight::cinematic::cmd::voiceover_file(&tools, &q, &file).unwrap_or_else(|e| die(&e));
            let params = firefight::transcribe::Params { tracks: vec![firefight::transcribe::TrackRole { index: 0, role: "mic".into() }], model: firefight::transcribe::whisper::Model::Accurate };
            q.push(Kind::Transcribe, &v.key, "voiceover", v.duration_ms, serde_json::to_value(&params).unwrap());
            while !q.wait_idle(Duration::from_millis(500)) {}
            for j in q.snapshot() {
                if let firefight::media::jobs::Status::Failed(m) = &j.status {
                    die(&format!("{:?} failed: {m}", j.kind));
                }
            }
            let t = firefight::transcribe::load(&v.key).unwrap_or_else(|| die("no transcript was written"));
            println!("{}", serde_json::to_string_pretty(&t).unwrap());
        }
        Some("music") => {
            let file = PathBuf::from(args.get(1).unwrap_or_else(|| die("which file?")));
            let m = firefight::cinematic::cmd::music_file(&tools, &file).unwrap_or_else(|e| die(&e));
            println!("{}", serde_json::to_string_pretty(&m).unwrap());
        }
        Some("render") => {
            let file = PathBuf::from(args.get(1).unwrap_or_else(|| die("which params file?")));
            let text = std::fs::read_to_string(&file).unwrap_or_else(|e| die(&e.to_string()));
            let p: firefight::export::RenderParams = serde_json::from_str(&text).unwrap_or_else(|e| die(&e.to_string()));
            let t0 = Instant::now();
            firefight::export::render_params(&tools, &p, "cli", &firefight::ffmpeg::Cancel::default(), &|_| {}).unwrap_or_else(|e| die(&e.to_string()));
            println!("{}", serde_json::json!({"out": p.out, "seconds": t0.elapsed().as_secs_f64()}));
        }
        _ => die("usage: firefight-cli import <file>... [--no-proxy] | probe <file> | transcribe <file> | music <file> | voiceover <file> | render <params.json>"),
    }
}

fn die(m: &str) -> ! {
    eprintln!("{m}");
    std::process::exit(1)
}
