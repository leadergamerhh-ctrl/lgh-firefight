//! A PC whose graphics chip refuses to decode (the 2.6 Windows CI runner did): hardware decoding is asked for, fails,
//! and every job still finishes on the processor, the filmstrip included. Runs on Linux by asking for D3D11VA, which
//! fails there the same way ("Device creation failed"): the filmstrip/motion pass and the shot finder must each fall
//! back by themselves (the proxy only asks for hardware on Windows; the race with it is the unit test
//! `ffmpeg::tests::the_processor_retry_survives_another_job_switching_hardware_off`). Its own test binary, so the
//! forced flag stays here.
use firefight::ffmpeg::{command, force_hwaccel_for_tests, Tools};
use firefight::media::{cache, jobs::Queue, pipeline};
use std::sync::Arc;
use std::time::Duration;

#[test]
fn every_job_finishes_on_the_processor_when_the_graphics_chip_refuses() {
    let root = std::env::temp_dir().join(format!("firefight-hw-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("footage")).unwrap();
    std::env::set_var("FIREFIGHT_HOME", root.join("home"));
    let tools = Arc::new(Tools::find());
    assert!(tools.ok(), "FFmpeg not found ({})", tools.version);
    force_hwaccel_for_tests();
    assert!(!tools.hwaccel().is_empty(), "the test must start with hardware decoding asked for");

    // 30 s, one mixed track, keyframes every 2 s: the filmstrip, motion, proxy and shot passes all decode video.
    let src = root.join("footage").join("refused-30s.mp4");
    let o = command(&tools.ffmpeg)
        .args(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=60:d=30", "-f", "lavfi", "-i", "sine=f=300:sample_rate=48000:d=30"])
        .args(["-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "120", "-c:a", "aac", "-metadata:s:a:0", "title=Mix"])
        .arg(&src)
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));

    let e = pipeline::import(&tools, &src).unwrap();
    let q = Queue::new(pipeline::runner(tools.clone()), Box::new(|_| {}), None);
    pipeline::enqueue(&q, &e);
    assert!(q.wait_idle(Duration::from_secs(600)), "jobs didn't finish in 10 minutes");
    for j in q.snapshot() {
        assert!(matches!(j.status, firefight::media::jobs::Status::Done), "{:?} ended as {:?}: {:?}", j.kind, j.status, j.note);
    }
    let done = cache::load(&e.fp.key).unwrap().done;
    let dir = cache::dir_for(&e.fp.key);
    assert!(done.analysis, "analysis");
    assert!(done.filmstrip && dir.join("thumbs_000.jpg").exists(), "filmstrip");
    assert!(done.proxy && dir.join("proxy.mp4").exists(), "proxy");
    assert!(done.shots, "shot finder");
    let _ = std::fs::remove_dir_all(&root);
}
