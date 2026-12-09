//! The edit proxy: 960×540 H.264 with a keyframe every 6 frames, so scrubbing and J/K/L are instant. Encoded in
//! one-minute chunks so it can pause, resume, and survive a restart; the chunks are joined (stream copy) at the end.
//! Encoder: the Radeon's h264_amf when FFmpeg has it, otherwise libx264 veryfast/fastdecode.
use crate::ffmpeg::{run_with_progress, Cancel, RunError, Tools};
use crate::media::cache;
use crate::media::jobs::Ctx;
use std::path::Path;

pub const CHUNK_FRAMES: u64 = 3600;

pub fn chunk_count(dur_ms: f64, fps_num: u32, fps_den: u32) -> u32 {
    let frames = (dur_ms / 1000.0 * fps_num as f64 / fps_den.max(1) as f64).ceil() as u64;
    frames.div_ceil(CHUNK_FRAMES).max(1) as u32
}

fn encoder_args(amf: bool) -> Vec<String> {
    let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    if amf {
        s(&["-c:v", "h264_amf", "-usage", "transcoding", "-quality", "speed", "-rc", "cqp", "-qp_i", "24", "-qp_p", "26", "-g", "6", "-bf", "0"])
    } else {
        s(&["-c:v", "libx264", "-preset", "veryfast", "-tune", "fastdecode", "-crf", "25", "-g", "6", "-keyint_min", "6", "-sc_threshold", "0", "-bf", "0"])
    }
}

fn encode_chunk(tools: &Tools, src: &Path, out: &Path, i: u32, fps: (u32, u32), amf: bool, hw: bool, cancel: &Cancel, on_ms: &mut dyn FnMut(f64)) -> Result<(), RunError> {
    let start_s = (i as u64 * CHUNK_FRAMES) as f64 * fps.1 as f64 / fps.0 as f64;
    let mut args: Vec<String> = vec!["-y".into()];
    if hw {
        args.extend(tools.hwaccel().iter().map(|s| s.to_string()));
    }
    args.extend([
        "-ss".into(),
        format!("{start_s:.6}"),
        "-i".into(),
        src.display().to_string(),
        "-map".into(),
        "0:v:0".into(),
        "-frames:v".into(),
        CHUNK_FRAMES.to_string(),
        "-vf".into(),
        "scale=960:540:force_original_aspect_ratio=decrease:flags=bilinear,pad=960:540:(ow-iw)/2:(oh-ih)/2,format=yuv420p".into(),
        "-an".into(),
        "-sn".into(),
        "-dn".into(),
    ]);
    args.extend(encoder_args(amf));
    let part = out.with_extension("part.mp4");
    args.push(part.display().to_string());
    run_with_progress(tools, &args, cancel, on_ms)?;
    std::fs::rename(&part, out).map_err(|e| RunError::Failed(e.to_string()))
}

pub fn chunk_name(i: u32) -> String {
    format!("proxy_{i:04}.mp4")
}

/// Builds (or finishes) the proxy for a cache entry. Finished chunks are recorded in the entry as they complete.
pub fn build(tools: &Tools, key: &str, ctx: &Ctx) -> Result<(), RunError> {
    let e = cache::load(key).ok_or_else(|| RunError::Failed("This recording isn't in the cache any more.".into()))?;
    let v = e.probe.video.clone().ok_or_else(|| RunError::Failed("This file has no picture.".into()))?;
    let dir = cache::dir_for(key);
    let fps = (v.fps_num.max(1), v.fps_den.max(1));
    let n = chunk_count(e.probe.duration_ms, fps.0, fps.1);
    let chunk_ms = CHUNK_FRAMES as f64 * fps.1 as f64 / fps.0 as f64 * 1000.0;
    let mut amf = match e.done.proxy_encoder.as_deref() {
        Some("libx264") => false,
        Some("h264_amf") => true,
        _ => tools.has_amf,
    };
    let mut hw = cfg!(windows);
    let total = e.probe.duration_ms.max(1.0);
    for i in 0..n {
        let have = cache::load(key).map(|e| e.done.proxy_chunks.contains(&i)).unwrap_or(false);
        let out = dir.join(chunk_name(i));
        if have && out.exists() {
            continue;
        }
        ctx.wait_if_held()?;
        let base = i as f64 * chunk_ms;
        let attempt = |amf: bool, hw: bool| encode_chunk(tools, &e.path, &out, i, fps, amf, hw, &ctx.cancel, &mut |ms| ctx.progress(((base + ms) / total) * 0.98));
        let mut r = attempt(amf, hw);
        if matches!(r, Err(RunError::Failed(_))) && hw {
            hw = false;
            r = attempt(amf, hw);
        }
        if matches!(r, Err(RunError::Failed(_))) && amf {
            // The Radeon encoder isn't usable (driver, session limit): fall back to the CPU for the rest.
            amf = false;
            r = attempt(amf, hw);
        }
        r?;
        cache::update(key, |e| {
            e.done.proxy_chunks.push(i);
            e.done.proxy_encoder = Some(if amf { "h264_amf" } else { "libx264" }.into());
        });
        ctx.progress(((i + 1) as f64 * chunk_ms / total).min(1.0) * 0.98);
    }
    // Join the chunks without re-encoding.
    let list = dir.join("proxy_list.txt");
    let body: String = (0..n).map(|i| format!("file '{}'\n", chunk_name(i))).collect();
    std::fs::write(&list, body).map_err(|e| RunError::Failed(e.to_string()))?;
    let part = dir.join("proxy.part.mp4");
    let args: Vec<String> = ["-y", "-f", "concat", "-safe", "0", "-i"].iter().map(|s| s.to_string()).chain([list.display().to_string(), "-c".into(), "copy".into(), "-movflags".into(), "+faststart".into(), part.display().to_string()]).collect();
    run_with_progress(tools, &args, &ctx.cancel, |_| {})?;
    std::fs::rename(&part, dir.join("proxy.mp4")).map_err(|e| RunError::Failed(e.to_string()))?;
    for i in 0..n {
        let _ = crate::paths::remove_own_file(&dir.join(chunk_name(i)));
    }
    let _ = crate::paths::remove_own_file(&list);
    cache::update(key, |e| {
        e.done.proxy = true;
        e.done.proxy_chunks.clear();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chunks_cover_the_whole_recording() {
        assert_eq!(chunk_count(60_000.0, 60, 1), 1);
        assert_eq!(chunk_count(60_001.0, 60, 1), 2);
        assert_eq!(chunk_count(3_600_000.0, 60000, 1001), 60);
        assert_eq!(chunk_count(0.0, 60, 1), 1);
    }
}
