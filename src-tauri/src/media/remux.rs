//! "Instant playable": the viewer can play an H.264 MP4/MOV directly. Anything else with H.264 video (an OBS MKV)
//! gets a video-only stream copy into an MP4 in the cache, which takes seconds and touches no pixels.
//! Also: the lossless MKV → MP4 remux offered at export time, written next to the original, never over a file.
use crate::ffmpeg::{run_with_progress, Cancel, RunError, Tools};
use crate::media::probe::ProbeInfo;
use std::path::{Path, PathBuf};

/// What the viewer plays before the proxy exists: "source", a cache file, or nothing yet (wait for the proxy).
pub enum Playable {
    Source,
    Remux,
    WaitForProxy,
}

pub fn plan(p: &ProbeInfo) -> Playable {
    let Some(v) = &p.video else { return Playable::WaitForProxy };
    if v.codec != "h264" || !matches!(v.pix_fmt.as_str(), "yuv420p" | "yuvj420p" | "") {
        return Playable::WaitForProxy;
    }
    let c = p.container.to_ascii_lowercase();
    if c.contains("mp4") || c.contains("mov") {
        Playable::Source
    } else {
        Playable::Remux
    }
}

pub fn remux_video(tools: &Tools, src: &Path, out: &Path, cancel: &Cancel, dur_ms: f64, progress: &dyn Fn(f64)) -> Result<(), RunError> {
    let tmp = out.with_extension("part.mp4");
    let args: Vec<String> = vec![
        "-y".into(),
        "-i".into(),
        src.display().to_string(),
        "-map".into(),
        "0:v:0".into(),
        "-c".into(),
        "copy".into(),
        "-an".into(),
        "-sn".into(),
        "-dn".into(),
        "-movflags".into(),
        "+faststart".into(),
        tmp.display().to_string(),
    ];
    run_with_progress(tools, &args, cancel, |ms| progress(ms / dur_ms.max(1.0)))?;
    std::fs::rename(&tmp, out).map_err(|e| RunError::Failed(e.to_string()))
}

/// A name next to the original that doesn't exist yet: "clip.mp4", else "clip (Firefight).mp4", "clip (Firefight 2).mp4"…
pub fn free_sibling(src: &Path, ext: &str) -> PathBuf {
    let stem = src.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "recording".into());
    let dir = src.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    let mut n = 0;
    loop {
        let name = match n {
            0 => format!("{stem}.{ext}"),
            1 => format!("{stem} (Firefight).{ext}"),
            k => format!("{stem} (Firefight {k}).{ext}"),
        };
        let p = dir.join(name);
        if !p.exists() && p != src {
            return p;
        }
        n += 1;
    }
}

/// Lossless MKV → MP4 for Premiere: every video and audio stream copied, nothing re-encoded. Written next to the
/// original under a name that doesn't exist yet; never overwrites anything.
pub fn remux_for_premiere(tools: &Tools, src: &Path, cancel: &Cancel, dur_ms: f64, progress: &dyn Fn(f64)) -> Result<PathBuf, RunError> {
    // A temp file we create ourselves (create_new fails if anything is already there).
    let tmp = free_sibling(src, crate::paths::PARTIAL_EXT);
    std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp).map_err(|e| RunError::Failed(format!("Couldn't write next to the recording: {e}")))?;
    let args: Vec<String> = vec![
        "-y".into(),
        "-i".into(),
        src.display().to_string(),
        "-map".into(),
        "0:v?".into(),
        "-map".into(),
        "0:a?".into(),
        "-c".into(),
        "copy".into(),
        "-f".into(),
        "mp4".into(),
        "-movflags".into(),
        "+faststart".into(),
        tmp.display().to_string(),
    ];
    if let Err(e) = run_with_progress(tools, &args, cancel, |ms| progress(ms / dur_ms.max(1.0))) {
        crate::paths::discard_partial(&tmp);
        return Err(e);
    }
    let out = free_sibling(src, "mp4");
    crate::paths::rename_no_clobber(&tmp, &out).map_err(|e| RunError::Failed(e.to_string()))?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn free_sibling_never_returns_existing() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("a.mkv");
        std::fs::write(&src, b"x").unwrap();
        assert_eq!(free_sibling(&src, "mp4"), d.path().join("a.mp4"));
        std::fs::write(d.path().join("a.mp4"), b"x").unwrap();
        assert_eq!(free_sibling(&src, "mp4"), d.path().join("a (Firefight).mp4"));
        // An MP4 source asking for .mp4 never gets its own name back.
        let mp4 = d.path().join("b.mp4");
        std::fs::write(&mp4, b"x").unwrap();
        assert_eq!(free_sibling(&mp4, "mp4"), d.path().join("b (Firefight).mp4"));
    }
}
