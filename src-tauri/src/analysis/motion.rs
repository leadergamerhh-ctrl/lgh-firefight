//! Picture motion and the filmstrip, from one fast pass over the recording's keyframes.
//!
//! FFmpeg decodes only keyframes (`-skip_frame nokey`; OBS writes one every ~2 s), scales each to 160×90 and sends
//! two copies on: grey raw frames to us (motion: mean absolute luma difference to the previous sample, plus edge
//! density — menus and scoreboards are full of sharp edges) and JPEG sprite sheets of 10×10 thumbnails to the cache
//! (filmstrip). Keyframe timestamps come from FFmpeg's showinfo filter. When keyframes are sparse (> 2.5 s apart),
//! a second pass samples the picture at 2 fps for motion, measuring change over the same 2 s span.
use crate::ffmpeg::{command, Cancel, RunError, Tools};
use serde::Serialize;
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::Stdio;

pub const MW: usize = 160;
pub const MH: usize = 90;
pub const SHEET: usize = 10;

#[derive(Clone, Copy, Debug, Serialize)]
pub struct MotionSample {
    pub t_ms: f64,
    /// Mean absolute luma change to the previous sample (0–255), NaN for the first.
    pub diff: f32,
    pub edges: f32,
}

pub fn frame_diff(a: &[u8], b: &[u8]) -> f32 {
    let s: u64 = a.iter().zip(b).map(|(x, y)| x.abs_diff(*y) as u64).sum();
    s as f32 / a.len() as f32
}

pub fn edge_density(y: &[u8]) -> f32 {
    let (w, h) = (MW, MH);
    let mut e = 0u32;
    for r in 1..h - 1 {
        for c in 1..w - 1 {
            let i = r * w + c;
            let gx = y[i + 1].abs_diff(y[i - 1]) as u32;
            let gy = y[i + w].abs_diff(y[i - w]) as u32;
            if gx + gy >= 40 {
                e += 1;
            }
        }
    }
    e as f32 / ((w - 2) * (h - 2)) as f32
}

pub struct PassResult {
    pub samples: Vec<MotionSample>,
    pub thumb_times_ms: Vec<f64>,
    pub sheets: usize,
    pub spacing_ms: f64,
}

fn pts_time(line: &str) -> Option<f64> {
    let i = line.find("pts_time:")?;
    line[i + 9..].split_whitespace().next()?.parse().ok()
}

/// Runs FFmpeg with a filter graph that ends in a grey 160×90 raw stream + showinfo; returns (frames, times).
fn grey_frames(tools: &Tools, pre_input: &[&str], src: &Path, graph: &str, extra_out: &[String], cancel: &Cancel, dur_ms: f64, progress: &mut dyn FnMut(f64)) -> Result<(Vec<Vec<u8>>, Vec<f64>), RunError> {
    let mut c = command(&tools.ffmpeg);
    c.args(["-hide_banner", "-nostats", "-loglevel", "info"]).args(pre_input).arg("-i").arg(src);
    c.args(["-an", "-sn", "-dn", "-filter_complex", graph, "-map", "[mo]", "-fps_mode", "passthrough", "-f", "rawvideo", "pipe:1"]);
    c.args(extra_out);
    c.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn().map_err(|e| RunError::Failed(format!("FFmpeg could not start: {e}")))?;
    let stderr = child.stderr.take().unwrap();
    let times_thread = std::thread::spawn(move || {
        let mut times = Vec::new();
        let mut errs = String::new();
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if line.contains("showinfo") && line.contains(" n:") {
                if let Some(t) = pts_time(&line) {
                    times.push(t * 1000.0);
                }
            } else if (line.contains("Error") || line.contains("error")) && errs.len() < 2000 {
                errs.push_str(&line);
                errs.push('\n');
            }
        }
        (times, errs)
    });
    let mut out = child.stdout.take().unwrap();
    let mut frames = Vec::new();
    let mut buf = vec![0u8; MW * MH];
    loop {
        if cancel.is_set() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(RunError::Cancelled);
        }
        match out.read_exact(&mut buf) {
            Ok(()) => {
                frames.push(buf.clone());
                if frames.len() % 20 == 0 && dur_ms > 0.0 {
                    progress((frames.len() as f64).min(1e9));
                }
            }
            Err(_) => break,
        }
    }
    let st = child.wait().map_err(|e| RunError::Failed(e.to_string()))?;
    let (times, errs) = times_thread.join().unwrap_or_default();
    if !st.success() {
        return Err(RunError::Failed(if errs.is_empty() { format!("FFmpeg exited with {st}") } else { errs }));
    }
    Ok((frames, times))
}

/// Keyframe pass: motion samples + filmstrip sheets `thumbs_NNN.jpg` in `out_dir`.
pub fn run(tools: &Tools, src: &Path, out_dir: &Path, dur_ms: f64, cancel: &Cancel, progress: &mut dyn FnMut(f64)) -> Result<PassResult, RunError> {
    let pattern = out_dir.join("thumbs_%03d.jpg");
    let graph = format!("[0:v:0]scale={MW}:{MH}:flags=fast_bilinear,split=2[a][b];[a]format=gray,showinfo[mo];[b]format=yuvj420p,tile={SHEET}x{SHEET}[th]");
    let extra = vec!["-map".into(), "[th]".into(), "-fps_mode".into(), "passthrough".into(), "-q:v".into(), "5".into(), "-start_number".into(), "0".into(), pattern.to_string_lossy().to_string()];
    let mut pre: Vec<&str> = tools.hwaccel().to_vec();
    pre.extend(["-skip_frame", "nokey"]);
    let keyframes = |pre: &[&str], progress: &mut dyn FnMut(f64)| grey_frames(tools, pre, src, &graph, &extra, cancel, dur_ms, progress);
    let (frames, times) = match keyframes(&pre, progress) {
        Ok(r) => r,
        Err(RunError::Cancelled) => return Err(RunError::Cancelled),
        // Hardware decode refused: once more in software.
        Err(_) if !tools.hwaccel().is_empty() => keyframes(&["-skip_frame", "nokey"], progress)?,
        Err(e) => return Err(e),
    };
    let n = frames.len().min(times.len());
    let sheets = n.div_ceil(SHEET * SHEET);
    let mut gaps: Vec<f64> = times[..n].windows(2).map(|w| w[1] - w[0]).collect();
    gaps.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let spacing = gaps.get(gaps.len() / 2).copied().unwrap_or(f64::INFINITY);
    let mut samples: Vec<MotionSample> = (0..n)
        .map(|i| MotionSample { t_ms: times[i], diff: if i == 0 { f32::NAN } else { frame_diff(&frames[i - 1], &frames[i]) }, edges: edge_density(&frames[i]) })
        .collect();
    let thumb_times_ms = times[..n].to_vec();
    let mut spacing_ms = spacing;
    if !(spacing <= 2500.0) && dur_ms > 6000.0 {
        // Sparse keyframes: sample at 2 fps (full decode) and measure change over 2 s (4 samples).
        let g2 = format!("[0:v:0]fps=2,scale={MW}:{MH}:flags=fast_bilinear,format=gray,showinfo[mo]");
        let pre2: Vec<&str> = tools.hwaccel().to_vec();
        let r = grey_frames(tools, &pre2, src, &g2, &[], cancel, dur_ms, progress).or_else(|e| match e {
            RunError::Cancelled => Err(e),
            _ => grey_frames(tools, &[], src, &g2, &[], cancel, dur_ms, progress),
        })?;
        let (f2, _) = r;
        samples = (0..f2.len())
            .map(|i| MotionSample { t_ms: i as f64 * 500.0, diff: if i < 4 { f32::NAN } else { frame_diff(&f2[i - 4], &f2[i]) }, edges: edge_density(&f2[i]) })
            .collect();
        spacing_ms = 2000.0;
    }
    Ok(PassResult { samples, thumb_times_ms, sheets, spacing_ms })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn diff_and_edges() {
        let a = vec![10u8; MW * MH];
        let mut b = a.clone();
        assert_eq!(frame_diff(&a, &b), 0.0);
        b.iter_mut().for_each(|v| *v = 14);
        assert_eq!(frame_diff(&a, &b), 4.0);
        assert_eq!(edge_density(&a), 0.0);
        let stripes: Vec<u8> = (0..MW * MH).map(|i| if (i % MW) / 4 % 2 == 0 { 0 } else { 255 }).collect();
        assert!(edge_density(&stripes) > 0.3);
        assert_eq!(pts_time("[Parsed_showinfo_3 @ 0x1] n:   2 pts:  240 pts_time:4       duration"), Some(4.0));
    }
}
