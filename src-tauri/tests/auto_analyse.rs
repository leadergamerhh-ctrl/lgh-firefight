//! 2.4: with "analyse recordings as soon as they're added" off, adding a recording queues only what playback needs;
//! the analysis waits for "Analyse" (the full enqueue).
use firefight::ffmpeg::{command, Tools};
use firefight::media::jobs::{Kind, Queue};
use firefight::media::{cache, pipeline};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Holds every job in Running/Queued so the queue shows exactly what was asked for.
static HOLD: AtomicBool = AtomicBool::new(true);

fn tmp(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("firefight-it-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn kinds(q: &Queue) -> Vec<Kind> {
    q.snapshot().iter().map(|j| j.kind).collect()
}

#[test]
fn auto_analyse_off_queues_only_playback() {
    std::env::set_var("FIREFIGHT_HOME", tmp("home"));
    let tools = Tools::find();
    assert!(tools.ok(), "FFmpeg not found ({})", tools.version);
    let file = tmp("footage").join("rec.mkv");
    let o = command(&tools.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=60:d=2", "-f", "lavfi", "-i", "sine=f=440:d=2"])
        .args(["-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac"])
        .arg(&file)
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let e: cache::Entry = pipeline::import(&tools, &file).unwrap();

    // A runner that waits: nothing finishes while we look at what was queued.
    let q = Queue::new(
        Arc::new(|_, _| {
            while HOLD.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
            }
            Ok(())
        }),
        Box::new(|_| {}),
        None,
    );
    pipeline::enqueue_with(&q, &e, false);
    let off = kinds(&q);
    assert!(off.contains(&Kind::Audio) && off.contains(&Kind::Proxy), "playback still needs the track audio and the proxy: {off:?}");
    for k in [Kind::Analysis, Kind::Shots] {
        assert!(!off.contains(&k), "{k:?} was queued with auto-analyse off: {off:?}");
    }
    // "Analyse": the full enqueue adds the analysis jobs, and doesn't duplicate what's already queued.
    pipeline::enqueue(&q, &e);
    let on = kinds(&q);
    for k in [Kind::Analysis, Kind::Shots] {
        assert_eq!(on.iter().filter(|x| **x == k).count(), 1, "{k:?} after Analyse: {on:?}");
    }
    for k in &off {
        assert_eq!(on.iter().filter(|x| *x == k).count(), 1, "{k:?} duplicated: {on:?}");
    }
    HOLD.store(false, Ordering::SeqCst);
    assert!(q.wait_idle(Duration::from_secs(30)));
}
