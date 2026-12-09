//! Headless runner for the real media pipeline (tests, fixtures, benchmarks):
//!   firefight-cli import <file>... [--no-proxy]   import, run every step, print the cache entries as JSON
//!   firefight-cli probe <file>                     print what FFprobe sees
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
        _ => die("usage: firefight-cli import <file>... [--no-proxy] | probe <file>"),
    }
}

fn die(m: &str) -> ! {
    eprintln!("{m}");
    std::process::exit(1)
}
