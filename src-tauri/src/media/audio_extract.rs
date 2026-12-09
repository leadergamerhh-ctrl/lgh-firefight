//! Pulls every audio track out into its own small file in the cache (track_N.m4a) in one FFmpeg run. AAC tracks
//! (what OBS records) are stream-copied, so this is mostly disk speed; anything else is encoded to AAC.
use crate::ffmpeg::{run_with_progress, Cancel, RunError, Tools};
use crate::media::probe::ProbeInfo;
use std::path::Path;

pub fn track_file(i: usize) -> String {
    format!("track_{i}.m4a")
}

pub fn extract(tools: &Tools, src: &Path, dir: &Path, p: &ProbeInfo, cancel: &Cancel, progress: &dyn Fn(f64)) -> Result<Vec<String>, RunError> {
    if p.audio.is_empty() {
        return Ok(vec![]);
    }
    let mut args: Vec<String> = vec!["-y".into(), "-i".into(), src.display().to_string()];
    let mut names = Vec::new();
    for (i, t) in p.audio.iter().enumerate() {
        let name = track_file(i);
        args.extend(["-map".into(), format!("0:a:{i}"), "-vn".into(), "-sn".into(), "-dn".into()]);
        if t.codec == "aac" {
            args.extend(["-c:a".into(), "copy".into()]);
        } else {
            args.extend(["-c:a".into(), "aac".into(), "-b:a".into(), "192k".into()]);
        }
        args.extend(["-movflags".into(), "+faststart".into(), dir.join(format!("{name}.part.m4a")).display().to_string()]);
        names.push(name);
    }
    run_with_progress(tools, &args, cancel, |ms| progress(ms / p.duration_ms.max(1.0)))?;
    for n in &names {
        std::fs::rename(dir.join(format!("{n}.part.m4a")), dir.join(n)).map_err(|e| RunError::Failed(e.to_string()))?;
    }
    Ok(names)
}
