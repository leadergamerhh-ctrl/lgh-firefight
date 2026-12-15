//! The shot finder: one low-priority pass over a recording at 2 frames per second (320×180), cut into candidate
//! windows of 1.5–10 s, each described by what Cinematic Open needs to pick shots: HUD or not, how the camera moves,
//! and how the picture looks. Writes `shots.json` to the recording's cache folder. Frames are streamed: memory stays
//! flat whatever the recording's length.
use super::features::{cam_step, grey, look, CamStep, Look, H, W};
use super::hud::{self, Hud, HudStep};
use crate::ffmpeg::{command, Cancel, RunError, Tools};
use serde::Serialize;
use std::io::Read;
use std::path::Path;
use std::process::Stdio;

/// Bump when the measurements change: older `shots.json` files are then measured again.
pub const VERSION: u32 = 1;
pub const STEP_MS: f64 = 500.0;
const MIN_WIN_MS: f64 = 1500.0;
const SPLIT_MS: f64 = 8000.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Move {
    Static,
    Push,
    Pan,
    Orbit,
    Fast,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShotWindow {
    pub start_ms: f64,
    pub end_ms: f64,
    pub hud: Hud,
    pub hud_conf: f32,
    #[serde(rename = "move")]
    pub mv: Move,
    /// How much the picture changes (0–1).
    pub motion: f32,
    /// How even the camera movement is (0–1, 1 = perfectly smooth).
    pub steadiness: f32,
    #[serde(flatten)]
    pub look: Look,
    /// Share of frames that are white flashes / black frames.
    pub flash: f32,
    pub fade: f32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShotIndex {
    pub version: u32,
    pub duration_ms: f64,
    pub windows: Vec<ShotWindow>,
    /// Share of the recording with no HUD.
    pub hud_free: f32,
    /// ≥ 90 % HUD-free: a cinematic (Replay Mode) recording.
    pub cinematic: bool,
}

struct Sample {
    t: f64,
    look: Look,
    /// From the previous frame (None for the first frame of a shot).
    cam: Option<CamStep>,
    diff: f32,
    hud: Option<HudStep>,
}

/// Feeds frames one at a time; keeps only the previous grey frame plus a few numbers per frame.
#[derive(Default)]
pub struct Acc {
    prev: Option<Vec<u8>>,
    samples: Vec<Sample>,
}

impl Acc {
    pub fn push(&mut self, rgb: &[u8]) {
        let g = grey(rgb);
        let l = look(rgb, &g);
        let t = self.samples.len() as f64 * STEP_MS;
        let (cam, diff, h) = match &self.prev {
            Some(p) => {
                let d = p.iter().zip(&g).map(|(a, b)| a.abs_diff(*b) as u32).sum::<u32>() as f32 / g.len() as f32;
                (Some(cam_step(p, &g)), d, Some(hud::step(p, &g)))
            }
            None => (None, 0.0, None),
        };
        self.samples.push(Sample { t, look: l, cam, diff, hud: h });
        self.prev = Some(g);
    }

    pub fn finish(self, duration_ms: f64) -> ShotIndex {
        let s = &self.samples;
        let end = duration_ms.max(s.len() as f64 * STEP_MS);
        // Cuts: a big change the camera movement can't explain.
        let mut cuts: Vec<usize> = vec![0];
        for (i, x) in s.iter().enumerate().skip(1) {
            let unexplained = x.cam.map(|c| c.residual).unwrap_or(0.0);
            if x.diff > 38.0 && unexplained > 24.0 {
                cuts.push(i);
            }
        }
        // Spans in sample indices, split every 8 s, short ones merged into the one before.
        let mut spans: Vec<(usize, usize)> = Vec::new();
        for (k, &a) in cuts.iter().enumerate() {
            let b = cuts.get(k + 1).copied().unwrap_or(s.len());
            let per = (SPLIT_MS / STEP_MS) as usize;
            let mut x = a;
            while x < b {
                let y = if b - x > per + per / 4 { x + per } else { b };
                spans.push((x, y));
                x = y;
            }
        }
        let mut merged: Vec<(usize, usize)> = Vec::new();
        for (a, b) in spans {
            if ((b - a) as f64) * STEP_MS < MIN_WIN_MS {
                if let Some(last) = merged.last_mut() {
                    if ((b - last.0) as f64) * STEP_MS <= 10_000.0 {
                        last.1 = b;
                        continue;
                    }
                }
            }
            merged.push((a, b));
        }
        let windows: Vec<ShotWindow> = merged.into_iter().filter(|(a, b)| ((b - a) as f64) * STEP_MS >= MIN_WIN_MS || s.len() < 3).map(|(a, b)| window(&s[a..b], (b as f64 * STEP_MS).min(end))).collect();
        let total: f64 = windows.iter().map(|w| w.end_ms - w.start_ms).sum();
        let free: f64 = windows.iter().filter(|w| w.hud == Hud::None).map(|w| w.end_ms - w.start_ms).sum();
        let hud_free = if total > 0.0 { (free / total) as f32 } else { 0.0 };
        ShotIndex { version: VERSION, duration_ms, windows, hud_free, cinematic: total > 0.0 && hud_free >= 0.9 }
    }
}

fn mean(v: impl Iterator<Item = f32>) -> f32 {
    let (s, n) = v.fold((0f32, 0u32), |(s, n), x| (s + x, n + 1));
    if n == 0 {
        0.0
    } else {
        s / n as f32
    }
}

fn window(s: &[Sample], end_ms: f64) -> ShotWindow {
    let steps: Vec<CamStep> = s.iter().skip(1).filter_map(|x| x.cam).collect();
    let huds: Vec<HudStep> = s.iter().skip(1).filter_map(|x| x.hud).collect();
    let (hud, hud_conf) = hud::classify(&huds);
    let speeds: Vec<f32> = steps.iter().map(|c| c.dx.hypot(c.dy)).collect();
    let speed = mean(speeds.iter().copied());
    let sd = (mean(speeds.iter().map(|v| (v - speed).powi(2)))).sqrt();
    let zoom = mean(steps.iter().map(|c| c.zoom.ln()));
    let zoom_steady = steps.iter().filter(|c| (c.zoom.ln() > 0.002) == (zoom > 0.0) && c.zoom.ln().abs() > 0.002).count() as f32 / steps.len().max(1) as f32;
    let resid = mean(steps.iter().map(|c| c.residual));
    let mdx = mean(steps.iter().map(|c| c.dx));
    let mdy = mean(steps.iter().map(|c| c.dy));
    let consistent = mdx.hypot(mdy) / speed.max(1e-3);
    let n = s.len() as f32;
    let avg = |f: fn(&Look) -> f32| mean(s.iter().map(|x| f(&x.look)));
    let figure = avg(|l| l.figure);
    let mv = if resid > 26.0 || speed > 6.0 {
        Move::Fast
    } else if zoom.abs() > 0.004 && zoom_steady >= 0.6 && speed < 3.0 {
        Move::Push
    } else if speed > 0.45 && consistent > 0.6 {
        if figure > 0.5 {
            Move::Orbit
        } else {
            Move::Pan
        }
    } else if speed > 2.5 {
        Move::Fast
    } else {
        Move::Static
    };
    // Mean hue of the window (circular), or −1 when mostly grey.
    let (mut hx, mut hy, mut hn) = (0f32, 0f32, 0f32);
    for x in s {
        if x.look.hue >= 0.0 {
            hx += x.look.hue.to_radians().cos();
            hy += x.look.hue.to_radians().sin();
            hn += 1.0;
        }
    }
    let hue = if hn >= n * 0.5 {
        let a = hy.atan2(hx).to_degrees();
        if a < 0.0 {
            a + 360.0
        } else {
            a
        }
    } else {
        -1.0
    };
    ShotWindow {
        start_ms: s[0].t,
        end_ms,
        hud,
        hud_conf,
        mv,
        motion: (mean(s.iter().skip(1).map(|x| x.diff)) / 40.0).clamp(0.0, 1.0),
        steadiness: if steps.is_empty() { 1.0 } else { (1.0 - sd / (speed + 0.5)).clamp(0.0, 1.0) },
        look: Look {
            brightness: avg(|l| l.brightness),
            contrast: avg(|l| l.contrast),
            colourful: avg(|l| l.colourful),
            hue,
            sharp: avg(|l| l.sharp),
            silhouette: avg(|l| l.silhouette),
            figure,
            sky: avg(|l| l.sky),
            white: false,
            black: false,
        },
        flash: s.iter().filter(|x| x.look.white).count() as f32 / n,
        fade: s.iter().filter(|x| x.look.black).count() as f32 / n,
    }
}

/// Decodes the recording at 2 fps, 320×180 RGB, and measures it. Hardware decode first, software if refused.
/// `between` runs every few frames: it waits while the job is held (Hayden is playing video) and stops on cancel.
pub fn run(tools: &Tools, src: &Path, dur_ms: f64, cancel: &Cancel, progress: &dyn Fn(f64), between: &dyn Fn() -> Result<(), RunError>) -> Result<ShotIndex, RunError> {
    match pass(tools, tools.hwaccel(), src, dur_ms, cancel, progress, between) {
        Ok(r) => Ok(r),
        Err(RunError::Cancelled) => Err(RunError::Cancelled),
        Err(_) if !tools.hwaccel().is_empty() => pass(tools, &[], src, dur_ms, cancel, progress, between),
        Err(e) => Err(e),
    }
}

fn pass(tools: &Tools, pre: &[&str], src: &Path, dur_ms: f64, cancel: &Cancel, progress: &dyn Fn(f64), between: &dyn Fn() -> Result<(), RunError>) -> Result<ShotIndex, RunError> {
    let mut c = command(&tools.ffmpeg);
    c.args(["-hide_banner", "-nostats", "-loglevel", "error"]).args(pre).arg("-i").arg(src);
    c.args(["-an", "-sn", "-dn", "-map", "0:v:0", "-vf", &format!("fps=2,scale={W}:{H}:flags=area,format=rgb24"), "-f", "rawvideo", "pipe:1"]);
    c.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn().map_err(|e| RunError::Failed(format!("FFmpeg could not start: {e}")))?;
    let mut err = child.stderr.take().unwrap();
    let err_thread = std::thread::spawn(move || {
        let mut s = String::new();
        let _ = err.read_to_string(&mut s);
        s
    });
    let mut out = child.stdout.take().unwrap();
    let mut buf = vec![0u8; W * H * 3];
    let mut acc = Acc::default();
    let total = (dur_ms / STEP_MS).max(1.0);
    loop {
        if cancel.is_set() {
            let _ = child.kill();
            let _ = child.wait();
            return Err(RunError::Cancelled);
        }
        match out.read_exact(&mut buf) {
            Ok(()) => {
                acc.push(&buf);
                if acc.samples.len() % 10 == 0 {
                    progress((acc.samples.len() as f64 / total).min(0.99));
                    if let Err(e) = between() {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(e);
                    }
                }
            }
            Err(_) => break,
        }
    }
    let st = child.wait().map_err(|e| RunError::Failed(e.to_string()))?;
    let errs = err_thread.join().unwrap_or_default();
    if !st.success() || acc.samples.is_empty() {
        return Err(RunError::Failed(if errs.trim().is_empty() { "FFmpeg couldn't read the picture of this recording.".into() } else { errs.chars().take(600).collect() }));
    }
    Ok(acc.finish(dur_ms))
}

/// The cache file of a recording's shot index (`shots.json` in its cache folder).
pub const FILE: &str = "shots.json";

pub fn save(dir: &Path, ix: &ShotIndex) -> std::io::Result<()> {
    crate::paths::write_atomic(&dir.join(FILE), &serde_json::to_vec(ix).map_err(std::io::Error::other)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flat(v: [u8; 3]) -> Vec<u8> {
        v.iter().copied().cycle().take(W * H * 3).collect()
    }

    #[test]
    fn windows_split_long_shots_and_cut_on_hard_changes() {
        let mut a = Acc::default();
        // 12 s of one picture, then a hard change to another for 4 s.
        for _ in 0..24 {
            a.push(&flat([30, 60, 200]));
        }
        for _ in 0..8 {
            a.push(&flat([240, 200, 40]));
        }
        let ix = a.finish(16_000.0);
        let spans: Vec<(f64, f64)> = ix.windows.iter().map(|w| (w.start_ms, w.end_ms)).collect();
        assert_eq!(spans, vec![(0.0, 8_000.0), (8_000.0, 12_000.0), (12_000.0, 16_000.0)]);
        assert!(ix.windows.iter().all(|w| w.hud == Hud::None && w.mv == Move::Static));
        assert!(ix.cinematic);
        assert!(ix.windows[0].look.hue > 200.0 && ix.windows[0].look.hue < 250.0);
        assert!(ix.windows[2].look.hue > 30.0 && ix.windows[2].look.hue < 70.0);
        // Deterministic.
        let mut b = Acc::default();
        for _ in 0..24 {
            b.push(&flat([30, 60, 200]));
        }
        for _ in 0..8 {
            b.push(&flat([240, 200, 40]));
        }
        assert_eq!(serde_json::to_string(&b.finish(16_000.0)).unwrap(), serde_json::to_string(&ix).unwrap());
    }
}
